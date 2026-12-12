using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Marketplace4Travel.Api.Infrastructure;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Controllers;

/// <summary>
/// Distribution API v1: the agency's own key ("X-Api-Key: m4t_...", Premium Plus API). The original read-only feed (GET inventory,
/// GET inventory/{id}) stays as it was; since 26 Nov 2026 the same booking calls as Partner API v2 (catalog, rates, quote, bookings, cancel)
/// work with this key on the agency's own listings with "API distribution" on, at its own net price, booked as its own API orders.
/// </summary>
[ApiController]
[AllowAnonymous]
[EnableRateLimiting("partner")]
[Route("api/v1/distribution")]
public class DistributionController(AppDbContext db, ChannelService channels, Microsoft.Extensions.Caching.Memory.IMemoryCache cache) : ApiSurfaceController(channels)
{
    [HttpGet("inventory")]
    public async Task<IActionResult> Inventory([FromHeader(Name = "X-Api-Key")] string? apiKey,
        [FromQuery] InventoryCategory? category, [FromQuery] DateTime? updatedSince)
    {
        var seller = await Authenticate(apiKey);
        var q = db.Inventories.Where(i => i.SellerId == seller.Id && i.ApiDistribution && i.Status == InventoryStatus.Active);
        if (category.HasValue) q = q.Where(i => i.Category == category);
        if (updatedSince.HasValue) q = q.Where(i => i.UpdatedAt >= updatedSince);
        var list = await q.OrderBy(i => i.Id).ToListAsync();
        return Ok(new
        {
            seller = seller.AgencyName,
            count = list.Count,
            items = list.Select(i => new
            {
                id = i.Id, category = i.Category, title = i.Title, description = i.Description,
                origin = i.Origin, destination = i.Destination, startDate = i.StartDate, endDate = i.EndDate,
                available = i.AvailableQuantity, unit = i.Unit, currency = i.Currency, price = i.TierPrice(CustomerTier.Open, i.NetPrice),
                attributes = WithoutPrivate(Json.ParseObject(i.AttributesJson)), images = Json.ParseList(i.ImagesJson),
                inclusions = i.Inclusions, exclusions = i.Exclusions, cancellationPolicy = i.CancellationPolicy,
                updatedAt = i.UpdatedAt
            })
        });
    }

    [HttpGet("inventory/{id:int}")]
    public async Task<IActionResult> One([FromHeader(Name = "X-Api-Key")] string? apiKey, int id)
    {
        var seller = await Authenticate(apiKey);
        var i = await db.Inventories.FirstOrDefaultAsync(x => x.Id == id && x.SellerId == seller.Id && x.ApiDistribution)
                ?? throw new AppException("Not found", 404);
        return Ok(new { id = i.Id, available = i.AvailableQuantity, price = i.TierPrice(CustomerTier.Open, i.NetPrice), currency = i.Currency, status = i.Status });
    }

    protected override async Task<(ChannelContext Ctx, string Supplier)> AuthAsync(string? key)
    {
        var u = await Authenticate(key);
        HttpContext.SetAuditActor(new AuditActor("API key", $"{u.AgencyName} (own API key)"));
        return (new ChannelContext(u.Id, ChannelKind.Api, null, null, null, OwnKey: true), u.AgencyName);
    }

    /// <summary>Removes seller-only fields (such as the airline PNR) before sending to outside portals.</summary>
    private static System.Text.Json.Nodes.JsonNode? WithoutPrivate(System.Text.Json.Nodes.JsonNode? node)
    {
        if (node is System.Text.Json.Nodes.JsonObject o) foreach (var k in MarketService.PrivateAttributes) o.Remove(k);
        return node;
    }

    private async Task<User> Authenticate(string? apiKey)
    {
        if (string.IsNullOrWhiteSpace(apiKey)) throw new AppException("Missing X-Api-Key header.", 401);
        var hash = Crypto.Sha256(apiKey.Trim());
        var user = await db.Users.FirstOrDefaultAsync(u => u.ApiKeyHash == hash);
        if (user == null || user.Status != AccountStatus.Active) throw new AppException("Invalid API key.", 401);
        if (!PlanRules.CanUseApi(user.Plan)) throw new AppException($"API access needs the {PlanRules.Name(PlanTier.PremiumPlusApi)} plan.", 403);
        ApiKeyLimits.Remember(cache, apiKey, "a" + user.Id);
        return user;
    }
}

[ApiController]
[Authorize]
[Route("api/uploads")]
public class UploadsController(IWebHostEnvironment env, IConfiguration config, UploadGuard guard) : ControllerBase
{
    private static readonly Dictionary<string, string> Allowed = new(StringComparer.OrdinalIgnoreCase)
    {
        ["image/jpeg"] = ".jpg", ["image/png"] = ".png", ["image/webp"] = ".webp", ["image/gif"] = ".gif",
        ["application/pdf"] = ".pdf"
    };

    /// <summary>Public pictures (listings, CMS, logo, ads, websites). Size from Admin → File uploads; PDFs checked, photos cleaned (UploadGuard).</summary>
    [HttpPost]
    [RequestSizeLimit(UploadGuard.RequestLimit)]
    [RequestFormLimits(MultipartBodyLengthLimit = UploadGuard.RequestLimit)]
    public async Task<IActionResult> Upload(IFormFile file)
    {
        var ext = file != null && Allowed.TryGetValue(file.ContentType ?? "", out var e) ? e : ".pdf";
        var u = await guard.CheckAsync(file, UploadAreas.Pictures, Allowed, "Only JPG, PNG, WEBP, GIF images or PDF files are allowed.", "No file uploaded.",
            ext == ".pdf" ? "The file is not a valid PDF." : "The file is not a valid image.");

        // Kept outside wwwroot so rebuilding the web app never deletes uploaded files.
        var month = DateTime.UtcNow.ToString("yyyyMM");
        var dir = Path.Combine(UploadsRoot(env, config), month);
        Directory.CreateDirectory(dir);
        var name = Guid.NewGuid().ToString("N") + u.Ext;
        await System.IO.File.WriteAllBytesAsync(Path.Combine(dir, name), u.Bytes);
        await guard.AcceptedAsync(u, $"{month}/{name}");
        return Ok(new { url = $"/uploads/{month}/{name}" });
    }

    public static string UploadsRoot(IWebHostEnvironment env, IConfiguration config) =>
        Path.GetFullPath(config["Uploads:Path"] ?? Path.Combine(env.ContentRootPath, "uploads"));

    public static bool LooksLikePdf(ReadOnlySpan<byte> h) =>
        h.Length >= 4 && h[0] == 0x25 && h[1] == 0x50 && h[2] == 0x44 && h[3] == 0x46; // %PDF

    public static bool LooksLikeImage(ReadOnlySpan<byte> h) =>
        (h.Length >= 3 && h[0] == 0xFF && h[1] == 0xD8 && h[2] == 0xFF) ||                       // JPEG
        (h.Length >= 4 && h[0] == 0x89 && h[1] == 0x50 && h[2] == 0x4E && h[3] == 0x47) ||        // PNG
        (h.Length >= 4 && h[0] == 0x47 && h[1] == 0x49 && h[2] == 0x46) ||                        // GIF
        (h.Length >= 12 && h[0] == 0x52 && h[1] == 0x49 && h[8] == 0x57 && h[9] == 0x45);         // WEBP (RIFF....WEBP)
}
