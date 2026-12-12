using System.Net;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>
/// Website CMS (owner, 21 Nov 2026: "content edit need add so they can change without me"; chose every public page plus header / footer /
/// contact, a free page builder, picture upload, history + undo, draft then publish, SEO fields).
/// A page is a list of blocks (JSON, built and rendered by the web app: hero, cards, steps, text, image, FAQ, live widgets…). Each page has
/// a draft and a published copy; every publish is kept as a version that can be restored. The built-in pages (home, about, contact,
/// become-an-agent, terms, privacy, disclaimer) show their original content until something is published; "_site" holds the header,
/// footer and contact details. Super admins and Support save drafts; only a Super admin publishes, restores or deletes.
/// </summary>
public class CmsPage
{
    public int Id { get; set; }
    public string Slug { get; set; } = "";
    public bool System { get; set; }
    public string? DraftJson { get; set; }
    public string? PublishedJson { get; set; }
    public DateTime? DraftAt { get; set; }
    public string? DraftBy { get; set; }
    public DateTime? PublishedAt { get; set; }
    public string? PublishedBy { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

public class CmsVersion
{
    public int Id { get; set; }
    public int PageId { get; set; }
    public string Json { get; set; } = "{}";
    public DateTime PublishedAt { get; set; } = DateTime.UtcNow;
    public string PublishedBy { get; set; } = "";
}

public record CmsPageRowDto(string Slug, bool System, string Title, string Status, DateTime? DraftAt, string? DraftBy, DateTime? PublishedAt, string? PublishedBy,
    bool InMenu, int Versions);
public record CmsPageDto(string Slug, bool System, JsonNode? Draft, JsonNode? Published, DateTime? DraftAt, string? DraftBy, DateTime? PublishedAt, string? PublishedBy,
    bool CanPublish);
public record CmsPublicPageDto(string Slug, JsonNode? Content, DateTime? PublishedAt, bool Preview);
public record CmsMenuItemDto(string Slug, string Label, int Order);
public record CmsVersionDto(int Id, DateTime PublishedAt, string PublishedBy, string Title, int Blocks);
public record CmsSaveRequest(JsonNode Content);
public record CmsCreateRequest(string Slug, string Title);

public class CmsService(AppDbContext db, IMemoryCache cache)
{
    /// <summary>Built-in pages (their default content lives in the web app) and the header / footer record.</summary>
    public static readonly string[] SystemSlugs = ["home", "about", "contact", "become-an-agent", "terms", "privacy", "disclaimer", "_site"];
    private static readonly Dictionary<string, string> SystemTitles = new()
    {
        ["home"] = "Home", ["about"] = "About us", ["contact"] = "Contact us", ["become-an-agent"] = "Become an Agent", ["terms"] = "Terms & Conditions",
        ["privacy"] = "Privacy Policy", ["disclaimer"] = "Disclaimer", ["_site"] = "Header, footer & contact",
    };
    /// <summary>Public addresses of the built-in pages (custom pages live at /page/{slug}).</summary>
    public static string PathOf(string slug) => slug switch { "home" => "/", "_site" => "/", _ when SystemSlugs.Contains(slug) => "/" + slug, _ => "/page/" + slug };
    private static readonly Regex SlugRx = new("^[a-z0-9]+(-[a-z0-9]+)*$");
    private const int MaxJson = 400_000;
    public const string SeoCacheKey = "cms:seo";

    // Content is edited by people: read its fields without trusting their types.
    private static string? Str(JsonNode? n) => n is JsonValue v && v.TryGetValue<string>(out var s) ? s : null;
    private static bool Bool(JsonNode? n) => n is JsonValue v && v.TryGetValue<bool>(out var b) && b;
    private static int Int(JsonNode? n) => n is JsonValue v ? (v.TryGetValue<int>(out var i) ? i : v.TryGetValue<double>(out var d) ? (int)d : int.TryParse(Str(n), out var k) ? k : 0) : 0;
    private static string TitleOf(string slug, JsonNode? content) => Str(content?["title"]) is { Length: > 0 } t ? t : SystemTitles.GetValueOrDefault(slug) ?? slug;
    private static JsonNode? Parse(string? json) => json == null ? null : JsonNode.Parse(json);

    private static async Task<(string Name, AdminRole Role)> WhoAsync(AppDbContext db, int adminId)
    {
        var u = await db.Users.AsNoTracking().FirstAsync(x => x.Id == adminId);
        return ($"{u.FirstName} {u.LastName}".Trim(), u.AdminRole ?? AdminRole.SuperAdmin);
    }

    // ---------------- Visitors ----------------
    public async Task<CmsPublicPageDto> PublicAsync(string slug)
    {
        var p = await db.CmsPages.AsNoTracking().FirstOrDefaultAsync(x => x.Slug == slug);
        if (p?.PublishedJson == null)
        {
            if (SystemSlugs.Contains(slug)) return new CmsPublicPageDto(slug, null, null, false); // the web app's original content
            throw new AppException("Page not found", 404);
        }
        return new CmsPublicPageDto(slug, Parse(p.PublishedJson), p.PublishedAt, false);
    }

    public async Task<List<CmsMenuItemDto>> MenuAsync()
    {
        var rows = await db.CmsPages.AsNoTracking().Where(p => !p.System && p.PublishedJson != null).ToListAsync();
        return rows.Select(p => (p, c: Parse(p.PublishedJson)))
            .Where(x => Bool(x.c?["menu"]?["show"]))
            .Select(x => new CmsMenuItemDto(x.p.Slug, Str(x.c?["menu"]?["label"]) is { Length: > 0 } l ? l : TitleOf(x.p.Slug, x.c), Int(x.c?["menu"]?["order"])))
            .OrderBy(x => x.Order).ThenBy(x => x.Label).ToList();
    }

    // ---------------- Admin ----------------
    public async Task<List<CmsPageRowDto>> ListAsync()
    {
        var rows = await db.CmsPages.AsNoTracking().ToListAsync();
        var versions = await db.CmsVersions.AsNoTracking().GroupBy(v => v.PageId).Select(g => new { g.Key, N = g.Count() }).ToDictionaryAsync(x => x.Key, x => x.N);
        var list = new List<CmsPageRowDto>();
        foreach (var slug in SystemSlugs.Concat(rows.Where(r => !r.System).OrderBy(r => r.Slug).Select(r => r.Slug)))
        {
            var p = rows.FirstOrDefault(r => r.Slug == slug);
            var content = Parse(p?.DraftJson ?? p?.PublishedJson);
            var status = p?.PublishedJson == null ? (p?.DraftJson == null ? (SystemSlugs.Contains(slug) ? "Original" : "Draft") : "Draft, not published")
                : p.DraftJson != null && p.DraftJson != p.PublishedJson ? "Changes not published" : "Published";
            list.Add(new CmsPageRowDto(slug, SystemSlugs.Contains(slug), TitleOf(slug, content), status, p?.DraftAt, p?.DraftBy, p?.PublishedAt, p?.PublishedBy,
                Bool(content?["menu"]?["show"]), p == null ? 0 : versions.GetValueOrDefault(p.Id)));
        }
        return list;
    }

    public async Task<CmsPageDto> GetAsync(string slug, int adminId)
    {
        var p = await db.CmsPages.AsNoTracking().FirstOrDefaultAsync(x => x.Slug == slug);
        if (p == null && !SystemSlugs.Contains(slug)) throw new AppException("Page not found", 404);
        var (_, role) = await WhoAsync(db, adminId);
        return new CmsPageDto(slug, SystemSlugs.Contains(slug), Parse(p?.DraftJson ?? p?.PublishedJson), Parse(p?.PublishedJson), p?.DraftAt, p?.DraftBy,
            p?.PublishedAt, p?.PublishedBy, role == AdminRole.SuperAdmin);
    }

    public async Task<CmsPageDto> CreateAsync(CmsCreateRequest r, int adminId)
    {
        var slug = (r.Slug ?? "").Trim().ToLowerInvariant();
        if (slug.Length is < 2 or > 60 || !SlugRx.IsMatch(slug)) throw new AppException("Web address: 2 to 60 small letters, numbers and dashes (e.g. \"group-tours\").");
        if (SystemSlugs.Contains(slug) || await db.CmsPages.AnyAsync(x => x.Slug == slug)) throw new AppException("A page with this address already exists.");
        var title = (r.Title ?? "").Trim();
        if (title.Length == 0) throw new AppException("Give the page a title.");
        var (name, _) = await WhoAsync(db, adminId);
        var content = new JsonObject
        {
            ["title"] = title[..Math.Min(title.Length, 120)], ["seo"] = new JsonObject { ["title"] = title, ["description"] = "" },
            ["menu"] = new JsonObject { ["show"] = false, ["label"] = title, ["order"] = 10 },
            ["blocks"] = new JsonArray(new JsonObject { ["id"] = "b1", ["type"] = "text", ["title"] = title, ["body"] = "Write the page here.", ["width"] = "narrow" }),
        };
        db.CmsPages.Add(new CmsPage { Slug = slug, DraftJson = content.ToJsonString(), DraftAt = DateTime.UtcNow, DraftBy = name });
        await db.SaveChangesAsync();
        return await GetAsync(slug, adminId);
    }

    public async Task<CmsPageDto> SaveDraftAsync(string slug, CmsSaveRequest r, int adminId)
    {
        var json = Check(r.Content);
        var p = await db.CmsPages.FirstOrDefaultAsync(x => x.Slug == slug);
        if (p == null)
        {
            if (!SystemSlugs.Contains(slug)) throw new AppException("Page not found", 404);
            db.CmsPages.Add(p = new CmsPage { Slug = slug, System = true });
        }
        var (name, _) = await WhoAsync(db, adminId);
        p.DraftJson = json; p.DraftAt = DateTime.UtcNow; p.DraftBy = name;
        await db.SaveChangesAsync();
        return await GetAsync(slug, adminId);
    }

    /// <summary>Content must be a JSON object of a sensible size with no script in it (links: http(s), mailto, tel, / or #).</summary>
    private static string Check(JsonNode? content)
    {
        if (content is not JsonObject) throw new AppException("The page content is not valid.");
        var json = content.ToJsonString();
        if (json.Length > MaxJson) throw new AppException("This page is too big. Split it into two pages.");
        // The JSON writer stores "<" as <. Pages are shown as text, never as HTML, but scripts have no place in them.
        if (Regex.IsMatch(json, @"javascript:|(<|\\u003c)\s*script|\bon[a-z]+\s*=", RegexOptions.IgnoreCase)) throw new AppException("Scripts can't be added to pages.");
        return json;
    }

    private async Task<CmsPage> SuperAsync(string slug, int adminId)
    {
        var (_, role) = await WhoAsync(db, adminId);
        if (role != AdminRole.SuperAdmin) throw new AppException("Only a Super admin can publish, restore or delete pages.", 403);
        return await db.CmsPages.FirstOrDefaultAsync(x => x.Slug == slug) ?? throw new AppException("Nothing to publish yet: save a draft first.", 404);
    }

    public async Task<CmsPageDto> PublishAsync(string slug, int adminId)
    {
        var p = await SuperAsync(slug, adminId);
        if (p.DraftJson == null) throw new AppException("Nothing to publish yet: save a draft first.");
        var (name, _) = await WhoAsync(db, adminId);
        p.PublishedJson = p.DraftJson; p.PublishedAt = DateTime.UtcNow; p.PublishedBy = name;
        db.CmsVersions.Add(new CmsVersion { PageId = p.Id, Json = p.PublishedJson, PublishedAt = p.PublishedAt.Value, PublishedBy = name });
        await db.SaveChangesAsync();
        cache.Remove(SeoCacheKey);
        return await GetAsync(slug, adminId);
    }

    /// <summary>Back to the published copy (or, for a built-in page never published, the original).</summary>
    public async Task<CmsPageDto> DiscardAsync(string slug, int adminId)
    {
        var p = await db.CmsPages.FirstOrDefaultAsync(x => x.Slug == slug) ?? throw new AppException("No draft to discard.", 404);
        if (p.PublishedJson == null && !p.System) throw new AppException("This page was never published: delete it instead.");
        p.DraftJson = p.PublishedJson; p.DraftAt = null; p.DraftBy = null;
        await db.SaveChangesAsync();
        return await GetAsync(slug, adminId);
    }

    public async Task<List<CmsVersionDto>> VersionsAsync(string slug)
    {
        var p = await db.CmsPages.AsNoTracking().FirstOrDefaultAsync(x => x.Slug == slug);
        if (p == null) return [];
        var rows = await db.CmsVersions.AsNoTracking().Where(v => v.PageId == p.Id).OrderByDescending(v => v.Id).Take(100).ToListAsync();
        return rows.Select(v => { var c = Parse(v.Json); return new CmsVersionDto(v.Id, v.PublishedAt, v.PublishedBy, TitleOf(slug, c), (c?["blocks"] as JsonArray)?.Count ?? 0); }).ToList();
    }

    /// <summary>Puts an earlier published version into the draft (publish it to make it live again).</summary>
    public async Task<CmsPageDto> RestoreAsync(string slug, int versionId, int adminId)
    {
        var p = await SuperAsync(slug, adminId);
        var v = await db.CmsVersions.AsNoTracking().FirstOrDefaultAsync(x => x.Id == versionId && x.PageId == p.Id) ?? throw new AppException("Version not found", 404);
        var (name, _) = await WhoAsync(db, adminId);
        p.DraftJson = v.Json; p.DraftAt = DateTime.UtcNow; p.DraftBy = $"{name} (restored {v.PublishedAt:dd MMM yyyy HH:mm})";
        await db.SaveChangesAsync();
        return await GetAsync(slug, adminId);
    }

    public async Task DeleteAsync(string slug, int adminId)
    {
        var p = await SuperAsync(slug, adminId);
        if (p.System) throw new AppException("Built-in pages can't be deleted. Use \"Discard\" or restore an earlier version.");
        db.CmsVersions.RemoveRange(db.CmsVersions.Where(v => v.PageId == p.Id));
        db.CmsPages.Remove(p);
        await db.SaveChangesAsync();
        cache.Remove(SeoCacheKey);
    }

    /// <summary>Draft for the preview (admins only).</summary>
    public async Task<CmsPublicPageDto> PreviewAsync(string slug)
    {
        var p = await db.CmsPages.AsNoTracking().FirstOrDefaultAsync(x => x.Slug == slug);
        if (p == null && !SystemSlugs.Contains(slug)) throw new AppException("Page not found", 404);
        return new CmsPublicPageDto(slug, Parse(p?.DraftJson ?? p?.PublishedJson), p?.DraftAt ?? p?.PublishedAt, true);
    }

    // ---------------- SEO in the served HTML ----------------
    /// <summary>Path → (title, description, image) for the published pages, for search engines and link previews.</summary>
    public async Task<Dictionary<string, (string? Title, string? Description, string? Image)>> SeoAsync() =>
        (await cache.GetOrCreateAsync(SeoCacheKey, async e =>
        {
            e.AbsoluteExpirationRelativeToNow = TimeSpan.FromMinutes(10);
            var rows = await db.CmsPages.AsNoTracking().Where(p => p.PublishedJson != null && p.Slug != "_site").Select(p => new { p.Slug, p.PublishedJson }).ToListAsync();
            return rows.ToDictionary(r => PathOf(r.Slug), r =>
            {
                var c = Parse(r.PublishedJson);
                string? S(string k) => Str(c?["seo"]?[k]) is { Length: > 0 } v ? v : null;
                return (S("title") ?? TitleOf(r.Slug, c), S("description"), S("image"));
            });
        }))!;
}

/// <summary>Puts each published page's SEO title, description and picture into the HTML the server sends (search engines, WhatsApp / social previews).</summary>
public class CmsSeoMiddleware(RequestDelegate next, IWebHostEnvironment env)
{
    private static string? _shell;
    private static readonly Regex TitleRx = new("<title>.*?</title>", RegexOptions.Singleline);
    private static readonly Regex DescRx = new("<meta name=\"description\"[^>]*>", RegexOptions.Singleline);

    public async Task InvokeAsync(HttpContext ctx, CmsService cms)
    {
        var path = ctx.Request.Path.Value ?? "/";
        if (!HttpMethods.IsGet(ctx.Request.Method) || path.StartsWith("/api") || path.StartsWith("/uploads") || Path.HasExtension(path)
            || !(ctx.Request.Headers.Accept.ToString().Contains("text/html") || ctx.Request.Headers.Accept.Count == 0))
        { await next(ctx); return; }
        var seo = await cms.SeoAsync();
        var key = path.Length > 1 ? path.TrimEnd('/') : "/";
        var file = Path.Combine(env.WebRootPath ?? "", "index.html");
        if (!File.Exists(file)) { await next(ctx); return; }
        // Every page gets the brand name as its title (the brand setting); published pages their own SEO title, description and picture.
        seo.TryGetValue(key, out var s);
        _shell ??= await File.ReadAllTextAsync(file);
        var title = WebUtility.HtmlEncode(Brand.Fill(s.Title ?? Brand.Name));
        var html = TitleRx.Replace(_shell, $"<title>{title}</title>", 1);
        var tags = $"<meta property=\"og:title\" content=\"{title}\" />";
        if (s.Description != null)
        {
            var d = WebUtility.HtmlEncode(Brand.Fill(s.Description));
            html = DescRx.Replace(html, $"<meta name=\"description\" content=\"{d}\" />", 1);
            tags += $"<meta property=\"og:description\" content=\"{d}\" />";
        }
        if (s.Image != null) tags += $"<meta property=\"og:image\" content=\"{WebUtility.HtmlEncode(s.Image.StartsWith('/') ? $"{ctx.Request.Scheme}://{ctx.Request.Host}{s.Image}" : s.Image)}\" />";
        html = html.Replace("</head>", tags + "</head>");
        ctx.Response.ContentType = "text/html; charset=utf-8";
        ctx.Response.Headers.CacheControl = "no-cache";
        await ctx.Response.WriteAsync(html);
    }

    /// <summary>A new web build replaces index.html: read it again.</summary>
    public static void Reset() => _shell = null;
}

[ApiController]
public class CmsController(CmsService cms) : ControllerBase
{
    [HttpGet("api/cms/page/{slug}"), AllowAnonymous]
    public async Task<CmsPublicPageDto> Page(string slug, [FromQuery] string? preview = null) =>
        preview is "1" or "true" && User.IsInRole(nameof(UserRole.Admin)) ? await cms.PreviewAsync(slug) : await cms.PublicAsync(slug);

    [HttpGet("api/cms/menu"), AllowAnonymous] public Task<List<CmsMenuItemDto>> Menu() => cms.MenuAsync();
}

[ApiController]
[Route("api/admin/cms")]
[Authorize(Roles = nameof(UserRole.Admin))]
public class AdminCmsController(CmsService cms) : ControllerBase
{
    [HttpGet("pages")] public Task<List<CmsPageRowDto>> List() => cms.ListAsync();
    [HttpPost("pages")] public Task<CmsPageDto> Create(CmsCreateRequest r) => cms.CreateAsync(r, User.UserId());
    [HttpGet("pages/{slug}")] public Task<CmsPageDto> Get(string slug) => cms.GetAsync(slug, User.UserId());
    [HttpPut("pages/{slug}/draft")] public Task<CmsPageDto> Save(string slug, CmsSaveRequest r) => cms.SaveDraftAsync(slug, r, User.UserId());
    [HttpPost("pages/{slug}/publish")] public Task<CmsPageDto> Publish(string slug) => cms.PublishAsync(slug, User.UserId());
    [HttpPost("pages/{slug}/discard")] public Task<CmsPageDto> Discard(string slug) => cms.DiscardAsync(slug, User.UserId());
    [HttpGet("pages/{slug}/versions")] public Task<List<CmsVersionDto>> Versions(string slug) => cms.VersionsAsync(slug);
    [HttpPost("pages/{slug}/versions/{id:int}/restore")] public Task<CmsPageDto> Restore(string slug, int id) => cms.RestoreAsync(slug, id, User.UserId());
    [HttpDelete("pages/{slug}")] public async Task<IActionResult> Delete(string slug) { await cms.DeleteAsync(slug, User.UserId()); return NoContent(); }
}
