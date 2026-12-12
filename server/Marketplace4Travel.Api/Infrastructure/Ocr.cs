using System.Net.Http.Json;
using System.Text.Json;
using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Controllers;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.Extensions.Options;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>Ocr__Provider = "Gemini" (Google Gemini, key in Ocr__Gemini__ApiKey), "Simulated" (tests) or empty (off).</summary>
public class OcrOptions
{
    public string Provider { get; set; } = "";
    public GeminiOptions Gemini { get; set; } = new();
}
public class GeminiOptions
{
    public string ApiKey { get; set; } = "";
    public string Model { get; set; } = "gemini-2.5-flash";
}

/// <summary>Admin: the scanner as a paid add-on. Price per scan (INR, from the prepaid wallet), free scans a month per plan, plans allowed, limits.</summary>
/// <param name="AllowOwnKey">Agencies may enter their own Gemini key: their scans then run on it and are not charged by MP4 (limits still apply).</param>
public record OcrSettingsDto(bool Enabled, decimal PricePerScan, Dictionary<string, int> FreeScansPerMonth, Dictionary<string, bool> Plans, int DailyLimit, int MonthlyLimit, List<int> BlockedAgencies, bool AllowOwnKey = true);
public record OcrStatusDto(bool Available, string? Reason, decimal PricePerScan, int FreeLeft, int UsedToday, int DailyLimit, decimal WalletBalance, bool OwnKey = false, bool AllowOwnKey = false, string? OwnKeyLast4 = null);
/// <summary>What the scanner read. Dates as yyyy-MM-dd. Warnings: expiry soon, unreadable fields...</summary>
public record OcrResultDto(string DocumentType, string? FullName, string? Surname, string? GivenNames, string? DocumentNumber, string? Nationality, string? DateOfBirth,
    string? Sex, string? ExpiryDate, string? IssueDate, string? PlaceOfBirth, string? FatherName, List<string> Warnings, bool Charged, decimal Amount, string CoveredBy);
public record OcrUsageRow(int Id, string Agency, string DocType, string Context, bool Success, decimal Amount, string CoveredBy, DateTime CreatedAt);

/// <summary>
/// Passport / PAN card scanner (owner decision: OCR as a paid add-on, "not open for misuse, with control").
/// Only for a visa application the agency is part of, or the travellers of a booking being made; never stores the image;
/// charged per successful scan from the prepaid wallet after the plan's free scans; daily / monthly limits; every scan logged.
/// </summary>
public class OcrService(AppDbContext db, IOptions<OcrOptions> options, IHttpClientFactory http, IMemoryCache cache, ILogger<OcrService> log, PlatformKeyStore keys, IDataProtectionProvider protection, UploadGuard guard)
{
    private const string Key = "ocr.settings";
    public static readonly string[] DocTypes = ["Passport", "PanCard"];
    public static OcrSettingsDto Defaults => new(false, 5,
        new() { ["Basic"] = 0, ["BasicPlus"] = 5, ["Premium"] = 20, ["PremiumPlus"] = 50, ["PremiumPlusApi"] = 100 },
        new() { ["Basic"] = true, ["BasicPlus"] = true, ["Premium"] = true, ["PremiumPlus"] = true, ["PremiumPlusApi"] = true }, 50, 1000, []);
    private OcrOptions O => keys.Ocr(options.Value);
    private IDataProtector P => protection.CreateProtector("agency-ocr-key");

    /// <summary>The agency's own Gemini key, if it saved one and admin allows own keys.</summary>
    private async Task<string?> OwnKeyAsync(int userId)
    {
        var enc = await db.SellerAccounts.AsNoTracking().Where(a => a.UserId == userId).Select(a => a.OcrKeyEncrypted).FirstOrDefaultAsync();
        if (enc == null || !(await GetSettingsAsync()).AllowOwnKey) return null;
        try { return P.Unprotect(enc); } catch { return null; }
    }

    public async Task SaveOwnKeyAsync(int userId, string? key)
    {
        var s = await GetSettingsAsync();
        if (!string.IsNullOrWhiteSpace(key))
        {
            if (!s.AllowOwnKey) throw new AppException("Own scanner keys are not allowed.");
            if (await PlatformKeyStore.TestGeminiAsync(http, key) is { } problem) throw new AppException(problem);
        }
        var acc = await db.SellerAccounts.FirstOrDefaultAsync(a => a.UserId == userId);
        if (acc == null) { acc = new SellerAccount { UserId = userId }; db.SellerAccounts.Add(acc); }
        acc.OcrKeyEncrypted = string.IsNullOrWhiteSpace(key) ? null : P.Protect(key.Trim());
        await db.SaveChangesAsync();
    }
    public string Provider => O.Provider.Equals("Gemini", StringComparison.OrdinalIgnoreCase) && !string.IsNullOrWhiteSpace(O.Gemini.ApiKey) ? "Gemini"
        : O.Provider.Equals("Simulated", StringComparison.OrdinalIgnoreCase) ? "Simulated" : "";

