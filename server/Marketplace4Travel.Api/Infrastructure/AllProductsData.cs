using System.Text.Json.Nodes;
using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>
/// All-products test pair (owner, 22 Nov 2026: "one pair agency and seller has all inventory so I can cover mostly all the scenario"; chose the
/// existing test agencies, on every test server): Test Agency - Premium Plus API sells one rich "ALL - …" listing for every product and feature
/// (all 11 categories; Online / Request only / Offline; hotel rooms by occupancy; holiday with occupancy fares, payment milestones, cancellation
/// schedule, day-wise coach / guide / tours &amp; services, transfers, add-ons; bus seat map; car rate card with transfers, per-km price and other
/// vehicles; helicopter per person or private; cruise; event with seats, tables and standing; visa with express; tours with slots and tickets),
/// and Test Agency - Basic is its handshake buyer with credit. A few bookings in different states are placed through the real booking service.
/// Runs once per database (marker "demo.allproducts"), added by <see cref="SampleDataJob"/>; not part of the automatic seeding.
/// </summary>
public class AllProductsData(AppDbContext db, MarketService market)
{
    private const string Marker = "demo.allproducts";
    public const string SellerEmail = "test.premiumplusapi@test.m4t";
    public const string BuyerEmail = "test.basic@test.m4t";
    public const string Prefix = "ALL - ";
    public async Task<bool> AlreadyAsync() => await db.SiteSettings.AnyAsync(s => s.Key == Marker);

    private User S = null!;
    private readonly DateTime D = DateTime.UtcNow.Date;

    public async Task<List<string>> RunAsync()
    {
        if (await AlreadyAsync()) throw new AppException("The all-products test pair was already added.");
        S = await db.Users.FirstOrDefaultAsync(u => u.Email == SellerEmail) ?? throw new AppException($"{SellerEmail} is not on this server.");
        var buyer = await db.Users.FirstOrDefaultAsync(u => u.Email == BuyerEmail) ?? throw new AppException($"{BuyerEmail} is not on this server.");
        var done = new List<string>();
        await using (var tx = await db.Database.BeginTransactionAsync())
        {
            if (!await db.SupplierTrusts.AnyAsync(t => t.UserId == S.Id))
                db.SupplierTrusts.Add(new SupplierTrust { UserId = S.Id, Status = VerificationStatus.Verified, LegalName = S.AgencyName ?? "Test Agency", RegistrationType = "GST",
                    RegistrationNumber = "TEST" + S.Id, ReviewedAt = DateTime.UtcNow, ReviewedBy = "All-products test data" });
            S.ShowOnHome = true;
            var list = Listings();
            db.Inventories.AddRange(list);
            await db.SaveChangesAsync();
            done.Add($"{list.Count} listings for {S.AgencyName}, every product");

            var c = await db.Connections.FirstOrDefaultAsync(x => x.BuyerId == buyer.Id && x.SellerId == S.Id);
            if (c == null) db.Connections.Add(c = new Connection { BuyerId = buyer.Id, SellerId = S.Id, CreatedAt = DateTime.UtcNow.AddDays(-10) });
            c.Status = ConnectionStatus.Accepted; c.Kind = ConnectionKind.Handshake; c.CreditLimit = Math.Max(c.CreditLimit, 1000000);
            c.MarkupType = MarkupType.Percent; c.MarkupValue = 2; c.RespondedAt ??= DateTime.UtcNow.AddDays(-9);
            c.RequestMessage ??= "All-products test pair";
            db.SiteSettings.Add(new SiteSetting { Key = Marker, Value = DateTime.UtcNow.ToString("O") });
            await db.SaveChangesAsync();
            await tx.CommitAsync();
            done.Add($"handshake {buyer.AgencyName} → {S.AgencyName}, credit 10,00,000, markup 2%");
        }
        var (n, skipped) = await BookingsAsync(buyer.Id);
        done.Add($"{n} bookings");
        if (skipped.Count > 0) done.Add("skipped: " + string.Join("; ", skipped));
        return done;
    }

    // ---------------- Listings ----------------
    private Inventory Base(InventoryCategory cat, string title, string? origin, string? dest, int startIn, int endIn, int qty, decimal net, BookingMode mode,
        JsonObject attrs, string[] images, string description, string? incl, string? excl, string? cancel) => new()
    {
        SellerId = S.Id, Category = cat, Title = Prefix + title, Origin = origin, Destination = dest, StartDate = D.AddDays(startIn), EndDate = D.AddDays(endIn),
        TotalQuantity = qty, AvailableQuantity = qty, NetPrice = net, Currency = "INR", Visibility = Visibility.Marketplace, BookingMode = mode, AllMarkets = true,
        AttributesJson = attrs.ToJsonString(), ImagesJson = Json.Serialize(images.ToList()), Unit = CategoryFields.DefaultUnits[cat],
        Description = description + " (Test listing for checking every scenario. Not a real offer.)", Inclusions = incl, Exclusions = excl,
        CancellationPolicy = cancel ?? "Free cancellation up to 7 days before travel, no refund after.",
        Terms = "Test listing. Rates are net to agent.", AllowResale = true, AllowPartnerChannels = true, AdvertiseDeal = true,
        AgentMarkupType = MarkupType.Percent, AgentMarkup = 3, HandshakeMarkupType = MarkupType.Percent, HandshakeMarkup = 5, OpenMarkupType = MarkupType.Percent, OpenMarkup = 8,
        GstPercent = 5, PurchaseCost = Math.Round(net * 0.9m),
    };

    private const string Img = "/demo/showcase/";

