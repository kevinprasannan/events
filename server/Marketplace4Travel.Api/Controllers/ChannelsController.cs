using System.Text.RegularExpressions;
using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Marketplace4Travel.Api.Infrastructure;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Controllers;

/// <summary>The public side of an agent's own portal: catalog, booking, payment, sub-agent sign-in.</summary>
[ApiController]
[AllowAnonymous]
[Route("api/sites")]
public class SitesController(AppDbContext db, ChannelService channels, PaymentGateway gateway, PaymentFulfilment fulfilment) : ControllerBase
{
    /// <summary>Finds the portal for a subdomain or the agent's own domain (used by the website on load).</summary>
    [HttpGet("resolve")]
    public async Task<IActionResult> Resolve([FromQuery] string host)
    {
        var s = await channels.GetSettingsAsync();
        host = (host ?? "").Trim().ToLowerInvariant().Split(':')[0];
        Portal? p = null;
        if (s.AllowSubdomains && host.EndsWith("." + s.BaseDomain))
        {
            var sub = host[..^(s.BaseDomain.Length + 1)];
            if (sub != "www") p = await db.Portals.AsNoTracking().FirstOrDefaultAsync(x => x.Subdomain == sub);
        }
        if (p == null && s.AllowCustomDomains && host.Length > 0)
        {
            var bare = host.StartsWith("www.") ? host[4..] : host;
            p = await db.Portals.AsNoTracking().FirstOrDefaultAsync(x => x.CustomDomainApproved && (x.CustomDomain == host || x.CustomDomain == bare || x.CustomDomain == "www." + bare));
        }
        if (p != null) return Ok(new { slug = p.Slug });
        // Mini-sites (2 Dec 2026): their own subdomain or approved own domain.
        MiniSite? m = null;
        if (s.AllowSubdomains && host.EndsWith("." + s.BaseDomain))
        {
            var sub = host[..^(s.BaseDomain.Length + 1)];
            if (sub != "www") m = await db.MiniSites.AsNoTracking().FirstOrDefaultAsync(x => x.Subdomain == sub && x.ReleasedAt == null);
        }
        if (m == null && host.Length > 0)
        {
            var bare = host.StartsWith("www.") ? host[4..] : host;
            m = await db.MiniSites.AsNoTracking().FirstOrDefaultAsync(x => x.ReleasedAt == null && x.CustomDomainApproved && (x.CustomDomain == host || x.CustomDomain == bare || x.CustomDomain == "www." + bare));
        }
        return m == null ? NotFound(new { message = "No portal for this address." }) : Ok(new { slug = m.Slug, mini = true });
    }

    private async Task<(Portal Portal, bool Available)> PortalAsync(string slug)
    {
        var p = await db.Portals.Include(x => x.Owner).FirstOrDefaultAsync(x => x.Slug == slug.ToLower());
        if (p == null) return await MiniAsync(slug.ToLower());
        var ent = await channels.EntitlementAsync(p.OwnerId);
        return (p, p.IsActive && !p.SuspendedByAdmin && p.Owner.Status == AccountStatus.Active && ent.Portal);
    }

    private sealed record MiniHere(MiniSite Site, string State, bool Preview);
    private MiniHere? Mini => HttpContext.Items["minisite"] as MiniHere;

    /// <summary>
    /// A mini-site (2 Dec 2026) behind the same address space as agency websites: served through a stand-in portal (never saved), travellers
    /// only, the seller's picked listings only. Live = open; a draft / paused site opens only with its preview key (header X-M4T-Preview);
    /// an event that is over answers "not available" with state "over" (the thank-you page); a released address doesn't exist any more.
    /// </summary>
    private async Task<(Portal Portal, bool Available)> MiniAsync(string slug)
    {
        var m = await db.MiniSites.AsNoTracking().FirstOrDefaultAsync(x => x.Slug == slug && x.ReleasedAt == null) ?? throw new AppException("This site does not exist.", 404);
        var owner = await db.Users.AsNoTracking().FirstAsync(u => u.Id == m.OwnerId);
        var svc = HttpContext.RequestServices.GetRequiredService<MiniSiteService>();
        var (state, _) = MiniSiteService.StateOf(m, await svc.SettingsAsync(), DateTime.UtcNow);
        var key = Request.Headers["X-M4T-Preview"].ToString();
        var preview = key.Length > 0 && key == m.PreviewKey && state is "draft" or "paused" or "unpaid" or "live";
        var ok = owner.Status == AccountStatus.Active && (await svc.EntitlementAsync(m.OwnerId)).Available && (state == "live" || preview && state != "live");
        HttpContext.Items["minisite"] = new MiniHere(m, state, preview && state != "live");
        return (MiniSiteService.AsPortal(m, owner), ok);
    }

    private async Task<Portal> LivePortalAsync(string slug)
    {
        var (p, ok) = await PortalAsync(slug);
        if (!ok) throw new AppException("This site is not available right now.", 404);
        return p;
    }

    private async Task<PortalCustomer?> CustomerAsync(Portal p)
    {
        var auth = await HttpContext.AuthenticateAsync("Portal");
        if (!auth.Succeeded) return null;
        var id = int.Parse(auth.Principal!.FindFirst("pcid")!.Value);
        var c = await db.PortalCustomers.FirstOrDefaultAsync(x => x.Id == id && x.PortalId == p.Id);
        return c?.Status == PortalCustomerStatus.Active ? c : null;
    }

    private async Task<ChannelContext> ContextAsync(Portal p, bool requireBooking = false)
    {
        if (Mini is { } mh)
        {
            HttpContext.SetAuditActor(new AuditActor("Traveller", $"Visitor on {p.BrandName} (mini-site)", null, null, null));
            return new ChannelContext(p.OwnerId, ChannelKind.PortalB2C, p, null, null, Only: MiniSiteService.Listings(mh.Site).Select(l => l.Id).ToHashSet(), MiniSiteId: mh.Site.Id);
        }
        var c = p.B2BEnabled ? await CustomerAsync(p) : null;
        HttpContext.SetAuditActor(c != null ? new AuditActor("Sub-agent", $"{c.Name} ({p.BrandName})", null, c.Id, p.Id) : new AuditActor("Traveller", $"Visitor on {p.BrandName}", null, null, p.Id));
        if (c != null) return new ChannelContext(p.OwnerId, ChannelKind.PortalB2B, p, c, null);
        if (p.B2CEnabled) return new ChannelContext(p.OwnerId, ChannelKind.PortalB2C, p, null, null);
        // Agents-only portal and nobody logged in: products are visible, prices and booking need a login.
        if (requireBooking) throw new AppException("Please log in with your agent account to book.", 401);
        return new ChannelContext(p.OwnerId, ChannelKind.PortalB2B, p, null, null);
    }

    private async Task<bool> OnlinePaymentAsync(Portal p) => p.B2COnlinePayment && gateway.Enabled && (await channels.GetSettingsAsync()).B2COnlinePaymentsAllowed;

    [HttpGet("{slug}")]
    public async Task<PortalPublicDto> Get(string slug)
    {
        var (p, ok) = await PortalAsync(slug);
        var online = ok && await OnlinePaymentAsync(p);
        var dto = new PortalPublicDto(p.Slug, p.BrandName, p.Tagline, p.About, p.LogoUrl, p.PrimaryColor, p.AccentColor, p.ContactEmail, p.ContactPhone,
            p.B2BEnabled, p.B2CEnabled, online, ok, online ? gateway.Provider : null, online ? gateway.PublicKey : null, ok && (await channels.GetSettingsAsync()).AllowInstallableApp, p.AppIconUrl);
        return Mini is { } mh ? dto with { Mini = MiniSiteService.Public(mh.Site, mh.State, mh.Preview, DateTime.UtcNow) } : dto;
    }

    /// <summary>
    /// The agency's installable app (web app manifest): their name, colours and icon. <paramref name="root"/> = opened on their own
    /// domain / subdomain (the app starts at "/"), else at /p/{slug}.
    /// </summary>
    [HttpGet("{slug}/manifest.webmanifest")]
    public async Task<IActionResult> Manifest(string slug, [FromQuery] bool root = false)
    {
        var (p, ok) = await PortalAsync(slug);
        if (!ok || !(await channels.GetSettingsAsync()).AllowInstallableApp) return NotFound();
        var start = root ? "/" : $"/p/{p.Slug}/";
        var shortName = p.BrandName.Length <= 12 ? p.BrandName : p.BrandName.Split(' ', StringSplitOptions.RemoveEmptyEntries).FirstOrDefault() ?? p.BrandName[..12];
        var icons = new List<object>();
        if (!string.IsNullOrWhiteSpace(p.AppIconUrl))
        {
            icons.Add(new { src = p.AppIconUrl, sizes = "512x512", type = "image/png", purpose = "any" });
            icons.Add(new { src = p.AppIconUrl, sizes = "192x192", type = "image/png", purpose = "any" });
        }
        icons.Add(new { src = $"/api/sites/{p.Slug}/app-icon.svg", sizes = "any", type = "image/svg+xml", purpose = "any" });
        icons.Add(new { src = $"/api/sites/{p.Slug}/app-icon.svg?maskable=true", sizes = "any", type = "image/svg+xml", purpose = "maskable" });
        var manifest = new
        {
            id = start, name = p.BrandName, short_name = shortName.Length > 12 ? shortName[..12] : shortName,
            description = p.Tagline ?? $"Book with {p.BrandName}", start_url = start, scope = start, display = "standalone", orientation = "portrait",
            theme_color = p.PrimaryColor, background_color = "#ffffff", icons,
        };
        Response.Headers.CacheControl = "public, max-age=3600";
        return Content(System.Text.Json.JsonSerializer.Serialize(manifest), "application/manifest+json");
    }

