using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>Off = log in to search; Teaser = a short top list, few details; Full = everything public visitors could see before.</summary>
public enum PublicViewMode { Off = 0, Teaser = 1, Full = 2 }

public record PublicViewCategoryDto(InventoryCategory Category, PublicViewMode Mode);
/// <summary>TeaserResults = results shown per public search; DealsOnHome = deals on the public home page.</summary>
public record PublicViewSettingsDto(List<PublicViewCategoryDto> Categories, int TeaserResults, int DealsOnHome);

/// <summary>
/// What visitors who are not logged in may see (owner, 21 Nov 2026: "front screen open availability need to restrict few only ...
/// too much open information about product"; chose "Teaser + admin control"). Per category: Off / Teaser / Full. Teaser = only the
/// top few results with title, place, dates, picture and a "from" price; no supplier, no stock left, no seat maps, itineraries,
/// documents or policies. The rest is for logged-in agents, so buyers connect with the suppliers on the platform.
/// </summary>
public class PublicViewService(AppDbContext db, IConfiguration config)
{
    public const string Prefix = "public.view.";
    public const string TeaserKey = "public.teaserResults";
    public const string DealsKey = "public.dealsOnHome";

    /// <summary>Teaser until admin chooses; the test runner starts with PublicView__Default=Full so older suites keep their numbers.</summary>
    private PublicViewMode Default => Enum.TryParse<PublicViewMode>(config["PublicView:Default"], out var d) ? d : PublicViewMode.Teaser;

    public async Task<PublicViewSettingsDto> GetAsync()
    {
        var rows = await db.SiteSettings.AsNoTracking().Where(s => s.Key.StartsWith("public.")).ToDictionaryAsync(s => s.Key, s => s.Value);
        // Products that are switched off (Domain/Products.cs) are always Off for visitors, so home feeds and public searches leave them out.
        var cats = CategoryFields.AllMarketOrder.Select(c =>
            new PublicViewCategoryDto(c, !Products.IsOn(c) ? PublicViewMode.Off : rows.TryGetValue(Prefix + c, out var v) && Enum.TryParse<PublicViewMode>(v, out var m) ? m : Default)).ToList();
        int Num(string k, int d) => rows.TryGetValue(k, out var v) && int.TryParse(v, out var n) ? n : d;
        return new PublicViewSettingsDto(cats, Math.Clamp(Num(TeaserKey, 3), 1, 20), Math.Clamp(Num(DealsKey, 6), 0, 24));
    }

    public async Task<PublicViewSettingsDto> SaveAsync(PublicViewSettingsDto s)
    {
        var values = s.Categories.Where(c => Products.IsOn(c.Category)).ToDictionary(c => Prefix + c.Category, c => c.Mode.ToString());
        values[TeaserKey] = Math.Clamp(s.TeaserResults, 1, 20).ToString();
        values[DealsKey] = Math.Clamp(s.DealsOnHome, 0, 24).ToString();
        var rows = await db.SiteSettings.Where(x => values.Keys.Contains(x.Key)).ToListAsync();
        foreach (var (k, v) in values)
        {
            var row = rows.FirstOrDefault(r => r.Key == k);
            if (row == null) db.SiteSettings.Add(new SiteSetting { Key = k, Value = v });
            else row.Value = v;
        }
        await db.SaveChangesAsync();
        return await GetAsync();
    }

    public async Task<PublicViewMode> ModeAsync(InventoryCategory c) => (await GetAsync()).Categories.First(x => x.Category == c).Mode;

    /// <summary>Refuses the search when the category is closed to visitors; returns the settings otherwise.</summary>
    public async Task<(PublicViewMode Mode, int Take)> RequireAsync(InventoryCategory c)
    {
        var s = await GetAsync();
        var mode = s.Categories.First(x => x.Category == c).Mode;
        if (mode == PublicViewMode.Off) throw new AppException("Log in as an agent to search this.", 401);
        return (mode, s.TeaserResults);
    }

    // ---------------- Teaser trimming ----------------

    static TrustBadgesDto? NoTrust => null;
    /// <summary>Stock counts in a teaser: -1 = not shown (0 would read as sold out).</summary>
    const int Hidden = -1;

    public static SearchOptionsDto Trim(SearchOptionsDto o) => o with
    {
        Places = o.Places.Select(p => p with { Units = 0, Listings = 0 }).ToList(),
        Routes = o.Routes.Select(r => r with { Units = 0 }).ToList(),
    };

    public static List<FlightRouteDto> Trim(List<FlightRouteDto> r) => r.Select(x => x with { Seats = 0 }).ToList();

