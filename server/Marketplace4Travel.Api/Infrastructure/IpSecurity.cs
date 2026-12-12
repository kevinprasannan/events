using System.Collections.Concurrent;
using System.Globalization;
using System.Net;
using System.Text.Json;
using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;

namespace Marketplace4Travel.Api.Infrastructure;

// ============================================================================================================================================
// Access & IP security (owner, 26 Nov 2026: "check user IP based country wise log, who is doing abnormal, suspicious; server and load need
// special access, only a super admin"; chose an online lookup service, alerts to Super admins, manual IP / country blocks, automatic blocks
// for bad IPs, and "sign out the account"). The logins, failed logins and code requests are already in the audit log with the IP; each new
// IP is looked up once (country, city, network, proxy / hosting where the service says so) and kept in IpInfos. Rules find suspicious
// activity; Super admins get alerts; blocks stop an IP (every call) or a country (logins); an account's sessions can be ended at once.
// Super admin only (also Health monitor and Servers: SuperAdminOnly).
// ============================================================================================================================================

public class IpInfo
{
    public string Ip { get; set; } = "";
    public string? CountryCode { get; set; }
    public string? Country { get; set; }
    public string? City { get; set; }
    public string? Org { get; set; }
    public bool? Proxy { get; set; }
    public bool? Hosting { get; set; }
    public string? Error { get; set; }
    public DateTime LookedUpAt { get; set; } = DateTime.UtcNow;
}

public class IpBlock
{
    public int Id { get; set; }
    /// <summary>"Ip" (every call from it is refused) or "Country" (logins from it are refused; ISO code).</summary>
    public string Kind { get; set; } = "Ip";
    public string Value { get; set; } = "";
    public string Reason { get; set; } = "";
    public DateTime? Until { get; set; }
    public bool Auto { get; set; }
    public string By { get; set; } = "";
    public DateTime At { get; set; } = DateTime.UtcNow;
}

public record IpSecSettings(bool Lookup = true, string Provider = "ipapi.co", string? KeyProtected = null, bool Alerts = true,
    bool AutoBlock = true, int FailedLimit = 10, int FailedMinutes = 15, int BlockHours = 24,
    List<string>? AdminCountries = null, int TravelHours = 3, int SharedIpAccounts = 5, bool FlagNewCountry = true, bool FlagProxy = true);
public record IpSecSettingsView(bool Lookup, string Provider, List<string> Providers, bool KeySet, bool Alerts, bool AutoBlock, int FailedLimit, int FailedMinutes, int BlockHours,
    List<string> AdminCountries, int TravelHours, int SharedIpAccounts, bool FlagNewCountry, bool FlagProxy);
public record IpSecSettingsUpdate(bool Lookup, string Provider, string? ApiKey, bool Alerts, bool AutoBlock, int FailedLimit, int FailedMinutes, int BlockHours,
    List<string> AdminCountries, int TravelHours, int SharedIpAccounts, bool FlagNewCountry, bool FlagProxy);
public record IpSuspicious(string Key, string Severity, string Kind, string Title, string Detail, int? UserId, string? Account, string? Ip, string? Country, DateTime At);
public record IpCountryRow(string Code, string Country, int Logins, int Failed, int Accounts, int Ips, DateTime Last);
public record IpLoginRow(DateTime At, bool Ok, string Action, int? UserId, string? Account, string? Role, string? Ip, string? CountryCode, string? Country, string? City, string? Org, bool? Proxy, string? Browser);
public record IpBlockRow(int Id, string Kind, string Value, string Reason, DateTime? Until, bool Auto, string By, DateTime At, bool Active);
public record IpOverview(int Days, List<IpSuspicious> Suspicious, List<IpCountryRow> Countries, List<IpLoginRow> Logins, List<IpBlockRow> Blocks, IpSecSettingsView Settings, int Unresolved);
public record IpBlockCreate(string Kind, string Value, string Reason, int? Hours);
public record IpSignOut(string Reason);

/// <summary>Only Super admins may open these screens (Health monitor, Servers, Access &amp; IP security).</summary>
public static class SuperAdminOnly
{
    public static async Task CheckAsync(AppDbContext db, System.Security.Claims.ClaimsPrincipal user)
    {
        var role = await db.Users.Where(u => u.Id == user.UserId()).Select(u => u.AdminRole).FirstOrDefaultAsync();
        if ((role ?? AdminRole.SuperAdmin) != AdminRole.SuperAdmin) throw new AppException("Only a Super admin can open this.", 403);
    }
}