    /// <summary>App icon with the brand's initials in its colours (used when the agency hasn't uploaded one).</summary>
    [HttpGet("{slug}/app-icon.svg")]
    public async Task<IActionResult> AppIcon(string slug, [FromQuery] bool maskable = false)
    {
        var (p, _) = await PortalAsync(slug);
        var words = System.Text.RegularExpressions.Regex.Matches(p.BrandName, @"[A-Za-z0-9]+").Select(m => m.Value).ToList();
        var initials = string.Concat(words.Take(2).Select(w => char.ToUpperInvariant(w[0])));
        if (initials.Length == 0) initials = "?";
        var r = maskable ? 0 : 96;
        var svg = $"<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 512 512\"><rect width=\"512\" height=\"512\" rx=\"{r}\" fill=\"{p.PrimaryColor}\"/>" +
                  $"<rect x=\"96\" y=\"392\" width=\"320\" height=\"16\" rx=\"8\" fill=\"{p.AccentColor}\"/>" +
                  $"<text x=\"256\" y=\"300\" text-anchor=\"middle\" font-family=\"Arial, Helvetica, sans-serif\" font-size=\"{(initials.Length > 1 ? 190 : 230)}\" font-weight=\"700\" fill=\"#ffffff\">{System.Net.WebUtility.HtmlEncode(initials)}</text></svg>";
        Response.Headers.CacheControl = "public, max-age=3600";
        return Content(svg, "image/svg+xml");
    }

    [HttpGet("{slug}/catalog")]
    public async Task<List<ChannelItemDto>> Catalog(string slug, [FromQuery] InventoryCategory? category, [FromQuery] string? q, [FromServices] LookToBook l2b)
    {
        var p = await LivePortalAsync(slug);
        var ctx = await ContextAsync(p);
        Response.LookWarning(await l2b.PortalAsync(p, ctx.Customer, HttpContext));
        var items = await channels.CatalogAsync(p.OwnerId, p.IncludeOwnInventory, p.IncludeSupplierContent, ctx.Channel, only: ctx.Only);
        if (category.HasValue) items = items.Where(e => e.Inv.Category == category).ToList();
        if (!string.IsNullOrWhiteSpace(q))
        {
            var t = q.Trim();
            items = items.Where(e => e.Inv.Title.Contains(t, StringComparison.OrdinalIgnoreCase) || (e.Inv.Origin ?? "").Contains(t, StringComparison.OrdinalIgnoreCase)
                                     || (e.Inv.Destination ?? "").Contains(t, StringComparison.OrdinalIgnoreCase)).ToList();
        }
        // Without B2C, anonymous visitors see the products but not prices.
        var hidePrices = ctx.Customer == null && !p.B2CEnabled;
        return items.Take(200).Select(e => ChannelService.ToItem(e, ctx.Markup, false)).Select(d => hidePrices ? d with { Price = 0 } : d).ToList();
    }

    /// <summary>
    /// The chat on an agency's website (owner, 30 Nov 2026: "customer portal chat: all the packages, activities, offline content, need to get
    /// buy"): the traveller asks; the answer comes from the agency's own FAQ, about / contact and the details of its matching listings (its
    /// catalogue at the website's prices), with those listings as cards to open and book on this website. Rate limited; a daily cap per IP.
    /// </summary>
    [HttpPost("{slug}/chat"), Microsoft.AspNetCore.RateLimiting.EnableRateLimiting("places")]
    public async Task<IActionResult> Chat(string slug, KbAsk r, [FromServices] KnowledgeService kb, [FromServices] ChatProductService products, [FromServices] SiteChatAddon addon)
    {
        var p = await LivePortalAsync(slug);
        if (string.IsNullOrWhiteSpace(r.Question)) throw new AppException("Write your question.");
        var s = await kb.SettingsAsync();
        if (!s.Public) return StatusCode(409, new { message = "Chat is switched off." });
        var ip = HttpContext.Connection.RemoteIpAddress?.ToString();
        if (s.PublicPerIpDaily > 0 && await kb.AskedTodayAsync(null, ip, "site") >= s.PublicPerIpDaily * 2) return StatusCode(429, new { message = "You've asked a lot of questions today. Please send us an enquiry and we'll get back to you." });
        // The website chat add-on (30 Nov 2026): off = no chat; over the free conversations with an empty wallet = enquiry only.
        var mode = await addon.AdmitAsync(p.OwnerId, ip, p.BrandName);
        if (mode == "off") return StatusCode(409, new { message = "Chat is switched off." });
        if (mode == "enquiry") return StatusCode(402, new { message = "Please send us an enquiry and we'll get back to you shortly.", mode });
        var ctx = await ContextAsync(p);
        var q = r.Question.Length > 1000 ? r.Question[..1000] : r.Question;
        var found = await products.FindAsync(new FlightViewer.Portal(ctx, ctx.Customer == null && !p.B2CEnabled), q, id => $"item/{id}", showSeller: false);
        var invs = await db.Inventories.AsNoTracking().Where(i => found.Select(f => f.Id).Contains(i.Id)).ToDictionaryAsync(i => i.Id);
        var details = ChatProductService.Details(found.Where(f => invs.ContainsKey(f.Id)).Select(f => (invs[f.Id], f)));
        var about = string.Join("\n", new[] { p.Tagline, p.About, p.ContactPhone != null ? $"Phone / WhatsApp: {p.ContactPhone}" : null, p.ContactEmail != null ? $"Email: {p.ContactEmail}" : null }.Where(x => !string.IsNullOrWhiteSpace(x)));
        return Ok(await kb.SiteAnswerAsync(p.OwnerId, p.BrandName, about, q, found, details, ip));
    }

    /// <summary>Is the chat on for this website, in which mode, and which extras (availability, enquiry, booking check).</summary>
    [HttpGet("{slug}/chat/on")]
    public async Task<object> ChatOn(string slug, [FromServices] KnowledgeService kb, [FromServices] SiteChatAddon addon)
    {
        var p = await LivePortalAsync(slug);
        var st = await addon.StatusAsync(p.OwnerId);
        var on = (await kb.SettingsAsync()).Public && st.On;
        return new { on, mode = on ? st.Mode : "off", availability = st.Availability, enquiry = st.Enquiry, bookingCheck = st.BookingCheck && Mini == null };
    }

    /// <summary>Check a listing for a date in the chat: the website's own quote (its prices, dates and stock rules).</summary>
    [HttpPost("{slug}/chat/availability"), Microsoft.AspNetCore.RateLimiting.EnableRateLimiting("places")]
    public async Task<SiteChatAvailability> ChatAvailability(string slug, SiteChatAvailabilityReq r, [FromServices] SiteChatAddon addon)
    {
        var p = await LivePortalAsync(slug);
        var st = await addon.StatusAsync(p.OwnerId);
        if (!st.On || !st.Availability) throw new AppException("Availability in the chat is switched off.", 409);
        var ctx = await ContextAsync(p);
        var hidden = ctx.Customer == null && !p.B2CEnabled;
        try
        {
            var q = await channels.QuoteAsync(ctx, new ChannelQuoteRequest(r.ItemId, Math.Clamp(r.Quantity, 1, 50), r.Date, r.Nights));
            return hidden
                ? new SiteChatAvailability(true, "Available. Log in to see the price and book.", null, null, null)
                : new SiteChatAvailability(true, $"Available for {Math.Clamp(r.Quantity, 1, 50)}{(r.Date is DateTime d ? $" on {d:dd MMM yyyy}" : "")}.", q.Total, q.UnitPrice, q.Currency);
        }
        catch (AppException e) when (e.StatusCode < 500 && e.StatusCode != 404)
        {
            return new SiteChatAvailability(false, e.Message, null, null, null);
        }
    }

    /// <summary>"Check my booking" in the chat: the website order's reference + the phone or email it was booked with.</summary>
    [HttpPost("{slug}/chat/booking"), EnableRateLimiting("auth")]
    public async Task<IActionResult> ChatBooking(string slug, SiteChatBookingReq r, [FromServices] SiteChatAddon addon)
    {
        var p = await LivePortalAsync(slug);
        var st = await addon.StatusAsync(p.OwnerId);
        if (!st.On || !st.BookingCheck) return StatusCode(409, new { message = "Booking check in the chat is switched off." });
        var b = await addon.BookingAsync(p.Id, r);
        return b == null ? NotFound(new { message = "We couldn't find a booking with that reference and phone / email. Please check them, or send us an enquiry." }) : Ok(b);
    }

