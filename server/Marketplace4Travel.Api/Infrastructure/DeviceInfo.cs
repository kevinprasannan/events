using System.Collections.Concurrent;
using System.Net;
using System.Text.RegularExpressions;
using Marketplace4Travel.Api.Data;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>
/// "Who did it, from where" on critical alert emails (owner, 27 Nov 2026: "critical alert mail need IP and browser details as much we can ... if
/// possible PC name"). A browser never tells a website the computer's name, so we give everything that can be read: IP (and the proxy chain),
/// location / network / VPN from the IP look-up already kept by Access & IP security, the IP's host name (reverse DNS: an ISP name on the
/// internet, often the PC name inside an office network), browser + version, operating system, device type / model (user agent + client hints),
/// and what the portal sends in <c>X-M4T-Client</c>: time zone, language, screen, CPU cores, memory, touch.
/// </summary>
public static class DeviceInfo
{
    public const string ClientHeader = "X-M4T-Client";

    /// <summary>Alert types that get the device details: security, account and admin / settings alerts.</summary>
    public static bool IsCritical(string type) =>
        type.StartsWith("alert.security.") || type.StartsWith("alert.admin.") || type.StartsWith("alert.settings.") || type.StartsWith("alert.account.")
        || type.StartsWith("security.") || type is "account.signed_out" or "account.suspended";

    private static readonly ConcurrentDictionary<string, (string? Host, DateTime At)> Hosts = new();

    public static async Task<List<EmailFact>> FactsAsync(HttpContext ctx, AppDbContext db)
    {
        var f = new List<EmailFact>();
        void Add(string label, string? value) { if (!string.IsNullOrWhiteSpace(value)) f.Add(new EmailFact(label, Cut(value.Trim(), 200)!)); }
        var now = DateTime.UtcNow;
        Add("When", $"{now:dd MMM yyyy, HH:mm} UTC ({TimeZoneInfo.ConvertTimeFromUtc(now, Ist):HH:mm} India time)");

        var ip = ctx.Connection.RemoteIpAddress?.ToString();
        if (ip != null && ip.StartsWith("::ffff:")) ip = ip[7..];
        Add("IP address", ip);
        var chain = ctx.Request.Headers["X-Forwarded-For"].ToString();
        if (!string.IsNullOrWhiteSpace(chain) && chain.Contains(',')) Add("Forwarded through", chain);

        if (ip != null)
        {
            var info = await db.IpInfos.AsNoTracking().FirstOrDefaultAsync(x => x.Ip == ip);
            if (info != null && info.Error == null)
            {
                Add("Location", string.Join(", ", new[] { info.City, info.Country }.Where(x => !string.IsNullOrWhiteSpace(x))));
                Add("Network", info.Org);
                if (info.Proxy == true || info.Hosting == true) Add("VPN / data centre", "Yes: this IP belongs to a VPN, proxy or hosting company");
            }
            else Add("Location", IPAddress.TryParse(ip, out var a) && !SafeHttp.IsPublic(a) ? "Private / office network" : "Not looked up yet (see Admin → Access & IP security)");
            Add("Host name", await HostAsync(ip));
        }

        var ua = ctx.Request.Headers.UserAgent.ToString();
        var h = ctx.Request.Headers;
        Add("Browser", Browser(ua, Hint(h["Sec-CH-UA-Full-Version-List"]) ?? Hint(h["Sec-CH-UA"])));
        Add("Operating system", Os(ua, Hint(h["Sec-CH-UA-Platform"]), Hint(h["Sec-CH-UA-Platform-Version"])));
        Add("Device", Device(ua, Hint(h["Sec-CH-UA-Mobile"]), Hint(h["Sec-CH-UA-Model"])));

        // What the portal tells about itself (lib/api.ts): tz=…;lang=…;scr=…;cores=…;mem=…;touch=…
        var client = Parse(h[ClientHeader].ToString());
        if (client.TryGetValue("tz", out var tz)) Add("Device time zone", tz);
        if (client.TryGetValue("lang", out var lang)) Add("Language", lang);
        if (client.TryGetValue("scr", out var scr)) Add("Screen", scr + (client.TryGetValue("touch", out var t) && t == "1" ? " (touch screen)" : ""));
        var hw = new List<string>();
        if (client.TryGetValue("cores", out var cores)) hw.Add($"{cores} CPU cores");
        if (client.TryGetValue("mem", out var mem)) hw.Add($"{mem} GB memory");
        if (hw.Count > 0) Add("Hardware", string.Join(", ", hw));
        Add("User agent", ua);
        Add("PC name", "Not shared by browsers; the host name above is the closest (inside an office network it is often the PC's name).");
        return f;
    }

    /// <summary>A one-line device summary for the audit log of logins.</summary>
    public static string? Summary(HttpContext? ctx)
    {
        if (ctx == null) return null;
        var h = ctx.Request.Headers; var ua = h.UserAgent.ToString();
        var c = Parse(h[ClientHeader].ToString());
        var parts = new[] { Browser(ua, Hint(h["Sec-CH-UA-Full-Version-List"]) ?? Hint(h["Sec-CH-UA"])), Os(ua, Hint(h["Sec-CH-UA-Platform"]), Hint(h["Sec-CH-UA-Platform-Version"])),
            Device(ua, Hint(h["Sec-CH-UA-Mobile"]), Hint(h["Sec-CH-UA-Model"])), c.GetValueOrDefault("scr"), c.GetValueOrDefault("tz") };
        var s = string.Join(" · ", parts.Where(x => !string.IsNullOrWhiteSpace(x)));
        return s.Length == 0 ? null : Cut(s, 300);
    }

