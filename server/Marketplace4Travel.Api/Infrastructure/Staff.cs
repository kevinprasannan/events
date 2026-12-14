using System.Security.Claims;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>
/// Agency staff logins (owner, 22 Nov 2026: "user productivity report needed every level"; chose agency staff with their own login).
/// A staff member logs in with their own email / mobile and password and works as the agency (the token is the agency's, plus the
/// staff member), so every screen works as before, and the audit log names the staff member: that is what the productivity report counts.
/// Roles: Manager (everything except the owner's password, API keys, own gateway and plan purchase; manages staff),
/// Staff (day-to-day work, no account / plan / staff / key settings), Read-only (sees and searches, changes nothing).
/// </summary>
public class StaffMember
{
    public int Id { get; set; }
    public int AgencyId { get; set; }
    public User Agency { get; set; } = null!;
    public string Name { get; set; } = "";
    public string Email { get; set; } = "";
    public string Phone { get; set; } = "";
    public string PasswordHash { get; set; } = "";
    public StaffRole Role { get; set; } = StaffRole.Staff;
    public bool Active { get; set; } = true;
    public string? Note { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime? LastLoginAt { get; set; }
    public DateTime? LastSeenAt { get; set; }
    /// <summary>The staff member's own time zone (null = the agency's).</summary>
    public string? TimeZone { get; set; }
}

public enum StaffRole { Manager = 1, Staff = 2, ReadOnly = 3 }

public record StaffDto(int Id, string Name, string Email, string Phone, StaffRole Role, bool Active, string? Note, DateTime CreatedAt, DateTime? LastLoginAt, DateTime? LastSeenAt, string? TimeZone = null);
public record StaffSessionDto(int Id, string Name, StaffRole Role);
public record StaffListDto(List<StaffDto> Staff, int Max, bool Enabled, StaffSessionDto? Me);
public record StaffUpsert(string Name, string Email, string Phone, StaffRole Role, bool Active, string? Note, string? Password, string? TimeZone = null);
public record StaffPassword(string Password);
public record StaffSettingsDto(bool Enabled, Dictionary<string, int> MaxByPlan);

public static class StaffClaims
{
    public static int? StaffId(this ClaimsPrincipal u) => int.TryParse(u.FindFirstValue("staff_id"), out var id) ? id : null;
    public static StaffRole? StaffRoleOf(this ClaimsPrincipal u) => Enum.TryParse<StaffRole>(u.FindFirstValue("staff_role"), out var r) ? r : null;
    public static string? StaffName(this ClaimsPrincipal u) => u.FindFirstValue("staff_name");
    /// <summary>Fingerprint of a staff login: a password, role or active change ends their sessions.</summary>
    public static string Stamp(StaffMember s) => Crypto.Sha256($"{s.PasswordHash}|{s.Role}|{s.Active}|{s.AgencyId}")[..16];
    public static StaffSessionDto? Session(ClaimsPrincipal u) => u.StaffId() is { } id ? new StaffSessionDto(id, u.StaffName() ?? "Staff", u.StaffRoleOf() ?? StaffRole.Staff) : null;
}

public class StaffService(AppDbContext db)
{
    public static readonly Dictionary<PlanTier, int> DefaultMax = new()
    {
        [PlanTier.Basic] = 2, [PlanTier.BasicPlus] = 3, [PlanTier.Premium] = 5, [PlanTier.PremiumPlus] = 10, [PlanTier.PremiumPlusApi] = 25,
    };

    public async Task<StaffSettingsDto> SettingsAsync()
    {
        var s = await db.SiteSettings.AsNoTracking().Where(x => x.Key.StartsWith("staff.")).ToDictionaryAsync(x => x.Key, x => x.Value);
        var max = DefaultMax.ToDictionary(k => k.Key.ToString(), k => s.TryGetValue($"staff.max.{k.Key}", out var v) && int.TryParse(v, out var n) ? n : k.Value);
        return new StaffSettingsDto(!s.TryGetValue("staff.enabled", out var on) || on != "false", max);
    }

    public async Task SaveSettingsAsync(StaffSettingsDto dto)
    {
        var values = new Dictionary<string, string> { ["staff.enabled"] = dto.Enabled ? "true" : "false" };
        foreach (var (plan, n) in dto.MaxByPlan)
            if (Enum.TryParse<PlanTier>(plan, out var p)) values[$"staff.max.{p}"] = Math.Clamp(n, 0, 500).ToString();
        var rows = await db.SiteSettings.Where(x => values.Keys.Contains(x.Key)).ToListAsync();
        foreach (var (k, v) in values)
        {
            var row = rows.FirstOrDefault(r => r.Key == k);
            if (row == null) db.SiteSettings.Add(new SiteSetting { Key = k, Value = v }); else row.Value = v;
        }
        await db.SaveChangesAsync();
    }