    private List<Inventory> Listings()
    {
        var list = new List<Inventory>();

        // ---- Airline: online series fare, offline group block, request-only ----
        JsonObject Fl(string airline, string no, string dep, string arr, string dur, string fare) => new()
        {
            ["airline"] = airline, ["flightNumber"] = no, ["departureTime"] = dep, ["arrivalTime"] = arr, ["duration"] = dur, ["stops"] = "Non-stop",
            ["cabinClass"] = "Economy", ["baggage"] = "30 kg + 7 kg cabin", ["fareType"] = fare, ["tripType"] = "One way", ["refundable"] = "Non-refundable",
        };
        // Fare buckets (owner, 22 Nov 2026): 50 seats sold cheapest first, 20 + 20 + 10, each with its own PNR.
        var bucketFlight = Base(InventoryCategory.Airline, "DEL → DXB Series fare | IndiGo 6E 1461 (Online)", "New Delhi (DEL)", "Dubai (DXB)", 20, 20, 50, 16500, BookingMode.Online,
            Fl("IndiGo", "6E 1461", "06:30", "08:45", "3h 45m", "Series fare"), [Img + "plane.svg"], "Instant booking on handshake credit. 50 seats in three fare buckets: the cheapest sells first.", "Taxes, 30 kg baggage", "Meals", "Non-refundable. Name change up to 72 hours before.");
        bucketFlight.FareBucketsJson = FareBuckets.Serialize(FareBuckets.Normalize([new("", "Saver", 20, 16500, "GRP6E1"), new("", "Value", 20, 17900, "GRP6E2"), new("", "Last seats", 10, 19900, "GRP6E3")]));
        list.Add(bucketFlight);
        list.Add(Base(InventoryCategory.Airline, "MAA → BOM Group block | Air India AI 572 (Offline)", "Chennai (MAA)", "Mumbai (BOM)", 15, 15, 40, 5200, BookingMode.Offline,
            Fl("Air India", "AI 572", "09:10", "11:05", "1h 55m", "Group block"), [Img + "plane.svg"], "Offline request: the seller confirms and sends a payment link.", "Taxes, 25 kg baggage", "Seat selection", null));
        list.Add(Base(InventoryCategory.Airline, "BLR → SIN Special fare | Singapore Airlines SQ 511 (Request only)", "Bengaluru (BLR)", "Singapore (SIN)", 25, 25, 12, 21900, BookingMode.RequestOnly,
            Fl("Singapore Airlines", "SQ 511", "23:40", "06:50", "4h 40m", "Special fare"), [Img + "plane.svg"], "Request only: the seller accepts, counters or declines.", "Taxes, meals", "Lounge", null));

        // ---- Hotel: rooms by occupancy (online) and a request-only hotel ----
        JsonObject Ht(string name, string room, string meal, string area) => new()
        {
            ["hotelName"] = name, ["starRating"] = "5 Star", ["roomType"] = room, ["mealPlan"] = meal, ["checkInTime"] = "14:00", ["checkOutTime"] = "11:00",
            ["address"] = $"{area}, Chennai", ["location"] = area, ["latitude"] = "13.0569", ["longitude"] = "80.2425", ["amenities"] = "Free Wi-Fi, Swimming pool, Spa, Restaurant, Gym, Parking",
        };
        var hotel = Base(InventoryCategory.Hotel, "Marina Grand Chennai | Deluxe Room, rooms by occupancy (Online)", "Chennai", null, 1, 180, 15, 8500, BookingMode.Online,
            Ht("Marina Grand", "Deluxe Room", "Breakfast", "Nungambakkam"), [Img + "resort.svg", Img + "hotel-room.svg", Img + "hotel-pool.svg"],
            "Book room by room: single, double, extra adult, child with or without bed.", "Breakfast\nWi-Fi", "Airport transfers", "Free cancellation up to 3 days before check-in.");
        hotel.HotelJson = Hotels.Serialize(Hotels.Normalize(new HotelRooms(7200, 2500, 1800, 900, 3, 2, 11)));
        list.Add(hotel);
        list.Add(Base(InventoryCategory.Hotel, "Hill View Ooty | Cottage (Request only)", "Ooty", null, 1, 180, 6, 6200, BookingMode.RequestOnly,
            new JsonObject { ["hotelName"] = "Hill View", ["starRating"] = "4 Star", ["roomType"] = "Cottage", ["mealPlan"] = "Breakfast and dinner", ["location"] = "Fern Hill" },
            [Img + "tea-hills.svg"], "Request only hotel: the seller accepts, counters or declines.", "Breakfast and dinner", "Transfers", null));

        // ---- Holiday: the full package builder ----
        var days = new List<PackageDay>
        {
            new(1, "Arrive Kochi & Fort Kochi walk", "Pickup at Kochi airport, check in, evening heritage walk in Fort Kochi.", null, "Kochi",
                [new("Arrival", "Kochi Airport (COK)", "Fort Kochi hotel", "On arrival", "Sedan, AC", false, 60, 40, "Meet & greet with a name board")], new(false, false, true),
                new("Fort Heritage Hotel", 4, "Deluxe room", 1, "Fort Kochi"), null, ["Chinese fishing nets", "Kathakali show"],
                Coach: "Private car", Guide: "Local guide",
                Items: [new("Entrance ticket", "Private", "Local guide", false, "Kathakali show, 18:00, front rows"), new("Excursion", "Walking", "Yes", true, "Spice market walk, 1 hour")]),
            new(2, "Drive to Munnar & tea gardens", "Scenic drive to Munnar with waterfalls on the way, tea museum visit.", null, "Munnar",
                [new("Sightseeing", "Fort Kochi hotel", "Munnar resort", "09:00", "Sedan, AC", false, 240, 130, null)], new(true, false, true),
                new("Tea Valley Resort", 4, "Valley view room", 2, "Munnar"), null, ["Cheeyappara falls", "Tea museum"],
                Coach: "Private coach", Guide: "Tour manager",
                Items: [new("Entrance ticket", "Private", "Tour manager", false, "Tata tea museum")]),
            new(3, "Munnar sightseeing", "Eravikulam park, Mattupetty dam and Echo point.", null, "Munnar", null, new(true, false, true), null, null, ["Eravikulam", "Mattupetty dam"],
                Coach: "Shared coach (SIC)", Guide: "English-speaking guide",
                Items: [new("Excursion", "Shared (SIC)", "Yes", false, "Eravikulam national park, jeep from the gate"), new("Activity", "Private", "No", true, "Tea plantation trek, 2 hours")]),
            new(4, "Alleppey houseboat", "Drive to Alleppey and board a private houseboat; lunch and dinner on board.", null, "Alleppey",
                [new("Sightseeing", "Munnar resort", "Alleppey jetty", "08:30", "Sedan, AC", false, 270, 170, null)], new(true, true, true),
                new("Premium houseboat", 4, "AC bedroom", 1, "Alleppey"), null, ["Houseboat cruise"], Coach: "Private car", Guide: "No guide"),
            new(5, "Departure", "Breakfast and drop at Kochi airport.", null, "Kochi",
                [new("Departure", "Alleppey jetty", "Kochi Airport (COK)", "10:00", "Sedan, AC", false, 120, 85, "Reach 2 hours before the flight")], new(true, false, false), null, null, null),
        };
        var pkg = new PackageInfo("Five days in Kerala: Fort Kochi, Munnar tea hills and a private houseboat night. Built to test every package feature.",
            ["Fort Kochi heritage walk", "Munnar tea gardens", "Private houseboat night", "Kathakali show"], ["Family", "Honeymoon", "Test"], "Domestic",
            4, 5, [new("Kochi", "Kerala", "India"), new("Munnar", "Kerala", "India"), new("Alleppey", "Kerala", "India")], 4, "4 star", "2-12", "Easy",
            true, true, true, false, false, "Breakfast daily, 3 dinners, 1 lunch", days,
            [new("a1", "Candlelight dinner", "One evening, for two", 2500), new("a2", "Ayurveda massage", "60 minutes", 1800), new("a3", "Room upgrade", "Whole stay", 4500)],
            null, null, 7, true,
            [new("Are flights included?", "No. Ask the seller for a flight quote."), new("Can we add a night?", "Yes, ask when you send the booking.")],
            ["Carry a photo ID for every traveller", "Houseboat check-in 12:00, check-out 09:00"], "Test: everything",
            Payments: [new("Booking amount", 25, null), new("Second instalment", 50, 30), new("Balance", 25, 10)],
            Cancellation: [new(30, 90), new(15, 50), new(7, 25)],
            Fares: new PackageFares(24500, 9500, 22000, 16500, 12000, 3000, Gst: true, Tcs: false),
            // Choices (26 Nov 2026): hotel category, flights, transport, meal plan; the first of each is in the base price.
            Options: new PkgOptionGroups(
                Hotels: [new("h3", "Standard 3★", "Fort Kochi: Heritage Inn · Munnar: Hill View · Alleppey: houseboat", 0), new("h4", "Deluxe 4★", "Fort Kochi: Fort Heritage · Munnar: Tea Valley Resort", 3500, 2500), new("h5", "Premium 5★", "Kochi: Taj Malabar · Munnar: Blanket Resort", 9800, 6500)],
                Flights: [new("f0", "Without flights", null, 0), new("f1", "IndiGo from Bengaluru", "BLR 06:10 → COK 07:15 · COK 21:40 → BLR 22:45", 7800, 7800, 1500), new("f2", "Air India from Delhi", "DEL 05:55 → COK 09:05 · COK 18:20 → DEL 21:35", 14500, 14500, 2200)],
                Transport: [new("t0", "Sharing coach (SIC)", "Seat in coach with other guests", 0, Kind: "Sharing"), new("t1", "Private sedan (Dzire)", "Up to 3 persons, AC", 9000, Seats: 3, Kind: "Private"), new("t2", "Private SUV (Innova)", "Up to 6 persons, AC", 14000, Seats: 6, Kind: "Private")],
                Meals: [new("m0", "CP (breakfast)", null, 0), new("m1", "MAP (breakfast + dinner)", null, 650, 400), new("m2", "AP (all meals)", null, 1100, 700)]));
        var holiday = Base(InventoryCategory.Holidays, "Kerala Complete | 4N/5D, occupancy fares + milestones (Online)", "Kochi", "Munnar", 5, 180, 30, 24500, BookingMode.Online,
            new JsonObject { ["duration"] = "4 Nights / 5 Days", ["hotelCategory"] = "4 star", ["minPax"] = "2", ["themes"] = "Backwaters, Hill station" },
            [Img + "backwaters.svg", Img + "tea-hills.svg", Img + "houseboat-night.svg"], "Holiday with every package-builder feature.",
            "Hotels and houseboat\nMeals as listed\nPrivate transfers and sightseeing\nGST", "Flights\nPersonal expenses", "As per the cancellation schedule.");
        holiday.PackageJson = Packages.Serialize(Packages.Normalize(pkg));
        list.Add(holiday);
        var intl = Base(InventoryCategory.Holidays, "Dubai Family | 4N/5D, visa included (Offline)", "Dubai", "Dubai", 10, 150, 20, 54900, BookingMode.Offline,
            new JsonObject { ["duration"] = "4 Nights / 5 Days", ["hotelCategory"] = "4 star", ["minPax"] = "2" }, [Img + "dubai.svg", Img + "camel.svg"],
            "International holiday, offline request.", "Hotel, breakfast, tours, visa", "Flights", null);
        intl.PackageJson = Packages.Serialize(Packages.Normalize(pkg with
        {
            Overview = "Dubai for families: city tour, desert safari, Burj Khalifa and a dhow cruise dinner.", PackageType = "International",
            Destinations = [new("Dubai", null, "United Arab Emirates")], VisaRequired = true, PassportRequired = true, Visa = "Included", VisaNote = "30-day tourist e-visa",
            Itinerary = [new(1, "Arrive Dubai & dhow cruise", "Airport pickup, dhow cruise dinner.", null, "Dubai", null, new(false, false, true), new("Downtown Hotel", 4, "Family room", 4, "Downtown"), null, null, Coach: "Private car", Guide: "No guide"),
                         new(2, "City tour & Burj Khalifa", "Old and new Dubai.", null, "Dubai", null, new(true, false, false), null, null, null, Coach: "Shared coach (SIC)", Guide: "Local guide",
                             Items: [new("Entrance ticket", "Shared (SIC)", "Yes", false, "Burj Khalifa level 124"), new("Excursion", "Private", "No", true, "Dubai Frame")]),
                         new(3, "Desert safari", "Dune bashing and BBQ dinner.", null, "Dubai", null, new(true, false, true), null, null, null, Items: [new("Excursion", "Shared (SIC)", "Yes", false, "Desert safari with BBQ")]),
                         new(4, "Free day", "Shopping or optional tours.", null, "Dubai", null, new(true, false, false), null, null, null, Items: [new("Optional tour", "Private", "Yes", true, "Abu Dhabi day trip")]),
                         new(5, "Departure", "Drop at the airport.", null, "Dubai", null, new(true, false, false), null, null, null)],
            Fares = new PackageFares(54900, 21000, 51000, 38000, 29000, 6000, Gst: true, Tcs: true),
        }));
        list.Add(intl);

        // ---- Bus: seat map with ladies' and blocked seats, daily calendar ----
        static List<BusSeat> Sleeper(int rows, int deck, string p) => Enumerable.Range(0, rows).SelectMany(r => new[]
            { new BusSeat($"{p}{r * 3 + 1}", deck, r, 0, "Sleeper", r == 0, false), new BusSeat($"{p}{r * 3 + 2}", deck, r, 2, "Sleeper", false, r == 5), new BusSeat($"{p}{r * 3 + 3}", deck, r, 3, "Sleeper", false, false) }).ToList();
        static List<BusSeat> Seater(int rows) => Enumerable.Range(0, rows).SelectMany(r => new[]
            { new BusSeat($"{r * 3 + 1}", 0, r, 0, "Seater", r == 0, false), new BusSeat($"{r * 3 + 2}", 0, r, 2, "Seater", false, false), new BusSeat($"{r * 3 + 3}", 0, r, 3, "Seater", false, false) }).ToList();
        var busInfo = Buses.Normalize(new BusInfo("Seater + Sleeper", 2, 10, 4, Seater(10).Concat(Sleeper(6, 1, "U")).ToList(), 900, null, 1400,
            [new("", "Chennai Koyambedu", "21:00", 0, "Platform 4", "044 2479 0000"), new("", "Guindy", "21:30", 0, "Near the flyover", null)],
            [new("", "Bengaluru Hebbal", "04:30", 1, null, null), new("", "Bengaluru Majestic", "05:15", 1, "Platform 12", null)],
            ["Water bottle", "Blanket", "Charging point", "CCTV", "GPS live tracking"], [new(48, 90), new(24, 75), new(12, 50), new(0, 0)], "8h 15m"))!;
        var bus = Base(InventoryCategory.Bus, "Chennai → Bengaluru | AC Seater + Sleeper (Online)", "Chennai", "Bengaluru", 1, 30, 0, 0, BookingMode.Online,
            new JsonObject { ["operator"] = "Test Travels", ["busType"] = "AC Seater / Sleeper", ["departureTime"] = "21:00", ["arrivalTime"] = "05:15", ["boardingPoint"] = "Chennai Koyambedu", ["droppingPoint"] = "Bengaluru Majestic" },
            [Img + "bus.svg"], "Pick exact seats: ladies' seats, a blocked seat, seater below and sleepers above.", "Seat, water, blanket", "Meals", "90% refund 48 h before, 75% 24 h, 50% 12 h, none after.");
        bus.UseRateCalendar = true; bus.BusJson = Buses.Serialize(busInfo);
        var busSeats = busInfo.Seats.Count(s => !s.Blocked); var busPrice = Buses.FromPrice(busInfo, 0);
        for (var day = D.AddDays(1); day <= D.AddDays(30); day = day.AddDays(1)) bus.Rates.Add(new InventoryRate { Date = day, NetPrice = busPrice, TotalQuantity = busSeats, AvailableQuantity = busSeats });
        MarketService.RecalcCalendarSummary(bus);
        list.Add(bus);

        // ---- Car: routes, hourly hire, day trip, extras, transfer rules, per-km price and other vehicles ----
        var card = RateCards.Normalize(new RateCard(
        [
            new("maa-city", "Airport transfer", "Chennai Airport (MAA)", "City centre", 1500, null, null, 20, null, null, null, 2800, false, 45, 60, true),
            new("maa-omr", "Airport transfer", "Chennai Airport (MAA)", "OMR / IT corridor", 1900, null, null, 28, null, null, null, 3600, false, 60, 60, true),
            new("mas", "Train station", "Chennai Central", "City centre", 1000, null, null, 8, null, null, null, 1800, false, 25, 30, false),
            new("shared", "Airport transfer", "Chennai Airport (MAA)", "Egmore hotels (shared)", 450, null, null, 18, "Shared shuttle every hour.", null, null, 850, true, 60, 30, false),
            new("full", "Hourly hire", null, "Full day (8 hrs / 80 km)", 3200, null, 8, 80, null, null, null),
            new("half", "Hourly hire", null, "Half day (4 hrs / 40 km)", 1900, null, 4, 40, null, null, null),
            new("mbm", "Day trip", null, "Mahabalipuram", 3800, 5200, null, null, "ECR drive, Shore Temple, Five Rathas.", "Car, driver, fuel, parking", "Entry tickets unless the guided price is chosen"),
        ],
        [new("seat", "Child seat", 250), new("assist", "Meet & assist", 500), new("stop", "Extra stop", 300)],
        new TransferRules(25, "22:00", "06:00", 24, 3),
        new KmRate(200, 18, 500, 5, 400, ["Chennai"], 45, true),
        [new("suv", "SUV (Toyota Innova Crysta)", 6, 4, new() { ["maa-city"] = 2300, ["maa-omr"] = 2800, ["full"] = 4500 }, new KmRate(300, 24, 750, 5, 400)),
         new("tt", "Tempo Traveller (12 seats)", 12, 10, new() { ["maa-city"] = 4200, ["full"] = 7500, ["mbm"] = 8000 }, new KmRate(500, 34, 1500, 5, 400))]))!;
        var car = Base(InventoryCategory.Car, "Chennai cars: sedan, SUV or Tempo Traveller, routes + per km (Online)", "Chennai", null, 0, 365, 6, 0, BookingMode.Online,
            new JsonObject { ["vehicleType"] = "Sedan", ["model"] = "Toyota Etios", ["vehicleClass"] = "Standard", ["ac"] = "Yes", ["seats"] = "4", ["bags"] = "2", ["driverIncluded"] = "Yes",
                ["fuelPolicy"] = "Included", ["chauffeurLanguage"] = "English, Tamil", ["carAmenities"] = "Bottled water, USB charging, Flight monitoring" },
            [Img + "car.svg"], "Car rate card with every option: transfers (private, shared, return), hourly hire, a day trip with a guided price, extras, night charge, per-km trips and three vehicles.",
            "Car, driver, fuel, tolls, parking", "Night charge 22:00-06:00 (25%)", "Free cancellation up to 24 hours before pickup.");
        car.RateCardJson = RateCards.Serialize(card); car.NetPrice = RateCards.FromPrice(card);
        list.Add(car);
        var carOff = Base(InventoryCategory.Car, "Chennai outstation car | Innova Crysta per day (Offline)", "Chennai", "Pondicherry", 1, 180, 3, 3500, BookingMode.Offline,
            new JsonObject { ["vehicleType"] = "MUV", ["model"] = "Toyota Innova Crysta", ["seats"] = "6", ["bags"] = "4", ["rateType"] = "Per day (250 km)", ["driverIncluded"] = "Yes", ["extraKmRate"] = "INR 18 / km" },
            [Img + "car.svg"], "Plain car listing (no rate card), offline request.", "Driver, fuel", "Tolls, parking, driver bata", null);
        list.Add(carOff);

        // ---- Visa: rich product with express, sold online ----
        VisaDoc photo = new("Photograph", "White background, 35 x 45 mm, taken in the last 3 months", true);
        VisaDoc passport = new("Passport", "Front and back, valid 6 months from travel", true, true, true);
        VisaDoc pan = new("PAN card", "Front and back", true, true, true);
        var visaInfo = Visas.Normalize(new VisaInfo("United Arab Emirates", "Tourist", "Single", 58, 30, 4, 6400, 800, 6400, 600, true, 1, 2000, true,
            [photo, passport, pan, new("Return ticket", "Booking or PNR copy", false, false), new("Hotel booking", "For the whole stay", false, false)],
            ["Indian passport holders", "Under 18s travel with a parent"], "Embassy fee not refunded once submitted. Service fee refunded before submission.",
            [new("How long does it take?", "4 working days, 1 day with express.")], ["Delivered as a PDF by email"]))!;
        var visa = Base(InventoryCategory.Visa, "UAE Tourist e-Visa | 30 days, express (Online)", "United Arab Emirates", null, 0, 365, 500, Visas.Adult(visaInfo), BookingMode.Online,
            new JsonObject { ["country"] = "United Arab Emirates", ["visaType"] = "Tourist", ["entry"] = "Single", ["stayDuration"] = "30 days", ["processingTime"] = "4 working days" },
            [Img + "passport.svg"], "Visa with adult / child fees, express, documents with front / back, the visa tracker.", "Visa fee, service fee", "Insurance", visaInfo.RejectionPolicy);
        visa.VisaJson = Visas.Serialize(visaInfo);
        list.Add(visa);

        // ---- Activity and sightseeing: slots, ticket types, stops ----
        Inventory Tour(InventoryCategory cat, string title, string city, decimal adult, BookingMode mode, string[] imgs, string category, string[] stops)
        {
            var p = new PackageInfo($"{title}: a test tour with time slots, ticket types and stops.", ["Hotel pickup", "Expert guide", "Skip the line"], [category], "Tour", null, null,
                [new PackageDestination(city, null, "India")], null, null, "Up to 20", "Easy", false, true, false, false, false, null, null,
                [new PackageAddon("t1", "Hotel pickup and drop", "From central hotels", 300)], null, null, null, false,
                [new PackageFaq("Is pickup included?", "Add hotel pickup when you book.")], ["Wear comfortable shoes"], "Test",
                category, "4 hours", ["English", "Hindi", "Tamil"], $"{city} city centre", true, $"Central {city}",
                stops.Select((s, k) => new TourStop(s, "45 min", $"Time at {s}.", null, k % 2 == 0)).ToList(),
                [new TourTicket("t1", "Adult", "12+", adult), new TourTicket("t2", "Child", "3-11", Math.Round(adult * 0.6m)), new TourTicket("t3", "Senior", "60+", Math.Round(adult * 0.8m))],
                [new TourSlot("s1", "09:00", 20, "Morning"), new TourSlot("s2", "15:00", 15, "Afternoon")], true, true, true, 24);
            var i = Base(cat, title, city, null, 1, 120, 300, adult, mode, new JsonObject { ["duration"] = "4 hours", ["meetingPoint"] = $"{city} city centre" }, imgs,
                "Tour with time slots, ticket types, stops and an add-on.", "Guide, entry tickets", "Food", "Free cancellation up to 24 hours before.");
            i.PackageJson = Packages.Serialize(Packages.Normalize(p));
            return i;
        }
        list.Add(Tour(InventoryCategory.Activity, "Mahabalipuram Surfing Lesson (Online)", "Mahabalipuram", 2200, BookingMode.Online, [Img + "beach.svg"], "Water sports", ["Covelong beach", "Surf school"]));
        list.Add(Tour(InventoryCategory.Sightseeing, "Chennai Heritage City Tour (Request only)", "Chennai", 1500, BookingMode.RequestOnly, [Img + "temple.svg", Img + "city-night.svg"], "City tour",
            ["Kapaleeshwarar Temple", "Fort St. George", "Marina Beach", "San Thome Basilica"]));

        // ---- Helicopter: per person or the whole helicopter privately ----
        list.Add(Base(InventoryCategory.Helicopter, "Kodaikanal Joy Ride | 15 min, per person or private (Online)", "Kodaikanal Helipad", "Kodaikanal", 1, 180, 40, 6500, BookingMode.Online,
            new JsonObject { ["operator"] = "Test Heli", ["helipad"] = "Kodaikanal", ["tripType"] = "Joy ride", ["flightDuration"] = "15 min", ["weightLimit"] = "Up to 5 persons per flight",
                ["privatePrice"] = "30000", ["privateSeats"] = "5" },
            [Img + "helicopter.svg"], "Per person (INR 6,500) or the whole helicopter privately (INR 30,000, up to 5).", "Flight, safety briefing", "Transfers", "Full refund if cancelled for weather."));
        list.Add(Base(InventoryCategory.Helicopter, "Kedarnath Charter | Phata (Offline)", "Phata", "Kedarnath", 20, 90, 18, 8200, BookingMode.Offline,
            new JsonObject { ["operator"] = "Test Heli", ["helipad"] = "Phata", ["tripType"] = "Round trip", ["flightDuration"] = "8 min each way" },
            [Img + "helicopter.svg", Img + "temple.svg"], "Offline helicopter request.", "Return flight", "Darshan fees", null));

        // ---- Cruise ----
        var cruise = Cruises.Normalize(new CruiseInfo("Test Cruise Line", "Test Explorer", 3, "Bay of Bengal", "Chennai",
            [new(1, "Chennai", "India", null, "18:00", false, "Board from 13:00, sail at sunset.", Img + "cruise.svg", ["Reach the port by 14:00"]),
             new(2, "At sea", null, null, null, true, "Pools, shows and the spa.", null, null),
             new(3, "Trincomalee", "Sri Lanka", "09:00", "17:00", false, "Beaches and the Koneswaram temple.", Img + "beach.svg", ["Passport needed ashore"]),
             new(4, "Chennai", "India", "08:00", null, false, "Disembark after breakfast.", null, null)],
            [new("I1", "Interior", "Interior", "Inside cabin.", 140, "Decks 4-6", 4, "/demo/cabin-interior.svg", ["TV"]), new("O1", "Ocean View", "Ocean View", "Window to the sea.", 170, "Decks 5-7", 4, "/demo/cabin-oceanview.svg", ["Sea view"]),
             new("B1", "Balcony", "Balcony", "Private balcony.", 190, "Decks 7-9", 4, "/demo/cabin-balcony.svg", ["Balcony"]), new("S1", "Suite", "Suite", "Large suite.", 300, "Deck 9", 4, "/demo/cabin-suite.svg", ["Butler"])],
            new[] { 14, 28, 42 }.Select((x, k) => new CruiseSailing("", D.AddDays(x), [new("I1", 21000 + k * 500, 38000, 9500, 6500, 10), new("O1", 25500 + k * 500, 46000, 10500, 6500, 8),
                new("B1", 31900 + k * 500, 57000, 11500, 7500, 6), new("S1", 59000, null, 14000, 9000, 2)])).ToList(),
            PortCharges: 3500, Gratuities: 1500, ShipImage: Img + "cruise.svg", Highlights: ["Trincomalee beaches", "A day at sea"], Included: ["Cabin", "All meals", "Shows"],
            NotIncluded: ["Shore excursions", "Drinks"], DepositPercent: 25, FinalPaymentDays: 30, Cancellation: [new(60, 0), new(30, 50), new(0, 100)],
            PassportRequired: true, VisaNote: "Sri Lanka ETA needed to go ashore.", ChildMaxAge: 11, DressCode: "Smart casual"))!;
        var ci = Base(InventoryCategory.Cruise, "3-Night Chennai - Trincomalee Cruise (Online)", "Chennai", "Bay of Bengal", 14, 42, Cruises.SellableCabins(cruise), Cruises.FromCabin(cruise), BookingMode.Online,
            new JsonObject { ["cruiseLine"] = "Test Cruise Line", ["shipName"] = "Test Explorer", ["cabinType"] = "Interior", ["nights"] = "3", ["ports"] = "Chennai, Trincomalee" },
            [Img + "cruise.svg"], "Cruise with sail dates, four cabin categories, per-person fares, 3rd / 4th guest and child prices.", "Cabin, meals, shows", "Excursions, drinks", null);
        ci.CruiseJson = Cruises.Serialize(cruise); ci.StartDate = Cruises.Upcoming(cruise).First().Date; ci.EndDate = cruise.Sailings[^1].Date;
        list.Add(ci);

        // ---- Event: seated rows, tables and standing, two shows ----
        var ev = Events.Normalize(new EventInfo("Concert", "Test Live", "Music Academy Hall", "TTK Road", "Chennai", "Auditorium",
            [new("PS", "Premium seats", "Seated", "#f29f05", 15, 8, 70, 22, 2500, Rows: 5, SeatsPerRow: 20, Curved: true, FirstRow: "A", AisleAfter: [10], Wheelchair: ["PS-A1"], Blocked: ["PS-E10"]),
             new("VT", "VIP tables", "Tables", "#c9a227", 15, 34, 70, 20, 6000, Tables: 6, SeatsPerTable: 4),
             new("GA", "Standing", "Standing", "#124e78", 15, 58, 70, 30, 900, Capacity: 300)],
            [new("", D.AddDays(15).AddHours(19), "18:00", "21:30"), new("", D.AddDays(16).AddHours(19), "18:00", "21:30", Prices: new() { ["PS"] = 2800 })],
            "Stage", 13.0418, 80.2585, "Tamil, English", "All ages", "2 hours 30 min",
            [new("Test Band", "Headliner", null)], [new("18:00", "Doors"), new("19:00", "Show")], ["Two shows", "Seated, tables and standing"], ["Carry ID"],
            [new("Are seats numbered?", "Yes, pick your seat.")], Img + "jazz.svg", D.AddDays(5), 15, 4, 10, MaxPerOrder: 10, HoldMinutes: 10))!;
        var shows = Events.Upcoming(ev).ToList();
        var evi = Base(InventoryCategory.Event, "Chennai Live Concert | seats, tables, standing (Online)", "Chennai", "Music Academy Hall", 0, 0, Events.SellablePerShow(ev) * shows.Count, ev.Sections.Min(s => s.Price), BookingMode.Online,
            new JsonObject { ["eventType"] = ev.EventType, ["venue"] = ev.VenueName, ["language"] = ev.Language, ["ageLimit"] = ev.AgeLimit, ["duration"] = ev.Duration },
            [ev.Banner!], "Event with a seat map, tables, standing, two shows, early bird and group offers.", "Entry, e-ticket with QR", null, "Non-refundable.");
        evi.StartDate = shows[0].Start.Date; evi.EndDate = ev.Shows[^1].Start.Date; evi.EventJson = Events.Serialize(ev);
        list.Add(evi);

        // ---- A second listing for every product that has only one (owner: "need multiple inventory") ----
        var bus2Info = Buses.Normalize(busInfo with { Layout = "2+2 Seater" })!;
        var bus2 = Base(InventoryCategory.Bus, "Chennai → Madurai | Non-AC Seater (Offline)", "Chennai", "Madurai", 1, 30, 0, 0, BookingMode.Offline,
            new JsonObject { ["operator"] = "Test Travels", ["busType"] = "Non-AC Seater", ["departureTime"] = "22:00", ["arrivalTime"] = "06:00", ["boardingPoint"] = "Chennai Koyambedu", ["droppingPoint"] = "Madurai Mattuthavani" },
            [Img + "bus.svg"], "Bus seats on an offline request: the seller confirms.", "Seat, water", "Meals", "Non-refundable within 24 hours of departure.");
        bus2.UseRateCalendar = true; bus2.BusJson = Buses.Serialize(bus2Info);
        for (var day = D.AddDays(1); day <= D.AddDays(30); day = day.AddDays(1)) bus2.Rates.Add(new InventoryRate { Date = day, NetPrice = busPrice, TotalQuantity = busSeats, AvailableQuantity = busSeats });
        MarketService.RecalcCalendarSummary(bus2);
        list.Add(bus2);

        var sgInfo = Visas.Normalize(new VisaInfo("Singapore", "Tourist", "Multiple", 63, 30, 5, 2200, 800, 2200, 600, false, null, null, true,
            [photo, passport, new("Bank statement", "Last 3 months, stamped", true), new("Cover letter", "Purpose and dates of travel", true)],
            ["Indian passport holders"], "Fees are not refunded once submitted.", [], null))!;
        var visa2 = Base(InventoryCategory.Visa, "Singapore Tourist e-Visa | 30 days (Offline)", "Singapore", null, 0, 365, 300, Visas.Adult(sgInfo), BookingMode.Offline,
            new JsonObject { ["country"] = "Singapore", ["visaType"] = "Tourist", ["entry"] = "Multiple", ["stayDuration"] = "30 days", ["processingTime"] = "5 working days" },
            [Img + "passport.svg"], "Visa on an offline request (no express).", "Visa fee, service fee", "Insurance", sgInfo.RejectionPolicy);
        visa2.VisaJson = Visas.Serialize(sgInfo);
        list.Add(visa2);

        list.Add(Tour(InventoryCategory.Activity, "Pondicherry Scuba Dive (Offline)", "Pondicherry", 5500, BookingMode.Offline, [Img + "underwater.svg"], "Water sports", ["Temple reef", "Dive centre"]));
        list.Add(Tour(InventoryCategory.Sightseeing, "Kanchipuram Temples Day Tour (Online)", "Kanchipuram", 1800, BookingMode.Online, [Img + "temple.svg"], "Heritage",
            ["Ekambareswarar Temple", "Kailasanathar Temple", "Silk weavers' street"]));

        var ci2 = Base(InventoryCategory.Cruise, "3-Night Chennai - Trincomalee Cruise, group cabins (Offline)", "Chennai", "Bay of Bengal", 14, 42, Cruises.SellableCabins(cruise), Cruises.FromCabin(cruise), BookingMode.Offline,
            new JsonObject { ["cruiseLine"] = "Test Cruise Line", ["shipName"] = "Test Explorer", ["cabinType"] = "Interior", ["nights"] = "3", ["ports"] = "Chennai, Trincomalee" },
            [Img + "cruise.svg"], "The same sailing sold as an offline request for groups.", "Cabin, meals, shows", "Excursions, drinks", null);
        ci2.CruiseJson = ci.CruiseJson; ci2.StartDate = ci.StartDate; ci2.EndDate = ci.EndDate;
        list.Add(ci2);

        var fest = Events.Normalize(ev with
        {
            EventType = "Festival", VenueName = "Island Grounds", VenueKind = "Open ground",
            Sections = [new("FP", "Fan pit", "Standing", "#f29f05", 25, 8, 50, 18, 1999, Capacity: 300), new("GA", "General admission", "Standing", "#124e78", 15, 30, 70, 50, 799, Capacity: 1500)],
            Shows = [new("", D.AddDays(30).AddHours(17), "16:00", "23:00")],
        })!;
        var fshows = Events.Upcoming(fest).ToList();
        var ev2 = Base(InventoryCategory.Event, "Chennai Music Festival | standing only (Offline)", "Chennai", "Island Grounds", 0, 0, Events.SellablePerShow(fest) * fshows.Count, fest.Sections.Min(x => x.Price), BookingMode.Offline,
            new JsonObject { ["eventType"] = "Festival", ["venue"] = "Island Grounds", ["language"] = "Tamil, English", ["ageLimit"] = "All ages", ["duration"] = "7 hours" },
            [Img + "party.svg"], "Open-ground festival, standing only, offline request.", "Entry wristband", null, "Non-refundable.");
        ev2.StartDate = fshows[0].Start.Date; ev2.EndDate = fest.Shows[^1].Start.Date; ev2.EventJson = Events.Serialize(fest);
        list.Add(ev2);
        return list;
    }

