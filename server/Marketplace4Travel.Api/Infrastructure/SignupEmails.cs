using System.Security.Cryptography;
using System.Text;
using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

public record VerifyEmailRequest(string Token);
public record ResendVerifyRequest(string Identifier);
public record SetPasswordRequest(string Token, string NewPassword);
public record SetPasswordInfo(string FirstName, string AgencyName, string Email);
public record SignupSettingsDto(bool VerifyEmail, bool VerifyForcedByConfig, bool AutoApprove);
public record SignupSettingsSave(bool VerifyEmail);

/// <summary>
/// Sign-up emails (owner, 28 Nov 2026: "when register need to send mail then only I will login ... when they approved some notification"; chose
/// both a "registration received" email with a confirm link, and on approval a login link + "set or reset your password"):
/// (1) a new agency gets "Confirm your email" with a link (7 days); it can't log in until it has clicked it (an OTP to that email, or a password
/// reset with the emailed code, also proves the address). Old accounts are never asked (`User.EmailUnconfirmed` false).
/// (2) when MP4 approves it (or at once with auto-approve, after the email is confirmed) "Your account is approved": the login (email / mobile),
/// a Log in button and a one-time "Set or reset your password" link (7 days, dead once the password changes).
/// Admin switch (SiteSettings `signup.verifyEmail`, on); `Registration:VerifyEmail` in the env file forces it either way (tests: false).
/// </summary>
public class SignupEmailService(AppDbContext db, IDataProtectionProvider protection, NotificationService notify, IConfiguration config)
{
    public const string Key = "signup.verifyEmail";
    private static readonly TimeSpan Valid = TimeSpan.FromDays(7);
    private ITimeLimitedDataProtector Verify => protection.CreateProtector("signup-verify-email").ToTimeLimitedDataProtector();
    private ITimeLimitedDataProtector SetPw => protection.CreateProtector("signup-set-password").ToTimeLimitedDataProtector();
    private string BaseUrl => (config["App:BaseUrl"] ?? "").TrimEnd('/');

    public bool? Forced => config.GetValue<bool?>("Registration:VerifyEmail");
    public bool AutoApprove => config.GetValue("Registration:AutoApprove", true);
    public async Task<bool> VerifyOnAsync() => Forced ?? !await db.SiteSettings.AsNoTracking().AnyAsync(s => s.Key == Key && s.Value == "false");

    public async Task SetVerifyAsync(bool on)
    {
        var row = await db.SiteSettings.FirstOrDefaultAsync(s => s.Key == Key);
        if (row == null) db.SiteSettings.Add(row = new SiteSetting { Key = Key });
        row.Value = on ? "true" : "false";
        await db.SaveChangesAsync();
    }

