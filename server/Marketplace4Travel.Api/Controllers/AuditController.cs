using System.Text;
using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Marketplace4Travel.Api.Infrastructure;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Controllers;

public record AuditLogDto(long Id, DateTime At, AuditCategory Category, AuditSeverity Severity, string Action, string Title, string? EntityType, string? EntityId,
    string? ActorName, string ActorRole, string? Ip, List<AuditChange> Changes, string? Account, string? OtherParty, int? AccountId = null, int? OtherPartyId = null)
{
    /// <summary>Where the IP is (from Access &amp; IP security's look-ups) and warning signs for this row (28 Nov 2026).</summary>
    public string? IpPlace { get; init; }
    public string? IpCountry { get; init; }
    public string? IpNetwork { get; init; }
    public List<string> Flags { get; init; } = [];
}
/// <summary>The tiles on top of the log (28 Nov 2026: "audit log not good"): counts for the period and who / which accounts did the most.</summary>
public record AuditTop(string Name, int Count, int? Id = null);
public record AuditSummary(int Total, int Critical, int Warnings, int FailedLogins, int Logins, int Settings, int Money, int Bookings, int Changes, int Messages,
    List<AuditTop> TopPeople, List<AuditTop> TopAccounts, int NewIpLogins = 0, int Suspicious = 0, int Logouts = 0);
public record AuditPage(List<AuditLogDto> Items, int Total, int Page, int PageSize, AuditCategory[] Categories);

public static class AuditViews
{
    /// <summary>Fields only the seller / owner side may see on rows shared with the other party.</summary>
    private static readonly Dictionary<string, string[]> OwnerOnly = new()
    {
        ["Booking"] = ["UnitNet", "UnitMarkup", "ConnectionId", "CustomerTier", "UpstreamBookingId"],
        ["Connection"] = ["MarkupType", "MarkupValue", "Kind"],
        ["ChannelOrder"] = ["CostAmount"],
        ["TicketSale"] = ["SellerFee", "SellerPayout", "PayoutStatus", "PayoutReference"],
        ["InventorySelectedAgent"] = [],
    };

    public static AuditLogDto ToDto(AuditLog a, int? viewerId, Dictionary<int, string>? names = null)
    {
        var changes = Json.Deserialize<List<AuditChange>>(a.ChangesJson) ?? [];
        if (viewerId != null && a.OwnerUserId != viewerId && a.EntityType != null && OwnerOnly.TryGetValue(a.EntityType, out var hidden))
            changes = changes.Where(c => !hidden.Contains(c.Field)).ToList();
        string? N(int? id) => id == null || names == null ? null : names.GetValueOrDefault(id.Value);
        return new AuditLogDto(a.Id, a.At, a.Category, a.Severity, a.Action, a.Title, a.EntityType, a.EntityId,
            viewerId != null && a.ActorUserId == viewerId && a.ActorStaffId == null ? "You" : a.ActorName, a.ActorRole, a.Ip, changes, N(a.OwnerUserId), N(a.Owner2UserId),
            a.OwnerUserId, a.Owner2UserId);
    }

    /// <param name="messages">Emails / notifications sent (Category Notification) are left out of "All" unless asked for (28 Nov 2026: they buried the real changes).</param>
    /// <param name="actor">Only what this person did (exact name, as shown).</param>
    /// <summary>A login from an IP the account never logged in from before.</summary>
    public static IQueryable<AuditLog> NewIpLogins(IQueryable<AuditLog> q, IQueryable<AuditLog> all) =>
        q.Where(a => a.Action == "auth.login" && a.Ip != null && !all.Any(b => b.Action == "auth.login" && b.OwnerUserId == a.OwnerUserId && b.Ip == a.Ip && b.Id < a.Id));