    // ---------------- Bookings (through the real booking service) ----------------
    private async Task<(int, List<string>)> BookingsAsync(int buyerId)
    {
        var n = 0; var skipped = new List<string>();
        async Task<Booking?> Book(string title, int qty, int inDays, int? nights = null, RateSelection? rate = null)
        {
            var inv = await db.Inventories.AsNoTracking().FirstOrDefaultAsync(i => i.Title == Prefix + title);
            if (inv == null) { skipped.Add($"{title}: not found"); return null; }
            try
            {
                var names = new[] { "Priya Sharma", "Rahul Verma", "Anjali Nair", "Karan Mehta" };
                var b = await market.CreateBookingAsync(buyerId, new CreateBookingRequest(inv.Id, qty, D.AddDays(inDays), names.Take(Math.Clamp(qty, 1, 4)).Select(x => new TravellerDto(x, 32, null, null)).ToList(),
                    names[0], "9000000300", null, nights, false, rate));
                n++;
                return b;
            }
            catch (AppException ex) { db.ChangeTracker.Clear(); skipped.Add($"{title}: {ex.Message}"); return null; }
        }
        await Book("DEL → DXB Series fare | IndiGo 6E 1461 (Online)", 2, 20);
        var off = await Book("MAA → BOM Group block | Air India AI 572 (Offline)", 3, 15);
        if (off is { Status: BookingStatus.Pending })
            try { await market.ConfirmAsync(off.Id, S.Id, "Confirmed. PNR sent.", "AI-TEST1", "E-ticket AI-TEST1", null); }
            catch (AppException ex) { db.ChangeTracker.Clear(); skipped.Add("confirm: " + ex.Message); }
        await Book("BLR → SIN Special fare | Singapore Airlines SQ 511 (Request only)", 2, 25);
        await Book("Mahabalipuram Surfing Lesson (Online)", 3, 6, rate: new RateSelection("tour", false, [], Tour: new TourPick("s1", new() { ["t1"] = 2, ["t2"] = 1 })));
        await Book("UAE Tourist e-Visa | 30 days, express (Online)", 2, 20, rate: new RateSelection("visa", false, [], Visa: new VisaPick(2, 0, true)));
        return (n, skipped);
    }

