using System.Text.Json.Nodes;
using Marketplace4Travel.Api.Domain;
using Marketplace4Travel.Api.Infrastructure;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Data;

/// <summary>Creates the admin account and, optionally, demo agents and inventory for testing.</summary>
public static class Seeder
{
    public const string DemoPassword = "Demo@1234";
    public const string DemoPartnerKey = "m4tp_demo_skyline_partner_key_0001";

    public static async Task SeedAsync(AppDbContext db, MarketService market, IConfiguration config, ILogger logger)
    {
        // Markets are reference data: always present.
        if (!await db.Markets.AnyAsync())
        {
            db.Markets.AddRange(
                new Market { Code = "IN", Name = "India", Currency = "INR" },
                new Market { Code = "AE", Name = "United Arab Emirates", Currency = "AED" },
                new Market { Code = "US", Name = "United States", Currency = "USD" });
            await db.SaveChangesAsync();
        }

        var adminEmail = config["Seed:AdminEmail"] ?? "admin@marketplace4travel.com";
        var adminPassword = config["Seed:AdminPassword"];

        if (!await db.Users.AnyAsync(u => u.Role == UserRole.Admin))
        {
            if (string.IsNullOrWhiteSpace(adminPassword))
            {
                logger.LogWarning("No admin exists. Set Seed:AdminPassword to create one.");
            }
            else if (adminPassword.Length < 10 || adminPassword.Contains("CHANGE_ME", StringComparison.OrdinalIgnoreCase))
            {
                logger.LogWarning("Seed:AdminPassword is too weak (10+ characters, not the CHANGE_ME placeholder). No admin was created.");
            }
            else
            {
                db.Users.Add(NewUser("Mr.", "Platform", "Admin", "Marketplace4Travel", adminEmail, "9000000000", "Chennai",
                    PlanTier.PremiumPlusApi, adminPassword, UserRole.Admin));
                await db.SaveChangesAsync();
                logger.LogInformation("Admin account created: {Email}", adminEmail);
            }
        }

        // Demo data: on a fresh database (development), or added to a test server that has other agencies but not the demo ones
        // (Seed:DemoData=true for one start). Platform-wide settings are only seeded on a fresh database.
        if (!config.GetValue("Seed:DemoData", false) || await db.Users.AnyAsync(u => u.Email == "skyline@demo.m4t")) return;
        var fresh = !await db.Users.AnyAsync(u => u.Role == UserRole.Agent);
        if (!fresh) logger.LogWarning("Adding the demo agencies and listings to a database that already has agencies (Seed:DemoData). Existing data is kept.");

        var skyline = NewUser("Mr.", "Rahul", "Mehta", "Skyline Air Consolidators", "skyline@demo.m4t", "9811000001", "New Delhi", PlanTier.PremiumPlusApi);
        var coastal = NewUser("Ms.", "Ananya", "Nair", "Coastal Holidays", "coastal@demo.m4t", "9811000002", "Goa", PlanTier.PremiumPlus);
        var himalaya = NewUser("Mr.", "Tenzin", "Negi", "Himalaya Trails", "himalaya@demo.m4t", "9811000003", "Manali", PlanTier.Premium);
        var city = NewUser("Mrs.", "Priya", "Iyer", "City Tours & Travels", "citytours@demo.m4t", "9811000004", "Bengaluru", PlanTier.BasicPlus);
        var buyer = NewUser("Mr.", "Karthik", "Raman", "Wanderlust Travels", "buyer@demo.m4t", "9811000005", "Chennai", PlanTier.Basic);
        var buyer2 = NewUser("Ms.", "Sneha", "Kapoor", "Globe Trotters", "globe@demo.m4t", "9811000006", "Mumbai", PlanTier.Basic);
        // Cross-border agents
        var desert = NewUser("Mr.", "Omar", "Haddad", "Desert Rose Tourism", "desert@demo.m4t", "971501234567", "Dubai", PlanTier.PremiumPlus);
        desert.Country = "United Arab Emirates"; desert.MarketCode = "AE"; desert.TradeCurrencies = "AED,USD,GBP";
        desert.Address = "Office 1204, Business Bay, Dubai"; desert.GstNumber = null;
        var liberty = NewUser("Ms.", "Emily", "Carter", "Liberty Travel Desk", "liberty@demo.m4t", "12125550101", "New York", PlanTier.Premium);
        liberty.Country = "United States"; liberty.MarketCode = "US"; liberty.TradeCurrencies = "USD";
        var getaways = NewUser("Mr.", "Daniel", "Brooks", "Global Getaways", "getaways@demo.m4t", "13105550188", "Los Angeles", PlanTier.Basic);
        getaways.Country = "United States"; getaways.MarketCode = "US"; getaways.TradeCurrencies = "USD"; getaways.DisplayCurrency = "USD";
        buyer.DisplayCurrency = "INR";
        db.Users.AddRange(skyline, coastal, himalaya, city, buyer, buyer2, desert, liberty, getaways);
        await db.SaveChangesAsync();

        var d = DateTime.UtcNow.Date;
        var inv = new List<Inventory>
        {
            Item(skyline, InventoryCategory.Airline, "DEL → DXB Series Fare | Emirates", "New Delhi (DEL)", "Dubai (DXB)", d.AddDays(20), d.AddDays(20), 30, 18900, Visibility.Marketplace, BookingMode.Online,
                new() { ["airline"] = "Emirates", ["flightNumber"] = "EK 511", ["departureTime"] = "04:15", ["arrivalTime"] = "06:35", ["duration"] = "3h 50m", ["aircraft"] = "Boeing 777-300ER", ["stops"] = "Non-stop", ["cabinClass"] = "Economy", ["baggage"] = "30 kg + 7 kg cabin", ["fareType"] = "Series fare", ["pnr"] = "Group PNR", ["tripType"] = "One way", ["refundable"] = "Non-refundable" },
                "Taxes included\nCheck-in baggage 30 kg", "Seat selection\nExtra baggage", "Non-refundable. Name change allowed up to 72 hours before departure at INR 2,500.", api: true),
            Item(skyline, InventoryCategory.Airline, "BOM → SIN Special Fare | Singapore Airlines", "Mumbai (BOM)", "Singapore (SIN)", d.AddDays(35), d.AddDays(35), 20, 16200, Visibility.Marketplace, BookingMode.Online,
                new() { ["airline"] = "Singapore Airlines", ["flightNumber"] = "SQ 423", ["departureTime"] = "23:35", ["arrivalTime"] = "07:45", ["duration"] = "5h 40m", ["aircraft"] = "Airbus A350-900", ["stops"] = "Non-stop", ["cabinClass"] = "Economy", ["baggage"] = "30 kg", ["fareType"] = "Special fare", ["tripType"] = "One way", ["refundable"] = "Non-refundable" },
                "Taxes included", null, "Non-refundable."),
            Item(skyline, InventoryCategory.Airline, "DEL → GOI Group Block | IndiGo", "New Delhi (DEL)", "Goa (GOI)", d.AddDays(12), d.AddDays(12), 40, 4100, Visibility.Marketplace, BookingMode.Offline,
                new() { ["airline"] = "IndiGo", ["flightNumber"] = "6E 2134", ["departureTime"] = "06:00", ["arrivalTime"] = "08:35", ["duration"] = "2h 35m", ["aircraft"] = "Airbus A320neo", ["stops"] = "Non-stop", ["cabinClass"] = "Economy", ["baggage"] = "15 kg", ["fareType"] = "Group block", ["tripType"] = "One way", ["refundable"] = "Partially refundable" },
                "15 kg check-in", "Seat selection, meals", "Cancellation up to 7 days before: 50% refund."),
            Item(skyline, InventoryCategory.Helicopter, "Kedarnath Helicopter Seats | Phata Helipad", "Phata", "Kedarnath", d.AddDays(30), d.AddDays(60), 24, 7800, Visibility.Marketplace, BookingMode.Offline,
                new() { ["operator"] = "Pawan Hans", ["helipad"] = "Phata", ["flightDuration"] = "8 min", ["tripType"] = "Round trip", ["weightLimit"] = "80 kg per pax" },
                "Round trip shuttle", "Darshan VIP pass", "Weather dependent. Full refund if cancelled by the operator."),
            Item(coastal, InventoryCategory.Hotel, "Taj Fort Aguada Resort | Sea View Room", "Goa", null, d.AddDays(5), d.AddDays(90), 15, 14500, Visibility.Marketplace, BookingMode.Offline,
                new() { ["hotelName"] = "Taj Fort Aguada Resort & Spa", ["starRating"] = "5", ["roomType"] = "Sea View Room", ["mealPlan"] = "CP (Breakfast)", ["maxOccupancy"] = "3", ["checkInTime"] = "14:00", ["checkOutTime"] = "12:00",
                        ["address"] = "Sinquerim, Candolim, Bardez, Goa", ["location"] = "Sinquerim Beach", ["pincode"] = "403515", ["latitude"] = "15.4989", ["longitude"] = "73.7666",
                        ["hotelPhone"] = "+91 832 664 5858", ["hotelPnr"] = "TAJ-GOA-4471", ["amenities"] = "Private beach, Swimming pool, Spa and wellness centre, Restaurant, Bar, Free Wi-Fi, Parking, Kids club" },
                "Breakfast\nWi-Fi\nPool access", "Airport transfers", "Free cancellation up to 7 days before check-in."),
            Item(coastal, InventoryCategory.Holidays, "Goa Beach Escape | 3N/4D Package", "Goa", null, d.AddDays(10), d.AddDays(120), 25, 21999, Visibility.Marketplace, BookingMode.Offline,
                new() { ["duration"] = "3 Nights / 4 Days", ["hotelCategory"] = "4 star", ["itinerary"] = "Day 1: Arrival & North Goa beaches\nDay 2: South Goa tour\nDay 3: Cruise & free time\nDay 4: Departure", ["minPax"] = "2" },
                "3 nights hotel\nDaily breakfast\nAirport transfers\nSightseeing", "Flights\nLunch & dinner", "50% refund up to 15 days before travel."),
            Item(coastal, InventoryCategory.Cruise, "Cordelia Cruise | Mumbai → Goa → Mumbai", "Mumbai", "Goa", d.AddDays(45), d.AddDays(48), 12, 32500, Visibility.Marketplace, BookingMode.Offline,
                new() { ["cruiseLine"] = "Cordelia Cruises", ["shipName"] = "Empress", ["cabinType"] = "Ocean View", ["nights"] = "3", ["ports"] = "Mumbai, Goa" },
                "All meals\nEntertainment", "Port charges\nShore excursions", "Non-refundable within 30 days of sailing."),
            Item(himalaya, InventoryCategory.Activity, "Solang Valley Paragliding", "Manali", null, d.AddDays(3), d.AddDays(150), 60, 2200, Visibility.SelectedAgents, BookingMode.Online,
                new() { ["duration"] = "15 min flight", ["meetingPoint"] = "Solang Valley base", ["ageLimit"] = "12+", ["difficulty"] = "Easy" },
                "Certified pilot\nInsurance", "GoPro video", "Weather dependent."),
            Item(himalaya, InventoryCategory.Sightseeing, "Rohtang Pass Day Tour", "Manali", "Rohtang Pass", d.AddDays(3), d.AddDays(120), 40, 3500, Visibility.SelectedAgents, BookingMode.Offline,
                new() { ["duration"] = "Full day", ["pickupPoint"] = "Mall Road, Manali", ["vehicleType"] = "SUV", ["guideLanguage"] = "Hindi, English" },
                "Vehicle\nPermit", "Snow gear rental", "Free cancellation 48 hours before."),
            Item(himalaya, InventoryCategory.Car, "Innova Crysta | Manali Local & Outstation", "Manali", null, d.AddDays(1), d.AddDays(180), 6, 4500, Visibility.Private, BookingMode.Offline,
                new() { ["vehicleType"] = "SUV", ["model"] = "Toyota Innova Crysta", ["seats"] = "7", ["rateType"] = "Per day (250 km)", ["driverIncluded"] = "Yes", ["fuelPolicy"] = "Included" },
                "Driver\nFuel\nTolls", "Parking\nDriver night charges", null),
            Item(city, InventoryCategory.Bus, "Bengaluru → Goa Volvo Sleeper", "Bengaluru", "Goa", d.AddDays(7), d.AddDays(7), 36, 1450, Visibility.Private, BookingMode.Offline,
                new() { ["operator"] = "VRL Travels", ["busType"] = "Volvo Multi-Axle Sleeper", ["departureTime"] = "20:30", ["arrivalTime"] = "07:30", ["boardingPoint"] = "Majestic", ["droppingPoint"] = "Panjim" },
                null, null, null),
            Item(city, InventoryCategory.Visa, "Dubai 30-Day Tourist Visa", "UAE", null, null, null, 100, 6800, Visibility.Private, BookingMode.Offline,
                new() { ["country"] = "United Arab Emirates", ["visaType"] = "Tourist", ["validity"] = "60 days", ["stayDuration"] = "30 days", ["processingTime"] = "3-4 working days", ["entry"] = "Single", ["documentsRequired"] = "Passport copy, photo, return ticket" },
                "Visa fee\nService charge", "Insurance", "Non-refundable once submitted."),
        };
        db.Inventories.AddRange(inv);
        await db.SaveChangesAsync();

        // Handshakes: buyer connected with Skyline and Himalaya, pending with Coastal.
        var c1 = new Connection { BuyerId = buyer.Id, SellerId = skyline.Id, Status = ConnectionStatus.Accepted, MarkupType = MarkupType.Fixed, MarkupValue = 350, CreditLimit = 200000, RequestMessage = "We have regular Dubai traffic.", RespondedAt = DateTime.UtcNow };
        var c2 = new Connection { BuyerId = buyer.Id, SellerId = himalaya.Id, Status = ConnectionStatus.Accepted, MarkupType = MarkupType.Percent, MarkupValue = 8, CreditLimit = 50000, RespondedAt = DateTime.UtcNow, InitiatedBySeller = true };
        var c3 = new Connection { BuyerId = buyer.Id, SellerId = coastal.Id, Status = ConnectionStatus.Pending, RequestMessage = "Interested in your Goa hotel inventory for our corporate groups.", InventoryId = inv[4].Id };
        var c4 = new Connection { BuyerId = buyer2.Id, SellerId = skyline.Id, Status = ConnectionStatus.Pending, RequestMessage = "Please share access to your series fares." };
        var c5 = new Connection { BuyerId = coastal.Id, SellerId = skyline.Id, Status = ConnectionStatus.Accepted, MarkupType = MarkupType.Fixed, MarkupValue = 250, CreditLimit = 300000, RespondedAt = DateTime.UtcNow };
        db.Connections.AddRange(c1, c2, c3, c4, c5);
        await db.SaveChangesAsync();

        foreach (var i in inv.Where(i => i.Visibility == Visibility.SelectedAgents))
            i.SelectedAgents.Add(new InventorySelectedAgent { InventoryId = i.Id, AgentId = buyer.Id });
        await db.SaveChangesAsync();

        // Customer-type pricing: My agent +2%, Handshake +4%, Open +7% on top of the seller's own price
        foreach (var i in inv)
        {
            i.AgentMarkupType = i.HandshakeMarkupType = i.OpenMarkupType = MarkupType.Percent;
            i.AgentMarkup = 2; i.HandshakeMarkup = 4; i.OpenMarkup = 7;
        }
        // Wanderlust was invited by Himalaya, so they're a known agent ("My agent")
        c2.Kind = ConnectionKind.MyAgent;
        c1.MarkupValue = 0; c2.MarkupValue = 0; c5.MarkupValue = 0;

        // Billing details for invoices
        skyline.Address = "Plot 12, Aerocity, New Delhi 110037"; skyline.GstNumber = "07AABCS1234F1Z5";
        coastal.Address = "Calangute–Candolim Road, Goa 403516"; coastal.GstNumber = "30AACCC5678G1Z2";
        himalaya.Address = "Mall Road, Manali, Himachal Pradesh 175131";
        buyer.Address = "45 Anna Salai, Chennai 600002"; buyer.GstNumber = "33AAFCW4321K1Z8";
        foreach (var i in inv.Where(i => i.Category is InventoryCategory.Hotel or InventoryCategory.Holidays)) i.GstPercent = 5;

        // A calendar listing: date-wise hotel rates (weekends cost more)
        var calendarHotel = Item(coastal, InventoryCategory.Hotel, "Goa Marriott Resort | Deluxe Pool View (date-wise rates)", "Goa", null,
            null, null, 0, 0, Visibility.Marketplace, BookingMode.Online,
            new() { ["hotelName"] = "Goa Marriott Resort & Spa", ["starRating"] = "5", ["roomType"] = "Deluxe Pool View", ["mealPlan"] = "CP (Breakfast)", ["maxOccupancy"] = "3", ["checkInTime"] = "14:00", ["checkOutTime"] = "12:00" },
            "Breakfast\nPool & gym", "Airport transfers", "Free cancellation up to 5 days before check-in.");
        calendarHotel.UseRateCalendar = true;
        calendarHotel.AgentMarkupType = calendarHotel.HandshakeMarkupType = calendarHotel.OpenMarkupType = MarkupType.Fixed;
        calendarHotel.AgentMarkup = 300; calendarHotel.HandshakeMarkup = 600; calendarHotel.OpenMarkup = 1000;
        calendarHotel.GstPercent = 12;
        for (var day = d.AddDays(1); day <= d.AddDays(75); day = day.AddDays(1))
        {
            var weekend = day.DayOfWeek is DayOfWeek.Friday or DayOfWeek.Saturday;
            calendarHotel.Rates.Add(new InventoryRate { Date = day, NetPrice = weekend ? 11500 : 8900, TotalQuantity = 8, AvailableQuantity = 8 });
        }
        MarketService.RecalcCalendarSummary(calendarHotel);
        db.Inventories.Add(calendarHotel);

        // Demo plan prices (placeholders, not real pricing). Admin changes them under Admin → Plan pricing.
        if (!await db.PlanPrices.AnyAsync())
        db.PlanPrices.AddRange(
            new PlanPrice { Tier = PlanTier.Basic, AmountPerYear = 0 },
            new PlanPrice { Tier = PlanTier.BasicPlus, AmountPerYear = 4999, AmountPerMonth = 499 },
            new PlanPrice { Tier = PlanTier.Premium, AmountPerYear = 9999, AmountPerMonth = 999 },
            new PlanPrice { Tier = PlanTier.PremiumPlus, AmountPerYear = 19999, AmountPerMonth = 1999 },
            new PlanPrice { Tier = PlanTier.PremiumPlusApi, AmountPerYear = 39999, AmountPerMonth = 3999 });
        await db.SaveChangesAsync();

        // A sample confirmed booking so dashboards, the ledger and invoices have data.
        await market.CreateBookingAsync(buyer.Id, new Contracts.CreateBookingRequest(inv[0].Id, 2, null,
            [new("Arun Kumar", 34, "Male", "P1234567"), new("Divya Arun", 31, "Female", "P7654321")],
            "Arun Kumar", "9840000000", "Window seats if possible"));

        // ---------------- Markets & resale chain demo ----------------
        // Skyline (India) allows resale of the Dubai fare; Coastal's Goa package is open to every market.
        inv[0].AllowResale = true;
        inv[5].AllMarkets = true; inv[5].Markets = ",AE,IN,US,";

        // Desert Rose (UAE) sells its own safari in AED to UAE and Indian agents.
        var safari = Item(desert, InventoryCategory.Activity, "Dubai Desert Safari with BBQ Dinner", "Dubai", null, d.AddDays(2), d.AddDays(120), 80, 165,
            Visibility.Marketplace, BookingMode.Online,
            new() { ["duration"] = "6 hours", ["meetingPoint"] = "Hotel pickup (Dubai)", ["ageLimit"] = "3+", ["difficulty"] = "Easy" },
            "Dune bashing\nCamel ride\nBBQ dinner\nHotel transfers", "Quad bike", "Free cancellation 24 hours before.");
        safari.Currency = "AED"; safari.Markets = ",AE,IN,"; safari.AllowResale = true;
        db.Inventories.Add(safari);

        // Handshakes along the chain: Desert Rose buys from Skyline (INR credit), Liberty buys from Desert Rose (AED credit),
        // Global Getaways buys from Liberty (USD credit).
        db.Connections.AddRange(
            new Connection { BuyerId = desert.Id, SellerId = skyline.Id, Status = ConnectionStatus.Accepted, Kind = ConnectionKind.Handshake, CreditLimit = 500000, RespondedAt = DateTime.UtcNow },
            new Connection { BuyerId = liberty.Id, SellerId = desert.Id, Status = ConnectionStatus.Accepted, Kind = ConnectionKind.MyAgent, CreditLimit = 50000, RespondedAt = DateTime.UtcNow },
            new Connection { BuyerId = getaways.Id, SellerId = liberty.Id, Status = ConnectionStatus.Accepted, Kind = ConnectionKind.Handshake, CreditLimit = 20000, RespondedAt = DateTime.UtcNow });
        await db.SaveChangesAsync();

        // Desert Rose resells Skyline's DEL→DXB fare in AED to the UAE market (1 INR = 0.044 AED) and allows further resale.
        var attrs0 = System.Text.Json.Nodes.JsonNode.Parse(inv[0].AttributesJson)!.AsObject();
        attrs0.Remove("pnr");
        var desertResale = new Inventory
        {
            SellerId = desert.Id, Category = InventoryCategory.Airline, Title = "Delhi → Dubai Emirates Fare (from India)",
            Description = inv[0].Description, Origin = inv[0].Origin, Destination = inv[0].Destination, StartDate = inv[0].StartDate, EndDate = inv[0].EndDate,
            Unit = "seat", Currency = "AED", SourceInventoryId = inv[0].Id, RootInventoryId = inv[0].Id, ResaleFxRate = 0.044m,
            Visibility = Visibility.Marketplace, Markets = ",AE,", AllowResale = true, BookingMode = BookingMode.Online,
            AttributesJson = attrs0.ToJsonString(), Inclusions = inv[0].Inclusions, Exclusions = inv[0].Exclusions, CancellationPolicy = inv[0].CancellationPolicy,
            AgentMarkupType = MarkupType.Fixed, AgentMarkup = 25, HandshakeMarkupType = MarkupType.Fixed, HandshakeMarkup = 40, OpenMarkupType = MarkupType.Fixed, OpenMarkup = 60
        };
        db.Inventories.Add(desertResale);
        await db.SaveChangesAsync();

        // Liberty (US) resells Desert Rose's listing in USD to the US market (1 AED = 0.2723 USD).
        var libertyResale = new Inventory
        {
            SellerId = liberty.Id, Category = InventoryCategory.Airline, Title = "Delhi to Dubai on Emirates",
            Description = "Great-value Emirates fare from Delhi to Dubai.", Origin = inv[0].Origin, Destination = inv[0].Destination,
            StartDate = inv[0].StartDate, EndDate = inv[0].EndDate, Unit = "seat", Currency = "USD",
            SourceInventoryId = desertResale.Id, RootInventoryId = inv[0].Id, ResaleFxRate = 0.2723m,
            Visibility = Visibility.Marketplace, Markets = ",US,", AllowResale = false, BookingMode = BookingMode.Online,
            AttributesJson = attrs0.ToJsonString(), Inclusions = inv[0].Inclusions, CancellationPolicy = inv[0].CancellationPolicy,
            AgentMarkupType = MarkupType.Percent, AgentMarkup = 5, HandshakeMarkupType = MarkupType.Percent, HandshakeMarkup = 8, OpenMarkupType = MarkupType.Percent, OpenMarkup = 12
        };
        db.Inventories.Add(libertyResale);

        // Display exchange rates (each agent's own ROE)
        db.UserFxRates.AddRange(
            new UserFxRate { UserId = buyer.Id, Currency = "AED", Rate = 22.70m },
            new UserFxRate { UserId = buyer.Id, Currency = "USD", Rate = 83.50m },
            new UserFxRate { UserId = getaways.Id, Currency = "INR", Rate = 0.012m },
            new UserFxRate { UserId = getaways.Id, Currency = "AED", Rate = 0.2723m });
        await db.SaveChangesAsync();

        // A chain booking: Global Getaways (US) books Liberty's listing → Liberty buys from Desert Rose → Desert Rose buys from Skyline.
        await market.CreateBookingAsync(getaways.Id, new Contracts.CreateBookingRequest(libertyResale.Id, 1, null,
            [new("Michael Lee", 41, "Male", "US1234567")], "Michael Lee", "13105550199", "Aisle seat please"));

        // A booking request from an agent with no handshake (open stock, pay per booking)
        await market.CreateBookingAsync(buyer2.Id, new Contracts.CreateBookingRequest(inv[5].Id, 2, d.AddDays(20),
            [new("Rohan Mehta", 29, "Male", null), new("Isha Mehta", 27, "Female", null)],
            "Rohan Mehta", "9820000000", "Honeymoon couple. Sea-facing room if possible."));

        // ---------------- Lowest-fare & market comparison demo ----------------
        // A second, dearer DEL→DXB offer so Skyline's fare shows as the lowest on the route.
        var rival = Item(coastal, InventoryCategory.Airline, "DEL → DXB Group Fare | Air India", "New Delhi (DEL)", "Dubai (DXB)", d.AddDays(20), d.AddDays(20), 18, 20400,
            Visibility.Marketplace, BookingMode.Offline,
            new() { ["airline"] = "Air India", ["flightNumber"] = "AI 995", ["departureTime"] = "20:05", ["arrivalTime"] = "22:25", ["duration"] = "3h 50m", ["aircraft"] = "Airbus A321neo", ["stops"] = "Non-stop", ["cabinClass"] = "Economy", ["fareType"] = "Group block", ["tripType"] = "One way", ["baggage"] = "30 kg", ["refundable"] = "Non-refundable" },
            "30 kg baggage\nMeal", null, "Non-refundable.");
        rival.AgentMarkupType = rival.HandshakeMarkupType = rival.OpenMarkupType = MarkupType.Percent;
        rival.AgentMarkup = 2; rival.HandshakeMarkup = 4; rival.OpenMarkup = 7;
        db.Inventories.Add(rival);

        // Products Google can't price: sellers enter the market price they've seen.
        var package = inv.First(i => i.Category == InventoryCategory.Holidays);
        package.MarketReferencePrice = 27500; package.MarketReferenceSource = "MakeMyTrip"; package.MarketReferenceAt = DateTime.UtcNow;
        var cruise = inv.First(i => i.Category == InventoryCategory.Cruise);
        cruise.MarketReferencePrice = 36900; cruise.MarketReferenceSource = "Cordelia website"; cruise.MarketReferenceAt = DateTime.UtcNow;
        safari.MarketReferencePrice = 199; safari.MarketReferenceSource = "GetYourGuide"; safari.MarketReferenceAt = DateTime.UtcNow;
        await db.SaveChangesAsync();

        // ---------------- Stock & break-even demo ----------------
        // Skyline bought the 30-seat DEL→DXB block at ₹17,200 a seat and has been selling it for three weeks.
        inv[0].PurchaseCost = 17200;
        inv[0].CreatedAt = d.AddDays(-21);
        inv[2].PurchaseCost = 3600; // DEL→GOI group block: no sales yet
        inv[2].CreatedAt = d.AddDays(-10);
        calendarHotel.PurchaseCost = 8200;
        await db.SaveChangesAsync();
        var sales = new (int Buyer, int Qty, int DaysAgo)[] { (coastal.Id, 6, 17), (buyer.Id, 4, 13), (coastal.Id, 5, 9), (buyer.Id, 3, 5), (coastal.Id, 4, 2) };
        var names = new[] { "Rahul", "Sneha", "Vikram", "Anjali", "Karan", "Meera" };
        foreach (var (buyerId, qty, ago) in sales)
        {
            var bk = await market.CreateBookingAsync(buyerId, new Contracts.CreateBookingRequest(inv[0].Id, qty, null,
                Enumerable.Range(0, qty).Select(n => new Contracts.TravellerDto($"{names[n]} Sharma", 30 + n, n % 2 == 0 ? "Male" : "Female", null)).ToList(),
                $"{names[0]} Sharma", "9800000000", null));
            bk.CreatedAt = d.AddDays(-ago).AddHours(11);
            if (bk.ConfirmedAt != null) bk.ConfirmedAt = bk.CreatedAt.AddMinutes(5);
        }
        foreach (var b in db.Bookings.Local.Where(b => b.InventoryId == inv[0].Id && b.CreatedAt > d.AddDays(-1)))
        {
            b.CreatedAt = d.AddDays(-19).AddHours(10);
            b.ConfirmedAt = b.CreatedAt.AddMinutes(5);
        }
        await db.SaveChangesAsync();

        // ---------------- Own portals & partner API demo ----------------
        // Suppliers allow some listings in partner channels (agents' own portals and partner APIs).
        foreach (var i in inv.Where(i => i.SellerId == skyline.Id || i.SellerId == himalaya.Id || i.Category is InventoryCategory.Hotel or InventoryCategory.Holidays))
            i.AllowPartnerChannels = true;
        calendarHotel.AllowPartnerChannels = true;
        c1.CreditLimit = 500000; // room for portal orders on top of the sample bookings

        // Wanderlust (a buyer on Basic) runs its own portal from its handshake content, on the paid add-on.
        db.SellerAccounts.Add(new SellerAccount { UserId = buyer.Id, PortalAddonUntil = DateTime.UtcNow.AddDays(30) });
        var wanderPortal = new Portal
        {
            OwnerId = buyer.Id, Slug = "wanderlust", BrandName = "Wanderlust Holidays", Tagline = "Flights, stays and holidays from Chennai",
            About = "Wanderlust Travels has looked after travellers from Chennai since 2009.", ContactEmail = "hello@wanderlust.example", ContactPhone = "+91 44 4000 1234",
            PrimaryColor = "#0f766e", AccentColor = "#f59e0b", B2BEnabled = true, B2BMarkup = 2, B2CEnabled = true, B2CMarkup = 8,
        };
        db.Portals.Add(wanderPortal);
        // Skyline (Premium Plus API) has a portal included in its plan, and gives its API to a partner.
        db.Portals.Add(new Portal
        {
            OwnerId = skyline.Id, Slug = "skyline", BrandName = "Skyline Air Consolidators", Tagline = "Series fares and group blocks",
            PrimaryColor = "#1d4ed8", AccentColor = "#f29f05", B2BEnabled = true, B2BAutoApprove = true, B2BMarkup = 1.5m, B2CEnabled = false,
        });
        await db.SaveChangesAsync();
        db.PortalCustomers.Add(new PortalCustomer
        {
            PortalId = wanderPortal.Id, Name = "Priya Raman", Company = "Chennai Tours & Travels", Email = "subagent@demo.m4t", Phone = "9840011223",
            PasswordHash = BCrypt.Net.BCrypt.HashPassword(DemoPassword), Status = PortalCustomerStatus.Active, CreditLimit = 100000,
        });
        // Demo partner key (development only): m4tp_demo_skyline_partner_key_0001
        db.ApiPartners.Add(new ApiPartner
        {
            OwnerId = skyline.Id, Name = "TravelBox Portal", ContactEmail = "tech@travelbox.example", KeyHash = Crypto.Sha256(DemoPartnerKey), KeyPrefix = DemoPartnerKey[..12],
            MarkupType = MarkupType.Percent, MarkupValue = 4, CanBook = true, CreditLimit = 300000,
        });
        await db.SaveChangesAsync();

        // ---------------- Flight search demo (added last so earlier demo IDs stay the same) ----------------
        // Coastal also holds seats on Skyline's Emirates flight, so the search shows "Compare 2 sellers".
        var ekCoastal = Item(coastal, InventoryCategory.Airline, "DEL → DXB | Emirates EK 511 (Coastal block)", "New Delhi (DEL)", "Dubai (DXB)", d.AddDays(20), d.AddDays(20), 12, 19900,
            Visibility.Marketplace, BookingMode.Online,
            new() { ["airline"] = "Emirates", ["flightNumber"] = "EK 511", ["departureTime"] = "04:15", ["arrivalTime"] = "06:35", ["duration"] = "3h 50m", ["aircraft"] = "Boeing 777-300ER",
                    ["stops"] = "Non-stop", ["cabinClass"] = "Economy", ["fareType"] = "Group block", ["tripType"] = "One way", ["baggage"] = "25 kg + 7 kg cabin", ["refundable"] = "Non-refundable" },
            "Taxes included", null, "Non-refundable.");
        // Return flight one week later, and a round-trip fare covering both ways.
        var ekBack = Item(skyline, InventoryCategory.Airline, "DXB → DEL Series Fare | Emirates", "Dubai (DXB)", "New Delhi (DEL)", d.AddDays(27), d.AddDays(27), 30, 16800,
            Visibility.Marketplace, BookingMode.Online,
            new() { ["airline"] = "Emirates", ["flightNumber"] = "EK 512", ["departureTime"] = "10:30", ["arrivalTime"] = "15:15", ["duration"] = "3h 15m", ["aircraft"] = "Boeing 777-300ER",
                    ["stops"] = "Non-stop", ["cabinClass"] = "Economy", ["fareType"] = "Series fare", ["tripType"] = "One way", ["baggage"] = "30 kg + 7 kg cabin", ["refundable"] = "Non-refundable", ["pnr"] = "Group PNR 2" },
            "Taxes included\nCheck-in baggage 30 kg", null, "Non-refundable.");
        ekBack.AllowPartnerChannels = true;
        var roundTrip = Item(coastal, InventoryCategory.Airline, "DEL ⇄ DXB Return Fare | IndiGo", "New Delhi (DEL)", "Dubai (DXB)", d.AddDays(20), d.AddDays(27), 20, 29900,
            Visibility.Marketplace, BookingMode.Offline,
            new() { ["airline"] = "IndiGo", ["flightNumber"] = "6E 1461", ["departureTime"] = "06:10", ["arrivalTime"] = "08:40", ["duration"] = "4h 00m", ["aircraft"] = "Airbus A321neo",
                    ["returnFlightNumber"] = "6E 1462", ["returnDepartureTime"] = "09:55", ["returnArrivalTime"] = "14:40", ["returnDuration"] = "3h 15m",
                    ["stops"] = "Non-stop", ["cabinClass"] = "Economy", ["fareType"] = "Special fare", ["tripType"] = "Round trip", ["baggage"] = "20 kg + 7 kg cabin", ["refundable"] = "Non-refundable" },
            "Return fare, taxes included", "Meals", "Non-refundable. Date change INR 3,000 per sector.");
        ekCoastal.AdvertiseDeal = false; roundTrip.AdvertiseDeal = false;
        db.Inventories.AddRange(ekCoastal, ekBack, roundTrip);
        await db.SaveChangesAsync();

        // ---------------- Car rate card demo (added last so earlier demo IDs stay the same) ----------------
        // Desert Rose's London chauffeur car: transfers by zone, hourly hire, tours, a day trip and extras.
        var londonCar = Item(desert, InventoryCategory.Car, "Mercedes-Benz E-Class 2023 | London chauffeur", "London", null, d, d.AddDays(180), 3, 45,
            Visibility.Marketplace, BookingMode.Offline,
            new() { ["vehicleType"] = "Luxury", ["model"] = "Mercedes-Benz E-Class", ["year"] = "2023", ["vehicleClass"] = "Premium", ["ac"] = "Yes", ["seats"] = "3", ["bags"] = "3",
                    ["driverIncluded"] = "Yes", ["chauffeurLanguage"] = "English", ["contactPhone"] = "+44 7700 900123", ["contactEmail"] = "transfers.sample@marketplace.example",
                    ["carAmenities"] = "Wi-Fi, Bottled water, Leather seats, USB charging, English-speaking chauffeur, Flight monitoring" },
            "Car, chauffeur, parking and bottled water", "Entry tickets, meals", "Free cancellation up to 24 hours before pickup.");
        londonCar.Currency = "GBP"; londonCar.AllMarkets = true;
        londonCar.AgentMarkupType = londonCar.HandshakeMarkupType = londonCar.OpenMarkupType = MarkupType.Percent;
        londonCar.AgentMarkup = 5; londonCar.HandshakeMarkup = 8; londonCar.OpenMarkup = 10;
        londonCar.RateCardJson = RateCards.Serialize(RateCards.Normalize(new RateCard(
        [
            new("lhr-hou", "Airport transfer", "Heathrow (LHR)", "Hounslow", 45, null, null, 8, null, null, null, 85, false, 20, 60, true),
            new("lhr-cen", "Airport transfer", "Heathrow (LHR)", "Central London", 85, null, null, 27, null, null, null, 160, false, 60, 60, true),
            new("lhr-we", "Airport transfer", "Heathrow (LHR)", "West End", 95, null, null, 25, null, null, null, 180, false, 60, 60, true),
            new("lhr-cw", "Airport transfer", "Heathrow (LHR)", "Canary Wharf", 110, null, null, 40, null, null, null, 210, false, 75, 60, true),
            new("lhr-nel", "Airport transfer", "Heathrow (LHR)", "North East London", 120, null, null, 45, null, null, null, 230, false, 80, 60, true),
            new("stp", "Train station", "St Pancras", "Central London", 70, null, null, 5, null, null, null, 130, false, 20, 30, false),
            new("vic", "Bus station", "Victoria Coach Station", "Central London", 75, null, null, 5, null, null, null, 140, false, 20, 30, false),
            new("full", "Hourly hire", null, "Full day", 350, null, 8, 80, null, null, null),
            new("half", "Hourly hire", null, "Half day", 220, null, 4, 40, null, null, null),
            new("tour", "Tour", null, "London city tour", 90, 180, null, null, null, null, null),
            new("windsor", "Day trip", null, "Windsor and Eton", 240, 320, null, null,
                "Central London pickup, drive to Windsor Castle, time in Eton, return by early evening.",
                "Car, chauffeur, parking and bottled water.", "Castle tickets, lunch and a guide unless the guided price is chosen."),
        ],
        [
            new("assist", "Meet & assist (airport)", 25), new("allowance", "Driver allowance", 25), new("tips", "Tips", 10), new("meals", "Driver meals", 20),
            new("stay", "Driver accommodation", 80), new("empty", "Empty run (30 km × 2)", 60),
        ], new TransferRules(20, "22:00", "06:00", 24, 4))));
        db.Inventories.Add(londonCar);
        await db.SaveChangesAsync();

        // Platform fee on every sale (placeholder rules, switched on for the demo). Admin changes them under Admin → Platform fees.
        if (fresh)
        db.SiteSettings.Add(new SiteSetting
        {
            Key = "fees.settings",
            Value = Contracts.Json.Serialize(PlatformFees.Defaults with
            {
                Enabled = true, ChargeFrom = DateTime.UtcNow.AddDays(-1),
                Rules = [new(null, null, 1m, 0m, 20m, 2000m), new(null, InventoryCategory.Airline, 0m, 50m, null, null)],
            }),
        });
        await db.SaveChangesAsync();

        // Supplier trust: demo sellers are verified (the gate is off until admin switches it on in Admin → Supplier trust).
        foreach (var sid in await db.Inventories.Select(i => i.SellerId).Distinct().Where(id => !db.SupplierTrusts.Any(t => t.UserId == id)).ToListAsync())
            db.SupplierTrusts.Add(new SupplierTrust { UserId = sid, Status = VerificationStatus.Verified, LegalName = "Demo company", RegistrationType = "GST", RegistrationNumber = "DEMO" + sid, ReviewedAt = DateTime.UtcNow, ReviewedBy = "Demo data" });
        await db.SaveChangesAsync();

        // Look-to-book limits switched on for the demo (default limits, "warn" for agents). Admin → Look-to-book.
        if (fresh) db.SiteSettings.Add(new SiteSetting { Key = "l2b.settings", Value = Contracts.Json.Serialize(LookToBook.Defaults with { Enabled = true }) });
        await db.SaveChangesAsync();

        // The live server already has the super admin and the test agencies: added only when they're missing.
        if (!await db.Users.AnyAsync(u => u.Email == "test.premiumplus@test.m4t"))
        {
            // ---------------- Same test setup as the live site (added last so earlier demo IDs stay the same) ----------------
            // Super admin with "Switch to agency", five test agencies (one per plan) and one TEST listing per product under
            // Test Agency - Premium Plus. Development demo data only.
            db.Users.Add(NewUser("Mr.", "Prasannan", "C", "Marketplace4Travel", "prasannan@shreyastechsolutions.com", "9000010000", "Chennai",
                PlanTier.PremiumPlusApi, "password@123", UserRole.Admin));
            var tests = new[] { (PlanTier.Basic, "basic"), (PlanTier.BasicPlus, "basicplus"), (PlanTier.Premium, "premium"), (PlanTier.PremiumPlus, "premiumplus"), (PlanTier.PremiumPlusApi, "premiumplusapi") }
                .Select((t, i) => NewUser("Mr.", "Test", PlanRules.Name(t.Item1), $"Test Agency - {PlanRules.Name(t.Item1)}", $"test.{t.Item2}@test.m4t", $"90000100{i + 1:00}", "Chennai", t.Item1))
                .ToList();
            foreach (var t in tests) if (t.Plan == PlanTier.Basic) t.PlanExpiresAt = null;
            db.Users.AddRange(tests);
            await db.SaveChangesAsync();
            var tp = tests.First(t => t.Plan == PlanTier.PremiumPlus);
            Inventory T(InventoryCategory cat, string title, string? origin, string? dest, DateTime? start, DateTime? end, int qty, decimal net, BookingMode mode,
                JsonObject attrs, string inc, string exc, string canc)
            {
                var i = Item(tp, cat, "TEST - " + title, origin, dest, start, end, qty, net, Visibility.Marketplace, mode, attrs, inc, exc, canc);
                i.Description = "Test listing created for checking the platform. Not a real offer.";
                // India market, not in the deals section: keeps the older demo checks (US buyer, DEL→DXB deals) unchanged.
                i.GstPercent = 5; i.AllMarkets = false; i.Markets = ",IN,"; i.AdvertiseDeal = false; i.PurchaseCost = Math.Round(net * 0.9m);
                i.AgentMarkupType = i.HandshakeMarkupType = i.OpenMarkupType = MarkupType.Percent;
                i.AgentMarkup = 3; i.HandshakeMarkup = 5; i.OpenMarkup = 8;
                return i;
            }
            var testCar = T(InventoryCategory.Car, "Toyota Innova Crysta | Chennai chauffeur", "Chennai", null, d.AddDays(1), d.AddDays(180), 3, 1800, BookingMode.Offline,
                new() { ["vehicleType"] = "MUV", ["model"] = "Toyota Innova Crysta", ["year"] = "2024", ["vehicleClass"] = "Premium", ["ac"] = "Yes", ["seats"] = "6", ["bags"] = "4",
                        ["driverIncluded"] = "Yes", ["fuelPolicy"] = "Included", ["chauffeurLanguage"] = "English, Tamil", ["carAmenities"] = "Bottled water, USB charging, English-speaking chauffeur, Flight monitoring" },
                "Car, driver, fuel, parking", "Tolls, entry tickets", "Free cancellation up to 24 hours before pickup.");
            testCar.RateCardJson = RateCards.Serialize(RateCards.Normalize(new RateCard(
            [
                new("maa-city", "Airport transfer", "Chennai Airport (MAA)", "City centre", 1800, null, null, null, null, null, null),
                new("maa-omr", "Airport transfer", "Chennai Airport (MAA)", "OMR / IT corridor", 2200, null, null, null, null, null, null),
                new("mas", "Train station", "Chennai Central", "Flat rate", 1200, null, null, null, null, null, null),
                new("full", "Hourly hire", null, "Full day", 4500, null, 8, 80, null, null, null),
                new("half", "Hourly hire", null, "Half day", 2800, null, 4, 40, null, null, null),
                new("mbm", "Day trip", null, "Mahabalipuram", 4200, 5500, null, null, "ECR drive, Shore Temple, Five Rathas, return by evening.", "Car, driver, fuel, parking.", "Entry tickets, guide unless guided price chosen."),
            ],
            [new("assist", "Meet & assist (airport)", 500), new("night", "Night charge (after 10 pm)", 300)])));
            db.Inventories.AddRange(
                T(InventoryCategory.Airline, "DEL → DXB | Emirates EK 511", "New Delhi (DEL)", "Dubai (DXB)", d.AddDays(21), d.AddDays(21), 9, 18500, BookingMode.Offline,
                    new() { ["airline"] = "Emirates", ["flightNumber"] = "EK 511", ["departureTime"] = "04:15", ["arrivalTime"] = "06:35", ["duration"] = "3h 50m", ["stops"] = "Non-stop",
                            ["cabinClass"] = "Economy", ["baggage"] = "30 kg + 7 kg cabin", ["fareType"] = "Series fare", ["tripType"] = "One way", ["refundable"] = "Non-refundable" },
                    "30 kg baggage, meals", "Seat selection", "Non-refundable."),
                T(InventoryCategory.Hotel, "Taj Coromandel Chennai | Deluxe Room", "Chennai", null, d.AddDays(3), d.AddDays(120), 8, 9800, BookingMode.Offline,
                    new() { ["hotelName"] = "Taj Coromandel", ["starRating"] = "5", ["roomType"] = "Deluxe Room", ["mealPlan"] = "CP (Breakfast)", ["maxOccupancy"] = "2", ["checkInTime"] = "14:00",
                            ["checkOutTime"] = "12:00", ["location"] = "Nungambakkam", ["address"] = "37 Mahatma Gandhi Road, Nungambakkam, Chennai 600034",
                            ["amenities"] = "Swimming pool, Spa and wellness centre, Restaurant, Bar, Free Wi-Fi, Parking, Fitness room" },
                    "Breakfast\nWi-Fi", "Airport transfers", "Free cancellation up to 3 days before check-in."),
                T(InventoryCategory.Holidays, "Kerala Backwaters 4N/5D Package", "Kochi", "Alleppey", d.AddDays(25), d.AddDays(25), 12, 24500, BookingMode.Offline,
                    new() { ["duration"] = "4 Nights / 5 Days", ["hotelCategory"] = "4 star", ["minPax"] = "2", ["themes"] = "Backwaters, Hill station",
                            ["itinerary"] = "Day 1 Kochi | Day 2 Munnar | Day 3 Munnar | Day 4 Alleppey houseboat | Day 5 Kochi departure" },
                    "Hotels, houseboat, breakfast, private car", "Flights, entry tickets", "50% refund up to 15 days before travel."),
                T(InventoryCategory.Bus, "Chennai → Bengaluru | Volvo AC Sleeper", "Chennai", "Bengaluru", d.AddDays(10), d.AddDays(10), 30, 1350, BookingMode.Online,
                    new() { ["operator"] = "KPN Travels", ["busType"] = "Volvo Multi-Axle Sleeper", ["departureTime"] = "22:30", ["arrivalTime"] = "05:30", ["boardingPoint"] = "Koyambedu", ["droppingPoint"] = "Madiwala" },
                    "Water bottle, blanket", "Meals", "Non-refundable within 24 hours of departure."),
                testCar,
                T(InventoryCategory.Visa, "Dubai Tourist Visa | 30 days single entry", "UAE", null, d.AddDays(1), d.AddDays(90), 50, 6500, BookingMode.Offline,
                    new() { ["country"] = "United Arab Emirates", ["visaType"] = "Tourist", ["entry"] = "Single", ["validity"] = "58 days from issue", ["stayDuration"] = "30 days",
                            ["processingTime"] = "3-4 working days", ["documentsRequired"] = "Passport scan (6 months validity), photo, PAN card" },
                    "Visa fee, service charge", "Insurance, OK to board", "Non-refundable once submitted."),
                T(InventoryCategory.Activity, "Dubai Desert Safari with BBQ Dinner", "Dubai", null, d.AddDays(5), d.AddDays(120), 20, 5200, BookingMode.Online,
                    new() { ["duration"] = "6 hours", ["meetingPoint"] = "Hotel pickup (Dubai city)", ["timings"] = "15:00 - 21:00", ["ageLimit"] = "3+", ["difficulty"] = "Easy" },
                    "Pickup and drop, dune bashing, BBQ dinner, shows", "Quad bike", "Free cancellation up to 24 hours before."),
                T(InventoryCategory.Sightseeing, "Singapore City Tour + Gardens by the Bay", "Singapore", null, d.AddDays(5), d.AddDays(120), 15, 4800, BookingMode.Offline,
                    new() { ["duration"] = "Half day", ["pickupPoint"] = "Central hotels", ["vehicleType"] = "AC coach", ["tourType"] = "Shared (SIC)", ["guideLanguage"] = "English" },
                    "Coach, guide, Flower Dome ticket", "Meals", "Free cancellation up to 48 hours before."),
                T(InventoryCategory.Helicopter, "Kedarnath Helicopter | Phata to Kedarnath", "Phata", "Kedarnath", d.AddDays(30), d.AddDays(60), 18, 7800, BookingMode.Offline,
                    new() { ["operator"] = "Pawan Hans", ["helipad"] = "Phata", ["tripType"] = "Round trip", ["flightDuration"] = "8 min", ["weightLimit"] = "80 kg per pax" },
                    "Round-trip shuttle", "Darshan VIP pass", "Weather dependent. Full refund if cancelled by the operator."),
                T(InventoryCategory.Cruise, "Cordelia Cruise | Chennai - Sea - Chennai 2N", "Chennai", "Chennai", d.AddDays(40), d.AddDays(42), 10, 32000, BookingMode.Offline,
                    new() { ["cruiseLine"] = "Cordelia Cruises", ["shipName"] = "Empress", ["cabinType"] = "Ocean View", ["nights"] = "2", ["ports"] = "Chennai - At sea - Chennai" },
                    "Meals, entertainment, port charges", "Shore excursions, drinks", "50% refund up to 30 days before sailing."));
            await db.SaveChangesAsync();
        }

        // ---------------- Package builder demo (added last; updates the Goa holiday) ----------------
        var goa = await db.Inventories.FirstOrDefaultAsync(i => i.Title.StartsWith("Goa Beach Escape"));
        if (goa != null)
        {
            goa.PackageJson = Packages.Serialize(Packages.Normalize(new PackageInfo(
                "Sun, sand and Portuguese charm: three nights by the beach in North Goa with sightseeing in Old Goa and a sunset river cruise.",
                ["Calangute and Baga beaches", "Old Goa churches (UNESCO)", "Fort Aguada sunset", "Mandovi river cruise"], ["Beach", "Couples", "Family"], "Domestic",
                3, 4, [new("Goa", "Goa", "India")], 4, "4-star resort", "Small group (2-12)", "Easy",
                false, true, true, false, false, "Breakfast daily, 2 dinners",
                [
                    new(1, "Arrival in Goa", "Pickup at Goa airport and transfer to the resort. Evening free at Calangute beach.", null, "North Goa",
                        [new("Arrival", "Goa Airport (GOI)", "Sea Breeze Resort, Calangute", "On arrival", "Sedan (Dzire / Etios), AC", false, 75, 42, "Meet & greet at arrivals with a name board")], new(false, false, true),
                        new("Sea Breeze Resort", 4, "Deluxe room", 3, "Calangute"), null, ["Beach walk", "Welcome dinner"]),
                    new(2, "North Goa sightseeing", "Fort Aguada, Sinquerim beach, Baga and Anjuna. Evening at leisure.", null, "North Goa",
                        [new("Sightseeing", "Resort", "Resort", "09:00", "Sedan (Dzire / Etios), AC", false, 480, 60, "Full day with the car, back by 18:00")], new(true, false, false), null, null, ["Fort Aguada", "Anjuna flea market (Wednesdays)"]),
                    new(3, "Old Goa and river cruise", "Basilica of Bom Jesus and Se Cathedral in Old Goa, Panjim's Latin quarter, then a sunset cruise on the Mandovi.", null, "Panjim",
                        [new("Sightseeing", "Resort", "Old Goa and Panjim", "10:00", "Sedan (Dzire / Etios), AC", false, 420, 55, null),
                         new("Local", "Panjim jetty", "Resort", "19:30", "Sedan (Dzire / Etios), AC", false, 40, 18, "After the sunset cruise")], new(true, false, true), null, null, ["Basilica of Bom Jesus", "Fontainhas walk", "Sunset cruise"]),
                    new(4, "Departure", "Breakfast and check-out. Drop at Goa airport.", null, "North Goa",
                        [new("Departure", "Sea Breeze Resort, Calangute", "Goa Airport (GOI)", "11:00", "Sedan (Dzire / Etios), AC", false, 75, 42, "Reach the airport 2 hours before the flight")], new(true, false, false), null, null, null),
                ],
                [new("a1", "Dolphin trip", "Morning boat trip from Sinquerim", 900), new("a2", "Spice plantation tour", "With traditional Goan lunch", 1400), new("a3", "Scuba diving (Grande Island)", "Includes boat and instructor", 3500)],
                null, null, 3, true,
                [new("Is airport pickup included?", "Yes, pickup and drop at Goa airport (GOI) by private AC car."), new("Can we add extra nights?", "Yes, ask the seller when you send the request.")],
                ["Hotel check-in 14:00, check-out 11:00", "Carry a photo ID for every traveller"], "Couples' pick")));
            await db.SaveChangesAsync();
        }

        // ---------------- Transfers demo (added last): London MPV + shared shuttle, Goa sedan + Tempo Traveller ----------------
        Inventory Transfer(User seller, string title, string city, string currency, decimal from, int qty, JsonObject attrs, RateCard card)
        {
            var i = Item(seller, InventoryCategory.Car, title, city, null, d, d.AddDays(240), qty, from, Visibility.Marketplace, BookingMode.Offline, attrs,
                "Vehicle, driver, fuel, parking and tolls", "Extra waiting beyond the free time, extra stops", "Free cancellation up to 24 hours before pickup.");
            i.Currency = currency; i.AllMarkets = true;
            i.AgentMarkupType = i.HandshakeMarkupType = i.OpenMarkupType = MarkupType.Percent;
            i.AgentMarkup = 5; i.HandshakeMarkup = 8; i.OpenMarkup = 10;
            i.RateCardJson = RateCards.Serialize(RateCards.Normalize(card));
            return i;
        }
        db.Inventories.AddRange(
            Transfer(desert, "Mercedes-Benz V-Class | London MPV transfers", "London", "GBP", 70, 3,
                new() { ["vehicleType"] = "MPV", ["model"] = "Mercedes-Benz V-Class", ["vehicleClass"] = "Premium", ["ac"] = "Yes", ["seats"] = "7", ["bags"] = "7", ["driverIncluded"] = "Yes",
                        ["chauffeurLanguage"] = "English", ["carAmenities"] = "Wi-Fi, Bottled water, Flight monitoring, Child seat" },
                new RateCard(
                [
                    new("lhr-cen", "Airport transfer", "Heathrow (LHR)", "Central London", 120, null, null, 27, null, null, null, 225, false, 60, 60, true),
                    new("lhr-we", "Airport transfer", "Heathrow (LHR)", "West End", 130, null, null, 25, null, null, null, 245, false, 60, 60, true),
                    new("lgw-cen", "Airport transfer", "Gatwick (LGW)", "Central London", 150, null, null, 45, null, null, null, 280, false, 80, 60, true),
                    new("stp", "Train station", "St Pancras", "Central London", 70, null, null, 5, null, null, null, 130, false, 20, 30, false),
                ],
                [new("seat", "Child seat", 10), new("stop", "Extra stop", 15), new("wait", "Extra waiting (per 30 min)", 20)],
                new TransferRules(20, "22:00", "06:00", 24, 4))),
            Transfer(desert, "Heathrow Shuttle | London shared transfers", "London", "GBP", 22, 30,
                new() { ["vehicleType"] = "Minibus", ["model"] = "Ford Transit 16-seater", ["vehicleClass"] = "Standard", ["ac"] = "Yes", ["seats"] = "16", ["bags"] = "16", ["driverIncluded"] = "Yes" },
                new RateCard(
                [
                    new("lhr-cen", "Airport transfer", "Heathrow (LHR)", "Central London", 22, null, null, 27, "Shared shuttle every 30 minutes, drops at central hotels.", null, null, 40, true, 75, 30, false),
                    new("lhr-we", "Airport transfer", "Heathrow (LHR)", "West End", 24, null, null, 25, null, null, null, 44, true, 75, 30, false),
                ],
                [], new TransferRules(0, null, null, 12, 6))),
            Transfer(coastal, "Swift Dzire sedan | Goa airport transfers", "Goa", "INR", 1300, 6,
                new() { ["vehicleType"] = "Sedan", ["model"] = "Maruti Swift Dzire", ["vehicleClass"] = "Economy", ["ac"] = "Yes", ["seats"] = "4", ["bags"] = "2", ["driverIncluded"] = "Yes",
                        ["chauffeurLanguage"] = "English, Hindi, Konkani" },
                new RateCard(
                [
                    new("goi-n", "Airport transfer", "Goa Airport (GOI)", "North Goa (Calangute / Baga)", 1800, null, null, 42, null, null, null, 3400, false, 75, 60, true),
                    new("goi-s", "Airport transfer", "Goa Airport (GOI)", "South Goa (Colva / Benaulim)", 1500, null, null, 25, null, null, null, 2800, false, 45, 60, true),
                    new("goi-p", "Airport transfer", "Goa Airport (GOI)", "Panjim", 1300, null, null, 28, null, null, null, 2400, false, 45, 60, true),
                    new("mao-n", "Train station", "Madgaon (MAO)", "North Goa (Calangute / Baga)", 2200, null, null, 60, null, null, null, 4200, false, 90, 30, false),
                    new("full", "Hourly hire", null, "Full day (8 hrs / 80 km)", 2800, null, 8, 80, null, null, null),
                ],
                [new("seat", "Child seat", 300), new("carrier", "Luggage carrier", 200)],
                new TransferRules(25, "22:00", "06:00", 24, 3))),
            Transfer(coastal, "Tempo Traveller 12-seater | Goa transfers", "Goa", "INR", 3200, 3,
                new() { ["vehicleType"] = "Van", ["model"] = "Force Tempo Traveller", ["vehicleClass"] = "Standard", ["ac"] = "Yes", ["seats"] = "12", ["bags"] = "10", ["driverIncluded"] = "Yes" },
                new RateCard(
                [
                    new("goi-n", "Airport transfer", "Goa Airport (GOI)", "North Goa (Calangute / Baga)", 4200, null, null, 42, null, null, null, 8000, false, 75, 60, true),
                    new("goi-s", "Airport transfer", "Goa Airport (GOI)", "South Goa (Colva / Benaulim)", 3600, null, null, 25, null, null, null, 6800, false, 45, 60, true),
                    new("goi-p", "Airport transfer", "Goa Airport (GOI)", "Panjim", 3200, null, null, 28, null, null, null, 6000, false, 45, 60, true),
                ],
                [new("carrier", "Luggage carrier", 300)],
                new TransferRules(25, "22:00", "06:00", 24, 3))));
        await db.SaveChangesAsync();

        // ---------------- Buses demo (added last): three operators on Bengaluru → Goa with seat maps, daily for 30 days ----------------
        static List<BusSeat> Sleeper21(int rows, int deck, string p) => Enumerable.Range(0, rows).SelectMany(r => new[]
            { new BusSeat($"{p}{r * 3 + 1}", deck, r, 0, "Sleeper", false, false), new BusSeat($"{p}{r * 3 + 2}", deck, r, 2, "Sleeper", false, false), new BusSeat($"{p}{r * 3 + 3}", deck, r, 3, "Sleeper", false, false) }).ToList();
        static List<BusSeat> Seater21(int rows) => Enumerable.Range(0, rows).SelectMany(r => new[]
            { new BusSeat($"{r * 3 + 1}", 0, r, 0, "Seater", false, false), new BusSeat($"{r * 3 + 2}", 0, r, 2, "Seater", false, false), new BusSeat($"{r * 3 + 3}", 0, r, 3, "Seater", false, false) }).ToList();
        static List<BusSeat> Seater22(int rows) => Enumerable.Range(0, rows).SelectMany(r => new[]
            { new BusSeat($"{r * 4 + 1}", 0, r, 0, "Seater", false, false), new BusSeat($"{r * 4 + 2}", 0, r, 1, "Seater", false, false),
              new BusSeat($"{r * 4 + 3}", 0, r, 3, "Seater", false, false), new BusSeat($"{r * 4 + 4}", 0, r, 4, "Seater", false, false) }).ToList();
        static List<BusSeat> Ladies(List<BusSeat> s, params string[] ids) => s.Select(x => ids.Contains(x.Id) ? x with { Ladies = true } : x).ToList();
        List<BusCancelSlab> slabs = [new(48, 90), new(24, 75), new(12, 50), new(0, 0)];
        Inventory Bus(User seller, string title, string op, string type, string dep, string arr, BusInfo info, BookingMode mode)
        {
            var i = Item(seller, InventoryCategory.Bus, title, "Bengaluru", "Goa", null, null, 0, 0, Visibility.Marketplace, mode,
                new() { ["operator"] = op, ["busType"] = type, ["departureTime"] = dep, ["arrivalTime"] = arr, ["boardingPoint"] = info.Boarding[0].Name, ["droppingPoint"] = info.Dropping[^1].Name },
                "Seat, water bottle, blanket (sleepers)", "Meals on the way", "90% refund 48 h before departure, 75% 24 h, 50% 12 h, none after.");
            i.UseRateCalendar = true; i.AllMarkets = true;
            i.AgentMarkupType = i.HandshakeMarkupType = i.OpenMarkupType = MarkupType.Percent;
            i.AgentMarkup = 3; i.HandshakeMarkup = 5; i.OpenMarkup = 8;
            i.BusJson = Buses.Serialize(Buses.Normalize(info));
            var seats = info.Seats.Count(s => !s.Blocked);
            var price = Buses.FromPrice(info, 0);
            for (var day = d.AddDays(1); day <= d.AddDays(30); day = day.AddDays(1))
                i.Rates.Add(new InventoryRate { Date = day, NetPrice = price, TotalQuantity = seats, AvailableQuantity = seats });
            MarketService.RecalcCalendarSummary(i);
            return i;
        }
        db.Inventories.AddRange(
            Bus(coastal, "Bengaluru → Goa | Volvo 9600 Multi-Axle AC Sleeper (2+1)", "Coastal Travels", "Volvo Multi-Axle Sleeper", "20:30", "07:30",
                new BusInfo("2+1 Sleeper", 2, 6, 4, Ladies(Sleeper21(6, 0, "L"), "L1", "L4").Concat(Sleeper21(6, 1, "U")).ToList(), null, 1650, 1450,
                    [new("", "Majestic (KSRTC bus stand)", "20:30", 0, "Platform 14", "080 2287 1234"), new("", "Anand Rao Circle", "20:45", 0, "Near flyover", null),
                     new("", "Yeshwantpur", "21:10", 0, "Metro station gate 2", null), new("", "Nelamangala", "21:40", 0, "Toll plaza", null)],
                    [new("", "Mapusa", "06:45", 1, "Bus stand", null), new("", "Panjim (Kadamba)", "07:30", 1, "Kadamba bus stand", null), new("", "Margao", "08:30", 1, "KTC bus stand", null)],
                    ["Water bottle", "Blanket", "Charging point", "Reading light", "CCTV", "GPS live tracking", "Pillow"], slabs, "11h 00m"), BookingMode.Online),
            Bus(skyline, "Bengaluru → Goa | AC Seater / Sleeper (2+1)", "SkyBus Express", "AC Sleeper", "22:00", "09:30",
                new BusInfo("Seater + Sleeper", 2, 10, 4, Ladies(Seater21(10), "1", "2").Concat(Sleeper21(6, 1, "U")).ToList(), 950, null, 1250,
                    [new("", "Majestic (KSRTC bus stand)", "22:00", 0, "Platform 9", null), new("", "Hebbal", "22:30", 0, "Esteem Mall", null)],
                    [new("", "Panjim (Kadamba)", "09:00", 1, null, null), new("", "Calangute", "09:30", 1, "Calangute circle", null)],
                    ["Water bottle", "Charging point", "CCTV", "Emergency exit"], slabs, "11h 30m"), BookingMode.Online),
            Bus(coastal, "Bengaluru → Goa | Non-AC Seater (2+2)", "Coastal Travels", "Non-AC Seater", "18:00", "06:30",
                new BusInfo("2+2 Seater", 1, 10, 5, Seater22(10), 750, null, null,
                    [new("", "Kalasipalya", "18:00", 0, "Private bus stand", null), new("", "Majestic (KSRTC bus stand)", "18:20", 0, null, null)],
                    [new("", "Panjim (Kadamba)", "06:00", 1, null, null), new("", "Margao", "06:30", 1, null, null)],
                    ["Water bottle", "Emergency exit"], slabs, "12h 30m"), BookingMode.Offline));
        await db.SaveChangesAsync();

        // ---------------- Sightseeing demo (added last): attractive tours with time slots and ticket types ----------------
        Inventory Tour(User seller, string title, string city, string currency, decimal adult, string[] images, string desc, PackageInfo p)
        {
            var i = Item(seller, InventoryCategory.Sightseeing, title, city, null, d.AddDays(1), d.AddDays(90), 300, adult, Visibility.Marketplace, BookingMode.Online,
                new() { ["duration"] = p.DurationText, ["tourType"] = p.TourCategory, ["guideLanguage"] = string.Join(", ", p.Languages ?? []), ["pickupPoint"] = p.Pickup ? "Hotel pickup" : p.MeetingPoint },
                "Guide, entry tickets listed as included, transport", "Personal expenses, tips", $"Free cancellation up to {p.FreeCancelHours} hours before the tour.");
            i.Description = desc; i.Currency = currency; i.AllMarkets = true;
            i.ImagesJson = Contracts.Json.Serialize(images);
            i.AgentMarkupType = i.HandshakeMarkupType = i.OpenMarkupType = MarkupType.Percent;
            i.AgentMarkup = 5; i.HandshakeMarkup = 8; i.OpenMarkup = 10;
            i.PackageJson = Packages.Serialize(Packages.Normalize(p));
            return i;
        }
        db.Inventories.AddRange(
            Tour(coastal, "North Goa Heritage Tour: Old Goa, Fort Aguada & sunset cruise", "Goa", "INR", 1800, ["/demo/old-goa.svg", "/demo/fort-beach.svg", "/demo/river-cruise.svg"],
                "A full day through Goa's Portuguese past: the UNESCO churches of Old Goa, the lighthouse fort at Aguada and a golden-hour cruise on the Mandovi.",
                new PackageInfo(Overview: "Walk the UNESCO-listed churches of Old Goa with a local guide, take in the Arabian Sea from Fort Aguada's ramparts and end the day on a sunset cruise with Goan music and dance.",
                    Highlights: ["Basilica of Bom Jesus and Se Cathedral", "Panoramic views from Fort Aguada", "Sunset cruise on the Mandovi with live music", "Hotel pickup from North Goa"],
                    Tags: ["Heritage", "Family", "Bestseller"], PackageType: "Day tour", Nights: 0, Days: 1, Destinations: [new("Goa", "Goa", "India")], StarRating: null, HotelCategory: null,
                    GroupSize: "Up to 20", Difficulty: "Easy", TourManager: false, Guide: true, AirportTransfer: false, VisaRequired: false, PassportRequired: false, Meals: "Lunch included",
                    Itinerary: null, Addons: [new("a1", "Goan thali lunch upgrade", "Fish curry rice and bebinca", 300)], ChildPrice: null, SingleSupplement: null,
                    BookingDeadlineDays: 0, Waitlist: false, Faqs: [new("Is hotel pickup included?", "Yes, from hotels between Calangute and Candolim. Others meet at the Panjim bus stand.")],
                    GoodToKnow: ["Wear modest clothing for the churches (shoulders and knees covered)", "Carry a cap and water", "The cruise may be replaced by a river walk in heavy rain"], Label: "Bestseller",
                    TourCategory: "City & heritage tour", DurationText: "8 hours", Languages: ["English", "Hindi", "Konkani"], MeetingPoint: "Panjim Kadamba bus stand, gate 2", Pickup: true,
                    PickupArea: "North Goa hotels (Calangute to Candolim)",
                    Stops: [new("Basilica of Bom Jesus", "45 min", "Baroque church holding the relics of St Francis Xavier.", "/demo/old-goa.svg", true),
                            new("Se Cathedral", "30 min", "One of the largest churches in Asia, home of the Golden Bell.", null, true),
                            new("Fort Aguada", "1 hour", "17th-century Portuguese fort and lighthouse above Sinquerim beach.", "/demo/fort-beach.svg", true),
                            new("Mandovi sunset cruise", "1 hour", "Live Goan folk music and dance on the river at sunset.", "/demo/river-cruise.svg", true)],
                    Tickets: [new("", "Adult", "12+", 1800), new("", "Child", "3-11", 1100), new("", "Senior", "60+", 1500)],
                    Slots: [new("", "08:30", 20, "Morning"), new("", "13:30", 15, "Afternoon + sunset")],
                    SkipLine: false, MobileTicket: true, Wheelchair: false, FreeCancelHours: 24)),
            Tour(coastal, "Spice Plantation Tour with Goan Lunch", "Goa", "INR", 1400, ["/demo/spice-farm.svg"],
                "A shaded walk through a working spice farm in Ponda: pepper, cardamom, vanilla and nutmeg, a welcome drink and a buffet lunch on banana leaf.",
                new PackageInfo(Overview: "Meet the farmers who grow Goa's spices, taste fresh cashew feni and finish with a traditional buffet lunch.",
                    Highlights: ["Guided walk through pepper, vanilla and nutmeg", "Welcome drink and buffet lunch", "Elephant-free, family-run farm"],
                    Tags: ["Nature", "Food", "Family"], PackageType: "Half day", Nights: 0, Days: 1, Destinations: [new("Ponda", "Goa", "India")], StarRating: null, HotelCategory: null,
                    GroupSize: "Up to 25", Difficulty: "Easy", TourManager: false, Guide: true, AirportTransfer: false, VisaRequired: false, PassportRequired: false, Meals: "Lunch included",
                    Itinerary: null, Addons: [], ChildPrice: null, SingleSupplement: null, BookingDeadlineDays: 0, Waitlist: false, Faqs: [], GoodToKnow: ["Wear comfortable shoes", "Mosquito repellent recommended"], Label: null,
                    TourCategory: "Nature & food", DurationText: "4 hours", Languages: ["English", "Hindi"], MeetingPoint: "Sahakari Spice Farm gate, Ponda", Pickup: false, PickupArea: null,
                    Stops: [new("Spice farm walk", "1.5 hours", "Pepper vines, cardamom, vanilla and nutmeg trees.", "/demo/spice-farm.svg", true), new("Buffet lunch", "1 hour", "Goan buffet served on banana leaf.", null, true)],
                    Tickets: [new("", "Adult", "12+", 1400), new("", "Child", "3-11", 800)],
                    Slots: [new("", "09:30", 25, null), new("", "11:30", 25, null)], SkipLine: false, MobileTicket: true, Wheelchair: true, FreeCancelHours: 24)),
            Tour(desert, "Dubai City Tour & Burj Khalifa At the Top", "Dubai", "AED", 299, ["/demo/city-skyline.svg"],
                "Old and new Dubai in one trip: abra ride across the creek, the souks, Jumeirah Mosque photo stop and skip-the-line entry to Burj Khalifa level 124/125.",
                new PackageInfo(Overview: "See Dubai's story from the creek to the clouds with a licensed guide and skip-the-line Burj Khalifa tickets.",
                    Highlights: ["Skip-the-line Burj Khalifa levels 124 / 125", "Abra ride across Dubai Creek", "Gold and spice souks"],
                    Tags: ["City", "Iconic"], PackageType: "Day tour", Nights: 0, Days: 1, Destinations: [new("Dubai", null, "United Arab Emirates")], StarRating: null, HotelCategory: null,
                    GroupSize: "Up to 30", Difficulty: "Easy", TourManager: false, Guide: true, AirportTransfer: false, VisaRequired: false, PassportRequired: false, Meals: null,
                    Itinerary: null, Addons: [], ChildPrice: null, SingleSupplement: null, BookingDeadlineDays: 0, Waitlist: false, Faqs: [], GoodToKnow: ["Carry your passport or Emirates ID"], Label: "Skip the line",
                    TourCategory: "City tour", DurationText: "6 hours", Languages: ["English", "Arabic", "Hindi"], MeetingPoint: null, Pickup: true, PickupArea: "Dubai city hotels",
                    Stops: [new("Dubai Creek abra ride", "20 min", null, null, true), new("Gold & spice souks", "45 min", null, null, false), new("Burj Khalifa At the Top", "1.5 hours", "Levels 124 and 125.", "/demo/city-skyline.svg", true)],
                    Tickets: [new("", "Adult", "12+", 299), new("", "Child", "4-11", 219)],
                    Slots: [new("", "09:00", 30, null), new("", "15:00", 30, "Sunset at the top")], SkipLine: true, MobileTicket: true, Wheelchair: true, FreeCancelHours: 48)));
        await db.SaveChangesAsync();

        // ---------------- Visa demo (added last): rich visa products with document checklists and express service ----------------
        Inventory Visa(User seller, string title, string currency, VisaInfo v, string desc)
        {
            var info = Visas.Normalize(v)!;
            var i = Item(seller, InventoryCategory.Visa, title, info.Country, null, d, d.AddDays(365), 500, Visas.Adult(info), Visibility.Marketplace, BookingMode.Online,
                new() { ["country"] = info.Country, ["visaType"] = info.VisaType, ["entry"] = info.Entry, ["stayDuration"] = info.StayDays is { } st ? $"{st} days" : null,
                        ["processingTime"] = $"{info.ProcessingDays} working days", ["validity"] = info.ValidityDays is { } vd ? $"{vd} days" : null },
                "Visa processing, embassy fee, service charge", "Travel insurance, courier (unless stated)", info.RejectionPolicy);
            i.Description = desc; i.Currency = currency; i.AllMarkets = true;
            i.AgentMarkupType = i.HandshakeMarkupType = i.OpenMarkupType = MarkupType.Percent;
            i.AgentMarkup = 3; i.HandshakeMarkup = 5; i.OpenMarkup = 8;
            i.VisaJson = Visas.Serialize(info);
            return i;
        }
        List<VisaDoc> basics = [new("Passport (front and back)", "Valid for 6+ months from travel, 2 blank pages", true), new("Passport-size photo", "White background, 35 x 45 mm, taken in the last 3 months", true)];
        // Dubai (owner's reference page): documents per visa type, important info and FAQs.
        VisaDoc photo = new("Photograph", "Upload scanned colour copy of your passport-sized photograph.\nPhoto should be taken against a white background.\nDimensions should be 45mm height x 35mm width.", true);
        VisaDoc passport = new("Passport", "Upload coloured copies of the front and last page of your passport.\nEnsure that passport should be valid for 6 months from the date of entry to Dubai.", true, true, true);
        VisaDoc pan = new("Pan card", "Applicants need to upload a scanned copy of their PAN card.\nIf you are a student or a minor travelling with your parent / guardian, their PAN card is required too.", true, true, true);
        List<string> uaeInfo = ["All Indian passport holders require a valid visa to enter Dubai.",
            "Each applicant must have all the mandatory documents mentioned in the document requirement section.",
            "Our visa experts or the embassy may ask for additional documents to process your visa. Your cooperation is essential for a positive outcome.",
            "Fees may vary if the embassy's rates change."];
        List<VisaFaq> uaeFaqs = [new("What if I stay beyond the mentioned stay duration as per e-visa?", "If you exceed the stay duration on the e-visa, you may be required to pay fines, be deported, or be forbidden from future travel to the UAE."),
            new("How many days before can I apply for a Dubai visa?", "Up to 58 days before travel. Apply at least 4 working days before (1 day with express)."),
            new("Is travel insurance required for Dubai?", "It is not mandatory for a tourist visa, but strongly recommended."),
            new("If I have been issued a UAE visa but did not travel on it, do I need to cancel it?", "No. An unused visa expires on its own after its validity."),
            new("If my application is rejected, will I get a refund of my visa fee?", "The embassy fee is not refunded once submitted. The service fee is refunded only if we cancel before submission."),
            new("Can I apply for another visa while my UAE visa is in progress?", "Yes, as long as your passport is not held at an embassy.")];
        const string uaePolicy = "Embassy fee is not refunded once submitted. Service fee refunded if we cancel before submission.";
        db.Inventories.AddRange(
            Visa(desert, "UAE Tourist e-Visa | 30 days, single entry", "AED",
                new VisaInfo("United Arab Emirates", "Tourist", "Single", 58, 30, 4, 300, 50, 300, 30, true, 1, 120, true,
                    [photo, passport, pan, new("Confirmed return ticket", "Booking or PNR copy", false, false), new("Hotel booking", "For the whole stay", false, false)],
                    ["Applicants under 18 travel with a parent"], uaePolicy, uaeFaqs, uaeInfo),
                "Fast UAE e-visa for Indian travellers: 30 days in the UAE, delivered as a PDF. Express in 24 hours."),
            Visa(desert, "UAE Tourist e-Visa | 60 days, multiple entry", "AED",
                new VisaInfo("United Arab Emirates", "Tourist", "Multiple", 58, 60, 4, 750, 60, 750, 40, true, 1, 120, true, [photo, passport, pan], [], uaePolicy, uaeFaqs, uaeInfo),
                "60 days in the UAE with multiple entries, delivered as a PDF."),
            Visa(desert, "UAE Business e-Visa | 30 days", "AED",
                new VisaInfo("United Arab Emirates", "Business", "Single", 58, 30, 5, 450, 80, null, null, false, null, null, true,
                    [photo, passport, pan, new("Invitation letter", "From the UAE company you are visiting, on its letterhead", true, false)], [], uaePolicy, uaeFaqs, uaeInfo),
                "Business e-visa for meetings and conferences in the UAE."),
            Visa(desert, "UAE Transit e-Visa | 96 hours", "AED",
                new VisaInfo("United Arab Emirates", "Transit", "Single", 30, 4, 3, 75, 40, 75, 30, false, null, null, true,
                    [photo, passport, pan, new("Flight ticket", "Both arrival and departure flight tickets are required to apply for the Dubai transit e-visa.", true)], [], uaePolicy, uaeFaqs, uaeInfo),
                "Stop over in Dubai for up to 96 hours between flights."),
            Visa(desert, "UAE Job Seeker Visa | 60 days", "AED",
                new VisaInfo("United Arab Emirates", "Job Seeker", "Single", 60, 60, 7, 900, 150, null, null, false, null, null, true,
                    [new("Photograph", "Photograph required.", true), new("Passport", "Passport required.", true), new("Degree certificate", "Bachelor's degree or higher, attested", true)],
                    ["Graduates from the top 500 universities, or skilled workers in levels 1-3"], uaePolicy, uaeFaqs, uaeInfo),
                "Look for work in the UAE for 60 days without a sponsor."),
            Visa(skyline, "Singapore Tourist e-Visa | 30 days", "INR",
                new VisaInfo("Singapore", "Tourist", "Multiple", 63, 30, 5, 2200, 800, 2200, 600, false, null, null, true,
                    [.. basics, new("Bank statement", "Last 3 months, stamped", true), new("Cover letter", "Purpose and dates of travel", true), new("Income tax return", "Last year (ITR-V)", false)],
                    ["Indian passport holders", "Valid for tourism and visiting friends / family"], "Fees are not refunded once submitted to the ICA.", [], null),
                "Singapore multiple-entry tourist e-visa, valid about two months with 30 days per visit."),
            Visa(coastal, "France Schengen Tourist Visa | sticker visa", "INR",
                new VisaInfo("France (Schengen)", "Tourist", "Multiple", 90, 90, 15, 7800, 2500, 4500, 2000, false, null, null, false,
                    [.. basics, new("Bank statement", "Last 6 months with balance", true), new("Travel insurance", "Schengen cover of EUR 30,000+", true),
                     new("Flight and hotel bookings", "For the whole trip", true, false), new("Leave letter / NOC", "From the employer", true), new("Income tax returns", "Last 3 years", false)],
                    ["Biometrics at VFS required", "Apply up to 6 months before travel"], "VFS and embassy fees are not refunded. Service fee refunded if we cancel before the appointment.",
                    [new("Do I need to visit VFS?", "Yes, for fingerprints and photo. We book the appointment.")], ["Courier back to your agency is included"]),
                "Schengen tourist visa through the French consulate: we check your file, book the VFS appointment and courier the passport back."));
        await db.SaveChangesAsync();

        // ---------------- Visa comparison demo (added last): a second agency sells the same UAE 30-day tourist visa ----------------
        db.Inventories.Add(Visa(coastal, "UAE 30-day Tourist e-Visa (single entry)", "INR",
            new VisaInfo("United Arab Emirates", "Tourist", "Single", 58, 30, 3, 6200, 900, 6200, 700, true, 1, 2000, true,
                [photo, passport], ["Applicants under 18 travel with a parent"], "Embassy fee is not refunded once submitted. Service fee refunded before submission.", uaeFaqs, uaeInfo),
            "UAE 30-day tourist e-visa with fewer documents: photo and passport only. Express in 24 hours."));
        await db.SaveChangesAsync();

        // ---------------- Cruise demo (added last): ship, day-by-day ports, cabin categories, sail dates with per-person fares ----------------
        Inventory Cruise(User seller, string title, string currency, CruiseInfo info, string description, string inclusions, string exclusions, string cancellation)
        {
            var c = Cruises.Normalize(info)!;
            var open = Cruises.Upcoming(c).ToList();
            var i = Item(seller, InventoryCategory.Cruise, title, c.EmbarkPort, c.Region, open[0].Date, c.Sailings[^1].Date, Cruises.SellableCabins(c), Cruises.FromCabin(c),
                Visibility.Marketplace, BookingMode.Online,
                new() { ["cruiseLine"] = c.Line, ["shipName"] = c.Ship, ["cabinType"] = "Interior", ["nights"] = c.Nights.ToString(), ["ports"] = string.Join(", ", c.Days.Where(x => !x.AtSea).Select(x => x.Port).Distinct()) },
                inclusions, exclusions, cancellation);
            i.Currency = currency; i.AllMarkets = true; i.AllowResale = true; i.AllowPartnerChannels = true;
            i.AgentMarkupType = i.HandshakeMarkupType = i.OpenMarkupType = MarkupType.Percent;
            i.AgentMarkup = 3; i.HandshakeMarkup = 5; i.OpenMarkup = 8;
            i.Description = description;
            i.ImagesJson = Contracts.Json.Serialize(new List<string> { c.ShipImage ?? "/demo/cruise-ship.svg" }.Concat(c.Cabins.Select(x => x.Image).OfType<string>()).Distinct().ToList());
            i.CruiseJson = Cruises.Serialize(c);
            return i;
        }
        List<CruiseSailing> Sailings(int[] days, Func<int, List<CruiseFare>> fares) => days.Select((x, k) => new CruiseSailing("", d.AddDays(x), fares(k))).ToList();
        db.Inventories.AddRange(
            Cruise(coastal, "4-Night Penang & Phuket Cruise from Singapore", "INR",
                new CruiseInfo("Azure Star Cruises", "Azure Navigator", 4, "Southeast Asia", "Singapore",
                    [
                        new(1, "Singapore", "Singapore", null, "17:00", false, "Board at Marina Bay Cruise Centre from 13:00. Sail-away party on the pool deck as the city skyline lights up.", "/demo/city-skyline.svg",
                            ["Ride-hailing apps are the easiest way to the cruise terminal", "Arrive at the terminal at least 3 hours before departure"]),
                        new(2, "Penang", "Malaysia", "13:00", "21:00", false, "George Town's UNESCO streets: clan houses, street art and hawker food. Take the funicular up Penang Hill for the view.", "/demo/old-goa.svg",
                            ["Ringgit (MYR) is the local currency; small notes for hawker stalls", "The funicular queue is shortest late afternoon"]),
                        new(3, "Phuket", "Thailand", "08:00", "18:00", false, "Beaches, the Big Buddha and island hopping to Phang Nga Bay by longtail boat.", "/demo/fort-beach.svg",
                            ["Agree longtail boat and taxi prices before you get in", "Cover shoulders and knees at temples"]),
                        new(4, "At sea", null, null, null, true, "A full day on board: pools, waterslides, spa, shows and the casino.", null, null),
                        new(5, "Singapore", "Singapore", "07:00", null, false, "Breakfast on board, then disembark from 07:30.", null, null),
                    ],
                    [
                        new("I1", "Interior Stateroom", "Interior", "Cosy inside cabin with two beds that convert to a queen, sofa and en-suite shower.", 150, "Decks 6-10", 4, "/demo/cabin-interior.svg", ["Two beds or queen", "TV", "Mini fridge", "Safe"]),
                        new("O1", "Ocean View Stateroom", "Ocean View", "A large window looking out to sea, sitting area and en-suite.", 180, "Decks 3-8", 4, "/demo/cabin-oceanview.svg", ["Sea-view window", "Sitting area", "TV", "Hair dryer"]),
                        new("B1", "Balcony Stateroom", "Balcony", "Your own private balcony with two chairs, queen bed and sofa bed.", 200, "Decks 7-11", 4, "/demo/cabin-balcony.svg", ["Private balcony", "Sofa bed", "Bathrobes", "Mini bar"]),
                        new("S1", "Junior Suite", "Suite", "More space, a bigger balcony, bathtub and priority boarding.", 290, "Decks 8-10", 4, "/demo/cabin-suite.svg", ["Large balcony", "Bathtub", "Priority boarding", "Welcome sparkling wine"]),
                    ],
                    Sailings([14, 21, 35, 49, 63], k => [
                        new("I1", 32500 + k * 500, 58500 + k * 900, 14500, 9900, 12), new("O1", 38900 + k * 500, 70000 + k * 900, 15500, 9900, 8),
                        new("B1", 49500 + k * 500, 89000 + k * 900, 16500, 11900, 6), new("S1", 89000 + k * 1000, null, 19500, 12900, 2)]),
                    PortCharges: 6200, Gratuities: 2900, ShipImage: "/demo/cruise-ship.svg",
                    ShipYear: 2002, ShipRefit: 2019, Tonnage: 139000, Decks: 15, GuestCapacity: 3800, Crew: 1200,
                    Highlights: ["George Town, Penang (UNESCO heritage)", "Phuket beaches and Big Buddha", "Longest waterslide at sea", "Broadway-style shows every night"],
                    Dining: ["Main dining room (included)", "Buffet (included)", "Italian trattoria (extra)", "Seafood grill (extra)", "Taco bar (included)"],
                    Activities: ["Waterslides and pool deck", "Ice-skating show", "Rock-climbing wall", "Escape room", "Kids club (3-11) and teen lounge", "Casino"],
                    Included: ["Cabin for 4 nights", "All meals in the main dining room and buffet", "Water, tea, coffee and juice at breakfast", "Shows, pools and most activities", "Kids club"],
                    NotIncluded: ["Shore excursions", "Speciality restaurants and drinks packages", "Wi-Fi", "Visa for Malaysia / Thailand (if needed)", "Travel insurance"],
                    DepositPercent: 25, FinalPaymentDays: 45, Cancellation: [new(90, 0), new(60, 25), new(30, 50), new(15, 75), new(0, 100)],
                    PassportRequired: true, VisaNote: "Indian passport holders need a valid Singapore visa; Malaysia and Thailand port calls follow the cruise line's rules.", ChildMaxAge: 11, DressCode: "Smart casual; one optional formal night"),
                "Four nights from Singapore to George Town in Penang and Phuket in Thailand, with a day at sea on a big resort ship: waterslides, shows, kids club and plenty of included dining.",
                "Cabin, all meals in the main dining room and buffet, shows, pools and activities, port charges and gratuities (shown separately)",
                "Shore excursions, speciality dining, drinks packages, Wi-Fi, visas, insurance",
                "Free cancellation 90+ days before sailing, then 25% (60 days), 50% (30 days), 75% (15 days), 100% after."),
            Cruise(desert, "3-Night Arabian Gulf Cruise from Dubai", "AED",
                new CruiseInfo("Azure Star Cruises", "Azure Pearl", 3, "Arabian Gulf", "Dubai",
                    [
                        new(1, "Dubai", "United Arab Emirates", null, "22:00", false, "Board at Mina Rashid from 15:00 and sail past the lit-up Dubai skyline.", "/demo/port-desert.svg", ["Taxis and the metro reach Mina Rashid easily"]),
                        new(2, "Abu Dhabi", "United Arab Emirates", "09:00", "20:00", false, "The Sheikh Zayed Grand Mosque, the Louvre Abu Dhabi and Yas Island.", "/demo/port-desert.svg", ["Modest clothing for the mosque; abayas are provided"]),
                        new(3, "Sir Bani Yas Island", "United Arab Emirates", "08:00", "17:00", false, "A private beach day on a wildlife island: safari drives, kayaking and the beach club.", "/demo/port-island.svg", ["Book the wildlife safari early; it sells out"]),
                        new(4, "Dubai", "United Arab Emirates", "06:00", null, false, "Disembark after breakfast.", null, null),
                    ],
                    [
                        new("I1", "Interior", "Interior", "Inside cabin with two beds or a queen.", 140, "Decks 5-9", 3, "/demo/cabin-interior.svg", ["TV", "Safe"]),
                        new("O1", "Ocean View", "Ocean View", "Window cabin with a sea view.", 170, "Decks 4-8", 3, "/demo/cabin-oceanview.svg", ["Sea-view window", "Sitting area"]),
                        new("B1", "Balcony", "Balcony", "Private balcony and sitting area.", 190, "Decks 8-11", 4, "/demo/cabin-balcony.svg", ["Private balcony", "Sofa bed"]),
                        new("S1", "Suite", "Suite", "Large suite with a living area and a big balcony.", 320, "Deck 11", 4, "/demo/cabin-suite.svg", ["Living area", "Bathtub", "Butler"]),
                    ],
                    Sailings([10, 17, 24, 31], k => [
                        new("I1", 1450, 2500, 650, 450, 10), new("O1", 1790, 3100, 700, 450, 8), new("B1", 2350, 4100, 750, 500, 6), new("S1", 4900, null, 900, 600, 2)]),
                    PortCharges: 320, Gratuities: 150, ShipImage: "/demo/cruise-ship.svg",
                    ShipYear: 2010, Tonnage: 92000, Decks: 13, GuestCapacity: 2400, Crew: 900,
                    Highlights: ["Sheikh Zayed Grand Mosque", "Beach day on Sir Bani Yas Island", "Sail-away past the Dubai skyline"],
                    Dining: ["Main dining room (included)", "Buffet (included)", "Steakhouse (extra)"],
                    Activities: ["Pool deck", "Spa", "Theatre shows", "Kids club"],
                    Included: ["Cabin for 3 nights", "All main meals", "Shows and pools"], NotIncluded: ["Shore excursions", "Drinks packages", "Wi-Fi"],
                    DepositPercent: 20, FinalPaymentDays: 30, Cancellation: [new(60, 0), new(30, 50), new(0, 100)],
                    PassportRequired: true, VisaNote: "A valid UAE visa or visa on arrival is needed.", ChildMaxAge: 11, DressCode: "Smart casual"),
                "A short Gulf getaway: Abu Dhabi's grand mosque and museums, then a beach and wildlife day on Sir Bani Yas Island.",
                "Cabin, main meals, shows; port charges and gratuities shown separately", "Shore excursions, drinks, Wi-Fi",
                "Free cancellation 60+ days before sailing, 50% from 30 days, 100% after."));
        await db.SaveChangesAsync();

        // ---------------- Events demo (added last): auditorium, open ground and hall layouts with shows, offers and rich content ----------------
        Inventory Event(User seller, string title, string currency, EventInfo info, string description, string inclusions, string cancellation)
        {
            var e = Events.Normalize(info)!;
            var shows = Events.Upcoming(e).ToList();
            var i = Item(seller, InventoryCategory.Event, title, e.City, e.VenueName, shows[0].Start.Date, e.Shows[^1].Start.Date,
                Events.SellablePerShow(e) * shows.Count, e.Sections.Min(s => s.Price), Visibility.Marketplace, BookingMode.Online,
                new() { ["eventType"] = e.EventType, ["venue"] = e.VenueName, ["language"] = e.Language, ["ageLimit"] = e.AgeLimit, ["duration"] = e.Duration },
                inclusions, null, cancellation);
            i.Currency = currency; i.AllMarkets = true; i.AllowResale = true; i.AllowPartnerChannels = true;
            i.AgentMarkupType = i.HandshakeMarkupType = i.OpenMarkupType = MarkupType.Percent;
            i.AgentMarkup = 5; i.HandshakeMarkup = 8; i.OpenMarkup = 12;
            i.Description = description;
            i.ImagesJson = Contracts.Json.Serialize(new List<string> { e.Banner! });
            i.EventJson = Events.Serialize(e);
            return i;
        }
        DateTime At(int days, int h, int m = 0) => d.AddDays(days).AddHours(h).AddMinutes(m);
        db.Inventories.AddRange(
            Event(skyline, "The Big Laugh Tour: Stand-up Comedy Night", "INR",
                new EventInfo("Comedy", "Laugh Riot Live", "Rangmanch Auditorium", "Bandra Reclamation, Bandra West", "Mumbai", "Auditorium",
                    [
                        new("PS", "Premium stalls", "Seated", "#f29f05", 18, 8, 64, 22, 1499, Rows: 6, SeatsPerRow: 22, Curved: true, FirstRow: "A", AisleAfter: [6, 16], Wheelchair: ["PS-A1", "PS-A22"]),
                        new("ST", "Stalls", "Seated", "#124e78", 10, 33, 80, 32, 999, Rows: 10, SeatsPerRow: 26, Curved: true, FirstRow: "G", AisleAfter: [7, 19], Blocked: ["ST-M12", "ST-M13", "ST-M14", "ST-M15"]),
                        new("BA", "Balcony", "Seated", "#0e7490", 6, 70, 88, 26, 599, Rows: 8, SeatsPerRow: 30, Curved: true, FirstRow: "A", AisleAfter: [10, 20], Note: "Upper level, lift access"),
                    ],
                    [new("", At(12, 19, 30), "18:45", "21:30"), new("", At(13, 16), "15:15", "18:00"), new("", At(13, 20), "19:15", "22:00", Prices: new() { ["PS"] = 1699 })],
                    "Stage", 19.0544, 72.8253, "Hindi, English", "16+", "2 hours",
                    [new("Rohan Kapoor", "Headliner", null), new("Meera Shah", "Opening act", null), new("Arjun Das", "Host", null)],
                    [new("18:45", "Gates open"), new("19:30", "Opening act"), new("20:00", "Rohan Kapoor"), new("21:30", "Show ends")],
                    ["Brand-new 2026 material", "Curved auditorium: every seat faces the stage", "Food court and bar in the foyer"],
                    ["Carry a valid photo ID", "No re-entry once you leave", "Recording the show is not allowed", "Parking is limited: use the metro or cabs"],
                    [new("Is there an age limit?", "16 and above; under-18s with a parent."), new("Are seats numbered?", "Yes. Your seat number is on the e-ticket.")],
                    "/demo/event-comedy.svg", d.AddDays(5), 15, 4, 10, MaxPerOrder: 10, HoldMinutes: 10),
                "Two hours of brand-new stand-up from Rohan Kapoor, with an opening act and host, in Mumbai's curved Rangmanch Auditorium.",
                "Reserved seat, e-ticket with QR", "Tickets are non-refundable; exchange to another show up to 24 hours before."),
            Event(coastal, "Sunset Beats Festival 2026, Vagator", "INR",
                new EventInfo("Festival", "Sunset Beats", "Vagator Beach Grounds", "Ozran Beach Road, Vagator", "Goa", "Open ground",
                    [
                        new("FP", "Fan pit", "Standing", "#f29f05", 25, 8, 50, 18, 3499, Capacity: 400, Note: "Right in front of the stage"),
                        new("VT", "VIP tables", "Tables", "#c9a227", 4, 8, 19, 40, 6999, Tables: 12, SeatsPerTable: 6, Note: "Table service, private bar"),
                        new("GA", "General admission lawn", "Standing", "#124e78", 25, 30, 71, 52, 1999, Capacity: 2000),
                    ],
                    [new("", At(25, 16), "15:00", "23:00"), new("", At(26, 16), "15:00", "23:00")],
                    "Main stage", 15.6009, 73.7346, "English", "18+", "7 hours",
                    [new("DJ Nova", "Headliner", null), new("Kai Rivers", "Sunset set", null), new("The Tide", "Live band", null), new("Mira K", "Opening DJ", null)],
                    [new("15:00", "Gates open"), new("16:00", "Mira K"), new("17:30", "Kai Rivers: sunset set"), new("19:30", "The Tide (live)"), new("21:00", "DJ Nova")],
                    ["Two days of beachside music", "Sunset set over the Arabian Sea", "Food and craft market"],
                    ["18+ only, ID checked at the gate", "No outside food or drinks", "Cashless venue: top up the wristband on site"],
                    [new("Can I re-enter?", "Yes, with your wristband on the same day.")],
                    "/demo/event-festival.svg", d.AddDays(10), 20, 6, 10, MaxPerOrder: 12, HoldMinutes: 15),
                "A two-day beach music festival in Vagator with a sunset set, a live band and a headline DJ.",
                "Entry wristband, e-ticket with QR; VIP tables include table service", "Non-refundable; transferable to a friend by contacting the organiser."),
            Event(desert, "Travel Tech Summit Dubai 2026", "AED",
                new EventInfo("Conference", "Gulf Travel Forum", "Al Noor Convention Hall", "Sheikh Zayed Road", "Dubai", "Hall",
                    [
                        new("FT", "Front tables", "Tables", "#f29f05", 15, 8, 70, 26, 899, Tables: 10, SeatsPerTable: 8, Note: "Lunch at your table"),
                        new("TH", "Theatre rows", "Seated", "#124e78", 15, 38, 70, 34, 499, Rows: 10, SeatsPerRow: 20, AisleAfter: [10]),
                        new("EX", "Expo pass", "Standing", "#0e7490", 15, 76, 70, 18, 149, Capacity: 300, Note: "Exhibition floor only"),
                    ],
                    [new("", At(40, 9), "08:00", "18:00")],
                    "Main stage", 25.2048, 55.2708, "English", "All ages", "Full day",
                    [new("Sara Al Mansoori", "Keynote", null), new("David Chen", "Panel: AI in travel", null)],
                    [new("08:00", "Registration"), new("09:00", "Keynote"), new("11:00", "Panels"), new("13:00", "Lunch"), new("14:00", "Workshops"), new("17:00", "Networking")],
                    ["Keynotes from airline and hotel leaders", "Expo with 40 travel tech companies"], ["Business attire", "Bring business cards"], null,
                    "/demo/event-summit.svg", null, null, 5, 10, MaxPerOrder: 20, HoldMinutes: 10),
                "A one-day summit on travel technology: keynotes, panels, workshops and an expo floor.",
                "Seat or pass, lunch for table seats, e-ticket with QR", "Refund 50% up to 14 days before; name changes free."));
        await db.SaveChangesAsync();

        // ---------------- Holiday payment milestones and cancellation schedule (Goa holiday) ----------------
        var goaHoliday = await db.Inventories.FirstOrDefaultAsync(i => i.Title.StartsWith("Goa Beach Escape"));
        if (goaHoliday != null && Packages.Parse(goaHoliday.PackageJson) is { } goaPkg)
        {
            goaHoliday.PackageJson = Packages.Serialize(Packages.Normalize(goaPkg with
            {
                Payments = [new("Booking", 30, null), new("Balance", 70, 21)],
                Cancellation = [new(30, 75), new(15, 50)],
                Fares = new PackageFares(goaHoliday.NetPrice, 6500, 19999, 15999, 11999, 2500, Gst: true),
            }));
            await db.SaveChangesAsync();
        }

        // ---------------- Goa cabs priced per km (Ola / Uber style), added last so earlier demo IDs stay the same ----------------
        Inventory Cab(string title, string type, string model, int seats, int bags, decimal baseFare, decimal perKm, decimal minFare, int qty)
        {
            var cab = Item(coastal, InventoryCategory.Car, title, "Goa", "North and South Goa", d, d.AddDays(365), qty, minFare, Visibility.Marketplace, BookingMode.Online,
                new() { ["vehicleType"] = type, ["model"] = model, ["vehicleClass"] = "Standard", ["ac"] = "Yes", ["seats"] = seats.ToString(), ["bags"] = bags.ToString(), ["driverIncluded"] = "Yes" },
                "Car with driver, fuel, tolls and parking", "Night charges after 10 pm (25%)", "Free cancellation up to 6 hours before pickup.");
            cab.RateCardJson = RateCards.Serialize(RateCards.Normalize(new RateCard([], [new("baby", "Child seat", 200)], new TransferRules(25, "22:00", "06:00", 6, 2),
                new KmRate(baseFare, perKm, minFare, 4, 400, ["Goa"], 45, true))));
            cab.NetPrice = RateCards.FromPrice(RateCards.Parse(cab.RateCardJson)!);
            return cab;
        }
        db.Inventories.AddRange(
            Cab("Goa cab: Sedan (Dzire / Etios), per km", "Sedan", "Maruti Dzire", 4, 2, 150, 16, 400, 6),
            Cab("Goa cab: SUV (Innova Crysta), per km", "SUV", "Toyota Innova Crysta", 6, 4, 250, 22, 650, 4));
        await db.SaveChangesAsync();

        // ---------------- Hotel rooms by occupancy (Taj Fort Aguada) and vehicle choices on the Goa sedan cab ----------------
        var tajGoa = await db.Inventories.FirstOrDefaultAsync(i => i.Title.StartsWith("Taj Fort Aguada Resort"));
        if (tajGoa != null) tajGoa.HotelJson = Hotels.Serialize(Hotels.Normalize(new HotelRooms(12500, 4500, 3000, 1500, 3, 2, 11)));
        var goaSedan = await db.Inventories.FirstOrDefaultAsync(i => i.Title.StartsWith("Goa cab: Sedan"));
        if (goaSedan != null && RateCards.Parse(goaSedan.RateCardJson) is { } sedanCard)
        {
            goaSedan.Title = "Goa cab: Sedan, SUV or Tempo Traveller, per km";
            goaSedan.RateCardJson = RateCards.Serialize(RateCards.Normalize(sedanCard with
            {
                Vehicles = [new("suv", "SUV (Toyota Innova Crysta)", 6, 4, null, new KmRate(250, 22, 650)), new("tt", "Tempo Traveller (Force, 15 seats)", 15, 10, null, new KmRate(500, 32, 1500))],
            }));
        }
        await db.SaveChangesAsync();

        // ---------------- Dubai helicopter tour: per person or the whole helicopter privately (added last so earlier demo IDs stay the same) ----------------
        var heli = Item(desert, InventoryCategory.Helicopter, "Dubai Helicopter Tour | Palm Jumeirah & Burj Al Arab, 12 min", "Dubai Heliport (Atlantis The Palm)", "Palm Jumeirah",
            d.AddDays(1), d.AddDays(180), 40, 715, Visibility.Marketplace, BookingMode.Online,
            new() { ["operator"] = "HeliDubai", ["helipad"] = "Atlantis The Palm", ["tripType"] = "Joy ride", ["flightDuration"] = "12 min", ["weightLimit"] = "Up to 5 persons per flight",
                ["privatePrice"] = "3575", ["privateSeats"] = "5" },
            "12-minute flight over Palm Jumeirah, Atlantis and Burj Al Arab\nSafety briefing\nFlight certificate", "Hotel transfers\nPhotos and video",
            "Free cancellation 48 hours before the flight. Weather cancellations are refunded in full.");
        heli.Currency = "AED"; heli.Markets = ",AE,IN,";
        db.Inventories.Add(heli);
        await db.SaveChangesAsync();

        logger.LogInformation("Demo data seeded. Demo agents use password {Password}", DemoPassword);
    }

