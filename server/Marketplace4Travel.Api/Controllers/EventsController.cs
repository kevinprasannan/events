using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Marketplace4Travel.Api.Infrastructure;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Controllers;

/// <summary>Admit: ticket codes of the booking to admit (after a group scan, or the others after a single scan).</summary>
public record CheckInRequest(string Code, int? InventoryId, List<string>? Admit = null);

/// <summary>Event tickets: e-tickets on bookings, the public ticket page, gate check-in for organisers and the admin channel switches.</summary>
[ApiController]
[Route("api")]
public class EventsController(AppDbContext db, EventTicketService tickets) : ControllerBase
{
    /// <summary>The e-tickets of a booking (buyer or seller of that booking; empty until the organiser confirms).</summary>
    [HttpGet("events/bookings/{id:int}/tickets"), Authorize]
    public async Task<List<EventTicketDto>> BookingTickets(int id)
    {
        var me = User.UserId();
        var b = await db.Bookings.AsNoTracking().FirstOrDefaultAsync(x => x.Id == id) ?? throw new AppException("Not found", 404);
        if (b.BuyerId != me && b.SellerId != me && !User.IsInRole(nameof(UserRole.Admin))) throw new AppException("Not found", 404);
        return await tickets.ForBookingAsync(id);
    }

    /// <summary>Organiser: my event listings (for the check-in screen).</summary>
    [HttpGet("events/mine"), Authorize]
    public async Task<IActionResult> Mine()
    {
        var me = User.UserId();
        var list = await db.Inventories.AsNoTracking().Where(i => i.SellerId == me && i.EventJson != null && i.SourceInventoryId == null)
            .OrderBy(i => i.StartDate).Select(i => new { i.Id, i.Title, i.StartDate, i.EndDate }).ToListAsync();
        return Ok(list);
    }

    /// <summary>Organiser: scan a ticket at the gate (code or the scanned ticket link). Admits a valid ticket once.</summary>
    [HttpPost("events/checkin"), Authorize]
    public Task<CheckInResultDto> CheckIn(CheckInRequest r) => tickets.CheckInAsync(User.UserId(), r.Code, r.InventoryId, r.Admit);

    /// <summary>Organiser: tickets and check-ins per show, latest scans.</summary>
    [HttpGet("events/{inventoryId:int}/checkins"), Authorize]
    public Task<EventCheckInSummaryDto> CheckIns(int inventoryId) => tickets.SummaryAsync(User.UserId(), inventoryId);

    /// <summary>Public ticket page (the QR link): event, show, seat and whether it is valid.</summary>
    [HttpGet("public/tickets/{code}"), AllowAnonymous, EnableRateLimiting("auth")]
    public Task<EventTicketDto> PublicTicket(string code) => tickets.PublicAsync(code);

    /// <summary>Public group ticket page (13 Dec 2026): one QR for the whole booking, with each ticket and how many are used.</summary>
    [HttpGet("public/ticket-groups/{code}"), AllowAnonymous, EnableRateLimiting("auth")]
    public Task<EventGroupDto> PublicGroup(string code) => tickets.PublicGroupAsync(code);

    [HttpGet("admin/events/settings"), Authorize(Roles = nameof(UserRole.Admin))]
    public Task<EventSettingsDto> Settings() => tickets.SettingsAsync();

    [HttpPut("admin/events/settings"), Authorize(Roles = nameof(UserRole.Admin))]
    public async Task<IActionResult> SaveSettings(EventSettingsDto d)
    {
        await tickets.SaveSettingsAsync(d);
        return Ok(new { message = "Event channels saved." });
    }
}
