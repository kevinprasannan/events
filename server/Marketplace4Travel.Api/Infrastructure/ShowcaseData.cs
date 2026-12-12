using System.Text.Json.Nodes;
using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>
/// "Fill showcase data" (owner, 20 Nov 2026: "fill as much model data, multiple agencies and multiple packages, so it looks good"):
/// 13 more supplier agencies and 6 buyer agencies in India, the UAE and the US (*@showcase.m4t, password Demo@1234), with packages,
/// hotels, flights, tours, visas, buses, helicopter seats, cars, a cruise and events (illustrated), handshakes, a resale chain and
/// bookings made through the platform's own services. Runs once per database (marker "demo.showcase"); not part of the automatic
/// demo seeding, so the automated tests keep their exact numbers. Links to the demo agencies when they exist.
/// </summary>
public class ShowcaseData(AppDbContext db, MarketService market, InventoryWriter writer)
{
    private const string Marker = "demo.showcase";
    public const string Domain = "@showcase.m4t";
    private const string Img = "/demo/showcase/";
    public async Task<bool> AlreadyAsync() => await db.SiteSettings.AnyAsync(s => s.Key == Marker);

    private record Agency(string Key, string Name, string First, string Last, string City, string Market, PlanTier Plan, string Phone, string About);

    private static readonly Agency[] Agencies =
    [
        new("kerala", "Kerala Backwater Holidays", "Anil", "Menon", "Kochi", "IN", PlanTier.PremiumPlus, "9846000101", "Houseboats, Munnar tea country and Kerala ayurveda retreats since 2009."),
        new("rajasthan", "Royal Rajasthan Journeys", "Vikram", "Singh", "Jaipur", "IN", PlanTier.PremiumPlus, "9829000102", "Palaces, forts and desert camps across Rajasthan with our own fleet."),
        new("andaman", "Andaman Blue Escapes", "Rina", "Das", "Port Blair", "IN", PlanTier.Premium, "9434000103", "Island hopping, scuba and beach resorts in Havelock and Neil."),
        new("kashmir", "Kashmir Valley Tours", "Bilal", "Ahmad", "Srinagar", "IN", PlanTier.PremiumPlus, "9419000104", "Houseboats on Dal Lake, Gulmarg gondola and Pahalgam valleys."),
        new("triangle", "Golden Triangle Travels", "Rohit", "Khanna", "New Delhi", "IN", PlanTier.PremiumPlusApi, "9810000105", "Delhi, Agra and Jaipur specialists; B2B partner for 300+ agents."),
        new("bharatbus", "Bharat Express Bus Lines", "Srinivas", "Reddy", "Hyderabad", "IN", PlanTier.PremiumPlus, "9849000106", "Volvo sleepers on 40 routes across South India."),
        new("skyhigh", "SkyHigh Heli Charters", "Ajay", "Rawat", "Dehradun", "IN", PlanTier.Premium, "9412000107", "Char Dham and Kedarnath helicopter seats and charters."),
        new("visaxpress", "VisaXpress India", "Pooja", "Shah", "Mumbai", "IN", PlanTier.PremiumPlus, "9820000108", "Visa experts for 40 countries with doorstep document pickup."),
        new("goaevents", "Goa Live Events", "Ryan", "Fernandes", "Goa", "IN", PlanTier.PremiumPlus, "9822000109", "Beach festivals, concerts and New Year parties in North Goa."),
        new("southstar", "South Star Air Consolidators", "Lakshmi", "Narayanan", "Chennai", "IN", PlanTier.PremiumPlus, "9840000110", "Group and series fares from South India to the Gulf and Southeast Asia."),
        new("arabian", "Arabian Nights Tours", "Khalid", "Rahman", "Dubai", "AE", PlanTier.PremiumPlus, "971502000111", "Desert safaris, city tours and Abu Dhabi day trips."),
        new("emirates", "Emirates Elite Stays", "Fatima", "Saeed", "Abu Dhabi", "AE", PlanTier.Premium, "971502000112", "Contracted rates at 60 hotels in Dubai and Abu Dhabi."),
        new("bigapple", "Big Apple Tours", "Michael", "Russo", "New York", "US", PlanTier.PremiumPlus, "12125550113", "New York city tours, Niagara day trips and Broadway packages."),
        new("chennaihub", "Chennai Travel Hub", "Arun", "Kumar", "Chennai", "IN", PlanTier.Basic, "9840000114", "Family holidays and corporate travel from Chennai."),
        new("punedesk", "Pune Holiday Desk", "Sneha", "Joshi", "Pune", "IN", PlanTier.Basic, "9822000115", "Holidays and pilgrimages for families in Pune."),
        new("kolkata", "Kolkata Trip Makers", "Sourav", "Banerjee", "Kolkata", "IN", PlanTier.Basic, "9830000116", "Andaman, Kashmir and Northeast specialists in Kolkata."),
        new("amdavad", "Amdavad Tours & Travels", "Hetal", "Patel", "Ahmedabad", "IN", PlanTier.Basic, "9825000117", "Gujarati family groups to Rajasthan, Kerala and Dubai."),
        new("sharjah", "Sharjah Travel Point", "Imran", "Qureshi", "Sharjah", "AE", PlanTier.Basic, "971502000118", "Holidays to India and Europe for UAE residents."),
        new("houston", "Houston Desi Travels", "Raj", "Patel", "Houston", "US", PlanTier.Basic, "17135550119", "India and Dubai holidays for the Indian diaspora in Texas."),
    ];

    private Dictionary<string, User> U = [];
    private DateTime D = DateTime.UtcNow.Date;

    public async Task<List<string>> RunAsync()
    {
        if (await AlreadyAsync()) throw new AppException("Showcase data was already added.");
        if (await db.Users.AnyAsync(x => x.Email.EndsWith(Domain))) throw new AppException("Showcase agencies already exist on this server.");
        var done = new List<string>();
        await using var tx = await db.Database.BeginTransactionAsync();
        await AgenciesAsync(); done.Add($"{Agencies.Length} agencies (13 suppliers, 6 buyers), verified");
        var n = await ListingsAsync(); done.Add($"{n} listings across all products, with pictures");
        var c = await ConnectionsAsync(); done.Add($"{c} handshakes");
        var r = await ResaleAsync(); done.Add($"{r} resale listings (Golden Triangle resells Rajasthan and Kerala)");
        db.SiteSettings.Add(new SiteSetting { Key = Marker, Value = DateTime.UtcNow.ToString("O") });
        await db.SaveChangesAsync();
        await tx.CommitAsync();
        // Bookings run on their own (each is its own transaction in the booking service); one that can't be placed is skipped.
        var (b, skipped) = await BookingsAsync(); done.Add($"{b} bookings (instant on credit, requests, confirmed with tickets)");
        if (skipped.Count > 0) done.Add("skipped: " + string.Join("; ", skipped));
        return done;
    }

