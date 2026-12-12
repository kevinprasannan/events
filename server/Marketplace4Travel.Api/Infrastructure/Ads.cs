using System.Text;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

public enum AdPricing { Impression = 1, Click = 2, Flat = 3 }
public enum AdStatus { Draft = 1, PendingPayment = 2, PendingApproval = 3, Active = 4, Paused = 5, Rejected = 6, Ended = 7 }

/// <summary>
/// Advertising (owner, 20 Nov 2026): outside advertisers' banners on e-tickets / vouchers, traveller messages, agency websites, Marketplace4Travel's own website and agent
/// screens, targeted by country / state / city. Priced per 1,000 views, per click or flat per week (admin rates); the agency whose
/// agency that issues a ticket copy carrying an ad earns reward points (plans / services only, never cash). Admin creates campaigns, or advertisers do it themselves, pay by
/// Razorpay and wait for approval.
/// </summary>
public class AdCampaign
{
    public int Id { get; set; }
    public int AdvertiserId { get; set; }
    public User Advertiser { get; set; } = null!;
    public string Name { get; set; } = "";
    public string Headline { get; set; } = "";
    public string? Text { get; set; }
    public string? ImageUrl { get; set; }
    public string LinkUrl { get; set; } = "";
    /// <summary>Ticket, Message, Website, Agent (comma separated).</summary>
    public string Placements { get; set; } = "Ticket";
    public string? Countries { get; set; }
    public string? States { get; set; }
    public string? Cities { get; set; }
    public DateTime StartDate { get; set; }
    public DateTime EndDate { get; set; }
    public AdPricing Pricing { get; set; }
    /// <summary>Per 1,000 views, per click, or the flat price for the whole period (INR).</summary>
    public decimal Rate { get; set; }
    /// <summary>Most the advertiser pays (views / clicks); the flat price for flat campaigns.</summary>
    public decimal Budget { get; set; }
    public decimal Spent { get; set; }
    public decimal Paid { get; set; }
    public int Impressions { get; set; }
    public int Clicks { get; set; }
    public AdStatus Status { get; set; } = AdStatus.Draft;
    public string? RejectReason { get; set; }
    public bool ByAdmin { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime? ApprovedAt { get; set; }
}

public class AdEvent
{
    public int Id { get; set; }
    public int CampaignId { get; set; }
    public bool Click { get; set; }
    public string Placement { get; set; } = "";
    public int? AgencyId { get; set; }
    public string? Ref { get; set; }
    public string? Location { get; set; }
    public decimal Cost { get; set; }
    public DateTime At { get; set; } = DateTime.UtcNow;
}

/// <summary>
/// Reward points ledger (owner, 20 Nov 2026): agencies are not paid per view or click. They earn points for every ticket copy issued
/// with an ad on it (+), and spend them only on plan upgrades or platform services (Wallet &amp; Services) (−). Points are never cash.
/// </summary>
public class AdReward
{
    public int Id { get; set; }
    public int AgencyId { get; set; }
    public int Points { get; set; }
    /// <summary>Earn (ticket copy issued) / Wallet (spent on services) / Plan (spent on a plan) / Adjust (admin).</summary>
    public string Kind { get; set; } = "Earn";
    public int? BookingId { get; set; }
    /// <summary>Money value at the time (redemptions); 0 for earnings.</summary>
    public decimal Value { get; set; }
    public string? Note { get; set; }
    public DateTime At { get; set; } = DateTime.UtcNow;
}

public record AdSettingsDto(bool Enabled, int PointsPerTicket, decimal PointValue, int MinRedeemPoints, int MaxTicketsPerBooking, bool PointsForPlans, bool PointsForServices, decimal Cpm, decimal Cpc, decimal FlatCityWeek, decimal FlatStateWeek, decimal FlatCountryWeek, decimal FlatAllWeek, decimal MinBudget, bool SelfService);
public record AdCampaignDto(int Id, string Advertiser, int AdvertiserId, string Name, string Headline, string? Text, string? ImageUrl, string LinkUrl, List<string> Placements,
    List<string> Countries, List<string> States, List<string> Cities, DateTime StartDate, DateTime EndDate, string Pricing, decimal Rate, decimal Budget, decimal Spent, decimal Paid,
    int Impressions, int Clicks, double Ctr, string Status, string? RejectReason, bool ByAdmin, DateTime CreatedAt);
public record AdCampaignRequest(string Name, string Headline, string? Text, string? ImageUrl, string LinkUrl, List<string>? Placements, List<string>? Countries, List<string>? States,
    List<string>? Cities, DateTime StartDate, DateTime EndDate, string Pricing, decimal? Rate, decimal? Budget, int? AdvertiserId = null, string? NewAdvertiserName = null, string? NewAdvertiserEmail = null, string? NewAdvertiserPhone = null);
public record AdServeDto(int CampaignId, string Headline, string? Text, string? ImageUrl, string ClickUrl, string Advertiser);
public record AdQuoteDto(decimal Rate, decimal Amount, string Basis);
public record AdRegisterRequest(string Company, string Name, string Email, string Phone, string Password, string? City);
public record AdDailyDto(DateTime Day, int Impressions, int Clicks, decimal Cost);
public record AdReportDto(int Campaigns, int Active, int Impressions, int Clicks, double Ctr, decimal Spent, decimal Paid, Dictionary<string, int> ByPlacement, List<AdDailyDto> Daily, List<AdTopDto> TopLocations);
public record AdTopDto(string Key, int Impressions, int Clicks);
public record AdPointsRowDto(int AgencyId, string Agency, int Tickets, int Earned, int Spent, int Balance, decimal BalanceValue);
public record AdRewardDto(DateTime At, int Points, string Kind, string? Note, decimal Value, string? BookingRef);
public record AdAgencyDto(bool OptedOut, bool Enabled, int PointsPerTicket, decimal PointValue, int MinRedeemPoints, bool PointsForPlans, bool PointsForServices,
    int Tickets, int Earned, int Spent, int Balance, decimal BalanceValue, List<AdRewardDto> History);
public record AdRedeemRequest(int Points);
public record AdAdjustRequest(int Points, string? Note);

public class AdService(AppDbContext db, NotificationService notify, IHttpContextAccessor http)
{
    public static readonly string[] AllPlacements = ["Ticket", "Message", "Website", "Agent", "Public"];
    private static string? C(string? s, int max) => string.IsNullOrWhiteSpace(s) ? null : s.Trim().Length > max ? s.Trim()[..max] : s.Trim();
    private static List<string> Split(string? s) => (s ?? "").Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).ToList();
    private static string? Join(List<string>? l) => l == null ? null : string.Join(",", l.Select(x => C(x, 60)).OfType<string>().Distinct(StringComparer.OrdinalIgnoreCase).Take(50)) is { Length: > 0 } j ? j : null;

