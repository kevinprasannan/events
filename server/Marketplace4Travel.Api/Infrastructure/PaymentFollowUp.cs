using System.Globalization;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>
/// Payments follow-up (owner, 21 Nov 2026: "payment follow up screen"; chose "all of it, both sides" and automatic reminders with an admin switch).
/// Sellers see what to collect, buyers what to pay: bookings paid separately (with holiday payment milestones as instalments), credit accounts
/// (handshakes) and payment proofs waiting for approval. Sellers remind (manual + automatic), keep notes / promise dates and record part payments.
/// </summary>
public class PaymentNote
{
    public int Id { get; set; }
    public int SellerId { get; set; }
    public int BuyerId { get; set; }
    public int? BookingId { get; set; }
    public int? ConnectionId { get; set; }
    /// <summary>Who wrote it (null = the system). Notes are private to the writer's agency; reminders are seen by both sides.</summary>
    public int? AuthorId { get; set; }
    public PaymentNoteKind Kind { get; set; }
    public string Text { get; set; } = "";
    public DateTime? PromiseDate { get; set; }
    public decimal? Amount { get; set; }
    /// <summary>Automatic reminders: one per item, instalment and step ("auto:b:12:1:od3").</summary>
    public string? Key { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

public enum PaymentNoteKind { Note = 1, Reminder = 2, AutoReminder = 3, Received = 4 }

public record PayInstalmentDto(string Label, decimal Amount, DateTime? Due, decimal Paid, bool IsPaid, bool Overdue);
public record PayItemDto(
    string Key, string Kind, int? BookingId, int? ConnectionId, string? Reference, string Title, string? Category, int CounterpartyId, string Counterparty, string? Phone,
    string Currency, decimal Total, decimal Paid, decimal Outstanding, decimal DueNow, string? NextLabel, DateTime? NextDue, decimal NextAmount, int OverdueDays, string Bucket,
    DateTime? TravelDate, string? Status, List<PayInstalmentDto> Instalments, int? ProofId, decimal? ProofAmount, decimal? CreditLimit, DateTime? LastPaymentAt,
    DateTime? PromiseDate, string? LastNote, DateTime? LastReminderAt, int Reminders, string? PaymentLink,
    /// <summary>The open manual payment: "supplier" (level 1), "buyer" (level 2, old flow), "approve" (level 2 at the seller, new flow) or "disputed".</summary>
    string? ProofStage = null,
    /// <summary>Seller side, new flow: who marked it received (level 1).</summary>
    string? ProofBy = null);
public record PayTotalDto(string Currency, decimal Overdue, decimal Week, decimal Later, decimal NoDate, decimal Credit, decimal Total);
public record PayCountsDto(int Overdue, int Week, int Later, int NoDate, int Credit, int Proofs);
public record PayFollowDto(string Role, List<PayItemDto> Items, List<PayTotalDto> Totals, PayCountsDto Counts);
/// <summary>Money coming in / going out (3 Dec 2026): each open amount with its due date and the date it is expected (promise, else the due date moved by the
/// agency's usual delay with this agency, never before today). Basis: promise / habit / due / none.</summary>
public record ForecastRowDto(string Key, string Kind, int? BookingId, int? ConnectionId, string? Reference, string Title, int CounterpartyId, string Counterparty,
    string Currency, decimal Amount, DateTime? Due, DateTime? Expected, string Basis, int? HabitDays, bool Overdue, string Bucket);
public record ForecastBucketDto(string Key, string Label, DateTime? From, decimal Amount, int Count);
public record ForecastCurrencyDto(string Currency, decimal Total, decimal Overdue, decimal NoDate, decimal Next30, List<ForecastBucketDto> Buckets);
public record ForecastAgencyDto(int Id, string Name, string Currency, decimal Amount, decimal Overdue, DateTime? NextExpected, int? HabitDays, int Samples, int OnTimePct);
public record ForecastDto(string Role, DateTime Today, List<ForecastCurrencyDto> Currencies, List<ForecastAgencyDto> Agencies, List<ForecastRowDto> Rows);
public record PayNoteDto(int Id, string Kind, string Text, DateTime? PromiseDate, decimal? Amount, DateTime CreatedAt, bool Mine);
public record PayFollowSettingsDto(bool Auto, int DaysBefore, int OverdueEvery, int OverdueMax, bool WhatsApp, int CreditDays, bool NotifySeller);
public record PayNoteRequest(string Key, string? Text, DateTime? PromiseDate);
public record PayRemindRequest(string Key, string? Message);
public record PayReceivedRequest(string Key, decimal Amount, PaymentMode Via, string? Reference, string? Note, string? Reason = null);

public class PaymentFollowUpService(AppDbContext db, MarketService market, NotificationService notify, AuditService audit, ManualPayService manual)
{
    // ---------------- Instalments ----------------
    public record Inst(string Label, decimal Amount, DateTime? Due, decimal Paid);

    /// <summary>
    /// What is due when on a booking paid separately: the holiday's payment milestones (share of the total on confirmation or N days before
    /// departure), otherwise one payment due at PayBy / confirmation. Money received so far (PaidAmount) pays the instalments in order.
    /// </summary>
    public static List<Inst> Schedule(Booking b, PackageInfo? pkg, AccountTerms? terms = null)
    {
        var total = b.TotalAmount;
        var start = (b.ConfirmedAt ?? b.CreatedAt).Date;
        var list = new List<(string Label, decimal Amount, DateTime? Due)>();
        var ms = pkg?.Payments?.Where(m => m.Percent > 0).ToList();
        if (ms is { Count: > 1 } && Math.Abs(ms.Sum(m => m.Percent) - 100) < 0.01m)
        {
            decimal used = 0;
            for (var k = 0; k < ms.Count; k++)
            {
                var m = ms[k];
                var amt = k == ms.Count - 1 ? total - used : Math.Round(total * m.Percent / 100m, 2);
                used += amt;
                DateTime? due = m.DaysBefore == null ? start : b.TravelDate?.Date.AddDays(-m.DaysBefore.Value);
                if (due != null && due < b.CreatedAt.Date) due = b.CreatedAt.Date; // booked late: due at once
                list.Add(($"{m.Label} ({m.Percent.ToString("0.##", CultureInfo.InvariantCulture)}%)", amt, due));
            }
        }
        else
        {
            DateTime? due = b.PayBy?.Date ?? (b.Status == BookingStatus.Confirmed ? start : null);
            // The seller's payment days for this agency (3 Dec 2026): "pay within N days of booking / confirmation" or "N days before travel".
            if (b.PayBy == null && b.Status == BookingStatus.Confirmed && terms is { Kind: "Booking", HasDue: true } && terms.DueOf(b.CreatedAt, b.ConfirmedAt, b.TravelDate) is { } td) due = td;
            if (due != null && b.TravelDate != null && due > b.TravelDate.Value.Date) due = b.TravelDate.Value.Date;
            list.Add(("Full payment", total, due));
        }
        var left = b.PaymentStatus == BookingPaymentStatus.Paid ? total : b.PaidAmount;
        var res = new List<Inst>();
        foreach (var (label, amt, due) in list)
        {
            var p = Math.Min(amt, Math.Max(0, left));
            left -= p;
            res.Add(new Inst(label, amt, due, p));
        }
        return res;
    }

    /// <summary>Money received on a booking paid separately (part or all). Returns true when the booking is now fully paid.</summary>
    public static bool ApplyPayment(Booking b, decimal amount, PaymentMode via, string? reference)
    {
        b.PaidAmount = Math.Min(b.TotalAmount, Math.Round(b.PaidAmount + amount, 2));
        b.PaidVia = via;
        b.PaymentReference = reference ?? b.PaymentReference;
        if (b.TotalAmount - b.PaidAmount < 0.5m)
        {
            b.PaidAmount = b.TotalAmount;
            b.PaymentStatus = BookingPaymentStatus.Paid;
            b.PaidAt = DateTime.UtcNow;
            return true;
        }
        return false;
    }

    public static decimal Outstanding(Booking b) => b.PaymentStatus == BookingPaymentStatus.Paid ? 0 : Math.Max(0, b.TotalAmount - b.PaidAmount);

    private async Task<Dictionary<int, PackageInfo?>> PackagesAsync(IEnumerable<Inventory> invs)
    {
        // Resale listings carry no package of their own: use the original listing's (walk up the chain).
        var res = new Dictionary<int, PackageInfo?>();
        foreach (var inv in invs.DistinctBy(i => i.Id))
        {
            var cur = inv; var guard = 0;
            while (cur.PackageJson == null && cur.SourceInventoryId != null && guard++ < 12)
            {
                var up = await db.Inventories.AsNoTracking().FirstOrDefaultAsync(x => x.Id == cur.SourceInventoryId);
                if (up == null) break;
                cur = up;
            }
            res[inv.Id] = Packages.Parse(cur.PackageJson);
        }
        return res;
    }

    /// <summary>The seller's payment terms for each buyer–seller pair of these bookings (3 Dec 2026).</summary>
    private async Task<Dictionary<(int, int), AccountTerms>> TermsAsync(List<Booking> bookings)
    {
        var buyers = bookings.Select(b => b.BuyerId).Distinct().ToList();
        var sellers = bookings.Select(b => b.SellerId).Distinct().ToList();
        var rows = await db.Connections.AsNoTracking().Where(c => c.TermsJson != null && buyers.Contains(c.BuyerId) && sellers.Contains(c.SellerId))
            .Select(c => new { c.BuyerId, c.SellerId, c.TermsJson }).ToListAsync();
        return rows.ToDictionary(r => (r.BuyerId, r.SellerId), r => AccountTerms.Parse(r.TermsJson));
    }

    private static string Bucket(DateTime? due, DateTime today) => due == null ? "nodate" : due < today ? "overdue" : due <= today.AddDays(7) ? "week" : "later";

    // ---------------- The list ----------------
    public async Task<PayFollowDto> ListAsync(int me, string role)
    {
        var collect = role != "pay";
        var today = AgencyTime.Today(await AgencyTime.ZoneAsync(db, me)); // the viewer's own day (India / Dubai / US time)
        var items = new List<PayItemDto>();

        var bookings = await db.Bookings.AsNoTracking().Include(b => b.Buyer).Include(b => b.Seller).Include(b => b.Inventory)
            .Where(b => (collect ? b.SellerId == me : b.BuyerId == me) && b.PaymentMethod == BookingPaymentMethod.Direct && b.PaymentStatus != BookingPaymentStatus.Paid
                        && (b.Status == BookingStatus.Pending || b.Status == BookingStatus.Confirmed) && b.Source != BookingSource.InHouse)
            .OrderBy(b => b.TravelDate).Take(500).ToListAsync();
        // A Request only booking the seller hasn't answered yet isn't "to pay" for the buyer (owner, 24 Nov 2026).
        if (!collect) bookings = bookings.Where(b => !MarketService.AwaitingSellerAnswer(b, b.Inventory.BookingMode)).ToList();
        var conns = await db.Connections.AsNoTracking().Include(c => c.Buyer).Include(c => c.Seller)
            .Where(c => (collect ? c.SellerId == me : c.BuyerId == me) && c.CreditUsed > 0).ToListAsync();

        var bIds = bookings.Select(b => b.Id).ToList();
        var cIds = conns.Select(c => c.Id).ToList();
        var claims = await db.PaymentClaims.AsNoTracking()
            .Where(c => ManualPayService.Open.Contains(c.Status) && ((c.BookingId != null && bIds.Contains(c.BookingId.Value)) || (c.ConnectionId != null && cIds.Contains(c.ConnectionId.Value))))
            .OrderByDescending(c => c.Id)
            .ToListAsync();
        var notes = await db.PaymentNotes.AsNoTracking()
            .Where(n => (n.BookingId != null && bIds.Contains(n.BookingId.Value)) || (n.ConnectionId != null && cIds.Contains(n.ConnectionId.Value)))
            .OrderByDescending(n => n.CreatedAt).ToListAsync();
        var lastPay = await db.LedgerEntries.AsNoTracking().Where(l => cIds.Contains(l.ConnectionId) && l.Type == LedgerEntryType.Payment)
            .GroupBy(l => l.ConnectionId).Select(g => new { g.Key, At = g.Max(x => x.CreatedAt) }).ToDictionaryAsync(x => x.Key, x => x.At);
        var pkgs = await PackagesAsync(bookings.Select(b => b.Inventory));
        var terms = await TermsAsync(bookings);
        // Credit accounts with payment terms: the earliest due among their open bookings decides the group (3 Dec 2026).
        var creditOpen = await db.Bookings.AsNoTracking().Where(b => b.ConnectionId != null && cIds.Contains(b.ConnectionId.Value) && b.PaymentMethod == BookingPaymentMethod.Credit
                && (b.Status == BookingStatus.Pending || b.Status == BookingStatus.Confirmed) && b.TotalAmount - b.CreditPaid > 0.005m)
            .Select(b => new { b.ConnectionId, b.CreatedAt, b.ConfirmedAt, b.TravelDate, Left = b.TotalAmount - b.CreditPaid }).ToListAsync();

        (DateTime? Promise, string? Note, DateTime? Reminded, int Count) Follow(Func<PaymentNote, bool> of)
        {
            var mine = notes.Where(of).ToList();
            var own = mine.Where(n => n.AuthorId == me || (collect && n.AuthorId == null)).ToList();
            var reminders = mine.Where(n => n.Kind is PaymentNoteKind.Reminder or PaymentNoteKind.AutoReminder).ToList();
            return (own.FirstOrDefault(n => n.PromiseDate != null)?.PromiseDate, own.FirstOrDefault(n => n.Kind == PaymentNoteKind.Note)?.Text,
                reminders.FirstOrDefault()?.CreatedAt, reminders.Count);
        }

        foreach (var b in bookings)
        {
            var sch = Schedule(b, pkgs.GetValueOrDefault(b.InventoryId), terms.GetValueOrDefault((b.BuyerId, b.SellerId)));
            var next = sch.FirstOrDefault(i => i.Paid < i.Amount);
            var outstanding = Outstanding(b);
            var dueNow = sch.Where(i => i.Due != null && i.Due <= today).Sum(i => i.Amount - i.Paid);
            var od = next?.Due != null && next.Due < today ? (today - next.Due.Value).Days : 0;
            var claim = claims.FirstOrDefault(c => c.BookingId == b.Id);
            var f = Follow(n => n.BookingId == b.Id);
            var other = collect ? b.Buyer : b.Seller;
            items.Add(new PayItemDto($"b:{b.Id}", "booking", b.Id, b.ConnectionId, b.Reference, b.Inventory.Title, b.Inventory.Category.ToString(), other.Id, other.AgencyName,
                collect ? other.Phone : null, b.Currency, b.TotalAmount, b.TotalAmount - outstanding, outstanding, dueNow, next?.Label, next?.Due, next == null ? 0 : next.Amount - next.Paid, od,
                Bucket(next?.Due, today), b.TravelDate, b.Status.ToString(),
                sch.Select(i => new PayInstalmentDto(i.Label, i.Amount, i.Due, i.Paid, i.Paid >= i.Amount, i.Paid < i.Amount && i.Due != null && i.Due < today)).ToList(),
                claim?.Id, claim?.ReceivedAmount ?? claim?.Amount, null, null, f.Promise, f.Note, f.Reminded, f.Count, b.PaymentLink, StageOf(claim), collect ? claim?.Level1By : null));
        }
        foreach (var c in conns)
        {
            var claim = claims.FirstOrDefault(x => x.ConnectionId == c.Id);
            var f = Follow(n => n.ConnectionId == c.Id);
            var other = collect ? c.Buyer : c.Seller;
            var t = AccountTerms.Parse(c.TermsJson);
            var dues = t.HasDue ? creditOpen.Where(x => x.ConnectionId == c.Id).Select(x => (Due: t.DueOf(x.CreatedAt, x.ConfirmedAt, x.TravelDate), x.Left)).Where(x => x.Due != null).ToList() : [];
            DateTime? cNext = dues.Count > 0 ? dues.Min(x => x.Due) : null;
            var cOver = dues.Where(x => x.Due < today).Sum(x => x.Left);
            var cNextAmt = cNext == null ? c.CreditUsed : cNext < today ? cOver : dues.Where(x => x.Due == cNext).Sum(x => x.Left);
            items.Add(new PayItemDto($"c:{c.Id}", "credit", null, c.Id, null, AccountTerms.Describe(t) is { } tt ? $"Credit account · {tt}" : "Credit account", null, other.Id, other.AgencyName, collect ? other.Phone : null,
                "INR", c.CreditUsed, 0, c.CreditUsed, cOver, cNext != null ? (cNext < today ? "Overdue on the account" : "Next due on the account") : null, cNext, cNextAmt,
                cNext != null && cNext < today ? (today - cNext.Value).Days : 0, cNext != null ? Bucket(cNext, today) : "credit", null, c.Status.ToString(), [], claim?.Id, claim?.ReceivedAmount ?? claim?.Amount, c.CreditLimit,
                lastPay.TryGetValue(c.Id, out var lp) ? lp : null, f.Promise, f.Note, f.Reminded, f.Count, null, StageOf(claim), collect ? claim?.Level1By : null));
        }

        var order = new Dictionary<string, int> { ["overdue"] = 0, ["week"] = 1, ["later"] = 2, ["nodate"] = 3, ["credit"] = 4 };
        items = items.OrderBy(i => order[i.Bucket]).ThenByDescending(i => i.OverdueDays).ThenBy(i => i.NextDue ?? DateTime.MaxValue).ThenByDescending(i => i.Outstanding).ToList();
        var totals = items.GroupBy(i => i.Currency).Select(g => new PayTotalDto(g.Key,
            g.Where(i => i.Bucket == "overdue").Sum(i => i.DueNow),
            g.Where(i => i.Bucket == "week").Sum(i => i.NextAmount),
            g.Where(i => i.Bucket == "later").Sum(i => i.NextAmount),
            g.Where(i => i.Bucket == "nodate").Sum(i => i.Outstanding),
            g.Where(i => i.Kind == "credit").Sum(i => i.Outstanding),
            g.Sum(i => i.Outstanding))).OrderByDescending(t => t.Total).ToList();
        var counts = new PayCountsDto(items.Count(i => i.Bucket == "overdue"), items.Count(i => i.Bucket == "week"), items.Count(i => i.Bucket == "later"),
            items.Count(i => i.Bucket == "nodate"), items.Count(i => i.Bucket == "credit"), items.Count(i => i.ProofId != null));
        return new PayFollowDto(collect ? "collect" : "pay", items, totals, counts);
    }

    // ---------------- Forecast: when the money comes in / goes out (owner, 3 Dec 2026: "payment prediction when i get") ----------------
    /// <summary>How late this agency usually pays the other (days after the due date; from bookings paid separately with a pay-by date, last 12 months).</summary>
    private async Task<Dictionary<int, (int Days, int Samples, int OnTimePct)>> HabitsAsync(int me, bool collect, DateTime today)
    {
        var since = today.AddDays(-365);
        var paid = await db.Bookings.AsNoTracking()
            .Where(b => (collect ? b.SellerId == me : b.BuyerId == me) && b.BuyerId != b.SellerId && b.PaymentStatus == BookingPaymentStatus.Paid && b.PayBy != null && b.PaidAt != null && b.PaidAt >= since)
            .Select(b => new { Other = collect ? b.BuyerId : b.SellerId, b.PayBy, b.PaidAt }).ToListAsync();
        return paid.GroupBy(x => x.Other).ToDictionary(g => g.Key, g =>
        {
            var d = g.Select(x => (x.PaidAt!.Value.Date - x.PayBy!.Value.Date).TotalDays).ToList();
            var avg = (int)Math.Round(d.Average());
            return (Math.Clamp(avg, -30, 90), d.Count, (int)Math.Round(100.0 * d.Count(x => x <= 0) / d.Count));
        });
    }

    public async Task<ForecastDto> ForecastAsync(int me, string role)
    {
        var collect = role != "pay";
        var today = AgencyTime.Today(await AgencyTime.ZoneAsync(db, me));
        var habits = await HabitsAsync(me, collect, today);
        var rows = new List<ForecastRowDto>();

        // 1. Bookings paid separately: each unpaid instalment (holiday milestones, per-booking payment terms), confirmed bookings only.
        var bookings = await db.Bookings.AsNoTracking().Include(b => b.Buyer).Include(b => b.Seller).Include(b => b.Inventory)
            .Where(b => (collect ? b.SellerId == me : b.BuyerId == me) && b.PaymentMethod == BookingPaymentMethod.Direct && b.PaymentStatus != BookingPaymentStatus.Paid
                        && b.Status == BookingStatus.Confirmed && b.Source != BookingSource.InHouse)
            .OrderBy(b => b.TravelDate).Take(1000).ToListAsync();
        var pkgs = await PackagesAsync(bookings.Select(b => b.Inventory));
        var terms = await TermsAsync(bookings);
        var bIds = bookings.Select(b => b.Id).ToList();
        var conns = await db.Connections.AsNoTracking().Include(c => c.Buyer).Include(c => c.Seller)
            .Where(c => (collect ? c.SellerId == me : c.BuyerId == me) && c.CreditUsed > 0).ToListAsync();
        var cIds = conns.Select(c => c.Id).ToList();
        // Promise dates written by this agency (the latest, still to come).
        var promises = (await db.PaymentNotes.AsNoTracking()
                .Where(n => n.PromiseDate != null && (n.AuthorId == me || (collect && n.AuthorId == null))
                            && ((n.BookingId != null && bIds.Contains(n.BookingId.Value)) || (n.ConnectionId != null && cIds.Contains(n.ConnectionId.Value))))
                .OrderByDescending(n => n.CreatedAt).Select(n => new { n.BookingId, n.ConnectionId, n.PromiseDate }).ToListAsync());
        DateTime? Promise(int? bookingId, int? connId) =>
            promises.FirstOrDefault(p => (bookingId != null && p.BookingId == bookingId) || (connId != null && p.ConnectionId == connId))?.PromiseDate?.Date is { } d && d >= today ? d : null;

        ForecastRowDto Row(string key, string kind, int? bookingId, int? connId, string? reference, string title, User other, string currency, decimal amount, DateTime? due)
        {
            var habit = habits.TryGetValue(other.Id, out var h) && h.Samples >= 2 ? h.Days : (int?)null;
            DateTime? expected; string basis;
            if (Promise(bookingId, connId) is { } pr) { expected = pr; basis = "promise"; }
            else if (due == null) { expected = null; basis = "none"; }
            else if (habit is { } hd && hd != 0) { expected = due.Value.Date.AddDays(hd); basis = "habit"; }
            else { expected = due.Value.Date; basis = "due"; }
            if (expected != null && expected < today) expected = today;
            var overdue = due != null && due.Value.Date < today;
            return new ForecastRowDto(key, kind, bookingId, connId, reference, title, other.Id, other.AgencyName, currency, amount, due?.Date, expected, basis, habit, overdue, "");
        }

        foreach (var b in bookings)
        {
            var other = collect ? b.Buyer : b.Seller;
            var sch = Schedule(b, pkgs.GetValueOrDefault(b.InventoryId), terms.GetValueOrDefault((b.BuyerId, b.SellerId)));
            var k = 0;
            foreach (var i in sch.Where(i => i.Paid < i.Amount))
                rows.Add(Row($"b:{b.Id}:{k++}", "booking", b.Id, b.ConnectionId, b.Reference, sch.Count > 1 ? $"{b.Inventory.Title} · {i.Label}" : b.Inventory.Title, other, b.Currency, i.Amount - i.Paid,
                    i.Due ?? b.PayBy));
        }

        // 2. Credit accounts: each open credit booking with its due date from the account's payment terms; the rest of the balance has no date.
        var open = await db.Bookings.AsNoTracking().Include(b => b.Inventory)
            .Where(b => b.ConnectionId != null && cIds.Contains(b.ConnectionId.Value) && b.PaymentMethod == BookingPaymentMethod.Credit
                        && (b.Status == BookingStatus.Pending || b.Status == BookingStatus.Confirmed) && b.TotalAmount - b.CreditPaid > 0.005m)
            .Select(b => new { b.Id, b.ConnectionId, b.Reference, Title = b.Inventory.Title, b.Currency, b.CreatedAt, b.ConfirmedAt, b.TravelDate, Left = b.TotalAmount - b.CreditPaid }).ToListAsync();
        foreach (var c in conns)
        {
            var other = collect ? c.Buyer : c.Seller;
            var t = AccountTerms.Parse(c.TermsJson);
            var mine = open.Where(x => x.ConnectionId == c.Id).ToList();
            foreach (var x in mine)
                rows.Add(Row($"cb:{x.Id}", "credit", x.Id, c.Id, x.Reference, $"{x.Title} (credit)", other, x.Currency, x.Left, t.HasDue ? t.DueOf(x.CreatedAt, x.ConfirmedAt, x.TravelDate) : null));
            var rest = c.CreditUsed - mine.Sum(x => x.Left);
            if (rest > 0.5m)
                rows.Add(Row($"c:{c.Id}", "credit", null, c.Id, null, "Credit account balance", other, AgencyAccountService.CurrencyOf(c.Seller), rest, null));
        }

        // Buckets: overdue (by due date), this week and the next 7 weeks (Monday to Sunday, by expected date), later, no date.
        var monday = today.AddDays(-(((int)today.DayOfWeek + 6) % 7));
        string BucketOf(ForecastRowDto r) => r.Overdue && r.Basis != "promise" ? "overdue" : r.Expected is not { } e ? "nodate" : e >= monday.AddDays(56) ? "later" : $"w{(int)((e - monday).TotalDays / 7)}";
        rows = rows.Select(r => r with { Bucket = BucketOf(r) }).OrderBy(r => r.Bucket == "overdue" ? 0 : r.Bucket == "nodate" ? 2 : 1).ThenBy(r => r.Expected ?? DateTime.MaxValue).ThenByDescending(r => r.Amount).ToList();
        var currencies = rows.GroupBy(r => r.Currency).Select(g =>
        {
            var list = new List<ForecastBucketDto> { new("overdue", "Overdue", null, g.Where(r => r.Bucket == "overdue").Sum(r => r.Amount), g.Count(r => r.Bucket == "overdue")) };
            for (var w = 0; w < 8; w++)
            {
                var k = $"w{w}"; var from = monday.AddDays(7 * w);
                list.Add(new ForecastBucketDto(k, w == 0 ? "This week" : w == 1 ? "Next week" : $"{from:dd MMM}", from, g.Where(r => r.Bucket == k).Sum(r => r.Amount), g.Count(r => r.Bucket == k)));
            }
            list.Add(new ForecastBucketDto("later", "Later", monday.AddDays(56), g.Where(r => r.Bucket == "later").Sum(r => r.Amount), g.Count(r => r.Bucket == "later")));
            list.Add(new ForecastBucketDto("nodate", "No date", null, g.Where(r => r.Bucket == "nodate").Sum(r => r.Amount), g.Count(r => r.Bucket == "nodate")));
            return new ForecastCurrencyDto(g.Key, g.Sum(r => r.Amount), list[0].Amount, list[^1].Amount,
                g.Where(r => r.Bucket == "overdue" || (r.Expected != null && r.Expected <= today.AddDays(30))).Sum(r => r.Amount), list);
        }).OrderByDescending(c => c.Total).ToList();
        var agencies = rows.GroupBy(r => (r.CounterpartyId, r.Currency)).Select(g =>
        {
            var h = habits.TryGetValue(g.Key.CounterpartyId, out var x) ? x : (0, 0, 0);
            return new ForecastAgencyDto(g.Key.CounterpartyId, g.First().Counterparty, g.Key.Currency, g.Sum(r => r.Amount), g.Where(r => r.Bucket == "overdue").Sum(r => r.Amount),
                g.Where(r => r.Expected != null).Min(r => r.Expected), h.Item2 >= 2 ? h.Item1 : null, h.Item2, h.Item3);
        }).OrderByDescending(a => a.Overdue).ThenByDescending(a => a.Amount).ToList();
        return new ForecastDto(collect ? "collect" : "pay", today, currencies, agencies, rows.Take(500).ToList());
    }

    public async Task<object> SummaryAsync(int me)
    {
        var c = await ListAsync(me, "collect");
        var p = await ListAsync(me, "pay");
        return new { collectOverdue = c.Counts.Overdue, collectProofs = c.Items.Count(i => i.ProofStage is "supplier" or "approve"), collectApprove = c.Items.Count(i => i.ProofStage == "approve"), payOverdue = p.Counts.Overdue, payWeek = p.Counts.Week,
            payConfirm = p.Items.Count(i => i.ProofStage == "buyer") };
    }

    // ---------------- Item lookup ----------------
    private async Task<(Booking? B, Connection? C)> ItemAsync(string key, int me, bool sellerOnly)
    {
        var parts = key.Split(':');
        if (parts.Length != 2 || !int.TryParse(parts[1], out var id)) throw new AppException("Not found", 404);
        if (parts[0] == "b")
        {
            var b = await db.Bookings.Include(x => x.Buyer).Include(x => x.Seller).Include(x => x.Inventory).FirstOrDefaultAsync(x => x.Id == id && (x.SellerId == me || (!sellerOnly && x.BuyerId == me)))
                    ?? throw new AppException("Not found", 404);
            return (b, null);
        }
        if (parts[0] == "c")
        {
            var c = await db.Connections.Include(x => x.Buyer).Include(x => x.Seller).FirstOrDefaultAsync(x => x.Id == id && (x.SellerId == me || (!sellerOnly && x.BuyerId == me)))
                    ?? throw new AppException("Not found", 404);
            return (null, c);
        }
        throw new AppException("Not found", 404);
    }

    public async Task<List<PayNoteDto>> NotesAsync(int me, string key)
    {
        var (b, c) = await ItemAsync(key, me, false);
        var isSeller = (b?.SellerId ?? c!.SellerId) == me;
        var q = db.PaymentNotes.AsNoTracking().Where(n => b != null ? n.BookingId == b.Id : n.ConnectionId == c!.Id);
        // Private notes stay with their writer; reminders and payments received are seen by both sides.
        var list = await q.OrderByDescending(n => n.CreatedAt).Take(100).ToListAsync();
        return list.Where(n => n.Kind != PaymentNoteKind.Note || n.AuthorId == me || (isSeller && n.AuthorId == null))
            .Select(n => new PayNoteDto(n.Id, n.Kind.ToString(), n.Text, n.PromiseDate, n.Amount, n.CreatedAt, n.AuthorId == me)).ToList();
    }

    public async Task NoteAsync(int me, PayNoteRequest r)
    {
        var (b, c) = await ItemAsync(r.Key, me, false);
        var text = (r.Text ?? "").Trim();
        if (text.Length == 0 && r.PromiseDate == null) throw new AppException("Write a note or choose a promised date.");
        if (text.Length > 1000) text = text[..1000];
        if (r.PromiseDate != null && r.PromiseDate.Value.Date < DateTime.UtcNow.Date.AddDays(-1)) throw new AppException("The promised date can't be in the past.");
        db.PaymentNotes.Add(new PaymentNote
        {
            SellerId = b?.SellerId ?? c!.SellerId, BuyerId = b?.BuyerId ?? c!.BuyerId, BookingId = b?.Id, ConnectionId = c?.Id, AuthorId = me, Kind = PaymentNoteKind.Note,
            Text = text.Length > 0 ? text : $"Promised to pay by {r.PromiseDate:dd MMM yyyy}", PromiseDate = r.PromiseDate?.Date,
        });
        await db.SaveChangesAsync();
    }

    private string DueText(Booking b, PackageInfo? pkg, DateTime? onDay = null)
    {
        var today = onDay ?? (b.Buyer != null ? AgencyTime.Today(AgencyTime.ZoneOf(b.Buyer)) : DateTime.UtcNow.Date);
        var next = Schedule(b, pkg).FirstOrDefault(i => i.Paid < i.Amount);
        if (next == null) return $"{b.Currency} {Outstanding(b):N0}";
        var amt = $"{b.Currency} {next.Amount - next.Paid:N0}";
        return next.Due == null ? $"{amt} ({next.Label})"
            : next.Due < today ? $"{amt} ({next.Label}), overdue since {next.Due:dd MMM yyyy}"
            : next.Due == today ? $"{amt} ({next.Label}), due today" : $"{amt} ({next.Label}), due {next.Due:dd MMM yyyy}";
    }

    /// <summary>Seller reminds the buyer (bell, email, SMS / WhatsApp). Manual reminders: once every 6 hours per item.</summary>
    public async Task RemindAsync(int me, PayRemindRequest r)
    {
        var (b, c) = await ItemAsync(r.Key, me, true);
        var since = DateTime.UtcNow.AddHours(-6);
        if (await db.PaymentNotes.AnyAsync(n => (b != null ? n.BookingId == b.Id : n.ConnectionId == c!.Id) && n.Kind == PaymentNoteKind.Reminder && n.CreatedAt > since))
            throw new AppException("You reminded this buyer in the last 6 hours. Try again later or call them.");
        var extra = string.IsNullOrWhiteSpace(r.Message) ? "" : $" Note: {r.Message.Trim()[..Math.Min(300, r.Message.Trim().Length)]}";
        string text;
        if (b != null)
        {
            if (Outstanding(b) <= 0) throw new AppException("This booking is already paid.");
            var pkg = (await PackagesAsync([b.Inventory])).GetValueOrDefault(b.InventoryId);
            text = $"{b.Seller.AgencyName} reminds you to pay {DueText(b, pkg)} for {b.Reference} ({b.Inventory.Title}).{extra}";
            await notify.NotifyAsync(b.BuyerId, "payment.reminder", "Payment reminder", text, "/app/payments?tab=pay", email: true, sms: true, whatsapp: true,
                facts: [new("Booking", b.Reference), new("Product", b.Inventory.Title), new("Amount", DueText(b, pkg)), new("Pay to", b.Seller.AgencyName)]);
        }
        else
        {
            if (c!.CreditUsed <= 0) throw new AppException("Nothing is outstanding on this credit account.");
            text = $"{c.Seller.AgencyName} reminds you to settle INR {c.CreditUsed:N0} on your credit account.{extra}";
            await notify.NotifyAsync(c.BuyerId, "payment.reminder", "Payment reminder", text, "/app/payments?tab=pay", email: true, sms: true, whatsapp: true);
        }
        db.PaymentNotes.Add(new PaymentNote { SellerId = me, BuyerId = b?.BuyerId ?? c!.BuyerId, BookingId = b?.Id, ConnectionId = c?.Id, AuthorId = me, Kind = PaymentNoteKind.Reminder, Text = text[..Math.Min(1000, text.Length)] });
        await audit.LogAsync(AuditCategory.Money, "payment.reminder", $"Payment reminder sent to {(b?.Buyer ?? c!.Buyer).AgencyName}", me, actorName: (b?.Seller ?? c!.Seller).AgencyName, actorRole: "Agent", actorUserId: me,
            entityType: b != null ? "Booking" : "Connection", entityId: (b?.Id ?? c!.Id).ToString());
        await db.SaveChangesAsync();
    }

    /// <summary>Seller records money received: part of a booking (an instalment) or a payment on the credit account.</summary>
    /// <summary>Returns true when it counts at once; false when it waits for the buyer agency (two-level verification).</summary>
    public async Task<bool> ReceivedAsync(int me, PayReceivedRequest r) => (await ReceivedFlowAsync(me, r)).Counted;

    /// <summary>As <see cref="ReceivedAsync"/>, plus the flow of the recorded payment ("New" = waits for approval at the seller, "Old" = waits for the buyer).</summary>
    public async Task<(bool Counted, string Flow)> ReceivedFlowAsync(int me, PayReceivedRequest r)
    {
        lastFlow = "Old";
        var counted = await ReceivedCoreAsync(me, r);
        return (counted, lastFlow);
    }
    private string lastFlow = "Old";

    private async Task<bool> ReceivedCoreAsync(int me, PayReceivedRequest r)
    {
        var (b, c) = await ItemAsync(r.Key, me, true);
        var amount = Math.Round(r.Amount, 2);
        if (amount <= 0) throw new AppException("Enter the amount received.");
        var reference = string.IsNullOrWhiteSpace(r.Reference) ? null : r.Reference.Trim()[..Math.Min(100, r.Reference.Trim().Length)];
        string text;
        if (b != null)
        {
            if (b.PaymentMethod != BookingPaymentMethod.Direct) throw new AppException("This booking is not paid separately.");
            if (b.Status is BookingStatus.Cancelled or BookingStatus.Rejected) throw new AppException("This booking is closed.");
            var left = Outstanding(b);
            if (left <= 0) throw new AppException("This booking is already paid.");
            if (amount > left + 0.5m) throw new AppException($"Only {b.Currency} {left:N2} is outstanding on this booking.");
            var claim = await manual.RecordBySellerAsync(me, b, null, amount, r.Via, reference, r.Note, r.Reason);
            lastFlow = claim.Flow;
            if (claim.Status != PaymentClaimStatus.Approved) return false;
            var full = b.PaymentStatus == BookingPaymentStatus.Paid;
            text = full ? $"Received {b.Currency} {amount:N2}: {b.Reference} is fully paid." : $"Received {b.Currency} {amount:N2}; {b.Currency} {Outstanding(b):N2} still to pay.";
            await notify.NotifyAsync(b.BuyerId, "booking.paid", full ? "Payment received by seller" : "Part payment received",
                $"{b.Seller.AgencyName}: {text} ({b.Inventory.Title})", "/app/payments?tab=pay");
        }
        else
        {
            if (amount > AgencyAccountService.MaxPayment(c!)) throw new AppException($"Amount is more than the outstanding balance (INR {c!.CreditUsed:N2}).");
            var claim = await manual.RecordBySellerAsync(me, null, c, amount, r.Via, reference, r.Note, r.Reason);
            lastFlow = claim.Flow;
            if (claim.Status != PaymentClaimStatus.Approved) return false;
            text = $"Received INR {amount:N2} on the credit account; INR {c.CreditUsed:N2} outstanding.";
            await notify.NotifyAsync(c.BuyerId, "credit.payment", "Payment recorded", $"{c.Seller.AgencyName} recorded your payment of INR {amount:N0}. Available credit: INR {c.CreditLeft:N0}.", "/app/network?tab=suppliers");
        }
        await audit.LogAsync(AuditCategory.Money, "payment.received", text, me, actorName: (b?.Seller ?? c!.Seller).AgencyName, actorRole: "Agent", actorUserId: me,
            entityType: b != null ? "Booking" : "Connection", entityId: (b?.Id ?? c!.Id).ToString());
        await db.SaveChangesAsync();
        return true;
    }

    private static string? StageOf(PaymentClaim? c) => c?.Status switch { PaymentClaimStatus.Pending => "supplier", PaymentClaimStatus.PendingBuyer => "buyer", PaymentClaimStatus.PendingApproval => "approve", PaymentClaimStatus.Disputed => "disputed", _ => null };

    // ---------------- Settings ----------------
    public async Task<PayFollowSettingsDto> SettingsAsync()
    {
        var s = await db.SiteSettings.AsNoTracking().Where(x => x.Key.StartsWith("payfollow.")).ToDictionaryAsync(x => x.Key, x => x.Value);
        int I(string k, int d) => int.TryParse(s.GetValueOrDefault(k), out var v) ? v : d;
        bool B(string k, bool d) => s.TryGetValue(k, out var v) ? v == "true" : d;
        return new PayFollowSettingsDto(B("payfollow.auto", true), I("payfollow.daysBefore", 3), I("payfollow.overdueEvery", 3), I("payfollow.overdueMax", 4),
            B("payfollow.whatsapp", true), I("payfollow.creditDays", 0), B("payfollow.notifySeller", true));
    }

    public async Task<PayFollowSettingsDto> SaveSettingsAsync(PayFollowSettingsDto s, int adminId)
    {
        if (s.DaysBefore is < 0 or > 30) throw new AppException("Days before the due date: 0 to 30.");
        if (s.OverdueEvery is < 1 or > 30) throw new AppException("Overdue reminders every 1 to 30 days.");
        if (s.OverdueMax is < 0 or > 20) throw new AppException("Overdue reminders: at most 0 to 20.");
        if (s.CreditDays is < 0 or > 180) throw new AppException("Credit account reminders: 0 (off) to 180 days.");
        var values = new Dictionary<string, string>
        {
            ["payfollow.auto"] = s.Auto ? "true" : "false", ["payfollow.daysBefore"] = s.DaysBefore.ToString(CultureInfo.InvariantCulture),
            ["payfollow.overdueEvery"] = s.OverdueEvery.ToString(CultureInfo.InvariantCulture), ["payfollow.overdueMax"] = s.OverdueMax.ToString(CultureInfo.InvariantCulture),
            ["payfollow.whatsapp"] = s.WhatsApp ? "true" : "false", ["payfollow.creditDays"] = s.CreditDays.ToString(CultureInfo.InvariantCulture),
            ["payfollow.notifySeller"] = s.NotifySeller ? "true" : "false",
        };
        var rows = await db.SiteSettings.Where(x => values.Keys.Contains(x.Key)).ToListAsync();
        foreach (var (k, v) in values)
        {
            var row = rows.FirstOrDefault(x => x.Key == k);
            if (row == null) db.SiteSettings.Add(new SiteSetting { Key = k, Value = v }); else row.Value = v;
        }
        await audit.LogAsync(AuditCategory.Settings, "payfollow.settings", "Payment reminder settings changed", null, actorRole: "Admin", actorUserId: adminId);
        await db.SaveChangesAsync();
        return await SettingsAsync();
    }

    // ---------------- Automatic reminders ----------------
    /// <summary>
    /// Before the due date (N days), on the day, then every N days while overdue (up to a maximum); credit accounts with nothing paid for N days.
    /// Each step goes out once (PaymentNote.Key). Returns how many reminders were sent.
    /// </summary>
    public async Task<int> AutoRemindAsync(DateTime? now = null)
    {
        var s = await SettingsAsync();
        if (!s.Auto) return 0;
        var today = (now ?? DateTime.UtcNow).Date;
        var sent = 0;
        var bookings = await db.Bookings.Include(b => b.Buyer).Include(b => b.Seller).Include(b => b.Inventory)
            .Where(b => b.PaymentMethod == BookingPaymentMethod.Direct && b.PaymentStatus != BookingPaymentStatus.Paid && b.Source != BookingSource.InHouse
                        && (b.Status == BookingStatus.Confirmed || (b.Status == BookingStatus.Pending && b.PaymentStatus == BookingPaymentStatus.Requested)) && !b.PayOnline)
            .Take(2000).ToListAsync();
        var pkgs = await PackagesAsync(bookings.Select(b => b.Inventory));
        var terms = await TermsAsync(bookings);
        var keys = (await db.PaymentNotes.AsNoTracking().Where(n => n.Key != null && n.CreatedAt > today.AddDays(-400)).Select(n => n.Key!).ToListAsync()).ToHashSet();
        foreach (var b in bookings)
        {
            var sch = Schedule(b, pkgs.GetValueOrDefault(b.InventoryId), terms.GetValueOrDefault((b.BuyerId, b.SellerId)));
            var idx = sch.FindIndex(i => i.Paid < i.Amount);
            if (idx < 0 || sch[idx].Due is not { } due) continue;
            var buyerDay = AgencyTime.Today(AgencyTime.ZoneOf(b.Buyer), now); // "due today" on the buyer's own calendar
            var days = (due - buyerDay).Days;
            string? step = days == s.DaysBefore && s.DaysBefore > 0 ? "soon" : days == 0 ? "today"
                : days < 0 && -days % s.OverdueEvery == 0 && -days / s.OverdueEvery <= s.OverdueMax ? $"od{-days}" : null;
            if (step == null) continue;
            var key = $"auto:b:{b.Id}:{idx}:{step}";
            if (!keys.Add(key)) continue;
            var text = $"Payment reminder from {b.Seller.AgencyName}: {DueText(b, pkgs.GetValueOrDefault(b.InventoryId), buyerDay)} for {b.Reference} ({b.Inventory.Title}).";
            await notify.NotifyAsync(b.BuyerId, "payment.reminder", days < 0 ? "Payment overdue" : "Payment due", text, "/app/payments?tab=pay", email: true, sms: s.WhatsApp, whatsapp: s.WhatsApp,
                facts: [new("Booking", b.Reference), new("Product", b.Inventory.Title), new("Amount", DueText(b, pkgs.GetValueOrDefault(b.InventoryId), buyerDay)),
                        new("Due date", due.ToString("ddd, dd MMM yyyy") + (days < 0 ? $" ({-days} day{(days == -1 ? "" : "s")} late)" : days == 0 ? " (today)" : "")), new("Pay to", b.Seller.AgencyName)]);
            if (s.NotifySeller && days == -s.OverdueEvery)
                await notify.NotifyAsync(b.SellerId, "payment.overdue", "Payment overdue", $"{b.Buyer.AgencyName} is {-days} day(s) late paying {sch[idx].Label} for {b.Reference}. We reminded them; follow up on Payments follow-up.", "/app/payments");
            db.PaymentNotes.Add(new PaymentNote { SellerId = b.SellerId, BuyerId = b.BuyerId, BookingId = b.Id, Kind = PaymentNoteKind.AutoReminder, Text = text[..Math.Min(1000, text.Length)], Key = key });
            sent++;
        }
        if (s.CreditDays > 0)
        {
            var conns = await db.Connections.Include(c => c.Buyer).Include(c => c.Seller).Where(c => c.CreditUsed > 0 && c.Status == ConnectionStatus.Accepted).ToListAsync();
            var ids = conns.Select(c => c.Id).ToList();
            var last = await db.LedgerEntries.AsNoTracking().Where(l => ids.Contains(l.ConnectionId) && l.Type == LedgerEntryType.Payment)
                .GroupBy(l => l.ConnectionId).Select(g => new { g.Key, At = g.Max(x => x.CreatedAt) }).ToDictionaryAsync(x => x.Key, x => x.At);
            var firstDebit = await db.LedgerEntries.AsNoTracking().Where(l => ids.Contains(l.ConnectionId) && l.Type == LedgerEntryType.BookingDebit)
                .GroupBy(l => l.ConnectionId).Select(g => new { g.Key, At = g.Min(x => x.CreatedAt) }).ToDictionaryAsync(x => x.Key, x => x.At);
            foreach (var c in conns)
            {
                var since = last.TryGetValue(c.Id, out var lp) ? lp : firstDebit.TryGetValue(c.Id, out var fd) ? fd : c.CreatedAt;
                if ((today - since.Date).Days < s.CreditDays) continue;
                var key = $"auto:c:{c.Id}:{(today - new DateTime(2026, 1, 1)).Days / s.CreditDays}";
                if (!keys.Add(key)) continue;
                var text = $"Payment reminder from {c.Seller.AgencyName}: INR {c.CreditUsed:N0} is outstanding on your credit account (nothing paid for {(today - since.Date).Days} days).";
                await notify.NotifyAsync(c.BuyerId, "payment.reminder", "Credit account reminder", text, "/app/payments?tab=pay", email: true, sms: s.WhatsApp, whatsapp: s.WhatsApp);
                db.PaymentNotes.Add(new PaymentNote { SellerId = c.SellerId, BuyerId = c.BuyerId, ConnectionId = c.Id, Kind = PaymentNoteKind.AutoReminder, Text = text, Key = key });
                sent++;
            }
        }
        await db.SaveChangesAsync();
        return sent;
    }
}

public class PaymentFollowUpJob(IServiceScopeFactory scopes, ILogger<PaymentFollowUpJob> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        try { await Task.Delay(TimeSpan.FromSeconds(60), ct); } catch (OperationCanceledException) { return; }
        while (!ct.IsCancellationRequested)
        {
            try { using var scope = scopes.CreateScope(); var n = await scope.ServiceProvider.GetRequiredService<PaymentFollowUpService>().AutoRemindAsync(); if (n > 0) log.LogInformation("Sent {Count} payment reminder(s)", n); }
            catch (OperationCanceledException) { return; }
            catch (Exception ex) { log.LogWarning(ex, "Payment reminders failed"); }
            // Manual payments: level 1 / level 2 time limits.
            try { using var scope = scopes.CreateScope(); await scope.ServiceProvider.GetRequiredService<ManualPayService>().RunAsync(); }
            catch (OperationCanceledException) { return; }
            catch (Exception ex) { log.LogWarning(ex, "Payment reminders failed"); }
            try { await Task.Delay(TimeSpan.FromMinutes(30), ct); } catch (OperationCanceledException) { return; }
        }
    }
}

[ApiController]
[Authorize]
[Route("api/payfollow")]
public class PaymentFollowUpController(PaymentFollowUpService svc) : ControllerBase
{
    [HttpGet] public Task<PayFollowDto> List([FromQuery] string? role) => svc.ListAsync(User.UserId(), role ?? "collect");
    [HttpGet("summary")] public Task<object> Summary() => svc.SummaryAsync(User.UserId());
    [HttpGet("forecast")] public Task<ForecastDto> Forecast([FromQuery] string? role) => svc.ForecastAsync(User.UserId(), role ?? "collect");
    [HttpGet("notes")] public Task<List<PayNoteDto>> Notes([FromQuery] string key) => svc.NotesAsync(User.UserId(), key);
    [HttpPost("notes")] public async Task<IActionResult> Note(PayNoteRequest r) { await svc.NoteAsync(User.UserId(), r); return Ok(new { message = "Saved." }); }
    [HttpPost("remind")] public async Task<IActionResult> Remind(PayRemindRequest r) { await svc.RemindAsync(User.UserId(), r); return Ok(new { message = "Reminder sent." }); }
    [HttpPost("received")] public async Task<IActionResult> Received(PayReceivedRequest r)
    {
        var (counted, flow) = await svc.ReceivedFlowAsync(User.UserId(), r);
        return Ok(counted ? new { message = "Payment recorded.", waiting = false }
            : new { message = flow == "New" ? "Recorded (level 1). It counts once a second person, the owner or a Manager, approves it (level 2 of 2)."
                : "Recorded. It counts once the buyer agency confirms the amount and reference (level 2 of 2).", waiting = true });
    }

    [HttpGet("/api/admin/payfollow/settings"), Authorize(Roles = nameof(UserRole.Admin))]
    public Task<PayFollowSettingsDto> Settings() => svc.SettingsAsync();
    [HttpPut("/api/admin/payfollow/settings"), Authorize(Roles = nameof(UserRole.Admin))]
    public Task<PayFollowSettingsDto> SaveSettings(PayFollowSettingsDto s) => svc.SaveSettingsAsync(s, User.UserId());
    /// <summary>Runs the automatic reminders now (admin; also used by the tests with a chosen date).</summary>
    [HttpPost("/api/admin/payfollow/run"), Authorize(Roles = nameof(UserRole.Admin))]
    public async Task<IActionResult> Run([FromQuery] DateTime? date) => Ok(new { sent = await svc.AutoRemindAsync(date) });
}
