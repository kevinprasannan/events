namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>
/// Simulated suppliers with real money (security review, 27 Nov 2026). Airssist / Sports Events 365 / Airportzo can run on their built-in
/// stand-ins (<c>Airssist:Simulated</c>, <c>Sports365:Simulated</c>, <c>Airportzo:Simulated</c>), which also works on live for demos. MP4's own
/// account is paid online through MP4's real gateway, so outside Development its simulated offers are hidden (not shown, not bookable) unless
/// the gateway itself is simulated or <c>Suppliers:AllowSimulatedPaid=true</c> is set on purpose. Agencies' own simulated connections are not
/// affected (no MP4 money is taken for them).
/// </summary>
public static class SimulatedSuppliers
{
    public const string HiddenStatus = "Hidden: simulated supplier while MP4's real gateway is on (set Suppliers:AllowSimulatedPaid=true to allow)";

    /// <summary>True when MP4-account offers of a simulated supplier may be sold (and paid) on this server.</summary>
    /// When <c>Suppliers:AllowSimulatedPaid</c> is set it decides (false also hides them in Development, for tests); else Development or a simulated gateway.</summary>
    public static bool PaidAllowed(IConfiguration config, IHostEnvironment env, PaymentGateway gateway) =>
        bool.TryParse(config["Suppliers:AllowSimulatedPaid"], out var set) ? set : env.IsDevelopment() || gateway.Provider == "Simulated";
}