    // ---------------- Insurance and rail (25 Nov 2026), added once on top of the pair (marker demo.allproducts.insrail) ----------------
    private const string InsRailMarker = "demo.allproducts.insrail";
    public async Task<bool> InsRailAlreadyAsync() => await db.SiteSettings.AnyAsync(s => s.Key == InsRailMarker) || !await db.Users.AnyAsync(u => u.Email == SellerEmail);

    public async Task<List<string>> RunInsuranceRailAsync()
    {
        if (await db.SiteSettings.AnyAsync(s => s.Key == InsRailMarker)) throw new AppException("Insurance and rail test listings were already added.");
        S = await db.Users.FirstOrDefaultAsync(u => u.Email == SellerEmail) ?? throw new AppException($"{SellerEmail} is not on this server.");
        // A test licence, verified, so the plans are visible to the other test agencies.
        S.InsuranceLicence ??= "TEST-IRDAI-CA0000"; S.InsuranceLicenceType ??= "IRDAI corporate agent"; S.InsuranceInsurer ??= "Demo Assure General Insurance"; S.InsuranceVerifiedAt ??= DateTime.UtcNow;
        JsonObject Ins(string plan, string region, string sum, InsuranceRates r) => new()
        {
            ["insurer"] = "Demo Assure General Insurance", ["planType"] = plan, ["region"] = region, ["sumInsured"] = sum,
            ["coverHighlights"] = "Medical expenses incl. COVID-19, emergency evacuation, trip delay and cancellation, baggage loss, passport loss, personal liability",
            ["claimContact"] = "claims@demo-assure.example · 24x7 +91 22 0000 0000", [InsuranceRail.RatesKey] = Json.Serialize(r),
        };
        var world = new InsuranceRates([7, 15, 30, 60, 90, 180], [40, 60, 70, 80],
            [[520, 780, 1450, 2300], [760, 1120, 2100, 3400], [1180, 1760, 3300, 5200], [2050, 3050, 5700, 0], [2800, 4150, 7800, 0], [4600, 6900, 0, 0]]);
        var schengen = new InsuranceRates([7, 15, 30, 90], [60, 70, 80], [[650, 1300, 2100], [950, 1900, 3100], [1500, 3000, 4800], [3200, 6400, 0]]);
        JsonObject Rl(string op, string type, string countries, string cls, List<RailOption> o) => new()
        {
            ["operator"] = op, ["passType"] = type, ["countries"] = countries, ["travelClass"] = cls, ["passFormat"] = "Mobile pass", ["validity"] = "Activate within 11 months",
            [InsuranceRail.OptionsKey] = Json.Serialize(o),
        };
        var list = new List<Inventory>
        {
            Base(InventoryCategory.Insurance, "Travel Shield Worldwide | single trip (Online)", null, "Worldwide excl. USA / Canada", 0, 365, 1000, 520, BookingMode.Online,
                Ins("Single trip", "Worldwide excl. USA / Canada", "USD 50,000", world), [Img + "plane.svg"], "Single-trip travel insurance, priced per traveller by trip length and age. Policy PDF on the booking.",
                "Medical cover USD 50,000, trip delay, baggage loss", "Pre-existing diseases (unless declared)", "Free cancellation before the travel start date."),
            Base(InventoryCategory.Insurance, "Schengen Visa Insurance | EUR 30,000 (Request only)", null, "Schengen", 0, 365, 1000, 650, BookingMode.RequestOnly,
                Ins("Single trip", "Schengen", "EUR 30,000", schengen), [Img + "plane.svg"], "Meets the Schengen visa requirement (EUR 30,000 medical, repatriation). The agency confirms and sends the policy.",
                "Medical EUR 30,000, repatriation", "Adventure sports", null),
            Base(InventoryCategory.Rail, "Eurail Global Pass | 33 countries (Online)", "Europe", "33 countries", 0, 330, 200, 17500, BookingMode.Online,
                Rl("Eurail", "Global pass", "33 European countries", "Both", [
                    new("g4-2", "4 travel days in 1 month", "2nd class", 23000, 17500, 20700, 0),
                    new("g7-2", "7 travel days in 1 month", "2nd class", 31000, 23500, 27900, 0),
                    new("g4-1", "4 travel days in 1 month", "1st class", 30000, 23000, 27000, 0),
                ]), [Img + "plane.svg"], "Mobile pass. Children 4-11 travel free with an adult (enter them as children).", "Mobile pass, travel days as chosen", "Seat reservations on high-speed trains", "Refundable before activation, 15% fee."),
            Base(InventoryCategory.Rail, "Swiss Travel Pass | 3 consecutive days (Offline)", "Switzerland", "Switzerland", 0, 330, 100, 21000, BookingMode.Offline,
                Rl("Swiss Travel System", "One country pass", "Switzerland", "2nd class", [
                    new("s3-2", "3 consecutive days", "2nd class", 21000, 14800, null, 0),
                    new("s3-1", "3 consecutive days", "1st class", 33500, 23600, null, 0),
                ]), [Img + "plane.svg"], "Unlimited trains, buses and boats; free museums. The agency confirms and sends the pass.", "Unlimited travel, museums", "Mountain excursions beyond the discount", null),
        };
        foreach (var i in list) i.PurchaseCost = null;
        db.Inventories.AddRange(list);
        db.SiteSettings.Add(new SiteSetting { Key = InsRailMarker, Value = DateTime.UtcNow.ToString("O") });
        await db.SaveChangesAsync();
        return [$"{list.Count} insurance and rail listings for {S.AgencyName}"];
    }

