using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>
/// To-do (owner, 21 Nov 2026: "todo screen for all, only need their works"; chose automatic + own tasks, agents, own page + count).
/// One list per agency: the work the platform knows is waiting on it (as seller and as buyer), gathered live from every module,
/// plus the agency's own tasks. Automatic items disappear by themselves once the work is done in its module.
/// </summary>
public class TodoTask
{
    public int Id { get; set; }
    public int UserId { get; set; }
    public string Title { get; set; } = "";
    public string? Notes { get; set; }
    public DateTime? DueAt { get; set; }
    /// <summary>1 low, 2 normal, 3 high.</summary>
    public int Priority { get; set; } = 2;
    /// <summary>Staff name (agencies share one login; like CRM's "assigned to").</summary>
    public string? AssignedTo { get; set; }
    /// <summary>Agencies: the staff login the task is given to (Staff SLA, 26 Nov 2026); null = the owner. Typed names matching a staff login are linked.</summary>
    public int? AssignedStaffId { get; set; }
    /// <summary>Optional booking / lead reference the task is about.</summary>
    public string? Reference { get; set; }
    public DateTime? DoneAt { get; set; }
    /// <summary>Admins: who gave the task (UserId is who does it). Null = the user's own task.</summary>
    public int? CreatedById { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
}

/// <summary>An automatic to-do. Side: agents "Selling", "Buying", "Account"; admins "Support", "Finance", "Platform". Key is stable.</summary>
public record TodoItemDto(string Key, string Kind, string Side, string Action, string Title, string? Detail, string? Reference, string? Counterparty,
    DateTime? DueAt, bool Overdue, bool Urgent, DateTime CreatedAt, string Link);
public record TodoTaskDto(int Id, string Title, string? Notes, DateTime? DueAt, int Priority, string? AssignedTo, string? Reference, bool Done, DateTime? DoneAt,
    bool Overdue, DateTime CreatedAt,
    /// <summary>Admin tasks: who does it / who gave it (null = own task). Mine = the viewer does it.</summary>
    int? UserId = null, string? DoneBy = null, string? GivenBy = null, bool Mine = true, int? AssignedStaffId = null);
public record TodoListDto(List<TodoItemDto> Items, List<TodoTaskDto> Tasks, TodoCountDto Count);
public record TodoCountDto(int Total, int Overdue, int Auto, int Tasks);
public record TodoTaskRequest(string Title, string? Notes, DateTime? DueAt, int? Priority, string? AssignedTo, string? Reference, int? AssignToUserId = null, int? AssignedStaffId = null);
public record TodoPersonDto(int Id, string Name, string Role);

public class TodoService(AppDbContext db, EscalationService escalation, TrustService trust, PaymentFollowUpService pay, SlaReviewService sla,
    BookingChangeService changes, TransferRequestService transfers, ProductRequestService productRequests, NotificationService notify, IMemoryCache cache, DocsDueService docsDue, ListingExpiryService expiry, CustomerBadgeService badges, TripCheckService tripChecks, SignupInterestService interest)
{
    private static readonly VisaStatus[] VisaDone = [VisaStatus.Approved, VisaStatus.Rejected, VisaStatus.Delivered, VisaStatus.Cancelled];

    // ---------------- The list ----------------
    /// <param name="zone">The person's clock (staff zone or agency zone) for "due today"; null = the agency's.</param>
    public async Task<TodoListDto> ListAsync(int me, string? zone = null)
    {
        zone ??= await AgencyTime.ZoneAsync(db, me);
        var items = await AutoAsync(me);
        var tasks = await TasksAsync(me);
        var res = new TodoListDto(items, tasks, Count(items, tasks, zone));
        cache.Set(CountKey(me) + zone, res.Count, TimeSpan.FromSeconds(30));
        return res;
    }

    public async Task<TodoCountDto> CountAsync(int me, string? zone = null)
    {
        zone ??= await AgencyTime.ZoneAsync(db, me);
        return await cache.GetOrCreateAsync(CountKey(me) + zone, async e =>
        {
            e.AbsoluteExpirationRelativeToNow = TimeSpan.FromSeconds(30);
            return Count(await AutoAsync(me), await TasksAsync(me), zone);
        }) ?? new TodoCountDto(0, 0, 0, 0);
    }

    private static string CountKey(int me) => $"todo:count:{me}";
    private void Forget(int me) { foreach (var z in AgencyTime.Zones) cache.Remove(CountKey(me) + z.Id); }

    /// <summary>The badge: every automatic item plus own open tasks due today or earlier.</summary>
    private static TodoCountDto Count(List<TodoItemDto> items, List<TodoTaskDto> tasks, string zone)
    {
        var end = AgencyTime.EndOfTodayUtc(zone); // the end of the person's own day, not UTC midnight
        // Tasks given to someone else are followed, not counted.
        var dueTasks = tasks.Count(t => t.Mine && !t.Done && t.DueAt != null && t.DueAt < end);
        return new TodoCountDto(items.Count + dueTasks, items.Count(i => i.Overdue) + tasks.Count(t => t.Mine && t.Overdue), items.Count, dueTasks);
    }

    private async Task<List<TodoTaskDto>> TasksAsync(int me)
    {
        var now = DateTime.UtcNow;
        var since = now.AddDays(-30); // done tasks stay visible for 30 days
        // My tasks, plus (admins) tasks I gave to another admin, to follow them.
        var rows = await db.TodoTasks.AsNoTracking().Where(t => (t.UserId == me || t.CreatedById == me) && (t.DoneAt == null || t.DoneAt >= since))
            .OrderBy(t => t.DoneAt != null).ThenBy(t => t.DueAt == null).ThenBy(t => t.DueAt).ThenByDescending(t => t.Priority).ThenByDescending(t => t.Id)
            .Take(500).ToListAsync();
        var names = await NamesAsync(rows.SelectMany(t => new[] { t.UserId, t.CreatedById ?? 0 }));
        return rows.Select(t => Dto(t, now, me, names)).ToList();
    }

    private async Task<Dictionary<int, string>> NamesAsync(IEnumerable<int> ids)
    {
        var list = ids.Where(i => i > 0).Distinct().ToList();
        return await db.Users.AsNoTracking().Where(u => list.Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => (u.FirstName + " " + u.LastName).Trim());
    }

    private static TodoTaskDto Dto(TodoTask t, DateTime now, int me, Dictionary<int, string>? names = null)
    {
        var given = t.CreatedById != null && t.CreatedById != t.UserId;
        return new(t.Id, t.Title, t.Notes, t.DueAt, t.Priority, t.AssignedTo, t.Reference, t.DoneAt != null, t.DoneAt, t.DoneAt == null && t.DueAt != null && t.DueAt < now, t.CreatedAt,
            t.UserId, given ? names?.GetValueOrDefault(t.UserId) : null, given ? names?.GetValueOrDefault(t.CreatedById!.Value) : null, t.UserId == me, t.AssignedStaffId);
    }

    // ---------------- Automatic items ----------------
    private async Task<List<TodoItemDto>> AutoAsync(int me)
    {
        var now = DateTime.UtcNow;
        var today = now.Date;
        var list = new List<TodoItemDto>();
        var user = await db.Users.AsNoTracking().FirstOrDefaultAsync(u => u.Id == me);
        if (user?.Role == UserRole.Admin) return await AdminAutoAsync(user, now);
        if (user == null || user.Role != UserRole.Agent) return list;

        // ---- Selling: booking requests to acknowledge / answer ----
        var esc = await escalation.GetSettingsAsync();
        var requests = await db.Bookings.AsNoTracking().Include(b => b.Inventory).Include(b => b.Buyer)
            .Where(b => b.SellerId == me && b.Source == BookingSource.Network && b.Status == BookingStatus.Pending && b.CounterUnitPrice == null)
            .OrderBy(b => b.CreatedAt).Take(200).ToListAsync();
        foreach (var b in requests)
        {
            var acked = b.AcknowledgedAt != null;
            var due = b.CreatedAt.AddMinutes(esc.AckMinutes);
            list.Add(new($"req:{b.Id}", "Booking request", "Selling", acked ? "Answer the request" : "Acknowledge the request",
                b.Inventory.Title, $"{b.Quantity} × · {(b.TravelDate is { } d ? $"travel {d:dd MMM yyyy}" : "no travel date")}{(acked ? " · acknowledged" : "")}",
                b.Reference, b.Buyer.AgencyName, acked ? null : due, b.SlaDelayed || (!acked && now > due), true, b.CreatedAt, $"/app/sales?q={b.Reference}"));
        }

        // ---- Selling: tickets / PNR to issue (original listings only; resold bookings get the ticket from upstream) ----
        var ts = await trust.GetSettingsAsync();
        var myTicketHours = (await db.SupplierTrusts.AsNoTracking().FirstOrDefaultAsync(t => t.UserId == me))?.TicketHours ?? ts.DefaultTicketHours;
        var since = today.AddDays(-7);
        var noTicket = await db.Bookings.AsNoTracking().Include(b => b.Inventory).Include(b => b.Buyer)
            .Where(b => b.SellerId == me && b.Source == BookingSource.Network && b.Status == BookingStatus.Confirmed && b.FulfilledAt == null && b.ConfirmedAt != null
                        && b.UpstreamBookingId == null && (b.TravelDate == null || b.TravelDate >= since))
            .OrderBy(b => b.ConfirmedAt).Take(200).ToListAsync();
        foreach (var b in noTicket)
        {
            var instant = b.RespondedAt == null && b.AcknowledgedAt == null;
            var hours = instant ? Math.Min(myTicketHours, ts.InstantTicketHours) : myTicketHours;
            var due = b.ConfirmedAt!.Value.AddHours(hours);
            list.Add(new($"ticket:{b.Id}", "Ticket to issue", "Selling", "Add the ticket / PNR", b.Inventory.Title,
                $"Confirmed {(instant ? "instantly" : "")} · ticket within {hours} h".Replace("  ", " "), b.Reference, b.Buyer.AgencyName, due, now > due, true, b.ConfirmedAt.Value,
                $"/app/sales?q={b.Reference}"));
        }

        // ---- Selling: live sports tickets on the agency's own Sports Events 365 account: not ordered, cancelled by the broker, or late ----
        var spOwn = await db.Sports365Orders.AsNoTracking().Where(x => !x.Mp4Account && x.DeliveredAt == null
                && (x.Status == "Failed" || x.Status == "Ordered" || x.Status == "NotReceived" || x.Status == "BrokerCancelled")
                && db.Bookings.Any(b => b.Id == x.BookingId && b.SellerId == me && b.Status == BookingStatus.Confirmed))
            .OrderBy(x => x.EventDate).Take(100).ToListAsync();
        var spOwnIds = spOwn.Select(x => x.BookingId).ToList();
        var spOwnB = await db.Bookings.AsNoTracking().Include(b => b.Buyer).Where(b => spOwnIds.Contains(b.Id)).ToDictionaryAsync(b => b.Id);
        foreach (var x in spOwn.Where(x => spOwnB.ContainsKey(x.BookingId)))
        {
            var bk = spOwnB[x.BookingId];
            var link = $"/app/sales?booking={bk.Id}";
            if (x.Status == "Failed")
                list.Add(new($"sportsfail:{x.Id}", "Sports tickets not ordered", "Selling", "Order again from Sports Events 365, or cancel", $"{x.EventName} · {x.TicketCategory} × {x.Quantity}",
                    x.Error, bk.Reference, bk.Buyer.AgencyName, x.EventDate.AddDays(-3), now > x.EventDate.AddDays(-3), true, x.UpdatedAt, link));
            else if (x.Status == "BrokerCancelled")
                list.Add(new($"sportscancel:{x.Id}", "Sports order cancelled", "Selling", "Tell the buyer and cancel / refund the booking", $"{x.EventName} · {x.TicketCategory} × {x.Quantity}",
                    $"Sports Events 365 cancelled order {x.BrokerOrderId}", bk.Reference, bk.Buyer.AgencyName, null, true, true, x.UpdatedAt, link));
            else if (now > Sports365Service.LateAt(x))
                list.Add(new($"sportslate:{x.Id}", "Tickets not received", "Selling", "Chase Sports Events 365 for the tickets", $"{x.EventName} · {x.EventDate:dd MMM yyyy}",
                    $"Order {x.BrokerOrderId}{(x.ExpectedDelivery is { } ed ? $", expected by {ed:dd MMM yyyy}" : "")}", bk.Reference, bk.Buyer.AgencyName, x.EventDate.AddDays(-1), true, true, x.UpdatedAt, link));
        }

        // ---- Selling: cancellation requests ----
        var cancels = await db.Bookings.AsNoTracking().Include(b => b.Inventory).Include(b => b.Buyer)
            .Where(b => b.SellerId == me && b.CancellationRequested && (b.Status == BookingStatus.Pending || b.Status == BookingStatus.Confirmed))
            .OrderBy(b => b.TravelDate).Take(100).ToListAsync();
        foreach (var b in cancels)
            list.Add(new($"cancel:{b.Id}", "Cancellation request", "Selling", "Approve or decline the cancellation", b.Inventory.Title,
                b.TravelDate is { } d ? $"Travel {d:dd MMM yyyy}" : null, b.Reference, b.Buyer.AgencyName, null, false, true, b.CreatedAt, $"/app/cancellations"));

        // ---- Handshake requests waiting for me ----
        var conns = await db.Connections.AsNoTracking().Include(c => c.Buyer).Include(c => c.Seller)
            .Where(c => c.Status == ConnectionStatus.Pending && ((!c.InitiatedBySeller && c.SellerId == me) || (c.InitiatedBySeller && c.BuyerId == me)))
            .OrderBy(c => c.CreatedAt).Take(100).ToListAsync();
        foreach (var c in conns)
        {
            var asSeller = c.SellerId == me;
            list.Add(new($"hs:{c.Id}", "Handshake request", asSeller ? "Selling" : "Buying", asSeller ? "Accept or decline the agent" : "Accept the supplier's invitation",
                asSeller ? $"{c.Buyer.AgencyName} asks to buy from you" : $"{c.Seller.AgencyName} invites you to buy on credit", c.RequestMessage, null,
                asSeller ? c.Buyer.AgencyName : c.Seller.AgencyName, null, false, false, c.CreatedAt, "/app/network"));
        }

        // ---- Payments: to collect (seller) and to pay (buyer) ----
        var collect = await pay.ListAsync(me, "collect");
        foreach (var p in collect.Items)
        {
            if (p.ProofStage == "supplier")
                list.Add(new($"proof:{p.Key}", "Payment to confirm", "Selling", "Check the money arrived and confirm", p.Title,
                    $"{p.Currency} {p.ProofAmount ?? p.Outstanding:N2} sent by the buyer", p.Reference, p.Counterparty, null, false, true, p.NextDue ?? DateTime.UtcNow, "/app/payments?tab=collect"));
            else if (p.ProofStage == "approve")
                list.Add(new($"approve:{p.Key}", "Payment to approve", "Selling", "Approve the payment (level 2: owner or a Manager, not who marked it received)", p.Title,
                    $"{p.Currency} {p.ProofAmount ?? p.Outstanding:N2} marked received{(p.ProofBy != null ? $" by {p.ProofBy}" : "")}", p.Reference, p.Counterparty, null, false, true, today, "/app/payments?tab=collect"));
            else if (p.Bucket == "overdue")
                list.Add(new($"collect:{p.Key}", "Payment overdue", "Selling", "Follow up the payment", p.Title,
                    $"{p.Currency} {p.DueNow:N2} due{(p.NextLabel != null ? $" · {p.NextLabel}" : "")} · {p.OverdueDays} day(s) late", p.Reference, p.Counterparty,
                    p.NextDue, true, false, p.NextDue ?? today, "/app/payments?tab=collect"));
        }
        var toPay = await pay.ListAsync(me, "pay");
        foreach (var p in toPay.Items)
        {
            if (p.ProofStage == "buyer")
                list.Add(new($"confirm:{p.Key}", "Payment to confirm", "Buying", "Confirm the amount and reference", p.Title,
                    $"The supplier recorded {p.Currency} {p.ProofAmount ?? p.Outstanding:N2} received", p.Reference, p.Counterparty, null, false, true, today, "/app/payments?tab=pay"));
            else if (p.ProofStage == null && p.Bucket is "overdue" or "week")
                list.Add(new($"pay:{p.Key}", "Payment due", "Buying", p.Bucket == "overdue" ? "Pay now" : "Pay before the due date", p.Title,
                    $"{p.Currency} {(p.Bucket == "overdue" ? p.DueNow : p.NextAmount):N2}{(p.NextLabel != null ? $" · {p.NextLabel}" : "")}", p.Reference, p.Counterparty,
                    p.NextDue, p.Bucket == "overdue", p.Bucket == "overdue", p.NextDue ?? today, "/app/payments?tab=pay"));
        }

        // ---- Buying: counter offers to answer ----
        var counters = await db.Bookings.AsNoTracking().Include(b => b.Inventory).Include(b => b.Seller)
            .Where(b => b.BuyerId == me && b.Status == BookingStatus.Pending && b.CounterUnitPrice != null)
            .OrderBy(b => b.CounterAt).Take(100).ToListAsync();
        foreach (var b in counters)
            list.Add(new($"counter:{b.Id}", "Counter offer", "Buying", "Accept or decline the counter offer", b.Inventory.Title,
                $"{b.Currency} {b.CounterUnitPrice:N2} per unit{(string.IsNullOrWhiteSpace(b.CounterNote) ? "" : $" · {b.CounterNote}")}", b.Reference, b.Seller.AgencyName,
                null, false, true, b.CounterAt ?? b.CreatedAt, $"/app/trips?q={b.Reference}"));

        // ---- Buying: changes after booking to accept / reject ----
        foreach (var c in (await changes.PendingForBuyerAsync(me)).Where(c => c.CanRespond))
            list.Add(new($"change:{c.Id}", "Booking change", "Buying", "Accept or reject the change", c.Title,
                $"{c.Kind}: {c.OldValue ?? "–"} → {c.NewValue ?? "–"}", c.BookingReference, c.Seller, c.RespondBy, c.RespondBy < now || c.Status == "NoAnswer", true, c.CreatedAt,
                $"/app/trips?q={c.BookingReference}"));

        // ---- Visa applications ----
        await VisasAsync(me, now, list);

        // ---- Transfers: requests in my cities to price (supplier) and prices to choose (buyer) ----
        foreach (var r in (await transfers.IncomingAsync(me)).Where(r => r.Status == "Open" && r.MyQuote == null))
            list.Add(new($"treq:{r.Id}", "Transfer request", "Selling", r.Mode == "FirstAccept" ? "Accept the transfer" : "Send a price", $"{r.From} → {r.To}",
                $"Pickup {r.PickupAt:dd MMM yyyy HH:mm} · {r.Adults + r.Children} pax", r.Reference, r.Buyer, r.ExpiresAt, false, true, r.CreatedAt, "/app/transfer-requests"));
        // ---- Product requests: requests to answer (supplier) and offers to choose (buyer) ----
        foreach (var r in (await productRequests.IncomingAsync(me)).Where(r => r.Status == ProductRequestStatus.Open && r.MyOffer == null))
            list.Add(new($"preq:{r.Id}", "Product request", "Selling", "Send a price or decline", r.Title,
                string.Join(" · ", new[] { string.Join(" → ", new[] { r.Origin, r.Destination }.Where(x => !string.IsNullOrWhiteSpace(x))), r.TravelDate?.ToString("dd MMM yyyy") }.Where(x => !string.IsNullOrWhiteSpace(x))),
                r.Reference, r.Buyer, r.ExpiresAt, false, true, r.CreatedAt, "/app/product-requests?tab=incoming"));
        foreach (var r in (await productRequests.MineAsync(me)).Where(r => r.Status == ProductRequestStatus.Open && r.Offers.Any(o => o.Valid)))
            list.Add(new($"ppick:{r.Id}", "Product request offers", "Buying", "Choose an offer", r.Title, $"{r.Offers.Count(o => o.Valid)} offer(s) received",
                r.Reference, null, r.ExpiresAt, false, true, r.CreatedAt, "/app/product-requests"));
        foreach (var r in (await transfers.MineAsync(me)).Where(r => r.Status == "Open" && r.Quotes.Count > 0))
            list.Add(new($"tpick:{r.Id}", "Transfer prices", "Buying", "Choose a price", $"{r.From} → {r.To}", $"{r.Quotes.Count} price(s) received",
                r.Reference, null, r.ExpiresAt, false, true, r.CreatedAt, "/app/transfer-requests"));

        // ---- Buying: rate suppliers after travel (one line) ----
        var toRate = await sla.ToRateAsync(me);
        if (toRate.Count > 0)
            list.Add(new("rate", "Rate your suppliers", "Buying", "Rate the suppliers you travelled with", $"{toRate.Count} trip(s) to rate",
                string.Join(", ", toRate.Take(3).Select(r => r.Reference)), null, null, null, false, false, toRate.Min(r => r.TravelDate) ?? today, "/app/trips"));

        // ---- CRM: follow-ups due and website enquiries not answered ----
        var endOfDay = today.AddDays(1);
        var leads = await db.CrmLeads.AsNoTracking()
            .Where(l => l.OwnerId == me && l.SpamAt == null && l.Stage != CrmStage.Won && l.Stage != CrmStage.Lost
                        && ((l.NextFollowUpAt != null && l.NextFollowUpAt < endOfDay) || (l.Kind == CrmKind.Website && l.Stage == CrmStage.New && l.FirstResponseAt == null)))
            .OrderBy(l => l.NextFollowUpAt ?? l.CreatedAt).Take(100).ToListAsync();
        foreach (var l in leads)
        {
            var enquiry = l.NextFollowUpAt == null;
            var due = l.NextFollowUpAt ?? l.CreatedAt.AddHours(2);
            list.Add(new($"crm:{l.Id}", enquiry ? "Website enquiry" : "CRM follow-up", l.Kind == CrmKind.Outgoing ? "Buying" : "Selling", enquiry ? "Answer the enquiry" : "Follow up", l.Title,
                string.Join(" · ", new[] { l.ContactPhone, l.AssignedTo is { } a ? $"for {a}" : null }.Where(s => !string.IsNullOrWhiteSpace(s))),
                $"L{l.Id}", l.ContactName, due, due < now, l.Priority >= 3, l.CreatedAt, $"/app/crm?lead={l.Id}"));
        }

        // ---- Correction requests from my buyers (24 Nov 2026: the supplier decides) ----
        var corr = await db.BookingCorrections.AsNoTracking().Include(c => c.Booking).Include(c => c.RequestedBy)
            .Where(c => c.Status == "Pending" && c.Booking.SellerId == me && c.RequestedById != me).OrderBy(c => c.CreatedAt).Take(100).ToListAsync();
        foreach (var c in corr)
            list.Add(new($"correction:{c.Id}", "Correction request", "Selling", "Approve or reject the correction", $"{c.Label}: \"{c.CurrentValue ?? "—"}\" → \"{c.NewValue ?? "—"}\"",
                c.Reason, c.Booking.Reference, c.RequestedBy.AgencyName, c.CreatedAt.AddHours(24), now > c.CreatedAt.AddHours(24), false, c.CreatedAt, $"/app/sales?booking={c.BookingId}"));

        // ---- Complaints against me ----
        var complaints = await db.Complaints.AsNoTracking().Include(c => c.RaisedBy)
            .Where(c => c.AgainstSellerId == me && (c.Status == ComplaintStatus.Open || c.Status == ComplaintStatus.InProgress))
            .OrderBy(c => c.CreatedAt).Take(50).ToListAsync();
        foreach (var c in complaints)
            list.Add(new($"complaint:{c.Id}", "Request from a buyer", "Selling", "Answer and resolve the request", c.Subject, $"{c.Category} · {c.Status}", c.Reference, c.RaisedBy.AgencyName,
                c.CreatedAt.AddHours(24), now > c.CreatedAt.AddHours(24), c.Priority is "High" or "Urgent", c.CreatedAt, $"/app/supplier-requests?open={c.Id}"));

        // ---- Account: platform-fee bills and the plan ----
        var bills = await db.PlatformBills.AsNoTracking().Where(b => b.SellerId == me && (b.Status == PlatformBillStatus.Open || b.Status == PlatformBillStatus.Overdue))
            .OrderBy(b => b.DueAt).Take(12).ToListAsync();
        foreach (var b in bills)
            list.Add(new($"bill:{b.Id}", "Platform-fee bill", "Account", "Pay the bill", $"Platform fees {b.Month:MMM yyyy}", $"{b.Amount:N2} · {b.FeeCount} sale(s)", b.Number, null,
                b.DueAt, b.Status == PlatformBillStatus.Overdue || b.DueAt < now, false, b.CreatedAt, "/app/platform-fees"));
        if (user.Plan != PlanTier.Basic && user.PlanExpiresAt is { } exp && exp < today.AddDays(15))
            list.Add(new("plan", "Plan renewal", "Account", "Renew your plan", $"{user.Plan} plan {(exp < now ? "expired" : "ends")} on {exp:dd MMM yyyy}", null, null, null,
                exp, exp < now, exp < today.AddDays(4), exp.AddDays(-15), "/app/plans"));

        // ---- Buying: travellers' documents to upload later (26 Nov 2026) ----
        foreach (var r in await docsDue.PendingAsync(me))
            list.Add(new($"docs:{r.Leaf.Id}", "Travellers' documents", "Buying", $"Upload travellers' documents for {r.Leaf.Reference} by {r.Due:dd MMM yyyy}", r.Leaf.Inventory.Title,
                $"{r.Missing} of {r.Travellers} traveller(s) still need their {(r.Rule.Need == "passport" ? "passport" : "ID")}", r.Leaf.Reference, r.Leaf.Seller.AgencyName,
                r.Due.AddDays(1).AddSeconds(-1), now.Date > r.Due, now.Date >= r.Due.AddDays(-3), r.Leaf.CreatedAt, $"/app/trips?booking={r.Leaf.Id}"));

        // ---- Before travel (3 Dec 2026): this agency's checklist items due within 2 days or late, one line per booking ----
        foreach (var (bk, open) in await tripChecks.TodoAsync(me))
        {
            var selling = bk.SellerId == me && open.Any(r => r.Item.Side == "seller");
            var first = open[0];
            list.Add(new($"trip:{bk.Id}", "Before travel", selling && bk.BuyerId != me ? "Selling" : "Buying",
                open.Count == 1 ? $"{first.Item.Label} for {bk.Reference}" : $"{open.Count} before-travel items for {bk.Reference}",
                $"{bk.Inventory.Title} · travel {bk.TravelDate:dd MMM yyyy}", string.Join("; ", open.Select(r => r.Item.Label)), bk.Reference,
                selling ? bk.Buyer.AgencyName : bk.Seller.AgencyName, first.Due, first.Due < now, first.Due < now.AddHours(24), bk.ConfirmedAt ?? bk.CreatedAt,
                selling && bk.BuyerId != me ? $"/app/sales?booking={bk.Id}" : $"/app/trips?booking={bk.Id}"));
        }

        // ---- Selling: listings that stop selling soon (27 Nov 2026): extend the dates or let them expire ----
        if (user.Plan != PlanTier.Basic)
            foreach (var r in await expiry.ExpiringAsync(me))
                list.Add(new($"expiry:{r.Id}", "Listing expiry", "Selling",
                    r.State == "Closed" ? "Sales closed: extend the dates or take it off sale" : "Extend the dates or let it expire",
                    r.Title, $"Last date {r.LastDate:dd MMM yyyy}; {(r.CutoffHours > 0 ? $"sales close {ListingExpiryService.Hours(r.CutoffHours)} before travel" : "no stop-sale time")}", null, null,
                    r.ClosesAt, r.State == "Closed", r.ClosesAt is { } c && c < now.AddDays(2), now, $"/app/inventory/{r.Id}"));

        // Overdue first, then urgent, then the nearest due date, then the oldest.
        return list.OrderByDescending(i => i.Overdue).ThenByDescending(i => i.Urgent).ThenBy(i => i.DueAt ?? DateTime.MaxValue).ThenBy(i => i.CreatedAt).ToList();
    }

    /// <summary>
    /// Visa work. The supplier of the original booking reviews documents and moves the application on; the end buyer (on the original booking, or
    /// one step down a resale) uploads documents and answers "additional information" requests.
    /// </summary>
    private async Task VisasAsync(int me, DateTime now, List<TodoItemDto> list)
    {
        var mine = db.Bookings.Where(b => b.BuyerId == me || b.SellerId == me).Select(b => b.Id);
        var downstreamRoots = db.Bookings.Where(b => b.BuyerId == me && b.UpstreamBookingId != null).Select(b => b.UpstreamBookingId!.Value);
        var apps = await db.VisaApplications.AsNoTracking().Include(a => a.Documents).Include(a => a.Booking).ThenInclude(b => b.Inventory)
            .Include(a => a.Booking).ThenInclude(b => b.Buyer).Include(a => a.Booking).ThenInclude(b => b.Seller)
            .Where(a => !VisaDone.Contains(a.Status) && a.Stage != VisaStage.Completed && (mine.Contains(a.BookingId) || downstreamRoots.Contains(a.BookingId))
                        && (a.Booking.Status == BookingStatus.Pending || a.Booking.Status == BookingStatus.Confirmed))
            .OrderBy(a => a.Id).Take(300).ToListAsync();
        if (apps.Count == 0) return;
        var roots = apps.Select(a => a.BookingId).Distinct().ToList();
        var resold = (await db.Bookings.AsNoTracking().Where(b => b.SellerId == me && b.UpstreamBookingId != null && roots.Contains(b.UpstreamBookingId.Value))
            .Select(b => b.UpstreamBookingId!.Value).ToListAsync()).ToHashSet();
        var endBuyerOf = (await db.Bookings.AsNoTracking().Where(b => b.BuyerId == me && b.UpstreamBookingId != null && roots.Contains(b.UpstreamBookingId.Value))
            .Select(b => new { Root = b.UpstreamBookingId!.Value, b.Reference, b.Seller.AgencyName }).ToListAsync()).GroupBy(x => x.Root).ToDictionary(g => g.Key, g => g.First());

        foreach (var a in apps)
        {
            var b = a.Booking;
            var v = Visas.Parse(b.Inventory.VisaJson);
            var label = $"{a.TravellerName}: {v?.Country ?? b.Inventory.Title}{(v?.VisaType is { Length: > 0 } t ? $" {t}" : "")}";
            if (b.SellerId == me)
            {
                var toReview = a.Documents.Count(d => d.Status == VisaDocStatus.Uploaded);
                if (toReview > 0)
                    list.Add(new($"visadoc:{a.Id}", "Visa documents", "Selling", "Review the documents", label, $"{toReview} document(s) waiting for review", b.Reference, b.Buyer.AgencyName,
                        null, false, true, a.CreatedAt, "/app/visas"));
                else if (a.Status == VisaStatus.DocumentsReceived)
                    list.Add(new($"visago:{a.Id}", "Visa application", "Selling", "Prepare and submit", label, $"Agency step: {a.Stage}", b.Reference, b.Buyer.AgencyName,
                        a.ExpectedBy, a.ExpectedBy < now, false, a.CreatedAt, "/app/visas"));
                else if (a.ExpectedBy < now && a.Status is VisaStatus.Submitted or VisaStatus.InProcess)
                    list.Add(new($"visalate:{a.Id}", "Visa application", "Selling", "Past the expected date: update the status", label, $"Expected {a.ExpectedBy:dd MMM yyyy}",
                        b.Reference, b.Buyer.AgencyName, a.ExpectedBy, true, false, a.CreatedAt, "/app/visas"));
                continue;
            }
            // Buyer side: only the agency that serves the traveller (not a reseller in the middle).
            var endBuyer = endBuyerOf.ContainsKey(b.Id) || (b.BuyerId == me && !resold.Contains(b.Id));
            if (!endBuyer) continue;
            var reference = endBuyerOf.TryGetValue(b.Id, out var leg) ? leg.Reference : b.Reference;
            var supplier = leg?.AgencyName ?? b.Seller.AgencyName;
            if (a.Status == VisaStatus.InfoRequested)
                list.Add(new($"visainfo:{a.Id}", "Visa: information requested", "Buying", "Send the additional information", label, a.Documents.Count > 0 ? null : "Nothing uploaded yet",
                    reference, supplier, a.InfoDueAt, a.InfoDueAt < now, true, a.CreatedAt, "/app/visas"));
            else if (a.Status == VisaStatus.DocumentsPending && v != null)
            {
                var missing = v.Documents.Count(d => d.Mandatory && !a.Documents.Any(x => x.DocName == d.Name && x.Status != VisaDocStatus.Rejected));
                var rejected = a.Documents.Count(d => d.Status == VisaDocStatus.Rejected);
                if (missing > 0)
                    list.Add(new($"visaup:{a.Id}", "Visa documents", "Buying", "Upload the documents", label,
                        $"{missing} required document(s) missing{(rejected > 0 ? $" · {rejected} rejected" : "")}", reference, supplier, null, false, b.TravelDate < now.AddDays(14), a.CreatedAt, "/app/visas"));
            }
        }
    }

    // ---------------- Admin work, by role ----------------
    /// <summary>
    /// What waits on the MP4 team. Super admin: everything; Support: complaints, stuck requests and tickets, overdue visas, airline fare
    /// requests, support tickets, agencies to approve, ticket-resale disputes; Finance: disputed manual payments, plan requests, resale
    /// payouts, refund disputes, overdue fee bills; Platform (Super admin): ads and own domains to approve. Read-only: none.
    /// </summary>
    private async Task<List<TodoItemDto>> AdminAutoAsync(User admin, DateTime now)
    {
        var list = new List<TodoItemDto>();
        var role = admin.AdminRole ?? AdminRole.SuperAdmin;
        bool support = role is AdminRole.SuperAdmin or AdminRole.Support, finance = role is AdminRole.SuperAdmin or AdminRole.Finance, super = role == AdminRole.SuperAdmin;

        if (support)
        {
            var (bs, bm) = await badges.MapAsync();
            var fast = bs.SupportFirst; var h = Math.Max(1, bs.SupportHours);
            var complaints = await db.Complaints.AsNoTracking().Include(c => c.RaisedBy)
                .Where(c => c.BookingId == null || PlatformRole.HandlesServiceIssues) // booking complaints are the agencies' (MP4 = technical provider)
                .Where(c => c.Status == ComplaintStatus.Open || c.Status == ComplaintStatus.InProgress).OrderBy(c => c.CreatedAt).Take(100).ToListAsync();
            foreach (var c in complaints)
            {
                var pl = fast ? CustomerBadgeService.Label(bm.GetValueOrDefault(c.RaisedById)) : null;
                var due = c.CreatedAt.AddHours(pl != null ? h : 24);
                list.Add(new($"a-complaint:{c.Id}", pl != null ? $"Complaint · ★ {pl}" : "Complaint", "Support", c.Status == ComplaintStatus.Open ? "Take up the complaint" : "Resolve the complaint", c.Subject,
                    $"{c.Category} · {c.Priority}{(c.AssignedTo is { } a ? $" · {a}" : "")}", c.Reference, c.RaisedBy.AgencyName, due,
                    now > due, pl != null || c.Priority is "High" or "Urgent", c.CreatedAt, "/admin/escalation"));
            }

            var esc = await escalation.GetSettingsAsync();
            var ackBefore = now.AddMinutes(-esc.AckMinutes);
            var stuck = await db.Bookings.AsNoTracking().Where(_ => PlatformRole.HandlesServiceIssues).Include(b => b.Inventory).Include(b => b.Buyer).Include(b => b.Seller)
                .Where(b => b.Source == BookingSource.Network && (
                    (b.Status == BookingStatus.Pending && b.CounterUnitPrice == null && (b.SlaDelayed || (b.AcknowledgedAt == null && b.RespondedAt == null && b.CreatedAt < ackBefore)))
                    || (b.Status == BookingStatus.Confirmed && b.SlaDelayed && b.FulfilledAt == null && b.UpstreamBookingId == null)))
                .OrderBy(b => b.CreatedAt).Take(100).ToListAsync();
            foreach (var b in stuck)
            {
                var pending = b.Status == BookingStatus.Pending;
                list.Add(new($"a-sla:{b.Id}", pending ? "Request past the SLA" : "Ticket delayed", "Support", "Chase the supplier", b.Inventory.Title,
                    pending ? "Not acknowledged in time" : "Confirmed, no ticket / PNR yet", b.Reference, $"{b.Seller.AgencyName} ← {b.Buyer.AgencyName}",
                    null, true, true, b.CreatedAt, $"/admin/bookings?q={b.Reference}"));
            }

            var visas = await db.VisaApplications.AsNoTracking().Where(_ => PlatformRole.HandlesServiceIssues).Include(v => v.Booking).ThenInclude(b => b.Inventory).Include(v => v.Booking).ThenInclude(b => b.Seller)
                .Where(v => !VisaDone.Contains(v.Status) && v.Stage != VisaStage.Completed
                            && ((v.Status == VisaStatus.InfoRequested && v.InfoDueAt < now) || (v.Status != VisaStatus.InfoRequested && v.ExpectedBy < now)))
                .OrderBy(v => v.ExpectedBy).Take(100).ToListAsync();
            foreach (var v in visas)
                list.Add(new($"a-visa:{v.Id}", "Visa overdue", "Support", "Check the delayed visa", $"{v.TravellerName}: {v.Booking.Inventory.Title}",
                    v.Status == VisaStatus.InfoRequested ? "Additional information not sent in time" : $"Past the expected date · {v.Status}", v.Booking.Reference,
                    v.Booking.Seller.AgencyName, v.Status == VisaStatus.InfoRequested ? v.InfoDueAt : v.ExpectedBy, true, false, v.CreatedAt, "/admin/visas"));

            var fares = await db.FlightEnquiries.AsNoTracking().Where(_ => PlatformRole.HandlesServiceIssues).Include(f => f.User)
                .Where(f => f.Status == FlightEnquiryStatus.New || f.Status == FlightEnquiryStatus.InProgress).OrderBy(f => f.CreatedAt).Take(100).ToListAsync();
            foreach (var f in fares)
                list.Add(new($"a-fare:{f.Id}", "Airline fare request", "Support", f.Status == FlightEnquiryStatus.New ? "Handle the fare request" : "Finish the fare request",
                    $"{f.From} → {f.To} · {f.FlightLabel}", $"Travel {f.TravelDate:dd MMM yyyy} · {f.Adults + f.Children + f.Infants} pax", f.Reference, f.User?.AgencyName ?? f.CustomerName,
                    f.CreatedAt.AddHours(2), f.Status == FlightEnquiryStatus.New && now > f.CreatedAt.AddHours(2), f.TravelDate < now.AddDays(3), f.CreatedAt, "/admin/flights"));

            // Correction requests are the supplier's to decide (24 Nov 2026); admins only get them in the old mode.
            var corrections = !PlatformRole.HandlesServiceIssues ? [] : await db.BookingCorrections.AsNoTracking().Include(c => c.Booking).Include(c => c.RequestedBy).Where(c => c.Status == "Pending").OrderBy(c => c.CreatedAt).Take(100).ToListAsync();
            foreach (var c in corrections)
                list.Add(new($"a-correction:{c.Id}", "Booking correction", "Support", "Approve or reject the correction", $"{c.Label}: \"{c.CurrentValue ?? "—"}\" → \"{c.NewValue ?? "—"}\"",
                    c.Reason, c.Booking.Reference, c.RequestedBy.AgencyName, c.CreatedAt.AddHours(24), now > c.CreatedAt.AddHours(24), false, c.CreatedAt, $"/admin/corrections?open={c.Id}"));
            var reports = await db.TicketReports.AsNoTracking().Where(r => r.Status == "Open").OrderBy(r => r.CreatedAt).Take(100).ToListAsync();
            foreach (var r in reports)
                list.Add(new($"a-ticketreport:{r.Id}", "Resale ticket reported", "Support", "Remove the listing, block the event or dismiss", r.EventName, r.Reason, r.Reference,
                    r.Organisation ?? r.ReporterName, r.CreatedAt.AddHours(24), now > r.CreatedAt.AddHours(24), false, r.CreatedAt, $"/admin/tickets?tab=reports"));
            var tickets = await db.SupportTickets.AsNoTracking().Include(t => t.User).Where(t => t.Status == RequestStatus.Pending).OrderBy(t => t.CreatedAt).Take(100).ToListAsync();
            foreach (var t in tickets)
            {
                // Premium / VIP agencies: shorter answer target and marked urgent (badge setting "support first").
                var pl = fast ? CustomerBadgeService.Label(bm.GetValueOrDefault(t.UserId)) : null;
                var due = t.CreatedAt.AddHours(pl != null ? h : 24);
                list.Add(new($"a-support:{t.Id}", pl != null ? $"Support ticket · ★ {pl}" : "Support ticket", "Support", "Reply to the support ticket", t.Subject, t.BookingReference, $"#{t.Id}", t.User.AgencyName,
                    due, now > due, pl != null, t.CreatedAt, "/admin/support"));
            }

            // MP4's own Airssist account: paid, but Airssist gave no clear answer → check in Airssist, then send again or cancel and refund.
            var airFailed = await db.AirssistBookings.AsNoTracking().Where(x => x.Mp4Account && x.Status == "Failed" && x.Uid == null).OrderBy(x => x.UpdatedAt).Take(50).ToListAsync();
            var afIds = airFailed.Select(x => x.BookingId).ToList();
            var afBookings = await db.Bookings.AsNoTracking().Include(b => b.Buyer).Where(b => afIds.Contains(b.Id) && b.Status == BookingStatus.Confirmed).ToDictionaryAsync(b => b.Id);
            foreach (var x in airFailed.Where(x => afBookings.ContainsKey(x.BookingId)))
                list.Add(new($"a-airfail:{x.Id}", "Airport service not sent", "Support", "Check in Airssist, then send again or cancel and refund", $"{x.PackageName} · {x.Airport} {x.ServiceTime:dd MMM yyyy, HH:mm}",
                    x.Error, afBookings[x.BookingId].Reference, afBookings[x.BookingId].Buyer.AgencyName, x.ServiceTime.AddHours(-6), now > x.ServiceTime.AddHours(-6), true, x.UpdatedAt, "/admin/supplier-apis?tab=airport"));

            // MP4's own Airportzo account: paid, but Airportzo gave no clear answer → check with Airportzo, then send again or cancel and refund.
            var azoFailed = await db.AirportzoBookings.AsNoTracking().Where(x => x.Mp4Account && x.Status == "Failed" && x.BookingNumber == null).OrderBy(x => x.UpdatedAt).Take(50).ToListAsync();
            var azfIds = azoFailed.Select(x => x.BookingId).ToList();
            var azfBookings = await db.Bookings.AsNoTracking().Include(b => b.Buyer).Where(b => azfIds.Contains(b.Id) && b.Status == BookingStatus.Confirmed).ToDictionaryAsync(b => b.Id);
            foreach (var x in azoFailed.Where(x => azfBookings.ContainsKey(x.BookingId)))
                list.Add(new($"a-azofail:{x.Id}", "Airport service not sent", "Support", "Check with Airportzo, then send again or cancel and refund", $"{x.PackageName} · {x.Airport} {x.ServiceTime:dd MMM yyyy, HH:mm}",
                    x.Error, azfBookings[x.BookingId].Reference, azfBookings[x.BookingId].Buyer.AgencyName, x.ServiceTime.AddHours(-6), now > x.ServiceTime.AddHours(-6), true, x.UpdatedAt, "/admin/supplier-apis?tab=airportzo"));

            // MP4's own Sports Events 365 account: no clear answer on the order, or the tickets are late / never came.
            var sp = await db.Sports365Orders.AsNoTracking().Where(x => x.Mp4Account && x.DeliveredAt == null && (x.Status == "Failed" || x.Status == "Ordered" || x.Status == "NotReceived"))
                .OrderBy(x => x.EventDate).Take(100).ToListAsync();
            var spIds = sp.Select(x => x.BookingId).ToList();
            var spBookings = await db.Bookings.AsNoTracking().Include(b => b.Buyer).Where(b => spIds.Contains(b.Id) && b.Status == BookingStatus.Confirmed).ToDictionaryAsync(b => b.Id);
            foreach (var x in sp.Where(x => spBookings.ContainsKey(x.BookingId)))
            {
                var bk = spBookings[x.BookingId];
                if (x.Status == "Failed")
                    list.Add(new($"a-sportsfail:{x.Id}", "Sports tickets not ordered", "Support", "Check with Sports Events 365, then order again or cancel and refund", $"{x.EventName} · {x.TicketCategory} × {x.Quantity}",
                        x.Error, bk.Reference, bk.Buyer.AgencyName, x.EventDate.AddDays(-3), now > x.EventDate.AddDays(-3), true, x.UpdatedAt, "/admin/supplier-apis?tab=sports365"));
                else if (now > Sports365Service.LateAt(x))
                    list.Add(new($"a-sportslate:{x.Id}", "Tickets not received", "Support", "Chase Sports Events 365 for the tickets", $"{x.EventName} · {x.EventDate:dd MMM yyyy}",
                        $"Order {x.BrokerOrderId}{(x.ExpectedDelivery is { } ed ? $", expected by {ed:dd MMM yyyy}" : "")}", bk.Reference, bk.Buyer.AgencyName, x.EventDate.AddDays(-1), true, true, x.UpdatedAt, "/admin/supplier-apis?tab=sports365"));
            }

            var signups = await db.Users.AsNoTracking().Where(u => u.Role == UserRole.Agent && u.Status == AccountStatus.Pending).OrderBy(u => u.CreatedAt).Take(100).ToListAsync();
            // What each one wants (sign-up interest, 11 Dec 2026), so the approver sees it without opening the agency.
            var wants = await interest.BriefAsync(signups.Select(u => u.Id).ToList());
            foreach (var u in signups)
                list.Add(new($"a-agency:{u.Id}", "New agency", "Support", "Approve or reject the agency", u.AgencyName,
                    string.Join(" · ", new[] { $"{u.FirstName} {u.LastName}".Trim(), u.City, wants.TryGetValue(u.Id, out var w) ? $"Wants: {w.Text}" : "Wants: not asked" }.Where(x => !string.IsNullOrWhiteSpace(x))), null, null,
                    u.CreatedAt.AddHours(24), now > u.CreatedAt.AddHours(24), false, u.CreatedAt, $"/admin/agents?open={u.Id}"));
        }

        if (support || finance)
        {
            var disputes = await db.TicketSales.AsNoTracking().Where(t => t.Status == TicketSaleStatus.Disputed).OrderBy(t => t.Id).Take(50).ToListAsync();
            foreach (var t in disputes)
                list.Add(new($"a-resale:{t.Id}", "Ticket resale dispute", support ? "Support" : "Finance", "Decide the dispute", $"Resale {t.Reference}", t.BuyerName, t.Reference, null,
                    null, false, true, t.CreatedAt, "/admin/tickets"));
        }

        if (finance)
        {
            var claims = await db.PaymentClaims.AsNoTracking().Where(_ => PlatformRole.HandlesServiceIssues).Include(c => c.Buyer).Include(c => c.Seller).Where(c => c.Status == PaymentClaimStatus.Disputed)
                .OrderBy(c => c.CreatedAt).Take(100).ToListAsync();
            foreach (var c in claims)
                list.Add(new($"a-claim:{c.Id}", "Manual payment disputed", "Finance", "Verify or reject the payment", $"{c.Currency} {c.Amount:N2} by {c.Method}",
                    null, c.Reference, $"{c.Buyer.AgencyName} → {c.Seller.AgencyName}", null, false, true, c.CreatedAt, "/admin/payments"));

            var plans = await db.PlanRequests.AsNoTracking().Include(r => r.User).Where(r => r.Status == RequestStatus.Pending).OrderBy(r => r.CreatedAt).Take(100).ToListAsync();
            foreach (var r in plans)
                list.Add(new($"a-plan:{r.Id}", "Plan request", "Finance", "Approve or reject the plan request", $"{r.CurrentPlan} → {r.RequestedPlan} ({r.Cycle})",
                    r.PaymentReference is { } pr ? $"{r.PaymentMode} · ref {pr}" : r.PaymentMode.ToString(), null, r.User.AgencyName, r.CreatedAt.AddHours(24),
                    now > r.CreatedAt.AddHours(24), false, r.CreatedAt, "/admin/plan-requests"));

            var payouts = await db.TicketSales.AsNoTracking().Where(t => t.Status == TicketSaleStatus.Completed && t.PayoutStatus == PayoutStatus.Pending)
                .OrderBy(t => t.Id).Take(100).ToListAsync();
            foreach (var t in payouts)
                list.Add(new($"a-payout:{t.Id}", "Resale payout", "Finance", "Pay out the seller", $"Resale {t.Reference}", $"{t.SellerPayout:N2} to the seller", t.Reference, null,
                    null, false, false, t.CreatedAt, "/admin/tickets"));

            var refunds = await db.Bookings.AsNoTracking().Where(_ => PlatformRole.HandlesServiceIssues).Include(b => b.Inventory).Include(b => b.Buyer).Include(b => b.Seller)
                .Where(b => b.RefundDisputedAt != null).OrderBy(b => b.RefundDisputedAt).Take(50).ToListAsync();
            foreach (var b in refunds)
                list.Add(new($"a-refund:{b.Id}", "Refund dispute", "Finance", "Check the refund", b.Inventory.Title, b.RefundDisputeNote, b.Reference,
                    $"{b.Buyer.AgencyName} ↔ {b.Seller.AgencyName}", null, false, true, b.RefundDisputedAt!.Value, $"/admin/bookings?q={b.Reference}"));

            // Airport services on MP4's own Airssist account: paid online, Airssist refused it → MP4 refunds the buyer (no automatic gateway refund).
            var airRefunds = await db.AirssistBookings.AsNoTracking().Where(x => x.Status == "RefundDue").OrderBy(x => x.UpdatedAt).Take(50).ToListAsync();
            var airIds = airRefunds.Select(x => x.BookingId).ToList();
            var airBookings = await db.Bookings.AsNoTracking().Include(b => b.Buyer).Where(b => airIds.Contains(b.Id)).ToDictionaryAsync(b => b.Id);
            foreach (var x in airRefunds.Where(x => airBookings.ContainsKey(x.BookingId)))
            {
                var b = airBookings[x.BookingId];
                list.Add(new($"a-airrefund:{x.Id}", "Airport service refund", "Finance", "Refund the buyer, then mark it refunded", $"{x.PackageName} · {x.Airport}",
                    $"{b.Currency} {b.PaidAmount:N2} paid online; Airssist could not book it", b.Reference, b.Buyer.AgencyName, x.UpdatedAt.AddHours(24), now > x.UpdatedAt.AddHours(24), true,
                    x.UpdatedAt, "/admin/supplier-apis?tab=airport"));
            }

            // Airportzo on MP4's own account: paid online, then refused or cancelled → MP4 refunds the buyer.
            var azoRefunds = await db.AirportzoBookings.AsNoTracking().Where(x => x.Status == "RefundDue").OrderBy(x => x.UpdatedAt).Take(50).ToListAsync();
            var azrIds = azoRefunds.Select(x => x.BookingId).ToList();
            var azrBookings = await db.Bookings.AsNoTracking().Include(b => b.Buyer).Where(b => azrIds.Contains(b.Id)).ToDictionaryAsync(b => b.Id);
            foreach (var x in azoRefunds.Where(x => azrBookings.ContainsKey(x.BookingId)))
            {
                var b = azrBookings[x.BookingId];
                list.Add(new($"a-azorefund:{x.Id}", "Airport service refund", "Finance", "Refund the buyer, then mark it refunded", $"{x.PackageName} · {x.Airport}",
                    $"{b.Currency} {b.PaidAmount:N2} paid online; Airportzo booking cancelled or refused" + (x.RefundedAmount != null ? $" (Airportzo refunds {x.Currency} {x.RefundedAmount:N2})" : ""),
                    b.Reference, b.Buyer.AgencyName, x.UpdatedAt.AddHours(24), now > x.UpdatedAt.AddHours(24), true, x.UpdatedAt, "/admin/supplier-apis?tab=airportzo"));
            }

            // Sports Events 365 on MP4's own account: paid online, the broker refused / cancelled → MP4 refunds the buyer.
            var spRefunds = await db.Sports365Orders.AsNoTracking().Where(x => x.Status == "RefundDue").OrderBy(x => x.UpdatedAt).Take(50).ToListAsync();
            var sprIds = spRefunds.Select(x => x.BookingId).ToList();
            var sprBookings = await db.Bookings.AsNoTracking().Include(b => b.Buyer).Where(b => sprIds.Contains(b.Id)).ToDictionaryAsync(b => b.Id);
            foreach (var x in spRefunds.Where(x => sprBookings.ContainsKey(x.BookingId)))
            {
                var b = sprBookings[x.BookingId];
                list.Add(new($"a-sportsrefund:{x.Id}", "Sports tickets refund", "Finance", "Refund the buyer, then mark it refunded", $"{x.EventName} · {x.TicketCategory} × {x.Quantity}",
                    $"{b.Currency} {b.PaidAmount:N2} paid online; Sports Events 365 could not supply it", b.Reference, b.Buyer.AgencyName, x.UpdatedAt.AddHours(24), now > x.UpdatedAt.AddHours(24), true,
                    x.UpdatedAt, "/admin/supplier-apis?tab=sports365"));
            }

            var overdue = await db.PlatformBills.AsNoTracking().Where(b => b.Status == PlatformBillStatus.Overdue).Select(b => new { b.DueAt, b.Amount }).ToListAsync();
            if (overdue.Count > 0)
            {
                var oldest = overdue.Min(b => b.DueAt);
                list.Add(new("a-bills", "Platform-fee bills", "Finance", "Chase the overdue fee bills", $"{overdue.Count} bill(s) overdue", $"{overdue.Sum(b => b.Amount):N2} in total",
                    null, null, oldest, true, false, oldest, "/admin/platform-fees"));
            }
        }

        if (super)
        {
            var ads = await db.AdCampaigns.AsNoTracking().Include(a => a.Advertiser).Where(a => a.Status == AdStatus.PendingApproval).OrderBy(a => a.CreatedAt).Take(50).ToListAsync();
            foreach (var a in ads)
                list.Add(new($"a-ad:{a.Id}", "Ad to approve", "Platform", "Approve or reject the ad", a.Name, null, null, a.Advertiser.AgencyName, null, false, false, a.CreatedAt, "/admin/ads"));

            var domains = await db.Portals.AsNoTracking().Include(p => p.Owner).Where(p => p.CustomDomain != null && p.CustomDomain != "" && !p.CustomDomainApproved)
                .OrderBy(p => p.Id).Take(50).ToListAsync();
            foreach (var p in domains)
                list.Add(new($"a-domain:{p.Id}", "Own domain", "Platform", "Check DNS, add SSL and approve", p.CustomDomain!, p.BrandName, p.Slug, p.Owner.AgencyName,
                    null, false, false, now, "/admin/portals"));
        }

        return list.OrderByDescending(i => i.Overdue).ThenByDescending(i => i.Urgent).ThenBy(i => i.DueAt ?? DateTime.MaxValue).ThenBy(i => i.CreatedAt).ToList();
    }

    // ---------------- Own tasks ----------------
    /// <summary>Admins can give a task to another admin; agencies keep their tasks to themselves.</summary>
    public async Task<List<TodoPersonDto>> PeopleAsync(int me)
    {
        if (!await IsAdminAsync(me)) return [];
        var admins = await db.Users.AsNoTracking().Where(u => u.Role == UserRole.Admin && u.Status == AccountStatus.Active).OrderBy(u => u.FirstName).ToListAsync();
        return admins.Select(u => new TodoPersonDto(u.Id, $"{u.FirstName} {u.LastName}".Trim() + (u.Id == me ? " (me)" : ""), AuditService.RoleName(u.AdminRole))).ToList();
    }

    private Task<bool> IsAdminAsync(int id) => db.Users.AnyAsync(u => u.Id == id && u.Role == UserRole.Admin);

    /// <summary>Who does the task: me, or (admins only) another active admin.</summary>
    private async Task<int> DoerAsync(int me, int? to)
    {
        if (to == null || to == me) return me;
        if (!await IsAdminAsync(me)) throw new AppException("Only the admin team can give tasks to others.", 403);
        if (!await db.Users.AnyAsync(u => u.Id == to && u.Role == UserRole.Admin && u.Status == AccountStatus.Active))
            throw new AppException("Pick someone from the admin team.");
        return to.Value;
    }

    private async Task TellAsync(int to, int from, string title, string text)
    {
        if (to == from) return;
        await notify.NotifyAsync(to, "todo.task", title, text, "/admin/todo", email: false);
        await db.SaveChangesAsync(); // the notification is saved with the caller's changes
    }

    private async Task<string> NameAsync(int id) => (await NamesAsync([id])).GetValueOrDefault(id) ?? "An admin";

    public async Task<TodoTaskDto> CreateAsync(int me, TodoTaskRequest r)
    {
        var doer = await DoerAsync(me, r.AssignToUserId);
        if (await db.TodoTasks.CountAsync(t => t.UserId == doer && t.DoneAt == null) >= 500) throw new AppException("There are 500 open tasks already. Finish or delete some first.");
        var t = new TodoTask { UserId = doer, CreatedById = doer == me ? null : me };
        Apply(t, r);
        await LinkStaffAsync(t, r);
        db.TodoTasks.Add(t);
        await db.SaveChangesAsync();
        Forget(me); Forget(doer);
        if (doer != me) await TellAsync(doer, me, "New task for you", $"{await NameAsync(me)} gave you a task: {t.Title}{(t.DueAt is { } d ? $" (due {await AgencyTime.FormatForAsync(db, doer, d)})" : "")}.");
        return Dto(t, DateTime.UtcNow, me, await NamesAsync([t.UserId, me]));
    }

    public async Task<TodoTaskDto> UpdateAsync(int me, int id, TodoTaskRequest r)
    {
        var t = await FindAsync(me, id);
        var before = t.UserId;
        // Hand it to another admin: the doer or the admin who gave it may do that.
        if (r.AssignToUserId != null && r.AssignToUserId != t.UserId)
        {
            t.UserId = await DoerAsync(me, r.AssignToUserId);
            t.CreatedById = t.UserId == me ? null : t.CreatedById ?? me;
        }
        var staffBefore = t.AssignedStaffId;
        Apply(t, r);
        await LinkStaffAsync(t, r);
        t.UpdatedAt = DateTime.UtcNow;
        // Staff SLA (26 Nov 2026): a task handed to another staff login keeps a history row (the reason comes from the Staff SLA hand-over).
        if (staffBefore != t.AssignedStaffId && await db.Users.AnyAsync(u => u.Id == t.UserId && u.Role == UserRole.Agent))
            db.StaffAssignments.Add(new StaffAssignment { AgencyId = t.UserId, Kind = StaffSlaService.KTodo, ItemId = t.Id, StaffId = t.AssignedStaffId ?? 0, PreviousStaffId = staffBefore ?? 0 });
        await db.SaveChangesAsync();
        Forget(me); Forget(before); Forget(t.UserId);
        if (t.UserId != before) await TellAsync(t.UserId, me, "New task for you", $"{await NameAsync(me)} gave you a task: {t.Title}.");
        return Dto(t, DateTime.UtcNow, me, await NamesAsync([t.UserId, t.CreatedById ?? 0]));
    }

    public async Task<TodoTaskDto> DoneAsync(int me, int id, bool done)
    {
        var t = await FindAsync(me, id);
        var was = t.DoneAt != null;
        t.DoneAt = done ? t.DoneAt ?? DateTime.UtcNow : null;
        t.UpdatedAt = DateTime.UtcNow;
        await db.SaveChangesAsync();
        Forget(t.UserId); if (t.CreatedById is { } by) Forget(by);
        if (done && !was && t.CreatedById is { } giver && giver != me) await TellAsync(giver, me, "Task done", $"{await NameAsync(me)} finished: {t.Title}.");
        return Dto(t, DateTime.UtcNow, me, await NamesAsync([t.UserId, t.CreatedById ?? 0]));
    }

    public async Task DeleteAsync(int me, int id)
    {
        var t = await FindAsync(me, id);
        db.TodoTasks.Remove(t);
        await db.SaveChangesAsync();
        Forget(t.UserId); if (t.CreatedById is { } by) Forget(by);
    }

    /// <summary>Agencies (Staff SLA): the task's staff login, chosen by id or a typed name matching an active staff login; else the owner.</summary>
    private async Task LinkStaffAsync(TodoTask t, TodoTaskRequest r)
    {
        if (!await db.Users.AnyAsync(u => u.Id == t.UserId && u.Role == UserRole.Agent)) return;
        if (r.AssignedStaffId is { } sid && sid > 0)
        {
            var s = await db.StaffMembers.AsNoTracking().FirstOrDefaultAsync(x => x.Id == sid && x.AgencyId == t.UserId && x.Active) ?? throw new AppException("Choose an active staff login.");
            t.AssignedStaffId = s.Id; t.AssignedTo = s.Name;
            return;
        }
        if (r.AssignedStaffId == 0) { t.AssignedStaffId = null; return; }
        t.AssignedStaffId = null;
        if (t.AssignedTo is { } typed)
        {
            var staff = await db.StaffMembers.AsNoTracking().Where(x => x.AgencyId == t.UserId && x.Active).Select(x => new { x.Id, x.Name }).ToListAsync();
            if (staff.FirstOrDefault(x => x.Name.Trim().Equals(typed.Trim(), StringComparison.OrdinalIgnoreCase)) is { } m) { t.AssignedStaffId = m.Id; t.AssignedTo = m.Name; }
        }
    }

    /// <summary>The doer and the admin who gave the task can both change it.</summary>
    private async Task<TodoTask> FindAsync(int me, int id) =>
        await db.TodoTasks.FirstOrDefaultAsync(t => t.Id == id && (t.UserId == me || t.CreatedById == me)) ?? throw new AppException("Not found", 404);

    private static void Apply(TodoTask t, TodoTaskRequest r)
    {
        var title = (r.Title ?? "").Trim();
        if (title.Length == 0) throw new AppException("Write what needs doing.");
        string? C(string? s, int max) => string.IsNullOrWhiteSpace(s) ? null : s.Trim()[..Math.Min(s.Trim().Length, max)];
        t.Title = C(title, 200)!;
        t.Notes = C(r.Notes, 2000);
        t.DueAt = r.DueAt;
        t.Priority = Math.Clamp(r.Priority ?? 2, 1, 3);
        t.AssignedTo = C(r.AssignedTo, 80);
        t.Reference = C(r.Reference, 60);
    }
}

[ApiController]
[Authorize]
[Route("api/todo")]
public class TodoController(TodoService todo) : ControllerBase
{
    [HttpGet] public async Task<TodoListDto> List([FromServices] AppDbContext db) => await todo.ListAsync(User.UserId(), await AgencyTime.WorkZoneAsync(db, User.UserId(), User.StaffId()));
    [HttpGet("count")] public async Task<TodoCountDto> Count([FromServices] AppDbContext db) => await todo.CountAsync(User.UserId(), await AgencyTime.WorkZoneAsync(db, User.UserId(), User.StaffId()));
    [HttpGet("people")] public Task<List<TodoPersonDto>> People() => todo.PeopleAsync(User.UserId());
    [HttpPost("tasks")] public Task<TodoTaskDto> Create(TodoTaskRequest r) => todo.CreateAsync(User.UserId(), r);
    [HttpPut("tasks/{id:int}")] public Task<TodoTaskDto> Update(int id, TodoTaskRequest r) => todo.UpdateAsync(User.UserId(), id, r);
    [HttpPost("tasks/{id:int}/done")] public Task<TodoTaskDto> Done(int id, [FromQuery] bool done = true) => todo.DoneAsync(User.UserId(), id, done);
    [HttpDelete("tasks/{id:int}")] public async Task<IActionResult> Delete(int id) { await todo.DeleteAsync(User.UserId(), id); return NoContent(); }
}
