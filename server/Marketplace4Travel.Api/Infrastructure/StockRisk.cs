using System.Globalization;
using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

public record RiskDateDto(DateTime Date, int DaysLeft, int Available, decimal Price);
public record RiskRowDto(
    int Id, string Title, InventoryCategory Category, string Currency, string Unit, bool Calendar, bool RateCard,
    DateTime? ExpiresOn, int? DaysLeft, int Available, int Total, int SoldRecent, double PacePerDay,
    int ProjectedSold, int ProjectedUnsold, int SellThroughPercent, decimal ValueAtRisk, string CostBasis,
    string Level, string Reason, decimal CurrentPrice, decimal? SuggestedPrice, decimal SuggestedPercent, decimal Floor, bool CanApply,
    bool AutoPricing, decimal? FloorPrice, decimal MaxDiscountPercent, bool AllowRaise, decimal MaxRaisePercent, DateTime? LastAutoPriceAt,
    List<RiskDateDto> RiskyDates, AgentSummary? Seller = null);
public record RiskSummaryDto(List<RiskTotalDto> ValueAtRisk, int High, int Medium, int Low, int Fast, int Expired);
public record RiskTotalDto(string Currency, decimal Amount);
public record RiskReportDto(RiskSummaryDto Summary, List<RiskRowDto> Rows, RiskSettingsDto Settings);
public record RiskSettingsDto(bool AutoPricingEnabled, decimal Elasticity, decimal DefaultMaxDiscount, int RecentDays);
public record AutoPricingRequest(bool Enabled, decimal? FloorPrice, decimal MaxDiscountPercent, bool AllowRaise, decimal MaxRaisePercent);
public record ApplyPriceRequest(decimal? Percent);

/// <summary>
/// Travel stock is worth nothing after its date. For each listing (each date on date-wise listings) this compares what's left,
/// the days to go and the recent selling speed, predicts what will go unsold and the money at risk, and suggests a price change
/// to sell out in time (never below the floor). Sellers apply it with one click, or let auto-pricing do it step by step.
/// </summary>
public class StockRisk(AppDbContext db, NotificationService notify)
{
    // ---------------- Settings ----------------

    public async Task<RiskSettingsDto> GetSettingsAsync()
    {
        var all = await db.SiteSettings.AsNoTracking().Where(s => s.Key.StartsWith("risk.")).ToDictionaryAsync(s => s.Key, s => s.Value);
        decimal D(string k, decimal d) => all.TryGetValue("risk." + k, out var v) && decimal.TryParse(v, NumberStyles.Number, CultureInfo.InvariantCulture, out var x) ? x : d;
        return new RiskSettingsDto(!all.TryGetValue("risk.autoPricing", out var a) || a != "false", D("elasticity", 2), D("maxDiscount", 30), (int)D("recentDays", 14));
    }

    public async Task SaveSettingsAsync(RiskSettingsDto s)
    {
        if (s.Elasticity is < 0.5m or > 10) throw new AppException("Price sensitivity must be between 0.5 and 10.");
        if (s.DefaultMaxDiscount is < 0 or > 90) throw new AppException("Default maximum discount must be between 0% and 90%.");
        if (s.RecentDays is < 3 or > 90) throw new AppException("Selling speed window must be 3 to 90 days.");
        var values = new Dictionary<string, string>
        {
            ["risk.autoPricing"] = s.AutoPricingEnabled ? "true" : "false", ["risk.elasticity"] = s.Elasticity.ToString(CultureInfo.InvariantCulture),
            ["risk.maxDiscount"] = s.DefaultMaxDiscount.ToString(CultureInfo.InvariantCulture), ["risk.recentDays"] = s.RecentDays.ToString(CultureInfo.InvariantCulture),
        };
        var rows = await db.SiteSettings.Where(x => values.Keys.Contains(x.Key)).ToDictionaryAsync(x => x.Key);
        foreach (var (k, v) in values) if (rows.TryGetValue(k, out var r)) r.Value = v; else db.SiteSettings.Add(new SiteSetting { Key = k, Value = v });
        await db.SaveChangesAsync();
    }

    // ---------------- Report ----------------

    private IQueryable<Inventory> Candidates => db.Inventories.Include(i => i.Rates).Include(i => i.Seller)
        .Where(i => i.SourceInventoryId == null && (i.Status == InventoryStatus.Active || i.Status == InventoryStatus.Paused));

