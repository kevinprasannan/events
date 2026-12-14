using System.Text.Json;
using System.Text.RegularExpressions;
using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>
/// Mini-sites (owner, 2 Dec 2026: "from my events like concert ... some website with only that event, after the event it's close, the url
/// back no need ... Kumbh Mela event ... inform some things ... local providers want website, they only sell their inventory: one product
/// transfer or bus ... bus routes, car available models ... rich interface ... sightseeing in Kodaikanal / Ooty, car rental, helicopter,
/// cruise ... book redirect ... CMS"; chose an add-on, free now with the price set later on the admin page, one seller per site, and all three
/// addresses: /e/{slug}, a subdomain, an own domain). A small website for ONE seller showing only the listings it picked:
/// <b>Event</b> sites close by themselves after the event (an "event is over" page, then the address is released), <b>Product</b> sites stay.
/// Served through the agency-website engine (<c>SitesController</c> with a stand-in <see cref="Portal"/>), so booking, payment, seat maps,
/// order look-up and e-tickets work the same; a listing may instead send visitors to the seller's own booking page or to an enquiry.
/// </summary>
public class MiniSite
{
    public int Id { get; set; }
    public int OwnerId { get; set; }
    /// <summary>Event (closes after the event) or Product (stays).</summary>
    public string Kind { get; set; } = "Product";
    /// <summary>Home page look: auto / event / bus / car / tours / stay / helicopter / cruise / general.</summary>
    public string Template { get; set; } = "auto";
    public string Slug { get; set; } = "";
    public string? Subdomain { get; set; }
    public string? CustomDomain { get; set; }
    public bool CustomDomainApproved { get; set; }
    public string Title { get; set; } = "";
    public string? Tagline { get; set; }
    public string? About { get; set; }
    public string? LogoUrl { get; set; }
    public string? HeroImage { get; set; }
    public string PrimaryColor { get; set; } = "#124e78";
    public string AccentColor { get; set; } = "#f29f05";
    public string? ContactEmail { get; set; }
    public string? ContactPhone { get; set; }
    public string? WhatsApp { get; set; }
    public string? VenueName { get; set; }
    public string? VenueAddress { get; set; }
    public DateTime? EventStart { get; set; }
    public DateTime? EventEnd { get; set; }
    /// <summary>Days the site stays open after the event ends (0 = closes the day after).</summary>
    public int CloseAfterDays { get; set; }
    /// <summary>The listings on the site, in order, with how each is booked (<see cref="MiniListing"/>).</summary>
    public string ListingsJson { get; set; } = "[]";
    public string NoticesJson { get; set; } = "[]";
    public string ContentJson { get; set; } = "{}";
    /// <summary>Markup on the seller's own price for travellers (%).</summary>
    public decimal MarkupPercent { get; set; } = 10;
    public bool OnlinePayment { get; set; } = true;
    /// <summary>Draft / Live / Paused (by the owner, or unpaid).</summary>
    public string Status { get; set; } = "Draft";
    public DateTime? SuspendedAt { get; set; }
    public string? SuspendReason { get; set; }
    /// <summary>Event over: the site shows "this event is over".</summary>
    public DateTime? ClosedAt { get; set; }
    /// <summary>The address was given back (slug renamed, subdomain / domain cleared): the site no longer opens.</summary>
    public DateTime? ReleasedAt { get; set; }
    public string PreviewKey { get; set; } = "";
    /// <summary>An event site's one-time price was paid (when the admin sets one).</summary>
    public bool EventPaid { get; set; }
    /// <summary>A product site's monthly price is paid until (when the admin sets one).</summary>
    public DateTime? PaidUntil { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
}

public record MiniListing(int Id, string? Mode = "site", string? Url = null);
public record MiniNotice(string? Id, string? Title, string? Text, string Level = "info", DateTime? At = null, bool Pinned = false, DateTime? Until = null);
public record MiniHighlight(string? Icon, string? Title, string? Text);
public record MiniFaq(string? Q, string? A);
public record MiniScheduleItem(string? Day, string? Time, string? Title, string? Text);
public record MiniInfo(string? Title, string? Text);
public record MiniContent(List<MiniHighlight>? Highlights = null, List<MiniFaq>? Faqs = null, List<string>? Gallery = null, List<MiniScheduleItem>? Schedule = null,
    List<MiniInfo>? Infos = null, List<string>? Hidden = null, string? MapUrl = null, string? WebsiteUrl = null, string? ListingsTitle = null);

/// <summary>Prices are placeholders (owner, 2 Dec 2026: "set a default price"): event site ₹999 once, product site ₹499 per 30 days with the first FreeDays free.</summary>
public record MiniSiteSettings(bool Enabled = true, List<string>? Plans = null, decimal EventPrice = 999, decimal ProductMonthly = 499, int MaxSites = 10, int MaxListings = 40,
    int DefaultCloseDays = 1, int ReleaseDays = 30, bool AllowSubdomains = true, bool AllowCustomDomains = true, string? Note = null, int FreeDays = 30);

public record MiniSiteRequest(string? Kind, string? Template, string? Slug, string? Subdomain, string? CustomDomain, string? Title, string? Tagline, string? About,
    string? LogoUrl, string? HeroImage, string? PrimaryColor, string? AccentColor, string? ContactEmail, string? ContactPhone, string? WhatsApp,
    string? VenueName, string? VenueAddress, DateTime? EventStart, DateTime? EventEnd, int? CloseAfterDays, List<MiniListing>? Listings, List<MiniNotice>? Notices,
    MiniContent? Content, decimal? MarkupPercent, bool? OnlinePayment);

public record MiniSiteRow(int Id, string Kind, string Template, string Title, string Slug, string? Subdomain, string? CustomDomain, bool CustomDomainApproved, string Status,
    string State, string StateNote, DateTime? EventStart, DateTime? EventEnd, int Listings, int Orders, decimal Sales, string? Currency, string PreviewKey, DateTime UpdatedAt,
    string? OwnerName = null, int? OwnerId = null, string? SuspendReason = null);

public record MiniSiteDto(int Id, string Kind, string Template, string Slug, string? Subdomain, string? CustomDomain, bool CustomDomainApproved, string Title, string? Tagline,
    string? About, string? LogoUrl, string? HeroImage, string PrimaryColor, string AccentColor, string? ContactEmail, string? ContactPhone, string? WhatsApp,
    string? VenueName, string? VenueAddress, DateTime? EventStart, DateTime? EventEnd, int CloseAfterDays, List<MiniListing> Listings, List<MiniNotice> Notices,
    MiniContent Content, decimal MarkupPercent, bool OnlinePayment, string Status, string State, string StateNote, string PreviewKey, string? SuspendReason);

/// <summary>What a visitor's browser gets with the site (the home page's own content; listings come from the catalogue).</summary>
public record MiniSitePublicDto(int Id, string Kind, string Template, string Title, string? Tagline, string? About, string? HeroImage, string? WhatsApp,
    string? VenueName, string? VenueAddress, DateTime? EventStart, DateTime? EventEnd, string State, List<MiniListing> Listings, List<MiniNotice> Notices,
    MiniContent Content, bool Preview);

public record MiniSiteStatusRequest(string? Status);
public record MiniSiteSuspendRequest(bool Suspend, string? Reason);
public record MiniSiteDomainRequest(bool Approve);
public record MiniSiteEntitlement(bool Available, string? WhyNot, MiniSiteSettings Settings, string BaseDomain, int Used);
public record MiniPickListing(int Id, InventoryCategory Category, string Title, string? Origin, string? Destination, string Status, decimal Price, string Currency, string? Image);

public class MiniSiteService(AppDbContext db, ServiceBilling billing, NotificationService notify, ChannelService channels)
{
    public const string Key = "minisite.settings";
    public static readonly string[] Kinds = ["Event", "Product"];
    public static readonly string[] Templates = ["auto", "event", "general"];
    public static readonly string[] Modes = ["site", "redirect", "enquiry"];
    private static readonly Regex SlugRx = new("^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$", RegexOptions.Compiled);
    private static readonly Regex ColorRx = new("^#[0-9a-fA-F]{6}$", RegexOptions.Compiled);
    private static readonly Regex DomainRx = new(@"^(?=.{4,200}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$", RegexOptions.Compiled);

