using System.Globalization;
using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>
/// Deal announcements (owner, 29 Nov 2026: "announce a inventory if it's anything better deal, seller can announce my agent level or handshake
/// level or open, some message ad"; chose bell + a "Deals from suppliers" feed + email + WhatsApp, "cost oriented only", plan-based with daily
/// limits and admin control, the seller targets by product + place, agents can mute). A seller picks one of its listings, writes a short message
/// and sends it to its **My agents**, all its **handshake** agents (My agent + Handshake) or **Open** (every active agency; the listing must be on
/// the open Marketplace). Each recipient gets a bell notice (`deal.announce`, email / WhatsApp only when the seller chose them and the agency's
/// own alert settings allow) and a card in the "Deals from your suppliers" feed (Dashboard + Marketplace) with the price at its own level,
/// until the deal ends. **Paid**: a price per announcement for its level (free announcements per plan per month cover that part) + a price per
/// email and per WhatsApp sent, from the seller's Wallet & Services wallet (`UsageKind.Announcement`); not enough in the wallet = refused before
/// sending (the preview says the cost). Limits per seller a day and per listing a day, longest deal days, blocked sellers, Open level on / off
/// and its minimum plan: Admin → All settings → Deal announcements (`SiteSettings ann.settings`). Agents mute one supplier or all
/// (`SiteSettings ann.mute.{agencyId}`). All prices are placeholders until the owner sets real ones.
/// </summary>
public class Announcement
{
    public int Id { get; set; }
    public int SellerId { get; set; }
    public int? StaffId { get; set; }
    public int InventoryId { get; set; }
    public string Message { get; set; } = "";
    /// <summary>myagents / handshake / open.</summary>
    public string Level { get; set; } = "handshake";
    public string? Places { get; set; }
    public bool PastBuyersOnly { get; set; }
    public bool Email { get; set; }
    public bool WhatsApp { get; set; }
    public int Recipients { get; set; }
    public int EmailCount { get; set; }
    public int WhatsAppCount { get; set; }
    public decimal Cost { get; set; }
    public bool FreeAnnouncement { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime ExpiresAt { get; set; }
    public DateTime? CancelledAt { get; set; }
    public string? CancelReason { get; set; }
}

public class AnnouncementRecipient
{
    public int Id { get; set; }
    public int AnnouncementId { get; set; }
    public int AgentId { get; set; }
    public DateTime? SeenAt { get; set; }
    public DateTime? ClickedAt { get; set; }
}

public class AnnounceSettings
{
    public bool Enabled { get; set; } = true;
    public bool OpenEnabled { get; set; } = true;
    public string MinPlanMyAgents { get; set; } = nameof(PlanTier.BasicPlus);
    public string MinPlanHandshake { get; set; } = nameof(PlanTier.BasicPlus);
    public string MinPlanOpen { get; set; } = nameof(PlanTier.PremiumPlus);
    public int PerDay { get; set; } = 3;
    public int PerListingPerDay { get; set; } = 1;
    public int MaxDays { get; set; } = 14;
    public int MaxRecipients { get; set; }
    public Dictionary<string, decimal> PricePerLevel { get; set; } = new() { ["myagents"] = 10, ["handshake"] = 25, ["open"] = 100 };
    public decimal PricePerEmail { get; set; } = 0.5m;
    public decimal PricePerWhatsApp { get; set; } = 1m;
    public Dictionary<string, int> FreePerMonth { get; set; } = new() { ["Basic"] = 0, ["BasicPlus"] = 2, ["Premium"] = 5, ["PremiumPlus"] = 10, ["PremiumPlusApi"] = 20 };
    public List<int> BlockedSellers { get; set; } = [];
}
public class AnnounceMute { public bool All { get; set; } public List<int> Sellers { get; set; } = []; }

public record AnnounceRequest(int InventoryId, string Level, string? Places, bool PastBuyersOnly, bool Email, bool WhatsApp, string? Message = null, int Days = 7);
public record AnnounceCostLine(string Label, int Count, decimal Price, decimal Amount);
public record AnnouncePreview(int Recipients, int Emails, int WhatsApps, List<AnnounceCostLine> Lines, decimal Total, int FreeLeft, bool FreeUsed, decimal Wallet,
    bool CanSend, string? Why, int Muted);
public record AnnounceRow(int Id, int InventoryId, string Listing, string Message, string Level, string? Places, bool PastBuyersOnly, bool Email, bool WhatsApp,
    int Recipients, int Seen, int Clicked, int EmailCount, int WhatsAppCount, decimal Cost, bool Free, DateTime CreatedAt, DateTime ExpiresAt, bool Active,
    string? CancelReason, string? Seller = null, int SellerId = 0);
public record AnnounceLevel(string Key, string Label, bool Allowed, string? Why, decimal Price);
public record AnnounceMine(List<AnnounceRow> Items, List<AnnounceLevel> Levels, int FreeLeft, int SentToday, int PerDay, int MaxDays, decimal PricePerEmail,
    decimal PricePerWhatsApp, decimal Wallet, bool Enabled);
public record FeedItem(int Id, int SellerId, string Seller, string? SellerCity, int InventoryId, string Title, InventoryCategory Category, string? Image,
    string? Place, DateTime? StartDate, DateTime? EndDate, string Message, string Level, DateTime CreatedAt, DateTime ExpiresAt, decimal? Price, string Currency, string Tier);

public class AnnouncementService(AppDbContext db, NotificationService notify, ServiceBilling billing, AuditService audit, IConfiguration config)
{
    public const string Key = "ann.settings";
    public static readonly string[] Levels = ["myagents", "handshake", "open"];
    public static string LevelLabel(string l) => l switch { "myagents" => "My agents", "handshake" => "Handshake agents", _ => "Open (every agency)" };