public static class IpTools
{
    public static bool IsPublic(string? ip) =>
        IPAddress.TryParse(ip, out var a) && !IPAddress.IsLoopback(a) && !(a.AddressFamily == System.Net.Sockets.AddressFamily.InterNetwork && (a.GetAddressBytes() is var b && (b[0] == 10 || (b[0] == 172 && b[1] >= 16 && b[1] <= 31) || (b[0] == 192 && b[1] == 168) || (b[0] == 169 && b[1] == 254) || b[0] == 0)))
           && !(a.AddressFamily == System.Net.Sockets.AddressFamily.InterNetworkV6 && (a.IsIPv6LinkLocal || a.IsIPv6SiteLocal || a.ToString().StartsWith("fc") || a.ToString().StartsWith("fd")));
    public static string CountryName(string? code)
    {
        if (string.IsNullOrWhiteSpace(code)) return "Unknown";
        try { return new RegionInfo(code).EnglishName; } catch { return code; }
    }
}

public class IpSecurityService(AppDbContext db, IHttpClientFactory http, IDataProtectionProvider protection, IConfiguration config, NotificationService notify)
{
    public const string SettingsKey = "ipsec.settings";
    public static readonly string[] Providers = ["ipapi.co", "ipinfo.io", "ip-api.com", "Simulated"];
    private IDataProtector Protector => protection.CreateProtector("ipsec-key");

    public async Task<IpSecSettings> SettingsAsync()
    {
        var raw = await db.SiteSettings.AsNoTracking().Where(s => s.Key == SettingsKey).Select(s => s.Value).FirstOrDefaultAsync();
        IpSecSettings s;
        try { s = raw == null ? new IpSecSettings(Provider: config["IpSecurity:Provider"] ?? "ipapi.co") : Json.Deserialize<IpSecSettings>(raw) ?? new IpSecSettings(); } catch { s = new IpSecSettings(); }
        return s with { AdminCountries = s.AdminCountries ?? ["IN"] };
    }
    public static IpSecSettingsView View(IpSecSettings s) => new(s.Lookup, s.Provider, Providers.ToList(), s.KeyProtected != null, s.Alerts, s.AutoBlock, s.FailedLimit, s.FailedMinutes, s.BlockHours,
        s.AdminCountries ?? ["IN"], s.TravelHours, s.SharedIpAccounts, s.FlagNewCountry, s.FlagProxy);

    public async Task<IpSecSettingsView> SaveSettingsAsync(IpSecSettingsUpdate u)
    {
        if (!Providers.Contains(u.Provider)) throw new AppException("Choose a lookup service.");
        if (u.FailedLimit is < 3 or > 1000 || u.FailedMinutes is < 1 or > 1440 || u.BlockHours is < 1 or > 8760 || u.TravelHours is < 1 or > 48 || u.SharedIpAccounts is < 2 or > 500)
            throw new AppException("Check the numbers.");
        var cur = await SettingsAsync();
        var key = u.ApiKey == null ? cur.KeyProtected : u.ApiKey.Trim() == "" ? null : Protector.Protect(u.ApiKey.Trim());
        var s = new IpSecSettings(u.Lookup, u.Provider, key, u.Alerts, u.AutoBlock, u.FailedLimit, u.FailedMinutes, u.BlockHours,
            (u.AdminCountries ?? []).Select(c => c.Trim().ToUpperInvariant()).Where(c => c.Length == 2).Distinct().ToList(), u.TravelHours, u.SharedIpAccounts, u.FlagNewCountry, u.FlagProxy);
        var row = await db.SiteSettings.FirstOrDefaultAsync(x => x.Key == SettingsKey);
        if (row == null) db.SiteSettings.Add(new SiteSetting { Key = SettingsKey, Value = Json.Serialize(s) }); else row.Value = Json.Serialize(s);
        await db.SaveChangesAsync();
        IpBlockGate.Refresh();
        return View(s);
    }

