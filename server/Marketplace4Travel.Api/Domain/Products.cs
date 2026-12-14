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

/// <summary>
/// Features switched off for now (owner, 14 Dec 2026: "no need sales pulse / Sales Target no need / CRM will take later / live monitor remove /
/// Health monitor remove"). The code stays; off = their background jobs and alerts don't run and no to-do item points at them.
/// Client twin: FEATURES_OFF in client/src/lib/products.ts (menus, pages, dashboards). Switch one back on in both places.
/// </summary>
public static class Features
{
    public const bool Crm = false;
    public const bool SalesPulse = false;
    public const bool SalesTargets = false;
    public const bool LiveMonitor = false;
    public const bool HealthMonitor = false;
    // Owner, 14 Dec 2026: Product requests and the admin Plan requests screen removed from the menus.
    public const bool ProductRequests = false;
    public const bool PlanRequests = false;
}