    /// <summary>flag: suspicious (failed logins, security events, warnings / critical in security, logins from a new IP), newip, logouts.</summary>
    public static IQueryable<AuditLog> Flag(IQueryable<AuditLog> q, IQueryable<AuditLog> all, string? flag) => flag switch
    {
        "newip" => NewIpLogins(q, all),
        "logouts" => q.Where(a => a.Action == "auth.logout" || a.Action == "auth.signed_out" || a.Action.StartsWith("security.signout")),
        "suspicious" => q.Where(a => a.Action == "auth.login_failed" || a.Action.StartsWith("security.") || a.Action == "auth.otp_limited"
            || (a.Category == AuditCategory.Security && a.Severity >= AuditSeverity.Warning)
            || (a.Action == "auth.login" && a.Ip != null && !all.Any(b => b.Action == "auth.login" && b.OwnerUserId == a.OwnerUserId && b.Ip == a.Ip && b.Id < a.Id))),
        _ => q,
    };

    /// <summary>IP place + warning chips for one page of rows (one look-up for the IPs, one for each account's earlier login IPs).</summary>
    public static async Task<List<AuditLogDto>> DecorateAsync(AppDbContext db, List<AuditLog> rows, List<AuditLogDto> dtos)
    {
        var ips = rows.Where(r => r.Ip != null).Select(r => r.Ip!).Distinct().ToList();
        var owners = rows.Where(r => r.Action == "auth.login" && r.OwnerUserId != null).Select(r => r.OwnerUserId!.Value).Distinct().ToList();
        var seen = owners.Count == 0 ? [] : await db.AuditLogs.AsNoTracking().Where(a => a.Action == "auth.login" && a.Ip != null && a.OwnerUserId != null && owners.Contains(a.OwnerUserId.Value))
            .GroupBy(a => new { a.OwnerUserId, a.Ip }).Select(g => new { g.Key.OwnerUserId, g.Key.Ip, First = g.Min(x => x.Id) }).ToListAsync();
        var allIps = ips.Concat(seen.Select(x => x.Ip!)).Distinct().ToList();
        var info = await db.IpInfos.AsNoTracking().Where(i => allIps.Contains(i.Ip)).ToDictionaryAsync(i => i.Ip);
        var outList = new List<AuditLogDto>(dtos.Count);
        for (var i = 0; i < rows.Count; i++)
        {
            var a = rows[i]; var d = dtos[i];
            var flags = new List<string>();
            info.TryGetValue(a.Ip ?? "", out var ii);
            if (a.Action == "auth.login_failed") flags.Add("Failed login");
            if (a.Action.StartsWith("security.") || a.Action == "auth.otp_limited") flags.Add("Security alert");
            if (a.Action.Contains("block")) flags.Add("Blocked");
            if (a.Action is "auth.logout" or "auth.signed_out") flags.Add(a.Title.Contains("idle", StringComparison.OrdinalIgnoreCase) ? "Idle logout" : "Logged out");
            if (a.Action == "auth.login" && a.Ip != null && a.OwnerUserId != null)
            {
                var mine = seen.Where(x => x.OwnerUserId == a.OwnerUserId).ToList();
                var earlier = mine.Where(x => x.First < a.Id).ToList();
                if (earlier.Count > 0 && mine.FirstOrDefault(x => x.Ip == a.Ip)?.First == a.Id) flags.Add("New IP");
                if (ii?.CountryCode is { Length: > 0 } cc && earlier.Count > 0 &&
                    earlier.All(x => !info.TryGetValue(x.Ip!, out var e) || e.CountryCode is null || e.CountryCode != cc) &&
                    earlier.Any(x => info.TryGetValue(x.Ip!, out var e) && e.CountryCode != null)) flags.Add("New country");
            }
            if (ii != null && (ii.Proxy == true || ii.Hosting == true)) flags.Add("VPN / data centre");
            var place = ii == null ? null : string.Join(", ", new[] { ii.City, ii.Country }.Where(x => !string.IsNullOrWhiteSpace(x)));
            outList.Add(d with { IpPlace = string.IsNullOrWhiteSpace(place) ? null : place, IpCountry = ii?.CountryCode, IpNetwork = ii?.Org, Flags = flags });
        }
        return outList;
    }

