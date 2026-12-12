using Marketplace4Travel.Api.Domain;
using Marketplace4Travel.Api.Infrastructure;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace Marketplace4Travel.Api.Controllers;

/// <summary>Document scanner (OCR): passports and PAN cards, only for visa applications and booking travellers, charged per scan.</summary>
[ApiController]
[Authorize]
[Route("api/ocr")]
public class OcrController(OcrService ocr, VisaService visas) : ControllerBase
{
    [HttpGet("status")]
    public Task<OcrStatusDto> Status() => ocr.StatusAsync(User.UserId());

    [HttpPost("scan")]
    [RequestSizeLimit(UploadGuard.RequestLimit)]
    [RequestFormLimits(MultipartBodyLengthLimit = UploadGuard.RequestLimit)]
    public Task<OcrResultDto> Scan([FromForm] string docType, [FromForm] string context, [FromForm] int? applicationId, IFormFile file)
    {
        User.BlockWhenSwitched("scan documents");
        var me = User.UserId();
        return ocr.ScanAsync(me, docType, context, applicationId, file, id => visas.CanUploadAsync(id, me));
    }

    [HttpGet("usage")]
    public Task<List<OcrUsageRow>> Usage() => ocr.UsageAsync(User.UserId());

    public record OwnKeyRequest(string? Key);

    /// <summary>The agency's own Gemini key (checked with Google, stored encrypted): its scans then run on it and MP4 doesn't charge them.</summary>
    [HttpPut("own-key")]
    public async Task<IActionResult> SaveOwnKey(OwnKeyRequest r) { User.BlockWhenSwitched("change the scanner key"); await ocr.SaveOwnKeyAsync(User.UserId(), r.Key); return Ok(new { message = string.IsNullOrWhiteSpace(r.Key) ? "Own key removed." : "Key checked and saved." }); }
}

[ApiController]
[Authorize(Roles = nameof(UserRole.Admin))]
[Route("api/admin/ocr")]
public class AdminOcrController(OcrService ocr) : ControllerBase
{
    [HttpGet("settings")]
    public async Task<IActionResult> Settings() => Ok(new { settings = await ocr.GetSettingsAsync(), provider = ocr.Provider });

    [HttpPut("settings")]
    public Task<OcrSettingsDto> Save(OcrSettingsDto s) => ocr.SaveSettingsAsync(s);

    [HttpGet("usage")]
    public Task<List<OcrUsageRow>> Usage() => ocr.UsageAsync(null);
}