    // ---------------- Settings ----------------

    public async Task<MiniSiteSettings> SettingsAsync()
    {
        var v = await db.SiteSettings.AsNoTracking().Where(x => x.Key == Key).Select(x => x.Value).FirstOrDefaultAsync();
        MiniSiteSettings? s = null;
        try { if (v != null) s = JsonSerializer.Deserialize<MiniSiteSettings>(v, Json.Options); } catch { }
        s ??= new MiniSiteSettings();
        return s with { Plans = s.Plans ?? Enum.GetNames<PlanTier>().Where(p => p != nameof(PlanTier.Basic)).ToList() };
    }

    public async Task<MiniSiteSettings> SaveSettingsAsync(MiniSiteSettings s)
    {
        s = s with
        {
            Plans = (s.Plans ?? []).Where(p => Enum.TryParse<PlanTier>(p, out _)).Distinct().ToList(),
            EventPrice = Math.Clamp(Math.Round(s.EventPrice, 2), 0, 10_000_000), ProductMonthly = Math.Clamp(Math.Round(s.ProductMonthly, 2), 0, 10_000_000),
            MaxSites = Math.Clamp(s.MaxSites, 1, 500), MaxListings = Math.Clamp(s.MaxListings, 1, 500),
            DefaultCloseDays = Math.Clamp(s.DefaultCloseDays, 0, 60), ReleaseDays = Math.Clamp(s.ReleaseDays, 0, 365), Note = Clip(s.Note, 500), FreeDays = Math.Clamp(s.FreeDays, 0, 365),
        };
        var row = await db.SiteSettings.FirstOrDefaultAsync(x => x.Key == Key);
        if (row == null) db.SiteSettings.Add(row = new SiteSetting { Key = Key });
        row.Value = JsonSerializer.Serialize(s, Json.Options);
        await db.SaveChangesAsync();
        return await SettingsAsync();
    }

    public async Task<MiniSiteEntitlement> EntitlementAsync(int ownerId)
    {
        var s = await SettingsAsync();
        var u = await db.Users.AsNoTracking().Where(x => x.Id == ownerId).Select(x => new { x.Plan, x.Status }).FirstAsync();
        var why = !s.Enabled ? $"{Brand.Name} hasn't switched mini-sites on yet." : !s.Plans!.Contains(u.Plan.ToString()) ? "Mini-sites aren't part of your plan." : null;
        var used = await db.Set<MiniSite>().CountAsync(m => m.OwnerId == ownerId && m.ReleasedAt == null);
        return new MiniSiteEntitlement(why == null, why, s, (await channels.GetSettingsAsync()).BaseDomain, used);
    }

    // ---------------- State ----------------

    /// <summary>When an event site closes: the day after the event's end (+ the owner's extra days).</summary>
    public static DateTime? ClosesAt(MiniSite m) => m.Kind == "Event" && (m.EventEnd ?? m.EventStart) is { } end ? end.Date.AddDays(1 + Math.Max(0, m.CloseAfterDays)) : null;

