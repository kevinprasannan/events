using System.Globalization;
using System.Text.Json;
using System.Text.RegularExpressions;
using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>How lowest fares are shown to the public (website visitors who are not logged in).</summary>
public enum PublicDealsMode { Off, Savings, Prices }
/// <summary>Where a category's market price comes from: an outside price API, the seller's own entry, or nowhere.</summary>
public enum CompareSource { Off, Api, Manual }

public record DealSettingsDto(
    PublicDealsMode PublicMode, bool PortalEnabled, bool OnlyWhenCheaper, int CacheHours, int DailyBudget,
    Dictionary<InventoryCategory, CompareSource> Compare, Dictionary<InventoryCategory, int?>? Providers = null,
    // Market fare watch (owner, 22 Nov 2026: "when I put inventory get a market fare just to watch automatically"): check right after a
    // listing is saved, and keep checking every listing of an API category, not only those advertised in deals. Usual seller billing.
    bool WatchOnSave = true, bool WatchAllListings = true);

/// <summary>Admin-controlled settings for deals and price comparison, stored in SiteSettings.</summary>
public class DealSettings(AppDbContext db, IConfiguration config)
{
    /// <summary>Market fare watch is on unless the admin turns it off; <c>Deals:Watch=false</c> (the older test suites) starts it off.</summary>
    private string WatchDefault => config.GetValue("Deals:Watch", true) ? "true" : "false";

    public async Task<DealSettingsDto> GetAsync()
    {
        var all = await db.SiteSettings.AsNoTracking().ToDictionaryAsync(s => s.Key, s => s.Value);
        string Get(string k, string def) => all.TryGetValue(k, out var v) ? v : def;
        var compare = Enum.GetValues<InventoryCategory>().ToDictionary(c => c, c =>
            Enum.TryParse<CompareSource>(Get($"compare.{c}", "Manual"), out var cs) && cs == CompareSource.Off ? CompareSource.Off : CompareSource.Manual);
        var providers = Enum.GetValues<InventoryCategory>().ToDictionary(c => c, c => int.TryParse(Get($"provider.{c}", ""), out var id) ? (int?)id : null);
        return new DealSettingsDto(
            Enum.TryParse<PublicDealsMode>(Get("deals.publicMode", "Prices"), out var pm) ? pm : PublicDealsMode.Prices,
            Get("deals.portal", "true") == "true",
            Get("deals.onlyWhenCheaper", "true") == "true",
            int.TryParse(Get("deals.cacheHours", "12"), out var ch) ? ch : 12,
            int.TryParse(Get("deals.dailyBudget", "150"), out var db2) ? db2 : 150,
            compare, providers, Get("deals.watchOnSave", WatchDefault) == "true", Get("deals.watchAll", WatchDefault) == "true");
    }

    public async Task SaveAsync(DealSettingsDto s)
    {
        if (s.CacheHours is < 1 or > 168) throw new AppException("Refresh interval must be between 1 and 168 hours.");
        if (s.DailyBudget is < 0 or > 100000) throw new AppException("Daily lookup limit must be between 0 and 100,000.");
        if (s.Compare.Values.Any(v => v == CompareSource.Api)) throw new AppException("Price APIs are not available: use the seller's own market price.");

        var values = new Dictionary<string, string>
        {
            ["deals.publicMode"] = s.PublicMode.ToString(),
            ["deals.portal"] = s.PortalEnabled ? "true" : "false",
            ["deals.onlyWhenCheaper"] = s.OnlyWhenCheaper ? "true" : "false",
            ["deals.cacheHours"] = s.CacheHours.ToString(CultureInfo.InvariantCulture),
            ["deals.dailyBudget"] = s.DailyBudget.ToString(CultureInfo.InvariantCulture),
            ["deals.watchOnSave"] = s.WatchOnSave ? "true" : "false",
            ["deals.watchAll"] = s.WatchAllListings ? "true" : "false",
        };
        foreach (var (cat, src) in s.Compare) values[$"compare.{cat}"] = src.ToString();
        foreach (var (cat, id) in s.Providers ?? new()) values[$"provider.{cat}"] = id?.ToString(CultureInfo.InvariantCulture) ?? "";

        var existing = await db.SiteSettings.Where(x => values.Keys.Contains(x.Key)).ToDictionaryAsync(x => x.Key);
        foreach (var (k, v) in values)
            if (existing.TryGetValue(k, out var row)) row.Value = v;
            else db.SiteSettings.Add(new SiteSetting { Key = k, Value = v });
        await db.SaveChangesAsync();
    }
}

