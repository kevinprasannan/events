using System.Globalization;
using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>One fee rule. Plan and/or category empty = any. The most specific matching rule wins (category beats plan).
/// Fee = Percent of the sale (in INR) + Fixed, then kept within Min / Max (INR).</summary>
public record FeeRuleDto(PlanTier? Plan, InventoryCategory? Category, decimal Percent, decimal Fixed, decimal? Min, decimal? Max);

public record PlatformFeeSettingsDto(
    bool Enabled,
    List<FeeRuleDto> Rules,
    /// <summary>1 unit of the currency = this many INR (fees are billed in INR).</summary>
    Dictionary<string, decimal> FxToInr,
    /// <summary>Paid fees count toward the next monthly / yearly plan payment.</summary>
    bool RedeemMonthly, bool RedeemYearly,
    /// <summary>Fees paid within this many months can be redeemed.</summary>
    int RedeemMonths,
    /// <summary>Days after the bill date to pay.</summary>
    int DueDays,
    /// <summary>Unpaid after the due date + the plan grace days: the seller's listings are paused until the bill is paid.</summary>
    bool PauseWhenOverdue,
    /// <summary>In a resale chain every seller pays on their own sale; off = only the sale to the final buyer.</summary>
    bool ChargeResaleChain,
    /// <summary>Only sales confirmed from this moment are charged (set when fees are switched on).</summary>
    DateTime? ChargeFrom,
    /// <summary>Requests the buyer and seller completed offline are charged too (on the amount they agreed, when given).</summary>
    bool ChargeOffline = true,
    /// <summary>Suppliers may choose to collect the fee from the buyer (a separate line on the booking) instead of paying it themselves.</summary>
    bool AllowFromBuyer = true,
    /// <summary>Manual bookings a seller issues to an agent (products not on the platform) are charged like any sale.</summary>
    bool ChargeIssued = true,
    /// <summary>EventGaruda phase 4 (owner, 12 Dec 2026): who pays the fee. "SellerChoice" = the seller decides (default per seller and listing,
    /// needs AllowFromBuyer), "Seller" = always the seller, "Buyer" = always a booking fee on top for the buyer.</summary>
    string FeePayer = "SellerChoice",
    /// <summary>Tickets of the seller's own events sold on its website, mini-sites or API are charged too (on what the customer paid).
    /// Resold events are charged at the original seller's sale, so not twice.</summary>
    bool ChargeWebsiteSales = true,
    /// <summary>The most a seller pays in fees per calendar month, per plan (INR; 0 / missing = no cap). Fees the buyer pays are not capped.</summary>
    Dictionary<string, decimal>? MonthlyCap = null);

public record PlatformFeeDto(int Id, int BookingId, string BookingReference, string Title, string Category, string? Buyer, DateTime ChargedAt,
    decimal SaleAmount, string SaleCurrency, decimal FxRate, string Basis, decimal Amount, string Status, string? BillNumber, decimal RedeemedAmount, string? Note, bool FromBuyer = false);
public record PlatformBillDto(int Id, string Number, int SellerId, string Seller, DateTime Month, int FeeCount, decimal FeesTotal, decimal Adjustment, decimal Amount,
    string Status, DateTime DueAt, DateTime? PaidAt, string? PaidVia, string? PaymentReference, string? AdminNote, DateTime CreatedAt);
public record PlatformFeeSummaryDto(bool Enabled, decimal ThisMonth, int ThisMonthCount, decimal Unbilled, decimal Due, decimal Overdue, decimal RedeemableCredit,
    bool RedeemMonthly, bool RedeemYearly, int RedeemMonths, string RuleText, List<PlatformBillDto> Bills, List<PlatformFeeDto> Recent,
    bool FeeFromBuyer = false, bool AllowFromBuyer = true, int ListingsFromBuyer = 0, int ListingsSupplierPays = 0, string FeePayer = "SellerChoice", decimal? MonthlyCap = null, bool ChargeWebsiteSales = true);
public record AdminFeeOverviewDto(decimal ThisMonth, int ThisMonthCount, decimal Unbilled, decimal OpenBills, decimal Overdue, decimal PaidThisMonth, decimal Redeemed,
    List<PlatformBillDto> Bills, List<SellerFeeRow> Sellers);
public record SellerFeeRow(int SellerId, string Seller, string Plan, int Bookings, decimal Fees, decimal Unbilled, decimal Due);
public record FeeRunResult(int FeesCharged, int FeesReversed, int BillsCreated, int Overdue, int Paused);

/// <summary>
/// Platform fee on every confirmed sale, paid by the seller (owner decision): worked out by admin rules (% and/or fixed, min/max,
/// per plan and per category), collected on a monthly bill, and the fees paid count toward the next plan payment.
/// Fees are created by a sync over confirmed bookings (no hook in every booking path) and reversed when a booking is cancelled.
/// </summary>
public class PlatformFees(AppDbContext db, NotificationService notify)
{
    private const string Key = "fees.settings";

