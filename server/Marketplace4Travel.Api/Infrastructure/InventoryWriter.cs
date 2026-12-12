using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>Validates and applies inventory changes. Shared by the form and the bulk import.</summary>
public class InventoryWriter(AppDbContext db, TrustService trust, ListingExpiryService? expiry = null, TransferLimitService? transferLimits = null)
{
    public async Task ApplyAsync(Inventory inv, InventoryUpsertRequest req, User me, bool isNew)
    {
        if (string.IsNullOrWhiteSpace(req.Title)) throw new AppException("Title is required.");
        if (req.Title.Length > 200) throw new AppException("Title must be 200 characters or fewer.");
        if (!Enum.IsDefined(req.Category)) throw new AppException("Unknown category.");
        if (isNew && !Products.IsActive(req.Category)) throw new AppException("This platform sells events only.");
        if (!isNew && req.Category != inv.Category) throw new AppException("The category can't be changed after creation.");
        var resale = inv.IsResale;
        if (resale) req = req with { UseRateCalendar = inv.UseRateCalendar, NetPrice = 0, TotalQuantity = 1, Currency = inv.Currency, ApiDistribution = false };
        // Flights: fare buckets set the seats for sale (their total) and the price (the cheapest open bucket).
        // With date-wise rates (25 Nov 2026) the buckets split each date's seats and add a step to the date's fare.
        var buckets = !resale && req.Category == InventoryCategory.Airline ? FareBuckets.Normalize(req.FareBuckets, req.UseRateCalendar) : null;
        if (buckets != null && !req.UseRateCalendar)
            req = req with { TotalQuantity = FareBuckets.Seats(buckets), NetPrice = buckets[0].Price };
        // Event: the shows set the dates, seats per show × upcoming shows the stock and the cheapest section the "from" price;
        // the event fills the type / venue / language / age / duration details.
        EventInfo? ev = null;
        if (req.Event != null && !resale)
        {
            if (req.Category != InventoryCategory.Event) throw new AppException("Seating and shows are for event listings.");
            ev = Events.Normalize(req.Event)!;
            var upcoming = Events.Upcoming(ev).ToList();
            var a = req.Attributes ?? new System.Text.Json.Nodes.JsonObject();
            a["eventType"] = ev.EventType; a["venue"] = ev.VenueName;
            if (ev.Language != null) a["language"] = ev.Language;
            if (ev.AgeLimit != null) a["ageLimit"] = ev.AgeLimit;
            if (ev.Duration != null) a["duration"] = ev.Duration;
            req = req with
            {
                Attributes = a, UseRateCalendar = false, TotalQuantity = Math.Max(1, Events.SellablePerShow(ev) * Math.Max(1, upcoming.Count)),
                NetPrice = ev.Sections.Min(s => s.Price), StartDate = (upcoming.FirstOrDefault() ?? ev.Shows[0]).Start.Date, EndDate = ev.Shows[^1].Start.Date,
                Origin = string.IsNullOrWhiteSpace(req.Origin) ? ev.City : req.Origin,
                Destination = string.IsNullOrWhiteSpace(req.Destination) ? ev.VenueName : req.Destination,
                Unit = "ticket",
            };
        }

        // Cruise: the sail dates set the dates, the cabins for sale the stock and the cheapest cabin for 2 the "from" price;
        // the cruise fills the line / ship / nights / ports details.
        CruiseInfo? cruise = null;
        if (req.Cruise != null && !resale)
        {
            if (req.Category != InventoryCategory.Cruise) throw new AppException("Cruise details are for cruise listings.");
            cruise = Cruises.Normalize(req.Cruise)!;
            var open = Cruises.Upcoming(cruise).ToList();
            var a = req.Attributes ?? new System.Text.Json.Nodes.JsonObject();
            a["cruiseLine"] = cruise.Line ?? cruise.Ship; a["shipName"] = cruise.Ship; a["nights"] = cruise.Nights.ToString();
            a["ports"] = string.Join(", ", cruise.Days.Where(d => !d.AtSea).Select(d => d.Port).Distinct());
            a["cabinType"] = cruise.Cabins.Select(c => c.Kind).Distinct().OrderBy(k => Array.IndexOf(Cruises.Kinds, k)).First();
            req = req with
            {
                Attributes = a, UseRateCalendar = false, TotalQuantity = Cruises.SellableCabins(cruise), NetPrice = Cruises.FromCabin(cruise),
                StartDate = open.FirstOrDefault()?.Date ?? cruise.Sailings[0].Date, EndDate = cruise.Sailings[^1].Date,
                Origin = string.IsNullOrWhiteSpace(req.Origin) ? cruise.EmbarkPort : req.Origin,
                Destination = string.IsNullOrWhiteSpace(req.Destination) ? cruise.Region ?? cruise.Days[^1].Port : req.Destination,
                Unit = "cabin",
            };
        }

        if (req.NetPrice < 0) throw new AppException("Net price can't be negative.");
        // Price 0 = "no price" (e.g. booked on the seller's own website from a mini-site, 2 Dec 2026): only on a Private listing, so nobody books it free.
        // Products whose price comes from their own tables (rate card, seat map, cabins, fare buckets, date-wise rates) are not affected.
        if (req.NetPrice == 0 && req.Visibility != Visibility.Private && !req.UseRateCalendar && req.RateCard == null && req.Bus == null && req.Event == null
            && req.Cruise == null && (req.FareBuckets?.Count ?? 0) == 0 && req.Category is not (InventoryCategory.Insurance or InventoryCategory.Rail or InventoryCategory.Visa))
            throw new AppException("A listing with price 0 can only be Private (Sharing), so it can't be booked for free. Enter a price or make it Private.");
        if (!req.UseRateCalendar && req.TotalQuantity < 1) throw new AppException("Total quantity must be at least 1.");
        if (req.StartDate.HasValue && req.EndDate.HasValue && req.EndDate < req.StartDate)
            throw new AppException("End date can't be before start date.");
        var gst = req.GstPercent ?? 0;
        if (gst is < 0 or > 28) throw new AppException("GST % must be between 0 and 28.");
        ValidateTier("My agent", req.AgentMarkupType, req.AgentMarkup, req.NetPrice, req.UseRateCalendar || resale);
        ValidateTier("Handshake", req.HandshakeMarkupType, req.HandshakeMarkup, req.NetPrice, req.UseRateCalendar || resale);
        ValidateTier("Open network", req.OpenMarkupType, req.OpenMarkup, req.NetPrice, req.UseRateCalendar || resale);

        // Currency: sellers price in their own trade currencies.
        var currency = string.IsNullOrWhiteSpace(req.Currency) ? Currencies.Split(me.TradeCurrencies).FirstOrDefault() ?? "INR" : req.Currency.Trim().ToUpperInvariant();
        var trade = Currencies.Split(me.TradeCurrencies);
        if (!resale && trade.Count > 0 && !trade.Contains(currency))
            throw new AppException($"You sell in {string.Join(", ", trade)}. Add {currency} to your trade currencies in My Profile to use it.");

        // Markets the listing is shown in (open stock only).
        inv.Markets = await NormalizeMarkets(req.AllMarkets, req.Markets, me.MarketCode);
        inv.AllMarkets = req.AllMarkets;

        // Owner, 24 Nov 2026: "online / offline / request only need to allow all plan": the booking mode is never plan-gated, so a listing
        // shared wider than the plan allows (e.g. after a downgrade) is saved with the widest sharing the plan has instead of being refused.
        // Below Basic Plus there is no own inventory at all (checked by the controller).
        if (!PlanRules.Allows(me.Plan, req.Visibility))
        {
            // Selected agents = every agent with an accepted handshake (they already work with this seller); none → Private.
            var connected = PlanRules.Allows(me.Plan, Visibility.SelectedAgents)
                ? await db.Connections.Where(c => c.SellerId == me.Id && c.Status == ConnectionStatus.Accepted).Select(c => c.BuyerId).ToListAsync()
                : [];
            req = connected.Count > 0
                ? req with { Visibility = Visibility.SelectedAgents, SelectedAgentIds = req.SelectedAgentIds is { Count: > 0 } ids ? ids : connected }
                : req with { Visibility = Visibility.Private };
        }
        if (req.ApiDistribution && !PlanRules.CanUseApi(me.Plan))
            req = req with { ApiDistribution = false };

        // Required category fields
        var attrs = req.Attributes ?? new System.Text.Json.Nodes.JsonObject();
        foreach (var f in CategoryFields.All[req.Category].Where(f => f.Required))
        {
            var v = attrs[f.Key]?.ToString();
            if (string.IsNullOrWhiteSpace(v)) throw new AppException($"{f.Label} is required.");
        }
        // Flights: airline from the flight code, day change and duration from both airports' time zones (when not typed).
        if (req.Category == InventoryCategory.Airline) FlightMaster.FillAttributes(attrs, req.Origin, req.Destination, req.StartDate, req.EndDate);
        // Insurance: only agencies with an insurance licence on file (MP4 verifies it before others see the plans); price table checked.
        if (req.Category == InventoryCategory.Insurance && string.IsNullOrWhiteSpace(me.InsuranceLicence))
            throw new AppException("Insurance plans need your IRDAI licence / POSP number: add it on My Profile → Insurance licence first.");
        if (!resale && InsuranceRail.Prepare(req.Category, attrs) is { } fromPrice && !req.UseRateCalendar) req = req with { NetPrice = fromPrice };
        if (expiry != null) ListingExpiryService.Normalize(attrs, await expiry.SettingsAsync()); // stop sale before travel: the seller's own cut-off
        TripCheckService.Normalize(attrs); // before-travel checklist: the seller's own items (empty = product default)
        DocRules.Normalize(req.Category, attrs); // travellers' documents: the seller's own setting (visa stays passport required)
        if (!resale) CharterMice.Prepare(req.Category, attrs); // charter terms (per trip / hour / day, guests, extras), MICE minimum group

        if (resale)
        {
            // Stock, dates and cost come live from the supplier chain.
        }
        else if (!req.UseRateCalendar)
        {
            var sold = isNew || inv.UseRateCalendar ? 0 : inv.TotalQuantity - inv.AvailableQuantity;
            if (ev != null && !isNew)
            {
                // Event: tickets held on shows still to come.
                var now = DateTime.UtcNow.Date;
                sold = (await db.Bookings.Where(b => b.InventoryId == inv.Id && b.Tickets != null && b.TravelDate >= now && (b.Status == BookingStatus.Pending || b.Status == BookingStatus.Confirmed))
                    .Select(b => b.Tickets!).ToListAsync()).Sum(x => x.Split(',', StringSplitOptions.RemoveEmptyEntries).Sum(t => t.Contains('*') && int.TryParse(t[(t.IndexOf('*') + 1)..], out var n) ? n : 1));
                if (req.TotalQuantity < sold) throw new AppException($"{sold} ticket(s) are already booked on the coming shows: the venue needs at least that many.");
            }
            if (cruise != null)
            {
                // Cruise: cabins held on the sail dates still on sale.
                var today = DateTime.UtcNow.Date;
                sold = isNew ? 0 : (await db.Bookings.Where(b => b.InventoryId == inv.Id && b.Cabins != null && b.TravelDate >= today && (b.Status == BookingStatus.Pending || b.Status == BookingStatus.Confirmed))
                    .Select(b => b.Cabins!).ToListAsync()).Sum(x => x.Split(',', StringSplitOptions.RemoveEmptyEntries).Length);
                if (req.TotalQuantity < sold) throw new AppException($"{sold} cabin(s) are already booked on the coming sail dates: keep at least that many cabins for sale.");
            }
            if (req.TotalQuantity < sold)
                throw new AppException($"{sold} unit(s) are already booked. Total quantity can't be less than that.");
            if (inv.UseRateCalendar && !isNew && await HasActiveBookings(inv.Id))
                throw new AppException("This listing has active date-wise bookings, so it can't be switched off the rate calendar.");
            inv.TotalQuantity = req.TotalQuantity;
            inv.AvailableQuantity = req.TotalQuantity - sold;
            inv.NetPrice = req.NetPrice;
            inv.StartDate = req.StartDate?.Date;
            inv.EndDate = req.EndDate?.Date;
        }
        else if (!inv.UseRateCalendar)
        {
            // Switching on the calendar: start with no dates. The seller adds rates on the calendar screen.
            if (!isNew && await HasActiveBookings(inv.Id))
                throw new AppException("This listing has active bookings. Finish or cancel them before switching to the rate calendar.");
            inv.TotalQuantity = 0;
            inv.AvailableQuantity = 0;
            inv.NetPrice = req.NetPrice;
            inv.StartDate = req.StartDate?.Date;
            inv.EndDate = req.EndDate?.Date;
        }

        inv.Category = req.Category;
        inv.UseRateCalendar = req.UseRateCalendar;
        inv.Title = req.Title.Trim();
        inv.Description = req.Description?.Trim();
        inv.Origin = req.Origin?.Trim();
        inv.Destination = req.Destination?.Trim();
        inv.Unit = string.IsNullOrWhiteSpace(req.Unit) ? CategoryFields.DefaultUnits[req.Category] : req.Unit.Trim();
        inv.Currency = currency;
        inv.AllowResale = req.AllowResale;
        inv.AdvertiseDeal = req.AdvertiseDeal;
        inv.FeeFromBuyer = req.FeeFromBuyer;
        inv.AllowPartnerChannels = req.AllowPartnerChannels && !resale;
        inv.Visibility = req.Visibility;
        inv.BookingMode = req.BookingMode;
        inv.ApiDistribution = req.ApiDistribution;
        inv.GstPercent = gst;
        if (!resale)
        {
            if (req.PurchaseCost is < 0) throw new AppException("Purchase cost can't be negative.");
            if (req.LowStockAlert is < 0) throw new AppException("Low-stock alert level can't be negative.");
            inv.PurchaseCost = req.PurchaseCost;
            if (req.MarketReferencePrice is < 0) throw new AppException("Market price can't be negative.");
            if (req.MarketReferencePrice != inv.MarketReferencePrice) inv.MarketReferenceAt = req.MarketReferencePrice == null ? null : DateTime.UtcNow;
            inv.MarketReferencePrice = req.MarketReferencePrice is > 0 ? req.MarketReferencePrice : null;
            inv.MarketReferenceSource = string.IsNullOrWhiteSpace(req.MarketReferenceSource) ? null : req.MarketReferenceSource.Trim()[..Math.Min(60, req.MarketReferenceSource.Trim().Length)];
            inv.LowStockAlert = req.LowStockAlert;
        }
        inv.AgentMarkupType = req.AgentMarkupType; inv.AgentMarkup = req.AgentMarkup;
        inv.HandshakeMarkupType = req.HandshakeMarkupType; inv.HandshakeMarkup = req.HandshakeMarkup;
        inv.OpenMarkupType = req.OpenMarkupType; inv.OpenMarkup = req.OpenMarkup;
        inv.AttributesJson = attrs.ToJsonString();
        if (!resale)
        {
            var card = RateCards.Normalize(req.RateCard);
            if (card != null)
            {
                if (req.Category != InventoryCategory.Car) throw new AppException("Rate cards are for car listings.");
                // Transfer limits (2 Dec 2026): routes in another country / over the block distance and a "longest trip" above it are refused.
                if (transferLimits != null) await transferLimits.CheckRateCardAsync(card, (string?)attrs["vehicleType"]?.ToString());
                if (req.UseRateCalendar) throw new AppException("Use either the rate card or date-wise rates, not both.");
                inv.NetPrice = RateCards.FromPrice(card); // the "from" price shown on cards and in deals
            }
            inv.RateCardJson = RateCards.Serialize(card);
            // Package builder: holidays, activities and sightseeing.
            if (req.Package != null && !Packages.Categories.Contains(req.Category)) throw new AppException("Package details are for holidays, activities, sightseeing and MICE.");
            inv.PackageJson = req.Package == null ? null : Packages.Serialize(Packages.Normalize(req.Package));
            // Occupancy prices: the twin / double share price is the listing's price.
            if (Packages.Parse(inv.PackageJson)?.Fares is { } fares && !inv.UseRateCalendar) inv.NetPrice = fares.Twin;
            // Visa product: the listing price is the adult price (embassy + service fee).
            var visa = Visas.Normalize(req.Visa);
            if (visa != null && req.Category != InventoryCategory.Visa) throw new AppException("Visa details are for visa listings.");
            inv.VisaJson = Visas.Serialize(visa);
            if (visa != null) inv.NetPrice = Visas.Adult(visa);
            inv.CruiseJson = Cruises.Serialize(cruise);
            inv.HotelJson = req.Category == InventoryCategory.Hotel ? Hotels.Serialize(Hotels.Normalize(req.Hotel)) : null;
            inv.FareBucketsJson = FareBuckets.Serialize(buckets);
            FareBuckets.Sync(inv);
            // Calendar flight: each upcoming date's seats follow the buckets' total (seats already sold are kept).
            if (buckets != null && req.UseRateCalendar)
                foreach (var r in inv.Rates.Where(r => r.Date >= DateTime.UtcNow.Date))
                {
                    var sold = r.TotalQuantity - r.AvailableQuantity;
                    r.TotalQuantity = Math.Max(FareBuckets.Seats(buckets) - FareBuckets.DateBlocked(r), sold);
                    r.AvailableQuantity = r.TotalQuantity - sold;
                }
            inv.EventJson = Events.Serialize(ev);
            // Bus seat map: the number of seats for sale is the stock (per date for date-wise buses).
            var bus = Buses.Normalize(req.Bus);
            if (bus != null && req.Category != InventoryCategory.Bus) throw new AppException("The seat map is for bus listings.");
            inv.BusJson = Buses.Serialize(bus);
            if (bus != null)
            {
                var seats = Buses.SellableSeats(bus);
                if (!inv.UseRateCalendar && inv.TotalQuantity != seats)
                {
                    var sold = inv.TotalQuantity - inv.AvailableQuantity;
                    if (sold > seats) throw new AppException($"{sold} seats are already sold: the map needs at least that many seats for sale.");
                    inv.TotalQuantity = seats; inv.AvailableQuantity = seats - sold;
                }
                if (inv.NetPrice <= 0) inv.NetPrice = Buses.FromPrice(bus, 0);
            }
        }
        var images = (req.Images ?? new()).Where(s => !string.IsNullOrWhiteSpace(s)).Select(s => s.Trim()).Take(10).ToList();
        if (images.Any(s => s.Length > 500 || !(s.StartsWith("/uploads/") || s.StartsWith("/demo/") || s.StartsWith("https://") || s.StartsWith("http://"))))
            throw new AppException("Photos must be uploaded files or web links (https://…).");
        inv.ImagesJson = Json.Serialize(images);
        inv.Inclusions = req.Inclusions?.Trim();
        inv.Exclusions = req.Exclusions?.Trim();
        inv.CancellationPolicy = req.CancellationPolicy?.Trim();
        inv.Terms = req.Terms?.Trim();
        inv.UpdatedAt = DateTime.UtcNow;

        if (req.Status.HasValue) inv.Status = req.Status.Value;
        if (resale) { if (inv.Status == InventoryStatus.SoldOut) inv.Status = InventoryStatus.Active; }
        else if (inv.UseRateCalendar) MarketService.RecalcCalendarSummary(inv);
        else if (inv.AvailableQuantity == 0) inv.Status = InventoryStatus.SoldOut;
        else if (inv.Status == InventoryStatus.SoldOut) inv.Status = InventoryStatus.Active;
        if (!resale) StockRules.Rearm(inv);
        if (!resale && !isNew && expiry != null) await expiry.ReopenIfExtendedAsync(inv); // expired + dates extended = back on sale

        // Selected agents: only buyers who have an accepted handshake with this seller.
        var keep = new List<int>();
        if (req.Visibility == Visibility.SelectedAgents)
        {
            var requested = (req.SelectedAgentIds ?? new()).Distinct().ToList();
            if (requested.Count == 0) throw new AppException("Pick at least one agent to share with.");
            keep = await db.Connections
                .Where(c => c.SellerId == me.Id && c.Status == ConnectionStatus.Accepted && requested.Contains(c.BuyerId))
                .Select(c => c.BuyerId).ToListAsync();
            if (keep.Count != requested.Count)
                throw new AppException("You can only share with agents you are connected with.");
        }
        inv.SelectedAgents.RemoveAll(s => !keep.Contains(s.AgentId));
        foreach (var agentId in keep.Where(a => inv.SelectedAgents.All(s => s.AgentId != a)))
            inv.SelectedAgents.Add(new InventorySelectedAgent { AgentId = agentId });
        // Supplier trust: completeness score, and a hold off the open Marketplace when a gate isn't met.
        await trust.ApplyListingAsync(inv);
    }

