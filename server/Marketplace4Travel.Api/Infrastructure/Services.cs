using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.IdentityModel.JsonWebTokens;
using Microsoft.IdentityModel.Tokens;

namespace Marketplace4Travel.Api.Infrastructure;

public class JwtOptions
{
    public string Issuer { get; set; } = "marketplace4travel";
    public string Audience { get; set; } = "marketplace4travel";
    public string Key { get; set; } = "";
    public int ExpiryHours { get; set; } = 12;
    /// <summary>MP4 admin sessions are shorter (VAPT, 25 Nov 2026); 0 = same as everyone.</summary>
    public int AdminExpiryHours { get; set; } = 2;
}

public class OtpOptions
{
    public int Length { get; set; } = 6;
    public int ExpiryMinutes { get; set; } = 10;
    public int MaxAttempts { get; set; } = 5;
    /// <summary>Development only: return the OTP in the API response so it can be tested without SMS or email.</summary>
    public bool ExposeInResponse { get; set; }
    /// <summary>Development only: a code that is always accepted. Leave empty in production.</summary>
    public string? MasterCode { get; set; }
}

public class TokenService(Microsoft.Extensions.Options.IOptions<JwtOptions> options)
{
    private readonly JwtOptions _opt = options.Value;

    public string Create(User user, User? actingAdmin = null, StaffMember? staff = null)
    {
        var claims = new List<Claim>
        {
            new(ClaimTypes.NameIdentifier, user.Id.ToString()),
            new(ClaimTypes.Email, staff?.Email ?? user.Email),
            new(ClaimTypes.Name, actingAdmin != null ? $"{actingAdmin.FullName} (as {user.AgencyName})" : staff != null ? $"{staff.Name} ({user.AgencyName})" : user.FullName),
            new(ClaimTypes.Role, user.Role.ToString()),
        };
        // Agency staff login: works as the agency, named in the audit log (productivity report).
        if (staff != null) { claims.Add(new("staff_id", staff.Id.ToString())); claims.Add(new("staff_name", staff.Name)); claims.Add(new("staff_role", staff.Role.ToString())); claims.Add(new("staff_sv", StaffClaims.Stamp(staff))); }
        // Fingerprint of the password and role: a password change/reset or a role change ends every older session.
        claims.Add(new("sv", SecurityStamp(user)));
        // "Switch to agency": a Super admin acting as an agency. Kept in the token so the audit log names the admin.
        if (actingAdmin != null) { claims.Add(new("imp_by", actingAdmin.Id.ToString())); claims.Add(new("imp_by_name", actingAdmin.FullName)); claims.Add(new("imp_sv", SecurityStamp(actingAdmin))); }
        var key = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(_opt.Key));
        var descriptor = new SecurityTokenDescriptor
        {
            Issuer = _opt.Issuer,
            Audience = _opt.Audience,
            Subject = new ClaimsIdentity(claims),
            Expires = DateTime.UtcNow.AddHours(actingAdmin != null ? Math.Min(1, _opt.ExpiryHours) : user.Role == UserRole.Admin && _opt.AdminExpiryHours > 0 ? Math.Min(_opt.AdminExpiryHours, _opt.ExpiryHours) : _opt.ExpiryHours), // switch-to-agency: 1 hour; admins: shorter
            SigningCredentials = new SigningCredentials(key, SecurityAlgorithms.HmacSha256)
        };
        return new JsonWebTokenHandler().CreateToken(descriptor);
    }

    public static string SecurityStamp(User u) => Crypto.Sha256($"{u.PasswordHash}|{u.Role}|{u.AdminRole}")[..16];
}

/// <summary>
/// Checks every signed-in request against the account as it is now (cached 30 seconds): the account must still exist and be active,
/// and the password/role fingerprint in the token must match. So suspending an account, changing or resetting a password,
/// or changing a role ends existing sessions within 30 seconds instead of when the 12-hour token expires.
/// </summary>
public static class SessionCheck
{
    private sealed record Snap(AccountStatus Status, string Role, string Stamp, AdminRole? AdminRole, DateTime? SignedOutAt = null);
    /// <summary>Super admin ended all sessions of an account (Access &amp; IP security): tokens issued before this moment stop working.</summary>
    public const string SignOutKey = "signout.";

    public static void Forget(Microsoft.Extensions.Caching.Memory.IMemoryCache cache, int userId) => cache.Remove($"sess:{userId}");
    /// <summary>Call when an account's status, password or role changes, so its sessions are re-checked at once.</summary>
    public static void Forget(Microsoft.AspNetCore.Http.HttpContext ctx, int userId) =>
        Forget(ctx.RequestServices.GetRequiredService<Microsoft.Extensions.Caching.Memory.IMemoryCache>(), userId);

