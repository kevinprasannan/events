using System.IO.Compression;
using System.Security.Cryptography;
using System.Text;
using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Controllers;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using SkiaSharp;

namespace Marketplace4Travel.Api.Infrastructure;

// File uploads: risky PDFs blocked, limits, clean photos (owner, 26 Nov 2026: "file upload will validate the file, someone uploads a malicious
// file it will be very critical? & file size?"; chose the three; not chosen: a ClamAV virus scan, which needs a server install).
// Every upload point reads the file through UploadGuard.CheckAsync: size per area (admin), uploads per hour / day per agency, storage cap per
// agency, content type + magic bytes, PDFs with scripts / attachments / actions refused, JPG / PNG / WEBP decoded and saved again (EXIF / GPS and
// anything hidden or appended dropped, turned upright, long side at most 4000 px). Accepted and refused uploads are kept in UploadLogs.

/// <summary>One upload (accepted or refused). UserId = the agency (staff logins count for their agency) or the admin.</summary>
public class UploadLog
{
    public long Id { get; set; }
    public int UserId { get; set; }
    public int? StaffId { get; set; }
    /// <summary>pictures, travellers, visa, payments, kyc, tickets, import, ocr.</summary>
    public string Area { get; set; } = "";
    public long Bytes { get; set; }
    /// <summary>"{area}/{file}" for a stored file; null when the file isn't kept (scanner, bulk import) or was refused.</summary>
    public string? StoredPath { get; set; }
    public bool Rejected { get; set; }
    public string? Reason { get; set; }
    public DateTime At { get; set; } = DateTime.UtcNow;
    /// <summary>The stored file was deleted (traveller document removed, ticket file cleaned up after the show): no longer counts as storage.</summary>
    public DateTime? DeletedAt { get; set; }
}

public record UploadSettings(int PicturesMb = 5, int TravellersMb = 8, int VisaMb = 8, int PaymentsMb = 8, int KycMb = 5, int TicketsMb = 5,
    int ImportMb = 5, int OcrMb = 6, int PerHour = 60, int PerDay = 300, int StorageMb = 2048, bool CheckPdf = true, bool CleanPhotos = true, int KnowledgeMb = 20);

public record UploadArea(string Key, string Label);
public record UploadLimitsView(Dictionary<string, int> Mb, int PerHour, int PerDay, int StorageMb, long UsedBytes, bool CheckPdf, bool CleanPhotos);
public record UploadTopRow(int UserId, string Agency, string? Email, long StoredBytes, int Files, int Today, int RefusedToday);
public record UploadRefusedRow(long Id, int UserId, string? Agency, int? StaffId, string Area, long Bytes, string? Reason, DateTime At);
public record UploadAdminView(UploadSettings Settings, List<UploadArea> Areas, int MinMb, int MaxMb, List<UploadTopRow> Top, List<UploadRefusedRow> Refused,
    int UploadsToday, int RefusedToday, long StoredBytes);

/// <summary>A checked upload: the bytes to save (cleaned for photos), the extension, and the SHA-256 of the ORIGINAL bytes (ticket duplicate check).</summary>
public record CheckedUpload(byte[] Bytes, string Ext, string OriginalHash, string Area, long OriginalSize);

public static class UploadAreas
{
    public const string Pictures = "pictures", Travellers = "travellers", Visa = "visa", Payments = "payments", Kyc = "kyc", Tickets = "tickets", Import = "import", Ocr = "ocr", Knowledge = "knowledge";
    public static readonly UploadArea[] All =
    [
        new(Pictures, "Pictures (listings, CMS, logo, ads, website)"), new(Travellers, "Travellers' documents"), new(Visa, "Visa documents"),
        new(Payments, "Payment proofs"), new(Kyc, "Company documents (KYC)"), new(Tickets, "Ticket resale files"), new(Import, "Bulk import (Excel / CSV)"),
        new(Ocr, "Document scanner (not kept)"), new(Knowledge, "Help documents for AI answers (PDF / Word, not kept)"),
    ];
    public static int Mb(UploadSettings s, string area) => area switch
    {
        Pictures => s.PicturesMb, Travellers => s.TravellersMb, Visa => s.VisaMb, Payments => s.PaymentsMb, Kyc => s.KycMb,
        Tickets => s.TicketsMb, Import => s.ImportMb, Ocr => s.OcrMb, Knowledge => s.KnowledgeMb <= 0 ? 20 : s.KnowledgeMb, _ => 5,
    };
}

