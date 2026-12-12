using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;

namespace Marketplace4Travel.Api.Infrastructure;

public record BookingChangeRequest(BookingChangeKind Kind, string? OldValue, string? NewValue, string? Note, bool ActionRequired = true);
/// <summary>A change for every booking on a listing (e.g. the airline moved a series flight). TravelDate = only bookings for that date.</summary>
public record ListingChangeRequest(BookingChangeKind Kind, string? OldValue, string? NewValue, string? Note, bool ActionRequired, DateTime? TravelDate);
public record BookingChangeResponse(bool Accept, string? Choice, string? Note);
public record BookingChangeDto(int Id, int BookingId, string BookingReference, string Title, string Kind, string? OldValue, string? NewValue, string? Note,
    bool ActionRequired, string Status, DateTime? RespondBy, string? Choice, string? ResponseNote, DateTime? RespondedAt, string PostedBy, DateTime CreatedAt,
    bool FromSupplier, bool CanRespond, bool CustomerNotified, string? Buyer, string? Seller, DateTime? TravelDate);
public record ChangeSettingsDto(bool Enabled, int RespondHours, bool AgentSms, bool AgentWhatsApp, bool CustomerSms, bool CustomerWhatsApp, bool CustomerEmail, bool AlertOnCancel);

/// <summary>
/// After booking: schedule / terminal / flight number / date changes and supplier cancellations (owner decision).
/// - The seller posts a change on a booking, or once on a listing for all its bookings.
/// - It travels down the resale chain: every agency in it gets the change on its own booking (in-app, email, SMS, WhatsApp),
///   and every end customer with contact details gets it by SMS / WhatsApp / email (admin chooses the channels).
/// - The buyer accepts, or rejects asking for a refund or an alternative; the sellers up the chain are told.
///   No answer by the deadline: a reminder at half time, then "no answer" (seller and admin alerted).
/// - A supplier cancellation of a confirmed booking also alerts the end customers.
/// </summary>
public class BookingChangeService(AppDbContext db, NotificationService notify, MessageQueue queue, IMemoryCache cache)
{
    private const string Key = "changes.settings";
    public static ChangeSettingsDto Defaults => new(true, 24, true, true, true, true, true, true);
    public static readonly string[] Choices = ["Refund", "Alternative"];

    public static string KindLabel(BookingChangeKind k) => k switch
    {
        BookingChangeKind.Schedule => "Show time change", BookingChangeKind.Terminal => "Gate / entry change", BookingChangeKind.FlightNumber => "Line-up change",
        BookingChangeKind.Date => "Date change", BookingChangeKind.Cancellation => "Cancelled by the airline / supplier", BookingChangeKind.Hotel => "Venue change", _ => "Change",
    };

    public async Task<ChangeSettingsDto> GetSettingsAsync() =>
        (await cache.GetOrCreateAsync(Key, async e =>
        {
            e.AbsoluteExpirationRelativeToNow = TimeSpan.FromSeconds(30);
            var v = await db.SiteSettings.AsNoTracking().Where(s => s.Key == Key).Select(s => s.Value).FirstOrDefaultAsync();
            return (v == null ? null : Json.Deserialize<ChangeSettingsDto>(v)) ?? Defaults;
        }))!;

    public async Task<ChangeSettingsDto> SaveSettingsAsync(ChangeSettingsDto s)
    {
        if (s.RespondHours is < 1 or > 240) throw new AppException("The answer time must be 1 to 240 hours.");
        var row = await db.SiteSettings.FirstOrDefaultAsync(x => x.Key == Key);
        if (row == null) db.SiteSettings.Add(new SiteSetting { Key = Key, Value = Json.Serialize(s) }); else row.Value = Json.Serialize(s);
        await db.SaveChangesAsync();
        cache.Remove(Key);
        return await GetSettingsAsync();
    }

    private static string? C(string? s, int max) => string.IsNullOrWhiteSpace(s) ? null : s.Trim().Length > max ? s.Trim()[..max] : s.Trim();