    // ---------------- Settings ----------------
    private async Task<Dictionary<string, string>> RawAsync() => await db.SiteSettings.AsNoTracking().Where(s => s.Key.StartsWith("ads.")).ToDictionaryAsync(s => s.Key, s => s.Value);
    public async Task<AdSettingsDto> SettingsAsync()
    {
        var s = await RawAsync();
        decimal D(string k, decimal def) => decimal.TryParse(s.GetValueOrDefault(k), System.Globalization.CultureInfo.InvariantCulture, out var v) ? v : def;
        return new AdSettingsDto(s.GetValueOrDefault("ads.enabled") != "false", (int)D("ads.pointsPerTicket", 5), D("ads.pointValue", 0.5m), (int)D("ads.minRedeem", 100), (int)D("ads.maxTickets", 10),
            s.GetValueOrDefault("ads.pointsPlans") != "false", s.GetValueOrDefault("ads.pointsServices") != "false", D("ads.cpm", 250), D("ads.cpc", 6), D("ads.flatCity", 2500), D("ads.flatState", 8000),
            D("ads.flatCountry", 25000), D("ads.flatAll", 40000), D("ads.minBudget", 1000), s.GetValueOrDefault("ads.selfService") != "false");
    }
    public async Task SaveSettingsAsync(AdSettingsDto d)
    {
        if (d.PointsPerTicket < 0 || d.PointValue < 0 || d.MinRedeemPoints < 0 || d.MaxTicketsPerBooking < 1 || d.Cpm < 0 || d.Cpc < 0 || d.MinBudget < 0 || d.FlatCityWeek < 0 || d.FlatStateWeek < 0 || d.FlatCountryWeek < 0 || d.FlatAllWeek < 0)
            throw new AppException("Check the rates: no negative amounts, at least 1 ticket per booking.");
        var inv = System.Globalization.CultureInfo.InvariantCulture;
        foreach (var (k, v) in new[] { ("ads.enabled", d.Enabled ? "true" : "false"), ("ads.pointsPerTicket", d.PointsPerTicket.ToString(inv)), ("ads.pointValue", d.PointValue.ToString(inv)), ("ads.minRedeem", d.MinRedeemPoints.ToString(inv)),
            ("ads.maxTickets", d.MaxTicketsPerBooking.ToString(inv)), ("ads.pointsPlans", d.PointsForPlans ? "true" : "false"), ("ads.pointsServices", d.PointsForServices ? "true" : "false"), ("ads.cpm", d.Cpm.ToString(inv)), ("ads.cpc", d.Cpc.ToString(inv)),
            ("ads.flatCity", d.FlatCityWeek.ToString(inv)), ("ads.flatState", d.FlatStateWeek.ToString(inv)), ("ads.flatCountry", d.FlatCountryWeek.ToString(inv)), ("ads.flatAll", d.FlatAllWeek.ToString(inv)),
            ("ads.minBudget", d.MinBudget.ToString(inv)), ("ads.selfService", d.SelfService ? "true" : "false") })
        {
            var row = await db.SiteSettings.FirstOrDefaultAsync(x => x.Key == k);
            if (row == null) db.SiteSettings.Add(new SiteSetting { Key = k, Value = v }); else row.Value = v;
        }
        await db.SaveChangesAsync();
    }

    // ---------------- Campaigns ----------------
    public static AdCampaignDto Dto(AdCampaign c) => new(c.Id, c.Advertiser?.AgencyName ?? "", c.AdvertiserId, c.Name, c.Headline, c.Text, c.ImageUrl, c.LinkUrl, Split(c.Placements),
        Split(c.Countries), Split(c.States), Split(c.Cities), c.StartDate, c.EndDate, c.Pricing.ToString(), c.Rate, c.Budget, c.Spent, c.Paid, c.Impressions, c.Clicks,
        c.Impressions == 0 ? 0 : Math.Round(100.0 * c.Clicks / c.Impressions, 2), c.Status.ToString(), c.RejectReason, c.ByAdmin, c.CreatedAt);

    /// <summary>The price for a campaign from the admin's rates: views / clicks = the budget; flat = scope rate × places × weeks.</summary>
    public static AdQuoteDto Quote(AdSettingsDto s, AdPricing pricing, decimal? budget, List<string> countries, List<string> states, List<string> cities, DateTime start, DateTime end)
    {
        if (pricing == AdPricing.Impression) return new AdQuoteDto(s.Cpm, Math.Max(s.MinBudget, Math.Round(budget ?? s.MinBudget, 2)), $"₹{s.Cpm:N0} per 1,000 views");
        if (pricing == AdPricing.Click) return new AdQuoteDto(s.Cpc, Math.Max(s.MinBudget, Math.Round(budget ?? s.MinBudget, 2)), $"₹{s.Cpc:N0} per click");
        var weeks = Math.Max(1, (int)Math.Ceiling(((end.Date - start.Date).TotalDays + 1) / 7.0));
        var (rate, n, what) = countries.Count > 0 ? (s.FlatCountryWeek, countries.Count, "country") : states.Count > 0 ? (s.FlatStateWeek, states.Count, "state") : cities.Count > 0 ? (s.FlatCityWeek, cities.Count, "city") : (s.FlatAllWeek, 1, "all locations");
        return new AdQuoteDto(rate, rate * n * weeks, $"₹{rate:N0} per {what} per week × {n} × {weeks} week(s)");
    }