    // ---- lookups ----
    public async Task<IpInfo> LookupAsync(string ip, IpSecSettings s, CancellationToken ct = default)
    {
        var info = new IpInfo { Ip = ip, LookedUpAt = DateTime.UtcNow };
        string? key = null;
        try { key = s.KeyProtected == null ? null : Protector.Unprotect(s.KeyProtected); } catch { }
        try
        {
            if (s.Provider == "Simulated")
            {
                // Tests: the first number of the address picks the country.
                var first = int.Parse(ip.Split('.')[0]);
                (info.CountryCode, info.City) = first switch { < 60 => ("IN", "Chennai"), < 100 => ("AE", "Dubai"), < 140 => ("US", "New York"), < 180 => ("RU", "Moscow"), _ => ("NG", "Lagos") };
                info.Org = "Test network"; info.Hosting = first is >= 200 and < 210;
            }
            else
            {
                var c = http.CreateClient("ipsec");
                c.Timeout = TimeSpan.FromSeconds(8);
                c.DefaultRequestHeaders.UserAgent.ParseAdd("MP4-security/1.0");
                var url = s.Provider switch
                {
                    "ipinfo.io" => $"https://ipinfo.io/{ip}/json{(key != null ? $"?token={Uri.EscapeDataString(key)}" : "")}",
                    "ip-api.com" => key != null ? $"https://pro.ip-api.com/json/{ip}?key={Uri.EscapeDataString(key)}&fields=status,message,countryCode,country,city,isp,org,proxy,hosting"
                                                : $"http://ip-api.com/json/{ip}?fields=status,message,countryCode,country,city,isp,org,proxy,hosting",
                    _ => $"https://ipapi.co/{ip}/json/{(key != null ? $"?key={Uri.EscapeDataString(key)}" : "")}",
                };
                using var res = await c.GetAsync(url, ct);
                var body = await res.Content.ReadAsStringAsync(ct);
                if (!res.IsSuccessStatusCode) { info.Error = $"{(int)res.StatusCode} {body[..Math.Min(120, body.Length)]}"; return info; }
                using var doc = JsonDocument.Parse(body);
                var r = doc.RootElement;
                string? S(string p) => r.TryGetProperty(p, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;
                bool? B(string p) => r.TryGetProperty(p, out var v) && v.ValueKind is JsonValueKind.True or JsonValueKind.False ? v.GetBoolean() : null;
                switch (s.Provider)
                {
                    case "ipinfo.io": info.CountryCode = S("country"); info.City = S("city"); info.Org = S("org"); if (r.TryGetProperty("privacy", out var pv)) { info.Proxy = pv.TryGetProperty("vpn", out var vp) && vp.GetBoolean() || pv.TryGetProperty("proxy", out var px) && px.GetBoolean(); info.Hosting = pv.TryGetProperty("hosting", out var h) && h.GetBoolean(); } break;
                    case "ip-api.com": if (S("status") != "success") { info.Error = S("message") ?? "lookup failed"; return info; } info.CountryCode = S("countryCode"); info.City = S("city"); info.Org = S("org") ?? S("isp"); info.Proxy = B("proxy"); info.Hosting = B("hosting"); break;
                    default: if (B("error") == true) { info.Error = S("reason") ?? "lookup failed"; return info; } info.CountryCode = S("country_code") ?? S("country"); info.City = S("city"); info.Org = S("org"); break;
                }
            }
            info.Country = IpTools.CountryName(info.CountryCode);
        }
        catch (Exception ex) { info.Error = ex.Message.Length > 200 ? ex.Message[..200] : ex.Message; }
        return info;
    }

    /// <summary>Looks up IPs seen in the last 30 days that have no country yet (a few per run, to stay inside free limits).</summary>
    public async Task<int> ResolveNewAsync(int max, CancellationToken ct)
    {
        var s = await SettingsAsync();
        if (!s.Lookup) return 0;
        var since = DateTime.UtcNow.AddDays(-30);
        var seen = await db.AuditLogs.AsNoTracking().Where(a => a.At >= since && a.Ip != null && a.Action.StartsWith("auth.")).Select(a => a.Ip!).Distinct().ToListAsync(ct);
        var known = (await db.Set<IpInfo>().AsNoTracking().Where(i => i.Error == null || i.LookedUpAt > DateTime.UtcNow.AddHours(-6)).Select(i => i.Ip).ToListAsync(ct)).ToHashSet();
        var todo = seen.Where(ip => IpTools.IsPublic(ip) && !known.Contains(ip)).Take(max).ToList();
        foreach (var ip in todo)
        {
            var info = await LookupAsync(ip, s, ct);
            var row = await db.Set<IpInfo>().FirstOrDefaultAsync(i => i.Ip == ip, ct);
            if (row == null) db.Add(info);
            else { row.CountryCode = info.CountryCode; row.Country = info.Country; row.City = info.City; row.Org = info.Org; row.Proxy = info.Proxy; row.Hosting = info.Hosting; row.Error = info.Error; row.LookedUpAt = info.LookedUpAt; }
            await db.SaveChangesAsync(ct);
            if (s.Provider != "Simulated") await Task.Delay(1500, ct); // gentle on free plans
        }
        return todo.Count;
    }

    // ---- overview and rules ----
    private sealed record Ev(DateTime At, string Action, int? UserId, string? Ip, string? Agent, string? Title, string? Role);

    public async Task<IpOverview> OverviewAsync(int days)
    {
        days = Math.Clamp(days, 1, 90);
        var since = DateTime.UtcNow.AddDays(-days);
        var s = await SettingsAsync();
        var evs = await db.AuditLogs.AsNoTracking().Where(a => a.At >= since && (a.Action == "auth.login" || a.Action == "auth.login_failed" || a.Action == "auth.otp_limited" || a.Action == "auth.blocked"))
            .OrderByDescending(a => a.At).Take(20000).Select(a => new Ev(a.At, a.Action, a.OwnerUserId ?? a.ActorUserId, a.Ip, a.UserAgent, a.Title, a.ActorRole)).ToListAsync();
        var ips = evs.Select(e => e.Ip).Where(i => i != null).Distinct().ToList();
        var info = await db.Set<IpInfo>().AsNoTracking().Where(i => ips.Contains(i.Ip)).ToDictionaryAsync(i => i.Ip);
        var userIds = evs.Where(e => e.UserId != null).Select(e => e.UserId!.Value).Distinct().ToList();
        var users = await db.Users.AsNoTracking().Where(u => userIds.Contains(u.Id)).Select(u => new { u.Id, u.AgencyName, u.Email, u.Role, u.AdminRole, u.MarketCode }).ToDictionaryAsync(u => u.Id);
        string? Cc(string? ip) => ip != null && info.TryGetValue(ip, out var x) ? x.CountryCode : null;
        string Acc(int? id) => id != null && users.TryGetValue(id.Value, out var u) ? (u.Role == UserRole.Admin ? $"{u.Email} (admin)" : u.AgencyName) : "(unknown account)";

        var logins = evs.Take(300).Select(e =>
        {
            var x = e.Ip != null ? info.GetValueOrDefault(e.Ip) : null;
            return new IpLoginRow(e.At, e.Action == "auth.login", e.Action, e.UserId, e.UserId != null ? Acc(e.UserId) : ExtractId(e.Title), e.Role, e.Ip, x?.CountryCode, x?.Country, x?.City, x?.Org, x?.Proxy == true || x?.Hosting == true ? true : x?.Proxy, Browser(e.Agent));
        }).ToList();

        var countries = evs.GroupBy(e => Cc(e.Ip) ?? (IpTools.IsPublic(e.Ip) ? "?" : "LAN")).Select(g => new IpCountryRow(g.Key, g.Key == "?" ? "Not looked up yet" : g.Key == "LAN" ? "Local / private network" : IpTools.CountryName(g.Key),
            g.Count(e => e.Action == "auth.login"), g.Count(e => e.Action == "auth.login_failed"), g.Where(e => e.UserId != null).Select(e => e.UserId).Distinct().Count(), g.Select(e => e.Ip).Distinct().Count(), g.Max(e => e.At)))
            .OrderByDescending(c => c.Logins + c.Failed).ToList();

        // Rules
        var sus = new List<IpSuspicious>();
        var ok = evs.Where(e => e.Action == "auth.login" && e.UserId != null).OrderBy(e => e.At).ToList();
        foreach (var g in ok.GroupBy(e => e.UserId!.Value))
        {
            var acc = Acc(g.Key); var u = users.GetValueOrDefault(g.Key);
            var seen = new HashSet<string>(); Ev? prev = null;
            foreach (var e in g)
            {
                var cc = Cc(e.Ip);
                if (cc != null)
                {
                    if (s.FlagNewCountry && seen.Count > 0 && !seen.Contains(cc))
                        sus.Add(new($"newcountry:{g.Key}:{cc}", "Medium", "New country", $"{acc} logged in from a new country: {IpTools.CountryName(cc)}", $"Before only from {string.Join(", ", seen.Select(IpTools.CountryName))}.", g.Key, acc, e.Ip, cc, e.At));
                    if (prev != null && Cc(prev.Ip) is { } pc && pc != cc && (e.At - prev.At).TotalHours <= s.TravelHours)
                        sus.Add(new($"travel:{g.Key}:{e.At:yyyyMMddHHmm}", "High", "Impossible travel", $"{acc}: {IpTools.CountryName(pc)} → {IpTools.CountryName(cc)} in {(e.At - prev.At).TotalMinutes:0} minutes", $"IPs {prev.Ip} → {e.Ip}. Two people may be using this login.", g.Key, acc, e.Ip, cc, e.At));
                    if (u?.Role == UserRole.Admin && (s.AdminCountries ?? []).Count > 0 && !(s.AdminCountries ?? []).Contains(cc))
                        sus.Add(new($"admincountry:{g.Key}:{cc}", "High", "Admin login abroad", $"Admin {u.Email} logged in from {IpTools.CountryName(cc)}", $"Admin logins are expected from {string.Join(", ", (s.AdminCountries ?? []).Select(IpTools.CountryName))}.", g.Key, acc, e.Ip, cc, e.At));
                    seen.Add(cc);
                }
                if (s.FlagProxy && e.Ip != null && info.GetValueOrDefault(e.Ip) is { } x && (x.Proxy == true || x.Hosting == true))
                    sus.Add(new($"proxy:{g.Key}:{e.Ip}", "Low", "VPN / data centre", $"{acc} logged in through a VPN, proxy or data-centre network", $"{x.Org} ({x.Country}).", g.Key, acc, e.Ip, x.CountryCode, e.At));
                prev = e;
            }
        }
        var failed = evs.Where(e => e.Action == "auth.login_failed").ToList();
        foreach (var g in failed.Where(e => e.Ip != null).GroupBy(e => e.Ip!))
        {
            var burst = MaxInWindow(g.Select(e => e.At).ToList(), TimeSpan.FromMinutes(s.FailedMinutes));
            if (burst >= s.FailedLimit)
                sus.Add(new($"failedip:{g.Key}:{g.Max(e => e.At):yyyyMMddHH}", "High", "Password guessing", $"{burst} failed logins in {s.FailedMinutes} min from one IP", $"{g.Select(e => ExtractId(e.Title)).Distinct().Count()} different logins tried.", null, null, g.Key, Cc(g.Key), g.Max(e => e.At)));
        }
        foreach (var g in failed.Where(e => e.UserId != null).GroupBy(e => e.UserId!.Value))
            if (g.Count() >= Math.Max(5, s.FailedLimit / 2))
                sus.Add(new($"failedacc:{g.Key}:{g.Max(e => e.At):yyyyMMdd}", "Medium", "Many failed logins", $"{Acc(g.Key)}: {g.Count()} failed logins", $"From {g.Select(e => e.Ip).Distinct().Count()} IP(s).", g.Key, Acc(g.Key), g.First().Ip, Cc(g.First().Ip), g.Max(e => e.At)));
        foreach (var g in ok.Where(e => e.Ip != null && IpTools.IsPublic(e.Ip)).GroupBy(e => e.Ip!))
        {
            var accs = g.Select(e => e.UserId).Distinct().Count();
            if (accs >= s.SharedIpAccounts)
                sus.Add(new($"sharedip:{g.Key}", "Medium", "One IP, many accounts", $"{accs} different accounts logged in from one IP", "Could be an office or shared Wi-Fi, or one person using many accounts.", null, null, g.Key, Cc(g.Key), g.Max(e => e.At)));
        }
        foreach (var g in evs.Where(e => e.Action == "auth.otp_limited").GroupBy(e => e.Ip ?? "?"))
            sus.Add(new($"otp:{g.Key}:{g.Max(e => e.At):yyyyMMdd}", "Low", "Code requests limited", $"{g.Count()} times the login-code limit was hit", "Someone asked for many login codes.", null, null, g.Key, Cc(g.Key), g.Max(e => e.At)));
        var order = new Dictionary<string, int> { ["High"] = 0, ["Medium"] = 1, ["Low"] = 2 };
        sus = sus.GroupBy(x => x.Key).Select(g => g.OrderByDescending(x => x.At).First()).OrderBy(x => order[x.Severity]).ThenByDescending(x => x.At).Take(300).ToList();

        var blocks = (await db.Set<IpBlock>().AsNoTracking().OrderByDescending(b => b.At).Take(200).ToListAsync())
            .Select(b => new IpBlockRow(b.Id, b.Kind, b.Value, b.Reason, b.Until, b.Auto, b.By, b.At, b.Until == null || b.Until > DateTime.UtcNow)).ToList();
        var unresolved = ips.Count(ip => IpTools.IsPublic(ip) && !info.ContainsKey(ip!));
        return new IpOverview(days, sus, countries, logins, blocks, View(s), unresolved);
    }

    private static string? ExtractId(string? title) => title == null ? null : title.LastIndexOf(" for ", StringComparison.Ordinal) is var i and >= 0 ? title[(i + 5)..].Trim().Trim('"') : title;
    private static string? Browser(string? ua) => ua == null ? null : ua.Contains("Edg/") ? "Edge" : ua.Contains("Chrome/") ? "Chrome" : ua.Contains("Firefox/") ? "Firefox" : ua.Contains("Safari/") ? "Safari" : ua.Contains("python") || ua.Contains("curl") || ua.Contains("node") ? "Script / tool" : "Other";
    private static int MaxInWindow(List<DateTime> times, TimeSpan w)
    {
        times.Sort(); int best = 0, j = 0;
        for (var i = 0; i < times.Count; i++) { while (times[i] - times[j] > w) j++; best = Math.Max(best, i - j + 1); }
        return best;
    }

    // ---- blocks and sign-out ----
    public async Task<IpBlockRow> BlockAsync(IpBlockCreate r, string by, string? myIp)
    {
        var kind = r.Kind == "Country" ? "Country" : "Ip";
        var value = (r.Value ?? "").Trim();
        if (kind == "Ip" && !IPAddress.TryParse(value, out _)) throw new AppException("Enter a valid IP address.");
        if (kind == "Country") { value = value.ToUpperInvariant(); if (value.Length != 2) throw new AppException("Enter a 2-letter country code (e.g. RU)."); }
        if (string.IsNullOrWhiteSpace(r.Reason)) throw new AppException("Give the reason.");
        if (kind == "Ip" && value == myIp) throw new AppException("That is your own IP: blocking it would lock you out.");
        if (kind == "Country" && myIp != null && await db.Set<IpInfo>().AnyAsync(i => i.Ip == myIp && i.CountryCode == value)) throw new AppException("You are logged in from that country: blocking it would lock you out.");
        var b = new IpBlock { Kind = kind, Value = value, Reason = r.Reason.Trim()[..Math.Min(300, r.Reason.Trim().Length)], Until = r.Hours is > 0 ? DateTime.UtcNow.AddHours(r.Hours.Value) : null, By = by };
        db.Add(b);
        await db.SaveChangesAsync();
        IpBlockGate.Refresh();
        return new IpBlockRow(b.Id, b.Kind, b.Value, b.Reason, b.Until, b.Auto, b.By, b.At, true);
    }
    public async Task UnblockAsync(int id)
    {
        var b = await db.Set<IpBlock>().FirstOrDefaultAsync(x => x.Id == id) ?? throw new AppException("Not found", 404);
        b.Until = DateTime.UtcNow.AddSeconds(-1);
        await db.SaveChangesAsync();
        IpBlockGate.Refresh();
    }
    public async Task SignOutAsync(int userId, string reason, Microsoft.Extensions.Caching.Memory.IMemoryCache cache)
    {
        if (!await db.Users.AnyAsync(u => u.Id == userId)) throw new AppException("Account not found.", 404);
        var key = SessionCheck.SignOutKey + userId;
        var row = await db.SiteSettings.FirstOrDefaultAsync(s => s.Key == key);
        var now = DateTime.UtcNow.AddSeconds(1).ToString("O");
        if (row == null) db.SiteSettings.Add(new SiteSetting { Key = key, Value = now }); else row.Value = now;
        await db.SaveChangesAsync();
        SessionCheck.Forget(cache, userId);
        await notify.NotifyAsync(userId, "account.signed_out", "You were signed out for security", $"Marketplace4Travel ended all sessions of your account ({reason}). Log in again; change your password if you did not expect this.", null);
        await db.SaveChangesAsync();
    }

    // ---- automatic blocks and alerts (background) ----
    private static readonly ConcurrentDictionary<string, DateTime> Alerted = new();
    public async Task WatchAsync(CancellationToken ct)
    {
        var s = await SettingsAsync();
        if (s.AutoBlock)
        {
            var since = DateTime.UtcNow.AddMinutes(-s.FailedMinutes);
            var bad = await db.AuditLogs.AsNoTracking().Where(a => a.At >= since && a.Action == "auth.login_failed" && a.Ip != null)
                .GroupBy(a => a.Ip!).Select(g => new { Ip = g.Key, N = g.Count() }).Where(x => x.N >= s.FailedLimit).ToListAsync(ct);
            foreach (var b in bad.Where(b => IpTools.IsPublic(b.Ip)))
            {
                var active = await db.Set<IpBlock>().AnyAsync(x => x.Kind == "Ip" && x.Value == b.Ip && (x.Until == null || x.Until > DateTime.UtcNow), ct);
                if (active) continue;
                db.Add(new IpBlock { Kind = "Ip", Value = b.Ip, Reason = $"{b.N} failed logins in {s.FailedMinutes} min", Until = DateTime.UtcNow.AddHours(s.BlockHours), Auto = true, By = "Automatic" });
                await db.SaveChangesAsync(ct);
                IpBlockGate.Refresh();
                await AlertAsync($"autoblock:{b.Ip}", "IP blocked automatically", $"{b.Ip}: {b.N} failed logins in {s.FailedMinutes} minutes. Blocked for {s.BlockHours} hours (Admin → Access & IP security).");
            }
        }
        if (!s.Alerts) return;
        var o = await OverviewAsync(1);
        foreach (var x in o.Suspicious.Where(x => x.Severity == "High" && x.At > DateTime.UtcNow.AddMinutes(-30)))
            await AlertAsync(x.Key, $"Suspicious: {x.Kind}", $"{x.Title}. {x.Detail}");
    }
    private async Task AlertAsync(string key, string title, string message)
    {
        if (Alerted.TryGetValue(key, out var at) && at > DateTime.UtcNow.AddHours(-1)) return;
        Alerted[key] = DateTime.UtcNow;
        var supers = await db.Users.Where(u => u.Role == UserRole.Admin && u.Status == AccountStatus.Active && (u.AdminRole == null || u.AdminRole == AdminRole.SuperAdmin)).Select(u => u.Id).ToListAsync();
        foreach (var id in supers) await notify.NotifyAsync(id, "security.suspicious", title, message, "/admin/access-security");
        await db.SaveChangesAsync();
    }
}

/// <summary>Refuses blocked IPs (every call) and blocked countries (logins, codes, sign-up), from a list kept in memory (30 s).</summary>
public class IpBlockGate(RequestDelegate next)
{
    private static List<IpBlock> _blocks = [];
    private static DateTime _loaded = DateTime.MinValue;
    public static void Refresh() => _loaded = DateTime.MinValue;
    private static readonly string[] LoginPaths = ["/api/auth/login", "/api/auth/otp", "/api/auth/register", "/api/auth/forgot"];

