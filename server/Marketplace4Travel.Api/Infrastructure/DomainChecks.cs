using System.Net;
using Marketplace4Travel.Api.Domain;

namespace Marketplace4Travel.Api.Infrastructure;

public record DomainRecordDto(string Name, string Type, string Value);
public record DomainCheckDto(string? Domain, bool DomainPoints, List<string> DomainAddresses, string? Subdomain, bool? SubdomainPoints,
    List<string> ServerAddresses, List<DomainRecordDto> Records, string Message);

/// <summary>
/// Own domain / subdomain for an agency's website: what DNS records to add, and whether they already point to this server.
/// The server's address comes from <c>Channels:ServerIp</c> (set on live), else from the address this site is opened on.
/// SSL is then set up on the server and the admin approves the domain (DEPLOY.md → "Agency domains").
/// </summary>
public static class DomainChecks
{
    private static async Task<List<string>> ResolveAsync(string host)
    {
        try { return (await Dns.GetHostAddressesAsync(host)).Where(a => a.AddressFamily == System.Net.Sockets.AddressFamily.InterNetwork).Select(a => a.ToString()).Distinct().ToList(); }
        catch { return []; }
    }

    public static async Task<DomainCheckDto> CheckAsync(Portal p, ChannelSettingsDto s, string requestHost, IConfiguration config)
    {
        var server = (config["Channels:ServerIp"] ?? "").Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).ToList();
        if (server.Count == 0)
            server = IPAddress.TryParse(requestHost, out var ip) ? [ip.ToString()] : await ResolveAsync(requestHost);
        var records = new List<DomainRecordDto>();
        bool points = false; List<string> found = [];
        if (!string.IsNullOrWhiteSpace(p.CustomDomain))
        {
            found = await ResolveAsync(p.CustomDomain);
            points = found.Count > 0 && found.Any(server.Contains);
            var bare = p.CustomDomain.StartsWith("www.") ? p.CustomDomain[4..] : p.CustomDomain;
            foreach (var ipAddr in server.DefaultIfEmpty("<server IP>"))
            {
                records.Add(new DomainRecordDto(bare, "A", ipAddr));
                if (bare != p.CustomDomain) records.Add(new DomainRecordDto(p.CustomDomain, "A", ipAddr));
            }
        }
        bool? subPoints = null;
        string? subHost = null;
        if (s.AllowSubdomains && !string.IsNullOrWhiteSpace(p.Subdomain))
        {
            subHost = $"{p.Subdomain}.{s.BaseDomain}";
            var sub = await ResolveAsync(subHost);
            subPoints = sub.Count > 0 && sub.Any(server.Contains);
        }
        var msg = string.IsNullOrWhiteSpace(p.CustomDomain) ? "No own domain entered."
            : !points ? (found.Count == 0 ? $"{p.CustomDomain} doesn't resolve yet. Add the DNS records below at your domain provider; changes can take a few hours."
                                          : $"{p.CustomDomain} points to {string.Join(", ", found)}, not to this server ({string.Join(", ", server)}). Change the A record(s) below.")
            : p.CustomDomainApproved ? $"{p.CustomDomain} points here and is live." : $"{p.CustomDomain} points here. Marketplace4Travel now sets up SSL and switches it on.";
        return new DomainCheckDto(p.CustomDomain, points, found, subHost, subPoints, server, records, msg);
    }
}