    private static void Validate(AdCampaignRequest r, out AdPricing pricing)
    {
        if (C(r.Name, 100) == null) throw new AppException("Name the campaign.");
        if (C(r.Headline, 80) == null) throw new AppException("Write the headline (up to 80 characters).");
        if (!Uri.TryCreate(r.LinkUrl?.Trim(), UriKind.Absolute, out var u) || u.Scheme != "https") throw new AppException("The link must be a full https:// address.");
        if (r.ImageUrl is { Length: > 0 } img && !(img.StartsWith("/uploads/") || img.StartsWith("/demo/") || img.StartsWith("https://"))) throw new AppException("Upload the banner image.");
        if ((r.Placements ?? []).Count == 0 || r.Placements!.Any(p => !AllPlacements.Contains(p))) throw new AppException("Choose where the ad appears.");
        if (r.EndDate.Date < r.StartDate.Date) throw new AppException("The end date is before the start date.");
        if (r.EndDate.Date < DateTime.UtcNow.Date) throw new AppException("The end date is in the past.");
        if (!Enum.TryParse(r.Pricing, true, out pricing)) throw new AppException("Choose per view, per click or flat.");
    }

    private static void Apply(AdCampaign c, AdCampaignRequest r, AdPricing pricing)
    {
        c.Name = C(r.Name, 100)!; c.Headline = C(r.Headline, 80)!; c.Text = C(r.Text, 200); c.ImageUrl = C(r.ImageUrl, 500); c.LinkUrl = r.LinkUrl.Trim();
        c.Placements = string.Join(",", r.Placements!.Distinct()); c.Countries = Join(r.Countries); c.States = Join(r.States); c.Cities = Join(r.Cities);
        c.StartDate = r.StartDate.Date; c.EndDate = r.EndDate.Date; c.Pricing = pricing;
    }

    public async Task<AdCampaign> AdminSaveAsync(int? id, AdCampaignRequest r)
    {
        Validate(r, out var pricing);
        var s = await SettingsAsync();
        int advertiserId;
        if (r.AdvertiserId is { } aid) advertiserId = (await db.Users.FirstOrDefaultAsync(u => u.Id == aid && u.Role == UserRole.Advertiser) ?? throw new AppException("Choose an advertiser.")).Id;
        else
        {
            var name = C(r.NewAdvertiserName, 150) ?? throw new AppException("Choose an advertiser or enter the new advertiser's name.");
            var email = C(r.NewAdvertiserEmail, 200) ?? throw new AppException("Enter the advertiser's email.");
            if (await db.Users.AnyAsync(u => u.Email == email)) throw new AppException("That email already has an account.");
            var u = NewAdvertiser(name, name, email, C(r.NewAdvertiserPhone, 30) ?? "", Crypto.RandomToken(12), null);
            db.Users.Add(u); await db.SaveChangesAsync(); advertiserId = u.Id;
        }
        var c = id == null ? new AdCampaign { ByAdmin = true, Status = AdStatus.Active, ApprovedAt = DateTime.UtcNow } : await db.AdCampaigns.FirstOrDefaultAsync(x => x.Id == id) ?? throw new AppException("Not found", 404);
        Apply(c, r, pricing);
        c.AdvertiserId = advertiserId;
        var q = Quote(s, pricing, r.Budget, Split(c.Countries), Split(c.States), Split(c.Cities), c.StartDate, c.EndDate);
        c.Rate = r.Rate is > 0 ? Math.Round(r.Rate.Value, 2) : q.Rate;
        c.Budget = pricing == AdPricing.Flat ? (r.Budget is > 0 ? Math.Round(r.Budget.Value, 2) : q.Amount) : Math.Round(r.Budget ?? q.Amount, 2);
        if (id == null) db.AdCampaigns.Add(c);
        await db.SaveChangesAsync();
        return c;
    }

    public async Task<AdCampaign> ReviewAsync(int id, bool approve, string? reason)
    {
        var c = await db.AdCampaigns.Include(x => x.Advertiser).FirstOrDefaultAsync(x => x.Id == id) ?? throw new AppException("Not found", 404);
        if (approve)
        {
            if (!c.ByAdmin && c.Paid <= 0) throw new AppException("This campaign is not paid yet.");
            c.Status = AdStatus.Active; c.ApprovedAt = DateTime.UtcNow; c.RejectReason = null;
            await notify.NotifyAsync(c.AdvertiserId, "ads.approved", "Your ad is live", $"\"{c.Name}\" was approved and is now showing.", "/ads");
        }
        else
        {
            c.Status = AdStatus.Rejected; c.RejectReason = C(reason, 300) ?? throw new AppException("Tell the advertiser why.");
            await notify.NotifyAsync(c.AdvertiserId, "ads.rejected", "Ad not approved", $"\"{c.Name}\": {c.RejectReason}. Edit it and send it again; contact us about a refund if you don't.", "/ads");
        }
        await db.SaveChangesAsync();
        return c;
    }

    public async Task<AdCampaign> SetPausedAsync(int id, int? advertiserId, bool paused)
    {
        var c = await db.AdCampaigns.Include(x => x.Advertiser).FirstOrDefaultAsync(x => x.Id == id && (advertiserId == null || x.AdvertiserId == advertiserId)) ?? throw new AppException("Not found", 404);
        if (paused && c.Status == AdStatus.Active) c.Status = AdStatus.Paused;
        else if (!paused && c.Status == AdStatus.Paused) c.Status = AdStatus.Active;
        else throw new AppException("Only a live campaign can be paused, and only a paused one resumed.");
        await db.SaveChangesAsync();
        return c;
    }

    // ---------------- Advertisers (self-service) ----------------
    private static User NewAdvertiser(string company, string name, string email, string phone, string password, string? city) => new()
    {
        Title = "Mr.", FirstName = name.Split(' ')[0], LastName = name.Contains(' ') ? name[(name.IndexOf(' ') + 1)..] : "", AgencyName = company, Email = email, Phone = phone, City = city ?? "",
        Country = "India", Role = UserRole.Advertiser, Status = AccountStatus.Active, Plan = PlanTier.Basic, PasswordHash = BCrypt.Net.BCrypt.HashPassword(password), ReferralCode = "ADV" + Crypto.RandomCode(6),
    };

