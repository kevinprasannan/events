using System.Collections.Concurrent;
using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>Admin limits for one plan. 0 = no limit.
/// Own use: an agent's own searches. Channel: everything on the agent's portal and partner API together (B2B2B: MP4 limits the agent).</summary>
public record LookPlanRule(int DailyLooks, int FreeLooks, int MaxRatio, LookAction Action, int ChannelDailyLooks, int ChannelFreeLooks, int ChannelMaxRatio);

public record LookSettingsDto(
    bool Enabled,
    Dictionary<PlanTier, LookPlanRule> Plans,
    /// <summary>Visitors who are not logged in (main site), per IP address per day.</summary>
    int PublicDailyLooksPerIp,
    /// <summary>Defaults when an agency hasn't set its own portal limits.</summary>
    int DefaultSubAgentDailyLooks, int DefaultSubAgentMaxRatio, int DefaultVisitorDailyLooks, int DefaultPartnerDailyLooks, int DefaultPartnerMaxRatio,
    /// <summary>Looks allowed before the ratio applies, for sub-agents and partners.</summary>
    int PortalFreeLooks,
    /// <summary>Alert the agency and admins at this share of a limit (and when it is reached).</summary>
    int AlertAtPercent);

public record LookActorRef(LookActor Kind, string Key, int? OwnerUserId);
public record LookUsageRow(string Kind, string Key, string Name, string? Owner, int Looks, int Books, decimal? Ratio, int? Limit, string Status, string? Detail);
public record LookReportDto(int Days, bool Enabled, List<LookUsageRow> Rows);
public record PortalLookLimitsDto(int? SubAgentDailyLooks, int? SubAgentMaxRatio, int? VisitorDailyLooks);
public record MyLookDto(bool Enabled, string Plan, LookPlanRule Rule, LookUsageRow Own, LookUsageRow Channel, PortalLookLimitsDto PortalLimits,
    int DefaultSubAgentDailyLooks, int DefaultSubAgentMaxRatio, int DefaultVisitorDailyLooks, int DefaultPartnerDailyLooks, int DefaultPartnerMaxRatio, List<LookUsageRow> Rows);

/// <summary>
/// Look-to-book control (owner decision): every search, listing view, price quote and partner API call counts as a "look".
/// Two levels: the admin sets limits per plan for each agency (its own use, and its whole portal + API channel), and the agency
/// sets limits for its own sub-agents, B2C visitors and API partners, never above the admin's channel cap. Public visitors are
/// limited per IP. Over a limit: warn, block for the day, or block until a booking (admin choice per plan; agency limits block).
/// </summary>
public class LookToBook(AppDbContext db, NotificationService notify, IMemoryCache cache)
{
    private const string Key = "l2b.settings";

    public static LookSettingsDto Defaults => new(false, new()
    {
        [PlanTier.Basic] = new(300, 100, 200, LookAction.Warn, 0, 0, 0),
        [PlanTier.BasicPlus] = new(500, 150, 300, LookAction.Warn, 2000, 500, 300),
        [PlanTier.Premium] = new(1000, 200, 300, LookAction.Warn, 5000, 1000, 300),
        [PlanTier.PremiumPlus] = new(2000, 300, 400, LookAction.Warn, 20000, 2000, 400),
        [PlanTier.PremiumPlusApi] = new(5000, 500, 500, LookAction.Warn, 50000, 5000, 500),
    }, 200, 500, 300, 100, 2000, 300, 50, 80);

    public async Task<LookSettingsDto> GetSettingsAsync() =>
        (await cache.GetOrCreateAsync(Key, async e =>
        {
            e.AbsoluteExpirationRelativeToNow = TimeSpan.FromSeconds(30);
            var v = await db.SiteSettings.AsNoTracking().Where(s => s.Key == Key).Select(s => s.Value).FirstOrDefaultAsync();
            var s = v == null ? null : Json.Deserialize<LookSettingsDto>(v);
            if (s == null) return Defaults;
            var plans = new Dictionary<PlanTier, LookPlanRule>(Defaults.Plans);
            foreach (var kv in s.Plans ?? []) plans[kv.Key] = kv.Value;
            return s with { Plans = plans };
        }))!;

