using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>
/// Core marketplace rules: who can see a listing (markets, sharing), the price a buyer pays
/// (customer types, date-wise rates, resale chains), booking with stock and credit, invoices and the credit ledger.
/// </summary>
public class MarketService(AppDbContext db, NotificationService notify, IServiceProvider services)
{
    /// <summary>
    /// Owner, 24 Nov 2026 ("booked the ticket still asking payment"): a Request only booking takes no money until the seller has answered:
    /// it can be paid once the seller accepted (confirmed), asked for payment or sent a payment link. Until then the buyer only waits.
    /// </summary>
    public static bool AwaitingSellerAnswer(Booking b, BookingMode mode) =>
        (mode == BookingMode.RequestOnly || b.OverCredit) && b.Status == BookingStatus.Pending && !b.PayOnline
        && b.PaymentStatus != BookingPaymentStatus.Requested && string.IsNullOrWhiteSpace(b.PaymentLink);
    public const string AwaitingSellerMessage = "This is a booking request: the seller accepts it first (or sends a new price). You pay after that.";

    /// <summary>A website order on this booking: its traveller / sub-agent is told it is confirmed, from the agency's own email when set up (24 Nov 2026).</summary>
    private async Task TellOrderCustomerAsync(Booking b)
    {
        var o = await db.ChannelOrders.AsNoTracking().Include(x => x.Portal).Include(x => x.Inventory).Where(x => x.BookingId == b.Id && x.PortalId != null && x.CancelledAt == null).FirstOrDefaultAsync();
        if (o == null) return;
        var to = o.CustomerEmail ?? (o.PortalCustomerId is { } pc ? await db.PortalCustomers.AsNoTracking().Where(c => c.Id == pc).Select(c => c.Email).FirstOrDefaultAsync() : null);
        if (string.IsNullOrWhiteSpace(to)) return;
        var brand = o.Portal?.BrandName is { Length: > 0 } bn ? bn : await db.Users.AsNoTracking().Where(u => u.Id == o.OwnerId).Select(u => u.AgencyName).FirstAsync();
        services.GetRequiredService<MailService>().ForAgency(o.OwnerId, to, $"Booking {o.Reference} confirmed | {brand}",
            $"Hello {o.CustomerName},\n\nYour booking {o.Reference} ({o.Quantity} × {o.Inventory.Title}" + (o.TravelDate is { } td ? $", {td:dd MMM yyyy}" : "") + ") is confirmed." +
            (b.SupplierReference != null ? $"\nConfirmation number: {b.SupplierReference}" : "") + $"\n\n{brand}");
    }

    /// <summary>Access states for a viewer on a listing.</summary>
    public static class AccessState
    {
        public const string Own = "own";             // Viewer is the seller
        public const string Connected = "connected"; // Handshake accepted: own customer-type price, can book on credit
        public const string Pending = "pending";     // Handshake requested, waiting
        public const string Rejected = "rejected";   // Seller declined the handshake (booking requests still allowed on open stock)
        public const string Blocked = "blocked";     // Seller blocked this buyer
        public const string None = "none";           // No handshake: can send booking requests on open stock
    }

    public const int MaxChainDepth = 25;

    /// <summary>How long an Online booking waits for payment to the seller's gateway before it is cancelled and the stock released.</summary>
    public const int PayOnlineMinutes = 30;

    /// <summary>
    /// Listings the viewer is allowed to see (not their own):
    /// open stock targeted at the viewer's market, or stock shared with the viewer as a selected agent.
    /// Resale listings also need their original listing to be active and resellable.
    /// </summary>
    public IQueryable<Inventory> VisibleTo(int viewerId, string viewerMarket, bool own = false)
    {
        var token = $",{viewerMarket},";
        // own = also the viewer's own active stock (owner, 24 Nov 2026: "why my stock not able issue / show on buy in marketplace": a seller
        // books its own stock for itself or a walk-in customer from Buy too); sent by the portal screens only (X-M4T-Own header).
        var on = Products.Active;
        return db.Inventories.Where(i => on.Contains(i.Category)).Where(i =>
            (own && i.SellerId == viewerId && i.Status == InventoryStatus.Active && i.SupplierConnectionId == null && i.SourceInventoryId == null && i.IssuedForId == null) ||
            i.SellerId != viewerId &&
            i.Status == InventoryStatus.Active &&
            (i.Category != InventoryCategory.Insurance || i.Seller.InsuranceVerifiedAt != null) && // insurance only from licence-verified agencies
            i.Seller.Status == AccountStatus.Active &&
            ((i.Visibility == Visibility.Marketplace && (i.AllMarkets || i.Markets.Contains(token)) &&
              (!i.TrustHold || db.Connections.Any(c => c.SellerId == i.SellerId && c.BuyerId == viewerId && c.Status == ConnectionStatus.Accepted))) ||
             (i.Visibility == Visibility.SelectedAgents && i.SelectedAgents.Any(s => s.AgentId == viewerId))) &&
            (i.RootInventoryId == null || db.Inventories.Any(r => r.Id == i.RootInventoryId && r.AllowResale &&
                                                                 (r.Status == InventoryStatus.Active || r.Status == InventoryStatus.SoldOut))) &&
            (i.Category != InventoryCategory.Event || !db.SiteSettings.Any(s => s.Key == Events.MarketplaceKey && s.Value == "false")));
    }

    public async Task<string> MarketOf(int userId) =>
        await db.Users.Where(u => u.Id == userId).Select(u => u.MarketCode).FirstOrDefaultAsync() ?? "IN";

    public async Task<bool> CanSeeAsync(int viewerId, int inventoryId) =>
        await VisibleTo(viewerId, await MarketOf(viewerId)).AnyAsync(i => i.Id == inventoryId);

    public async Task<Dictionary<int, Connection>> ConnectionsAsBuyer(int buyerId) =>
        await db.Connections.Where(c => c.BuyerId == buyerId).ToDictionaryAsync(c => c.SellerId);

    public static string AccessFor(int viewerId, Inventory i, Connection? c)
    {
        if (i.SellerId == viewerId) return AccessState.Own;
        return c?.Status switch
        {
            ConnectionStatus.Accepted => AccessState.Connected,
            ConnectionStatus.Pending => AccessState.Pending,
            ConnectionStatus.Rejected => AccessState.Rejected,
            ConnectionStatus.Blocked => AccessState.Blocked,
            _ => AccessState.None
        };
    }

    /// <summary>Attribute keys only the seller sees, such as the airline PNR.</summary>
    public static readonly string[] PrivateAttributes = ["pnr", "hotelPnr", "privatePrice", InsuranceRail.RatesKey, InsuranceRail.OptionsKey, CharterMice.TermsKey];

    /// <summary>
    /// Open stock (Marketplace) can be requested by any agent who isn't blocked. Connected buyers can also book on credit.
    /// </summary>
    public static bool CanRequest(Inventory i, string access) =>
        access != AccessState.Own && access != AccessState.Blocked &&
        ((i.Visibility == Visibility.Marketplace && !i.TrustHold) || access == AccessState.Connected);

    /// <summary>Which customer price applies: Mine, My agent, Handshake or Open (unknown agent).</summary>
    public static CustomerTier TierFor(string access, Connection? c) => access switch
    {
        AccessState.Own => CustomerTier.Own,
        AccessState.Connected => c!.Kind == ConnectionKind.MyAgent ? CustomerTier.MyAgent : CustomerTier.Handshake,
        _ => CustomerTier.Open
    };

    public static CustomerTier TierFor(Connection? acceptedConn, bool own) =>
        own ? CustomerTier.Own : acceptedConn == null ? CustomerTier.Open
            : acceptedConn.Kind == ConnectionKind.MyAgent ? CustomerTier.MyAgent : CustomerTier.Handshake;

    /// <summary>
    /// Price per unit for a customer type: the listing's tier price on top of the base (Mine) price,
    /// plus any extra markup the seller set for this one connected agent.
    /// </summary>
    public static decimal UnitPrice(Inventory i, CustomerTier tier, Connection? c, decimal basePrice)
    {
        var p = i.TierPrice(tier, basePrice);
        if (c != null && tier is CustomerTier.MyAgent or CustomerTier.Handshake) p += c.MarkupFor(p);
        return Math.Round(Math.Max(0, p), 2);
    }

    public static decimal? PriceFor(Inventory i, string access, Connection? c, decimal basePrice) => access switch
    {
        AccessState.Blocked => null,
        AccessState.Own or AccessState.Connected => UnitPrice(i, TierFor(access, c), c, basePrice),
        _ => i.Visibility == Visibility.Marketplace ? UnitPrice(i, CustomerTier.Open, null, basePrice) : null
    };

    // ---------------- Resale chain ----------------

    /// <summary>One step of a resale chain: a listing and the reseller's handshake with the supplier above it.</summary>
    public record ChainLink(Inventory Listing, Connection? ToSupplier);

    /// <summary>The chain from the original listing (index 0) down to this listing. Null if any handshake in it is broken.</summary>
    public record Chain(List<ChainLink> Links)
    {
        public Inventory Root => Links[0].Listing;
        public Inventory Leaf => Links[^1].Listing;

        /// <summary>The leaf seller's own cost (their "Mine" price) for a given base price at the root.</summary>
        public decimal LeafBase(decimal rootBase)
        {
            var cost = rootBase;
            for (var k = 1; k < Links.Count; k++)
            {
                var parent = Links[k - 1].Listing;
                var link = Links[k];
                var tier = link.ToSupplier!.Kind == ConnectionKind.MyAgent ? CustomerTier.MyAgent : CustomerTier.Handshake;
                cost = Math.Round(UnitPrice(parent, tier, link.ToSupplier, cost) * link.Listing.ResaleFxRate, 2);
            }
            return cost;
        }
    }

    /// <summary>Loads the chain above a listing. Returns null when a reseller has lost the handshake with their supplier.</summary>
    public async Task<Chain?> LoadChainAsync(Inventory leaf)
    {
        var links = new List<ChainLink>();
        var cur = leaf;
        for (var depth = 0; depth < MaxChainDepth; depth++)
        {
            if (cur.SourceInventoryId == null)
            {
                links.Insert(0, new ChainLink(cur, null));
                return new Chain(links);
            }
            var parent = await db.Inventories.Include(i => i.Seller).Include(i => i.Rates)
                .FirstOrDefaultAsync(i => i.Id == cur.SourceInventoryId);
            // Every listing above a reseller must still allow resale (the original supplier decides first, then each reseller).
            if (parent == null || parent.Status is InventoryStatus.Draft or InventoryStatus.Paused or InventoryStatus.Expired || !parent.AllowResale)
                return null;
            var conn = await db.Connections.FirstOrDefaultAsync(c =>
                c.BuyerId == cur.SellerId && c.SellerId == parent.SellerId && c.Status == ConnectionStatus.Accepted);
            if (conn == null) return null;
            links.Insert(0, new ChainLink(cur, conn));
            cur = parent;
        }
        return null;
    }

    /// <summary>What a resale listing looks like right now: live stock and dates from the root, cost through the chain.</summary>
    public record ResaleView(Chain Chain, decimal LeafBase, int Available, DateTime? Start, DateTime? End, bool UseRateCalendar, InventoryStatus RootStatus);

    public async Task<ResaleView?> ResaleViewAsync(Inventory listing)
    {
        if (!listing.IsResale) return null;
        var chain = await LoadChainAsync(listing);
        if (chain == null) return null;
        var root = chain.Root;
        return new ResaleView(chain, chain.LeafBase(root.NetPrice), root.AvailableQuantity, root.StartDate, root.EndDate, root.UseRateCalendar, root.Status);
    }

    // ---------------- Marketplace view ----------------