    public static async Task<string?> ProblemAsync(ClaimsPrincipal p, AppDbContext db, Microsoft.Extensions.Caching.Memory.IMemoryCache cache)
    {
        if (!int.TryParse(p.FindFirstValue(ClaimTypes.NameIdentifier), out var id)) return "Invalid session.";
        var me = await LoadAsync(id, db, cache);
        if (me == null || me.Status != AccountStatus.Active) return "Your account is not active.";
        if (p.FindFirstValue(ClaimTypes.Role) != me.Role) return "Your access has changed. Please log in again.";
        if (p.FindFirstValue("sv") != me.Stamp) return "Your password or access changed. Please log in again.";
        if (me.SignedOutAt is { } so && long.TryParse(p.FindFirstValue("iat"), out var iat) && DateTimeOffset.FromUnixTimeSeconds(iat).UtcDateTime < so)
            return "Your session was ended for security. Please log in again.";
        if (int.TryParse(p.FindFirstValue("imp_by"), out var adminId))
        {
            var admin = await LoadAsync(adminId, db, cache);
            if (admin == null || admin.Status != AccountStatus.Active || admin.Role != nameof(UserRole.Admin) || (admin.AdminRole ?? Domain.AdminRole.SuperAdmin) != Domain.AdminRole.SuperAdmin
                || p.FindFirstValue("imp_sv") != admin.Stamp) return "Switch-to-agency session ended. Please log in again.";
        }
        if (int.TryParse(p.FindFirstValue("staff_id"), out var staffId))
        {
            var s = await cache.GetOrCreateAsync($"staff:{staffId}", async e =>
            {
                e.AbsoluteExpirationRelativeToNow = TimeSpan.FromSeconds(30);
                return await db.StaffMembers.AsNoTracking().FirstOrDefaultAsync(x => x.Id == staffId);
            });
            if (s == null || !s.Active || s.AgencyId != id || p.FindFirstValue("staff_sv") != StaffClaims.Stamp(s)) return "Your staff login changed or was switched off. Please log in again.";
            // Last seen, at most every 5 minutes (no audit row, no tracking).
            if (cache.TryGetValue($"staffseen:{staffId}", out _) == false)
            {
                cache.Set($"staffseen:{staffId}", true, TimeSpan.FromMinutes(5));
                await db.StaffMembers.Where(x => x.Id == staffId).ExecuteUpdateAsync(u => u.SetProperty(x => x.LastSeenAt, DateTime.UtcNow));
            }
        }
        return null;
    }

    private static async Task<Snap?> LoadAsync(int id, AppDbContext db, Microsoft.Extensions.Caching.Memory.IMemoryCache cache) =>
        await cache.GetOrCreateAsync($"sess:{id}", async e =>
        {
            e.AbsoluteExpirationRelativeToNow = TimeSpan.FromSeconds(30);
            var u = await db.Users.AsNoTracking().FirstOrDefaultAsync(x => x.Id == id);
            var so = await db.SiteSettings.AsNoTracking().Where(x => x.Key == SignOutKey + id).Select(x => x.Value).FirstOrDefaultAsync();
            return u == null ? null : new Snap(u.Status, u.Role.ToString(), TokenService.SecurityStamp(u), u.AdminRole,
                DateTime.TryParse(so, null, System.Globalization.DateTimeStyles.AdjustToUniversal | System.Globalization.DateTimeStyles.AssumeUniversal, out var d) ? d : null);
        });
}

/// <summary>Sends OTP codes. Replace with an SMS or email provider in production.</summary>
public interface IOtpSender
{
    Task SendAsync(User user, string code, OtpPurpose purpose);
}

/// <summary>Sends the OTP by SMS and email through the message queue.</summary>
public class QueuedOtpSender(MessageQueue queue, ILogger<QueuedOtpSender> logger, IHostEnvironment env, IConfiguration config) : IOtpSender
{
    public Task SendAsync(User user, string code, OtpPurpose purpose)
    {
        var what = purpose switch { OtpPurpose.Login => "login", OtpPurpose.TwoFactor => "login verification", _ => "password reset" };
        var text = $"{code} is your Marketplace4Travel {what} OTP. It is valid for 10 minutes. Do not share it with anyone.";
        // MP4's WhatsApp (NEXA OTP template) + email once switched on (owner, 25 Nov 2026: "WhatsApp & email mainly"); SMS only if admin keeps it.
        if (WaRules.OtpByWhatsApp)
        {
            queue.Enqueue(new OutgoingMessage("wa-otp", Phones.Normalise(user.Phone, user.MarketCode) ?? user.Phone, "", code, user.Id, Sensitive: true));
            if (WaRules.Platform!.OtpSms) queue.Enqueue(new OutgoingMessage("sms", user.Phone, "", text, user.Id, Sensitive: true));
        }
        else queue.Enqueue(new OutgoingMessage("sms", user.Phone, "", text, user.Id, Sensitive: true));
        var (plain, html) = EmailLayout.Otp(user.FirstName, code, what, (config["App:BaseUrl"] ?? "").TrimEnd('/'));
        queue.Enqueue(new OutgoingMessage("email", user.Email, $"{code} is your {what} code", plain, user.Id, Sensitive: true, Html: html));
        if (env.IsDevelopment()) logger.LogWarning("OTP for {Email} ({Purpose}): {Code}", user.Email, purpose, code);
        return Task.CompletedTask;
    }
}