    public async Task<AnnounceSettings> SettingsAsync()
    {
        var raw = await db.SiteSettings.AsNoTracking().Where(s => s.Key == Key).Select(s => s.Value).FirstOrDefaultAsync();
        try { return raw == null ? new() : Json.Deserialize<AnnounceSettings>(raw) ?? new(); } catch { return new(); }
    }
    public async Task SaveSettingsAsync(AnnounceSettings s)
    {
        s.PerDay = Math.Clamp(s.PerDay, 0, 100); s.PerListingPerDay = Math.Clamp(s.PerListingPerDay, 0, 20); s.MaxDays = Math.Clamp(s.MaxDays, 1, 90);
        s.MaxRecipients = Math.Max(0, s.MaxRecipients); s.PricePerEmail = Math.Max(0, s.PricePerEmail); s.PricePerWhatsApp = Math.Max(0, s.PricePerWhatsApp);
        foreach (var l in Levels) s.PricePerLevel[l] = Math.Max(0, s.PricePerLevel.GetValueOrDefault(l));
        var row = await db.SiteSettings.FirstOrDefaultAsync(x => x.Key == Key);
        if (row == null) db.SiteSettings.Add(row = new SiteSetting { Key = Key });
        row.Value = Json.Serialize(s);
        await db.SaveChangesAsync();
    }

    private static PlanTier Plan(string name) => Enum.TryParse<PlanTier>(name, out var p) ? p : PlanTier.BasicPlus;
    private static (bool Ok, string? Why) LevelAllowed(AnnounceSettings s, PlanTier plan, string level) => level switch
    {
        "myagents" => plan >= Plan(s.MinPlanMyAgents) ? (true, null) : (false, $"Needs the {PlanRules.Name(Plan(s.MinPlanMyAgents))} plan or higher."),
        "handshake" => plan >= Plan(s.MinPlanHandshake) ? (true, null) : (false, $"Needs the {PlanRules.Name(Plan(s.MinPlanHandshake))} plan or higher."),
        "open" => !s.OpenEnabled ? (false, $"Announcing to every agency is switched off by {Brand.Name}.")
            : plan >= Plan(s.MinPlanOpen) ? (true, null) : (false, $"Needs the {PlanRules.Name(Plan(s.MinPlanOpen))} plan or higher."),
        _ => (false, "Unknown level."),
    };

