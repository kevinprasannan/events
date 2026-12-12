using System.Globalization;
using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>
/// Booking data management (23 Nov 2026: "need to edit. Data management from admin login.. if anything wrong customer can request to correct it..
/// but only request"; chose bookings, approve applies). Admins edit a booking's details (customer contact, travel date, travellers, PNR /
/// confirmation, ticket details, notes; never prices or payments) with a reason; every change is in the audit log (old → new). An agency on
/// the booking can only send a correction request (field, new value, why); an admin approves (the value can be adjusted first; it is then
/// applied and logged) or rejects with a reason. Both agencies are told.
/// 24 Nov 2026 ("booking correction need supplier or seller only"; MP4 is the technical provider): the buyer agency's request goes to the
/// booking's supplier (seller), who approves (value can be adjusted) or rejects with a reason; the supplier can also correct its own booking
/// directly (with a reason; not the travel date, which is a booking change the buyer accepts); an in-house booking's owner corrects it directly.
/// In a resale chain each agency asks its own supplier. MP4 admin only watches; admin views the booking details only (24 Nov 2026), and both
/// agencies are told of every correction. Platform:HandlesServiceIssues=true brings back admin decisions (older test suites).
/// </summary>
public class BookingCorrection
{
    public int Id { get; set; }
    public int BookingId { get; set; }
    public Booking Booking { get; set; } = null!;
    public int RequestedById { get; set; }
    public User RequestedBy { get; set; } = null!;
    public string Field { get; set; } = "";
    public string Label { get; set; } = "";
    public string? CurrentValue { get; set; }
    public string? NewValue { get; set; }
    public string Reason { get; set; } = "";
    /// <summary>Pending, Approved, Rejected, Withdrawn.</summary>
    public string Status { get; set; } = "Pending";
    public string? AppliedValue { get; set; }
    public string? AdminName { get; set; }
    public string? AdminNote { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime? DecidedAt { get; set; }
}

public record CorrectableField(string Field, string Label, string? Value, string Kind);
public record BookingDataDto(int BookingId, string Reference, string Title, string Buyer, string Seller, List<CorrectableField> Fields, List<BookingCorrectionDto> Corrections,
    string Role = "admin", bool CanRequest = false, bool CanEdit = false, List<string>? EditableFields = null);
public record BookingCorrectionDto(int Id, int BookingId, string BookingReference, string BookingTitle, string RequestedBy, int RequestedById, string Field, string Label,
    string? CurrentValue, string? NewValue, string Reason, string Status, string? AppliedValue, string? AdminName, string? AdminNote, DateTime CreatedAt, DateTime? DecidedAt, string? LiveValue);
public record CorrectionRequest(string Field, string? Value, string Reason);
public record BookingDataEdit(List<FieldValue> Changes, string Reason);
public record FieldValue(string Field, string? Value);
public record CorrectionDecision(bool Approve, string? Value, string? Note);

public class BookingCorrectionService(AppDbContext db, NotificationService notify, AuditService audit)
{
    public static readonly string[] Simple = ["customerName", "customerPhone", "customerEmail", "travelDate", "supplierReference", "ticketDetails", "notes"];
    private static readonly Dictionary<string, (string Label, string Kind)> Labels = new()
    {
        ["customerName"] = ("Lead customer name", "text"), ["customerPhone"] = ("Customer phone", "tel"), ["customerEmail"] = ("Customer email", "email"),
        ["travelDate"] = ("Travel date", "date"), ["supplierReference"] = ("PNR / confirmation no.", "text"), ["ticketDetails"] = ("Ticket details", "textarea"), ["notes"] = ("Booking notes", "textarea"),
    };
    private static readonly string[] TravellerParts = ["name", "age", "gender", "doc"];
    private static string PartLabel(string p) => p switch { "name" => "name", "age" => "age", "gender" => "gender", _ => "passport / ID no." };

    private static List<TravellerDto> Travellers(Booking b) { try { return Json.Deserialize<List<TravellerDto>>(b.TravellersJson) ?? []; } catch { return []; } }

