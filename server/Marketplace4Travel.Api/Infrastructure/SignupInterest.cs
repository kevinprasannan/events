using System.Text.Json;
using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>
/// What a new agency wants, asked at sign-up (owner, 30 Nov 2026: "partner sign up, after that buyer activated by default, then they upgrade
/// themselves or admin can promote; but in registration can we get some interest"; chose buy / sell / both (required), products, the plan
/// they're interested in, business size + needs (optional); a lead list for admin with "ready to upgrade", an alert to the account manager,
/// a nudge card for the agency and an automatic free trial of the plan they picked). Kept in SiteSettings interest.{userId} (no schema change);
/// settings interest.settings. The trial is a normal plan period (Source "Free trial", value 0): reminders as usual, no grace days, then Basic.
/// </summary>
public record InterestInput(string? Wants, List<string>? Products, string? Plan, string? Volume, string? Staff, List<string>? Needs);
public record InterestRecord(string Wants, List<string> Products, string? Plan, string? Volume, string? Staff, List<string> Needs, DateTime At,
    string? TrialTier = null, DateTime? TrialUntil = null, bool NudgeHidden = false);
public record InterestSettings(bool Enabled = true, bool WantsRequired = true, int TrialDays = 14, List<string>? TrialPlans = null, bool AlertManager = true, bool Nudge = true,
    bool AlertAll = true);
// Agents page (owner, 11 Dec 2026: "show it in the agency detail on Agents page ... when I click the agent ... what's he interested and what he now"):
// a short line per row and, on click, what the agency said at sign-up next to what it uses today.
public record InterestBrief(string Wants, string Text, bool Ready, string? SuggestedName, bool TrialActive);
public record InterestNeedNow(string Key, string Label, bool Wanted, bool? Using, string Now);
public record InterestProductNow(string Key, string Label, bool Wanted, int Listings, int Bought, int Sold);
public record InterestAgencyNow(string PlanName, string Plan, DateTime? PlanExpiresAt, string Status, bool EmailUnconfirmed, DateTime Joined, string? Manager, string? HeardFrom,
    DateTime? LastLogin, int Listings, int Bought, int Sold, int Bought30, int Sold30, int Suppliers, int Buyers, int CrmLeads, int StaffLogins);
public record InterestAgencyView(int Id, string AgencyName, string Name, string City, string Country, string Email, string Phone,
    InterestRecord? Interest, string? WantsLabel, string? PlanLabel, string? VolumeLabel, string? StaffLabel,
    string? Suggested, string? SuggestedName, string? Why, bool Ready, bool TrialActive, DateTime? TrialUntil,
    InterestAgencyNow Now, List<InterestNeedNow> Needs, List<InterestProductNow> Products);
public record InterestOptions(bool Enabled, bool WantsRequired, List<InterestChoice> Wants, List<InterestChoice> Products, List<InterestChoice> Plans,
    List<InterestChoice> Volumes, List<InterestChoice> Staff, List<InterestChoice> Needs, int TrialDays, List<string> TrialPlans);
public record InterestChoice(string Value, string Label, string? Hint = null);
public record InterestMine(InterestRecord? Interest, string CurrentPlan, string? Suggested, string? SuggestedName, string? Why, bool ShowNudge, bool TrialActive, DateTime? TrialUntil);
public record InterestLead(int Id, string AgencyName, string Name, string City, string Phone, string Email, string Status, string CurrentPlan, DateTime Joined,
    string? ManagerName, InterestRecord Interest, string? Suggested, string? SuggestedName, bool Ready, bool TrialActive);

public class SignupInterestService(AppDbContext db, NotificationService notify)
{
    public const string SettingsKey = "interest.settings";
    public static string Key(int id) => $"interest.{id}";
    public const string TrialSource = "Free trial";

