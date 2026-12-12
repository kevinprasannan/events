using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

public record TwoStepResponse(bool OtpRequired, string Challenge, string SentTo, string? DevCode);
public record TwoStepLoginRequest(string Challenge, string Code);
public record AdminSecurityView(bool TwoFactor, bool ForcedByConfig, int AdminSessionHours, int IdleMinutes, bool CanChange);
public record AdminTwoFactorRequest(bool Enable, string Code);

/// <summary>
/// Admin login security (owner, 25 Nov 2026, from the VAPT check): two-step login for MP4 admins (password, then a one-time code by SMS and
/// email), shorter admin sessions (Jwt:AdminExpiryHours, default 2) and an idle logout in the browser (30 minutes). The two-step login is a
/// Super admin switch that can only be turned on after a code actually arrived, so a broken email / SMS setup can't lock admins out.
/// `Security:AdminTwoFactor` (true / false) in the env file forces it either way.
/// </summary>
public class AdminTwoFactor(AppDbContext db, IConfiguration config, IDataProtectionProvider protection)
{
    private const string Key = "security.admin2fa";
    public const int IdleMinutes = 30;
    private ITimeLimitedDataProtector P => protection.CreateProtector("admin-2fa-challenge").ToTimeLimitedDataProtector();

    public bool? Forced => config.GetValue<bool?>("Security:AdminTwoFactor");

    public async Task<bool> IsOnAsync() => Forced ?? await db.SiteSettings.AsNoTracking().AnyAsync(s => s.Key == Key && s.Value == "true");

    public async Task SetAsync(bool on)
    {
        var row = await db.SiteSettings.FirstOrDefaultAsync(s => s.Key == Key);
        if (row == null) db.SiteSettings.Add(row = new SiteSetting { Key = Key });
        row.Value = on ? "true" : "false";
        await db.SaveChangesAsync();
    }

    /// <summary>A short-lived ticket that says "this admin gave the right password" (10 minutes), exchanged with the code for a session.</summary>
    public string Challenge(int userId) => P.Protect($"{userId}", TimeSpan.FromMinutes(10));

    public int? UserOf(string challenge)
    {
        try { return int.TryParse(P.Unprotect(challenge ?? ""), out var id) ? id : null; }
        catch { return null; }
    }

    public static string Mask(User u)
    {
        var e = u.Email; var at = e.IndexOf('@');
        var em = at > 2 ? e[..2] + new string('•', at - 2) + e[at..] : e;
        var ph = u.Phone.Length > 4 ? new string('•', u.Phone.Length - 4) + u.Phone[^4..] : u.Phone;
        return string.IsNullOrEmpty(u.Phone) ? em : $"{ph} and {em}";
    }
}

[ApiController]
[Authorize(Roles = nameof(UserRole.Admin))]
[Route("api/admin/security")]
public class AdminSecurityController(AppDbContext db, AdminTwoFactor twoFactor, OtpService otp, AuditService audit, IConfiguration config) : ControllerBase
{
    private async Task<User> MeAsync() => await db.Users.FirstAsync(u => u.Id == User.UserId());
    private static bool Super(User u) => (u.AdminRole ?? AdminRole.SuperAdmin) == AdminRole.SuperAdmin;

    [HttpGet]
    public async Task<AdminSecurityView> Get()
    {
        var me = await MeAsync();
        return new AdminSecurityView(await twoFactor.IsOnAsync(), twoFactor.Forced != null, config.GetValue("Jwt:AdminExpiryHours", 2), AdminTwoFactor.IdleMinutes, Super(me) && twoFactor.Forced == null);
    }

    /// <summary>Sends a code to the Super admin, to prove codes arrive before the switch is changed.</summary>
    [HttpPost("2fa/code")]
    public async Task<IActionResult> SendCode()
    {
        var me = await MeAsync();
        if (!Super(me)) throw new AppException("Only a Super admin can change the login security.", 403);
        var code = await otp.IssueAsync(me, OtpPurpose.TwoFactor) ?? throw new AppException("Too many codes in the last 15 minutes. Please wait and try again.", 429);
        return Ok(new { message = $"Code sent to {AdminTwoFactor.Mask(me)}.", devCode = otp.ExposeInResponse ? code : null });
    }

    [HttpPost("2fa")]
    public async Task<AdminSecurityView> Set(AdminTwoFactorRequest r)
    {
        var me = await MeAsync();
        if (!Super(me)) throw new AppException("Only a Super admin can change the login security.", 403);
        if (twoFactor.Forced != null) throw new AppException("This is fixed in the server settings (Security:AdminTwoFactor).");
        if (!await otp.VerifyAsync(me, r.Code ?? "", OtpPurpose.TwoFactor)) throw new AppException("That code is wrong or has expired. Send a new one.");
        await twoFactor.SetAsync(r.Enable);
        await audit.LogAsync(AuditCategory.Security, r.Enable ? "security.admin2fa.on" : "security.admin2fa.off",
            r.Enable ? "Two-step login for admins switched on" : "Two-step login for admins switched off", me.Id, AuditSeverity.Critical, actorName: me.FullName, actorRole: "Admin", actorUserId: me.Id);
        return await Get();
    }
}
