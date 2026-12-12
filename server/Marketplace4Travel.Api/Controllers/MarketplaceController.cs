using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Marketplace4Travel.Api.Infrastructure;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Controllers;

/// <summary>The buyer's view: browse inventory shared by other agents (every plan).</summary>
[ApiController]
[Authorize]
[Route("api/marketplace")]
public class MarketplaceController(AppDbContext db, MarketService market, DealService deals) : ControllerBase
{
    /// <param name="sellerMarket">Only listings from sellers in this market (IN, AE, US…). Empty = every market open to me.</param>
    [HttpGet]
    public async Task<ActionResult<PagedResult<MarketItemDto>>> Browse(
        [FromQuery] InventoryCategory? category, [FromQuery] string? q,
        [FromQuery] string? origin, [FromQuery] string? destination,
        [FromQuery] DateTime? date, [FromQuery] int? sellerId, [FromQuery] string? sellerMarket,
        [FromQuery] bool connectedOnly = false, [FromQuery] string sort = "newest",
        [FromQuery] int page = 1, [FromQuery] int pageSize = 24, [FromServices] LookToBook? l2b = null, [FromQuery] bool verifiedOnly = false,
        [FromServices] TrustService? trust = null)
    {
        Response.LookWarning(await l2b!.AgentAsync(User.UserId(), User.IsSwitched()));
        var me = User.UserId();
        page = Math.Max(1, page);
        pageSize = Math.Clamp(pageSize, 1, 60);

        var query = market.VisibleTo(me, await market.MarketOf(me), Request.Headers["X-M4T-Own"] == "1").Include(i => i.Seller).AsQueryable();
        if (category.HasValue) query = query.Where(i => i.Category == category);
        if (verifiedOnly) query = query.Where(i => db.SupplierTrusts.Any(t => t.UserId == i.SellerId && t.Status == VerificationStatus.Verified));
        if (sellerId.HasValue) query = query.Where(i => i.SellerId == sellerId);
        if (!string.IsNullOrWhiteSpace(sellerMarket)) query = query.Where(i => i.Seller.MarketCode == sellerMarket.Trim().ToUpper());
        if (!string.IsNullOrWhiteSpace(origin)) query = query.Where(i => i.Origin != null && i.Origin.ToLower().Contains(origin.Trim().ToLower()));
        if (!string.IsNullOrWhiteSpace(destination)) query = query.Where(i => i.Destination != null && i.Destination.ToLower().Contains(destination.Trim().ToLower()));
        if (date.HasValue)
        {
            var d = date.Value.Date;
            query = query.Where(i => (i.StartDate == null || i.StartDate <= d.AddDays(1)) && (i.EndDate == null || i.EndDate >= d));
        }
        if (!string.IsNullOrWhiteSpace(q))
        {
            var t = q.Trim();
            query = query.Where(i => i.Title.ToLower().Contains(t.ToLower()) || (i.Origin != null && i.Origin.ToLower().Contains(t.ToLower())) ||
                                     (i.Destination != null && i.Destination.ToLower().Contains(t.ToLower())) || i.Seller.AgencyName.ToLower().Contains(t.ToLower()));
        }
        if (connectedOnly)
            query = query.Where(i => db.Connections.Any(c => c.BuyerId == me && c.SellerId == i.SellerId && c.Status == ConnectionStatus.Accepted));

        query = sort switch
        {
            "date" => query.OrderBy(i => i.StartDate == null).ThenBy(i => i.StartDate),
            _ => query.OrderByDescending(i => i.Id)
        };

        var total = await query.CountAsync();
        var items = await query.Skip((page - 1) * pageSize).Take(pageSize).ToListAsync();
        var conns = await market.ConnectionsAsBuyer(me);
        var dtos = new List<MarketItemDto>();
        foreach (var i in items)
        {
            var rv = await market.ResaleViewAsync(i);
            if (i.IsResale && rv == null) { total--; continue; } // chain broken: hide
            var dto = MarketService.ToMarketItem(i, me, conns.GetValueOrDefault(i.SellerId), false, rv);
            dtos.Add(dto with { RateCard = MarketService.RateCardFor(i, me, conns.GetValueOrDefault(i.SellerId), rv) });
        }
        var badges = await trust!.BadgesAsync(dtos.Select(d => d.Seller.Id));
        dtos = dtos.Select(d => d with { Trust = badges.GetValueOrDefault(d.Seller.Id) }).ToList();
        return new PagedResult<MarketItemDto>(await deals.EnrichAsync(me, dtos), total, page, pageSize);
    }

