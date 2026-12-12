using System.Security.Cryptography;
using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>
/// Brochures (owner, 27 Nov 2026: "need to create holiday, sightseeing and activities brochure"; chose sellers + buyers with their own branding
/// (the supplier is never named), price chosen by the agency (none / from / exact, plus its own markup), a full brochure, a one-page flyer and a
/// catalogue of several trips, as PDF (print), a share link with an enquiry form (= a CRM lead) and an image for social media).
/// Content is read live from the listings (the original listing for resale copies), so a brochure follows the listing's changes.
/// </summary>
public class Brochure
{
    public int Id { get; set; }
    public int OwnerId { get; set; }
    public int? StaffId { get; set; }
    /// <summary>Full / Flyer / Catalogue.</summary>
    public string Kind { get; set; } = "Full";
    public string Title { get; set; } = "";
    public string? Subtitle { get; set; }
    public string? Intro { get; set; }
    /// <summary>The listings, in order (JSON list of ids).</summary>
    public string ItemsJson { get; set; } = "[]";
    /// <summary>None / From / Exact.</summary>
    public string PriceMode { get; set; } = "From";
    public decimal MarkupPercent { get; set; }
    public decimal MarkupAmount { get; set; }
    public string? Theme { get; set; }
    public string? CoverImage { get; set; }
    public string? Footer { get; set; }
    public string Token { get; set; } = "";
    public int Views { get; set; }
    public int Enquiries { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
    public DateTime? DeletedAt { get; set; }
}

public record BrochureRequest(string Kind, string Title, string? Subtitle, string? Intro, List<int>? InventoryIds, string PriceMode, decimal MarkupPercent, decimal MarkupAmount,
    string? Theme, string? CoverImage, string? Footer);
public record BrochureRow(int Id, string Kind, string Title, int Items, string Token, int Views, int Enquiries, DateTime UpdatedAt, string? Cover, string? By);
public record BrochureFact(string Label, string Value);
public record BrochureDayView(int Day, string Title, string? Description, string? Location, string? Image, string? Meals, string? Hotel, List<string> Activities);
public record BrochureHotel(string Name, int? Stars, string? Location, int? Nights, string? Room);
public record BrochureStop(string Name, string? Duration, string? Description, string? Image);
public record BrochureItem(int Id, string Category, string Title, string? Overview, List<string> Images, string? Places, string? Duration, string? Dates,
    List<string> Highlights, List<BrochureFact> Facts, List<BrochureDayView> Days, List<BrochureHotel> Hotels, List<BrochureStop> Stops,
    string? Inclusions, string? Exclusions, List<string> GoodToKnow, string? Cancellation, decimal? Price, string Currency, string? PriceLabel, bool FromPrice, bool Available);
public record BrochureBrand(string Name, string? Logo, string? Tagline, string? Phone, string? Email, string? City, string? Address, string? Website, string Color);
public record BrochureView(int? Id, string Kind, string Title, string? Subtitle, string? Intro, string Theme, string? Cover, string? Footer, string PriceMode,
    BrochureBrand Brand, List<BrochureItem> Items, string? Token, string? Link);
public record BrochureListing(int Id, string Category, string Title, string? Image, string? Places, string? Duration, bool Own, string? Supplier, decimal? Price, string Currency);
public record BrochureEnquiry(string Name, string? Phone, string? Email, int? InventoryId, DateTime? TravelDate, int? Pax, string? Message);

public class BrochureService(AppDbContext db, MarketService market, NotificationService notify, IConfiguration config)
{
    public static readonly InventoryCategory[] Categories = [InventoryCategory.Holidays, InventoryCategory.Sightseeing, InventoryCategory.Activity];
    public static readonly string[] Kinds = ["Full", "Flyer", "Catalogue"];
    public static readonly string[] PriceModes = ["None", "From", "Exact"];
    private string BaseUrl => (config["App:BaseUrl"] ?? "").TrimEnd('/');

