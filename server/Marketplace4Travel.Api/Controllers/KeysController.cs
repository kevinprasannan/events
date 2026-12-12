using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Marketplace4Travel.Api.Infrastructure;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace Marketplace4Travel.Api.Controllers;

/// <summary>Admin → Keys & Gateways (Super admin only): MP4's payment gateway and the document scanner key. Secrets are never sent back.</summary>
[ApiController]
[Authorize(Roles = nameof(UserRole.Admin))]
[Route("api/admin/keys")]
public class KeysController(AppDbContext db, PlatformKeyStore keys, IOptions<PaymentOptions> payments, IOptions<OcrOptions> ocr, PaymentGateway gateway, OcrService scanner, IHttpClientFactory http) : ControllerBase
{
    private async Task SuperAdminAsync()
    {
        var role = await db.Users.AsNoTracking().Where(u => u.Id == User.UserId()).Select(u => u.AdminRole).FirstOrDefaultAsync();
        if ((role ?? AdminRole.SuperAdmin) != AdminRole.SuperAdmin) throw new AppException("Only a Super admin can see or change keys.", 403);
    }

    [HttpGet]
    public async Task<PlatformKeysView> Get() { await SuperAdminAsync(); return keys.View(payments.Value, ocr.Value, gateway.Provider, scanner.Provider); }

    [HttpPut]
    public async Task<PlatformKeysView> Save(PlatformKeysUpdate u)
    {
        await SuperAdminAsync();
        await keys.SaveAsync(u);
        var eff = keys.Payments(payments.Value);
        var effOcr = keys.Ocr(ocr.Value);
        var provider = eff.Provider.Equals("Razorpay", StringComparison.OrdinalIgnoreCase) && eff.Razorpay.KeyId.Length > 0 && eff.Razorpay.KeySecret.Length > 0 ? "Razorpay"
            : eff.Provider.Equals("Paytm", StringComparison.OrdinalIgnoreCase) && eff.Paytm.Mid.Length > 0 && eff.Paytm.MerchantKey.Length > 0 ? "Paytm" : eff.Provider;
        return keys.View(payments.Value, ocr.Value, provider, effOcr.Provider.Equals("Gemini", StringComparison.OrdinalIgnoreCase) && effOcr.Gemini.ApiKey.Length > 0 ? "Gemini" : effOcr.Provider);
    }

    public record TestRequest(string? KeyId, string? Secret);

    /// <summary>Checks Razorpay keys: the ones typed in (not saved yet), or the saved ones.</summary>
    [HttpPost("test/razorpay")]
    public async Task<IActionResult> TestRazorpay(TestRequest r)
    {
        await SuperAdminAsync();
        var eff = keys.Payments(payments.Value).Razorpay;
        var problem = await PlatformKeyStore.TestRazorpayAsync(http, string.IsNullOrWhiteSpace(r.KeyId) ? eff.KeyId : r.KeyId.Trim(), string.IsNullOrWhiteSpace(r.Secret) ? eff.KeySecret : r.Secret.Trim());
        return Ok(new { ok = problem == null, message = problem ?? "Razorpay accepted the keys." });
    }

    [HttpPost("test/gemini")]
    public async Task<IActionResult> TestGemini(TestRequest r)
    {
        await SuperAdminAsync();
        var problem = await PlatformKeyStore.TestGeminiAsync(http, string.IsNullOrWhiteSpace(r.Secret) ? keys.Ocr(ocr.Value).Gemini.ApiKey : r.Secret.Trim());
        return Ok(new { ok = problem == null, message = problem ?? "Google accepted the key." });
    }
}
