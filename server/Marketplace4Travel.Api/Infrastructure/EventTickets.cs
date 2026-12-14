using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>One e-ticket. Status: Valid, Used, Cancelled.</summary>
public record EventTicketDto(string Code, int Number, string Seat, string SeatLabel, string Section, string Event, DateTime Show, string? GatesOpen,
    string Venue, string? Address, string? City, string Reference, string? Holder, string Status, DateTime? CheckedInAt, string? Banner,
    bool Child = false, int? ChildAge = null, string? GroupCode = null, string Entry = "Each");
/// <summary>A whole booking at the gate (13 Dec 2026): its group code, the tickets and how many are used.</summary>
public record EventGroupDto(string Code, string Reference, string Event, DateTime Show, string? GatesOpen, string Venue, string? City, string? Holder,
    int Total, int Used, int Children, string Status, int? ChildAge, List<EventTicketDto> Tickets);
/// <summary>Result of a gate scan. Ok = admitted. Choose = a group code was scanned: tick who is here and send them as Admit. Group = the booking's other tickets.</summary>
public record CheckInResultDto(bool Ok, string Message, EventTicketDto? Ticket, EventGroupDto? Group = null, bool Choose = false, int Admitted = 0);
public record EventCheckInShowDto(string ShowId, DateTime Start, int Tickets, int CheckedIn, int Children = 0, int ChildrenIn = 0);
public record EventCheckInSummaryDto(int InventoryId, string Title, List<EventCheckInShowDto> Shows, List<EventTicketDto> Recent);
public record EventSettingsDto(bool Marketplace, bool PortalB2C, bool PortalB2B, bool Api);

/// <summary>
/// Group entry (13 Dec 2026): one code for a whole booking, "G-{booking id in base 36}-{signature}", signed with the voucher-link secret,
/// so nothing is stored and it can't be guessed or changed. Upper case only (scanners and the gate box upper-case it).
/// </summary>
public static class GroupCodes
{
    public static async Task<string> ForAsync(AppDbContext db, int bookingId) => $"G-{B36(bookingId)}-{await SigAsync(db, bookingId)}";

    public static async Task<int?> ReadAsync(AppDbContext db, string code)
    {
        var c = (code ?? "").Trim().ToUpperInvariant();
        if (!c.StartsWith("G-") || c.Length > 40) return null;
        var parts = c.Split('-');
        if (parts.Length != 3) return null;
        var id = FromB36(parts[1]);
        if (id is not > 0) return null;
        var expect = await SigAsync(db, id.Value);
        return System.Security.Cryptography.CryptographicOperations.FixedTimeEquals(System.Text.Encoding.ASCII.GetBytes(expect), System.Text.Encoding.ASCII.GetBytes(parts[2])) ? id : null;
    }

    public static bool Looks(string code) => (code ?? "").Trim().ToUpperInvariant().StartsWith("G-");

    private static async Task<string> SigAsync(AppDbContext db, int id) =>
        Convert.ToHexString(System.Security.Cryptography.HMACSHA256.HashData(await VoucherLinks.SecretBytesAsync(db), System.Text.Encoding.UTF8.GetBytes($"group:{id}")))[..10];
    private static string B36(int n) { const string c = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ"; var s = ""; do { s = c[n % 36] + s; n /= 36; } while (n > 0); return s; }
    private static int? FromB36(string s)
    {
        long n = 0;
        foreach (var ch in s) { var v = ch is >= '0' and <= '9' ? ch - '0' : ch is >= 'A' and <= 'Z' ? ch - 'A' + 10 : -1; if (v < 0) return null; n = n * 36 + v; if (n > int.MaxValue) return null; }
        return (int)n;
    }
}

/// <summary>
/// Event e-tickets: one per seat or standing place, on the organiser's (original listing's) booking, issued once that booking is confirmed
/// (portal orders paid online: once paid). The QR holds the ticket code; the organiser scans it at the gate once.
/// </summary>
public class EventTicketService(AppDbContext db)
{
    /// <summary>The organiser's booking behind any booking in a resale chain.</summary>
    public async Task<Booking> RootAsync(int bookingId)
    {
        var b = await db.Bookings.Include(x => x.Inventory).FirstOrDefaultAsync(x => x.Id == bookingId) ?? throw new AppException("Not found", 404);
        for (var depth = 0; b.UpstreamBookingId != null && depth < 50; depth++)
            b = await db.Bookings.Include(x => x.Inventory).FirstAsync(x => x.Id == b.UpstreamBookingId);
        return b;
    }