    public async Task<LookSettingsDto> SaveSettingsAsync(LookSettingsDto s)
    {
        if (s.Plans.Values.Any(r => r.DailyLooks < 0 || r.FreeLooks < 0 || r.MaxRatio < 0 || r.ChannelDailyLooks < 0 || r.ChannelFreeLooks < 0 || r.ChannelMaxRatio < 0))
            throw new AppException("Limits can't be negative (0 = no limit).");
        if (new[] { s.PublicDailyLooksPerIp, s.DefaultSubAgentDailyLooks, s.DefaultSubAgentMaxRatio, s.DefaultVisitorDailyLooks, s.DefaultPartnerDailyLooks, s.DefaultPartnerMaxRatio, s.PortalFreeLooks }.Any(x => x < 0))
            throw new AppException("Limits can't be negative (0 = no limit).");
        if (s.AlertAtPercent is < 10 or > 100) throw new AppException("Alert level must be between 10% and 100%.");
        var row = await db.SiteSettings.FirstOrDefaultAsync(x => x.Key == Key);
        var json = Json.Serialize(s);
        if (row == null) db.SiteSettings.Add(new SiteSetting { Key = Key, Value = json }); else row.Value = json;
        await db.SaveChangesAsync();
        cache.Remove(Key);
        return await GetSettingsAsync();
    }

    // ---------------- Counting (in memory, saved every 30 s) ----------------

    private static readonly ConcurrentDictionary<string, int> Counts = new();      // "yyyyMMdd|kind|key" -> looks today
    private static readonly ConcurrentDictionary<string, int> Unsaved = new();     // looks not yet written
    private static readonly ConcurrentDictionary<string, int?> Owners = new();
    private static readonly ConcurrentDictionary<string, byte> Alerted = new();    // "day|kind|key|level"
    private static readonly SemaphoreSlim LoadLock = new(1, 1);

    private static string Day(DateTime d) => d.ToString("yyyyMMdd");
    private static string CKey(LookActor k, string key) => $"{Day(DateTime.UtcNow)}|{(int)k}|{key}";

    private async Task<int> CountAsync(LookActor kind, string key)
    {
        var ck = CKey(kind, key);
        if (Counts.TryGetValue(ck, out var n)) return n;
        await LoadLock.WaitAsync();
        try
        {
            if (Counts.TryGetValue(ck, out n)) return n;
            var today = DateTime.UtcNow.Date;
            var saved = await db.LookStats.AsNoTracking().Where(x => x.Day == today && x.Kind == kind && x.ActorKey == key).Select(x => (int?)x.Looks).FirstOrDefaultAsync() ?? 0;
            return Counts.GetOrAdd(ck, saved);
        }
        finally { LoadLock.Release(); }
    }

    private static void Add(LookActor kind, string key, int? owner)
    {
        var ck = CKey(kind, key);
        Counts.AddOrUpdate(ck, 1, (_, v) => v + 1);
        Unsaved.AddOrUpdate(ck, 1, (_, v) => v + 1);
        Owners[ck] = owner;
    }

    /// <summary>Writes the looks counted since the last save (background job, every 30 seconds).</summary>
    public async Task<int> FlushAsync(CancellationToken ct = default)
    {
        var batch = new Dictionary<string, int>();
        foreach (var k in Unsaved.Keys) if (Unsaved.TryRemove(k, out var v)) batch[k] = v;
        if (batch.Count == 0) return 0;
        foreach (var (ck, add) in batch)
        {
            var parts = ck.Split('|', 3);
            var day = DateTime.ParseExact(parts[0], "yyyyMMdd", null, System.Globalization.DateTimeStyles.AdjustToUniversal | System.Globalization.DateTimeStyles.AssumeUniversal).Date;
            var kind = (LookActor)int.Parse(parts[1]);
            var key = parts[2];
            var row = await db.LookStats.FirstOrDefaultAsync(x => x.Day == day && x.Kind == kind && x.ActorKey == key, ct);
            if (row == null) db.LookStats.Add(new LookStat { Day = day, Kind = kind, ActorKey = key, OwnerUserId = Owners.GetValueOrDefault(ck), Looks = add });
            else { row.Looks += add; row.UpdatedAt = DateTime.UtcNow; }
        }
        await db.SaveChangesAsync(ct);
        // Yesterday's counters are no longer needed in memory.
        var today = Day(DateTime.UtcNow);
        foreach (var k in Counts.Keys.Where(k => !k.StartsWith(today))) Counts.TryRemove(k, out _);
        foreach (var k in Alerted.Keys.Where(k => !k.StartsWith(today))) Alerted.TryRemove(k, out _);
        return batch.Count;
    }