    // ---------------- Agencies ----------------
    private async Task AgenciesAsync()
    {
        foreach (var a in Agencies)
        {
            var u = new User
            {
                Title = "Mr.", FirstName = a.First, LastName = a.Last, AgencyName = a.Name, Email = a.Key + Domain, Phone = a.Phone, City = a.City,
                Country = a.Market switch { "AE" => "United Arab Emirates", "US" => "United States", _ => "India" }, MarketCode = a.Market,
                TradeCurrencies = a.Market switch { "AE" => "AED,USD", "US" => "USD", _ => "INR" }, DisplayCurrency = a.Market switch { "AE" => "AED", "US" => "USD", _ => "INR" },
                Plan = a.Plan, Role = UserRole.Agent, Status = AccountStatus.Active, PasswordHash = BCrypt.Net.BCrypt.HashPassword("Demo@1234"),
                ReferralCode = "M4T" + Crypto.RandomCode(6), PlanExpiresAt = DateTime.UtcNow.AddYears(1), About = a.About,
                Address = $"{a.City} office",
            };
            db.Users.Add(u); U[a.Key] = u;
        }
        await db.SaveChangesAsync();
        foreach (var a in Agencies.Where(a => a.Plan >= PlanTier.BasicPlus))
            db.SupplierTrusts.Add(new SupplierTrust { UserId = U[a.Key].Id, Status = VerificationStatus.Verified, LegalName = a.Name, RegistrationType = a.Market == "IN" ? "GST" : "Trade licence", RegistrationNumber = "SC" + U[a.Key].Id, ReviewedAt = DateTime.UtcNow, ReviewedBy = "Showcase data" });
        await db.SaveChangesAsync();
    }

    // ---------------- Listings ----------------
    private Inventory Base(string seller, InventoryCategory cat, string title, string? origin, string? dest, int startIn, int endIn, int qty, decimal net, BookingMode mode,
        JsonObject attrs, string[] images, string description, string? incl = null, string? excl = null, string? cancel = null, string currency = "INR")
    {
        var s = U[seller];
        return new Inventory
        {
            SellerId = s.Id, Category = cat, Title = title, Origin = origin, Destination = dest, StartDate = D.AddDays(startIn), EndDate = D.AddDays(endIn),
            TotalQuantity = qty, AvailableQuantity = qty, NetPrice = net, Currency = currency, Visibility = Visibility.Marketplace, BookingMode = mode, AllMarkets = true,
            AttributesJson = attrs.ToJsonString(), ImagesJson = Json.Serialize(images.Select(x => x.StartsWith('/') ? x : Img + x + ".svg").ToList()),
            Unit = CategoryFields.DefaultUnits[cat], Description = description, Inclusions = incl, Exclusions = excl,
            CancellationPolicy = cancel ?? "Free cancellation up to 15 days before travel, 50% charge up to 7 days, no refund after.",
            Terms = "Rates are net to agent and subject to availability at confirmation.", AllowResale = true, AllowPartnerChannels = true, AdvertiseDeal = true,
            AgentMarkupType = MarkupType.Percent, AgentMarkup = 4, HandshakeMarkupType = MarkupType.Percent, HandshakeMarkup = 7, OpenMarkupType = MarkupType.Percent, OpenMarkup = 12,
            GstPercent = currency == "INR" ? 5 : 0,
        };
    }

    private Inventory Holiday(string seller, string title, string from, string city, string state, string country, int nights, decimal price, string[] imgs,
        string[] highlights, string[] days, string hotel, int stars, string tags, BookingMode mode, string? label = null, string currency = "INR")
    {
        var itinerary = days.Select((t, k) => new PackageDay(k + 1, t, $"{t}. Our local team looks after transfers and check-ins, with time to explore at your own pace.",
            null, city, k == 0 ? [new PackageTransfer("Arrival", $"{from} airport", hotel, "On arrival", "Private AC sedan", false, 45, null, null)] : k == days.Length - 1 ? [new PackageTransfer("Departure", hotel, $"{from} airport", "As per flight", "Private AC sedan", false, 45, null, null)] : null,
            new PackageMeals(true, false, k > 0 && k < days.Length - 1), k < days.Length - 1 ? new PackageHotel(hotel, stars, "Deluxe room", 1, city) : null, null,
            t.Split(" & ").Select(x => x.Trim()).ToList())).ToList();
        var pkg = new PackageInfo($"{nights} nights in {city}: {string.Join(", ", highlights.Take(3)).ToLowerInvariant()}. Handpicked {stars}-star stays, private transfers and an expert local team.",
            highlights.ToList(), tags.Split(',').Select(x => x.Trim()).ToList(), country == "India" ? "Domestic" : "International",
            nights, nights + 1, [new PackageDestination(city, state, country)], stars, $"{stars} star", "2-12", "Easy", false, true, true, country != "India", country != "India", "Breakfast daily, dinners on tour days",
            itinerary, [new PackageAddon("a1", "Candlelight dinner", "One evening, for two", Math.Round(price * 0.08m, 0)), new PackageAddon("a2", "Upgrade to sea / lake view room", "Whole stay, subject to availability", Math.Round(price * 0.12m, 0))],
            Math.Round(price * 0.6m, 0), Math.Round(price * 0.35m, 0), 7, true,
            [new PackageFaq("Are flights included?", "No, the package starts and ends at the arrival airport. We can quote flights on request."), new PackageFaq("Can we change hotels?", "Yes, ask for a quote with your preferred hotels.")],
            ["Carry a government photo ID", "Hotel check-in 14:00, check-out 11:00"], label);
        var i = Base(seller, InventoryCategory.Holidays, title, from, city, 10, 150, 24, price, mode,
            new JsonObject { ["duration"] = $"{nights} Nights / {nights + 1} Days", ["hotelCategory"] = $"{stars} star", ["minPax"] = "2", ["itinerary"] = string.Join("\n", days.Select((t, k) => $"Day {k + 1}: {t}")) },
            imgs, $"{nights}-night {city} holiday: {string.Join(", ", highlights.Take(4))}.", "Hotel stays with breakfast\nPrivate AC transfers and sightseeing\nAll taxes", "Flights\nEntry tickets unless mentioned\nPersonal expenses", null, currency);
        i.PackageJson = Packages.Serialize(Packages.Normalize(pkg));
        return i;
    }