    public async Task<User> RegisterAsync(AdRegisterRequest r)
    {
        if (!(await SettingsAsync()).SelfService) throw new AppException("Advertiser sign-up is closed. Contact us to advertise.");
        var email = C(r.Email, 200)?.ToLowerInvariant() ?? throw new AppException("Enter your email.");
        if (!email.Contains('@')) throw new AppException("Check the email.");
        if (C(r.Company, 150) == null || C(r.Name, 100) == null || C(r.Phone, 30) == null) throw new AppException("Enter your company, name and phone.");
        PasswordRules.Check(r.Password, email, r.Phone);
        if (await db.Users.AnyAsync(u => u.Email == email)) throw new AppException("That email already has an account. Log in instead.");
        var u = NewAdvertiser(r.Company.Trim(), r.Name.Trim(), email, r.Phone.Trim(), r.Password, C(r.City, 80));
        db.Users.Add(u); await db.SaveChangesAsync();
        await notify.NotifyAdminsAsync("ads.advertiser", "New advertiser", $"{u.AgencyName} ({email}) signed up to advertise.", "/admin/ads");
        return u;
    }

    public async Task<AdCampaign> AdvertiserSaveAsync(int advertiserId, int? id, AdCampaignRequest r)
    {
        Validate(r, out var pricing);
        var s = await SettingsAsync();
        var c = id == null ? new AdCampaign { AdvertiserId = advertiserId, Status = AdStatus.Draft }
            : await db.AdCampaigns.FirstOrDefaultAsync(x => x.Id == id && x.AdvertiserId == advertiserId) ?? throw new AppException("Not found", 404);
        if (c.Status is not (AdStatus.Draft or AdStatus.Rejected or AdStatus.PendingPayment)) throw new AppException("A paid or live campaign can't be changed. Pause it and create a new one.");
        Apply(c, r, pricing);
        var q = Quote(s, pricing, r.Budget, Split(c.Countries), Split(c.States), Split(c.Cities), c.StartDate, c.EndDate);
        c.Rate = q.Rate; c.Budget = q.Amount;
        if (c.Status == AdStatus.Rejected) c.Status = c.Paid >= c.Budget ? AdStatus.PendingApproval : AdStatus.Draft;
        if (id == null) db.AdCampaigns.Add(c);
        await db.SaveChangesAsync();
        return c;
    }

    /// <summary>Paid through Razorpay: waits for admin approval.</summary>
    public async Task PaidAsync(int campaignId, decimal amount)
    {
        var c = await db.AdCampaigns.Include(x => x.Advertiser).FirstAsync(x => x.Id == campaignId);
        c.Paid += amount;
        if (c.Status is AdStatus.Draft or AdStatus.PendingPayment) c.Status = AdStatus.PendingApproval;
        await notify.NotifyAdminsAsync("ads.review", "Ad waiting for approval", $"{c.Advertiser.AgencyName} paid ₹{amount:N0} for \"{c.Name}\". Check and approve it.", "/admin/ads");
    }

    // ---------------- Serving ----------------
    private record Ctx(HashSet<string> Places, int? AgencyId, string Ref, string Location, int? BookingId = null);

    private async Task<Ctx?> ContextAsync(string placement, int? bookingId, string? ticketCode, int? inventoryId, string? slug, int? viewerId, string? place)
    {
        var places = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        void Add(params string?[] xs) { foreach (var x in xs) if (!string.IsNullOrWhiteSpace(x)) { places.Add(x.Trim()); var p = CatalogService.Place(x); if (p != null) places.Add(p); var paren = x.IndexOf('('); if (paren > 0) places.Add(x[..paren].Trim()); } }
        Inventory? inv = null; int? agency = null; string reference;
        if (ticketCode != null)
        {
            var t = await db.EventTickets.AsNoTracking().FirstOrDefaultAsync(x => x.Code == ticketCode.Trim().ToUpperInvariant());
            if (t == null) return null;
            bookingId = t.BookingId;
        }
        if (bookingId != null)
        {
            var b = await db.Bookings.AsNoTracking().Include(x => x.Inventory).ThenInclude(i => i.Seller).FirstOrDefaultAsync(x => x.Id == bookingId);
            if (b == null) return null;
            inv = b.Inventory; agency = b.SellerId; reference = $"b{b.Id}";
        }
        else reference = "";
        if (inventoryId != null && inv == null) inv = await db.Inventories.AsNoTracking().Include(i => i.Seller).FirstOrDefaultAsync(i => i.Id == inventoryId);
        if (slug != null)
        {
            var p = await db.Portals.AsNoTracking().Include(x => x.Owner).FirstOrDefaultAsync(x => x.Slug == slug);
            if (p == null) return null;
            agency ??= p.OwnerId; reference = reference.Length > 0 ? reference : $"s{p.Id}-{inventoryId}"; Add(p.Owner.City, p.Owner.Country);
        }
        if (inv != null)
        {
            Add(inv.Origin, inv.Destination, inv.Seller?.Country);
            if (Packages.Parse(inv.PackageJson) is { } pkg) foreach (var d in pkg.Destinations ?? []) Add(d.City, d.State, d.Country);
            if (Events.Parse(inv.EventJson) is { } ev) Add(ev.City);
            if (Visas.Parse(inv.VisaJson) is { } v) Add(v.Country);
            if (Cruises.Parse(inv.CruiseJson) is { } cr) { Add(cr.Region, cr.EmbarkPort); foreach (var d in cr.Days) Add(d.Port, d.Country); }
            if (reference.Length == 0) reference = $"i{inv.Id}";
        }
        if (placement == "Agent" && viewerId != null)
        {
            var u = await db.Users.AsNoTracking().FirstOrDefaultAsync(x => x.Id == viewerId);
            if (u != null) { Add(u.City, u.Country); reference = $"u{u.Id}"; }
            agency = null; // MP4's own space: no points
        }
        if (placement == "Public") agency = null; // Marketplace4Travel's own website: no points
        Add(place);
        Places.Expand(places);
        if (reference.Length == 0) reference = http.HttpContext?.Connection.RemoteIpAddress?.ToString() ?? "anon";
        return new Ctx(places, agency, reference, string.Join(", ", places.Take(4)), bookingId);
    }