    // ---------------- Bookings (the "book" side) ----------------

    private async Task<int> BooksAsync(LookActor kind, string key) =>
        await cache.GetOrCreateAsync($"l2b:books:{(int)kind}:{key}:{Day(DateTime.UtcNow)}", async e =>
        {
            e.AbsoluteExpirationRelativeToNow = TimeSpan.FromSeconds(15);
            var today = DateTime.UtcNow.Date;
            var id = int.TryParse(key, out var x) ? x : 0;
            return kind switch
            {
                LookActor.Agent => await db.Bookings.CountAsync(b => b.BuyerId == id && b.CreatedAt >= today)
                                   + await db.FlightEnquiries.CountAsync(f => f.UserId == id && f.CreatedAt >= today),
                LookActor.Channel => await db.ChannelOrders.CountAsync(o => o.OwnerId == id && o.CreatedAt >= today),
                LookActor.SubAgent => await db.ChannelOrders.CountAsync(o => o.PortalCustomerId == id && o.CreatedAt >= today),
                LookActor.Partner => await db.ChannelOrders.CountAsync(o => o.ApiPartnerId == id && o.CreatedAt >= today),
                _ => 0,
            };
        });

    /// <summary>Call after a booking / order so the "book" count (and the allowance) updates at once.</summary>
    public void Booked(LookActor kind, int id) => cache.Remove($"l2b:books:{(int)kind}:{id}:{Day(DateTime.UtcNow)}");

    // ---------------- The check ----------------

    private sealed record Limit(int Daily, int Free, int Ratio, LookAction Action, string Who, string Contact);

    /// <summary>Allowed looks: under the daily cap, and (when a ratio is set) under free looks + ratio × bookings today.</summary>
    private static (bool Over, bool Near, string? Why, int? Allowed) Evaluate(Limit l, int looks, int books, int alertPct)
    {
        int? allowed = null; string? why = null;
        if (l.Daily > 0) { allowed = l.Daily; why = "day"; }
        if (l.Ratio > 0)
        {
            var byRatio = l.Free + l.Ratio * books;
            if (allowed == null || byRatio < allowed) { allowed = byRatio; why = "ratio"; }
        }
        if (allowed == null) return (false, false, null, null);
        return (looks >= allowed, looks >= allowed * alertPct / 100, why, allowed);
    }

    /// <summary>Counts one look and checks every limit that applies. Throws 429 when blocked; returns a warning text when only warned.</summary>
    private async Task<string?> LookAsync(IEnumerable<(LookActorRef Actor, Limit Rule)> checks)
    {
        var s = await GetSettingsAsync();
        var list = checks.ToList();
        if (!s.Enabled || list.Count == 0) return null;
        string? warning = null;
        foreach (var (a, rule) in list)
        {
            var looks = await CountAsync(a.Kind, a.Key);
            var books = await BooksAsync(a.Kind, a.Key);
            var (over, near, why, allowed) = Evaluate(rule, looks, books, s.AlertAtPercent);
            if (near || over) await AlertAsync(a, rule, looks, books, allowed, over);
            if (!over) continue;
            var msg = why == "ratio"
                ? $"{rule.Who} {looks} searches for {books} booking(s) today, the most allowed without booking more. {(rule.Action == LookAction.BlockUntilBooking ? "Make a booking to search again" : rule.Action == LookAction.BlockDay ? "Searching opens again tomorrow" : "Please book or search less")}. {rule.Contact}"
                : $"{rule.Who} reached the daily search limit ({allowed}). {(rule.Action == LookAction.Warn ? "Please search less" : "Searching opens again tomorrow")}. {rule.Contact}";
            if (rule.Action == LookAction.Warn) { warning ??= msg; continue; }
            if (rule.Action == LookAction.BlockUntilBooking && why == "day") msg = msg.Replace("Make a booking to search again", "Searching opens again tomorrow");
            throw new AppException(msg.Trim(), 429);
        }
        foreach (var (a, _) in list) Add(a.Kind, a.Key, a.OwnerUserId);
        return warning;
    }

