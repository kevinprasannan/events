using System.Net.Http.Headers;
using System.Text;
using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>Keys saved from Admin → Keys & Gateways. Secrets are stored encrypted (Data Protection); null = not set here (the server settings apply).</summary>
public record PlatformKeys(string? PaymentProvider, string? RazorpayKeyId, string? RazorpayKeySecret, string? RazorpayWebhookSecret,
    string? PaytmMid, string? PaytmMerchantKey, string? PaytmWebsite, bool? PaytmLive, string? OcrProvider, string? GeminiApiKey, string? GeminiModel);
/// <summary>For the screen: secrets never leave the server, only "set" and the last 4 characters; Source = "screen", "server" or "none".</summary>
public record KeyField(string? Value, bool Set, string? Last4, string Source);
public record PlatformKeysView(KeyField PaymentProvider, KeyField RazorpayKeyId, KeyField RazorpayKeySecret, KeyField RazorpayWebhookSecret, KeyField PaytmMid, KeyField PaytmMerchantKey,
    KeyField PaytmWebsite, bool PaytmLive, KeyField OcrProvider, KeyField GeminiApiKey, KeyField GeminiModel, string EffectivePayments, string EffectiveOcr, string WebhookUrl);
/// <summary>Null = leave as it is; "" = remove from the screen (the server settings apply again).</summary>
public record PlatformKeysUpdate(string? PaymentProvider, string? RazorpayKeyId, string? RazorpayKeySecret, string? RazorpayWebhookSecret, string? PaytmMid, string? PaytmMerchantKey,
    string? PaytmWebsite, bool? PaytmLive, string? OcrProvider, string? GeminiApiKey, string? GeminiModel);

/// <summary>
/// The platform's own keys (owner decision: editable on screen): MP4's payment gateway and the document scanner.
/// A value saved on screen wins over the server settings (/etc/marketplace4travel.env); an empty one falls back to them.
/// Loaded once at start-up and kept in memory; every save refreshes it.
/// </summary>
public class PlatformKeyStore(IDataProtectionProvider protection, IServiceScopeFactory scopes, IConfiguration config)
{
    private const string Key = "keys.platform";
    private IDataProtector P => protection.CreateProtector("platform-keys");
    private PlatformKeys _keys = new(null, null, null, null, null, null, null, null, null, null, null);

    private string? Enc(string? v) => string.IsNullOrWhiteSpace(v) ? null : P.Protect(v.Trim());
    private string? Dec(string? v) { if (string.IsNullOrWhiteSpace(v)) return null; try { return P.Unprotect(v); } catch { return null; } }

    public async Task LoadAsync()
    {
        using var scope = scopes.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        var raw = await db.SiteSettings.AsNoTracking().Where(s => s.Key == Key).Select(s => s.Value).FirstOrDefaultAsync();
        var k = raw == null ? null : Json.Deserialize<PlatformKeys>(raw);
        if (k != null)
            _keys = k with { RazorpayKeySecret = Dec(k.RazorpayKeySecret), RazorpayWebhookSecret = Dec(k.RazorpayWebhookSecret), PaytmMerchantKey = Dec(k.PaytmMerchantKey), GeminiApiKey = Dec(k.GeminiApiKey) };
    }

    private static string? Pick(string? screen, string? server) => !string.IsNullOrWhiteSpace(screen) ? screen.Trim() : server;

    /// <summary>The payment settings in force: screen values over the server ones. Provider "Off" on screen switches the gateway off.</summary>
    public PaymentOptions Payments(PaymentOptions server)
    {
        var k = _keys;
        return new PaymentOptions
        {
            Provider = k.PaymentProvider == null ? server.Provider : k.PaymentProvider == "Off" ? "" : k.PaymentProvider,
            AllowSimulatedOutsideDevelopment = server.AllowSimulatedOutsideDevelopment,
            Razorpay = new RazorpayOptions { KeyId = Pick(k.RazorpayKeyId, server.Razorpay.KeyId) ?? "", KeySecret = Pick(k.RazorpayKeySecret, server.Razorpay.KeySecret) ?? "", WebhookSecret = Pick(k.RazorpayWebhookSecret, server.Razorpay.WebhookSecret) ?? "" },
            Paytm = new PaytmOptions { Mid = Pick(k.PaytmMid, server.Paytm.Mid) ?? "", MerchantKey = Pick(k.PaytmMerchantKey, server.Paytm.MerchantKey) ?? "", Website = Pick(k.PaytmWebsite, server.Paytm.Website) ?? "DEFAULT", Live = k.PaytmLive ?? server.Paytm.Live },
        };
    }

    public OcrOptions Ocr(OcrOptions server)
    {
        var k = _keys;
        return new OcrOptions
        {
            Provider = k.OcrProvider == null ? server.Provider : k.OcrProvider == "Off" ? "" : k.OcrProvider,
            Gemini = new GeminiOptions { ApiKey = Pick(k.GeminiApiKey, server.Gemini.ApiKey) ?? "", Model = Pick(k.GeminiModel, server.Gemini.Model) ?? "gemini-2.5-flash" },
        };
    }

    private static KeyField Plain(string? screen, string? server) =>
        new(Pick(screen, server), !string.IsNullOrWhiteSpace(Pick(screen, server)), null, !string.IsNullOrWhiteSpace(screen) ? "screen" : !string.IsNullOrWhiteSpace(server) ? "server" : "none");
    private static KeyField Secret(string? screen, string? server)
    {
        var v = Pick(screen, server);
        return new(null, !string.IsNullOrWhiteSpace(v), v is { Length: >= 8 } ? v[^4..] : null, !string.IsNullOrWhiteSpace(screen) ? "screen" : !string.IsNullOrWhiteSpace(server) ? "server" : "none");
    }