    public static IQueryable<AuditLog> Filter(IQueryable<AuditLog> q, AuditCategory? category, string? search, DateTime? from, DateTime? to, AuditSeverity? severity,
        bool messages = true, string? actor = null)
    {
        if (category.HasValue) q = q.Where(a => a.Category == category);
        else if (!messages) q = q.Where(a => a.Category != AuditCategory.Notification);
        if (!string.IsNullOrWhiteSpace(actor)) { var an = actor.Trim(); q = q.Where(a => a.ActorName == an); }
        if (severity.HasValue) q = q.Where(a => a.Severity >= severity);
        if (from.HasValue) q = q.Where(a => a.At >= from.Value.Date);
        if (to.HasValue) q = q.Where(a => a.At < to.Value.Date.AddDays(1));
        if (!string.IsNullOrWhiteSpace(search))
        {
            var t = search.Trim().ToLower();
            q = q.Where(a => a.Title.ToLower().Contains(t) || (a.ActorName != null && a.ActorName.ToLower().Contains(t)) || a.Action.ToLower().Contains(t) || (a.Ip != null && a.Ip.Contains(t)));
        }
        return q;
    }

    /// <summary>Counts for the tiles (the same rows as the list without its category / severity / message filters).</summary>
    public static async Task<AuditSummary> SummaryAsync(AppDbContext db, IQueryable<AuditLog> q)
    {
        var g = await q.GroupBy(a => 1).Select(x => new
        {
            Total = x.Count(a => a.Category != AuditCategory.Notification),
            Critical = x.Count(a => a.Severity == AuditSeverity.Critical),
            Warnings = x.Count(a => a.Severity == AuditSeverity.Warning),
            Failed = x.Count(a => a.Action == "auth.login_failed"),
            Logins = x.Count(a => a.Action == "auth.login"),
            Settings = x.Count(a => a.Category == AuditCategory.Settings),
            Money = x.Count(a => a.Category == AuditCategory.Money),
            Bookings = x.Count(a => a.Category == AuditCategory.Booking),
            Changes = x.Count(a => a.Category == AuditCategory.Change),
            Messages = x.Count(a => a.Category == AuditCategory.Notification),
        }).FirstOrDefaultAsync();
        var people = await q.Where(a => a.Category != AuditCategory.Notification && a.ActorName != null && a.ActorRole != "System" && a.ActorRole != "Visitor")
            .GroupBy(a => a.ActorName!).Select(x => new { Name = x.Key, N = x.Count() }).OrderByDescending(x => x.N).Take(5).ToListAsync();
        var accounts = await q.Where(a => a.Category != AuditCategory.Notification && a.OwnerUserId != null)
            .GroupBy(a => a.OwnerUserId!.Value).Select(x => new { Id = x.Key, N = x.Count() }).OrderByDescending(x => x.N).Take(5).ToListAsync();
        var ids = accounts.Select(a => a.Id).ToList();
        var names = await db.Users.Where(u => ids.Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.AgencyName);
        var all = db.AuditLogs.AsNoTracking();
        var newIp = await NewIpLogins(q, all).CountAsync();
        var suspicious = await Flag(q, all, "suspicious").CountAsync();
        var logouts = await Flag(q, all, "logouts").CountAsync();
        return new AuditSummary(g?.Total ?? 0, g?.Critical ?? 0, g?.Warnings ?? 0, g?.Failed ?? 0, g?.Logins ?? 0, g?.Settings ?? 0, g?.Money ?? 0, g?.Bookings ?? 0,
            g?.Changes ?? 0, g?.Messages ?? 0, people.Select(x => new AuditTop(x.Name, x.N)).ToList(),
            accounts.Select(x => new AuditTop(names.GetValueOrDefault(x.Id) ?? $"#{x.Id}", x.N, x.Id)).ToList(), newIp, suspicious, logouts);
    }
}