    [HttpGet("{slug}/search/options")]
    public async Task<SearchOptionsDto> SearchOptions(string slug, [FromQuery] InventoryCategory category, [FromServices] ProductSearch search, [FromServices] FlightService flights)
    {
        var p = await LivePortalAsync(slug);
        if (!(await flights.OptionsAsync()).PortalSearch) throw new AppException("Search is not available on this site.", 404);
        var ctx = await ContextAsync(p);
        return await search.OptionsAsync(new FlightViewer.Portal(ctx, ctx.Customer == null && !p.B2CEnabled), category);
    }

    [HttpPost("{slug}/search")]
    public async Task<ProductSearchResultDto> ProductSearch(string slug, ProductSearchRequest req, [FromServices] ProductSearch search, [FromServices] FlightService flights, [FromServices] LookToBook l2b)
    {
        var p = await LivePortalAsync(slug);
        if (!(await flights.OptionsAsync()).PortalSearch) throw new AppException("Search is not available on this site.", 404);
        var ctx = await ContextAsync(p);
        Response.LookWarning(await l2b.PortalAsync(p, ctx.Customer, HttpContext));
        return await search.SearchAsync(new FlightViewer.Portal(ctx, ctx.Customer == null && !p.B2CEnabled), req);
    }

    [HttpPost("{slug}/search/buses")]
    public async Task<BusSearchResultDto> Buses(string slug, BusSearchRequest req, [FromServices] ProductSearch search, [FromServices] FlightService flights, [FromServices] LookToBook l2b)
    {
        var p = await LivePortalAsync(slug);
        if (!(await flights.OptionsAsync()).PortalSearch) throw new AppException("Search is not available on this site.", 404);
        var ctx = await ContextAsync(p);
        Response.LookWarning(await l2b.PortalAsync(p, ctx.Customer, HttpContext));
        return await search.BusesAsync(new FlightViewer.Portal(ctx, ctx.Customer == null && !p.B2CEnabled), req);
    }

    [HttpPost("{slug}/search/cruises")]
    public async Task<CruiseSearchResultDto> Cruises(string slug, CruiseSearchRequest req, [FromServices] ProductSearch search, [FromServices] FlightService flights, [FromServices] LookToBook l2b)
    {
        var p = await LivePortalAsync(slug);
        if (!(await flights.OptionsAsync()).PortalSearch) throw new AppException("Search is not available on this site.", 404);
        var ctx = await ContextAsync(p);
        Response.LookWarning(await l2b.PortalAsync(p, ctx.Customer, HttpContext));
        return await search.CruisesAsync(new FlightViewer.Portal(ctx, ctx.Customer == null && !p.B2CEnabled), req);
    }

    [HttpGet("{slug}/search/transfers/options")]
    public async Task<TransferOptionsDto> TransferOptions(string slug, [FromServices] ProductSearch search, [FromServices] FlightService flights)
    {
        var p = await LivePortalAsync(slug);
        if (!(await flights.OptionsAsync()).PortalSearch) throw new AppException("Search is not available on this site.", 404);
        var ctx = await ContextAsync(p);
        return await search.TransferOptionsAsync(new FlightViewer.Portal(ctx, ctx.Customer == null && !p.B2CEnabled));
    }

    [HttpPost("{slug}/search/transfers")]
    public async Task<TransferSearchResultDto> Transfers(string slug, TransferSearchRequest req, [FromServices] ProductSearch search, [FromServices] FlightService flights, [FromServices] LookToBook l2b)
    {
        var p = await LivePortalAsync(slug);
        if (!(await flights.OptionsAsync()).PortalSearch) throw new AppException("Search is not available on this site.", 404);
        var ctx = await ContextAsync(p);
        Response.LookWarning(await l2b.PortalAsync(p, ctx.Customer, HttpContext));
        return await search.TransfersAsync(new FlightViewer.Portal(ctx, ctx.Customer == null && !p.B2CEnabled), req);
    }

    [HttpGet("{slug}/flights/routes")]
    public async Task<List<FlightRouteDto>> FlightRoutes(string slug, [FromServices] FlightService flights)
    {
        var p = await LivePortalAsync(slug);
        if (!(await flights.OptionsAsync()).PortalSearch) throw new AppException("Flight search is not available on this site.", 404);
        var ctx = await ContextAsync(p);
        return await flights.RoutesAsync(new FlightViewer.Portal(ctx, ctx.Customer == null && !p.B2CEnabled));
    }

    /// <summary>Flight search on the portal: the owner's own and suppliers' airline fares at the portal's price (supplier names hidden).</summary>
    [HttpPost("{slug}/flights/search")]
    public async Task<FlightSearchResultDto> FlightSearch(string slug, FlightSearchRequest req, [FromServices] FlightService flights, [FromServices] LookToBook l2b)
    {
        var p = await LivePortalAsync(slug);
        if (!(await flights.OptionsAsync()).PortalSearch) throw new AppException("Flight search is not available on this site.", 404);
        var ctx = await ContextAsync(p);
        Response.LookWarning(await l2b.PortalAsync(p, ctx.Customer, HttpContext));
        return await flights.SearchAsync(new FlightViewer.Portal(ctx, ctx.Customer == null && !p.B2CEnabled), req);
    }

    [HttpGet("{slug}/catalog/{id:int}")]
    public async Task<ChannelItemDto> Item(string slug, int id, [FromServices] LookToBook l2b)
    {
        var p = await LivePortalAsync(slug);
        var ctx = await ContextAsync(p);
        Response.LookWarning(await l2b.PortalAsync(p, ctx.Customer, HttpContext));
        var e = await channels.FindAsync(ctx, id);
        var dto = ChannelService.ToItem(e, ctx.Markup, true);
        return ctx.Customer == null && !p.B2CEnabled ? dto with { Price = 0 } : dto;
    }

    [HttpGet("{slug}/catalog/{id:int}/bus-seats")]
    public async Task<BusTakenDto> BusSeats(string slug, int id, [FromQuery] DateTime date, [FromServices] MarketService market)
    {
        var p = await LivePortalAsync(slug);
        var e = await channels.FindAsync(await ContextAsync(p), id);
        return await market.TakenSeatsAsync(e.Inv.Id, date);
    }

    [HttpGet("{slug}/catalog/{id:int}/event-seats")]
    public async Task<EventTakenDto> EventSeats(string slug, int id, [FromQuery] string show, [FromServices] MarketService market)
    {
        var p = await LivePortalAsync(slug);
        var e = await channels.FindAsync(await ContextAsync(p), id);
        return await market.EventTakenAsync(e.Inv.Id, show);
    }

    [HttpPost("{slug}/search/events")]
    public async Task<EventSearchResultDto> EventSearch(string slug, [FromServices] ProductSearch search, [FromServices] FlightService flights, [FromServices] LookToBook l2b)
    {
        var p = await LivePortalAsync(slug);
        if (!(await flights.OptionsAsync()).PortalSearch) throw new AppException("Search is not available on this site.", 404);
        var ctx = await ContextAsync(p);
        Response.LookWarning(await l2b.PortalAsync(p, ctx.Customer, HttpContext));
        return await search.EventsAsync(new FlightViewer.Portal(ctx, ctx.Customer == null && !p.B2CEnabled));
    }

    /// <summary>E-tickets of a portal order (paid online orders, once the booking is confirmed).</summary>
    [HttpGet("{slug}/orders/{reference}/tickets")]
    [EnableRateLimiting("auth")]
    public async Task<List<EventTicketDto>> OrderTickets(string slug, string reference, [FromQuery] string? email, [FromServices] EventTicketService tickets)
    {
        var (p, _) = await PortalAsync(slug);
        var o = await FindOrderAsync(p, reference, email);
        if (o.BookingId == null || (o.Payment == OrderPayment.Online && !o.Paid)) return [];
        return await tickets.ForBookingAsync(o.BookingId.Value);
    }

    /// <summary>A traveller or sub-agent asks the agency a question / for a quote: it lands in the agency's CRM.</summary>
    [HttpPost("{slug}/enquiry")]
    [EnableRateLimiting("auth")]
    public async Task<IActionResult> Enquiry(string slug, CrmEnquiryRequest req, [FromServices] CrmService crm)
    {
        var p = await LivePortalAsync(slug);
        await crm.EnquiryAsync(p, req);
        return Ok(new { message = "Thank you! The agency will contact you shortly." });
    }

    [HttpGet("{slug}/catalog/{id:int}/cruise-cabins")]
    public async Task<List<CruiseLeftDto>> CruiseCabins(string slug, int id, [FromServices] MarketService market)
    {
        var p = await LivePortalAsync(slug);
        var e = await channels.FindAsync(await ContextAsync(p), id);
        return await market.CruiseLeftAsync(e.Inv.Id);
    }

    [HttpGet("{slug}/catalog/{id:int}/tour-slots")]
    public async Task<List<TourSlotLeft>> TourSlots(string slug, int id, [FromQuery] DateTime date, [FromServices] MarketService market)
    {
        var p = await LivePortalAsync(slug);
        var e = await channels.FindAsync(await ContextAsync(p), id);
        return await market.TourSlotsAsync(e.Inv.Id, date);
    }