    public async Task<int> MaxForAsync(User agency)
    {
        var s = await SettingsAsync();
        return s.MaxByPlan.TryGetValue(agency.Plan.ToString(), out var n) ? n : 0;
    }

    public static StaffDto ToDto(StaffMember s) => new(s.Id, s.Name, s.Email, s.Phone, s.Role, s.Active, s.Note, s.CreatedAt, s.LastLoginAt, s.LastSeenAt, s.TimeZone);

    /// <summary>Emails and mobiles are login names: unique across agencies, admins and staff.</summary>
    public async Task EnsureFreeAsync(string email, string phone, int? exceptStaffId)
    {
        if (await db.Users.AnyAsync(u => u.Email == email)) throw new AppException("This email already belongs to an account. Use another email for the staff login.");
        if (phone.Length > 0 && await db.Users.AnyAsync(u => u.Phone == phone)) throw new AppException("This mobile number already belongs to an account. Use another number.");
        if (await db.StaffMembers.AnyAsync(s => s.Email == email && s.Id != exceptStaffId)) throw new AppException("Another staff login already uses this email.");
        if (phone.Length > 0 && await db.StaffMembers.AnyAsync(s => s.Phone == phone && s.Id != exceptStaffId)) throw new AppException("Another staff login already uses this mobile number.");
    }
}

[ApiController]
[Authorize(Roles = nameof(UserRole.Agent))]
[Route("api/staff")]
public class StaffController(AppDbContext db, StaffService staff, IMemoryCache cache) : ControllerBase
{
    /// <summary>The agency owner, or a Manager, may manage staff.</summary>
    private void EnsureManager()
    {
        if (User.IsSwitched()) return; // a Super admin switched into the agency
        var role = User.StaffRoleOf();
        if (role != null && role != StaffRole.Manager) throw new AppException("Only the agency owner or a Manager can manage staff logins.", 403);
    }

    [HttpGet]
    public async Task<StaffListDto> List()
    {
        var agencyId = User.UserId();
        var me = StaffClaims.Session(User);
        var q = db.StaffMembers.AsNoTracking().Where(s => s.AgencyId == agencyId);
        if (me != null && me.Role != StaffRole.Manager) q = q.Where(s => s.Id == me.Id); // staff see only themselves
        var list = await q.OrderBy(s => !s.Active).ThenBy(s => s.Name).ToListAsync();
        var agency = await db.Users.AsNoTracking().FirstAsync(u => u.Id == agencyId);
        var settings = await staff.SettingsAsync();
        return new StaffListDto(list.Select(StaffService.ToDto).ToList(), await staff.MaxForAsync(agency), settings.Enabled, me);
    }

    [HttpPost]
    public async Task<StaffDto> Create(StaffUpsert req)
    {
        EnsureManager();
        var agencyId = User.UserId();
        var agency = await db.Users.FirstAsync(u => u.Id == agencyId);
        var settings = await staff.SettingsAsync();
        if (!settings.Enabled) throw new AppException($"Staff logins are switched off by {Brand.Name}.", 403);
        var max = await staff.MaxForAsync(agency);
        var active = await db.StaffMembers.CountAsync(s => s.AgencyId == agencyId && s.Active);
        if (req.Active && active >= max) throw new AppException(max == 0 ? $"Your plan ({PlanRules.Name(agency.Plan)}) has no staff logins. Upgrade to add staff." : $"Your plan ({PlanRules.Name(agency.Plan)}) allows {max} active staff logins. Switch one off or upgrade.");
        var (name, email, phone) = Clean(req);
        if (string.IsNullOrWhiteSpace(req.Password)) throw new AppException("Give the staff member a password of at least 8 characters.");
        PasswordRules.Check(req.Password, email, phone);
        await staff.EnsureFreeAsync(email, phone, null);
        if (req.Role == StaffRole.Manager && User.StaffId() != null && User.StaffRoleOf() != StaffRole.Manager) throw new AppException("Only the owner or a Manager can add a Manager.", 403);
        var s = new StaffMember { AgencyId = agencyId, Name = name, Email = email, Phone = phone, Role = req.Role, Active = req.Active, Note = Cut(req.Note, 200), PasswordHash = BCrypt.Net.BCrypt.HashPassword(req.Password), TimeZone = AgencyTime.Valid(req.TimeZone) ? req.TimeZone : null };
        db.StaffMembers.Add(s);
        await db.SaveChangesAsync();
        return StaffService.ToDto(s);
    }

