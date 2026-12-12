using System.IO.Compression;
using System.Text;
using System.Text.RegularExpressions;
using System.Xml.Linq;
using Marketplace4Travel.Api.Data;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>
/// Documents for the support help (owner, 30 Nov 2026: "add pdf word upload for knowledge base"): an admin uploads a PDF, Word (.docx), text or
/// Markdown file on Admin → Support help → Documents; the text is read out (PDF by PdfPig, Apache-2.0; .docx from its XML), cleaned and kept as
/// knowledge articles of kind "doc" (one per ~10,000 characters, "Title (part 2 of 5)", source doc:{key}:{n}), split into parts and indexed
/// like any article (keywords + meaning), for the audience picked. The file itself is not kept. Scanned PDFs (pictures only) have no text and
/// are refused with a hint. Replace = upload again with the same title; Remove / on / off act on all parts together.
/// </summary>
public record KbDocRow(string Key, string Title, string Audience, string? FileName, int Parts, int Characters, bool Active, DateTime UpdatedAt, string? UpdatedBy);
public record KbDocToggle(bool Active);

public class KnowledgeDocService(AppDbContext db, KnowledgeService kb, UploadGuard uploads)
{
    public const int PartChars = 10_000, MaxParts = 60;
    private static readonly string[] Levels = ["public", "agency", "admin"];

    public async Task<KbDocRow> UploadAsync(IFormFile? file, string? title, string? audience, string? keywords, string by)
    {
        if (file == null) throw new AppException("Attach a PDF or Word (.docx) file.");
        var ext = Path.GetExtension(file.FileName).ToLowerInvariant();
        if (ext == ".doc") throw new AppException("Old Word files (.doc) can't be read: open it in Word and save it as .docx or PDF.");
        if (ext is not (".pdf" or ".docx" or ".txt" or ".md")) throw new AppException("Upload a PDF, a Word file (.docx), or a text / Markdown file.");
        var aud = Levels.Contains(audience) ? audience! : "agency";
        // Size and upload limits from the shared checker; the content is checked here (a .docx is a zip, not a picture).
        var up = await uploads.CheckAsync(file, UploadAreas.Knowledge, null, "", stored: false, clean: false);
        if (ext == ".pdf" && !Controllers.UploadsController.LooksLikePdf(up.Bytes)) throw new AppException("The file doesn't look like a valid PDF.");
        if (ext == ".pdf" && PdfCheck.Risk(up.Bytes) is not null) throw new AppException(UploadGuard.PdfRefused);
        if (ext == ".docx" && !(up.Bytes.Length > 4 && up.Bytes[0] == (byte)'P' && up.Bytes[1] == (byte)'K')) throw new AppException("The file doesn't look like a Word (.docx) document.");
        if (ext is ".txt" or ".md" && up.Bytes.Take(4096).Any(c => c == 0)) throw new AppException("That isn't a text file.");
        await uploads.AcceptedAsync(up, null);

        string text;
        try
        {
            text = ext switch
            {
                ".pdf" => PdfText(up.Bytes),
                ".docx" => DocxText(up.Bytes),
                _ => Encoding.UTF8.GetString(up.Bytes),
            };
        }
        catch (AppException) { throw; }
        catch { throw new AppException("The file couldn't be read. Is it damaged or password-protected? Save it again and retry."); }
        text = Tidy(text);
        if (text.Length < 40)
            throw new AppException(ext == ".pdf" ? "This PDF has no text to read (a scan or pictures only). Upload the original Word file, or a PDF saved from it." : "The file has almost no text.");
        if (Regex.IsMatch(text, @"<\s*/?\s*script", RegexOptions.IgnoreCase)) text = Regex.Replace(text, @"<\s*/?\s*script[^>]*>", " ", RegexOptions.IgnoreCase);

        var name = string.IsNullOrWhiteSpace(title) ? Path.GetFileNameWithoutExtension(file.FileName) : title.Trim();
        name = name.Length > 200 ? name[..200] : name;
        var key = Slug(name);
        var parts = Split(text, PartChars);
        if (parts.Count > MaxParts) throw new AppException($"The document is too long ({text.Length:N0} characters; up to {MaxParts * PartChars:N0}). Split it into smaller files.");

        // Replace: the same title = the same document (old parts removed).
        await RemoveAsync(key, quiet: true);
        var src = $"doc:{key}";
        for (var i = 0; i < parts.Count; i++)
        {
            var t = parts.Count == 1 ? name : $"{name} (part {i + 1} of {parts.Count})";
            await kb.UpsertDocAsync($"{src}:{i + 1}", t, parts[i], aud, keywords, $"{by} · {Path.GetFileName(file.FileName)}");
        }
        await kb.AfterBulkAsync();
        return (await ListAsync()).First(d => d.Key == key);
    }

