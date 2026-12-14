using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>Keys for one gateway account: the platform's own, or a seller's own Razorpay / Paytm.</summary>
/// <param name="KeyId">Razorpay Key ID, or Paytm MID.</param>
/// <param name="Secret">Razorpay Key Secret, or Paytm Merchant Key.</param>
/// <param name="Website">Paytm website name (WEBSTAGING for test, DEFAULT for live).</param>
public record GatewayCredentials(string Provider, string KeyId, string Secret, string? WebhookSecret = null, string? Website = null, bool Live = true)
{
    public string PaytmHost => Live ? "https://securegw.paytm.in" : "https://securegw-stage.paytm.in";
}

/// <summary>What the browser needs to open the gateway's checkout.</summary>
public record GatewayOrder(string OrderId, string? Token = null, string? Mid = null, string? Host = null);

/// <summary>
/// Razorpay, Paytm and the simulated gateway behind one interface.
/// Razorpay: the server creates an order, the browser opens Checkout, the server checks the returned signature.
/// Paytm: the server starts a transaction (txnToken), the browser opens Paytm's JS checkout, the server asks Paytm for the status.
/// </summary>
public class GatewayClient(IHttpClientFactory http)
{
    public const string SimulatedSignature = "simulated-success";

    public async Task<GatewayOrder> CreateAsync(GatewayCredentials c, long amountMinor, string currency, string receipt, string customerId)
    {
        switch (c.Provider)
        {
            case "Simulated":
                return new GatewayOrder("sim_order_" + Crypto.RandomCode(14).ToLowerInvariant());
            case "Razorpay":
            {
                using var req = new HttpRequestMessage(HttpMethod.Post, "https://api.razorpay.com/v1/orders")
                { Content = JsonContent.Create(new { amount = amountMinor, currency, receipt = receipt[..Math.Min(40, receipt.Length)], payment_capture = 1 }) };
                req.Headers.Authorization = Basic(c);
                using var res = await http.CreateClient("razorpay").SendAsync(req);
                var body = await res.Content.ReadAsStringAsync();
                if (!res.IsSuccessStatusCode) throw new AppException("Payment gateway error. Please try again in a moment.", 502);
                using var doc = JsonDocument.Parse(body);
                return new GatewayOrder(doc.RootElement.GetProperty("id").GetString()!);
            }
            case "Paytm":
            {
                if (currency != "INR") throw new AppException("Paytm takes payments in INR only.");
                var orderId = ("M4T" + DateTime.UtcNow.ToString("yyMMddHHmmss") + Crypto.RandomCode(6)).ToUpperInvariant();
                var body = JsonSerializer.Serialize(new
                {
                    requestType = "Payment", mid = c.KeyId, websiteName = c.Website ?? (c.Live ? "DEFAULT" : "WEBSTAGING"), orderId,
                    txnAmount = new { value = (amountMinor / 100m).ToString("0.00", System.Globalization.CultureInfo.InvariantCulture), currency = "INR" },
                    userInfo = new { custId = customerId },
                });
                using var doc = await PaytmPostAsync(c, $"{c.PaytmHost}/theia/api/v1/initiateTransaction?mid={Uri.EscapeDataString(c.KeyId)}&orderId={orderId}", body);
                var b = doc.RootElement.GetProperty("body");
                var status = b.GetProperty("resultInfo").GetProperty("resultStatus").GetString();
                if (status != "S") throw new AppException($"Paytm could not start the payment: {b.GetProperty("resultInfo").GetProperty("resultMsg").GetString()}", 502);
                return new GatewayOrder(orderId, b.GetProperty("txnToken").GetString(), c.KeyId, c.PaytmHost);
            }
            default: throw new AppException("Online payment is not enabled.", 503);
        }
    }

