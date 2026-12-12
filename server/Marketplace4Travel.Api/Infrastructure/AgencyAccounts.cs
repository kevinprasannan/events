// Credit or top-up + payment terms for My agent / Handshake buyers (owner, 3 Dec 2026: "my agency and handshake can we give credit or topup
// because some guys trust need to verified .. it not auto based on seller"; "if it's online booking instant like JCP we need to allow only based on
// balance ... if balance allowed we need to give instant booking if it's in top because payment we got"; "how many day they need to pay option ...
// second one like credit period statement and payments days .. usually they pay 5 booking they have done .. 2 book and 3 booking some they 5 all").
// Chose: top-up by online (seller's own gateway, else MP4's), bank transfer with proof (the two-level check) and by the seller by hand; due from
// booking / confirmation / N days before travel (seller's choice per agency); statements weekly / fortnightly / monthly; stop new credit when
// overdue (seller can allow it for a while); reminders before / on / after the due date; the buyer picks the bookings it pays, else oldest due first,
// anything left over stays as top-up balance.
//
// One account per connection (Connection): PayMode Credit / Topup / Both, AdvanceBalance, TermsJson. Credit bookings carry what has been paid
// against them (Booking.CreditPaid); bookings paid from the balance carry Booking.AdvanceUsed (given back if rejected / cancelled). Ledger rows of
// the top-up balance use LedgerEntryType TopUp / AdvanceUse / AdvanceBack / AdvanceReturn (their BalanceAfter is the balance).
using System.Globalization;
using System.Text.Json;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>A seller's payment terms for one buyer agency.</summary>
public record AccountTerms
{
    /// <summary>"Booking" = each booking has its own due date; "Statement" = bookings are collected on a statement every week / fortnight / month.</summary>
    public string Kind { get; init; } = "Booking";
    /// <summary>Pay within N days (0 = no due date on a per-booking account; on the due day for "BeforeTravel" / a statement).</summary>
    public int Days { get; init; }
    /// <summary>Per-booking: counted from "Booked", "Confirmed", or N days "BeforeTravel".</summary>
    public string From { get; init; } = "Booked";
    /// <summary>Statement: "Weekly" (Monday to Sunday), "Fortnightly" (1–15 / 16–end) or "Monthly".</summary>
    public string Cycle { get; init; } = "Monthly";
    /// <summary>Overdue = new bookings on the account go as requests (paid separately) until it is paid.</summary>
    public bool StopWhenOverdue { get; init; } = true;
    /// <summary>The seller lets account bookings through although payment is overdue, until this moment (UTC).</summary>
    public DateTime? AllowUntil { get; init; }
    public bool Remind { get; init; } = true;
    public int RemindBefore { get; init; } = 2;
    public int RemindEvery { get; init; } = 3;

    public static readonly string[] Kinds = ["Booking", "Statement"], Froms = ["Booked", "Confirmed", "BeforeTravel"], Cycles = ["Weekly", "Fortnightly", "Monthly"];
    private static readonly JsonSerializerOptions J = new(JsonSerializerDefaults.Web);

    public bool HasDue => Kind == "Statement" || Days > 0 || From == "BeforeTravel";

    public static AccountTerms Parse(string? json)
    {
        if (string.IsNullOrWhiteSpace(json)) return new();
        try { return JsonSerializer.Deserialize<AccountTerms>(json, J) ?? new(); } catch (JsonException) { return new(); }
    }
    public static string Store(AccountTerms t) => JsonSerializer.Serialize(t, J);

    public static AccountTerms Normalize(AccountTerms t)
    {
        if (!Kinds.Contains(t.Kind)) throw new AppException("Choose how the agency pays: per booking or by statement.");
        if (!Froms.Contains(t.From)) throw new AppException("Choose when the payment days start.");
        if (!Cycles.Contains(t.Cycle)) throw new AppException("Choose the statement: weekly, fortnightly or monthly.");
        if (t.Days is < 0 or > 180) throw new AppException("Payment days: 0 to 180.");
        if (t.RemindBefore is < 0 or > 30) throw new AppException("Remind before the due date: 0 to 30 days.");
        if (t.RemindEvery is < 1 or > 30) throw new AppException("Remind when overdue: every 1 to 30 days.");
        return t with { AllowUntil = t.AllowUntil is { } a && a > DateTime.UtcNow ? a : null };
    }

