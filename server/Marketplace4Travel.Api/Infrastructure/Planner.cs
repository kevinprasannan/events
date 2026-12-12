using System.Globalization;
using System.Security.Claims;
using System.Text;
using System.Text.Json.Nodes;
using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>
/// AI Travel Planner (owner, 27 Nov 2026: "like Google travel planner"): describe a trip in plain words → the AI reads it (asking a few
/// questions when the start, destination or days are missing), real places from Google Places (API New) or our own list, a route per day
/// (Routes API, optimise the order), a day-wise plan to edit (drag, add, remove, regenerate a day), hotels and activities, a budget
/// estimate, My trips (save, duplicate, delete, print / PDF) and an assistant that proposes changes as a diff before they are applied.
/// For agents (portal), the MP4 public website and agency websites (/p/{slug}/planner → a CRM lead for that agency).
/// MP4 is a technical provider: the planner suggests; prices and availability only ever come from MP4 listings (matching listings, product
/// request, draft holiday package), never from the AI or Google.
/// </summary>
public class PlannerTrip
{
    public int Id { get; set; }
    /// <summary>The trip's address and share / print link (128-bit random). Agent trips also need the agency's login to change.</summary>
    public string Key { get; set; } = "";
    /// <summary>agent / public / site</summary>
    public string Channel { get; set; } = "agent";
    public int? OwnerId { get; set; }
    public int? StaffId { get; set; }
    /// <summary>Agency websites: the agency that owns the site (the lead goes to its CRM).</summary>
    public int? SiteOwnerId { get; set; }
    public int? PortalId { get; set; }
    public string Title { get; set; } = "";
    public string? InputText { get; set; }
    public string SettingsJson { get; set; } = "{}";
    public string DaysJson { get; set; } = "[]";
    public string? BudgetJson { get; set; }
    /// <summary>The assistant's proposed changes waiting for Apply / Discard.</summary>
    public string? ProposalJson { get; set; }
    /// <summary>draft (public / site, not saved yet) / saved / sent</summary>
    public string Status { get; set; } = "draft";
    public string? ContactName { get; set; }
    public string? ContactPhone { get; set; }
    public string? ContactEmail { get; set; }
    public int? CrmLeadId { get; set; }
    public int? InventoryId { get; set; }
    public string MapsSource { get; set; } = "list";
    public bool Limited { get; set; }
    public string? Ip { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
    public DateTime? SentAt { get; set; }
    public DateTime? DeletedAt { get; set; }
}

/// <summary>Planner use per day: "create" / "ai" (assistant, regenerate) for the daily limits, "google" for each Google call.</summary>
public class PlannerUsage
{
    public long Id { get; set; }
    public DateTime At { get; set; } = DateTime.UtcNow;
    public int? UserId { get; set; }
    public int? SiteOwnerId { get; set; }
    public string? Ip { get; set; }
    public string Channel { get; set; } = "agent";
    public string Kind { get; set; } = "create";
    public decimal Charged { get; set; }
}

// ---------------- Trip content (JSON) ----------------
public class PlanTripSettings
{
    public string? Start { get; set; }
    public PlanPlace? StartPlace { get; set; }
    public List<string> Destinations { get; set; } = [];
    public DateTime? StartDate { get; set; }
    public int Adults { get; set; } = 2;
    public int Children { get; set; }
    public decimal? Budget { get; set; }
    public string Currency { get; set; } = "INR";
    public List<string> Interests { get; set; } = [];
    public double MaxDriveHours { get; set; } = 6;
    public string HotelLevel { get; set; } = "mid";
    public bool ReturnToStart { get; set; } = true;
    public int Seed { get; set; }
}
public class PlanStop
{
    public string Id { get; set; } = "";
    public string Kind { get; set; } = "attraction";
    public PlanPlace Place { get; set; } = null!;
    public int Minutes { get; set; } = 60;
    public string? Note { get; set; }
    public double? LegKm { get; set; }
    public int? LegMin { get; set; }
}
public class PlanDay
{
    public int Day { get; set; }
    public DateTime? Date { get; set; }
    public string? Title { get; set; }
    public string? Notes { get; set; }
    public string? Base { get; set; }
    public PlanPlace? BasePlace { get; set; }
    public PlanPlace? Hotel { get; set; }
    public List<PlanStop> Stops { get; set; } = [];
    public PlanPlace? From { get; set; }
    public PlanPlace? To { get; set; }
    public double? EndKm { get; set; }
    public int? EndMin { get; set; }
    public double Km { get; set; }
    public int DriveMin { get; set; }
    public int VisitMin { get; set; }
    public string? Polyline { get; set; }
    public bool OverLimit { get; set; }
}
public class PlanBudgetOverrides { public decimal? Fuel { get; set; } public decimal? Hotel { get; set; } public decimal? Food { get; set; } public decimal? Activities { get; set; } public decimal? Other { get; set; } }
public record PlanChange(string Type, int? Day, string Label);
public class PlanProposal
{
    public string Id { get; set; } = "";
    public string Instruction { get; set; } = "";
    public string Reply { get; set; } = "";
    public PlanTripSettings Settings { get; set; } = new();
    public List<PlanDay> Days { get; set; } = [];
    public List<PlanChange> Changes { get; set; } = [];
    public decimal? NewTotal { get; set; }
}

// ---------------- Admin settings ----------------
public class PlannerRates
{
    public string Currency { get; set; } = "INR";
    public decimal FuelPerLitre { get; set; }
    public double KmPerLitre { get; set; } = 14;
    public decimal FoodPerPersonDay { get; set; }
    public decimal HotelBudget { get; set; }
    public decimal HotelMid { get; set; }
    public decimal HotelPremium { get; set; }
    public decimal ActivityPerPerson { get; set; }
    public int OtherPercent { get; set; } = 10;
}
public class PlannerSettings
{
    public bool Enabled { get; set; } = true;
    public bool Agents { get; set; } = true;
    public bool Public { get; set; } = true;
    public bool Sites { get; set; } = true;
    /// <summary>Use Google (server key from Keys &amp; Gateways) when a key is set; off = our own place list only.</summary>
    public bool Google { get; set; } = true;
    public int GoogleDailyLimit { get; set; } = 500;
    /// <summary>AI plans + assistant answers a day: per agency, per public visitor (IP), per visitor on an agency website, all together.</summary>
    public int AgencyDaily { get; set; } = 30;
    public int PublicIpDaily { get; set; } = 5;
    public int SiteIpDaily { get; set; } = 8;
    public int PlatformDaily { get; set; } = 3000;
    /// <summary>free = within the limits; paid = agencies on plans not in FreePlans pay Price per new trip (or per month) from Wallet &amp; Services.</summary>
    public string Pricing { get; set; } = "free";
    public List<string> FreePlans { get; set; } = ["PremiumPlus", "PremiumPlusApi"];
    public decimal Price { get; set; } = 10;
    public string PriceUnit { get; set; } = "trip";
    public bool MatchListings { get; set; } = true;
    public bool ProductRequest { get; set; } = true;
    public bool Package { get; set; } = true;
    public int MaxDays { get; set; } = 21;
    public int MaxStopsPerDay { get; set; } = 8;
    public Dictionary<string, PlannerRates> Rates { get; set; } = DefaultRates();

    public static Dictionary<string, PlannerRates> DefaultRates() => new()
    {
        ["IN"] = new() { Currency = "INR", FuelPerLitre = 105, KmPerLitre = 14, FoodPerPersonDay = 800, HotelBudget = 2500, HotelMid = 5000, HotelPremium = 10000, ActivityPerPerson = 300, OtherPercent = 10 },
        ["AE"] = new() { Currency = "AED", FuelPerLitre = 3, KmPerLitre = 12, FoodPerPersonDay = 150, HotelBudget = 250, HotelMid = 500, HotelPremium = 1100, ActivityPerPerson = 120, OtherPercent = 10 },
        ["US"] = new() { Currency = "USD", FuelPerLitre = 1.1m, KmPerLitre = 11, FoodPerPersonDay = 60, HotelBudget = 110, HotelMid = 180, HotelPremium = 350, ActivityPerPerson = 35, OtherPercent = 10 },
    };
}

public static class PlannerSettingsStore
{
    private const string Key = "planner.settings";
    public static async Task<PlannerSettings> GetAsync(AppDbContext db, IMemoryCache cache) =>
        (await cache.GetOrCreateAsync("planner:settings", async e =>
        {
            e.AbsoluteExpirationRelativeToNow = TimeSpan.FromSeconds(30);
            var raw = await db.SiteSettings.AsNoTracking().Where(x => x.Key == Key).Select(x => x.Value).FirstOrDefaultAsync();
            var s = Json.Deserialize<PlannerSettings>(raw) ?? new PlannerSettings();
            foreach (var (m, r) in PlannerSettings.DefaultRates()) s.Rates.TryAdd(m, r);
            return s;
        }))!;