    /// <summary>Checks the payment really succeeded for this order and amount. Returns the gateway's payment ID, or null.</summary>
    public async Task<string?> VerifyAsync(GatewayCredentials c, string orderId, string paymentId, string? signature, long amountMinor)
    {
        switch (c.Provider)
        {
            case "Simulated":
                return signature == SimulatedSignature ? paymentId : null;
            case "Razorpay":
            {
                var expected = Hmac(c.Secret, $"{orderId}|{paymentId}");
                return CryptographicOperations.FixedTimeEquals(Encoding.UTF8.GetBytes(expected), Encoding.UTF8.GetBytes(signature ?? "")) ? paymentId : null;
            }
            case "Paytm":
            {
                // Never trust the browser for Paytm: ask Paytm for the order status.
                var body = JsonSerializer.Serialize(new { mid = c.KeyId, orderId });
                using var doc = await PaytmPostAsync(c, $"{c.PaytmHost}/v3/order/status", body);
                var b = doc.RootElement.GetProperty("body");
                if (b.GetProperty("resultInfo").GetProperty("resultStatus").GetString() != "TXN_SUCCESS") return null;
                var paid = decimal.Parse(b.GetProperty("txnAmount").GetString() ?? "0", System.Globalization.CultureInfo.InvariantCulture);
                if (Math.Round(paid * 100m) != amountMinor) return null;
                return b.TryGetProperty("txnId", out var t) ? t.GetString() : paymentId;
            }
            default: return null;
        }
    }

    /// <summary>
    /// Asks the gateway itself what happened to an order (owner, 28 Nov 2026: "Check with Razorpay" for payments whose browser never came back).
    /// PaidId = the captured payment for the full amount, else null; Status = what the gateway says, in plain words.
    /// </summary>
    public async Task<(string? PaidId, string Status)> CheckOrderAsync(GatewayCredentials c, string orderId, long amountMinor)
    {
        switch (c.Provider)
        {
            case "Simulated":
                return (null, "Simulated gateway: nothing to ask. Payments here finish in the browser only.");
            case "Razorpay":
            {
                using var req = new HttpRequestMessage(HttpMethod.Get, $"https://api.razorpay.com/v1/orders/{Uri.EscapeDataString(orderId)}/payments");
                req.Headers.Authorization = Basic(c);
                using var res = await http.CreateClient("razorpay").SendAsync(req);
                var body = await res.Content.ReadAsStringAsync();
                if (res.StatusCode == System.Net.HttpStatusCode.Unauthorized) throw new AppException("Razorpay rejected the keys. Check them on Keys & Gateways.", 502);
                if (res.StatusCode == System.Net.HttpStatusCode.NotFound || res.StatusCode == System.Net.HttpStatusCode.BadRequest)
                    return (null, "Razorpay doesn't know this order (made with other keys, or test vs live).");
                if (!res.IsSuccessStatusCode) throw new AppException($"Razorpay answered {(int)res.StatusCode}. Try again in a moment.", 502);
                using var doc = JsonDocument.Parse(body);
                var items = doc.RootElement.TryGetProperty("items", out var it) && it.ValueKind == JsonValueKind.Array ? it.EnumerateArray().ToList() : [];
                if (items.Count == 0) return (null, "Razorpay has no payment on this order: the agent didn't pay.");
                string S(JsonElement e, string k) => e.TryGetProperty(k, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() ?? "" : "";
                long N(JsonElement e, string k) => e.TryGetProperty(k, out var v) && v.ValueKind == JsonValueKind.Number ? v.GetInt64() : 0;
                var captured = items.FirstOrDefault(e => S(e, "status") == "captured" && N(e, "amount") == amountMinor);
                if (captured.ValueKind == JsonValueKind.Object) return (S(captured, "id"), "Paid (captured at Razorpay).");
                if (items.Any(e => S(e, "status") == "captured")) return (null, "Razorpay captured a payment, but not for the full amount. Check it in the Razorpay dashboard.");
                if (items.FirstOrDefault(e => S(e, "status") == "authorized") is { ValueKind: JsonValueKind.Object } auth)
                    return (null, $"Authorised but not captured yet ({S(auth, "id")}). Razorpay captures it shortly or returns it to the payer.");
                if (items.Any(e => S(e, "status") == "refunded")) return (null, "Paid and then refunded at Razorpay.");
                var last = items[0];
                var why = last.TryGetProperty("error_description", out var d) && d.ValueKind == JsonValueKind.String ? d.GetString() : null;
                return (null, $"{items.Count} attempt(s), none paid. Last: {S(last, "status")}{(string.IsNullOrWhiteSpace(why) ? "" : $" ({why})")}.");
            }
            case "Paytm":
            {
                var paid = await VerifyAsync(c, orderId, "", null, amountMinor);
                return paid != null ? (paid, "Paid (Paytm says TXN_SUCCESS).") : (null, "Paytm has no successful payment for the full amount on this order.");
            }
            default: return (null, "Online payment is not set up.");
        }
    }

    /// <summary>Checks a seller's keys work (no money moves). Returns null when fine, otherwise the reason.</summary>
    public async Task<string?> TestAsync(GatewayCredentials c)
    {
        try
        {
            switch (c.Provider)
            {
                case "Simulated": return null;
                case "Razorpay":
                {
                    using var req = new HttpRequestMessage(HttpMethod.Get, "https://api.razorpay.com/v1/orders?count=1");
                    req.Headers.Authorization = Basic(c);
                    using var res = await http.CreateClient("razorpay").SendAsync(req);
                    return res.IsSuccessStatusCode ? null : res.StatusCode == System.Net.HttpStatusCode.Unauthorized ? "Razorpay rejected the Key ID / Key Secret." : $"Razorpay answered {(int)res.StatusCode}.";
                }
                case "Paytm":
                    await CreateAsync(c, 100, "INR", "test", "m4t-test"); // starts a ₹1 transaction that is never paid
                    return null;
                default: return "Unknown gateway.";
            }
        }
        catch (AppException ex) { return ex.Message; }
        catch (Exception ex) { return $"Could not reach the gateway: {ex.Message}"; }
    }

    public static bool VerifyRazorpayWebhook(string? secret, string body, string signature)
    {
        if (string.IsNullOrWhiteSpace(secret)) return false;
        var expected = Hmac(secret, body);
        return CryptographicOperations.FixedTimeEquals(Encoding.UTF8.GetBytes(expected), Encoding.UTF8.GetBytes(signature ?? ""));
    }

    private async Task<JsonDocument> PaytmPostAsync(GatewayCredentials c, string url, string bodyJson)
    {
        var payload = $"{{\"body\":{bodyJson},\"head\":{{\"signature\":\"{PaytmChecksum.Generate(bodyJson, c.Secret)}\"}}}}";
        using var res = await http.CreateClient("paytm").PostAsync(url, new StringContent(payload, Encoding.UTF8, "application/json"));
        var text = await res.Content.ReadAsStringAsync();
        if (!res.IsSuccessStatusCode) throw new AppException($"Paytm answered {(int)res.StatusCode}.", 502);
        return JsonDocument.Parse(text);
    }

    private static AuthenticationHeaderValue Basic(GatewayCredentials c) =>
        new("Basic", Convert.ToBase64String(Encoding.UTF8.GetBytes($"{c.KeyId}:{c.Secret}")));

    public static string Hmac(string secret, string data) =>
        Convert.ToHexString(HMACSHA256.HashData(Encoding.UTF8.GetBytes(secret), Encoding.UTF8.GetBytes(data))).ToLowerInvariant();
}

/// <summary>Paytm's request signature (same algorithm as Paytm's PaytmChecksum library): AES-CBC over SHA-256(body|salt) + salt.</summary>
public static class PaytmChecksum
{
    private static readonly byte[] Iv = Encoding.UTF8.GetBytes("@@@@&&&&####$$$$");
    private const string SaltChars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";