public class UploadGuard(AppDbContext db, IHttpContextAccessor http, IServiceScopeFactory scopes, IMemoryCache cache, ILogger<UploadGuard> log)
{
    public const string SettingsKey = "uploads.settings";
    public const int MinMb = 1, MaxMb = 25;
    /// <summary>[RequestSizeLimit] of every upload endpoint: the admin maximum plus room for the form; the real limit is checked in code.</summary>
    public const long RequestLimit = MaxMb * 1_000_000L + 2_000_000;
    /// <summary>Photos are saved with the long side at most this (passports stay readable: well above 2000 px).</summary>
    public const int MaxSide = 4000;
    public const string PdfRefused = "This PDF contains scripts or attachments and can't be uploaded. Print it to PDF again, or upload a photo / scan.";

    public static readonly Dictionary<string, string> PdfJpgPng = new(StringComparer.OrdinalIgnoreCase)
        { ["application/pdf"] = ".pdf", ["image/jpeg"] = ".jpg", ["image/png"] = ".png" };

    public async Task<UploadSettings> SettingsAsync()
    {
        if (cache.TryGetValue(SettingsKey, out UploadSettings? c) && c != null) return c;
        var raw = await db.SiteSettings.AsNoTracking().Where(s => s.Key == SettingsKey).Select(s => s.Value).FirstOrDefaultAsync();
        UploadSettings s;
        try { s = raw == null ? new UploadSettings() : Json.Deserialize<UploadSettings>(raw) ?? new UploadSettings(); } catch { s = new UploadSettings(); }
        cache.Set(SettingsKey, s, TimeSpan.FromSeconds(30));
        return s;
    }

    public async Task<UploadSettings> SaveSettingsAsync(UploadSettings u)
    {
        int Mb(int v) => Math.Clamp(v, MinMb, MaxMb);
        var s = new UploadSettings(Mb(u.PicturesMb), Mb(u.TravellersMb), Mb(u.VisaMb), Mb(u.PaymentsMb), Mb(u.KycMb), Mb(u.TicketsMb), Mb(u.ImportMb), Mb(u.OcrMb),
            Math.Clamp(u.PerHour, 0, 10_000), Math.Clamp(u.PerDay, 0, 100_000), Math.Clamp(u.StorageMb, 0, 10_000_000), u.CheckPdf, u.CleanPhotos, Mb(u.KnowledgeMb <= 0 ? 20 : u.KnowledgeMb));
        var row = await db.SiteSettings.FirstOrDefaultAsync(x => x.Key == SettingsKey);
        if (row == null) db.SiteSettings.Add(new SiteSetting { Key = SettingsKey, Value = Json.Serialize(s) }); else row.Value = Json.Serialize(s);
        await db.SaveChangesAsync();
        cache.Remove(SettingsKey);
        return s;
    }

    /// <summary>Who is uploading: the agency (staff count for it) or the admin; 0 when there is no logged-in user (background sample data).</summary>
    private (int UserId, int? StaffId, bool Admin) Who()
    {
        var u = http.HttpContext?.User;
        if (u?.Identity?.IsAuthenticated != true) return (0, null, false);
        try { return (u.UserId(), u.StaffId(), u.IsInRole(nameof(UserRole.Admin))); } catch { return (0, null, false); }
    }