    /// <summary>live / draft / paused / suspended / unpaid / over / released, with a line for the owner.</summary>
    public static (string State, string Note) StateOf(MiniSite m, MiniSiteSettings s, DateTime now)
    {
        if (m.ReleasedAt != null) return ("released", "The event is over and the address was released.");
        if (m.SuspendedAt != null) return ("suspended", $"Taken down by {Brand.Name}{(m.SuspendReason != null ? $": {m.SuspendReason}" : "")}.");
        if (m.Kind == "Event" && (m.ClosedAt != null || ClosesAt(m) is { } c0 && now >= c0))
        {
            var c = ClosesAt(m) ?? m.ClosedAt!.Value;
            return ("over", s.ReleaseDays > 0 ? $"The event is over: visitors see a thank-you page until {c.AddDays(s.ReleaseDays):dd MMM yyyy}, then the address is released." : "The event is over.");
        }
        return m.Status switch
        {
            "Live" when m.Kind == "Product" && s.ProductMonthly > 0 && (m.PaidUntil == null ? s.FreeDays <= 0 : m.PaidUntil < now) => ("unpaid", "The monthly price is due: add money to Wallet & Services."),
            "Live" when m.Kind == "Product" && s.ProductMonthly > 0 => ("live", m.PaidUntil is { } pu ? $"Live. Paid until {pu:dd MMM yyyy}, then ₹{s.ProductMonthly:N0} per 30 days from Wallet & Services." : $"Live. The first {s.FreeDays} days are free, then ₹{s.ProductMonthly:N0} per 30 days."),
            "Live" => ("live", ClosesAt(m) is { } cl ? $"Live. Closes by itself on {cl:dd MMM yyyy}." : "Live."),
            "Paused" => ("paused", "Paused: visitors see \"not available right now\"."),
            _ => ("draft", "Draft: only you see it with the preview link."),
        };
    }

    public static List<MiniListing> Listings(MiniSite m) => Parse<List<MiniListing>>(m.ListingsJson) ?? [];
    public static List<MiniNotice> Notices(MiniSite m) => Parse<List<MiniNotice>>(m.NoticesJson) ?? [];
    public static MiniContent Content(MiniSite m) => Parse<MiniContent>(m.ContentJson) ?? new MiniContent();
    private static T? Parse<T>(string? json) where T : class { try { return string.IsNullOrWhiteSpace(json) ? null : JsonSerializer.Deserialize<T>(json, Json.Options); } catch { return null; } }

    /// <summary>The stand-in portal the agency-website engine works with (never saved): own listings only, travellers (B2C) only.</summary>
    public static Portal AsPortal(MiniSite m, User owner) => new()
    {
        Id = -m.Id, OwnerId = m.OwnerId, Owner = owner, Slug = m.Slug, Subdomain = m.Subdomain, CustomDomain = m.CustomDomain, CustomDomainApproved = m.CustomDomainApproved,
        BrandName = m.Title, Tagline = m.Tagline, About = m.About, LogoUrl = m.LogoUrl, PrimaryColor = m.PrimaryColor, AccentColor = m.AccentColor,
        ContactEmail = m.ContactEmail, ContactPhone = m.ContactPhone, B2BEnabled = false, B2CEnabled = true, B2CMarkupType = MarkupType.Percent, B2CMarkup = m.MarkupPercent,
        B2COnlinePayment = m.OnlinePayment, IncludeOwnInventory = true, IncludeSupplierContent = false, IsActive = true,
    };

    public static MiniSitePublicDto Public(MiniSite m, string state, bool preview, DateTime now) => new(m.Id, m.Kind, m.Template, m.Title, m.Tagline, m.About, m.HeroImage, m.WhatsApp,
        m.VenueName, m.VenueAddress, m.EventStart, m.EventEnd, state, Listings(m),
        Notices(m).Where(n => n.Until == null || n.Until >= now.Date).OrderByDescending(n => n.Pinned).ThenByDescending(n => n.Level == "urgent").ThenByDescending(n => n.At).ToList(),
        Content(m), preview);

    // ---------------- The agency's own sites ----------------

    public async Task<List<MiniSiteRow>> MineAsync(int ownerId) => await RowsAsync(db.Set<MiniSite>().Where(m => m.OwnerId == ownerId), false);

    public async Task<List<MiniSiteRow>> RowsAsync(IQueryable<MiniSite> q, bool withOwner)
    {
        var s = await SettingsAsync();
        var now = DateTime.UtcNow;
        var list = await q.AsNoTracking().OrderByDescending(m => m.UpdatedAt).Take(500).ToListAsync();
        var ids = list.Select(m => (int?)m.Id).ToList();
        var orders = (await db.ChannelOrders.AsNoTracking().Where(o => ids.Contains(o.MiniSiteId) && o.CancelledAt == null)
            .Select(o => new { o.MiniSiteId, o.TotalAmount, o.Currency }).ToListAsync()).GroupBy(o => o.MiniSiteId!.Value).ToDictionary(g => g.Key, g => g.ToList());
        var owners = withOwner ? await db.Users.AsNoTracking().Where(u => list.Select(m => m.OwnerId).Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.AgencyName) : [];
        return list.Select(m =>
        {
            var (st, note) = StateOf(m, s, now);
            var os = orders.GetValueOrDefault(m.Id) ?? [];
            return new MiniSiteRow(m.Id, m.Kind, m.Template, m.Title, m.Slug, m.Subdomain, m.CustomDomain, m.CustomDomainApproved, m.Status, st, note, m.EventStart, m.EventEnd,
                Listings(m).Count, os.Count, os.Sum(o => o.TotalAmount), os.FirstOrDefault()?.Currency, m.PreviewKey, m.UpdatedAt,
                withOwner ? owners.GetValueOrDefault(m.OwnerId) : null, withOwner ? m.OwnerId : null, m.SuspendReason);
        }).ToList();
    }