    private static DateTime MonthStart => new(DateTime.UtcNow.Year, DateTime.UtcNow.Month, 1, 0, 0, 0, DateTimeKind.Utc);
    private async Task<int> FreeLeftAsync(int sellerId, PlanTier plan, AnnounceSettings s)
    {
        var used = await db.Set<Announcement>().CountAsync(a => a.SellerId == sellerId && a.FreeAnnouncement && a.CreatedAt >= MonthStart);
        return Math.Max(0, s.FreePerMonth.GetValueOrDefault(plan.ToString()) - used);
    }

    public async Task<AnnounceMute> MuteAsync(int agentId)
    {
        var raw = await db.SiteSettings.AsNoTracking().Where(x => x.Key == $"ann.mute.{agentId}").Select(x => x.Value).FirstOrDefaultAsync();
        try { return raw == null ? new() : Json.Deserialize<AnnounceMute>(raw) ?? new(); } catch { return new(); }
    }
    public async Task SetMuteAsync(int agentId, AnnounceMute m)
    {
        var key = $"ann.mute.{agentId}";
        var row = await db.SiteSettings.FirstOrDefaultAsync(x => x.Key == key);
        if (row == null) db.SiteSettings.Add(row = new SiteSetting { Key = key });
        m.Sellers = m.Sellers.Distinct().Take(500).ToList();
        row.Value = Json.Serialize(m);
        await db.SaveChangesAsync();
    }