    /// <summary>
    /// Reads and checks one uploaded file. types: content type → extension (null = any type, e.g. bulk import, which checks the file itself).
    /// stored: the file is kept (counts toward the storage cap). clean: re-encode JPG / PNG / WEBP (not for the scanner, which keeps nothing).
    /// </summary>
    public async Task<CheckedUpload> CheckAsync(IFormFile? file, string area, IReadOnlyDictionary<string, string>? types, string typeError,
        string emptyError = "Attach the file.", string badContent = "The file doesn't look like a valid PDF or image.", bool stored = true, bool clean = true)
    {
        var who = Who();
        if (file == null || file.Length == 0) throw new AppException(emptyError);
        var s = await SettingsAsync();
        var mb = UploadAreas.Mb(s, area);
        if (file.Length > mb * 1_000_000L) await RefuseAsync(who, area, file.Length, "Too large", $"The file must be {mb} MB or smaller.");

        // Uploads per hour / per day (accepted uploads; admins too).
        if (who.UserId > 0 && (s.PerHour > 0 || s.PerDay > 0))
        {
            var now = DateTime.UtcNow;
            var day = await db.UploadLogs.Where(l => l.UserId == who.UserId && !l.Rejected && l.At > now.AddDays(-1)).Select(l => l.At).ToListAsync();
            if (s.PerHour > 0 && day.Count(a => a > now.AddHours(-1)) >= s.PerHour)
                await RefuseAsync(who, area, file.Length, $"Over {s.PerHour} uploads an hour", $"You've uploaded {s.PerHour} files in the last hour, the most allowed. Please try again a little later.", 429, alert: true);
            if (s.PerDay > 0 && day.Count >= s.PerDay)
                await RefuseAsync(who, area, file.Length, $"Over {s.PerDay} uploads a day", $"You've uploaded {s.PerDay} files in the last 24 hours, the most allowed. Please try again tomorrow.", 429, alert: true);
        }

        var ext = ".bin";
        if (types != null && !types.TryGetValue(file.ContentType ?? "", out ext!)) await RefuseAsync(who, area, file.Length, "File type", typeError);

        byte[] bytes;
        await using (var ms = new MemoryStream())
        {
            await file.CopyToAsync(ms);
            bytes = ms.ToArray();
        }
        if (bytes.Length > mb * 1_000_000L) await RefuseAsync(who, area, bytes.Length, "Too large", $"The file must be {mb} MB or smaller.");
        var hash = Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant();
        var original = bytes.LongLength;

        if (types != null)
        {
            var isPdf = ext == ".pdf";
            if (!(isPdf ? UploadsController.LooksLikePdf(bytes) : UploadsController.LooksLikeImage(bytes))) await RefuseAsync(who, area, original, "Not a valid file", badContent);
            if (isPdf && s.CheckPdf && PdfCheck.Risk(bytes) is { } risk) await RefuseAsync(who, area, original, $"Risky PDF: {risk}", PdfRefused);
            if (!isPdf && clean && s.CleanPhotos && ext is ".jpg" or ".png" or ".webp")
            {
                try { bytes = ImageCleaner.Clean(bytes, ext); }
                catch (AppException ex) { await RefuseAsync(who, area, original, "Picture could not be read", ex.Message); }
            }
        }

        // Storage cap per agency (admins exempt).
        if (stored && who.UserId > 0 && !who.Admin && s.StorageMb > 0)
        {
            var used = await UsedBytesAsync(who.UserId);
            if (used + bytes.Length > s.StorageMb * 1_000_000L)
                await RefuseAsync(who, area, original, "Storage full", $"Your agency has used its file storage ({used / 1_000_000.0:N1} of {s.StorageMb:N0} MB). Remove old files or ask {Brand.Name} support for more room.", 413, alert: true);
        }
        return new CheckedUpload(bytes, ext, hash, area, original);
    }

    public Task<long> UsedBytesAsync(int userId) =>
        db.UploadLogs.Where(l => l.UserId == userId && !l.Rejected && l.StoredPath != null && l.DeletedAt == null).SumAsync(l => (long?)l.Bytes).ContinueWith(t => t.Result ?? 0);

    /// <summary>Records an accepted upload (in its own scope, so a caller's unsaved changes are never saved with it).</summary>
    public async Task AcceptedAsync(CheckedUpload u, string? storedPath)
    {
        var who = Who();
        if (who.UserId == 0) return;
        await WriteAsync(new UploadLog { UserId = who.UserId, StaffId = who.StaffId, Area = u.Area, Bytes = u.Bytes.LongLength, StoredPath = storedPath == null ? null : Cut($"{u.Area}/{storedPath}", 200) });
    }