    /// <summary>Bus: seats already held on a date (at the original listing for resale), and those held by women.</summary>
    [HttpGet("{id:int}/bus-seats")]
    public async Task<BusTakenDto> BusSeats(int id, [FromQuery] DateTime date)
    {
        var me = User.UserId();
        var inv = await db.Inventories.FirstOrDefaultAsync(i => i.Id == id) ?? throw new AppException("Not found", 404);
        if (inv.SellerId != me && !await market.CanSeeAsync(me, id)) throw new AppException("Not found", 404);
        var root = inv.IsResale ? (await market.LoadChainAsync(inv))?.Root ?? throw new AppException("No longer available.", 404) : inv;
        return await market.TakenSeatsAsync(root.Id, date);
    }

    /// <summary>Event: seats taken on a show and tickets left per standing section (at the original listing for resale).</summary>
    [HttpGet("{id:int}/event-seats")]
    public async Task<EventTakenDto> EventSeats(int id, [FromQuery] string show)
    {
        var me = User.UserId();
        var inv = await db.Inventories.FirstOrDefaultAsync(i => i.Id == id) ?? throw new AppException("Not found", 404);
        if (inv.SellerId != me && !await market.CanSeeAsync(me, id)) throw new AppException("Not found", 404);
        var root = inv.IsResale ? (await market.LoadChainAsync(inv))?.Root ?? throw new AppException("No longer available.", 404) : inv;
        return await market.EventTakenAsync(root.Id, show);
    }

    /// <summary>Cruise: cabins left per sail date and cabin category (at the original listing for resale).</summary>
    [HttpGet("{id:int}/cruise-cabins")]
    public async Task<List<CruiseLeftDto>> CruiseCabins(int id)
    {
        var me = User.UserId();
        var inv = await db.Inventories.FirstOrDefaultAsync(i => i.Id == id) ?? throw new AppException("Not found", 404);
        if (inv.SellerId != me && !await market.CanSeeAsync(me, id)) throw new AppException("Not found", 404);
        var root = inv.IsResale ? (await market.LoadChainAsync(inv))?.Root ?? throw new AppException("No longer available.", 404) : inv;
        return await market.CruiseLeftAsync(root.Id);
    }

    /// <summary>Tours: places left in each time slot on a date.</summary>
    [HttpGet("{id:int}/tour-slots")]
    public async Task<List<TourSlotLeft>> TourSlots(int id, [FromQuery] DateTime date)
    {
        var me = User.UserId();
        var inv = await db.Inventories.FirstOrDefaultAsync(i => i.Id == id) ?? throw new AppException("Not found", 404);
        if (inv.SellerId != me && !await market.CanSeeAsync(me, id)) throw new AppException("Not found", 404);
        var root = inv.IsResale ? (await market.LoadChainAsync(inv))?.Root ?? throw new AppException("No longer available.", 404) : inv;
        return await market.TourSlotsAsync(root.Id, date);
    }