    // ---------------- Charter and MICE (25 Nov 2026), added once on top of the pair (marker demo.allproducts.chartermice) ----------------
    private const string CharterMiceMarker = "demo.allproducts.chartermice";
    public async Task<bool> CharterMiceAlreadyAsync() => await db.SiteSettings.AnyAsync(s => s.Key == CharterMiceMarker) || !await db.Users.AnyAsync(u => u.Email == SellerEmail);

    public async Task<List<string>> RunCharterMiceAsync()
    {
        if (await db.SiteSettings.AnyAsync(s => s.Key == CharterMiceMarker)) throw new AppException("Charter and MICE test listings were already added.");
        S = await db.Users.FirstOrDefaultAsync(u => u.Email == SellerEmail) ?? throw new AppException($"{SellerEmail} is not on this server.");
        JsonObject Ch(string type, string op, string model, string cap, string crew, CharterTerms t) => new()
        {
            ["charterType"] = type, ["operator"] = op, ["model"] = model, ["capacity"] = cap, ["crew"] = crew, [CharterMice.TermsKey] = Json.Serialize(t),
        };
        var list = new List<Inventory>
        {
            Base(InventoryCategory.Charter, "Private jet | Mumbai base, per hour (Request only)", "Mumbai (BOM)", null, 1, 365, 2, 210000, BookingMode.RequestOnly,
                Ch("Private jet", "Demo Air Charters", "Citation XLS+", "8 guests", "2 pilots + 1 cabin crew",
                    new CharterTerms("hour", 2, 12, 8, [new("cat", "Premium catering", 3500, "guest"), new("fuel", "Fuel surcharge", 18000, "unit"), new("lounge", "Private lounge + fast track", 25000, "booking")])),
                [Img + "plane.svg"], "Light-medium jet for up to 8 guests, India and nearby countries. Flying time billed per hour, minimum 2 hours. Positioning and night halt as quoted.",
                "Aircraft, crew, landing and parking at base", "Overseas permits, de-icing", "Free cancellation up to 7 days; 50% after."),
            Base(InventoryCategory.Charter, "Helicopter charter | Dubai, per hour (Offline)", "Dubai", null, 1, 365, 1, 14500, BookingMode.Offline,
                Ch("Helicopter", "Demo Heli Dubai", "Bell 407", "5 guests", "1 pilot",
                    new CharterTerms("hour", 1, 6, 5, [new("photo", "Aerial photographer", 1500, "booking")])),
                [Img + "helicopter.svg"], "Whole helicopter for your own route: city, Palm, desert. Per flying hour.", "Pilot, fuel, landing", "Transfers to the helipad", null),
            Base(InventoryCategory.Charter, "Luxury yacht 75 ft | Dubai Marina, per hour (Online)", "Dubai Marina", null, 0, 365, 2, 4200, BookingMode.Online,
                Ch("Yacht", "Demo Yachts", "75 ft motor yacht", "35 guests", "Captain + 3 crew",
                    new CharterTerms("hour", 2, 8, 35, [new("bbq", "BBQ dinner", 160, "guest"), new("deco", "Birthday decoration", 750, "booking"), new("jet", "Jet ski", 450, "unit")])),
                [Img + "cruise.svg", Img + "dubai.svg"], "Private yacht from Dubai Marina past the Palm and Atlantis. Soft drinks and water included.", "Captain, crew, soft drinks, fuel", "Food unless chosen", "Free cancellation up to 48 hours."),
            Base(InventoryCategory.Charter, "Coach 45 seater with driver | Chennai, per day (Online)", "Chennai", null, 0, 365, 4, 14000, BookingMode.Online,
                Ch("Coach / bus", "Demo Coaches", "Volvo 45 seater AC", "45 guests", "Driver + helper",
                    new CharterTerms("day", 1, 15, 45, [new("guide", "Tour guide", 2500, "unit"), new("water", "Water bottles", 20, "guest")])),
                [Img + "bus.svg"], "Full-day coach with driver, 300 km / 12 hours a day, for weddings, groups and MICE.", "Driver, fuel up to 300 km a day", "Tolls, parking, driver night halt outside the city", null),
        };
        // MICE: a conference package (programme day by day, per delegate, minimum group) and an incentive trip.
        var miceDays = new List<PackageDay>
        {
            new(1, "Arrival, registration & welcome dinner", "Airport transfers, check-in, registration desk, welcome dinner with live band.", null, "Goa",
                [new("Arrival", "Goa Airport (GOX)", "Resort", "On arrival", "Coach, AC", false, 45, 30, "Group meet & greet with placards")], new(false, false, true),
                new("Sea Breeze Convention Resort", 5, "Deluxe room (twin sharing)", 2, "Candolim"), null, ["Registration", "Welcome dinner"], Coach: "Group coach", Guide: "Event manager"),
            new(2, "Conference day", "Full-day conference in the ballroom (theatre set-up, 300), two tea breaks, lunch, gala awards night.", null, "Goa", null, new(true, true, true), null, null,
                ["Conference sessions", "Gala awards night"], Items: [new("Meeting hall", "Private", "AV technician", false, "Ballroom, theatre 300, stage, LED wall, 4 mics")]),
            new(3, "Team building & departure", "Beach team-building games, lunch, airport drop.", null, "Goa",
                [new("Departure", "Resort", "Goa Airport (GOX)", "15:00", "Coach, AC", false, 45, 30, null)], new(true, true, false), null, null, ["Beach team building"],
                Items: [new("Activity", "Private", "Facilitator", true, "Beach Olympics, 2 hours")]),
        };
        var micePkg = new PackageInfo("A 3-day conference in Goa: ballroom for 300, gala awards night, team building. Priced per delegate, minimum 50.",
            ["Ballroom for 300 with LED wall", "Gala awards night", "Beach team building"], ["MICE", "Conference", "Test"], "Domestic",
            2, 3, [new("Goa", "Goa", "India")], 5, "5 star", "18+", "Easy",
            false, false, true, false, false, "All meals, 2 tea breaks a day", miceDays,
            [new("m1", "Branding package", "Stage backdrop, standees, lanyards", 450), new("m2", "Photographer + video", "Both days", 300)],
            null, null, 10, true,
            [new("Can we change the set-up?", "Yes: theatre, classroom, cluster or banquet, tell us in the booking notes.")],
            ["Share the delegate list 7 days before"], "Test: MICE",
            Payments: [new("Advance", 50, null), new("Balance", 50, 15)], Cancellation: [new(45, 75), new(30, 50), new(15, 0)]);
        var conf = Base(InventoryCategory.Mice, "Goa Conference | 2N/3D, per delegate, min 50 (Request only)", "Goa", "Goa", 20, 300, 400, 18500, BookingMode.RequestOnly,
            new JsonObject { ["miceType"] = "Conference", ["venue"] = "Sea Breeze Convention Resort", ["hallCapacity"] = "300 theatre / 180 banquet", ["hallSetup"] = "Theatre",
                ["av"] = "Included", ["rooms"] = "2 nights, twin sharing", ["duration"] = "2 Nights / 3 Days", [CharterMice.MinGroupKey] = "50" },
            [Img + "beach.svg", Img + "resort.svg", Img + "party.svg"], "Conference package with every MICE detail: hall, AV, meals, gala night, transfers.",
            "Rooms, all meals, ballroom with AV, gala night, transfers", "Flights, alcohol, GST on extras", "As per the cancellation schedule.");
        conf.PackageJson = Packages.Serialize(Packages.Normalize(micePkg));
        list.Add(conf);
        var incentive = Base(InventoryCategory.Mice, "Dubai Incentive Trip | 4N/5D, per delegate, min 20 (Offline)", "Dubai", "Dubai", 30, 300, 200, 68500, BookingMode.Offline,
            new JsonObject { ["miceType"] = "Incentive trip", ["venue"] = "Downtown 4 star", ["hallCapacity"] = "120 banquet", ["hallSetup"] = "Banquet", ["av"] = "On request",
                ["rooms"] = "4 nights, twin sharing", ["duration"] = "4 Nights / 5 Days", [CharterMice.MinGroupKey] = "20" },
            [Img + "dubai.svg", Img + "camel.svg"], "Reward trip for top performers: desert safari, dhow dinner, awards night.", "Hotel, meals, visa, tours, awards night", "Flights", null);
        incentive.PackageJson = Packages.Serialize(Packages.Normalize(micePkg with
        {
            Overview = "Incentive trip for top performers in Dubai: desert safari, dhow cruise dinner, Burj Khalifa and an awards night.", PackageType = "International",
            Destinations = [new("Dubai", null, "United Arab Emirates")], Nights = 4, Days = 5, VisaRequired = true, PassportRequired = true, Visa = "Included",
        }));
        list.Add(incentive);
        foreach (var i in list) i.PurchaseCost = null;
        db.Inventories.AddRange(list);
        db.SiteSettings.Add(new SiteSetting { Key = CharterMiceMarker, Value = DateTime.UtcNow.ToString("O") });
        await db.SaveChangesAsync();
        return [$"{list.Count} charter and MICE listings for {S.AgencyName}"];
    }

