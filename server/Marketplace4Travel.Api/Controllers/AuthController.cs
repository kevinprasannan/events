using System.Net.Mail;
using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Marketplace4Travel.Api.Infrastructure;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Controllers;

[ApiController]
[Route("api/auth")]
[EnableRateLimiting("auth")]
public class AuthController(AppDbContext db, TokenService tokens, OtpService otp, IConfiguration config, AuditService audit, JoinLinkService join, AdminTwoFactor twoFactor, OnboardingService onboarding, SignupEmailService signupMail, SignupInterestService interest) : ControllerBase
{
    [HttpPost("register")]
    public async Task<ActionResult<AuthResponse>> Register(RegisterRequest req)
    {
        var email = req.Email.Trim().ToLowerInvariant();
        var phone = NormalizePhone(req.Phone);

        if (string.IsNullOrWhiteSpace(req.FirstName) || string.IsNullOrWhiteSpace(req.AgencyName))
            throw new AppException("First name and agency name are required.");
        if (!MailAddress.TryCreate(email, out _)) throw new AppException("Enter a valid email address.");
        if (phone.Length < 8) throw new AppException("Enter a valid mobile number.");
        PasswordRules.Check(req.Password, email, phone);

        if (await db.Users.AnyAsync(u => u.Email == email)) throw new AppException("An account with this email already exists.");
        if (await db.Users.AnyAsync(u => u.Phone == phone)) throw new AppException("An account with this mobile number already exists.");

        int? referredBy = null;
        if (!string.IsNullOrWhiteSpace(req.ReferralCode))
        {
            var code = req.ReferralCode.Trim().ToUpperInvariant();
            referredBy = await db.Users.Where(u => u.ReferralCode == code).Select(u => (int?)u.Id).FirstOrDefaultAsync()
                         ?? throw new AppException("Referral code not found.");
        }

        // A seller's join link: checked before the account is made, so a dead link doesn't leave a half sign-up.
        (User Seller, JoinSettingsDto Settings)? joinSeller = null;
        if (PlatformRole.Handshakes && !string.IsNullOrWhiteSpace(req.JoinCode))
            joinSeller = await join.OpenSellerAsync(req.JoinCode) ?? throw new AppException("This join link is not active. Ask the agency for a new one, or sign up without it.");
        referredBy ??= joinSeller?.Seller.Id;
        // "How did you know about us?" (compulsory unless the admin says not; joined by a link / referral code = referred by an agency).
        var (heardFrom, heardText) = await onboarding.CheckSourceAsync(req.HeardFrom, req.HeardFromText, referredBy != null, config.GetValue("Onboarding:RequireSource", true));
        // What they want to do (30 Nov 2026): buy / sell / both required (admin switch), the rest optional.
        var wants = await interest.CheckAsync(req.Interest, referredBy != null, config.GetValue("Onboarding:RequireInterest", true));

        var marketCode = (req.MarketCode ?? "").Trim().ToUpperInvariant();
        var market = await db.Markets.FirstOrDefaultAsync(m => m.Code == marketCode && m.IsActive)
                     ?? await db.Markets.FirstOrDefaultAsync(m => m.Code == "IN")
                     ?? new Market { Code = "IN", Currency = "INR" };

        var autoApprove = config.GetValue("Registration:AutoApprove", true);
        var user = new User
        {
            Title = req.Title,
            FirstName = req.FirstName.Trim(),
            LastName = req.LastName?.Trim() ?? "",
            AgencyName = req.AgencyName.Trim(),
            Email = email,
            Phone = phone,
            PasswordHash = BCrypt.Net.BCrypt.HashPassword(req.Password),
            City = req.City?.Trim() ?? "",
            Country = string.IsNullOrWhiteSpace(req.Country) ? "India" : req.Country.Trim(),
            GstNumber = req.GstNumber?.Trim(),
            ReferralCode = await UniqueReferralCode(),
            ReferredById = referredBy,
            HeardFrom = heardFrom,
            // Joined through a seller's link or referral = an agency / reseller unless they said otherwise.
            BusinessType = req.BusinessType is { } bt && Enum.IsDefined(bt) ? bt : referredBy != null || !config.GetValue("Onboarding:RequireBusinessType", true) ? Domain.BusinessType.Agency : throw new AppException("Choose what kind of business you are: organiser, venue, promoter or agency."),
            HeardFromText = heardText,
            Plan = PlanTier.Basic,
            MarketCode = market.Code,
            TradeCurrencies = market.Currency,
            Status = autoApprove ? AccountStatus.Active : AccountStatus.Pending,
            // Sign-up email check (28 Nov 2026): no login until the link in the sign-up email is clicked.
            EmailUnconfirmed = await signupMail.VerifyOnAsync(),
        };
        db.Users.Add(user);
        await db.SaveChangesAsync();

        if (joinSeller != null) await join.ConnectAsync(user.Id, req.JoinCode!);
        await onboarding.AutoAssignAsync(user);
        await interest.RecordAsync(user, wants);
        await db.SaveChangesAsync();

        if (user.EmailUnconfirmed)
        {
            await signupMail.SendConfirmAsync(user);
            throw new AppException(user.Status == AccountStatus.Active
                ? $"Registration received. We've sent a link to {user.Email}: confirm your email and then log in. Check your spam folder if it isn't in your inbox."
                : $"Registration received. We've sent a link to {user.Email}: please confirm your email. Our team then checks your details and approves your account, and we'll email you when you can log in.", 202);
        }
        if (user.Status != AccountStatus.Active)
            throw new AppException("Registration received. Your account will be activated after verification by our team.", 202);

        return new AuthResponse(tokens.Create(user), UserDto.From(user));
    }