    private Inventory Hotel(string seller, string name, string city, int stars, string room, string meal, decimal price, string img, string area, string currency = "INR") =>
        Base(seller, InventoryCategory.Hotel, $"{name} | {room}", city, null, 1, 180, 12, price, BookingMode.Online,
            new JsonObject { ["hotelName"] = name, ["starRating"] = $"{stars} Star", ["roomType"] = room, ["mealPlan"] = meal, ["checkInTime"] = "14:00", ["checkOutTime"] = "11:00", ["address"] = $"{area}, {city}", ["location"] = area,
                ["amenities"] = "Free Wi-Fi, Swimming pool, Restaurant, Room service, Air conditioning, Parking, Spa" },
            [img, "hotel-room", "hotel-pool"], $"{stars}-star {name} in {area}, {city}. {room} with {meal.ToLowerInvariant()}.", $"{meal}\nWi-Fi", "Airport transfers", "Free cancellation up to 3 days before check-in.", currency);

    private Inventory Flight(string seller, string airline, string no, string from, string to, string dep, string arr, string dur, decimal price, int seats, int inDays, string fare, string currency = "INR") =>
        Base(seller, InventoryCategory.Airline, $"{from.Split('(')[1].TrimEnd(')')} → {to.Split('(')[1].TrimEnd(')')} {fare} | {airline}", from, to, inDays, inDays, seats, price, fare == "Group block" ? BookingMode.Offline : BookingMode.Online,
            new JsonObject { ["airline"] = airline, ["flightNumber"] = no, ["departureTime"] = dep, ["arrivalTime"] = arr, ["duration"] = dur, ["stops"] = "Non-stop", ["cabinClass"] = "Economy", ["baggage"] = "30 kg + 7 kg cabin", ["fareType"] = fare, ["tripType"] = "One way", ["refundable"] = "Non-refundable" },
            ["plane"], $"{airline} {no} {from} to {to}, {fare.ToLowerInvariant()}.", "Taxes included\nCheck-in baggage", "Meals on board (buy on board)", "Non-refundable. Name change up to 72 hours before departure.", currency);

    private Inventory Tour(string seller, InventoryCategory cat, string title, string city, decimal adult, decimal child, string[] imgs, string category, string duration, string[] highlights, string[] stops, string[] times, string currency = "INR")
    {
        var pkg = new PackageInfo($"{title}: {string.Join(", ", highlights).ToLowerInvariant()}.", highlights.ToList(), [category], "Tour", null, null, [new PackageDestination(city, null, "")], null, null, "Up to 15", "Easy",
            false, true, false, false, false, null, null, [new PackageAddon("t1", "Hotel pickup and drop", "From central hotels", Math.Round(adult * 0.15m, 0))], null, null, null, false,
            [new PackageFaq("Is pickup included?", "Add hotel pickup when you book.")], ["Wear comfortable shoes", "Carry water and a cap"], "Bestseller",
            category, duration, ["English", "Hindi"], $"{city} city centre meeting point", true, $"Central {city}",
            stops.Select(s => new TourStop(s, "45 min", $"Time at {s} with the guide.", null, true)).ToList(),
            [new TourTicket("t1", "Adult", "12+", adult), new TourTicket("t2", "Child", "3-11", child)],
            times.Select((t, k) => new TourSlot($"s{k + 1}", t, 20, k == 0 ? "Morning" : "Afternoon")).ToList(), true, true, false, 24);
        var i = Base(seller, cat, title, city, null, 1, 120, 300, adult, BookingMode.Online, new JsonObject { ["duration"] = duration, ["meetingPoint"] = $"{city} city centre" }, imgs,
            $"{title}. {string.Join(". ", highlights)}.", "Guide\nEntry tickets", "Food and drinks", "Free cancellation up to 24 hours before.", currency);
        i.PackageJson = Packages.Serialize(Packages.Normalize(pkg));
        return i;
    }

    private Inventory Visa(string seller, string title, VisaInfo v, string desc)
    {
        var i = Base(seller, InventoryCategory.Visa, title, v.Country, null, 0, 365, 500, Visas.Adult(v), BookingMode.Offline, new JsonObject { ["country"] = v.Country, ["visaType"] = v.VisaType, ["processingTime"] = $"{v.ProcessingDays} working days" },
            ["passport"], desc, "Visa fee\nService fee\nDocument check", "Courier charges", v.RejectionPolicy);
        i.VisaJson = Visas.Serialize(Visas.Normalize(v));
        return i;
    }

    private static List<BusSeat> Sleeper21(int rows, int deck, string p) => Enumerable.Range(0, rows).SelectMany(r => new[]
        { new BusSeat($"{p}{r * 3 + 1}", deck, r, 0, "Sleeper", r == 0, false), new BusSeat($"{p}{r * 3 + 2}", deck, r, 2, "Sleeper", false, false), new BusSeat($"{p}{r * 3 + 3}", deck, r, 3, "Sleeper", false, false) }).ToList();

    private Inventory Bus(string seller, string from, string to, string dep, string arr, string dur, decimal lower, decimal upper, string boarding, string dropping)
    {
        var info = Buses.Normalize(new BusInfo("2+1 Sleeper", 2, 6, 4, Sleeper21(6, 0, "L").Concat(Sleeper21(6, 1, "U")).ToList(), null, lower, upper,
            [new BusStop("", boarding, dep, 0, "Main bus stand", null), new BusStop("", $"{from} bypass", AddMin(dep, 40), 0, "Near the toll plaza", null)],
            [new BusStop("", $"{to} outskirts", AddMin(arr, -30), 1, null, null), new BusStop("", dropping, arr, 1, "Central bus stand", null)],
            ["Water bottle", "Blanket", "Charging point", "Reading light", "CCTV", "GPS live tracking"], [new BusCancelSlab(48, 90), new BusCancelSlab(24, 75), new BusCancelSlab(0, 0)], dur))!;
        var i = Base(seller, InventoryCategory.Bus, $"{from} → {to} | Volvo Multi-Axle AC Sleeper (2+1)", from, to, 1, 30, 0, 0, BookingMode.Online,
            new JsonObject { ["operator"] = "Bharat Express", ["busType"] = "Volvo Multi-Axle Sleeper", ["departureTime"] = dep, ["arrivalTime"] = arr, ["boardingPoint"] = boarding, ["droppingPoint"] = dropping },
            ["bus"], $"Overnight Volvo sleeper {from} to {to}, {dur}.", "Seat, water, blanket", "Meals on the way", "90% refund 48 h before departure, 75% 24 h, none after.");
        i.UseRateCalendar = true; i.BusJson = Buses.Serialize(info);
        var seats = info.Seats.Count(s => !s.Blocked); var price = Buses.FromPrice(info, 0);
        for (var day = D.AddDays(1); day <= D.AddDays(30); day = day.AddDays(1)) i.Rates.Add(new InventoryRate { Date = day, NetPrice = price, TotalQuantity = seats, AvailableQuantity = seats });
        MarketService.RecalcCalendarSummary(i);
        return i;
    }

    private static string AddMin(string hhmm, int m) => TimeSpan.TryParse(hhmm, out var t) ? (t + TimeSpan.FromMinutes(m)).ToString(@"hh\:mm").Replace("-", "") : hhmm;

