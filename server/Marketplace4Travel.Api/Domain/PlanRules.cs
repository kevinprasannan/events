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

    public static string Name(PlanTier plan) => plan switch
    {
        PlanTier.Basic => "Basic",
        PlanTier.BasicPlus => "Basic Plus",
        PlanTier.Premium => "Premium",
        PlanTier.PremiumPlus => "Premium Plus",
        PlanTier.PremiumPlusApi => "Premium Plus API",
        _ => plan.ToString()
    };
}
