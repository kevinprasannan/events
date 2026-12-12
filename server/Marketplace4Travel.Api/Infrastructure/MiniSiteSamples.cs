using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>
/// Sample mini-sites for test servers (owner, 2 Dec 2026: "dummy data"; marker demo.minisites, once per database, through the real service):
/// Test Agency - Premium Plus API gets a bus-routes site, a car-fleet site (+ subdomain), a Kodaikanal tours site, a Kumbh Mela event site
/// (live, about 45 days ahead) and a music-festival event site left as a draft; Desert Rose a Dubai helicopter site.
/// </summary>
public static class MiniSiteSamples
{
    private const string Marker = "demo.minisites";
    public static Task<bool> AlreadyAsync(AppDbContext db) => db.SiteSettings.AnyAsync(s => s.Key == Marker);

    public static async Task RunAsync(IServiceProvider sp)
    {
        var db = sp.GetRequiredService<AppDbContext>();
        var svc = sp.GetRequiredService<MiniSiteService>();
        var seller = await db.Users.FirstOrDefaultAsync(u => u.Email == AllProductsData.SellerEmail) ?? throw new AppException("The all-products test agency is not on this server.");
        var mine = await svc.PickListingsAsync(seller.Id);
        List<int> Of(params InventoryCategory[] c) => mine.Where(p => p.Status == "Active" && c.Contains(p.Category)).Select(p => p.Id).ToList();
        string Free(string slug) => db.Portals.Any(p => p.Slug == slug) || db.MiniSites.Any(m => m.Slug == slug) ? $"{slug}-demo" : slug;
        async Task<int> Make(int owner, MiniSiteRequest r, bool live)
        {
            var d = await svc.SaveAsync(owner, null, r);
            if (live) await svc.SetStatusAsync(owner, d.Id, "Live", charge: false);
            return d.Id;
        }
        var phone = "+91 90000 12345";

        var buses = Of(InventoryCategory.Bus);
        if (buses.Count > 0)
            await Make(seller.Id, new MiniSiteRequest("Product", "bus", Free("nilgiri-express"), null, null, "Nilgiri Express Buses", "Daily AC sleepers across Tamil Nadu, Kerala and Karnataka",
                "Family-run bus operator since 1998: clean AC sleepers and seaters, live tracking and drivers who know the ghat roads.", null, null, "#0b6e4f", "#f59e0b",
                "bookings@nilgiriexpress.example", phone, phone, null, null, null, null, null,
                buses.Select((id, i) => new MiniListing(id, i == 0 ? "site" : "redirect", i == 0 ? null : "https://example.com/nilgiri-express/book")).ToList(),
                [new MiniNotice(null, "Ghat road closed after 20:00 this weekend", "Night buses to Ooty leave 1 hour earlier on Saturday and Sunday.", "urgent", null, true),
                 new MiniNotice(null, "New boarding point at Ooty central bus stand", "Platform 3, next to the tourist information desk.", "info")],
                new MiniContent([new("🛏️", "AC sleepers", "Clean blankets, charging points"), new("📍", "Live tracking", "Share the bus location with family"), new("💺", "Pick your seat", "Lower, upper, ladies seats"), new("🕒", "On time", "95% of trips on time")],
                    [new("Can I change my seat?", "Yes, up to 6 hours before departure, if another seat is free."), new("How much luggage?", "Two bags per passenger; large items by arrangement.")],
                    null, null, [new("Boarding", "Be at the boarding point 15 minutes before departure with your ID."), new("Children", "Children above 5 need their own seat.")]),
                5, true), true);

        var cars = Of(InventoryCategory.Car);
        if (cars.Count > 0)
            await Make(seller.Id, new MiniSiteRequest("Product", "car", Free("ooty-hills-cabs"), Free("ootycabs"), null, "Ooty Hills Cabs", "Sedans, SUVs and Tempo Travellers for the Nilgiris",
                "Airport pickups from Coimbatore, sightseeing in Ooty and Coonoor, and outstation trips with experienced hill drivers.", null, null, "#1e3a8a", "#f97316",
                "ride@ootyhillscabs.example", phone, phone, null, null, null, null, null,
                cars.Select(id => new MiniListing(id)).ToList(),
                [new MiniNotice(null, "Toy train tickets sold out until the 15th", "Book our Coonoor day trip by car instead.", "warning")],
                new MiniContent([new("🚗", "AC fleet", "Sedan to Tempo Traveller"), new("🧑‍✈️", "Hill drivers", "10+ years on ghat roads"), new("✈️", "Airport pickups", "Coimbatore, flight tracked")],
                    [new("Is fuel included?", "Yes on per-km and day packages; tolls and parking are extra."), new("Night driving?", "Ghat roads close at 21:00; plan arrivals before.")],
                    null, null, null, ["schedule"]), 8, true), true);

        var tours = Of(InventoryCategory.Sightseeing, InventoryCategory.Activity, InventoryCategory.Helicopter);
        if (tours.Count > 0)
            await Make(seller.Id, new MiniSiteRequest("Product", "tours", Free("kodai-day-tours"), null, null, "Kodaikanal Day Tours", "Lakes, viewpoints and forest walks with a local guide",
                "Small-group and private tours around Kodaikanal: Coaker's Walk, Pillar Rocks, Guna Caves and the lake, with pickup from your hotel.", null, null, "#166534", "#ea580c",
                "hello@kodaitours.example", phone, phone, null, null, null, null, null,
                tours.Select((id, i) => new MiniListing(id, i == tours.Count - 1 && tours.Count > 2 ? "enquiry" : "site")).ToList(),
                [new MiniNotice(null, "Pillar Rocks closed on Tuesdays", null, "info")],
                new MiniContent([new("🧭", "Local guides", "Born and raised in Kodai"), new("🚐", "Hotel pickup", "Anywhere in town"), new("🌧️", "Rain plan", "Indoor stops if it pours")],
                    [new("What should I wear?", "Layers and walking shoes; it gets cold after 16:00.")], null,
                    [new("Morning", "08:00", "Pickup from your hotel", null), new("Morning", "08:30", "Coaker's Walk", "Valley views before the mist"), new("Afternoon", "13:00", "Lunch by the lake", null), new("Afternoon", "15:00", "Pillar Rocks & Guna Caves", null)],
                    null, null, null, null, "Tours & experiences"), 10, true), true);

        var start = DateTime.UtcNow.Date.AddDays(45).AddHours(4);
        var kumbh = Of(InventoryCategory.Holidays, InventoryCategory.Hotel, InventoryCategory.Car, InventoryCategory.Sightseeing).Take(6).ToList();
        if (kumbh.Count > 0)
            await Make(seller.Id, new MiniSiteRequest("Event", "event", Free("kumbh-mela-stays"), null, null, "Kumbh Mela · Stays & Transfers", "Tent stays, transfers and guided Sangam visits",
                "Everything for the Mela in one place: heated tents near the Sangam, transfers from Prayagraj station and airport, and guided visits with a local pandit.", null, null, "#7c2d12", "#ea580c",
                "kumbh@example.com", phone, phone, "Triveni Sangam", "Prayagraj, Uttar Pradesh", start, start.AddDays(3), 1,
                kumbh.Select(id => new MiniListing(id)).ToList(),
                [new MiniNotice(null, "Shahi Snan day: roads closed from 03:00", "Walk from Gate 4; free shuttles every 10 minutes from the parking at Jhunsi.", "urgent", null, true),
                 new MiniNotice(null, "Carry a photo ID", "Police checks at every sector gate.", "warning"),
                 new MiniNotice(null, "Lost & found desk at Sector 6", null, "info")],
                new MiniContent([new("⛺", "Heated tents", "Near the Sangam"), new("🚌", "Station transfers", "Every 30 minutes"), new("🧘", "Guided snan", "With a local pandit"), new("🩺", "Medical help", "Doctor on call")],
                    [new("Is the tent heated?", "Yes, every tent has a heater and hot water."), new("Can elderly guests manage?", "Yes; ask for a buggy from the gate to the tent.")], null,
                    [new("Day 1", "04:00", "Shahi Snan (royal bath)", "Gates open at 02:30"), new("Day 1", "18:30", "Ganga aarti", null), new("Day 2", "09:00", "Akhara visits", null), new("Day 3", "07:00", "Boat ride to the Sangam", null)],
                    [new("What to carry", "Photo ID, warm clothes, a torch, a small bag for valuables."), new("Getting there", "Prayagraj Junction is 8 km away; our transfers meet every train.")]),
                5, true), true);

        var events = Of(InventoryCategory.Event).Take(2).ToList();
        if (events.Count > 0)
        {
            var fest = DateTime.UtcNow.Date.AddDays(70).AddHours(17);
            await Make(seller.Id, new MiniSiteRequest("Event", "event", Free("hills-music-fest"), null, null, "Hills Music Fest", "Two nights of live music by the lake",
                "Indie, folk and fusion bands under the stars. Draft: being prepared, not live yet.", null, null, "#4c1d95", "#db2777",
                null, phone, null, "Ooty Lake grounds", "Ooty, Tamil Nadu", fest, fest.AddDays(1), 1,
                events.Select(id => new MiniListing(id)).ToList(), [], new MiniContent(Schedule: [new("Night 1", "18:00", "Gates open", null), new("Night 1", "19:30", "Opening act", null)]),
                0, true), false);
        }

        var desert = await db.Users.FirstOrDefaultAsync(u => u.Email == "desert@demo.m4t");
        if (desert != null)
        {
            var heli = (await svc.PickListingsAsync(desert.Id)).Where(p => p.Status == "Active" && p.Category == InventoryCategory.Helicopter).Select(p => p.Id).ToList();
            if (heli.Count > 0 && (await svc.EntitlementAsync(desert.Id)).Available)
                await Make(desert.Id, new MiniSiteRequest("Product", "helicopter", Free("dubai-sky-tours"), null, null, "Dubai Sky Tours", "See the Palm, Burj Khalifa and the Marina from the air",
                    "12, 17 and 22-minute helicopter flights from Atlantis, per person or private for up to 5.", null, null, "#0f172a", "#d4a017",
                    null, "+971 50 000 0000", "+971 50 000 0000", null, null, null, null, null, heli.Select(id => new MiniListing(id)).ToList(),
                    [new MiniNotice(null, "Flights depend on the weather", "If we can't fly, we move you to the next slot or refund in full.", "info")],
                    new MiniContent([new("🚁", "From Atlantis", "Free parking"), new("📸", "Window seats", "For everyone"), new("👨‍👩‍👧", "Private flights", "Up to 5 people")],
                        [new("Minimum age?", "2 years; children under 12 with an adult.")]), 10, true), true);
        }
        db.SiteSettings.Add(new SiteSetting { Key = Marker, Value = DateTime.UtcNow.ToString("O") });
        await db.SaveChangesAsync();
    }
}