    // ---- tokens ----
    public string VerifyToken(User u) => Verify.Protect($"{u.Id}|{u.Email}", Valid);
    public string SetPasswordToken(User u) => SetPw.Protect($"{u.Id}|{Stamp(u)}", Valid);
    /// <summary>Changes whenever the password changes, so a set-password link works once.</summary>
    private static string Stamp(User u) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(u.PasswordHash ?? "")))[..16];

    public async Task<User?> FromVerifyTokenAsync(string token)
    {
        string raw; try { raw = Verify.Unprotect(token ?? ""); } catch { return null; }
        var parts = raw.Split('|', 2);
        if (parts.Length != 2 || !int.TryParse(parts[0], out var id)) return null;
        var u = await db.Users.FirstOrDefaultAsync(x => x.Id == id);
        return u != null && u.Email == parts[1] ? u : null; // the email changed since = an old link
    }

    public async Task<User?> FromSetPasswordTokenAsync(string token)
    {
        string raw; try { raw = SetPw.Unprotect(token ?? ""); } catch { return null; }
        var parts = raw.Split('|', 2);
        if (parts.Length != 2 || !int.TryParse(parts[0], out var id)) return null;
        var u = await db.Users.FirstOrDefaultAsync(x => x.Id == id);
        return u != null && Stamp(u) == parts[1] ? u : null;
    }

    public string Abs(string path) => BaseUrl + path;

    // ---- emails ----
    /// <summary>"Registration received, confirm your email" (sign-up, and Resend). Returns the link (shown only in Development).</summary>
    public async Task<string> SendConfirmAsync(User u)
    {
        var path = "/verify-email/" + VerifyToken(u);
        var next = u.Status == AccountStatus.Active
            ? "Once it is confirmed you can log in straight away."
            : "Once it is confirmed, our team checks your details and approves your account. We'll email you as soon as it is approved.";
        await notify.NotifyAsync(u.Id, "account.verify", "Confirm your email to finish signing up",
            $"Thank you for registering {u.AgencyName} on Marketplace4Travel. Please confirm that this is your email address with the button below. {next} The link works for 7 days.",
            path, whatsapp: false,
            facts: [new("Agency", u.AgencyName), new("Email", u.Email), new("Mobile", u.Phone)]);
        await db.SaveChangesAsync();
        return Abs(path);
    }

    /// <summary>"Your account is approved": how to log in, a Log in button and a one-time "set or reset your password" link.</summary>
    public async Task<string> SendApprovedAsync(User u, string? note = null)
    {
        var setPw = Abs("/set-password/" + SetPasswordToken(u));
        await notify.NotifyAsync(u.Id, "account.approved", "Your Marketplace4Travel account is approved",
            $"Good news: {u.AgencyName} is approved on Marketplace4Travel and you can log in now with the email or mobile number below and the password you chose when you signed up.{(note != null ? " " + note : "")}\n\nForgot it, or want a new one? Set or reset your password here (the link works once, for 7 days): {setPw}",
            "/login?u=" + Uri.EscapeDataString(u.Email),
            facts: [new("Agency", u.AgencyName), new("Log in with", u.Email), new("Or your mobile", u.Phone), new("Plan", PlanRules.Name(u.Plan))]);
        return setPw;
    }
}

[ApiController]
[Route("api/auth")]
[EnableRateLimiting("auth")]
public class SignupEmailController(AppDbContext db, SignupEmailService svc, AuditService audit, OtpService otp) : ControllerBase
{
    /// <summary>The link in the sign-up email.</summary>
    [HttpPost("verify-email")]
    public async Task<IActionResult> VerifyEmail(VerifyEmailRequest req)
    {
        var u = await svc.FromVerifyTokenAsync(req.Token)
                ?? throw new AppException("This link has expired or is not valid. Log in with your email to get a new one.", 400);
        var first = u.EmailUnconfirmed;
        if (first)
        {
            u.EmailUnconfirmed = false;
            await db.SaveChangesAsync();
            await audit.LogAsync(AuditCategory.Security, "auth.email_confirmed", $"Email confirmed ({u.Email})", u.Id, actorName: u.FullName, actorRole: "Agent", actorUserId: u.Id);
            // Auto-approve: the account is already active, so this is the moment it is ready.
            if (u.Status == AccountStatus.Active && u.Role == UserRole.Agent) { await svc.SendApprovedAsync(u); await db.SaveChangesAsync(); }
        }
        var active = u.Status == AccountStatus.Active;
        return Ok(new
        {
            message = active ? "Your email is confirmed. You can log in now." : u.Status == AccountStatus.Suspended
                ? "Your email is confirmed. Your account is suspended; please contact support."
                : "Your email is confirmed. Our team will check your details and approve your account; we'll email you when it is approved.",
            status = u.Status.ToString(), email = u.Email, already = !first,
        });
    }

    /// <summary>Send the confirm link again (the same answer whether or not the account exists).</summary>
    [HttpPost("verify-email/resend")]
    public async Task<IActionResult> Resend(ResendVerifyRequest req)
    {
        var id = (req.Identifier ?? "").Trim().ToLowerInvariant();
        User? u = null;
        if (id.Contains('@')) u = await db.Users.FirstOrDefaultAsync(x => x.Email == id);
        else { var ph = Controllers.AuthController.NormalizePhone(id); if (ph.Length >= 8) u = await db.Users.FirstOrDefaultAsync(x => x.Phone == ph); }
        string? link = null;
        if (u is { EmailUnconfirmed: true }) link = await svc.SendConfirmAsync(u);
        return Ok(new { message = "If this account is waiting for its email to be confirmed, we've sent the link again. Check your inbox and spam folder.", devLink = otp.ExposeInResponse ? link : null });
    }