    /// <summary>Every field that can be corrected on the booking, with today's value.</summary>
    public static List<CorrectableField> Fields(Booking b)
    {
        var list = Simple.Select(f => new CorrectableField(f, Labels[f].Label, Get(b, f), Labels[f].Kind)).ToList();
        var t = Travellers(b);
        for (var i = 0; i < t.Count; i++)
            foreach (var p in TravellerParts)
                list.Add(new($"traveller:{i}:{p}", $"Traveller {i + 1} {PartLabel(p)}", Get(b, $"traveller:{i}:{p}"), p == "age" ? "number" : p == "gender" ? "gender" : "text"));
        return list;
    }

    public static string? Get(Booking b, string field)
    {
        switch (field)
        {
            case "customerName": return b.CustomerName;
            case "customerPhone": return b.CustomerPhone;
            case "customerEmail": return b.CustomerEmail;
            case "travelDate": return b.TravelDate?.ToString("yyyy-MM-dd");
            case "supplierReference": return b.SupplierReference;
            case "ticketDetails": return b.TicketDetails;
            case "notes": return b.Notes;
        }
        if (Traveller(field) is not { } tp) throw new AppException("This field can't be corrected.");
        var t = Travellers(b);
        if (tp.Index >= t.Count) throw new AppException("That traveller isn't on the booking.");
        var x = t[tp.Index];
        return tp.Part switch { "name" => x.Name, "age" => x.Age?.ToString(CultureInfo.InvariantCulture), "gender" => x.Gender, _ => x.DocumentNumber };
    }

    private static (int Index, string Part)? Traveller(string field)
    {
        var p = field.Split(':');
        return p.Length == 3 && p[0] == "traveller" && int.TryParse(p[1], out var i) && i >= 0 && TravellerParts.Contains(p[2]) ? (i, p[2]) : null;
    }

    public static string Label(Booking b, string field) =>
        Labels.TryGetValue(field, out var l) ? l.Label : Traveller(field) is { } tp ? $"Traveller {tp.Index + 1} {PartLabel(tp.Part)}" : field;

    /// <summary>Checks and tidies a new value (same rules for admin edits and requests).</summary>
    public static string? Clean(Booking b, string field, string? value)
    {
        var v = (value ?? "").Trim();
        _ = Get(b, field); // the field exists
        if (field == "travelDate")
        {
            if (!DateTime.TryParseExact(v, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var d)) throw new AppException("Enter the travel date as a date.");
            return d.ToString("yyyy-MM-dd");
        }
        if (field == "customerEmail" && v.Length > 0 && (!v.Contains('@') || v.Length > 200)) throw new AppException("Enter a valid email.");
        if (field == "customerPhone" && v.Length > 40) throw new AppException("The phone number is too long.");
        if (Traveller(field) is { } tp)
        {
            if (tp.Part == "name" && v.Length < 2) throw new AppException("Enter the traveller's name.");
            if (tp.Part == "age" && v.Length > 0 && !(int.TryParse(v, out var a) && a is >= 0 and <= 120)) throw new AppException("Enter an age from 0 to 120.");
            if (tp.Part == "gender" && v.Length > 0 && v is not ("Male" or "Female" or "Other")) throw new AppException("Choose Male, Female or Other.");
        }
        var max = field is "ticketDetails" or "notes" ? 2000 : 200;
        if (v.Length > max) throw new AppException($"Keep it under {max} characters.");
        return v.Length == 0 ? null : v;
    }

    private static void Set(Booking b, string field, string? v)
    {
        switch (field)
        {
            case "customerName": b.CustomerName = v; return;
            case "customerPhone": b.CustomerPhone = v; return;
            case "customerEmail": b.CustomerEmail = v?.ToLowerInvariant(); return;
            case "travelDate": b.TravelDate = v == null ? null : DateTime.ParseExact(v, "yyyy-MM-dd", CultureInfo.InvariantCulture); return;
            case "supplierReference": b.SupplierReference = v; return;
            case "ticketDetails": b.TicketDetails = v; return;
            case "notes": b.Notes = v; return;
        }
        var tp = Traveller(field)!.Value;
        var t = Travellers(b);
        var x = t[tp.Index];
        t[tp.Index] = tp.Part switch
        {
            "name" => x with { Name = v ?? x.Name },
            "age" => x with { Age = v == null ? null : int.Parse(v, CultureInfo.InvariantCulture) },
            "gender" => x with { Gender = v },
            _ => x with { DocumentNumber = v },
        };
        b.TravellersJson = Json.Serialize(t);
    }

