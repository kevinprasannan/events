using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>
/// Sample mini-sites for test servers (owner, 2 Dec 2026: "dummy data"; marker demo.minisites, once per database, through the real service):
/// Test Agency - Premium Plus API gets a live concert site and a music-festival event site left as a draft.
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

        var events = Of(InventoryCategory.Event).Take(2).ToList();
        if (events.Count > 0)
        {
            var live = DateTime.UtcNow.Date.AddDays(15).AddHours(19);
            await Make(seller.Id, new MiniSiteRequest("Event", "event", Free("chennai-live"), null, null, "Chennai Live Concert", "Two nights of live music at the Music Academy",
                "Seated rows, VIP tables and a standing floor: pick your seat and get your e-ticket at once.", null, null, "#124e78", "#f29f05",
                "tickets@chennailive.example", phone, phone, "Music Academy Hall", "TTK Road, Chennai", live, live.AddDays(1), 1,
                events.Take(1).Select(id => new MiniListing(id)).ToList(),
                [new MiniNotice(null, "Gates open at 18:00", "Carry your e-ticket QR on your phone.", "info", null, true)],
                new MiniContent([new("🎤", "Live band", "Two shows"), new("🪑", "Pick your seat", "Rows, tables or standing"), new("📱", "E-ticket", "QR at the gate")],
                    [new("Are seats numbered?", "Yes. Your seat is on the e-ticket.")], null,
                    [new("Night 1", "18:00", "Gates open", null), new("Night 1", "19:00", "Show", null)]),
                5, true), true);
            var fest = DateTime.UtcNow.Date.AddDays(70).AddHours(17);
            await Make(seller.Id, new MiniSiteRequest("Event", "event", Free("hills-music-fest"), null, null, "Hills Music Fest", "Two nights of live music by the lake",
                "Indie, folk and fusion bands under the stars. Draft: being prepared, not live yet.", null, null, "#4c1d95", "#db2777",
                null, phone, null, "Ooty Lake grounds", "Ooty, Tamil Nadu", fest, fest.AddDays(1), 1,
                events.Select(id => new MiniListing(id)).ToList(), [], new MiniContent(Schedule: [new("Night 1", "18:00", "Gates open", null), new("Night 1", "19:30", "Opening act", null)]),
                0, true), false);
        }

        db.SiteSettings.Add(new SiteSetting { Key = Marker, Value = DateTime.UtcNow.ToString("O") });
        await db.SaveChangesAsync();
    }
}