    /// <summary>One line for screens and alerts ("Pay within 15 days of booking", "Monthly statement, pay within 10 days"); null = no terms.</summary>
    public static string? Describe(AccountTerms t)
    {
        if (t.Kind == "Statement")
            return $"{t.Cycle} statement, " + (t.Days > 0 ? $"pay within {t.Days} day{(t.Days == 1 ? "" : "s")}" : "pay on the statement date");
        if (t.From == "BeforeTravel") return t.Days > 0 ? $"Pay {t.Days} day{(t.Days == 1 ? "" : "s")} before the event" : "Pay by the event date";
        if (t.Days <= 0) return null;
        return $"Pay within {t.Days} day{(t.Days == 1 ? "" : "s")} of {(t.From == "Confirmed" ? "confirmation" : "booking")}";
    }

    /// <summary>A statement period holding this day: [start, end) on calendar dates.</summary>
    public static (DateTime Start, DateTime End) Period(DateTime day, string cycle)
    {
        day = day.Date;
        switch (cycle)
        {
            case "Weekly":
                var start = day.AddDays(-(((int)day.DayOfWeek + 6) % 7)); // Monday
                return (start, start.AddDays(7));
            case "Fortnightly":
                return day.Day <= 15 ? (new DateTime(day.Year, day.Month, 1), new DateTime(day.Year, day.Month, 16))
                    : (new DateTime(day.Year, day.Month, 16), new DateTime(day.Year, day.Month, 1).AddMonths(1));
            default:
                var m = new DateTime(day.Year, day.Month, 1);
                return (m, m.AddMonths(1));
        }
    }

    /// <summary>The day a credit booking must be paid by (null = no due date). The statement date is the day after its period ends.</summary>
    public DateTime? DueOf(DateTime bookedAt, DateTime? confirmedAt, DateTime? travelDate)
    {
        if (Kind == "Statement") return Period(confirmedAt ?? bookedAt, Cycle).End.AddDays(Days);
        if (From == "BeforeTravel") return travelDate is { } t ? t.Date.AddDays(-Days) : bookedAt.Date.AddDays(Math.Max(Days, 0));
        if (Days <= 0) return null;
        return (From == "Confirmed" ? confirmedAt ?? bookedAt : bookedAt).Date.AddDays(Days);
    }
}

public record AcctOpenDto(int BookingId, string Reference, string Title, string Currency, decimal Total, decimal Paid, decimal Outstanding, DateTime? Due, int OverdueDays,
    string Status, DateTime BookedAt, DateTime? TravelDate, DateTime? StatementStart);
public record AcctStatementDto(DateTime Start, DateTime End, DateTime? Due, decimal Opening, decimal Bookings, decimal Refunds, decimal Payments, decimal Closing,
    decimal Outstanding, int Count, string State);
public record AgencyAcctLineDto(int Id, string Type, decimal Amount, decimal BalanceAfter, string? Note, string? Reference, DateTime At);
public record AcctStatementDetailDto(AcctStatementDto Statement, List<AgencyAcctLineDto> Lines, List<AcctOpenDto> Bookings, string Buyer, string Seller, string Currency);
public record AccountDto(int ConnectionId, ConnectionStatus Status, ConnectionKind Kind, bool IAmSeller, int OtherId, string OtherName, string Currency, AccountPayMode PayMode,
    decimal CreditLimit, decimal CreditUsed, decimal CreditLeft, decimal Advance, decimal CanBook, AccountTerms Terms, string? TermsText, decimal Overdue, int OverdueCount,
    DateTime? NextDue, decimal NextDueAmount, string? Held, List<AcctOpenDto> Open, List<AcctStatementDto> Statements, bool PayOnline, string? PayOnlineVia, decimal MaxPayment);
/// <summary>The buyer's account with one supplier, for the booking window (connected = false when there is no accepted handshake).</summary>
public record AccountBriefDto(bool Connected, int? ConnectionId = null, AccountPayMode PayMode = AccountPayMode.Credit, decimal Advance = 0, decimal CreditLeft = 0, string? Held = null,
    string? TermsText = null, string Currency = "INR");
public record AcctSettingsRequest(AccountPayMode PayMode, AccountTerms Terms, decimal? CreditLimit = null);
public record AcctAllowRequest(int Days);
public record AcctReturnRequest(decimal Amount, string? Note);

public class AgencyAccountService(AppDbContext db, MarketService market, NotificationService notify, IServiceProvider services)
{
    private static readonly CultureInfo Inv = CultureInfo.InvariantCulture;