    private static IEnumerable<string> Places(string stored) => stored.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
        .SelectMany(t => t.IndexOf('*') is var star and > 0 ? Enumerable.Repeat(t[..star], int.TryParse(t[(star + 1)..], out var n) ? n : 1) : [t]);

    /// <summary>Issues the tickets of a confirmed organiser booking (once).</summary>
    public async Task<List<EventTicket>> EnsureAsync(Booking root)
    {
        var existing = await db.EventTickets.Where(t => t.BookingId == root.Id).OrderBy(t => t.Number).ToListAsync();
        if (existing.Count > 0 || root.Status != BookingStatus.Confirmed || root.Tickets == null || root.TimeSlot == null) return existing;
        var k = 0;
        // Child tickets: the seats named in ChildTickets, and for "S3*2" the first 2 standing tickets of S3.
        var kids = Places(root.ChildTickets ?? "").GroupBy(x => x).ToDictionary(g => g.Key, g => g.Count());
        foreach (var seat in Places(root.Tickets))
        {
            string code;
            do code = Crypto.RandomCode(12); while (await db.EventTickets.AnyAsync(t => t.Code == code));
            var child = kids.GetValueOrDefault(seat) > 0;
            if (child) kids[seat]--;
            existing.Add(new EventTicket { BookingId = root.Id, InventoryId = root.InventoryId, ShowId = root.TimeSlot, Seat = seat, Number = ++k, Code = code, Child = child });
        }
        db.EventTickets.AddRange(existing);
        await db.SaveChangesAsync();
        return existing;
    }

    private static EventTicketDto Dto(EventTicket t, Booking root, EventInfo ev, string? groupCode = null)
    {
        var show = ev.Shows.FirstOrDefault(s => s.Id == t.ShowId);
        var secId = t.Seat.Split('-')[0];
        var sec = ev.Sections.FirstOrDefault(s => s.Id == secId);
        var people = Json.Deserialize<List<TravellerDto>>(root.TravellersJson) ?? [];
        var holder = t.Number - 1 < people.Count && !string.IsNullOrWhiteSpace(people[t.Number - 1].Name) ? people[t.Number - 1].Name : root.CustomerName;
        var status = root.Status != BookingStatus.Confirmed ? "Cancelled" : t.CheckedInAt != null ? "Used" : "Valid";
        return new EventTicketDto(t.Code, t.Number, t.Seat, sec?.Kind == "Standing" ? $"{sec.Name} (standing)" : Events.SeatLabel(ev, t.Seat), sec?.Name ?? secId,
            root.Inventory.Title, show?.Start ?? root.TravelDate ?? DateTime.MinValue, show?.GatesOpen, ev.VenueName, ev.VenueAddress, ev.City, root.Reference, holder, status, t.CheckedInAt, ev.Banner,
            t.Child, t.Child ? ev.ChildAge : null, groupCode, Events.EntryOf(ev));
    }

    /// <summary>The group code is shown to buyers only when the organiser offers group entry (Group / Both) and the booking has more than one ticket.</summary>
    private async Task<string?> ShownGroupAsync(Booking root, EventInfo ev, int tickets) =>
        Events.EntryOf(ev) != "Each" && tickets > 1 ? await GroupCodes.ForAsync(db, root.Id) : null;