    private async Task AlertAsync(LookActorRef a, Limit rule, int looks, int books, int? allowed, bool over)
    {
        var level = over ? "over" : "near";
        if (!Alerted.TryAdd($"{Day(DateTime.UtcNow)}|{(int)a.Kind}|{a.Key}|{level}", 0)) return;
        var name = await NameAsync(a);
        var text = $"{name}: {looks} searches, {books} booking(s) today (limit {allowed}). {(over ? rule.Action == LookAction.Warn ? "Over the limit (warning only)." : "Searching is now blocked." : $"Close to the limit ({looks * 100 / Math.Max(1, allowed ?? 1)}%).")}";
        if (a.OwnerUserId != null)
            await notify.NotifyAsync(a.OwnerUserId.Value, "l2b." + level, over ? "Search limit reached" : "Search limit nearly reached", text, a.Kind == LookActor.Agent ? "/app/dashboard" : "/app/my-portal?tab=limits", email: over);
        if (over || a.Kind is LookActor.Agent or LookActor.Channel)
            await notify.NotifyAdminsAsync("l2b." + level, over ? "Look-to-book limit reached" : "Look-to-book limit near", text, "/admin/look-to-book");
        await db.SaveChangesAsync();
    }

    // ---------------- Who is looking ----------------

    private static string IpKey(HttpContext ctx) => Crypto.Sha256((ctx.Connection.RemoteIpAddress?.ToString() ?? "?") + "|m4t-l2b")[..16];

    private Limit Own(LookSettingsDto s, PlanTier plan)
    {
        var r = s.Plans.GetValueOrDefault(plan) ?? Defaults.Plans[plan];
        return new(r.DailyLooks, r.FreeLooks, r.MaxRatio, r.Action, "You have made", "Contact Marketplace4Travel if you need a higher limit.");
    }

    private Limit Channel(LookSettingsDto s, PlanTier plan)
    {
        var r = s.Plans.GetValueOrDefault(plan) ?? Defaults.Plans[plan];
        return new(r.ChannelDailyLooks, r.ChannelFreeLooks, r.ChannelMaxRatio, r.Action, "This website has made", "Please try again later.");
    }

    /// <summary>An agent searching on the platform (admins and switch-to-agency sessions are not limited).</summary>
    public async Task<string?> AgentAsync(int userId, bool switched)
    {
        if (switched) return null;
        var s = await GetSettingsAsync();
        if (!s.Enabled) return null;
        var u = await cache.GetOrCreateAsync($"l2b:user:{userId}", async e =>
        {
            e.AbsoluteExpirationRelativeToNow = TimeSpan.FromMinutes(1);
            return await db.Users.AsNoTracking().Where(x => x.Id == userId).Select(x => new { x.Role, x.Plan }).FirstOrDefaultAsync();
        });
        if (u == null || u.Role == UserRole.Admin) return null;
        return await LookAsync([(new(LookActor.Agent, userId.ToString(), userId), Own(s, u.Plan))]);
    }

    /// <summary>Someone on an agency's portal: a logged-in sub-agent, or a visitor (per IP). Agency limits + the admin's channel cap.</summary>
    public async Task<string?> PortalAsync(Portal p, PortalCustomer? customer, HttpContext ctx)
    {
        var s = await GetSettingsAsync();
        if (!s.Enabled) return null;
        var plan = await db.Users.AsNoTracking().Where(x => x.Id == p.OwnerId).Select(x => x.Plan).FirstAsync();
        var checks = new List<(LookActorRef, Limit)> { (new(LookActor.Channel, p.OwnerId.ToString(), p.OwnerId), Channel(s, plan)) };
        var contact = $"Please contact {p.BrandName}.";
        if (customer != null)
            checks.Add((new(LookActor.SubAgent, customer.Id.ToString(), p.OwnerId),
                new(customer.DailyLooks ?? p.SubAgentDailyLooks ?? s.DefaultSubAgentDailyLooks, s.PortalFreeLooks, customer.MaxRatio ?? p.SubAgentMaxRatio ?? s.DefaultSubAgentMaxRatio,
                    LookAction.BlockDay, "You have made", contact)));
        else
            checks.Add((new(LookActor.Visitor, $"{p.Id}:{IpKey(ctx)}", p.OwnerId), new(p.VisitorDailyLooks ?? s.DefaultVisitorDailyLooks, 0, 0, LookAction.BlockDay, "You have made", contact)));
        return await LookAsync(checks);
    }

