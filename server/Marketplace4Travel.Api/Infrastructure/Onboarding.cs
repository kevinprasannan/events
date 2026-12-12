using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

// Agency onboarding (owner, 26 Nov 2026: "agency onboarding need how do u known for this platform .. agency need to map account manager"; chose
// a drop-down the admin edits (compulsory on sign-up), account managers = MP4 admin team members (one per agency), and all four: the agency sees
// its manager, the manager gets its agencies' alerts, "My agencies" filter + reports by source and by manager, auto-assign of new sign-ups).
// Settings in SiteSettings "onboard.settings"; User.HeardFrom / HeardFromText / AccountManagerId / AccountManagerSince.

public record OnboardSettings
{
    /// <summary>The "How did you know about us?" options, in order. "Other" always lets the agency type its own.</summary>
    public List<string> Sources { get; init; } = ["Google search", "Social media (Facebook, Instagram, LinkedIn)", "WhatsApp", "Referred by an agency", "Our sales team", "Event / trade show", "Newspaper / magazine", "Other"];
    public bool SourceRequired { get; init; } = true;
    /// <summary>off | turn (the manager with the fewest agencies, in turn) | market (a manager per market, else in turn).</summary>
    public string AutoAssign { get; init; } = "off";
    /// <summary>Admin team members who take new sign-ups in turn.</summary>
    public List<int> Pool { get; init; } = [];
    /// <summary>Market code (IN / AE / US) → manager.</summary>
    public Dictionary<string, int> ByMarket { get; init; } = [];
    public bool AlertManager { get; init; } = true;
    public bool ShowToAgency { get; init; } = true;
}

public record ManagerOption(int Id, string Name, string Email, string Role, bool Active, int Agencies);
public record AgencyManagerDto(int Id, string Name, string Email, string Phone, string? WhatsApp, DateTime? Since);
public record SetManagerRequest(int? ManagerId, string? HeardFrom = null, string? HeardFromText = null);
public record OnboardCount(string Key, string Label, int Agencies, int Active, int Pending, int Paying, int NewThisMonth, int PlanEnding30, int Bookings30, Dictionary<string, decimal> Sales30);
public record OnboardReport(List<OnboardCount> BySource, List<OnboardCount> ByManager, int Total, int Unassigned, int NoSource);

public class OnboardingService(AppDbContext db, NotificationService notify)
{
    public const string Key = "onboard.settings";
    public const string Other = "Other";

    public async Task<OnboardSettings> SettingsAsync()
    {
        var raw = await db.SiteSettings.AsNoTracking().Where(x => x.Key == Key).Select(x => x.Value).FirstOrDefaultAsync();
        try { return raw == null ? new OnboardSettings() : Json.Deserialize<OnboardSettings>(raw) ?? new OnboardSettings(); } catch { return new OnboardSettings(); }
    }

    public async Task<OnboardSettings> SaveAsync(OnboardSettings v)
    {
        var sources = (v.Sources ?? []).Select(s => (s ?? "").Trim()).Where(s => s.Length > 0).Select(s => s.Length > 80 ? s[..80] : s)
            .Distinct(StringComparer.OrdinalIgnoreCase).Where(s => !s.Equals(Other, StringComparison.OrdinalIgnoreCase)).Take(30).ToList();
        if (sources.Count == 0) throw new AppException("Add at least one option for \"How did you know about us?\".");
        sources.Add(Other); // always last, with its own text box
        if (v.AutoAssign is not ("off" or "turn" or "market")) throw new AppException("Choose how new sign-ups get a manager.");
        var admins = await db.Users.Where(u => u.Role == UserRole.Admin).Select(u => u.Id).ToListAsync();
        var pool = (v.Pool ?? []).Where(admins.Contains).Distinct().ToList();
        var byMarket = (v.ByMarket ?? []).Where(kv => kv.Value > 0 && admins.Contains(kv.Value) && kv.Key is { Length: 2 }).ToDictionary(kv => kv.Key.ToUpperInvariant(), kv => kv.Value);
        if (v.AutoAssign == "turn" && pool.Count == 0) throw new AppException("Pick the managers who take new sign-ups in turn.");
        if (v.AutoAssign == "market" && byMarket.Count == 0 && pool.Count == 0) throw new AppException("Pick a manager for at least one market (or managers in turn).");
        var clean = v with { Sources = sources, Pool = pool, ByMarket = byMarket };
        var row = await db.SiteSettings.FirstOrDefaultAsync(x => x.Key == Key);
        if (row == null) db.SiteSettings.Add(new SiteSetting { Key = Key, Value = Json.Serialize(clean) }); else row.Value = Json.Serialize(clean);
        await db.SaveChangesAsync();
        return clean;
    }