    public async Task InvokeAsync(HttpContext ctx, AppDbContext db, IMemoryCache cache)
    {
        if (!ctx.Request.Path.StartsWithSegments("/api") || ctx.Request.Path.StartsWithSegments("/api/health")) { await next(ctx); return; }
        if (DateTime.UtcNow - _loaded > TimeSpan.FromSeconds(30))
        {
            _blocks = await db.Set<IpBlock>().AsNoTracking().Where(b => b.Until == null || b.Until > DateTime.UtcNow).ToListAsync();
            _loaded = DateTime.UtcNow;
        }
        if (_blocks.Count == 0) { await next(ctx); return; }
        var ip = ctx.Connection.RemoteIpAddress?.ToString();
        var now = DateTime.UtcNow;
        var hit = _blocks.FirstOrDefault(b => b.Kind == "Ip" && b.Value == ip && (b.Until == null || b.Until > now));
        if (hit == null && ip != null && LoginPaths.Any(p => ctx.Request.Path.StartsWithSegments(p)) && _blocks.Any(b => b.Kind == "Country"))
        {
            if (!cache.TryGetValue($"ipcc:{ip}", out string? cc))
            {
                cc = await db.Set<IpInfo>().AsNoTracking().Where(i => i.Ip == ip && i.Error == null).Select(i => i.CountryCode).FirstOrDefaultAsync();
                // A country is blocked and this IP is new: look it up now (once), so a new address from that country can't slip through.
                if (cc == null && IpTools.IsPublic(ip))
                {
                    var svc = ctx.RequestServices.GetRequiredService<IpSecurityService>();
                    var s = await svc.SettingsAsync();
                    var info = await svc.LookupAsync(ip, s);
                    if (!await db.Set<IpInfo>().AnyAsync(i => i.Ip == ip)) { db.Add(info); try { await db.SaveChangesAsync(); } catch (DbUpdateException) { } }
                    cc = info.Error == null ? info.CountryCode : null;
                }
                if (cc != null) cache.Set($"ipcc:{ip}", cc, TimeSpan.FromMinutes(10));
            }
            hit = _blocks.FirstOrDefault(b => b.Kind == "Country" && b.Value == cc && (b.Until == null || b.Until > now));
        }
        if (hit != null)
        {
            ctx.Response.StatusCode = 403;
            await ctx.Response.WriteAsJsonAsync(new { message = hit.Kind == "Country" ? "Logins from your country are not allowed. Contact Marketplace4Travel support." : "Access from your network is blocked. Contact Marketplace4Travel support." });
            return;
        }
        await next(ctx);
    }
}

/// <summary>Looks up new IPs every minute and applies automatic blocks / alerts (one server).</summary>
public class IpSecurityJob(IServiceScopeFactory scopes, ILogger<IpSecurityJob> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        try { await Task.Delay(TimeSpan.FromSeconds(20), ct); } catch (OperationCanceledException) { return; }
        while (!ct.IsCancellationRequested)
        {
            try
            {
                using var scope = scopes.CreateScope();
                var svc = scope.ServiceProvider.GetRequiredService<IpSecurityService>();
                await svc.ResolveNewAsync(20, ct);
                await svc.WatchAsync(ct);
            }
            catch (OperationCanceledException) { break; }
            catch (Exception ex) { log.LogWarning(ex, "IP security run failed"); }
            try { await Task.Delay(TimeSpan.FromMinutes(1), ct); } catch (OperationCanceledException) { break; }
        }
    }
}

