namespace Marketplace4Travel.Api.Domain;

/// <summary>
/// The products this platform sells (EventGaruda, 12 Dec 2026: "only events"). Phase 1 of the events-only plan: the other products'
/// code still builds, but nothing outside this list is listed, searched, shown or created. Client twin: client/src/lib/products.ts.
/// Phase 2 deletes the other products' code; this list stays as the one place that says which products are on.
/// </summary>
public static class Products
{
    public static readonly InventoryCategory[] On = [InventoryCategory.Event];

    public static bool IsOn(InventoryCategory c) => Array.IndexOf(On, c) >= 0;

    private static readonly InventoryCategory[] Every = Enum.GetValues<InventoryCategory>();
    private static readonly AsyncLocal<bool> everything = new();

    /// <summary>
    /// The products that may be listed, searched and booked right now: <see cref="On"/>, or every product inside <see cref="Everything"/>.
    /// Phase 1 only: the demo seeder and sample-data job still make the other products' demo data through the real services; phase 2 removes them.
    /// </summary>
    public static InventoryCategory[] Active => everything.Value ? Every : On;
    public static bool IsActive(InventoryCategory c) => Array.IndexOf(Active, c) >= 0;

    /// <summary>Every product is bookable inside this scope (demo seeding only).</summary>
    public static IDisposable Everything() { everything.Value = true; return new Off(); }
    private sealed class Off : IDisposable { public void Dispose() => everything.Value = false; }
}