    private async Task<int> ListingsAsync()
    {
        var list = new List<Inventory>
        {
            // Kerala
            Holiday("kerala", "Kerala Backwaters & Munnar | 5N/6D", "Kochi", "Munnar", "Kerala", "India", 5, 24500, ["backwaters", "tea-hills", "houseboat-night"],
                ["Overnight houseboat on Vembanad Lake", "Munnar tea gardens", "Kathakali show", "Fort Kochi heritage walk"],
                ["Arrive Kochi & Fort Kochi walk", "Drive to Munnar & tea museum", "Eravikulam park & Mattupetty dam", "Thekkady spice plantation", "Alleppey houseboat overnight", "Depart Kochi"], "Tea Valley Resort", 4, "Honeymoon, Family, Nature", BookingMode.Online, "Bestseller"),
            Holiday("kerala", "Kerala Honeymoon Special | 4N/5D", "Kochi", "Alleppey", "Kerala", "India", 4, 31900, ["houseboat-night", "beach", "backwaters"],
                ["Private houseboat with candlelight dinner", "Kovalam beach resort", "Couple ayurveda massage", "Flower bed decoration"],
                ["Arrive Kochi & Alleppey", "Private houseboat cruise", "Drive to Kovalam", "Beach day & ayurveda", "Depart Trivandrum"], "Coconut Lagoon Retreat", 5, "Honeymoon, Luxury", BookingMode.Online),
            Hotel("kerala", "Lakeside Kumarakom Resort", "Kumarakom", 5, "Lake view villa", "Breakfast and dinner", 9800, "resort", "Vembanad lakefront"),
            Tour("kerala", InventoryCategory.Sightseeing, "Alleppey Day Houseboat Cruise with Kerala Lunch", "Alleppey", 2800, 1600, ["backwaters", "houseboat-night"], "Cruise", "6 hours",
                ["Day cruise on the backwaters", "Traditional Kerala lunch on board", "Village and paddy field views"], ["Punnamada lake", "Kainakary village", "R-block paddy fields"], ["10:00", "11:30"]),
            // Rajasthan
            Holiday("rajasthan", "Royal Rajasthan: Jaipur, Udaipur & Jaisalmer | 7N/8D", "Jaipur", "Jaisalmer", "Rajasthan", "India", 7, 38900, ["palace", "desert-fort", "camel"],
                ["Amber Fort elephant ride", "Lake Pichola boat ride", "Jaisalmer desert camp", "Camel safari at sunset"],
                ["Arrive Jaipur & City Palace", "Amber Fort & Hawa Mahal", "Drive to Udaipur", "Lake Pichola & City Palace", "Drive to Jaisalmer", "Fort & havelis", "Desert camp & camel safari", "Depart Jaisalmer"], "Heritage Haveli Hotels", 4, "Heritage, Family, Culture", BookingMode.Online, "Bestseller"),
            Holiday("rajasthan", "Jaipur Weekend Getaway | 2N/3D", "Jaipur", "Jaipur", "Rajasthan", "India", 2, 12900, ["palace", "desert-fort"],
                ["Amber Fort", "City Palace", "Chokhi Dhani village dinner"], ["Arrive & Chokhi Dhani dinner", "Amber Fort & City Palace", "Depart Jaipur"], "Pink City Palace Hotel", 4, "Weekend, Family", BookingMode.Online),
            Hotel("rajasthan", "Umaid Heritage Palace", "Jodhpur", 5, "Palace suite", "Breakfast", 14500, "palace", "Fort road"),
            Tour("rajasthan", InventoryCategory.Activity, "Jaisalmer Sunset Camel Safari & Desert Dinner", "Jaisalmer", 2400, 1400, ["camel", "desert-fort"], "Adventure", "5 hours",
                ["Camel ride into the Sam dunes", "Sunset over the Thar desert", "Folk music and dinner at camp"], ["Sam sand dunes", "Desert camp"], ["15:30", "16:30"]),
            // Andaman
            Holiday("andaman", "Andaman Islands: Havelock & Neil | 5N/6D", "Port Blair", "Havelock", "Andaman and Nicobar", "India", 5, 29500, ["island", "beach", "underwater"],
                ["Radhanagar beach (Asia's best)", "Scuba diving at Havelock", "Cellular Jail light show", "Glass-bottom boat at Neil"],
                ["Arrive Port Blair & Cellular Jail", "Ferry to Havelock", "Radhanagar beach & scuba", "Ferry to Neil island", "Back to Port Blair", "Depart Port Blair"], "Blue Lagoon Beach Resort", 4, "Beach, Honeymoon, Adventure", BookingMode.Online, "Hot deal"),
            Tour("andaman", InventoryCategory.Activity, "Havelock Scuba Diving for Beginners (no swimming needed)", "Havelock", 4500, 4500, ["underwater", "island"], "Water sports", "3 hours",
                ["Dive with a PADI instructor", "Underwater photos included", "No swimming needed"], ["Elephant beach reef"], ["08:00", "11:00"]),
            Hotel("andaman", "Coral Sands Havelock", "Havelock", 4, "Sea view cottage", "Breakfast", 8900, "resort", "Beach No. 5"),
            // Kashmir
            Holiday("kashmir", "Paradise on Earth: Srinagar, Gulmarg & Pahalgam | 6N/7D", "Srinagar", "Pahalgam", "Jammu and Kashmir", "India", 6, 27900, ["lake-shikara", "snow-mountains"],
                ["Houseboat stay on Dal Lake", "Gulmarg gondola", "Shikara ride", "Betaab valley"],
                ["Arrive Srinagar & shikara ride", "Mughal gardens", "Gulmarg & gondola", "Drive to Pahalgam", "Betaab & Aru valley", "Houseboat night on Dal Lake", "Depart Srinagar"], "Royal Houseboats & Hotels", 4, "Snow, Family, Honeymoon", BookingMode.Online, "Bestseller"),
            Holiday("kashmir", "Kashmir Snow Holiday (Winter) | 4N/5D", "Srinagar", "Gulmarg", "Jammu and Kashmir", "India", 4, 21900, ["snow-mountains", "lake-shikara"],
                ["Skiing lesson at Gulmarg", "Snow sledge ride", "Heated houseboat"], ["Arrive Srinagar", "Gulmarg snow day", "Ski lesson & gondola", "Srinagar sightseeing", "Depart Srinagar"], "Snow Peak Resort", 4, "Snow, Adventure", BookingMode.Offline),
            Hotel("kashmir", "Dal Lake Heritage Houseboat", "Srinagar", 4, "Deluxe houseboat room", "Breakfast and dinner", 7200, "lake-shikara", "Dal Lake Ghat 9"),
            // Golden Triangle
            Holiday("triangle", "Golden Triangle: Delhi, Agra & Jaipur | 4N/5D", "New Delhi", "Agra", "Uttar Pradesh", "India", 4, 18900, ["taj", "palace", "city-night"],
                ["Taj Mahal at sunrise", "Agra Fort", "Amber Fort", "Old Delhi rickshaw ride"],
                ["Arrive Delhi & Old Delhi", "Drive to Agra & Agra Fort", "Taj Mahal sunrise & drive to Jaipur", "Amber Fort & City Palace", "Depart Delhi"], "Golden Triangle Hotels", 4, "Heritage, First-timers", BookingMode.Online, "Bestseller"),
            Tour("triangle", InventoryCategory.Sightseeing, "Taj Mahal Sunrise Tour from Delhi (same day)", "Agra", 5500, 3500, ["taj"], "Heritage", "Full day",
                ["Taj Mahal at sunrise", "Agra Fort", "Breakfast at a 5-star hotel"], ["Taj Mahal", "Agra Fort", "Mehtab Bagh"], ["03:00"]),
            Tour("triangle", InventoryCategory.Sightseeing, "Old & New Delhi Full-day City Tour", "New Delhi", 2200, 1200, ["city-night", "taj"], "City tour", "8 hours",
                ["Red Fort and Chandni Chowk", "Qutub Minar", "India Gate"], ["Red Fort", "Jama Masjid", "Qutub Minar", "India Gate"], ["09:00"]),
            Hotel("triangle", "Taj View Agra", "Agra", 5, "Taj view room", "Breakfast", 11500, "taj", "Taj Ganj"),
            new Func<Inventory>(() => { var c = Base("triangle", InventoryCategory.Car, "Toyota Innova Crysta with driver | Delhi-Agra-Jaipur", "New Delhi", "Jaipur", 1, 180, 6, 3200, BookingMode.Online,
                new JsonObject { ["vehicleType"] = "MUV", ["model"] = "Toyota Innova Crysta", ["seats"] = "6", ["bags"] = "4", ["rateType"] = "Per day (250 km)", ["driverIncluded"] = "Yes", ["fuelPolicy"] = "Included", ["extraKmRate"] = "INR 18 / km", ["ac"] = "Yes", ["vehicleClass"] = "Premium" },
                ["car"], "Innova Crysta with an experienced driver for Golden Triangle tours. Per day, 250 km included.", "Driver, fuel, tolls", "Parking and permits", "Free cancellation up to 48 hours before."); return c; })(),
            // Bus
            Bus("bharatbus", "Hyderabad", "Bengaluru", "21:30", "06:30", "9h", 1350, 1150, "Hyderabad MGBS", "Bengaluru Majestic"),
            Bus("bharatbus", "Chennai", "Hyderabad", "20:00", "07:00", "11h", 1450, 1250, "Chennai Koyambedu", "Hyderabad Ameerpet"),
            Bus("bharatbus", "Bengaluru", "Kochi", "20:30", "07:30", "11h", 1500, 1300, "Bengaluru Madiwala", "Kochi Vyttila hub"),
            // Helicopter
            Base("skyhigh", InventoryCategory.Helicopter, "Char Dham Yatra by Helicopter | 5N/6D from Dehradun", "Dehradun", "Char Dham", 20, 120, 12, 189000, BookingMode.Offline,
                new JsonObject { ["operator"] = "SkyHigh Aviation", ["helipad"] = "Sahastradhara", ["tripType"] = "Charter", ["flightDuration"] = "6 days", ["weightLimit"] = "80 kg per pax" },
                ["helicopter", "snow-mountains", "temple"], "Yamunotri, Gangotri, Kedarnath and Badrinath by helicopter with VIP darshan and stays.", "Helicopter, stays, meals, VIP darshan", "Personal expenses", "50% refund up to 30 days before."),
            Base("skyhigh", InventoryCategory.Helicopter, "Kedarnath Same-day Helicopter | Guptkashi", "Guptkashi", "Kedarnath", 15, 90, 30, 9800, BookingMode.Offline,
                new JsonObject { ["operator"] = "SkyHigh Aviation", ["helipad"] = "Guptkashi", ["tripType"] = "Round trip", ["flightDuration"] = "8 min each way", ["weightLimit"] = "80 kg per pax" },
                ["helicopter", "temple"], "Round trip to Kedarnath the same day with darshan time.", "Return flight", "Darshan fees", "Non-refundable after confirmation."),
            // Flights
            Flight("southstar", "IndiGo", "6E 1421", "Chennai (MAA)", "Dubai (DXB)", "04:10", "07:00", "4h 20m", 17900, 30, 21, "Series fare"),
            Flight("southstar", "Air India Express", "IX 345", "Kochi (COK)", "Dubai (DXB)", "09:40", "12:25", "4h 15m", 15400, 25, 18, "Special fare"),
            Flight("southstar", "Thai Airways", "TG 338", "Chennai (MAA)", "Bangkok (BKK)", "01:10", "06:40", "4h", 14900, 20, 25, "Series fare"),
            Flight("southstar", "IndiGo", "6E 6024", "Bengaluru (BLR)", "Port Blair (IXZ)", "05:40", "08:20", "2h 40m", 7900, 40, 14, "Group block"),
            Flight("southstar", "Vistara", "UK 611", "New Delhi (DEL)", "Srinagar (SXR)", "07:15", "08:45", "1h 30m", 6400, 30, 16, "Special fare"),
            // Visas
            Visa("visaxpress", "Thailand Tourist e-Visa | 60 days", new VisaInfo("Thailand", "Tourist", "Single", 90, 60, 7, 3200, 900, 3200, 700, true, 2, 1800, true,
                [new("Photograph", "White background, recent", true), new("Passport", "Valid 6 months, front and back", true, true, true), new("Bank statement", "Last 3 months", true), new("Hotel booking", "For the whole stay", true, false)],
                ["Indian passport holders"], "Embassy fee not refunded after submission.", [new("Is visa on arrival possible?", "Yes, but the e-visa avoids long queues.")], ["Approval usually in 5-7 working days"]),
                "Thailand tourist e-visa for 60 days, with express option."),
            Visa("visaxpress", "Dubai Tourist Visa | 30 days (UAE)", new VisaInfo("United Arab Emirates", "Tourist", "Single", 58, 30, 4, 6400, 700, 6400, 600, true, 1, 2200, true,
                [new("Photograph", "White background", true), new("Passport", "Front and back", true, true, true)], ["Indian passport holders"], "Fees not refunded once submitted.", [], ["Express in 24 hours"]),
                "UAE 30-day tourist e-visa with photo and passport only."),
            Visa("visaxpress", "UK Standard Visitor Visa | 6 months", new VisaInfo("United Kingdom", "Visitor", "Multiple", 180, 180, 20, 11900, 3500, 11900, 3000, false, null, null, false,
                [new("Photograph", "45 x 35 mm", true), new("Passport", "With old passports", true, true, true), new("Bank statement", "Last 6 months", true), new("Employment letter", "With leave approval", true), new("ITR", "Last 3 years", true)],
                ["Biometrics at VFS"], "VFS and visa fees are not refunded.", [new("Do you book the appointment?", "Yes, we book VFS and check your file.")], ["Priority service available on request"]),
                "UK visitor visa: file check, VFS appointment and courier back."),
            Visa("visaxpress", "Singapore Tourist e-Visa | 30 days", new VisaInfo("Singapore", "Tourist", "Multiple", 63, 30, 5, 2100, 800, 2100, 600, false, null, null, true,
                [new("Photograph", "White background", true), new("Passport", "Front and back", true, true, true), new("Bank statement", "Last 3 months", true)], ["Indian passport holders"], "Fees not refunded once submitted.", [], null),
                "Singapore multiple-entry e-visa."),
            // UAE
            Tour("arabian", InventoryCategory.Activity, "Premium Red Dune Desert Safari with BBQ Dinner", "Dubai", 185, 140, ["dubai", "camel", "safari"], "Adventure", "6 hours",
                ["Dune bashing in a 4x4", "Camel ride and sandboarding", "BBQ dinner with live shows"], ["Lahbab red dunes", "Bedouin camp"], ["14:30", "15:30"], "AED"),
            Tour("arabian", InventoryCategory.Sightseeing, "Burj Khalifa At the Top + Dubai City Tour", "Dubai", 290, 220, ["dubai", "city-night"], "City tour", "5 hours",
                ["124th floor observation deck", "Dubai Mall and fountain", "Old Dubai and abra ride"], ["Burj Khalifa", "Dubai Mall", "Al Fahidi", "Dubai Creek"], ["09:00", "14:00"], "AED"),
            Tour("arabian", InventoryCategory.Sightseeing, "Abu Dhabi Day Trip: Grand Mosque & Louvre", "Abu Dhabi", 260, 190, ["mosque", "dubai"], "Culture", "9 hours",
                ["Sheikh Zayed Grand Mosque", "Louvre Abu Dhabi", "Corniche drive"], ["Grand Mosque", "Louvre Abu Dhabi", "Emirates Palace"], ["08:30"], "AED"),
            Holiday("arabian", "Dubai Delight | 4N/5D with Desert Safari", "Dubai", "Dubai", "Dubai", "United Arab Emirates", 4, 2450, ["dubai", "camel", "city-night"],
                ["Desert safari with BBQ", "Burj Khalifa", "Dhow cruise dinner", "Abu Dhabi city tour"],
                ["Arrive Dubai & dhow cruise", "Dubai city tour & Burj Khalifa", "Desert safari", "Abu Dhabi day trip", "Depart Dubai"], "Downtown Dubai Hotel", 4, "Family, Shopping", BookingMode.Online, "Bestseller", "AED"),
            Hotel("emirates", "Marina Bay Suites Dubai", "Dubai", 5, "Sea view suite", "Breakfast", 720, "dubai", "Dubai Marina", "AED"),
            Hotel("emirates", "Corniche Grand Abu Dhabi", "Abu Dhabi", 5, "Deluxe king room", "Breakfast", 560, "mosque", "Corniche", "AED"),
            Hotel("emirates", "Palm Island Resort & Spa", "Dubai", 5, "Beach villa", "Half board", 1450, "resort", "Palm Jumeirah", "AED"),
            // US
            Tour("bigapple", InventoryCategory.Sightseeing, "New York in a Day: Statue of Liberty & Top of the Rock", "New York", 159, 119, ["nyc", "city-night"], "City tour", "8 hours",
                ["Statue of Liberty ferry", "Top of the Rock", "Times Square and Central Park"], ["Statue of Liberty", "Wall Street", "Top of the Rock", "Central Park"], ["08:30"], "USD"),
            Tour("bigapple", InventoryCategory.Sightseeing, "Niagara Falls Day Trip from New York", "New York", 299, 249, ["falls"], "Nature", "15 hours",
                ["Maid of the Mist boat ride", "Cave of the Winds", "Lunch included"], ["Niagara Falls", "Goat Island"], ["06:00"], "USD"),
            Holiday("bigapple", "East Coast USA: New York, Niagara & Washington | 6N/7D", "New York", "New York", "New York", "United States", 6, 1890, ["nyc", "falls", "city-night"],
                ["Statue of Liberty", "Niagara Falls", "Washington DC monuments", "Broadway show"],
                ["Arrive New York", "Manhattan tour", "Broadway evening", "Niagara Falls", "Drive to Washington", "Washington DC tour", "Depart New York"], "Midtown Hotels", 4, "Family, First-timers", BookingMode.Offline, null, "USD"),
        };
        db.Inventories.AddRange(list);
        await db.SaveChangesAsync();

        // A cruise and two events through the same builders as the demo (they normalise and price themselves).
        var cruise = Cruises.Normalize(new CruiseInfo("Azure Star Cruises", "Azure Lagoon", 3, "Lakshadweep", "Kochi",
            [new(1, "Kochi", "India", null, "18:00", false, "Sail from Kochi port at sunset.", Img + "backwaters.svg", ["Reach the port by 14:00"]),
             new(2, "Agatti", "India", "09:00", "17:00", false, "Lagoons, snorkelling and white beaches.", Img + "island.svg", ["Carry reef-safe sunscreen"]),
             new(3, "At sea", null, null, null, true, "A day of shows and pool parties.", null, null),
             new(4, "Kochi", "India", "08:00", null, false, "Disembark after breakfast.", null, null)],
            [new("I1", "Interior", "Interior", "Cosy inside cabin.", 140, "Decks 4-6", 3, "/demo/cabin-interior.svg", ["TV"]), new("O1", "Ocean View", "Ocean View", "Window to the sea.", 170, "Decks 5-7", 3, "/demo/cabin-oceanview.svg", ["Sea view"]),
             new("B1", "Balcony", "Balcony", "Private balcony.", 190, "Decks 7-9", 4, "/demo/cabin-balcony.svg", ["Balcony"])],
            new[] { 0, 7, 14, 28 }.Select(x => new CruiseSailing("", D.AddDays(20 + x), [new("I1", 18500, null, 9000, 6500, 10), new("O1", 22500, null, 9500, 6500, 8), new("B1", 28900, null, 10500, 7500, 6)])).ToList(),
            PortCharges: 2500, Gratuities: 1200, ShipImage: Img + "cruise.svg", Highlights: ["Lakshadweep lagoons", "Snorkelling at Agatti", "Two nights of shows"],
            Included: ["Cabin", "All meals", "Shows"], NotIncluded: ["Excursions", "Drinks"], Cancellation: [new(30, 0), new(15, 50), new(0, 100)], VisaNote: "Lakshadweep entry permit arranged by us."))!;
        var ci = Base("kerala", InventoryCategory.Cruise, "3-Night Lakshadweep Cruise from Kochi", "Kochi", "Lakshadweep", 20, 48, Cruises.SellableCabins(cruise), Cruises.FromCabin(cruise), BookingMode.Online,
            new JsonObject { ["cruiseLine"] = "Azure Star Cruises", ["shipName"] = "Azure Lagoon", ["cabinType"] = "Interior", ["nights"] = "3", ["ports"] = "Kochi, Agatti" },
            ["cruise", "island"], "Three nights from Kochi to the lagoons of Lakshadweep, with a day at Agatti.");
        ci.CruiseJson = Cruises.Serialize(cruise); ci.StartDate = Cruises.Upcoming(cruise).First().Date; ci.EndDate = cruise.Sailings[^1].Date;

        EventSection Sec(string id, string name, string kind, string color, double x, double y, double w, double h, decimal price, int rows = 0, int spr = 0, int cap = 0, int tables = 0, int spt = 0, double arc = 0, string? shape = null) =>
            new(id, name, kind, color, x, y, w, h, price, rows, spr, false, "A", [], [], [], cap, tables, spt, null, 0, arc, 0, shape);
        var nye = Events.Normalize(new EventInfo("Party", "Goa Live Events", "Vagator Cliff Grounds", "Vagator", "Goa", "Open ground",
            [Sec("FP", "Dance floor", "Standing", "#f29f05", 25, 9, 50, 18, 4500, cap: 800, shape: "Rounded"), Sec("VP", "VIP cabanas", "Tables", "#c9a227", 2, 9, 22, 36, 15000, tables: 8, spt: 6),
             Sec("GA", "General admission", "Standing", "#124e78", 25, 34, 72, 30, 2500, cap: 2500)],
            [new("", new DateTime(D.Year, 12, 31, 20, 0, 0), "19:00", "02:00")], "DJ stage", 15.6009, 73.7346, "English", "21+", "6 hours",
            [new("DJ Kavya", "Headliner", null), new("Beach Collective", "Live set", null)], [new("19:00", "Gates open"), new("20:00", "Live set"), new("23:00", "DJ Kavya"), new("00:00", "Fireworks at midnight")],
            ["Midnight fireworks over the sea", "Cliffside dance floor", "VIP cabanas with bottle service"], ["21+ only, ID checked", "No re-entry"], null, Img + "party.svg",
            null, null, 6, 10, MaxPerOrder: 10, HoldMinutes: 10))!;
        var jazz = Events.Normalize(new EventInfo("Concert", "Goa Live Events", "Seaside Club Hall", "Candolim", "Goa", "Club",
            [Sec("T", "Lounge tables", "Tables", "#c9a227", 6, 9, 88, 30, 3500, tables: 10, spt: 4), Sec("S", "Theatre seats", "Seated", "#124e78", 10, 45, 80, 20, 1800, rows: 6, spr: 20, arc: 50)],
            [new("", D.AddDays(18).AddHours(20), "19:00", "22:30"), new("", D.AddDays(19).AddHours(20), "19:00", "22:30")], "Stage", null, null, "English", "16+", "2 hours 30 min",
            [new("Sam Pereira Quartet", "Live jazz", null)], [new("19:00", "Doors"), new("20:00", "First set"), new("21:15", "Second set")], ["Live jazz quartet", "Cocktail bar"], ["Smart casual"], null, Img + "jazz.svg"))!;
        Inventory Ev(EventInfo e, string title, string desc)
        {
            var up = Events.Upcoming(e).ToList();
            var i = Base("goaevents", InventoryCategory.Event, title, e.City, e.VenueName, 0, 0, Events.SellablePerShow(e) * up.Count, e.Sections.Min(s => s.Price), BookingMode.Online,
                new JsonObject { ["eventType"] = e.EventType, ["venue"] = e.VenueName, ["language"] = e.Language, ["ageLimit"] = e.AgeLimit, ["duration"] = e.Duration }, [e.Banner!], desc,
                "Entry, e-ticket with QR", "Food and drinks", "Non-refundable; transferable up to 48 hours before.");
            i.StartDate = up[0].Start.Date; i.EndDate = e.Shows[^1].Start.Date; i.EventJson = Events.Serialize(e);
            return i;
        }
        db.Inventories.AddRange(ci, Ev(nye, "New Year's Eve Cliff Party 2027, Vagator", "Ring in 2027 on the cliffs of Vagator with live sets, DJ Kavya and fireworks at midnight."),
            Ev(jazz, "Jazz by the Sea: Sam Pereira Quartet", "Two evenings of live jazz in an intimate seaside club."));
        await db.SaveChangesAsync();
        return list.Count + 3;
    }