    private async Task<EventGroupDto> GroupAsync(Booking root, EventInfo ev, List<EventTicket> list)
    {
        var code = await GroupCodes.ForAsync(db, root.Id);
        var dtos = list.OrderBy(t => t.Number).Select(t => Dto(t, root, ev, code)).ToList();
        var show = ev.Shows.FirstOrDefault(s => s.Id == root.TimeSlot);
        var status = root.Status != BookingStatus.Confirmed ? "Cancelled" : dtos.All(d => d.Status == "Used") ? "Used" : "Valid";
        return new EventGroupDto(code, root.Reference, root.Inventory.Title, show?.Start ?? root.TravelDate ?? DateTime.MinValue, show?.GatesOpen, ev.VenueName, ev.City,
            root.CustomerName, dtos.Count, dtos.Count(d => d.CheckedInAt != null), dtos.Count(d => d.Child), status, ev.ChildAge, dtos);
    }

    /// <summary>The tickets of any booking in the chain (empty until the organiser's booking is confirmed).</summary>
    public async Task<List<EventTicketDto>> ForBookingAsync(int bookingId)
    {
        var root = await RootAsync(bookingId);
        if (Events.Parse(root.Inventory.EventJson) is not { } ev) return [];
        var list = await EnsureAsync(root);
        var group = await ShownGroupAsync(root, ev, list.Count);
        return list.Select(t => Dto(t, root, ev, group)).ToList();
    }

    /// <summary>Public ticket page: the ticket and whether it is valid (no contact details).</summary>
    public async Task<EventTicketDto> PublicAsync(string code)
    {
        var t = await db.EventTickets.AsNoTracking().FirstOrDefaultAsync(x => x.Code == code.Trim().ToUpperInvariant()) ?? throw new AppException("Ticket not found.", 404);
        var root = await db.Bookings.AsNoTracking().Include(b => b.Inventory).FirstAsync(b => b.Id == t.BookingId);
        return Dto(t, root, Events.Parse(root.Inventory.EventJson)!);
    }

    /// <summary>Public group ticket page (the group QR link): the booking's tickets and how many are used (no contact details).</summary>
    public async Task<EventGroupDto> PublicGroupAsync(string code)
    {
        var id = await GroupCodes.ReadAsync(db, code) ?? throw new AppException("Ticket not found.", 404);
        var root = await db.Bookings.Include(b => b.Inventory).FirstOrDefaultAsync(b => b.Id == id) ?? throw new AppException("Ticket not found.", 404);
        if (Events.Parse(root.Inventory.EventJson) is not { } ev) throw new AppException("Ticket not found.", 404);
        var list = await db.EventTickets.AsNoTracking().Where(t => t.BookingId == root.Id).OrderBy(t => t.Number).ToListAsync();
        if (list.Count == 0) throw new AppException("Ticket not found.", 404);
        return await GroupAsync(root, ev, list);
    }