    public async Task<List<KbDocRow>> ListAsync()
    {
        var rows = await db.Set<KbArticle>().AsNoTracking().Where(a => a.Kind == "doc" && a.Source != null && a.Source.StartsWith("doc:"))
            .Select(a => new { a.Source, a.Title, a.Audience, a.Active, a.UpdatedAt, a.UpdatedBy, Len = a.Body.Length }).ToListAsync();
        return rows.GroupBy(r => r.Source!.Split(':')[1])
            .Select(g =>
            {
                var first = g.OrderBy(x => x.Source).First();
                var by = first.UpdatedBy ?? "";
                var dot = by.LastIndexOf(" · ", StringComparison.Ordinal);
                return new KbDocRow(g.Key, Regex.Replace(first.Title, @" \(part 1 of \d+\)$", ""), first.Audience, dot >= 0 ? by[(dot + 3)..] : null, g.Count(), g.Sum(x => x.Len),
                    g.All(x => x.Active), g.Max(x => x.UpdatedAt), dot >= 0 ? by[..dot] : by);
            })
            .OrderByDescending(d => d.UpdatedAt).ToList();
    }

    public async Task<int> RemoveAsync(string key, bool quiet = false)
    {
        var src = $"doc:{key}:";
        var ids = await db.Set<KbArticle>().Where(a => a.Kind == "doc" && a.Source != null && a.Source.StartsWith(src)).Select(a => a.Id).ToListAsync();
        if (ids.Count == 0) { if (quiet) return 0; throw new AppException("Document not found.", 404); }
        foreach (var id in ids) await kb.DeleteArticleAsync(id);
        return ids.Count;
    }

    public async Task ToggleAsync(string key, bool active)
    {
        var src = $"doc:{key}:";
        var rows = await db.Set<KbArticle>().Where(a => a.Kind == "doc" && a.Source != null && a.Source.StartsWith(src)).ToListAsync();
        if (rows.Count == 0) throw new AppException("Document not found.", 404);
        foreach (var r in rows) r.Active = active;
        await db.SaveChangesAsync();
        await kb.AfterBulkAsync();
    }

    // ---- reading ----
    private static string PdfText(byte[] bytes)
    {
        using var pdf = UglyToad.PdfPig.PdfDocument.Open(bytes);
        var sb = new StringBuilder();
        foreach (var page in pdf.GetPages())
        {
            var t = UglyToad.PdfPig.DocumentLayoutAnalysis.TextExtractor.ContentOrderTextExtractor.GetText(page);
            if (!string.IsNullOrWhiteSpace(t)) sb.Append(t.Trim()).Append("\n\n");
        }
        return sb.ToString();
    }

    private static string DocxText(byte[] bytes)
    {
        using var zip = new ZipArchive(new MemoryStream(bytes), ZipArchiveMode.Read);
        var entry = zip.GetEntry("word/document.xml") ?? throw new AppException("This isn't a Word (.docx) document.");
        if (entry.Length > 50_000_000) throw new AppException("The Word file is too large to read.");
        XNamespace w = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
        XDocument doc;
        using (var s = entry.Open())
            doc = XDocument.Load(s, LoadOptions.None);
        var sb = new StringBuilder();
        var body = doc.Root?.Element(w + "body");
        if (body == null) return "";
        foreach (var el in body.Elements())
        {
            if (el.Name == w + "p") AppendPara(sb, el, w);
            else if (el.Name == w + "tbl")
            {
                foreach (var row in el.Descendants(w + "tr"))
                    sb.Append(string.Join(" | ", row.Elements(w + "tc").Select(c => string.Join(" ", c.Descendants(w + "p").Select(p => ParaText(p, w))).Trim()))).Append('\n');
                sb.Append('\n');
            }
        }
        return sb.ToString();
    }
    private static void AppendPara(StringBuilder sb, XElement p, XNamespace w)
    {
        var t = ParaText(p, w);
        if (t.Length == 0) { sb.Append('\n'); return; }
        var style = p.Element(w + "pPr")?.Element(w + "pStyle")?.Attribute(w + "val")?.Value ?? "";
        var m = Regex.Match(style, @"Heading\s*(\d)", RegexOptions.IgnoreCase);
        var list = p.Element(w + "pPr")?.Element(w + "numPr") != null;
        sb.Append('\n');
        if (m.Success) sb.Append(new string('#', Math.Clamp(int.Parse(m.Groups[1].Value) + 1, 2, 4))).Append(' ');
        else if (list) sb.Append("- ");
        sb.Append(t).Append('\n');
    }
    private static string ParaText(XElement p, XNamespace w)
    {
        var sb = new StringBuilder();
        foreach (var n in p.Descendants())
        {
            if (n.Name == w + "t") sb.Append(n.Value);
            else if (n.Name == w + "tab") sb.Append(' ');
            else if (n.Name == w + "br" || n.Name == w + "cr") sb.Append('\n');
        }
        return sb.ToString().Trim();
    }