    /// <summary>A stored file was deleted: it no longer counts toward the agency's storage.</summary>
    public async Task DeletedAsync(string area, string fileId)
    {
        var p = $"{area}/{fileId}";
        await db.UploadLogs.Where(l => l.StoredPath == p && l.DeletedAt == null).ExecuteUpdateAsync(x => x.SetProperty(l => l.DeletedAt, DateTime.UtcNow));
    }

    private async Task RefuseAsync((int UserId, int? StaffId, bool Admin) who, string area, long bytes, string reason, string message, int status = 400, bool alert = false)
    {
        if (who.UserId > 0)
        {
            try
            {
                await WriteAsync(new UploadLog { UserId = who.UserId, StaffId = who.StaffId, Area = area, Bytes = bytes, Rejected = true, Reason = Cut(reason, 200) });
                if (alert && cache.Get($"uploads.alert.{who.UserId}") == null)
                {
                    cache.Set($"uploads.alert.{who.UserId}", true, TimeSpan.FromHours(1));
                    using var scope = scopes.CreateScope();
                    var d = scope.ServiceProvider.GetRequiredService<AppDbContext>();
                    var n = scope.ServiceProvider.GetRequiredService<NotificationService>();
                    var name = await d.Users.AsNoTracking().Where(x => x.Id == who.UserId).Select(x => x.AgencyName).FirstOrDefaultAsync() ?? $"User {who.UserId}";
                    await n.NotifyAdminsAsync("security.uploads", $"Upload limit reached: {name}",
                        $"{name} (ID {who.UserId}{(who.StaffId != null ? $", staff login {who.StaffId}" : "")}) was refused an upload: {reason} ({area}). Check Admin → Settings → File uploads.", "/admin/uploads");
                    await d.SaveChangesAsync();
                }
            }
            catch (Exception ex) { log.LogWarning(ex, "Could not record a refused upload"); }
        }
        throw new AppException(message, status);
    }

    private async Task WriteAsync(UploadLog row)
    {
        using var scope = scopes.CreateScope();
        var d = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        d.UploadLogs.Add(row);
        await d.SaveChangesAsync();
    }

    private static string Cut(string s, int n) => s.Length > n ? s[..n] : s;

    // ---------------- Admin view ----------------

    public async Task<UploadAdminView> AdminViewAsync()
    {
        var s = await SettingsAsync();
        var today = DateTime.UtcNow.Date;
        var storage = await db.UploadLogs.Where(l => !l.Rejected && l.StoredPath != null && l.DeletedAt == null)
            .GroupBy(l => l.UserId).Select(g => new { UserId = g.Key, Bytes = g.Sum(l => l.Bytes), Files = g.Count() }).ToListAsync();
        var todayRows = await db.UploadLogs.Where(l => l.At >= today).GroupBy(l => new { l.UserId, l.Rejected }).Select(g => new { g.Key.UserId, g.Key.Rejected, N = g.Count() }).ToListAsync();
        var ids = storage.OrderByDescending(x => x.Bytes).Take(20).Select(x => x.UserId)
            .Concat(todayRows.OrderByDescending(x => x.N).Take(20).Select(x => x.UserId)).Distinct().ToList();
        var refused = await db.UploadLogs.AsNoTracking().Where(l => l.Rejected).OrderByDescending(l => l.Id).Take(100).ToListAsync();
        var allIds = ids.Concat(refused.Select(r => r.UserId)).Distinct().ToList();
        var users = await db.Users.AsNoTracking().Where(u => allIds.Contains(u.Id)).Select(u => new { u.Id, u.AgencyName, u.Email }).ToDictionaryAsync(u => u.Id);
        var top = ids.Select(id =>
        {
            var st = storage.FirstOrDefault(x => x.UserId == id);
            return new UploadTopRow(id, users.GetValueOrDefault(id)?.AgencyName ?? $"User {id}", users.GetValueOrDefault(id)?.Email, st?.Bytes ?? 0, st?.Files ?? 0,
                todayRows.Where(x => x.UserId == id && !x.Rejected).Sum(x => x.N), todayRows.Where(x => x.UserId == id && x.Rejected).Sum(x => x.N));
        }).OrderByDescending(r => r.StoredBytes).ThenByDescending(r => r.Today).Take(25).ToList();
        return new UploadAdminView(s, UploadAreas.All.ToList(), MinMb, MaxMb, top,
            refused.Select(r => new UploadRefusedRow(r.Id, r.UserId, users.GetValueOrDefault(r.UserId)?.AgencyName, r.StaffId, r.Area, r.Bytes, r.Reason, r.At)).ToList(),
            todayRows.Where(x => !x.Rejected).Sum(x => x.N), todayRows.Where(x => x.Rejected).Sum(x => x.N), storage.Sum(x => x.Bytes));
    }