    /// <summary>Who would get it: the level's agencies, the listing's own visibility, the seller's targeting, minus muted agencies.</summary>
    private async Task<(List<User> To, int Muted)> AudienceAsync(User seller, Inventory inv, AnnounceRequest r, AnnounceSettings s)
    {
        IQueryable<User> q = db.Users.AsNoTracking().Where(u => u.Role == UserRole.Agent && u.Status == AccountStatus.Active && u.Id != seller.Id);
        var conns = db.Connections.AsNoTracking().Where(c => c.SellerId == seller.Id && c.Status == ConnectionStatus.Accepted);
        if (r.Level == "myagents") { var ids = conns.Where(c => c.Kind == ConnectionKind.MyAgent).Select(c => c.BuyerId); q = q.Where(u => ids.Contains(u.Id)); }
        else if (r.Level == "handshake") { var ids = conns.Select(c => c.BuyerId); q = q.Where(u => ids.Contains(u.Id)); }
        // A listing shared with selected agents only reaches those agents, whatever the level.
        if (inv.Visibility == Visibility.SelectedAgents)
        {
            var sel = db.Set<InventorySelectedAgent>().Where(x => x.InventoryId == inv.Id).Select(x => x.AgentId);
            q = q.Where(u => sel.Contains(u.Id));
        }
        if (r.PastBuyersOnly)
        {
            var cat = inv.Category;
            var traders = db.Bookings.AsNoTracking().Where(b => b.Inventory.Category == cat && b.Status == BookingStatus.Confirmed).Select(b => b.BuyerId)
                .Union(db.Inventories.AsNoTracking().Where(i => i.Category == cat).Select(i => i.SellerId));
            q = q.Where(u => traders.Contains(u.Id));
        }
        var list = await q.ToListAsync();
        var targets = (r.Places ?? "").Split(new[] { ',', '|', ';' }, StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .ToHashSet(StringComparer.OrdinalIgnoreCase);
        if (targets.Count > 0)
            list = list.Where(u =>
            {
                var mine = new HashSet<string>(StringComparer.OrdinalIgnoreCase) { u.City, u.Country };
                Places.Expand(mine);
                return mine.Overlaps(targets);
            }).ToList();
        var ids2 = list.Select(u => u.Id).ToList();
        var mutes = await db.SiteSettings.AsNoTracking().Where(x => x.Key.StartsWith("ann.mute.")).ToListAsync();
        var muted = new HashSet<int>();
        foreach (var m in mutes)
        {
            if (!int.TryParse(m.Key["ann.mute.".Length..], out var id) || !ids2.Contains(id)) continue;
            try { var v = Json.Deserialize<AnnounceMute>(m.Value); if (v != null && (v.All || v.Sellers.Contains(seller.Id))) muted.Add(id); } catch { }
        }
        list = list.Where(u => !muted.Contains(u.Id)).ToList();
        if (s.MaxRecipients > 0 && list.Count > s.MaxRecipients) list = list.Take(s.MaxRecipients).ToList();
        return (list, muted.Count);
    }

    private async Task<(User Seller, Inventory Inv, AnnounceSettings S)> CheckAsync(int sellerId, AnnounceRequest r)
    {
        var s = await SettingsAsync();
        if (!s.Enabled || !config.GetValue("Announcements:Enabled", true)) throw new AppException("Deal announcements are switched off.");
        if (s.BlockedSellers.Contains(sellerId)) throw new AppException($"Your agency can't send announcements. Contact {Brand.Name} support.", 403);
        if (!Levels.Contains(r.Level)) throw new AppException("Pick who should get it: My agents, Handshake agents or Open.");
        var seller = await db.Users.FirstAsync(u => u.Id == sellerId);
        var (ok, why) = LevelAllowed(s, seller.Plan, r.Level);
        if (!ok) throw new AppException(why!);
        var inv = await db.Inventories.FirstOrDefaultAsync(i => i.Id == r.InventoryId && i.SellerId == sellerId) ?? throw new AppException("Pick one of your own listings.", 404);
        if (inv.Status != InventoryStatus.Active) throw new AppException("Only a listing on sale (Active) can be announced.");
        if (inv.Visibility == Visibility.Private) throw new AppException("This listing is private (in-house only): share it first, then announce it.");
        if (r.Level == "open" && inv.Visibility != Visibility.Marketplace) throw new AppException("To announce to every agency the listing must be on the open Marketplace.");
        return (seller, inv, s);
    }

    private (List<AnnounceCostLine> Lines, decimal Total) Cost(AnnounceSettings s, string level, bool free, int emails, int was)
    {
        var lines = new List<AnnounceCostLine>();
        var price = s.PricePerLevel.GetValueOrDefault(level);
        lines.Add(new($"Announcement to {LevelLabel(level)}{(free ? " (free this month)" : "")}", 1, free ? 0 : price, free ? 0 : price));
        if (emails > 0) lines.Add(new("Emails", emails, s.PricePerEmail, emails * s.PricePerEmail));
        if (was > 0) lines.Add(new("WhatsApp messages", was, s.PricePerWhatsApp, was * s.PricePerWhatsApp));
        return (lines, lines.Sum(l => l.Amount));
    }

    public async Task<AnnouncePreview> PreviewAsync(int sellerId, AnnounceRequest r)
    {
        var (seller, inv, s) = await CheckAsync(sellerId, r);
        var (to, muted) = await AudienceAsync(seller, inv, r, s);
        var emails = r.Email ? to.Count(u => !string.IsNullOrWhiteSpace(u.Email) && MailRules.EmailOn("deal.announce")) : 0;
        var was = r.WhatsApp ? to.Count(u => WaRules.AlertFor(u.Id, "deal.announce")) : 0;
        var freeLeft = await FreeLeftAsync(sellerId, seller.Plan, s);
        var (lines, total) = Cost(s, r.Level, freeLeft > 0, emails, was);
        var wallet = (await billing.AccountAsync(sellerId)).WalletBalance;
        string? why = null;
        var today = DateTime.UtcNow.Date;
        if (to.Count == 0) why = "Nobody would get it: no agency matches this level and targeting.";
        else if (s.PerDay > 0 && await db.Set<Announcement>().CountAsync(a => a.SellerId == sellerId && a.CreatedAt >= today) >= s.PerDay) why = $"You've sent today's {s.PerDay} announcements. Try again tomorrow.";
        else if (s.PerListingPerDay > 0 && await db.Set<Announcement>().CountAsync(a => a.InventoryId == inv.Id && a.CreatedAt >= today) >= s.PerListingPerDay) why = "This listing was already announced today.";
        else if (total > wallet) why = $"Not enough in your Wallet & Services wallet (₹{wallet:N2}) for ₹{total:N2}. Top it up first.";
        return new AnnouncePreview(to.Count, emails, was, lines, total, freeLeft, freeLeft > 0, wallet, why == null, why, muted);
    }

    public async Task<AnnounceRow> SendAsync(int sellerId, int? staffId, AnnounceRequest r)
    {
        var msg = (r.Message ?? "").Trim();
        if (msg.Length < 5) throw new AppException("Write a short message about the deal (why it's a better deal).");
        if (msg.Length > 500) throw new AppException("Keep the message under 500 characters.");
        if (System.Text.RegularExpressions.Regex.IsMatch(msg, @"<\s*/?\s*[a-zA-Z]")) throw new AppException("Plain text only.");
        var pv = await PreviewAsync(sellerId, r);
        if (!pv.CanSend) throw new AppException(pv.Why!);
        var (seller, inv, s) = await CheckAsync(sellerId, r);
        var (to, _) = await AudienceAsync(seller, inv, r, s);
        var days = Math.Clamp(r.Days, 1, s.MaxDays);
        var expires = DateTime.UtcNow.AddDays(days);
        if (inv.EndDate is { } end && end.Date.AddDays(1) < expires) expires = end.Date.AddDays(1);
        var a = new Announcement
        {
            SellerId = sellerId, StaffId = staffId, InventoryId = inv.Id, Message = msg, Level = r.Level, Places = string.IsNullOrWhiteSpace(r.Places) ? null : r.Places.Trim()[..Math.Min(480, r.Places.Trim().Length)],
            PastBuyersOnly = r.PastBuyersOnly, Email = r.Email, WhatsApp = r.WhatsApp, Recipients = to.Count, EmailCount = pv.Emails, WhatsAppCount = pv.WhatsApps,
            Cost = pv.Total, FreeAnnouncement = pv.FreeUsed, ExpiresAt = expires,
        };
        db.Add(a);
        await db.SaveChangesAsync();
        foreach (var u in to) db.Add(new AnnouncementRecipient { AnnouncementId = a.Id, AgentId = u.Id });
        // Charge the wallet first (refused above when short).
        if (pv.Total > 0)
        {
            var acc = await billing.AccountAsync(sellerId);
            acc.WalletBalance -= pv.Total;
            db.ServiceUsages.Add(new ServiceUsage { UserId = sellerId, Kind = UsageKind.Announcement, InventoryId = inv.Id, Amount = pv.Total, Method = BillingMethod.Prepaid,
                Description = $"Deal announcement to {LevelLabel(r.Level)}: {to.Count} agencies" + (pv.Emails > 0 ? $", {pv.Emails} emails" : "") + (pv.WhatsApps > 0 ? $", {pv.WhatsApps} WhatsApp" : "") + $" ({inv.Title})" });
        }
        var title = $"Deal from {seller.AgencyName}: {inv.Title}";
        foreach (var u in to)
            await notify.NotifyAsync(u.Id, "deal.announce", title, msg, $"/app/marketplace/{inv.Id}?ann={a.Id}", email: r.Email, noWhatsApp: !r.WhatsApp,
                facts: [new("Supplier", seller.AgencyName), new("Listing", inv.Title), new("Deal ends", AgencyTime.Format(expires, "Asia/Kolkata", "dd MMM yyyy"))]);
        await db.SaveChangesAsync();
        await audit.LogAsync(AuditCategory.Change, "announcement.sent", $"Deal announced to {LevelLabel(r.Level)} ({to.Count} agencies): {inv.Title}", sellerId,
            actorName: seller.FullName, actorRole: "Agent", actorUserId: sellerId);
        return (await RowsAsync(db.Set<Announcement>().Where(x => x.Id == a.Id))).First();
    }

    public async Task<List<AnnounceRow>> RowsAsync(IQueryable<Announcement> q, bool withSeller = false)
    {
        var list = await q.OrderByDescending(a => a.Id).Take(200).ToListAsync();
        var ids = list.Select(a => a.Id).ToList();
        var stats = await db.Set<AnnouncementRecipient>().Where(x => ids.Contains(x.AnnouncementId)).GroupBy(x => x.AnnouncementId)
            .Select(g => new { g.Key, Seen = g.Count(x => x.SeenAt != null), Clicked = g.Count(x => x.ClickedAt != null) }).ToDictionaryAsync(x => x.Key);
        var invIds = list.Select(a => a.InventoryId).Distinct().ToList();
        var titles = await db.Inventories.Where(i => invIds.Contains(i.Id)).ToDictionaryAsync(i => i.Id, i => i.Title);
        var sellerIds = list.Select(a => a.SellerId).Distinct().ToList();
        var sellers = withSeller ? await db.Users.Where(u => sellerIds.Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.AgencyName) : new();
        var now = DateTime.UtcNow;
        return list.Select(a => new AnnounceRow(a.Id, a.InventoryId, titles.GetValueOrDefault(a.InventoryId) ?? $"#{a.InventoryId}", a.Message, a.Level, a.Places, a.PastBuyersOnly,
            a.Email, a.WhatsApp, a.Recipients, stats.GetValueOrDefault(a.Id)?.Seen ?? 0, stats.GetValueOrDefault(a.Id)?.Clicked ?? 0, a.EmailCount, a.WhatsAppCount, a.Cost,
            a.FreeAnnouncement, a.CreatedAt, a.ExpiresAt, a.CancelledAt == null && a.ExpiresAt > now, a.CancelReason, sellers.GetValueOrDefault(a.SellerId), a.SellerId)).ToList();
    }

    public async Task<AnnounceMine> MineAsync(int sellerId)
    {
        var s = await SettingsAsync();
        var seller = await db.Users.FirstAsync(u => u.Id == sellerId);
        var levels = Levels.Select(l => { var (ok, why) = LevelAllowed(s, seller.Plan, l); return new AnnounceLevel(l, LevelLabel(l), ok && !s.BlockedSellers.Contains(sellerId), s.BlockedSellers.Contains(sellerId) ? "Your agency can't send announcements." : why, s.PricePerLevel.GetValueOrDefault(l)); }).ToList();
        var today = DateTime.UtcNow.Date;
        return new AnnounceMine(await RowsAsync(db.Set<Announcement>().Where(a => a.SellerId == sellerId)), levels, await FreeLeftAsync(sellerId, seller.Plan, s),
            await db.Set<Announcement>().CountAsync(a => a.SellerId == sellerId && a.CreatedAt >= today), s.PerDay, s.MaxDays, s.PricePerEmail, s.PricePerWhatsApp,
            (await billing.AccountAsync(sellerId)).WalletBalance, s.Enabled);
    }

    /// <summary>The "Deals from your suppliers" feed: live announcements this agency got, newest first, priced at its own level; marks them seen.</summary>
    public async Task<List<FeedItem>> FeedAsync(int agentId, int take = 12)
    {
        var now = DateTime.UtcNow;
        var mute = await MuteAsync(agentId);
        if (mute.All) return [];
        var rows = await db.Set<AnnouncementRecipient>().Where(r => r.AgentId == agentId)
            .Join(db.Set<Announcement>().Where(a => a.CancelledAt == null && a.ExpiresAt > now), r => r.AnnouncementId, a => a.Id, (r, a) => new { r, a })
            .OrderByDescending(x => x.a.Id).Take(60).ToListAsync();
        rows = rows.Where(x => !mute.Sellers.Contains(x.a.SellerId)).ToList();
        var invIds = rows.Select(x => x.a.InventoryId).Distinct().ToList();
        var invs = await db.Inventories.AsNoTracking().Include(i => i.Seller).Where(i => invIds.Contains(i.Id) && i.Status == InventoryStatus.Active).ToDictionaryAsync(i => i.Id);
        var sellerIds = invs.Values.Select(i => i.SellerId).Distinct().ToList();
        var conns = await db.Connections.AsNoTracking().Where(c => c.BuyerId == agentId && sellerIds.Contains(c.SellerId) && c.Status == ConnectionStatus.Accepted).ToDictionaryAsync(c => c.SellerId);
        var outList = new List<FeedItem>();
        foreach (var x in rows)
        {
            if (!invs.TryGetValue(x.a.InventoryId, out var i)) continue;
            if (outList.Any(o => o.InventoryId == i.Id)) continue; // one card per listing
            conns.TryGetValue(i.SellerId, out var c);
            var tier = MarketService.TierFor(c, false);
            decimal? price = c != null || i.Visibility == Visibility.Marketplace ? MarketService.UnitPrice(i, tier, c, i.NetPrice) : null;
            string? image = null;
            try { image = Json.Deserialize<List<string>>(i.ImagesJson)?.FirstOrDefault(); } catch { }
            outList.Add(new FeedItem(x.a.Id, i.SellerId, i.Seller.AgencyName, i.Seller.City, i.Id, i.Title, i.Category, image,
                string.Join(" → ", new[] { i.Origin, i.Destination }.Where(p => !string.IsNullOrWhiteSpace(p))), i.StartDate, i.EndDate, x.a.Message, x.a.Level,
                x.a.CreatedAt, x.a.ExpiresAt, price, i.Currency, tier.ToString()));
            if (outList.Count >= take) break;
        }
        var shown = outList.Select(o => o.Id).ToList();
        var unseen = await db.Set<AnnouncementRecipient>().Where(r => r.AgentId == agentId && shown.Contains(r.AnnouncementId) && r.SeenAt == null).ToListAsync();
        foreach (var u in unseen) u.SeenAt = now;
        if (unseen.Count > 0) await db.SaveChangesAsync();
        return outList;
    }

    public async Task ClickAsync(int agentId, int announcementId)
    {
        var r = await db.Set<AnnouncementRecipient>().FirstOrDefaultAsync(x => x.AgentId == agentId && x.AnnouncementId == announcementId);
        if (r == null) return;
        r.SeenAt ??= DateTime.UtcNow; r.ClickedAt ??= DateTime.UtcNow;
        await db.SaveChangesAsync();
    }
}

[ApiController]
[Authorize(Roles = nameof(UserRole.Agent))]
[Route("api/announcements")]
public class AnnouncementsController(AnnouncementService svc) : ControllerBase
{
    [HttpGet] public Task<AnnounceMine> Mine() => svc.MineAsync(User.UserId());
    [HttpPost("preview")] public Task<AnnouncePreview> Preview(AnnounceRequest r) => svc.PreviewAsync(User.UserId(), r);
    [HttpPost] public async Task<IActionResult> Send(AnnounceRequest r)
    {
        var row = await svc.SendAsync(User.UserId(), User.StaffId(), r);
        return Ok(new { message = $"Announced to {row.Recipients} agencies.", item = row });
    }
    [HttpPost("{id:int}/stop")]
    public async Task<IActionResult> Stop(int id, [FromServices] AppDbContext db)
    {
        var a = await db.Set<Announcement>().FirstOrDefaultAsync(x => x.Id == id && x.SellerId == User.UserId()) ?? throw new AppException("Not found", 404);
        a.CancelledAt ??= DateTime.UtcNow; a.CancelReason ??= "Stopped by the seller";
        await db.SaveChangesAsync();
        return Ok(new { message = "Stopped: it no longer shows in agents' deal feeds (no refund)." });
    }
}

/// <summary>The agents' side: the deal feed, clicks and muting (any agency, any plan).</summary>
[ApiController]
[Authorize(Roles = nameof(UserRole.Agent))]
[Route("api/deal-feed")]
public class DealFeedController(AnnouncementService svc) : ControllerBase
{
    [HttpGet] public Task<List<FeedItem>> Feed() => svc.FeedAsync(User.UserId());
    [HttpPost("{id:int}/click")] public async Task<IActionResult> Click(int id) { await svc.ClickAsync(User.UserId(), id); return NoContent(); }
    [HttpGet("mute")] public Task<AnnounceMute> Mute() => svc.MuteAsync(User.UserId());
    [HttpPut("mute")] public async Task<AnnounceMute> SetMute(AnnounceMute m) { await svc.SetMuteAsync(User.UserId(), m); return await svc.MuteAsync(User.UserId()); }
    [HttpPost("mute/{sellerId:int}")]
    public async Task<IActionResult> MuteSeller(int sellerId)
    {
        var m = await svc.MuteAsync(User.UserId());
        if (!m.Sellers.Contains(sellerId)) m.Sellers.Add(sellerId);
        await svc.SetMuteAsync(User.UserId(), m);
        return Ok(new { message = "You won't see this supplier's deal announcements any more." });
    }
}

[ApiController]
[Authorize(Roles = nameof(UserRole.Admin))]
[Route("api/admin/announcements")]
public class AdminAnnouncementsController(AppDbContext db, AnnouncementService svc, NotificationService notify, AuditService audit) : ControllerBase
{
    private async Task SuperAsync()
    {
        if (await db.Users.Where(u => u.Id == User.UserId()).Select(u => u.AdminRole).FirstOrDefaultAsync() is not (null or AdminRole.SuperAdmin))
            throw new AppException("Only a Super admin can change this.", 403);
    }
    [HttpGet]
    public async Task<IActionResult> Get()
    {
        var since = DateTime.UtcNow.AddDays(-30);
        var month = await db.Set<Announcement>().Where(a => a.CreatedAt >= since).GroupBy(a => 1)
            .Select(g => new { Count = g.Count(), Recipients = g.Sum(a => a.Recipients), Revenue = g.Sum(a => a.Cost) }).FirstOrDefaultAsync();
        return Ok(new { settings = await svc.SettingsAsync(), items = await svc.RowsAsync(db.Set<Announcement>(), true),
            last30 = new { count = month?.Count ?? 0, recipients = month?.Recipients ?? 0, revenue = month?.Revenue ?? 0 } });
    }
    [HttpPut]
    public async Task<IActionResult> Save(AnnounceSettings s)
    {
        await SuperAsync();
        await svc.SaveSettingsAsync(s);
        await audit.LogAsync(AuditCategory.Settings, "announcement.settings", "Deal announcement settings changed", null, actorName: User.Identity?.Name, actorRole: "Admin", actorUserId: User.UserId());
        return Ok(new { message = "Saved." });
    }
    public record TakeDown(string? Reason);
    [HttpPost("{id:int}/takedown")]
    public async Task<IActionResult> Down(int id, TakeDown t)
    {
        var reason = (t.Reason ?? "").Trim();
        if (reason.Length < 3) throw new AppException("Give the reason; the seller is told.");
        var a = await db.Set<Announcement>().FirstOrDefaultAsync(x => x.Id == id) ?? throw new AppException("Not found", 404);
        a.CancelledAt = DateTime.UtcNow; a.CancelReason = $"Taken down by {Brand.Name}: {reason}";
        await notify.NotifyAsync(a.SellerId, "account.announcement", "Your deal announcement was taken down", $"{Brand.Name} took down your deal announcement ({a.Message}). Reason: {reason}", "/app/announcements");
        await db.SaveChangesAsync();
        await audit.LogAsync(AuditCategory.Change, "announcement.takedown", $"Deal announcement #{id} taken down: {reason}", a.SellerId, AuditSeverity.Warning, actorName: User.Identity?.Name, actorRole: "Admin", actorUserId: User.UserId());
        return Ok(new { message = "Taken down; the seller was told." });
    }
}
