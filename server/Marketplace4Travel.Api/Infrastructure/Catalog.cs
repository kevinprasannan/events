using System.Text.RegularExpressions;
using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>What visitors without a login see in searches: nothing ("log in to search"), results without prices, or prices.</summary>
public enum PublicSearchMode { Off = 0, LoginToSee = 1, Prices = 2 }
/// <summary>Platform search switches (admin): search on / off, search on agency websites, what the public sees.</summary>
public record SearchSettingsDto(bool Enabled, bool PortalSearch, PublicSearchMode PublicMode);

/// <summary>Who is looking: decides which listings are visible, which price applies, and whether booking is possible.</summary>
public abstract record CatalogViewer
{
    /// <summary>An agent searching; IncludeOwn = also the agent's own stock (portal screens, 24 Nov 2026).</summary>
    public record Agent(int UserId, bool IncludeOwn = false) : CatalogViewer;
    public record Portal(ChannelContext Ctx, bool PricesHidden) : CatalogViewer;
    public record Public(bool PricesHidden) : CatalogViewer;
}

/// <summary>
/// The listings a viewer may book, with how they book them and their own price (an agent's customer-type price, a portal's
/// marked-up price, or the Open price for the public). Used by search, chat, themes, home and the AI helpers.
/// (Was the shared part of the flight search; flights were removed in the events-only phase 2, 12 Dec 2026.)
/// </summary>
public class CatalogService(AppDbContext db, MarketService market, ChannelService channels)
{
    public async Task<SearchSettingsDto> OptionsAsync()
    {
        var all = await db.SiteSettings.AsNoTracking().Where(s => s.Key.StartsWith("search.")).ToDictionaryAsync(s => s.Key, s => s.Value);
        bool B(string k) => !all.TryGetValue("search." + k, out var v) || v != "false";
        var mode = all.TryGetValue("search.publicMode", out var m) && Enum.TryParse<PublicSearchMode>(m, out var pm) ? pm : PublicSearchMode.Prices;
        return new SearchSettingsDto(B("enabled"), B("portalSearch"), mode);
    }

    public async Task<SearchSettingsDto> SaveOptionsAsync(SearchSettingsDto s)
    {
        var values = new Dictionary<string, string>
        {
            ["search.enabled"] = s.Enabled ? "true" : "false", ["search.portalSearch"] = s.PortalSearch ? "true" : "false", ["search.publicMode"] = s.PublicMode.ToString(),
        };
        var rows = await db.SiteSettings.Where(x => values.Keys.Contains(x.Key)).ToDictionaryAsync(x => x.Key);
        foreach (var (k, v) in values)
            if (rows.TryGetValue(k, out var row)) row.Value = v; else db.SiteSettings.Add(new SiteSetting { Key = k, Value = v });
        await db.SaveChangesAsync();
        return await OptionsAsync();
    }

    /// <summary>A listing the viewer may book, with how they book it and a price function (date, quantity, nights, rate-card choice).</summary>
    internal record Candidate(Inventory Inv, Inventory Stock, DateTime? Start, DateTime? End, bool Calendar, string? SellerName, int? SellerId,
        string How, bool Instant, decimal? Credit, string? Access, Func<DateTime, int, int?, RateSelection?, Task<decimal?>> Price, CustomerTier? Tier = null);