    public async Task<AdServeDto?> ServeAsync(string placement, int? bookingId, string? ticketCode, int? inventoryId, string? slug, int? viewerId, string? place, bool count = true)
    {
        if (!AllPlacements.Contains(placement)) return null;
        var s = await SettingsAsync();
        if (!s.Enabled) return null;
        var ctx = await ContextAsync(placement, bookingId, ticketCode, inventoryId, slug, viewerId, place);
        if (ctx == null) return null;
        if (ctx.AgencyId is { } ag && placement != "Agent" && await db.SiteSettings.AnyAsync(x => x.Key == $"ads.optout.{ag}" && x.Value == "true")) return null;
        var today = DateTime.UtcNow.Date;
        var live = await db.AdCampaigns.Include(c => c.Advertiser).Where(c => c.Status == AdStatus.Active && c.StartDate <= today && c.EndDate >= today && c.Placements.Contains(placement)).ToListAsync();
        int Score(AdCampaign c)
        {
            var cities = Split(c.Cities); var states = Split(c.States); var countries = Split(c.Countries);
            if (cities.Count + states.Count + countries.Count == 0) return 1;
            // Location not known (e.g. Marketplace4Travel's home page for a visitor): targeted ads show too, rotating with the rest.
            if (ctx.Places.Count == 0) return 1;
            if (cities.Any(ctx.Places.Contains)) return 4;
            if (states.Any(ctx.Places.Contains)) return 3;
            if (countries.Any(ctx.Places.Contains)) return 2;
            return 0;
        }
        var ranked = live.Where(c => Split(c.Placements).Contains(placement) && (c.Pricing == AdPricing.Flat || c.Spent < c.Budget)).Select(c => (c, s: Score(c))).Where(x => x.s > 0).ToList();
        if (ranked.Count == 0) return null;
        var best = ranked.Max(x => x.s);
        var pool = ranked.Where(x => x.s == best).Select(x => x.c).ToList();
        var pick = pool[Random.Shared.Next(pool.Count)];
        if (count) await RecordAsync(pick, placement, ctx, false, s);
        if (count && placement == "Ticket") await EarnAsync(ctx, s);
        var q = $"p={placement}&r={Uri.EscapeDataString(ctx.Ref)}{(ctx.AgencyId != null ? $"&a={ctx.AgencyId}" : "")}";
        return new AdServeDto(pick.Id, pick.Headline, pick.Text, pick.ImageUrl, $"/api/ads/c/{pick.Id}?{q}", pick.Advertiser.AgencyName);
    }

    private async Task RecordAsync(AdCampaign c, string placement, Ctx ctx, bool click, AdSettingsDto s)
    {
        var since = DateTime.UtcNow.AddHours(-24);
        // One view / click per place and person a day.
        if (await db.AdEvents.AnyAsync(e => e.CampaignId == c.Id && e.Click == click && e.Placement == placement && e.Ref == ctx.Ref && e.At >= since)) return;
        var cost = c.Pricing == AdPricing.Impression && !click ? Math.Round(c.Rate / 1000m, 4) : c.Pricing == AdPricing.Click && click ? c.Rate : 0;
        if (c.Pricing != AdPricing.Flat && c.Spent + cost > c.Budget) cost = Math.Max(0, c.Budget - c.Spent);
        db.AdEvents.Add(new AdEvent { CampaignId = c.Id, Click = click, Placement = placement, AgencyId = ctx.AgencyId, Ref = C(ctx.Ref, 120), Location = C(ctx.Location, 200), Cost = cost });
        if (click) c.Clicks++; else c.Impressions++;
        c.Spent += cost;
        if (c.Pricing != AdPricing.Flat && c.Spent >= c.Budget) { c.Status = AdStatus.Ended; await notify.NotifyAsync(c.AdvertiserId, "ads.ended", "Ad budget used up", $"\"{c.Name}\" used its whole budget and stopped. Start a new campaign to keep showing.", "/ads"); }
        await db.SaveChangesAsync();
    }

    public async Task<string?> ClickAsync(int campaignId, string? placement, string? reference, int? agencyId)
    {
        var c = await db.AdCampaigns.FirstOrDefaultAsync(x => x.Id == campaignId);
        if (c == null) return null;
        if (c.Status == AdStatus.Active && AllPlacements.Contains(placement))
            await RecordAsync(c, placement!, new Ctx([], agencyId, C(reference, 120) ?? http.HttpContext?.Connection.RemoteIpAddress?.ToString() ?? "anon", ""), true, await SettingsAsync());
        return c.LinkUrl;
    }

    /// <summary>A sponsored line for a traveller message (WhatsApp / SMS / email), counted as a view.</summary>
    public async Task<string?> MessageLineAsync(int bookingId)
    {
        var ad = await ServeAsync("Message", bookingId, null, null, null, null, null);
        var baseUrl = http.HttpContext != null ? $"{http.HttpContext.Request.Scheme}://{http.HttpContext.Request.Host}" : "";
        return ad == null ? null : $"Sponsored: {ad.Headline}{(ad.Text != null ? $" - {ad.Text}" : "")} {baseUrl}{ad.ClickUrl}";
    }

    /// <summary>Booking confirmed: a short message to the end customers (down the resale chain), with the sponsored line.</summary>
    public async Task TravellerConfirmationAsync(int bookingId)
    {
        var b = await db.Bookings.Include(x => x.Inventory).Include(x => x.Buyer).Include(x => x.Seller).FirstOrDefaultAsync(x => x.Id == bookingId);
        if (b == null || b.Status != BookingStatus.Confirmed) return;
        var changes = http.HttpContext?.RequestServices.GetService<BookingChangeService>();
        if (changes == null) return;
        var line = await MessageLineAsync(b.Id);
        var text = $"{b.Inventory.Title}{(b.TravelDate != null ? $" on {b.TravelDate:dd MMM yyyy}" : "")} is confirmed{(b.SupplierReference != null ? $" (ref {b.SupplierReference})" : "")}. Have a great trip!{(line != null ? $"\n{line}" : "")}";
        await changes.NotifyCustomersAsync(b, $"Booking {b.Reference} confirmed", text);
    }