/// <summary>An agent's own activity log: everything on their account, their listings, bookings (both sides), money, logins and alerts.</summary>
[ApiController]
[Authorize]
[Route("api/activity")]
public class ActivityController(AppDbContext db) : ControllerBase
{
    [HttpGet]
    public async Task<AuditPage> Mine([FromQuery] AuditCategory? category, [FromQuery] string? q, [FromQuery] DateTime? from, [FromQuery] DateTime? to,
        [FromQuery] AuditSeverity? severity, [FromQuery] int page = 1, [FromQuery] int pageSize = 50, [FromQuery] bool messages = false, [FromQuery] string? actor = null,
        [FromQuery] string? flag = null)
    {
        var me = User.UserId();
        page = Math.Max(1, page); pageSize = Math.Clamp(pageSize, 10, 200);
        var query = AuditViews.Flag(AuditViews.Filter(Own(me), category, q, from, to, severity, messages || flag != null, actor), db.AuditLogs.AsNoTracking(), flag);
        var total = await query.CountAsync();
        var rows = await query.OrderByDescending(a => a.Id).Skip((page - 1) * pageSize).Take(pageSize).ToListAsync();
        var names = await Names(rows);
        return new AuditPage(await AuditViews.DecorateAsync(db, rows, rows.Select(a => AuditViews.ToDto(a, me, names)).ToList()), total, page, pageSize,
            Enum.GetValues<AuditCategory>().Where(c => c != AuditCategory.Settings).ToArray());
    }

    private IQueryable<AuditLog> Own(int me) => db.AuditLogs.AsNoTracking().Where(a => (a.OwnerUserId == me || a.Owner2UserId == me) && a.Category != AuditCategory.Settings);

    [HttpGet("summary")]
    public Task<AuditSummary> Summary([FromQuery] DateTime? from, [FromQuery] DateTime? to, [FromQuery] string? actor) =>
        AuditViews.SummaryAsync(db, AuditViews.Filter(Own(User.UserId()), null, null, from, to, null, true, actor));

    private async Task<Dictionary<int, string>> Names(List<AuditLog> rows)
    {
        var ids = rows.SelectMany(r => new[] { r.OwnerUserId, r.Owner2UserId }).Where(x => x != null).Select(x => x!.Value).Distinct().ToList();
        return await db.Users.Where(u => ids.Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.AgencyName);
    }
}

/// <summary>Admin audit log (each admin role sees its own areas), CSV export, admin team and alert rules.</summary>
[ApiController]
[Authorize(Roles = nameof(UserRole.Admin))]
[Route("api/admin")]
public class AdminAuditController(AppDbContext db) : ControllerBase
{
    private async Task<AdminRole?> MyRole() => await db.Users.Where(u => u.Id == User.UserId()).Select(u => u.AdminRole).FirstOrDefaultAsync();

    private async Task<IQueryable<AuditLog>> Scoped(AuditCategory? category, string? q, DateTime? from, DateTime? to, AuditSeverity? severity, int? userId, string? actorRole, string? entity,
        bool messages = true, string? actor = null)
    {
        var allowed = AuditService.Visible(await MyRole());
        if (category.HasValue && !allowed.Contains(category.Value)) throw new AppException("Your admin role can't see this part of the log.", 403);
        var query = db.AuditLogs.AsNoTracking().Where(a => allowed.Contains(a.Category));
        if (userId.HasValue) query = query.Where(a => a.OwnerUserId == userId || a.Owner2UserId == userId || a.ActorUserId == userId);
        if (!string.IsNullOrWhiteSpace(actorRole)) query = query.Where(a => a.ActorRole == actorRole);
        if (!string.IsNullOrWhiteSpace(entity)) query = query.Where(a => a.EntityType == entity);
        return AuditViews.Filter(query, category, q, from, to, severity, messages, actor);
    }