    private static User NewUser(string title, string first, string last, string agency, string email, string phone, string city,
        PlanTier plan, string password = DemoPassword, UserRole role = UserRole.Agent) => new()
    {
        Title = title, FirstName = first, LastName = last, AgencyName = agency, Email = email, Phone = phone, City = city,
        Country = "India", Plan = plan, Role = role, Status = AccountStatus.Active,
        PasswordHash = BCrypt.Net.BCrypt.HashPassword(password),
        ReferralCode = "M4T" + Crypto.RandomCode(6),
        PlanExpiresAt = DateTime.UtcNow.AddYears(1),
        About = role == UserRole.Agent ? $"{agency} is a trusted travel partner based in {city}." : null
    };

    private static Inventory Item(User seller, InventoryCategory cat, string title, string? origin, string? dest,
        DateTime? start, DateTime? end, int qty, decimal net, Visibility vis, BookingMode mode, JsonObject attrs,
        string? inclusions, string? exclusions, string? cancellation, bool api = false) => new()
    {
        SellerId = seller.Id, Category = cat, Title = title, Origin = origin, Destination = dest,
        StartDate = start, EndDate = end, TotalQuantity = qty, AvailableQuantity = qty, NetPrice = net,
        Visibility = vis, BookingMode = mode, ApiDistribution = api, AttributesJson = attrs.ToJsonString(),
        Unit = cat switch
        {
            InventoryCategory.Hotel => "room", InventoryCategory.Car => "vehicle", InventoryCategory.Visa => "application",
            InventoryCategory.Cruise => "cabin", InventoryCategory.Event => "ticket", InventoryCategory.Holidays or InventoryCategory.Activity or InventoryCategory.Sightseeing => "pax",
            _ => "seat"
        },
        Description = $"{title}. Offered by {seller.AgencyName}. Contact the seller for group requirements.",
        Inclusions = inclusions, Exclusions = exclusions, CancellationPolicy = cancellation,
        Terms = "Rates are net to agent. Prices are subject to availability at the time of confirmation."
    };
}