    [HttpGet("{slug}/catalog/{id:int}/rates")]
    public async Task<List<ChannelRateDto>> Rates(string slug, int id)
    {
        var p = await LivePortalAsync(slug);
        return await channels.RatesAsync(await ContextAsync(p, requireBooking: !p.B2CEnabled), id);
    }

    [HttpPost("{slug}/quote")]
    public async Task<ChannelQuoteDto> Quote(string slug, ChannelQuoteRequest req, [FromServices] LookToBook l2b)
    {
        var p = await LivePortalAsync(slug);
        var ctx = await ContextAsync(p, requireBooking: true);
        Response.LookWarning(await l2b.PortalAsync(p, ctx.Customer, HttpContext));
        return await channels.QuoteAsync(ctx, req);
    }

    [HttpPost("{slug}/orders")]
    [EnableRateLimiting("auth")]
    public async Task<ChannelOrderDto> Order(string slug, ChannelOrderRequest req)
    {
        var p = await LivePortalAsync(slug);
        var ctx = await ContextAsync(p, requireBooking: true);
        if (ctx.Channel == ChannelKind.PortalB2B && ctx.Customer == null) throw new AppException("Please log in with your agent account to book.", 401);
        if (Mini is { } mh && MiniSiteService.Listings(mh.Site).FirstOrDefault(l => l.Id == req.InventoryId) is { Mode: not "site" } ml)
            throw new AppException(ml.Mode == "redirect" ? "This is booked on the seller's own website." : "Please send an enquiry for this one.");
        var order = await channels.PlaceOrderAsync(ctx, req, ctx.Channel == ChannelKind.PortalB2C && await OnlinePaymentAsync(p));
        return ChannelService.ToDto(await channels.Orders.FirstAsync(o => o.Id == order.Id), false);
    }

    private async Task<ChannelOrder> FindOrderAsync(Portal p, string reference, string? email)
    {
        var o = await (p.Id < 0 ? channels.Orders.FirstOrDefaultAsync(x => x.Reference == reference && x.MiniSiteId == -p.Id)
                                 : channels.Orders.FirstOrDefaultAsync(x => x.Reference == reference && x.PortalId == p.Id)) ?? throw new AppException("Booking not found.", 404);
        var c = await CustomerAsync(p);
        var mine = (c != null && o.PortalCustomerId == c.Id) ||
                   (o.Channel == ChannelKind.PortalB2C && !string.IsNullOrWhiteSpace(email) && string.Equals(o.CustomerEmail, email.Trim(), StringComparison.OrdinalIgnoreCase));
        if (!mine) throw new AppException("Booking not found. Check the reference and email.", 404);
        return o;
    }

    [HttpGet("{slug}/orders/{reference}")]
    [EnableRateLimiting("auth")]
    public async Task<ChannelOrderDto> GetOrder(string slug, string reference, [FromQuery] string? email)
    {
        var (p, _) = await PortalAsync(slug);
        return ChannelService.ToDto(await FindOrderAsync(p, reference, email), false);
    }

    [HttpPost("{slug}/orders/{reference}/cancel"), EnableRateLimiting("auth")]
    public async Task<ChannelOrderDto> Cancel(string slug, string reference, CancelOrderRequest req)
    {
        var (p, _) = await PortalAsync(slug);
        var o = await FindOrderAsync(p, reference, req.Email);
        await channels.CustomerCancelAsync(o, req.Reason);
        return ChannelService.ToDto(await channels.Orders.FirstAsync(x => x.Id == o.Id), false);
    }

    /// <summary>Starts online payment for a traveller's order. The platform collects and pays the portal owner.</summary>
    [HttpPost("{slug}/orders/{reference}/pay"), EnableRateLimiting("auth")]
    public async Task<CheckoutDto> Pay(string slug, string reference, CancelOrderRequest req)
    {
        var p = await LivePortalAsync(slug);
        var o = await FindOrderAsync(p, reference, req.Email);
        if (o.Payment != OrderPayment.Online || o.Paid) throw new AppException("Nothing to pay on this booking.");
        if (ChannelService.StatusOf(o) is "Cancelled" or "Rejected" or "Failed") throw new AppException("This booking is closed.");
        if (o.Currency != "INR") throw new AppException("Online payment is available for INR bookings only. The agency will contact you.");
        var payment = new Payment { UserId = o.OwnerId, Purpose = PaymentPurpose.PortalOrder, Amount = o.TotalAmount, ChannelOrderId = o.Id, Provider = gateway.Provider };
        var minor = (long)Math.Round(payment.Amount * 100m);
        var go = await gateway.CreateCheckoutAsync(minor, "INR", $"m4t_web_{o.Id}_{DateTime.UtcNow:yyMMddHHmmss}", $"c{payment.UserId}");
        payment.GatewayOrderId = go.OrderId;
        db.Payments.Add(payment);
        await db.SaveChangesAsync();
        return new CheckoutDto(payment.Id, payment.Provider, payment.GatewayOrderId, gateway.PublicKey, minor, "INR",
            $"{p.BrandName} · {o.Reference}", o.CustomerName, o.CustomerEmail ?? "", o.CustomerPhone ?? "", go.Token, go.Mid, go.Host);
    }

    [HttpPost("{slug}/orders/{reference}/verify"), EnableRateLimiting("auth")]
    public async Task<ChannelOrderDto> Verify(string slug, string reference, VerifyPaymentRequest req, [FromQuery] string? email)
    {
        var (p, _) = await PortalAsync(slug);
        var o = await FindOrderAsync(p, reference, email);
        var pay = await db.Payments.FirstOrDefaultAsync(x => x.Id == req.PaymentId && x.ChannelOrderId == o.Id) ?? throw new AppException("Payment not found.", 404);
        if (pay.GatewayOrderId != req.OrderId) throw new AppException("Payment details don't match.");
        if (pay.Status != PaymentStatus.Paid)
        {
            var paidId = await gateway.VerifyAsync(req.OrderId, req.GatewayPaymentId, req.Signature, (long)Math.Round(pay.Amount * 100m));
            if (paidId == null)
            {
                pay.Status = PaymentStatus.Failed; pay.FailureReason = "Signature verification failed";
                await db.SaveChangesAsync();
                throw new AppException("We couldn't verify this payment. If money was deducted, contact the agency with your booking reference.");
            }
            await fulfilment.MarkPaidAsync(pay, paidId);
            await db.SaveChangesAsync();
        }
        return ChannelService.ToDto(await channels.Orders.FirstAsync(x => x.Id == o.Id), false);
    }

    // ---------- Sub-agent accounts (B2B) ----------

    [HttpPost("{slug}/auth/register")]
    [EnableRateLimiting("auth")]
    public async Task<IActionResult> Register(string slug, PortalRegisterRequest req)
    {
        var p = await LivePortalAsync(slug);
        if (!p.B2BEnabled) throw new AppException("Agent accounts are not offered on this site.");
        if (string.IsNullOrWhiteSpace(req.Name) || string.IsNullOrWhiteSpace(req.Email) || string.IsNullOrWhiteSpace(req.Phone)) throw new AppException("Name, email and mobile are required.");
        PasswordRules.Check(req.Password, req.Email, req.Phone);
        var email = req.Email.Trim().ToLowerInvariant();
        if (await db.PortalCustomers.AnyAsync(c => c.PortalId == p.Id && c.Email == email)) throw new AppException("An account with this email already exists. Please log in.");
        var c = new PortalCustomer
        {
            PortalId = p.Id, Name = req.Name.Trim(), Company = string.IsNullOrWhiteSpace(req.Company) ? null : req.Company.Trim(), Email = email, Phone = req.Phone.Trim(),
            PasswordHash = BCrypt.Net.BCrypt.HashPassword(req.Password), Status = p.B2BAutoApprove ? PortalCustomerStatus.Active : PortalCustomerStatus.Pending,
        };
        db.PortalCustomers.Add(c);
        await db.SaveChangesAsync();
        var notify = HttpContext.RequestServices.GetRequiredService<NotificationService>();
        await notify.NotifyAsync(p.OwnerId, "portal.agent", "New agent on your portal",
            $"{c.Name}{(c.Company != null ? $" ({c.Company})" : "")} registered on {p.BrandName}.{(c.Status == PortalCustomerStatus.Pending ? " Approve them and set their credit." : "")}", "/app/my-portal?tab=customers");
        await db.SaveChangesAsync();
        if (c.Status != PortalCustomerStatus.Active) return Ok(new { pending = true, message = $"Thanks! {p.BrandName} will approve your account shortly." });
        return Ok(new { token = channels.CreateCustomerToken(c), customer = await MeDto(c) });
    }