    public static string Generate(string body, string merchantKey)
    {
        var salt = new string(Enumerable.Range(0, 4).Select(_ => SaltChars[RandomNumberGenerator.GetInt32(SaltChars.Length)]).ToArray());
        return Encrypt(Hash(body, salt) + salt, merchantKey);
    }

    public static bool Verify(string body, string merchantKey, string signature)
    {
        try
        {
            var plain = Decrypt(signature, merchantKey);
            var salt = plain[^4..];
            return plain == Hash(body, salt) + salt;
        }
        catch { return false; }
    }

    private static string Hash(string body, string salt) =>
        Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(body + "|" + salt))).ToLowerInvariant();

    private static string Encrypt(string text, string key)
    {
        using var aes = Aes.Create();
        aes.Key = Encoding.UTF8.GetBytes(key);
        return Convert.ToBase64String(aes.EncryptCbc(Encoding.UTF8.GetBytes(text), Iv, PaddingMode.PKCS7));
    }

    private static string Decrypt(string b64, string key)
    {
        using var aes = Aes.Create();
        aes.Key = Encoding.UTF8.GetBytes(key);
        return Encoding.UTF8.GetString(aes.DecryptCbc(Convert.FromBase64String(b64), Iv, PaddingMode.PKCS7));
    }
}