    [HttpGet("audit/summary")]
    public async Task<AuditSummary> Summary([FromQuery] DateTime? from, [FromQuery] DateTime? to, [FromQuery] int? userId, [FromQuery] string? actorRole, [FromQuery] string? actor) =>
        await AuditViews.SummaryAsync(db, await Scoped(null, null, from, to, null, userId, actorRole, null, true, actor));

    [HttpGet("audit")]
    public async Task<AuditPage> Audit([FromQuery] AuditCategory? category, [FromQuery] string? q, [FromQuery] DateTime? from, [FromQuery] DateTime? to,
        [FromQuery] AuditSeverity? severity, [FromQuery] int? userId, [FromQuery] string? actorRole, [FromQuery] string? entity, [FromQuery] int page = 1, [FromQuery] int pageSize = 50,
        [FromQuery] bool messages = false, [FromQuery] string? actor = null, [FromQuery] string? flag = null)
    {
        page = Math.Max(1, page); pageSize = Math.Clamp(pageSize, 10, 200);
        var query = AuditViews.Flag(await Scoped(category, q, from, to, severity, userId, actorRole, entity, messages || flag != null, actor), db.AuditLogs.AsNoTracking(), flag);
        var total = await query.CountAsync();
        var rows = await query.OrderByDescending(a => a.Id).Skip((page - 1) * pageSize).Take(pageSize).ToListAsync();
        var ids = rows.SelectMany(r => new[] { r.OwnerUserId, r.Owner2UserId }).Where(x => x != null).Select(x => x!.Value).Distinct().ToList();
        var names = await db.Users.Where(u => ids.Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.AgencyName);
        return new AuditPage(await AuditViews.DecorateAsync(db, rows, rows.Select(a => AuditViews.ToDto(a, null, names)).ToList()), total, page, pageSize, AuditService.Visible(await MyRole()));
    }

    [HttpGet("audit/export")]
    public async Task<IActionResult> Export([FromQuery] AuditCategory? category, [FromQuery] string? q, [FromQuery] DateTime? from, [FromQuery] DateTime? to,
        [FromQuery] AuditSeverity? severity, [FromQuery] int? userId, [FromQuery] string? actorRole, [FromQuery] string? entity, [FromQuery] bool messages = false, [FromQuery] string? actor = null,
        [FromQuery] string? flag = null)
    {
        var rows = await AuditViews.Flag(await Scoped(category, q, from, to, severity, userId, actorRole, entity, messages || flag != null, actor), db.AuditLogs.AsNoTracking(), flag)
            .OrderByDescending(a => a.Id).Take(50000).ToListAsync();
        // Quote every cell; a cell that starts like a formula (= + - @ tab CR) gets a leading ' so Excel shows it as text, not run it.
        static string Csv(string? s) => s == null ? "" : CsvText.Quoted(s);
        var sb = new StringBuilder("Time (UTC),Category,Severity,Action,What,Who,Role,IP,Account,Changes\n");
        foreach (var a in rows)
        {
            var changes = string.Join("; ", (Json.Deserialize<List<AuditChange>>(a.ChangesJson) ?? []).Select(c => $"{c.Field}: {c.Old} → {c.New}"));
            sb.Append($"{a.At:yyyy-MM-dd HH:mm:ss},{a.Category},{a.Severity},{Csv(a.Action)},{Csv(a.Title)},{Csv(a.ActorName)},{a.ActorRole},{Csv(a.Ip)},{a.OwnerUserId},{Csv(changes)}\n");
        }
        return File(Encoding.UTF8.GetPreamble().Concat(Encoding.UTF8.GetBytes(sb.ToString())).ToArray(), "text/csv", $"audit-log-{DateTime.UtcNow:yyyyMMdd-HHmm}.csv");
    }

    // ---------------- Admin team ----------------

    public record TeamMemberDto(int Id, string Name, string Email, string Phone, AdminRole Role, string RoleName, AccountStatus Status, DateTime CreatedAt, bool IsYou, string? CustomRole = null);
    public record TeamCreate(string FirstName, string? LastName, string Email, string Phone, string Password, AdminRole Role);
    public record TeamUpdate(AdminRole Role, AccountStatus Status);

