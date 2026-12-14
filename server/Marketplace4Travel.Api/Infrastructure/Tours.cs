using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>
/// Guided tours inside the portal (owner, 24 Nov 2026: "Intro.js or Appcues"; chose Driver.js, built in, no monthly cost, data stays on our
/// server): a welcome tour on first login (buyer / seller / admin), "Guide for this page" tours, and a "Getting started" checklist for new
/// agencies that ticks itself from what they have done. The tours themselves are defined in the browser (client/src/lib/tours.ts); the server
/// keeps who finished or skipped which tour (per person: the agency owner, each staff login and each admin), the checklist and admin's switches.
/// </summary>
public class TourProgress
{
    public int UserId { get; set; }
    /// <summary>The staff login (0 = the agency owner / admin themselves), so every person gets their own welcome tour.</summary>
    public int StaffId { get; set; }
    public string TourId { get; set; } = "";
    /// <summary>done / skipped (checklist: dismissed).</summary>
    public string Status { get; set; } = "";
    public DateTime At { get; set; } = DateTime.UtcNow;
}

// AutoStart off by default (owner, 25 Nov 2026: "guide tour when I click only need to come"): tours start from the compass button, Help → Guided tours or Getting started.
public record TourSettings(bool Enabled = true, bool AutoStart = false, bool Checklist = true);
public record ChecklistItem(string Key, string Label, string Hint, string Link, bool Done);
public record TourStateDto(bool Enabled, bool AutoStart, Dictionary<string, string> Progress, List<ChecklistItem>? Checklist, bool ChecklistDismissed);
public record TourMark(string Status);
public record TourStat(string TourId, int Done, int Skipped);
public record TourAdminDto(TourSettings Settings, List<TourStat> Tours, int Agencies, int ChecklistComplete, int ChecklistDismissed);

public class TourService(AppDbContext db)
{
    public const string Key = "tours.settings";
    public const string ChecklistId = "checklist";

    public async Task<TourSettings> SettingsAsync()
    {
        var v = await db.SiteSettings.AsNoTracking().Where(s => s.Key == Key).Select(s => s.Value).FirstOrDefaultAsync();
        return v == null ? new TourSettings() : Contracts.Json.Deserialize<TourSettings>(v) ?? new TourSettings();
    }

    public async Task<TourSettings> SaveSettingsAsync(TourSettings s)
    {
        var row = await db.SiteSettings.FirstOrDefaultAsync(x => x.Key == Key);
        var v = Contracts.Json.Serialize(s);
        if (row == null) db.SiteSettings.Add(new SiteSetting { Key = Key, Value = v }); else row.Value = v;
        await db.SaveChangesAsync();
        return s;
    }

    public async Task<TourStateDto> StateAsync(int me, int staffId)
    {
        var s = await SettingsAsync();
        var rows = await db.TourProgress.AsNoTracking().Where(p => p.UserId == me && p.StaffId == staffId).ToListAsync();
        var progress = rows.Where(r => r.TourId != ChecklistId).ToDictionary(r => r.TourId, r => r.Status);
        var dismissed = rows.Any(r => r.TourId == ChecklistId);
        var user = await db.Users.AsNoTracking().FirstAsync(u => u.Id == me);
        List<ChecklistItem>? list = null;
        if (s.Enabled && s.Checklist && user.Role == UserRole.Agent) list = await ChecklistAsync(user, progress);
        return new TourStateDto(s.Enabled, s.AutoStart, progress, list, dismissed);
    }

    /// <summary>"Getting started": each step ticks itself from what the agency has actually done.</summary>
    private async Task<List<ChecklistItem>> ChecklistAsync(User u, Dictionary<string, string> progress)
    {
        var me = u.Id;
        var seller = u.Plan >= PlanTier.BasicPlus;
        // EventGaruda phase 5: event wording; organisers / venues / promoters start with their events and website, agencies with search and booking.
        var organiser = u.BusinessType is BusinessType.Organiser or BusinessType.Venue or BusinessType.Promoter;
        var tour = new ChecklistItem("tour", "Take the welcome tour", "A 1-minute walk through the menu.", "/app/tours",
            progress.Keys.Any(k => k.StartsWith("welcome")));
        var profile = new ChecklistItem("profile", "Complete your business profile", "Phone, city and address, so partners and buyers know who you are.", "/app/profile",
            !string.IsNullOrWhiteSpace(u.Phone) && !string.IsNullOrWhiteSpace(u.City) && !string.IsNullOrWhiteSpace(u.Address));
        var search = new ChecklistItem("search", "Search the network", "Find an event on Search or Explore.", "/app/search",
            await db.LookDetails.AnyAsync(l => l.OwnerUserId == me && l.Actor == "Agent") || await db.Bookings.AnyAsync(b => b.BuyerId == me));
        var book = new ChecklistItem("book", "Book your first tickets", "Book an event for a customer.", "/app/marketplace",
            await db.Bookings.AnyAsync(b => b.BuyerId == me && b.SellerId != me));
        ChecklistItem? listing = seller ? new("listing", "Add your first event", "Venue, shows, seats and prices on My events.", "/app/inventory/new",
            await db.Inventories.AnyAsync(i => i.SellerId == me)) : null;
        ChecklistItem? website = seller ? new("website", "Set up your event website", "Your own address where the public buys your tickets.", "/app/websites",
            await db.Portals.AnyAsync(p => p.OwnerId == me)) : null;
        ChecklistItem? handshake = u.Plan >= PlanTier.Premium ? new("handshake", organiser ? "Connect a reselling partner" : "Connect with a handshake",
            organiser ? "An agency that sells your tickets, on credit or at its markup." : "A trusted buyer or supplier, with credit.", "/app/network",
            await db.Connections.AnyAsync(c => (c.BuyerId == me || c.SellerId == me) && c.Status == ConnectionStatus.Accepted)) : null;
        if (!PlatformRole.Handshakes)
        {
            // No handshakes (14 Dec 2026): list events, connect the own gateway (customers pay into it on the main site and websites), sell.
            ChecklistItem? gateway = seller ? new("gateway", "Connect your payment gateway", $"Your own Razorpay or Paytm: tickets sold on {Brand.Name} and your website are paid into it.", "/app/receive-payments",
                await db.SellerGateways.AnyAsync(g => g.UserId == me && g.Status == SellerGatewayStatus.Active)) : null;
            ChecklistItem? sale = seller ? new("sale", "Sell your first ticket", $"A customer buys on {Brand.Name} or your website; the booking shows on Sales.", "/app/sales",
                await db.Bookings.AnyAsync(b => b.SellerId == me && b.Status == BookingStatus.Confirmed)) : null;
            return new[] { tour, profile, listing, gateway, website, sale }.Where(x => x != null).Select(x => x!).ToList();
        }
        var order = organiser ? new[] { tour, profile, listing, website, handshake, search, book } : new[] { tour, profile, search, book, listing, website, handshake };
        var items = order.Where(x => x != null).Select(x => x!).ToList();
        return items;
    }

