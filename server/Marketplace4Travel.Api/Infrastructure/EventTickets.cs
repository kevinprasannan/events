using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>One e-ticket. Status: Valid, Used, Cancelled.</summary>
public record EventTicketDto(string Code, int Number, string Seat, string SeatLabel, string Section, string Event, DateTime Show, string? GatesOpen,
    string Venue, string? Address, string? City, string Reference, string? Holder, string Status, DateTime? CheckedInAt, string? Banner);
/// <summary>Result of a gate scan. Ok = admit.</summary>
public record CheckInResultDto(bool Ok, string Message, EventTicketDto? Ticket);
public record EventCheckInShowDto(string ShowId, DateTime Start, int Tickets, int CheckedIn);
public record EventCheckInSummaryDto(int InventoryId, string Title, List<EventCheckInShowDto> Shows, List<EventTicketDto> Recent);
public record EventSettingsDto(bool Marketplace, bool PortalB2C, bool PortalB2B, bool Api);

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
        foreach (var seat in Places(root.Tickets))
        {
            string code;
            do code = Crypto.RandomCode(12); while (await db.EventTickets.AnyAsync(t => t.Code == code));
            existing.Add(new EventTicket { BookingId = root.Id, InventoryId = root.InventoryId, ShowId = root.TimeSlot, Seat = seat, Number = ++k, Code = code });
        }
        db.EventTickets.AddRange(existing);
        await db.SaveChangesAsync();
        return existing;
    }

    private static EventTicketDto Dto(EventTicket t, Booking root, EventInfo ev)
    {
        var show = ev.Shows.FirstOrDefault(s => s.Id == t.ShowId);
        var secId = t.Seat.Split('-')[0];
        var sec = ev.Sections.FirstOrDefault(s => s.Id == secId);
        var people = Json.Deserialize<List<TravellerDto>>(root.TravellersJson) ?? [];
        var holder = t.Number - 1 < people.Count && !string.IsNullOrWhiteSpace(people[t.Number - 1].Name) ? people[t.Number - 1].Name : root.CustomerName;
        var status = root.Status != BookingStatus.Confirmed ? "Cancelled" : t.CheckedInAt != null ? "Used" : "Valid";
        return new EventTicketDto(t.Code, t.Number, t.Seat, sec?.Kind == "Standing" ? $"{sec.Name} (standing)" : Events.SeatLabel(ev, t.Seat), sec?.Name ?? secId,
            root.Inventory.Title, show?.Start ?? root.TravelDate ?? DateTime.MinValue, show?.GatesOpen, ev.VenueName, ev.VenueAddress, ev.City, root.Reference, holder, status, t.CheckedInAt, ev.Banner);
    }

    /// <summary>The tickets of any booking in the chain (empty until the organiser's booking is confirmed).</summary>
    public async Task<List<EventTicketDto>> ForBookingAsync(int bookingId)
    {
        var root = await RootAsync(bookingId);
        if (Events.Parse(root.Inventory.EventJson) is not { } ev) return [];
        var list = await EnsureAsync(root);
        return list.Select(t => Dto(t, root, ev)).ToList();
    }

    /// <summary>Public ticket page: the ticket and whether it is valid (no contact details).</summary>
    public async Task<EventTicketDto> PublicAsync(string code)
    {
        var t = await db.EventTickets.AsNoTracking().FirstOrDefaultAsync(x => x.Code == code.Trim().ToUpperInvariant()) ?? throw new AppException("Ticket not found.", 404);
        var root = await db.Bookings.AsNoTracking().Include(b => b.Inventory).FirstAsync(b => b.Id == t.BookingId);
        return Dto(t, root, Events.Parse(root.Inventory.EventJson)!);
    }

    /// <summary>Gate check-in by the organiser: admits a valid ticket once.</summary>
    public async Task<CheckInResultDto> CheckInAsync(int userId, string code, int? inventoryId)
    {
        var raw = (code ?? "").Trim();
        if (raw.Contains('/')) raw = raw[(raw.LastIndexOf('/') + 1)..]; // a scanned ticket link
        var t = await db.EventTickets.FirstOrDefaultAsync(x => x.Code == raw.ToUpperInvariant());
        if (t == null) return new(false, "Not a valid ticket.", null);
        var root = await db.Bookings.Include(b => b.Inventory).FirstAsync(b => b.Id == t.BookingId);
        if (root.Inventory.SellerId != userId) throw new AppException("This ticket is for another organiser's event.", 403);
        var ev = Events.Parse(root.Inventory.EventJson)!;
        if (inventoryId != null && root.InventoryId != inventoryId) return new(false, $"Wrong event: this ticket is for {root.Inventory.Title}.", Dto(t, root, ev));
        if (root.Status != BookingStatus.Confirmed) return new(false, "Booking cancelled: do not admit.", Dto(t, root, ev));
        if (t.CheckedInAt != null) return new(false, $"Already used at {await AgencyTime.FormatForAsync(db, userId, t.CheckedInAt!.Value, "HH:mm 'on' dd MMM")}.", Dto(t, root, ev));
        var show = ev.Shows.FirstOrDefault(s => s.Id == t.ShowId);
        if (show != null && show.Start.Date != DateTime.UtcNow.Date && show.Start.Date != DateTime.Now.Date)
        {
            // Allowed (organisers may scan early or late), but say which show it is for.
            t.CheckedInAt = DateTime.UtcNow; t.CheckedInById = userId;
            await db.SaveChangesAsync();
            return new(true, $"Admitted. Note: this ticket is for the show on {show.Start:ddd dd MMM yyyy, HH:mm}.", Dto(t, root, ev));
        }
        t.CheckedInAt = DateTime.UtcNow; t.CheckedInById = userId;
        await db.SaveChangesAsync();
        return new(true, "Admitted.", Dto(t, root, ev));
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
        var shows = ev.Shows.Select(s => new EventCheckInShowDto(s.Id, s.Start, tickets.Count(t => t.ShowId == s.Id && live.Contains(t.BookingId)), tickets.Count(t => t.ShowId == s.Id && t.CheckedInAt != null && live.Contains(t.BookingId)))).ToList();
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