    /// <summary>
    /// Gate check-in by the organiser: admits a valid ticket once. A group code (13 Dec 2026) admits nobody by itself: it answers Choose with the
    /// booking's tickets, and the gate sends back the tickets of the people who are here (Admit); the rest stay valid for later. A single ticket
    /// is admitted as before, and the answer lists the booking's other unused tickets so the gate can admit them too (Admit with that code).
    /// </summary>
    public async Task<CheckInResultDto> CheckInAsync(int userId, string code, int? inventoryId, List<string>? admit = null)
    {
        var raw = (code ?? "").Trim();
        if (raw.Contains('/')) raw = raw[(raw.LastIndexOf('/') + 1)..]; // a scanned ticket link
        raw = raw.ToUpperInvariant();
        Booking root; List<EventTicket> all; EventTicket? scanned = null;
        if (GroupCodes.Looks(raw))
        {
            var bid = await GroupCodes.ReadAsync(db, raw);
            if (bid == null) return new(false, "Not a valid ticket.", null);
            root = await db.Bookings.Include(b => b.Inventory).FirstAsync(b => b.Id == bid);
            all = await db.EventTickets.Where(t => t.BookingId == root.Id).OrderBy(t => t.Number).ToListAsync();
            if (all.Count == 0) return new(false, "Not a valid ticket.", null);
        }
        else
        {
            scanned = await db.EventTickets.FirstOrDefaultAsync(x => x.Code == raw);
            if (scanned == null) return new(false, "Not a valid ticket.", null);
            root = await db.Bookings.Include(b => b.Inventory).FirstAsync(b => b.Id == scanned.BookingId);
            all = await db.EventTickets.Where(t => t.BookingId == root.Id).OrderBy(t => t.Number).ToListAsync();
        }
        if (root.Inventory.SellerId != userId) throw new AppException("This ticket is for another organiser's event.", 403);
        var ev = Events.Parse(root.Inventory.EventJson)!;
        var group = all.Count > 1 ? await GroupAsync(root, ev, all) : null;
        var one = scanned == null ? null : Dto(scanned, root, ev);
        if (inventoryId != null && root.InventoryId != inventoryId) return new(false, $"Wrong event: this ticket is for {root.Inventory.Title}.", one, group);
        if (root.Status != BookingStatus.Confirmed) return new(false, "Booking cancelled: do not admit.", one, group);
        var show = ev.Shows.FirstOrDefault(s => s.Id == root.TimeSlot);
        var otherDay = show != null && show.Start.Date != DateTime.UtcNow.Date && show.Start.Date != DateTime.Now.Date
            ? $" Note: this booking is for the show on {show.Start:ddd dd MMM yyyy, HH:mm}." : "";
        string Kid(EventTicket t) => t.Child ? $" · CHILD{(ev.ChildAge is { } a ? $" (under {a})" : "")}" : "";

        // Admit chosen tickets of this booking (a group scan, or "admit the others" after a single scan).
        if (admit is { Count: > 0 })
        {
            var want = admit.Select(x => x.Trim().ToUpperInvariant()).ToHashSet();
            var pick = all.Where(t => want.Contains(t.Code)).ToList();
            if (pick.Count != want.Count) return new(false, "Some of those tickets are not on this booking.", one, group);
            var fresh = pick.Where(t => t.CheckedInAt == null).ToList();
            if (fresh.Count == 0) return new(false, "Those tickets are already used.", one, group);
            foreach (var t in fresh) { t.CheckedInAt = DateTime.UtcNow; t.CheckedInById = userId; }
            await db.SaveChangesAsync();
            var g2 = await GroupAsync(root, ev, all);
            var kids = fresh.Count(t => t.Child);
            var left = g2.Total - g2.Used;
            return new(true, $"Admitted {fresh.Count} of {g2.Total}{(kids > 0 ? $" ({kids} child{(kids > 1 ? "ren" : "")})" : "")}.{(left > 0 ? $" {left} still to come: their tickets stay valid." : " Everyone on this booking is in.")}{otherDay}",
                null, g2, false, fresh.Count);
        }

        if (scanned == null)
        {
            var used = all.Count(t => t.CheckedInAt != null);
            if (used == all.Count) return new(false, $"All {all.Count} tickets on this booking are already used.", null, group);
            var kidsLeft = all.Count(t => t.CheckedInAt == null && t.Child);
            return new(false, $"Group ticket: {all.Count - used} of {all.Count} still to come{(kidsLeft > 0 ? $" ({kidsLeft} child{(kidsLeft > 1 ? "ren" : "")})" : "")}. Tick who is here.", null, group, true);
        }

        if (scanned.CheckedInAt != null)
            return new(false, $"Already used at {await AgencyTime.FormatForAsync(db, userId, scanned.CheckedInAt!.Value, "HH:mm 'on' dd MMM")}.", one, group);
        scanned.CheckedInAt = DateTime.UtcNow; scanned.CheckedInById = userId;
        await db.SaveChangesAsync();
        var g = all.Count > 1 ? await GroupAsync(root, ev, all) : null;
        var rest = g == null ? 0 : g.Total - g.Used;
        return new(true, $"Admitted{Kid(scanned)}.{(rest > 0 ? $" {rest} more ticket{(rest > 1 ? "s" : "")} on this booking not used yet." : "")}{otherDay}", Dto(scanned, root, ev), g, false, 1);
    }