public class DealService(AppDbContext db, DealSettings settings, MarketService market, PublicViewService publicView)
{
    private static string Norm(string? s) => Regex.Replace((s ?? "").ToLowerInvariant(), @"[^a-z0-9]+", " ").Trim();
    /// <summary>Offers on the same route are compared. A round-trip airfare is its own route (never compared with one-way fares).</summary>
    public static string RouteKey(Inventory i) => $"{i.Category}|{Norm(i.Origin)}|{Norm(i.Destination)}|{i.Currency}" +
        (i.Category == InventoryCategory.Airline && i.AttributesJson.Contains("\"Round trip\"", StringComparison.OrdinalIgnoreCase) ? "|return" : "");
    private static bool Featured(Inventory i) => i.FeaturedUntil > DateTime.UtcNow;

    private record Mp(decimal Price, string Label, string? Level, string? Carrier, DateTime At, string? Link, bool Manual);

    /// <summary>Market price per listing: the seller's own reference price (price APIs were removed with flights and hotels).</summary>
    private static Task<Dictionary<int, Mp>> MarketPricesAsync(IEnumerable<Inventory> items, DealSettingsDto s)
    {
        var result = new Dictionary<int, Mp>();
        foreach (var i in items)
            if (s.Compare[i.Category] != CompareSource.Off && i.MarketReferencePrice is > 0)
                result[i.Id] = new Mp(i.MarketReferencePrice.Value, string.IsNullOrWhiteSpace(i.MarketReferenceSource) ? "market price" : i.MarketReferenceSource!, null, null,
                    i.MarketReferenceAt ?? i.UpdatedAt, null, true);
        return Task.FromResult(result);
    }

    private static DealInfoDto Info(Inventory inv, decimal? price, int offers, decimal? lowest, Mp? mp)
    {
        decimal? savings = null; int? pct = null;
        if (price is > 0 && mp != null && mp.Price > 0)
        {
            savings = Math.Round(mp.Price - price.Value, 2);
            pct = (int)Math.Round(savings.Value / mp.Price * 100);
        }
        return new DealInfoDto(price != null && lowest != null && offers > 1 && price <= lowest, offers, lowest,
            mp?.Price, mp?.Label, mp?.Level, mp?.Carrier, savings, pct, mp?.At, mp?.Link, mp?.Manual ?? false, Featured(inv));
    }

    // ---------------- Portal (logged-in agents) ----------------

    private async Task<List<(Inventory Inv, MarketItemDto Dto)>> ViewerPoolAsync(int me)
    {
        var items = await market.VisibleTo(me, await market.MarketOf(me)).Include(i => i.Seller)
            .OrderByDescending(i => i.Id).Take(500).ToListAsync();
        var conns = await market.ConnectionsAsBuyer(me);
        var pool = new List<(Inventory, MarketItemDto)>();
        foreach (var i in items)
        {
            var rv = await market.ResaleViewAsync(i);
            if (i.IsResale && rv == null) continue;
            pool.Add((i, MarketService.ToMarketItem(i, me, conns.GetValueOrDefault(i.SellerId), false, rv)));
        }
        return pool;
    }

    public async Task<List<MarketItemDto>> EnrichAsync(int me, List<MarketItemDto> page)
    {
        var s = await settings.GetAsync();
        if (!s.PortalEnabled || page.Count == 0) return page;
        var pool = await ViewerPoolAsync(me);
        var groups = pool.Where(p => p.Dto.Price != null).GroupBy(p => RouteKey(p.Inv))
            .ToDictionary(g => g.Key, g => (Count: g.Count(), Min: g.Min(x => x.Dto.Price!.Value)));
        var ids = page.Select(p => p.Id).ToHashSet();
        var invs = pool.Where(p => ids.Contains(p.Inv.Id)).Select(p => p.Inv).ToList();
        var missing = ids.Except(invs.Select(i => i.Id)).ToList();
        if (missing.Count > 0) invs.AddRange(await db.Inventories.AsNoTracking().Where(i => missing.Contains(i.Id)).ToListAsync());
        var byId = invs.ToDictionary(i => i.Id);
        var mps = await MarketPricesAsync(invs, s);
        return page.Select(d =>
        {
            if (!byId.TryGetValue(d.Id, out var inv)) return d;
            var g = groups.GetValueOrDefault(RouteKey(inv));
            return d with { Deal = Info(inv, d.Price, g.Count, g.Count > 0 ? g.Min : null, mps.GetValueOrDefault(d.Id)) };
        }).ToList();
    }