    /// <summary>Who the set-password link is for (the page shows it before asking for the new password).</summary>
    [HttpGet("set-password/{token}")]
    public async Task<SetPasswordInfo> SetPasswordInfo(string token)
    {
        var u = await svc.FromSetPasswordTokenAsync(token) ?? throw new AppException("This link has expired or was already used. Use \"Forgot password?\" on the login to get a code.", 400);
        return new SetPasswordInfo(u.FirstName, u.AgencyName, u.Email);
    }

    [HttpPost("set-password")]
    public async Task<IActionResult> SetPassword(SetPasswordRequest req)
    {
        var u = await svc.FromSetPasswordTokenAsync(req.Token) ?? throw new AppException("This link has expired or was already used. Use \"Forgot password?\" on the login to get a code.", 400);
        PasswordRules.Check(req.NewPassword, u.Email, u.Phone);
        u.PasswordHash = BCrypt.Net.BCrypt.HashPassword(req.NewPassword);
        u.EmailUnconfirmed = false; // the link came by email
        SessionCheck.Forget(HttpContext, u.Id);
        await db.SaveChangesAsync();
        await audit.LogAsync(AuditCategory.Security, "auth.password_set", $"Password set from the approval email ({u.Email})", u.Id, actorName: u.FullName, actorRole: "Agent", actorUserId: u.Id);
        return Ok(new { message = "Your password is set. Log in with it now.", email = u.Email });
    }
}

[ApiController]
[Authorize(Roles = nameof(UserRole.Admin))]
[Route("api/admin")]
public class SignupEmailAdminController(AppDbContext db, SignupEmailService svc, AuditService audit, OtpService otp) : ControllerBase
{
    [HttpGet("signup-settings")]
    public async Task<SignupSettingsDto> Get() => new(await svc.VerifyOnAsync(), svc.Forced != null, svc.AutoApprove);

    [HttpPut("signup-settings")]
    public async Task<SignupSettingsDto> Save(SignupSettingsSave req)
    {
        if (svc.Forced != null) throw new AppException("This is fixed in the server settings (Registration:VerifyEmail).");
        await svc.SetVerifyAsync(req.VerifyEmail);
        return await Get();
    }

    /// <summary>Email the agency again: the confirm link while its email isn't confirmed, else the approval email (login + set password).</summary>
    [HttpPost("users/{id:int}/signup-email")]
    public async Task<IActionResult> Send(int id)
    {
        var u = await db.Users.FirstOrDefaultAsync(x => x.Id == id && x.Role == UserRole.Agent) ?? throw new AppException("Not found", 404);
        string link, what;
        if (u.EmailUnconfirmed) { link = await svc.SendConfirmAsync(u); what = "the confirm-your-email link"; }
        else if (u.Status == AccountStatus.Active) { link = await svc.SendApprovedAsync(u); await db.SaveChangesAsync(); what = "the approval email (login + set password)"; }
        else throw new AppException("The account isn't approved yet. Approve it first; the approval email goes out by itself.");
        await audit.LogAsync(AuditCategory.Change, "signup.email_sent", $"Sent {what} to {u.AgencyName} ({u.Email})", u.Id, actorName: User.Identity?.Name, actorRole: "Admin", actorUserId: User.UserId());
        return Ok(new { message = $"Sent {what} to {u.Email}.", devLink = otp.ExposeInResponse ? link : null });
    }

    /// <summary>Admin confirms the email by hand (e.g. checked on a call).</summary>
    [HttpPost("users/{id:int}/confirm-email")]
    public async Task<IActionResult> Confirm(int id)
    {
        var u = await db.Users.FirstOrDefaultAsync(x => x.Id == id && x.Role == UserRole.Agent) ?? throw new AppException("Not found", 404);
        if (!u.EmailUnconfirmed) return Ok(new { message = "The email was already confirmed." });
        u.EmailUnconfirmed = false;
        await db.SaveChangesAsync();
        if (u.Status == AccountStatus.Active) { await svc.SendApprovedAsync(u); await db.SaveChangesAsync(); }
        await audit.LogAsync(AuditCategory.Security, "signup.email_confirmed_by_admin", $"Email of {u.AgencyName} ({u.Email}) marked confirmed by an admin", u.Id, AuditSeverity.Warning, actorName: User.Identity?.Name, actorRole: "Admin", actorUserId: User.UserId());
        return Ok(new { message = $"{u.Email} marked as confirmed." });
    }
}