    public static MarketItemDto ToMarketItem(Inventory i, int viewerId, Connection? c, bool includeDetails, ResaleView? rv = null)
    {
        var access = AccessFor(viewerId, i, c);
        var basePrice = rv?.LeafBase ?? i.NetPrice;
        decimal? price = PriceFor(i, access, c, basePrice);
        var attributes = Json.ParseObject(i.AttributesJson);
        if (access != AccessState.Own && attributes is System.Text.Json.Nodes.JsonObject obj)
            foreach (var key in PrivateAttributes) obj.Remove(key);
        // Helicopter private flight: the whole helicopter at this viewer's level (per seat × seats); hidden when prices are.
        if (Helicopters.Private(rv?.Chain.Root ?? i) is { } pf && attributes is System.Text.Json.Nodes.JsonObject ho)
        {
            var perSeat = PriceFor(i, access, c, rv?.Chain.LeafBase(pf.Price / pf.Seats) ?? pf.Price / pf.Seats);
            ho["privateSeats"] = pf.Seats.ToString(System.Globalization.CultureInfo.InvariantCulture);
            ho["privateFlightPrice"] = perSeat == null ? null : Math.Round(perSeat.Value * pf.Seats, 2).ToString(System.Globalization.CultureInfo.InvariantCulture);
        }
        // Insurance / rail: the price tables at this viewer's level (the seller's own table never leaves the server).
        if ((rv?.Chain.Root ?? i).Category is InventoryCategory.Insurance or InventoryCategory.Rail && attributes is System.Text.Json.Nodes.JsonObject io)
            InsuranceRail.View(rv?.Chain.Root ?? i, io, b => PriceFor(i, access, c, rv?.Chain.LeafBase(b) ?? b) is { } v ? Math.Round(v, 2) : null);
        // Charter: the terms with the extras at this viewer's level.
        if ((rv?.Chain.Root ?? i).Category == InventoryCategory.Charter && attributes is System.Text.Json.Nodes.JsonObject co)
            CharterMice.View(rv?.Chain.Root ?? i, co, b => PriceFor(i, access, c, rv?.Chain.LeafBase(b) ?? b) is { } v ? Math.Round(v, 2) : null);

        return new MarketItemDto(
            i.Id, i.Category, i.Title, includeDetails ? i.Description : Truncate(i.Description, 180),
            i.Origin, i.Destination, rv?.Start ?? i.StartDate, rv?.End ?? i.EndDate, rv?.Available ?? i.AvailableQuantity, i.Unit, i.Currency,
            i.BookingMode, attributes, Json.ParseList(i.ImagesJson),
            includeDetails ? i.Inclusions : null, includeDetails ? i.Exclusions : null,
            includeDetails ? i.CancellationPolicy : null, includeDetails ? i.Terms : null,
            AgentSummary.From(i.Seller), access == AccessState.Own, access, price,
            access == AccessState.Connected ? c!.CreditAvailable : null, i.Visibility,
            rv?.UseRateCalendar ?? i.UseRateCalendar, i.IsPerNight, CanRequest(i, access), price == null ? null : TierFor(access, c),
            i.Seller.MarketCode, false, null);
    }

    /// <summary>The rate card of a listing (from the original listing for resale) with the viewer's prices.</summary>
    public static RateCardView? RateCardFor(Inventory leaf, int viewerId, Connection? c, ResaleView? rv)
    {
        var stock = rv?.Chain.Root ?? leaf;
        var card = stock.UseRateCalendar ? null : RateCards.Parse(stock.RateCardJson);
        if (card == null) return null;
        var access = AccessFor(viewerId, leaf, c);
        var visible = PriceFor(leaf, access, c, 1m) != null;
        return RateCards.View(card, visible ? b => PriceFor(leaf, access, c, rv?.Chain.LeafBase(b) ?? b)!.Value : null);
    }

    /// <summary>The package of a listing (from the original listing for resale) with add-on prices at the viewer's level.</summary>
    public static object? PackageFor(Inventory leaf, int viewerId, Connection? c, ResaleView? rv)
    {
        var stock = rv?.Chain.Root ?? leaf;
        var p = Packages.Parse(stock.PackageJson);
        if (p == null) return null;
        var access = AccessFor(viewerId, leaf, c);
        var visible = PriceFor(leaf, access, c, 1m) != null;
        var reference = stock.NetPrice;
        return Packages.View(p, visible ? b => PriceFor(leaf, access, c, rv?.Chain.LeafBase(b) ?? b)!.Value : null, reference);
    }

    /// <summary>Bus: seats held on a date at the original listing (pending and confirmed bookings), and those held by women.</summary>
    public async Task<BusTakenDto> TakenSeatsAsync(int stockId, DateTime day)
    {
        var rows = await db.Bookings.AsNoTracking()
            .Where(b => b.InventoryId == stockId && b.Seats != null && (b.Status == BookingStatus.Pending || b.Status == BookingStatus.Confirmed)
                        && b.TravelDate != null && b.TravelDate.Value.Date == day.Date)
            .Select(b => new { b.Seats, b.TravellersJson }).ToListAsync();
        var taken = new List<string>(); var female = new List<string>();
        foreach (var r in rows)
        {
            var seats = r.Seats!.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
            var people = Json.Deserialize<List<TravellerDto>>(r.TravellersJson) ?? [];
            for (var k = 0; k < seats.Length; k++)
            {
                taken.Add(seats[k]);
                if (k < people.Count && string.Equals(people[k].Gender, "Female", StringComparison.OrdinalIgnoreCase)) female.Add(seats[k]);
            }
        }
        var stock = await db.Inventories.AsNoTracking().Where(i => i.Id == stockId).Select(i => new { i.BusJson }).FirstAsync();
        var sellable = Buses.Parse(stock.BusJson) is { } bus ? Buses.SellableSeats(bus) : 0;
        return new BusTakenDto(day.Date, taken.Distinct().ToList(), female.Distinct().ToList(), Math.Max(0, sellable - taken.Distinct().Count()));
    }