    [HttpGet("team")]
    public async Task<List<TeamMemberDto>> Team([FromServices] RoleAccessService access)
    {
        var me = User.UserId();
        var book = await access.BookAsync(RoleAccess.AdminKey);
        var admins = await db.Users.AsNoTracking().Where(u => u.Role == UserRole.Admin).OrderBy(u => u.Id).ToListAsync();
        return admins.Select(u => new TeamMemberDto(u.Id, u.FullName, u.Email, u.Phone, u.AdminRole ?? AdminRole.SuperAdmin, AuditService.RoleName(u.AdminRole), u.Status, u.CreatedAt, u.Id == me, book.Assign.TryGetValue(u.Id, out var rid) ? book.Roles.FirstOrDefault(x => x.Id == rid)?.Name : null)).ToList();
    }

    [HttpPost("team")]
    public async Task<TeamMemberDto> AddMember(TeamCreate r)
    {
        var email = (r.Email ?? "").Trim().ToLowerInvariant();
        if (string.IsNullOrWhiteSpace(r.FirstName) || !System.Net.Mail.MailAddress.TryCreate(email, out _)) throw new AppException("Enter a name and a valid email.");
        PasswordRules.Check(r.Password, email, r.Phone);
        if (await db.Users.AnyAsync(u => u.Email == email)) throw new AppException("An account with this email already exists.");
        var phone = new string((r.Phone ?? "").Where(char.IsDigit).ToArray());
        if (phone.Length < 8) throw new AppException("Enter a valid mobile number.");
        if (await db.Users.AnyAsync(u => u.Phone == phone)) throw new AppException("An account with this mobile number already exists.");
        var u = new User
        {
            Title = "", FirstName = r.FirstName.Trim(), LastName = r.LastName?.Trim() ?? "", AgencyName = "Marketplace4Travel", Email = email, Phone = phone,
            PasswordHash = BCrypt.Net.BCrypt.HashPassword(r.Password), Role = UserRole.Admin, AdminRole = r.Role, Status = AccountStatus.Active,
            ReferralCode = "ADM" + Crypto.RandomCode(7), City = "", Country = "India",
        };
        db.Users.Add(u);
        await db.SaveChangesAsync();
        return new TeamMemberDto(u.Id, u.FullName, u.Email, u.Phone, r.Role, AuditService.RoleName(r.Role), u.Status, u.CreatedAt, false);
    }

    [HttpPut("team/{id:int}")]
    public async Task<IActionResult> UpdateMember(int id, TeamUpdate r, [FromServices] RoleAccessService access)
    {
        var u = await db.Users.FirstOrDefaultAsync(x => x.Id == id && x.Role == UserRole.Admin) ?? throw new AppException("Not found", 404);
        if (id == User.UserId() && (r.Role != AdminRole.SuperAdmin || r.Status != AccountStatus.Active)) throw new AppException("You can't lower your own role or disable yourself.");
        var superAdmins = await db.Users.CountAsync(x => x.Role == UserRole.Admin && x.Status == AccountStatus.Active && (x.AdminRole == null || x.AdminRole == AdminRole.SuperAdmin));
        var wasSuper = (u.AdminRole ?? AdminRole.SuperAdmin) == AdminRole.SuperAdmin && u.Status == AccountStatus.Active;
        if (wasSuper && superAdmins <= 1 && (r.Role != AdminRole.SuperAdmin || r.Status != AccountStatus.Active)) throw new AppException("Keep at least one active Super admin.");
        if ((u.AdminRole ?? AdminRole.SuperAdmin) != r.Role) await access.ClearAsync(true, 0, u.Id); // a new built-in role replaces a custom role
        u.AdminRole = r.Role; u.Status = r.Status; SessionCheck.Forget(HttpContext, u.Id);
        await db.SaveChangesAsync();
        return NoContent();
    }

    public record TeamPassword(string Password);