    public async Task MarkAsync(int me, int staffId, string tourId, string status)
    {
        tourId = (tourId ?? "").Trim().ToLowerInvariant();
        if (tourId.Length is < 2 or > 60 || !tourId.All(c => char.IsLetterOrDigit(c) || c is '-' or '_')) throw new AppException("Unknown tour.");
        if (status is not ("done" or "skipped" or "dismissed")) throw new AppException("Status must be done or skipped.");
        var row = await db.TourProgress.FirstOrDefaultAsync(p => p.UserId == me && p.StaffId == staffId && p.TourId == tourId);
        // A finished tour stays finished even if it is replayed and closed early.
        if (row == null) db.TourProgress.Add(new TourProgress { UserId = me, StaffId = staffId, TourId = tourId, Status = status });
        else if (row.Status != "done") { row.Status = status; row.At = DateTime.UtcNow; }
        await db.SaveChangesAsync();
    }

    /// <summary>"Show the tours again": forget this person's progress (the checklist too).</summary>
    public async Task ResetAsync(int me, int staffId)
    {
        await db.TourProgress.Where(p => p.UserId == me && p.StaffId == staffId).ExecuteDeleteAsync();
    }

    public async Task<TourAdminDto> AdminAsync()
    {
        var stats = await db.TourProgress.AsNoTracking().Where(p => p.TourId != ChecklistId)
            .GroupBy(p => p.TourId).Select(g => new TourStat(g.Key, g.Count(x => x.Status == "done"), g.Count(x => x.Status == "skipped"))).ToListAsync();
        var agencies = await db.Users.CountAsync(u => u.Role == UserRole.Agent && u.Status == AccountStatus.Active);
        var dismissed = await db.TourProgress.CountAsync(p => p.TourId == ChecklistId && p.StaffId == 0);
        // Complete = took a welcome tour and made a booking (the steps every plan shares that show real use).
        var toured = await db.TourProgress.Where(p => p.StaffId == 0 && p.TourId.StartsWith("welcome")).Select(p => p.UserId).Distinct().ToListAsync();
        var booked = toured.Count == 0 ? 0 : await db.Bookings.Where(b => toured.Contains(b.BuyerId) && b.SellerId != b.BuyerId).Select(b => b.BuyerId).Distinct().CountAsync();
        return new TourAdminDto(await SettingsAsync(), stats.OrderByDescending(s => s.Done + s.Skipped).ToList(), agencies, booked, dismissed);
    }
}

[ApiController]
[Authorize]
[Route("api/tours")]
public class ToursController(TourService tours) : ControllerBase
{
    [HttpGet] public Task<TourStateDto> State() => tours.StateAsync(User.UserId(), User.StaffId() ?? 0);
    [HttpPost("{id}")] public async Task<IActionResult> Mark(string id, TourMark m) { await tours.MarkAsync(User.UserId(), User.StaffId() ?? 0, id, m.Status); return NoContent(); }
    [HttpPost("checklist/dismiss")] public async Task<IActionResult> Dismiss() { await tours.MarkAsync(User.UserId(), User.StaffId() ?? 0, TourService.ChecklistId, "dismissed"); return NoContent(); }
    [HttpPost("reset")] public async Task<object> Reset() { await tours.ResetAsync(User.UserId(), User.StaffId() ?? 0); return new { message = "The tours will show again" }; }
}

[ApiController]
[Route("api/admin/tours")]
[Authorize(Roles = nameof(UserRole.Admin))]
public class AdminToursController(TourService tours) : ControllerBase
{
    [HttpGet] public Task<TourAdminDto> Get() => tours.AdminAsync();
    [HttpPut] public Task<TourSettings> Save(TourSettings s) => tours.SaveSettingsAsync(s);
}