    /// <summary>Checks the sign-up answer: one of the options (or "Other" with text). Joined by a link / referral code = "Referred by an agency" when not given.</summary>
    public async Task<(string? Source, string? Text)> CheckSourceAsync(string? source, string? text, bool referred, bool required)
    {
        var s = await SettingsAsync();
        var src = (source ?? "").Trim(); var txt = (text ?? "").Trim();
        if (txt.Length > 200) txt = txt[..200];
        if (src.Length == 0)
        {
            if (referred) return ("Referred by an agency", null);
            if (s.SourceRequired && required) throw new AppException("Tell us how you came to know about Marketplace4Travel.");
            return (null, null);
        }
        var match = s.Sources.FirstOrDefault(x => x.Equals(src, StringComparison.OrdinalIgnoreCase));
        if (match == null) { txt = txt.Length > 0 ? txt : src; match = Other; }
        if (match == Other && txt.Length == 0 && s.SourceRequired && required) throw new AppException("Tell us where you heard about us (Other).");
        return (match, match == Other ? (txt.Length > 0 ? txt[..Math.Min(200, txt.Length)] : null) : (txt.Length > 0 ? txt : null));
    }

    private async Task<List<(int Id, int Count)>> LoadsAsync(List<int> ids)
    {
        var counts = await db.Users.Where(u => u.Role == UserRole.Agent && u.AccountManagerId != null && ids.Contains(u.AccountManagerId!.Value))
            .GroupBy(u => u.AccountManagerId!.Value).Select(g => new { g.Key, N = g.Count() }).ToListAsync();
        return ids.Select(i => (i, counts.FirstOrDefault(c => c.Key == i)?.N ?? 0)).ToList();
    }

    /// <summary>A new sign-up gets a manager by the admin's rule; the manager is told.</summary>
    public async Task AutoAssignAsync(User agency)
    {
        var s = await SettingsAsync();
        if (s.AutoAssign == "off" || agency.AccountManagerId != null) return;
        var active = await db.Users.Where(u => u.Role == UserRole.Admin && u.Status == AccountStatus.Active).Select(u => u.Id).ToListAsync();
        int? pick = null;
        if (s.AutoAssign == "market" && s.ByMarket.TryGetValue(agency.MarketCode ?? "", out var m) && active.Contains(m)) pick = m;
        if (pick == null)
        {
            var pool = s.Pool.Where(active.Contains).ToList();
            if (pool.Count == 0) return;
            // In turn: the manager with the fewest agencies; a tie goes to the one listed first.
            pick = (await LoadsAsync(pool)).OrderBy(x => x.Count).ThenBy(x => pool.IndexOf(x.Id)).First().Id;
        }
        agency.AccountManagerId = pick; agency.AccountManagerSince = DateTime.UtcNow;
        await db.SaveChangesAsync();
        await TellManagerAsync(pick.Value, agency, "manager.assigned", $"New agency for you: {agency.AgencyName}",
            $"{agency.AgencyName} ({agency.FullName}, {agency.City}) signed up{(agency.HeardFrom != null ? $" (came to know us by: {agency.HeardFrom}{(agency.HeardFromText != null ? $", {agency.HeardFromText}" : "")})" : "")} and is now your agency. Call them to welcome them: {agency.Phone}.");
        await db.SaveChangesAsync();
    }

    public async Task<User> SetManagerAsync(int agencyId, SetManagerRequest r, int byAdminId)
    {
        var a = await db.Users.FirstOrDefaultAsync(u => u.Id == agencyId && u.Role == UserRole.Agent) ?? throw new AppException("Agency not found.", 404);
        if (r.HeardFrom != null || r.HeardFromText != null)
        {
            var (src, txt) = await CheckSourceAsync(r.HeardFrom, r.HeardFromText, false, false);
            a.HeardFrom = src; a.HeardFromText = txt;
        }
        var newId = r.ManagerId is > 0 ? r.ManagerId : null;
        if (newId != a.AccountManagerId)
        {
            if (newId != null && !await db.Users.AnyAsync(u => u.Id == newId && u.Role == UserRole.Admin && u.Status == AccountStatus.Active))
                throw new AppException("Pick an active admin team member.");
            var old = a.AccountManagerId;
            a.AccountManagerId = newId; a.AccountManagerSince = newId == null ? null : DateTime.UtcNow;
            await db.SaveChangesAsync();
            var s = await SettingsAsync();
            if (newId is int mid)
            {
                if (mid != byAdminId) await TellManagerAsync(mid, a, "manager.assigned", $"New agency for you: {a.AgencyName}", $"{a.AgencyName} ({a.FullName}, {a.City}, {a.Phone}) is now your agency.");
                if (s.ShowToAgency)
                {
                    var m = await db.Users.AsNoTracking().FirstAsync(u => u.Id == mid);
                    await notify.NotifyAsync(a.Id, "account.manager", "Your account manager", $"{m.FullName} is your account manager at Marketplace4Travel. Reach them at {m.Email}{(string.IsNullOrWhiteSpace(m.Phone) ? "" : $" or +{m.Phone}")}.", "/app/profile");
                }
            }
            if (old is int o && o != byAdminId && o != newId)
                await notify.NotifyAsync(o, "manager.removed", $"{a.AgencyName} moved to another manager", $"{a.AgencyName} is no longer your agency.", $"/admin/agents?q={Uri.EscapeDataString(a.Email)}", email: false);
        }
        await db.SaveChangesAsync();
        return a;
    }

