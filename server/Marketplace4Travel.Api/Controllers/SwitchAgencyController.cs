using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Marketplace4Travel.Api.Infrastructure;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Controllers;

/// <summary>
/// "Switch to agency": a Super admin opens the app as any agency (to test each plan, help an agent, check what they see).
/// The agency token names the admin, so every action is in the audit log as "Admin (as Agency)".
/// </summary>
[ApiController]
[Authorize(Roles = nameof(UserRole.Admin))]
[Route("api/admin/switch")]
public class SwitchAgencyController(AppDbContext db, TokenService tokens, AuditService audit) : ControllerBase
{
    private async Task<User> SuperAdmin()
    {
        var me = await db.Users.FirstAsync(u => u.Id == User.UserId());
        if ((me.AdminRole ?? AdminRole.SuperAdmin) != AdminRole.SuperAdmin) throw new AppException("Only Super admins can switch to an agency.", 403);
        return me;
    }

    public record AgencyOption(int Id, string AgencyName, string ContactName, PlanTier Plan, string PlanName, string City, AccountStatus Status);

    [HttpGet("agencies")]
    public async Task<List<AgencyOption>> Agencies([FromQuery] string? q)
    {
        await SuperAdmin();
        var query = db.Users.AsNoTracking().Where(u => u.Role == UserRole.Agent);
        if (!string.IsNullOrWhiteSpace(q)) { var t = q.Trim().ToLower(); query = query.Where(u => u.AgencyName.ToLower().Contains(t) || u.Email.ToLower().Contains(t)); }
        var list = await query.OrderBy(u => u.Plan).ThenBy(u => u.AgencyName).Take(200).ToListAsync();
        return list.Select(u => new AgencyOption(u.Id, u.AgencyName, u.FullName, u.Plan, PlanRules.Name(u.Plan), u.City, u.Status)).ToList();
    }

    [HttpPost("{userId:int}")]
    public async Task<AuthResponse> Switch(int userId)
    {
        var me = await SuperAdmin();
        var agent = await db.Users.FirstOrDefaultAsync(u => u.Id == userId && u.Role == UserRole.Agent) ?? throw new AppException("Agency not found.", 404);
        await audit.LogAsync(AuditCategory.Security, "admin.switch", $"{me.FullName} switched to {agent.AgencyName} ({PlanRules.Name(agent.Plan)})", agent.Id,
            AuditSeverity.Warning, actorName: me.FullName, actorRole: "Admin", actorUserId: me.Id);
        return new AuthResponse(tokens.Create(agent, me), UserDto.From(agent) with { ActingAdmin = me.FullName });
    }
}