    // ---------------- Reports & earnings ----------------
    public async Task<AdReportDto> ReportAsync(int? advertiserId, int? campaignId, int days)
    {
        var since = DateTime.UtcNow.Date.AddDays(-Math.Clamp(days, 1, 365));
        var camps = await db.AdCampaigns.AsNoTracking().Where(c => (advertiserId == null || c.AdvertiserId == advertiserId) && (campaignId == null || c.Id == campaignId)).ToListAsync();
        var ids = camps.Select(c => c.Id).ToList();
        var ev = await db.AdEvents.AsNoTracking().Where(e => ids.Contains(e.CampaignId) && e.At >= since).ToListAsync();
        int imp = ev.Count(e => !e.Click), clk = ev.Count(e => e.Click);
        return new AdReportDto(camps.Count, camps.Count(c => c.Status == AdStatus.Active), imp, clk, imp == 0 ? 0 : Math.Round(100.0 * clk / imp, 2), Math.Round(ev.Sum(e => e.Cost), 2), camps.Sum(c => c.Paid),
            ev.Where(e => !e.Click).GroupBy(e => e.Placement).ToDictionary(g => g.Key, g => g.Count()),
            ev.GroupBy(e => e.At.Date).OrderBy(g => g.Key).Select(g => new AdDailyDto(g.Key, g.Count(e => !e.Click), g.Count(e => e.Click), Math.Round(g.Sum(e => e.Cost), 2))).ToList(),
            ev.Where(e => e.Location != null).GroupBy(e => e.Location!.Split(',')[0].Trim()).Select(g => new AdTopDto(g.Key, g.Count(e => !e.Click), g.Count(e => e.Click))).OrderByDescending(x => x.Impressions).Take(10).ToList());
    }

    // ---------------- Reward points ----------------
    /// <summary>A ticket copy (e-ticket, voucher, event ticket) of a confirmed booking was issued with an ad: the issuing agency (the booking's
    /// seller) earns points once per booking, per ticket (capped by admin).</summary>
    private async Task EarnAsync(Ctx ctx, AdSettingsDto s)
    {
        if (ctx.BookingId is not { } bid || ctx.AgencyId is not { } agency || s.PointsPerTicket <= 0) return;
        if (await db.AdRewards.AnyAsync(r => r.BookingId == bid && r.Kind == "Earn")) return;
        var b = await db.Bookings.AsNoTracking().Where(x => x.Id == bid).Select(x => new { x.Status, x.Quantity, x.Reference, x.SellerId }).FirstOrDefaultAsync();
        if (b == null || b.Status != BookingStatus.Confirmed || b.SellerId != agency) return;
        var tickets = Math.Clamp(b.Quantity, 1, Math.Max(1, s.MaxTicketsPerBooking));
        db.AdRewards.Add(new AdReward { AgencyId = agency, Points = tickets * s.PointsPerTicket, Kind = "Earn", BookingId = bid, Note = $"{b.Reference}: {tickets} ticket{(tickets == 1 ? "" : "s")} issued with an ad" });
        await db.SaveChangesAsync();
    }

    public async Task<int> BalanceAsync(int agencyId) => await db.AdRewards.Where(r => r.AgencyId == agencyId).SumAsync(r => (int?)r.Points) ?? 0;

    /// <summary>Plan payment: the money value of the agency's points that can go toward the plan (admin switch, minimum points).</summary>
    public async Task<(decimal Value, int Points)> PlanCreditAsync(int agencyId, decimal room)
    {
        var s = await SettingsAsync();
        if (room <= 0 || !s.PointsForPlans || s.PointValue <= 0) return (0, 0);
        var bal = await BalanceAsync(agencyId);
        if (bal <= 0 || bal < s.MinRedeemPoints) return (0, 0);
        var points = (int)Math.Min(bal, Math.Ceiling(room / s.PointValue));
        return (Math.Round(Math.Min(room, points * s.PointValue), 2), points);
    }

    /// <summary>Points spent on a plan payment (called when the plan is applied).</summary>
    public async Task RedeemForPlanAsync(int agencyId, decimal value, string plan)
    {
        var s = await SettingsAsync();
        if (value <= 0 || s.PointValue <= 0) return;
        var points = (int)Math.Min(await BalanceAsync(agencyId), Math.Ceiling(value / s.PointValue));
        if (points <= 0) return;
        db.AdRewards.Add(new AdReward { AgencyId = agencyId, Points = -points, Kind = "Plan", Value = value, Note = $"{plan} plan" });
    }

    /// <summary>Points to the Wallet &amp; Services balance: usable only for platform functions (price checks, scanner, featured...).</summary>
    public async Task<decimal> RedeemToWalletAsync(int agencyId, int points, ServiceBilling billing)
    {
        var s = await SettingsAsync();
        if (!s.PointsForServices) throw new AppException("Reward points can't be used for services at the moment.");
        if (points <= 0) throw new AppException("Enter the points to use.");
        if (points < s.MinRedeemPoints) throw new AppException($"Use at least {s.MinRedeemPoints} points at a time.");
        if (points > await BalanceAsync(agencyId)) throw new AppException("You don't have that many points.");
        var value = Math.Round(points * s.PointValue, 2);
        var a = await billing.AccountAsync(agencyId);
        a.WalletBalance += value;
        db.ServiceUsages.Add(new ServiceUsage { UserId = agencyId, Kind = UsageKind.Adjustment, Description = $"Reward points ({points}) for services", Amount = -value });
        db.AdRewards.Add(new AdReward { AgencyId = agencyId, Points = -points, Kind = "Wallet", Value = value, Note = "Wallet & Services balance" });
        await db.SaveChangesAsync();
        return value;
    }

    /// <summary>Admin adds or removes points (with a note).</summary>
    public async Task AdjustAsync(int agencyId, int points, string? note)
    {
        if (points == 0) throw new AppException("Enter the points (minus to deduct).");
        if (!await db.Users.AnyAsync(u => u.Id == agencyId && u.Role == UserRole.Agent)) throw new AppException("Agency not found.");
        if (points < 0 && -points > await BalanceAsync(agencyId)) throw new AppException("That is more than the agency's balance.");
        db.AdRewards.Add(new AdReward { AgencyId = agencyId, Points = points, Kind = "Adjust", Note = C(note, 200) ?? "Adjusted by admin" });
        await notify.NotifyAsync(agencyId, "ads.points", "Reward points updated", $"{(points > 0 ? "+" : "")}{points} reward points{(C(note, 200) is { } n ? $": {n}" : "")}.", "/app/price-service");
        await db.SaveChangesAsync();
    }

    public async Task<List<AdPointsRowDto>> PointsAsync()
    {
        var s = await SettingsAsync();
        var rows = await db.AdRewards.AsNoTracking().GroupBy(r => r.AgencyId).Select(g => new
        {
            g.Key, Tickets = g.Count(r => r.Kind == "Earn"), Earned = g.Where(r => r.Points > 0).Sum(r => r.Points), Spent = g.Where(r => r.Points < 0).Sum(r => -r.Points), Bal = g.Sum(r => r.Points),
        }).ToListAsync();
        var ids = rows.Select(r => r.Key).ToList();
        var names = await db.Users.AsNoTracking().Where(u => ids.Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.AgencyName);
        return rows.Select(r => new AdPointsRowDto(r.Key, names.GetValueOrDefault(r.Key) ?? $"#{r.Key}", r.Tickets, r.Earned, r.Spent, r.Bal, Math.Round(r.Bal * s.PointValue, 2)))
            .OrderByDescending(x => x.Balance).ToList();
    }

