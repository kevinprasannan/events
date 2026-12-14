namespace Marketplace4Travel.Api.Data;

/// <summary>The demo / test logins the seeder makes (owner, 14 Dec 2026: login names on the brand's domain, no Marketplace4Travel / MP4).
/// They look like real addresses, so code that must treat them as samples (never email them, opt them into the home page, give them
/// CRM samples) asks this list instead of looking at the domain.</summary>
public static class DemoAccounts
{
    public const string Admin = "admin@eventgaruda.com";
    public const string Starter = "starter@eventgaruda.com", Pro = "pro@eventgaruda.com", Partner = "partner@eventgaruda.com",
        Network = "network@eventgaruda.com", NetworkApi = "networkapi@eventgaruda.com";

    /// <summary>Agencies of the demo data and the five test agencies (one per plan).</summary>
    public static readonly string[] Agencies =
    [
        "skyline@eventgaruda.com", "coastal@eventgaruda.com", "himalaya@eventgaruda.com", "cityshows@eventgaruda.com", "buyer@eventgaruda.com",
        "globe@eventgaruda.com", "desert@eventgaruda.com", "liberty@eventgaruda.com", "tickethub@eventgaruda.com",
        Starter, Pro, Partner, Network, NetworkApi,
    ];

    /// <summary>Every made-up login: the admin, the agencies, the staff logins and the portal sub-agent.</summary>
    public static readonly HashSet<string> All = new(
        [Admin, .. Agencies, "subagent@eventgaruda.com", "asha@eventgaruda.com", "ravi@eventgaruda.com", "neha@eventgaruda.com", "karan@eventgaruda.com"],
        StringComparer.OrdinalIgnoreCase);

    public static bool Is(string? email) => email != null && All.Contains(email.Trim());
}