    /// <summary>Super admin sets a new password for a team member (e.g. a forgotten or mistyped temporary password).</summary>
    [HttpPost("team/{id:int}/password")]
    public async Task<IActionResult> SetMemberPassword(int id, TeamPassword r)
    {
        var u = await db.Users.FirstOrDefaultAsync(x => x.Id == id && x.Role == UserRole.Admin) ?? throw new AppException("Not found", 404);
        PasswordRules.Check(r.Password, u.Email, u.Phone);
        u.PasswordHash = BCrypt.Net.BCrypt.HashPassword(r.Password); SessionCheck.Forget(HttpContext, u.Id);
        await db.SaveChangesAsync();
        return NoContent();
    }

    // ---------------- Alert rules & retention ----------------

    public record AlertSettingsDto(List<AlertRuleDto> Rules, int RetentionDays);

    [HttpGet("alerts")]
    public async Task<AlertSettingsDto> Alerts([FromServices] AuditService audit)
    {
        await audit.EnsureRulesAsync();
        var rules = await db.AlertRules.AsNoTracking().ToListAsync();
        var order = AuditService.Catalog.Select(c => c.Key).ToList();
        var days = int.TryParse(await db.SiteSettings.Where(s => s.Key == "audit.retentionDays").Select(s => s.Value).FirstOrDefaultAsync(), out var d) ? d : 365;
        return new AlertSettingsDto(rules.OrderBy(r => order.IndexOf(r.EventKey)).Select(AuditService.ToDto).ToList(), days);
    }

    [HttpPut("alerts")]
    public async Task<AlertSettingsDto> SaveAlerts(AlertSettingsDto s, [FromServices] AuditService audit)
    {
        if (s.RetentionDays is < 30 or > 3650) throw new AppException("Keep the log between 30 and 3650 days.");
        var rules = await db.AlertRules.ToDictionaryAsync(r => r.Id);
        foreach (var r in s.Rules)
        {
            if (!rules.TryGetValue(r.Id, out var row)) continue;
            if (r.Threshold is < 0) throw new AppException($"{r.Title}: the amount can't be negative.");
            row.Enabled = r.Enabled; row.NotifyAdmins = r.NotifyAdmins; row.NotifyOwner = r.NotifyOwner; row.Email = r.Email; row.Sms = r.Sms;
            row.Threshold = r.ThresholdLabel == null ? null : r.Threshold;
        }
        var ret = await db.SiteSettings.FirstOrDefaultAsync(x => x.Key == "audit.retentionDays");
        if (ret == null) db.SiteSettings.Add(new SiteSetting { Key = "audit.retentionDays", Value = s.RetentionDays.ToString() }); else ret.Value = s.RetentionDays.ToString();
        await db.SaveChangesAsync();
        return await Alerts(audit);
    }
}

/// <summary>A portal sub-agent's own activity: their logins and orders (no internal details).</summary>
[ApiController]
[AllowAnonymous]
[Route("api/sites/{slug}/my/activity")]
public class SiteActivityController(AppDbContext db) : ControllerBase
{
    [HttpGet]
    public async Task<IActionResult> Mine(string slug)
    {
        var p = await db.Portals.AsNoTracking().FirstOrDefaultAsync(x => x.Slug == slug.ToLower()) ?? throw new AppException("Not found", 404);
        var auth = await HttpContext.AuthenticateAsync("Portal");
        if (!auth.Succeeded) throw new AppException("Please log in.", 401);
        var cid = int.Parse(auth.Principal!.FindFirst("pcid")!.Value);
        var rows = await db.AuditLogs.AsNoTracking().Where(a => a.PortalId == p.Id && (a.ActorPortalCustomerId == cid || a.PortalCustomerId == cid)
                && a.Category != AuditCategory.Settings && a.Category != AuditCategory.Money)
            .OrderByDescending(a => a.Id).Take(100).Select(a => new { a.At, a.Title, a.Category, a.Ip }).ToListAsync();
        return Ok(rows);
    }
}