    public Task TellManagerAsync(int managerId, User agency, string type, string title, string message)
        => notify.NotifyAsync(managerId, type, title, message, $"/admin/agents?q={Uri.EscapeDataString(agency.Email)}");

    public async Task<List<ManagerOption>> ManagersAsync()
    {
        var admins = await db.Users.AsNoTracking().Where(u => u.Role == UserRole.Admin).OrderBy(u => u.FirstName).Select(u => new { u.Id, u.FirstName, u.LastName, u.Email, u.AdminRole, u.Status }).ToListAsync();
        var loads = (await LoadsAsync(admins.Select(a => a.Id).ToList())).ToDictionary(x => x.Id, x => x.Count);
        return admins.Select(a => new ManagerOption(a.Id, $"{a.FirstName} {a.LastName}".Trim(), a.Email, AuditService.RoleName(a.AdminRole), a.Status == AccountStatus.Active, loads.GetValueOrDefault(a.Id))).ToList();
    }

    public async Task<AgencyManagerDto?> ForAgencyAsync(int agencyId)
    {
        if (!(await SettingsAsync()).ShowToAgency) return null;
        var a = await db.Users.AsNoTracking().Where(u => u.Id == agencyId).Select(u => new { u.AccountManagerId, u.AccountManagerSince }).FirstOrDefaultAsync();
        if (a?.AccountManagerId is not int mid) return null;
        var m = await db.Users.AsNoTracking().FirstOrDefaultAsync(u => u.Id == mid && u.Status == AccountStatus.Active);
        if (m == null) return null;
        var digits = new string((m.Phone ?? "").Where(char.IsDigit).ToArray());
        return new AgencyManagerDto(m.Id, m.FullName, m.Email, digits.Length > 0 ? "+" + digits : "", digits.Length >= 10 ? $"https://wa.me/{digits}" : null, a.AccountManagerSince);
    }

    private sealed record Ag(int Id, string? HeardFrom, int? AccountManagerId, AccountStatus Status, PlanTier Plan, DateTime? PlanExpiresAt, DateTime CreatedAt);