    private IQueryable<Booking> Full => db.Bookings.Include(b => b.Inventory).Include(b => b.Buyer).Include(b => b.Seller);

    /// <summary>The booking and every resale booking below it (each reseller's sale), top first.</summary>
    private async Task<List<Booking>> ChainDownAsync(Booking b)
    {
        var all = new List<Booking> { b };
        var level = new List<int> { b.Id };
        for (var depth = 0; depth < MarketService.MaxChainDepth && level.Count > 0; depth++)
        {
            var next = await Full.Where(x => x.UpstreamBookingId != null && level.Contains(x.UpstreamBookingId.Value)).ToListAsync();
            all.AddRange(next);
            level = next.Select(x => x.Id).ToList();
        }
        return all;
    }

    /// <summary>The sellers above a booking (for a resale: each reseller's supplier), nearest first.</summary>
    private async Task<List<Booking>> ChainUpAsync(Booking b)
    {
        var up = new List<Booking>();
        var cur = b;
        for (var depth = 0; depth < MarketService.MaxChainDepth && cur.UpstreamBookingId != null; depth++)
        {
            var u = await Full.FirstOrDefaultAsync(x => x.Id == cur.UpstreamBookingId);
            if (u == null) break;
            up.Add(u); cur = u;
        }
        return up;
    }

    /// <summary>End customers of a booking: its own contact and, for a portal / API order, the order's contact. Never the suppliers' names.</summary>
    private async Task<List<(string Channel, string To)>> CustomerContactsAsync(Booking b)
    {
        var list = new List<(string, string)>();
        var order = await db.ChannelOrders.AsNoTracking().Where(o => o.BookingId == b.Id).Select(o => new { o.CustomerEmail, o.CustomerPhone }).FirstOrDefaultAsync();
        foreach (var phone in new[] { b.CustomerPhone, order?.CustomerPhone }.Where(p => !string.IsNullOrWhiteSpace(p)).Select(p => p!.Trim()).Distinct())
            list.Add(("phone", phone));
        if (!string.IsNullOrWhiteSpace(order?.CustomerEmail)) list.Add(("email", order.CustomerEmail.Trim()));
        return list;
    }

    private async Task<bool> AlertCustomersAsync(Booking b, string title, string text, ChangeSettingsDto s)
    {
        var sent = false;
        foreach (var (channel, to) in await CustomerContactsAsync(b))
        {
            if (channel == "phone")
            {
                if (s.CustomerSms) { queue.Enqueue(new OutgoingMessage("sms", to, "", $"{title}. {text}")); sent = true; }
                if (s.CustomerWhatsApp) { queue.Enqueue(new OutgoingMessage("whatsapp", to, title, text)); sent = true; }
            }
            else if (s.CustomerEmail) { queue.Enqueue(new OutgoingMessage("email", to, title, $"Hello {b.CustomerName ?? ""},\n\n{text}\n\n{b.Buyer.AgencyName}", null, false, b.BuyerId)); sent = true; }
        }
        return sent;
    }

    private static string Describe(BookingChange c) =>
        $"{KindLabel(c.Kind)}{(c.OldValue != null || c.NewValue != null ? $": {c.OldValue ?? "?"} → {c.NewValue ?? "?"}" : "")}{(c.Note != null ? $". {c.Note}" : "")}";