    public async Task<MiniSiteDto> GetAsync(int ownerId, int id) => Dto(await FindAsync(ownerId, id), await SettingsAsync());

    private async Task<MiniSite> FindAsync(int ownerId, int id) =>
        await db.Set<MiniSite>().FirstOrDefaultAsync(m => m.Id == id && m.OwnerId == ownerId) ?? throw new AppException("Mini-site not found.", 404);

    private static MiniSiteDto Dto(MiniSite m, MiniSiteSettings s)
    {
        var (st, note) = StateOf(m, s, DateTime.UtcNow);
        return new MiniSiteDto(m.Id, m.Kind, m.Template, m.Slug, m.Subdomain, m.CustomDomain, m.CustomDomainApproved, m.Title, m.Tagline, m.About, m.LogoUrl, m.HeroImage,
            m.PrimaryColor, m.AccentColor, m.ContactEmail, m.ContactPhone, m.WhatsApp, m.VenueName, m.VenueAddress, m.EventStart, m.EventEnd, m.CloseAfterDays,
            Listings(m), Notices(m), Content(m), m.MarkupPercent, m.OnlinePayment, m.Status, st, note, m.PreviewKey, m.SuspendReason);
    }

    /// <summary>The agency's own listings it can put on a mini-site (not resale copies, supplier-API or one-off listings).</summary>
    public async Task<List<MiniPickListing>> PickListingsAsync(int ownerId)
    {
        var list = await db.Inventories.AsNoTracking()
            .Where(i => i.SellerId == ownerId && i.SourceInventoryId == null && i.IssuedForId == null && i.Status != InventoryStatus.Expired)
            .OrderBy(i => i.Category).ThenBy(i => i.Title).Take(500)
            .Select(i => new { i.Id, i.Category, i.Title, i.Origin, i.Destination, i.Status, i.NetPrice, i.Currency, i.ImagesJson }).ToListAsync();
        return list.Select(i => new MiniPickListing(i.Id, i.Category, i.Title, i.Origin, i.Destination, i.Status.ToString(), i.NetPrice, i.Currency, Json.ParseList(i.ImagesJson).FirstOrDefault())).ToList();
    }