    /// <summary>An API partner calling the agency's partner API. Partner limit + the admin's channel cap.</summary>
    public async Task<string?> PartnerAsync(ApiPartner partner)
    {
        var s = await GetSettingsAsync();
        if (!s.Enabled) return null;
        var plan = await db.Users.AsNoTracking().Where(x => x.Id == partner.OwnerId).Select(x => x.Plan).FirstAsync();
        return await LookAsync([
            (new(LookActor.Channel, partner.OwnerId.ToString(), partner.OwnerId), Channel(s, plan)),
            (new(LookActor.Partner, partner.Id.ToString(), partner.OwnerId),
                new(partner.DailyLooks ?? s.DefaultPartnerDailyLooks, s.PortalFreeLooks, partner.MaxRatio ?? s.DefaultPartnerMaxRatio, LookAction.BlockDay, "Your API key has made", "Contact the agency for a higher limit.")),
        ]);
    }

    /// <summary>A visitor on the main site who is not logged in (per IP).</summary>
    public async Task<string?> PublicAsync(HttpContext ctx)
    {
        var s = await GetSettingsAsync();
        if (!s.Enabled) return null;
        return await LookAsync([(new(LookActor.Public, IpKey(ctx), null), new(s.PublicDailyLooksPerIp, 0, 0, LookAction.BlockDay, "You have made", "Log in as an agent to keep searching."))]);
    }

    /// <summary>Checks the agency's own portal limits are within the admin's channel cap.</summary>
    public async Task ValidatePortalLimitsAsync(int ownerId, int? daily, int? ratio)
    {
        if (daily is < 0 || ratio is < 0) throw new AppException("Limits can't be negative (0 = no limit).");
        var s = await GetSettingsAsync();
        var plan = await db.Users.AsNoTracking().Where(x => x.Id == ownerId).Select(x => x.Plan).FirstAsync();
        var cap = s.Plans.GetValueOrDefault(plan) ?? Defaults.Plans[plan];
        if (cap.ChannelDailyLooks > 0 && (daily == 0 || daily > cap.ChannelDailyLooks))
            throw new AppException($"Your plan allows up to {cap.ChannelDailyLooks} searches a day on your website and API together, so a limit can't be higher (or unlimited).");
        if (cap.ChannelMaxRatio > 0 && (ratio == 0 || ratio > cap.ChannelMaxRatio))
            throw new AppException($"Your plan allows up to {cap.ChannelMaxRatio} searches per booking, so a limit can't be higher (or unlimited).");
    }

    // ---------------- Reports ----------------

    private async Task<string> NameAsync(LookActorRef a)
    {
        var id = int.TryParse(a.Key, out var x) ? x : 0;
        return a.Kind switch
        {
            LookActor.Agent => await db.Users.Where(u => u.Id == id).Select(u => u.AgencyName).FirstOrDefaultAsync() ?? a.Key,
            LookActor.Channel => (await db.Users.Where(u => u.Id == id).Select(u => u.AgencyName).FirstOrDefaultAsync() ?? a.Key) + " (website + API)",
            LookActor.SubAgent => await db.PortalCustomers.Where(c => c.Id == id).Select(c => c.Name + (c.Company != null ? " · " + c.Company : "")).FirstOrDefaultAsync() ?? a.Key,
            LookActor.Partner => await db.ApiPartners.Where(p => p.Id == id).Select(p => "API: " + p.Name).FirstOrDefaultAsync() ?? a.Key,
            LookActor.Visitor => "Website visitor " + a.Key.Split(':').Last()[..6],
            _ => "Public visitor " + a.Key[..6],
        };
    }