    public async Task<OcrSettingsDto> GetSettingsAsync() =>
        (await cache.GetOrCreateAsync(Key, async e =>
        {
            e.AbsoluteExpirationRelativeToNow = TimeSpan.FromSeconds(30);
            var v = await db.SiteSettings.AsNoTracking().Where(s => s.Key == Key).Select(s => s.Value).FirstOrDefaultAsync();
            var s = v == null ? null : Json.Deserialize<OcrSettingsDto>(v);
            return s == null ? Defaults : s with { FreeScansPerMonth = s.FreeScansPerMonth ?? Defaults.FreeScansPerMonth, Plans = s.Plans ?? Defaults.Plans, BlockedAgencies = s.BlockedAgencies ?? [] };
        }))!;

    public async Task<OcrSettingsDto> SaveSettingsAsync(OcrSettingsDto s)
    {
        if (s.PricePerScan is < 0 or > 1000) throw new AppException("Price per scan must be 0 to 1,000.");
        if (s.DailyLimit is < 1 or > 10000 || s.MonthlyLimit is < 1 or > 100000) throw new AppException("Check the daily and monthly limits.");
        if (s.FreeScansPerMonth.Values.Any(x => x is < 0 or > 10000)) throw new AppException("Free scans must be 0 to 10,000.");
        var row = await db.SiteSettings.FirstOrDefaultAsync(x => x.Key == Key);
        if (row == null) db.SiteSettings.Add(new SiteSetting { Key = Key, Value = Json.Serialize(s) }); else row.Value = Json.Serialize(s);
        await db.SaveChangesAsync();
        cache.Remove(Key);
        return await GetSettingsAsync();
    }

    private static DateTime MonthStart(DateTime d) => new(d.Year, d.Month, 1, 0, 0, 0, DateTimeKind.Utc);

    public async Task<OcrStatusDto> StatusAsync(int userId)
    {
        var s = await GetSettingsAsync();
        var u = await db.Users.AsNoTracking().FirstAsync(x => x.Id == userId);
        var now = DateTime.UtcNow;
        var month = await db.OcrScans.CountAsync(x => x.UserId == userId && x.Success && x.CreatedAt >= MonthStart(now));
        var today = await db.OcrScans.CountAsync(x => x.UserId == userId && x.CreatedAt >= now.Date);
        var free = Math.Max(0, s.FreeScansPerMonth.GetValueOrDefault(u.Plan.ToString()) - await db.OcrScans.CountAsync(x => x.UserId == userId && x.Success && x.CoveredBy == "free" && x.CreatedAt >= MonthStart(now)));
        var wallet = await db.SellerAccounts.AsNoTracking().Where(a => a.UserId == userId).Select(a => (decimal?)a.WalletBalance).FirstOrDefaultAsync() ?? 0;
        var own = await OwnKeyAsync(userId);
        string? reason = !s.Enabled ? "The document scanner is not switched on." : Provider == "" && own == null ? "The scanner is not set up yet."
            : !s.Plans.GetValueOrDefault(u.Plan.ToString()) ? "Your plan does not include the document scanner."
            : s.BlockedAgencies.Contains(userId) ? "The scanner is blocked for your agency. Contact MP4 support."
            : today >= s.DailyLimit ? $"Daily limit reached ({s.DailyLimit} scans). Try again tomorrow."
            : month >= s.MonthlyLimit ? $"Monthly limit reached ({s.MonthlyLimit} scans)."
            : own == null && free == 0 && s.PricePerScan > wallet ? $"Not enough wallet balance (₹{wallet:N2}) for a scan (₹{s.PricePerScan:N2}). Top up under Wallet & Services." : null;
        return new OcrStatusDto(reason == null, reason, own != null ? 0 : s.PricePerScan, free, today, s.DailyLimit, wallet, own != null, s.AllowOwnKey, own is { Length: >= 8 } ? own[^4..] : null);
    }