    [HttpPost("login")]
    public async Task<IActionResult> Login(LoginRequest req)
    {
        var timing = RequestTiming.Of(HttpContext); // Server-Timing steps (30 Nov 2026: "why login slow on server")
        var user = await FindByIdentifier(req.Identifier);
        timing?.Mark("find");
        if (user == null && await FindStaff(req.Identifier) is { } staff) { var sr = await StaffLogin(staff, req.Password); return sr.Result ?? Ok(sr.Value); }
        // Per-account lockout: after 10 wrong passwords in 15 minutes the account waits 15 minutes (OTP login still works).
        if (user != null)
        {
            var since = DateTime.UtcNow.AddMinutes(-15);
            if (await db.AuditLogs.CountAsync(a => a.Action == "auth.login_failed" && a.OwnerUserId == user.Id && a.At >= since) >= 10)
                throw new AppException("Too many wrong passwords. Please wait 15 minutes, or log in with an OTP.", 429);
            timing?.Mark("lockout");
        }
        var passwordOk = user != null && BCrypt.Net.BCrypt.Verify(req.Password, user.PasswordHash);
        timing?.Mark("password");
        if (user == null || !passwordOk)
        {
            await audit.LogAsync(AuditCategory.Security, "auth.login_failed", user == null ? $"Failed login for unknown account \"{AuditInterceptor.Cut(req.Identifier, 80)}\"" : $"Failed login: wrong password for {user.Email}",
                user?.Id, AuditSeverity.Warning, actorName: user?.FullName ?? "Visitor");
            throw new AppException("Invalid username or password.", 401);
        }
        EnsureActive(user);
        // Two-step login for MP4 admins (VAPT, 25 Nov 2026): the password is right, now a one-time code by SMS and email.
        if (user.Role == UserRole.Admin && await twoFactor.IsOnAsync())
        {
            var code = await otp.IssueAsync(user, OtpPurpose.TwoFactor) ?? throw new AppException("Too many codes in the last 15 minutes. Please wait and try again.", 429);
            await audit.LogAsync(AuditCategory.Security, "auth.2fa_sent", $"Password correct, login code sent ({user.Email})", user.Id, actorName: user.FullName, actorRole: "Admin", actorUserId: user.Id);
            return Ok(new TwoStepResponse(true, twoFactor.Challenge(user.Id), AdminTwoFactor.Mask(user), otp.ExposeInResponse ? code : null));
        }
        await audit.LogAsync(AuditCategory.Security, "auth.login", $"Logged in ({user.Email})", user.Id, actorName: user.FullName, actorRole: user.Role == UserRole.Admin ? "Admin" : "Agent", actorUserId: user.Id);
        timing?.Mark("audit");
        var answer = new AuthResponse(tokens.Create(user), UserDto.From(user));
        timing?.Mark("token");
        return Ok(answer);
    }