    public static PlatformFeeSettingsDto Defaults => new(false,
        [new FeeRuleDto(null, null, 1m, 0m, 20m, 2000m)],
        new Dictionary<string, decimal> { ["INR"] = 1m, ["AED"] = 22.7m, ["USD"] = 83.5m },
        true, false, 3, 7, true, true, null);

    public Task<PlatformFeeSettingsDto> GetSettingsAsync() => ReadSettingsAsync(db);

    public static async Task<PlatformFeeSettingsDto> ReadSettingsAsync(AppDbContext db)
    {
        var v = await db.SiteSettings.AsNoTracking().Where(s => s.Key == Key).Select(s => s.Value).FirstOrDefaultAsync();
        var s = v != null ? Json.Deserialize<PlatformFeeSettingsDto>(v) : null;
        if (s == null) return Defaults;
        var fx = new Dictionary<string, decimal>(s.FxToInr ?? [], StringComparer.OrdinalIgnoreCase) { ["INR"] = 1m };
        return s with { Rules = s.Rules ?? [], FxToInr = fx, FeePayer = s.FeePayer ?? "SellerChoice", MonthlyCap = s.MonthlyCap ?? [] };
    }

    public async Task<PlatformFeeSettingsDto> SaveSettingsAsync(PlatformFeeSettingsDto s)
    {
        if (s.Rules.Count == 0) throw new AppException("Add at least one fee rule.");
        foreach (var r in s.Rules)
        {
            if (r.Percent is < 0 or > 50) throw new AppException("The percentage must be between 0 and 50.");
            if (r.Fixed < 0 || r.Min < 0 || r.Max < 0) throw new AppException("Amounts can't be negative.");
            if (r.Min != null && r.Max != null && r.Min > r.Max) throw new AppException("Minimum can't be more than maximum.");
        }
        if (s.Rules.GroupBy(r => (r.Plan, r.Category)).Any(g => g.Count() > 1)) throw new AppException("Two rules have the same plan and category.");
        if (s.FxToInr.Any(kv => kv.Value <= 0)) throw new AppException("Exchange rates must be more than 0.");
        if (s.DueDays is < 0 or > 60) throw new AppException("Days to pay must be between 0 and 60.");
        if (s.RedeemMonths is < 1 or > 24) throw new AppException("Redeem window must be 1 to 24 months.");
        if (s.FeePayer is not ("SellerChoice" or "Seller" or "Buyer")) throw new AppException("Choose who pays the fee: the seller, the buyer, or the seller's choice.");
        if (s.MonthlyCap?.Values.Any(v => v < 0) == true) throw new AppException("Monthly caps can't be negative.");
        s = s with { MonthlyCap = (s.MonthlyCap ?? []).Where(kv => Enum.TryParse<PlanTier>(kv.Key, out _)).ToDictionary(kv => kv.Key, kv => Math.Round(kv.Value, 2)) };
        var old = await GetSettingsAsync();
        // Switching fees on starts charging from now (no back-charging of older sales).
        var from = s.Enabled ? (old.Enabled && old.ChargeFrom != null ? old.ChargeFrom : DateTime.UtcNow) : old.ChargeFrom;
        var fx = new Dictionary<string, decimal>(s.FxToInr.Where(kv => kv.Key.Length == 3).ToDictionary(kv => kv.Key.ToUpperInvariant(), kv => kv.Value)) { ["INR"] = 1m };
        var saved = s with { ChargeFrom = from, FxToInr = fx };
        var row = await db.SiteSettings.FirstOrDefaultAsync(x => x.Key == Key);
        var json = Json.Serialize(saved);
        if (row == null) db.SiteSettings.Add(new SiteSetting { Key = Key, Value = json }); else row.Value = json;
        await db.SaveChangesAsync();
        return saved;
    }

    // ---------------- Working out a fee ----------------

    public static FeeRuleDto? RuleFor(PlatformFeeSettingsDto s, PlanTier plan, InventoryCategory category) =>
        s.Rules.Where(r => (r.Plan == null || r.Plan == plan) && (r.Category == null || r.Category == category))
            .OrderByDescending(r => (r.Category != null ? 2 : 0) + (r.Plan != null ? 1 : 0)).FirstOrDefault();