    [HttpGet("{id:int}")]
    public async Task<ActionResult<MarketItemDto>> Detail(int id, [FromServices] LookToBook l2b, [FromServices] TrustService trust, [FromServices] DocsDueService docsDue)
    {
        var me = User.UserId();
        Response.LookWarning(await l2b.AgentAsync(me, User.IsSwitched()));
        var inv = await db.Inventories.Include(i => i.Seller).Include(i => i.SelectedAgents)
            .FirstOrDefaultAsync(i => i.Id == id) ?? throw new AppException("Not found", 404);

        var canSee = inv.SellerId == me || await market.CanSeeAsync(me, id);
        if (!canSee) throw new AppException("This inventory is not shared with you.", 404);
        if (inv.SellerId != me && !User.IsInRole(nameof(UserRole.Admin))) ListingCounter.View(id); // product health (24 Nov 2026)

        var rv = await market.ResaleViewAsync(inv);
        if (inv.IsResale && rv == null) throw new AppException("This product is no longer available from the supplier.", 404);

        var conn = await db.Connections.FirstOrDefaultAsync(c => c.BuyerId == me && c.SellerId == inv.SellerId);
        var dto = MarketService.ToMarketItem(inv, me, conn, true, rv);

        // Can the viewer resell this to their own buyers?
        var myResale = await db.Inventories.Where(i => i.SellerId == me && i.SourceInventoryId == id).Select(i => (int?)i.Id).FirstOrDefaultAsync();
        var viewer = await db.Users.FindAsync(me);
        var canResell = inv.SellerId != me && inv.AllowResale && conn?.Status == ConnectionStatus.Accepted &&
                        viewer != null && PlanRules.CanResell(viewer.Plan) && myResale == null &&
                        (rv == null || rv.Chain.Root.AllowResale);
        dto = (await deals.EnrichAsync(me, [dto]))[0];
        string? sellerPays = null;
        if (inv.BookingMode == BookingMode.Online && inv.SellerId != me)
        {
            var gatewaysOn = await db.SiteSettings.Where(s => s.Key == "payments.sellerGateways").Select(s => s.Value).FirstOrDefaultAsync() != "false";
            if (gatewaysOn && await db.SellerGateways.AnyAsync(g => g.UserId == inv.SellerId && g.Status == SellerGatewayStatus.Active)) sellerPays = "gateway";
            else if (!string.IsNullOrWhiteSpace(inv.Seller.PaymentLink)) sellerPays = "link";
        }
        var badges = await trust.BadgesAsync([inv.SellerId]);
        return dto with { CanResell = canResell, MyResaleId = myResale, RateCard = MarketService.RateCardFor(inv, me, conn, rv), SellerPays = sellerPays, Trust = badges.GetValueOrDefault(inv.SellerId),
            Package = MarketService.PackageFor(inv, me, conn, rv), Bus = MarketService.BusFor(inv, me, conn, rv), Visa = MarketService.VisaFor(inv, me, conn, rv), Cruise = MarketService.CruiseFor(inv, me, conn, rv), Event = MarketService.EventFor(inv, me, conn, rv), Hotel = MarketService.HotelFor(inv, me, conn, rv),
            Docs = DocRules.For(rv?.Chain.Root ?? inv, viewer?.MarketCode, viewer?.Country, await docsDue.AadhaarAllowedAsync()) };
    }

    /// <summary>Open dates for a calendar listing. Prices are for the viewer's customer type (hidden when blocked or not shared).</summary>
    [HttpGet("{id:int}/rates")]
    public async Task<ActionResult<List<MarketRateDto>>> Rates(int id, [FromQuery] DateTime? from, [FromQuery] DateTime? to)
    {
        var me = User.UserId();
        var inv = await db.Inventories.FirstOrDefaultAsync(i => i.Id == id) ?? throw new AppException("Not found", 404);
        var canSee = inv.SellerId == me || await market.CanSeeAsync(me, id);
        if (!canSee) throw new AppException("Not found", 404);

        var conn = inv.SellerId == me ? null : await db.Connections.FirstOrDefaultAsync(c => c.BuyerId == me && c.SellerId == inv.SellerId);
        var access = MarketService.AccessFor(me, inv, conn);
        var today = DateTime.UtcNow.Date;
        var f = (from ?? today).Date < today ? today : (from ?? today).Date;
        var t = (to ?? f.AddDays(90)).Date;
        return await market.RatesForViewerAsync(inv, access, conn, f, t);
    }