    /// <summary>Second step of an admin login: the ticket from the password step + the code.</summary>
    [HttpPost("login/2fa")]
    public async Task<ActionResult<AuthResponse>> LoginTwoStep(TwoStepLoginRequest req)
    {
        var id = twoFactor.UserOf(req.Challenge) ?? throw new AppException("The login has expired. Enter your password again.", 401);
        var user = await db.Users.FirstOrDefaultAsync(u => u.Id == id) ?? throw new AppException("The login has expired. Enter your password again.", 401);
        if (!await otp.VerifyAsync(user, req.Code ?? "", OtpPurpose.TwoFactor))
        {
            await audit.LogAsync(AuditCategory.Security, "auth.login_failed", $"Wrong login code for {user.Email}", user.Id, AuditSeverity.Warning, actorName: user.FullName);
            throw new AppException("That code is wrong or has expired.", 401);
        }
        EnsureActive(user);
        await audit.LogAsync(AuditCategory.Security, "auth.login", $"Logged in with password + code ({user.Email})", user.Id, actorName: user.FullName, actorRole: "Admin", actorUserId: user.Id);
        return new AuthResponse(tokens.Create(user), UserDto.From(user));
    }

    public record LogoutRequest(string? Reason);
    /// <summary>A session ended (28 Nov 2026, audit log "disconnected"): the Logout button or the 30-minute idle logout, with the IP, in the log.</summary>
    [Authorize]
    [HttpPost("logout")]
    public async Task<IActionResult> Logout(LogoutRequest? req)
    {
        var user = await db.Users.FindAsync(User.UserId());
        if (user == null) return NoContent();
        var idle = req?.Reason == "idle";
        var staffName = User.FindFirst(System.Security.Claims.ClaimTypes.Name)?.Value;
        await audit.LogAsync(AuditCategory.Security, "auth.logout", idle ? $"Logged out after 30 minutes idle ({user.Email})" : $"Logged out ({user.Email})", user.Id,
            actorName: User.StaffId() != null ? staffName : user.FullName, actorRole: user.Role == UserRole.Admin ? "Admin" : "Agent", actorUserId: user.Id);
        await db.SaveChangesAsync();
        return NoContent();
    }

    [HttpPost("otp/send")]
    public async Task<ActionResult<OtpSentResponse>> SendOtp(OtpSendRequest req)
    {
        var user = await FindByIdentifier(req.Identifier);
        // The same answer whether or not the account exists (and when the per-account limit is reached), so accounts can't be discovered this way.
        const string sent = "If an account exists, an OTP has been sent to its registered email (and WhatsApp).";
        if (user == null) return new OtpSentResponse(sent, Mask(req.Identifier), null);

        var code = await otp.IssueAsync(user, req.Purpose);
        if (code == null)
        {
            await audit.LogAsync(AuditCategory.Security, "auth.otp_limited", $"OTP not sent: too many requests for {user.Email}", user.Id, AuditSeverity.Warning, actorName: "Visitor");
            return new OtpSentResponse(sent, Mask(req.Identifier), null);
        }
        await audit.LogAsync(AuditCategory.Security, "auth.otp_sent", $"OTP sent for {(req.Purpose == OtpPurpose.Login ? "login" : "password reset")} ({user.Email})", user.Id, actorName: user.FullName);
        return new OtpSentResponse(sent, Mask(req.Identifier), otp.ExposeInResponse ? code : null);
    }