    // ---------------- Airport services (26 Nov 2026), added once on top of the pair (marker demo.allproducts.airport) ----------------
    private const string AirportMarker = "demo.allproducts.airport";
    public async Task<bool> AirportAlreadyAsync() => await db.SiteSettings.AnyAsync(s => s.Key == AirportMarker) || !await db.Users.AnyAsync(u => u.Email == SellerEmail);

    /// <summary>One manual airport-service listing (meet &amp; greet on arrival at Dubai) for the all-products seller; live Airssist packages come from the API.</summary>
    public async Task<List<string>> RunAirportAsync()
    {
        if (await db.SiteSettings.AnyAsync(s => s.Key == AirportMarker)) throw new AppException("Airport-service test listings were already added.");
        S = await db.Users.FirstOrDefaultAsync(u => u.Email == SellerEmail) ?? throw new AppException($"{SellerEmail} is not on this server.");
        var meet = Base(InventoryCategory.AirportService, "Dubai Airport Meet & Greet | arrival, per person (Online)", "Dubai (DXB)", null, 0, 365, 500, 2900, BookingMode.Online,
            new JsonObject
            {
                ["serviceType"] = "Arrival", ["serviceLevel"] = "Meet & greet", ["terminal"] = "1, 2, 3", ["includes"] = "Greeter at the aircraft door, fast-track immigration, porter to the car",
                ["meetingPoint"] = "Aircraft door / air bridge with a name board", ["duration"] = "Up to 90 minutes", ["maxLuggage"] = "2 bags per person", ["languages"] = "English, Hindi, Arabic",
            },
            [Img + "dubai.svg"], "Personal meet & greet on arrival at Dubai International: greeter at the aircraft door, fast-track immigration and a porter to your car.",
            "Greeter, fast-track immigration, porter for 2 bags", "Lounge, transfers", "Free cancellation up to 24 hours before the flight.");
        meet.PurchaseCost = null;
        db.Inventories.Add(meet);
        db.SiteSettings.Add(new SiteSetting { Key = AirportMarker, Value = DateTime.UtcNow.ToString("O") });
        await db.SaveChangesAsync();
        return [$"1 airport-service listing for {S.AgencyName}"];
    }