    /// <summary>Validates market codes and stores them as ",IN,AE," (defaults to the seller's home market).</summary>
    public async Task<string> NormalizeMarkets(bool all, List<string>? markets, string homeMarket)
    {
        var active = await db.Markets.Where(m => m.IsActive).Select(m => m.Code).ToListAsync();
        var codes = (markets ?? new()).Select(m => m.Trim().ToUpperInvariant()).Where(m => m.Length > 0).Distinct().ToList();
        var unknown = codes.Except(active).ToList();
        if (unknown.Count > 0) throw new AppException($"Unknown market: {string.Join(", ", unknown)}.");
        if (codes.Count == 0) codes.Add(homeMarket);
        return "," + string.Join(",", all ? active : codes) + ",";
    }

    /// <summary>
    /// Creates a resale listing for <paramref name="me"/> on top of a supplier's listing.
    /// The new listing copies the product details; stock, dates and cost stay linked to the chain above.
    /// </summary>
    public async Task<Inventory> CreateResaleAsync(Inventory source, ResellRequest req, User me)
    {
        if (source.SellerId == me.Id) throw new AppException("You can't resell your own listing.");
        if (!PlanRules.CanResell(me.Plan)) throw new AppException("Reselling needs the Premium plan or higher.", 403);
        if (!source.AllowResale) throw new AppException("This supplier does not allow resale of this listing.");
        if (!await db.Connections.AnyAsync(c => c.BuyerId == me.Id && c.SellerId == source.SellerId && c.Status == ConnectionStatus.Accepted))
            throw new AppException("Resale needs a handshake (credit account) with this supplier. Send them a request first.");
        if (await db.Inventories.AnyAsync(i => i.SellerId == me.Id && i.SourceInventoryId == source.Id))
            throw new AppException("You already resell this listing.");

        var currency = req.Currency.Trim().ToUpperInvariant();
        var trade = Currencies.Split(me.TradeCurrencies);
        if (trade.Count > 0 && !trade.Contains(currency))
            throw new AppException($"You sell in {string.Join(", ", trade)}. Add {currency} to your trade currencies in My Profile to use it.");
        var fx = currency == source.Currency ? 1m : req.FxRate;
        if (fx <= 0) throw new AppException($"Enter the exchange rate: 1 {source.Currency} = ? {currency}.");

        var attrs = Json.ParseObject(source.AttributesJson) as System.Text.Json.Nodes.JsonObject ?? new System.Text.Json.Nodes.JsonObject();
        foreach (var k in MarketService.PrivateAttributes) attrs.Remove(k);

        var inv = new Inventory
        {
            SellerId = me.Id,
            Category = source.Category,
            SourceInventoryId = source.Id,
            RootInventoryId = source.RootInventoryId ?? source.Id,
            ResaleFxRate = fx,
            UseRateCalendar = source.UseRateCalendar,
            TotalQuantity = 0,
            AvailableQuantity = 0,
            NetPrice = 0,
            StartDate = source.StartDate,
            EndDate = source.EndDate,
            Status = InventoryStatus.Active
        };
        var upsert = new InventoryUpsertRequest(
            source.Category, string.IsNullOrWhiteSpace(req.Title) ? source.Title : req.Title!,
            string.IsNullOrWhiteSpace(req.Description) ? source.Description : req.Description,
            source.Origin, source.Destination, source.StartDate, source.EndDate, 1, source.Unit, currency, 0,
            req.Visibility, req.BookingMode, false, InventoryStatus.Active, attrs, Json.ParseList(source.ImagesJson),
            source.Inclusions, source.Exclusions, source.CancellationPolicy, source.Terms, req.SelectedAgentIds, 0, source.UseRateCalendar,
            req.AgentMarkupType, req.AgentMarkup, req.HandshakeMarkupType, req.HandshakeMarkup, req.OpenMarkupType, req.OpenMarkup,
            req.AllMarkets, req.Markets, req.AllowResale);
        inv.Currency = currency;
        await ApplyAsync(inv, upsert, me, isNew: true);
        return inv;
    }