    public static readonly List<InterestChoice> Wants = [new("buy", "Buy for my customers"), new("sell", "Sell my own products to other agents"), new("both", "Both: buy and sell")];
    public static readonly List<InterestChoice> Products = CategoryFields.MarketOrder.Select(c => new InterestChoice(c.ToString(), Label(c))).ToList();
    public static readonly List<InterestChoice> Plans =
    [
        new("Basic", "Basic", "Buy from the network"), new("BasicPlus", "Basic Plus", "+ your own inventory, used in-house"),
        new("Premium", "Premium", "+ share with selected agents"), new("PremiumPlus", "Premium Plus", "+ sell on the whole network, your own website"),
        new("PremiumPlusApi", "Premium Plus API", "+ your own distribution API"), new("unsure", "Not sure yet"),
    ];
    public static readonly List<InterestChoice> Volumes = [new("0-10", "Up to 10 bookings a month"), new("11-50", "11 – 50"), new("51-200", "51 – 200"), new("200+", "More than 200")];
    public static readonly List<InterestChoice> StaffSizes = [new("1", "Just me"), new("2-5", "2 – 5"), new("6-20", "6 – 20"), new("20+", "More than 20")];
    public static readonly List<InterestChoice> Needs =
    [
        new("website", "My own booking website"), new("api", "An API for my partners"), new("supplierapi", "Connect my supplier API"),
        new("crm", "CRM for enquiries"), new("staff", "Logins for my staff"), new("whatsapp", "WhatsApp alerts"), new("accounts", "Accounts & GST"),
    ];

    private static string Label(InventoryCategory c) => c switch
    {
        InventoryCategory.Airline => "Flights", InventoryCategory.Hotel => "Hotels", InventoryCategory.Holidays => "Holidays", InventoryCategory.AirportService => "Airport services",
        InventoryCategory.Car => "Car & transfers", InventoryCategory.Mice => "MICE", _ => c.ToString(),
    };

    public async Task<InterestSettings> SettingsAsync()
    {
        var v = await db.SiteSettings.AsNoTracking().Where(x => x.Key == SettingsKey).Select(x => x.Value).FirstOrDefaultAsync();
        InterestSettings? s = null;
        try { if (v != null) s = JsonSerializer.Deserialize<InterestSettings>(v, Json.Options); } catch { }
        s ??= new InterestSettings();
        return s with { TrialPlans = s.TrialPlans ?? ["BasicPlus", "Premium", "PremiumPlus"] };
    }

    public async Task SaveSettingsAsync(InterestSettings s)
    {
        s = s with { TrialDays = Math.Clamp(s.TrialDays, 0, 90), TrialPlans = (s.TrialPlans ?? []).Where(p => Enum.TryParse<PlanTier>(p, out var t) && t != PlanTier.Basic).Distinct().ToList() };
        await PutAsync(SettingsKey, JsonSerializer.Serialize(s, Json.Options));
    }

    public async Task<InterestOptions> OptionsAsync()
    {
        var s = await SettingsAsync();
        return new(s.Enabled, s.WantsRequired, Wants, Products, Plans, Volumes, StaffSizes, Needs, s.TrialDays, s.TrialPlans!);
    }

    private async Task PutAsync(string key, string value)
    {
        var row = await db.SiteSettings.FirstOrDefaultAsync(x => x.Key == key);
        if (row == null) db.SiteSettings.Add(row = new SiteSetting { Key = key });
        row.Value = value;
        await db.SaveChangesAsync();
    }

    public async Task<InterestRecord?> GetAsync(int userId)
    {
        var v = await db.SiteSettings.AsNoTracking().Where(x => x.Key == Key(userId)).Select(x => x.Value).FirstOrDefaultAsync();
        try { return v == null ? null : JsonSerializer.Deserialize<InterestRecord>(v, Json.Options); } catch { return null; }
    }

    private static string? Pick(string? v, List<InterestChoice> from) => from.FirstOrDefault(c => string.Equals(c.Value, v?.Trim(), StringComparison.OrdinalIgnoreCase))?.Value;
    private static List<string> PickMany(List<string>? v, List<InterestChoice> from) => (v ?? []).Select(x => Pick(x, from)).OfType<string>().Distinct().Take(20).ToList();

