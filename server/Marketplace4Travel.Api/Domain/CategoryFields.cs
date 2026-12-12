namespace Marketplace4Travel.Api.Domain;

/// <summary>
/// The category-specific fields, used for Excel templates and imports.
/// Keep these in sync with client/src/lib/categories.ts, which defines the same keys for the form.
/// </summary>
public static class CategoryFields
{
    /// <summary>
    /// Products in the order the market needs them (owner, 25 Nov 2026: "rearrange product order, market needs, on all the areas"): flights,
    /// hotels, holidays first; helicopter last. Every list of products follows it (client: lib/categories.ts MARKET_ORDER).
    /// </summary>
    public static readonly InventoryCategory[] AllMarketOrder =
    [
        InventoryCategory.Airline, InventoryCategory.Hotel, InventoryCategory.Holidays, InventoryCategory.AirportService, InventoryCategory.Visa, InventoryCategory.Activity, InventoryCategory.Sightseeing,
        InventoryCategory.Insurance, InventoryCategory.Car, InventoryCategory.Bus, InventoryCategory.Rail, InventoryCategory.Cruise, InventoryCategory.Event,
        InventoryCategory.Mice, InventoryCategory.Charter, InventoryCategory.Helicopter,
    ];

    /// <summary>The products that are on (Domain/Products.cs), in market order: what every product list shows.</summary>
    public static readonly InventoryCategory[] MarketOrder = AllMarketOrder.Where(Products.IsOn).ToArray();

    public record Field(string Key, string Label, bool Required = false, string[]? Options = null);


    /// <summary>The fields per product. Only Events are sold; old records of other products have none (<see cref="For"/>).</summary>
    public static readonly Dictionary<InventoryCategory, Field[]> All = new()
    {
        [InventoryCategory.Event] =
        [
            new("eventType", "Event type", Options: ["Concert", "Comedy", "Theatre", "Conference", "Sports", "Festival", "Workshop", "Exhibition", "Party", "Other"]),
            new("venue", "Venue"), new("language", "Language"), new("ageLimit", "Age limit"), new("duration", "Duration"),
            // Sports events (26 Nov 2026, Sports Events 365): optional, so agencies' own sports events filter like the live ones in Search → Events.
            new("sport", "Sport", Options: ["Football", "Cricket", "Tennis", "Formula 1", "Motorsport", "Rugby", "Basketball", "Golf", "Athletics", "Boxing / MMA", "Horse racing", "Other"]),
            new("tournament", "Tournament / competition"), new("homeTeam", "Home team / player"), new("awayTeam", "Away team / player"),
        ],
    };

    public static readonly Dictionary<InventoryCategory, string> DefaultUnits = new()
    {
        [InventoryCategory.Event] = "ticket",
    };

    public static Field[] For(InventoryCategory c) => All.TryGetValue(c, out var f) ? f : [];
    public static string UnitFor(InventoryCategory c) => DefaultUnits.TryGetValue(c, out var u) ? u : "unit";
}