    private static void ValidateTier(string label, MarkupType type, decimal value, decimal basePrice, bool calendar)
    {
        if (type == MarkupType.Percent && (value < -100 || value > 1000)) throw new AppException($"{label} price: percentage must be between -100 and 1000.");
        if (type == MarkupType.Fixed && !calendar && basePrice + value < 0) throw new AppException($"{label} price can't be below zero.");
    }

    private Task<bool> HasActiveBookings(int inventoryId) =>
        db.Bookings.AnyAsync(b => b.InventoryId == inventoryId && (b.Status == BookingStatus.Pending || b.Status == BookingStatus.Confirmed));

    /// <summary>
    /// Sets price, stock or closed state for a date range (optionally only some weekdays).
    /// Stock already sold on a date is kept: the new total can't go below it.
    /// </summary>
    public int ApplyBulkRates(Inventory inv, BulkRateRequest req)
    {
        if (!inv.UseRateCalendar) throw new AppException("Turn on the rate calendar for this listing first.");
        var from = req.From.Date;
        var to = req.To.Date;
        if (to < from) throw new AppException("'To' date can't be before 'From' date.");
        if ((to - from).TotalDays > 400) throw new AppException("Set at most 400 days at a time.");
        if (req.NetPrice is < 0) throw new AppException("Price can't be negative.");
        if (req.Quantity is < 0) throw new AppException("Quantity can't be negative.");
        if (req.PurchaseCost is < 0) throw new AppException("A buying cost can't be negative.");
        var costRows = req.Buckets == null ? null : FareBuckets.SerializeRate(req.Buckets); // validates
        var costsGiven = req.PurchaseCost != null || req.Buckets != null || req.ClearCosts;
        if (req.NetPrice == null && req.Quantity == null && req.Closed == null && !costsGiven) throw new AppException("Nothing to change.");

        // Fare buckets on a calendar flight: every date has the buckets' total seats (a price alone is enough for a new date).
        var bucketSeats = FareBuckets.Parse(inv.FareBucketsJson) is { } fb ? FareBuckets.Seats(fb) : (int?)null;
        if (bucketSeats != null && (req.Quantity != null || req.NetPrice != null)) req = req with { Quantity = bucketSeats };
        var weekdays = req.Weekdays is { Count: > 0 } ? req.Weekdays.ToHashSet() : null;
        var changed = 0;
        for (var d = from; d <= to; d = d.AddDays(1))
        {
            if (weekdays != null && !weekdays.Contains(d.DayOfWeek)) continue;
            var rate = inv.Rates.FirstOrDefault(r => r.Date == d);
            if (rate == null)
            {
                if (req.NetPrice == null || req.Quantity == null)
                    continue; // A new date needs both a price and a quantity.
                rate = new InventoryRate { Date = d };
                inv.Rates.Add(rate);
            }
            if (req.NetPrice.HasValue) rate.NetPrice = req.NetPrice.Value;
            // Buying cost and the buckets' PNR / cost on this date (private to the seller).
            // Seats blocked on this date (Seats button) stay when the costs / PNRs are changed or cleared.
            var keepBlocked = FareBuckets.ParseRate(rate.BucketsJson)?.Where(x => x.Blocked > 0).ToList() ?? [];
            if (req.ClearCosts) { rate.PurchaseCost = null; rate.BucketsJson = null; }
            if (req.PurchaseCost.HasValue) rate.PurchaseCost = req.PurchaseCost.Value > 0 ? Math.Round(req.PurchaseCost.Value, 2) : null;
            if (req.Buckets != null) rate.BucketsJson = costRows;
            if (keepBlocked.Count > 0)
            {
                var rows = FareBuckets.ParseRate(rate.BucketsJson) ?? [];
                foreach (var k in keepBlocked)
                {
                    var i = rows.FindIndex(x => x.Id == k.Id);
                    if (i >= 0) rows[i] = rows[i] with { Blocked = k.Blocked }; else rows.Add(new RateBucket(k.Id, null, null, k.Blocked));
                }
                rate.BucketsJson = FareBuckets.SerializeRate(rows);
            }
            if (req.Quantity.HasValue)
            {
                var sold = rate.TotalQuantity - rate.AvailableQuantity;
                var total = Math.Max(bucketSeats != null ? bucketSeats.Value - FareBuckets.DateBlocked(rate) : req.Quantity.Value, sold);
                rate.TotalQuantity = total;
                rate.AvailableQuantity = total - sold;
            }
            if (req.Closed.HasValue) rate.IsClosed = req.Closed.Value;
            changed++;
        }
        if (changed == 0) throw new AppException("No dates were changed. New dates need both a price and a quantity.");
        inv.UpdatedAt = DateTime.UtcNow;
        MarketService.RecalcCalendarSummary(inv);
        StockRules.Rearm(inv);
        return changed;
    }

    /// <summary>Removes unsold dates in a range. Dates with bookings are kept.</summary>
    public int DeleteRates(Inventory inv, DateTime from, DateTime to)
    {
        var victims = inv.Rates.Where(r => r.Date >= from.Date && r.Date <= to.Date && r.AvailableQuantity == r.TotalQuantity).ToList();
        foreach (var r in victims) inv.Rates.Remove(r);
        MarketService.RecalcCalendarSummary(inv);
        return victims.Count;
    }
}