    private static string? C(string? s, int max) => string.IsNullOrWhiteSpace(s) ? null : s.Trim().Length > max ? s.Trim()[..max] : s.Trim();
    private static string NewToken() { const string a = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789"; return new string(RandomNumberGenerator.GetItems<char>(a, 10)); }

    /// <summary>Listings this agency may put in a brochure: its own (not supplier-API / one-off listings) or ones it can see on the marketplace.</summary>
    private async Task<bool> MayUseAsync(int ownerId, Inventory inv) =>
        Categories.Contains(inv.Category) && inv.SupplierConnectionId == null && inv.IssuedForId == null
        && (inv.SellerId == ownerId ? inv.Status != InventoryStatus.Draft : await market.CanSeeAsync(ownerId, inv.Id));

    public async Task<List<BrochureListing>> ListingsAsync(int ownerId, string? q, string? category)
    {
        var market0 = await market.MarketOf(ownerId);
        var cats = Categories.Where(c => category == null || c.ToString() == category).ToList();
        var own = db.Inventories.Where(i => i.SellerId == ownerId && cats.Contains(i.Category) && i.SupplierConnectionId == null && i.IssuedForId == null
                                            && (i.Status == InventoryStatus.Active || i.Status == InventoryStatus.SoldOut || i.Status == InventoryStatus.Paused));
        var seen = market.VisibleTo(ownerId, market0).Where(i => cats.Contains(i.Category));
        if (!string.IsNullOrWhiteSpace(q))
        {
            var t = q.Trim();
            own = own.Where(i => i.Title.Contains(t) || (i.Origin ?? "").Contains(t) || (i.Destination ?? "").Contains(t));
            seen = seen.Where(i => i.Title.Contains(t) || (i.Origin ?? "").Contains(t) || (i.Destination ?? "").Contains(t));
        }
        var list = await own.Include(i => i.Seller).OrderByDescending(i => i.UpdatedAt).Take(100).ToListAsync();
        list.AddRange(await seen.Include(i => i.Seller).OrderByDescending(i => i.UpdatedAt).Take(150).ToListAsync());
        var conns = await market.ConnectionsAsBuyer(ownerId);
        var rows = new List<BrochureListing>();
        foreach (var i in list.DistinctBy(i => i.Id))
        {
            var rv = i.IsResale ? await market.ResaleViewAsync(i) : null;
            if (i.IsResale && rv == null) continue;
            var dto = MarketService.ToMarketItem(i, ownerId, conns.GetValueOrDefault(i.SellerId), false, rv);
            var p = Packages.Parse((rv?.Chain.Root ?? i).PackageJson);
            rows.Add(new BrochureListing(i.Id, i.Category.ToString(), i.Title, Json.ParseList(i.ImagesJson).FirstOrDefault(), Places(i, p), Duration(i, p),
                i.SellerId == ownerId, i.SellerId == ownerId ? null : i.Seller.AgencyName, dto.Price, i.Currency));
        }
        return rows;
    }

    private static string? Places(Inventory i, PackageInfo? p)
    {
        var d = (p?.Destinations ?? []).Select(x => x.City).Where(x => !string.IsNullOrWhiteSpace(x)).Distinct().ToList();
        if (d.Count > 0) return string.Join(" · ", d.Take(8));
        return string.Join(" → ", new[] { i.Origin, i.Destination }.Where(x => !string.IsNullOrWhiteSpace(x)));
    }

    private static string? Duration(Inventory i, PackageInfo? p)
    {
        if (p?.Nights is > 0 || p?.Days is > 0)
            return string.Join(" / ", new[] { p!.Nights is > 0 ? $"{p.Nights} Night{(p.Nights == 1 ? "" : "s")}" : null, p.Days is > 0 ? $"{p.Days} Day{(p.Days == 1 ? "" : "s")}" : null }.Where(x => x != null));
        return C(p?.DurationText, 60);
    }

    private static string? Meals(PackageMeals? m)
    {
        if (m == null) return null;
        var l = new List<string>(); if (m.Breakfast) l.Add("Breakfast"); if (m.Lunch) l.Add("Lunch"); if (m.Dinner) l.Add("Dinner");
        return l.Count == 0 ? null : string.Join(", ", l);
    }

    private async Task<BrochureItem?> ItemAsync(int ownerId, int id, string priceMode, decimal pct, decimal amt, Dictionary<int, Connection> conns)
    {
        var i = await db.Inventories.Include(x => x.Seller).AsNoTracking().FirstOrDefaultAsync(x => x.Id == id);
        if (i == null || !await MayUseAsync(ownerId, i)) return null;
        var rv = i.IsResale ? await market.ResaleViewAsync(i) : null;
        if (i.IsResale && rv == null) return null;
        var root = rv?.Chain.Root ?? i;
        var p = Packages.Parse(root.PackageJson);
        var dto = MarketService.ToMarketItem(i, ownerId, conns.GetValueOrDefault(i.SellerId), false, rv);
        // The agency's price: what it pays (its own price on its own listing) + its markup, in whole units.
        decimal? price = priceMode == "None" || dto.Price is not { } bp || bp <= 0 ? null : Math.Ceiling(bp * (1 + Math.Clamp(pct, 0, 500) / 100m) + Math.Max(0, amt));
        var perPerson = i.Category == InventoryCategory.Holidays && p?.Fares != null ? "per person, twin sharing" : $"per {i.Unit}";
        var images = Json.ParseList(i.ImagesJson).Concat(p?.Itinerary?.Select(d => d.Image).Where(x => !string.IsNullOrWhiteSpace(x)).Select(x => x!) ?? [])
            .Concat(p?.Stops?.Select(s => s.Image).Where(x => !string.IsNullOrWhiteSpace(x)).Select(x => x!) ?? []).Distinct().Take(12).ToList();
        var facts = new List<BrochureFact>();
        void F(string label, string? v) { if (!string.IsNullOrWhiteSpace(v)) facts.Add(new(label, v.Trim())); }
        F("Duration", Duration(i, p));
        F("Trip type", p?.PackageType);
        F("Hotels", p?.HotelCategory ?? (p?.StarRating is > 0 ? $"{p.StarRating}-star" : null));
        F("Meals", p?.Meals);
        F("Group size", p?.GroupSize);
        F("Activity level", p?.Difficulty);
        F("Tour type", p?.TourCategory);
        F("Languages", p?.Languages is { Count: > 0 } ls ? string.Join(", ", ls) : null);
        F("Meeting point", p?.MeetingPoint);
        if (p?.Pickup == true) F("Pickup", p.PickupArea is { Length: > 0 } pa ? $"Included ({pa})" : "Included");
        var inc = new List<string>();
        if (p?.TourManager == true) inc.Add("Tour manager"); if (p?.Guide == true) inc.Add("Guide"); if (p?.AirportTransfer == true) inc.Add("Airport transfers");
        if (p?.SkipLine == true) inc.Add("Skip-the-line entry"); if (p?.MobileTicket == true) inc.Add("Mobile ticket"); if (p?.Wheelchair == true) inc.Add("Wheelchair accessible");
        if (inc.Count > 0) F("Also included", string.Join(", ", inc));
        if (p?.Visa is { Length: > 0 } visa) F("Visa", visa + (p.VisaNote is { Length: > 0 } vn ? $" ({vn})" : ""));
        if (p?.FreeCancelHours is > 0 && p.FreeCancelHours is { } fch) F("Free cancellation", $"up to {fch} hours before");
        var days = (p?.Itinerary ?? []).OrderBy(d => d.Day).Select(d => new BrochureDayView(d.Day, d.Title, C(d.Description, 1500), d.Location, d.Image, Meals(d.Meals),
            d.Hotel?.Name is { Length: > 0 } hn ? hn + (d.Hotel.Stars is > 0 ? $" ({d.Hotel.Stars}★)" : "") : null,
            (d.Activities ?? []).Concat((d.Items ?? []).Select(x => x.Type + (x.Optional ? " (optional)" : "") + (x.Details is { Length: > 0 } dd ? $": {dd}" : ""))).Where(x => !string.IsNullOrWhiteSpace(x)).Take(12).ToList())).ToList();
        var hotels = (p?.Itinerary ?? []).Where(d => d.Hotel?.Name is { Length: > 0 }).Select(d => d.Hotel!)
            .GroupBy(h => h.Name!.Trim(), StringComparer.OrdinalIgnoreCase).Select(g => new BrochureHotel(g.Key, g.First().Stars, g.First().Location, g.Sum(h => h.Nights ?? 1), g.First().RoomType)).ToList();
        var stops = (p?.Stops ?? []).Select(s => new BrochureStop(s.Name, s.Duration, C(s.Description, 600), s.Image)).ToList();
        var cancel = p?.Cancellation is { Count: > 0 } cs
            ? string.Join("; ", cs.OrderByDescending(x => x.DaysBefore).Select(x => $"{x.DaysBefore}+ days before: {x.RefundPercent:0}% refund")) + "; closer: no refund"
            : C(i.CancellationPolicy, 800);
        var dates = rv?.UseRateCalendar ?? i.UseRateCalendar ? "Several departures: ask for dates"
            : (rv?.Start ?? i.StartDate) is { } s0 ? ((rv?.End ?? i.EndDate) is { } e0 && e0.Date != s0.Date ? $"{s0:dd MMM yyyy} – {e0:dd MMM yyyy}" : $"{s0:dd MMM yyyy}") : null;
        var available = i.Status is InventoryStatus.Active or InventoryStatus.SoldOut;
        return new BrochureItem(i.Id, i.Category.ToString(), i.Title, C(p?.Overview, 3000) ?? C(i.Description, 3000), images, Places(i, p), Duration(i, p), dates,
            (p?.Highlights ?? []).Where(h => !string.IsNullOrWhiteSpace(h)).Take(12).ToList(), facts, days, hotels, stops,
            C(i.Inclusions, 3000), C(i.Exclusions, 3000), (p?.GoodToKnow ?? []).Where(x => !string.IsNullOrWhiteSpace(x)).Take(10).ToList(), cancel,
            price, i.Currency, price == null ? null : perPerson, priceMode == "From" || (rv?.UseRateCalendar ?? i.UseRateCalendar), available);
    }

    private async Task<BrochureBrand> BrandAsync(int ownerId)
    {
        var u = await db.Users.AsNoTracking().FirstAsync(x => x.Id == ownerId);
        var portal = await db.Portals.AsNoTracking().Where(x => x.OwnerId == ownerId).FirstOrDefaultAsync();
        var site = portal != null && BaseUrl.Length > 0 ? $"{BaseUrl}/p/{portal.Slug}" : null;
        return new BrochureBrand(portal?.BrandName is { Length: > 0 } bn ? bn : u.AgencyName, portal?.LogoUrl, portal?.Tagline,
            Phones.Normalise(u.Phone, u.MarketCode) ?? u.Phone, u.Email, u.City, u.Address, site, portal?.PrimaryColor is { Length: 7 } pc ? pc : "#124e78");
    }

    private static string Theme(string? t, string fallback) => t is { Length: 7 } && t[0] == '#' && t[1..].All(Uri.IsHexDigit) ? t : fallback;

    public async Task<BrochureView> ViewAsync(int ownerId, BrochureRequest r, Brochure? saved = null)
    {
        var brand = await BrandAsync(ownerId);
        var conns = await market.ConnectionsAsBuyer(ownerId);
        var items = new List<BrochureItem>();
        foreach (var id in (r.InventoryIds ?? []).Distinct().Take(20))
            if (await ItemAsync(ownerId, id, r.PriceMode, r.MarkupPercent, r.MarkupAmount, conns) is { } it) items.Add(it);
        var cover = C(r.CoverImage, 500) ?? items.SelectMany(x => x.Images).FirstOrDefault();
        return new BrochureView(saved?.Id, r.Kind, r.Title, r.Subtitle, r.Intro, Theme(r.Theme, brand.Color), cover, r.Footer, r.PriceMode, brand, items, saved?.Token,
            saved == null ? null : $"{(BaseUrl.Length > 0 ? BaseUrl : "")}/b/{saved.Token}");
    }

    private static BrochureRequest ToRequest(Brochure b) => new(b.Kind, b.Title, b.Subtitle, b.Intro, Json.Deserialize<List<int>>(b.ItemsJson) ?? [], b.PriceMode, b.MarkupPercent, b.MarkupAmount, b.Theme, b.CoverImage, b.Footer);

    private async Task<BrochureRequest> CheckAsync(int ownerId, BrochureRequest r)
    {
        var kind = Kinds.Contains(r.Kind) ? r.Kind : throw new AppException("Choose a full brochure, a flyer or a catalogue.");
        var ids = (r.InventoryIds ?? []).Distinct().ToList();
        if (ids.Count == 0) throw new AppException("Pick at least one holiday, sightseeing tour or activity.");
        if (kind != "Catalogue" && ids.Count > 1) throw new AppException("A full brochure or a flyer is about one trip. For several trips make a catalogue.");
        if (ids.Count > 20) throw new AppException("A catalogue can have up to 20 trips.");
        foreach (var id in ids)
        {
            var i = await db.Inventories.AsNoTracking().FirstOrDefaultAsync(x => x.Id == id);
            if (i == null || !await MayUseAsync(ownerId, i)) throw new AppException("One of the trips is not available to you (only holidays, sightseeing and activities you sell or can book).");
        }
        if (r.MarkupPercent is < 0 or > 500 || r.MarkupAmount < 0) throw new AppException("Check the markup.");
        var title = C(r.Title, 200) ?? throw new AppException("Give the brochure a title.");
        var cover = C(r.CoverImage, 500);
        if (cover != null && !(cover.StartsWith("/uploads/") || cover.StartsWith("/demo/") || cover.StartsWith("https://"))) throw new AppException("The cover picture must be an uploaded picture or an https link.");
        return new BrochureRequest(kind, title, C(r.Subtitle, 300), C(r.Intro, 2000), ids, PriceModes.Contains(r.PriceMode) ? r.PriceMode : "From",
            Math.Round(r.MarkupPercent, 2), Math.Round(r.MarkupAmount, 2), C(r.Theme, 20), cover, C(r.Footer, 500));
    }

    public async Task<BrochureView> PreviewAsync(int ownerId, BrochureRequest r) => await ViewAsync(ownerId, await CheckAsync(ownerId, r));

    public async Task<Brochure> SaveAsync(int ownerId, int? staffId, int? id, BrochureRequest r)
    {
        var c = await CheckAsync(ownerId, r);
        var b = id == null ? new Brochure { OwnerId = ownerId, StaffId = staffId, Token = NewToken() }
            : await db.Brochures.FirstOrDefaultAsync(x => x.Id == id && x.OwnerId == ownerId && x.DeletedAt == null) ?? throw new AppException("Not found", 404);
        b.Kind = c.Kind; b.Title = c.Title; b.Subtitle = c.Subtitle; b.Intro = c.Intro; b.ItemsJson = Json.Serialize(c.InventoryIds);
        b.PriceMode = c.PriceMode; b.MarkupPercent = c.MarkupPercent; b.MarkupAmount = c.MarkupAmount; b.Theme = c.Theme; b.CoverImage = c.CoverImage; b.Footer = c.Footer;
        b.UpdatedAt = DateTime.UtcNow;
        if (id == null) db.Brochures.Add(b);
        await db.SaveChangesAsync();
        return b;
    }

    public async Task<List<BrochureRow>> MineAsync(int ownerId)
    {
        var rows = await db.Brochures.AsNoTracking().Where(b => b.OwnerId == ownerId && b.DeletedAt == null).OrderByDescending(b => b.UpdatedAt).Take(200).ToListAsync();
        var staff = await db.StaffMembers.AsNoTracking().Where(s => s.AgencyId == ownerId).ToDictionaryAsync(s => s.Id, s => s.Name);
        var firstImg = new Dictionary<int, string?>();
        var ids = rows.SelectMany(r => (Json.Deserialize<List<int>>(r.ItemsJson) ?? []).Take(1)).Distinct().ToList();
        var imgs = await db.Inventories.AsNoTracking().Where(i => ids.Contains(i.Id)).ToDictionaryAsync(i => i.Id, i => Json.ParseList(i.ImagesJson).FirstOrDefault());
        return rows.Select(b =>
        {
            var items = Json.Deserialize<List<int>>(b.ItemsJson) ?? [];
            return new BrochureRow(b.Id, b.Kind, b.Title, items.Count, b.Token, b.Views, b.Enquiries, b.UpdatedAt, b.CoverImage ?? (items.Count > 0 ? imgs.GetValueOrDefault(items[0]) : null),
                b.StaffId is { } s ? staff.GetValueOrDefault(s) : null);
        }).ToList();
    }

    public async Task<BrochureView> GetAsync(int ownerId, int id)
    {
        var b = await db.Brochures.AsNoTracking().FirstOrDefaultAsync(x => x.Id == id && x.OwnerId == ownerId && x.DeletedAt == null) ?? throw new AppException("Not found", 404);
        return await ViewAsync(ownerId, ToRequest(b), b);
    }

    public async Task<object> SettingsAsync(int ownerId, int id)
    {
        var b = await db.Brochures.AsNoTracking().FirstOrDefaultAsync(x => x.Id == id && x.OwnerId == ownerId && x.DeletedAt == null) ?? throw new AppException("Not found", 404);
        return new { b.MarkupPercent, b.MarkupAmount };
    }

    public async Task DeleteAsync(int ownerId, int id)
    {
        var b = await db.Brochures.FirstOrDefaultAsync(x => x.Id == id && x.OwnerId == ownerId && x.DeletedAt == null) ?? throw new AppException("Not found", 404);
        b.DeletedAt = DateTime.UtcNow;
        await db.SaveChangesAsync();
    }

    public async Task<BrochureView> PublicAsync(string token)
    {
        var b = await db.Brochures.FirstOrDefaultAsync(x => x.Token == token && x.DeletedAt == null) ?? throw new AppException("This brochure is no longer available.", 404);
        var owner = await db.Users.AsNoTracking().Where(u => u.Id == b.OwnerId).Select(u => u.Status).FirstAsync();
        if (owner != AccountStatus.Active) throw new AppException("This brochure is no longer available.", 404);
        b.Views++;
        await db.SaveChangesAsync();
        var v = await ViewAsync(b.OwnerId, ToRequest(b), b);
        return v with { Id = null, Items = v.Items.Where(x => x.Available).ToList() };
    }

    /// <summary>A visitor's enquiry from the brochure page: a CRM lead for the agency (assigned to the staff login that made the brochure), and an alert.</summary>
    public async Task EnquiryAsync(string token, BrochureEnquiry r)
    {
        var b = await db.Brochures.FirstOrDefaultAsync(x => x.Token == token && x.DeletedAt == null) ?? throw new AppException("This brochure is no longer available.", 404);
        var name = C(r.Name, 120) ?? throw new AppException("Enter your name.");
        if (string.IsNullOrWhiteSpace(r.Phone) && string.IsNullOrWhiteSpace(r.Email)) throw new AppException("Enter your phone or email so the agency can reach you.");
        if (r.Email is { Length: > 0 } e && !e.Contains('@')) throw new AppException("Check the email address.");
        var ids = Json.Deserialize<List<int>>(b.ItemsJson) ?? [];
        var invId = r.InventoryId is { } x && ids.Contains(x) ? x : ids.FirstOrDefault();
        var inv = await db.Inventories.AsNoTracking().FirstOrDefaultAsync(i => i.Id == invId);
        var trip = inv?.Title ?? b.Title;
        var owner = await db.Users.AsNoTracking().FirstAsync(u => u.Id == b.OwnerId);
        var staff = b.StaffId is { } sid ? await db.StaffMembers.AsNoTracking().FirstOrDefaultAsync(s => s.Id == sid && s.AgencyId == b.OwnerId && s.Active) : null;
        var lead = new CrmLead
        {
            OwnerId = b.OwnerId, Kind = CrmKind.Website, Source = "Brochure", ContactName = name, ContactPhone = r.Phone is { Length: > 0 } ph ? Phones.Normalise(ph, owner.MarketCode) ?? C(ph, 40) : null,
            ContactEmail = C(r.Email, 200), Destination = C(inv?.Destination ?? inv?.Origin, 120), TravelDate = r.TravelDate?.Date, Pax = r.Pax is > 0 and < 1000 ? r.Pax : null,
            Notes = C($"From the brochure \"{b.Title}\" ({trip}). {r.Message}", 2000), Title = C($"Brochure enquiry: {trip}", 200)!, NextFollowUpAt = DateTime.UtcNow.AddHours(2),
            AssignedStaffId = staff?.Id, AssignedTo = staff?.Name, UnreadAt = DateTime.UtcNow,
        };
        db.CrmLeads.Add(lead);
        b.Enquiries++;
        await db.SaveChangesAsync();
        await CrmCustomerData.FillAndLogAsync(db, lead); await db.SaveChangesAsync();
        await notify.NotifyAsync(b.OwnerId, "crm.enquiry", "New brochure enquiry",
            $"{name} asked about {trip} from your brochure \"{b.Title}\". Call back: {lead.ContactPhone ?? lead.ContactEmail}.", "/app/crm", sms: true);
        await db.SaveChangesAsync();
    }
}

[ApiController]
[Authorize]
public class BrochuresController(BrochureService svc) : ControllerBase
{
    [HttpGet("/api/brochures")] public Task<List<BrochureRow>> Mine() => svc.MineAsync(User.UserId());
    [HttpGet("/api/brochures/listings")] public Task<List<BrochureListing>> Listings([FromQuery] string? q, [FromQuery] string? category) => svc.ListingsAsync(User.UserId(), q, category);
    [HttpGet("/api/brochures/{id:int}")] public Task<BrochureView> Get(int id) => svc.GetAsync(User.UserId(), id);
    /// <summary>The agency's own numbers for the editor (never in the shared view).</summary>
    [HttpGet("/api/brochures/{id:int}/settings")] public Task<object> Settings(int id) => svc.SettingsAsync(User.UserId(), id);
    [HttpPost("/api/brochures/preview")] public Task<BrochureView> Preview(BrochureRequest r) => svc.PreviewAsync(User.UserId(), r);
    [HttpPost("/api/brochures")]
    public async Task<IActionResult> Create(BrochureRequest r) { var b = await svc.SaveAsync(User.UserId(), User.StaffId(), null, r); return Ok(new { id = b.Id, token = b.Token, message = "Brochure saved." }); }
    [HttpPut("/api/brochures/{id:int}")]
    public async Task<IActionResult> Update(int id, BrochureRequest r) { var b = await svc.SaveAsync(User.UserId(), User.StaffId(), id, r); return Ok(new { id = b.Id, token = b.Token, message = "Brochure saved." }); }
    [HttpDelete("/api/brochures/{id:int}")] public async Task<IActionResult> Delete(int id) { await svc.DeleteAsync(User.UserId(), id); return Ok(new { message = "Brochure deleted." }); }

    [HttpGet("/api/public/brochures/{token}"), AllowAnonymous, EnableRateLimiting("places")]
    public Task<BrochureView> Public(string token) => svc.PublicAsync(token);
    [HttpPost("/api/public/brochures/{token}/enquiry"), AllowAnonymous, EnableRateLimiting("auth")]
    public async Task<IActionResult> Enquiry(string token, BrochureEnquiry r) { await svc.EnquiryAsync(token, r); return Ok(new { message = "Thank you! The agency will contact you soon." }); }
}