    [HttpPut("{id:int}")]
    public async Task<StaffDto> Update(int id, StaffUpsert req)
    {
        EnsureManager();
        var agencyId = User.UserId();
        var s = await db.StaffMembers.FirstOrDefaultAsync(x => x.Id == id && x.AgencyId == agencyId) ?? throw new AppException("Staff login not found.", 404);
        if (User.StaffId() == id && (!req.Active || req.Role != s.Role)) throw new AppException("You can't change your own role or switch off your own login. Ask the owner.");
        if (req.Active && !s.Active)
        {
            var agency = await db.Users.FirstAsync(u => u.Id == agencyId);
            var max = await staff.MaxForAsync(agency);
            if (await db.StaffMembers.CountAsync(x => x.AgencyId == agencyId && x.Active) >= max) throw new AppException($"Your plan allows {max} active staff logins. Switch one off or upgrade.");
        }
        var (name, email, phone) = Clean(req);
        await staff.EnsureFreeAsync(email, phone, id);
        if (req.Role != s.Role) await HttpContext.RequestServices.GetRequiredService<RoleAccessService>().ClearAsync(false, agencyId, s.Id); // a new built-in role replaces a custom role
        s.Name = name; s.Email = email; s.Phone = phone; s.Role = req.Role; s.Active = req.Active; s.Note = Cut(req.Note, 200);
        s.TimeZone = AgencyTime.Valid(req.TimeZone) ? req.TimeZone : null;
        if (!string.IsNullOrWhiteSpace(req.Password))
        {
            PasswordRules.Check(req.Password, s.Email, s.Phone);
            s.PasswordHash = BCrypt.Net.BCrypt.HashPassword(req.Password);
        }
        await db.SaveChangesAsync();
        cache.Remove($"staff:{s.Id}");
        return StaffService.ToDto(s);
    }

    /// <summary>A staff member changes their own password.</summary>
    [HttpPut("me/password")]
    public async Task<IActionResult> MyPassword(StaffPassword req)
    {
        var id = User.StaffId() ?? throw new AppException("Only staff logins use this.", 400);
        var s = await db.StaffMembers.FirstAsync(x => x.Id == id);
        PasswordRules.Check(req.Password, s.Email, s.Phone);
        s.PasswordHash = BCrypt.Net.BCrypt.HashPassword(req.Password);
        await db.SaveChangesAsync();
        cache.Remove($"staff:{s.Id}");
        return Ok(new { message = "Password changed. Please log in again." });
    }

    private static (string Name, string Email, string Phone) Clean(StaffUpsert r)
    {
        var name = (r.Name ?? "").Trim();
        var email = (r.Email ?? "").Trim().ToLowerInvariant();
        if (name.Length < 2) throw new AppException("Enter the staff member's name.");
        if (!System.Net.Mail.MailAddress.TryCreate(email, out _)) throw new AppException("Enter a valid email address for the staff login.");
        return (Cut(name, 80)!, Cut(email, 200)!, Controllers.AuthController.NormalizePhone(r.Phone));
    }
    private static string? Cut(string? s, int n) => s == null ? null : s.Length <= n ? s : s[..n];
}

[ApiController]
[Authorize(Roles = nameof(UserRole.Admin))]
[Route("api/admin/staff")]
public class AdminStaffController(StaffService staff, AppDbContext db) : ControllerBase
{
    [HttpGet("settings")] public Task<StaffSettingsDto> Settings() => staff.SettingsAsync();
    [HttpPut("settings")] public async Task<StaffSettingsDto> Save(StaffSettingsDto dto) { await staff.SaveSettingsAsync(dto); return await staff.SettingsAsync(); }