    [HttpPost("otp/login")]
    public async Task<ActionResult<AuthResponse>> OtpLogin(OtpLoginRequest req)
    {
        var user = await FindByIdentifier(req.Identifier);
        // With two-step login on, an OTP alone is one factor: admins log in with the password + the code.
        if (user?.Role == UserRole.Admin && await twoFactor.IsOnAsync()) throw new AppException("Admins log in with the password, then the code sent to them.", 403);
        if (user == null || !await otp.VerifyAsync(user, req.Code, OtpPurpose.Login))
        {
            if (user != null) await audit.LogAsync(AuditCategory.Security, "auth.login_failed", $"Failed OTP login for {user.Email}", user.Id, AuditSeverity.Warning, actorName: user.FullName);
            throw new AppException("Invalid or expired OTP.", 401);
        }
        if (user.EmailUnconfirmed) { user.EmailUnconfirmed = false; await db.SaveChangesAsync(); } // the code went to that email
        EnsureActive(user);
        await audit.LogAsync(AuditCategory.Security, "auth.login", $"Logged in with OTP ({user.Email})", user.Id, actorName: user.FullName, actorRole: user.Role == UserRole.Admin ? "Admin" : "Agent", actorUserId: user.Id);
        return new AuthResponse(tokens.Create(user), UserDto.From(user));
    }

    [HttpPost("password/reset")]
    public async Task<IActionResult> ResetPassword(ResetPasswordRequest req)
    {
        var user = await FindByIdentifier(req.Identifier);
        // The new password is checked first (8 Dec 2026): a refused password used to use up the code, so the next try said "Invalid or expired OTP".
        if (user != null) PasswordRules.Check(req.NewPassword, user.Email, user.Phone);
        if (user == null || !await otp.VerifyAsync(user, req.Code, OtpPurpose.ResetPassword))
            throw new AppException("Invalid or expired OTP.");
        user.PasswordHash = BCrypt.Net.BCrypt.HashPassword(req.NewPassword); SessionCheck.Forget(HttpContext, user.Id);
        user.EmailUnconfirmed = false; // the code went to that email
        await db.SaveChangesAsync();
        return Ok(new { message = "Password reset successfully. Please log in." });
    }

    [AllowAnonymous]
    [DisableRateLimiting]
    [HttpGet("/api/markets")]
    public async Task<ActionResult<List<MarketDto>>> Markets() =>
        (await db.Markets.Where(m => m.IsActive).OrderBy(m => m.Name).ToListAsync()).Select(m => new MarketDto(m.Code, m.Name, m.Currency)).ToList();

    [Authorize]
    [DisableRateLimiting]
    [HttpGet("me")]
    public async Task<ActionResult<UserDto>> Me()
    {
        var user = await db.Users.FindAsync(User.UserId()) ?? throw new AppException("Not found", 404);
        return UserDto.From(user) with { ActingAdmin = User.FindFirst("imp_by_name")?.Value, Staff = StaffClaims.Session(User) };
    }

    // ---- Agency staff logins (productivity report, 22 Nov 2026) ----
    private async Task<StaffMember?> FindStaff(string identifier)
    {
        var id = (identifier ?? "").Trim().ToLowerInvariant();
        if (id.Length == 0) return null;
        if (id.Contains('@')) return await db.StaffMembers.Include(s => s.Agency).FirstOrDefaultAsync(s => s.Email == id);
        var phones = PhoneVariants(id);
        return phones.Count == 0 ? null : await db.StaffMembers.Include(s => s.Agency).Where(s => s.Phone != null && phones.Contains(s.Phone)).OrderBy(s => s.Phone == phones[0] ? 0 : 1).FirstOrDefaultAsync();
    }