    internal async Task<List<Candidate>> CandidatesAsync(CatalogViewer viewer, InventoryCategory category)
    {
        var list = new List<Candidate>();
        if (!Products.IsActive(category)) return list; // events-only platform (Domain/Products.cs)
        switch (viewer)
        {
            case CatalogViewer.Agent a:
            {
                var items = await market.VisibleTo(a.UserId, await market.MarketOf(a.UserId)).Include(i => i.Seller).Include(i => i.Rates)
                    .Where(i => i.Category == category).ToListAsync();
                var conns = await market.ConnectionsAsBuyer(a.UserId);
                foreach (var i in items)
                {
                    var rv = await market.ResaleViewAsync(i);
                    if (i.IsResale && rv == null) continue;
                    var c = conns.GetValueOrDefault(i.SellerId);
                    var access = MarketService.AccessFor(a.UserId, i, c);
                    if (!MarketService.CanRequest(i, access)) continue;
                    var accepted = c?.Status == ConnectionStatus.Accepted ? c : null;
                    var tier = MarketService.TierFor(accepted, false);
                    var instant = accepted != null && i.BookingMode == BookingMode.Online;
                    var how = instant ? "Online" : i.BookingMode == BookingMode.Offline ? "Offline" : "Request";
                    list.Add(new Candidate(i, rv?.Chain.Root ?? i, rv?.Start ?? i.StartDate, rv?.End ?? i.EndDate, rv?.UseRateCalendar ?? i.UseRateCalendar,
                        i.Seller.AgencyName, i.SellerId, how, instant, accepted?.CreditAvailable, access,
                        (d, n, nights, rate) => QuotePrice(i, tier, accepted, d, n, null, nights, rate), accepted != null ? tier : null));
                }
                if (a.IncludeOwn)
                {
                    // The agency's own stock: in-house booking at its own ("Mine") price, confirmed at once.
                    var mine = await db.Inventories.Include(i => i.Seller).Include(i => i.Rates)
                        .Where(i => i.SellerId == a.UserId && i.Category == category && i.Status == InventoryStatus.Active && i.SupplierConnectionId == null && i.SourceInventoryId == null && i.IssuedForId == null)
                        .ToListAsync();
                    var ownTier = MarketService.TierFor(null, true);
                    foreach (var i in mine)
                        list.Add(new Candidate(i, i, i.StartDate, i.EndDate, i.UseRateCalendar, i.Seller.AgencyName, i.SellerId, "Own", true, null, "own",
                            (d, n, nights, rate) => QuotePrice(i, ownTier, null, d, n, null, nights, rate), CustomerTier.Own));
                }
                break;
            }
            case CatalogViewer.Portal p:
            {
                var portal = p.Ctx.Portal!;
                foreach (var e in (await channels.CatalogAsync(p.Ctx.OwnerId, portal.IncludeOwnInventory, portal.IncludeSupplierContent, p.Ctx.Channel, only: p.Ctx.Only)).Where(e => e.Inv.Category == category))
                {
                    var tier = MarketService.TierFor(e.Conn, e.Conn == null);
                    var instant = e.Conn == null || e.Inv.BookingMode == BookingMode.Online;
                    var markup = p.Ctx.Markup;
                    list.Add(new Candidate(e.Inv, e.Inv, e.Inv.StartDate, e.Inv.EndDate, e.Inv.UseRateCalendar, null, null,
                        instant ? "Online" : "Request", instant, null, null, (d, n, nights, rate) => QuotePrice(e.Inv, tier, e.Conn, d, n, markup, nights, rate)));
                }
                break;
            }
            case CatalogViewer.Public:
            {
                var today = DateTime.UtcNow.Date;
                var items = await db.Inventories.AsNoTracking().Include(i => i.Seller).Include(i => i.Rates)
                    .Where(i => i.Category == category && i.Status == InventoryStatus.Active && i.Visibility == Visibility.Marketplace && !i.TrustHold &&
                                i.Seller.Status == AccountStatus.Active && i.SourceInventoryId == null && (i.EndDate == null || i.EndDate >= today))
                    .ToListAsync();
                foreach (var i in items)
                    list.Add(new Candidate(i, i, i.StartDate, i.EndDate, i.UseRateCalendar, null, null, i.BookingMode == BookingMode.Online ? "Online" : "Request",
                        false, null, null, (d, n, nights, rate) => QuotePrice(i, CustomerTier.Open, null, d, n, null, nights, rate)));
                break;
            }
        }
        return list;
    }

    private async Task<decimal?> QuotePrice(Inventory inv, CustomerTier tier, Connection? conn, DateTime date, int seats, (MarkupType Type, decimal Value)? markup, int? nights = null, RateSelection? rate = null)
    {
        try
        {
            var q = await market.QuoteAsync(inv, tier, conn, date, nights, seats, rate);
            var unit = q.UnitNet + q.UnitMarkup;
            return markup == null ? unit : ChannelService.ApplyMarkup(unit, markup.Value.Type, markup.Value.Value);
        }
        catch (AppException) { return null; } // not enough seats, closed date, broken chain
    }

    internal static string? Attr(Inventory i, string key)
    {
        if (Json.ParseObject(i.AttributesJson) is not System.Text.Json.Nodes.JsonObject o || !o.TryGetPropertyValue(key, out var v) || v == null) return null;
        var s = v.ToString().Trim();
        return s.Length == 0 ? null : s;
    }

    /// <summary>"New Delhi (DEL)" or "del" → "DEL".</summary>
    public static string? Code(string? place)
    {
        if (string.IsNullOrWhiteSpace(place)) return null;
        var m = Regex.Match(place, @"\(([A-Za-z]{3})\)");
        if (m.Success) return m.Groups[1].Value.ToUpperInvariant();
        m = Regex.Match(place, @"^\s*([A-Za-z]{3})\s*$");
        return m.Success ? m.Groups[1].Value.ToUpperInvariant() : null;
    }

    internal static string? Place(string? place) => place == null ? null : Regex.Replace(place, @"\s*\([A-Za-z]{3}\)\s*", "").Trim() is { Length: > 0 } p ? p : null;
}

/// <summary>Who may search (agents, agency websites, the public). Read by every screen, saved by admins (Super admin via the admin role gate).</summary>
[Microsoft.AspNetCore.Mvc.ApiController]
[Microsoft.AspNetCore.Mvc.Route("api")]
public class SearchSettingsController(CatalogService catalog) : Microsoft.AspNetCore.Mvc.ControllerBase
{
    [Microsoft.AspNetCore.Authorization.AllowAnonymous, Microsoft.AspNetCore.Mvc.HttpGet("search/settings")]
    public Task<SearchSettingsDto> Get() => catalog.OptionsAsync();

    [Microsoft.AspNetCore.Authorization.Authorize(Roles = nameof(UserRole.Admin)), Microsoft.AspNetCore.Mvc.HttpGet("admin/search-settings")]
    public Task<SearchSettingsDto> AdminGet() => catalog.OptionsAsync();

    [Microsoft.AspNetCore.Authorization.Authorize(Roles = nameof(UserRole.Admin)), Microsoft.AspNetCore.Mvc.HttpPut("admin/search-settings")]
    public Task<SearchSettingsDto> Save(SearchSettingsDto s) => catalog.SaveOptionsAsync(s);
}