    private async Task<List<LookUsageRow>> RowsAsync(IQueryable<LookStat> q, int days, LookSettingsDto s)
    {
        var since = DateTime.UtcNow.Date.AddDays(-(days - 1));
        await FlushAsync();
        var stats = await q.Where(x => x.Day >= since).GroupBy(x => new { x.Kind, x.ActorKey, x.OwnerUserId })
            .Select(g => new { g.Key.Kind, g.Key.ActorKey, g.Key.OwnerUserId, Looks = g.Sum(x => x.Looks) })
            .OrderByDescending(x => x.Looks).Take(300).ToListAsync();
        var ownerNames = await db.Users.AsNoTracking().Where(u => stats.Select(x => x.OwnerUserId).Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.AgencyName);
        var rows = new List<LookUsageRow>();
        foreach (var x in stats)
        {
            var a = new LookActorRef(x.Kind, x.ActorKey, x.OwnerUserId);
            var books = days == 1 ? await BooksAsync(x.Kind, x.ActorKey) : 0;
            var looksToday = days == 1 ? await CountAsync(x.Kind, x.ActorKey) : x.Looks;
            rows.Add(await RowAsync(a, days == 1 ? looksToday : x.Looks, books, days, s, x.OwnerUserId != null ? ownerNames.GetValueOrDefault(x.OwnerUserId.Value) : null));
        }
        return rows;
    }

    private async Task<LookUsageRow> RowAsync(LookActorRef a, int looks, int books, int days, LookSettingsDto s, string? owner)
    {
        Limit? rule = null;
        if (days == 1)
        {
            var id = int.TryParse(a.Key, out var x) ? x : 0;
            switch (a.Kind)
            {
                case LookActor.Agent:
                    var plan = await db.Users.Where(u => u.Id == id).Select(u => (PlanTier?)u.Plan).FirstOrDefaultAsync();
                    if (plan != null) rule = Own(s, plan.Value); break;
                case LookActor.Channel:
                    var cplan = await db.Users.Where(u => u.Id == id).Select(u => (PlanTier?)u.Plan).FirstOrDefaultAsync();
                    if (cplan != null) rule = Channel(s, cplan.Value); break;
                case LookActor.SubAgent:
                    var c = await db.PortalCustomers.Include(c => c.Portal).AsNoTracking().FirstOrDefaultAsync(c => c.Id == id);
                    if (c != null) rule = new(c.DailyLooks ?? c.Portal.SubAgentDailyLooks ?? s.DefaultSubAgentDailyLooks, s.PortalFreeLooks, c.MaxRatio ?? c.Portal.SubAgentMaxRatio ?? s.DefaultSubAgentMaxRatio, LookAction.BlockDay, "", ""); break;
                case LookActor.Partner:
                    var pa = await db.ApiPartners.AsNoTracking().FirstOrDefaultAsync(p => p.Id == id);
                    if (pa != null) rule = new(pa.DailyLooks ?? s.DefaultPartnerDailyLooks, s.PortalFreeLooks, pa.MaxRatio ?? s.DefaultPartnerMaxRatio, LookAction.BlockDay, "", ""); break;
                case LookActor.Visitor:
                    var pid = int.TryParse(a.Key.Split(':')[0], out var y) ? y : 0;
                    var vl = await db.Portals.Where(p => p.Id == pid).Select(p => p.VisitorDailyLooks).FirstOrDefaultAsync();
                    rule = new(vl ?? s.DefaultVisitorDailyLooks, 0, 0, LookAction.BlockDay, "", ""); break;
                default: rule = new(s.PublicDailyLooksPerIp, 0, 0, LookAction.BlockDay, "", ""); break;
            }
        }
        var (over, near, why, allowed) = rule == null ? (false, false, null, (int?)null) : Evaluate(rule, looks, books, s.AlertAtPercent);
        var status = rule == null || !s.Enabled ? "—" : over ? (rule.Action == LookAction.Warn ? "Over (warned)" : "Blocked") : near ? "Near limit" : "OK";
        var detail = rule == null ? null : $"{(rule.Daily > 0 ? $"{rule.Daily}/day" : "no daily cap")}{(rule.Ratio > 0 ? $", {rule.Free} free + {rule.Ratio} per booking" : "")}{(rule.Action != LookAction.BlockDay ? $", {(rule.Action == LookAction.Warn ? "warn" : "block until booking")}" : "")}";
        return new LookUsageRow(a.Kind.ToString(), a.Key, await NameAsync(a), owner, looks, books, books > 0 ? Math.Round((decimal)looks / books, 1) : null, allowed, status, detail);
    }