    public async Task<AdAgencyDto> AgencyAsync(int agencyId)
    {
        var s = await SettingsAsync();
        var opted = await db.SiteSettings.AnyAsync(x => x.Key == $"ads.optout.{agencyId}" && x.Value == "true");
        var all = await db.AdRewards.AsNoTracking().Where(r => r.AgencyId == agencyId).OrderByDescending(r => r.Id).ToListAsync();
        var bids = all.Where(r => r.BookingId != null).Select(r => r.BookingId!.Value).Take(50).ToList();
        var refs = await db.Bookings.AsNoTracking().Where(b => bids.Contains(b.Id)).ToDictionaryAsync(b => b.Id, b => b.Reference);
        var bal = all.Sum(r => r.Points);
        return new AdAgencyDto(opted, s.Enabled, s.PointsPerTicket, s.PointValue, s.MinRedeemPoints, s.PointsForPlans, s.PointsForServices,
            all.Count(r => r.Kind == "Earn"), all.Where(r => r.Points > 0).Sum(r => r.Points), all.Where(r => r.Points < 0).Sum(r => -r.Points), bal, Math.Round(bal * s.PointValue, 2),
            all.Take(50).Select(r => new AdRewardDto(r.At, r.Points, r.Kind, r.Note, r.Value, r.BookingId is { } b ? refs.GetValueOrDefault(b) : null)).ToList());
    }

    public async Task SetOptOutAsync(int agencyId, bool optOut)
    {
        var k = $"ads.optout.{agencyId}";
        var row = await db.SiteSettings.FirstOrDefaultAsync(x => x.Key == k);
        if (row == null) db.SiteSettings.Add(new SiteSetting { Key = k, Value = optOut ? "true" : "false" }); else row.Value = optOut ? "true" : "false";
        await db.SaveChangesAsync();
    }
}

/// <summary>Advertisers may only use the advertising API (and log in, upload banners, pay, read alerts).</summary>
public class AdvertiserGate(RequestDelegate next)
{
    private static readonly string[] Allowed = ["/api/ads", "/api/auth", "/api/uploads", "/api/payments", "/api/notifications", "/api/account/me", "/api/health"];
    public async Task InvokeAsync(HttpContext ctx)
    {
        if (ctx.User.IsInRole(nameof(UserRole.Advertiser)) && ctx.Request.Path.StartsWithSegments("/api") && !Allowed.Any(a => ctx.Request.Path.StartsWithSegments(a)))
        {
            ctx.Response.StatusCode = 403;
            await ctx.Response.WriteAsJsonAsync(new { message = "Advertiser accounts can only use the advertising pages." });
            return;
        }
        await next(ctx);
    }
}

[ApiController]
[Route("api/ads")]
public class AdsController(AdService ads, AppDbContext db) : ControllerBase
{
    private int? Viewer() => User.Identity?.IsAuthenticated == true ? User.UserId() : null;
    private int Advertiser() => User.IsInRole(nameof(UserRole.Advertiser)) ? User.UserId() : throw new AppException("Log in with an advertiser account.", 403);

    /// <summary>An ad for a slot (public: tickets, websites, messages; agent screens use the login for location).</summary>
    [HttpGet("serve"), AllowAnonymous, EnableRateLimiting("auth")]
    public async Task<ActionResult<AdServeDto?>> Serve([FromQuery] string placement, [FromQuery] int? booking, [FromQuery] string? ticket, [FromQuery] int? inventory, [FromQuery] string? slug, [FromQuery] string? place)
    {
        if (booking != null && Viewer() is { } me && !await db.Bookings.AnyAsync(b => b.Id == booking && (b.BuyerId == me || b.SellerId == me)) && !User.IsInRole(nameof(UserRole.Admin))) booking = null;
        if (booking != null && Viewer() == null) booking = null;
        var ad = await ads.ServeAsync(placement, booking, ticket, inventory, slug, Viewer(), place);
        return ad == null ? NoContent() : ad;
    }

    [HttpGet("c/{id:int}"), AllowAnonymous]
    public async Task<IActionResult> Click(int id, [FromQuery] string? p, [FromQuery] string? r, [FromQuery] int? a)
    {
        var url = await ads.ClickAsync(id, p, r, a);
        return url == null ? NotFound() : Redirect(url);
    }

    /// <summary>Countries → states → cities for the targeting drop-downs.</summary>
    [HttpGet("places"), AllowAnonymous] public List<Places.CountryDto> PlaceTree() => Places.Tree;

    [HttpGet("settings/public"), AllowAnonymous]
    public async Task<IActionResult> PublicSettings() { var s = await ads.SettingsAsync(); return Ok(new { s.Enabled, s.SelfService, s.Cpm, s.Cpc, s.FlatCityWeek, s.FlatStateWeek, s.FlatCountryWeek, s.FlatAllWeek, s.MinBudget }); }

    // Advertiser self-service
    [HttpPost("register"), AllowAnonymous, EnableRateLimiting("auth")]
    public async Task<IActionResult> Register(AdRegisterRequest r, [FromServices] TokenService tokens)
    {
        var u = await ads.RegisterAsync(r);
        return Ok(new { token = tokens.Create(u), message = "Welcome! Create your first campaign." });
    }

    [HttpGet("mine"), Authorize]
    public async Task<List<AdCampaignDto>> Mine() { var me = Advertiser(); return (await db.AdCampaigns.Include(c => c.Advertiser).Where(c => c.AdvertiserId == me).OrderByDescending(c => c.Id).ToListAsync()).Select(AdService.Dto).ToList(); }

    [HttpPost("quote"), AllowAnonymous]
    public async Task<AdQuoteDto> Quote(AdCampaignRequest r) =>
        AdService.Quote(await ads.SettingsAsync(), Enum.TryParse<AdPricing>(r.Pricing, true, out var p) ? p : AdPricing.Impression, r.Budget, r.Countries ?? [], r.States ?? [], r.Cities ?? [], r.StartDate, r.EndDate);

