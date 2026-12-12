using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>Low-stock levels. A level applies to the whole listing, or to each date on a calendar listing.</summary>
public static class StockRules
{
    public const decimal AutoShare = 0.2m;

    /// <summary>Effective alert level: the seller's own number, or 20% of stock (at least 1) when not set. 0 = alerts off.</summary>
    public static int Level(int? setting, int total) =>
        setting ?? (total <= 0 ? 0 : Math.Max(1, (int)Math.Ceiling(total * AutoShare)));

    public static bool IsLow(int available, int total, int? setting)
    {
        var level = Level(setting, total);
        return level > 0 && total > 0 && available <= level;
    }

    public static List<InventoryRate> LowDates(Inventory inv) =>
        inv.Rates.Where(r => r.Date >= DateTime.UtcNow.Date && !r.IsClosed && IsLow(r.AvailableQuantity, r.TotalQuantity, inv.LowStockAlert))
            .OrderBy(r => r.Date).ToList();

    /// <summary>True when the listing needs attention: sold out, or at/below its alert level.</summary>
    public static bool NeedsAttention(Inventory inv)
    {
        if (inv.IsResale || inv.Status is InventoryStatus.Paused or InventoryStatus.Expired or InventoryStatus.Draft) return false;
        if (inv.UseRateCalendar) return LowDates(inv).Count > 0;
        return inv.AvailableQuantity == 0 || IsLow(inv.AvailableQuantity, inv.TotalQuantity, inv.LowStockAlert);
    }

    /// <summary>Re-arms alerts once stock is back above the level (after a cancellation or the seller adding stock).</summary>
    public static void Rearm(Inventory inv)
    {
        if (inv.LowStockNotified && !IsLow(inv.AvailableQuantity, inv.TotalQuantity, inv.LowStockAlert) && inv.AvailableQuantity > 0)
            inv.LowStockNotified = false;
        foreach (var r in inv.Rates.Where(r => r.LowStockNotified))
            if (r.AvailableQuantity > 0 && !IsLow(r.AvailableQuantity, r.TotalQuantity, inv.LowStockAlert)) r.LowStockNotified = false;
    }
}

/// <summary>Sales, stock and break-even figures for one of the seller's listings.</summary>
public class StockInsights(AppDbContext db, MarketService market)
{
    private static int UnitsOf(Inventory inv, Booking b) => inv.UseRateCalendar ? b.Quantity * Math.Max(1, b.Nights) : b.Quantity;