    public async Task<MiniSiteDto> SaveAsync(int ownerId, int? id, MiniSiteRequest r)
    {
        var ent = await EntitlementAsync(ownerId);
        var s = ent.Settings;
        MiniSite m;
        if (id is { } mid)
        {
            m = await FindAsync(ownerId, mid);
            if (m.ReleasedAt != null) throw new AppException("This event site is closed and its address was released. Make a new one.");
        }
        else
        {
            if (!ent.Available) throw new AppException(ent.WhyNot ?? "Mini-sites are not available.");
            if (ent.Used >= s.MaxSites) throw new AppException($"You can have up to {s.MaxSites} mini-sites. Delete one you no longer need.");
            m = new MiniSite { OwnerId = ownerId, PreviewKey = Crypto.RandomCode(16).ToLowerInvariant() };
            db.Add(m);
        }

        m.Kind = r.Kind != null && Kinds.Contains(r.Kind) ? r.Kind : throw new AppException("Choose Event or Product.");
        m.Template = Templates.Contains(r.Template ?? "auto") ? r.Template ?? "auto" : "auto";
        m.Title = Clip(r.Title, 120) ?? throw new AppException("Enter the site's title.");
        m.Tagline = Clip(r.Tagline, 200); m.About = Clip(r.About, 4000);
        m.LogoUrl = Picture(r.LogoUrl); m.HeroImage = Picture(r.HeroImage);
        m.PrimaryColor = r.PrimaryColor is { } pc && ColorRx.IsMatch(pc) ? pc : "#124e78";
        m.AccentColor = r.AccentColor is { } ac && ColorRx.IsMatch(ac) ? ac : "#f29f05";
        m.ContactEmail = Clip(r.ContactEmail, 200); if (m.ContactEmail != null && !m.ContactEmail.Contains('@')) throw new AppException("Check the contact email.");
        m.ContactPhone = Clip(r.ContactPhone, 40); m.WhatsApp = Clip(r.WhatsApp, 40);
        m.VenueName = Clip(r.VenueName, 200); m.VenueAddress = Clip(r.VenueAddress, 400);
        m.MarkupPercent = Math.Clamp(Math.Round(r.MarkupPercent ?? 10, 2), 0, 500);
        m.OnlinePayment = r.OnlinePayment ?? true;
        if (m.Kind == "Event")
        {
            if (r.EventStart == null) throw new AppException("Enter the event's start date.");
            var end = r.EventEnd ?? r.EventStart;
            if (end < r.EventStart) throw new AppException("The event can't end before it starts.");
            m.EventStart = r.EventStart; m.EventEnd = end;
            m.CloseAfterDays = Math.Clamp(r.CloseAfterDays ?? s.DefaultCloseDays, 0, 60);
            // New dates in the future reopen an event that was closed (the address hasn't been released yet).
            if (m.ClosedAt != null && ClosesAt(m) > DateTime.UtcNow) m.ClosedAt = null;
        }
        else { m.EventStart = null; m.EventEnd = null; m.CloseAfterDays = 0; }

        // Addresses: path (always), subdomain and own domain (when MP4 allows them). One namespace with agency websites.
        var slug = (r.Slug ?? "").Trim().ToLowerInvariant();
        if (!SlugRx.IsMatch(slug)) throw new AppException("The address may use 3–40 small letters, digits and hyphens (e.g. kumbh-mela-2027).");
        if (ChannelService.ReservedSlugs.Contains(slug) || Marketplace4Travel.Api.Controllers.SitesController.StoreSlug.IsMatch(slug) || slug.StartsWith("x") && Regex.IsMatch(slug, @"^x\d+-")) throw new AppException("This address is reserved. Choose another one.");
        if (await db.Portals.AnyAsync(p => p.Slug == slug) || await db.Set<MiniSite>().AnyAsync(x => x.Slug == slug && x.Id != m.Id))
            throw new AppException("This address is already taken. Choose another one.");
        m.Slug = slug;
        var sub = string.IsNullOrWhiteSpace(r.Subdomain) ? null : r.Subdomain.Trim().ToLowerInvariant();
        if (sub != null)
        {
            if (!s.AllowSubdomains) throw new AppException("Subdomains are not available for mini-sites.");
            if (!SlugRx.IsMatch(sub) || ChannelService.ReservedSlugs.Contains(sub) || sub == "www") throw new AppException("The subdomain may use 3–40 small letters, digits and hyphens.");
            if (await db.Portals.AnyAsync(p => p.Subdomain == sub) || await db.Set<MiniSite>().AnyAsync(x => x.Subdomain == sub && x.Id != m.Id))
                throw new AppException("This subdomain is already taken.");
        }
        m.Subdomain = sub;
        var dom = string.IsNullOrWhiteSpace(r.CustomDomain) ? null : r.CustomDomain.Trim().ToLowerInvariant().Replace("https://", "").Replace("http://", "").TrimEnd('/');
        if (dom != null)
        {
            if (!s.AllowCustomDomains) throw new AppException("Own domains are not available for mini-sites.");
            if (!DomainRx.IsMatch(dom)) throw new AppException("Check the domain (e.g. www.kumbh-tours.com).");
            var bare = dom.StartsWith("www.") ? dom[4..] : dom;
            if (await db.Portals.AnyAsync(p => p.CustomDomain == dom || p.CustomDomain == bare || p.CustomDomain == "www." + bare)
                || await db.Set<MiniSite>().AnyAsync(x => x.Id != m.Id && (x.CustomDomain == dom || x.CustomDomain == bare || x.CustomDomain == "www." + bare)))
                throw new AppException("This domain is already used by another website.");
        }
        if (dom != m.CustomDomain) m.CustomDomainApproved = false;
        m.CustomDomain = dom;

        // Listings: the seller's own, in its order; how each is booked.
        var ls = (r.Listings ?? []).GroupBy(l => l.Id).Select(g => g.First()).ToList();
        if (ls.Count > s.MaxListings) throw new AppException($"A mini-site can show up to {s.MaxListings} listings.");
        var ownIds = (await PickListingsAsync(ownerId)).Select(x => x.Id).ToHashSet();
        if (ls.FirstOrDefault(l => !ownIds.Contains(l.Id)) is { } bad) throw new AppException($"Listing #{bad.Id} isn't one of your own listings.");
        ls = ls.Select(l =>
        {
            var mode = l.Mode != null && Modes.Contains(l.Mode) ? l.Mode : "site";
            var url = mode == "redirect" ? SafeUrl(l.Url) ?? throw new AppException("Enter the booking page address (https://…) for each listing that books on your own website.") : null;
            return new MiniListing(l.Id, mode, url);
        }).ToList();
        m.ListingsJson = JsonSerializer.Serialize(ls, Json.Options);

        var notices = (r.Notices ?? []).Take(30).Select(n => new MiniNotice(string.IsNullOrWhiteSpace(n.Id) ? Crypto.RandomCode(8).ToLowerInvariant() : n.Id[..Math.Min(16, n.Id.Length)],
            Clip(n.Title, 150) ?? throw new AppException("Each notice needs a title."), Clip(n.Text, 1500), n.Level is "info" or "warning" or "urgent" ? n.Level : "info",
            n.At ?? DateTime.UtcNow, n.Pinned, n.Until)).ToList();
        m.NoticesJson = JsonSerializer.Serialize(notices, Json.Options);

        var c = r.Content ?? new MiniContent();
        c = new MiniContent(
            (c.Highlights ?? []).Take(8).Where(h => !string.IsNullOrWhiteSpace(h.Title)).Select(h => new MiniHighlight(Clip(h.Icon, 8), Clip(h.Title, 80)!, Clip(h.Text, 300))).ToList(),
            (c.Faqs ?? []).Take(25).Where(f => !string.IsNullOrWhiteSpace(f.Q)).Select(f => new MiniFaq(Clip(f.Q, 200)!, Clip(f.A, 1500) ?? "")).ToList(),
            (c.Gallery ?? []).Select(Picture).Where(x => x != null).Cast<string>().Take(24).ToList(),
            (c.Schedule ?? []).Take(60).Where(x => !string.IsNullOrWhiteSpace(x.Title)).Select(x => new MiniScheduleItem(Clip(x.Day, 40), Clip(x.Time, 20), Clip(x.Title, 150)!, Clip(x.Text, 500))).ToList(),
            (c.Infos ?? []).Take(12).Where(x => !string.IsNullOrWhiteSpace(x.Title)).Select(x => new MiniInfo(Clip(x.Title, 100)!, Clip(x.Text, 1500) ?? "")).ToList(),
            (c.Hidden ?? []).Where(h => h is "listings" or "highlights" or "schedule" or "gallery" or "info" or "faq" or "contact" or "notices" or "venue").Distinct().ToList(),
            SafeUrl(c.MapUrl), SafeUrl(c.WebsiteUrl), Clip(c.ListingsTitle, 80));
        var content = JsonSerializer.Serialize(c, Json.Options);
        if (content.Length > 19000) throw new AppException("The site's content is too long. Shorten the FAQs or the information texts.");
        m.ContentJson = content;
        if (m.NoticesJson.Length > 15000) throw new AppException("The notices are too long. Remove old ones.");
        m.UpdatedAt = DateTime.UtcNow;
        await db.SaveChangesAsync();
        return Dto(m, s);
    }