    /// <summary>Event: seats taken on a show and tickets left per standing section (pending and confirmed bookings at the original listing hold them).</summary>
    public async Task<EventTakenDto> EventTakenAsync(int stockId, string showId)
    {
        var stock = await db.Inventories.AsNoTracking().Where(i => i.Id == stockId).Select(i => new { i.EventJson }).FirstAsync();
        var ev = Events.Parse(stock.EventJson) ?? throw new AppException("This listing has no seating.", 404);
        var rows = await db.Bookings.AsNoTracking()
            .Where(b => b.InventoryId == stockId && b.Tickets != null && b.TimeSlot == showId && (b.Status == BookingStatus.Pending || b.Status == BookingStatus.Confirmed))
            .Select(b => b.Tickets!).ToListAsync();
        var seats = new HashSet<string>(); var standing = new Dictionary<string, int>();
        foreach (var t in rows.SelectMany(r => r.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)))
        {
            var star = t.IndexOf('*');
            if (star > 0) standing[t[..star]] = standing.GetValueOrDefault(t[..star]) + (int.TryParse(t[(star + 1)..], out var n) ? n : 1);
            else seats.Add(t);
        }
        var standingLeft = ev.Sections.Where(s => s.Kind == "Standing").ToDictionary(s => s.Id, s => Math.Max(0, s.Capacity - standing.GetValueOrDefault(s.Id)));
        var left = Math.Max(0, Events.SellablePerShow(ev) - seats.Count - standing.Values.Sum());
        return new EventTakenDto(showId, seats.ToList(), standingLeft, left);
    }

    /// <summary>The event of a listing (from the original listing for resale) with ticket prices at the viewer's level.</summary>
    public static object? EventFor(Inventory leaf, int viewerId, Connection? c, ResaleView? rv)
    {
        var stock = rv?.Chain.Root ?? leaf;
        if (Events.Parse(stock.EventJson) is not { } ev) return null;
        var access = AccessFor(viewerId, leaf, c);
        var visible = PriceFor(leaf, access, c, 1m) != null;
        return Events.View(ev, visible ? b => PriceFor(leaf, access, c, rv?.Chain.LeafBase(b) ?? b)!.Value : null);
    }

    /// <summary>Cruise: cabins left per sail date and category (pending and confirmed bookings at the original listing hold them).</summary>
    public async Task<List<CruiseLeftDto>> CruiseLeftAsync(int stockId)
    {
        var stock = await db.Inventories.AsNoTracking().Where(i => i.Id == stockId).Select(i => new { i.CruiseJson }).FirstAsync();
        if (Cruises.Parse(stock.CruiseJson) is not { } cruise) return [];
        var held = await CruiseHeldAsync(stockId);
        return Cruises.Upcoming(cruise).Select(s => new CruiseLeftDto(s.Id, s.Date,
            s.Fares.ToDictionary(f => f.CabinId, f => Math.Max(0, f.Cabins - held.GetValueOrDefault((s.Date.Date, f.CabinId)))))).ToList();
    }

    private async Task<Dictionary<(DateTime, string), int>> CruiseHeldAsync(int stockId, DateTime? day = null)
    {
        var rows = await db.Bookings.AsNoTracking()
            .Where(b => b.InventoryId == stockId && b.Cabins != null && b.TravelDate != null && (b.Status == BookingStatus.Pending || b.Status == BookingStatus.Confirmed)
                        && (day == null || b.TravelDate.Value.Date == day.Value.Date))
            .Select(b => new { b.TravelDate, b.Cabins }).ToListAsync();
        return rows.SelectMany(r => r.Cabins!.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).Select(c => (r.TravelDate!.Value.Date, c)))
            .GroupBy(x => x).ToDictionary(g => g.Key, g => g.Count());
    }

    /// <summary>Tours: places left in each time slot on a date (bookings pending or confirmed at the original listing).</summary>
    public async Task<List<TourSlotLeft>> TourSlotsAsync(int stockId, DateTime day)
    {
        var stock = await db.Inventories.AsNoTracking().Where(i => i.Id == stockId).Select(i => new { i.PackageJson }).FirstAsync();
        var slots = Packages.Parse(stock.PackageJson)?.Slots ?? [];
        if (slots.Count == 0) return [];
        var booked = await db.Bookings.AsNoTracking()
            .Where(b => b.InventoryId == stockId && b.TimeSlot != null && (b.Status == BookingStatus.Pending || b.Status == BookingStatus.Confirmed)
                        && b.TravelDate != null && b.TravelDate.Value.Date == day.Date)
            .GroupBy(b => b.TimeSlot!).Select(g => new { g.Key, N = g.Sum(b => b.Quantity) }).ToDictionaryAsync(x => x.Key, x => x.N);
        return slots.Select(s => new TourSlotLeft(s.Id, s.Time, s.Label, s.Capacity, Math.Max(0, s.Capacity - booked.GetValueOrDefault(s.Id)))).ToList();
    }

    /// <summary>The visa product of a listing (from the original listing for resale) with prices at the viewer's level.</summary>
    public static object? VisaFor(Inventory leaf, int viewerId, Connection? c, ResaleView? rv)
    {
        var stock = rv?.Chain.Root ?? leaf;
        if (Visas.Parse(stock.VisaJson) is not { } v) return null;
        var access = AccessFor(viewerId, leaf, c);
        var visible = PriceFor(leaf, access, c, 1m) != null;
        return Visas.View(v, visible ? b => PriceFor(leaf, access, c, rv?.Chain.LeafBase(b) ?? b)!.Value : null);
    }

    /// <summary>The hotel's room prices by occupancy (from the original listing for resale) at the viewer's level.</summary>
    public static object? HotelFor(Inventory leaf, int viewerId, Connection? c, ResaleView? rv)
    {
        var stock = rv?.Chain.Root ?? leaf;
        if (Hotels.Parse(stock.HotelJson) is not { } h) return null;
        var access = AccessFor(viewerId, leaf, c);
        var visible = PriceFor(leaf, access, c, 1m) != null;
        return Hotels.View(h, stock.NetPrice, visible ? b => PriceFor(leaf, access, c, rv?.Chain.LeafBase(b) ?? b)!.Value : null);
    }

    /// <summary>The cruise of a listing (from the original listing for resale) with fares at the viewer's level.</summary>
    public static object? CruiseFor(Inventory leaf, int viewerId, Connection? c, ResaleView? rv)
    {
        var stock = rv?.Chain.Root ?? leaf;
        if (Cruises.Parse(stock.CruiseJson) is not { } cruise) return null;
        var access = AccessFor(viewerId, leaf, c);
        var visible = PriceFor(leaf, access, c, 1m) != null;
        return Cruises.View(cruise, visible ? b => PriceFor(leaf, access, c, rv?.Chain.LeafBase(b) ?? b)!.Value : null);
    }

    /// <summary>The bus map of a listing (from the original listing for resale) with seat prices at the viewer's level.</summary>
    public static BusView? BusFor(Inventory leaf, int viewerId, Connection? c, ResaleView? rv)
    {
        var stock = rv?.Chain.Root ?? leaf;
        if (Buses.Parse(stock.BusJson) is not { } bus) return null;
        var access = AccessFor(viewerId, leaf, c);
        var visible = PriceFor(leaf, access, c, 1m) != null;
        return Buses.View(bus, visible ? b => PriceFor(leaf, access, c, rv?.Chain.LeafBase(b) ?? b)!.Value : null, stock.NetPrice);
    }

    /// <summary>A whole-number listing detail (e.g. a car's seats / bags).</summary>
    private static int? IntAttr(Inventory i, string key) => int.TryParse(FlightService.Attr(i, key), out var n) && n > 0 ? n : null;

    private static string? Truncate(string? s, int n) => s == null || s.Length <= n ? s : s[..n].TrimEnd() + "…";

    public static string NewReference() => $"M4T{DateTime.UtcNow:yyMMdd}{Crypto.RandomCode(5)}";

    // ---------------- Rate calendar ----------------

    /// <summary>
    /// Refreshes the summary fields of a calendar listing from its upcoming open dates:
    /// the "from" price, total stock and remaining stock.
    /// </summary>
    public static void RecalcCalendarSummary(Inventory inv)
    {
        if (!inv.UseRateCalendar || inv.IsResale) return;
        var today = DateTime.UtcNow.Date;
        var upcoming = inv.Rates.Where(r => r.Date >= today && !r.IsClosed).ToList();
        inv.TotalQuantity = upcoming.Sum(r => r.TotalQuantity);
        inv.AvailableQuantity = upcoming.Sum(r => r.AvailableQuantity);
        inv.BlockedQuantity = upcoming.Sum(r => r.BlockedQuantity);
        var open = upcoming.Where(r => r.AvailableQuantity > 0).ToList();
        inv.NetPrice = open.Count > 0 ? open.Min(r => r.NetPrice) : upcoming.Select(r => r.NetPrice).DefaultIfEmpty(inv.NetPrice).Min();
        if (upcoming.Count > 0)
        {
            inv.StartDate = upcoming.Min(r => r.Date);
            inv.EndDate = upcoming.Max(r => r.Date);
        }
        if (inv.Status == InventoryStatus.SoldOut && inv.AvailableQuantity > 0) inv.Status = InventoryStatus.Active;
        else if (inv.Status == InventoryStatus.Active && upcoming.Count > 0 && inv.AvailableQuantity == 0) inv.Status = InventoryStatus.SoldOut;
    }

    private static List<DateTime> StayDates(DateTime start, int nights) =>
        Enumerable.Range(0, Math.Max(1, nights)).Select(n => start.Date.AddDays(n)).ToList();

    /// <remarks>UnitNet is the seller's own (Mine) cost; UnitMarkup is what the buyer pays above it. Rates are the root's dates.</remarks>
    /// <summary>
    /// The seats a sale takes: their PNR(s) and buying cost, for the seller only (owner, 25 Nov 2026: per-date and per-fare-bucket PNR and cost,
    /// "then only p&l will calculate and break even"). Cost per seat: the date's bucket cost, else the date's cost, else the bucket's default,
    /// else the listing's purchase cost. Call before the stock is taken.
    /// </summary>
    public static (string? Pnr, decimal? Cost) SupplyOf(Inventory stock, Quote q, int qty)
    {
        var fb = FareBuckets.Parse(stock.FareBucketsJson);
        var pnrs = new List<(string Pnr, int Seats)>();
        decimal cost = 0; var anyCost = false;
        void Add(string? pnr, decimal? unitCost, int n)
        {
            if (!string.IsNullOrWhiteSpace(pnr)) { var k = pnrs.FindIndex(p => p.Pnr == pnr); if (k >= 0) pnrs[k] = (pnr, pnrs[k].Seats + n); else pnrs.Add((pnr, n)); }
            if (unitCost is { } c) { cost += c * n; anyCost = true; }
        }
        if (stock.UseRateCalendar)
            foreach (var r in q.Rates)
            {
                if (fb == null) { Add(null, r.PurchaseCost ?? stock.PurchaseCost, qty); continue; }
                var over = FareBuckets.ParseRate(r.BucketsJson);
                foreach (var (b, n) in FareBuckets.Take(FareBuckets.ForDate(fb, r), Math.Max(0, r.TotalQuantity - r.AvailableQuantity), qty))
                {
                    var o = over?.FirstOrDefault(x => x.Id == b.Id);
                    Add(o?.Pnr ?? b.Pnr, o?.Cost ?? r.PurchaseCost ?? b.Cost ?? stock.PurchaseCost, n);
                }
            }
        else if (fb != null)
            foreach (var (b, n) in FareBuckets.Take(fb, Math.Max(0, stock.TotalQuantity - stock.AvailableQuantity), qty)) Add(b.Pnr, b.Cost ?? stock.PurchaseCost, n);
        else Add(null, stock.PurchaseCost, qty * Math.Max(1, q.Nights));
        var pnrText = pnrs.Count == 0 ? null : string.Join(" · ", pnrs.Select(p => pnrs.Count == 1 ? p.Pnr : $"{p.Pnr} ×{p.Seats}"));
        return (pnrText, anyCost ? Math.Round(cost, 2) : null);
    }

    public record Quote(decimal UnitNet, decimal UnitMarkup, List<InventoryRate> Rates, int Nights, Inventory StockListing, string? ServiceDetails = null, DateTime? Day = null, string? Slot = null);

    /// <summary>Works out the per-unit price for a booking, checking stock at the original listing. Throws when not bookable.</summary>
    public async Task<Quote> QuoteAsync(Inventory inv, CustomerTier tier, Connection? conn, DateTime? travelDate, int? nightsRequested, int quantity, RateSelection? rate = null, bool booking = false)
    {
        var nights = inv.IsPerNight ? Math.Clamp(nightsRequested ?? 1, 1, 60) : 1;

        Chain? chain = null;
        var stock = inv;
        if (inv.IsResale)
        {
            chain = await LoadChainAsync(inv) ?? throw new AppException("This product is no longer available from the supplier.");
            stock = chain.Root;
            if (stock.Status != InventoryStatus.Active && stock.Status != InventoryStatus.SoldOut) throw new AppException("This product is not available right now.");
        }
        decimal Cost(decimal rootBase) => chain?.LeafBase(rootBase) ?? rootBase;

        // Insurance (by trip length × age) and rail passes (by option × traveller type): each traveller at the buyer's level.
        if (InsuranceRail.People(stock, rate, quantity) is { } ir)
        {
            if (!stock.UseRateCalendar && stock.AvailableQuantity < quantity) throw new AppException($"Only {stock.AvailableQuantity} {inv.Unit}(s) available.");
            decimal irNet = 0, irGross = 0;
            foreach (var b in ir.People) { var c = Cost(b); irNet += c; irGross += UnitPrice(inv, tier, conn, c); }
            var irUnit = Math.Round(irNet / quantity, 2);
            return new Quote(irUnit, Math.Round(irGross / quantity, 2) - irUnit, [], 1, stock, ir.Summary, travelDate?.Date);
        }

        // Manual booking for an agent: the price the seller typed for the whole booking (per unit here), nothing added.
        if (stock.IssuedForId != null)
        {
            if (rate?.OptionId != IssuedBookingService.Option) throw new AppException("This product is not available.");
            if (stock.AvailableQuantity < quantity) throw new AppException($"Only {stock.AvailableQuantity} {inv.Unit}(s) available.");
            var issuedNights = stock.EndDate is { } e && stock.StartDate is { } st && inv.IsPerNight ? Math.Max(1, (e.Date - st.Date).Days) : 1;
            return new Quote(stock.NetPrice, 0, [], issuedNights, stock, null, stock.StartDate?.Date);
        }

        // Helicopter private flight: the whole helicopter (all its seats on that date) for one price.
        if (rate?.OptionId == Helicopters.PrivateOption)
        {
            var (privatePrice, privateSeats) = Helicopters.Private(stock) ?? throw new AppException("This flight has no private option.");
            if (quantity != privateSeats) throw new AppException($"A private flight books all {privateSeats} seats of the helicopter.");
            var day = (stock.UseRateCalendar ? travelDate : travelDate ?? stock.StartDate)?.Date;
            List<InventoryRate> pRates = [];
            if (stock.UseRateCalendar)
            {
                if (day == null) throw new AppException("Pick a travel date.");
                var r = await db.InventoryRates.FirstOrDefaultAsync(x => x.InventoryId == stock.Id && x.Date == day);
                if (r == null || r.IsClosed) throw new AppException($"No flights on {day:dd MMM yyyy}.");
                if (r.AvailableQuantity < privateSeats) throw new AppException($"Only {r.AvailableQuantity} seat(s) left on {day:dd MMM yyyy}: a private flight needs all {privateSeats}.");
                pRates = [r];
            }
            else if (stock.AvailableQuantity < privateSeats) throw new AppException($"Only {stock.AvailableQuantity} seat(s) left: a private flight needs all {privateSeats}.");
            var seatNet = Cost(Math.Round(privatePrice / privateSeats, 2));
            return new Quote(seatNet, UnitPrice(inv, tier, conn, seatNet) - seatNet, pRates, 1, stock, Helicopters.Summary(privateSeats), day);
        }

        // Airport services (26 Nov 2026): a live Airssist package (sealed at booking time after the live re-check) for the whole party, per passenger.
        if (services.GetRequiredService<AirportService>().Fare(rate?.OptionId, stock, quantity) is { } airFare)
            return new Quote(airFare.UnitNet, UnitPrice(inv, tier, conn, airFare.UnitNet) - airFare.UnitNet, [], 1, stock, airFare.Summary, airFare.Date);

        // Airportzo (27 Nov 2026): a live Airportzo airport service, priced like the Airssist one.
        if (services.GetRequiredService<AirportzoService>().Fare(rate?.OptionId, stock, quantity) is { } azoFare)
            return new Quote(azoFare.UnitNet, UnitPrice(inv, tier, conn, azoFare.UnitNet) - azoFare.UnitNet, [], 1, stock, azoFare.Summary, azoFare.Date);

        // Sports Events 365 (26 Nov 2026): a live ticket category (sealed at booking time after the live re-check), price per ticket.
        if (services.GetRequiredService<Sports365Service>().Fare(rate?.OptionId, stock, quantity) is { } sportsFare)
            return new Quote(sportsFare.UnitNet, UnitPrice(inv, tier, conn, sportsFare.UnitNet) - sportsFare.UnitNet, [], 1, stock, sportsFare.Summary, sportsFare.Date);

        // Supplier API: the live fare (sealed when the flight was chosen, re-checked before booking) is the seller's own cost per seat.
        if (services.GetRequiredService<SupplierApiService>().Fare(rate?.OptionId, stock, quantity) is { } apiFare)
            return new Quote(apiFare.UnitNet, UnitPrice(inv, tier, conn, apiFare.UnitNet) - apiFare.UnitNet, [], 1, stock, apiFare.Summary, apiFare.Date);

        // Event: the show and the seats / standing tickets set the price (section price, early-bird and group offers); seats are held per show.
        if (Events.Parse(stock.EventJson) is { } ev)
        {
            var show = Events.FindShow(ev, rate?.Event?.ShowId, travelDate)
                ?? throw new AppException(travelDate == null ? "Choose a show." : $"No show on {travelDate:dd MMM yyyy}. Choose one of the shows.");
            if (show.Closed || show.Start <= DateTime.UtcNow) throw new AppException("This show is not on sale any more.");
            var taken = await EventTakenAsync(stock.Id, show.Id);
            var picked = (rate?.Event?.Seats?.Count ?? 0) + (rate?.Event?.Standing?.Values.Where(v => v > 0).Sum() ?? 0);
            if (picked == 0)
            {
                if (booking) throw new AppException("Choose your seats or tickets.");
                int Free(EventSection s) => s.Kind == "Standing" ? taken.StandingLeft.GetValueOrDefault(s.Id) : Events.Sellable(s) - taken.Taken.Count(t => t.StartsWith(s.Id + "-"));
                var cheapest = ev.Sections.Where(s => Free(s) >= Math.Min(quantity, 1)).Select(s => Events.TicketPrice(ev, show, s, quantity)).DefaultIfEmpty(-1).Min();
                if (cheapest < 0) throw new AppException("This show is sold out.");
                var ec = Cost(cheapest);
                return new Quote(ec, UnitPrice(inv, tier, conn, ec) - ec, [], 1, stock, null, show.Start.Date, show.Id);
            }
            var (tickets, eventSummary) = Events.Check(ev, show, rate!.Event!, quantity, taken);
            decimal eNet = 0, eGross = 0;
            foreach (var t in tickets) { var c = Cost(t.Price); eNet += c; eGross += UnitPrice(inv, tier, conn, c); }
            var unitNetE = Math.Round(eNet / quantity, 2);
            return new Quote(unitNetE, Math.Round(eGross / quantity, 2) - unitNetE, [], 1, stock, eventSummary, show.Start.Date, show.Id);
        }

        // Cruise: the sail date and the cabins (category, adults, children) set the price; cabins are held per sail date.
        // Fares follow the buyer's level; port charges and gratuities are per guest at cost. The cruise lives on the original listing.
        if (Cruises.Parse(stock.CruiseJson) is { } cruise)
        {
            var sailing = Cruises.FindSailing(cruise, rate?.Cruise?.SailingId, travelDate)
                ?? throw new AppException(travelDate == null ? "Choose a sail date." : $"No sailing on {travelDate:dd MMM yyyy}. Choose one of the sail dates.");
            if (sailing.Closed || sailing.Date.Date < AgencyTime.EarliestToday) throw new AppException($"The {sailing.Date:dd MMM yyyy} sailing is not on sale.");
            var held = await CruiseHeldAsync(stock.Id, sailing.Date);
            var left = sailing.Fares.ToDictionary(f => f.CabinId, f => Math.Max(0, f.Cabins - held.GetValueOrDefault((sailing.Date.Date, f.CabinId))));
            var charges = Cruises.ChargesPerGuest(cruise);
            if (rate?.Cruise?.Rooms is not { Count: > 0 })
            {
                if (booking) throw new AppException("Choose your cabin(s).");
                var cheapest = sailing.Fares.Where(f => left.GetValueOrDefault(f.CabinId) >= quantity).OrderBy(f => f.PerPerson).FirstOrDefault()
                    ?? throw new AppException($"Sold out on {sailing.Date:dd MMM yyyy}.");
                var fc = Cost(Cruises.CabinFare(cheapest, 2, 0));
                return new Quote(fc + charges * 2, UnitPrice(inv, tier, conn, fc) - fc, [], 1, stock, null, sailing.Date.Date);
            }
            var (rooms, cruiseSummary) = Cruises.Check(cruise, sailing, rate.Cruise, quantity, left);
            decimal cNet = 0, cGross = 0;
            foreach (var r in rooms) { var c = Cost(r.Fare); cNet += c + charges * r.Guests; cGross += UnitPrice(inv, tier, conn, c) + charges * r.Guests; }
            var unitNetC = Math.Round(cNet / quantity, 2);
            return new Quote(unitNetC, Math.Round(cGross / quantity, 2) - unitNetC, [], 1, stock, cruiseSummary, sailing.Date.Date);
        }

        // Bus seat map: the chosen seats set the price (by seat type); seats are held per travel date. The map lives on the original listing.
        if (Buses.Parse(stock.BusJson) is { } bus)
        {
            var day = (stock.UseRateCalendar ? travelDate : travelDate ?? stock.StartDate)?.Date;
            if (day == null) throw new AppException("Pick a travel date.");
            if (day < AgencyTime.EarliestToday) throw new AppException("The travel date is in the past.");
            List<InventoryRate> busRates = [];
            if (stock.UseRateCalendar)
            {
                var r = await db.InventoryRates.FirstOrDefaultAsync(x => x.InventoryId == stock.Id && x.Date == day);
                if (r == null || r.IsClosed) throw new AppException($"No bus on {day:dd MMM yyyy}.");
                if (r.AvailableQuantity < quantity) throw new AppException($"Only {r.AvailableQuantity} seat(s) left on {day:dd MMM yyyy}.");
                busRates = [r];
            }
            else if (stock.AvailableQuantity < quantity) throw new AppException($"Only {stock.AvailableQuantity} seat(s) left.");
            var listing = stock.UseRateCalendar ? busRates[0].NetPrice : stock.NetPrice;
            if (rate?.Bus == null)
            {
                if (booking) throw new AppException("Choose your seats on the seat map.");
                var from = Cost(Buses.FromPrice(bus, listing));
                return new Quote(from, UnitPrice(inv, tier, conn, from) - from, busRates, 1, stock);
            }
            var taken = await TakenSeatsAsync(stock.Id, day.Value);
            var (seats, busSummary) = Buses.Check(bus, rate.Bus, quantity, taken.Taken, booking);
            decimal net = 0, gross = 0;
            foreach (var seat in seats) { var c = Cost(Buses.SeatPrice(bus, seat, listing)); net += c; gross += UnitPrice(inv, tier, conn, c); }
            var unitNetB = Math.Round(net / quantity, 2);
            return new Quote(unitNetB, Math.Round(gross / quantity, 2) - unitNetB, busRates, 1, stock, busSummary);
        }

        // Visa: per applicant (adult / child) embassy + service fee, plus express. The product lives on the original listing.
        if (Visas.Parse(stock.VisaJson) is { } visa)
        {
            if (stock.AvailableQuantity < quantity && !stock.UseRateCalendar) throw new AppException($"Only {stock.AvailableQuantity} application(s) available.");
            var (vPeople, vSummary) = Visas.Price(visa, rate?.Visa, quantity, booking);
            decimal vNet = 0, vGross = 0;
            foreach (var p in vPeople) { var c = Cost(p); vNet += c; vGross += UnitPrice(inv, tier, conn, c); }
            var unitNetV = Math.Round(vNet / quantity, 2);
            return new Quote(unitNetV, Math.Round(vGross / quantity, 2) - unitNetV, [], 1, stock, vSummary);
        }

        var agreedDeal = rate?.OptionId is { } oid && (oid.StartsWith("preq:") || oid.StartsWith("treq:"));
        // MICE: a minimum group of delegates (not on a deal agreed through a product request).
        if (booking && !agreedDeal && CharterMice.MinGroup(stock) is > 0 and var minGroup && quantity < minGroup)
            throw new AppException($"This MICE package is for a group of at least {minGroup} delegates.");

        // Charter (25 Nov 2026): rate per trip / hour / day × hours or days + extras, per aircraft / boat / vehicle; guests up to its capacity.
        if (!agreedDeal && CharterMice.Terms(stock) is { } charter)
        {
            var day = (stock.UseRateCalendar ? travelDate : travelDate ?? stock.StartDate)?.Date;
            if (day == null) throw new AppException("Pick a date.");
            if (day < AgencyTime.EarliestToday) throw new AppException("The date is in the past.");
            if (!stock.UseRateCalendar && (stock.StartDate?.Date > day || stock.EndDate?.Date < day)) throw new AppException($"Not available on {day:dd MMM yyyy}.");
            List<InventoryRate> chRates = [];
            decimal chRate;
            if (stock.UseRateCalendar)
            {
                var r = await db.InventoryRates.FirstOrDefaultAsync(x => x.InventoryId == stock.Id && x.Date == day);
                if (r == null || r.IsClosed) throw new AppException($"Not available on {day:dd MMM yyyy}.");
                if (r.AvailableQuantity < quantity) throw new AppException($"Only {r.AvailableQuantity} available on {day:dd MMM yyyy}.");
                chRates = [r]; chRate = r.NetPrice;
            }
            else
            {
                // Without the rate calendar the stock is the fleet (aircraft / boats / vehicles): each date has all of them, less that date's bookings.
                var taken = await db.Bookings.Where(b => b.InventoryId == stock.Id && b.TravelDate != null && b.TravelDate.Value.Date == day.Value
                        && (b.Status == BookingStatus.Pending || b.Status == BookingStatus.Confirmed)).SumAsync(b => (int?)b.Quantity) ?? 0;
                var left = Math.Max(0, stock.TotalQuantity - taken);
                if (left < quantity) throw new AppException(left == 0 ? $"Fully booked on {day:dd MMM yyyy}." : $"Only {left} available on {day:dd MMM yyyy}.");
                chRate = stock.NetPrice;
            }
            var (per, chSummary) = CharterMice.Price(charter, chRate, rate?.Charter, quantity, booking);
            var chNet = Cost(per);
            var chUnit = Math.Round(chNet, 2);
            return new Quote(chUnit, Math.Round(UnitPrice(inv, tier, conn, chNet), 2) - chUnit, chRates, 1, stock, chSummary, day);
        }

        // Tours (sightseeing / activities): a time slot with its own places, and ticket types priced on their own (per person, plus add-ons).
        if (Packages.Parse(stock.PackageJson) is { } tour && Packages.IsTour(tour))
        {
            var day = (stock.UseRateCalendar ? travelDate : travelDate ?? stock.StartDate)?.Date;
            if (day == null) throw new AppException("Pick a date.");
            if (day < AgencyTime.EarliestToday) throw new AppException("The date is in the past.");
            if (!stock.UseRateCalendar && (stock.StartDate?.Date > day || stock.EndDate?.Date < day)) throw new AppException($"Not available on {day:dd MMM yyyy}.");
            List<InventoryRate> tourRates = [];
            if (stock.UseRateCalendar)
            {
                var r = await db.InventoryRates.FirstOrDefaultAsync(x => x.InventoryId == stock.Id && x.Date == day);
                if (r == null || r.IsClosed) throw new AppException($"Not available on {day:dd MMM yyyy}.");
                if (r.AvailableQuantity < quantity) throw new AppException($"Only {r.AvailableQuantity} place(s) left on {day:dd MMM yyyy}.");
                tourRates = [r];
            }
            else if (stock.AvailableQuantity < quantity) throw new AppException($"Only {stock.AvailableQuantity} place(s) left.");
            var listing = stock.UseRateCalendar ? tourRates[0].NetPrice : stock.NetPrice;
            var pick = rate?.Tour;
            var parts = new List<string>();
            var slots = tour.Slots ?? [];
            if (slots.Count > 0)
            {
                var slot = slots.FirstOrDefault(x => x.Id == pick?.SlotId);
                if (slot == null && (booking || pick?.SlotId != null)) throw new AppException("Choose a time.");
                if (slot != null)
                {
                    var left = (await TourSlotsAsync(stock.Id, day.Value)).First(x => x.Id == slot.Id).Left;
                    if (left < quantity) throw new AppException(left == 0 ? $"The {slot.Time} tour is full. Please choose another time." : $"Only {left} place(s) left at {slot.Time}.");
                    parts.Add($"{slot.Time}{(slot.Label != null ? $" ({slot.Label})" : "")}");
                }
            }
            // People and their ticket prices (seller's net); without ticket types everyone pays the listing price.
            var people = new List<decimal>();
            var tickets = tour.Tickets ?? [];
            if (tickets.Count > 0)
            {
                var counts = (pick?.Tickets ?? []).Where(x => x.Value > 0).ToList();
                if (counts.Count == 0)
                {
                    if (booking) throw new AppException("Choose the tickets (adult, child...).");
                    people.AddRange(Enumerable.Repeat(tickets[0].Price, quantity));
                }
                else
                {
                    foreach (var (id, n) in counts)
                    {
                        var t = tickets.FirstOrDefault(x => x.Id == id) ?? throw new AppException("A ticket type you chose is no longer offered.");
                        if (n > 100) throw new AppException("Check the number of tickets.");
                        people.AddRange(Enumerable.Repeat(t.Price, n));
                        parts.Add($"{n} × {t.Name}");
                    }
                    if (people.Count != quantity) throw new AppException($"{people.Count} ticket(s) for {quantity} traveller(s): they must match.");
                }
            }
            else people.AddRange(Enumerable.Repeat(listing, quantity));
            var (tourAddon, tourAddonSummary) = Packages.Addons(tour, rate?.Extras);
            if (tourAddonSummary != null) parts.Add(tourAddonSummary);
            decimal tNet = 0, tGross = 0;
            foreach (var p in people) { var c = Cost(p + tourAddon); tNet += c; tGross += UnitPrice(inv, tier, conn, c); }
            var unitNetT = Math.Round(tNet / quantity, 2);
            return new Quote(unitNetT, Math.Round(tGross / quantity, 2) - unitNetT, tourRates, 1, stock, parts.Count > 0 ? string.Join(" · ", parts) : null);
        }

        // Transfer request: the price the supplier quoted (or the first-to-accept price), as the seller's own price for this buyer.
        if (await TransferRequestService.AcceptedQuoteAsync(db, rate?.OptionId, stock.Id, null) is { } agreed)
            return new Quote(agreed.Price, 0, [], 1, stock, agreed.Summary);
        // Product request: the won offer's price (per unit), as the seller's own price for this buyer.
        if (await ProductRequestService.AgreedAsync(db, rate?.OptionId, stock.Id, null) is { } deal)
        {
            if (stock.AvailableQuantity < quantity) throw new AppException($"Only {stock.AvailableQuantity} {inv.Unit}(s) available.");
            return new Quote(deal.UnitPrice, 0, [], 1, stock, deal.Summary);
        }

        // Rate card (cars): the chosen service and extras set the price, per vehicle. The card lives on the original listing.
        var card = stock.UseRateCalendar ? null : RateCards.Parse(stock.RateCardJson);
        // Price by km: the distance always comes from the server (place list or Google Maps), never from the buyer.
        if ((card?.Km != null || card?.Vehicles?.Any(v => v.Km != null) == true) && rate is { OptionId: RateCards.KmOption, Trip: { } kt })
        {
            var d = await services.GetRequiredService<TransferDistance>().KmAsync(kt.From, kt.To);
            rate = rate with { Trip = kt with { Km = d?.Km } };
        }
        if (card != null)
        {
            if (stock.AvailableQuantity < quantity) throw new AppException($"Only {stock.AvailableQuantity} {inv.Unit}(s) available.");
            var (vcard, vseats, vbags, vname) = RateCards.ForVehicle(card, rate?.VehicleId, IntAttr(stock, "seats"), IntAttr(stock, "bags"));
            var (rootBase, summary) = RateCards.Price(vcard, rate, quantity, vseats, vbags, booking);
            if (vname != null) summary = $"{vname} · {summary}";
            var cost = Cost(rootBase);
            var unit = UnitPrice(inv, tier, conn, cost);
            return new Quote(cost, unit - cost, [], 1, stock, summary);
        }

        // Holiday prices by occupancy: each traveller at the price of their type (twin, single, triple, child with / without bed),
        // infants charged but not taking a place; add-ons per traveller (not infants). Prices at the viewer's level.
        if (!stock.UseRateCalendar && Packages.Parse(stock.PackageJson) is { Fares: { } fares } occPkg && rate?.Package is { } occ)
        {
            if (new[] { occ.Twin, occ.Single, occ.Triple, occ.ChildBed, occ.ChildNoBed, occ.Infant }.Any(x => x is < 0 or > 200)) throw new AppException("Check the number of travellers.");
            if (occ.Twin % 2 != 0) throw new AppException("Twin / double share is for 2 adults per room: enter an even number, or book one as single.");
            if (occ.Triple % 3 != 0) throw new AppException("Triple share is for 3 adults per room: enter 3, 6, 9...");
            if (occ.Single > 0 && fares.SingleSupplement == null) throw new AppException("This package has no single room price.");
            if (occ.Triple > 0 && fares.Triple == null) throw new AppException("This package has no triple share price.");
            if (occ.ChildBed > 0 && fares.ChildWithBed == null) throw new AppException("This package has no child-with-bed price.");
            if (occ.ChildNoBed > 0 && fares.ChildNoBed == null) throw new AppException("This package has no child-without-bed price.");
            if (occ.Infant > 0 && fares.Infant == null) throw new AppException("This package has no infant price.");
            var seats = occ.Twin + occ.Single + occ.Triple + occ.ChildBed + occ.ChildNoBed;
            if (seats == 0) throw new AppException("Add at least one adult.");
            if (occ.Twin + occ.Single + occ.Triple == 0) throw new AppException("Children travel with at least one adult.");
            if (seats != quantity) throw new AppException($"{seats} traveller(s) by room type for {quantity} place(s): they must match.");
            if (stock.AvailableQuantity < quantity) throw new AppException($"Only {stock.AvailableQuantity} {inv.Unit}(s) available.");
            var (occAddon, occAddonSummary) = Packages.Addons(occPkg, rate.Extras);
            // Package choices (hotel category, flights, transport, meals): spread over the persons who take a place; infants their own part.
            var (chPersons, chInfants, chSummary) = Packages.Choices(occPkg, rate.Choices, occ.Twin + occ.Single + occ.Triple, occ.ChildBed, occ.ChildNoBed, occ.Infant);
            var chEach = Math.Round(chPersons / seats, 2);
            decimal oNet = 0, oGross = 0;
            void People(int n, decimal price) { for (var k = 0; k < n; k++) { var c = Cost(price + occAddon + chEach); oNet += c; oGross += UnitPrice(inv, tier, conn, c); } }
            People(occ.Twin, fares.Twin); People(occ.Single, fares.Twin + (fares.SingleSupplement ?? 0)); People(occ.Triple, fares.Triple ?? 0);
            People(occ.ChildBed, fares.ChildWithBed ?? 0); People(occ.ChildNoBed, fares.ChildNoBed ?? 0);
            for (var k = 0; k < occ.Infant; k++) { var c = Cost((fares.Infant ?? 0) + (occ.Infant > 0 ? Math.Round(chInfants / occ.Infant, 2) : 0)); oNet += c; oGross += UnitPrice(inv, tier, conn, c); }
            if (oNet < 0) throw new AppException("Check the package choice prices.");
            var parts = new List<string>();
            void Part(int n, string what) { if (n > 0) parts.Add($"{n} {what}"); }
            Part(occ.Twin, "adult(s) twin share"); Part(occ.Single, "adult(s) single room"); Part(occ.Triple, "adult(s) triple share");
            Part(occ.ChildBed, "child(ren) with bed"); Part(occ.ChildNoBed, "child(ren) without bed"); Part(occ.Infant, "infant(s)");
            if (chSummary != null) parts.Add(chSummary);
            if (occAddonSummary != null) parts.Add(occAddonSummary);
            if (fares.Gst) parts.Add("GST as applicable"); if (fares.Tcs) parts.Add("TCS as applicable");
            var unitNetO = Math.Round(oNet / quantity, 2);
            return new Quote(unitNetO, Math.Round(oGross / quantity, 2) - unitNetO, [], 1, stock, string.Join(" · ", parts));
        }

        // Package add-ons (per person): added to the unit cost; the summary goes on the booking.
        var (addonNet, addonSummary) = Packages.Addons(Packages.Parse(stock.PackageJson), rate?.Extras);
        // Package choices on a holiday priced per person (no occupancy fares): the difference per person joins the add-ons.
        if (Packages.Parse(stock.PackageJson) is { Options: not null } chPkg && rate?.Package == null && quantity > 0)
        {
            var (cp, _, cs) = Packages.Choices(chPkg, rate?.Choices, quantity, 0, 0, 0);
            addonNet += Math.Round(cp / quantity, 2);
            addonSummary = string.Join(" · ", new[] { cs, addonSummary }.Where(x => x != null));
            if (!stock.UseRateCalendar && stock.NetPrice + addonNet < 0) throw new AppException("Check the package choice prices.");
        }
        // Hotel rooms by occupancy: each room's difference from the double rate (single, extra adults, children), averaged per room and night.
        decimal roomDelta = 0;
        if (Hotels.Parse(stock.HotelJson) is { } hotelRooms && rate?.Hotel is { Rooms.Count: > 0 } hp)
        {
            if (hp.Rooms.Count != quantity) throw new AppException($"{hp.Rooms.Count} room(s) chosen for {quantity} room(s): they must match.");
            roomDelta = Math.Round(hp.Rooms.Sum(r => Hotels.Delta(hotelRooms, r, stock.NetPrice)) / quantity, 2);
            addonSummary = string.Join(" · ", new[] { Hotels.Summary(hp), addonSummary }.Where(x => x != null));
            if (!stock.UseRateCalendar && stock.NetPrice + roomDelta < 0) throw new AppException("Check the room prices.");
        }
        if (!stock.UseRateCalendar)
        {
            if (stock.AvailableQuantity < quantity) throw new AppException($"Only {stock.AvailableQuantity} {inv.Unit}(s) available.");
            if (roomDelta != 0 || rate?.Hotel != null)
            {
                var oc = Cost(stock.NetPrice + roomDelta);
                var ou = UnitPrice(inv, tier, conn, oc);
                return new Quote(oc * nights, (ou - oc) * nights, [], nights, stock, addonSummary);
            }
            // Flights with fare buckets: priced seat by seat from the cheapest open bucket (a booking may span two buckets).
            var fb = FareBuckets.Parse(stock.FareBucketsJson);
            var fbSold = Math.Max(0, stock.TotalQuantity - stock.AvailableQuantity);
            var cost = Cost(fb != null ? FareBuckets.Average(fb, fbSold, quantity) : stock.NetPrice);
            var unit = UnitPrice(inv, tier, conn, cost);
            if (fb != null && addonNet == 0) return new Quote(cost * nights, (unit - cost) * nights, [], nights, stock, FareBuckets.Summary(fb, fbSold, quantity));
            if (addonNet != 0)
            {
                // Add-ons once per person (not per night): priced at the viewer's level on top of the base.
                var withAddons = Cost(stock.NetPrice + addonNet);
                var extraUnit = UnitPrice(inv, tier, conn, withAddons) - unit;
                return new Quote(cost * nights + (withAddons - cost), (unit - cost) * nights + (extraUnit - (withAddons - cost)), [], nights, stock, addonSummary);
            }
            return new Quote(cost * nights, (unit - cost) * nights, [], nights, stock);
        }

        if (travelDate == null) throw new AppException("Pick a travel date.");
        var dates = StayDates(travelDate.Value, nights);
        if (dates[0] < DateTime.UtcNow.Date) throw new AppException("Travel date is in the past.");

        var rates = await db.InventoryRates.Where(r => r.InventoryId == stock.Id && dates.Contains(r.Date)).ToListAsync();
        foreach (var d in dates)
        {
            var r = rates.FirstOrDefault(x => x.Date == d);
            if (r == null || r.IsClosed) throw new AppException($"Not available on {d:dd MMM yyyy}.");
            if (r.AvailableQuantity < quantity) throw new AppException($"Only {r.AvailableQuantity} {inv.Unit}(s) left on {d:dd MMM yyyy}.");
        }
        // Fare buckets on a calendar flight (25 Nov 2026): the date's fare + the open bucket's step, seat by seat across buckets on that date.
        if (FareBuckets.Parse(stock.FareBucketsJson) is { } cfb && rate?.Hotel == null && addonNet == 0)
        {
            var cNet = 0m; var cPrice = 0m; string? summary = null;
            foreach (var r in rates)
            {
                var sold = Math.Max(0, r.TotalQuantity - r.AvailableQuantity);
                var dfb = FareBuckets.ForDate(cfb, r);
                if (FareBuckets.Take(dfb, sold, quantity).Any(t => r.NetPrice + t.Bucket.Price <= 0))
                    throw new AppException($"The fare on {r.Date:dd MMM yyyy} is too low for one of the fare buckets. Ask the seller to check it.");
                var c = Cost(r.NetPrice + FareBuckets.Average(dfb, sold, quantity));
                cNet += c; cPrice += UnitPrice(inv, tier, conn, c);
                summary ??= FareBuckets.Summary(dfb, sold, quantity);
            }
            return new Quote(cNet, cPrice - cNet, rates, nights, stock, summary);
        }
        var unitNet = rates.Sum(r => Cost(r.NetPrice + roomDelta));
        var unitPrice = rates.Sum(r => UnitPrice(inv, tier, conn, Cost(r.NetPrice + roomDelta)));
        if (rate?.Hotel != null) return new Quote(unitNet, unitPrice - unitNet, rates, nights, stock, addonSummary);
        if (addonNet != 0)
        {
            var first = rates.OrderBy(r => r.Date).First().NetPrice;
            var addCost = Cost(first + addonNet) - Cost(first);
            var addPrice = UnitPrice(inv, tier, conn, Cost(first + addonNet)) - UnitPrice(inv, tier, conn, Cost(first));
            return new Quote(unitNet + addCost, unitPrice + addPrice - unitNet - addCost, rates, nights, stock, addonSummary);
        }
        return new Quote(unitNet, unitPrice - unitNet, rates, nights, stock);
    }

    /// <summary>Per-date prices for a viewer on a calendar listing (the root's dates for resale listings).</summary>
    public async Task<List<MarketRateDto>> RatesForViewerAsync(Inventory inv, string access, Connection? c, DateTime from, DateTime to)
    {
        Chain? chain = null;
        var stock = inv;
        if (inv.IsResale)
        {
            chain = await LoadChainAsync(inv);
            if (chain == null) return [];
            stock = chain.Root;
        }
        var rates = await db.InventoryRates.Where(r => r.InventoryId == stock.Id && !r.IsClosed && r.Date >= from && r.Date <= to)
            .OrderBy(r => r.Date).ToListAsync();
        var open = await services.GetRequiredService<ListingExpiryService>().OpenFilterAsync(stock); // dates past the stop-sale time are not offered
        rates = rates.Where(r => open(r.Date)).ToList();
        var fb = FareBuckets.Parse(stock.FareBucketsJson); // calendar flight with buckets: the date's fare + the open bucket's step
        decimal Net(InventoryRate r) => r.NetPrice + (fb != null ? FareBuckets.Next(FareBuckets.ForDate(fb, r), Math.Max(0, r.TotalQuantity - r.AvailableQuantity)) : 0);
        return rates.Select(r => new MarketRateDto(r.Date, PriceFor(inv, access, c, chain?.LeafBase(Net(r)) ?? Net(r)), r.AvailableQuantity)).ToList();
    }

    // ---------------- Booking ----------------

    /// <summary>
    /// Creates a booking. For a resale listing this also creates, automatically, each reseller's purchase
    /// from their supplier, all the way up to the original listing (which holds the stock).
    /// </summary>
    /// <summary>A date the buyer chose: not in the past, and inside the listing's dates (date-wise rates check their own dates). Also used by API quotes.</summary>
    /// <summary>The details card of a "booking confirmed" email (27 Nov 2026).</summary>
    public static List<EmailFact> BookingFacts(Booking b, Inventory inv, string? supplier)
    {
        var f = new List<EmailFact> { new("Booking", b.Reference), new("Product", inv.Title) };
        if (b.TravelDate is { } t) f.Add(new(inv.Category == InventoryCategory.Hotel ? "Check-in" : "Travel date", t.ToString("ddd, dd MMM yyyy") + (b.TimeSlot is { Length: > 0 and < 12 } ts && ts.Contains(':') ? $", {ts}" : "")));
        f.Add(new("Quantity", $"{b.Quantity} {inv.Unit}{(b.Quantity == 1 ? "" : "s")}"));
        if (!string.IsNullOrWhiteSpace(b.CustomerName)) f.Add(new("Customer", b.CustomerName!));
        if (!string.IsNullOrWhiteSpace(b.SupplierReference)) f.Add(new("PNR / confirmation no.", b.SupplierReference!));
        if (!string.IsNullOrWhiteSpace(supplier)) f.Add(new("Supplier", supplier!));
        f.Add(new("Total", $"{b.Currency} {b.TotalAmount:N2}"));
        return f;
    }

    public static void CheckChosenDate(Inventory inv, DateTime? chosen)
    {
        if (chosen is not { } c) return;
        var day = c.Date;
        if (day < DateTime.UtcNow.Date.AddDays(-1)) throw new AppException("The travel date is in the past. Choose a future date.");
        if (!inv.UseRateCalendar && !inv.IsResale && inv.StartDate is { } from && inv.EndDate is { } to && from.Date <= to.Date && (day < from.Date || day > to.Date))
            throw new AppException($"Choose a date between {from:dd MMM yyyy} and {to:dd MMM yyyy}.");
    }

    public async Task<Booking> CreateBookingAsync(int buyerId, CreateBookingRequest req)
    {
        if (req.Quantity < 1) throw new AppException("Quantity must be at least 1.");
        await using var tx = await db.Database.BeginTransactionAsync();
        var booking = await CreateLegAsync(buyerId, req, isChainLeg: false, depth: 0);
        await db.SaveChangesAsync();
        if (req.GiftCardId is { } giftCard)
        {
            if (booking.Source != BookingSource.Network) throw new AppException("Coupons and vouchers pay bookings with other agencies.");
            await services.GetRequiredService<GiftCardService>().ApplyToBookingAsync(buyerId, booking, giftCard);
            await db.SaveChangesAsync();
        }
        await tx.CommitAsync();
        // Customer look-up: the agency's customer list remembers who this booking was for.
        try { await services.GetRequiredService<CustomerService>().RememberAsync(buyerId, req.CustomerName, req.CustomerPhone, req.CustomerEmail, booking.TravellersJson); }
        catch (Exception e) when (e is not OperationCanceledException) { /* never block a booking */ }
        return booking;
    }

    private async Task<Booking> CreateLegAsync(int buyerId, CreateBookingRequest req, bool isChainLeg, int depth)
    {
        if (depth > MaxChainDepth) throw new AppException("This resale chain is too long.");

        var inv = await db.Inventories.Include(i => i.SelectedAgents).Include(i => i.Seller).Include(i => i.Rates)
            .FirstOrDefaultAsync(i => i.Id == req.InventoryId)
            ?? throw new AppException("Inventory not found.", 404);

        if (inv.Status != InventoryStatus.Active && !(isChainLeg && inv.Status == InventoryStatus.SoldOut) && inv.SupplierConnectionId == null)
            throw new AppException("This inventory is not available for booking.");
        if (!inv.UseRateCalendar && !inv.IsResale && inv.EndDate.HasValue && inv.EndDate.Value.Date < DateTime.UtcNow.Date)
            throw new AppException("This inventory has expired.");

        Connection? conn = null;
        var inHouse = inv.SellerId == buyerId;
        var method = BookingPaymentMethod.InHouse;
        if (!inHouse)
        {
            if (isChainLeg)
            {
                // A reseller buying from their supplier: always on credit through their handshake.
                conn = await db.Connections.FirstOrDefaultAsync(c => c.BuyerId == buyerId && c.SellerId == inv.SellerId && c.Status == ConnectionStatus.Accepted)
                       ?? throw new AppException("The reseller no longer has a handshake with their supplier.");
                method = BookingPaymentMethod.Credit;
            }
            else
            {
                // A supplier's quote on the buyer's transfer request opens that car to the buyer.
                // A supplier-API fare: handshake buyers, or every agent when the seller opened the connection.
                if (!(inv.IssuedForId == buyerId && req.Rate?.OptionId == IssuedBookingService.Option)
                    && !await CanSeeAsync(buyerId, inv.Id) && await TransferRequestService.AcceptedQuoteAsync(db, req.Rate?.OptionId, inv.Id, buyerId) == null
                    && await ProductRequestService.AgreedAsync(db, req.Rate?.OptionId, inv.Id, buyerId) == null
                    && !await services.GetRequiredService<SupplierApiService>().CanBookAsync(req.Rate?.OptionId, inv, buyerId)
                    && !await services.GetRequiredService<AirportService>().CanBookAsync(req.Rate?.OptionId, inv, buyerId)
                    && !await services.GetRequiredService<AirportzoService>().CanBookAsync(req.Rate?.OptionId, inv, buyerId)
                    && !await services.GetRequiredService<Sports365Service>().CanBookAsync(req.Rate?.OptionId, inv, buyerId))
                    throw new AppException("You do not have access to this inventory.", 403);
                conn = await db.Connections.FirstOrDefaultAsync(c => c.BuyerId == buyerId && c.SellerId == inv.SellerId);
                if (conn?.Status == ConnectionStatus.Blocked) throw new AppException("This seller is not accepting bookings from you.", 403);
                var connected = conn?.Status == ConnectionStatus.Accepted;
                method = connected && !req.PayDirect ? BookingPaymentMethod.Credit : BookingPaymentMethod.Direct;
                if (!connected) conn = null;
            }
        }

        // Transfer limits (2 Dec 2026): a trip in another country or over the block distance is refused (warnings were shown in search).
        if (!isChainLeg && inv.Category == InventoryCategory.Car && req.Rate?.Trip is { From: { Length: > 0 } tf, To: { Length: > 0 } tt } trip)
        {
            var vtype = (RateCards.Parse((inv.SourceInventory ?? inv).RateCardJson)?.Vehicles?.FirstOrDefault(v => v.Id == req.Rate.VehicleId)?.Name) ?? FlightService.Attr(inv, "vehicleType");
            var lim = await services.GetRequiredService<TransferLimitService>().CheckAsync(tf, tt, trip.Km, vtype);
            if (lim.Blocked) throw new AppException(lim.Reasons.First());
        }
        // A date the buyer chose: not in the past, and inside the listing's dates (date-wise rates check their own dates).
        if (!isChainLeg) CheckChosenDate(inv, req.TravelDate ?? req.Rate?.Trip?.PickupAt.Date);
        // Stop sale before travel (admin default per product / the seller's own cut-off; date-wise listings close each date on its own).
        if (!isChainLeg) await services.GetRequiredService<ListingExpiryService>().CheckAsync(inv, req.TravelDate ?? req.Rate?.Trip?.PickupAt.Date ?? (inv.Category == InventoryCategory.Airline && !inv.UseRateCalendar && !inv.IsResale ? inv.StartDate : null));

        var tier = TierFor(conn, inHouse);
        var quote = await QuoteAsync(inv, tier, conn, req.TravelDate ?? req.Rate?.Trip?.PickupAt.Date ?? (inv.IsResale ? null : inv.StartDate) ?? inv.StartDate, req.Nights, req.Quantity, req.Rate, booking: true);

        // Bus: one traveller per seat, in seat order; ladies seats only for women.
        if (req.Rate?.Bus is { } pick && Buses.Parse(quote.StockListing.BusJson) is { } busMap)
        {
            var people = req.Travellers ?? [];
            if (people.Count != pick.Seats.Count || people.Any(t => string.IsNullOrWhiteSpace(t.Name))) throw new AppException("Enter a traveller (name, age, gender) for each seat.");
            for (var k = 0; k < pick.Seats.Count; k++)
            {
                var seat = busMap.Seats.First(s => s.Id == pick.Seats[k].Trim().ToUpperInvariant());
                if (seat.Ladies && !string.Equals(people[k].Gender, "Female", StringComparison.OrdinalIgnoreCase))
                    throw new AppException($"Seat {seat.Id} is a ladies seat: the traveller must be female.");
            }
        }

        // Cruise: one traveller (name) per guest.
        if (req.Rate?.Cruise?.Rooms is { Count: > 0 } cruiseRooms && quote.StockListing.CruiseJson != null)
        {
            var guests = cruiseRooms.Sum(r => r.Adults + r.Children);
            var named = (req.Travellers ?? []).Count(t => !string.IsNullOrWhiteSpace(t.Name));
            if (named != guests) throw new AppException($"Enter the name of each guest ({guests} guest(s) in {cruiseRooms.Count} cabin(s)).");
        }

        // Online listing, buyer without credit: pay the seller's own gateway now (confirmed once paid),
        // or, if the seller only has a payment link, the booking goes live at once and the buyer pays on that link.
        var payOnline = false; string? sellerLink = null;
        if (!inHouse && !isChainLeg && method == BookingPaymentMethod.Direct && inv.BookingMode == BookingMode.Online && PlatformSellers.Is(inv.Seller))
            payOnline = true; // MP4's own Airssist / Sports Events 365 account: paid online first through MP4's gateway, then sent to the supplier
        else if (!inHouse && !isChainLeg && method == BookingPaymentMethod.Direct && inv.BookingMode == BookingMode.Online)
        {
            var gatewaysOn = await db.SiteSettings.Where(s => s.Key == "payments.sellerGateways").Select(s => s.Value).FirstOrDefaultAsync() != "false";
            if (gatewaysOn && await db.SellerGateways.AnyAsync(g => g.UserId == inv.SellerId && g.Status == SellerGatewayStatus.Active)) payOnline = true;
            else if (!string.IsNullOrWhiteSpace(inv.Seller.PaymentLink)) sellerLink = inv.Seller.PaymentLink;
        }

        // Resale: the seller first buys the same thing from their own supplier (recursively up the chain).
        Booking? upstream = null;
        if (inv.IsResale)
        {
            try
            {
                upstream = await CreateLegAsync(inv.SellerId, req with
                {
                    InventoryId = inv.SourceInventoryId!.Value,
                    PayDirect = false,
                    CustomerPhone = null, // the end customer's phone stays with the reseller
                    TravelDate = quote.Day ?? req.TravelDate ?? req.Rate?.Trip?.PickupAt.Date ?? quote.StockListing.StartDate
                }, isChainLeg: true, depth + 1);
            }
            catch (AppException ex) when (!isChainLeg)
            {
                await notify.NotifyAsync(inv.SellerId, "resale.failed", "Resale booking could not be placed",
                    $"A buyer tried to book {inv.Title}, but your purchase from your supplier failed: {ex.Message}", "/app/inventory");
                await db.SaveChangesAsync();
                throw new AppException($"This product is temporarily unavailable. Please contact {inv.Seller.AgencyName}.");
            }
        }

        var booking = new Booking
        {
            Reference = NewReference(),
            InventoryId = inv.Id,
            BuyerId = buyerId,
            SellerId = inv.SellerId,
            Quantity = req.Quantity,
            Nights = quote.Nights,
            UnitNet = quote.UnitNet,
            UnitMarkup = quote.UnitMarkup,
            TotalAmount = (quote.UnitNet + quote.UnitMarkup) * req.Quantity,
            Currency = inv.Currency,
            GstPercent = inv.GstPercent,
            TravelDate = quote.Day ?? req.TravelDate ?? req.Rate?.Trip?.PickupAt.Date ?? quote.StockListing.StartDate,
            TravellersJson = Json.Serialize(req.Travellers ?? new()),
            CustomerName = req.CustomerName,
            CustomerPhone = req.CustomerPhone,
            CustomerEmail = string.IsNullOrWhiteSpace(req.CustomerEmail) ? null : req.CustomerEmail.Trim().ToLowerInvariant(),
            Notes = req.Notes,
            // Connecting flights: every leg with the layovers, so the booking, alerts and voucher carry the whole journey (26 Nov 2026).
            ServiceDetails = inv.Category == InventoryCategory.Airline ? FlightMaster.WithJourney(quote.ServiceDetails, inv.AttributesJson) : quote.ServiceDetails,
            TimeSlot = quote.Slot ?? req.Rate?.Tour?.SlotId,
            Tickets = req.Rate?.Event is { } evPick && quote.StockListing.EventJson != null ? Events.Stored(evPick) : null,
            Seats = req.Rate?.Bus?.Seats is { Count: > 0 } busSeats ? string.Join(",", busSeats.Select(x => x.Trim().ToUpperInvariant())) : null,
            Cabins = req.Rate?.Cruise?.Rooms is { Count: > 0 } rooms && quote.StockListing.CruiseJson != null ? string.Join(",", rooms.Select(r => r.CabinId)) : null,
            Source = inHouse ? BookingSource.InHouse : BookingSource.Network,
            ConnectionId = method == BookingPaymentMethod.Credit ? conn?.Id : null,
            PaymentMethod = method,
            CustomerTier = tier,
            PaymentStatus = method == BookingPaymentMethod.Direct ? BookingPaymentStatus.Awaiting : BookingPaymentStatus.NotRequired,
            UpstreamBookingId = upstream?.Id,
            HoldsStock = !inv.IsResale && inv.SupplierConnectionId == null // API fares: the supplier holds the seats
                && !(inv.Category == InventoryCategory.Charter && !inv.UseRateCalendar), // charters: the fleet is counted per date
            PayOnline = payOnline,
            // Events hold the seats only for the event's hold time while the buyer pays.
            PayBy = payOnline ? DateTime.UtcNow.AddMinutes(Events.Parse(quote.StockListing.EventJson)?.HoldMinutes ?? PayOnlineMinutes) : null,
            PaymentLink = sellerLink,
        };
        // Platform fee: when the supplier chose to collect it from the buyer, it is a separate line in the total (never on in-house use).
        var issued = inv.IssuedForId != null; // manual booking: the seller typed the total; no fee line, no offers
        if (!inHouse && !issued && (await BuyerFeeAsync(inv, booking.TotalAmount, isChainLeg)) is > 0 and var buyerFee) { booking.BuyerFee = buyerFee; booking.TotalAmount += buyerFee; }
        // Offers & vouchers: one discount on the buyer's own booking (a code, else the best automatic offer); never in-house, on resale-chain legs or agreed request prices.
        AppliedPromo? promo = null;
        if (!inHouse && !isChainLeg && !issued && req.Rate?.OptionId?.StartsWith("preq:") != true && req.Rate?.OptionId?.StartsWith("treq:") != true)
            promo = await services.GetRequiredService<PromotionService>().BestAsync(buyerId, inv, booking.TotalAmount - booking.BuyerFee, req.PromoCode);
        if (promo != null)
        {
            booking.Discount = promo.Amount; booking.DiscountLabel = AuditInterceptor.Cut(promo.Label, 145); booking.PromotionId = promo.Promotion.Id;
            booking.DiscountByPlatform = promo.Promotion.CreatorId == null; booking.TotalAmount -= promo.Amount;
        }

        // Equal amount at buying time (2 Dec 2026): the platform ROE into the buyer's currency now, kept on the booking (information only).
        if (!inHouse)
            try
            {
                if (await services.GetRequiredService<RoeService>().BuyerRateAsync(buyerId, booking.Currency) is { } fx)
                { booking.BuyerFxCurrency = fx.Display; booking.BuyerFxRate = Math.Round(fx.Rate, 8); booking.BuyerFxAt = DateTime.UtcNow; }
            }
            catch (Exception) { /* a missing rate never stops a booking */ }

        // The buyer's account with this seller (3 Dec 2026): the top-up balance pays the whole booking at once (already paid, so an Online listing is
        // confirmed instantly); a Top-up-only account never uses credit; credit stops while a payment is overdue (unless the seller allows it).
        var fromAdvance = false;
        if (method == BookingPaymentMethod.Credit && !isChainLeg)
        {
            var accounts = services.GetRequiredService<AgencyAccountService>();
            if (conn!.PayMode != AccountPayMode.Credit && conn.AdvanceBalance >= booking.TotalAmount - 0.005m) fromAdvance = true;
            else
            {
                var held = conn.PayMode == AccountPayMode.Topup ? $"Not enough top-up balance (you have {inv.Currency} {conn.AdvanceBalance:N2})"
                    : booking.TotalAmount > conn.CreditLeft ? null : await accounts.HeldAsync(conn);
                if (held != null)
                {
                    method = BookingPaymentMethod.Direct;
                    booking.PaymentMethod = BookingPaymentMethod.Direct;
                    booking.PaymentStatus = BookingPaymentStatus.Awaiting;
                    booking.ConnectionId = null;
                    booking.OverCredit = true;
                    booking.HeldReason = AuditInterceptor.Cut(held, 200);
                }
            }
            if (fromAdvance)
            {
                method = BookingPaymentMethod.Direct;
                booking.PaymentMethod = BookingPaymentMethod.Direct;
                booking.ConnectionId = null;
                booking.AdvanceUsed = booking.TotalAmount;
                booking.PaidAmount = booking.TotalAmount;
                booking.PaymentStatus = BookingPaymentStatus.Paid;
                booking.PaidVia = PaymentMode.Offline;
                booking.PaidAt = DateTime.UtcNow;
                booking.PaymentReference = "Top-up balance";
            }
        }
        if (method == BookingPaymentMethod.Credit && booking.TotalAmount > conn!.CreditLeft)
        {
            // A resale-chain leg must stay on credit. A buyer's own booking becomes a request (even on an Online listing): paid separately,
            // the seller accepts it first; the handshake price stays (owner, 24 Nov 2026).
            if (isChainLeg)
                throw new AppException(
                    $"Insufficient credit with this seller. Available: {inv.Currency} {conn.CreditLeft:N2}, required: {inv.Currency} {booking.TotalAmount:N2}. Ask the seller to raise your limit or pay the outstanding amount.");
            method = BookingPaymentMethod.Direct;
            booking.PaymentMethod = BookingPaymentMethod.Direct;
            booking.PaymentStatus = BookingPaymentStatus.Awaiting;
            booking.ConnectionId = null;
            booking.OverCredit = true;
            booking.HeldReason ??= $"More than your credit left ({inv.Currency} {conn.CreditLeft:N2})";
        }

        // Seller only: the PNR(s) and buying cost of the seats taken (own stock, not a reseller's copy).
        if (!inv.IsResale && inv.SupplierConnectionId == null)
            (booking.SupplierPnr, booking.CostAmount) = SupplyOf(quote.StockListing, quote, req.Quantity);
        if (booking.HoldsStock) HoldStock(inv, quote.Rates, req.Quantity);
        db.Bookings.Add(booking);
        await db.SaveChangesAsync();
        if (promo != null) { services.GetRequiredService<PromotionService>().Record(booking, promo); await db.SaveChangesAsync(); }
        if (booking.HoldsStock) await AlertLowStockAsync(inv, quote.Rates);

        if (method == BookingPaymentMethod.Credit) AddLedger(conn!, booking, LedgerEntryType.BookingDebit, booking.TotalAmount, $"Booking {booking.Reference}");
        if (fromAdvance) services.GetRequiredService<AgencyAccountService>().AddAdvance(conn!, booking, LedgerEntryType.AdvanceUse, -booking.TotalAmount, $"Booking {booking.Reference}");

        // Confirm instantly: in-house bookings, or credit bookings on Online listings whose supplier side is already confirmed.
        var upstreamOk = upstream == null || upstream.Status == BookingStatus.Confirmed;
        if (upstreamOk && (inHouse || ((method == BookingPaymentMethod.Credit || fromAdvance) && inv.BookingMode == BookingMode.Online) || sellerLink != null))
        {
            booking.Status = BookingStatus.Confirmed;
            booking.ConfirmedAt = DateTime.UtcNow;
            if (upstream != null) CopyTicket(upstream, booking);
            if (!inHouse) await AssignInvoiceAsync(booking);
        }

        if (!inHouse && !issued) await NotifyNewBookingAsync(booking, inv, buyerId, method, isChainLeg);
        return booking;
    }

    /// <summary>The platform fee the buyer pays on top of this sale (0 when the supplier pays it). Chain legs only when every leg is charged.</summary>
    public async Task<decimal> BuyerFeeAsync(Inventory inv, decimal sale, bool isChainLeg = false)
    {
        var fees = services.GetRequiredService<PlatformFees>();
        var s = await fees.GetSettingsAsync();
        if (isChainLeg && !s.ChargeResaleChain) return 0;
        var seller = inv.Seller ?? await db.Users.AsNoTracking().FirstAsync(u => u.Id == inv.SellerId);
        return PlatformFees.BuyerFee(s, inv, seller, sale, inv.Currency);
    }

    private async Task NotifyNewBookingAsync(Booking booking, Inventory inv, int buyerId, BookingPaymentMethod method, bool isChainLeg)
    {
        var buyer = await db.Users.AsNoTracking().FirstAsync(u => u.Id == buyerId);
        var money = $"{inv.Currency} {booking.TotalAmount:N0}";
        if (isChainLeg)
        {
            await notify.NotifyAsync(inv.SellerId, booking.Status == BookingStatus.Confirmed ? "booking.created" : "booking.pending",
                booking.Status == BookingStatus.Confirmed ? "New booking received" : "Booking request: confirmation needed",
                $"{buyer.AgencyName} booked {booking.Quantity} × {inv.Title} ({booking.Reference}, {money}) on credit." +
                (booking.Status == BookingStatus.Confirmed ? "" : " Please confirm and issue the ticket."), "/app/sales", sms: booking.Status != BookingStatus.Confirmed);
            return;
        }
        if (booking.Status == BookingStatus.Confirmed)
        {
            await notify.NotifyAsync(inv.SellerId, "booking.created", "New booking received",
                $"{buyer.AgencyName} booked {booking.Quantity} × {inv.Title} ({booking.Reference}, {money}).", "/app/sales");
            await notify.NotifyAsync(buyerId, "booking.confirmed", "Booking confirmed",
                $"{booking.Reference}: {inv.Title} is confirmed.", $"/app/trips?booking={booking.Id}", facts: BookingFacts(booking, inv, inv.Seller?.AgencyName));
        }
        else if (method == BookingPaymentMethod.Direct)
        {
            await notify.NotifyAsync(inv.SellerId, "booking.request", "New booking request",
                $"{buyer.AgencyName} ({buyer.City}) requested {booking.Quantity} × {inv.Title} ({booking.Reference}, {money}). " +
                $"Contact them on {buyer.Phone} / {buyer.Email} to agree payment, then issue the ticket. Acknowledge it in Sales so it isn't escalated.", "/app/sales", sms: true, whatsapp: true);
            await notify.NotifyAsync(buyerId, "booking.requested", "Booking request sent",
                $"{booking.Reference}: {inv.Seller.AgencyName} will contact you to confirm {inv.Title} and arrange payment.", "/app/trips", email: false);
        }
        else
        {
            await notify.NotifyAsync(inv.SellerId, "booking.pending", "Booking request: confirmation needed",
                $"{buyer.AgencyName} requested {booking.Quantity} × {inv.Title} ({booking.Reference}, {money}) on credit." +
                (inv.IsResale ? " Your purchase from your supplier has been placed automatically and is waiting for them." : " Please confirm or reject."),
                "/app/sales", sms: true);
        }
    }

    private static void HoldStock(Inventory inv, List<InventoryRate> rates, int qty)
    {
        if (inv.UseRateCalendar)
        {
            foreach (var r in rates) r.AvailableQuantity -= qty;
            RecalcCalendarSummary(inv);
        }
        else
        {
            inv.AvailableQuantity -= qty;
            if (inv.AvailableQuantity == 0) inv.Status = InventoryStatus.SoldOut;
        }
    }

    /// <summary>
    /// Tells the seller when stock runs short: once when it reaches the alert level, and again when it sells out.
    /// Re-armed when stock rises above the level (see StockRules.Rearm).
    /// </summary>
    private async Task AlertLowStockAsync(Inventory inv, List<InventoryRate> held)
    {
        if (inv.LowStockAlert == 0) return;
        var link = $"/app/inventory/{inv.Id}/performance";
        if (inv.UseRateCalendar)
        {
            var soldOut = held.Where(r => r.AvailableQuantity <= 0).ToList();
            var low = held.Where(r => r.AvailableQuantity > 0 && !r.LowStockNotified && StockRules.IsLow(r.AvailableQuantity, r.TotalQuantity, inv.LowStockAlert)).ToList();
            if (soldOut.Count == 0 && low.Count == 0) return;
            foreach (var r in soldOut.Concat(low)) r.LowStockNotified = true;
            var parts = soldOut.Select(r => $"{r.Date:dd MMM yyyy} sold out").Concat(low.Select(r => $"{r.Date:dd MMM yyyy} only {r.AvailableQuantity} left")).Take(6);
            await notify.NotifyAsync(inv.SellerId, soldOut.Count > 0 ? "stock.soldout" : "stock.low",
                soldOut.Count > 0 ? "Dates sold out" : "Low stock alert",
                $"{inv.Title}: {string.Join(", ", parts)}. Add more stock on the rate calendar if you can.", link, sms: soldOut.Count > 0);
        }
        else if (inv.AvailableQuantity <= 0)
        {
            inv.LowStockNotified = true;
            await notify.NotifyAsync(inv.SellerId, "stock.soldout", "Sold out",
                $"{inv.Title} is sold out ({inv.TotalQuantity} {inv.Unit}s). Add more stock to keep selling.", link, sms: true);
        }
        else if (!inv.LowStockNotified && StockRules.IsLow(inv.AvailableQuantity, inv.TotalQuantity, inv.LowStockAlert))
        {
            inv.LowStockNotified = true;
            await notify.NotifyAsync(inv.SellerId, "stock.low", "Low stock alert",
                $"{inv.Title}: only {inv.AvailableQuantity} of {inv.TotalQuantity} {inv.Unit}s left.", link);
        }
        else return;

        // Resellers further down the chain are told too, so they can stop promoting it.
        var resellers = await db.Inventories.Where(i => i.RootInventoryId == inv.Id && i.Status == InventoryStatus.Active)
            .Select(i => new { i.Id, i.SellerId }).ToListAsync();
        foreach (var r in resellers.DistinctBy(x => x.SellerId))
            await notify.NotifyAsync(r.SellerId, "stock.low", "Supplier stock running low",
                $"{inv.Title}: your supplier has {(inv.UseRateCalendar ? "low stock on some dates" : $"{inv.AvailableQuantity} {inv.Unit}(s) left")}.", $"/app/inventory/{r.Id}", email: false);
        await db.SaveChangesAsync();
    }

    /// <summary>Releases stock (only on the original listing's booking) and credit for a booking that will not go ahead.</summary>
    public async Task ReleaseAsync(Booking b, string reason)
    {
        if (b.HoldsStock)
        {
            var inv = await db.Inventories.Include(i => i.Rates).FirstAsync(i => i.Id == b.InventoryId);
            if (inv.UseRateCalendar && b.TravelDate.HasValue)
            {
                var dates = StayDates(b.TravelDate.Value, b.Nights);
                foreach (var r in inv.Rates.Where(r => dates.Contains(r.Date)))
                    r.AvailableQuantity = Math.Min(r.TotalQuantity, r.AvailableQuantity + b.Quantity);
                RecalcCalendarSummary(inv);
            }
            else
            {
                inv.AvailableQuantity = Math.Min(inv.TotalQuantity, inv.AvailableQuantity + b.Quantity);
                if (inv.Status == InventoryStatus.SoldOut && inv.AvailableQuantity > 0) inv.Status = InventoryStatus.Active;
            }
            StockRules.Rearm(inv);
        }

        // Unpaid credit freed; money paid on it (credit payments or the top-up balance it used) back to the top-up balance (3 Dec 2026).
        await services.GetRequiredService<AgencyAccountService>().ReleaseAsync(b, reason);
    }

    // ---------------- Chain propagation ----------------

    private static void CopyTicket(Booking from, Booking to)
    {
        to.SupplierReference ??= from.SupplierReference;
        to.TicketDetails ??= from.TicketDetails;
        to.AttachmentUrl ??= from.AttachmentUrl;
    }

    private Task<List<Booking>> DownstreamOf(int bookingId) =>
        db.Bookings.Include(x => x.Inventory).Include(x => x.Buyer).Include(x => x.Seller)
            .Where(x => x.UpstreamBookingId == bookingId).ToListAsync();

    /// <summary>
    /// After a booking is confirmed (ticket issued), pass the ticket down the chain. Downstream sales on credit,
    /// or already paid, confirm automatically; others wait for their seller (who is told the supplier has confirmed).
    /// </summary>
    public async Task PropagateConfirmedAsync(Booking b, int depth = 0)
    {
        if (depth > MaxChainDepth) return;
        foreach (var d in await DownstreamOf(b.Id))
        {
            d.SupplierReference = b.SupplierReference ?? d.SupplierReference;
            d.TicketDetails = b.TicketDetails ?? d.TicketDetails;
            d.AttachmentUrl = b.AttachmentUrl ?? d.AttachmentUrl;
            if (d.Status != BookingStatus.Pending) { await PropagateTicketAsync(d, depth + 1); continue; }

            if (d.PaymentMethod == BookingPaymentMethod.Credit || d.PaymentStatus == BookingPaymentStatus.Paid)
            {
                d.Status = BookingStatus.Confirmed;
                d.ConfirmedAt = DateTime.UtcNow;
                await AssignInvoiceAsync(d);
                await notify.NotifyAsync(d.BuyerId, "booking.confirmed", "Booking confirmed",
                    $"{d.Reference}: {d.Inventory.Title} has been confirmed by {d.Seller.AgencyName}." +
                    (d.SupplierReference != null ? $" Reference: {d.SupplierReference}." : ""), $"/app/trips?booking={d.Id}", sms: true, facts: BookingFacts(d, d.Inventory, d.Seller.AgencyName));
                await TellOrderCustomerAsync(d);
                await PropagateConfirmedAsync(d, depth + 1);
            }
            else
            {
                await notify.NotifyAsync(d.SellerId, "resale.supplier-confirmed", "Supplier confirmed: issue the ticket",
                    $"Your supplier confirmed the stock for {d.Reference} ({d.Inventory.Title}). Agree payment with {d.Buyer.AgencyName} and confirm the booking.", "/app/sales");
            }
        }
    }

    /// <summary>Passes updated ticket details (PNR, e-ticket) down the chain without changing status.</summary>
    public async Task PropagateTicketAsync(Booking b, int depth = 0)
    {
        if (depth > MaxChainDepth) return;
        foreach (var d in await DownstreamOf(b.Id))
        {
            d.SupplierReference = b.SupplierReference;
            d.TicketDetails = b.TicketDetails;
            d.AttachmentUrl = b.AttachmentUrl;
            if (d.Status == BookingStatus.Confirmed)
                await notify.NotifyAsync(d.BuyerId, "booking.ticket", "Ticket / voucher details updated",
                    $"{d.Reference}: ticket details for {d.Inventory.Title} were updated.", "/app/trips");
            await PropagateTicketAsync(d, depth + 1);
        }
    }

    /// <summary>
    /// A booking was rejected or cancelled by its seller (the supply side): every sale below it in the chain is cancelled too,
    /// with credit returned to each buyer.
    /// </summary>
    public async Task PropagateCancelDownAsync(Booking b, string reason, int depth = 0)
    {
        if (depth > MaxChainDepth) return;
        foreach (var d in await DownstreamOf(b.Id))
        {
            if (d.Status is BookingStatus.Cancelled or BookingStatus.Rejected) continue;
            d.Status = d.Status == BookingStatus.Pending ? BookingStatus.Rejected : BookingStatus.Cancelled;
            d.CancelledAt = DateTime.UtcNow;
            d.CancellationRequested = false;
            d.CancelReason = reason;
            await ReleaseAsync(d, $"Booking {d.Reference} cancelled by supplier");
            await notify.NotifyAsync(d.BuyerId, "booking.cancelled", "Booking cancelled by supplier",
                $"{d.Reference}: {d.Inventory.Title} could not go ahead ({reason}). Any credit used has been returned.", "/app/cancellations", sms: true);
            await notify.NotifyAsync(d.SellerId, "resale.cancelled", "Resale cancelled by your supplier",
                $"Your supplier cancelled the stock behind {d.Reference}. The booking from {d.Buyer.AgencyName} was cancelled automatically.", "/app/cancellations");
            await PropagateCancelDownAsync(d, reason, depth + 1);
        }
    }

    /// <summary>
    /// A resale sale was cancelled or rejected by its reseller: the reseller's automatic purchase from their supplier
    /// is cancelled too (if still pending), or a cancellation is requested from the supplier (if already confirmed).
    /// </summary>
    public async Task PropagateCancelUpAsync(Booking b, string reason, int depth = 0)
    {
        if (depth > MaxChainDepth || b.UpstreamBookingId == null) return;
        var u = await db.Bookings.Include(x => x.Inventory).Include(x => x.Buyer).Include(x => x.Seller).FirstAsync(x => x.Id == b.UpstreamBookingId);
        if (u.Status is BookingStatus.Cancelled or BookingStatus.Rejected) return;
        if (u.Status == BookingStatus.Pending)
        {
            u.Status = BookingStatus.Cancelled;
            u.CancelledAt = DateTime.UtcNow;
            u.CancelReason = reason;
            await ReleaseAsync(u, $"Booking {u.Reference} withdrawn (customer cancelled)");
            await notify.NotifyAsync(u.SellerId, "booking.cancelled", "Booking request withdrawn",
                $"{u.Buyer.AgencyName} withdrew booking request {u.Reference} for {u.Inventory.Title}.", "/app/cancellations");
            await PropagateCancelUpAsync(u, reason, depth + 1);
        }
        else if (!u.CancellationRequested)
        {
            u.CancellationRequested = true;
            u.CancelReason = reason;
            await notify.NotifyAsync(u.SellerId, "booking.cancel-request", "Cancellation requested",
                $"{u.Buyer.AgencyName} asked to cancel {u.Reference} ({u.Inventory.Title}). Reason: {reason}", "/app/cancellations", sms: true);
        }
    }

    /// <summary>
    /// Gives a confirmed network booking the seller's next invoice number for the Indian financial year (April to March),
    /// for example INV/2627/00012.
    /// </summary>
    /// <summary>The supplier confirms a pending request (as the Confirm button does), with an optional note and reference.</summary>
    public async Task ConfirmAsync(int bookingId, int sellerId, string? note, string? supplierReference, string? ticketDetails, string? attachmentUrl)
    {
        var b = await db.Bookings.Include(x => x.Inventory).Include(x => x.Seller).FirstOrDefaultAsync(x => x.Id == bookingId && x.SellerId == sellerId) ?? throw new AppException("Not found", 404);
        if (b.Status != BookingStatus.Pending) return;
        await services.GetRequiredService<AirportService>().BeforeConfirmAsync(b.Id); // a live Airssist package is booked with Airssist first
        await services.GetRequiredService<AirportzoService>().BeforeConfirmAsync(b.Id); // a live Airportzo service is booked with Airportzo first
        await services.GetRequiredService<Sports365Service>().BeforeConfirmAsync(b.Id); // live sports tickets are ordered from Sports Events 365 first
        b.Status = BookingStatus.Confirmed; b.ConfirmedAt = DateTime.UtcNow; b.RespondedAt ??= DateTime.UtcNow;
        b.SellerNotes = note ?? b.SellerNotes; b.SupplierReference = supplierReference ?? b.SupplierReference; b.TicketDetails = ticketDetails ?? b.TicketDetails; b.AttachmentUrl = attachmentUrl ?? b.AttachmentUrl;
        if (b.SupplierReference != null || b.TicketDetails != null || b.AttachmentUrl != null) b.FulfilledAt ??= DateTime.UtcNow;
        await AssignInvoiceAsync(b);
        await notify.NotifyAsync(b.BuyerId, "booking.confirmed", "Booking confirmed", $"{b.Reference}: {b.Inventory.Title} has been confirmed by {b.Seller.AgencyName}.", "/app/trips");
        await TellOrderCustomerAsync(b);
        await PropagateConfirmedAsync(b);
        await db.SaveChangesAsync();
    }

    public async Task AssignInvoiceAsync(Booking b)
    {
        if (b.Source != BookingSource.Network || b.InvoiceNumber != null) return;
        var now = DateTime.UtcNow;
        var fyStart = now.Month >= 4 ? now.Year : now.Year - 1;
        var prefix = $"INV/{fyStart % 100:D2}{(fyStart + 1) % 100:D2}/";
        var existing = await db.Bookings.Where(x => x.SellerId == b.SellerId && x.InvoiceNumber != null && x.InvoiceNumber.StartsWith(prefix))
            .Select(x => x.InvoiceNumber!).ToListAsync();
        var pending = db.ChangeTracker.Entries<Booking>()
            .Where(e => e.Entity.SellerId == b.SellerId && e.Entity.InvoiceNumber != null && e.Entity.InvoiceNumber.StartsWith(prefix))
            .Select(e => e.Entity.InvoiceNumber!);
        var next = existing.Concat(pending).Select(n => int.TryParse(n[prefix.Length..], out var v) ? v : 0).DefaultIfEmpty(0).Max() + 1;
        b.InvoiceNumber = $"{prefix}{next:D5}";
        b.InvoiceDate = now;
    }

    public void AddLedger(Connection conn, Booking? booking, LedgerEntryType type, decimal amount, string? note)
    {
        conn.CreditUsed += amount;
        if (conn.CreditUsed < 0) conn.CreditUsed = 0;
        db.LedgerEntries.Add(new LedgerEntry
        {
            ConnectionId = conn.Id,
            BookingId = booking?.Id,
            Type = type,
            Amount = amount,
            BalanceAfter = conn.CreditUsed,
            Note = note
        });
    }
}
