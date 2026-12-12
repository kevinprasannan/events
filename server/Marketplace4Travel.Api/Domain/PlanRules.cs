namespace Marketplace4Travel.Api.Domain;

/// <summary>The rules for what each plan allows. Each tier includes everything in the tiers below it.</summary>
public static class PlanRules
{
    public static bool CanCreateInventory(PlanTier plan) => plan >= PlanTier.BasicPlus;

    public static bool CanUseApi(PlanTier plan) => plan >= PlanTier.PremiumPlusApi;

    /// <summary>Reselling a supplier's listing to your own buyers (resale chain).</summary>
    public static bool CanResell(PlanTier plan) => plan >= PlanTier.Premium;

    public static PlanTier RequiredPlanFor(Visibility visibility) => visibility switch
    {
        Visibility.Private => PlanTier.BasicPlus,
        Visibility.SelectedAgents => PlanTier.Premium,
        Visibility.Marketplace => PlanTier.PremiumPlus,
        _ => PlanTier.PremiumPlusApi
    };

    public static bool Allows(PlanTier plan, Visibility visibility) => plan >= RequiredPlanFor(visibility);

    /// <summary>
    /// The plan names people see (EventGaruda, 12 Dec 2026: "one ladder, event wording"). The tiers (code names) never change; admin may
    /// rename them on Plan pricing (SiteSettings plans.names, loaded at start, on save and on a cluster reload).
    /// </summary>
    public static readonly IReadOnlyDictionary<PlanTier, string> DefaultNames = new Dictionary<PlanTier, string>
    {
        [PlanTier.Basic] = "Starter", [PlanTier.BasicPlus] = "Pro", [PlanTier.Premium] = "Partner",
        [PlanTier.PremiumPlus] = "Network", [PlanTier.PremiumPlusApi] = "Network API",
    };
    private static IReadOnlyDictionary<PlanTier, string> _names = DefaultNames;
    public static IReadOnlyDictionary<PlanTier, string> Names => _names;
    public static void SetNames(IReadOnlyDictionary<PlanTier, string> names) => _names = names;
    public static string Name(PlanTier plan) => _names.TryGetValue(plan, out var n) && n.Length > 0 ? n : plan.ToString();
}