    private const string Prompt = """
        You read identity documents for a travel agency. Extract the fields from this image of a {0}.
        Read the machine-readable zone (MRZ) of a passport when present and prefer it for the document number, names, nationality, dates and sex.
        Dates as YYYY-MM-DD. Sex as M or F. Nationality as the 3-letter country code. Leave a field empty when you can't read it; never guess.
        If the image is not a {0}, set documentType to "Unknown".
        """;

    /// <summary>Scans one document. Context: a visa application the user is part of, or "booking" (travellers of a booking being made).</summary>
    public async Task<OcrResultDto> ScanAsync(int userId, string docType, string context, int? applicationId, IFormFile file, Func<int, Task<bool>> canUseApplication)
    {
        if (!DocTypes.Contains(docType)) throw new AppException("Choose Passport or PAN card.");
        if (context == "visa")
        {
            if (applicationId == null || !await canUseApplication(applicationId.Value)) throw new AppException("Visa application not found.", 404);
        }
        else if (context != "booking") throw new AppException("The scanner is only for visa applications and booking travellers.");
        var status = await StatusAsync(userId);
        if (!status.Available) throw new AppException(status.Reason!);
        // Size (admin), limits, type + content, risky PDFs (UploadGuard); the scan isn't kept, so the picture is sent as it is.
        var up = await guard.CheckAsync(file, UploadAreas.Ocr, UploadGuard.PdfJpgPng, "Scan a JPG, PNG or PDF.", "Attach the image.", "The file doesn't look like a valid image or PDF.", stored: false, clean: false);
        await guard.AcceptedAsync(up, null);
        var mime = up.Ext switch { ".pdf" => "application/pdf", ".png" => "image/png", _ => "image/jpeg" };
        var bytes = up.Bytes;

        Dictionary<string, string?> f;
        var ownKey = await OwnKeyAsync(userId);
        try { f = ownKey == null && Provider == "Simulated" ? Simulated(docType) : await GeminiAsync(docType, mime, bytes, ownKey ?? O.Gemini.ApiKey); }
        catch (AppException) { throw; }
        catch (Exception ex)
        {
            log.LogWarning(ex, "OCR scan failed");
            db.OcrScans.Add(new OcrScan { UserId = userId, DocType = docType, Context = context, VisaApplicationId = applicationId, Provider = ownKey != null ? "Gemini (own key)" : Provider, Success = false, CoveredBy = "not charged" });
            await db.SaveChangesAsync();
            throw new AppException("The scanner could not read this image. Try a clearer, straight photo. You were not charged.", 502);
        }
        var type = f.GetValueOrDefault("documentType") ?? "Unknown";
        var ok = !type.Equals("Unknown", StringComparison.OrdinalIgnoreCase) && !string.IsNullOrWhiteSpace(f.GetValueOrDefault("documentNumber"));
        var warnings = new List<string>();
        if (!ok) warnings.Add($"This doesn't look like a readable {(docType == "PanCard" ? "PAN card" : "passport")}. You were not charged.");
        if (DateTime.TryParse(f.GetValueOrDefault("expiryDate"), out var exp))
        {
            if (exp < DateTime.UtcNow.Date) warnings.Add("The passport has expired.");
            else if (exp < DateTime.UtcNow.Date.AddMonths(6)) warnings.Add("The passport expires within 6 months: most countries refuse a visa.");
        }
        // Charge only a successful scan: free scans first, then the prepaid wallet.
        decimal amount = 0; var covered = "not charged";
        if (ok)
        {
            var s = await GetSettingsAsync();
            if (ownKey != null) covered = "own key";
            else if (status.FreeLeft > 0 || s.PricePerScan == 0) covered = "free";
            else
            {
                var acc = await db.SellerAccounts.FirstOrDefaultAsync(a => a.UserId == userId) ?? throw new AppException("Top up your wallet under Wallet & Services first.");
                if (acc.WalletBalance < s.PricePerScan) throw new AppException($"Not enough wallet balance for a scan (₹{s.PricePerScan:N2}).");
                acc.WalletBalance -= s.PricePerScan; amount = s.PricePerScan; covered = "wallet";
                db.ServiceUsages.Add(new ServiceUsage { UserId = userId, Kind = UsageKind.Ocr, Description = $"Document scan ({(docType == "PanCard" ? "PAN card" : "passport")})", Amount = amount, Method = BillingMethod.Prepaid });
            }
        }
        db.OcrScans.Add(new OcrScan { UserId = userId, DocType = docType, Context = context, VisaApplicationId = applicationId, Provider = ownKey != null ? "Gemini (own key)" : Provider, Success = ok, Amount = amount, CoveredBy = covered });
        await db.SaveChangesAsync();
        string? C(string k) => string.IsNullOrWhiteSpace(f.GetValueOrDefault(k)) ? null : f[k]!.Trim();
        // Given names first ("ANNA MARIA ERIKSSON"), as booking forms expect; else what the scanner gave.
        var full = C("givenNames") != null && C("surname") != null ? $"{C("givenNames")} {C("surname")}" : C("fullName") ?? C("givenNames") ?? C("surname");
        return new OcrResultDto(type, string.IsNullOrWhiteSpace(full) ? null : full, C("surname"), C("givenNames"), C("documentNumber"), C("nationality"), C("dateOfBirth"),
            C("sex"), C("expiryDate"), C("issueDate"), C("placeOfBirth"), C("fatherName"), warnings, amount > 0, amount, covered);
    }