    public async Task<UploadLimitsView> LimitsAsync()
    {
        var s = await SettingsAsync();
        var who = Who();
        return new UploadLimitsView(UploadAreas.All.ToDictionary(a => a.Key, a => UploadAreas.Mb(s, a.Key)), s.PerHour, s.PerDay, who.Admin ? 0 : s.StorageMb,
            who.UserId > 0 ? await UsedBytesAsync(who.UserId) : 0, s.CheckPdf, s.CleanPhotos);
    }
}

[ApiController]
[Authorize]
public class UploadLimitsController(UploadGuard guard, AppDbContext db, AuditService audit) : ControllerBase
{
    /// <summary>Upload sizes for the upload screens (any logged-in user) and the storage this agency has used.</summary>
    [HttpGet("/api/uploads/limits")]
    public Task<UploadLimitsView> Limits() => guard.LimitsAsync();

    [HttpGet("/api/admin/uploads"), Authorize(Roles = nameof(UserRole.Admin))]
    public Task<UploadAdminView> Admin() => guard.AdminViewAsync();

    /// <summary>Super admin only.</summary>
    [HttpPut("/api/admin/uploads/settings"), Authorize(Roles = nameof(UserRole.Admin))]
    public async Task<IActionResult> Save(UploadSettings s)
    {
        await SuperAdminOnly.CheckAsync(db, User);
        var saved = await guard.SaveSettingsAsync(s);
        await audit.LogAsync(AuditCategory.Settings, "uploads.settings", "File upload settings changed", null, AuditSeverity.Warning, actorRole: "Admin", actorUserId: User.UserId());
        return Ok(new { message = "Upload settings saved.", settings = saved });
    }
}

/// <summary>
/// Finds active content in a PDF: JavaScript, launch / embedded-file actions, attachments, automatic actions (/AA), rich media, XFA forms,
/// form submission / import. Names are read as PDF names (hex escapes like /J#61vaScript decoded); stream data is skipped (pictures and page
/// contents can hold any bytes) except compressed object streams, which are inflated and read too. Normal scans and documents pass;
/// encrypted PDFs are allowed (their dictionaries aren't encrypted, so the keys are still seen).
/// </summary>
public static class PdfCheck
{
    private static readonly HashSet<string> Risky = new(StringComparer.Ordinal)
    {
        "JavaScript", "JS", "Launch", "EmbeddedFile", "EmbeddedFiles", "AA", "RichMedia", "XFA", "SubmitForm", "ImportData", "GoToE", "GoToR",
    };
    private const long MaxInflate = 50_000_000;

    /// <summary>The risky name found, "no end marker" for a broken file, or null when the PDF is fine.</summary>
    public static string? Risk(byte[] b)
    {
        if (!Contains(b, "%%EOF"u8, 0)) return "no end marker (%%EOF)";
        var budget = MaxInflate;
        return Scan(b, 0, b.Length, true, ref budget);
    }

    private static bool IsWhite(byte c) => c is 0 or 9 or 10 or 12 or 13 or 32;
    private static bool IsDelim(byte c) => c is (byte)'(' or (byte)')' or (byte)'<' or (byte)'>' or (byte)'[' or (byte)']' or (byte)'{' or (byte)'}' or (byte)'/' or (byte)'%';

