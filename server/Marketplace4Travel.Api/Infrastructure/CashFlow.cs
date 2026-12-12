using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

// Cash flow (owner, 3 Dec 2026: "Forecast in Admin for own money? and To collect and To pay relation ... another screen both"; chose:
// agencies a third tab "Cash flow" on Payments follow-up = money in (To collect) vs out (To pay) per week, net, running balance and per
// agency "they owe me / I owe them / net", view only; MP4 admin a forecast of MP4's own money: in = platform-fee bills, plan renewals,
// pay-later service bills; out = seller payouts, refunds due, ticket resale payouts). Read only, worked out live, nothing stored.

/// <summary>One amount. Dir in / out; Basis promise / habit / due / autorenew / maybe / none; Maybe = not counted in the totals (a plan
/// renewal without auto-renew).</summary>
public record FlowRowDto(string Key, string Dir, string Kind, string Title, string? Reference, int? PartyId, string Party, string Currency, decimal Amount,
    DateTime? Due, DateTime? Expected, string Basis, bool Overdue, string Bucket, string? Link, bool Maybe = false, int? HabitDays = null);
public record FlowBucketDto(string Key, string Label, DateTime? From, decimal In, decimal Out, decimal Net, decimal Running, int CountIn, int CountOut);
public record FlowCurrencyDto(string Currency, decimal In, decimal Out, decimal Net, decimal OverdueIn, decimal OverdueOut, decimal MaybeIn, decimal Next30In, decimal Next30Out, List<FlowBucketDto> Buckets);
public record FlowPartyDto(int Id, string Name, string Currency, decimal In, decimal Out, decimal Net, decimal OverdueIn, decimal OverdueOut);
public record CashFlowDto(DateTime Today, List<FlowCurrencyDto> Currencies, List<FlowPartyDto> Parties, List<FlowRowDto> Rows);

public static class CashFlow
{
    /// <summary>Buckets (overdue / due now, this week … 8 weeks, later, no date) with in, out, net and the running balance from today.</summary>
    public static CashFlowDto Build(DateTime today, List<FlowRowDto> raw)
    {
        var monday = today.AddDays(-(((int)today.DayOfWeek + 6) % 7));
        string BucketOf(FlowRowDto r) => r.Overdue && r.Basis != "promise" ? "overdue" : r.Expected is not { } e ? "nodate" : e >= monday.AddDays(56) ? "later" : $"w{(int)((e - monday).TotalDays / 7)}";
        var rows = raw.Select(r => r with { Bucket = BucketOf(r) })
            .OrderBy(r => r.Bucket == "overdue" ? 0 : r.Bucket == "nodate" ? 2 : 1).ThenBy(r => r.Expected ?? DateTime.MaxValue).ThenByDescending(r => r.Amount).ToList();
        var currencies = rows.GroupBy(r => r.Currency).Select(g =>
        {
            var counted = g.Where(r => !r.Maybe).ToList();
            var keys = new List<(string Key, string Label, DateTime? From)> { ("overdue", "Overdue / due now", null) };
            for (var w = 0; w < 8; w++) { var f = monday.AddDays(7 * w); keys.Add(($"w{w}", w == 0 ? "This week" : w == 1 ? "Next week" : $"{f:dd MMM}", f)); }
            keys.Add(("later", "Later", monday.AddDays(56)));
            keys.Add(("nodate", "No date", null));
            var running = 0m;
            var buckets = keys.Select(k =>
            {
                var i = counted.Where(r => r.Bucket == k.Key && r.Dir == "in").ToList();
                var o = counted.Where(r => r.Bucket == k.Key && r.Dir == "out").ToList();
                var net = i.Sum(r => r.Amount) - o.Sum(r => r.Amount);
                if (k.Key != "nodate") running += net;
                return new FlowBucketDto(k.Key, k.Label, k.From, i.Sum(r => r.Amount), o.Sum(r => r.Amount), net, k.Key == "nodate" ? running : running, i.Count, o.Count);
            }).ToList();
            bool Soon(FlowRowDto r) => r.Bucket == "overdue" || (r.Expected != null && r.Expected <= today.AddDays(30));
            return new FlowCurrencyDto(g.Key, counted.Where(r => r.Dir == "in").Sum(r => r.Amount), counted.Where(r => r.Dir == "out").Sum(r => r.Amount),
                counted.Where(r => r.Dir == "in").Sum(r => r.Amount) - counted.Where(r => r.Dir == "out").Sum(r => r.Amount),
                counted.Where(r => r.Dir == "in" && r.Bucket == "overdue").Sum(r => r.Amount), counted.Where(r => r.Dir == "out" && r.Bucket == "overdue").Sum(r => r.Amount),
                g.Where(r => r.Maybe).Sum(r => r.Amount),
                counted.Where(r => r.Dir == "in" && Soon(r)).Sum(r => r.Amount), counted.Where(r => r.Dir == "out" && Soon(r)).Sum(r => r.Amount), buckets);
        }).OrderByDescending(c => c.In + c.Out).ToList();
        var parties = rows.Where(r => r.PartyId != null && !r.Maybe).GroupBy(r => (r.PartyId!.Value, r.Currency)).Select(g =>
        {
            var i = g.Where(r => r.Dir == "in").Sum(r => r.Amount); var o = g.Where(r => r.Dir == "out").Sum(r => r.Amount);
            return new FlowPartyDto(g.Key.Value, g.First().Party, g.Key.Currency, i, o, i - o,
                g.Where(r => r.Dir == "in" && r.Bucket == "overdue").Sum(r => r.Amount), g.Where(r => r.Dir == "out" && r.Bucket == "overdue").Sum(r => r.Amount));
        }).OrderByDescending(p => p.In > 0 && p.Out > 0).ThenByDescending(p => Math.Abs(p.Net)).ToList();
        return new CashFlowDto(today, currencies, parties, rows.Take(600).ToList());
    }
}