    /// <summary>Best deals for a logged-in agent: featured listings, then the lowest offer per route, biggest saving first.</summary>
    public async Task<List<MarketItemDto>> PortalDealsAsync(int me, InventoryCategory? category, int take)
    {
        var s = await settings.GetAsync();
        if (!s.PortalEnabled) return [];
        var pool = (await ViewerPoolAsync(me)).Where(p => p.Dto.Price != null && !p.Dto.IsOwn && p.Inv.AdvertiseDeal && p.Dto.AvailableQuantity > 0 &&
                                                          (category == null || p.Inv.Category == category)).ToList();
        var groups = pool.GroupBy(p => RouteKey(p.Inv)).ToDictionary(g => g.Key, g => (Count: g.Count(), Min: g.Min(x => x.Dto.Price!.Value)));
        var chosen = pool.GroupBy(p => RouteKey(p.Inv)).Select(g => g.OrderBy(x => x.Dto.Price).First())
            .Concat(pool.Where(p => Featured(p.Inv))).DistinctBy(p => p.Inv.Id).ToList();
        var mps = await MarketPricesAsync(chosen.Select(b => b.Inv), s);
        var items = chosen.Select(b =>
        {
            var g = groups[RouteKey(b.Inv)];
            return b.Dto with { Deal = Info(b.Inv, b.Dto.Price, g.Count, g.Min, mps.GetValueOrDefault(b.Inv.Id)) };
        });
        return items.Where(d => d.Deal!.IsFeatured || !s.OnlyWhenCheaper || d.Deal.Savings is null || d.Deal.Savings > 0)
            .OrderByDescending(d => d.Deal!.IsFeatured)
            .ThenByDescending(d => d.Deal!.SavingsPercent ?? int.MinValue)
            .ThenBy(d => d.StartDate ?? DateTime.MaxValue)
            .Take(take).ToList();
    }

    // ---------------- Public website ----------------

    /// <summary>
    /// Home page snapshot (HomeShowcaseService): the lowest offer per route from the given listings, with the market comparison, prices
    /// always filled in. Lowest fare first, taking each product's cheapest before its second cheapest so one product doesn't fill the row.
    /// </summary>
    public async Task<List<PublicDealDto>> SnapshotDealsAsync(List<Inventory> items, int take)
    {
        var s = await settings.GetAsync();
        decimal Open(Inventory i) => i.TierPrice(CustomerTier.Open, i.NetPrice);
        items = items.Where(i => Open(i) > 0).ToList();
        var groups = items.GroupBy(RouteKey).ToDictionary(g => g.Key, g => (Count: g.Count(), Min: g.Min(Open)));
        var chosen = items.GroupBy(RouteKey).Select(g => g.OrderBy(Open).First()).ToList();
        var mps = await MarketPricesAsync(chosen, s);
        var list = chosen.Select(i =>
        {
            var g = groups[RouteKey(i)];
            var price = Open(i);
            var info = Info(i, price, g.Count, g.Min, mps.GetValueOrDefault(i.Id));
            var attrs = Json.ParseObject(i.AttributesJson) as System.Text.Json.Nodes.JsonObject;
            var brand = attrs?["airline"]?.ToString() ?? attrs?["hotelName"]?.ToString() ?? attrs?["cruiseLine"]?.ToString();
            return new PublicDealDto(i.Id, i.Category, i.Title, i.Origin, i.Destination, i.StartDate, i.EndDate, i.Currency, price, i.Unit, i.IsPerNight,
                info.IsLowest ? g.Count : 1, i.Seller.MarketCode, brand, info.MarketPrice, info.MarketLabel, info.PriceLevel, info.Savings, info.SavingsPercent,
                info.IsFeatured, info.Savings);
        }).ToList();
        return list.GroupBy(d => d.Category)
            .SelectMany(g => g.OrderBy(d => d.Currency == "INR" ? 0 : 1).ThenBy(d => d.Price).Select((d, rank) => (d, rank)))
            .OrderBy(x => x.rank).ThenBy(x => x.d.Currency == "INR" ? 0 : 1).ThenBy(x => x.d.Price)
            .Select(x => x.d).Take(take).ToList();
    }