    /// <summary>Checks the sign-up answers: buy / sell / both is required (admin switch) unless the agent joined by a link or referral code.</summary>
    public async Task<InterestInput?> CheckAsync(InterestInput? i, bool referred, bool required)
    {
        var s = await SettingsAsync();
        if (!s.Enabled) return null;
        var wants = Pick(i?.Wants, Wants);
        if (wants == null && s.WantsRequired && required && !referred) throw new AppException("Tell us what you want to do: buy, sell or both.");
        return i == null && wants == null ? null : i;
    }

    /// <summary>After the account is made: keep the answers, start the trial of the plan they picked, tell the account manager / admins.
    /// Every sign-up now tells MP4 admins (11 Dec 2026, admin switch "AlertAll"), buyers and sign-ups without answers too.</summary>
    public async Task RecordAsync(User u, InterestInput? i)
    {
        var s = await SettingsAsync();
        InterestRecord? rec = null;
        if (i != null)
        {
            rec = new InterestRecord(Pick(i.Wants, Wants) ?? "buy", PickMany(i.Products, Products), Pick(i.Plan, Plans), Pick(i.Volume, Volumes), Pick(i.Staff, StaffSizes), PickMany(i.Needs, Needs), DateTime.UtcNow);
            if (s.TrialDays > 0 && rec.Plan is { } p && p != "unsure" && s.TrialPlans!.Contains(p) && Enum.TryParse<PlanTier>(p, out var tier) && tier > u.Plan)
            {
                var now = DateTime.UtcNow; var until = now.AddDays(s.TrialDays);
                u.Plan = tier; u.PlanExpiresAt = until;
                db.SubscriptionPeriods.Add(new SubscriptionPeriod { UserId = u.Id, Kind = SubscriptionKind.Plan, Tier = tier, Cycle = BillingCycle.Monthly, StartAt = now, EndAt = until, Value = 0, Paid = 0, Source = TrialSource });
                rec = rec with { TrialTier = p, TrialUntil = until };
            }
            await PutAsync(Key(u.Id), JsonSerializer.Serialize(rec, Json.Options));
            if (rec.TrialTier != null)
                await notify.NotifyAsync(u.Id, "plan.trial", $"Your free {PlanRules.Name(u.Plan)} trial has started",
                    $"You picked {PlanRules.Name(u.Plan)} when you signed up, so you can use it free for {s.TrialDays} days, until {rec.TrialUntil:dd MMM yyyy}. Upgrade on Plans before then to keep it; otherwise you move back to Basic (buy only) and your listings are paused, not deleted.", "/app/plans");
        }
        var link = $"/admin/agents?open={u.Id}";
        var who = $"{u.AgencyName} ({u.FullName}, {u.City}, {u.Phone})";
        var trialText = rec?.TrialTier != null ? $" Free {PlanRules.Name(u.Plan)} trial until {rec.TrialUntil:dd MMM yyyy}." : "";
        var pending = u.Status == AccountStatus.Pending ? " Waiting for your approval on Agents." : "";
        var interested = rec != null && Interested(rec, u.Plan);
        int? told = null;
        if (s.AlertManager && interested)
        {
            var msg = $"{who} signed up: {Describe(rec!)}.{trialText}{pending} Call them to help them start selling.";
            var title = $"New sign-up interested in {(rec!.Wants == "buy" ? "a paid plan" : "selling")}: {u.AgencyName}";
            if (u.AccountManagerId is int mid) { await notify.NotifyAsync(mid, "manager.interest", title, msg, link); told = mid; }
            else { await notify.NotifyAdminsAsync("signup.interest", title, msg, link); return; }
        }
        if (s.AlertAll)
            await notify.NotifyAdminsAsync("signup.new", $"New sign-up: {u.AgencyName}",
                $"{who} signed up. Wants: {(rec == null ? "didn't say (joined by a link / referral code, or the question is off)" : Describe(rec))}.{trialText} Now on {PlanRules.Name(u.Plan)}.{pending}", link, except: told);
    }

    private static bool Interested(InterestRecord r, PlanTier now) => r.Wants != "buy" || (r.Plan is { } p && p != "unsure" && p != "Basic") || r.Needs.Count > 0;

    public static string Describe(InterestRecord r)
    {
        var parts = new List<string> { Wants.First(w => w.Value == r.Wants).Label.ToLowerInvariant() };
        if (r.Products.Count > 0) parts.Add("products " + string.Join(", ", r.Products.Select(p => Products.FirstOrDefault(x => x.Value == p)?.Label ?? p)));
        if (r.Plan != null) parts.Add("plan " + (Plans.FirstOrDefault(x => x.Value == r.Plan)?.Label ?? r.Plan));
        if (r.Volume != null) parts.Add("bookings a month " + r.Volume);
        if (r.Staff != null) parts.Add("staff " + r.Staff);
        if (r.Needs.Count > 0) parts.Add("needs " + string.Join(", ", r.Needs.Select(n => Needs.FirstOrDefault(x => x.Value == n)?.Label ?? n)));
        return string.Join("; ", parts);
    }

    /// <summary>The plan that fits what they said: selling = Basic Plus at least, a website = Premium Plus, an API = Premium Plus API, their own pick when higher.</summary>
    public static (PlanTier? Tier, string? Why) Suggest(InterestRecord r)
    {
        PlanTier? best = null; string? why = null;
        void Up(PlanTier t, string w) { if (best == null || t > best) { best = t; why = w; } }
        if (r.Wants != "buy") Up(PlanTier.BasicPlus, "you want to sell your own products");
        if (r.Needs.Contains("supplierapi")) Up(PlanTier.Premium, "you want to connect your supplier API");
        if (r.Needs.Contains("website")) Up(PlanTier.PremiumPlus, "you want your own booking website");
        if (r.Needs.Contains("api")) Up(PlanTier.PremiumPlusApi, "you want an API for your partners");
        if (r.Plan is { } p && Enum.TryParse<PlanTier>(p, out var picked) && picked > PlanTier.Basic) Up(picked, $"you picked {PlanRules.Name(picked)} when you signed up");
        return (best, why);
    }

    public async Task<InterestMine> MineAsync(int userId)
    {
        var u = await db.Users.AsNoTracking().FirstAsync(x => x.Id == userId);
        var r = await GetAsync(userId);
        var s = await SettingsAsync();
        var trial = r?.TrialTier != null && r.TrialUntil > DateTime.UtcNow && u.Plan.ToString() == r.TrialTier
            && await db.SubscriptionPeriods.AsNoTracking().Where(p => p.UserId == userId && p.Kind == SubscriptionKind.Plan).OrderByDescending(p => p.Id).Select(p => p.Source).FirstOrDefaultAsync() == TrialSource;
        var (tier, why) = r == null ? (null, null) : Suggest(r);
        var show = s.Nudge && r != null && !r.NudgeHidden && ((tier != null && tier > u.Plan) || trial);
        return new(r, u.Plan.ToString(), tier?.ToString(), tier == null ? null : PlanRules.Name(tier.Value), why, show, trial, trial ? r!.TrialUntil : null);
    }

    public async Task<InterestMine> SaveMineAsync(int userId, InterestInput i)
    {
        var old = await GetAsync(userId);
        var rec = new InterestRecord(Pick(i.Wants, Wants) ?? old?.Wants ?? "buy", PickMany(i.Products, Products), Pick(i.Plan, Plans), Pick(i.Volume, Volumes), Pick(i.Staff, StaffSizes), PickMany(i.Needs, Needs),
            old?.At ?? DateTime.UtcNow, old?.TrialTier, old?.TrialUntil, false);
        await PutAsync(Key(userId), JsonSerializer.Serialize(rec, Json.Options));
        return await MineAsync(userId);
    }

    public async Task HideNudgeAsync(int userId)
    {
        var r = await GetAsync(userId);
        if (r != null) await PutAsync(Key(userId), JsonSerializer.Serialize(r with { NudgeHidden = true }, Json.Options));
    }

    private static string L(List<InterestChoice> from, string? v) => from.FirstOrDefault(c => c.Value == v)?.Label ?? v ?? "";

    /// <summary>All saved answers, by agency id.</summary>
    private async Task<Dictionary<int, InterestRecord>> RecordsAsync(IReadOnlyCollection<int>? ids = null)
    {
        var keys = ids?.Select(Key).ToList();
        var rows = await db.SiteSettings.AsNoTracking().Where(x => x.Key.StartsWith("interest.") && x.Key != SettingsKey && (keys == null || keys.Contains(x.Key))).ToListAsync();
        var recs = new Dictionary<int, InterestRecord>();
        foreach (var r in rows)
            if (int.TryParse(r.Key["interest.".Length..], out var id))
                try { if (JsonSerializer.Deserialize<InterestRecord>(r.Value, Json.Options) is { } rec) recs[id] = rec; } catch { }
        return recs;
    }

    private async Task<HashSet<int>> TrialsAsync(IReadOnlyCollection<int> ids) =>
        (await db.SubscriptionPeriods.AsNoTracking().Where(p => ids.Contains(p.UserId) && p.Kind == SubscriptionKind.Plan && p.Source == TrialSource && p.EndAt > DateTime.UtcNow).Select(p => p.UserId).ToListAsync()).ToHashSet();

    /// <summary>One short line per agency for the Agents list and the admin to-do ("Sell · Hotels, Holidays · Premium Plus · website").</summary>
    public async Task<Dictionary<int, InterestBrief>> BriefAsync(IReadOnlyCollection<int> ids)
    {
        var res = new Dictionary<int, InterestBrief>();
        if (ids.Count == 0) return res;
        var recs = await RecordsAsync(ids);
        var plans = await db.Users.AsNoTracking().Where(u => recs.Keys.Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.Plan);
        var trials = await TrialsAsync(recs.Keys.ToList());
        foreach (var (id, r) in recs)
        {
            if (!plans.TryGetValue(id, out var plan)) continue;
            var parts = new List<string> { r.Wants switch { "sell" => "Sell", "both" => "Buy + sell", _ => "Buy" } };
            if (r.Products.Count > 0) parts.Add(string.Join(", ", r.Products.Take(4).Select(p => L(Products, p))) + (r.Products.Count > 4 ? $" +{r.Products.Count - 4}" : ""));
            if (r.Plan is { } pl && pl != "unsure") parts.Add("wants " + L(Plans, pl));
            if (r.Needs.Count > 0) parts.Add("needs " + string.Join(", ", r.Needs.Select(n => n switch { "website" => "website", "api" => "partner API", "supplierapi" => "supplier API", "crm" => "CRM", "staff" => "staff logins", "whatsapp" => "WhatsApp", "accounts" => "accounts", _ => n })));
            var (tier, _) = Suggest(r);
            var trial = trials.Contains(id) && plan.ToString() == r.TrialTier;
            res[id] = new(r.Wants, string.Join(" · ", parts), tier != null && (tier > plan || trial), tier == null ? null : PlanRules.Name(tier.Value), trial);
        }
        return res;
    }

    /// <summary>What the agency said at sign-up next to what it is and uses today (Agents → click the agency).</summary>
    public async Task<InterestAgencyView?> AgencyAsync(int id)
    {
        var u = await db.Users.AsNoTracking().FirstOrDefaultAsync(x => x.Id == id && x.Role == UserRole.Agent);
        if (u == null) return null;
        var r = await GetAsync(id);
        var trial = r?.TrialTier != null && (await TrialsAsync([id])).Contains(id) && u.Plan.ToString() == r.TrialTier;
        var (tier, why) = r == null ? (null, null) : Suggest(r);
        var since30 = DateTime.UtcNow.AddDays(-30);

        var conf = db.Bookings.AsNoTracking().Where(b => b.Status == BookingStatus.Confirmed && b.Source == BookingSource.Network);
        var bought = await conf.Where(b => b.BuyerId == id).Select(b => new { b.Inventory.Category, b.ConfirmedAt }).ToListAsync();
        var sold = await conf.Where(b => b.SellerId == id).Select(b => new { b.Inventory.Category, b.ConfirmedAt }).ToListAsync();
        var listings = await db.Inventories.AsNoTracking()
            .Where(i => i.SellerId == id && i.Status == InventoryStatus.Active && i.SourceInventoryId == null && i.SupplierConnectionId == null && i.IssuedForId == null)
            .GroupBy(i => i.Category).Select(g => new { g.Key, N = g.Count() }).ToDictionaryAsync(x => x.Key, x => x.N);
        var conns = db.Connections.AsNoTracking().Where(c => c.Status == ConnectionStatus.Accepted);
        var suppliers = await conns.CountAsync(c => c.BuyerId == id);
        var buyers = await conns.CountAsync(c => c.SellerId == id);
        var crm = await db.CrmLeads.AsNoTracking().CountAsync(l => l.OwnerId == id);
        var staff = await db.StaffMembers.AsNoTracking().CountAsync(x => x.AgencyId == id && x.Active);
        var website = await db.Portals.AsNoTracking().Where(p => p.OwnerId == id).Select(p => new { p.IsActive, p.Slug }).FirstOrDefaultAsync();
        var partnerKeys = await db.ApiPartners.AsNoTracking().CountAsync(p => p.OwnerId == id);
        var supplierApis = await db.SupplierConnections.AsNoTracking().CountAsync(c => c.SellerId == id && c.Active && !c.AdminSuspended);
        var waRaw = await db.SiteSettings.AsNoTracking().Where(x => x.Key == $"wa.agency.{id}").Select(x => x.Value).FirstOrDefaultAsync();
        var wa = waRaw == null ? null : Json.Deserialize<WaAgency>(waRaw);
        var acctEntries = await db.AcctEntries.AsNoTracking().CountAsync(e => e.BookId == id && e.SourceKey == null);
        var lastLogin = await db.AuditLogs.AsNoTracking().Where(a => a.OwnerUserId == id && a.Action == "auth.login").OrderByDescending(a => a.At).Select(a => (DateTime?)a.At).FirstOrDefaultAsync();
        var manager = u.AccountManagerId is int mid ? await db.Users.AsNoTracking().Where(m => m.Id == mid).Select(m => (m.FirstName + " " + m.LastName).Trim()).FirstOrDefaultAsync() : null;

        var wantNeeds = r?.Needs ?? [];
        string N(int n, string one, string many) => n == 0 ? $"No {many}" : n == 1 ? $"1 {one}" : $"{n} {many}";
        var needs = new List<InterestNeedNow>
        {
            new("website", L(Needs, "website"), wantNeeds.Contains("website"), website?.IsActive == true, website == null ? "No website set up" : website.IsActive ? $"Website live (/p/{website.Slug})" : "Website set up, not live"),
            new("api", L(Needs, "api"), wantNeeds.Contains("api"), partnerKeys > 0 || u.ApiKeyHash != null, $"{N(partnerKeys, "partner key", "partner keys")}{(u.ApiKeyHash != null ? " · own API key" : "")}"),
            new("supplierapi", L(Needs, "supplierapi"), wantNeeds.Contains("supplierapi"), supplierApis > 0, N(supplierApis, "supplier API connection", "supplier API connections")),
            new("crm", L(Needs, "crm"), wantNeeds.Contains("crm"), crm > 0, N(crm, "CRM lead", "CRM leads")),
            new("staff", L(Needs, "staff"), wantNeeds.Contains("staff"), staff > 0, N(staff, "active staff login", "active staff logins")),
            new("whatsapp", L(Needs, "whatsapp"), wantNeeds.Contains("whatsapp"), wa?.On == true, wa?.On == true ? (wa.Mode == "Own" ? "On (own account)" : "On (MP4's number)") : "Off"),
            new("accounts", L(Needs, "accounts"), wantNeeds.Contains("accounts"), acctEntries > 0 ? true : null, acctEntries > 0 ? $"{acctEntries} own vouchers entered" : "No own vouchers yet (automatic entries not counted)"),
        };
        var wantProducts = r?.Products ?? [];
        var products = Products.Select(p =>
        {
            var cat = Enum.Parse<InventoryCategory>(p.Value);
            return new InterestProductNow(p.Value, p.Label, wantProducts.Contains(p.Value), listings.GetValueOrDefault(cat), bought.Count(b => b.Category == cat), sold.Count(b => b.Category == cat));
        }).Where(x => x.Wanted || x.Listings > 0 || x.Bought > 0 || x.Sold > 0).OrderByDescending(x => x.Wanted).ToList();

        var now = new InterestAgencyNow(PlanRules.Name(u.Plan), u.Plan.ToString(), u.Plan == PlanTier.Basic ? null : u.PlanExpiresAt, u.Status.ToString(), u.EmailUnconfirmed, u.CreatedAt, manager,
            u.HeardFrom == null ? null : u.HeardFrom + (string.IsNullOrWhiteSpace(u.HeardFromText) ? "" : $": {u.HeardFromText}"),
            lastLogin, listings.Values.Sum(), bought.Count, sold.Count, bought.Count(b => b.ConfirmedAt >= since30), sold.Count(b => b.ConfirmedAt >= since30), suppliers, buyers, crm, staff);
        return new(u.Id, u.AgencyName, u.FullName, u.City, u.Country, u.Email, u.Phone, r,
            r == null ? null : L(Wants, r.Wants), r?.Plan == null ? null : L(Plans, r.Plan), r?.Volume == null ? null : L(Volumes, r.Volume), r?.Staff == null ? null : L(StaffSizes, r.Staff),
            tier?.ToString(), tier == null ? null : PlanRules.Name(tier.Value), why, tier != null && (tier > u.Plan || trial), trial, trial ? r!.TrialUntil : null,
            now, needs, products);
    }

    public async Task<List<InterestLead>> LeadsAsync(string? wants, string? product, string? plan, bool ready, string? q, int? manager)
    {
        var rows = await db.SiteSettings.AsNoTracking().Where(x => x.Key.StartsWith("interest.") && x.Key != SettingsKey).ToListAsync();
        var recs = new Dictionary<int, InterestRecord>();
        foreach (var r in rows)
            if (int.TryParse(r.Key["interest.".Length..], out var id))
                try { if (JsonSerializer.Deserialize<InterestRecord>(r.Value, Json.Options) is { } rec) recs[id] = rec; } catch { }
        var ids = recs.Keys.ToList();
        var users = await db.Users.AsNoTracking().Where(u => ids.Contains(u.Id) && u.Role == UserRole.Agent).ToListAsync();
        var mgrIds = users.Select(u => u.AccountManagerId).OfType<int>().Distinct().ToList();
        var mgrs = await db.Users.AsNoTracking().Where(u => mgrIds.Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => (u.FirstName + " " + u.LastName).Trim());
        var trials = await db.SubscriptionPeriods.AsNoTracking().Where(p => ids.Contains(p.UserId) && p.Kind == SubscriptionKind.Plan && p.Source == TrialSource && p.EndAt > DateTime.UtcNow).Select(p => p.UserId).ToListAsync();
        var list = new List<InterestLead>();
        foreach (var u in users)
        {
            var r = recs[u.Id];
            var (tier, _) = Suggest(r);
            var trial = trials.Contains(u.Id) && u.Plan.ToString() == r.TrialTier;
            var isReady = tier != null && (tier > u.Plan || trial);
            if (wants != null && wants != "" && r.Wants != wants && !(wants == "sell" && r.Wants == "both")) continue;
            if (!string.IsNullOrEmpty(product) && !r.Products.Contains(product)) continue;
            if (!string.IsNullOrEmpty(plan) && r.Plan != plan) continue;
            if (ready && !isReady) continue;
            if (manager is int m && u.AccountManagerId != m) continue;
            if (!string.IsNullOrWhiteSpace(q) && !$"{u.AgencyName} {u.FirstName} {u.LastName} {u.Email} {u.Phone} {u.City}".Contains(q.Trim(), StringComparison.OrdinalIgnoreCase)) continue;
            list.Add(new(u.Id, u.AgencyName, u.FullName, u.City, u.Phone, u.Email, u.Status.ToString(), PlanRules.Name(u.Plan), u.CreatedAt,
                u.AccountManagerId is int mid ? mgrs.GetValueOrDefault(mid) : null, r, tier?.ToString(), tier == null ? null : PlanRules.Name(tier.Value), isReady, trial));
        }
        return list.OrderByDescending(x => x.Ready).ThenByDescending(x => x.Joined).Take(1000).ToList();
    }
}

[ApiController]
[Route("api")]
public class SignupInterestController(SignupInterestService svc, AppDbContext db) : ControllerBase
{
    [AllowAnonymous, HttpGet("public/signup-interest")]
    public Task<InterestOptions> Options() => svc.OptionsAsync();

