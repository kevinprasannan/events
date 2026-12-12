using System.Text.Json;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>One step on a booking's timeline. Side: "me" (the viewer's agency), "other" (the other agency), "system" (automatic) or "mp4".
/// Tone: done / info / warn / bad.</summary>
public record TimelineEventDto(DateTime At, string Kind, string Title, string? Detail, string Who, string Side, string Tone);
/// <summary>What the booking is waiting for now, whose turn it is and by when (the SLA time when there is one).</summary>
public record TimelineNextDto(string Title, string? Detail, string Who, string Side, DateTime? DueBy, bool Late);
public record BookingTimelineDto(string Mode, List<TimelineEventDto> Events, List<TimelineNextDto> Next, int? AnsweredMinutes, int? TicketMinutes);

/// <summary>
/// Booking timeline (owner, 2 Dec 2026: "all offline booking can we show some timeline?"): every step of a booking between agencies with its time
/// and who did it, read from what is already kept: the audit log of the booking (every field change, so each counter offer, payment link,
/// cancellation request …), the booking's own dates (for steps the log doesn't have), manual payments (both checks) and changes after booking;
/// plus what it waits for now with the SLA time. Nothing stored. The other agency's staff names are never shown; the viewer's own are.
/// </summary>
public class BookingTimelineService(AppDbContext db, EscalationService escalation, TrustService trust, TripCheckService tripChecks)
{
    private static readonly HashSet<string> Ignore = ["BuyerFxAt", "BuyerFxCurrency", "BuyerFxRate", "ResponseReminderAt", "ReviewRequestedAt", "ReviewRemindedAt", "InvoiceNumber", "InvoiceDate"];