    /// <summary>Live / Paused / Draft. Going live charges the price when MP4 has set one (event: once; product: 30 days).</summary>
    /// <param name="charge">false = sample data (no wallet charge).</param>
    public async Task<MiniSiteDto> SetStatusAsync(int ownerId, int id, string? status, bool charge = true)
    {
        var m = await FindAsync(ownerId, id);
        var s = await SettingsAsync();
        if (status is not ("Live" or "Paused" or "Draft")) throw new AppException("Choose Live, Paused or Draft.");
        if (m.ReleasedAt != null) throw new AppException("This event site is closed.");
        if (status == "Live")
        {
            var ent = await EntitlementAsync(ownerId);
            if (!ent.Available) throw new AppException(ent.WhyNot ?? "Mini-sites are not available.");
            if (m.SuspendedAt != null) throw new AppException($"{Brand.Name} has taken this site down. Contact {Brand.Name} support.");
            // An event site may be information only (programme, venue, notices, a link to its own registration); product sites sell.
            if (Listings(m).Count == 0 && m.Kind != "Event") throw new AppException("Add at least one listing before going live.");
            if (ClosesAt(m) is { } c && DateTime.UtcNow >= c) throw new AppException("This event is already over.");
            if (charge) await ChargeAsync(m, s, false);
        }
        m.Status = status; m.UpdatedAt = DateTime.UtcNow;
        await db.SaveChangesAsync();
        return Dto(m, s);
    }

    /// <summary>Charges what MP4 has set (0 = free): an event site once, a product site 30 days at a time. Throws when the wallet is short (not when renewing).</summary>
    private async Task<bool> ChargeAsync(MiniSite m, MiniSiteSettings s, bool renewal)
    {
        decimal price; string what;
        if (m.Kind == "Event") { if (s.EventPrice <= 0 || m.EventPaid) return true; price = s.EventPrice; what = $"Mini-site (event): {m.Title}"; }
        else
        {
            if (s.ProductMonthly <= 0 || m.PaidUntil > DateTime.UtcNow) return true;
            // First days free: a product site that never paid starts its free period (no charge), then pays every 30 days.
            if (m.PaidUntil == null && s.FreeDays > 0)
            {
                m.PaidUntil = DateTime.UtcNow.AddDays(s.FreeDays);
                await notify.NotifyAsync(m.OwnerId, "minisite.price", "Mini-site: free period started",
                    $"\"{m.Title}\" is free until {m.PaidUntil:dd MMM yyyy}; after that it costs ₹{s.ProductMonthly:N0} per 30 days from Wallet & Services.", "/app/mini-sites", email: false);
                return true;
            }
            price = s.ProductMonthly; what = $"Mini-site (30 days): {m.Title}";
        }
        var acc = await billing.AccountAsync(m.OwnerId);
        if (acc.WalletBalance < price)
        {
            if (renewal) return false;
            throw new AppException($"Going live costs ₹{price:N0}{(m.Kind == "Event" ? " (once for this event)" : " for 30 days")}. Add money to Wallet & Services first (you have ₹{acc.WalletBalance:N0}).");
        }
        acc.WalletBalance -= price;
        db.ServiceUsages.Add(new ServiceUsage { UserId = m.OwnerId, Kind = UsageKind.MiniSite, Amount = price, Method = BillingMethod.Prepaid, Description = what });
        if (m.Kind == "Event") m.EventPaid = true; else m.PaidUntil = (m.PaidUntil > DateTime.UtcNow ? m.PaidUntil.Value : DateTime.UtcNow).AddDays(30);
        return true;
    }

    public async Task DeleteAsync(int ownerId, int id)
    {
        var m = await FindAsync(ownerId, id);
        db.Remove(m);
        await db.SaveChangesAsync();
    }

    // ---------------- Admin ----------------

    public async Task<MiniSiteRow> SuspendAsync(int id, MiniSiteSuspendRequest r)
    {
        var m = await db.Set<MiniSite>().FirstOrDefaultAsync(x => x.Id == id) ?? throw new AppException("Not found", 404);
        if (r.Suspend)
        {
            var why = Clip(r.Reason, 300) ?? throw new AppException("Write why the site is taken down; the agency is told.");
            m.SuspendedAt = DateTime.UtcNow; m.SuspendReason = why;
            await notify.NotifyAsync(m.OwnerId, "minisite.suspended", "Mini-site taken down", $"{Brand.Name} has taken your mini-site \"{m.Title}\" down: {why}", "/app/mini-sites");
        }
        else
        {
            m.SuspendedAt = null; m.SuspendReason = null;
            await notify.NotifyAsync(m.OwnerId, "minisite.restored", "Mini-site back on", $"Your mini-site \"{m.Title}\" is back on.", "/app/mini-sites");
        }
        await db.SaveChangesAsync();
        return (await RowsAsync(db.Set<MiniSite>().Where(x => x.Id == id), true)).First();
    }