    [HttpPost("mine"), Authorize] public async Task<AdCampaignDto> Create(AdCampaignRequest r) => AdService.Dto(await Full(await ads.AdvertiserSaveAsync(Advertiser(), null, r)));
    [HttpPut("mine/{id:int}"), Authorize] public async Task<AdCampaignDto> Update(int id, AdCampaignRequest r) => AdService.Dto(await Full(await ads.AdvertiserSaveAsync(Advertiser(), id, r)));
    [HttpPost("mine/{id:int}/pause"), Authorize] public async Task<AdCampaignDto> Pause(int id) => AdService.Dto(await ads.SetPausedAsync(id, Advertiser(), true));
    [HttpPost("mine/{id:int}/resume"), Authorize] public async Task<AdCampaignDto> Resume(int id) => AdService.Dto(await ads.SetPausedAsync(id, Advertiser(), false));
    [HttpGet("mine/report"), Authorize] public Task<AdReportDto> MyReport([FromQuery] int? campaign, [FromQuery] int days = 30) => ads.ReportAsync(Advertiser(), campaign, days);

    private async Task<AdCampaign> Full(AdCampaign c) { await db.Entry(c).Reference(x => x.Advertiser).LoadAsync(); return c; }

    // Agencies: earnings and opt-out
    [HttpGet("agency"), Authorize] public Task<AdAgencyDto> Agency() => ads.AgencyAsync(User.UserId());
    [HttpPut("agency"), Authorize] public async Task<AdAgencyDto> SetAgency([FromBody] AgencyAdsRequest r) { await ads.SetOptOutAsync(User.UserId(), r.OptedOut); return await ads.AgencyAsync(User.UserId()); }
    /// <summary>Reward points to the Wallet &amp; Services balance (platform functions only).</summary>
    [HttpPost("agency/redeem"), Authorize]
    public async Task<IActionResult> Redeem(AdRedeemRequest r, [FromServices] ServiceBilling billing)
    {
        var value = await ads.RedeemToWalletAsync(User.UserId(), r.Points, billing);
        return Ok(new { message = $"₹{value:N2} added to your Wallet & Services balance.", value });
    }
}

public record AgencyAdsRequest(bool OptedOut);
public record AdReviewRequest(bool Approve, string? Reason);

[ApiController]
[Authorize(Roles = nameof(UserRole.Admin))]
[Route("api/admin/ads")]
public class AdminAdsController(AdService ads, AppDbContext db) : ControllerBase
{
    [HttpGet("settings")] public Task<AdSettingsDto> Settings() => ads.SettingsAsync();
    [HttpPut("settings")] public async Task<AdSettingsDto> Save(AdSettingsDto d) { await ads.SaveSettingsAsync(d); return await ads.SettingsAsync(); }
    [HttpGet("campaigns")] public async Task<List<AdCampaignDto>> Campaigns() => (await db.AdCampaigns.Include(c => c.Advertiser).OrderByDescending(c => c.Id).ToListAsync()).Select(AdService.Dto).ToList();
    [HttpGet("advertisers")] public async Task<IActionResult> Advertisers() => Ok(await db.Users.Where(u => u.Role == UserRole.Advertiser).OrderBy(u => u.AgencyName).Select(u => new { u.Id, name = u.AgencyName, u.Email, u.Phone }).ToListAsync());
    [HttpPost("campaigns")] public async Task<AdCampaignDto> Create(AdCampaignRequest r) { var c = await ads.AdminSaveAsync(null, r); await db.Entry(c).Reference(x => x.Advertiser).LoadAsync(); return AdService.Dto(c); }
    [HttpPut("campaigns/{id:int}")] public async Task<AdCampaignDto> Update(int id, AdCampaignRequest r) { var c = await ads.AdminSaveAsync(id, r); await db.Entry(c).Reference(x => x.Advertiser).LoadAsync(); return AdService.Dto(c); }
    [HttpPost("campaigns/{id:int}/review")] public async Task<AdCampaignDto> Review(int id, AdReviewRequest r) => AdService.Dto(await ads.ReviewAsync(id, r.Approve, r.Reason));
    [HttpPost("campaigns/{id:int}/pause")] public async Task<AdCampaignDto> Pause(int id) => AdService.Dto(await ads.SetPausedAsync(id, null, true));
    [HttpPost("campaigns/{id:int}/resume")] public async Task<AdCampaignDto> Resume(int id) => AdService.Dto(await ads.SetPausedAsync(id, null, false));
    [HttpGet("report")] public Task<AdReportDto> Report([FromQuery] int? campaign, [FromQuery] int days = 30) => ads.ReportAsync(null, campaign, days);
    [HttpGet("points")] public Task<List<AdPointsRowDto>> Points() => ads.PointsAsync();
    [HttpPost("points/{agencyId:int}/adjust")] public async Task<IActionResult> Adjust(int agencyId, AdAdjustRequest r) { await ads.AdjustAsync(agencyId, r.Points, r.Note); return Ok(new { message = "Points updated." }); }

    [HttpGet("export.csv")]
    public async Task<IActionResult> Export()
    {
        var rows = (await db.AdCampaigns.Include(c => c.Advertiser).OrderByDescending(c => c.Id).ToListAsync()).Select(AdService.Dto);
        var sb = new StringBuilder("Id,Advertiser,Campaign,Status,Pricing,Rate,Budget,Paid,Spent,Views,Clicks,CTR %,Start,End,Placements,Countries,States,Cities\n");
        static string E(object? v) => CsvText.Cell(v);
        foreach (var c in rows) sb.AppendLine(string.Join(",", new object?[] { c.Id, c.Advertiser, c.Name, c.Status, c.Pricing, c.Rate, c.Budget, c.Paid, c.Spent, c.Impressions, c.Clicks, c.Ctr, c.StartDate.ToString("yyyy-MM-dd"), c.EndDate.ToString("yyyy-MM-dd"), string.Join(" ", c.Placements), string.Join(" ", c.Countries), string.Join(" ", c.States), string.Join(" ", c.Cities) }.Select(E)));
        return File(Encoding.UTF8.GetPreamble().Concat(Encoding.UTF8.GetBytes(sb.ToString())).ToArray(), "text/csv", "ad-campaigns.csv");
    }
}
