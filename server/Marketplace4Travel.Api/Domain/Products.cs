namespace Marketplace4Travel.Api.Domain;

/// <summary>
/// The products this platform sells (EventGaruda, 12 Dec 2026: "only events"): the one place that says which products are on.
/// The other products' code was removed in phase 2; their enum values stay for old records. Client twin: client/src/lib/products.ts.
/// </summary>
public static class Products
{
    public static readonly InventoryCategory[] On = [InventoryCategory.Event];

    public static bool IsOn(InventoryCategory c) => Array.IndexOf(On, c) >= 0;
}
