using System.Text.RegularExpressions;
using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Domain;

namespace Marketplace4Travel.Api.Infrastructure;

public record EventShowOfferDto(string ShowId, DateTime Start, string? GatesOpen, int Left, decimal? From);
/// <summary>An event with its upcoming shows: tickets left and the cheapest ticket at the viewer's level.</summary>
public record EventOfferDto(int InventoryId, string Title, string? EventType, string? Organiser, string Venue, string? City, string VenueKind, string? Image,
    List<string> Highlights, List<string> LineUp, List<EventShowOfferDto> Shows, decimal? From, int Left, bool EarlyBird, string Currency, string How, bool Instant,
    string Label, string? SellerName, int? SellerId, TrustBadgesDto? Trust,
    string? Sport = null, string? Tournament = null, string? HomeTeam = null, string? AwayTeam = null, string? Country = null)
{
    public decimal? CreditAvailable { get; init; }
    /// <summary>The buyer's price type with this seller (Own, MyAgent, Handshake; null = open), for the supplier tag.</summary>
    public string? Tier { get; init; }
}
public record EventSearchResultDto(List<EventOfferDto> Events, bool PricesHidden, bool CanBook, string? Message, int More = 0, bool Teaser = false);
/// <summary>Event search: the events the viewer may book, at their own price, with upcoming shows.</summary>
public class ProductSearch(CatalogService flights, MarketService market, IServiceProvider services)
{
    // ---------------- Events ----------------
    /// <summary>The country of a city in the place list (null when unknown).</summary>
    private static string? CountryOf(string? city) => string.IsNullOrWhiteSpace(city) ? null
        : Places.Tree.FirstOrDefault(c => c.Cities.Contains(city.Trim(), StringComparer.OrdinalIgnoreCase) || c.States.Any(s => s.Cities.Contains(city.Trim(), StringComparer.OrdinalIgnoreCase)))?.Name;

    /// <summary>Every event the viewer may book with its upcoming shows, tickets left per show and the cheapest ticket at the viewer's level.</summary>
    /// <summary>The lowest ticket price of a show at the organiser's own prices (show price, else the section's; early bird applied).</summary>
    private static decimal? PublicFrom(EventInfo ev, EventShow s) => ev.Sections.Count == 0 ? null : ev.Sections
        .Select(x => s.Prices?.GetValueOrDefault(x.Id) is > 0 and var o ? o : x.Price)
        .Select(v => Events.EarlyBird(ev) ? Math.Round(v * (1 - ev.EarlyBirdPercent!.Value / 100m), 2) : v).Min();

    public async Task<EventSearchResultDto> EventsAsync(CatalogViewer viewer)
    {
        var opts = await flights.OptionsAsync();
        if (!opts.Enabled) throw new AppException("Search is switched off.", 404);
        var hidden = viewer is CatalogViewer.Portal { PricesHidden: true } or CatalogViewer.Public { PricesHidden: true };
        var canBook = viewer is CatalogViewer.Agent || viewer is CatalogViewer.Portal { PricesHidden: false };
        var list = new List<EventOfferDto>();
        foreach (var c in await flights.CandidatesAsync(viewer, InventoryCategory.Event))
        {
            var i = c.Inv;
            if (Events.Parse(c.Stock.EventJson) is not { } ev) continue;
            var shows = new List<EventShowOfferDto>();
            foreach (var s in Events.Upcoming(ev).Take(20))
            {
                var taken = await market.EventTakenAsync(c.Stock.Id, s.Id);
                if (taken.Left == 0) { shows.Add(new EventShowOfferDto(s.Id, s.Start, s.GatesOpen, 0, null)); continue; }
                // The public sees the organiser's own ticket price, the price it sells at on the main site (14 Dec 2026: no network price levels).
                var from = hidden ? null : viewer is CatalogViewer.Public ? PublicFrom(ev, s) : await c.Price(s.Start.Date, 1, null, new RateSelection("event", Event: new EventPick(s.Id, null, null)));
                shows.Add(new EventShowOfferDto(s.Id, s.Start, s.GatesOpen, taken.Left, from));
            }
            if (shows.Count == 0) continue;
            var label = c.Access == "own" ? "Your stock" : c.Instant ? "Online" : i.BookingMode == BookingMode.Offline ? "Seller confirms" : i.BookingMode == BookingMode.RequestOnly ? "Request only" : "Request";
            list.Add(new EventOfferDto(i.Id, i.Title, ev.EventType, ev.Organiser, ev.VenueName, ev.City, ev.VenueKind, ev.Banner ?? Json.ParseList(i.ImagesJson).FirstOrDefault(),
                ev.Highlights ?? [], (ev.LineUp ?? []).Select(a => a.Name).Take(4).ToList(), shows, shows.Where(x => x.From != null).Select(x => x.From).Min(),
                shows.Sum(x => x.Left), Events.EarlyBird(ev), i.Currency, c.How, c.Instant, label, c.SellerName, viewer is CatalogViewer.Public ? i.SellerId : c.SellerName != null ? c.SellerId : null, null,
                // Sports events (26 Nov 2026): the same filters as live Sports Events 365 events (sport, tournament, team, country).
                CatalogService.Attr(i, "sport"), CatalogService.Attr(i, "tournament"), CatalogService.Attr(i, "homeTeam"), CatalogService.Attr(i, "awayTeam"),
                CatalogService.Attr(i, "country") ?? CountryOf(ev.City)) with { CreditAvailable = c.Credit, Tier = c.Tier is { } t && t != CustomerTier.Open ? t.ToString() : null });
        }
        var sorted = list.OrderBy(o => o.Shows.Min(s => s.Start)).ToList();
        return new EventSearchResultDto(sorted, hidden, canBook, sorted.Count == 0 ? "No events on sale right now." : null);
    }
}