    public async Task<RiskReportDto> ReportAsync(int? sellerId)
    {
        var s = await GetSettingsAsync();
        var q = Candidates.AsNoTracking();
        if (sellerId != null) q = q.Where(i => i.SellerId == sellerId);
        var items = await q.ToListAsync();
        var rows = new List<RiskRowDto>();
        foreach (var inv in items)
        {
            var r = await AnalyseAsync(inv, s);
            if (r != null) rows.Add(sellerId == null ? r with { Seller = AgentSummary.From(inv.Seller) } : r);
        }
        var order = new Dictionary<string, int> { ["Expired"] = 0, ["High"] = 1, ["Medium"] = 2, ["Fast"] = 3, ["Low"] = 4 };
        rows = rows.OrderBy(r => order.GetValueOrDefault(r.Level, 9)).ThenByDescending(r => r.ValueAtRisk).ThenBy(r => r.DaysLeft ?? int.MaxValue).ToList();
        var summary = new RiskSummaryDto(
            rows.Where(r => r.ValueAtRisk > 0).GroupBy(r => r.Currency).Select(g => new RiskTotalDto(g.Key, g.Sum(r => r.ValueAtRisk))).OrderByDescending(t => t.Amount).ToList(),
            rows.Count(r => r.Level == "High"), rows.Count(r => r.Level == "Medium"), rows.Count(r => r.Level == "Low"), rows.Count(r => r.Level == "Fast"), rows.Count(r => r.Level == "Expired"));
        return new RiskReportDto(summary, rows, s);
    }

    private static int Units(Inventory inv, Booking b) => inv.UseRateCalendar ? b.Quantity * Math.Max(1, b.Nights) : b.Quantity;