// ---------------- Sellers' own gateways ----------------

public record SellerGatewayDto(int Id, string Provider, string KeyId, bool HasWebhookSecret, string? Website, bool Live, bool IsDefault,
    SellerGatewayStatus Status, string? LastError, DateTime? VerifiedAt, string WebhookUrl);
public record SellerGatewaySave(string Provider, string KeyId, string? Secret, string? WebhookSecret, string? Website, bool Live, bool IsDefault);
public record SellerPaymentsDto(bool Allowed, string? PaymentLink, List<SellerGatewayDto> Gateways, bool DevSimulated);
public record AdminSellerGatewayDto(int Id, AgentSummary Seller, string Provider, string KeyId, bool Live, SellerGatewayStatus Status, string? LastError, DateTime? VerifiedAt, DateTime CreatedAt);

/// <summary>
/// Sellers connect their own Razorpay or Paytm account. When the keys pass a live test the seller is live at once
/// (owner decision): buyers then pay bookings straight into the seller's account. Admin can switch any seller off.
/// </summary>
public class SellerGateways(AppDbContext db, GatewayClient client, IDataProtectionProvider protection, IHostEnvironment env, IConfiguration config)
{
    private IDataProtector P => protection.CreateProtector("seller-gateway-keys");
    public static readonly string[] Providers = ["Razorpay", "Paytm"];

    public async Task<bool> AllowedAsync() =>
        await db.SiteSettings.Where(s => s.Key == "payments.sellerGateways").Select(s => s.Value).FirstOrDefaultAsync() != "false";

    public async Task SetAllowedAsync(bool on)
    {
        var row = await db.SiteSettings.FirstOrDefaultAsync(s => s.Key == "payments.sellerGateways");
        if (row == null) db.SiteSettings.Add(new SiteSetting { Key = "payments.sellerGateways", Value = on ? "true" : "false" });
        else row.Value = on ? "true" : "false";
        await db.SaveChangesAsync();
    }

    /// <summary>The gateway a seller's buyers pay into (their default active one), or null.</summary>
    public async Task<SellerGateway?> ActiveForAsync(int sellerId)
    {
        if (!await AllowedAsync()) return null;
        var dev = SimulatedOk;
        // A "Simulated" (test) gateway is never used outside Development (or a demo server with Payments:AllowSimulatedOutsideDevelopment), even if one is in the database.
        return await db.SellerGateways.Where(g => g.UserId == sellerId && g.Status == SellerGatewayStatus.Active && (dev || g.Provider != "Simulated"))
            .OrderByDescending(g => g.IsDefault).ThenBy(g => g.Id).FirstOrDefaultAsync();
    }

    public GatewayCredentials Credentials(SellerGateway g) =>
        g.Provider == "Simulated" && !SimulatedOk
            ? throw new AppException("This test gateway can't take payments.", 400)
            : new(g.Provider, g.KeyId, Unprotect(g.SecretEncrypted) ?? "", Unprotect(g.WebhookSecretEncrypted), g.Website, g.Live);

    private string? Unprotect(string? s)
    {
        if (string.IsNullOrEmpty(s)) return null;
        try { return P.Unprotect(s); } catch { return null; }
    }

    /// <summary>Test gateways work in Development and on a demo server that allows simulated payments.</summary>
    public bool SimulatedOk => env.IsDevelopment() || config.GetValue<bool>("Payments:AllowSimulatedOutsideDevelopment");

    public string WebhookUrl(int id) => $"{(config["App:BaseUrl"] ?? "").TrimEnd('/')}/api/payments/webhook/razorpay/seller/{id}";

    public SellerGatewayDto ToDto(SellerGateway g) => new(g.Id, g.Provider, g.KeyId, g.WebhookSecretEncrypted != null, g.Website, g.Live, g.IsDefault,
        g.Status, g.LastError, g.VerifiedAt, g.Provider == "Razorpay" ? WebhookUrl(g.Id) : "");

