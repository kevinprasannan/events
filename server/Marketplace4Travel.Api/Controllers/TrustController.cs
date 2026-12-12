using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Marketplace4Travel.Api.Infrastructure;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Controllers;

/// <summary>A supplier's trust scorecard: company verification, promised service levels, scores, refunds due and ratings.</summary>
[ApiController]
[Authorize]
[Route("api/trust")]
public class TrustController(AppDbContext db, TrustService trust) : ControllerBase
{
    [HttpGet]
    public Task<TrustCardDto> Card() => trust.CardAsync(User.UserId());

    [HttpPut("profile")]
    public async Task<TrustCardDto> Profile(TrustProfileRequest r)
    {
        await trust.SaveProfileAsync(User.UserId(), r);
        return await trust.CardAsync(User.UserId());
    }

    [HttpPost("documents")]
    [RequestSizeLimit(UploadGuard.RequestLimit)]
    [RequestFormLimits(MultipartBodyLengthLimit = UploadGuard.RequestLimit)]
    public async Task<SupplierDocumentDto> Upload([FromForm] string docType, IFormFile file)
    {
        User.BlockWhenSwitched("upload company documents");
        return await trust.UploadAsync(User.UserId(), docType, file);
    }

    [HttpDelete("documents/{id:int}")]
    public async Task<IActionResult> Remove(int id)
    {
        var me = User.UserId();
        var d = await db.SupplierDocuments.FirstOrDefaultAsync(x => x.Id == id && x.UserId == me) ?? throw new AppException("Not found", 404);
        var t = await db.SupplierTrusts.AsNoTracking().FirstOrDefaultAsync(x => x.UserId == me);
        if (t?.Status == VerificationStatus.Pending) throw new AppException("Your documents are being checked. Wait for the result before changing them.");
        db.SupplierDocuments.Remove(d);
        await db.SaveChangesAsync();
        return Ok(new { message = "Removed." });
    }

    [HttpGet("documents/{id:int}/file")]
    public async Task<IActionResult> File(int id)
    {
        var me = User.UserId();
        var d = await db.SupplierDocuments.AsNoTracking().FirstOrDefaultAsync(x => x.Id == id && (x.UserId == me || User.IsInRole(nameof(UserRole.Admin))))
                ?? throw new AppException("Not found", 404);
        var (path, type, name) = trust.DocumentFile(d);
        return PhysicalFile(path, type, name);
    }

    /// <summary>Any agent: a supplier's latest reviews (reviewer names hidden) and their service level.</summary>
    [HttpGet("sellers/{id:int}/reviews")]
    public async Task<object> Reviews(int id)
    {
        var badges = (await trust.BadgesAsync([id]))[id];
        var list = await db.SupplierRatings.AsNoTracking().Where(r => r.SellerId == id).OrderByDescending(r => r.Id).Take(10)
            .Join(db.Bookings, r => r.BookingId, b => b.Id, (r, b) => new { r.Stars, r.Comment, Product = b.Inventory.Title, r.CreatedAt }).ToListAsync();
        return new { trust = badges, reviews = list };
    }

    [HttpPost("submit")]
    public async Task<TrustCardDto> Submit()
    {
        User.BlockWhenSwitched("send company documents for verification");
        await trust.SubmitAsync(User.UserId());
        return await trust.CardAsync(User.UserId());
    }
}

/// <summary>Admin: trust gate settings, verification queue, every supplier's scores and holds, refund disputes.</summary>
[ApiController]
[Authorize(Roles = nameof(UserRole.Admin))]
[Route("api/admin/trust")]
public class AdminTrustController(AppDbContext db, TrustService trust) : ControllerBase
{
    [HttpGet("settings")]
    public Task<TrustSettingsDto> Settings() => trust.GetSettingsAsync();

    [HttpPut("settings")]
    public Task<TrustSettingsDto> Save(TrustSettingsDto s) => trust.SaveSettingsAsync(s);

    [HttpGet("sellers")]
    public Task<List<AdminTrustRow>> Sellers([FromQuery] string? filter) => trust.AdminListAsync(filter);

    /// <summary>One supplier's scorecard as the supplier sees it, plus the documents to check.</summary>
    [HttpGet("sellers/{id:int}")]
    public Task<TrustCardDto> Seller(int id) => trust.CardAsync(id);

    [HttpPost("sellers/{id:int}/decide")]
    public async Task<TrustCardDto> Decide(int id, VerificationDecision d)
    {
        var admin = await db.Users.AsNoTracking().Where(u => u.Id == User.UserId()).Select(u => u.FirstName + " " + u.LastName).FirstOrDefaultAsync() ?? "Admin";
        await trust.DecideAsync(id, d, admin.Trim());
        return await trust.CardAsync(id);
    }

    [HttpGet("disputes")]
    public async Task<List<RefundDueDto>> Disputes()
    {
        var s = await trust.GetSettingsAsync();
        return await trust.RefundsAsync(b => b.RefundDisputedAt != null, null, s);
    }

    [HttpPost("recompute")]
    public async Task<IActionResult> Recompute()
    {
        var n = await trust.RecomputeAllAsync();
        var (r, e) = await trust.RunRequestsAsync();
        return Ok(new { sellers = n, reminded = r, expired = e });
    }
}