    public async Task<MiniSiteRow> ApproveDomainAsync(int id, bool approve)
    {
        var m = await db.Set<MiniSite>().FirstOrDefaultAsync(x => x.Id == id) ?? throw new AppException("Not found", 404);
        if (approve && string.IsNullOrWhiteSpace(m.CustomDomain)) throw new AppException("This site has no own domain.");
        m.CustomDomainApproved = approve;
        if (approve) await notify.NotifyAsync(m.OwnerId, "minisite.domain", "Own domain live", $"{m.CustomDomain} now opens your mini-site \"{m.Title}\".", "/app/mini-sites");
        await db.SaveChangesAsync();
        return (await RowsAsync(db.Set<MiniSite>().Where(x => x.Id == id), true)).First();
    }

    // ---------------- The job: events close by themselves, addresses are released, monthly renewals ----------------

    public async Task<int> RunAsync(DateTime now, int? onlySite = null)
    {
        var s = await SettingsAsync();
        var n = 0;
        var events = await db.Set<MiniSite>().Where(m => m.Kind == "Event" && m.ReleasedAt == null && (onlySite == null || m.Id == onlySite)).ToListAsync();
        foreach (var m in events)
        {
            if (ClosesAt(m) is not { } c || now < c) continue;
            if (m.ClosedAt == null)
            {
                m.ClosedAt = now; n++;
                await notify.NotifyAsync(m.OwnerId, "minisite.closed", "Event site closed",
                    $"\"{m.Title}\" is over: the site now shows a thank-you page{(s.ReleaseDays > 0 ? $" and its address is released on {c.AddDays(s.ReleaseDays):dd MMM yyyy}" : "")}.", "/app/mini-sites", email: false);
            }
            if (now >= c.AddDays(s.ReleaseDays))
            {
                var old = m.Slug;
                m.ReleasedAt = now; m.Slug = $"x{m.Id}-{old}"[..Math.Min(60, $"x{m.Id}-{old}".Length)]; m.Subdomain = null; m.CustomDomain = null; m.CustomDomainApproved = false; n++;
                await notify.NotifyAsync(m.OwnerId, "minisite.released", "Event site address released", $"The address of \"{m.Title}\" ({old}) was released.", "/app/mini-sites", email: false);
            }
        }
        if (s.ProductMonthly > 0)
        {
            var due = await db.Set<MiniSite>().Where(m => m.Kind == "Product" && m.Status == "Live" && m.SuspendedAt == null && (m.PaidUntil == null || m.PaidUntil < now)).ToListAsync();
            foreach (var m in due)
            {
                if (await ChargeAsync(m, s, true)) { n++; continue; }
                m.Status = "Paused"; n++;
                await notify.NotifyAsync(m.OwnerId, "minisite.unpaid", "Mini-site paused",
                    $"\"{m.Title}\" was paused: its monthly price (₹{s.ProductMonthly:N0}) couldn't be taken from Wallet & Services. Add money and switch it on again.", "/app/mini-sites");
            }
        }
        await db.SaveChangesAsync();
        return n;
    }

    // ---------------- Helpers ----------------

    private static string? Clip(string? s, int n) { if (string.IsNullOrWhiteSpace(s)) return null; s = s.Trim(); return s.Length > n ? s[..n] : s; }
    private static string? Picture(string? url)
    {
        var u = Clip(url, 500);
        if (u == null) return null;
        return u.StartsWith("/uploads/") || u.StartsWith("/demo/") || u.StartsWith("https://") ? u : throw new AppException("Pictures must be uploaded (or an https:// address).");
    }
    private static string? SafeUrl(string? url)
    {
        var u = Clip(url, 500);
        if (u == null) return null;
        return Uri.TryCreate(u, UriKind.Absolute, out var x) && (x.Scheme == "https" || x.Scheme == "http") ? u : throw new AppException($"Check the address \"{u}\" (it must start with https://).");
    }
}

public class MiniSiteJob(IServiceScopeFactory scopes, ILogger<MiniSiteJob> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stop)
    {
        try { await Task.Delay(TimeSpan.FromSeconds(40), stop); } catch { return; }
        while (!stop.IsCancellationRequested)
        {
            try { using var scope = scopes.CreateScope(); await scope.ServiceProvider.GetRequiredService<MiniSiteService>().RunAsync(DateTime.UtcNow); }
            catch (Exception ex) when (ex is not OperationCanceledException) { log.LogWarning(ex, "Mini-site job failed"); }
            try { await Task.Delay(TimeSpan.FromMinutes(30), stop); } catch { return; }
        }
    }
}

[ApiController]
[Authorize]
public class MiniSitesController(MiniSiteService svc, AppDbContext db, ChannelService channels, IConfiguration config) : ControllerBase
{
    [HttpGet("/api/mini-sites")]
    public async Task<object> Mine() => new { entitlement = await svc.EntitlementAsync(User.UserId()), sites = await svc.MineAsync(User.UserId()) };

    /// <summary>"Copy from a website": reads a public page and returns the mini-site texts + pictures (copied onto our server) for the editor.</summary>
    [HttpPost("/api/mini-sites/copy"), Microsoft.AspNetCore.RateLimiting.EnableRateLimiting("places")]
    public async Task<MiniCopyResult> Copy(MiniCopyRequest r, [FromServices] MiniSiteCopyService copy)
    {
        var ent = await svc.EntitlementAsync(User.UserId());
        if (!ent.Available) throw new AppException(ent.WhyNot ?? "Mini-sites are not available.");
        return await copy.CopyAsync(User.UserId(), r.Url, r.Kind);
    }