    [HttpPost("{slug}/auth/login")]
    [EnableRateLimiting("auth")]
    public async Task<IActionResult> Login(string slug, PortalLoginRequest req, [FromServices] AuditService audit)
    {
        var p = await LivePortalAsync(slug);
        var email = (req.Email ?? "").Trim().ToLowerInvariant();
        var c = await db.PortalCustomers.FirstOrDefaultAsync(x => x.PortalId == p.Id && x.Email == email);
        if (c == null || !BCrypt.Net.BCrypt.Verify(req.Password ?? "", c.PasswordHash))
        {
            await audit.LogAsync(AuditCategory.Security, "portal.login_failed", $"Failed sub-agent login on {p.BrandName} ({AuditInterceptor.Cut(email, 80)})", p.OwnerId, AuditSeverity.Warning,
                actorName: c?.Name ?? "Visitor", actorRole: "Sub-agent", portalId: p.Id, portalCustomerId: c?.Id);
            throw new AppException("Wrong email or password.", 401);
        }
        await audit.LogAsync(AuditCategory.Security, "portal.login", $"Sub-agent {c.Name} logged in on {p.BrandName}", p.OwnerId, actorName: c.Name, actorRole: "Sub-agent", portalId: p.Id, portalCustomerId: c.Id);
        if (c.Status == PortalCustomerStatus.Pending) throw new AppException($"Your account is waiting for approval by {p.BrandName}.", 403);
        if (c.Status == PortalCustomerStatus.Blocked) throw new AppException("This account is blocked. Please contact the agency.", 403);
        return Ok(new { token = channels.CreateCustomerToken(c), customer = await MeDto(c) });
    }

    private async Task<object> MeDto(PortalCustomer c) => new
    {
        c.Id, c.Name, c.Company, c.Email, c.Phone, c.CreditLimit, creditUsed = await channels.CreditUsedAsync(c.Id, null),
        balanceMode = c.BalanceMode.ToString(), c.Balance, c.BalanceCurrency,
    };

    /// <summary>The sub-agent's prepaid balance (or credit) and statement.</summary>
    [HttpGet("{slug}/my/balance")]
    public async Task<SubAgentBalanceDto> MyBalance(string slug, [FromServices] PortalBalances balances)
    {
        var (p, _) = await PortalAsync(slug);
        var c = await CustomerAsync(p) ?? throw new AppException("Please log in.", 401);
        return await balances.ForCustomerAsync(c, await channels.CreditUsedAsync(c.Id, null));
    }

    [HttpGet("{slug}/auth/me")]
    public async Task<IActionResult> Me(string slug)
    {
        var (p, _) = await PortalAsync(slug);
        var c = await CustomerAsync(p) ?? throw new AppException("Please log in.", 401);
        return Ok(await MeDto(c));
    }

    [HttpGet("{slug}/my/orders")]
    public async Task<List<ChannelOrderDto>> MyOrders(string slug)
    {
        var (p, _) = await PortalAsync(slug);
        var c = await CustomerAsync(p) ?? throw new AppException("Please log in.", 401);
        var list = await channels.Orders.Where(o => o.PortalCustomerId == c.Id).OrderByDescending(o => o.Id).Take(200).ToListAsync();
        return list.Select(o => ChannelService.ToDto(o, false)).ToList();
    }
}

/// <summary>The agent's own portal: settings, customers, orders, add-on.</summary>
[ApiController]
[Authorize]
[Route("api/my-portal")]
public class MyPortalController(AppDbContext db, ChannelService channels) : ControllerBase
{
    [HttpGet]
    public async Task<IActionResult> Get()
    {
        var me = User.UserId();
        var s = await channels.GetSettingsAsync();
        var p = await db.Portals.AsNoTracking().FirstOrDefaultAsync(x => x.OwnerId == me);
        var catalog = await channels.CatalogAsync(me, true, true);
        return Ok(new
        {
            portal = p == null ? null : PortalSettingsDto.From(p),
            entitlement = await channels.EntitlementAsync(me),
            options = new { s.AllowSubdomains, s.AllowCustomDomains, s.BaseDomain, s.PortalAddonEnabled, s.PortalAddonPrepaid, s.PortalAddonPayLater, s.B2COnlinePaymentsAllowed, s.AllowInstallableApp },
            catalog = new { own = catalog.Count(e => e.Conn == null), suppliers = catalog.Count(e => e.Conn != null), supplierCount = catalog.Where(e => e.Conn != null).Select(e => e.Inv.SellerId).Distinct().Count() },
        });
    }

    private static readonly Regex SlugRx = new("^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$");
    private static readonly Regex ColorRx = new("^#[0-9a-fA-F]{6}$");

    [HttpPut]
    public async Task<PortalSettingsDto> Save(PortalSettingsDto r)
    {
        var me = User.UserId();
        var s = await channels.GetSettingsAsync();
        var p = await db.Portals.FirstOrDefaultAsync(x => x.OwnerId == me);
        var slug = (r.Slug ?? "").Trim().ToLowerInvariant();
        if (!SlugRx.IsMatch(slug) || ChannelService.ReservedSlugs.Contains(slug)) throw new AppException("Choose a web address of 3–40 letters, numbers or hyphens (e.g. sky-travels).");
        if (await db.Portals.AnyAsync(x => x.Slug == slug && x.OwnerId != me)) throw new AppException("That web address is taken. Try another.");
        if (string.IsNullOrWhiteSpace(r.BrandName)) throw new AppException("Enter your brand name.");
        if (!ColorRx.IsMatch(r.PrimaryColor) || !ColorRx.IsMatch(r.AccentColor)) throw new AppException("Colours must look like #124e78.");
        if (r.B2BMarkup < 0 || r.B2CMarkup < 0) throw new AppException("Markups can't be negative.");
        if (!r.B2BEnabled && !r.B2CEnabled) throw new AppException("Switch on agents (B2B), travellers (B2C) or both.");

        string? sub = null;
        if (!string.IsNullOrWhiteSpace(r.Subdomain))
        {
            if (!s.AllowSubdomains) throw new AppException("Subdomains are not available yet.");
            sub = r.Subdomain.Trim().ToLowerInvariant();
            if (!SlugRx.IsMatch(sub) || ChannelService.ReservedSlugs.Contains(sub)) throw new AppException("That subdomain isn't allowed.");
            if (await db.Portals.AnyAsync(x => x.Subdomain == sub && x.OwnerId != me)) throw new AppException("That subdomain is taken.");
        }
        string? domain = null;
        if (!string.IsNullOrWhiteSpace(r.CustomDomain))
        {
            if (!s.AllowCustomDomains) throw new AppException("Own domains are not available yet.");
            domain = r.CustomDomain.Trim().ToLowerInvariant().Replace("https://", "").Replace("http://", "").TrimEnd('/');
            if (!Regex.IsMatch(domain, @"^[a-z0-9.-]+\.[a-z]{2,}$") || domain.EndsWith(s.BaseDomain)) throw new AppException("Enter a domain like www.youragency.com.");
            if (await db.Portals.AnyAsync(x => x.CustomDomain == domain && x.OwnerId != me)) throw new AppException("That domain is already used by another portal.");
        }

        if (p == null) { p = new Portal { OwnerId = me }; db.Portals.Add(p); }
        if (p.CustomDomain != domain) p.CustomDomainApproved = false;
        p.Slug = slug; p.Subdomain = sub; p.CustomDomain = domain;
        p.BrandName = r.BrandName.Trim(); p.Tagline = Clean(r.Tagline); p.About = Clean(r.About); p.LogoUrl = Clean(r.LogoUrl); p.AppIconUrl = Clean(r.AppIconUrl);
        if (!System.Text.RegularExpressions.Regex.IsMatch(r.PrimaryColor ?? "", "^#[0-9a-fA-F]{6}$") || !System.Text.RegularExpressions.Regex.IsMatch(r.AccentColor ?? "", "^#[0-9a-fA-F]{6}$"))
            throw new AppException("Pick the colours from the colour picker (#RRGGBB).");
        p.PrimaryColor = r.PrimaryColor!; p.AccentColor = r.AccentColor!; p.ContactEmail = Clean(r.ContactEmail); p.ContactPhone = Clean(r.ContactPhone);
        p.B2BEnabled = r.B2BEnabled; p.B2BAutoApprove = r.B2BAutoApprove; p.B2BMarkupType = r.B2BMarkupType; p.B2BMarkup = r.B2BMarkup;
        p.B2CEnabled = r.B2CEnabled; p.B2CMarkupType = r.B2CMarkupType; p.B2CMarkup = r.B2CMarkup; p.B2COnlinePayment = r.B2COnlinePayment;
        p.IncludeOwnInventory = r.IncludeOwnInventory; p.IncludeSupplierContent = r.IncludeSupplierContent; p.IsActive = r.IsActive;
        await db.SaveChangesAsync();
        if (domain != null && !p.CustomDomainApproved)
            await HttpContext.RequestServices.GetRequiredService<NotificationService>().NotifyAdminsAsync("portal.domain", "Own domain to set up",
                $"{p.BrandName} wants to use {domain} for their portal. Set up DNS/SSL, then approve it under Portals & API.", "/admin/portals");
        await db.SaveChangesAsync();
        return PortalSettingsDto.From(p);
    }

    private static string? Clean(string? s) => string.IsNullOrWhiteSpace(s) ? null : s.Trim();