    // ---------------- Handshakes ----------------
    private async Task<int> ConnectionsAsync()
    {
        var demo = await db.Users.Where(x => x.Email.EndsWith("@demo.m4t")).ToDictionaryAsync(x => x.Email.Split('@')[0]);
        var pairs = new List<(int Buyer, int Seller, ConnectionStatus St, ConnectionKind Kind, decimal Credit, string? Msg)>();
        void Add(string b, string s, ConnectionStatus st = ConnectionStatus.Accepted, ConnectionKind k = ConnectionKind.Handshake, decimal credit = 200000, string? msg = null)
        {
            var bu = U.GetValueOrDefault(b) ?? demo.GetValueOrDefault(b); var se = U.GetValueOrDefault(s) ?? demo.GetValueOrDefault(s);
            if (bu != null && se != null && bu.Id != se.Id) pairs.Add((bu.Id, se.Id, st, k, credit, msg));
        }
        foreach (var b in new[] { "chennaihub", "punedesk", "kolkata", "amdavad" })
            foreach (var s in new[] { "kerala", "rajasthan", "andaman", "kashmir", "triangle", "visaxpress", "southstar" })
                Add(b, s, credit: b == "chennaihub" ? 600000 : 400000, k: (b + s).Length % 3 == 0 ? ConnectionKind.MyAgent : ConnectionKind.Handshake);
        Add("chennaihub", "bharatbus"); Add("punedesk", "skyhigh", credit: 500000); Add("kolkata", "goaevents"); Add("amdavad", "arabian", credit: 50000);
        Add("sharjah", "arabian", credit: 40000); Add("sharjah", "emirates", credit: 30000); Add("sharjah", "kerala", ConnectionStatus.Pending, msg: "We send UAE families to Kerala every summer.");
        Add("houston", "bigapple", credit: 15000); Add("houston", "triangle", credit: 100000); Add("houston", "rajasthan", ConnectionStatus.Pending, msg: "Diaspora groups for Rajasthan in winter.");
        // Suppliers buying from each other (and for the resale chain).
        Add("triangle", "rajasthan", credit: 1000000); Add("triangle", "kerala", credit: 800000); Add("triangle", "kashmir", credit: 500000);
        Add("arabian", "emirates", credit: 100000); Add("kerala", "southstar", credit: 300000); Add("goaevents", "southstar", ConnectionStatus.Pending, msg: "Artist travel for our events.");
        // The demo agencies meet the showcase suppliers.
        Add("buyer", "kerala", credit: 250000); Add("buyer", "rajasthan", credit: 250000); Add("buyer", "andaman", ConnectionStatus.Pending, msg: "Andaman is big for our Chennai clients.");
        Add("globe", "kashmir", credit: 100000); Add("globe", "triangle"); Add("coastal", "kerala", credit: 200000); Add("desert", "triangle", credit: 300000);
        foreach (var p in pairs)
            db.Connections.Add(new Connection { BuyerId = p.Buyer, SellerId = p.Seller, Status = p.St, Kind = p.Kind, CreditLimit = p.St == ConnectionStatus.Accepted ? p.Credit : 0,
                MarkupType = MarkupType.Percent, MarkupValue = 0, RequestMessage = p.Msg, RespondedAt = p.St == ConnectionStatus.Accepted ? DateTime.UtcNow.AddDays(-20) : null, CreatedAt = DateTime.UtcNow.AddDays(-25) });
        await db.SaveChangesAsync();
        return pairs.Count;
    }