    public static ProductSearchResultDto Trim(ProductSearchResultDto r, int take)
    {
        var list = r.Results.Where(x => x.Offers.Count > 0).ToList();
        var shown = list.Take(take).Select(x => x with
        {
            Offers = x.Offers.OrderBy(o => o.Price ?? decimal.MaxValue).Take(1).Select(o => o with
            {
                SellerName = null, SellerId = null, Trust = NoTrust, Left = null, Capacity = null, Low = false, CreditAvailable = null,
                Visa = o.Visa == null ? null : o.Visa with { Documents = [], MandatoryDocs = 0, RejectionPolicy = null },
            }).ToList(),
            Facts = x.Facts.Take(3).ToList(),
            TotalLeft = 0,
            Tour = x.Tour == null ? null : x.Tour with { Images = x.Tour.Images.Take(1).ToList(), Highlights = x.Tour.Highlights.Take(2).ToList(), Times = [], Stops = 0 },
            Visa = x.Visa == null ? null : x.Visa with { Documents = [], Notes = [], Eligibility = [], Faqs = [], RejectionPolicy = null },
        }).ToList();
        return r with { Results = shown, CanBook = false, More = Math.Max(0, list.Count - shown.Count), Teaser = true };
    }

    public static BusSearchResultDto Trim(BusSearchResultDto r, int take)
    {
        var shown = r.Buses.OrderBy(b => b.FromPrice ?? decimal.MaxValue).Take(take).Select(b => b with
        {
            Boarding = b.Boarding.Take(1).ToList(), Dropping = b.Dropping.Take(1).ToList(), Cancellation = [], SeatTypes = [],
            SeatsLeft = Hidden, TotalSeats = null, Operator = null, SellerName = null, SellerId = null, Trust = NoTrust, HasSeatMap = false,
        }).ToList();
        return r with { Buses = shown, CanBook = false, More = Math.Max(0, r.Buses.Count - shown.Count), Teaser = true };
    }

    public static CruiseSearchResultDto Trim(CruiseSearchResultDto r, int take)
    {
        var shown = r.Cruises.OrderBy(c => c.From ?? decimal.MaxValue).Take(take).Select(c => c with
        {
            Dates = c.Dates.Take(1).Select(d => d with { CabinsLeft = Hidden, Kinds = [] }).ToList(),
            Highlights = c.Highlights.Take(2).ToList(), SellerName = null, SellerId = null, Trust = NoTrust, Rich = false,
        }).ToList();
        return r with { Cruises = shown, CanBook = false, More = Math.Max(0, r.Cruises.Count - shown.Count), Teaser = true };
    }

    public static EventSearchResultDto Trim(EventSearchResultDto r, int take)
    {
        var shown = r.Events.Take(take).Select(e => e with
        {
            Shows = e.Shows.Take(1).Select(s => s with { Left = Hidden }).ToList(), Left = Hidden, Organiser = null, LineUp = e.LineUp.Take(2).ToList(),
            Highlights = e.Highlights.Take(2).ToList(), SellerName = null, SellerId = null, Trust = NoTrust,
        }).ToList();
        return r with { Events = shown, CanBook = false, More = Math.Max(0, r.Events.Count - shown.Count), Teaser = true };
    }

    public static TransferSearchResultDto Trim(TransferSearchResultDto r, int take)
    {
        var shown = r.Offers.OrderBy(o => o.Total ?? decimal.MaxValue).Take(take).Select(o => o with
        {
            SellerName = null, SellerId = null, Trust = NoTrust, Extras = [], FreeCancelHours = null,
        }).ToList();
        return r with { Offers = shown, CanBook = false, More = Math.Max(0, r.Offers.Count - shown.Count), Teaser = true };
    }

    public static FlightSearchResultDto Trim(FlightSearchResultDto r, int take)
    {
        FlightDto Flight(FlightDto f) => f with
        {
            Offers = f.Offers.OrderBy(o => o.Price ?? decimal.MaxValue).Take(1).Select(o => o with
            {
                SellerName = null, SellerId = null, Trust = NoTrust, SeatsLeft = null, SeatsTotal = null, Low = false, CreditAvailable = null, Refund = null,
            }).ToList(),
        };
        static decimal Cheapest(FlightDto f) => f.Offers.Min(o => o.Price) ?? decimal.MaxValue;
        var more = r.Legs.Sum(l => Math.Max(0, l.Flights.Count - take)) + Math.Max(0, r.RoundTrips.Count - take);
        return r with
        {
            Legs = r.Legs.Select(l => l with { Flights = l.Flights.Where(f => f.Offers.Count > 0).OrderBy(Cheapest).Take(take).Select(Flight).ToList() }).ToList(),
            RoundTrips = r.RoundTrips.Where(f => f.Offers.Count > 0).OrderBy(Cheapest).Take(take).Select(Flight).ToList(),
            CanBook = false, More = more, Teaser = true,
        };
    }
}