    /// <summary>The currency the account is kept in: the seller's first trade currency.</summary>
    public static string CurrencyOf(User seller) => (seller.TradeCurrencies ?? "INR").Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).FirstOrDefault() ?? "INR";

    /// <summary>The most a buyer can pay on the account now: what it owes, plus anything as top-up when the seller takes top-ups.</summary>
    public static decimal MaxPayment(Connection c) => c.PayMode == AccountPayMode.Credit ? c.CreditUsed : 100_000_000m;

    /// <summary>Booking ids the buyer picked, stored with a payment / claim ("12,15,3").</summary>
    public static string? Picks(IEnumerable<int>? ids) => ids == null ? null : string.Join(",", ids.Distinct().Take(100)) is { Length: > 0 } s ? s[..Math.Min(s.Length, 500)] : null;
    public static List<int> ParsePicks(string? s) => (s ?? "").Split(',', StringSplitOptions.RemoveEmptyEntries).Select(x => int.TryParse(x, out var v) ? v : 0).Where(v => v > 0).ToList();

    // ---------------- Open credit bookings, due dates, overdue ----------------
    private async Task<List<Booking>> OpenCreditAsync(int connectionId) =>
        await db.Bookings.Include(b => b.Inventory)
            .Where(b => b.ConnectionId == connectionId && b.PaymentMethod == BookingPaymentMethod.Credit && (b.Status == BookingStatus.Pending || b.Status == BookingStatus.Confirmed))
            .OrderBy(b => b.CreatedAt).ToListAsync();

    private static AcctOpenDto Open(Booking b, AccountTerms t, DateTime today)
    {
        var due = t.DueOf(b.CreatedAt, b.ConfirmedAt, b.TravelDate);
        var left = b.Status is BookingStatus.Cancelled or BookingStatus.Rejected ? 0 : Math.Max(0, b.TotalAmount - b.CreditPaid);
        return new AcctOpenDto(b.Id, b.Reference, b.Inventory?.Title ?? "", b.Currency, b.TotalAmount, b.CreditPaid, left, due,
            due is { } d && d < today && left > 0.005m ? (today - d).Days : 0, b.Status.ToString(), b.CreatedAt, b.TravelDate,
            t.Kind == "Statement" ? AccountTerms.Period(b.ConfirmedAt ?? b.CreatedAt, t.Cycle).Start : null);
    }

    public async Task<(List<AcctOpenDto> Open, decimal Overdue, int Count, DateTime? NextDue, decimal NextAmount)> DueAsync(Connection c, DateTime? today = null)
    {
        var t = AccountTerms.Parse(c.TermsJson);
        var day = today ?? AgencyTime.Today(await AgencyTime.ZoneAsync(db, c.SellerId));
        var open = (await OpenCreditAsync(c.Id)).Select(b => Open(b, t, day)).Where(o => o.Outstanding > 0.005m)
            .OrderBy(o => o.Due ?? DateTime.MaxValue).ThenBy(o => o.BookedAt).ToList();
        var overdue = open.Where(o => o.OverdueDays > 0).ToList();
        var next = open.Where(o => o.Due != null && o.OverdueDays == 0).OrderBy(o => o.Due).FirstOrDefault();
        return (open, overdue.Sum(o => o.Outstanding), overdue.Count, next?.Due, next == null ? 0 : open.Where(o => o.Due == next.Due).Sum(o => o.Outstanding));
    }

    /// <summary>Why the account can't take a new credit booking now (null = it can): overdue payment while the seller stops new credit.</summary>
    public async Task<string?> HeldAsync(Connection c)
    {
        var t = AccountTerms.Parse(c.TermsJson);
        if (!t.StopWhenOverdue || !t.HasDue || (t.AllowUntil is { } a && a > DateTime.UtcNow)) return null;
        var d = await DueAsync(c);
        if (d.Overdue <= 0.005m) return null;
        var cur = c.Seller != null ? CurrencyOf(c.Seller) : CurrencyOf(await db.Users.AsNoTracking().FirstAsync(u => u.Id == c.SellerId));
        return $"Payment overdue on your account ({d.Count} booking{(d.Count == 1 ? "" : "s")}, {Money(cur, d.Overdue)})";
    }

    public static string Money(string cur, decimal v) => $"{cur} {v.ToString("N2", Inv)}";

    // ---------------- Money in ----------------
    /// <summary>Applies money the buyer paid: first the bookings it picked, then the oldest due; the credit used goes down; anything left over
    /// becomes top-up balance. Returns what went where and the references paid (for the alerts).</summary>
    public async Task<(decimal ToCredit, decimal ToAdvance, List<string> Paid)> ApplyPaymentAsync(Connection c, decimal amount, string? picks, string label)
    {
        amount = Math.Round(amount, 2);
        var toCredit = Math.Min(amount, Math.Max(0, c.CreditUsed));
        var paid = new List<string>();
        if (toCredit > 0)
        {
            var t = AccountTerms.Parse(c.TermsJson);
            var open = (await OpenCreditAsync(c.Id)).Where(b => b.TotalAmount - b.CreditPaid > 0.005m).ToList();
            var chosen = ParsePicks(picks);
            var order = chosen.Select(id => open.FirstOrDefault(b => b.Id == id)).OfType<Booking>()
                .Concat(open.Where(b => !chosen.Contains(b.Id)).OrderBy(b => t.DueOf(b.CreatedAt, b.ConfirmedAt, b.TravelDate) ?? DateTime.MaxValue).ThenBy(b => b.CreatedAt)).ToList();
            var left = toCredit;
            foreach (var b in order)
            {
                if (left <= 0.005m) break;
                var take = Math.Min(left, b.TotalAmount - b.CreditPaid);
                b.CreditPaid = Math.Round(b.CreditPaid + take, 2);
                left -= take;
                paid.Add(b.CreditPaid >= b.TotalAmount - 0.005m ? b.Reference : $"{b.Reference} (part)");
            }
            market.AddLedger(c, null, LedgerEntryType.Payment, -toCredit, AuditInterceptor.Cut($"{label}{(paid.Count > 0 ? $" · for {string.Join(", ", paid.Take(12))}{(paid.Count > 12 ? "…" : "")}" : "")}", 950));
        }
        var rest = Math.Round(amount - toCredit, 2);
        if (rest > 0.005m) AddAdvance(c, null, LedgerEntryType.TopUp, rest, AuditInterceptor.Cut(toCredit > 0 ? $"{label} · left over after paying the bookings" : label, 950));
        return (toCredit, rest, paid);
    }

    /// <summary>Moves the top-up balance (positive = in, negative = out) and writes the ledger row (BalanceAfter = the balance).</summary>
    public void AddAdvance(Connection c, Booking? b, LedgerEntryType type, decimal amount, string? note)
    {
        c.AdvanceBalance = Math.Max(0, Math.Round(c.AdvanceBalance + amount, 2));
        db.LedgerEntries.Add(new LedgerEntry { ConnectionId = c.Id, BookingId = b?.Id, Booking = b, Type = type, Amount = amount, BalanceAfter = c.AdvanceBalance, Note = note });
    }

    /// <summary>A booking that took money from the account is closed: unpaid credit is freed, anything paid on it (credit payments or the
    /// top-up it used) goes back to the top-up balance. Called by MarketService.ReleaseAsync.</summary>
    public async Task ReleaseAsync(Booking b, string reason)
    {
        if (b.ConnectionId.HasValue && b.PaymentMethod == BookingPaymentMethod.Credit)
        {
            var conn = await db.Connections.FirstAsync(c => c.Id == b.ConnectionId);
            market.AddLedger(conn, b, LedgerEntryType.Refund, -(b.TotalAmount - b.CreditPaid), reason);
            if (b.CreditPaid > 0.005m)
            {
                AddAdvance(conn, b, LedgerEntryType.AdvanceBack, b.CreditPaid, $"{reason}: paid on it, kept as top-up balance");
                b.CreditPaid = 0;
            }
        }
        if (b.AdvanceUsed > 0.005m)
        {
            var conn = await db.Connections.FirstOrDefaultAsync(c => c.BuyerId == b.BuyerId && c.SellerId == b.SellerId);
            if (conn != null)
            {
                AddAdvance(conn, b, LedgerEntryType.AdvanceBack, b.AdvanceUsed, $"{reason}: back to the top-up balance");
                b.RefundedAt ??= DateTime.UtcNow;
                b.RefundReference ??= "Back to top-up balance";
                await notify.NotifyAsync(b.BuyerId, "account.topup", "Back to your top-up balance",
                    $"{b.Reference}: {b.Currency} {b.AdvanceUsed:N2} is back in your top-up balance with this supplier ({conn.AdvanceBalance:N2} now).", "/app/network?tab=suppliers", email: false);
            }
            b.AdvanceUsed = 0;
        }
    }

    // ---------------- The account for one connection ----------------
    public async Task<Connection> ConnAsync(int id, int me, bool sellerOnly = false) =>
        await db.Connections.Include(c => c.Buyer).Include(c => c.Seller).FirstOrDefaultAsync(c => c.Id == id && (c.SellerId == me || (!sellerOnly && c.BuyerId == me)))
        ?? throw new AppException("Not found", 404);

    public async Task<AccountDto> ForAsync(int id, int me)
    {
        var c = await ConnAsync(id, me);
        var iAmSeller = c.SellerId == me;
        var t = AccountTerms.Parse(c.TermsJson);
        var d = await DueAsync(c);
        var gw = await OnlineAsync(c);
        return new AccountDto(c.Id, c.Status, c.Kind, iAmSeller, iAmSeller ? c.BuyerId : c.SellerId, (iAmSeller ? c.Buyer : c.Seller).AgencyName, CurrencyOf(c.Seller), c.PayMode,
            c.CreditLimit, c.CreditUsed, c.CreditLeft, c.AdvanceBalance, c.CreditAvailable, t, AccountTerms.Describe(t), d.Overdue, d.Count, d.NextDue, d.NextAmount,
            await HeldAsync(c), d.Open, t.Kind == "Statement" ? await StatementsAsync(c, t, d.Open) : [], gw.On, gw.Via, MaxPayment(c));
    }

    /// <summary>Can the buyer pay this account online: the seller's own gateway, else MP4's (INR only).</summary>
    public async Task<(bool On, string? Via)> OnlineAsync(Connection c)
    {
        var own = await services.GetRequiredService<SellerGateways>().ActiveForAsync(c.SellerId);
        if (own != null) return (true, "seller");
        var cfg = services.GetRequiredService<PaymentGateway>();
        return cfg.Enabled && CurrencyOf(c.Seller) == "INR" ? (true, "mp4") : (false, null);
    }

    // ---------------- Statements ----------------
    private static bool CreditType(LedgerEntryType t) => t is LedgerEntryType.BookingDebit or LedgerEntryType.Refund or LedgerEntryType.Payment or LedgerEntryType.Adjustment;

    private async Task<List<AcctStatementDto>> StatementsAsync(Connection c, AccountTerms t, List<AcctOpenDto> open, int count = 12)
    {
        var rows = await db.LedgerEntries.AsNoTracking().Where(l => l.ConnectionId == c.Id).OrderBy(l => l.Id).ToListAsync();
        rows = rows.Where(l => CreditType(l.Type)).ToList();
        var today = AgencyTime.Today(await AgencyTime.ZoneAsync(db, c.SellerId));
        var first = rows.FirstOrDefault()?.CreatedAt ?? today;
        var list = new List<AcctStatementDto>();
        var (start, end) = AccountTerms.Period(today, t.Cycle);
        while (list.Count < count && end > first.Date)
        {
            list.Add(Statement(rows, open, t, start, end, today));
            (start, end) = AccountTerms.Period(start.AddDays(-1), t.Cycle);
        }
        return list;
    }

    private static AcctStatementDto Statement(List<LedgerEntry> rows, List<AcctOpenDto> open, AccountTerms t, DateTime start, DateTime end, DateTime today)
    {
        var before = rows.LastOrDefault(l => l.CreatedAt < start);
        var inside = rows.Where(l => l.CreatedAt >= start && l.CreatedAt < end).ToList();
        var opening = before?.BalanceAfter ?? 0;
        var closing = inside.LastOrDefault()?.BalanceAfter ?? opening;
        var mine = open.Where(o => o.StatementStart == start).ToList();
        var outstanding = mine.Sum(o => o.Outstanding);
        var due = end.AddDays(t.Days);
        var count = inside.Count(l => l.Type == LedgerEntryType.BookingDebit);
        var state = end > today ? "Running" : outstanding > 0.005m ? (due < today ? "Overdue" : "Due") : count > 0 ? "Paid" : "Nothing due";
        return new AcctStatementDto(start, end.AddDays(-1), due, opening, inside.Where(l => l.Type is LedgerEntryType.BookingDebit or LedgerEntryType.Adjustment && l.Amount > 0).Sum(l => l.Amount),
            -inside.Where(l => l.Type == LedgerEntryType.Refund || (l.Type == LedgerEntryType.Adjustment && l.Amount < 0)).Sum(l => l.Amount),
            -inside.Where(l => l.Type == LedgerEntryType.Payment).Sum(l => l.Amount), closing, outstanding, count, state);
    }

    public async Task<AcctStatementDetailDto> StatementAsync(int id, int me, DateTime start)
    {
        var c = await ConnAsync(id, me);
        var t = AccountTerms.Parse(c.TermsJson);
        var (s, e) = AccountTerms.Period(start, t.Cycle);
        var rows = await db.LedgerEntries.AsNoTracking().Include(l => l.Booking).Where(l => l.ConnectionId == c.Id).OrderBy(l => l.Id).ToListAsync();
        var credit = rows.Where(l => CreditType(l.Type)).ToList();
        var d = await DueAsync(c);
        var today = AgencyTime.Today(await AgencyTime.ZoneAsync(db, c.SellerId));
        var all = (await OpenCreditAsync(c.Id)).Concat(await db.Bookings.Include(b => b.Inventory).Where(b => b.ConnectionId == c.Id && b.PaymentMethod == BookingPaymentMethod.Credit
            && b.Status != BookingStatus.Pending && b.Status != BookingStatus.Confirmed).ToListAsync())
            .Select(b => Open(b, t, today)).Where(o => o.StatementStart == s).OrderBy(o => o.BookedAt).ToList();
        return new AcctStatementDetailDto(Statement(credit, d.Open, t, s, e, today),
            credit.Where(l => l.CreatedAt >= s && l.CreatedAt < e).Select(l => new AgencyAcctLineDto(l.Id, l.Type.ToString(), l.Amount, l.BalanceAfter, l.Note, l.Booking?.Reference, l.CreatedAt)).ToList(),
            all, c.Buyer.AgencyName, c.Seller.AgencyName, CurrencyOf(c.Seller));
    }

    public async Task<AccountBriefDto> WithAsync(int buyerId, int sellerId)
    {
        var c = await db.Connections.Include(x => x.Seller).FirstOrDefaultAsync(x => x.BuyerId == buyerId && x.SellerId == sellerId && x.Status == ConnectionStatus.Accepted);
        if (c == null) return new(false);
        return new(true, c.Id, c.PayMode, c.AdvanceBalance, c.CreditLeft, c.PayMode == AccountPayMode.Topup ? null : await HeldAsync(c), AccountTerms.Describe(AccountTerms.Parse(c.TermsJson)), CurrencyOf(c.Seller));
    }

    // ---------------- Seller's settings ----------------
    public async Task<AccountDto> SaveAsync(int id, int me, AcctSettingsRequest r)
    {
        var c = await ConnAsync(id, me, sellerOnly: true);
        if (!Enum.IsDefined(r.PayMode)) throw new AppException("Choose credit, top-up or both.");
        var t = AccountTerms.Normalize(r.Terms with { AllowUntil = AccountTerms.Parse(c.TermsJson).AllowUntil });
        if (r.CreditLimit is { } lim)
        {
            if (lim < 0) throw new AppException("Credit limit can't be negative.");
            c.CreditLimit = Math.Round(lim, 2);
        }
        var before = (c.PayMode, AccountTerms.Describe(AccountTerms.Parse(c.TermsJson)));
        c.PayMode = r.PayMode;
        c.TermsJson = AccountTerms.Store(t);
        await db.SaveChangesAsync();
        var after = (c.PayMode, AccountTerms.Describe(t));
        if (before != after)
        {
            var how = c.PayMode switch { AccountPayMode.Topup => "Top-up only: book with money paid in advance", AccountPayMode.Both => "Top-up balance first, then credit", _ => "Credit" };
            await notify.NotifyAsync(c.BuyerId, "account.terms", "Account terms changed",
                $"{c.Seller.AgencyName} set your account to: {how}{(after.Item2 != null ? $". Payment terms: {after.Item2}" : "")}.", $"/app/network?tab=suppliers&account={c.Id}");
            await db.SaveChangesAsync();
        }
        return await ForAsync(id, me);
    }

    /// <summary>Let account bookings through for N days although payment is overdue (0 = stop allowing).</summary>
    public async Task<AccountDto> AllowAsync(int id, int me, int days)
    {
        if (days is < 0 or > 60) throw new AppException("Allow for 0 to 60 days.");
        var c = await ConnAsync(id, me, sellerOnly: true);
        var t = AccountTerms.Parse(c.TermsJson) with { AllowUntil = days == 0 ? null : DateTime.UtcNow.AddDays(days) };
        c.TermsJson = AccountTerms.Store(t);
        if (days > 0)
            await notify.NotifyAsync(c.BuyerId, "account.terms", "You can book on your account again",
                $"{c.Seller.AgencyName} lets you book on your account for {days} day{(days == 1 ? "" : "s")} although a payment is overdue. Please pay it soon.", $"/app/network?tab=suppliers&account={c.Id}");
        await db.SaveChangesAsync();
        return await ForAsync(id, me);
    }

    /// <summary>The seller gives top-up money back to the buyer (paid outside MP4).</summary>
    public async Task<AccountDto> ReturnAsync(int id, int me, decimal amount, string? note)
    {
        var c = await ConnAsync(id, me, sellerOnly: true);
        amount = Math.Round(amount, 2);
        if (amount <= 0) throw new AppException("Enter the amount you gave back.");
        if (amount > c.AdvanceBalance + 0.005m) throw new AppException($"The top-up balance is only {Money(CurrencyOf(c.Seller), c.AdvanceBalance)}.");
        var why = string.IsNullOrWhiteSpace(note) ? null : note.Trim();
        if (why == null || why.Length < 3) throw new AppException("Say how it was given back (e.g. bank transfer ref).");
        AddAdvance(c, null, LedgerEntryType.AdvanceReturn, -amount, AuditInterceptor.Cut($"Given back by the seller: {why}", 950));
        await db.SaveChangesAsync();
        await notify.NotifyAsync(c.BuyerId, "account.topup", "Top-up money given back",
            $"{c.Seller.AgencyName} gave back {Money(CurrencyOf(c.Seller), amount)} of your top-up balance ({why}). Balance now {Money(CurrencyOf(c.Seller), c.AdvanceBalance)}.", $"/app/network?tab=suppliers&account={c.Id}");
        await db.SaveChangesAsync();
        return await ForAsync(id, me);
    }

    // ---------------- Reminders + statements (job) ----------------
    /// <summary>Statement ready, due soon, due today and overdue reminders, each once (state in SiteSettings acctterms.*). <paramref name="at"/> for tests.</summary>
    public async Task<int> RunAsync(DateTime? at = null, CancellationToken ct = default)
    {
        var now = at ?? DateTime.UtcNow;
        var conns = await db.Connections.Include(c => c.Seller).Include(c => c.Buyer)
            .Where(c => c.TermsJson != null && (c.Status == ConnectionStatus.Accepted || c.Status == ConnectionStatus.Blocked)).ToListAsync(ct);
        var sent = 0;
        foreach (var c in conns)
        {
            var t = AccountTerms.Parse(c.TermsJson);
            if (!t.Remind || !t.HasDue) continue;
            var today = AgencyTime.Today(await AgencyTime.ZoneAsync(db, c.SellerId), now);
            var d = await DueAsync(c, today);
            var cur = CurrencyOf(c.Seller);
            var link = $"/app/network?tab=suppliers&account={c.Id}";
            // Statement ready: the period that just ended, with something on it.
            if (t.Kind == "Statement")
            {
                var (ps, pe) = AccountTerms.Period(today.AddDays(-1), t.Cycle);
                if (pe == today && await OnceAsync($"acctterms.stmt.{c.Id}.{ps:yyyyMMdd}"))
                {
                    var mine = d.Open.Where(o => o.StatementStart == ps).ToList();
                    if (mine.Count > 0)
                    {
                        var text = $"{c.Seller.AgencyName}: your {t.Cycle.ToLowerInvariant()} statement {ps:dd MMM} – {pe.AddDays(-1):dd MMM yyyy} is ready: {mine.Count} booking{(mine.Count == 1 ? "" : "s")}, " +
                            $"{Money(cur, mine.Sum(o => o.Outstanding))} to pay by {pe.AddDays(t.Days):dd MMM yyyy}.";
                        await notify.NotifyAsync(c.BuyerId, "account.statement", "Statement ready", text, link + $"&statement={ps:yyyy-MM-dd}", email: true);
                        await notify.NotifyAsync(c.SellerId, "account.statement", $"Statement sent to {c.Buyer.AgencyName}",
                            $"{c.Buyer.AgencyName}: {mine.Count} booking{(mine.Count == 1 ? "" : "s")}, {Money(cur, mine.Sum(o => o.Outstanding))} due {pe.AddDays(t.Days):dd MMM yyyy}.", $"/app/network?tab=buyers&account={c.Id}", email: false);
                        sent++;
                    }
                }
            }
            foreach (var g in d.Open.Where(o => o.Due != null).GroupBy(o => o.Due!.Value))
            {
                var due = g.Key; var amount = g.Sum(o => o.Outstanding); var n = g.Count();
                var what = $"{n} booking{(n == 1 ? "" : "s")} ({string.Join(", ", g.Take(5).Select(o => o.Reference))}{(n > 5 ? "…" : "")}), {Money(cur, amount)}";
                string? key = null, title = null, text = null; var tellSeller = false;
                var daysTo = (due - today).Days;
                if (daysTo > 0 && daysTo <= t.RemindBefore) { key = "soon"; title = "Payment due soon"; text = $"{c.Seller.AgencyName}: {what} to pay by {due:dd MMM yyyy}."; }
                else if (daysTo == 0) { key = "today"; title = "Payment due today"; text = $"{c.Seller.AgencyName}: {what} is due today."; }
                else if (daysTo < 0 && (-daysTo - 1) % t.RemindEvery == 0 && (-daysTo - 1) / t.RemindEvery < 5)
                {
                    key = $"late{-daysTo}"; title = "Payment overdue"; tellSeller = -daysTo == 1;
                    text = $"{c.Seller.AgencyName}: {what} was due {due:dd MMM yyyy} ({-daysTo} day{(daysTo == -1 ? "" : "s")} ago)." +
                        (t.StopWhenOverdue && (t.AllowUntil == null || t.AllowUntil < now) ? " New bookings on your account go as requests until it is paid." : "");
                }
                if (key == null || !await OnceAsync($"acctterms.rem.{c.Id}.{due:yyyyMMdd}.{key}")) continue;
                await notify.NotifyAsync(c.BuyerId, "account.due", title!, text!, link, email: true, whatsapp: true);
                if (tellSeller)
                    await notify.NotifyAsync(c.SellerId, "account.overdue", $"{c.Buyer.AgencyName}: payment overdue",
                        $"{c.Buyer.AgencyName} hasn't paid {what}, due {due:dd MMM yyyy}." + (t.StopWhenOverdue ? " Their new bookings on the account go as requests until it is paid (you can allow them for a few days)." : ""),
                        $"/app/network?tab=buyers&account={c.Id}", email: true);
                sent++;
            }
        }
        await db.SaveChangesAsync(ct);
        return sent;
    }

    private async Task<bool> OnceAsync(string key)
    {
        if (await db.SiteSettings.AnyAsync(s => s.Key == key) || db.ChangeTracker.Entries<SiteSetting>().Any(e => e.Entity.Key == key)) return false;
        db.SiteSettings.Add(new SiteSetting { Key = key, Value = DateTime.UtcNow.ToString("o", Inv) });
        return true;
    }
}

