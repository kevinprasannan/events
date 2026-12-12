using Marketplace4Travel.Api.Data;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>
/// "Last login" line after every login (owner, 30 Nov 2026: "in any login small text" → your last login, like a bank): the login before this
/// one (time, IP, city / country from the Access &amp; IP security look-ups) and the failed attempts since then. Read from the audit log
/// (auth.login / auth.login_failed); a staff login sees its own logins, the owner its own. Nothing stored.
/// </summary>
public record LastLoginDto(DateTime? At, string? Ip, string? City, string? Country, int FailedSince, bool FirstLogin);

[ApiController]
[Route("api/account/last-login")]
[Authorize]
public class LastLoginController(AppDbContext db) : ControllerBase
{
    [HttpGet]
    public async Task<LastLoginDto> Get()
    {
        var me = User.UserId();
        var staff = User.StaffId();
        var logins = db.AuditLogs.AsNoTracking().Where(a => a.Action == "auth.login" && a.OwnerUserId == me && a.ActorStaffId == staff);
        // The newest login is this session's; the one before it is "your last login".
        var two = await logins.OrderByDescending(a => a.Id).Select(a => new { a.Id, a.At, a.Ip }).Take(2).ToListAsync();
        if (two.Count < 2) return new LastLoginDto(null, null, null, null, 0, true);
        var prev = two[1];
        var failed = await db.AuditLogs.AsNoTracking().CountAsync(a => a.Action == "auth.login_failed" && a.OwnerUserId == me && a.ActorStaffId == staff && a.Id > prev.Id && a.Id < two[0].Id);
        var place = prev.Ip == null ? null : await db.IpInfos.AsNoTracking().Where(i => i.Ip == prev.Ip).Select(i => new { i.City, i.Country }).FirstOrDefaultAsync();
        return new LastLoginDto(DateTime.SpecifyKind(prev.At, DateTimeKind.Utc), prev.Ip, place?.City, place?.Country, failed, false);
    }
}
