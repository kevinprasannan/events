using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

public record ManualBookingRequest(InventoryCategory Category, string Title, string SupplierName, string? SupplierContact, string? Reference, DateTime? TravelDate,
    decimal Amount, string Currency, string? PaidVia, string? CustomerName, string? Travellers, string? Notes);
public record ManualBookingDto(int Id, string OurReference, int? ReplacesBookingId, string? ReplacesReference, string Category, string Title, string SupplierName,
    string? SupplierContact, string? Reference, DateTime? TravelDate, decimal Amount, string Currency, string? PaidVia, string? CustomerName, string? Travellers,
    string? Notes, DateTime CreatedAt);
public record OfflineCompleteRequest(string? Reference, decimal? Amount, string? PaymentMode, string? Note);

/// <summary>
/// Deals that happen outside the platform (owner decision):
/// - the buyer's request is stuck (supplier silent): the buyer books elsewhere (another supplier or their own direct account) and records it here;
///   the stuck request is withdrawn and, when the supplier never answered in time, it counts as a "booked elsewhere" breach;
/// - the same supplier and buyer finish the deal offline (phone, bank transfer, direct account): either side marks the request "completed offline"
///   with the reference and amount; it is confirmed (no escalation or expiry), counts as a sale, and the platform fee applies (admin switch).
/// </summary>
public class OfflineDealService(AppDbContext db, MarketService market, NotificationService notify, EscalationService esc, TrustService trust)
{
    public static readonly string[] PaidVia = ["Bank transfer", "UPI", "Card", "Cash", "Credit with supplier", "Other"];

    private static string? C(string? s, int max) => string.IsNullOrWhiteSpace(s) ? null : s.Trim().Length > max ? s.Trim()[..max] : s.Trim();

    public static ManualBookingDto ToDto(ManualBooking m, string? replaces) => new(m.Id, m.OurReference, m.ReplacesBookingId, replaces, m.Category.ToString(), m.Title,
        m.SupplierName, m.SupplierContact, m.Reference, m.TravelDate, m.Amount, m.Currency, m.PaidVia, m.CustomerName, m.Travellers, m.Notes, m.CreatedAt);

    public async Task<List<ManualBookingDto>> ListAsync(int buyerId)
    {
        var rows = await db.ManualBookings.AsNoTracking().Where(m => m.BuyerId == buyerId).OrderByDescending(m => m.Id).Take(500).ToListAsync();
        var refs = await db.Bookings.AsNoTracking().Where(b => rows.Select(r => r.ReplacesBookingId).Contains(b.Id)).ToDictionaryAsync(b => b.Id, b => b.Reference);
        return rows.Select(m => ToDto(m, m.ReplacesBookingId is int id ? refs.GetValueOrDefault(id) : null)).ToList();
    }

    private static ManualBooking Build(int buyerId, ManualBookingRequest r, int? replaces)
    {
        if (string.IsNullOrWhiteSpace(r.Title)) throw new AppException("Enter what was booked.");
        if (string.IsNullOrWhiteSpace(r.SupplierName)) throw new AppException("Enter who you booked with.");
        if (r.Amount < 0 || r.Amount > 100_000_000) throw new AppException("Check the amount.");
        var cur = (r.Currency ?? "").Trim().ToUpperInvariant();
        if (cur.Length != 3 || !cur.All(char.IsLetter)) throw new AppException("Choose the currency.");
        return new ManualBooking
        {
            BuyerId = buyerId, ReplacesBookingId = replaces, OurReference = $"MAN{DateTime.UtcNow:yyMMdd}{Crypto.RandomCode(5)}",
            Category = Enum.IsDefined(r.Category) ? r.Category : InventoryCategory.Holidays, Title = C(r.Title, 200)!, SupplierName = C(r.SupplierName, 200)!,
            SupplierContact = C(r.SupplierContact, 200), Reference = C(r.Reference, 100), TravelDate = r.TravelDate?.Date, Amount = Math.Round(r.Amount, 2), Currency = cur,
            PaidVia = PaidVia.Contains(r.PaidVia) ? r.PaidVia : r.PaidVia == null ? null : "Other",
            CustomerName = C(r.CustomerName, 200), Travellers = C(r.Travellers, 2000), Notes = C(r.Notes, 2000),
        };
    }

    /// <summary>A booking the agent made outside the platform (for their own records: trips, travellers, amounts).</summary>
    public async Task<ManualBooking> AddAsync(int buyerId, ManualBookingRequest r)
    {
        var m = Build(buyerId, r, null);
        db.ManualBookings.Add(m);
        await db.SaveChangesAsync();
        return m;
    }

    public async Task DeleteAsync(int buyerId, int id)
    {
        var m = await db.ManualBookings.FirstOrDefaultAsync(x => x.Id == id && x.BuyerId == buyerId) ?? throw new AppException("Not found", 404);
        db.ManualBookings.Remove(m);
        await db.SaveChangesAsync();
    }