    private async Task<Booking> BookingAsync(int id) =>
        await db.Bookings.Include(x => x.Inventory).Include(x => x.Buyer).Include(x => x.Seller).FirstOrDefaultAsync(x => x.Id == id) ?? throw new AppException("Booking not found.", 404);

    private async Task<List<BookingCorrectionDto>> ListAsync(IQueryable<BookingCorrection> q)
    {
        var rows = await q.AsNoTracking().Include(c => c.Booking).ThenInclude(b => b.Inventory).Include(c => c.RequestedBy)
            .OrderBy(c => c.Status == "Pending" ? 0 : 1).ThenByDescending(c => c.Id).Take(300).ToListAsync();
        return rows.Select(c =>
        {
            string? live; try { live = Get(c.Booking, c.Field); } catch { live = null; }
            return new BookingCorrectionDto(c.Id, c.BookingId, c.Booking.Reference, c.Booking.Inventory.Title, c.RequestedBy.AgencyName, c.RequestedById, c.Field, c.Label,
                c.CurrentValue, c.NewValue, c.Reason, c.Status, c.AppliedValue, c.AdminName, c.AdminNote, c.CreatedAt, c.DecidedAt, live);
        }).ToList();
    }

    // ---------------- Agencies: request only ----------------

    public async Task<BookingDataDto> ForAgentAsync(int me, int bookingId)
    {
        var b = await BookingAsync(bookingId);
        if (b.BuyerId != me && b.SellerId != me) throw new AppException("Booking not found.", 404);
        var role = b.BuyerId == me && b.SellerId == me ? "own" : b.SellerId == me ? "seller" : "buyer";
        var fields = Fields(b);
        return new(b.Id, b.Reference, b.Inventory.Title, b.Buyer.AgencyName, b.Seller.AgencyName, fields, await ListAsync(db.BookingCorrections.Where(c => c.BookingId == b.Id)),
            role, role == "buyer", role != "buyer", fields.Select(f => f.Field).Where(f => role == "own" || f != "travelDate").ToList());
    }