    public async Task<PublicDealsDto> PublicDealsAsync(string? marketCode, InventoryCategory? category, int take)
    {
        var s = await settings.GetAsync();
        if (s.PublicMode == PublicDealsMode.Off) return new PublicDealsDto(s.PublicMode, []);
        // What visitors may see (owner, 21 Nov 2026): only a few deals, none from categories closed to visitors.
        var view = await publicView.GetAsync();
        var closed = view.Categories.Where(c => c.Mode == PublicViewMode.Off).Select(c => c.Category).ToList();
        var teaser = view.Categories.Where(c => c.Mode == PublicViewMode.Teaser).Select(c => c.Category).ToHashSet();
        take = Math.Min(take, view.DealsOnHome);
        if (take <= 0 || (category.HasValue && closed.Contains(category.Value))) return new PublicDealsDto(s.PublicMode, []);
        var today = DateTime.UtcNow.Date;
        var q = db.Inventories.AsNoTracking().Include(i => i.Seller)
            .Where(i => i.Status == InventoryStatus.Active && i.Visibility == Visibility.Marketplace && i.AdvertiseDeal && !i.TrustHold &&
                        i.SourceInventoryId == null && i.AvailableQuantity > 0 &&
                        (i.UseRateCalendar ? i.EndDate == null || i.EndDate >= today : i.StartDate == null || i.StartDate >= today));
        if (category.HasValue) q = q.Where(i => i.Category == category);
        if (closed.Count > 0) q = q.Where(i => !closed.Contains(i.Category));
        if (!string.IsNullOrWhiteSpace(marketCode))
        {
            var m = $",{marketCode.Trim().ToUpperInvariant()},";
            q = q.Where(i => i.AllMarkets || i.Markets.Contains(m));
        }
        var items = await q.OrderByDescending(i => i.Id).Take(500).ToListAsync();
        decimal Open(Inventory i) => i.TierPrice(CustomerTier.Open, i.NetPrice);
        var groups = items.GroupBy(RouteKey).ToDictionary(g => g.Key, g => (Count: g.Count(), Min: g.Min(Open)));
        var chosen = items.GroupBy(RouteKey).Select(g => g.OrderBy(Open).First()).Concat(items.Where(Featured)).DistinctBy(i => i.Id).ToList();
        var mps = await MarketPricesAsync(chosen, s);
        var showPrices = s.PublicMode == PublicDealsMode.Prices;

        var deals = chosen.Select(i =>
        {
            var g = groups[RouteKey(i)];
            var price = Open(i);
            var info = Info(i, price, g.Count, g.Min, mps.GetValueOrDefault(i.Id));
            var attrs = Json.ParseObject(i.AttributesJson) as System.Text.Json.Nodes.JsonObject;
            var brand = attrs?["airline"]?.ToString() ?? attrs?["hotelName"]?.ToString() ?? attrs?["cruiseLine"]?.ToString();
            return new PublicDealDto(i.Id, i.Category, i.Title, i.Origin, i.Destination, i.StartDate, i.EndDate,
                i.Currency, showPrices ? price : null, i.Unit, i.IsPerNight, info.IsLowest && !teaser.Contains(i.Category) ? g.Count : 1, i.Seller.MarketCode, brand,
                showPrices ? info.MarketPrice : null, info.MarketLabel, info.PriceLevel, showPrices ? info.Savings : null, info.SavingsPercent,
                info.IsFeatured, info.Savings);
        })
        .Where(d => d.IsFeatured || !s.OnlyWhenCheaper || d.RawSavings is null || d.RawSavings > 0)
        .OrderByDescending(d => d.IsFeatured)
        .ThenByDescending(d => d.SavingsPercent is > 0 ? d.SavingsPercent : int.MinValue)
        .ThenBy(d => d.StartDate ?? DateTime.MaxValue)
        .Take(take).ToList();
        return new PublicDealsDto(s.PublicMode, deals);
    }
}
