using System.Text.Json.Nodes;
using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>
/// Events test pair (was the all-products test pair; owner, 22 Nov 2026: "one pair agency and seller ... cover mostly all the scenario"):
/// Test Agency - Premium Plus API sells "ALL - …" events (seats, tables and standing with two shows; an offline standing-only festival; a club
/// cricket final with the sport fields), and Test Agency - Basic is its handshake buyer with credit. Runs once per database (marker
/// "demo.allproducts"), added by <see cref="SampleDataJob"/>; not part of the automatic seeding.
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
            done.Add($"{list.Count} event listings for {S.AgencyName}");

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
        var sp = Events.Normalize(new EventInfo("Sports", "Test Cricket Club", "MA Chidambaram Stadium", "Chepauk", "Chennai", "Stadium",
            [new("PV", "Pavilion stand", "Standing", "#f29f05", 15, 8, 70, 30, 1500, Capacity: 400), new("GA", "General stand", "Standing", "#124e78", 15, 45, 70, 40, 600, Capacity: 2000)],
            [new("", D.AddDays(21).AddHours(14), "12:30", "22:30")],
            "Pitch", 13.0628, 80.2793, "Tamil, English", "All ages", "8 hours",
            [new("Chennai Kings XI", "Home", null), new("Mumbai Mariners XI", "Away", null)], [new("12:30", "Gates open"), new("14:00", "First ball")],
            ["Day-night T20 club final", "Standing stands"], ["Carry ID", "No outside food"], [], Img + "city-night.svg", null, null, null, null, MaxPerOrder: 8, HoldMinutes: 10))!;
        var sshows = Events.Upcoming(ev).ToList();
        var spi = Base(InventoryCategory.Event, "Chennai Kings XI vs Mumbai Mariners XI | club T20 final (Online)", "Chennai", "MA Chidambaram Stadium", 0, 0, Events.SellablePerShow(sp) * sshows.Count,
            sp.Sections.Min(x => x.Price), BookingMode.Online,
            new JsonObject
            {
                ["eventType"] = "Sports", ["venue"] = sp.VenueName, ["language"] = sp.Language, ["ageLimit"] = sp.AgeLimit, ["duration"] = sp.Duration,
                ["sport"] = "Cricket", ["tournament"] = "Test Club T20 League", ["homeTeam"] = "Chennai Kings XI", ["awayTeam"] = "Mumbai Mariners XI",
            },
            [sp.Banner!], "A club cricket final sold by the agency itself (own listing, standing stands), found with the Sports filter in Search → Events.", "Entry, e-ticket with QR", null, "Non-refundable.");
        spi.StartDate = sshows[0].Start.Date; spi.EndDate = sp.Shows[^1].Start.Date; spi.EventJson = Events.Serialize(sp);
        list.Add(spi);
        return list;
    }
}