    /// <summary>Organiser's check-in counts per show and the latest scans. Issues the tickets of confirmed bookings not yet issued.</summary>
    public async Task<EventCheckInSummaryDto> SummaryAsync(int userId, int inventoryId)
    {
        var inv = await db.Inventories.AsNoTracking().FirstOrDefaultAsync(i => i.Id == inventoryId && i.SellerId == userId) ?? throw new AppException("Not found", 404);
        var ev = Events.Parse(inv.EventJson) ?? throw new AppException("This listing has no seating.", 404);
        var confirmed = await db.Bookings.Include(b => b.Inventory).Where(b => b.InventoryId == inventoryId && b.Status == BookingStatus.Confirmed && b.Tickets != null).ToListAsync();
        foreach (var b in confirmed) await EnsureAsync(b);
        var tickets = await db.EventTickets.AsNoTracking().Where(t => t.InventoryId == inventoryId).ToListAsync();
        var live = confirmed.Select(b => b.Id).ToHashSet();
        bool On(EventTicket t, string show) => t.ShowId == show && live.Contains(t.BookingId);
        var shows = ev.Shows.Select(s => new EventCheckInShowDto(s.Id, s.Start, tickets.Count(t => On(t, s.Id)), tickets.Count(t => On(t, s.Id) && t.CheckedInAt != null),
            tickets.Count(t => On(t, s.Id) && t.Child), tickets.Count(t => On(t, s.Id) && t.Child && t.CheckedInAt != null))).ToList();
        var byId = confirmed.ToDictionary(b => b.Id);
        var recent = tickets.Where(t => t.CheckedInAt != null && byId.ContainsKey(t.BookingId)).OrderByDescending(t => t.CheckedInAt).Take(15).Select(t => Dto(t, byId[t.BookingId], ev)).ToList();
        return new EventCheckInSummaryDto(inv.Id, inv.Title, shows, recent);
    }

    public async Task<EventSettingsDto> SettingsAsync()
    {
        var s = await Events.SettingsAsync(db);
        bool On(string k) => s.GetValueOrDefault(k) != "false";
        return new EventSettingsDto(On(Events.MarketplaceKey), On(Events.PortalB2CKey), On(Events.PortalB2BKey), On(Events.ApiKey));
    }

    public async Task SaveSettingsAsync(EventSettingsDto d)
    {
        foreach (var (k, v) in new[] { (Events.MarketplaceKey, d.Marketplace), (Events.PortalB2CKey, d.PortalB2C), (Events.PortalB2BKey, d.PortalB2B), (Events.ApiKey, d.Api) })
        {
            var row = await db.SiteSettings.FirstOrDefaultAsync(x => x.Key == k);
            if (row == null) db.SiteSettings.Add(new SiteSetting { Key = k, Value = v ? "true" : "false" });
            else row.Value = v ? "true" : "false";
        }
        await db.SaveChangesAsync();
    }

    /// <summary>Unpaid online portal orders for events release their seats after the event's hold time.</summary>
    public async Task<int> ExpireUnpaidPortalOrdersAsync(ChannelService channels)
    {
        var now = DateTime.UtcNow;
        var open = await db.ChannelOrders.Include(o => o.Inventory).Include(o => o.Booking)
            .Where(o => o.Payment == OrderPayment.Online && !o.Paid && o.CancelledAt == null && o.Inventory.Category == InventoryCategory.Event && o.CreatedAt < now.AddMinutes(-5))
            .Take(50).ToListAsync();
        var n = 0;
        foreach (var o in open)
        {
            var hold = Events.Parse(o.Inventory.EventJson)?.HoldMinutes ?? 10;
            if (o.CreatedAt > now.AddMinutes(-hold)) continue;
            try { await channels.OwnerCancelAsync(o, "Not paid in time"); n++; } catch (AppException) { }
        }
        return n;
    }
}