    /// <summary>Seller posts a change on a booking. It is copied to every booking down the resale chain, and everyone is alerted.</summary>
    public async Task<int> PostAsync(Booking b, int sellerId, BookingChangeRequest r)
    {
        if (b.SellerId != sellerId) throw new AppException("Not found", 404);
        if (b.Status is not (BookingStatus.Confirmed or BookingStatus.Pending)) throw new AppException("Changes can be sent only on pending or confirmed bookings.");
        if (!Enum.IsDefined(r.Kind)) throw new AppException("Choose what changed.");
        if (r.Kind != BookingChangeKind.Cancellation && string.IsNullOrWhiteSpace(r.NewValue) && string.IsNullOrWhiteSpace(r.Note)) throw new AppException("Enter the new details or a note.");
        var s = await GetSettingsAsync();
        if (!s.Enabled) throw new AppException("Booking change alerts are switched off.");
        var group = Guid.NewGuid().ToString("N");
        var poster = await db.Users.AsNoTracking().Where(u => u.Id == sellerId).Select(u => u.AgencyName).FirstAsync();
        var respondBy = r.ActionRequired ? DateTime.UtcNow.AddHours(s.RespondHours) : (DateTime?)null;
        var count = 0;
        foreach (var x in await ChainDownAsync(b))
        {
            if (x.Status is BookingStatus.Cancelled or BookingStatus.Rejected) continue;
            var c = new BookingChange
            {
                BookingId = x.Id, GroupKey = group, Kind = r.Kind, OldValue = C(r.OldValue, 200), NewValue = C(r.NewValue, 200), Note = C(r.Note, 1000),
                ActionRequired = r.ActionRequired, Status = r.ActionRequired ? BookingChangeStatus.Pending : BookingChangeStatus.Info, RespondBy = respondBy,
                PostedById = sellerId, PostedBy = x.Id == b.Id ? poster : $"{poster} (via {x.Seller.AgencyName})",
            };
            db.BookingChanges.Add(c);
            var what = Describe(c);
            await notify.NotifyAsync(x.BuyerId, "booking.change", $"{KindLabel(r.Kind)}: {x.Reference}",
                $"{x.Inventory.Title}{(x.TravelDate != null ? $" on {x.TravelDate:dd MMM yyyy}" : "")}: {what}." +
                (r.ActionRequired ? $" Please accept, or reject and ask for a refund or an alternative, by {await AgencyTime.FormatForAsync(db, x.BuyerId, respondBy!.Value)}." : "") + " Your customer has been informed.",
                "/app/trips", sms: s.AgentSms, whatsapp: s.AgentWhatsApp);
            var cust = await AlertCustomersAsync(x, $"Update on your booking {x.Reference}",
                $"{x.Inventory.Title}{(x.TravelDate != null ? $" on {x.TravelDate:dd MMM yyyy}" : "")}: {what}. Your travel agent {x.Buyer.AgencyName} will contact you.", s);
            if (cust) c.CustomerNotifiedAt = DateTime.UtcNow;
            count++;
        }
        await db.SaveChangesAsync();
        return count;
    }

    /// <summary>One change for all live bookings on a listing (optionally only one travel date). Returns how many bookings were told.</summary>
    public async Task<int> PostForListingAsync(int inventoryId, int sellerId, ListingChangeRequest r)
    {
        var inv = await db.Inventories.AsNoTracking().FirstOrDefaultAsync(i => i.Id == inventoryId && i.SellerId == sellerId) ?? throw new AppException("Not found", 404);
        var today = DateTime.UtcNow.Date;
        var q = Full.Where(b => b.InventoryId == inv.Id && b.SellerId == sellerId && (b.Status == BookingStatus.Confirmed || b.Status == BookingStatus.Pending)
                                && (b.TravelDate == null || b.TravelDate >= today));
        if (r.TravelDate != null) q = q.Where(b => b.TravelDate != null && b.TravelDate.Value.Date == r.TravelDate.Value.Date);
        var bookings = await q.ToListAsync();
        if (bookings.Count == 0) throw new AppException(r.TravelDate != null ? "No live bookings on that date." : "This listing has no live bookings.");
        var total = 0;
        foreach (var b in bookings) total += await PostAsync(b, sellerId, new BookingChangeRequest(r.Kind, r.OldValue, r.NewValue, r.Note, r.ActionRequired));
        return total;
    }