    // ---------------- Resale chain ----------------
    private async Task<int> ResaleAsync()
    {
        var me = U["triangle"]; var n = 0;
        foreach (var title in new[] { "Royal Rajasthan: Jaipur, Udaipur & Jaisalmer | 7N/8D", "Kerala Backwaters & Munnar | 5N/6D" })
        {
            var src = await db.Inventories.Include(i => i.Seller).FirstAsync(i => i.Title == title);
            await writer.CreateResaleAsync(src, new ResellRequest(title.Split('|')[0].Trim() + " | Golden Triangle special", null, "INR", 1, Visibility.Marketplace, true, [], null,
                BookingMode.Online, true, MarkupType.Percent, 3, MarkupType.Percent, 6, MarkupType.Percent, 10), me);
            n++;
        }
        await db.SaveChangesAsync();
        return n;
    }

    // ---------------- Bookings ----------------
    private async Task<(int, List<string>)> BookingsAsync()
    {
        var n = 0; var skipped = new List<string>();
        var demo = await db.Users.AsNoTracking().Where(x => x.Email.EndsWith("@demo.m4t")).ToDictionaryAsync(x => x.Email.Split('@')[0]);
        int Who(string key) => (U.GetValueOrDefault(key) ?? demo.GetValueOrDefault(key))?.Id ?? throw new AppException($"{key} is not on this server.");
        async Task<Booking?> Book(string buyer, string title, int qty, int inDays, bool direct = false, int? nights = null, RateSelection? rate = null, string? lead = null)
        {
            var inv = await db.Inventories.AsNoTracking().FirstOrDefaultAsync(i => i.Title == title && i.SourceInventoryId == null);
            if (inv == null) return null;
            var names = new[] { "Priya Sharma", "Rahul Verma", "Anjali Nair", "Karan Mehta", "Divya Iyer", "Sameer Khan" };
            try {
            var b = await market.CreateBookingAsync(Who(buyer), new CreateBookingRequest(inv.Id, qty, D.AddDays(inDays), names.Take(Math.Max(1, Math.Min(qty, 6))).Select(x => new TravellerDto(x, 32, null, null)).ToList(),
                lead ?? names[0], "9000000200", null, nights, direct, rate));
            n++;
            return b;
            } catch (AppException ex) { db.ChangeTracker.Clear(); skipped.Add($"{title}: {ex.Message}"); return null; }
        }
        async Task Confirm(Booking? b, string seller, string reference)
        {
            if (b == null || b.Status != BookingStatus.Pending) return;
            await market.ConfirmAsync(b.Id, U[seller].Id, "Confirmed. Have a great trip!", reference, $"Voucher {reference}", null);
        }
        await Book("chennaihub", "Kerala Backwaters & Munnar | 5N/6D", 4, 20);
        await Book("chennaihub", "Andaman Islands: Havelock & Neil | 5N/6D", 2, 30);
        await Book("punedesk", "Golden Triangle: Delhi, Agra & Jaipur | 4N/5D", 6, 25);
        await Book("punedesk", "Royal Rajasthan: Jaipur, Udaipur & Jaisalmer | 7N/8D", 2, 40);
        await Book("kolkata", "Paradise on Earth: Srinagar, Gulmarg & Pahalgam | 6N/7D", 4, 35);
        await Book("kolkata", "Coral Sands Havelock | Sea view cottage", 1, 30, nights: 3);
        await Book("amdavad", "Royal Rajasthan: Jaipur, Udaipur & Jaisalmer | 7N/8D", 5, 28);
        await Book("amdavad", "Taj View Agra | Taj view room", 2, 26, nights: 2);
        await Confirm(await Book("chennaihub", "Kashmir Snow Holiday (Winter) | 4N/5D", 2, 45), "kashmir", "KVT-2291");
        await Book("punedesk", "Char Dham Yatra by Helicopter | 5N/6D from Dehradun", 2, 30);
        await Confirm(await Book("kolkata", "Kedarnath Same-day Helicopter | Guptkashi", 3, 22, direct: true), "skyhigh", "SKH-7710");
        await Book("chennaihub", "MAA → DXB Series fare | IndiGo", 3, 21);
        await Book("kerala", "MAA → DXB Series fare | IndiGo", 2, 21);
        await Book("sharjah", "Premium Red Dune Desert Safari with BBQ Dinner", 4, 10, rate: new RateSelection("tour", false, [], Tour: new TourPick("s1", new() { ["t1"] = 4 })));
        await Book("houston", "New York in a Day: Statue of Liberty & Top of the Rock", 2, 15, rate: new RateSelection("tour", false, [], Tour: new TourPick("s1", new() { ["t1"] = 2 })));
        await Book("chennaihub", "Thailand Tourist e-Visa | 60 days", 2, 30, direct: true, rate: new RateSelection("visa", false, [], Visa: new VisaPick(2, 0, false)));
        await Book("amdavad", "Premium Red Dune Desert Safari with BBQ Dinner", 6, 12, direct: true, rate: new RateSelection("tour", false, [], Tour: new TourPick("s2", new() { ["t1"] = 4, ["t2"] = 2 })));
        await Book("globe", "Golden Triangle: Delhi, Agra & Jaipur | 4N/5D", 2, 24);
        return (n, skipped);
    }
}
