using Marketplace4Travel.Api.Domain;
using Marketplace4Travel.Api.Infrastructure;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace Marketplace4Travel.Api.Controllers;

/// <summary>Visa application tracker: documents per applicant, status steps, timeline, the e-visa file, and the visa desk.</summary>
[ApiController]
[Authorize]
[Route("api")]
public class VisaController(VisaService visas) : ControllerBase
{
    private bool IsAdmin => User.IsInRole(nameof(UserRole.Admin));

    [HttpGet("bookings/{id:int}/visa")]
    public Task<VisaTrackerDto> Tracker(int id) => visas.TrackerAsync(id, User.UserId(), IsAdmin);

    [HttpGet("visa/desk")]
    public Task<List<VisaDeskRow>> Desk() => visas.DeskAsync(User.UserId(), false);

    [HttpPost("visa/applications/{id:int}/documents")]
    [RequestSizeLimit(UploadGuard.RequestLimit), RequestFormLimits(MultipartBodyLengthLimit = UploadGuard.RequestLimit)]
    public async Task<IActionResult> Upload(int id, [FromForm] string docName, [FromForm] string? part, IFormFile file) { await visas.UploadAsync(id, User.UserId(), IsAdmin, docName, part, file); return Ok(new { message = "Uploaded." }); }

    [HttpGet("visa/documents/{id:int}/file")]
    public async Task<IActionResult> DocumentFile(int id, bool download = false) { var (p, t, n) = await visas.DocumentFileAsync(id, User.UserId(), IsAdmin, download); return download ? PhysicalFile(p, t, n) : PhysicalFile(p, t); }

    [HttpPost("visa/documents/{id:int}/review")]
    public async Task<IActionResult> Review(int id, VisaReviewRequest r) { await visas.ReviewAsync(id, User.UserId(), IsAdmin, r); return Ok(new { message = "Saved." }); }

    [HttpPost("visa/applications/{id:int}/status")]
    public async Task<IActionResult> Status(int id, VisaStatusRequest r) { await visas.StatusAsync(id, User.UserId(), IsAdmin, r); return Ok(new { message = "Updated." }); }

    public record PortalRefRequest(string? PortalRef);

    [HttpPost("visa/applications/{id:int}/portal-ref")]
    public async Task<IActionResult> PortalRef(int id, PortalRefRequest r) { await visas.PortalRefAsync(id, User.UserId(), IsAdmin, r.PortalRef); return Ok(new { message = "Saved." }); }

    [HttpPost("visa/applications/{id:int}/visa-file")]
    [RequestSizeLimit(UploadGuard.RequestLimit), RequestFormLimits(MultipartBodyLengthLimit = UploadGuard.RequestLimit)]
    public async Task<IActionResult> VisaUpload(int id, IFormFile file) { await visas.UploadVisaAsync(id, User.UserId(), IsAdmin, file); return Ok(new { message = "Visa attached." }); }

    [HttpGet("visa/applications/{id:int}/visa-file")]
    public async Task<IActionResult> VisaFile(int id, bool download = false) { var (p, t, n) = await visas.VisaFileAsync(id, User.UserId(), IsAdmin, download); return download ? PhysicalFile(p, t, n) : PhysicalFile(p, t); }

    [HttpPost("visa/applications/{id:int}/stage")]
    public async Task<IActionResult> Stage(int id, VisaStageRequest r) { await visas.StageAsync(id, User.UserId(), IsAdmin, r); return Ok(new { message = "Updated." }); }

    [HttpPost("visa/applications/{id:int}/passport")]
    public async Task<IActionResult> Passport(int id, VisaPassportRequest r) { await visas.PassportAsync(id, User.UserId(), IsAdmin, r); return Ok(new { message = "Saved." }); }

    /// <summary>Every view, download, upload, review and status change on this applicant (IP for MP4 admin only).</summary>
    [HttpGet("visa/applications/{id:int}/activity")]
    public Task<List<VisaActivityDto>> Activity(int id) => visas.ActivityAsync(id, User.UserId(), IsAdmin);

    // ---------- Travellers' documents on any booking ----------

    [HttpGet("bookings/{id:int}/traveller-docs")]
    public Task<TravellerDocsDto> TravellerDocs(int id, [FromServices] TravellerDocService docs) => docs.ListAsync(id, User.UserId(), IsAdmin);

    [HttpPost("bookings/{id:int}/traveller-docs")]
    [RequestSizeLimit(UploadGuard.RequestLimit), RequestFormLimits(MultipartBodyLengthLimit = UploadGuard.RequestLimit)]
    public async Task<IActionResult> UploadTravellerDoc(int id, [FromForm] int travellerIndex, [FromForm] string docType, [FromForm] string? part, IFormFile file, [FromServices] TravellerDocService docs, [FromForm] bool masked = false)
    { await docs.UploadAsync(id, User.UserId(), IsAdmin, travellerIndex, docType, part, file, masked); return Ok(new { message = "Uploaded." }); }

    [HttpGet("traveller-docs/{id:int}/file")]
    public async Task<IActionResult> TravellerDocFile(int id, [FromServices] TravellerDocService docs, bool download = false) { var (p, t, n) = await docs.FileAsync(id, User.UserId(), IsAdmin, download); return download ? PhysicalFile(p, t, n) : PhysicalFile(p, t); }

    [HttpDelete("traveller-docs/{id:int}")]
    public async Task<IActionResult> DeleteTravellerDoc(int id, [FromServices] TravellerDocService docs) { await docs.DeleteAsync(id, User.UserId()); return NoContent(); }

    [Authorize(Roles = nameof(UserRole.Admin))]
    [HttpGet("admin/visa/applications")]
    public Task<List<VisaDeskRow>> AdminList() => visas.DeskAsync(User.UserId(), true);
}