    private async Task<ActionResult<AuthResponse>> StaffLogin(StaffMember staff, string password)
    {
        var since = DateTime.UtcNow.AddMinutes(-15);
        if (await db.AuditLogs.CountAsync(a => a.Action == "auth.login_failed" && a.ActorStaffId == staff.Id && a.At >= since) >= 10)
            throw new AppException("Too many wrong passwords. Please wait 15 minutes.", 429);
        if (!BCrypt.Net.BCrypt.Verify(password ?? "", staff.PasswordHash))
        {
            db.AuditLogs.Add(new AuditLog { Category = AuditCategory.Security, Action = "auth.login_failed", Severity = AuditSeverity.Warning, Title = $"Failed staff login: wrong password for {staff.Email}",
                OwnerUserId = staff.AgencyId, ActorRole = "Staff", ActorName = staff.Name, ActorUserId = staff.AgencyId, ActorStaffId = staff.Id,
                Ip = HttpContext.Connection.RemoteIpAddress?.ToString() });
            using (AuditScope.Suppress()) await db.SaveChangesAsync();
            throw new AppException("Invalid username or password.", 401);
        }
        if (!staff.Active) throw new AppException("Your staff login is switched off. Ask your agency.", 403);
        EnsureActive(staff.Agency);
        if (staff.Agency.Role != UserRole.Agent) throw new AppException("Invalid username or password.", 401);
        staff.LastLoginAt = DateTime.UtcNow;
        db.AuditLogs.Add(new AuditLog { Category = AuditCategory.Security, Action = "auth.login", Title = $"Staff logged in: {staff.Name} ({staff.Email})",
            OwnerUserId = staff.AgencyId, ActorRole = "Staff", ActorName = $"{staff.Name} ({staff.Agency.AgencyName})", ActorUserId = staff.AgencyId, ActorStaffId = staff.Id,
            Ip = HttpContext.Connection.RemoteIpAddress?.ToString(), UserAgent = AuditInterceptor.Cut(HttpContext.Request.Headers.UserAgent.ToString(), 200) });
        using (AuditScope.Suppress()) await db.SaveChangesAsync();
        return new AuthResponse(tokens.Create(staff.Agency, staff: staff), UserDto.From(staff.Agency) with { Staff = new StaffSessionDto(staff.Id, staff.Name, staff.Role) });
    }

    private async Task<User?> FindByIdentifier(string identifier)
    {
        var id = (identifier ?? "").Trim().ToLowerInvariant();
        if (id.Length == 0) return null;
        if (id.Contains('@')) return await db.Users.FirstOrDefaultAsync(u => u.Email == id);
        var phones = PhoneVariants(id);
        return phones.Count == 0 ? null : await db.Users.Where(u => u.Phone != null && phones.Contains(u.Phone)).OrderBy(u => u.Phone == phones[0] ? 0 : 1).FirstOrDefaultAsync();
    }

    private static void EnsureActive(User user)
    {
        if (user.EmailUnconfirmed && user.Role == UserRole.Agent)
            throw new AppException($"Please confirm your email first: we sent a link to {user.Email} when you signed up. Use \"Send the link again\" if you can't find it.", 403);
        if (user.Status == AccountStatus.Pending) throw new AppException("Your account is awaiting approval. We'll email you as soon as it is approved.", 403);
        if (user.Status == AccountStatus.Suspended) throw new AppException("Your account is suspended. Please contact support.", 403);
    }


    /// <summary>Keeps digits only and drops the Indian +91 prefix, so "+91 98765 43210" matches "9876543210".</summary>
    public static string NormalizePhone(string? phone)
    {
        var digits = new string((phone ?? "").Where(char.IsDigit).ToArray());
        if (digits.Length == 12 && digits.StartsWith("91")) digits = digits[2..];
        if (digits.Length == 11 && digits.StartsWith('0')) digits = digits[1..];
        return digits;
    }

    /// <summary>
    /// Ways a login mobile may be stored (24 Nov 2026: phone boxes now add the country code, e.g. "+971 50 123 4567" is kept as
    /// "971501234567"): the typed number, and with / without the UAE or US code and a leading 0, so "050 123 4567" still logs in.
    /// </summary>
    public static List<string> PhoneVariants(string? typed)
    {
        var d = NormalizePhone(typed);
        if (d.Length < 7) return [];
        var set = new HashSet<string> { d };
        var local = d.TrimStart('0');
        foreach (var code in new[] { "971", "1" })
            if (local.StartsWith(code) && local.Length - code.Length >= 7) { var rest = local[code.Length..]; set.Add(rest); set.Add("0" + rest); }
        set.Add(local); set.Add("0" + local);
        if (local.Length == 9) set.Add("971" + local);
        if (local.Length == 10) set.Add("1" + local);
        return [.. set];
    }

    private static string Mask(string value)
    {
        value = value.Trim();
        if (value.Contains('@'))
        {
            var at = value.IndexOf('@');
            return value[..Math.Min(2, at)] + "****" + value[at..];
        }
        return value.Length <= 4 ? "****" : new string('*', value.Length - 4) + value[^4..];
    }

    private async Task<string> UniqueReferralCode()
    {
        while (true)
        {
            var code = "M4T" + Crypto.RandomCode(6);
            if (!await db.Users.AnyAsync(u => u.ReferralCode == code)) return code;
        }
    }
}