    private static string? Scan(byte[] b, int start, int end, bool top, ref long budget)
    {
        var lastObj = start;
        for (var i = start; i < end; i++)
        {
            var c = b[i];
            if (c == '/')
            {
                var (name, next) = ReadName(b, i + 1, end);
                if (Risky.Contains(name)) return "/" + name;
                i = next - 1;
                continue;
            }
            if (!top) continue;
            // "obj" keyword: remember where this object's dictionary starts.
            if (c == 'o' && i + 3 <= end && b[i + 1] == 'b' && b[i + 2] == 'j' && (i == 0 || IsWhite(b[i - 1])) && (i + 3 == end || IsWhite(b[i + 3]) || IsDelim(b[i + 3])))
            { lastObj = i + 3; i += 2; continue; }
            // "stream" keyword: skip the data up to "endstream"; inflate it first when it is a compressed object stream.
            if (c == 's' && i + 6 <= end && Match(b, i, "stream"u8) && (i == 0 || IsWhite(b[i - 1]) || b[i - 1] == '>') && i + 6 < end && (b[i + 6] == '\r' || b[i + 6] == '\n'))
            {
                var dataStart = i + 6;
                if (b[dataStart] == '\r') dataStart++;
                if (dataStart < end && b[dataStart] == '\n') dataStart++;
                var stop = IndexOf(b, "endstream"u8, dataStart, end);
                if (stop < 0) stop = end;
                var dict = Names(b, lastObj, i);
                if (dict.Contains("ObjStm") && dict.Contains("FlateDecode") && budget > 0)
                {
                    var inner = Inflate(b, dataStart, stop - dataStart, ref budget);
                    if (inner != null && Scan(inner, 0, inner.Length, false, ref budget) is { } r) return r;
                }
                i = stop + 8;
            }
        }
        return null;
    }

    private static (string Name, int Next) ReadName(byte[] b, int i, int end)
    {
        var sb = new StringBuilder();
        while (i < end && !IsWhite(b[i]) && !IsDelim(b[i]) && sb.Length < 64)
        {
            if (b[i] == '#' && i + 2 < end && Uri.IsHexDigit((char)b[i + 1]) && Uri.IsHexDigit((char)b[i + 2]))
            { sb.Append((char)Convert.ToByte(Encoding.ASCII.GetString(b, i + 1, 2), 16)); i += 3; }
            else { sb.Append((char)b[i]); i++; }
        }
        return (sb.ToString(), i);
    }

    private static HashSet<string> Names(byte[] b, int from, int to)
    {
        var set = new HashSet<string>(StringComparer.Ordinal);
        for (var i = Math.Max(0, from); i < to; i++)
            if (b[i] == '/') { var (n, next) = ReadName(b, i + 1, to); set.Add(n); i = next - 1; }
        return set;
    }

    private static byte[]? Inflate(byte[] b, int start, int len, ref long budget)
    {
        try
        {
            using var src = new ZLibStream(new MemoryStream(b, start, Math.Max(0, len)), CompressionMode.Decompress);
            using var dst = new MemoryStream();
            var buf = new byte[81920];
            int n;
            while ((n = src.Read(buf, 0, buf.Length)) > 0)
            {
                dst.Write(buf, 0, n);
                budget -= n;
                if (budget <= 0) break;
            }
            return dst.ToArray();
        }
        catch { return null; } // encrypted or broken stream: nothing to read
    }

    private static bool Match(byte[] b, int i, ReadOnlySpan<byte> s) => i + s.Length <= b.Length && b.AsSpan(i, s.Length).SequenceEqual(s);
    private static bool Contains(byte[] b, ReadOnlySpan<byte> s, int from) => b.AsSpan(from).IndexOf(s) >= 0;
    private static int IndexOf(byte[] b, ReadOnlySpan<byte> s, int from, int end)
    {
        if (from >= end) return -1;
        var k = b.AsSpan(from, end - from).IndexOf(s);
        return k < 0 ? -1 : from + k;
    }
}

/// <summary>Decodes a JPG / PNG / WEBP and saves it again: EXIF / GPS and anything hidden or appended are dropped, the photo is turned upright, long side ≤ 4000 px.</summary>
public static class ImageCleaner
{
    private const long MaxPixels = 100_000_000;