    [Authorize(Roles = nameof(UserRole.Agent)), HttpGet("account/interest")]
    public Task<InterestMine> Mine() => svc.MineAsync(User.UserId());

    [Authorize(Roles = nameof(UserRole.Agent)), HttpPut("account/interest")]
    public async Task<IActionResult> Save(InterestInput i) => Ok(new { mine = await svc.SaveMineAsync(User.UserId(), i), message = "Thanks, saved" });

    [Authorize(Roles = nameof(UserRole.Agent)), HttpPost("account/interest/hide")]
    public async Task<IActionResult> Hide() { await svc.HideNudgeAsync(User.UserId()); return Ok(new { message = "Hidden" }); }

    [Authorize(Roles = nameof(UserRole.Admin)), HttpGet("admin/signup-interest")]
    public async Task<object> Leads([FromQuery] string? wants, [FromQuery] string? product, [FromQuery] string? plan, [FromQuery] bool ready = false, [FromQuery] string? q = null, [FromQuery] string? manager = null)
    {
        int? mgr = manager == "me" ? User.UserId() : int.TryParse(manager, out var m) ? m : null;
        var all = await svc.LeadsAsync(null, null, null, false, null, null);
        var rows = await svc.LeadsAsync(wants, product, plan, ready, q, mgr);
        return new
        {
            items = rows, settings = await svc.SettingsAsync(), options = await svc.OptionsAsync(),
            counts = new
            {
                total = all.Count, ready = all.Count(x => x.Ready), sell = all.Count(x => x.Interest.Wants != "buy"), trials = all.Count(x => x.TrialActive),
                last30 = all.Count(x => x.Interest.At >= DateTime.UtcNow.AddDays(-30)),
                byPlan = all.GroupBy(x => x.Interest.Plan ?? "none").ToDictionary(g => g.Key, g => g.Count()),
                byProduct = all.SelectMany(x => x.Interest.Products).GroupBy(p => p).OrderByDescending(g => g.Count()).ToDictionary(g => g.Key, g => g.Count()),
            },
        };
    }

    [Authorize(Roles = nameof(UserRole.Admin)), HttpGet("admin/signup-interest/brief")]
    public async Task<Dictionary<int, InterestBrief>> Brief([FromQuery] string? ids) =>
        await svc.BriefAsync((ids ?? "").Split(',', StringSplitOptions.RemoveEmptyEntries).Select(x => int.TryParse(x, out var n) ? n : 0).Where(n => n > 0).Distinct().Take(200).ToList());

    [Authorize(Roles = nameof(UserRole.Admin)), HttpGet("admin/signup-interest/agency/{id:int}")]
    public async Task<IActionResult> Agency(int id) => await svc.AgencyAsync(id) is { } v ? Ok(v) : NotFound(new { message = "Agency not found" });

    [Authorize(Roles = nameof(UserRole.Admin)), HttpPut("admin/signup-interest/settings")]
    public async Task<IActionResult> SaveSettings(InterestSettings s)
    {
        await SuperAdminOnly.CheckAsync(db, User);
        await svc.SaveSettingsAsync(s);
        return Ok(new { message = "Sign-up interest settings saved" });
    }
}