    /// <summary>Does the agency's own domain (and subdomain) point to this server yet? Compares DNS with the address this site is served from.</summary>
    [HttpGet("domain-check")]
    public async Task<DomainCheckDto> DomainCheck()
    {
        var p = await db.Portals.AsNoTracking().FirstOrDefaultAsync(x => x.OwnerId == User.UserId()) ?? throw new AppException("Save your website first.", 404);
        return await DomainChecks.CheckAsync(p, await channels.GetSettingsAsync(), Request.Host.Host, HttpContext.RequestServices.GetRequiredService<IConfiguration>());
    }

    [HttpPost("addon/{kind}")]
    public async Task<IActionResult> Addon(string kind, AddonRequest req)
    {
        var until = await channels.BuyAddonAsync(User.UserId(), kind, req.PayWith);
        return Ok(new { until, message = $"Active until {until:dd MMM yyyy}." });
    }

    /// <summary>What the portal can sell: each product with my cost and my portal prices.</summary>
    [HttpGet("catalog")]
    public async Task<IActionResult> Catalog()
    {
        var me = User.UserId();
        var p = await db.Portals.AsNoTracking().FirstOrDefaultAsync(x => x.OwnerId == me);
        var items = await channels.CatalogAsync(me, p?.IncludeOwnInventory ?? true, p?.IncludeSupplierContent ?? true);
        var sellers = await db.Users.AsNoTracking().Where(u => items.Select(i => i.Inv.SellerId).Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.AgencyName);
        return Ok(items.Select(e => new
        {
            e.Inv.Id, e.Inv.Title, e.Inv.Category, e.Inv.StartDate, e.Inv.Currency, e.Inv.AvailableQuantity, e.Inv.Unit,
            source = e.Conn == null ? "Own" : sellers.GetValueOrDefault(e.Inv.SellerId), cost = e.Cost,
            b2b = p == null ? (decimal?)null : ChannelService.ApplyMarkup(e.Cost, p.B2BMarkupType, p.B2BMarkup),
            b2c = p == null ? (decimal?)null : ChannelService.ApplyMarkup(e.Cost, p.B2CMarkupType, p.B2CMarkup),
        }));
    }

    [HttpGet("customers")]
    public async Task<List<PortalCustomerDto>> Customers()
    {
        var p = await db.Portals.AsNoTracking().FirstOrDefaultAsync(x => x.OwnerId == User.UserId());
        if (p == null) return [];
        var list = await db.PortalCustomers.AsNoTracking().Where(c => c.PortalId == p.Id).OrderBy(c => c.Status).ThenByDescending(c => c.Id).ToListAsync();
        var result = new List<PortalCustomerDto>();
        foreach (var c in list)
            result.Add(new PortalCustomerDto(c.Id, c.Name, c.Company, c.Email, c.Phone, c.Status, c.CreditLimit, await channels.CreditUsedAsync(c.Id, null), c.MarkupType, c.MarkupValue, c.CreatedAt,
                c.BalanceMode, c.Balance, c.BalanceCurrency, c.DailyLooks, c.MaxRatio));
        return result;
    }

    [HttpPut("customers/{id:int}")]
    public async Task<IActionResult> UpdateCustomer(int id, PortalCustomerUpdate r, [FromServices] LookToBook l2b)
    {
        var p = await db.Portals.FirstOrDefaultAsync(x => x.OwnerId == User.UserId()) ?? throw new AppException("Set up your portal first.");
        var c = await db.PortalCustomers.FirstOrDefaultAsync(x => x.Id == id && x.PortalId == p.Id) ?? throw new AppException("Not found", 404);
        if (r.CreditLimit < 0 || r.MarkupValue < 0) throw new AppException("Values can't be negative.");
        if (r.DailyLooks != null || r.MaxRatio != null) await l2b.ValidatePortalLimitsAsync(p.OwnerId, r.DailyLooks ?? p.SubAgentDailyLooks, r.MaxRatio ?? p.SubAgentMaxRatio);
        if (r.BalanceMode == BalanceMode.Prepaid && c.BalanceMode != BalanceMode.Prepaid && c.Balance == 0)
            c.BalanceCurrency = Currencies.Split((await db.Users.AsNoTracking().FirstAsync(u => u.Id == p.OwnerId)).TradeCurrencies).FirstOrDefault() ?? "INR";
        c.Status = r.Status; c.CreditLimit = r.CreditLimit; c.MarkupType = r.MarkupValue == null ? null : r.MarkupType; c.MarkupValue = r.MarkupValue;
        c.BalanceMode = r.BalanceMode; c.DailyLooks = r.DailyLooks; c.MaxRatio = r.MaxRatio;
        await db.SaveChangesAsync();
        return Ok(new { message = "Agent updated." });
    }

    /// <summary>A sub-agent's prepaid balance statement.</summary>
    [HttpGet("customers/{id:int}/balance")]
    public async Task<SubAgentBalanceDto> CustomerBalance(int id, [FromServices] PortalBalances balances)
    {
        var p = await db.Portals.AsNoTracking().FirstOrDefaultAsync(x => x.OwnerId == User.UserId()) ?? throw new AppException("Set up your portal first.");
        var c = await db.PortalCustomers.FirstOrDefaultAsync(x => x.Id == id && x.PortalId == p.Id) ?? throw new AppException("Not found", 404);
        return await balances.ForCustomerAsync(c, await channels.CreditUsedAsync(c.Id, null));
    }

    /// <summary>The agency tops up (or takes back) a sub-agent's prepaid balance.</summary>
    [HttpPost("customers/{id:int}/balance")]
    public async Task<SubAgentBalanceDto> TopUp(int id, BalanceTopUp r, [FromServices] PortalBalances balances, [FromServices] NotificationService notify)
    {
        User.BlockWhenSwitched("change a sub-agent's balance");
        var p = await db.Portals.AsNoTracking().FirstOrDefaultAsync(x => x.OwnerId == User.UserId()) ?? throw new AppException("Set up your portal first.");
        var c = await db.PortalCustomers.FirstOrDefaultAsync(x => x.Id == id && x.PortalId == p.Id) ?? throw new AppException("Not found", 404);
        if (c.BalanceMode != BalanceMode.Prepaid) throw new AppException("Switch this agent to Prepaid first.");
        await balances.TopUpAsync(c, r, User.Identity?.Name ?? "Agency");
        return await balances.ForCustomerAsync(c, await channels.CreditUsedAsync(c.Id, null));
    }

    /// <summary>The agency's own look-to-book view: its limits from the admin, its usage, and its portal's sub-agents / visitors / partners.</summary>
    [HttpGet("look-to-book")]
    public Task<MyLookDto> LookToBook([FromQuery] int days, [FromServices] LookToBook l2b) => l2b.MineAsync(User.UserId(), days);

    /// <summary>The agency's limits for its portal (defaults for sub-agents and visitors), within the admin's channel cap.</summary>
    [HttpPut("look-limits")]
    public async Task<PortalLookLimitsDto> LookLimits(PortalLookLimitsDto r, [FromServices] LookToBook l2b)
    {
        var p = await db.Portals.FirstOrDefaultAsync(x => x.OwnerId == User.UserId()) ?? throw new AppException("Set up your portal first.");
        await l2b.ValidatePortalLimitsAsync(p.OwnerId, r.SubAgentDailyLooks, r.SubAgentMaxRatio);
        if (r.VisitorDailyLooks != null) await l2b.ValidatePortalLimitsAsync(p.OwnerId, r.VisitorDailyLooks, null);
        p.SubAgentDailyLooks = r.SubAgentDailyLooks; p.SubAgentMaxRatio = r.SubAgentMaxRatio; p.VisitorDailyLooks = r.VisitorDailyLooks;
        await db.SaveChangesAsync();
        return new(p.SubAgentDailyLooks, p.SubAgentMaxRatio, p.VisitorDailyLooks);
    }

    [HttpGet("orders")]
    public async Task<List<ChannelOrderDto>> Orders([FromQuery] ChannelKind? channel)
    {
        var me = User.UserId();
        var q = channels.Orders.Where(o => o.OwnerId == me);
        if (channel.HasValue) q = q.Where(o => o.Channel == channel);
        var list = await q.OrderByDescending(o => o.Id).Take(300).ToListAsync();
        var miniIds = list.Where(o => o.MiniSiteId != null).Select(o => o.MiniSiteId!.Value).Distinct().ToList();
        var minis = await db.MiniSites.AsNoTracking().Where(m => miniIds.Contains(m.Id)).ToDictionaryAsync(m => m.Id, m => m.Title);
        return list.Select(o => ChannelService.ToDto(o, true) with
        {
            Site = o.MiniSiteId is { } mid ? minis.GetValueOrDefault(mid) ?? "Mini-site" : o.Channel == ChannelKind.Api ? "API" : "Main website"
        }).ToList();
    }