    public async Task<OnboardReport> ReportAsync()
    {
        var since30 = DateTime.UtcNow.AddDays(-30);
        var monthStart = new DateTime(DateTime.UtcNow.Year, DateTime.UtcNow.Month, 1, 0, 0, 0, DateTimeKind.Utc);
        var in30 = DateTime.UtcNow.AddDays(30);
        var agencies = await db.Users.AsNoTracking().Where(u => u.Role == UserRole.Agent)
            .Select(u => new Ag(u.Id, u.HeardFrom, u.AccountManagerId, u.Status, u.Plan, u.PlanExpiresAt, u.CreatedAt)).ToListAsync();
        var sales = await db.Bookings.AsNoTracking().Where(b => b.ConfirmedAt != null && b.ConfirmedAt >= since30 && b.Status != BookingStatus.Rejected)
            .Select(b => new { b.SellerId, b.BuyerId, b.TotalAmount, b.Currency, b.Source }).ToListAsync();
        var sold = sales.GroupBy(b => b.SellerId).ToDictionary(g => g.Key, g => g.ToList());
        var bought = sales.Where(b => b.Source == BookingSource.Network).GroupBy(b => b.BuyerId).ToDictionary(g => g.Key, g => g.Count());
        var managers = (await ManagersAsync()).ToDictionary(m => m.Id);
        var sources = (await SettingsAsync()).Sources;

        OnboardCount Count(string key, string label, IEnumerable<Ag> rows0)
        {
            var rows = rows0.ToList();
            var ids = rows.Select(r => r.Id).ToHashSet();
            var mySales = ids.SelectMany(i => sold.TryGetValue(i, out var l) ? l : []).ToList();
            return new OnboardCount(key, label, rows.Count, rows.Count(r => r.Status == AccountStatus.Active), rows.Count(r => r.Status == AccountStatus.Pending),
                rows.Count(r => r.Plan != PlanTier.Basic), rows.Count(r => r.CreatedAt >= monthStart),
                rows.Count(r => r.Plan != PlanTier.Basic && r.PlanExpiresAt != null && r.PlanExpiresAt <= in30),
                mySales.Count + ids.Sum(i => bought.GetValueOrDefault(i)),
                mySales.GroupBy(b => b.Currency).OrderBy(g => g.Key).ToDictionary(g => g.Key, g => g.Sum(b => b.TotalAmount)));
        }
        var bySource = agencies.GroupBy(a => a.HeardFrom ?? "").Select(g => Count(g.Key, g.Key.Length == 0 ? "Not asked (joined before)" : g.Key, g))
            .OrderBy(c => c.Key.Length == 0 ? 999 : sources.IndexOf(c.Key) is var i and >= 0 ? i : 500).ThenByDescending(c => c.Agencies).ToList();
        var byManager = agencies.GroupBy(a => a.AccountManagerId ?? 0).Select(g => Count(g.Key.ToString(), g.Key == 0 ? "No manager" : managers.TryGetValue(g.Key, out var m) ? m.Name : $"Admin {g.Key}", g))
            .OrderBy(c => c.Key == "0" ? 1 : 0).ThenByDescending(c => c.Agencies).ToList();
        return new OnboardReport(bySource, byManager, agencies.Count, agencies.Count(a => a.AccountManagerId == null), agencies.Count(a => a.HeardFrom == null));
    }
}

/// <summary>Plan, account and fee alerts of an agency also go to its account manager (bell + email, type "manager.*").</summary>
public static class ManagerAlerts
{
    static readonly string[] Types = ["plan.expiring", "plan.expired", "plan.downgraded", "plan.changed", "plan.approved", "plan.rejected", "plan.restored",
        "plan.autorenew.failed", "plan.autorenew.off", "addon.expiring", "account.suspended", "account.activated", "fees.overdue", "fees.paused"];
    public static bool For(string type) => Types.Contains(type);
}

[ApiController]
[Route("api")]
public class OnboardingController(OnboardingService svc, AppDbContext db) : ControllerBase
{
    /// <summary>Sign-up form: the options and whether the answer is compulsory.</summary>
    [HttpGet("public/heard-from")]
    public async Task<object> Options() { var s = await svc.SettingsAsync(); return new { sources = s.Sources, required = s.SourceRequired }; }

    /// <summary>The agency's own account manager (null when none or hidden by admin).</summary>
    [Authorize, HttpGet("account/manager")]
    public async Task<ActionResult<AgencyManagerDto?>> Mine()
    {
        if (!User.IsInRole(nameof(UserRole.Agent))) return Ok(null);
        return Ok(await svc.ForAgencyAsync(User.UserId()));
    }

    [Authorize(Roles = nameof(UserRole.Admin)), HttpGet("admin/onboarding/settings")]
    public Task<OnboardSettings> Settings() => svc.SettingsAsync();

    [Authorize(Roles = nameof(UserRole.Admin)), HttpPut("admin/onboarding/settings")]
    public async Task<OnboardSettings> Save(OnboardSettings v) { await SuperAdminOnly.CheckAsync(db, User); return await svc.SaveAsync(v); }

    [Authorize(Roles = nameof(UserRole.Admin)), HttpGet("admin/onboarding/managers")]
    public Task<List<ManagerOption>> Managers() => svc.ManagersAsync();

    [Authorize(Roles = nameof(UserRole.Admin)), HttpGet("admin/onboarding/report")]
    public Task<OnboardReport> Report() => svc.ReportAsync();

    /// <summary>Set (or clear) an agency's account manager and / or how it came to know us. Not Read-only admins.</summary>
    [Authorize(Roles = nameof(UserRole.Admin)), HttpPut("admin/users/{id:int}/manager")]
    public async Task<UserDto> SetManager(int id, SetManagerRequest r)
    {
        var role = await db.Users.Where(u => u.Id == User.UserId()).Select(u => u.AdminRole).FirstOrDefaultAsync();
        if (role == AdminRole.ReadOnly) throw new AppException("Read-only admins can't change this.", 403);
        return UserDto.From(await svc.SetManagerAsync(id, r, User.UserId()));
    }
}