    public static async Task<PlannerSettings> SaveAsync(AppDbContext db, IMemoryCache cache, PlannerSettings s)
    {
        if (s.Pricing is not ("free" or "paid")) throw new AppException("Pricing: free or paid.");
        if (s.PriceUnit is not ("trip" or "month")) throw new AppException("Price per trip or per month.");
        if (s.Price is < 0 or > 100000) throw new AppException("Price: 0 to 100,000.");
        foreach (var (n, v) in new[] { ("Google daily limit", s.GoogleDailyLimit), ("Per agency a day", s.AgencyDaily), ("Per public visitor a day", s.PublicIpDaily), ("Per website visitor a day", s.SiteIpDaily), ("Platform a day", s.PlatformDaily) })
            if (v is < 0 or > 1_000_000) throw new AppException($"{n}: 0 (no limit) to 1,000,000.");
        s.MaxDays = Math.Clamp(s.MaxDays, 1, 30); s.MaxStopsPerDay = Math.Clamp(s.MaxStopsPerDay, 1, 12);
        s.FreePlans = s.FreePlans.Where(p => Enum.TryParse<PlanTier>(p, out _)).Distinct().ToList();
        foreach (var (m, r) in s.Rates)
        {
            if (m is not ("IN" or "AE" or "US")) throw new AppException($"Unknown market {m}.");
            if (r.FuelPerLitre < 0 || r.FoodPerPersonDay < 0 || r.HotelBudget < 0 || r.HotelMid < 0 || r.HotelPremium < 0 || r.ActivityPerPerson < 0) throw new AppException("Rates can't be negative.");
            if (r.KmPerLitre is <= 0 or > 100) throw new AppException("Km per litre: more than 0, up to 100.");
            r.OtherPercent = Math.Clamp(r.OtherPercent, 0, 100);
            r.Currency = m switch { "AE" => "AED", "US" => "USD", _ => "INR" };
        }
        var row = await db.SiteSettings.FirstOrDefaultAsync(x => x.Key == Key);
        if (row == null) db.SiteSettings.Add(new SiteSetting { Key = Key, Value = Json.Serialize(s) }); else row.Value = Json.Serialize(s);
        await db.SaveChangesAsync();
        cache.Remove("planner:settings");
        return await GetAsync(db, cache);
    }
}

// ---------------- DTOs ----------------
public record PlannerBudgetLine(string Key, string Label, decimal Amount, string Basis, bool Overridden);
public record PlannerBudgetDto(string Currency, List<PlannerBudgetLine> Lines, decimal Total, decimal? Budget, decimal? Difference, bool Over, string Note);
public record PlannerProposalDto(string Id, string Instruction, string Reply, List<PlanChange> Changes, decimal? NewTotal);
public record PlannerTripDto(string Key, string Channel, string Title, string? InputText, PlanTripSettings Settings, List<PlanDay> Days, PlannerBudgetDto Budget,
    string Status, DateTime CreatedAt, DateTime UpdatedAt, string MapsSource, bool Limited, bool CanEdit, bool Mine, PlannerProposalDto? Proposal,
    string? ContactName, int? CrmLeadId, int? InventoryId, double TotalKm, int TotalDriveMin, string? Notice = null, string? CreatedBy = null);
public record PlannerSummaryDto(string Key, string Title, string Channel, string Status, int Days, string? Start, List<string> Destinations, DateTime? StartDate,
    DateTime UpdatedAt, string? ContactName, string? ContactPhone, string? CreatedBy, int Stops);
public record PlannerCreateRequest(string? Text, List<string>? Answers = null, DateTime? StartDate = null, int? Adults = null, int? Children = null, decimal? Budget = null, string? Currency = null);
public record PlannerCreateResult(List<string>? Questions, PlannerTripDto? Trip);
public record PlanEditStop(string? Id, string PlaceId, string? Kind, int? Minutes, string? Note);
public record PlanEditDay(string? Title, string? Notes, string? HotelId, List<PlanEditStop>? Stops);
public record PlanEditSettings(DateTime? StartDate = null, bool ClearStartDate = false, int? Adults = null, int? Children = null, decimal? Budget = null, bool ClearBudget = false,
    string? Currency = null, double? MaxDriveHours = null, string? HotelLevel = null, List<string>? Interests = null, bool? ReturnToStart = null);
public record PlannerEditRequest(string? Title, PlanEditSettings? Settings, List<PlanEditDay>? Days, PlanBudgetOverrides? BudgetOverrides);
public record PlannerSearchRequest(string? Query, string? Kind, int? Day);
public record PlannerSearchResult(List<PlanPlace> Places, string Source, bool Limited);
public record PlannerTextRequest(string? Text);
public record PlannerDayRequest(int? Day, string? Text);
public record PlannerSaveRequest(string? Name, string? Phone, string? Email, string? Message);
public record PlannerMatchItem(int InventoryId, string Title, decimal? Price, string Currency, string? PriceNote, string Label, string? Link);
public record PlannerMatchGroup(InventoryCategory Category, string Label, List<PlannerMatchItem> Items, int More);
public record PlannerMatchesDto(int Day, string? Place, DateTime Date, List<PlannerMatchGroup> Groups, string? Note);
public record PlannerConfigDto(bool Enabled, string? Why, string MapsSource, bool MatchListings, bool ProductRequest, bool Package, string Pricing, decimal Price,
    string PriceUnit, bool FreeForYou, int DailyLimit, int UsedToday, int MaxDays, bool CanSell);
public record PlannerStatsDto(int TripsAgent, int TripsPublic, int TripsSite, int CreatedToday, int AiToday, int GoogleToday, int GoogleSharedToday, int GoogleSharedLimit,
    decimal ChargedThisMonth, string MapsSource, bool AiSimulated, string? AiWhy);

/// <summary>Who is using the planner: an agency (or one of its staff logins), a public visitor or a visitor on an agency website.</summary>
public record PlanViewer(string Channel, int? UserId, int? StaffId, string? Ip, Portal? Portal, PlanTier? Plan, string? Market, string? StaffRole, bool Admin = false);

public class PlannerService(AppDbContext db, IMemoryCache cache, PlannerMaps maps, AiService ai, ProductSearch search, CatalogService flights, PublicViewService publicView,
    InventoryWriter writer, CrmService crm, NotificationService notify, IConfiguration config, ILogger<PlannerService> log)
{
    public Task<PlannerSettings> SettingsAsync() => PlannerSettingsStore.GetAsync(db, cache);
    private static string Cut(string? s, int n) => s == null ? "" : s.Length <= n ? s : s[..n];
    private static string NewKey() => Guid.NewGuid().ToString("N");
    private static string NewStopId() => "s" + Guid.NewGuid().ToString("N")[..10];
    private static DateTime Today => DateTime.UtcNow.Date;

    // ---------------- Access & limits ----------------
    private static bool AudienceOn(PlannerSettings s, string channel) => channel switch { "agent" => s.Agents, "public" => s.Public, "site" => s.Sites, _ => false };

    private IQueryable<PlannerUsage> Mine(PlanViewer v) => v.Channel switch
    {
        "agent" => db.PlannerUsages.Where(u => u.UserId == v.UserId && u.Channel == "agent"),
        "site" => db.PlannerUsages.Where(u => u.Channel == "site" && u.Ip == v.Ip && u.SiteOwnerId == v.Portal!.OwnerId),
        _ => db.PlannerUsages.Where(u => u.Channel == "public" && u.Ip == v.Ip),
    };
    private static int LimitFor(PlannerSettings s, PlanViewer v) => v.Channel switch { "agent" => s.AgencyDaily, "site" => s.SiteIpDaily, _ => s.PublicIpDaily };

    public async Task<PlannerConfigDto> ConfigAsync(PlanViewer v)
    {
        var s = await SettingsAsync();
        string? why = !s.Enabled ? "The AI Travel Planner is switched off." : !AudienceOn(s, v.Channel) ? "The AI Travel Planner is not available here." : null;
        var used = await Mine(v).CountAsync(u => u.At >= Today && (u.Kind == "create" || u.Kind == "ai"));
        var free = v.Channel != "agent" || s.Pricing == "free" || (v.Plan != null && s.FreePlans.Contains(v.Plan.Value.ToString()));
        return new PlannerConfigDto(why == null, why, await maps.ModeAsync(), s.MatchListings, s.ProductRequest && v.Channel == "agent", s.Package && v.Channel == "agent",
            s.Pricing, s.Price, s.PriceUnit, free, LimitFor(s, v), used, s.MaxDays, v.Plan != null && PlanRules.CanCreateInventory(v.Plan.Value));
    }

    /// <summary>Switches, daily limits and (paid mode) the wallet check. Returns the amount to charge once the plan is made.</summary>
    private async Task<decimal> GateAsync(PlanViewer v, bool newTrip)
    {
        var s = await SettingsAsync();
        if (!s.Enabled) throw new AppException("The AI Travel Planner is switched off.", 404);
        if (!AudienceOn(s, v.Channel)) throw new AppException("The AI Travel Planner is not available here.", 404);
        if (v.StaffRole == nameof(StaffRole.ReadOnly)) throw new AppException("Your staff login is read-only.", 403);
        if (s.PlatformDaily > 0 && await db.PlannerUsages.CountAsync(u => u.At >= Today && (u.Kind == "create" || u.Kind == "ai")) >= s.PlatformDaily)
            throw new AppException("The trip planner is very busy today. Please try again tomorrow.", 429);
        var limit = LimitFor(s, v);
        if (limit > 0 && await Mine(v).CountAsync(u => u.At >= Today && (u.Kind == "create" || u.Kind == "ai")) >= limit)
            throw new AppException(v.Channel == "agent" ? $"You have used today's {limit} AI trip plans and assistant answers. Try again tomorrow, or edit the plan by hand."
                : $"You have used today's {limit} AI trip plans. Try again tomorrow, or edit the plan by hand.", 429);
        if (!newTrip || v.Channel != "agent" || s.Pricing != "paid" || s.Price <= 0 || (v.Plan != null && s.FreePlans.Contains(v.Plan.Value.ToString()))) return 0;
        if (s.PriceUnit == "month")
        {
            var month = new DateTime(DateTime.UtcNow.Year, DateTime.UtcNow.Month, 1, 0, 0, 0, DateTimeKind.Utc);
            if (await db.ServiceUsages.AnyAsync(u => u.UserId == v.UserId && u.Kind == UsageKind.Planner && u.CreatedAt >= month)) return 0;
        }
        var wallet = await db.SellerAccounts.AsNoTracking().Where(a => a.UserId == v.UserId).Select(a => (decimal?)a.WalletBalance).FirstOrDefaultAsync() ?? 0;
        if (wallet < s.Price)
            throw new AppException($"The AI Travel Planner costs ₹{s.Price:0.##} per {(s.PriceUnit == "month" ? "month" : "new trip")} on your plan. Add money to Wallet & Services, or upgrade to a plan that includes it.", 402);
        return s.Price;
    }

    private async Task RecordAsync(PlanViewer v, string kind, decimal charge)
    {
        if (charge > 0 && v.UserId is { } uid)
        {
            var acc = await db.SellerAccounts.FirstOrDefaultAsync(a => a.UserId == uid);
            if (acc == null || acc.WalletBalance < charge) throw new AppException("Your wallet balance changed. Add money to Wallet & Services and try again.", 402);
            acc.WalletBalance -= charge;
            var s = await SettingsAsync();
            db.ServiceUsages.Add(new ServiceUsage
            {
                UserId = uid, Kind = UsageKind.Planner, Amount = charge, Method = BillingMethod.Prepaid,
                Description = s.PriceUnit == "month" ? $"AI Travel Planner: {DateTime.UtcNow:MMMM yyyy}" : "AI Travel Planner: new trip",
            });
        }
        db.PlannerUsages.Add(new PlannerUsage { UserId = v.Channel == "agent" ? v.UserId : null, SiteOwnerId = v.Portal?.OwnerId, Ip = v.Channel == "agent" ? null : Cut(v.Ip, 64), Channel = v.Channel, Kind = kind, Charged = charge });
    }

    public async Task<PlannerTrip> TripAsync(string key, PlanViewer v, bool write)
    {
        if (string.IsNullOrWhiteSpace(key) || key.Length > 40) throw new AppException("Trip not found.", 404);
        var t = await db.PlannerTrips.FirstOrDefaultAsync(x => x.Key == key && x.DeletedAt == null) ?? throw new AppException("Trip not found.", 404);
        if (t.Channel == "agent")
        {
            if (v.Channel != "agent" || v.UserId != t.OwnerId) throw new AppException("Trip not found.", 404);
            if (write && v.StaffRole == nameof(StaffRole.ReadOnly)) throw new AppException("Your staff login is read-only.", 403);
        }
        else if (v.Channel == "agent")
        {
            // An agency reads (and copies) the trips travellers planned on its own website.
            if (t.Channel != "site" || t.SiteOwnerId != v.UserId || write) throw new AppException("Trip not found.", 404);
        }
        else if (t.Channel != v.Channel || (t.Channel == "site" && v.Portal?.OwnerId != t.SiteOwnerId)) throw new AppException("Trip not found.", 404);
        return t;
    }

    // ---------------- Reading / writing a trip ----------------
    private static PlanTripSettings SettingsOf(PlannerTrip t) => Json.Deserialize<PlanTripSettings>(t.SettingsJson) ?? new();
    private static List<PlanDay> DaysOf(PlannerTrip t) => Json.Deserialize<List<PlanDay>>(t.DaysJson) ?? [];
    private static PlanBudgetOverrides OverridesOf(PlannerTrip t) => Json.Deserialize<PlanBudgetOverrides>(t.BudgetJson) ?? new();

    public async Task<PlannerTripDto> DtoAsync(PlannerTrip t, PlanViewer v, string? notice = null)
    {
        var s = SettingsOf(t); var days = DaysOf(t);
        var prop = Json.Deserialize<PlanProposal>(t.ProposalJson);
        var mine = t.Channel == "agent" ? v.UserId == t.OwnerId : v.Channel != "agent";
        var canEdit = mine && v.StaffRole != nameof(StaffRole.ReadOnly);
        string? by = t.StaffId != null ? await db.StaffMembers.AsNoTracking().Where(x => x.Id == t.StaffId).Select(x => x.Name).FirstOrDefaultAsync() : null;
        return new PlannerTripDto(t.Key, t.Channel, t.Title, t.InputText, s, days, Budget(s, days, OverridesOf(t), await SettingsAsync()), t.Status, t.CreatedAt, t.UpdatedAt,
            t.MapsSource, t.Limited, canEdit, mine, prop == null ? null : new PlannerProposalDto(prop.Id, prop.Instruction, prop.Reply, prop.Changes, prop.NewTotal),
            t.ContactName, t.CrmLeadId, t.InventoryId, Math.Round(days.Sum(d => d.Km), 1), days.Sum(d => d.DriveMin), notice, by);
    }

    private async Task StoreAsync(PlannerTrip t, PlanTripSettings s, List<PlanDay> days)
    {
        t.SettingsJson = Json.Serialize(s); t.DaysJson = Json.Serialize(days); t.UpdatedAt = DateTime.UtcNow;
        t.Limited = maps.Limited; t.MapsSource = maps.Limited ? "list" : await maps.ModeAsync();
    }

    // ---------------- AI ----------------
    /// <summary>Asks the "planner" AI feature; when it's off, over a limit or fails, the simple rules read the words instead (never an error).</summary>
    private async Task<(JsonObject Json, string? Notice)> AskAsync(PlanViewer v, string system, string user, int tokens, Func<JsonObject?> rules)
    {
        try
        {
            var j = await ai.JsonAsync("planner", v.Channel == "agent" ? v.UserId : null, system, user, tokens, rules);
            if (j != null) return (j, null);
            return (rules() ?? new JsonObject(), "The AI could not answer just now, so a basic plan was made from your words.");
        }
        catch (AppException e)
        {
            return (rules() ?? new JsonObject(), $"AI is not available ({e.Message.TrimEnd('.')}), so a basic plan was made from your words.");
        }
    }

    // ---------------- Create ----------------
    public async Task<PlannerCreateResult> CreateAsync(PlanViewer v, PlannerCreateRequest r, bool sample = false)
    {
        var text = (r.Text ?? "").Trim();
        if (r.Answers is { Count: > 0 }) text += "\n" + string.Join("\n", r.Answers.Where(a => !string.IsNullOrWhiteSpace(a)).Take(6).Select(a => Cut(a.Trim(), 300)));
        if (text.Length < 5) throw new AppException("Describe your trip, e.g. \"5-day family trip from Chennai to Kerala, budget ₹35,000, waterfalls and sightseeing\".");
        if (text.Length > 4000) text = text[..4000];
        var charge = sample ? 0 : await GateAsync(v, newTrip: true);
        if (!sample) await PurgeDraftsAsync();
        var (json, notice) = sample ? (PlannerAi.Simulate(text, Today), null) : await AskAsync(v, PlannerAi.CreateSystem(Today.AddMinutes(330)), text, 3500, () => PlannerAi.Simulate(text, Today));
        var parsed = PlannerAi.ReadTrip(json);
        if (parsed.Questions.Count > 0 && (parsed.Destinations.Count == 0 || parsed.Days == null) && parsed.DayPlans.Count == 0)
        {
            if (!sample) { await RecordAsync(v, "ai", 0); await db.SaveChangesAsync(); }
            return new PlannerCreateResult(parsed.Questions, null);
        }
        if (parsed.Destinations.Count == 0 && parsed.DayPlans.All(d => d.Base == null))
            return new PlannerCreateResult(["Where would you like to go?"], null);
        var s = await SettingsAsync();
        var settings = new PlanTripSettings
        {
            Start = parsed.Start, Destinations = parsed.Destinations, StartDate = r.StartDate?.Date >= Today ? r.StartDate.Value.Date : parsed.StartDate,
            Adults = Math.Clamp(r.Adults ?? parsed.Adults, 1, 50), Children = Math.Clamp(r.Children ?? parsed.Children, 0, 50),
            Budget = r.Budget is > 0 ? r.Budget : parsed.Budget, Interests = parsed.Interests, MaxDriveHours = parsed.MaxDriveHours ?? 6,
            HotelLevel = parsed.HotelLevel ?? "mid", ReturnToStart = parsed.ReturnToStart && parsed.Start != null,
            Currency = (r.Currency ?? parsed.Currency ?? MarketCurrency(v.Market)) is var cur && cur is "AED" or "USD" or "INR" ? cur : "INR",
        };
        var days = await BuildAsync(settings, parsed, Math.Clamp(parsed.Days ?? parsed.DayPlans.Count, 1, s.MaxDays), s);
        var t = new PlannerTrip
        {
            Key = NewKey(), Channel = v.Channel, OwnerId = v.Channel == "agent" ? v.UserId : null, StaffId = v.StaffId, SiteOwnerId = v.Portal?.OwnerId, PortalId = v.Portal?.Id,
            Title = Cut(parsed.Title ?? $"Trip to {string.Join(", ", settings.Destinations.Take(2))}", 150), InputText = Cut(text, 4000),
            Status = v.Channel == "agent" ? "saved" : "draft", Ip = v.Channel == "agent" ? null : Cut(v.Ip, 64), MapsSource = await maps.ModeAsync(),
        };
        await StoreAsync(t, settings, days);
        db.PlannerTrips.Add(t);
        if (!sample) await RecordAsync(v, "create", charge);
        await db.SaveChangesAsync();
        return new PlannerCreateResult(parsed.Questions.Count > 0 ? parsed.Questions : null, await DtoAsync(t, v, notice ?? (maps.Limited ? LimitedNote : null)));
    }

    public const string LimitedNote = "Map search is limited right now: places come from our own list and distances are estimates.";
    private static string MarketCurrency(string? m) => m switch { "AE" => "AED", "US" => "USD", _ => "INR" };

    private async Task PurgeDraftsAsync()
    {
        var old = DateTime.UtcNow.AddDays(-7);
        var drafts = await db.PlannerTrips.Where(x => x.Status == "draft" && x.Channel != "agent" && x.UpdatedAt < old && x.DeletedAt == null).Take(200).ToListAsync();
        foreach (var d in drafts) d.DeletedAt = DateTime.UtcNow;
    }

    /// <summary>The AI's (or rules') day plans → real places (Google / simulated / our list), hotels near each night's base, routes.</summary>
    private async Task<List<PlanDay>> BuildAsync(PlanTripSettings st, PlanAiTrip parsed, int n, PlannerSettings s)
    {
        st.StartPlace = await maps.CityAsync(st.Start);
        if (st.StartPlace == null) { st.Start = null; st.ReturnToStart = false; }
        var dests = parsed.Destinations.Count > 0 ? parsed.Destinations : parsed.DayPlans.Select(d => d.Base).OfType<string>().Distinct().ToList();
        var destPlaces = new List<(string Name, PlanPlace Place)>();
        foreach (var d in dests.Take(8)) if (await maps.CityAsync(d) is { } p) destPlaces.Add((d, p));
        var days = new List<PlanDay>();
        var used = new HashSet<string>();
        PlanPlace? lastBase = null;
        for (var d = 1; d <= n; d++)
        {
            var plan = parsed.DayPlans.FirstOrDefault(x => x.Day == d) ?? (parsed.DayPlans.Count >= d && parsed.DayPlans[d - 1].Day == 0 ? parsed.DayPlans[d - 1] : null);
            var lastReturn = d == n && n > 1 && st.ReturnToStart && st.StartPlace != null;
            var day = new PlanDay { Day = d, Title = plan?.Title, Notes = plan?.Notes, Date = st.StartDate?.AddDays(d - 1) };
            if (lastReturn) { day.Base = st.Start; day.BasePlace = st.StartPlace; }
            else
            {
                var name = plan?.Base;
                PlanPlace? bp = name != null ? (destPlaces.FirstOrDefault(x => x.Name.Equals(name, StringComparison.OrdinalIgnoreCase)).Place ?? await maps.CityAsync(name)) : null;
                if (bp == null && destPlaces.Count > 0)
                {
                    var span = Math.Max(1, st.ReturnToStart ? n - 1 : n);
                    var pick = destPlaces[Math.Min((d - 1) * destPlaces.Count / span, destPlaces.Count - 1)];
                    bp = pick.Place; name = pick.Name;
                }
                bp ??= lastBase;
                day.BasePlace = bp; day.Base = bp?.Name ?? name;
            }
            var from = d == 1 ? st.StartPlace ?? day.BasePlace : days[^1].Hotel ?? days[^1].BasePlace;
            foreach (var a in (plan?.Stops ?? []).Take(s.MaxStopsPerDay))
                if (await ResolveStopAsync(a, day.BasePlace, from, used) is { } stop) day.Stops.Add(stop);
            if (!lastReturn && !(d == n && n > 1 && st.StartPlace == null) && day.BasePlace != null) day.Hotel = await HotelAsync(day.BasePlace, st.HotelLevel, used);
            if (day.BasePlace != null) lastBase = day.BasePlace;
            days.Add(day);
        }
        // The last day of a trip without a start place ends where it is: no hotel that night, like a departure day.
        await RouteAllAsync(st, days, optimize: true);
        return days;
    }

    private async Task<PlanStop?> ResolveStopAsync(PlanAiStop a, PlanPlace? basePlace, PlanPlace? from, HashSet<string> used)
    {
        var kind = PlannerAi.Kind(a.Kind);
        var center = basePlace ?? from;
        if (center == null) return null;
        List<PlanPlace> found;
        if (kind == "break" && from != null && basePlace != null && Places.Km(from.Lat, from.Lng, basePlace.Lat, basePlace.Lng) > 60)
        {
            // A rest / meal break half way on a long drive.
            var midLat = (from.Lat + basePlace.Lat) / 2; var midLng = (from.Lng + basePlace.Lng) / 2;
            (found, _) = await maps.NearbyAsync(midLat, midLng, 25, "restaurant", 5);
            center = new PlanPlace("mid", "mid", midLat, midLng);
        }
        else
        {
            var q = a.Name;
            if (a.Area != null && !q.Contains(a.Area, StringComparison.OrdinalIgnoreCase)) q += " " + a.Area;
            else if (a.Area == null && basePlace != null && !q.Contains(basePlace.Name, StringComparison.OrdinalIgnoreCase)) q += " near " + basePlace.Name;
            (found, _) = await maps.SearchAsync(q, (center.Lat, center.Lng), 50, null, 3);
        }
        var hit = found.FirstOrDefault(p => !Used(used, p) && Places.Km(center.Lat, center.Lng, p.Lat, p.Lng) <= 150 && !(p.Source == "list" && p.Type == "city"));
        if (hit == null) return null;
        Use(used, hit);
        return new PlanStop { Id = NewStopId(), Kind = kind, Place = hit, Minutes = a.Minutes ?? (kind is "break" ? 45 : kind is "restaurant" ? 60 : 90), Note = a.Note };
    }

    private async Task<PlanPlace?> HotelAsync(PlanPlace basePlace, string level, HashSet<string>? used = null)
    {
        var words = level switch { "budget" => "budget hotel", "premium" => "luxury hotel", _ => "hotel" };
        var (found, _) = await maps.SearchAsync($"{words} in {basePlace.Name}", (basePlace.Lat, basePlace.Lng), 15, "lodging", 3);
        var hit = found.FirstOrDefault(p => used == null || !Used(used, p));
        if (hit != null && used != null) Use(used, hit);
        return hit;
    }

    // ---------------- Routes ----------------
    private async Task RouteAllAsync(PlanTripSettings st, List<PlanDay> days, bool optimize, int? onlyDay = null)
    {
        for (var i = 0; i < days.Count; i++)
        {
            var d = days[i];
            d.Day = i + 1;
            d.Date = st.StartDate?.AddDays(i);
            var lastReturn = i == days.Count - 1 && days.Count > 1 && st.ReturnToStart && st.StartPlace != null;
            var from = i == 0 ? st.StartPlace ?? d.BasePlace ?? d.Stops.FirstOrDefault()?.Place : days[i - 1].To ?? days[i - 1].Hotel ?? days[i - 1].BasePlace;
            var to = lastReturn ? st.StartPlace : d.Hotel ?? d.BasePlace ?? d.Stops.LastOrDefault()?.Place ?? from;
            d.From = from; d.To = to;
            if (onlyDay != null && onlyDay != d.Day) continue;
            if (from == null || to == null) { d.Km = 0; d.DriveMin = 0; d.EndKm = null; d.EndMin = null; continue; }
            var pts = new List<PlanPlace> { from }; pts.AddRange(d.Stops.Select(x => x.Place)); pts.Add(to);
            var r = await maps.RouteAsync(pts, optimize);
            if (r.Order.Count == d.Stops.Count) d.Stops = r.Order.Select(o => d.Stops[o]).ToList();
            for (var k = 0; k < d.Stops.Count && k < r.Legs.Count; k++) { d.Stops[k].LegKm = r.Legs[k].Km; d.Stops[k].LegMin = r.Legs[k].Minutes; }
            d.EndKm = r.Legs.Count > 0 ? r.Legs[^1].Km : 0; d.EndMin = r.Legs.Count > 0 ? r.Legs[^1].Minutes : 0;
            d.Km = Math.Round(r.Legs.Sum(l => l.Km), 1); d.DriveMin = r.Legs.Sum(l => l.Minutes);
            d.VisitMin = d.Stops.Sum(x => x.Minutes);
            d.Polyline = r.Polyline;
            d.OverLimit = d.DriveMin > st.MaxDriveHours * 60;
        }
    }

    public async Task<PlannerTripDto> RouteAsync(string key, PlanViewer v, bool optimize, int? day)
    {
        var t = await TripAsync(key, v, write: true);
        var st = SettingsOf(t); var days = DaysOf(t);
        await RouteAllAsync(st, days, optimize, day);
        await StoreAsync(t, st, days);
        await db.SaveChangesAsync();
        return await DtoAsync(t, v, maps.Limited ? LimitedNote : optimize ? "Stops reordered for the shortest drive." : null);
    }

    // ---------------- Manual edits ----------------
    /// <summary>A place the screen sends: one already in this trip, one a search just gave, or one Google / our list knows by its id. Anything else is dropped.</summary>
    private async Task<PlanPlace?> PlaceAsync(string? id, Dictionary<string, PlanPlace> inTrip)
    {
        if (string.IsNullOrWhiteSpace(id)) return null;
        if (inTrip.TryGetValue(id, out var p)) return p;
        return await maps.ResolveIdAsync(id);
    }

    private static Dictionary<string, PlanPlace> PlacesIn(PlanTripSettings st, IEnumerable<PlanDay> days)
    {
        var d = new Dictionary<string, PlanPlace>();
        if (st.StartPlace != null) d[st.StartPlace.Id] = st.StartPlace;
        foreach (var day in days)
        {
            if (day.Hotel != null) d[day.Hotel.Id] = day.Hotel;
            if (day.BasePlace != null) d[day.BasePlace.Id] = day.BasePlace;
            foreach (var s in day.Stops) d[s.Place.Id] = s.Place;
        }
        return d;
    }

    public async Task<PlannerTripDto> EditAsync(string key, PlanViewer v, PlannerEditRequest r)
    {
        var t = await TripAsync(key, v, write: true);
        var s = await SettingsAsync();
        var st = SettingsOf(t); var old = DaysOf(t);
        if (r.Title is { } title) { title = title.Trim(); if (title.Length == 0) throw new AppException("Give the trip a name."); t.Title = Cut(title, 150); }
        if (r.Settings is { } e)
        {
            if (e.ClearStartDate) st.StartDate = null;
            else if (e.StartDate is { } sd) { if (sd.Date < Today) throw new AppException("The start date can't be in the past."); st.StartDate = sd.Date; }
            if (e.Adults is { } a) st.Adults = Math.Clamp(a, 1, 50);
            if (e.Children is { } c) st.Children = Math.Clamp(c, 0, 50);
            if (e.ClearBudget) st.Budget = null; else if (e.Budget is { } b) { if (b <= 0) throw new AppException("The budget must be more than 0."); st.Budget = Math.Round(b, 2); }
            if (e.Currency is "INR" or "AED" or "USD") st.Currency = e.Currency;
            if (e.MaxDriveHours is { } h) st.MaxDriveHours = Math.Clamp(h, 1, 16);
            if (PlannerAi.Level(e.HotelLevel) is { } lv) st.HotelLevel = lv;
            if (e.Interests != null) st.Interests = e.Interests.Where(x => !string.IsNullOrWhiteSpace(x)).Take(10).Select(x => Cut(x.Trim(), 40)).ToList();
            if (e.ReturnToStart is { } rt) st.ReturnToStart = rt && st.StartPlace != null;
        }
        var days = old;
        if (r.Days != null)
        {
            if (r.Days.Count is < 1 || r.Days.Count > s.MaxDays) throw new AppException($"A trip has 1 to {s.MaxDays} days.");
            var known = PlacesIn(st, old);
            var oldStops = old.SelectMany(d => d.Stops).ToDictionary(x => x.Id);
            days = [];
            var dropped = 0;
            for (var i = 0; i < r.Days.Count; i++)
            {
                var ed = r.Days[i];
                var prev = i < old.Count ? old[i] : null;
                var day = new PlanDay { Day = i + 1, Title = ed.Title is { } dt ? Cut(dt.Trim(), 120) : prev?.Title, Notes = ed.Notes is { } dn ? Cut(dn.Trim(), 600) : prev?.Notes,
                    Base = prev?.Base ?? old.LastOrDefault()?.Base, BasePlace = prev?.BasePlace ?? old.LastOrDefault()?.BasePlace };
                day.Hotel = ed.HotelId == null ? null : await PlaceAsync(ed.HotelId, known);
                foreach (var es in (ed.Stops ?? []).Take(s.MaxStopsPerDay))
                {
                    var place = await PlaceAsync(es.PlaceId, known);
                    if (place == null) { dropped++; continue; }
                    var keep = es.Id != null && oldStops.TryGetValue(es.Id, out var o) && o.Place.Id == place.Id ? o : null;
                    day.Stops.Add(new PlanStop
                    {
                        Id = keep?.Id ?? NewStopId(), Place = place, Kind = PlannerAi.Kind(es.Kind ?? keep?.Kind),
                        Minutes = Math.Clamp(es.Minutes ?? keep?.Minutes ?? 60, 10, 720), Note = es.Note is { } n ? Cut(n.Trim(), 300) : keep?.Note,
                    });
                }
                days.Add(day);
            }
            if (dropped > 0) log.LogInformation("Planner: {N} unknown place(s) dropped from trip {Key}", dropped, t.Key);
        }
        if (r.BudgetOverrides != null)
        {
            var o = r.BudgetOverrides;
            foreach (var x in new[] { o.Fuel, o.Hotel, o.Food, o.Activities, o.Other }) if (x is < 0) throw new AppException("Amounts can't be negative.");
            t.BudgetJson = Json.Serialize(o);
        }
        await RouteAllAsync(st, days, optimize: false);
        await StoreAsync(t, st, days);
        t.ProposalJson = null; // a hand edit replaces any pending assistant proposal
        await db.SaveChangesAsync();
        return await DtoAsync(t, v, maps.Limited ? LimitedNote : null);
    }

    // ---------------- Search places (hotels, attractions, restaurants, stops along the route) ----------------
    public async Task<PlannerSearchResult> SearchAsync(string key, PlanViewer v, PlannerSearchRequest r)
    {
        var t = await TripAsync(key, v, write: false);
        var days = DaysOf(t); var st = SettingsOf(t);
        var day = r.Day is { } dn && dn >= 1 && dn <= days.Count ? days[dn - 1] : null;
        var kind = (r.Kind ?? "").Trim().ToLowerInvariant();
        var query = (r.Query ?? "").Trim();
        var center = day?.BasePlace ?? day?.To ?? days.FirstOrDefault()?.BasePlace ?? st.StartPlace;
        if (center == null) return new PlannerSearchResult([], await maps.ModeAsync(), maps.Limited);
        List<PlanPlace> list; string source;
        if (query.Length >= 2)
        {
            var type = PlannerMaps.Kinds.TryGetValue(kind, out var k) ? k.Type : null;
            (list, source) = await maps.SearchAsync(query.Contains(center.Name, StringComparison.OrdinalIgnoreCase) ? query : $"{query} near {center.Name}", (center.Lat, center.Lng), 40, type, 8);
        }
        else
        {
            if (!PlannerMaps.Kinds.ContainsKey(kind)) kind = "attraction";
            // Along the day's route: around its start, middle and end.
            var pts = day == null ? [center] : new[] { day.From, day.Stops.Count > 0 ? day.Stops[day.Stops.Count / 2].Place : null, day.To ?? center }.OfType<PlanPlace>().DistinctBy(p => p.Id).ToArray();
            list = []; source = "list";
            foreach (var p in pts.Take(3))
            {
                var (found, src) = await maps.NearbyAsync(p.Lat, p.Lng, kind == "hotel" ? 10 : 25, kind, 6);
                source = src; list.AddRange(found);
            }
            list = list.DistinctBy(p => p.Id).Take(12).ToList();
        }
        return new PlannerSearchResult(list, source, maps.Limited);
    }

    // ---------------- Regenerate ----------------
    public async Task<PlannerTripDto> RegenerateAsync(string key, PlanViewer v, PlannerDayRequest r)
    {
        var t = await TripAsync(key, v, write: true);
        await GateAsync(v, newTrip: false);
        var s = await SettingsAsync();
        var st = SettingsOf(t); var days = DaysOf(t);
        string? notice;
        if (r.Day is { } dn)
        {
            if (dn < 1 || dn > days.Count) throw new AppException("No such day.");
            var day = days[dn - 1];
            st.Seed++;
            var seed = st.Seed;
            var avoid = days.SelectMany(d => d.Stops).Select(x => x.Place.Name).Take(40).ToList();
            var extra = string.IsNullOrWhiteSpace(r.Text) ? "" : $"\nWishes for this day: {Cut(r.Text.Trim(), 500)}";
            var (json, n) = await AskAsync(v, PlannerAi.DaySystem(dn, day.Base, avoid), $"Trip: {t.Title}. Interests: {string.Join(", ", st.Interests)}. Travellers: {st.Adults} adults, {st.Children} children.{extra}", 1500,
                () => PlannerAi.SimulateDay(dn, day.Base, seed));
            notice = n;
            var plan = PlannerAi.ReadDay(json);
            var used = new HashSet<string>(); foreach (var x in days.Where(d => d.Day != dn).SelectMany(d => d.Stops)) Use(used, x.Place);
            var from = dn == 1 ? st.StartPlace ?? day.BasePlace : days[dn - 2].Hotel ?? days[dn - 2].BasePlace;
            var stops = new List<PlanStop>();
            foreach (var a in plan.Stops.Take(s.MaxStopsPerDay)) if (await ResolveStopAsync(a, day.BasePlace, from, used) is { } stop) stops.Add(stop);
            if (stops.Count == 0) throw new AppException(maps.Limited ? "No new places were found for this day (map search is limited right now). Add places by hand." : "No new places were found for this day. Try again or add places by hand.");
            day.Stops = stops;
            if (plan.Title != null) day.Title = plan.Title;
            day.Notes = plan.Notes ?? day.Notes;
            await RouteAllAsync(st, days, optimize: true, onlyDay: dn);
            await RouteAllAsync(st, days, optimize: false, onlyDay: dn + 1 <= days.Count ? dn + 1 : null);
        }
        else
        {
            var text = (t.InputText ?? t.Title) + (string.IsNullOrWhiteSpace(r.Text) ? "" : "\n" + Cut(r.Text.Trim(), 500));
            var (json, n) = await AskAsync(v, PlannerAi.CreateSystem(Today.AddMinutes(330)), text, 3500, () => PlannerAi.Simulate(text, Today));
            notice = n;
            var parsed = PlannerAi.ReadTrip(json);
            if (parsed.Destinations.Count == 0 && parsed.DayPlans.Count == 0) throw new AppException(parsed.Questions.FirstOrDefault() ?? "The plan could not be made again. Add more details.");
            if (parsed.HotelLevel != null) st.HotelLevel = parsed.HotelLevel;
            st.Interests = parsed.Interests.Count > 0 ? parsed.Interests : st.Interests;
            if (parsed.Start != null) { st.Start = parsed.Start; st.ReturnToStart = parsed.ReturnToStart; }
            st.Destinations = parsed.Destinations.Count > 0 ? parsed.Destinations : st.Destinations;
            days = await BuildAsync(st, parsed, Math.Clamp(parsed.Days ?? days.Count, 1, s.MaxDays), s);
            t.InputText = Cut(text, 4000);
        }
        await StoreAsync(t, st, days);
        t.ProposalJson = null;
        await RecordAsync(v, "ai", 0);
        await db.SaveChangesAsync();
        return await DtoAsync(t, v, notice ?? (maps.Limited ? LimitedNote : null));
    }

    // ---------------- Assistant: proposal → diff → apply / discard ----------------
    public async Task<PlannerTripDto> AssistAsync(string key, PlanViewer v, string? instruction)
    {
        var t = await TripAsync(key, v, write: true);
        instruction = (instruction ?? "").Trim();
        if (instruction.Length < 3) throw new AppException("Tell the assistant what to change, e.g. \"Add a waterfall near the route\".");
        if (instruction.Length > 1000) instruction = instruction[..1000];
        await GateAsync(v, newTrip: false);
        var st = SettingsOf(t); var days = DaysOf(t);
        var s = await SettingsAsync();
        var oldBudget = Budget(st, days, OverridesOf(t), s);
        var stops = days.SelectMany(d => d.Stops.Select(x => (d.Day, x.Id, x.Place.Name, x.Kind))).ToList();
        var summary = new StringBuilder();
        summary.AppendLine($"Trip: {t.Title}. {st.Adults} adults, {st.Children} children. Hotel level: {st.HotelLevel}. Max driving a day: {st.MaxDriveHours} h. Estimated total: {oldBudget.Currency} {oldBudget.Total:0}{(st.Budget != null ? $" (budget {st.Budget:0})" : "")}.");
        if (st.Start != null) summary.AppendLine($"Starts at {st.Start}{(st.ReturnToStart ? " and returns there" : "")}.");
        foreach (var d in days)
            summary.AppendLine($"Day {d.Day} ({d.Base}; drive {d.DriveMin / 60}h {d.DriveMin % 60}m, {d.Km:0} km; stay: {d.Hotel?.Name ?? "none"}): " + string.Join("; ", d.Stops.Select(x => $"[{x.Id}] {x.Place.Name} ({x.Kind})")));
        var (json, notice) = await AskAsync(v, PlannerAi.AssistantSystem, summary + "\nInstruction: " + instruction, 1500, () => PlannerAi.SimulateAssistant(instruction, stops));
        var (reply, ops) = PlannerAi.ReadOps(json);
        var nst = Json.Deserialize<PlanTripSettings>(Json.Serialize(st))!; var ndays = Json.Deserialize<List<PlanDay>>(Json.Serialize(days))!;
        var notes = new List<string>();
        foreach (var op in ops.Take(10)) notes.AddRange(await ApplyOpAsync(op, nst, ndays, s));
        await RouteAllAsync(nst, ndays, optimize: false);
        var newBudget = Budget(nst, ndays, OverridesOf(t), s);
        var changes = Diff(st, days, nst, ndays, oldBudget, newBudget);
        var prop = new PlanProposal
        {
            Id = Guid.NewGuid().ToString("N")[..12], Instruction = instruction, Reply = string.Join(" ", new[] { reply }.Concat(notes).Where(x => !string.IsNullOrWhiteSpace(x))).Trim(),
            Settings = nst, Days = ndays, Changes = changes, NewTotal = newBudget.Total,
        };
        if (prop.Reply.Length == 0) prop.Reply = changes.Count > 0 ? "Here are the changes I suggest." : "I couldn't find a change to make for that. Try saying it another way.";
        t.ProposalJson = changes.Count > 0 ? Json.Serialize(prop) : null;
        await RecordAsync(v, "ai", 0);
        await db.SaveChangesAsync();
        var dto = await DtoAsync(t, v, notice);
        return changes.Count > 0 ? dto : dto with { Proposal = new PlannerProposalDto(prop.Id, prop.Instruction, prop.Reply, [], null) };
    }

    public async Task<PlannerTripDto> DecideAsync(string key, PlanViewer v, string proposalId, bool apply)
    {
        var t = await TripAsync(key, v, write: true);
        var prop = Json.Deserialize<PlanProposal>(t.ProposalJson);
        if (prop == null || prop.Id != proposalId) throw new AppException("This proposal is no longer open. Ask the assistant again.", 409);
        if (apply) { t.SettingsJson = Json.Serialize(prop.Settings); t.DaysJson = Json.Serialize(prop.Days); }
        t.ProposalJson = null; t.UpdatedAt = DateTime.UtcNow;
        await db.SaveChangesAsync();
        return await DtoAsync(t, v, apply ? $"Applied {prop.Changes.Count} change(s)." : "Proposal discarded.");
    }

    private async Task<List<string>> ApplyOpAsync(PlanAiOp op, PlanTripSettings st, List<PlanDay> days, PlannerSettings s)
    {
        var notes = new List<string>();
        var used = new HashSet<string>(); foreach (var x in days.SelectMany(d => d.Stops)) Use(used, x.Place);
        (PlanDay Day, int Index)? Find(string? id)
        {
            for (var i = 0; i < days.Count; i++) { var k = days[i].Stops.FindIndex(x => x.Id == id); if (k >= 0) return (days[i], k); }
            return null;
        }
        PlanDay? DayN(int? n) => n is { } x && x >= 1 && x <= days.Count ? days[x - 1] : null;
        switch (op.Op.ToLowerInvariant())
        {
            case "add":
            {
                if (op.Name == null) break;
                var kind = PlannerAi.Kind(op.Kind ?? op.Name);
                var targets = DayN(op.Day) is { } one ? [one] : days.Where(d => !(d.Day == days.Count && days.Count > 1 && st.ReturnToStart)).Take(6).ToList();
                (PlanDay Day, int Pos, PlanPlace Place, double Cost)? best = null;
                foreach (var d in targets)
                {
                    if (d.Stops.Count >= s.MaxStopsPerDay) continue;
                    var pts = new[] { d.From, d.Stops.Count > 0 ? d.Stops[d.Stops.Count / 2].Place : null, d.To ?? d.BasePlace }.OfType<PlanPlace>().DistinctBy(p => p.Id).Take(3);
                    foreach (var p in pts)
                    {
                        var q = op.Area != null ? $"{op.Name} {op.Area}" : $"{op.Name} near {d.Base ?? p.Name}";
                        var (found, _) = await maps.SearchAsync(q, (p.Lat, p.Lng), 30, null, 4);
                        foreach (var c in found.Where(c => !Used(used, c) && !(c.Source == "list" && c.Type == "city")))
                        {
                            var (pos, cost) = Insertion(d, c);
                            if (best == null || cost < best.Value.Cost) best = (d, pos, c, cost);
                        }
                    }
                }
                if (best is { } b)
                {
                    b.Day.Stops.Insert(b.Pos, new PlanStop { Id = NewStopId(), Kind = kind, Place = b.Place, Minutes = kind == "restaurant" ? 60 : 75, Note = "Added by the assistant." });
                    Use(used, b.Place);
                }
                else notes.Add($"No {op.Name} was found near the route{(maps.Limited ? " (map search is limited right now)" : "")}.");
                break;
            }
            case "remove":
                if (Find(op.Stop) is { } r) r.Day.Stops.RemoveAt(r.Index);
                break;
            case "move":
                if (Find(op.Stop) is { } m && DayN(op.Day) is { } to)
                {
                    var stop = m.Day.Stops[m.Index]; m.Day.Stops.RemoveAt(m.Index);
                    to.Stops.Insert(Math.Clamp(op.Index ?? to.Stops.Count, 0, to.Stops.Count), stop);
                }
                break;
            case "replace":
                if (Find(op.Stop) is { } rp)
                {
                    var old = rp.Day.Stops[rp.Index];
                    var q = (op.Name ?? old.Kind) + (op.Area != null ? " " + op.Area : $" near {rp.Day.Base ?? old.Place.Name}");
                    var (found, _) = await maps.SearchAsync(q, (old.Place.Lat, old.Place.Lng), 30, null, 5);
                    var c = found.FirstOrDefault(x => !Used(used, x) && x.Id != old.Place.Id && !(x.Source == "list" && x.Type == "city"));
                    if (c != null) { old.Place = c; old.Kind = PlannerAi.Kind(op.Kind ?? old.Kind); old.Note = "Replaced by the assistant."; Use(used, c); }
                    else notes.Add($"No other place was found to replace {old.Place.Name}.");
                }
                break;
            case "hotel":
                if (DayN(op.Day) is { BasePlace: not null } hd && !(hd.Day == days.Count && days.Count > 1 && st.ReturnToStart && st.StartPlace != null))
                    hd.Hotel = await HotelAsync(hd.BasePlace, op.Level ?? st.HotelLevel) ?? hd.Hotel;
                break;
            case "hotellevel":
                if (op.Level != null)
                {
                    st.HotelLevel = op.Level;
                    foreach (var d in days.Where(d => d.Hotel != null && d.BasePlace != null)) d.Hotel = await HotelAsync(d.BasePlace!, op.Level) ?? d.Hotel;
                }
                break;
            case "title":
                if (DayN(op.Day) is { } td && op.Title != null) td.Title = op.Title;
                break;
            case "reducedrive":
                if (DayN(op.Day) is { } rd && rd.Stops.Count > 0 && rd.From != null && rd.To != null)
                {
                    // The stop that adds the most driving (in + out − straight past it).
                    var pts = new List<PlanPlace> { rd.From }; pts.AddRange(rd.Stops.Select(x => x.Place)); pts.Add(rd.To);
                    var worst = Enumerable.Range(0, rd.Stops.Count).OrderByDescending(k => Km(pts[k], pts[k + 1]) + Km(pts[k + 1], pts[k + 2]) - Km(pts[k], pts[k + 2])).First();
                    rd.Stops.RemoveAt(worst);
                }
                else notes.Add("That day has no stop to drop; try a stay closer to the route.");
                break;
        }
        return notes;
    }

    /// <summary>A place already in the trip (same id, or the same name: one place is never planned twice).</summary>
    private static bool Used(HashSet<string> used, PlanPlace p) => used.Contains(p.Id) || used.Contains("n:" + p.Name.ToLowerInvariant());
    private static void Use(HashSet<string> used, PlanPlace p) { used.Add(p.Id); used.Add("n:" + p.Name.ToLowerInvariant()); }
    private static double Km(PlanPlace a, PlanPlace b) => Places.Km(a.Lat, a.Lng, b.Lat, b.Lng);
    private static (int Pos, double Cost) Insertion(PlanDay d, PlanPlace c)
    {
        var pts = new List<PlanPlace?> { d.From }; pts.AddRange(d.Stops.Select(x => x.Place)); pts.Add(d.To ?? d.BasePlace);
        var best = (Pos: d.Stops.Count, Cost: double.MaxValue);
        for (var i = 0; i < pts.Count - 1; i++)
        {
            var a = pts[i]; var b = pts[i + 1];
            if (a == null || b == null) continue;
            var cost = Km(a, c) + Km(c, b) - Km(a, b);
            if (cost < best.Cost) best = (i, cost);
        }
        if (best.Cost == double.MaxValue && d.BasePlace != null) best = (d.Stops.Count, Km(d.BasePlace, c));
        return best;
    }

    private static string Hm(int min) => min >= 60 ? $"{min / 60}h {min % 60:00}m" : $"{min} min";

    public static List<PlanChange> Diff(PlanTripSettings os, List<PlanDay> od, PlanTripSettings ns, List<PlanDay> nd, PlannerBudgetDto ob, PlannerBudgetDto nb)
    {
        var list = new List<PlanChange>();
        var o = od.SelectMany(d => d.Stops.Select((s, i) => (d.Day, i, s))).ToDictionary(x => x.s.Id);
        var n = nd.SelectMany(d => d.Stops.Select((s, i) => (d.Day, i, s))).ToDictionary(x => x.s.Id);
        foreach (var (id, x) in o.Where(kv => !n.ContainsKey(kv.Key))) list.Add(new PlanChange("removed", x.Day, $"Removed {x.s.Place.Name} (day {x.Day})"));
        foreach (var (id, x) in n.Where(kv => !o.ContainsKey(kv.Key))) list.Add(new PlanChange("added", x.Day, $"Added {x.s.Place.Name} to day {x.Day}"));
        foreach (var (id, x) in n.Where(kv => o.ContainsKey(kv.Key)))
        {
            var was = o[id];
            if (was.s.Place.Id != x.s.Place.Id) list.Add(new PlanChange("changed", x.Day, $"Day {x.Day}: {was.s.Place.Name} → {x.s.Place.Name}"));
            else if (was.Day != x.Day) list.Add(new PlanChange("moved", x.Day, $"Moved {x.s.Place.Name} from day {was.Day} to day {x.Day}"));
        }
        if (os.HotelLevel != ns.HotelLevel) list.Add(new PlanChange("changed", null, $"Hotel level: {os.HotelLevel} → {ns.HotelLevel}"));
        for (var i = 0; i < nd.Count; i++)
        {
            var a = i < od.Count ? od[i] : null; var b = nd[i];
            if (a?.Hotel?.Id != b.Hotel?.Id && b.Hotel != null) list.Add(new PlanChange("changed", b.Day, $"Day {b.Day} stay: {a?.Hotel?.Name ?? "none"} → {b.Hotel.Name}"));
            if (a != null && a.Title != b.Title && b.Title != null) list.Add(new PlanChange("changed", b.Day, $"Day {b.Day} title: {b.Title}"));
            if (a != null && Math.Abs(a.DriveMin - b.DriveMin) >= 10 && list.Any(c => c.Day == b.Day || c.Day == b.Day + 1))
                list.Add(new PlanChange("info", b.Day, $"Day {b.Day} driving: {Hm(a.DriveMin)} → {Hm(b.DriveMin)}"));
        }
        if (list.Any(c => c.Type != "info") && Math.Abs(ob.Total - nb.Total) >= 1) list.Add(new PlanChange("info", null, $"Estimated total: {ob.Currency} {ob.Total:N0} → {nb.Total:N0}"));
        return list;
    }

    // ---------------- Budget (estimates only) ----------------
    public static PlannerBudgetDto Budget(PlanTripSettings st, List<PlanDay> days, PlanBudgetOverrides o, PlannerSettings s)
    {
        var market = st.Currency switch { "AED" => "AE", "USD" => "US", _ => "IN" };
        var r = s.Rates.TryGetValue(market, out var rr) ? rr : PlannerSettings.DefaultRates()["IN"];
        var persons = st.Adults + st.Children;
        var rooms = Math.Max(1, (int)Math.Ceiling(st.Adults / 2.0));
        var vehicles = persons <= 5 ? 1 : (int)Math.Ceiling(persons / 7.0);
        var km = days.Sum(d => d.Km);
        decimal Rate(PlanDay d) => (d.Hotel?.PriceLevel switch
        {
            "PRICE_LEVEL_INEXPENSIVE" => "budget", "PRICE_LEVEL_MODERATE" => "mid", "PRICE_LEVEL_EXPENSIVE" or "PRICE_LEVEL_VERY_EXPENSIVE" => "premium", _ => st.HotelLevel,
        }) switch { "budget" => r.HotelBudget, "premium" => r.HotelPremium, _ => r.HotelMid };
        var nightsDays = days.Count > 1 ? days.Take(days.Count - 1).ToList() : [];
        var hotel = nightsDays.Sum(d => Rate(d)) * rooms;
        var fuel = Math.Round((decimal)(km / Math.Max(1, r.KmPerLitre)) * r.FuelPerLitre * vehicles);
        var food = Math.Round((st.Adults + st.Children * 0.5m) * days.Count * r.FoodPerPersonDay);
        var paidStops = days.SelectMany(d => d.Stops).Count(x => x.Kind is "attraction" or "activity" or "museum" or "park" or "family" or "waterfall" or "viewpoint" or "beach" or "temple" or "shopping");
        var acts = paidStops * persons * r.ActivityPerPerson;
        var lines = new List<PlannerBudgetLine>
        {
            new("fuel", "Fuel", o.Fuel ?? fuel, $"{km:N0} km ÷ {r.KmPerLitre:0.#} km per litre × {r.Currency} {r.FuelPerLitre:0.##}{(vehicles > 1 ? $" × {vehicles} vehicles" : "")}", o.Fuel != null),
            new("hotel", "Accommodation", o.Hotel ?? hotel, $"{nightsDays.Count} night(s) × {rooms} room(s), {st.HotelLevel} level", o.Hotel != null),
            new("food", "Food", o.Food ?? food, $"{persons} traveller(s) × {days.Count} day(s) × {r.Currency} {r.FoodPerPersonDay:0} (children half)", o.Food != null),
            new("activities", "Activities & entry", o.Activities ?? acts, $"{paidStops} stop(s) × {persons} × {r.Currency} {r.ActivityPerPerson:0}", o.Activities != null),
        };
        var sub = lines.Sum(l => l.Amount);
        lines.Add(new("other", "Other (tolls, parking, tips)", o.Other ?? Math.Round(sub * r.OtherPercent / 100m), $"{r.OtherPercent}% of the above", o.Other != null));
        var total = lines.Sum(l => l.Amount);
        decimal? diff = st.Budget != null ? st.Budget - total : null;
        return new PlannerBudgetDto(r.Currency, lines, total, st.Budget, diff, diff < 0,
            "Estimates only, from default rates: not a quote. Real prices come only from the listings you book.");
    }

    // ---------------- Lists, copy, delete ----------------
    public async Task<List<PlannerSummaryDto>> ListAsync(PlanViewer v, string? scope)
    {
        var q = scope == "website"
            ? db.PlannerTrips.Where(x => x.Channel == "site" && x.SiteOwnerId == v.UserId && x.Status != "draft" && x.DeletedAt == null)
            : db.PlannerTrips.Where(x => x.Channel == "agent" && x.OwnerId == v.UserId && x.DeletedAt == null);
        var rows = await q.AsNoTracking().OrderByDescending(x => x.UpdatedAt).Take(200).ToListAsync();
        var staffIds = rows.Where(r => r.StaffId != null).Select(r => r.StaffId!.Value).Distinct().ToList();
        var names = await db.StaffMembers.AsNoTracking().Where(sm => staffIds.Contains(sm.Id)).ToDictionaryAsync(sm => sm.Id, sm => sm.Name);
        return rows.Select(t =>
        {
            var s = SettingsOf(t); var d = DaysOf(t);
            return new PlannerSummaryDto(t.Key, t.Title, t.Channel, t.Status, d.Count, s.Start, s.Destinations, s.StartDate, t.UpdatedAt, t.ContactName, t.ContactPhone,
                t.StaffId is { } sid ? names.GetValueOrDefault(sid) : null, d.Sum(x => x.Stops.Count));
        }).ToList();
    }

    public async Task<PlannerTripDto> DuplicateAsync(string key, PlanViewer v)
    {
        var src = await TripAsync(key, v, write: false);
        if (v.StaffRole == nameof(StaffRole.ReadOnly)) throw new AppException("Your staff login is read-only.", 403);
        var t = new PlannerTrip
        {
            Key = NewKey(), Channel = v.Channel, OwnerId = v.Channel == "agent" ? v.UserId : null, StaffId = v.StaffId, SiteOwnerId = v.Portal?.OwnerId, PortalId = v.Portal?.Id,
            Title = Cut($"Copy of {src.Title}", 150), InputText = src.InputText, SettingsJson = src.SettingsJson, DaysJson = src.DaysJson, BudgetJson = src.BudgetJson,
            Status = v.Channel == "agent" ? "saved" : "draft", MapsSource = src.MapsSource, Limited = src.Limited, Ip = v.Channel == "agent" ? null : Cut(v.Ip, 64),
        };
        db.PlannerTrips.Add(t);
        await db.SaveChangesAsync();
        return await DtoAsync(t, v, "Copied. Changes here don't touch the original.");
    }

    public async Task DeleteAsync(string key, PlanViewer v)
    {
        var t = await TripAsync(key, v, write: true);
        t.DeletedAt = DateTime.UtcNow;
        await db.SaveChangesAsync();
    }

    // ---------------- Public / agency website: save, send ----------------
    public async Task<PlannerTripDto> SaveContactAsync(string key, PlanViewer v, PlannerSaveRequest r, bool send)
    {
        if (v.Channel == "agent") throw new AppException("Agency trips are saved automatically.");
        var t = await TripAsync(key, v, write: true);
        var name = (r.Name ?? "").Trim();
        if (name.Length < 2) throw new AppException("Enter your name.");
        var market = v.Portal?.Owner?.MarketCode ?? "IN";
        var phone = Phones.Normalise(r.Phone, market) ?? throw new AppException("Enter your mobile number with the country code, e.g. +91 98450 11000.");
        var email = (r.Email ?? "").Trim();
        if (email.Length > 0 && (!email.Contains('@') || email.Length > 200)) throw new AppException("Check the email address.");
        t.ContactName = Cut(name, 120); t.ContactPhone = phone; t.ContactEmail = email.Length > 0 ? email : null;
        if (t.Status == "draft") t.Status = "saved";
        string message;
        if (v.Channel == "site")
        {
            // Agency website: saving sends the trip to the agency as a CRM lead (like the website enquiry form).
            if (t.CrmLeadId == null)
            {
                var st = SettingsOf(t); var days = DaysOf(t);
                var lead = await crm.EnquiryAsync(v.Portal!, new CrmEnquiryRequest(name, phone, t.ContactEmail, Cut(string.Join(", ", st.Destinations), 120), st.StartDate, st.Adults + st.Children,
                    Cut(TripText(t, st, days, r.Message), 1900), null));
                lead.Title = Cut($"Trip plan: {t.Title}", 200);
                lead.Tags = "Trip planner";
                t.CrmLeadId = lead.Id;
            }
            t.Status = "sent"; t.SentAt = DateTime.UtcNow;
            message = "Saved and sent to the agency. They will contact you shortly.";
        }
        else if (send)
        {
            if (t.Status == "sent") throw new AppException("This trip was already sent. We will contact you shortly.");
            var st = SettingsOf(t); var days = DaysOf(t);
            db.ContactMessages.Add(new ContactMessage { Name = t.ContactName!, Email = t.ContactEmail ?? "", Phone = phone, Message = Cut("[AI Travel Planner] " + TripText(t, st, days, r.Message), 3900) });
            await notify.NotifyAdminsAsync("contact.message", "New trip plan enquiry", $"{name} ({phone}) sent a trip plan: {t.Title}", "/admin/support");
            t.Status = "sent"; t.SentAt = DateTime.UtcNow;
            message = "Sent. Our team will get back to you shortly.";
        }
        else message = "Trip saved. Keep this page's link to open it again.";
        t.UpdatedAt = DateTime.UtcNow;
        await db.SaveChangesAsync();
        return await DtoAsync(t, v, message);
    }

    private string TripText(PlannerTrip t, PlanTripSettings st, List<PlanDay> days, string? message)
    {
        var sb = new StringBuilder();
        sb.AppendLine($"{t.Title}: {(st.Start != null ? $"from {st.Start}, " : "")}{days.Count} day(s), {st.Adults} adult(s){(st.Children > 0 ? $", {st.Children} child(ren)" : "")}{(st.StartDate != null ? $", from {st.StartDate:dd MMM yyyy}" : "")}{(st.Budget != null ? $", budget {st.Currency} {st.Budget:N0}" : "")}.");
        if (!string.IsNullOrWhiteSpace(message)) sb.AppendLine("Message: " + Cut(message.Trim(), 500));
        foreach (var d in days)
            sb.AppendLine($"Day {d.Day}{(d.Base != null ? $" ({d.Base})" : "")}: {string.Join(", ", d.Stops.Select(x => x.Place.Name))}{(d.Hotel != null ? $"; stay near {d.Hotel.Name}" : "")}.");
        var baseUrl = config["App:BaseUrl"]?.TrimEnd('/');
        sb.AppendLine($"Plan: {baseUrl}/planner/print/{t.Key}");
        return sb.ToString();
    }

    // ---------------- Marketplace links ----------------
    private static readonly (InventoryCategory Cat, string Label)[] MatchCats =
        [(InventoryCategory.Hotel, "Hotels"), (InventoryCategory.Sightseeing, "Sightseeing"), (InventoryCategory.Activity, "Activities"), (InventoryCategory.Car, "Car & transfers")];

    /// <summary>MP4 listings near one day's base, as this viewer may see them (visibility and price rules of the normal search; public = teaser rules; agency website = its own catalogue).</summary>
    public async Task<PlannerMatchesDto> MatchesAsync(string key, PlanViewer v, int day)
    {
        var t = await TripAsync(key, v, write: false);
        var s = await SettingsAsync();
        var st = SettingsOf(t); var days = DaysOf(t);
        if (day < 1 || day > days.Count) throw new AppException("No such day.");
        var d = days[day - 1];
        var place = d.BasePlace?.Name ?? d.Base;
        var date = (st.StartDate ?? Today.AddDays(14)).AddDays(day - 1);
        if (date < Today.AddDays(1)) date = Today.AddDays(1);
        if (!s.MatchListings) return new PlannerMatchesDto(day, place, date, [], "Matching listings are switched off.");
        if (place == null) return new PlannerMatchesDto(day, null, date, [], "This day has no place yet.");
        CatalogViewer viewer;
        var teaser = 0;
        if (v.Channel == "agent") viewer = new CatalogViewer.Agent(v.UserId!.Value, IncludeOwn: true);
        else if (v.Channel == "site")
        {
            var p = v.Portal!;
            viewer = new CatalogViewer.Portal(new ChannelContext(p.OwnerId, p.B2CEnabled ? ChannelKind.PortalB2C : ChannelKind.PortalB2B, p, null, null), !p.B2CEnabled);
        }
        else
        {
            var fo = await flights.OptionsAsync();
            if (fo.PublicMode == PublicSearchMode.Off) return new PlannerMatchesDto(day, place, date, [], "Log in as an agent to see matching listings.");
            viewer = new CatalogViewer.Public(fo.PublicMode == PublicSearchMode.LoginToSee);
        }
        var cats = MatchCats.ToList();
        if (day == 1) cats.Insert(0, (InventoryCategory.Holidays, "Holiday packages"));
        var groups = new List<PlannerMatchGroup>();
        var rooms = Math.Max(1, (int)Math.Ceiling(st.Adults / 2.0));
        foreach (var (cat, label) in cats)
        {
            try
            {
                if (v.Channel == "public") { var (mode, take) = await publicView.RequireAsync(cat); teaser = mode == PublicViewMode.Teaser ? take : 0; }
                var where = cat == InventoryCategory.Holidays ? st.Destinations.FirstOrDefault() ?? place : place;
                var res = await search.SearchAsync(viewer, new ProductSearchRequest(cat, where, null, null, date, 1, cat == InventoryCategory.Hotel ? rooms : cat == InventoryCategory.Car ? 1 : st.Adults + st.Children));
                if (teaser > 0) res = PublicViewService.Trim(res, teaser);
                var items = res.Results.Take(3).Select(x =>
                {
                    var o = x.Offers.FirstOrDefault();
                    var id = o?.InventoryId ?? 0;
                    var link = v.Channel switch
                    {
                        "agent" => $"/app/marketplace/{id}",
                        "site" => $"item/{id}",
                        _ => $"/search?cat={cat}&place={Uri.EscapeDataString(where)}",
                    };
                    return new PlannerMatchItem(id, x.Title, o?.Price, o?.Currency ?? "INR", o?.PriceNote, o?.Label ?? "", link);
                }).Where(x => x.InventoryId > 0).ToList();
                if (items.Count > 0) groups.Add(new PlannerMatchGroup(cat, label, items, Math.Max(0, res.Results.Count - items.Count) + res.More));
            }
            catch (AppException) { /* this product is not searchable for this viewer */ }
        }
        return new PlannerMatchesDto(day, place, date, groups, groups.Count == 0 ? $"No matching listings in {place} yet." : null);
    }

    /// <summary>"Send as a product request": the request form filled from the trip (the normal flow, fee and rules apply when it is sent).</summary>
    public async Task<AiParsed> ProductRequestAsync(string key, PlanViewer v)
    {
        var t = await TripAsync(key, v, write: false);
        if (!(await SettingsAsync()).ProductRequest) throw new AppException("Sending a trip as a product request is switched off.", 404);
        var st = SettingsOf(t); var days = DaysOf(t);
        var sb = new StringBuilder("Day-wise plan (made with the AI Travel Planner):\n");
        foreach (var d in days) sb.AppendLine($"Day {d.Day}{(d.Base != null ? $" – {d.Base}" : "")}: {string.Join(", ", d.Stops.Select(x => x.Place.Name))}{(d.Hotel != null ? $". Stay: {st.HotelLevel} hotel" : "")}");
        var fields = new List<PrField> { new("Hotel level", st.HotelLevel switch { "budget" => "Budget", "premium" => "Premium / 4-5 star", _ => "Standard / 3 star" }) };
        if (st.Interests.Count > 0) fields.Add(new PrField("Interests", Cut(string.Join(", ", st.Interests), 200)));
        if (st.Start != null) fields.Add(new PrField("Trip by road", $"From {st.Start}{(st.ReturnToStart ? ", back to the start" : "")}, about {days.Sum(d => d.Km):N0} km"));
        var nights = Math.Max(0, days.Count - 1);
        return new AiParsed(InventoryCategory.Holidays, Cut(t.Title, 120), st.Start, Cut(string.Join(", ", st.Destinations), 200), st.StartDate, st.StartDate?.AddDays(nights), nights,
            st.Adults, st.Children, 1, st.Budget, st.Currency, Cut(sb.ToString(), 2900), fields, null, $"{t.Title} · {days.Count} days", "planner");
    }

    /// <summary>"Save as a holiday package": a Paused, private draft listing in the package builder; nothing goes live until the seller publishes it.</summary>
    public async Task<(int Id, PlannerTripDto Trip)> PackageAsync(string key, PlanViewer v)
    {
        var t = await TripAsync(key, v, write: true);
        if (!(await SettingsAsync()).Package) throw new AppException("Saving a trip as a package is switched off.", 404);
        var me = await db.Users.FirstOrDefaultAsync(u => u.Id == v.UserId) ?? throw new AppException("Not found", 404);
        if (!PlanRules.CanCreateInventory(me.Plan)) throw new AppException("Saving a package needs the Basic Plus plan or higher (a plan that allows your own listings).", 403);
        var st = SettingsOf(t); var days = DaysOf(t);
        var s = await SettingsAsync();
        var budget = Budget(st, days, OverridesOf(t), s);
        var persons = Math.Max(1, st.Adults + st.Children);
        var nights = Math.Max(0, days.Count - 1);
        var bases = days.Where(d => d.Base != null && d.BasePlace != null && !(d.Day == days.Count && st.ReturnToStart && days.Count > 1)).Select(d => d.Base!).Distinct().ToList();
        var dests = bases.Select(b => { var (state, country) = Places.HomeOf(b); return new PackageDestination(b, state, country ?? "India"); }).ToList();
        var itinerary = days.Select(d => new PackageDay(d.Day, Cut(d.Title ?? $"Day {d.Day}", 120),
            Cut(string.Join(" ", new[] { d.Notes, d.Stops.Count > 0 ? $"Visit: {string.Join(", ", d.Stops.Select(x => x.Place.Name))}." : null, d.Km > 0 ? $"About {d.Km:N0} km by road (estimate)." : null }.Where(x => x != null)), 1500),
            null, d.Base, d.From != null && d.To != null && d.From.Id != d.To.Id && d.Km > 30 ? [new PackageTransfer("Inter-city", d.From.Name, d.To.Name, null, "Car", false, d.DriveMin, (int)Math.Round(d.Km), null)] : null,
            null, d.Hotel != null && d.Day < days.Count ? new PackageHotel(Cut(d.Hotel.Name, 120), null, null, 1, d.Base) : null, null,
            d.Stops.Select(x => Cut(x.Place.Name, 120)).ToList())).ToList();
        var info = new PackageInfo(Cut($"A {days.Count}-day plan made with the AI Travel Planner: {string.Join(", ", bases)}. Check every detail, add your prices, photos and terms before publishing.", 1000),
            days.SelectMany(d => d.Stops).Where(x => x.Kind != "break" && x.Kind != "restaurant").Select(x => Cut(x.Place.Name, 100)).Distinct().Take(6).ToList(),
            st.Interests.Take(5).ToList(), null, nights, days.Count, dests, null, st.HotelLevel switch { "budget" => "Budget", "premium" => "4 star", _ => "3 star" },
            null, null, false, false, false, false, false, null, itinerary, null, null, null, null, false, null,
            ["Drive times and distances are estimates.", "Hotels are suggestions; confirm availability before selling."], null);
        var attrs = new JsonObject { ["duration"] = $"{days.Count} days / {nights} nights", ["hotelCategory"] = st.HotelLevel switch { "budget" => "Budget", "premium" => "4 star", _ => "3 star" } };
        if (st.Interests.Count > 0) attrs["themes"] = Cut(string.Join(", ", st.Interests), 200);
        var tradeCurrencies = Currencies.Split(me.TradeCurrencies);
        var currency = tradeCurrencies.Contains(budget.Currency) ? budget.Currency : null;
        var price = currency == null ? 0 : Math.Round(budget.Total / persons / 100m) * 100m;
        var req = new InventoryUpsertRequest(InventoryCategory.Holidays, Cut(t.Title, 200), "Day-by-day plan made with the AI Travel Planner. A draft: add your price, photos, inclusions and terms, then publish.",
            st.Start, bases.FirstOrDefault() ?? st.Destinations.FirstOrDefault(), st.StartDate, null, 10, null, currency, price,
            Visibility.Private, BookingMode.RequestOnly, false, InventoryStatus.Paused, attrs, null,
            "Stays, transfers and sightseeing as in the day plan (to be confirmed by the seller).", null, null, null, null, Package: info);
        var inv = new Inventory { SellerId = me.Id };
        await writer.ApplyAsync(inv, req, me, isNew: true);
        inv.Status = InventoryStatus.Paused;
        db.Inventories.Add(inv);
        await db.SaveChangesAsync();
        t.InventoryId = inv.Id; t.UpdatedAt = DateTime.UtcNow;
        await db.SaveChangesAsync();
        return (inv.Id, await DtoAsync(t, v, "Saved as a draft holiday package (Paused). Open it to add prices and photos, then publish."));
    }

    // ---------------- Admin ----------------
    public async Task<PlannerStatsDto> StatsAsync(GoogleMapsService google)
    {
        var month = new DateTime(DateTime.UtcNow.Year, DateTime.UtcNow.Month, 1, 0, 0, 0, DateTimeKind.Utc);
        var by = await db.PlannerTrips.AsNoTracking().Where(x => x.DeletedAt == null).GroupBy(x => x.Channel).Select(g => new { g.Key, N = g.Count() }).ToDictionaryAsync(x => x.Key, x => x.N);
        var g = await google.SettingsAsync();
        return new PlannerStatsDto(by.GetValueOrDefault("agent"), by.GetValueOrDefault("public"), by.GetValueOrDefault("site"),
            await db.PlannerUsages.CountAsync(u => u.At >= Today && u.Kind == "create"), await db.PlannerUsages.CountAsync(u => u.At >= Today && u.Kind == "ai"),
            await db.PlannerUsages.CountAsync(u => u.At >= Today && u.Kind == "google"), g.UsedToday, g.DailyLimit,
            await db.ServiceUsages.Where(u => u.Kind == UsageKind.Planner && u.CreatedAt >= month).SumAsync(u => (decimal?)u.Amount) ?? 0,
            await maps.ModeAsync(), ai.Simulated, (await ai.CheckAsync("planner", null)).Why);
    }

    // ---------------- Sample data (test servers) ----------------
    public const string Marker = "demo.planner";
    public Task<bool> SampleAlreadyAsync() => db.SiteSettings.AnyAsync(x => x.Key == Marker);
    public async Task SampleAsync()
    {
        var agency = await db.Users.FirstOrDefaultAsync(u => u.Email == "test.premiumplusapi@test.m4t");
        if (agency != null)
        {
            var v = new PlanViewer("agent", agency.Id, null, null, null, agency.Plan, agency.MarketCode, null);
            foreach (var text in new[]
            {
                "Plan a 5-day family trip from Chennai to Kerala. Budget ₹35,000. Include waterfalls, sightseeing and affordable hotels.",
                "4 days in Dubai for a couple, sightseeing and shopping, budget AED 6000",
                "3-day weekend trip from Mumbai to Goa with beaches, 2 adults",
            })
            {
                try { await CreateAsync(v, new PlannerCreateRequest(text), sample: true); }
                catch (Exception e) { log.LogWarning("Planner sample trip skipped: {Message}", e.Message); }
            }
        }
        db.SiteSettings.Add(new SiteSetting { Key = Marker, Value = DateTime.UtcNow.ToString("O") });
        await db.SaveChangesAsync();
    }
}

// ---------------- Controllers ----------------
public static class PlannerViewers
{
    public static async Task<PlanViewer> FromAsync(ClaimsPrincipal u, HttpContext http, AppDbContext db, string channel = "public", Portal? portal = null)
    {
        var ip = http.Connection.RemoteIpAddress?.ToString() ?? "unknown";
        if (u.Identity?.IsAuthenticated == true && u.IsInRole(nameof(UserRole.Agent)) && portal == null)
        {
            var id = u.UserId();
            var me = await db.Users.AsNoTracking().Where(x => x.Id == id).Select(x => new { x.Plan, x.MarketCode }).FirstOrDefaultAsync();
            return new PlanViewer("agent", id, u.StaffId(), ip, null, me?.Plan, me?.MarketCode, u.StaffRoleOf()?.ToString());
        }
        return new PlanViewer(channel, null, null, ip, portal, null, portal?.Owner?.MarketCode, null);
    }
}

/// <summary>Agents (portal, staff logins share the agency's trips; Read-only staff can look, not change).</summary>
[ApiController]
[Authorize(Roles = nameof(UserRole.Agent))]
[Route("api/planner")]
public class PlannerController(PlannerService planner, AppDbContext db) : ControllerBase
{
    private Task<PlanViewer> Me() => PlannerViewers.FromAsync(User, HttpContext, db, "agent");
    [HttpGet("config")] public async Task<PlannerConfigDto> Config() => await planner.ConfigAsync(await Me());
    [HttpGet("trips")] public async Task<List<PlannerSummaryDto>> List([FromQuery] string? scope) => await planner.ListAsync(await Me(), scope);
    [HttpPost("trips")] public async Task<PlannerCreateResult> Create(PlannerCreateRequest r) => await planner.CreateAsync(await Me(), r);
    [HttpGet("t/{key}/product-request")] public async Task<AiParsed> ProductRequest(string key) => await planner.ProductRequestAsync(key, await Me());
    [HttpPost("t/{key}/package")]
    public async Task<IActionResult> Package(string key)
    {
        var (id, trip) = await planner.PackageAsync(key, await Me());
        return Ok(new { inventoryId = id, trip, message = trip.Notice });
    }
}

/// <summary>The MP4 public website: anyone may plan (limited per IP a day); saving needs a name and mobile.</summary>
[ApiController]
[AllowAnonymous]
[Route("api/planner/public")]
public class PlannerPublicController(PlannerService planner, AppDbContext db) : ControllerBase
{
    [HttpGet("config")] public async Task<PlannerConfigDto> Config() => await planner.ConfigAsync(await PlannerViewers.FromAsync(new ClaimsPrincipal(), HttpContext, db));
    [HttpPost("trips"), EnableRateLimiting("auth")]
    public async Task<PlannerCreateResult> Create(PlannerCreateRequest r) => await planner.CreateAsync(await PlannerViewers.FromAsync(new ClaimsPrincipal(), HttpContext, db), r);
}

/// <summary>Agency websites (/p/{slug}/planner): travellers plan; saving sends the trip to the agency's CRM.</summary>
[ApiController]
[AllowAnonymous]
[Route("api/planner/sites/{slug}")]
public class PlannerSiteController(PlannerService planner, AppDbContext db, ChannelService channels) : ControllerBase
{
    private async Task<PlanViewer> Viewer(string slug)
    {
        var p = await db.Portals.Include(x => x.Owner).FirstOrDefaultAsync(x => x.Slug == slug.ToLower()) ?? throw new AppException("This site does not exist.", 404);
        var ent = await channels.EntitlementAsync(p.OwnerId);
        if (!(p.IsActive && !p.SuspendedByAdmin && p.Owner.Status == AccountStatus.Active && ent.Portal)) throw new AppException("This site is not available right now.", 404);
        return await PlannerViewers.FromAsync(new ClaimsPrincipal(), HttpContext, db, "site", p);
    }
    [HttpGet("config")] public async Task<PlannerConfigDto> Config(string slug) => await planner.ConfigAsync(await Viewer(slug));
    [HttpPost("trips"), EnableRateLimiting("auth")] public async Task<PlannerCreateResult> Create(string slug, PlannerCreateRequest r) => await planner.CreateAsync(await Viewer(slug), r);
    [HttpGet("t/{key}")] public async Task<PlannerTripDto> Get(string slug, string key) { var v = await Viewer(slug); return await planner.DtoAsync(await planner.TripAsync(key, v, false), v); }
    [HttpPut("t/{key}")] public async Task<PlannerTripDto> Edit(string slug, string key, PlannerEditRequest r) => await planner.EditAsync(key, await Viewer(slug), r);
    [HttpPost("t/{key}/route")] public async Task<PlannerTripDto> Route(string slug, string key, [FromQuery] bool optimize, [FromQuery] int? day) => await planner.RouteAsync(key, await Viewer(slug), optimize, day);
    [HttpPost("t/{key}/places/search")] public async Task<PlannerSearchResult> Search(string slug, string key, PlannerSearchRequest r) => await planner.SearchAsync(key, await Viewer(slug), r);
    [HttpPost("t/{key}/regenerate"), EnableRateLimiting("auth")] public async Task<PlannerTripDto> Regenerate(string slug, string key, PlannerDayRequest r) => await planner.RegenerateAsync(key, await Viewer(slug), r);
    [HttpPost("t/{key}/assistant"), EnableRateLimiting("auth")] public async Task<PlannerTripDto> Assist(string slug, string key, PlannerTextRequest r) => await planner.AssistAsync(key, await Viewer(slug), r.Text);
    [HttpPost("t/{key}/assistant/{id}/apply")] public async Task<PlannerTripDto> Apply(string slug, string key, string id) => await planner.DecideAsync(key, await Viewer(slug), id, true);
    [HttpPost("t/{key}/assistant/{id}/discard")] public async Task<PlannerTripDto> Discard(string slug, string key, string id) => await planner.DecideAsync(key, await Viewer(slug), id, false);
    [HttpGet("t/{key}/matches")] public async Task<PlannerMatchesDto> Matches(string slug, string key, [FromQuery] int day) => await planner.MatchesAsync(key, await Viewer(slug), day);
    [HttpPost("t/{key}/save"), EnableRateLimiting("auth")] public async Task<PlannerTripDto> Save(string slug, string key, PlannerSaveRequest r) => await planner.SaveContactAsync(key, await Viewer(slug), r, true);
    [HttpPost("t/{key}/duplicate")] public async Task<PlannerTripDto> Duplicate(string slug, string key) => await planner.DuplicateAsync(key, await Viewer(slug));
    [HttpDelete("t/{key}")] public async Task<IActionResult> Delete(string slug, string key) { await planner.DeleteAsync(key, await Viewer(slug)); return Ok(new { message = "Trip deleted." }); }
}

/// <summary>
/// One trip by its key, for agents and public visitors alike (agency-website trips use /api/planner/sites/{slug}/t/{key}).
/// Agent trips need the agency's own login; public trips only the key (a 128-bit secret held by the visitor's browser / share link).
/// </summary>
[ApiController]
[AllowAnonymous]
[Route("api/planner/t/{key}")]
public class PlannerTripController(PlannerService planner, AppDbContext db) : ControllerBase
{
    private Task<PlanViewer> V() => PlannerViewers.FromAsync(User, HttpContext, db);
    [HttpGet] public async Task<PlannerTripDto> Get(string key) { var v = await V(); return await planner.DtoAsync(await planner.TripAsync(key, v, false), v); }
    [HttpPut] public async Task<PlannerTripDto> Edit(string key, PlannerEditRequest r) => await planner.EditAsync(key, await V(), r);
    [HttpPost("route")] public async Task<PlannerTripDto> Route(string key, [FromQuery] bool optimize, [FromQuery] int? day) => await planner.RouteAsync(key, await V(), optimize, day);
    [HttpPost("places/search")] public async Task<PlannerSearchResult> Search(string key, PlannerSearchRequest r) => await planner.SearchAsync(key, await V(), r);
    [HttpPost("regenerate")] public async Task<PlannerTripDto> Regenerate(string key, PlannerDayRequest r) => await planner.RegenerateAsync(key, await V(), r);
    [HttpPost("assistant")] public async Task<PlannerTripDto> Assist(string key, PlannerTextRequest r) => await planner.AssistAsync(key, await V(), r.Text);
    [HttpPost("assistant/{id}/apply")] public async Task<PlannerTripDto> Apply(string key, string id) => await planner.DecideAsync(key, await V(), id, true);
    [HttpPost("assistant/{id}/discard")] public async Task<PlannerTripDto> Discard(string key, string id) => await planner.DecideAsync(key, await V(), id, false);
    [HttpGet("matches")] public async Task<PlannerMatchesDto> Matches(string key, [FromQuery] int day) => await planner.MatchesAsync(key, await V(), day);
    [HttpPost("save"), EnableRateLimiting("auth")] public async Task<PlannerTripDto> Save(string key, PlannerSaveRequest r) => await planner.SaveContactAsync(key, await V(), r, false);
    [HttpPost("enquiry"), EnableRateLimiting("auth")] public async Task<PlannerTripDto> Enquiry(string key, PlannerSaveRequest r) => await planner.SaveContactAsync(key, await V(), r, true);
    [HttpPost("duplicate")] public async Task<PlannerTripDto> Duplicate(string key) => await planner.DuplicateAsync(key, await V());
    [HttpDelete] public async Task<IActionResult> Delete(string key) { await planner.DeleteAsync(key, await V()); return Ok(new { message = "Trip deleted." }); }
}

/// <summary>The print / PDF page and share link: read-only, by key.</summary>
[ApiController]
[AllowAnonymous]
[Route("api/planner/print/{key}")]
public class PlannerPrintController(PlannerService planner, AppDbContext db) : ControllerBase
{
    [HttpGet]
    public async Task<PlannerTripDto> Get(string key)
    {
        if (string.IsNullOrWhiteSpace(key) || key.Length > 40) throw new AppException("Trip not found.", 404);
        var t = await db.PlannerTrips.AsNoTracking().FirstOrDefaultAsync(x => x.Key == key && x.DeletedAt == null) ?? throw new AppException("Trip not found.", 404);
        var dto = await planner.DtoAsync(t, new PlanViewer("print", null, null, null, null, null, null, null));
        return dto with { CanEdit = false, Mine = false, Proposal = null, ContactName = null, InputText = null };
    }
}

[ApiController]
[Authorize(Roles = nameof(UserRole.Admin))]
[Route("api/admin/planner")]
public class AdminPlannerController(PlannerService planner, AppDbContext db, IMemoryCache cache, GoogleMapsService google) : ControllerBase
{
    [HttpGet("settings")] public Task<PlannerSettings> Settings() => planner.SettingsAsync();
    /// <summary>Super admin only (the admin role gate refuses other roles' writes here).</summary>
    [HttpPut("settings")] public Task<PlannerSettings> Save(PlannerSettings s) => PlannerSettingsStore.SaveAsync(db, cache, s);
    [HttpGet("stats")] public Task<PlannerStatsDto> Stats() => planner.StatsAsync(google);
}
