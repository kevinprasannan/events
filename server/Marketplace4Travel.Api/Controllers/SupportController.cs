using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Marketplace4Travel.Api.Infrastructure;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Controllers;

/// <summary>Agents: complaints, the booking (PNR) / complaint / support chats, and their own breaches and penalties.</summary>
[ApiController]
[Authorize]
[Route("api")]
public class SupportChatController(AppDbContext db, EscalationService esc) : ControllerBase
{
    private bool IsAdmin => User.IsInRole(nameof(UserRole.Admin));

    [HttpGet("complaints")]
    public Task<List<ComplaintDto>> Complaints() => esc.ComplaintsAsync(User.UserId(), null);

    [HttpGet("complaints/categories")]
    public async Task<List<string>> Categories([FromQuery] string? kind = null)
    {
        var s = await esc.GetSettingsAsync();
        return kind == "technical" ? s.TechnicalCategories ?? EscalationService.Defaults.TechnicalCategories! : s.ComplaintCategories;
    }

    [HttpPost("complaints")]
    public async Task<ComplaintDto> Raise(ComplaintRequest r)
    {
        var c = await esc.RaiseAsync(User.UserId(), r);
        return (await esc.ComplaintsAsync(User.UserId(), null)).First(x => x.Id == c.Id);
    }

    /// <summary>Supplier: in progress / resolved; the agency that raised it: close (solved or not) / reopen.</summary>
    [HttpPost("complaints/{id:int}/status")]
    public async Task<ComplaintDto> ComplaintStatus(int id, ComplaintAgentUpdate r)
    {
        await esc.AgentUpdateComplaintAsync(User.UserId(), id, r);
        return (await esc.ComplaintsAsync(User.UserId(), null)).First(x => x.Id == id);
    }

    [HttpGet("chat/inbox")]
    public Task<List<InboxRow>> Inbox() => esc.InboxAsync(User.UserId(), false);

    [HttpGet("chat/{kind}/{id:int}")]
    public Task<ChatThreadDto> Thread(ChatThreadKind kind, int id) => esc.ThreadAsync(kind, id == 0 && kind == ChatThreadKind.Support ? User.UserId() : id, User.UserId(), IsAdmin);

    [HttpPost("chat/{kind}/{id:int}")]
    public Task<ChatThreadDto> Post(ChatThreadKind kind, int id, ChatPost p) =>
        esc.PostAsync(kind, id == 0 && kind == ChatThreadKind.Support ? User.UserId() : id, User.UserId(), IsAdmin, p);

    /// <summary>Booking changes waiting for this buyer's answer (shown on My Trips).</summary>
    [HttpGet("booking-changes/pending")]
    public Task<List<BookingChangeDto>> PendingChanges([FromServices] BookingChangeService changes) => changes.PendingForBuyerAsync(User.UserId());

    [HttpPost("booking-changes/{id:int}/respond")]
    public async Task<IActionResult> RespondChange(int id, BookingChangeResponse r, [FromServices] BookingChangeService changes)
    { await changes.RespondAsync(id, User.UserId(), r); return Ok(new { message = "Answer sent to the supplier." }); }

    /// <summary>Seller: one change for every live booking on a listing (optionally one travel date).</summary>
    [HttpPost("inventory/{id:int}/changes")]
    public async Task<IActionResult> ListingChange(int id, ListingChangeRequest r, [FromServices] BookingChangeService changes)
    { var n = await changes.PostForListingAsync(id, User.UserId(), r); return Ok(new { bookings = n, message = $"Sent to {n} booking(s) and their customers." }); }

    /// <summary>Bookings the agent made outside the platform (their own records).</summary>
    [HttpGet("manual-bookings")]
    public Task<List<ManualBookingDto>> ManualBookings([FromServices] OfflineDealService offline) => offline.ListAsync(User.UserId());

    [HttpPost("manual-bookings")]
    public async Task<ManualBookingDto> AddManual(ManualBookingRequest r, [FromServices] OfflineDealService offline) => OfflineDealService.ToDto(await offline.AddAsync(User.UserId(), r), null);