    /// <summary>Every agency's staff logins (support: who works for whom).</summary>
    [HttpGet]
    public async Task<object> All([FromQuery] int? agency) =>
        await db.StaffMembers.AsNoTracking().Where(s => agency == null || s.AgencyId == agency).OrderBy(s => s.Agency.AgencyName).ThenBy(s => s.Name)
            .Select(s => new { s.Id, s.AgencyId, Agency = s.Agency.AgencyName, s.Name, s.Email, s.Phone, s.Role, s.Active, s.LastLoginAt, s.LastSeenAt }).Take(1000).ToListAsync();
}

/// <summary>
/// What a staff login may change. Reading is always allowed (and searching / quoting, which are POSTs). Manager: everything except the
/// owner's password, API keys, own payment gateway and buying plans. Staff: also not the account, staff, partner API keys or portal settings.
/// Read-only: nothing. A Super admin switched into the agency is not a staff login.
/// </summary>
public class StaffGate(RequestDelegate next)
{
    private static readonly string[] OwnerOnly = ["/api/access/agency", "/api/account/password", "/api/account/api-key", "/api/account/payments", "/api/subscriptions", "/api/account/plan-requests", "/api/account/email"];
    public static readonly string[] ManagerOnlyPaths = ["/api/account", "/api/staff", "/api/my-api-partners", "/api/my-api", "/api/my-portal"];
    private static readonly string[] AlwaysOk = ["/api/auth", "/api/notifications", "/api/staff/me", "/api/ui", "/api/account/timezone", "/api/tours"];

    public async Task InvokeAsync(HttpContext ctx)
    {
        var role = ctx.User.StaffRoleOf();
        var path = ctx.Request.Path;
        if (role != null && path.StartsWithSegments("/api") && !HttpMethods.IsGet(ctx.Request.Method) && !HttpMethods.IsHead(ctx.Request.Method)
            && !AlwaysOk.Any(a => path.StartsWithSegments(a)))
        {
            var p = path.Value ?? "";
            var lookOnly = p.Contains("/search", StringComparison.OrdinalIgnoreCase) || p.Contains("/quote", StringComparison.OrdinalIgnoreCase)
                           || p.EndsWith("/options", StringComparison.OrdinalIgnoreCase) || p.Contains("/recheck", StringComparison.OrdinalIgnoreCase);
            string? why = null;
            var custom = ctx.Items.ContainsKey(RoleAccessGate.Handled); // a custom role decided this call (RoleAccessGate)
            if (OwnerOnly.Any(a => path.StartsWithSegments(a))) why = "Only the agency owner can change this.";
            else if (custom) { }
            else if (role == StaffRole.ReadOnly && !lookOnly) why = "Your staff login is read-only.";
            else if (role == StaffRole.Staff && ManagerOnlyPaths.Any(a => path.StartsWithSegments(a))) why = "Only the agency owner or a Manager can change this.";
            if (why != null)
            {
                ctx.Response.StatusCode = 403;
                await ctx.Response.WriteAsJsonAsync(new { message = why });
                return;
            }
        }
        await next(ctx);
    }
}

/// <summary>Test servers: staff logins for the test agencies (password Demo@1234), so the staff screens and the productivity report can be tried.</summary>
public static class StaffSampleData
{
    public const string Marker = "demo.staff";
    public static readonly (string Agency, string Name, string Email, string Phone, StaffRole Role)[] People =
    [
        ("networkapi@eventgaruda.com", "Asha Menon", "asha@eventgaruda.com", "9100000001", StaffRole.Manager),
        ("networkapi@eventgaruda.com", "Ravi Kumar", "ravi@eventgaruda.com", "9100000002", StaffRole.Staff),
        ("networkapi@eventgaruda.com", "Neha Shah", "neha@eventgaruda.com", "9100000003", StaffRole.ReadOnly),
        ("skyline@eventgaruda.com", "Karan Mehta", "karan@eventgaruda.com", "9100000004", StaffRole.Staff),
    ];

    public static Task<bool> AlreadyAsync(AppDbContext db) => db.SiteSettings.AnyAsync(s => s.Key == Marker);

    public static async Task RunAsync(AppDbContext db)
    {
        var hash = BCrypt.Net.BCrypt.HashPassword("Demo@1234");
        foreach (var p in People)
        {
            var agency = await db.Users.FirstOrDefaultAsync(u => u.Email == p.Agency);
            if (agency == null || await db.StaffMembers.AnyAsync(s => s.Email == p.Email) || await db.Users.AnyAsync(u => u.Email == p.Email || u.Phone == p.Phone)) continue;
            db.StaffMembers.Add(new StaffMember { AgencyId = agency.Id, Name = p.Name, Email = p.Email, Phone = p.Phone, Role = p.Role, PasswordHash = hash, Note = "Sample staff login" });
        }
        db.SiteSettings.Add(new SiteSetting { Key = Marker, Value = DateTime.UtcNow.ToString("O") });
        using (AuditScope.Suppress()) await db.SaveChangesAsync();
    }
}
