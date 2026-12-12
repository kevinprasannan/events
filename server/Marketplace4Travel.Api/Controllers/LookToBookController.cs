using Marketplace4Travel.Api.Domain;
using Marketplace4Travel.Api.Infrastructure;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace Marketplace4Travel.Api.Controllers;

/// <summary>Admin: look-to-book limits per plan, who is searching how much, and clearing a count.</summary>
[ApiController]
[Authorize(Roles = nameof(UserRole.Admin))]
[Route("api/admin/look-to-book")]
public class LookToBookController(LookToBook l2b) : ControllerBase
{
    [HttpGet]
    public Task<LookReportDto> Report([FromQuery] int days) => l2b.AdminReportAsync(days);

    [HttpGet("settings")]
    public Task<LookSettingsDto> Settings() => l2b.GetSettingsAsync();

    [HttpPut("settings")]
    public Task<LookSettingsDto> Save(LookSettingsDto s) => l2b.SaveSettingsAsync(s);

    public record ResetRequest(LookActor Kind, string Key);

    /// <summary>Clears today's count for one agency / sub-agent / partner / visitor (unblocks it).</summary>
    [HttpPost("reset")]
    public async Task<IActionResult> Reset(ResetRequest r)
    {
        await l2b.ResetAsync(r.Kind, r.Key);
        return Ok(new { message = "Today's count cleared." });
    }
}