[ApiController]
[Microsoft.AspNetCore.Authorization.Authorize(Roles = nameof(UserRole.Admin))]
public class IpSecurityController(IpSecurityService svc, AppDbContext db, IMemoryCache cache) : ControllerBase
{
    private Task Super() => SuperAdminOnly.CheckAsync(db, User);
    private string Me => User.FindFirst("name")?.Value ?? User.FindFirst(System.Security.Claims.ClaimTypes.Email)?.Value ?? $"admin {User.UserId()}";

    [HttpGet("/api/admin/access-security")] public async Task<IpOverview> Get([FromQuery] int days = 7) { await Super(); return await svc.OverviewAsync(days); }
    [HttpPut("/api/admin/access-security/settings")] public async Task<IpSecSettingsView> Save(IpSecSettingsUpdate u) { await Super(); return await svc.SaveSettingsAsync(u); }
    [HttpPost("/api/admin/access-security/blocks")] public async Task<IpBlockRow> Block(IpBlockCreate r) { await Super(); return await svc.BlockAsync(r, Me, HttpContext.Connection.RemoteIpAddress?.ToString()); }
    [HttpDelete("/api/admin/access-security/blocks/{id:int}")] public async Task<IActionResult> Unblock(int id) { await Super(); await svc.UnblockAsync(id); return Ok(new { message = "Unblocked" }); }
    [HttpPost("/api/admin/access-security/signout/{userId:int}")] public async Task<IActionResult> SignOut(int userId, IpSignOut r) { await Super(); if (string.IsNullOrWhiteSpace(r.Reason)) throw new AppException("Give the reason."); await svc.SignOutAsync(userId, r.Reason.Trim(), cache); return Ok(new { message = "Signed out everywhere" }); }
    [HttpPost("/api/admin/access-security/resolve")] public async Task<IActionResult> Resolve() { await Super(); var n = await svc.ResolveNewAsync(30, HttpContext.RequestAborted); return Ok(new { looked = n, message = $"{n} IP(s) looked up" }); }
}
