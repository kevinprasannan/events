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

        var adminEmail = config["Seed:AdminEmail"] ?? DemoAccounts.Admin;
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
                db.Users.Add(NewUser("Mr.", "Platform", "Admin", "Platform Admin", adminEmail, "9000000000", "Chennai",
                    PlanTier.PremiumPlusApi, adminPassword, UserRole.Admin));
                await db.SaveChangesAsync();
                logger.LogInformation("Admin account created: {Email}", adminEmail);
            }
        }

        // Demo data: on a fresh database (development), or added to a test server that has other agencies but not the demo ones
        // (Seed:DemoData=true for one start). Platform-wide settings are only seeded on a fresh database.
        if (!config.GetValue("Seed:DemoData", false) || await db.Users.AnyAsync(u => u.Email == "skyline@eventgaruda.com")) return;
        var fresh = !await db.Users.AnyAsync(u => u.Role == UserRole.Agent);
        if (!fresh) logger.LogWarning("Adding the demo agencies and listings to a database that already has agencies (Seed:DemoData). Existing data is kept.");

        var skyline = NewUser("Mr.", "Rahul", "Mehta", "Skyline Live Events", "skyline@eventgaruda.com", "9811000001", "New Delhi", PlanTier.PremiumPlusApi);
        var coastal = NewUser("Ms.", "Ananya", "Nair", "Coastal Beach Festivals", "coastal@eventgaruda.com", "9811000002", "Goa", PlanTier.PremiumPlus);
        var himalaya = NewUser("Mr.", "Tenzin", "Negi", "Himalaya Concerts", "himalaya@eventgaruda.com", "9811000003", "Manali", PlanTier.Premium);
        var city = NewUser("Mrs.", "Priya", "Iyer", "City Shows & Tickets", "cityshows@eventgaruda.com", "9811000004", "Bengaluru", PlanTier.BasicPlus);
        var buyer = NewUser("Mr.", "Karthik", "Raman", "Wanderlust Tickets", "buyer@eventgaruda.com", "9811000005", "Chennai", PlanTier.Basic);
        var buyer2 = NewUser("Ms.", "Sneha", "Kapoor", "Globe Event Tickets", "globe@eventgaruda.com", "9811000006", "Mumbai", PlanTier.Basic);
        // Cross-border agents
        var desert = NewUser("Mr.", "Omar", "Haddad", "Desert Rose Events", "desert@eventgaruda.com", "971501234567", "Dubai", PlanTier.PremiumPlus);
        desert.Country = "United Arab Emirates"; desert.MarketCode = "AE"; desert.TradeCurrencies = "AED,USD,GBP";
        desert.Address = "Office 1204, Business Bay, Dubai"; desert.GstNumber = null;
        var liberty = NewUser("Ms.", "Emily", "Carter", "Liberty Ticket Desk", "liberty@eventgaruda.com", "12125550101", "New York", PlanTier.Premium);
        liberty.Country = "United States"; liberty.MarketCode = "US"; liberty.TradeCurrencies = "USD";
        var getaways = NewUser("Mr.", "Daniel", "Brooks", "Global Ticket Hub", "tickethub@eventgaruda.com", "13105550188", "Los Angeles", PlanTier.Basic);
        getaways.Country = "United States"; getaways.MarketCode = "US"; getaways.TradeCurrencies = "USD"; getaways.DisplayCurrency = "USD";
        buyer.DisplayCurrency = "INR";
        db.Users.AddRange(skyline, coastal, himalaya, city, buyer, buyer2, desert, liberty, getaways);
        await db.SaveChangesAsync();

        var d = DateTime.UtcNow.Date;

        // Handshakes: buyer connected with Skyline and Himalaya, pending with Coastal.
        var c1 = new Connection { BuyerId = buyer.Id, SellerId = skyline.Id, Status = ConnectionStatus.Accepted, MarkupType = MarkupType.Fixed, MarkupValue = 0, CreditLimit = 500000, RequestMessage = "We book your shows for our corporate groups.", RespondedAt = DateTime.UtcNow };
        var c2 = new Connection { BuyerId = buyer.Id, SellerId = himalaya.Id, Status = ConnectionStatus.Accepted, Kind = ConnectionKind.MyAgent, MarkupType = MarkupType.Percent, MarkupValue = 0, CreditLimit = 50000, RespondedAt = DateTime.UtcNow, InitiatedBySeller = true };
        var c3 = new Connection { BuyerId = buyer.Id, SellerId = coastal.Id, Status = ConnectionStatus.Pending, RequestMessage = "Interested in your Goa festival tickets for our groups." };
        var c4 = new Connection { BuyerId = buyer2.Id, SellerId = skyline.Id, Status = ConnectionStatus.Pending, RequestMessage = "Please share access to your shows." };
        var c5 = new Connection { BuyerId = coastal.Id, SellerId = skyline.Id, Status = ConnectionStatus.Accepted, MarkupType = MarkupType.Fixed, MarkupValue = 0, CreditLimit = 300000, RespondedAt = DateTime.UtcNow };
        db.Connections.AddRange(c1, c2, c3, c4, c5);
        // Handshakes along a resale chain: Desert Rose buys from Skyline (INR credit), Liberty buys from Desert Rose (AED credit),
        // Global Ticket Hub buys from Liberty (USD credit).
        db.Connections.AddRange(
            new Connection { BuyerId = desert.Id, SellerId = skyline.Id, Status = ConnectionStatus.Accepted, Kind = ConnectionKind.Handshake, CreditLimit = 500000, RespondedAt = DateTime.UtcNow },
            new Connection { BuyerId = liberty.Id, SellerId = desert.Id, Status = ConnectionStatus.Accepted, Kind = ConnectionKind.MyAgent, CreditLimit = 50000, RespondedAt = DateTime.UtcNow },
            new Connection { BuyerId = getaways.Id, SellerId = liberty.Id, Status = ConnectionStatus.Accepted, Kind = ConnectionKind.Handshake, CreditLimit = 20000, RespondedAt = DateTime.UtcNow });

        // Billing details for invoices
        skyline.Address = "Plot 12, Aerocity, New Delhi 110037"; skyline.GstNumber = "07AABCS1234F1Z5";
        coastal.Address = "Calangute–Candolim Road, Goa 403516"; coastal.GstNumber = "30AACCC5678G1Z2";
        himalaya.Address = "Mall Road, Manali, Himachal Pradesh 175131";
        buyer.Address = "45 Anna Salai, Chennai 600002"; buyer.GstNumber = "33AAFCW4321K1Z8";

        // Demo plan prices (placeholders, not real pricing). Admin changes them under Admin → Plan pricing.
        if (!await db.PlanPrices.AnyAsync())
        db.PlanPrices.AddRange(
            new PlanPrice { Tier = PlanTier.Basic, AmountPerYear = 0 },
            new PlanPrice { Tier = PlanTier.BasicPlus, AmountPerYear = 4999, AmountPerMonth = 499 },
            new PlanPrice { Tier = PlanTier.Premium, AmountPerYear = 9999, AmountPerMonth = 999 },
            new PlanPrice { Tier = PlanTier.PremiumPlus, AmountPerYear = 19999, AmountPerMonth = 1999 },
            new PlanPrice { Tier = PlanTier.PremiumPlusApi, AmountPerYear = 39999, AmountPerMonth = 3999 });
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


        // ---------------- Own portals & partner API demo ----------------
        // Wanderlust (a buyer on Basic) runs its own portal from its handshake content, on the paid add-on.
        db.SellerAccounts.Add(new SellerAccount { UserId = buyer.Id, PortalAddonUntil = DateTime.UtcNow.AddDays(30) });
        var wanderPortal = new Portal
        {
            OwnerId = buyer.Id, Slug = "wanderlust", BrandName = "Wanderlust Events", Tagline = "Shows, festivals and conferences from Chennai",
            About = "Wanderlust Tickets has looked after event-goers from Chennai since 2009.", ContactEmail = "hello@wanderlust.example", ContactPhone = "+91 44 4000 1234",
            PrimaryColor = "#0f766e", AccentColor = "#f59e0b", B2BEnabled = true, B2BMarkup = 2, B2CEnabled = true, B2CMarkup = 8,
        };
        db.Portals.Add(wanderPortal);
        // Skyline (Premium Plus API) has a portal included in its plan, and gives its API to a partner.
        db.Portals.Add(new Portal
        {
            OwnerId = skyline.Id, Slug = "skyline", BrandName = "Skyline Live", Tagline = "Comedy, music and theatre nights",
            PrimaryColor = "#1d4ed8", AccentColor = "#f29f05", B2BEnabled = true, B2BAutoApprove = true, B2BMarkup = 1.5m, B2CEnabled = false,
        });
        await db.SaveChangesAsync();
        db.PortalCustomers.Add(new PortalCustomer
        {
            PortalId = wanderPortal.Id, Name = "Priya Raman", Company = "Chennai Event Tickets", Email = "subagent@eventgaruda.com", Phone = "9840011223",
            PasswordHash = BCrypt.Net.BCrypt.HashPassword(DemoPassword), Status = PortalCustomerStatus.Active, CreditLimit = 100000,
        });
        // Demo partner key (development only): m4tp_demo_skyline_partner_key_0001
        db.ApiPartners.Add(new ApiPartner
        {
            OwnerId = skyline.Id, Name = "TravelBox Portal", ContactEmail = "tech@travelbox.example", KeyHash = Crypto.Sha256(DemoPartnerKey), KeyPrefix = DemoPartnerKey[..12],
            MarkupType = MarkupType.Percent, MarkupValue = 4, CanBook = true, CreditLimit = 300000,
        });
        await db.SaveChangesAsync();

        // Platform fee on every sale (placeholder rules, switched on for the demo). Admin changes them under Admin → Platform fees.
        if (fresh)
        db.SiteSettings.Add(new SiteSetting
        {
            Key = "fees.settings",
            Value = Contracts.Json.Serialize(PlatformFees.Defaults with { Enabled = true, ChargeFrom = DateTime.UtcNow.AddDays(-1), Rules = [new(null, null, 1m, 0m, 20m, 2000m)] }),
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
        if (!await db.Users.AnyAsync(u => u.Email == "network@eventgaruda.com"))
        {
            // Super admin with "Switch to agency" and five test agencies (one per plan). Development demo data only.
            db.Users.Add(NewUser("Mr.", "Prasannan", "C", "Super Admin", "prasannan@shreyastechsolutions.com", "9000010000", "Chennai",
                PlanTier.PremiumPlusApi, "password@123", UserRole.Admin));
            var tests = new[] { (PlanTier.Basic, DemoAccounts.Starter), (PlanTier.BasicPlus, DemoAccounts.Pro), (PlanTier.Premium, DemoAccounts.Partner), (PlanTier.PremiumPlus, DemoAccounts.Network), (PlanTier.PremiumPlusApi, DemoAccounts.NetworkApi) }
                .Select((t, i) => NewUser("Mr.", "Test", TestName(t.Item1), $"Test Agency - {TestName(t.Item1)}", t.Item2, $"90000100{i + 1:00}", "Chennai", t.Item1))
                .ToList();
            foreach (var t in tests) if (t.Plan == PlanTier.Basic) t.PlanExpiresAt = null;
            db.Users.AddRange(tests);
            await db.SaveChangesAsync();
        }

        logger.LogInformation("Demo data seeded. Demo agents use password {Password}", DemoPassword);
    }

    /// <summary>Test agencies are named after the default plan names ("Test Agency - Starter" …) and keep them whatever admin calls the plans later: tests and guides use them.</summary>
    private static string TestName(PlanTier t) => t switch
    {
        PlanTier.Basic => "Starter", PlanTier.BasicPlus => "Pro", PlanTier.Premium => "Partner", PlanTier.PremiumPlus => "Network", _ => "Network API",
    };

    /// <summary>Business types for the demo data (EventGaruda phase 4): whoever lists events is an organiser, every other agent an agency / reseller.</summary>
    public static async Task<bool> BusinessTypesSetAsync(AppDbContext db)
    {
        var sellers = await db.Inventories.Select(i => i.SellerId).Distinct().ToListAsync();
        return !await db.Users.AnyAsync(u => u.Role == UserRole.Agent && (u.BusinessType == null || (u.BusinessType == BusinessType.Agency && sellers.Contains(u.Id))));
    }

    /// <remarks>Demo / test data only (run by SampleDataJob after the sample listings exist).</remarks>
    public static async Task SetBusinessTypesAsync(AppDbContext db)
    {
        var sellers = await db.Inventories.Select(i => i.SellerId).Distinct().ToListAsync();
        await db.Users.Where(u => u.Role == UserRole.Agent && (u.BusinessType == null || u.BusinessType == BusinessType.Agency) && sellers.Contains(u.Id)).ExecuteUpdateAsync(x => x.SetProperty(u => u.BusinessType, BusinessType.Organiser));
        await db.Users.Where(u => u.Role == UserRole.Agent && u.BusinessType == null).ExecuteUpdateAsync(x => x.SetProperty(u => u.BusinessType, BusinessType.Agency));
    }

    /// <summary>
    /// Demo / test data only (14 Dec 2026, main site sells each organiser's events into its own gateway): every agency that lists events gets a
    /// test ("Simulated") gateway, so its events can be bought on the main site of a test server. Real organisers connect Razorpay / Paytm.
    /// </summary>
    public static async Task<bool> DemoGatewaysSetAsync(AppDbContext db)
    {
        var sellers = await db.Inventories.Where(i => i.Category == InventoryCategory.Event).Select(i => i.SellerId).Distinct().ToListAsync();
        return !sellers.Any() || await db.SellerGateways.AnyAsync(g => g.Provider == "Simulated" && sellers.Contains(g.UserId));
    }

    public static async Task SetDemoGatewaysAsync(AppDbContext db)
    {
        var sellers = await db.Inventories.Where(i => i.Category == InventoryCategory.Event).Select(i => i.SellerId).Distinct().ToListAsync();
        var have = await db.SellerGateways.Where(g => sellers.Contains(g.UserId)).Select(g => g.UserId).Distinct().ToListAsync();
        foreach (var id in sellers.Except(have))
            db.SellerGateways.Add(new SellerGateway { UserId = id, Provider = "Simulated", KeyId = $"sim_{id}", IsDefault = true, Status = SellerGatewayStatus.Active, VerifiedAt = DateTime.UtcNow });
        await db.SaveChangesAsync();
    }

    private static User NewUser(string title, string first, string last, string agency, string email, string phone, string city,
        PlanTier plan, string password = DemoPassword, UserRole role = UserRole.Agent) => new()
    {
        Title = title, FirstName = first, LastName = last, AgencyName = agency, Email = email, Phone = phone, City = city,
        Country = "India", Plan = plan, Role = role, Status = AccountStatus.Active,
        PasswordHash = BCrypt.Net.BCrypt.HashPassword(password),
        ReferralCode = "M4T" + Crypto.RandomCode(6),
        PlanExpiresAt = DateTime.UtcNow.AddYears(1),
        About = role == UserRole.Agent ? $"{agency} is a trusted events partner based in {city}." : null
    };

    private static Inventory Item(User seller, InventoryCategory cat, string title, string? origin, string? dest,
        DateTime? start, DateTime? end, int qty, decimal net, Visibility vis, BookingMode mode, JsonObject attrs,
        string? inclusions, string? exclusions, string? cancellation, bool api = false) => new()
    {
        SellerId = seller.Id, Category = cat, Title = title, Origin = origin, Destination = dest,
        StartDate = start, EndDate = end, TotalQuantity = qty, AvailableQuantity = qty, NetPrice = net,
        Visibility = vis, BookingMode = mode, ApiDistribution = api, AttributesJson = attrs.ToJsonString(),
        Unit = CategoryFields.UnitFor(cat),
        Description = $"{title}. Offered by {seller.AgencyName}. Contact the seller for group requirements.",
        Inclusions = inclusions, Exclusions = exclusions, CancellationPolicy = cancellation,
        Terms = "Rates are net to agent. Prices are subject to availability at the time of confirmation."
    };
}