    private static Dictionary<string, string?> Simulated(string docType) => docType == "PanCard"
        ? new() { ["documentType"] = "PanCard", ["fullName"] = "RAVI KUMAR", ["documentNumber"] = "ABCDE1234F", ["dateOfBirth"] = "1988-04-12", ["fatherName"] = "SURESH KUMAR" }
        : new() { ["documentType"] = "Passport", ["surname"] = "KUMAR", ["givenNames"] = "RAVI", ["documentNumber"] = "Z1234567", ["nationality"] = "IND", ["dateOfBirth"] = "1988-04-12", ["sex"] = "M",
                  ["expiryDate"] = DateTime.UtcNow.AddYears(4).ToString("yyyy-MM-dd"), ["issueDate"] = DateTime.UtcNow.AddYears(-6).ToString("yyyy-MM-dd"), ["placeOfBirth"] = "CHENNAI" };

    private async Task<Dictionary<string, string?>> GeminiAsync(string docType, string mime, byte[] bytes, string apiKey)
    {
        var fields = new[] { "documentType", "fullName", "surname", "givenNames", "documentNumber", "nationality", "dateOfBirth", "sex", "expiryDate", "issueDate", "placeOfBirth", "fatherName" };
        var body = new
        {
            contents = new[] { new { parts = new object[] {
                new { inline_data = new { mime_type = mime, data = Convert.ToBase64String(bytes) } },
                new { text = string.Format(Prompt, docType == "PanCard" ? "Indian PAN card" : "passport") } } } },
            generationConfig = new
            {
                temperature = 0, responseMimeType = "application/json",
                responseSchema = new { type = "OBJECT", properties = fields.ToDictionary(k => k, _ => (object)new { type = "STRING" }), required = new[] { "documentType" } },
            },
        };
        using var req = new HttpRequestMessage(HttpMethod.Post, $"https://generativelanguage.googleapis.com/v1beta/models/{Uri.EscapeDataString(O.Gemini.Model)}:generateContent") { Content = JsonContent.Create(body) };
        req.Headers.Add("x-goog-api-key", apiKey);
        using var res = await http.CreateClient("ocr").SendAsync(req);
        var text = await res.Content.ReadAsStringAsync();
        if (!res.IsSuccessStatusCode)
        {
            log.LogWarning("Gemini OCR failed: {Status} {Body}", (int)res.StatusCode, text.Length > 300 ? text[..300] : text);
            throw new InvalidOperationException($"Gemini {(int)res.StatusCode}");
        }
        using var doc = JsonDocument.Parse(text);
        var json = doc.RootElement.GetProperty("candidates")[0].GetProperty("content").GetProperty("parts")[0].GetProperty("text").GetString() ?? "{}";
        using var parsed = JsonDocument.Parse(json);
        return parsed.RootElement.EnumerateObject().ToDictionary(p => p.Name, p => p.Value.ValueKind == JsonValueKind.String ? p.Value.GetString() : p.Value.ToString());
    }

    public async Task<List<OcrUsageRow>> UsageAsync(int? userId)
    {
        var q = db.OcrScans.AsNoTracking().Include(x => x.User).AsQueryable();
        if (userId != null) q = q.Where(x => x.UserId == userId);
        return (await q.OrderByDescending(x => x.Id).Take(300).ToListAsync())
            .Select(x => new OcrUsageRow(x.Id, x.User.AgencyName, x.DocType, x.Context, x.Success, x.Amount, x.CoveredBy, x.CreatedAt)).ToList();
    }
}