    public async Task<SellerPaymentsDto> GetAsync(int userId)
    {
        var u = await db.Users.AsNoTracking().FirstAsync(x => x.Id == userId);
        var list = await db.SellerGateways.AsNoTracking().Where(g => g.UserId == userId).OrderBy(g => g.Id).ToListAsync();
        return new SellerPaymentsDto(await AllowedAsync(), u.PaymentLink, list.Select(ToDto).ToList(), env.IsDevelopment());
    }

    public async Task SetPaymentLinkAsync(int userId, string? link)
    {
        link = string.IsNullOrWhiteSpace(link) ? null : link.Trim();
        if (link != null && (!Uri.TryCreate(link, UriKind.Absolute, out var u) || u.Scheme is not ("https" or "http" or "upi")))
            throw new AppException("Enter a full link, e.g. https://razorpay.me/@youragency or a UPI link (upi://pay?...).");
        var user = await db.Users.FirstAsync(x => x.Id == userId);
        user.PaymentLink = link?[..Math.Min(400, link.Length)];
        await db.SaveChangesAsync();
    }

    /// <summary>Adds or updates a gateway, tests the keys straight away, and makes it live if the test passes.</summary>
    public async Task<SellerGateway> SaveAsync(int userId, int? id, SellerGatewaySave s)
    {
        if (!await AllowedAsync()) throw new AppException("Connecting your own payment gateway is switched off by the platform.");
        var provider = s.Provider == "Simulated" && env.IsDevelopment() ? "Simulated" : Providers.FirstOrDefault(p => p.Equals(s.Provider, StringComparison.OrdinalIgnoreCase))
                       ?? throw new AppException("Choose Razorpay or Paytm.");
        if (string.IsNullOrWhiteSpace(s.KeyId)) throw new AppException(provider == "Paytm" ? "Enter your Paytm MID." : "Enter your Razorpay Key ID.");
        var g = id == null ? new SellerGateway { UserId = userId } : await db.SellerGateways.FirstOrDefaultAsync(x => x.Id == id && x.UserId == userId) ?? throw new AppException("Not found", 404);
        if (g.Status == SellerGatewayStatus.DisabledByAdmin) throw new AppException("This gateway was switched off by the platform. Please contact support.");
        if (id == null && string.IsNullOrWhiteSpace(s.Secret)) throw new AppException(provider == "Paytm" ? "Enter your Paytm Merchant Key." : "Enter your Razorpay Key Secret.");
        if (provider == "Paytm" && !string.IsNullOrWhiteSpace(s.Secret) && s.Secret.Trim().Length is not (16 or 24 or 32)) throw new AppException("The Paytm Merchant Key should be 16 characters.");

        g.Provider = provider; g.KeyId = s.KeyId.Trim(); g.Live = s.Live; g.Website = string.IsNullOrWhiteSpace(s.Website) ? null : s.Website.Trim();
        if (!string.IsNullOrWhiteSpace(s.Secret)) g.SecretEncrypted = P.Protect(s.Secret.Trim());
        if (s.WebhookSecret != null) g.WebhookSecretEncrypted = s.WebhookSecret.Trim().Length == 0 ? null : P.Protect(s.WebhookSecret.Trim());
        if (id == null) db.SellerGateways.Add(g);

        var error = await client.TestAsync(Credentials(g));
        g.Status = error == null ? SellerGatewayStatus.Active : SellerGatewayStatus.Failed;
        g.LastError = error; g.VerifiedAt = error == null ? DateTime.UtcNow : g.VerifiedAt;
        if (s.IsDefault || !await db.SellerGateways.AnyAsync(x => x.UserId == userId && x.Id != g.Id && x.IsDefault))
        {
            foreach (var other in await db.SellerGateways.Where(x => x.UserId == userId && x.Id != g.Id).ToListAsync()) other.IsDefault = false;
            g.IsDefault = true;
        }
        await db.SaveChangesAsync();
        return g;
    }

    public async Task DeleteAsync(int userId, int id)
    {
        var g = await db.SellerGateways.FirstOrDefaultAsync(x => x.Id == id && x.UserId == userId) ?? throw new AppException("Not found", 404);
        if (g.Status == SellerGatewayStatus.DisabledByAdmin) throw new AppException("This gateway was switched off by the platform. Please contact support.");
        db.SellerGateways.Remove(g);
        await db.SaveChangesAsync();
    }
}