    /// <summary>Live price for a quantity, date and number of nights, without booking.</summary>
    [HttpPost("quote")]
    public async Task<ActionResult<QuoteDto>> Quote(QuoteRequest req, [FromServices] LookToBook l2b)
    {
        var me = User.UserId();
        Response.LookWarning(await l2b.AgentAsync(me, User.IsSwitched()));
        var inv = await db.Inventories.FirstOrDefaultAsync(i => i.Id == req.InventoryId) ?? throw new AppException("Not found", 404);
        Connection? conn = null;
        if (inv.SellerId != me)
        {
            if (!await market.CanSeeAsync(me, inv.Id)) throw new AppException("Not found", 404);
            conn = await db.Connections.FirstOrDefaultAsync(c => c.BuyerId == me && c.SellerId == inv.SellerId);
            if (!MarketService.CanRequest(inv, MarketService.AccessFor(me, inv, conn))) throw new AppException("This listing is not open for booking requests.", 403);
            if (conn?.Status != ConnectionStatus.Accepted) conn = null;
        }
        if (inv.SellerId != me && !User.IsInRole(nameof(UserRole.Admin))) ListingCounter.Quote(inv.Id); // product health (24 Nov 2026)
        var tier = MarketService.TierFor(conn, inv.SellerId == me);
        var q = await market.QuoteAsync(inv, tier, conn, req.TravelDate ?? (inv.IsResale ? null : inv.StartDate), req.Nights, Math.Max(1, req.Quantity), req.Rate);
        var unit = q.UnitNet + q.UnitMarkup;
        var sale = unit * Math.Max(1, req.Quantity);
        var fee = inv.SellerId == me ? 0 : await market.BuyerFeeAsync(inv, sale);
        var promo = inv.SellerId == me ? null : await HttpContext.RequestServices.GetRequiredService<PromotionService>().BestAsync(me, inv, sale, req.PromoCode);
        return new QuoteDto(unit, sale + fee - (promo?.Amount ?? 0), q.Nights, inv.Currency, conn?.CreditAvailable, fee, q.ServiceDetails, promo?.Amount ?? 0, promo?.Label);
    }

    /// <summary>Directory of suppliers that share inventory with the viewer: the hidden suppliers made visible.</summary>
    [HttpGet("suppliers")]
    public async Task<ActionResult<List<object>>> Suppliers([FromQuery] string? q, [FromQuery] string? sellerMarket)
    {
        var me = User.UserId();
        var visible = market.VisibleTo(me, await market.MarketOf(me));
        if (!string.IsNullOrWhiteSpace(sellerMarket)) visible = visible.Where(i => i.Seller.MarketCode == sellerMarket.Trim().ToUpper());
        var grouped = await visible.GroupBy(i => i.SellerId)
            .Select(g => new { SellerId = g.Key, Count = g.Count() }).ToListAsync();
        var sellerIds = grouped.Select(g => g.SellerId).ToList();

        var sellersQuery = db.Users.Where(u => sellerIds.Contains(u.Id));
        if (!string.IsNullOrWhiteSpace(q)) sellersQuery = sellersQuery.Where(u => u.AgencyName.ToLower().Contains(q.Trim().ToLower()) || u.City.ToLower().Contains(q.Trim().ToLower()));
        var sellers = await sellersQuery.ToListAsync();

        var cats = await visible.Where(i => sellerIds.Contains(i.SellerId))
            .Select(i => new { i.SellerId, i.Category }).Distinct().ToListAsync();
        var conns = await market.ConnectionsAsBuyer(me);

        return sellers.OrderByDescending(s => grouped.First(g => g.SellerId == s.Id).Count).Select(s => (object)new
        {
            seller = AgentSummary.From(s),
            about = s.About,
            listings = grouped.First(g => g.SellerId == s.Id).Count,
            categories = cats.Where(c => c.SellerId == s.Id).Select(c => c.Category).ToList(),
            connection = conns.TryGetValue(s.Id, out var c) ? c.Status.ToString() : null
        }).ToList();
    }
}