    /// <summary>The buyer accepts, or rejects asking for a refund / an alternative. The sellers up the chain are told.</summary>
    public async Task RespondAsync(int changeId, int buyerId, BookingChangeResponse r)
    {
        var c = await db.BookingChanges.FirstOrDefaultAsync(x => x.Id == changeId) ?? throw new AppException("Not found", 404);
        var b = await Full.FirstOrDefaultAsync(x => x.Id == c.BookingId && x.BuyerId == buyerId) ?? throw new AppException("Not found", 404);
        if (c.Status is not (BookingChangeStatus.Pending or BookingChangeStatus.NoAnswer)) throw new AppException("This change has already been answered.");
        if (!r.Accept && !Choices.Contains(r.Choice)) throw new AppException("Choose a refund or an alternative.");
        c.Status = r.Accept ? BookingChangeStatus.Accepted : BookingChangeStatus.Rejected;
        c.Choice = r.Accept ? null : r.Choice;
        c.ResponseNote = C(r.Note, 1000);
        c.RespondedAt = DateTime.UtcNow;
        var answer = r.Accept ? "accepted" : $"rejected and asks for {(r.Choice == "Refund" ? "a refund" : "an alternative")}";
        var text = $"{b.Buyer.AgencyName} {answer} the {KindLabel(c.Kind).ToLowerInvariant()} on {b.Reference} ({b.Inventory.Title}).{(c.ResponseNote != null ? $" Note: {c.ResponseNote}" : "")}";
        await notify.NotifyAsync(b.SellerId, "booking.change.answer", $"Change {(r.Accept ? "accepted" : "rejected")}: {b.Reference}", text, "/app/sales", sms: !r.Accept);
        foreach (var u in await ChainUpAsync(b))
            await notify.NotifyAsync(u.SellerId, "booking.change.answer", $"Change {(r.Accept ? "accepted" : "rejected")} down the chain: {u.Reference}",
                $"The end buyer of your resold booking {u.Reference} {answer}.", "/app/sales", sms: !r.Accept);
        await db.SaveChangesAsync();
    }

    public async Task<List<BookingChangeDto>> ForBookingAsync(int bookingId, int userId, bool isAdmin)
    {
        var b = await db.Bookings.AsNoTracking().FirstOrDefaultAsync(x => x.Id == bookingId && (isAdmin || x.BuyerId == userId || x.SellerId == userId)) ?? throw new AppException("Not found", 404);
        return await ListAsync(db.BookingChanges.AsNoTracking().Where(c => c.BookingId == b.Id), userId);
    }

    /// <summary>Changes waiting for this buyer's answer.</summary>
    public Task<List<BookingChangeDto>> PendingForBuyerAsync(int buyerId) =>
        ListAsync(db.BookingChanges.AsNoTracking().Where(c => (c.Status == BookingChangeStatus.Pending || c.Status == BookingChangeStatus.NoAnswer)
                                                              && db.Bookings.Any(b => b.Id == c.BookingId && b.BuyerId == buyerId)), buyerId);

    public Task<List<BookingChangeDto>> AdminListAsync(string? status)
    {
        var q = db.BookingChanges.AsNoTracking().AsQueryable();
        if (Enum.TryParse<BookingChangeStatus>(status, out var st)) q = q.Where(c => c.Status == st);
        return ListAsync(q, null);
    }