    /// <summary>The supplier (or an in-house booking's owner) corrects the booking directly, with a reason; logged old → new, the buyer is told.</summary>
    public async Task<BookingDataDto> SupplierEditAsync(int me, int bookingId, BookingDataEdit e)
    {
        var b = await BookingAsync(bookingId);
        if (b.SellerId != me) throw new AppException(b.BuyerId == me ? "Only the supplier can change this booking. Send them a correction request." : "Booking not found.", b.BuyerId == me ? 403 : 404);
        var own = b.BuyerId == me;
        var reason = (e.Reason ?? "").Trim();
        if (reason.Length < 3) throw new AppException("Write why you are correcting the booking; the buyer sees it.");
        var changes = new List<AuditChange>();
        foreach (var f in e.Changes ?? [])
        {
            if (f.Field == "travelDate" && !own) throw new AppException("A new travel date is a booking change: send it with \"Send a change\" so the buyer can accept it.");
            var v = Clean(b, f.Field, f.Value);
            var old = Get(b, f.Field);
            if (old == v) continue;
            Set(b, f.Field, v);
            changes.Add(new AuditChange(Label(b, f.Field), old, v));
        }
        if (changes.Count == 0) throw new AppException("Nothing changed.");
        await LogAsync(me, b, changes, $"Booking {b.Reference} corrected by the supplier: {reason}", "Agency");
        if (!own) await notify.NotifyAsync(b.BuyerId, "booking.correction", $"Booking {b.Reference} corrected", $"{b.Seller.AgencyName} corrected {string.Join(", ", changes.Select(c => $"{c.Field} → \"{c.New ?? "—"}\""))} on {b.Reference} ({reason}).", Link(b, b.BuyerId));
        await db.SaveChangesAsync();
        return await ForAgentAsync(me, b.Id);
    }

    /// <summary>The supplier decides a buyer's correction request: approve (the value can be adjusted) or reject with a reason.</summary>
    public async Task<BookingCorrectionDto> SupplierDecideAsync(int me, int id, CorrectionDecision d)
    {
        var c = await db.BookingCorrections.Include(x => x.Booking).FirstOrDefaultAsync(x => x.Id == id) ?? throw new AppException("Not found", 404);
        if (c.Booking.SellerId != me) throw new AppException(c.Booking.BuyerId == me ? "The supplier decides this request." : "Not found", c.Booking.BuyerId == me ? 403 : 404);
        return await DecideCoreAsync(me, id, d, "Agency");
    }

    public async Task<BookingCorrectionDto> RequestAsync(int me, int bookingId, CorrectionRequest r)
    {
        var b = await BookingAsync(bookingId);
        if (b.BuyerId != me && b.SellerId != me) throw new AppException("Booking not found.", 404);
        if (b.SellerId == me && !PlatformRole.HandlesServiceIssues) throw new AppException("You are the supplier on this booking: correct it directly with \"Correct booking details\".");
        var reason = (r.Reason ?? "").Trim();
        if (reason.Length < 3) throw new AppException("Tell us why it needs correcting.");
        var v = Clean(b, r.Field, r.Value);
        var current = Get(b, r.Field);
        if (current == v) throw new AppException("That is already the value on the booking.");
        if (await db.BookingCorrections.AnyAsync(c => c.BookingId == b.Id && c.Field == r.Field && c.Status == "Pending"))
            throw new AppException(PlatformRole.HandlesServiceIssues ? "A correction of this field is already waiting for the admin." : "A correction of this field is already waiting for the supplier.");
        var c = new BookingCorrection { BookingId = b.Id, RequestedById = me, Field = r.Field, Label = Label(b, r.Field), CurrentValue = current, NewValue = v, Reason = reason.Length > 1000 ? reason[..1000] : reason };
        db.BookingCorrections.Add(c);
        await db.SaveChangesAsync();
        var who = me == b.BuyerId ? b.Buyer.AgencyName : b.Seller.AgencyName;
        if (PlatformRole.HandlesServiceIssues)
            await notify.NotifyAdminsAsync("booking.correction", "Booking correction requested", $"{who} asks to correct {c.Label} on {b.Reference}: \"{current ?? "—"}\" → \"{v ?? "—"}\" ({c.Reason}).", $"/admin/corrections?open={c.Id}");
        else
            await notify.NotifyAsync(b.SellerId, "booking.correction", "Correction requested on your booking", $"{who} asks to correct {c.Label} on {b.Reference}: \"{current ?? "—"}\" → \"{v ?? "—"}\" ({c.Reason}). Approve or reject it on the booking.", $"/app/sales?booking={b.Id}");
        await db.SaveChangesAsync();
        return (await ListAsync(db.BookingCorrections.Where(x => x.Id == c.Id)))[0];
    }

    public async Task WithdrawAsync(int me, int id)
    {
        var c = await db.BookingCorrections.FirstOrDefaultAsync(x => x.Id == id && x.RequestedById == me) ?? throw new AppException("Not found", 404);
        if (c.Status != "Pending") throw new AppException("Only a waiting request can be withdrawn.");
        c.Status = "Withdrawn"; c.DecidedAt = DateTime.UtcNow;
        await db.SaveChangesAsync();
    }

    public Task<List<BookingCorrectionDto>> MineAsync(int me) =>
        ListAsync(db.BookingCorrections.Where(c => c.RequestedById == me || c.Booking.BuyerId == me || c.Booking.SellerId == me));

    // ---------------- Admin: edit and decide ----------------

    public async Task<BookingDataDto> ForAdminAsync(int bookingId)
    {
        var b = await BookingAsync(bookingId);
        return new(b.Id, b.Reference, b.Inventory.Title, b.Buyer.AgencyName, b.Seller.AgencyName, Fields(b), await ListAsync(db.BookingCorrections.Where(c => c.BookingId == b.Id)),
            CanEdit: PlatformRole.HandlesServiceIssues);
    }

    public Task<List<BookingCorrectionDto>> AdminListAsync(string? status) =>
        ListAsync(status is null or "" or "Pending" ? db.BookingCorrections.Where(c => c.Status == "Pending") : status == "all" ? db.BookingCorrections : db.BookingCorrections.Where(c => c.Status == status));

    /// <summary>Admin edits the booking (with a reason); logged old → new, both agencies told. Owner, 24 Nov 2026: "booking correction need
    /// supplier means seller only, admin need only view": refused unless Platform:HandlesServiceIssues (older test suites).</summary>
    public async Task<BookingDataDto> AdminEditAsync(int adminId, int bookingId, BookingDataEdit e)
    {
        if (!PlatformRole.HandlesServiceIssues) throw new AppException("Admin only views booking details. The supplier (seller) corrects the booking or decides the buyer's correction request.", 403);
        var b = await BookingAsync(bookingId);
        var reason = (e.Reason ?? "").Trim();
        if (reason.Length < 3) throw new AppException("Write the remark: why Marketplace4Travel is changing the booking (both agencies see it).");
        var changes = new List<AuditChange>();
        foreach (var f in e.Changes ?? [])
        {
            var v = Clean(b, f.Field, f.Value);
            var old = Get(b, f.Field);
            if (old == v) continue;
            Set(b, f.Field, v);
            changes.Add(new AuditChange(Label(b, f.Field), old, v));
        }
        if (changes.Count == 0) throw new AppException("Nothing changed.");
        await LogAsync(adminId, b, changes, $"Booking {b.Reference} corrected by MP4: {reason}", "Admin");
        await TellAsync(b, $"Booking {b.Reference} corrected", $"Marketplace4Travel corrected {string.Join(", ", changes.Select(c => c.Field))} on {b.Reference} ({reason}).");
        await db.SaveChangesAsync();
        return await ForAdminAsync(b.Id);
    }

    /// <summary>Approve (with the requested or an adjusted value) or reject with a reason.</summary>
    public Task<BookingCorrectionDto> DecideAsync(int adminId, int id, CorrectionDecision d)
    {
        if (!PlatformRole.HandlesServiceIssues) throw new AppException("The supplier decides correction requests; Marketplace4Travel only watches. Use Edit for a rare case (with a remark).", 403);
        return DecideCoreAsync(adminId, id, d, "Admin");
    }

    private async Task<BookingCorrectionDto> DecideCoreAsync(int actorId, int id, CorrectionDecision d, string actorRole)
    {
        var c = await db.BookingCorrections.Include(x => x.RequestedBy).FirstOrDefaultAsync(x => x.Id == id) ?? throw new AppException("Not found", 404);
        if (c.Status != "Pending") throw new AppException("This request was already decided.");
        var b = await BookingAsync(c.BookingId);
        var note = (d.Note ?? "").Trim();
        var deciderName = actorRole == "Admin"
            ? await db.Users.AsNoTracking().Where(u => u.Id == actorId).Select(u => u.FullName).FirstAsync()
            : b.Seller.AgencyName;
        var by = actorRole == "Admin" ? "Marketplace4Travel" : b.Seller.AgencyName;
        c.AdminName = deciderName; c.AdminNote = note.Length > 500 ? note[..500] : note.Length > 0 ? note : null; c.DecidedAt = DateTime.UtcNow;
        if (d.Approve)
        {
            var v = Clean(b, c.Field, d.Value ?? c.NewValue);
            var old = Get(b, c.Field);
            Set(b, c.Field, v);
            c.Status = "Approved"; c.AppliedValue = v;
            await LogAsync(actorId, b, [new AuditChange(c.Label, old, v)], $"Booking {b.Reference}: correction approved by {by} ({c.Reason})", actorRole);
            var msg = $"{c.Label} on {b.Reference} is now \"{v ?? "—"}\"{(v != c.NewValue ? $" (adjusted by {by})" : "")}.";
            await notify.NotifyAsync(c.RequestedById, "booking.correction", "Correction approved", msg, Link(b, c.RequestedById));
            var other = c.RequestedById == b.BuyerId ? b.SellerId : b.BuyerId;
            if (other != c.RequestedById && other != actorId) await notify.NotifyAsync(other, "booking.correction", $"Booking {b.Reference} corrected", $"At {c.RequestedBy.AgencyName}'s request: {msg}", Link(b, other));
        }
        else
        {
            if (note.Length < 3) throw new AppException("Write why the correction is rejected; the agency sees it.");
            c.Status = "Rejected";
            await notify.NotifyAsync(c.RequestedById, "booking.correction", "Correction not made", $"{by}: {c.Label} on {b.Reference} was not changed: {note}", Link(b, c.RequestedById));
        }
        await db.SaveChangesAsync();
        return (await ListAsync(db.BookingCorrections.Where(x => x.Id == c.Id)))[0];
    }

    private static string Link(Booking b, int user) => b.SellerId == user && b.BuyerId != user ? $"/app/sales?booking={b.Id}" : $"/app/trips?booking={b.Id}";

    private async Task TellAsync(Booking b, string title, string msg)
    {
        await notify.NotifyAsync(b.BuyerId, "booking.correction", title, msg, Link(b, b.BuyerId));
        if (b.SellerId != b.BuyerId) await notify.NotifyAsync(b.SellerId, "booking.correction", title, msg, Link(b, b.SellerId));
    }

    private async Task LogAsync(int actorId, Booking b, List<AuditChange> changes, string title, string actorRole)
    {
        var name = await db.Users.AsNoTracking().Where(u => u.Id == actorId).Select(u => actorRole == "Admin" ? u.FirstName + " " + u.LastName : u.AgencyName).FirstAsync();
        foreach (var owner in new[] { b.BuyerId, b.SellerId }.Distinct())
            await audit.LogAsync(AuditCategory.Booking, "booking.data.corrected", title, owner, AuditSeverity.Warning, changes,
                actorName: name, actorRole: actorRole, actorUserId: actorId, entityType: "Booking", entityId: b.Id.ToString());
    }
}