    public static string Describe(FeeRuleDto r)
    {
        var parts = new List<string>();
        if (r.Percent > 0) parts.Add($"{r.Percent.ToString("0.##", CultureInfo.InvariantCulture)}%");
        if (r.Fixed > 0) parts.Add($"INR {r.Fixed:0.##}");
        var t = parts.Count == 0 ? "No fee" : string.Join(" + ", parts);
        if (r.Min > 0) t += $", min INR {r.Min:0.##}";
        if (r.Max > 0) t += $", max INR {r.Max:0.##}";
        return t;
    }

    /// <summary>Fee in INR for a sale; null when no rule matches or there is no rate for the currency.</summary>
    public static (decimal Fee, decimal Fx, string Basis)? Compute(PlatformFeeSettingsDto s, PlanTier plan, InventoryCategory category, decimal sale, string currency)
    {
        var rule = RuleFor(s, plan, category);
        if (rule == null) return null;
        if (!s.FxToInr.TryGetValue(currency, out var fx)) return null;
        var saleInr = sale * fx;
        var fee = saleInr * rule.Percent / 100m + rule.Fixed;
        if (rule.Min is > 0 && fee < rule.Min) fee = rule.Min.Value;
        if (rule.Max is > 0 && fee > rule.Max) fee = rule.Max.Value;
        if (rule.Percent == 0 && rule.Fixed == 0) fee = 0;
        return (Math.Round(fee, 2), fx, Describe(rule) + (currency != "INR" ? $" (1 {currency} = INR {fx:0.####})" : ""));
    }

    /// <summary>Does this listing pass the fee to the buyer? The listing's own choice, else the supplier's default (and only when admin allows it).</summary>
    public static bool PassesToBuyer(PlatformFeeSettingsDto s, Inventory inv, User seller) => s.Enabled && s.FeePayer switch
    {
        "Buyer" => true,
        "Seller" => false,
        _ => s.AllowFromBuyer && (inv.FeeFromBuyer ?? seller.FeeFromBuyer),
    };

    /// <summary>Monthly cap for the seller's plan (INR), null = none.</summary>
    public static decimal? CapFor(PlatformFeeSettingsDto s, PlanTier plan) => s.MonthlyCap?.TryGetValue(plan.ToString(), out var c) == true && c > 0 ? c : null;

    /// <summary>The platform fee the buyer pays on top, in the sale currency (0 when the supplier pays it, or no rule / rate applies).</summary>
    public static decimal BuyerFee(PlatformFeeSettingsDto s, Inventory inv, User seller, decimal sale, string currency)
    {
        if (!PassesToBuyer(s, inv, seller) || sale <= 0) return 0;
        var c = Compute(s, seller.Plan, inv.Category, sale, currency);
        if (c == null || c.Value.Fee <= 0 || c.Value.Fx <= 0) return 0;
        return Math.Round(c.Value.Fee / c.Value.Fx, 2);
    }

    /// <summary>
    /// Booking fee on a website / mini-site / API order of the seller's own event (phase 4): when the buyer pays the fee, the customer sees it
    /// as its own line at checkout (in the sale currency); 0 otherwise. Resold events are charged at the original seller's sale instead.
    /// </summary>
    public static decimal WebsiteFee(PlatformFeeSettingsDto s, Inventory inv, User seller, decimal sale, string currency) =>
        s.ChargeWebsiteSales ? BuyerFee(s, inv, seller, sale, currency) : 0;

    /// <summary>Supplier: collect the fee from buyers by default (each listing can still choose).</summary>
    public async Task SetFeeFromBuyerAsync(int sellerId, bool fromBuyer)
    {
        var s = await GetSettingsAsync();
        if (fromBuyer && (!s.AllowFromBuyer || s.FeePayer == "Seller")) throw new AppException($"{Brand.Name} doesn't allow collecting the platform fee from buyers at the moment.");
        if (s.FeePayer != "SellerChoice") throw new AppException(s.FeePayer == "Buyer" ? $"{Brand.Name} has the buyer pay the fee on every sale at the moment." : $"{Brand.Name} has the seller pay the fee on every sale at the moment.");
        var u = await db.Users.FirstAsync(x => x.Id == sellerId);
        u.FeeFromBuyer = fromBuyer;
        await db.SaveChangesAsync();
    }

    // ---------------- Sync: charge new sales, reverse cancelled ones ----------------

    public async Task<(int Charged, int Reversed)> SyncAsync(int? sellerId = null, CancellationToken ct = default)
    {
        var s = await GetSettingsAsync();
        var charged = 0; var reversed = 0;
        if (s.Enabled && s.ChargeFrom != null)
        {
            var from = s.ChargeFrom.Value;
            var q = db.Bookings.Include(b => b.Inventory).Include(b => b.Seller)
                .Where(b => b.Status == BookingStatus.Confirmed && b.ConfirmedAt >= from && b.BuyerId != b.SellerId && !db.PlatformFees.Any(f => f.BookingId == b.Id));
            if (sellerId != null) q = q.Where(b => b.SellerId == sellerId);
            if (!s.ChargeResaleChain) q = q.Where(b => !db.Bookings.Any(x => x.UpstreamBookingId == b.Id)); // only the sale to the final buyer
            if (!s.ChargeOffline) q = q.Where(b => b.OfflineCompletedAt == null);
            if (!s.ChargeIssued) q = q.Where(b => b.Inventory.IssuedForId == null);
            // Website / mini-site / API orders of the seller's own events (an in-house booking behind the order), charged on what the customer paid.
            var web = new List<(Booking B, ChannelOrder O)>();
            if (s.ChargeWebsiteSales)
            {
                var wq = db.ChannelOrders.Include(o => o.Booking!).ThenInclude(b => b.Inventory).Include(o => o.Booking!).ThenInclude(b => b.Seller)
                    .Where(o => o.Booking != null && o.Booking.Status == BookingStatus.Confirmed && o.Booking.ConfirmedAt >= from && o.Booking.BuyerId == o.Booking.SellerId
                                && o.CancelledAt == null && !db.PlatformFees.Any(f => f.BookingId == o.BookingId));
                if (sellerId != null) wq = wq.Where(o => o.OwnerId == sellerId);
                web = (await wq.Take(2000).ToListAsync(ct)).Select(o => (o.Booking!, o)).ToList();
            }
            var items = (await q.Take(2000).ToListAsync(ct)).Select(b => (B: b, O: (ChannelOrder?)null)).Concat(web.Select(w => (w.B, O: (ChannelOrder?)w.O))).ToList();
            // Monthly cap (per plan): what each seller already pays this month (seller-paid fees, not reversed).
            var monthUsed = new Dictionary<(int, int, int), decimal>();
            async Task<decimal> UsedAsync(int seller, DateTime at)
            {
                var key = (seller, at.Year, at.Month);
                if (!monthUsed.TryGetValue(key, out var v))
                {
                    var ms = new DateTime(at.Year, at.Month, 1, 0, 0, 0, DateTimeKind.Utc);
                    v = await db.PlatformFees.Where(f => f.SellerId == seller && !f.FromBuyer && f.Status != PlatformFeeStatus.Reversed && f.ChargedAt >= ms && f.ChargedAt < ms.AddMonths(1)).SumAsync(f => (decimal?)f.Amount, ct) ?? 0;
                    monthUsed[key] = v;
                }
                return v;
            }
            foreach (var (b, o) in items.OrderBy(x => x.B.ConfirmedAt))
            {
                // offline deals: the amount the two sides agreed; never the fee line itself; an MP4-funded discount doesn't lower the seller's sale
                var sale = o != null ? o.TotalAmount - o.BookingFee : b.OfflineAmount ?? (b.TotalAmount - b.BuyerFee + (b.DiscountByPlatform ? b.Discount : 0));
                var c = Compute(s, b.Seller.Plan, b.Inventory.Category, sale, b.Currency);
                if (c == null || c.Value.Fee <= 0) continue;
                var paidByBuyer = o != null ? o.BookingFee : b.BuyerFee;
                var fromBuyer = paidByBuyer > 0;
                var at = b.ConfirmedAt ?? DateTime.UtcNow;
                // Collected from the buyer: exactly what the buyer paid (converted), so the supplier passes on what they received.
                var amount = fromBuyer ? Math.Round(paidByBuyer * c.Value.Fx, 2) : c.Value.Fee;
                var note = "";
                if (!fromBuyer && CapFor(s, b.Seller.Plan) is { } cap)
                {
                    var used = await UsedAsync(b.SellerId, at);
                    if (used + amount > cap) { amount = Math.Max(0, cap - used); note = $" (monthly cap INR {cap:0.##} for the {PlanRules.Name(b.Seller.Plan)} plan)"; }
                    monthUsed[(b.SellerId, at.Year, at.Month)] = used + amount;
                }
                db.PlatformFees.Add(new PlatformFee
                {
                    SellerId = b.SellerId, BookingId = b.Id, SaleAmount = sale, SaleCurrency = b.Currency, FxRate = c.Value.Fx, FromBuyer = fromBuyer,
                    Basis = (fromBuyer ? "Collected from the buyer: " : "") + c.Value.Basis + note + (o != null ? $" ({ChannelService.Label(o.Channel).ToLowerInvariant()} order {o.Reference})" : "")
                            + (b.OfflineCompletedAt != null ? " (completed offline)" : "") + (b.Inventory.IssuedForId != null ? " (manual booking)" : ""),
                    Amount = amount, ChargedAt = at,
                });
                charged++;
            }
        }
        // Cancelled after the fee was charged: not billed yet -> dropped; on an open bill -> taken off it; on a paid bill -> credited on the next bill.
        var rq = db.PlatformFees.Include(f => f.Booking).Include(f => f.Bill)
            .Where(f => (f.Status == PlatformFeeStatus.Pending || f.Status == PlatformFeeStatus.Billed || f.Status == PlatformFeeStatus.Paid) &&
                        (f.Booking.Status == BookingStatus.Cancelled || f.Booking.Status == BookingStatus.Rejected));
        if (sellerId != null) rq = rq.Where(f => f.SellerId == sellerId);
        foreach (var f in await rq.ToListAsync(ct))
        {
            if (f.Status == PlatformFeeStatus.Billed && f.Bill is { Status: PlatformBillStatus.Open or PlatformBillStatus.Overdue } bill)
            {
                bill.FeeCount--; bill.FeesTotal -= f.Amount; bill.Amount = Math.Max(0, bill.FeesTotal + bill.Adjustment);
                if (bill.Amount == 0) { bill.Status = PlatformBillStatus.Paid; bill.PaidAt = DateTime.UtcNow; bill.PaidVia = "Nothing to pay"; }
                f.BillId = null;
            }
            f.Note = f.Status == PlatformFeeStatus.Paid ? "Booking cancelled: credited on the next bill" : "Booking cancelled";
            f.Status = PlatformFeeStatus.Reversed;
            reversed++;
        }
        if (charged + reversed > 0) await db.SaveChangesAsync(ct);
        return (charged, reversed);
    }

    // ---------------- Monthly bills ----------------

    private static DateTime MonthStart(DateTime d) => new(d.Year, d.Month, 1, 0, 0, 0, DateTimeKind.Utc);

    private async Task<int> GraceDaysAsync() =>
        int.TryParse(await db.SiteSettings.AsNoTracking().Where(s => s.Key == "subs.graceDays").Select(s => s.Value).FirstOrDefaultAsync(), out var d) ? d : 7;

    /// <summary>Bills every seller's unbilled fees from before this month (or up to now when <paramref name="includeCurrentMonth"/>, for admin / testing).</summary>
    public async Task<int> RunBillingAsync(bool includeCurrentMonth = false, CancellationToken ct = default)
    {
        var s = await GetSettingsAsync();
        var now = DateTime.UtcNow;
        var cutoff = includeCurrentMonth ? now.AddSeconds(1) : MonthStart(now);
        var pending = await db.PlatformFees.Where(f => f.Status == PlatformFeeStatus.Pending && f.ChargedAt < cutoff).ToListAsync(ct);
        // Fees reversed after their bill was paid: credit on the next bill.
        var credits = await db.PlatformFees.Where(f => f.Status == PlatformFeeStatus.Reversed && f.BillId != null && f.Bill!.Status == PlatformBillStatus.Paid && f.Note != null && f.Note.EndsWith("credited on the next bill")).ToListAsync(ct);
        var created = 0;
        var fineBills = new List<(Penalty Fine, PlatformBill Bill)>();
        var fines = await db.Penalties.Where(p => p.Kind == PenaltyKind.Fine && p.Status == PenaltyStatus.Active && p.BillId == null && p.Amount > 0 && p.CreatedAt < cutoff).ToListAsync(ct);
        foreach (var seller in pending.Select(f => f.SellerId).Union(credits.Select(f => f.SellerId)).Union(fines.Select(f => f.SellerId)).Distinct())
        {
            var fees = pending.Where(f => f.SellerId == seller).ToList();
            var myFines = fines.Where(f => f.SellerId == seller).ToList();
            var total = fees.Sum(f => f.Amount) + myFines.Sum(f => f.Amount ?? 0); // service-level fines are billed with the fees
            if (total <= 0) continue; // credits wait for a bill with fees on it
            decimal adj = 0;
            foreach (var c in credits.Where(f => f.SellerId == seller).OrderBy(f => f.Id))
            {
                var give = c.Amount - c.RedeemedAmount;
                if (give <= 0 || total + adj - give < 0) continue;
                adj -= give;
                c.Note = $"Booking cancelled: credited on bill {{0}}";
            }
            var month = MonthStart(fees.Count > 0 ? fees.Max(f => f.ChargedAt) : myFines.Max(f => f.CreatedAt));
            var number = $"PF-{month:yyyyMM}-{seller:D4}";
            var n = 1;
            while (await db.PlatformBills.AnyAsync(b => b.Number == number, ct) || db.PlatformBills.Local.Any(b => b.Number == number)) number = $"PF-{month:yyyyMM}-{seller:D4}-{++n}";
            var bill = new PlatformBill
            {
                Number = number, SellerId = seller, Month = month, FeeCount = fees.Count, FeesTotal = total, Adjustment = adj, Amount = Math.Max(0, total + adj),
                DueAt = now.Date.AddDays(s.DueDays).AddHours(23).AddMinutes(59),
            };
            if (bill.Amount == 0) { bill.Status = PlatformBillStatus.Paid; bill.PaidAt = now; bill.PaidVia = "Nothing to pay"; }
            db.PlatformBills.Add(bill);
            foreach (var f in fees) { f.Bill = bill; f.Status = bill.Status == PlatformBillStatus.Paid ? PlatformFeeStatus.Paid : PlatformFeeStatus.Billed; }
            foreach (var f in myFines) fineBills.Add((f, bill)); // linked below once the bill has its id
            foreach (var c in credits.Where(f => f.SellerId == seller && f.Note!.Contains("{0}"))) c.Note = c.Note!.Replace("{0}", number);
            if (bill.Status == PlatformBillStatus.Open)
                await notify.NotifyAsync(seller, "fees.bill", $"Platform fee bill {number}: INR {bill.Amount:N2}",
                    $"Your platform fees for {month:MMMM yyyy}: {fees.Count} booking(s), INR {bill.Amount:N2}. Please pay by {bill.DueAt:dd MMM yyyy}. Paid fees count toward your plan payment.", "/app/platform-fees");
            created++;
        }
        await db.SaveChangesAsync(ct);
        // Link fines to the bill they were added to (the bill ids exist now).
        foreach (var (f, bill) in fineBills) f.BillId = bill.Id;
        if (fineBills.Count > 0) await db.SaveChangesAsync(ct);
        return created;
    }

    /// <summary>Overdue bills: a notice after the due date; after the plan grace days the seller's listings are paused (admin setting).</summary>
    public async Task<(int Overdue, int Paused)> RunOverdueAsync(CancellationToken ct = default)
    {
        var s = await GetSettingsAsync();
        var grace = await GraceDaysAsync();
        var now = DateTime.UtcNow;
        int overdue = 0, paused = 0;
        foreach (var b in await db.PlatformBills.Where(b => (b.Status == PlatformBillStatus.Open || b.Status == PlatformBillStatus.Overdue) && b.DueAt < now).ToListAsync(ct))
        {
            if (b.ReminderStage < 1)
            {
                b.Status = PlatformBillStatus.Overdue; b.ReminderStage = 1; overdue++;
                await notify.NotifyAsync(b.SellerId, "fees.overdue", $"Platform fee bill {b.Number} is overdue",
                    $"INR {b.Amount:N2} was due on {b.DueAt:dd MMM yyyy}." + (s.PauseWhenOverdue ? $" Pay within {grace} day(s) (by {b.DueAt.AddDays(grace):dd MMM yyyy}) or your listings will be paused." : ""), "/app/platform-fees", sms: true);
                await notify.NotifyAdminsAsync("fees.overdue", "Platform fee bill overdue", $"Bill {b.Number}: INR {b.Amount:N2} unpaid (seller #{b.SellerId}).", "/admin/platform-fees");
            }
            else if (b.ReminderStage < 2 && s.PauseWhenOverdue && now > b.DueAt.AddDays(grace))
            {
                b.ReminderStage = 2; paused++;
                var listings = await db.Inventories.Where(i => i.SellerId == b.SellerId && (i.Status == InventoryStatus.Active || i.Status == InventoryStatus.SoldOut)).ToListAsync(ct);
                foreach (var i in listings) { i.Status = InventoryStatus.Paused; i.PausedForPlan = true; }
                await notify.NotifyAsync(b.SellerId, "fees.paused", "Your listings are paused",
                    $"Platform fee bill {b.Number} (INR {b.Amount:N2}) is still unpaid. {listings.Count} listing(s) are paused, not deleted: pay the bill to bring them back.", "/app/platform-fees", sms: true);
            }
        }
        await db.SaveChangesAsync(ct);
        return (overdue, paused);
    }

    /// <summary>True while an unpaid bill has paused the seller's listings.</summary>
    public Task<bool> HasBlockingBillAsync(int sellerId) =>
        db.PlatformBills.AnyAsync(b => b.SellerId == sellerId && b.Status == PlatformBillStatus.Overdue && b.ReminderStage >= 2);

    /// <summary>Marks a bill paid (online, offline by admin, or waived) and restores listings it paused.</summary>
    public async Task MarkPaidAsync(PlatformBill b, string via, string? reference, bool waived = false, string? note = null)
    {
        if (b.Status is PlatformBillStatus.Paid or PlatformBillStatus.Waived) return;
        var wasBlocking = b.Status == PlatformBillStatus.Overdue && b.ReminderStage >= 2;
        b.Status = waived ? PlatformBillStatus.Waived : PlatformBillStatus.Paid;
        b.PaidAt = DateTime.UtcNow; b.PaidVia = via; b.PaymentReference = reference; b.AdminNote = note ?? b.AdminNote;
        foreach (var f in await db.PlatformFees.Where(f => f.BillId == b.Id && f.Status == PlatformFeeStatus.Billed).ToListAsync())
            f.Status = waived ? PlatformFeeStatus.Waived : PlatformFeeStatus.Paid;
        await notify.NotifyAsync(b.SellerId, "fees.paid", waived ? $"Bill {b.Number} waived" : $"Bill {b.Number} paid",
            waived ? $"The platform waived bill {b.Number} (INR {b.Amount:N2}).{(note != null ? " " + note : "")}" : $"Thank you: INR {b.Amount:N2} received for bill {b.Number}. These fees now count toward your next plan payment.", "/app/platform-fees", email: !waived);
        if (wasBlocking && !await db.PlatformBills.AnyAsync(x => x.Id != b.Id && x.SellerId == b.SellerId && x.Status == PlatformBillStatus.Overdue && x.ReminderStage >= 2))
        {
            var seller = await db.Users.FirstAsync(u => u.Id == b.SellerId);
            var planOk = seller.Plan != PlanTier.Basic && (seller.PlanExpiresAt == null || seller.PlanExpiresAt > DateTime.UtcNow.AddDays(-await GraceDaysAsync()));
            if (planOk)
            {
                var paused = await db.Inventories.Where(i => i.SellerId == b.SellerId && i.PausedForPlan).ToListAsync();
                foreach (var i in paused)
                {
                    i.PausedForPlan = false;
                    i.Status = !i.UseRateCalendar && i.AvailableQuantity == 0 && i.SourceInventoryId == null ? InventoryStatus.SoldOut : InventoryStatus.Active;
                }
                if (paused.Count > 0) await notify.NotifyAsync(b.SellerId, "fees.restored", "Your listings are back", $"{paused.Count} listing(s) are active again.", "/app/inventory", email: false);
            }
        }
    }

    // ---------------- Fees count toward the plan ----------------

    /// <summary>Paid fees not yet used, within the redeem window, when redeeming is on for this cycle.</summary>
    public async Task<(decimal Amount, int Count)> RedeemableAsync(int sellerId, BillingCycle cycle)
    {
        var s = await GetSettingsAsync();
        if (cycle == BillingCycle.Monthly ? !s.RedeemMonthly : !s.RedeemYearly) return (0, 0);
        var since = DateTime.UtcNow.AddMonths(-s.RedeemMonths);
        var rows = await db.PlatformFees.AsNoTracking().Where(f => f.SellerId == sellerId && f.Status == PlatformFeeStatus.Paid && f.ChargedAt >= since && f.Amount > f.RedeemedAmount)
            .Select(f => f.Amount - f.RedeemedAmount).ToListAsync();
        return (rows.Sum(), rows.Count);
    }

    /// <summary>Uses <paramref name="amount"/> of the seller's paid fees (oldest first) against a plan payment.</summary>
    public async Task RedeemAsync(int sellerId, decimal amount)
    {
        var s = await GetSettingsAsync();
        var since = DateTime.UtcNow.AddMonths(-s.RedeemMonths);
        foreach (var f in await db.PlatformFees.Where(f => f.SellerId == sellerId && f.Status == PlatformFeeStatus.Paid && f.ChargedAt >= since && f.Amount > f.RedeemedAmount).OrderBy(f => f.ChargedAt).ToListAsync())
        {
            if (amount <= 0) break;
            var use = Math.Min(amount, f.Amount - f.RedeemedAmount);
            f.RedeemedAmount += use; f.RedeemedAt = DateTime.UtcNow; amount -= use;
        }
    }

    // ---------------- Views ----------------

    public static PlatformBillDto ToDto(PlatformBill b, string? seller = null) =>
        new(b.Id, b.Number, b.SellerId, seller ?? b.Seller?.AgencyName ?? "", b.Month, b.FeeCount, b.FeesTotal, b.Adjustment, b.Amount, b.Status.ToString(), b.DueAt, b.PaidAt, b.PaidVia, b.PaymentReference, b.AdminNote, b.CreatedAt);

    public static PlatformFeeDto ToDto(PlatformFee f) =>
        new(f.Id, f.BookingId, f.Booking?.Reference ?? "", f.Booking?.Inventory?.Title ?? "", f.Booking?.Inventory?.Category.ToString() ?? "", f.Booking?.Buyer?.AgencyName,
            f.ChargedAt, f.SaleAmount, f.SaleCurrency, f.FxRate, f.Basis, f.Amount, f.Status.ToString(), f.Bill?.Number, f.RedeemedAmount, f.Note, f.FromBuyer);

    public async Task<PlatformFeeSummaryDto> SummaryAsync(int sellerId)
    {
        await SyncAsync(sellerId);
        var s = await GetSettingsAsync();
        var seller = await db.Users.AsNoTracking().FirstAsync(u => u.Id == sellerId);
        var monthStart = MonthStart(DateTime.UtcNow);
        var live = db.PlatformFees.AsNoTracking().Where(f => f.SellerId == sellerId && f.Status != PlatformFeeStatus.Reversed && f.Status != PlatformFeeStatus.Waived);
        var thisMonth = await live.Where(f => f.ChargedAt >= monthStart).Select(f => f.Amount).ToListAsync();
        var unbilled = await live.Where(f => f.Status == PlatformFeeStatus.Pending).SumAsync(f => (decimal?)f.Amount) ?? 0;
        var bills = await db.PlatformBills.AsNoTracking().Where(b => b.SellerId == sellerId).OrderByDescending(b => b.Id).Take(24).ToListAsync();
        var recent = await db.PlatformFees.AsNoTracking().Include(f => f.Booking).ThenInclude(b => b.Inventory).Include(f => f.Booking).ThenInclude(b => b.Buyer).Include(f => f.Bill)
            .Where(f => f.SellerId == sellerId).OrderByDescending(f => f.Id).Take(100).ToListAsync();
        var cycle = await db.SubscriptionPeriods.AsNoTracking().Where(x => x.UserId == sellerId && x.Kind == SubscriptionKind.Plan && x.Tier == seller.Plan)
            .OrderByDescending(x => x.EndAt).Select(x => (BillingCycle?)x.Cycle).FirstOrDefaultAsync() ?? BillingCycle.Yearly;
        var (credit, _) = await RedeemableAsync(sellerId, cycle == BillingCycle.Monthly || !s.RedeemYearly ? BillingCycle.Monthly : BillingCycle.Yearly);
        var rules = s.Rules.Where(r => r.Plan == null || r.Plan == seller.Plan).ToList();
        var ruleText = rules.Count == 0 ? "No platform fee on your plan." : string.Join("; ", rules.OrderBy(r => r.Category != null).Select(r => (r.Category?.ToString() ?? "All products") + ": " + Describe(r)));
        return new PlatformFeeSummaryDto(s.Enabled, thisMonth.Sum(), thisMonth.Count, unbilled,
            bills.Where(b => b.Status == PlatformBillStatus.Open).Sum(b => b.Amount), bills.Where(b => b.Status == PlatformBillStatus.Overdue).Sum(b => b.Amount),
            credit, s.RedeemMonthly, s.RedeemYearly, s.RedeemMonths, ruleText, bills.Select(b => ToDto(b, seller.AgencyName)).ToList(), recent.Select(ToDto).ToList(),
            seller.FeeFromBuyer, s.AllowFromBuyer,
            await db.Inventories.CountAsync(i => i.SellerId == sellerId && i.FeeFromBuyer == true),
            await db.Inventories.CountAsync(i => i.SellerId == sellerId && i.FeeFromBuyer == false), s.FeePayer, CapFor(s, seller.Plan), s.ChargeWebsiteSales);
    }

    public async Task<AdminFeeOverviewDto> OverviewAsync()
    {
        await SyncAsync();
        var monthStart = MonthStart(DateTime.UtcNow);
        var live = db.PlatformFees.AsNoTracking().Where(f => f.Status != PlatformFeeStatus.Reversed && f.Status != PlatformFeeStatus.Waived);
        var thisMonth = await live.Where(f => f.ChargedAt >= monthStart).Select(f => f.Amount).ToListAsync();
        var unbilled = await live.Where(f => f.Status == PlatformFeeStatus.Pending).SumAsync(f => (decimal?)f.Amount) ?? 0;
        var bills = await db.PlatformBills.AsNoTracking().Include(b => b.Seller).OrderByDescending(b => b.Id).Take(300).ToListAsync();
        var redeemed = await db.PlatformFees.AsNoTracking().SumAsync(f => (decimal?)f.RedeemedAmount) ?? 0;
        var perSeller = await live.GroupBy(f => f.SellerId).Select(g => new
        {
            SellerId = g.Key, Count = g.Count(), Fees = g.Sum(f => f.Amount),
            Unbilled = g.Where(f => f.Status == PlatformFeeStatus.Pending).Sum(f => f.Amount),
            Due = g.Where(f => f.Status == PlatformFeeStatus.Billed).Sum(f => f.Amount),
        }).ToListAsync();
        var ids = perSeller.Select(x => x.SellerId).ToList();
        var users = await db.Users.AsNoTracking().Where(u => ids.Contains(u.Id)).ToDictionaryAsync(u => u.Id);
        return new AdminFeeOverviewDto(thisMonth.Sum(), thisMonth.Count, unbilled,
            bills.Where(b => b.Status == PlatformBillStatus.Open).Sum(b => b.Amount), bills.Where(b => b.Status == PlatformBillStatus.Overdue).Sum(b => b.Amount),
            bills.Where(b => b.Status == PlatformBillStatus.Paid && b.PaidAt >= monthStart).Sum(b => b.Amount), redeemed,
            bills.Select(b => ToDto(b)).ToList(),
            perSeller.OrderByDescending(x => x.Fees).Select(x => new SellerFeeRow(x.SellerId, users[x.SellerId].AgencyName, PlanRules.Name(users[x.SellerId].Plan), x.Count, x.Fees, x.Unbilled, x.Due)).ToList());
    }
}

/// <summary>Charges new sales and reverses cancelled ones every 15 minutes; bills last month on the 1st; overdue notices daily.</summary>
public class PlatformFeeJobs(IServiceScopeFactory scopes, ILogger<PlatformFeeJobs> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        try { await Task.Delay(TimeSpan.FromMinutes(1), ct); } catch (OperationCanceledException) { return; }
        while (!ct.IsCancellationRequested)
        {
            try
            {
                using var scope = scopes.CreateScope();
                var fees = scope.ServiceProvider.GetRequiredService<PlatformFees>();
                var (c, r) = await fees.SyncAsync(ct: ct);
                var bills = await fees.RunBillingAsync(ct: ct); // only fees from before this month
                var (o, p) = await fees.RunOverdueAsync(ct);
                if (c + r + bills + o + p > 0) log.LogInformation("Platform fees: {C} charged, {R} reversed, {B} bill(s), {O} overdue, {P} paused", c, r, bills, o, p);
            }
            catch (OperationCanceledException) { return; }
            catch (Exception ex) { log.LogWarning(ex, "Platform fee job failed"); }
            try { await Task.Delay(TimeSpan.FromMinutes(15), ct); } catch (OperationCanceledException) { return; }
        }
    }
}