    private async Task<List<BookingChangeDto>> ListAsync(IQueryable<BookingChange> q, int? viewer)
    {
        var rows = await q.OrderByDescending(c => c.Id).Take(300).ToListAsync();
        var ids = rows.Select(r => r.BookingId).Distinct().ToList();
        var bookings = await db.Bookings.AsNoTracking().Include(b => b.Inventory).Include(b => b.Buyer).Include(b => b.Seller).Where(b => ids.Contains(b.Id)).ToDictionaryAsync(b => b.Id);
        return rows.Where(c => bookings.ContainsKey(c.BookingId)).Select(c =>
        {
            var b = bookings[c.BookingId];
            var canRespond = viewer != null && b.BuyerId == viewer && c.Status is BookingChangeStatus.Pending or BookingChangeStatus.NoAnswer;
            return new BookingChangeDto(c.Id, b.Id, b.Reference, b.Inventory.Title, c.Kind.ToString(), c.OldValue, c.NewValue, c.Note, c.ActionRequired, c.Status.ToString(),
                c.RespondBy, c.Choice, c.ResponseNote, c.RespondedAt, c.PostedBy, c.CreatedAt, viewer == null || b.BuyerId == viewer, canRespond, c.CustomerNotifiedAt != null,
                b.Buyer.AgencyName, b.Seller.AgencyName, b.TravelDate);
        }).ToList();
    }

    /// <summary>Any update for the end customers of a booking and the resale bookings below it (channels as admin set them).</summary>
    public async Task NotifyCustomersAsync(Booking b, string title, string text)
    {
        var s = await GetSettingsAsync();
        foreach (var x in await ChainDownAsync(b)) await AlertCustomersAsync(x, title, text, s);
    }

    /// <summary>Supplier cancelled a confirmed booking: the end customers down the chain hear it too.</summary>
    public async Task CustomerCancelAlertAsync(Booking b, string? reason)
    {
        var s = await GetSettingsAsync();
        if (!s.Enabled || !s.AlertOnCancel) return;
        foreach (var x in await ChainDownAsync(b))
            await AlertCustomersAsync(x, $"Booking {x.Reference} cancelled",
                $"{x.Inventory.Title}{(x.TravelDate != null ? $" on {x.TravelDate:dd MMM yyyy}" : "")} has been cancelled by the supplier{(reason != null ? $" ({reason})" : "")}. Your travel agent {x.Buyer.AgencyName} will contact you about a refund or an alternative.", s);
    }

    /// <summary>Reminder at half time; at the deadline "no answer" (seller and admin alerted). Runs with the escalation job.</summary>
    public async Task<int> RunAsync(CancellationToken ct = default)
    {
        var s = await GetSettingsAsync();
        if (!s.Enabled) return 0;
        var now = DateTime.UtcNow;
        var open = await db.BookingChanges.Where(c => c.Status == BookingChangeStatus.Pending && c.RespondBy != null).Take(500).ToListAsync(ct);
        var done = 0;
        foreach (var c in open)
        {
            var b = await Full.FirstOrDefaultAsync(x => x.Id == c.BookingId, ct);
            if (b == null) continue;
            if (c.RespondBy <= now)
            {
                c.Status = BookingChangeStatus.NoAnswer;
                await notify.NotifyAsync(b.SellerId, "booking.change.noanswer", $"No answer to the change on {b.Reference}",
                    $"{b.Buyer.AgencyName} has not answered the {KindLabel(c.Kind).ToLowerInvariant()} on {b.Reference}. Call them before the event.", "/app/sales", sms: true);
                if (PlatformRole.HandlesServiceIssues) await notify.NotifyAdminsAsync("booking.change.noanswer", "Booking change not answered", $"{b.Reference}: {b.Buyer.AgencyName} hasn't answered: {Describe(c)}.", "/admin/escalation");
                done++;
            }
            else if (c.ReminderAt == null && c.CreatedAt.AddTicks((c.RespondBy.Value - c.CreatedAt).Ticks / 2) <= now)
            {
                c.ReminderAt = now;
                await notify.NotifyAsync(b.BuyerId, "booking.change.reminder", $"Reminder: answer the change on {b.Reference}",
                    $"{b.Inventory.Title}: {Describe(c)}. Please accept or reject by {(c.RespondBy is { } rb ? await AgencyTime.FormatForAsync(db, b.BuyerId, rb) : "soon")}.", "/app/trips", sms: s.AgentSms, whatsapp: s.AgentWhatsApp);
                done++;
            }
        }
        if (done > 0) await db.SaveChangesAsync(ct);
        return done;
    }
}