public class CashFlowService(AppDbContext db, PaymentFollowUpService follow, TicketResale tickets)
{
    /// <summary>An agency: To collect (in) and To pay (out) from the Payments follow-up forecast, side by side.</summary>
    public async Task<CashFlowDto> AgencyAsync(int me)
    {
        var inF = await follow.ForecastAsync(me, "collect");
        var outF = await follow.ForecastAsync(me, "pay");
        FlowRowDto Map(ForecastRowDto r, string dir) => new($"{dir}:{r.Key}", dir, r.Kind, r.Title, r.Reference, r.CounterpartyId, r.Counterparty, r.Currency, r.Amount,
            r.Due, r.Expected, r.Basis, r.Overdue, "", r.BookingId is { } b ? (dir == "in" ? $"/app/sales?booking={b}" : $"/app/trips?booking={b}") : null, false, r.HabitDays);
        return CashFlow.Build(inF.Today, inF.Rows.Select(r => Map(r, "in")).Concat(outF.Rows.Select(r => Map(r, "out"))).ToList());
    }

    /// <summary>MP4's own money (India time).</summary>
    public async Task<CashFlowDto> PlatformAsync(int days = 60)
    {
        var today = AgencyTime.Today("Asia/Kolkata");
        var rows = new List<FlowRowDto>();
        var since = today.AddDays(-365);

        // IN 1: platform-fee bills open / overdue; expected = due + the seller's usual delay on paid bills (2+).
        var paidBills = await db.PlatformBills.AsNoTracking().Where(b => b.Status == PlatformBillStatus.Paid && b.PaidAt != null && b.PaidAt >= since)
            .Select(b => new { b.SellerId, b.DueAt, b.PaidAt }).ToListAsync();
        var habit = paidBills.GroupBy(b => b.SellerId).Where(g => g.Count() >= 2)
            .ToDictionary(g => g.Key, g => Math.Clamp((int)Math.Round(g.Average(b => (b.PaidAt!.Value.Date - b.DueAt.Date).TotalDays)), -30, 90));
        foreach (var b in await db.PlatformBills.AsNoTracking().Include(b => b.Seller).Where(b => b.Status == PlatformBillStatus.Open || b.Status == PlatformBillStatus.Overdue).ToListAsync())
        {
            var h = habit.TryGetValue(b.SellerId, out var d) ? d : (int?)null;
            var exp = b.DueAt.Date.AddDays(h ?? 0);
            rows.Add(new FlowRowDto($"bill:{b.Id}", "in", "fees", $"Platform-fee bill {b.Month:MMM yyyy}", b.Number, b.SellerId, b.Seller.AgencyName, "INR", b.Amount,
                b.DueAt.Date, exp < today ? today : exp, h is { } x && x != 0 ? "habit" : "due", b.DueAt.Date < today, "", "/admin/platform-fees", false, h));
        }

        // IN 2: plan renewals ending within the window (or ended in the last 7 days): auto-renew on = expected, else "maybe".
        var until = today.AddDays(Math.Clamp(days, 7, 120));
        var users = await db.Users.AsNoTracking().Where(u => u.Role == UserRole.Agent && u.Plan != PlanTier.Basic && u.PlanExpiresAt != null
                && u.PlanExpiresAt >= today.AddDays(-7) && u.PlanExpiresAt <= until && !u.Email.EndsWith("@platform.m4t"))
            .Select(u => new { u.Id, u.AgencyName, u.Plan, u.PlanExpiresAt }).ToListAsync();
        var ids = users.Select(u => u.Id).ToList();
        var auto = await db.AutoRenewals.AsNoTracking().Where(a => ids.Contains(a.UserId) && a.Status == AutoRenewStatus.Active)
            .GroupBy(a => a.UserId).Select(g => g.OrderByDescending(a => a.Id).First()).ToListAsync();
        var lastPaid = (await db.Payments.AsNoTracking().Where(p => ids.Contains(p.UserId) && p.Purpose == PaymentPurpose.PlanUpgrade && p.Status == PaymentStatus.Paid && p.Amount > 0)
            .Select(p => new { p.UserId, p.Id, p.Amount, p.PlanTier }).ToListAsync()).GroupBy(p => p.UserId).ToDictionary(g => g.Key, g => g.OrderByDescending(p => p.Id).First());
        var prices = await db.PlanPrices.AsNoTracking().ToDictionaryAsync(p => p.Tier, p => p.AmountPerYear);
        foreach (var u in users)
        {
            var a = auto.FirstOrDefault(x => x.UserId == u.Id);
            var amount = a?.Amount ?? (lastPaid.TryGetValue(u.Id, out var lp) && lp.PlanTier == u.Plan ? lp.Amount : prices.GetValueOrDefault(u.Plan));
            if (amount <= 0) continue;
            var due = u.PlanExpiresAt!.Value.Date;
            rows.Add(new FlowRowDto($"plan:{u.Id}", "in", "plan", $"{PlanRules.Name(u.Plan)} plan renewal", null, u.Id, u.AgencyName, "INR", amount, due, due < today ? today : due,
                a != null ? "autorenew" : "maybe", due < today && a != null, "", $"/admin/agents?q={Uri.EscapeDataString(u.AgencyName)}", a == null));
        }

        // IN 3: pay-later service charges not billed / paid yet (an open account: no date).
        foreach (var g in (await db.ServiceUsages.AsNoTracking().Where(s => s.Method == BillingMethod.PayLater && !s.Settled && s.Amount > 0)
                     .Select(s => new { s.UserId, s.Amount, s.User.AgencyName }).ToListAsync()).GroupBy(s => (s.UserId, s.AgencyName)))
            rows.Add(new FlowRowDto($"paylater:{g.Key.UserId}", "in", "paylater", "Pay-later service charges", null, g.Key.UserId, g.Key.AgencyName, "INR", g.Sum(x => x.Amount),
                null, null, "none", false, "", "/admin/billing"));

        // OUT 1: money MP4's gateway collected for sellers, still to pay out (due now).
        var payouts = await db.Payments.AsNoTracking().Where(p => p.Status == PaymentStatus.Paid && p.PayoutStatus == PayoutStatus.Pending)
            .Select(p => new { p.Id, p.Amount, p.Currency, p.PaidAt, p.CreatedAt, p.Purpose, Payer = p.User.AgencyName,
                BookingSeller = p.Booking != null ? (int?)p.Booking.SellerId : null, BookingSellerName = p.Booking != null ? p.Booking.Seller.AgencyName : null,
                ConnSeller = p.Connection != null ? (int?)p.Connection.SellerId : null, ConnSellerName = p.Connection != null ? p.Connection.Seller.AgencyName : null })
            .ToListAsync();
        foreach (var p in payouts)
        {
            var sid = p.BookingSeller ?? p.ConnSeller; var sname = p.BookingSellerName ?? p.ConnSellerName ?? $"Seller (paid by {p.Payer})";
            var at = (p.PaidAt ?? p.CreatedAt).Date;
            rows.Add(new FlowRowDto($"payout:{p.Id}", "out", "payout", $"Payout of {p.Purpose switch { PaymentPurpose.CreditSettlement => "a credit payment", _ => "a booking payment" }} (paid by {p.Payer})",
                null, sid, sname, p.Currency, p.Amount, at, today, "due", at < today, "", "/admin/payments?tab=payouts"));
        }

        // OUT 2: refunds due (MP4-account airport services / sports orders refused after payment).
        async Task Refunds(IQueryable<int> bookingIds, string kind, string what)
        {
            var list = await db.Bookings.AsNoTracking().Where(b => bookingIds.Contains(b.Id))
                .Select(b => new { b.Id, b.Reference, b.TotalAmount, b.Currency, b.BuyerId, Buyer = b.Buyer.AgencyName, b.CancelledAt }).ToListAsync();
            foreach (var b in list)
                rows.Add(new FlowRowDto($"refund:{kind}:{b.Id}", "out", "refund", $"Refund due: {what}", b.Reference, b.BuyerId, b.Buyer, b.Currency, b.TotalAmount,
                    (b.CancelledAt ?? DateTime.UtcNow).Date, today, "due", true, "", "/admin/supplier-apis"));
        }
        await Refunds(db.AirssistBookings.Where(x => x.Status == "RefundDue").Select(x => x.BookingId), "airssist", "airport service (Airssist)");
        await Refunds(db.AirportzoBookings.Where(x => x.Status == "RefundDue").Select(x => x.BookingId), "airportzo", "airport service (Airportzo)");
        await Refunds(db.Sports365Orders.Where(x => x.Status == "RefundDue").Select(x => x.BookingId), "sports365", "sports tickets");

        // OUT 3: ticket resale money held for sellers: completed = due now; paid (held) = after the show + the hold hours.
        var hold = (await tickets.GetSettingsAsync()).HoldHoursAfterShow;
        foreach (var s in await db.TicketSales.AsNoTracking().Include(s => s.Listing).ThenInclude(l => l.Seller)
                     .Where(s => (s.Status == TicketSaleStatus.Completed && s.PayoutStatus == PayoutStatus.Pending) || s.Status == TicketSaleStatus.Paid).ToListAsync())
        {
            var release = s.Status == TicketSaleStatus.Completed ? (s.CompletedAt ?? DateTime.UtcNow).Date : s.Listing.ShowAt.AddHours(hold).Date;
            rows.Add(new FlowRowDto($"resale:{s.Id}", "out", "resale", $"Ticket resale payout: {s.Listing.Title}", s.Reference, s.Listing.SellerId, s.Listing.Seller.AgencyName,
                s.Currency, s.SellerPayout, release, release < today ? today : release, "due", release < today, "", "/admin/tickets"));
        }
        return CashFlow.Build(today, rows);
    }
}

[ApiController]
[Authorize]
public class CashFlowController(CashFlowService svc) : ControllerBase
{
    /// <summary>The agency's money in (To collect) vs out (To pay) by week, net and per agency.</summary>
    [HttpGet("/api/payfollow/cashflow")]
    public Task<CashFlowDto> Agency() => svc.AgencyAsync(User.UserId());

    /// <summary>MP4's own money: fee bills, plan renewals, pay-later bills in; seller payouts, refunds, resale payouts out.</summary>
    [HttpGet("/api/admin/payments/cashflow"), Authorize(Roles = nameof(UserRole.Admin))]
    public Task<CashFlowDto> Platform([FromQuery] int? days) => svc.PlatformAsync(days ?? 60);
}