    public async Task<BookingTimelineDto> ForAsync(int bookingId, int viewerId, bool isAdmin)
    {
        var b = await db.Bookings.AsNoTracking().Include(x => x.Inventory).Include(x => x.Buyer).Include(x => x.Seller)
                    .FirstOrDefaultAsync(x => x.Id == bookingId && (isAdmin || x.BuyerId == viewerId || x.SellerId == viewerId))
                ?? throw new AppException("Booking not found.", 404);
        var asSeller = isAdmin ? b.SellerId : viewerId;   // admins read it from the seller's side, without "You"
        var cur = b.Currency;
        var ev = new List<TimelineEventDto>();
        var seen = new HashSet<string>();

        (string Who, string Side) Party(int? userId, int? staffId, string? actorName, string role)
        {
            if (role == "Admin") return ($"{Brand.Name}", "mp4");
            if (userId == null || role == "System") return ("Automatic", "system");
            if (!isAdmin && userId == viewerId) return (staffId != null && !string.IsNullOrWhiteSpace(actorName) ? $"You ({actorName})" : "You", "me");
            if (userId == b.BuyerId) return (b.Buyer.AgencyName, "other");
            if (userId == b.SellerId) return (b.Seller.AgencyName, "other");
            return ("Automatic", "system");
        }
        var SellerSide = !isAdmin && viewerId == b.SellerId ? ("You", "me") : (b.Seller.AgencyName, "other");
        var BuyerSide = !isAdmin && viewerId == b.BuyerId ? ("You", "me") : (b.Buyer.AgencyName, "other");
        void Add(DateTime at, string kind, string title, string? detail, (string Who, string Side) who, string tone = "done", bool once = true)
        {
            if (once && !seen.Add(kind)) return;
            // The same step saved twice in a row (two saves of one action) shows once.
            if (!once && ev.LastOrDefault(e => e.Kind == kind) is { } last && last.Title == title && Math.Abs((at - last.At).TotalMinutes) < 2) return;
            seen.Add(kind);
            ev.Add(new TimelineEventDto(at, kind, title, string.IsNullOrWhiteSpace(detail) ? null : detail.Trim(), who.Who, who.Side, tone));
        }
        string Money(string? v) => decimal.TryParse(v, System.Globalization.NumberStyles.Any, System.Globalization.CultureInfo.InvariantCulture, out var d) ? $"{cur} {d:N2}" : $"{cur} {v}";
        var mode = b.Source == BookingSource.InHouse ? "In-house" : b.Inventory.BookingMode switch { BookingMode.Online => "Instant", BookingMode.Offline => "Offline", _ => "Request only" };
        var requestTitle = b.Source == BookingSource.InHouse ? "Booked for own use" : mode == "Instant" ? "Booked" : "Booking request sent";

        // 1. The booking's audit log: every change with its time and who did it.
        var id = bookingId.ToString();
        var logs = await db.AuditLogs.AsNoTracking().Where(a => a.EntityType == "Booking" && a.EntityId == id).OrderBy(a => a.At).ThenBy(a => a.Id).ToListAsync();
        foreach (var a in logs)
        {
            var who = Party(a.ActorUserId, a.ActorStaffId, a.ActorName, a.ActorRole);
            if (a.Action == "booking.created") { Add(a.At, "requested", requestTitle, null, who); continue; }
            var ch = new Dictionary<string, (string? Old, string? New)>();
            try
            {
                foreach (var c in JsonSerializer.Deserialize<List<JsonElement>>(a.ChangesJson) ?? [])
                {
                    var f = c.TryGetProperty("field", out var fe) ? fe.GetString() : null;
                    if (f == null || Ignore.Contains(f)) continue;
                    string? V(string k) => c.TryGetProperty(k, out var e) && e.ValueKind != JsonValueKind.Null ? e.ToString() : null;
                    ch[f] = (V("old"), V("new"));
                }
            }
            catch (JsonException) { continue; }
            if (ch.Count == 0) continue;
            bool Set(string f) => ch.TryGetValue(f, out var x) && x.Old == null && x.New != null;
            string? New(string f) => ch.TryGetValue(f, out var x) ? x.New : null;

            if (Set("AcknowledgedAt")) Add(a.At, "ack", "Seller acknowledged the request", null, who);
            if (ch.TryGetValue("CounterUnitPrice", out var cp))
            {
                if (cp.New != null) Add(a.At, "counter", $"Counter offer: {Money(cp.New)} per unit", New("CounterNote"), who, "info", once: false);
                else if (New("Status") is null or "Pending" or "Confirmed") Add(a.At, "counter-ok", "Counter offer accepted", New("TotalAmount") is { } tot ? $"New total {Money(tot)}" : null, who, once: false);
            }
            if (Set("PaymentLink")) Add(a.At, "paylink", "Payment link sent", null, who, "info", once: false);
            if (ch.TryGetValue("CancellationRequested", out var cr))
            {
                if (cr.New == "Yes") Add(a.At, "cancel-req", "Cancellation requested", New("CancelReason"), who, "warn", once: false);
                else if (cr.New == "No" && New("Status") != "Cancelled") Add(a.At, "cancel-no", "Cancellation declined", New("SellerNotes"), who, "info", once: false);
            }
            if (Set("EscalatedAt")) Add(a.At, "escalated", "Not answered in time: recorded as an SLA delay", null, ("Automatic", "system"), "warn");
            if (New("Status") is { } st)
            {
                if (st == "Confirmed") Add(a.At, "confirmed", "Confirmed", New("SellerNotes"), who);
                else if (st == "Rejected") Add(a.At, Set("AutoExpiredAt") ? "expired" : "rejected", Set("AutoExpiredAt") ? "Expired: not answered in time" : "Declined", New("SellerNotes"), Set("AutoExpiredAt") ? ("Automatic", "system") : who, "bad");
                else if (st == "Cancelled") Add(a.At, "cancelled", "Cancelled", New("CancelReason"), who, "bad");
            }
            if (ch.TryGetValue("PaidAmount", out var pa) && decimal.TryParse(pa.New, System.Globalization.NumberStyles.Any, System.Globalization.CultureInfo.InvariantCulture, out var pn)
                && pn > (decimal.TryParse(pa.Old, System.Globalization.NumberStyles.Any, System.Globalization.CultureInfo.InvariantCulture, out var po) ? po : 0))
                Add(a.At, "received", $"Payment received: {cur} {pn - po:N2}", $"{cur} {pn:N2} of {cur} {b.TotalAmount:N2} received so far", who, once: false);
            if (New("PaymentStatus") == "Paid") Add(a.At, "paid", "Fully paid", New("PaidVia") is { } via ? $"Paid via {via}" : null, who);
            if (Set("FulfilledAt") || (Set("SupplierReference") && !seen.Contains("ticket")))
                Add(a.At, "ticket", "Ticket / PNR issued", New("SupplierReference") is { } pnr ? $"PNR / confirmation no.: {pnr}" : null, who);
            else if (seen.Contains("ticket") && (ch.ContainsKey("SupplierReference") || ch.ContainsKey("TicketDetails")))
                Add(a.At, "ticket-upd", "Ticket details updated", New("SupplierReference") is { } pnr2 ? $"PNR / confirmation no.: {pnr2}" : null, who, "info", once: false);
            if (ch.TryGetValue("TravelDate", out var td) && td.Old != null) Add(a.At, "date", $"Event date changed: {td.Old} → {td.New}", null, who, "info", once: false);
            if (Set("OfflineCompletedAt")) Add(a.At, "offline", "Marked completed offline", New("OfflineNote"), who);
            if (Set("RefundedAt")) Add(a.At, "refunded", "Refund marked", New("RefundReference") is { } rr ? $"Reference: {rr}" : null, who);
            if (Set("RefundDisputedAt")) Add(a.At, "refund-dispute", "Refund disputed", New("RefundDisputeNote"), who, "warn");
        }

        // 2. Steps the log doesn't have (older bookings, steps saved without a person): from the booking's own dates.
        Add(b.CreatedAt, "requested", requestTitle, null, BuyerSide);
        if (b.AcknowledgedAt is { } ack) Add(ack, "ack", "Seller acknowledged the request", null, SellerSide);
        if (b.CounterAt is { } ca && !seen.Contains("counter")) { seen.Add("counter"); Add(ca, "counter1", $"Counter offer{(b.CounterUnitPrice is { } cu ? $": {cur} {cu:N2} per unit" : "")}", b.CounterNote, SellerSide, "info"); }
        if (b.EscalatedAt is { } esc) Add(esc, "escalated", "Not answered in time: recorded as an SLA delay", null, ("Automatic", "system"), "warn");
        if (b.ConfirmedAt is { } conf) Add(conf, "confirmed", "Confirmed", null, mode == "Instant" && b.AcknowledgedAt == null && b.RespondedAt == null ? ("Automatic", "system") : SellerSide);
        if (b.PaymentStatus == BookingPaymentStatus.Paid && b.PaidAt is { } paid) Add(paid, "paid", "Fully paid", b.PaidVia != null ? $"Paid via {b.PaidVia}" : null, BuyerSide);
        if (b.FulfilledAt is { } ful) Add(ful, "ticket", "Ticket / PNR issued", b.SupplierReference is { } pnr ? $"PNR / confirmation no.: {pnr}" : null, SellerSide);
        if (b.AutoExpiredAt is { } exp) Add(exp, "expired", "Expired: not answered in time", null, ("Automatic", "system"), "bad");
        else if (b.Status == BookingStatus.Rejected && !seen.Contains("rejected")) Add(b.RespondedAt ?? b.CreatedAt, "rejected", "Declined", b.SellerNotes, SellerSide, "bad");
        if (b.Status == BookingStatus.Cancelled && b.CancelledAt is { } can) Add(can, "cancelled", "Cancelled", b.CancelReason, b.CancellationRequested ? SellerSide : BuyerSide, "bad");
        if (b.OfflineCompletedAt is { } off) Add(off, "offline", "Marked completed offline", b.OfflineNote, b.OfflineCompletedBy == "Buyer" ? BuyerSide : SellerSide);
        if (b.RefundedAt is { } rf) Add(rf, "refunded", "Refund marked", b.RefundReference is { } r2 ? $"Reference: {r2}" : null, SellerSide);

        // 3. Manual payments: sent with proof, the seller's checks, the buyer's answer.
        var viewerIsSeller = !isAdmin && viewerId == b.SellerId;
        foreach (var c in await db.PaymentClaims.AsNoTracking().Where(c => c.BookingId == bookingId).OrderBy(c => c.CreatedAt).ToListAsync())
        {
            var amt = $"{c.Currency} {c.Amount:N2}";
            var refText = c.Reference != null ? $" · ref {c.Reference}" : "";
            if (c.Origin == "Seller") Add(c.CreatedAt, $"pc{c.Id}", $"Seller recorded money received: {c.Currency} {c.Final:N2}", $"{c.Method}{refText}{(viewerIsSeller && c.Level1By != null ? $" · by {c.Level1By}" : "")}", SellerSide, "info");
            else Add(c.CreatedAt, $"pc{c.Id}", $"Payment sent with proof: {amt}", $"{c.Method}{refText}", BuyerSide, "info");
            if (c.SupplierConfirmedAt is { } l1 && c.Origin != "Seller")
                Add(l1, $"pc{c.Id}-1", $"Seller confirmed the money arrived: {c.Currency} {c.Final:N2}", viewerIsSeller && c.Level1By != null ? $"Check 1 by {c.Level1By}" : "Check 1", SellerSide);
            if (c.Level2At is { } l2) Add(l2, $"pc{c.Id}-2", c.SingleApproval ? "Payment approved (single approval)" : "Payment approved (second check)", viewerIsSeller && c.Level2By != null ? $"Check 2 by {c.Level2By}" : null, SellerSide);
            if (c.BuyerConfirmedAt is { } bc) Add(bc, $"pc{c.Id}-b", c.AutoConfirmed ? "Payment confirmed automatically" : "Buyer confirmed the amount", null, c.AutoConfirmed ? ("Automatic", "system") : BuyerSide);
            if (c.Status == PaymentClaimStatus.Disputed) Add(c.ReviewedAt ?? c.SupplierConfirmedAt ?? c.CreatedAt, $"pc{c.Id}-d", "Amount doesn't match", c.DisputeReason, BuyerSide, "warn");
            if (c.Status == PaymentClaimStatus.Rejected) Add(c.ReviewedAt ?? c.CreatedAt, $"pc{c.Id}-r", "Payment proof rejected", c.ReviewNote, SellerSide, "bad");
            if (c.Status == PaymentClaimStatus.Withdrawn) Add(c.ReviewedAt ?? c.CreatedAt, $"pc{c.Id}-w", "Payment proof withdrawn", null, BuyerSide, "info");
        }

        // 4. Changes after booking (schedule, terminal, date …) and the buyer's answers.
        foreach (var c in await db.BookingChanges.AsNoTracking().Where(c => c.BookingId == bookingId).OrderBy(c => c.CreatedAt).ToListAsync())
        {
            var what = c.Kind switch { BookingChangeKind.FlightNumber => "Flight number", BookingChangeKind.Date => "Date", _ => c.Kind.ToString() };
            Add(c.CreatedAt, $"ch{c.Id}", $"Change sent: {what}{(c.OldValue != null || c.NewValue != null ? $" {c.OldValue} → {c.NewValue}" : "")}", c.Note, SellerSide, "warn");
            if (c.RespondedAt is { } ra)
                Add(ra, $"ch{c.Id}-a", c.Status switch { BookingChangeStatus.Accepted => "Change accepted", BookingChangeStatus.Rejected => $"Change rejected{(c.Choice != null ? $": wants {c.Choice.ToLowerInvariant()}" : "")}", BookingChangeStatus.NoAnswer => "Change: no answer in time", _ => "Change noted" },
                    c.ResponseNote, c.Status == BookingChangeStatus.NoAnswer ? ("Automatic", "system") : BuyerSide, c.Status == BookingChangeStatus.Rejected ? "warn" : "done");
        }

        // 4b. Before-travel checklist (3 Dec 2026): the items done, and the next open one in "what's next".
        TripChecklistDto? checklist = null;
        try { checklist = await tripChecks.ForBookingAsync(bookingId, isAdmin ? b.SellerId : viewerId, false); } catch (AppException) { }
        if (checklist != null)
            foreach (var c in checklist.Items.Where(i => i.State == "done" && i.DoneAt != null))
                Add(c.DoneAt!.Value, $"chk-{c.Side}-{c.Key}", $"Before the event: {c.Label}", c.Value, c.Auto || c.By == "Sent automatically" ? ("Automatic", "system") : c.Side == "seller" ? SellerSide : BuyerSide);

        ev = ev.OrderBy(e => e.At).ToList();

        // 5. What it waits for now (with the SLA time).
        var next = new List<TimelineNextDto>();
        var now = DateTime.UtcNow;
        void Next(string title, string? detail, (string Who, string Side) who, DateTime? due) => next.Add(new(title, detail, who.Who, who.Side, due, due != null && due < now));
        if (b.Source == BookingSource.Network && b.Status == BookingStatus.Pending)
        {
            var es = await escalation.GetSettingsAsync();
            if (b.PayOnline) Next("Online payment to make", "The booking is confirmed once it is paid.", BuyerSide, b.PayBy);
            else if (b.CounterUnitPrice != null) Next("Counter offer to answer", $"{cur} {b.CounterUnitPrice:N2} per unit", BuyerSide, null);
            else if (b.AcknowledgedAt == null && b.RespondedAt == null)
                Next("Request to answer", es.Enabled ? $"Answer time: {es.AckMinutes} min" : null, SellerSide, es.Enabled ? b.CreatedAt.AddMinutes(es.AckMinutes) : null);
            else Next("Request to accept or decline", null, SellerSide, null);
            if (b.CancellationRequested) Next("Cancellation request to answer", null, SellerSide, null);
        }
        else if (b.Source == BookingSource.Network && b.Status == BookingStatus.Confirmed)
        {
            if (b.CancellationRequested) Next("Cancellation request to answer", b.CancelReason, SellerSide, null);
            if (b.PaymentMethod == BookingPaymentMethod.Direct && b.PaymentStatus != BookingPaymentStatus.Paid)
            {
                var left = b.TotalAmount - b.PaidAmount;
                var waitingCheck = await db.PaymentClaims.AnyAsync(c => c.BookingId == bookingId && (c.Status == PaymentClaimStatus.Pending || c.Status == PaymentClaimStatus.PendingApproval || c.Status == PaymentClaimStatus.PendingBuyer));
                if (waitingCheck) Next("Payment sent: to check", null, SellerSide, null);
                else Next("Payment to make", $"{cur} {left:N2} to pay", BuyerSide, b.PayBy);
            }
            if (b.FulfilledAt == null && b.ConfirmedAt is { } conf2)
            {
                var ts = await trust.GetSettingsAsync();
                var hours = (await db.SupplierTrusts.AsNoTracking().Where(t => t.UserId == b.SellerId).Select(t => (int?)t.TicketHours).FirstOrDefaultAsync()) ?? ts.DefaultTicketHours;
                if (b.AcknowledgedAt == null && b.RespondedAt == null) hours = Math.Min(hours, ts.InstantTicketHours);
                Next("Ticket / PNR to issue", $"Ticket time: {hours} h after confirming", SellerSide, conf2.AddHours(hours));
            }
            if (await db.BookingChanges.AnyAsync(c => c.BookingId == bookingId && c.Status == BookingChangeStatus.Pending && c.ActionRequired))
                Next("Change to answer", null, BuyerSide, await db.BookingChanges.Where(c => c.BookingId == bookingId && c.Status == BookingChangeStatus.Pending && c.ActionRequired).MinAsync(c => c.RespondBy));
            if (checklist?.Items.Where(i => i.State != "done").OrderBy(i => i.Due).FirstOrDefault() is { } open)
                Next($"Before the event: {open.Label}", $"Due D-{open.Days}", open.Side == "seller" ? SellerSide : BuyerSide, open.Due);
            if (next.Count == 0 && b.TravelDate is { } tdate && tdate.Date >= now.Date) Next($"Travel on {tdate:dd MMM yyyy}", null, ("All set", "system"), null);
        }

        var firstAnswer = new[] { b.AcknowledgedAt, b.RespondedAt, b.CounterAt, mode == "Instant" ? null : b.ConfirmedAt }.Where(x => x != null).Min();
        int? answered = firstAnswer is { } fa && mode != "Instant" ? (int)Math.Max(0, (fa - b.CreatedAt).TotalMinutes) : null;
        int? ticket = b.FulfilledAt is { } f2 && b.ConfirmedAt is { } c2 ? (int)Math.Max(0, (f2 - c2).TotalMinutes) : null;
        return new BookingTimelineDto(mode, ev, next, answered, ticket);
    }
}