    private static string Tidy(string s)
    {
        s = s.Replace("\r\n", "\n").Replace('\r', '\n').Replace(" ", " ").Replace("\0", "");
        s = Regex.Replace(s, @"[ \t\f\v]+", " ");
        s = Regex.Replace(s, @" *\n *", "\n");
        s = Regex.Replace(s, @"\n{3,}", "\n\n");
        return s.Trim();
    }

    /// <summary>Parts of at most n characters, cut at a heading or paragraph where possible.</summary>
    public static List<string> Split(string text, int n)
    {
        var parts = new List<string>(); var cur = new StringBuilder();
        foreach (var para in Regex.Split(text, @"\n\s*\n"))
        {
            var p = para.Trim(); if (p.Length == 0) continue;
            while (p.Length > n) { if (cur.Length > 0) { parts.Add(cur.ToString().Trim()); cur.Clear(); } var cut = p.LastIndexOf(". ", n, StringComparison.Ordinal); cut = cut < n / 2 ? n : cut + 1; parts.Add(p[..cut].Trim()); p = p[cut..].Trim(); }
            if (cur.Length > 0 && (cur.Length + p.Length + 2 > n || (p.StartsWith('#') && cur.Length > n / 2))) { parts.Add(cur.ToString().Trim()); cur.Clear(); }
            cur.Append(p).Append("\n\n");
        }
        if (cur.Length > 0) parts.Add(cur.ToString().Trim());
        return parts;
    }

    private static string Slug(string s)
    {
        var x = Regex.Replace(s.ToLowerInvariant(), @"[^a-z0-9]+", "-").Trim('-');
        if (x.Length == 0) x = "document";
        return x.Length > 80 ? x[..80].Trim('-') : x;
    }
}

[ApiController]
[Authorize(Roles = nameof(Domain.UserRole.Admin))]
[Route("api/admin/knowledge/documents")]
public class KnowledgeDocsController(KnowledgeDocService docs, AppDbContext db) : ControllerBase
{
    private async Task<(bool Ok, string Name)> WhoAsync()
    {
        var u = await db.Users.AsNoTracking().Where(x => x.Id == User.UserId()).Select(x => new { x.AdminRole, Name = x.FirstName + " " + x.LastName }).FirstOrDefaultAsync();
        return (u != null && u.AdminRole is null or Domain.AdminRole.SuperAdmin or Domain.AdminRole.Support, u?.Name.Trim() ?? "Admin");
    }

    [HttpGet]
    public Task<List<KbDocRow>> List() => docs.ListAsync();

    [HttpPost, RequestSizeLimit(UploadGuard.RequestLimit)]
    public async Task<IActionResult> Upload([FromForm] IFormFile? file, [FromForm] string? title, [FromForm] string? audience, [FromForm] string? keywords)
    {
        var (ok, name) = await WhoAsync();
        if (!ok) return StatusCode(403, new { message = "Only a Super admin or Support admin can add help documents." });
        var d = await docs.UploadAsync(file, title, audience, keywords, name);
        return Ok(new { document = d, message = d.Parts == 1 ? $"\"{d.Title}\" added to the help" : $"\"{d.Title}\" added to the help ({d.Parts} parts)" });
    }

    [HttpPut("{key}")]
    public async Task<IActionResult> Toggle(string key, KbDocToggle r)
    {
        if (!(await WhoAsync()).Ok) return StatusCode(403, new { message = "Only a Super admin or Support admin can change help documents." });
        await docs.ToggleAsync(key, r.Active);
        return Ok(new { message = r.Active ? "Switched on" : "Switched off" });
    }

    [HttpDelete("{key}")]
    public async Task<IActionResult> Remove(string key)
    {
        if (!(await WhoAsync()).Ok) return StatusCode(403, new { message = "Only a Super admin or Support admin can remove help documents." });
        await docs.RemoveAsync(key);
        return Ok(new { message = "Document removed from the help" });
    }
}