    public async Task<InventoryPerformanceDto> BuildAsync(Inventory inv)
    {
        var today = DateTime.UtcNow.Date;
        var bookings = await db.Bookings.AsNoTracking()
            .Where(b => b.InventoryId == inv.Id && b.SellerId == inv.SellerId && (b.Status == BookingStatus.Confirmed || b.Status == BookingStatus.Pending))
            .ToListAsync();
        var confirmed = bookings.Where(b => b.Status == BookingStatus.Confirmed).ToList();
        var pending = bookings.Where(b => b.Status == BookingStatus.Pending).ToList();

        var sold = confirmed.Sum(b => UnitsOf(inv, b));
        var held = pending.Sum(b => UnitsOf(inv, b));
        var revenue = confirmed.Sum(b => b.TotalAmount);
        var pendingRevenue = pending.Sum(b => b.TotalAmount);

        // Timeline of cumulative confirmed sales.
        var timeline = new List<PerformancePointDto> { new(inv.CreatedAt.Date, 0, 0) };
        int cu = 0; decimal cr = 0;
        foreach (var g in confirmed.GroupBy(b => (b.ConfirmedAt ?? b.CreatedAt).Date).OrderBy(g => g.Key))
        {
            cu += g.Sum(b => UnitsOf(inv, b)); cr += g.Sum(b => b.TotalAmount);
            if (g.Key == timeline[^1].Date) timeline[^1] = new(g.Key, cu, cr);
            else timeline.Add(new(g.Key, cu, cr));
        }

        if (inv.IsResale)
        {
            // Resellers buy only when they sell, so there's no upfront cost to recover. Show the margin instead.
            var upIds = confirmed.Where(b => b.UpstreamBookingId != null).Select(b => b.UpstreamBookingId!.Value).ToList();
            var upCost = (await db.Bookings.AsNoTracking().Where(b => upIds.Contains(b.Id)).Select(b => b.TotalAmount).ToListAsync()).Sum() * inv.ResaleFxRate;
            var rv = await market.ResaleViewAsync(inv);
            return new InventoryPerformanceDto(inv.Id, inv.Title, inv.Currency, inv.Unit, true, inv.UseRateCalendar, rv?.Start ?? inv.StartDate, inv.CreatedAt, inv.Status,
                0, sold, held, rv?.Available ?? 0, 0, inv.LowStockAlert, false, [],
                null, null, revenue, pendingRevenue, sold > 0 ? Math.Round(revenue / sold, 2) : 0, sold == 0, null, revenue - upCost, null,
                rv?.Start is { } s ? (int)(s.Date - today).TotalDays : null, 0, null, "resale", Math.Round(upCost, 2), timeline);
        }

        int total, available;
        if (inv.UseRateCalendar)
        {
            var open = inv.Rates.Where(r => !r.IsClosed).ToList();
            total = open.Sum(r => r.TotalQuantity);
            available = open.Where(r => r.Date >= today).Sum(r => r.AvailableQuantity);
        }
        else { total = inv.TotalQuantity; available = inv.AvailableQuantity; }

        var lowDates = inv.UseRateCalendar
            ? StockRules.LowDates(inv).Select(r => new LowStockDateDto(r.Date, r.AvailableQuantity, r.TotalQuantity)).ToList()
            : [];
        var level = inv.UseRateCalendar ? StockRules.Level(inv.LowStockAlert, inv.Rates.Select(r => r.TotalQuantity).DefaultIfEmpty(0).Max()) : StockRules.Level(inv.LowStockAlert, total);

        // Average selling price so far; before the first sale, estimate with the open-marketplace price.
        var avgIsEstimate = sold == 0;
        var avg = sold > 0 ? revenue / sold : inv.TierPrice(CustomerTier.Open, inv.NetPrice);

        // Buying cost (25 Nov 2026): per date and per fare bucket when set (date bucket → date → bucket default → listing), else the listing's.
        var fbk = FareBuckets.Parse(inv.FareBucketsJson);
        decimal? UnitCostOf(InventoryRate? r, FareBucket? b)
        {
            var o = b != null && r != null ? FareBuckets.ParseRate(r.BucketsJson)?.FirstOrDefault(x => x.Id == b.Id) : null;
            return o?.Cost ?? r?.PurchaseCost ?? b?.Cost ?? inv.PurchaseCost;
        }
        decimal? CostOf(InventoryRate? r, int units)
        {
            if (fbk == null) return UnitCostOf(r, null) is { } u ? u * units : null;
            decimal sum = 0; var any = false;
            foreach (var b in FareBuckets.ForDate(fbk, r)) if (UnitCostOf(r, b) is { } c) { sum += c * b.Seats; any = true; }
            return any ? sum : null;
        }
        decimal? totalCost;
        List<DatePnlDto>? datePnl = null;
        if (inv.UseRateCalendar)
        {
            var open = inv.Rates.Where(r => !r.IsClosed).OrderBy(r => r.Date).ToList();
            var costs = open.Select(r => CostOf(r, r.TotalQuantity)).ToList();
            totalCost = costs.Any(c => c != null) ? costs.Sum(c => c ?? 0) : null;
            datePnl = open.Select((r, k) =>
            {
                var day = confirmed.Where(b => b.TravelDate?.Date == r.Date).ToList();
                var rev = day.Sum(b => b.TotalAmount);
                var dSold = day.Sum(b => b.Quantity);
                var dHeld = pending.Where(b => b.TravelDate?.Date == r.Date).Sum(b => b.Quantity);
                var dCost = costs[k];
                var dAvg = dSold > 0 ? rev / dSold : (decimal?)null;
                int? be = dCost is { } dc && (dAvg ?? avg) > 0 ? (int)Math.Ceiling(dc / (dAvg ?? avg)) : null;
                return new DatePnlDto(r.Date, r.TotalQuantity, dSold, dHeld, rev, dCost, dCost is { } x ? rev - x : null, be, dAvg is { } a ? Math.Round(a, 2) : null);
            }).ToList();
        }
        else totalCost = CostOf(null, total);
        int? breakEven = totalCost is { } tc && avg > 0 ? (int)Math.Ceiling(tc / avg) : null;
        decimal? profit = totalCost is { } t1 ? revenue - t1 : null;
        decimal? projected = totalCost is { } t2 ? avg * total - t2 : null;

        // Selling pace and where it lands by the sale end (departure, or the last calendar date).
        var end = inv.UseRateCalendar ? inv.EndDate : inv.StartDate;
        int? daysLeft = end is { } e ? Math.Max(0, (int)(e.Date - today).TotalDays) : null;
        var daysActive = Math.Max(1, (int)(today - inv.CreatedAt.Date).TotalDays);
        var pace = (double)sold / daysActive;
        int? projectedUnits = daysLeft is { } dl ? Math.Min(total, sold + held + (int)Math.Floor(pace * dl)) : null;

        string outlook;
        if (totalCost == null) outlook = "no-cost";
        else if (revenue >= totalCost) outlook = "reached";
        else if (breakEven > total) outlook = "cannot";
        else if (projectedUnits is { } pu && pu < breakEven) outlook = sold == 0 ? "no-sales" : "at-risk";
        else outlook = sold == 0 ? "no-sales" : "on-track";

        var isLow = StockRules.NeedsAttention(inv);
        return new InventoryPerformanceDto(inv.Id, inv.Title, inv.Currency, inv.Unit, false, inv.UseRateCalendar, inv.StartDate, inv.CreatedAt, inv.Status,
            total, sold, held, available, level, inv.LowStockAlert, isLow, lowDates,
            inv.PurchaseCost, totalCost, revenue, pendingRevenue, Math.Round(avg, 2), avgIsEstimate, breakEven, profit, projected,
            daysLeft, Math.Round(pace, 2), projectedUnits, outlook, null, timeline, datePnl);
    }
}