    /// <summary>Risk for one listing, or null when it has no date (nothing expires) or nothing left to sell.</summary>
    public async Task<RiskRowDto?> AnalyseAsync(Inventory inv, RiskSettingsDto s)
    {
        var today = DateTime.UtcNow.Date;
        var since = today.AddDays(-s.RecentDays);
        var recent = await db.Bookings.AsNoTracking()
            .Where(b => b.InventoryId == inv.Id && b.HoldsStock && (b.Status == BookingStatus.Confirmed || b.Status == BookingStatus.Pending) && b.CreatedAt >= since)
            .ToListAsync();
        var soldRecent = recent.Sum(b => Units(inv, b));
        var window = Math.Max(1, Math.Min(s.RecentDays, (int)(today - inv.CreatedAt.Date).TotalDays));
        var pace = (double)soldRecent / window;
        var card = RateCards.Parse(inv.RateCardJson);

        int available, total, projectedSold;
        int? daysLeft; DateTime? expires;
        var riskyDates = new List<RiskDateDto>();
        if (inv.UseRateCalendar)
        {
            var future = inv.Rates.Where(r => !r.IsClosed && r.Date >= today && r.AvailableQuantity > 0).OrderBy(r => r.Date).ToList();
            if (future.Count == 0) return null;
            available = future.Sum(r => r.AvailableQuantity);
            total = inv.Rates.Where(r => r.Date >= today && !r.IsClosed).Sum(r => r.TotalQuantity);
            // Each date expires on its own day; the listing's recent speed is assumed to spread across its open dates.
            var perDate = pace / future.Count;
            projectedSold = 0;
            foreach (var r in future)
            {
                var dl = (int)(r.Date - today).TotalDays;
                var sold = (int)Math.Min(r.AvailableQuantity, Math.Floor(perDate * Math.Max(dl, 0)));
                projectedSold += sold;
                if (r.AvailableQuantity - sold > 0 && dl <= 30) riskyDates.Add(new RiskDateDto(r.Date, dl, r.AvailableQuantity, r.NetPrice));
            }
            expires = future[0].Date; daysLeft = (int)(future[0].Date - today).TotalDays;
            riskyDates = riskyDates.Take(10).ToList();
        }
        else
        {
            expires = (inv.EndDate ?? inv.StartDate)?.Date;
            if (expires == null || inv.AvailableQuantity <= 0) return null;
            available = inv.AvailableQuantity; total = inv.TotalQuantity;
            daysLeft = (int)(expires.Value - today).TotalDays;
            projectedSold = daysLeft < 0 ? 0 : (int)Math.Min(available, Math.Floor(pace * daysLeft.Value));
        }

        var unsold = Math.Max(0, available - projectedSold);
        var costBasis = inv.PurchaseCost is > 0 ? "purchase cost" : "your price";
        var unitValue = inv.PurchaseCost is > 0 ? inv.PurchaseCost.Value : inv.NetPrice;
        var valueAtRisk = Math.Round(unsold * unitValue, 2);
        var sellThrough = available == 0 ? 100 : (int)Math.Round(100.0 * projectedSold / available);
        var dleft = daysLeft ?? 0;
        var fast = !inv.UseRateCalendar && dleft > 3 && pace * dleft > available * 1.5;

        string level, reason;
        if (dleft < 0) { level = "Expired"; reason = $"The date has passed with {available} {inv.Unit}(s) unsold."; }
        else if (unsold > 0 && (dleft <= 7 || (unsold * 2 >= available && dleft <= 30))) { level = "High"; reason = Explain(); }
        else if (unsold * 5 >= available && unsold > 0) { level = "Medium"; reason = Explain(); }
        else if (fast) { level = "Fast"; reason = $"Selling fast: at {pace:0.#} a day it would sell out about {Math.Max(1, (int)(available / pace))} days early."; }
        else { level = "Low"; reason = unsold == 0 ? "On track to sell out before the date." : Explain(); }
        string Explain() => pace <= 0
            ? $"No sales in the last {s.RecentDays} days, {available} {inv.Unit}(s) left and {dleft} day(s) to go."
            : $"Selling about {pace:0.#} a day; about {unsold} of {available} would be left on the date.";

        // ---- price suggestion ----
        var floor = inv.FloorPrice ?? inv.PurchaseCost ?? 0;
        var maxDisc = inv.AutoPricing ? inv.MaxDiscountPercent : (inv.MaxDiscountPercent > 0 ? inv.MaxDiscountPercent : s.DefaultMaxDiscount);
        decimal pct = 0;
        if (level is "High" or "Medium" && dleft >= 0)
        {
            if (pace > 0)
            {
                var needed = (double)available / Math.Max(1, dleft);
                pct = -(decimal)Math.Min((double)maxDisc, Math.Max(0, (needed / pace - 1) / (double)s.Elasticity * 100));
            }
            else pct = -(dleft <= 7 ? maxDisc : dleft <= 14 ? maxDisc * 2 / 3 : dleft <= 30 ? maxDisc / 3 : maxDisc / 6);
        }
        else if (fast && inv.AllowRaise) pct = Math.Min(inv.MaxRaisePercent, 10);
        var current = inv.UseRateCalendar ? (riskyDates.Count > 0 ? riskyDates.Average(d => d.Price) : inv.NetPrice) : inv.NetPrice;
        decimal? suggested = null;
        if (pct != 0 && current > 0)
        {
            var p = Math.Round(current * (1 + pct / 100m), 0);
            if (p < floor) p = floor;
            if (p != current) { suggested = p; pct = Math.Round((p - current) / current * 100m, 1); } else pct = 0;
        }
        if (suggested == null) pct = 0;
        var canApply = suggested != null && card == null && dleft >= 0;

        return new RiskRowDto(inv.Id, inv.Title, inv.Category, inv.Currency, inv.Unit, inv.UseRateCalendar, card != null, expires, daysLeft, available, total, soldRecent,
            Math.Round(pace, 2), projectedSold, unsold, sellThrough, valueAtRisk, costBasis, level, reason, Math.Round(current, 2), suggested, pct, floor, canApply,
            inv.AutoPricing, inv.FloorPrice, inv.MaxDiscountPercent, inv.AllowRaise, inv.MaxRaisePercent, inv.LastAutoPriceAt, riskyDates);
    }

    // ---------------- Changing prices ----------------

    /// <summary>Applies a % change to the seller's own price (and future open dates for date-wise listings), never below the floor.</summary>
    public async Task<(decimal From, decimal To)> ApplyAsync(Inventory inv, decimal percent, string why)
    {
        if (RateCards.Parse(inv.RateCardJson) != null) throw new AppException("This listing uses a rate card. Change the prices on the rate card.");
        if (percent is < -90 or > 100) throw new AppException("The change must be between -90% and +100%.");
        var floor = inv.FloorPrice ?? inv.PurchaseCost ?? 0;
        decimal Price(decimal p) => Math.Max(floor, Math.Round(p * (1 + percent / 100m), 0));
        decimal from, to;
        if (inv.UseRateCalendar)
        {
            var today = DateTime.UtcNow.Date;
            var future = inv.Rates.Where(r => r.Date >= today && !r.IsClosed).ToList();
            if (future.Count == 0) throw new AppException("No open dates to change.");
            from = Math.Round(future.Average(r => r.NetPrice), 2);
            foreach (var r in future) r.NetPrice = Price(r.NetPrice);
            to = Math.Round(future.Average(r => r.NetPrice), 2);
            MarketService.RecalcCalendarSummary(inv);
        }
        else
        {
            from = inv.NetPrice;
            inv.NetPrice = Price(inv.NetPrice);
            to = inv.NetPrice;
        }
        inv.UpdatedAt = DateTime.UtcNow;
        await db.SaveChangesAsync();
        return (from, to);
    }

