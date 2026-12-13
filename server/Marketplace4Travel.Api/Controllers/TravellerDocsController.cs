using Marketplace4Travel.Api.Domain;
using Marketplace4Travel.Api.Infrastructure;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace Marketplace4Travel.Api.Controllers;

/// <summary>Guests' documents on a booking (passport / ID front and back, private files, chain parties only). These lived in the
/// visa controller and went with it in phase 2 (12 Dec 2026); put back on 13 Dec 2026 for event bookings.</summary>
[ApiController]
[Authorize]
[Route("api")]
public class TravellerDocsController(TravellerDocService docs) : ControllerBase
{
    private bool IsAdmin => User.IsInRole(nameof(UserRole.Admin));

    [HttpGet("bookings/{id:int}/traveller-docs")]
    public Task<TravellerDocsDto> List(int id) => docs.ListAsync(id, User.UserId(), IsAdmin);

    [HttpPost("bookings/{id:int}/traveller-docs")]
    [RequestSizeLimit(UploadGuard.RequestLimit), RequestFormLimits(MultipartBodyLengthLimit = UploadGuard.RequestLimit)]
    public async Task<IActionResult> Upload(int id, [FromForm] int travellerIndex, [FromForm] string docType, [FromForm] string? part, IFormFile file, [FromForm] bool masked = false)
    { await docs.UploadAsync(id, User.UserId(), IsAdmin, travellerIndex, docType, part, file, masked); return Ok(new { message = "Uploaded." }); }

    [HttpGet("traveller-docs/{id:int}/file")]
    public async Task<IActionResult> File(int id, bool download = false) { var (p, t, n) = await docs.FileAsync(id, User.UserId(), IsAdmin, download); return download ? PhysicalFile(p, t, n) : PhysicalFile(p, t); }

    [HttpDelete("traveller-docs/{id:int}")]
    public async Task<IActionResult> Delete(int id) { await docs.DeleteAsync(id, User.UserId()); return NoContent(); }
}