    // ---------------- A sports event (26 Nov 2026, Sports Events 365), added once on top of the pair (marker demo.allproducts.sports) ----------------
    private const string SportsMarker = "demo.allproducts.sports";
    public async Task<bool> SportsAlreadyAsync() => await db.SiteSettings.AnyAsync(s => s.Key == SportsMarker) || !await db.Users.AnyAsync(u => u.Email == SellerEmail);

    /// <summary>One manual sports event (cricket, standing + stand seats) with the sport / tournament / team fields, so own events filter like live Sports Events 365 events.</summary>
    public async Task<List<string>> RunSportsAsync()
    {
        if (await db.SiteSettings.AnyAsync(s => s.Key == SportsMarker)) throw new AppException("The sports test listing was already added.");
        S = await db.Users.FirstOrDefaultAsync(u => u.Email == SellerEmail) ?? throw new AppException($"{SellerEmail} is not on this server.");
        var ev = Events.Normalize(new EventInfo("Sports", "Test Cricket Club", "MA Chidambaram Stadium", "Chepauk", "Chennai", "Stadium",
            [new("PV", "Pavilion stand", "Standing", "#f29f05", 15, 8, 70, 30, 1500, Capacity: 400), new("GA", "General stand", "Standing", "#124e78", 15, 45, 70, 40, 600, Capacity: 2000)],
            [new("", D.AddDays(21).AddHours(14), "12:30", "22:30")],
            "Pitch", 13.0628, 80.2793, "Tamil, English", "All ages", "8 hours",
            [new("Chennai Kings XI", "Home", null), new("Mumbai Mariners XI", "Away", null)], [new("12:30", "Gates open"), new("14:00", "First ball")],
            ["Day-night T20 club final", "Standing stands"], ["Carry ID", "No outside food"], [], Img + "city-night.svg", null, null, null, null, MaxPerOrder: 8, HoldMinutes: 10))!;
        var shows = Events.Upcoming(ev).ToList();
        var inv = Base(InventoryCategory.Event, "Chennai Kings XI vs Mumbai Mariners XI | club T20 final (Online)", "Chennai", "MA Chidambaram Stadium", 0, 0, Events.SellablePerShow(ev) * shows.Count,
            ev.Sections.Min(x => x.Price), BookingMode.Online,
            new JsonObject
            {
                ["eventType"] = "Sports", ["venue"] = ev.VenueName, ["language"] = ev.Language, ["ageLimit"] = ev.AgeLimit, ["duration"] = ev.Duration,
                ["sport"] = "Cricket", ["tournament"] = "Test Club T20 League", ["homeTeam"] = "Chennai Kings XI", ["awayTeam"] = "Mumbai Mariners XI",
            },
            [ev.Banner!], "A club cricket final sold by the agency itself (own listing, standing stands), next to live Sports Events 365 events in Search → Events.", "Entry, e-ticket with QR", null, "Non-refundable.");
        inv.StartDate = shows[0].Start.Date; inv.EndDate = ev.Shows[^1].Start.Date; inv.EventJson = Events.Serialize(ev);
        db.Inventories.Add(inv);
        db.SiteSettings.Add(new SiteSetting { Key = SportsMarker, Value = DateTime.UtcNow.ToString("O") });
        await db.SaveChangesAsync();
        return [$"1 sports event listing for {S.AgencyName}"];
    }
    // ---------------- Connecting flights (26 Nov 2026), added once on top of the pair (marker demo.allproducts.connections) ----------------
    private const string ConnectionsMarker = "demo.allproducts.connections";
    public async Task<bool> ConnectionsAlreadyAsync() => await db.SiteSettings.AnyAsync(s => s.Key == ConnectionsMarker) || !await db.Users.AnyAsync(u => u.Email == SellerEmail);