    public async Task SetAutoAsync(Inventory inv, AutoPricingRequest r)
    {
        if (r.MaxDiscountPercent is < 0 or > 90) throw new AppException("Maximum discount must be between 0% and 90%.");
        if (r.MaxRaisePercent is < 0 or > 50) throw new AppException("Maximum raise must be between 0% and 50%.");
        if (r.FloorPrice is < 0) throw new AppException("The floor price can't be negative.");
        if (r.Enabled && RateCards.Parse(inv.RateCardJson) != null) throw new AppException("Auto-pricing isn't available for rate-card listings.");
        if (r.Enabled && !(await GetSettingsAsync()).AutoPricingEnabled) throw new AppException("Auto-pricing is switched off by the platform.");
        if (r.Enabled && !inv.AutoPricing) inv.AutoAnchorPrice = inv.NetPrice; // limits are measured from the price when auto-pricing starts
        inv.AutoPricing = r.Enabled; inv.FloorPrice = r.FloorPrice; inv.MaxDiscountPercent = r.MaxDiscountPercent;
        inv.AllowRaise = r.AllowRaise; inv.MaxRaisePercent = r.MaxRaisePercent;
        await db.SaveChangesAsync();
    }

    /// <summary>Auto-pricing: at most one step a day per listing, within the floor, the max discount and the max raise from the starting price.</summary>
    public async Task<int> RunAutoAsync(CancellationToken ct)
    {
        var s = await GetSettingsAsync();
        if (!s.AutoPricingEnabled) return 0;
        var cutoff = DateTime.UtcNow.AddHours(-23);
        var items = await Candidates.Where(i => i.AutoPricing && i.Status == InventoryStatus.Active && (i.LastAutoPriceAt == null || i.LastAutoPriceAt < cutoff)).Take(200).ToListAsync(ct);
        var changed = 0;
        foreach (var inv in items)
        {
            var row = await AnalyseAsync(inv, s);
            if (row?.SuggestedPrice == null || !row.CanApply || Math.Abs(row.SuggestedPercent) < 2) continue;
            var anchor = inv.AutoAnchorPrice ?? inv.NetPrice;
            var pct = row.SuggestedPercent;
            if (!inv.UseRateCalendar)
            {
                var low = anchor * (1 - inv.MaxDiscountPercent / 100m); var high = anchor * (1 + (inv.AllowRaise ? inv.MaxRaisePercent : 0) / 100m);
                var target = Math.Clamp(row.SuggestedPrice.Value, Math.Min(low, inv.NetPrice), Math.Max(high, inv.NetPrice));
                if (target == inv.NetPrice) continue;
                pct = Math.Round((target - inv.NetPrice) / inv.NetPrice * 100m, 2);
            }
            var (from, to) = await ApplyAsync(inv, pct, "auto");
            inv.LastAutoPriceAt = DateTime.UtcNow;
            await notify.NotifyAsync(inv.SellerId, "risk.autoprice", "Auto-pricing changed a price",
                $"{inv.Title}: your price {inv.Currency} {from:N0} → {to:N0}. {row.Reason}", "/app/stock-risk", email: true);
            await db.SaveChangesAsync(ct);
            changed++;
        }
        return changed;
    }
}

/// <summary>Runs auto-pricing every hour (each listing changes at most once a day).</summary>
public class AutoPricingJob(IServiceScopeFactory scopes, ILogger<AutoPricingJob> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        try { await Task.Delay(TimeSpan.FromMinutes(1), ct); } catch (OperationCanceledException) { return; }
        while (!ct.IsCancellationRequested)
        {
            try
            {
                using var scope = scopes.CreateScope();
                var n = await scope.ServiceProvider.GetRequiredService<StockRisk>().RunAutoAsync(ct);
                if (n > 0) log.LogInformation("Auto-pricing changed {Count} listing(s)", n);
            }
            catch (OperationCanceledException) { return; }
            catch (Exception ex) { log.LogWarning(ex, "Auto-pricing failed"); }
            try { await Task.Delay(TimeSpan.FromHours(1), ct); } catch (OperationCanceledException) { return; }
        }
    }
}