[ApiController]
[Authorize]
[Route("api")]
public class BookingCorrectionsController(BookingCorrectionService svc) : ControllerBase
{
    [HttpGet("bookings/{id:int}/corrections")] public Task<BookingDataDto> ForBooking(int id) => svc.ForAgentAsync(User.UserId(), id);
    [HttpPost("bookings/{id:int}/corrections")] public Task<BookingCorrectionDto> Request(int id, CorrectionRequest r) => svc.RequestAsync(User.UserId(), id, r);
    [HttpPost("booking-corrections/{id:int}/withdraw")] public async Task<IActionResult> Withdraw(int id) { await svc.WithdrawAsync(User.UserId(), id); return Ok(new { message = "Withdrawn." }); }
    [HttpGet("booking-corrections")] public Task<List<BookingCorrectionDto>> Mine() => svc.MineAsync(User.UserId());
    [HttpPost("booking-corrections/{id:int}/decide")] public Task<BookingCorrectionDto> SupplierDecide(int id, CorrectionDecision d) => svc.SupplierDecideAsync(User.UserId(), id, d);
    [HttpPut("bookings/{id:int}/data")] public Task<BookingDataDto> SupplierEdit(int id, BookingDataEdit e) => svc.SupplierEditAsync(User.UserId(), id, e);
}

[ApiController]
[Authorize(Roles = nameof(UserRole.Admin))]
[Route("api/admin")]
public class AdminBookingDataController(BookingCorrectionService svc) : ControllerBase
{
    [HttpGet("booking-data/{id:int}")] public Task<BookingDataDto> Get(int id) => svc.ForAdminAsync(id);
    [HttpPut("booking-data/{id:int}")] public Task<BookingDataDto> Edit(int id, BookingDataEdit e) => svc.AdminEditAsync(User.UserId(), id, e);
    [HttpGet("corrections")] public Task<List<BookingCorrectionDto>> List([FromQuery] string? status) => svc.AdminListAsync(status);
    [HttpPost("corrections/{id:int}/decide")] public Task<BookingCorrectionDto> Decide(int id, CorrectionDecision d) => svc.DecideAsync(User.UserId(), id, d);
}