public class OtpService(AppDbContext db, IOtpSender sender, Microsoft.Extensions.Options.IOptions<OtpOptions> options, IHostEnvironment env)
{
    private readonly OtpOptions _opt = options.Value;

    /// <summary>Codes per account per 15 minutes (stops SMS flooding and guessing with fresh codes).</summary>
    public const int MaxCodesPer15Min = 3;

    /// <summary>Issues and sends a code; null (nothing sent) when the account already had too many codes in the last 15 minutes.</summary>
    public async Task<string?> IssueAsync(User user, OtpPurpose purpose)
    {
        var recent = await db.OtpCodes.CountAsync(o => o.UserId == user.Id && o.ExpiresAt > DateTime.UtcNow.AddMinutes(_opt.ExpiryMinutes - 15));
        if (recent >= MaxCodesPer15Min) return null;
        // Invalidate earlier unused codes for the same purpose.
        var old = await db.OtpCodes.Where(o => o.UserId == user.Id && o.Purpose == purpose && !o.Used).ToListAsync();
        old.ForEach(o => o.Used = true);

        var code = RandomNumberGenerator.GetInt32(0, (int)Math.Pow(10, _opt.Length)).ToString().PadLeft(_opt.Length, '0');
        db.OtpCodes.Add(new OtpCode
        {
            UserId = user.Id,
            Purpose = purpose,
            CodeHash = Crypto.Sha256(code),
            ExpiresAt = DateTime.UtcNow.AddMinutes(_opt.ExpiryMinutes)
        });
        await db.SaveChangesAsync();
        await sender.SendAsync(user, code, purpose);
        return code;
    }

    public async Task<bool> VerifyAsync(User user, string code, OtpPurpose purpose)
    {
        code = code.Trim();
        var otp = await db.OtpCodes
            .Where(o => o.UserId == user.Id && o.Purpose == purpose && !o.Used)
            .OrderByDescending(o => o.Id)
            .FirstOrDefaultAsync();

        if (env.IsDevelopment() && !string.IsNullOrEmpty(_opt.MasterCode) && code == _opt.MasterCode) // dev shortcut: never outside Development
        {
            if (otp != null) { otp.Used = true; await db.SaveChangesAsync(); }
            return true;
        }

        if (otp == null || otp.ExpiresAt < DateTime.UtcNow || otp.Attempts >= _opt.MaxAttempts) return false;

        otp.Attempts++;
        var ok = CryptographicOperations.FixedTimeEquals(
            Encoding.UTF8.GetBytes(otp.CodeHash), Encoding.UTF8.GetBytes(Crypto.Sha256(code)));
        if (ok) otp.Used = true;
        await db.SaveChangesAsync();
        return ok;
    }

    public bool ExposeInResponse => env.IsDevelopment() && _opt.ExposeInResponse;
}

public static class Crypto
{
    public static string Sha256(string value) =>
        Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(value)));

    public static string RandomToken(int bytes = 24) =>
        Convert.ToBase64String(RandomNumberGenerator.GetBytes(bytes)).Replace("+", "").Replace("/", "").Replace("=", "");

    public static string RandomCode(int length)
    {
        const string chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
        return string.Create(length, chars, (span, c) =>
        {
            for (var i = 0; i < span.Length; i++) span[i] = c[RandomNumberGenerator.GetInt32(c.Length)];
        });
    }
}

public static class ClaimsExtensions
{
    public static int UserId(this ClaimsPrincipal user) =>
        int.Parse(user.FindFirstValue(ClaimTypes.NameIdentifier) ?? throw new UnauthorizedAccessException());

    /// <summary>A Super admin using "Switch to agency".</summary>
    public static bool IsSwitched(this ClaimsPrincipal user) => user.FindFirstValue("imp_by") != null;

    /// <summary>Things that would give a switched-in admin lasting access to the agency (login phone/email, API keys) are blocked.</summary>
    public static void BlockWhenSwitched(this ClaimsPrincipal user, string what)
    {
        if (user.IsSwitched()) throw new AppException($"You can't {what} while switched into an agency. The agency must do this itself.", 403);
    }
}

/// <summary>Thrown for business rule violations. Returned to the client as 400 with the message.</summary>
public class AppException(string message, int statusCode = 400) : Exception(message)
{
    public int StatusCode { get; } = statusCode;
}