    public async Task<LookReportDto> AdminReportAsync(int days)
    {
        days = days is 7 or 30 ? days : 1;
        var s = await GetSettingsAsync();
        return new LookReportDto(days, s.Enabled, await RowsAsync(db.LookStats.AsNoTracking(), days, s));
    }

    public async Task<MyLookDto> MineAsync(int userId, int days)
    {
        days = days is 7 or 30 ? days : 1;
        var s = await GetSettingsAsync();
        var u = await db.Users.AsNoTracking().FirstAsync(x => x.Id == userId);
        var p = await db.Portals.AsNoTracking().FirstOrDefaultAsync(x => x.OwnerId == userId);
        await FlushAsync();
        var own = await RowAsync(new(LookActor.Agent, userId.ToString(), userId), await CountAsync(LookActor.Agent, userId.ToString()), await BooksAsync(LookActor.Agent, userId.ToString()), 1, s, null);
        var ch = await RowAsync(new(LookActor.Channel, userId.ToString(), userId), await CountAsync(LookActor.Channel, userId.ToString()), await BooksAsync(LookActor.Channel, userId.ToString()), 1, s, null);
        var rows = (await RowsAsync(db.LookStats.AsNoTracking().Where(x => x.OwnerUserId == userId && x.Kind != LookActor.Agent && x.Kind != LookActor.Channel), days, s));
        return new MyLookDto(s.Enabled, PlanRules.Name(u.Plan), s.Plans.GetValueOrDefault(u.Plan) ?? Defaults.Plans[u.Plan], own, ch,
            new(p?.SubAgentDailyLooks, p?.SubAgentMaxRatio, p?.VisitorDailyLooks),
            s.DefaultSubAgentDailyLooks, s.DefaultSubAgentMaxRatio, s.DefaultVisitorDailyLooks, s.DefaultPartnerDailyLooks, s.DefaultPartnerMaxRatio, rows);
    }

    /// <summary>Admin clears today's count for one actor (e.g. after checking a blocked agency).</summary>
    public async Task ResetAsync(LookActor kind, string key)
    {
        await FlushAsync();
        var today = DateTime.UtcNow.Date;
        var row = await db.LookStats.FirstOrDefaultAsync(x => x.Day == today && x.Kind == kind && x.ActorKey == key);
        if (row != null) { row.Looks = 0; await db.SaveChangesAsync(); }
        Counts[CKey(kind, key)] = 0;
        foreach (var k in Alerted.Keys.Where(k => k.Contains($"|{(int)kind}|{key}|"))) Alerted.TryRemove(k, out _);
    }
}

public static class LookHttp
{
    /// <summary>Over a "warn only" limit: the app shows this as a banner.</summary>
    public static void LookWarning(this HttpResponse r, string? warning)
    {
        if (warning != null) r.Headers["X-Look-Warning"] = Uri.EscapeDataString(warning);
    }
}

/// <summary>Saves look counts every 30 seconds and settles prepaid refunds every 5 minutes.</summary>
public class LookJobs(IServiceScopeFactory scopes, ILogger<LookJobs> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        var tick = 0;
        while (!ct.IsCancellationRequested)
        {
            try { await Task.Delay(TimeSpan.FromSeconds(30), ct); } catch (OperationCanceledException) { break; }
            try
            {
                using var scope = scopes.CreateScope();
                await scope.ServiceProvider.GetRequiredService<LookToBook>().FlushAsync(ct);
                if (++tick % 10 == 0) await scope.ServiceProvider.GetRequiredService<PortalBalances>().SettleAsync(null, ct);
            }
            catch (OperationCanceledException) { break; }
            catch (Exception ex) { log.LogWarning(ex, "Look-to-book job failed"); }
        }
        // Save what is left on shutdown.
        try { using var scope = scopes.CreateScope(); await scope.ServiceProvider.GetRequiredService<LookToBook>().FlushAsync(CancellationToken.None); } catch { }
    }
}
