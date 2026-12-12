using System.Net;
using System.Net.Sockets;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>
/// HTTP for addresses that admins type in (Custom price API, Custom airline API). The server shares its host with other products,
/// so these calls must never reach the machine itself, the private network or the cloud metadata address: the IP is checked
/// when every connection is made (so DNS tricks and redirects to internal addresses don't get around it; https→http redirects
/// are refused by .NET), at most 3 redirects are followed, and answers are capped.
/// In Development local addresses are allowed, for testing against a local mock.
/// </summary>
public static class SafeHttp
{
    public const long MaxResponseBytes = 2 * 1024 * 1024;

    public static SocketsHttpHandler Handler(bool allowLocal) => new()
    {
        AllowAutoRedirect = true,
        MaxAutomaticRedirections = 3,
        PooledConnectionLifetime = TimeSpan.FromMinutes(5),
        ConnectCallback = async (ctx, ct) =>
        {
            var addresses = await Dns.GetHostAddressesAsync(ctx.DnsEndPoint.Host, ct);
            var ip = addresses.FirstOrDefault(a => allowLocal || IsPublic(a))
                     ?? throw new HttpRequestException($"Blocked: {ctx.DnsEndPoint.Host} is not a public internet address.");
            var socket = new Socket(ip.AddressFamily, SocketType.Stream, ProtocolType.Tcp) { NoDelay = true };
            try
            {
                await socket.ConnectAsync(new IPEndPoint(ip, ctx.DnsEndPoint.Port), ct);
                return new NetworkStream(socket, ownsSocket: true);
            }
            catch { socket.Dispose(); throw; }
        },
    };

    public static bool IsPublic(IPAddress ip)
    {
        if (ip.IsIPv4MappedToIPv6) ip = ip.MapToIPv4();
        if (IPAddress.IsLoopback(ip) || ip.Equals(IPAddress.Any) || ip.Equals(IPAddress.IPv6Any) || ip.Equals(IPAddress.Broadcast)) return false;
        if (ip.AddressFamily == AddressFamily.InterNetworkV6)
            return !(ip.IsIPv6LinkLocal || ip.IsIPv6SiteLocal || ip.IsIPv6Multicast || ip.IsIPv6UniqueLocal);
        var b = ip.GetAddressBytes();
        return !(b[0] == 10 || b[0] == 127 || b[0] == 0 || b[0] >= 224          // private, loopback, "this network", multicast/reserved
                 || (b[0] == 172 && b[1] >= 16 && b[1] <= 31) || (b[0] == 192 && b[1] == 168)
                 || (b[0] == 169 && b[1] == 254)                                   // link-local incl. cloud metadata 169.254.169.254
                 || (b[0] == 100 && b[1] >= 64 && b[1] <= 127)                     // carrier-grade NAT
                 || (b[0] == 192 && b[1] == 0 && b[2] == 0) || (b[0] == 198 && (b[1] == 18 || b[1] == 19)));
    }
}