    private static async Task<string?> HostAsync(string ip)
    {
        if (Hosts.TryGetValue(ip, out var c) && c.At > DateTime.UtcNow.AddHours(-6)) return c.Host;
        string? host = null;
        try
        {
            using var cts = new CancellationTokenSource(TimeSpan.FromMilliseconds(1500));
            var e = await Dns.GetHostEntryAsync(ip, cts.Token);
            if (!string.IsNullOrWhiteSpace(e.HostName) && e.HostName != ip) host = e.HostName;
        }
        catch { /* no reverse name, or too slow */ }
        if (Hosts.Count > 5000) Hosts.Clear();
        Hosts[ip] = (host, DateTime.UtcNow);
        return host;
    }

    private static string? Hint(Microsoft.Extensions.Primitives.StringValues v) { var s = v.ToString(); return string.IsNullOrWhiteSpace(s) ? null : s; }

    public static string? Browser(string ua, string? hint)
    {
        if (hint != null)
        {
            // "Chromium";v="131.0.6778.86", "Google Chrome";v="131.0.6778.86", "Not_A Brand";v="24"
            var brands = Regex.Matches(hint, "\"([^\"]+)\";v=\"([^\"]+)\"").Select(m => (Name: m.Groups[1].Value, V: m.Groups[2].Value))
                .Where(b => !b.Name.Contains("Brand") && b.Name != "Chromium").ToList();
            if (brands.Count > 0) return $"{brands[0].Name} {brands[0].V}";
        }
        if (string.IsNullOrWhiteSpace(ua)) return null;
        foreach (var (name, pat) in new[] { ("Edge", @"Edg(?:e|A|iOS)?/([\d.]+)"), ("Opera", @"(?:OPR|Opera)/([\d.]+)"), ("Samsung Internet", @"SamsungBrowser/([\d.]+)"),
                     ("Firefox", @"(?:Firefox|FxiOS)/([\d.]+)"), ("Chrome", @"(?:Chrome|CriOS)/([\d.]+)"), ("Safari", @"Version/([\d.]+).*Safari/") })
        {
            var m = Regex.Match(ua, pat);
            if (m.Success) return $"{name} {m.Groups[1].Value}";
        }
        if (Regex.IsMatch(ua, "python|curl|node|okhttp|java|go-http|postman|insomnia", RegexOptions.IgnoreCase)) return $"Script / tool ({Cut(ua, 40)})";
        return "Other";
    }

    public static string? Os(string ua, string? platform, string? version)
    {
        platform = platform?.Trim('"'); version = version?.Trim('"');
        if (platform == "Windows" && version != null && int.TryParse(version.Split('.')[0], out var major))
            return major >= 13 ? "Windows 11" : major > 0 ? "Windows 10" : "Windows 7 / 8";
        if (platform is { Length: > 0 } && version is { Length: > 0 } && platform != "Unknown") return $"{platform} {version}";
        if (string.IsNullOrWhiteSpace(ua)) return platform;
        Match m;
        if ((m = Regex.Match(ua, @"Android ([\d.]+)")).Success) return $"Android {m.Groups[1].Value}";
        if ((m = Regex.Match(ua, @"(?:iPhone|CPU) OS ([\d_]+)")).Success) return $"iOS {m.Groups[1].Value.Replace('_', '.')}";
        if (ua.Contains("Windows NT 10.0")) return "Windows 10 / 11";
        if ((m = Regex.Match(ua, @"Windows NT ([\d.]+)")).Success) return $"Windows NT {m.Groups[1].Value}";
        if ((m = Regex.Match(ua, @"Mac OS X ([\d_]+)")).Success) return $"macOS {m.Groups[1].Value.Replace('_', '.')}";
        if (ua.Contains("CrOS")) return "ChromeOS";
        if (ua.Contains("Linux")) return "Linux";
        return platform;
    }

    public static string? Device(string ua, string? mobile, string? model)
    {
        model = model?.Trim('"');
        if (string.IsNullOrWhiteSpace(ua)) return null;
        var kind = ua.Contains("iPad") || (ua.Contains("Android") && !ua.Contains("Mobile")) ? "Tablet"
            : mobile == "?1" || ua.Contains("Mobi") || ua.Contains("iPhone") ? "Mobile phone" : "Desktop / laptop";
        if (string.IsNullOrWhiteSpace(model))
        {
            var m = Regex.Match(ua, @"Android [\d.]+; (?:[a-z]{2}-[a-z]{2}; )?([^;)]+?)(?: Build/|\))");
            if (m.Success && m.Groups[1].Value.Trim() is { Length: > 1 } mm && mm != "K") model = mm;
            else if (ua.Contains("iPhone")) model = "iPhone";
            else if (ua.Contains("iPad")) model = "iPad";
            else if (ua.Contains("Macintosh")) model = "Mac";
        }
        return string.IsNullOrWhiteSpace(model) ? kind : $"{kind}, {model}";
    }

    private static Dictionary<string, string> Parse(string raw)
    {
        var d = new Dictionary<string, string>();
        if (string.IsNullOrWhiteSpace(raw) || raw.Length > 400) return d;
        foreach (var part in raw.Split(';'))
        {
            var i = part.IndexOf('=');
            if (i <= 0) continue;
            var k = part[..i].Trim(); var v = Uri.UnescapeDataString(part[(i + 1)..].Trim());
            if (k is "tz" or "lang" or "scr" or "cores" or "mem" or "touch" && v.Length is > 0 and <= 60 && Regex.IsMatch(v, @"^[\w/+\-., ×x:@]+$")) d[k] = v;
        }
        return d;
    }

    private static readonly TimeZoneInfo Ist = TimeZoneInfo.FindSystemTimeZoneById(OperatingSystem.IsWindows() ? "India Standard Time" : "Asia/Kolkata");
    private static string? Cut(string? s, int n) => s == null ? null : s.Length <= n ? s : s[..n];
}