    [HttpGet("/api/mini-sites/listings")] public Task<List<MiniPickListing>> Listings() => svc.PickListingsAsync(User.UserId());
    [HttpGet("/api/mini-sites/{id:int}")] public Task<MiniSiteDto> Get(int id) => svc.GetAsync(User.UserId(), id);

    [HttpPost("/api/mini-sites")]
    public async Task<IActionResult> Create(MiniSiteRequest r) { var d = await svc.SaveAsync(User.UserId(), null, r); return Ok(new { site = d, message = "Mini-site saved." }); }

    [HttpPut("/api/mini-sites/{id:int}")]
    public async Task<IActionResult> Update(int id, MiniSiteRequest r) { var d = await svc.SaveAsync(User.UserId(), id, r); return Ok(new { site = d, message = "Mini-site saved." }); }

    [HttpPost("/api/mini-sites/{id:int}/status")]
    public async Task<IActionResult> Status(int id, MiniSiteStatusRequest r)
    {
        var d = await svc.SetStatusAsync(User.UserId(), id, r.Status);
        return Ok(new { site = d, message = d.Status == "Live" ? "Your mini-site is live." : d.Status == "Paused" ? "Mini-site paused." : "Mini-site back to draft." });
    }

    /// <summary>Orders placed on this mini-site (mark paid / cancel use the website-order endpoints, /api/my-portal/orders/{id}/…).</summary>
    [HttpGet("/api/mini-sites/{id:int}/orders")]
    public async Task<List<ChannelOrderDto>> Orders(int id)
    {
        var me = User.UserId();
        if (!await db.MiniSites.AnyAsync(m => m.Id == id && m.OwnerId == me)) throw new AppException("Not found", 404);
        return (await channels.Orders.Where(o => o.OwnerId == me && o.MiniSiteId == id).OrderByDescending(o => o.Id).Take(300).ToListAsync()).Select(o => ChannelService.ToDto(o, true)).ToList();
    }

    [HttpDelete("/api/mini-sites/{id:int}")]
    public async Task<IActionResult> Delete(int id) { await svc.DeleteAsync(User.UserId(), id); return Ok(new { message = "Mini-site deleted." }); }

    [HttpGet("/api/mini-sites/{id:int}/domain-check")]
    public async Task<DomainCheckDto> DomainCheck(int id)
    {
        var m = await db.Set<MiniSite>().AsNoTracking().FirstOrDefaultAsync(x => x.Id == id && x.OwnerId == User.UserId()) ?? throw new AppException("Not found", 404);
        return await DomainChecks.CheckAsync(new Portal { Slug = m.Slug, Subdomain = m.Subdomain, CustomDomain = m.CustomDomain, CustomDomainApproved = m.CustomDomainApproved },
            await channels.GetSettingsAsync(), Request.Host.Host, config);
    }

    // ---- Admin ----

    [HttpGet("/api/admin/mini-sites"), Authorize(Roles = nameof(UserRole.Admin))]
    public async Task<object> AdminList() => new { settings = await svc.SettingsAsync(), sites = await svc.RowsAsync(db.Set<MiniSite>(), true), baseDomain = (await channels.GetSettingsAsync()).BaseDomain };

    [HttpPut("/api/admin/mini-sites/settings"), Authorize(Roles = nameof(UserRole.Admin))]
    public async Task<IActionResult> SaveSettings(MiniSiteSettings s)
    {
        await SuperAdminOnly.CheckAsync(db, User);
        return Ok(new { settings = await svc.SaveSettingsAsync(s), message = "Mini-site settings saved." });
    }

    [HttpPost("/api/admin/mini-sites/{id:int}/suspend"), Authorize(Roles = nameof(UserRole.Admin))]
    public async Task<IActionResult> Suspend(int id, MiniSiteSuspendRequest r)
        => Ok(new { site = await svc.SuspendAsync(id, r), message = r.Suspend ? "Mini-site taken down; the agency was told." : "Mini-site back on." });

    [HttpPost("/api/admin/mini-sites/{id:int}/domain"), Authorize(Roles = nameof(UserRole.Admin))]
    public async Task<IActionResult> Domain(int id, MiniSiteDomainRequest r)
        => Ok(new { site = await svc.ApproveDomainAsync(id, r.Approve), message = r.Approve ? "Own domain approved." : "Own domain switched off." });

    [HttpGet("/api/admin/mini-sites/{id:int}/domain-check"), Authorize(Roles = nameof(UserRole.Admin))]
    public async Task<DomainCheckDto> AdminDomainCheck(int id)
    {
        var m = await db.Set<MiniSite>().AsNoTracking().FirstOrDefaultAsync(x => x.Id == id) ?? throw new AppException("Not found", 404);
        return await DomainChecks.CheckAsync(new Portal { Slug = m.Slug, Subdomain = m.Subdomain, CustomDomain = m.CustomDomain, CustomDomainApproved = m.CustomDomainApproved },
            await channels.GetSettingsAsync(), Request.Host.Host, config);
    }

    /// <summary>Runs the close / release / renewal job as of a time (tests).</summary>
    [HttpPost("/api/admin/mini-sites/run"), Authorize(Roles = nameof(UserRole.Admin))]
    public async Task<IActionResult> Run([FromQuery] DateTime? at, [FromQuery] int? site)
    {
        await SuperAdminOnly.CheckAsync(db, User);
        return Ok(new { changed = await svc.RunAsync(at?.ToUniversalTime() ?? DateTime.UtcNow, site), message = "Mini-site job ran." });
    }
}