    [HttpDelete("manual-bookings/{id:int}")]
    public async Task<IActionResult> DeleteManual(int id, [FromServices] OfflineDealService offline) { await offline.DeleteAsync(User.UserId(), id); return NoContent(); }

    /// <summary>The supplier's own breaches and penalties (shown on Trust & verification).</summary>
    [HttpGet("trust/penalties")]
    public async Task<object> MyPenalties() => new { breaches = await esc.BreachesAsync(User.UserId(), 90), penalties = await esc.PenaltiesAsync(User.UserId()) };
}

/// <summary>Admin: escalation settings and penalty rules, breaches, penalties, complaints and the support inbox.</summary>
[ApiController]
[Authorize(Roles = nameof(UserRole.Admin))]
[Route("api/admin")]
public class AdminEscalationController(AppDbContext db, EscalationService esc) : ControllerBase
{
    private async Task<string> AdminName() =>
        (await db.Users.AsNoTracking().Where(u => u.Id == User.UserId()).Select(u => u.FirstName + " " + u.LastName).FirstOrDefaultAsync() ?? "Admin").Trim();

    [HttpGet("escalation/settings")]
    public Task<EscalationSettingsDto> Settings() => esc.GetSettingsAsync();

    [HttpPut("escalation/settings")]
    public Task<EscalationSettingsDto> Save(EscalationSettingsDto s) => esc.SaveSettingsAsync(s);

    [HttpPost("escalation/run")]
    public async Task<object> Run([FromServices] BookingChangeService changes, [FromServices] VisaService visas) => new { alerts = await esc.RunAsync(), penalties = await esc.RunPenaltiesAsync(), changes = await changes.RunAsync(), visas = await visas.RunAsync() };

    [HttpGet("penalties")]
    public async Task<object> Penalties([FromQuery] int days = 90) => new { breaches = await esc.BreachesAsync(null, days), penalties = await esc.PenaltiesAsync(null) };

    [HttpPost("penalties")]
    public async Task<IActionResult> Add(ManualPenaltyRequest r) { await esc.ManualAsync(r, await AdminName()); return Ok(new { message = "Penalty applied." }); }

    [HttpPost("penalties/{id:int}/cancel")]
    public async Task<IActionResult> Cancel(int id, NoteRequest r) { await esc.CancelPenaltyAsync(id, r.Note, await AdminName()); return Ok(new { message = "Penalty cancelled." }); }

    [HttpPost("breaches/{id:int}/excuse")]
    public async Task<IActionResult> Excuse(int id, NoteRequest r) { await esc.ExcuseBreachAsync(id, r.Note, await AdminName()); return Ok(new { message = "Breach excused." }); }

    [HttpGet("complaints")]
    public Task<List<ComplaintDto>> Complaints([FromQuery] string? status) => esc.ComplaintsAsync(null, status);

    [HttpPut("complaints/{id:int}")]
    public async Task<IActionResult> UpdateComplaint(int id, ComplaintUpdate r) { await esc.UpdateComplaintAsync(id, r, await AdminName()); return Ok(new { message = "Complaint updated." }); }

    [HttpGet("chats")]
    public Task<List<InboxRow>> Inbox() => esc.InboxAsync(User.UserId(), true);

    [HttpGet("booking-changes")]
    public Task<List<BookingChangeDto>> BookingChanges([FromQuery] string? status, [FromServices] BookingChangeService changes) => changes.AdminListAsync(status);

    [HttpGet("booking-changes/settings")]
    public Task<ChangeSettingsDto> ChangeSettings([FromServices] BookingChangeService changes) => changes.GetSettingsAsync();

    [HttpPut("booking-changes/settings")]
    public Task<ChangeSettingsDto> SaveChangeSettings(ChangeSettingsDto s, [FromServices] BookingChangeService changes) => changes.SaveSettingsAsync(s);
}