    public static byte[] Clean(byte[] bytes, string ext)
    {
        using var data = SKData.CreateCopy(bytes);
        using var codec = SKCodec.Create(data) ?? throw new AppException("The picture could not be read. Upload it again as a JPG or PNG.");
        var info = codec.Info;
        if (info.Width <= 0 || info.Height <= 0) throw new AppException("The picture could not be read. Upload it again as a JPG or PNG.");
        if ((long)info.Width * info.Height > MaxPixels) throw new AppException("The picture is too large (over 100 megapixels). Make it smaller and upload it again.");
        var decodeInfo = new SKImageInfo(info.Width, info.Height, SKColorType.Rgba8888, info.AlphaType == SKAlphaType.Opaque ? SKAlphaType.Opaque : SKAlphaType.Premul);
        var bmp = new SKBitmap(decodeInfo);
        try
        {
            var r = codec.GetPixels(decodeInfo, bmp.GetPixels());
            if (r is not (SKCodecResult.Success or SKCodecResult.IncompleteInput)) throw new AppException("The picture could not be read. Upload it again as a JPG or PNG.");
            var upright = Orient(bmp, codec.EncodedOrigin);
            if (!ReferenceEquals(upright, bmp)) { bmp.Dispose(); bmp = upright; }
            var side = Math.Max(bmp.Width, bmp.Height);
            if (side > ImageCleanerMax)
            {
                var f = (double)ImageCleanerMax / side;
                var small = bmp.Resize(new SKSizeI(Math.Max(1, (int)Math.Round(bmp.Width * f)), Math.Max(1, (int)Math.Round(bmp.Height * f))), new SKSamplingOptions(SKCubicResampler.Mitchell));
                if (small != null) { bmp.Dispose(); bmp = small; }
            }
            using var pix = bmp.PeekPixels();
            using var outData = ext switch
            {
                ".png" => pix.Encode(new SKPngEncoderOptions(SKPngEncoderFilterFlags.AllFilters, 6)),
                ".webp" => pix.Encode(new SKWebpEncoderOptions(SKWebpEncoderCompression.Lossy, 88)),
                _ => pix.Encode(new SKJpegEncoderOptions(88, SKJpegEncoderDownsample.Downsample420, SKJpegEncoderAlphaOption.Ignore)),
            };
            if (outData == null) throw new AppException("The picture could not be read. Upload it again as a JPG or PNG.");
            return outData.ToArray();
        }
        finally { bmp.Dispose(); }
    }

    private const int ImageCleanerMax = UploadGuard.MaxSide;

    /// <summary>Turns the pixels the way the EXIF orientation says, so the saved photo (which has no EXIF any more) is upright.</summary>
    private static SKBitmap Orient(SKBitmap src, SKEncodedOrigin o)
    {
        if (o is SKEncodedOrigin.TopLeft or SKEncodedOrigin.Default) return src;
        int w = src.Width, h = src.Height;
        var swap = o is SKEncodedOrigin.LeftTop or SKEncodedOrigin.RightTop or SKEncodedOrigin.RightBottom or SKEncodedOrigin.LeftBottom;
        var dst = new SKBitmap(new SKImageInfo(swap ? h : w, swap ? w : h, src.ColorType, src.AlphaType));
        using var c = new SKCanvas(dst);
        switch (o)
        {
            case SKEncodedOrigin.TopRight: c.Translate(w, 0); c.Scale(-1, 1); break;
            case SKEncodedOrigin.BottomRight: c.Translate(w, h); c.RotateDegrees(180); break;
            case SKEncodedOrigin.BottomLeft: c.Translate(0, h); c.Scale(1, -1); break;
            case SKEncodedOrigin.LeftTop: c.RotateDegrees(90); c.Scale(1, -1); break;
            case SKEncodedOrigin.RightTop: c.Translate(h, 0); c.RotateDegrees(90); break;
            case SKEncodedOrigin.RightBottom: c.Translate(h, w); c.RotateDegrees(90); c.Scale(-1, 1); break;
            case SKEncodedOrigin.LeftBottom: c.Translate(0, w); c.RotateDegrees(-90); break;
        }
        c.DrawBitmap(src, 0, 0);
        c.Flush();
        return dst;
    }
}