    public PlatformKeysView View(PaymentOptions server, OcrOptions serverOcr, string effectivePayments, string effectiveOcr)
    {
        var k = _keys;
        var baseUrl = (config["App:BaseUrl"] ?? "").TrimEnd('/');
        return new PlatformKeysView(
            new KeyField(k.PaymentProvider ?? server.Provider, true, null, k.PaymentProvider != null ? "screen" : "server"),
            Plain(k.RazorpayKeyId, server.Razorpay.KeyId), Secret(k.RazorpayKeySecret, server.Razorpay.KeySecret), Secret(k.RazorpayWebhookSecret, server.Razorpay.WebhookSecret),
            Plain(k.PaytmMid, server.Paytm.Mid), Secret(k.PaytmMerchantKey, server.Paytm.MerchantKey), Plain(k.PaytmWebsite, server.Paytm.Website), k.PaytmLive ?? server.Paytm.Live,
            new KeyField(k.OcrProvider ?? serverOcr.Provider, true, null, k.OcrProvider != null ? "screen" : "server"),
            Secret(k.GeminiApiKey, serverOcr.Gemini.ApiKey), Plain(k.GeminiModel, serverOcr.Gemini.Model), effectivePayments, effectiveOcr, $"{baseUrl}/api/payments/webhook/razorpay");
    }

    public async Task SaveAsync(PlatformKeysUpdate u)
    {
        static string? Next(string? update, string? current) => update == null ? current : update.Trim().Length == 0 ? null : update.Trim();
        if (u.PaymentProvider is not (null or "" or "Razorpay" or "Paytm" or "Simulated" or "Off")) throw new AppException("Choose Razorpay, Paytm or Off.");
        if (u.OcrProvider is not (null or "" or "Gemini" or "Simulated" or "Off")) throw new AppException("Choose Gemini or Off for the scanner.");
        if (u.RazorpayKeyId is { Length: > 0 } id && !id.Trim().StartsWith("rzp_")) throw new AppException("A Razorpay Key ID starts with rzp_.");
        var k = _keys;
        var next = new PlatformKeys(Next(u.PaymentProvider, k.PaymentProvider), Next(u.RazorpayKeyId, k.RazorpayKeyId), Next(u.RazorpayKeySecret, k.RazorpayKeySecret),
            Next(u.RazorpayWebhookSecret, k.RazorpayWebhookSecret), Next(u.PaytmMid, k.PaytmMid), Next(u.PaytmMerchantKey, k.PaytmMerchantKey), Next(u.PaytmWebsite, k.PaytmWebsite),
            u.PaytmLive ?? k.PaytmLive, Next(u.OcrProvider, k.OcrProvider), Next(u.GeminiApiKey, k.GeminiApiKey), Next(u.GeminiModel, k.GeminiModel));
        using var scope = scopes.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        var stored = next with { RazorpayKeySecret = Enc(next.RazorpayKeySecret), RazorpayWebhookSecret = Enc(next.RazorpayWebhookSecret), PaytmMerchantKey = Enc(next.PaytmMerchantKey), GeminiApiKey = Enc(next.GeminiApiKey) };
        var row = await db.SiteSettings.FirstOrDefaultAsync(x => x.Key == Key);
        if (row == null) db.SiteSettings.Add(new SiteSetting { Key = Key, Value = Json.Serialize(stored) }); else row.Value = Json.Serialize(stored);
        await db.SaveChangesAsync();
        _keys = next;
    }

    /// <summary>Checks a Razorpay key pair (lists one order). Returns null when fine, else the problem.</summary>
    public static async Task<string?> TestRazorpayAsync(IHttpClientFactory http, string keyId, string secret)
    {
        if (string.IsNullOrWhiteSpace(keyId) || string.IsNullOrWhiteSpace(secret)) return "Enter the Key ID and Key Secret.";
        using var req = new HttpRequestMessage(HttpMethod.Get, "https://api.razorpay.com/v1/orders?count=1");
        req.Headers.Authorization = new AuthenticationHeaderValue("Basic", Convert.ToBase64String(Encoding.ASCII.GetBytes($"{keyId}:{secret}")));
        try { using var res = await http.CreateClient("razorpay").SendAsync(req); return res.IsSuccessStatusCode ? null : (int)res.StatusCode == 401 ? "Razorpay refused the keys (wrong Key ID or Secret)." : $"Razorpay answered {(int)res.StatusCode}."; }
        catch (Exception ex) { return $"Could not reach Razorpay: {ex.Message}"; }
    }

    /// <summary>Checks a Gemini key (lists the models). Returns null when fine, else the problem.</summary>
    public static async Task<string?> TestGeminiAsync(IHttpClientFactory http, string key)
    {
        if (string.IsNullOrWhiteSpace(key)) return "Enter the Gemini API key.";
        using var req = new HttpRequestMessage(HttpMethod.Get, "https://generativelanguage.googleapis.com/v1beta/models?pageSize=1");
        req.Headers.Add("x-goog-api-key", key.Trim());
        try { using var res = await http.CreateClient("ocr").SendAsync(req); return res.IsSuccessStatusCode ? null : (int)res.StatusCode is 400 or 401 or 403 ? "Google refused the key." : $"Google answered {(int)res.StatusCode}."; }
        catch (Exception ex) { return $"Could not reach Google: {ex.Message}"; }
    }
}