    /// <summary>Two connecting flights: DEL → SIN via Dubai (1 connection) and BOM → JFK via Dubai and London (2 connections); layovers, stops and
    /// the whole journey's time are worked out from the legs like a seller's save (<see cref="FlightMaster.FillAttributes"/>).</summary>
    public async Task<List<string>> RunConnectionsAsync()
    {
        if (await db.SiteSettings.AnyAsync(s => s.Key == ConnectionsMarker)) throw new AppException("Connecting flight test listings were already added.");
        S = await db.Users.FirstOrDefaultAsync(u => u.Email == SellerEmail) ?? throw new AppException($"{SellerEmail} is not on this server.");
        Inventory Conn(string title, string from, string to, int startIn, int qty, decimal net, BookingMode mode, string airline, string no, string dep, string arr, string fare, FlightLeg[] legs, string description)
        {
            var attrs = new JsonObject
            {
                ["airline"] = airline, ["flightNumber"] = no, ["departureTime"] = dep, ["arrivalTime"] = arr, ["aircraft"] = "Boeing 777-300ER",
                ["cabinClass"] = "Economy", ["baggage"] = "30 kg + 7 kg cabin", ["fareType"] = fare, ["tripType"] = "One way", ["refundable"] = "Non-refundable",
                [FlightMaster.LegsKey] = Json.Serialize(legs.ToList()),
            };
            FlightMaster.FillAttributes(attrs, from, to, D.AddDays(startIn));
            return Base(InventoryCategory.Airline, title, from, to, startIn, startIn, qty, net, mode, attrs, [Img + "plane.svg", Img + "dubai.svg"], description,
                "Taxes, 30 kg baggage, meals on board", "Transit visa if your passport needs one", "Non-refundable. Name change up to 72 hours before.");
        }
        var list = new List<Inventory>
        {
            Conn("DEL → SIN via DXB | Emirates EK 511 + EK 354 (Online)", "New Delhi (DEL)", "Singapore (SIN)", 22, 30, 24500, BookingMode.Online,
                "Emirates", "EK 511", "04:15", "20:10", "Series fare",
                [new("EK 511", "Emirates", "New Delhi (DEL)", "Dubai (DXB)", "04:15", "06:35"), new("EK 354", "Emirates", "Dubai (DXB)", "Singapore (SIN)", "08:50", "20:10")],
                "Connecting flight: one change in Dubai (2h 15m), same ticket, bags checked through to Singapore."),
            Conn("BOM → JFK via DXB and LHR | EK 501 + EK 3 + BA 117 (Request only)", "Mumbai (BOM)", "New York (JFK)", 30, 12, 68900, BookingMode.RequestOnly,
                "Emirates", "EK 501", "04:00", "17:20", "Special fare",
                [new("EK 501", "Emirates", "Mumbai (BOM)", "Dubai (DXB)", "04:00", "05:45"), new("EK 3", "Emirates", "Dubai (DXB)", "London (LHR)", "07:45", "11:55"),
                 new("BA 117", "British Airways", "London (LHR)", "New York (JFK)", "14:20", "17:20", Aircraft: "Boeing 777-200ER")],
                "Two connections (Dubai, London): the seller confirms the fare and the through-checked bags."),
        };
        db.Inventories.AddRange(list);
        db.SiteSettings.Add(new SiteSetting { Key = ConnectionsMarker, Value = DateTime.UtcNow.ToString("O") });
        await db.SaveChangesAsync();
        return [$"{list.Count} connecting flight listings for {S.AgencyName}"];
    }
}