public class AgencyAccountJob(IServiceScopeFactory scopes, ILogger<AgencyAccountJob> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        try { await Task.Delay(TimeSpan.FromSeconds(50), ct); } catch (OperationCanceledException) { return; }
        while (!ct.IsCancellationRequested)
        {
            try { using var scope = scopes.CreateScope(); await scope.ServiceProvider.GetRequiredService<AgencyAccountService>().RunAsync(ct: ct); }
            catch (OperationCanceledException) { return; }
            catch (Exception ex) { log.LogWarning(ex, "Agency account reminders failed"); }
            try { await Task.Delay(TimeSpan.FromMinutes(30), ct); } catch (OperationCanceledException) { return; }
        }
    }
}

[ApiController]
[Authorize]
[Route("api/agency-accounts")]
public class AgencyAccountsController(AgencyAccountService svc) : ControllerBase
{
    private void ManagerOnly()
    {
        if (User.StaffRoleOf() is StaffRole.Staff or StaffRole.ReadOnly) throw new AppException("Only the owner or a Manager can change an agency's account.", 403);
    }

    [HttpGet("{id:int}")]
    public Task<AccountDto> Get(int id) => svc.ForAsync(id, User.UserId());

    [HttpGet("with/{sellerId:int}")]
    public Task<AccountBriefDto> With(int sellerId) => svc.WithAsync(User.UserId(), sellerId);

    [HttpGet("{id:int}/statements/{start}")]
    public Task<AcctStatementDetailDto> Statement(int id, DateTime start) => svc.StatementAsync(id, User.UserId(), start);

    [HttpPut("{id:int}/settings")]
    public Task<AccountDto> Save(int id, AcctSettingsRequest r) { ManagerOnly(); return svc.SaveAsync(id, User.UserId(), r); }

    [HttpPost("{id:int}/allow")]
    public Task<AccountDto> Allow(int id, AcctAllowRequest r) { ManagerOnly(); return svc.AllowAsync(id, User.UserId(), r.Days); }

    [HttpPost("{id:int}/return")]
    public Task<AccountDto> Return(int id, AcctReturnRequest r) { ManagerOnly(); return svc.ReturnAsync(id, User.UserId(), r.Amount, r.Note); }

    /// <summary>Runs the statement / reminder job as of a time (tests; Super admin).</summary>
    [HttpPost("/api/admin/agency-accounts/run")]
    [Authorize(Roles = nameof(UserRole.Admin))]
    public async Task<object> Run([FromQuery] DateTime? at) => new { sent = await svc.RunAsync(at) };
}