    [HttpPost("orders/{id:int}/mark-paid")]
    public async Task<IActionResult> MarkPaid(int id, MarkPaidOrderRequest r)
    {
        var o = await db.ChannelOrders.FirstOrDefaultAsync(x => x.Id == id && x.OwnerId == User.UserId()) ?? throw new AppException("Not found", 404);
        if (o.Paid) throw new AppException("Already marked as paid.");
        o.Paid = true; o.PaidAt = DateTime.UtcNow; o.PaymentReference = string.IsNullOrWhiteSpace(r.Reference) ? "Marked paid by agency" : r.Reference.Trim();
        await db.SaveChangesAsync();
        return Ok(new { message = "Marked as paid." });
    }

    [HttpPost("orders/{id:int}/cancel")]
    public async Task<IActionResult> CancelOrder(int id, CancelOrderRequest r)
    {
        var o = await channels.Orders.FirstOrDefaultAsync(x => x.Id == id && x.OwnerId == User.UserId()) ?? throw new AppException("Not found", 404);
        return Ok(new { message = await channels.OwnerCancelAsync(o, r.Reason) });
    }
}

/// <summary>The seller's partner API keys (who may use my content through the API, at what markup and credit).</summary>
[ApiController]
[Authorize]
[Route("api/my-api-partners")]
public class ApiPartnersController(AppDbContext db, ChannelService channels) : ControllerBase
{
    private async Task<ApiPartnerDto> Dto(ApiPartner p) => new(p.Id, p.Name, p.ContactEmail, p.KeyPrefix, p.MarkupType, p.MarkupValue, p.CanBook,
        p.CreditLimit, await channels.CreditUsedAsync(null, p.Id), p.IsActive, p.LastUsedAt, p.CreatedAt, p.DailyLooks, p.MaxRatio);

    [HttpGet]
    public async Task<IActionResult> List()
    {
        var me = User.UserId();
        var list = await db.ApiPartners.AsNoTracking().Where(p => p.OwnerId == me).OrderByDescending(p => p.Id).ToListAsync();
        var dtos = new List<ApiPartnerDto>();
        foreach (var p in list) dtos.Add(await Dto(p));
        var s = await channels.GetSettingsAsync();
        var catalog = await channels.CatalogAsync(me, true, true);
        return Ok(new { partners = dtos, entitlement = await channels.EntitlementAsync(me), maxPartners = s.MaxApiPartners,
            addon = new { s.ApiAddonEnabled, s.ApiAddonPrepaid, s.ApiAddonPayLater }, products = catalog.Count });
    }

    private static void Validate(ApiPartnerRequest r)
    {
        if (string.IsNullOrWhiteSpace(r.Name)) throw new AppException("Enter the partner's name.");
        if (r.MarkupValue < 0 || r.CreditLimit < 0) throw new AppException("Markup and credit can't be negative.");
    }

    [HttpPost]
    public async Task<IActionResult> Create(ApiPartnerRequest r)
    {
        User.BlockWhenSwitched("create a partner API key");
        var me = User.UserId();
        Validate(r);
        if (r.DailyLooks != null || r.MaxRatio != null) await HttpContext.RequestServices.GetRequiredService<LookToBook>().ValidatePortalLimitsAsync(User.UserId(), r.DailyLooks, r.MaxRatio);
        if (!(await channels.EntitlementAsync(me)).Api) throw new AppException("The partner API is not included in your plan. Buy the add-on or upgrade.", 403);
        var s = await channels.GetSettingsAsync();
        if (await db.ApiPartners.CountAsync(p => p.OwnerId == me) >= s.MaxApiPartners) throw new AppException($"You can have up to {s.MaxApiPartners} partners.");
        var key = ChannelService.NewPartnerKey();
        var p = new ApiPartner
        {
            OwnerId = me, Name = r.Name.Trim(), ContactEmail = r.ContactEmail?.Trim(), KeyHash = Crypto.Sha256(key), KeyPrefix = key[..12],
            MarkupType = r.MarkupType, MarkupValue = r.MarkupValue, CanBook = r.CanBook, CreditLimit = r.CreditLimit, IsActive = r.IsActive,
            DailyLooks = r.DailyLooks, MaxRatio = r.MaxRatio,
        };
        db.ApiPartners.Add(p);
        await db.SaveChangesAsync();
        return Ok(new { partner = await Dto(p), apiKey = key, message = "Copy this key now and send it to your partner securely. It won't be shown again." });
    }

    [HttpPut("{id:int}")]
    public async Task<ApiPartnerDto> Update(int id, ApiPartnerRequest r)
    {
        Validate(r);
        if (r.DailyLooks != null || r.MaxRatio != null) await HttpContext.RequestServices.GetRequiredService<LookToBook>().ValidatePortalLimitsAsync(User.UserId(), r.DailyLooks, r.MaxRatio);
        var p = await db.ApiPartners.FirstOrDefaultAsync(x => x.Id == id && x.OwnerId == User.UserId()) ?? throw new AppException("Not found", 404);
        p.Name = r.Name.Trim(); p.ContactEmail = r.ContactEmail?.Trim(); p.MarkupType = r.MarkupType; p.MarkupValue = r.MarkupValue;
        p.CanBook = r.CanBook; p.CreditLimit = r.CreditLimit; p.IsActive = r.IsActive; p.DailyLooks = r.DailyLooks; p.MaxRatio = r.MaxRatio;
        await db.SaveChangesAsync();
        return await Dto(p);
    }

    [HttpPost("{id:int}/rotate")]
    public async Task<IActionResult> Rotate(int id)
    {
        User.BlockWhenSwitched("rotate a partner API key");
        var p = await db.ApiPartners.FirstOrDefaultAsync(x => x.Id == id && x.OwnerId == User.UserId()) ?? throw new AppException("Not found", 404);
        var key = ChannelService.NewPartnerKey();
        p.KeyHash = Crypto.Sha256(key); p.KeyPrefix = key[..12];
        await db.SaveChangesAsync();
        return Ok(new { apiKey = key, message = "New key created. The old key stopped working." });
    }

    [HttpDelete("{id:int}")]
    public async Task<IActionResult> Delete(int id)
    {
        var p = await db.ApiPartners.FirstOrDefaultAsync(x => x.Id == id && x.OwnerId == User.UserId()) ?? throw new AppException("Not found", 404);
        if (await db.ChannelOrders.AnyAsync(o => o.ApiPartnerId == id)) { p.IsActive = false; await db.SaveChangesAsync(); return Ok(new { message = "This partner has orders, so it was switched off instead of deleted." }); }
        db.ApiPartners.Remove(p);
        await db.SaveChangesAsync();
        return Ok(new { message = "Partner removed." });
    }
}

/// <summary>
/// The booking calls shared by both API keys (owner, 26 Nov 2026: "both, one style"): the agency's own key (Distribution API v1, /api/v1/distribution)
/// and partner keys (Partner API v2, /api/v2/partner) answer the same paths with the same request / response shapes and the same {message} errors.
/// Only the authentication and which stock / prices differ.
/// </summary>
public abstract class ApiSurfaceController(ChannelService channels) : ControllerBase
{
    /// <summary>Checks the key and returns who is calling, plus the supplier name shown in the catalog.</summary>
    protected abstract Task<(ChannelContext Ctx, string Supplier)> AuthAsync(string? key);
    /// <summary>Look-to-book (Partner API only).</summary>
    protected virtual Task LookAsync(ChannelContext ctx) => Task.CompletedTask;
    protected virtual void CheckCanBook(ChannelContext ctx) { }

    private async Task<ChannelContext> Ctx(string? key) => (await AuthAsync(key)).Ctx;

    [HttpGet("catalog")]
    public async Task<IActionResult> Catalog([FromHeader(Name = "X-Api-Key")] string? key, [FromQuery] InventoryCategory? category)
    {
        var (ctx, supplier) = await AuthAsync(key);
        await LookAsync(ctx);
        var items = await channels.ApiCatalogAsync(ctx);
        if (category.HasValue) items = items.Where(e => e.Inv.Category == category).ToList();
        return Ok(new { supplier, count = items.Count, items = items.Select(e => ChannelService.ToItem(e, ctx.Markup, true)) });
    }

    [HttpGet("catalog/{id:int}")]
    public async Task<ChannelItemDto> Item([FromHeader(Name = "X-Api-Key")] string? key, int id)
    {
        var ctx = await Ctx(key);
        await LookAsync(ctx);
        return ChannelService.ToItem(await channels.FindAsync(ctx, id), ctx.Markup, true);
    }

    /// <summary>Prices and stock by date (availability).</summary>
    [HttpGet("catalog/{id:int}/rates")]
    public async Task<List<ChannelRateDto>> Rates([FromHeader(Name = "X-Api-Key")] string? key, int id) => await channels.RatesAsync(await Ctx(key), id);

    /// <summary>Bus seats already held on a date (send the free seats as rate.bus.seats with the booking).</summary>
    [HttpGet("catalog/{id:int}/bus-seats")]
    public async Task<BusTakenDto> BusSeats([FromHeader(Name = "X-Api-Key")] string? key, int id, [FromQuery] DateTime? date, [FromServices] MarketService market)
    {
        var e = await channels.FindAsync(await Ctx(key), id);
        if (Buses.Parse(e.Inv.BusJson) == null) throw new AppException("This product is not a bus with a seat map.");
        if (date is not { } d || d.Year < 2000) throw new AppException("Send the travel date: ?date=yyyy-MM-dd.");
        return await market.TakenSeatsAsync(e.Inv.Id, d.Date);
    }