    /// <summary>
    /// The buyer's request is stuck: they booked elsewhere. The request is withdrawn (stock and credit released) and the booking made outside is recorded.
    /// If the supplier never answered in time (no acknowledgement within the escalation window), it is a "booked elsewhere" breach.
    /// </summary>
    public async Task<ManualBooking> BookedElsewhereAsync(Booking b, int buyerId, ManualBookingRequest r)
    {
        if (b.BuyerId != buyerId) throw new AppException("Not found", 404);
        if (b.Status != BookingStatus.Pending || b.Source != BookingSource.Network) throw new AppException("Only a pending request to another agency can be replaced.");
        var m = Build(buyerId, r with { Category = b.Inventory.Category }, b.Id);
        var s = await esc.GetSettingsAsync();
        var silent = b.RespondedAt == null && b.AcknowledgedAt == null && b.CounterAt == null && (b.EscalatedAt != null || b.CreatedAt < DateTime.UtcNow.AddMinutes(-s.AckMinutes));
        b.Status = BookingStatus.Cancelled;
        b.CancelledAt = DateTime.UtcNow;
        b.CancelReason = silent ? $"Buyer booked elsewhere: no answer from the supplier in {(int)(DateTime.UtcNow - b.CreatedAt).TotalMinutes} min." : "Buyer booked elsewhere.";
        await market.ReleaseAsync(b, $"Booking {b.Reference} withdrawn (booked elsewhere)");
        await market.PropagateCancelUpAsync(b, b.CancelReason);
        db.ManualBookings.Add(m);
        if (silent)
        {
            b.SlaDelayed = true;
            EscalationService.AddBreach(db, b.SellerId, BreachKind.BookedElsewhere, $"{b.Reference}: buyer booked elsewhere after {(int)(DateTime.UtcNow - b.CreatedAt).TotalMinutes} min without an answer.", b.Id);
        }
        await notify.NotifyAsync(b.SellerId, "booking.lost", "Booking lost: buyer booked elsewhere",
            $"{b.Buyer.AgencyName} withdrew {b.Reference} ({b.Inventory.Title}) and booked elsewhere{(silent ? " because the request wasn't answered in time. This is recorded as a service breach" : "")}.",
            "/app/sales", whatsapp: silent);
        if (silent && PlatformRole.HandlesServiceIssues) await notify.NotifyAdminsAsync("booking.lost", "Booking lost to a silent supplier", $"{b.Reference}: {b.Seller.AgencyName} didn't answer; {b.Buyer.AgencyName} booked elsewhere.", "/admin/escalation");
        await db.SaveChangesAsync();
        if (silent) await trust.RecomputeSellerAsync(b.SellerId);
        return m;
    }

    /// <summary>
    /// Buyer or supplier: the deal was finished outside the platform (phone, direct account, bank transfer). The request is confirmed
    /// with the reference and amount; a directly paid booking is marked paid offline. The other side is told and can raise a complaint.
    /// </summary>
    public async Task CompleteOfflineAsync(Booking b, int me, OfflineCompleteRequest r)
    {
        var isSeller = b.SellerId == me;
        if (!isSeller && b.BuyerId != me) throw new AppException("Not found", 404);
        if (b.Status != BookingStatus.Pending || b.Source != BookingSource.Network) throw new AppException("Only a pending request between two agencies can be completed offline.");
        if (b.UpstreamBookingId != null && await db.Bookings.Where(x => x.Id == b.UpstreamBookingId).Select(x => x.Status).FirstAsync() != BookingStatus.Confirmed)
            throw new AppException("This is a resale: the original supplier must confirm first.");
        if (string.IsNullOrWhiteSpace(r.Reference)) throw new AppException("Enter the reference (PNR, voucher or invoice number).");
        if (r.Amount is < 0 or > 100_000_000) throw new AppException("Check the amount.");
        var now = DateTime.UtcNow;
        b.Status = BookingStatus.Confirmed;
        b.ConfirmedAt = now;
        b.RespondedAt ??= now; // the supplier answered, offline
        b.OfflineCompletedAt = now;
        b.OfflineCompletedBy = isSeller ? "Seller" : "Buyer";
        b.OfflineAmount = r.Amount is > 0 ? Math.Round(r.Amount.Value, 2) : null;
        b.OfflineNote = C(r.Note, 1000);
        b.SupplierReference ??= C(r.Reference, 100);
        if (b.PaymentMethod == BookingPaymentMethod.Direct && b.PaymentStatus != BookingPaymentStatus.Paid)
        {
            b.PaymentStatus = BookingPaymentStatus.Paid;
            b.PaidAmount = b.TotalAmount;
            b.PaidVia = PaymentMode.Offline;
            b.PaidAt = now;
            b.PaymentReference = C($"{r.PaymentMode ?? "Offline"}: {r.Reference}", 200);
        }
        await market.AssignInvoiceAsync(b);
        await market.PropagateConfirmedAsync(b);
        var amount = b.OfflineAmount is { } a ? $" ({b.Currency} {a:N0})" : "";
        if (isSeller)
            await notify.NotifyAsync(b.BuyerId, "booking.offline", "Booking completed offline",
                $"{b.Seller.AgencyName} marked {b.Reference} ({b.Inventory.Title}) as completed offline{amount}, ref {b.SupplierReference}. Not right? Raise a complaint on the booking.", "/app/trips");
        else
            await notify.NotifyAsync(b.SellerId, "booking.offline", "Buyer marked a request completed offline",
                $"{b.Buyer.AgencyName} marked {b.Reference} ({b.Inventory.Title}) as completed with you offline{amount}, ref {b.SupplierReference}. It now counts as a confirmed sale. Not right? Contact {Brand.Name} support.", "/app/sales", sms: true);
        await db.SaveChangesAsync();
    }
}