    /// <summary>Seats taken on a show and tickets left per standing section (send rate.event with showId, seats and standing).</summary>
    [HttpGet("catalog/{id:int}/event-seats")]
    public async Task<EventTakenDto> EventSeats([FromHeader(Name = "X-Api-Key")] string? key, int id, [FromQuery] string? show, [FromServices] MarketService market)
    {
        var e = await channels.FindAsync(await Ctx(key), id);
        if (Events.Parse(e.Inv.EventJson) is not { } ev) throw new AppException("This product is not an event.");
        if (string.IsNullOrWhiteSpace(show) || ev.Shows.All(x => x.Id != show)) throw new AppException("Send one of the event's show ids: ?show=...");
        return await market.EventTakenAsync(e.Inv.Id, show);
    }

    /// <summary>Cabins left per sail date and category (send rate.cruise with the sailing and one room per cabin).</summary>
    [HttpGet("catalog/{id:int}/cruise-cabins")]
    public async Task<List<CruiseLeftDto>> CruiseCabins([FromHeader(Name = "X-Api-Key")] string? key, int id, [FromServices] MarketService market)
    {
        var e = await channels.FindAsync(await Ctx(key), id);
        if (Cruises.Parse(e.Inv.CruiseJson) == null) throw new AppException("This product is not a cruise.");
        return await market.CruiseLeftAsync(e.Inv.Id);
    }

    /// <summary>Sightseeing / activities: places left per time slot on a date (send rate.tour.slotId).</summary>
    [HttpGet("catalog/{id:int}/tour-slots")]
    public async Task<List<TourSlotLeft>> TourSlots([FromHeader(Name = "X-Api-Key")] string? key, int id, [FromQuery] DateTime? date, [FromServices] MarketService market)
    {
        var e = await channels.FindAsync(await Ctx(key), id);
        if (Packages.Parse(e.Inv.PackageJson) is not { } t || !Packages.IsTour(t)) throw new AppException("This product has no time slots.");
        if (date is not { } d || d.Year < 2000) throw new AppException("Send the date: ?date=yyyy-MM-dd.");
        return await market.TourSlotsAsync(e.Inv.Id, d.Date);
    }

    /// <summary>Select: the exact price for what you are about to book (refuses whatever the booking would refuse).</summary>
    [HttpPost("quote")]
    public async Task<ChannelQuoteDto> Quote([FromHeader(Name = "X-Api-Key")] string? key, ChannelQuoteRequest req)
    {
        var ctx = await Ctx(key);
        await LookAsync(ctx);
        return await channels.QuoteAsync(ctx, req);
    }

    [HttpPost("bookings")]
    public async Task<ChannelOrderDto> Book([FromHeader(Name = "X-Api-Key")] string? key, ChannelOrderRequest req)
    {
        var ctx = await Ctx(key);
        CheckCanBook(ctx);
        var o = await channels.PlaceOrderAsync(ctx, req, false);
        return ChannelService.ToDto(await channels.Orders.FirstAsync(x => x.Id == o.Id), false);
    }

    /// <summary>My bookings: the latest 200 made with this key, newest first.</summary>
    [HttpGet("bookings")]
    public async Task<List<ChannelOrderDto>> Bookings([FromHeader(Name = "X-Api-Key")] string? key)
    {
        var ctx = await Ctx(key);
        var list = await channels.ApiOrders(ctx).OrderByDescending(o => o.Id).Take(200).ToListAsync();
        return list.Select(o => ChannelService.ToDto(o, false)).ToList();
    }

    [HttpGet("bookings/{reference}")]
    public async Task<ChannelOrderDto> Booking([FromHeader(Name = "X-Api-Key")] string? key, string reference)
    {
        var ctx = await Ctx(key);
        var o = await channels.ApiOrders(ctx).FirstOrDefaultAsync(x => x.Reference == reference) ?? throw new AppException("Not found", 404);
        return ChannelService.ToDto(o, false);
    }

    [HttpPost("bookings/{reference}/cancel")]
    public async Task<ChannelOrderDto> Cancel([FromHeader(Name = "X-Api-Key")] string? key, string reference, CancelOrderRequest? req)
    {
        var ctx = await Ctx(key);
        var o = await channels.ApiOrders(ctx).FirstOrDefaultAsync(x => x.Reference == reference) ?? throw new AppException("Not found", 404);
        await channels.CustomerCancelAsync(o, req?.Reason);
        return ChannelService.ToDto(await channels.Orders.FirstAsync(x => x.Id == o.Id), false);
    }
}

/// <summary>
/// Partner API v2: a seller's partners read the seller's content (own + allowed handshake content) at their price, and book.
/// Authenticate with the header "X-Api-Key: m4tp_...".
/// </summary>
[ApiController]
[AllowAnonymous]
[EnableRateLimiting("partner")]
[Route("api/v2/partner")]
public class PartnerApiController(ChannelService channels, LookToBook l2b, Microsoft.Extensions.Caching.Memory.IMemoryCache cache) : ApiSurfaceController(channels)
{
    protected override async Task<(ChannelContext Ctx, string Supplier)> AuthAsync(string? key)
    {
        var p = await channels.AuthenticatePartnerAsync(key);
        ApiKeyLimits.Remember(cache, key!, "p" + p.Id);
        HttpContext.SetAuditActor(new AuditActor("API partner", p.Name));
        return (new ChannelContext(p.OwnerId, ChannelKind.Api, null, null, p), p.Owner.AgencyName);
    }

    protected override async Task LookAsync(ChannelContext ctx) => Response.LookWarning(await l2b.PartnerAsync(ctx.Partner!));

    protected override void CheckCanBook(ChannelContext ctx)
    {
        if (!ctx.Partner!.CanBook) throw new AppException("This API key can read content but not book.", 403);
    }
}

/// <summary>Admin: plan rules and add-on prices for portals and partner APIs; portal list and domain approval.</summary>
[ApiController]
[Authorize(Roles = nameof(UserRole.Admin))]
[Route("api/admin/channels")]
public class AdminChannelsController(AppDbContext db, ChannelService channels) : ControllerBase
{
    [HttpGet("settings")]
    public Task<ChannelSettingsDto> Get() => channels.GetSettingsAsync();

    [HttpPut("settings")]
    public async Task<IActionResult> Save(ChannelSettingsDto s)
    {
        await channels.SaveSettingsAsync(s);
        return Ok(new { message = "Settings saved." });
    }

    [HttpGet("portals")]
    public async Task<IActionResult> Portals()
    {
        var portals = await db.Portals.AsNoTracking().Include(p => p.Owner).OrderByDescending(p => p.Id).ToListAsync();
        var orders = await db.ChannelOrders.AsNoTracking().GroupBy(o => o.OwnerId).Select(g => new { g.Key, Count = g.Count() }).ToDictionaryAsync(x => x.Key, x => x.Count);
        var partners = await db.ApiPartners.AsNoTracking().GroupBy(p => p.OwnerId).Select(g => new { g.Key, Count = g.Count() }).ToDictionaryAsync(x => x.Key, x => x.Count);
        var result = new List<object>();
        foreach (var p in portals)
        {
            var ent = await channels.EntitlementAsync(p.OwnerId);
            result.Add(new
            {
                p.Id, p.Slug, p.BrandName, p.Subdomain, p.CustomDomain, p.CustomDomainApproved, p.IsActive, p.SuspendedByAdmin, p.B2BEnabled, p.B2CEnabled,
                owner = p.Owner.AgencyName, plan = p.Owner.Plan, entitled = ent.Portal, orders = orders.GetValueOrDefault(p.OwnerId), apiPartners = partners.GetValueOrDefault(p.OwnerId),
            });
        }
        return Ok(result);
    }

    /// <summary>Admin: does this agency's own domain point to the server yet (before setting up SSL and approving)?</summary>
    [HttpGet("portals/{id:int}/domain-check")]
    public async Task<DomainCheckDto> DomainCheck(int id, [FromServices] IConfiguration config)
    {
        var p = await db.Portals.AsNoTracking().FirstOrDefaultAsync(x => x.Id == id) ?? throw new AppException("Not found", 404);
        return await DomainChecks.CheckAsync(p, await channels.GetSettingsAsync(), Request.Host.Host, config);
    }

    [HttpPut("portals/{id:int}")]
    public async Task<IActionResult> Update(int id, AdminPortalUpdate r)
    {
        var p = await db.Portals.FindAsync(id) ?? throw new AppException("Not found", 404);
        if (r.CustomDomainApproved.HasValue) p.CustomDomainApproved = r.CustomDomainApproved.Value && p.CustomDomain != null;
        if (r.SuspendedByAdmin.HasValue) p.SuspendedByAdmin = r.SuspendedByAdmin.Value;
        await db.SaveChangesAsync();
        return Ok(new { message = "Portal updated." });
    }
}
