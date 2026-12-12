using System.Net;
using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>What "Copy from a website" found, ready to drop into the mini-site editor (pictures already copied onto our server).</summary>
public record MiniCopyResult(string Source, string Method, string? Title, string? Tagline, string? About, List<MiniHighlight> Highlights, List<MiniFaq> Faqs,
    List<MiniInfo> Infos, List<MiniScheduleItem> Schedule, List<MiniNotice> Notices, string? VenueName, string? VenueAddress, DateTime? EventStart, DateTime? EventEnd,
    string? ContactPhone, string? WhatsApp, string? WebsiteUrl, string? HeroImage, string? LogoUrl, List<string> Gallery, string? PrimaryColor, string? Note);
public record MiniCopyRequest(string? Url, string? Kind);

/// <summary>
/// "Copy from a website" (owner, 2 Dec 2026: "add copy from website option"): reads one public web page (safe fetch: public addresses only,
/// 2 MB, 15 s), takes its title, description, text, phone and pictures, lets the AI writer (feature "writer") sort the text into the
/// mini-site's boxes (only facts on the page; no invented prices or dates), else simple rules; copies up to 8 pictures onto our server
/// through the normal upload checks. Pages built in the browser by JavaScript give little text (the note says so).
/// </summary>
public class MiniSiteCopyService(UploadGuard guard, AiService ai, IWebHostEnvironment env, IConfiguration config, ILogger<MiniSiteCopyService> log)
{
    private static readonly HttpClient Http = new(SafeHttp.Handler(false)) { Timeout = TimeSpan.FromSeconds(15) };
    private const string Agent = "Mozilla/5.0 (compatible; Marketplace4Travel/1.0)";

    public async Task<MiniCopyResult> CopyAsync(int ownerId, string? url, string? kind)
    {
        if (string.IsNullOrWhiteSpace(url)) throw new AppException("Paste the website address.");
        url = url.Trim();
        if (!url.StartsWith("http", StringComparison.OrdinalIgnoreCase)) url = "https://" + url;
        if (!Uri.TryCreate(url, UriKind.Absolute, out var page) || page.Scheme is not ("http" or "https")) throw new AppException("Check the website address (e.g. https://example.com).");

        string html;
        try { html = await GetTextAsync(page); }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException or InvalidOperationException)
        { throw new AppException($"Couldn't open {page.Host}: {Short(e.Message)}"); }

        // ---- what the page says ----
        string? Meta(string name) => Decode(Regex.Match(html, $@"<meta[^>]+(?:property|name)\s*=\s*[""']{Regex.Escape(name)}[""'][^>]*content\s*=\s*[""']([^""']*)[""']", RegexOptions.IgnoreCase).Groups[1].Value)
                                     ?? Decode(Regex.Match(html, $@"<meta[^>]+content\s*=\s*[""']([^""']*)[""'][^>]*(?:property|name)\s*=\s*[""']{Regex.Escape(name)}[""']", RegexOptions.IgnoreCase).Groups[1].Value);
        var pageTitle = Decode(Regex.Match(html, @"<title[^>]*>(.*?)</title>", RegexOptions.IgnoreCase | RegexOptions.Singleline).Groups[1].Value);
        var ogTitle = Meta("og:title") ?? Meta("og:site_name");
        var desc = Meta("og:description") ?? Meta("description");
        var theme = Meta("theme-color");
        var text = Text(html);
        var phones = Regex.Matches(text + " " + html, @"(?:\+|00)\d[\d\s\-()]{7,16}\d").Select(m => Regex.Replace(m.Value, @"[^\d+]", "")).Where(p => p.Length is >= 10 and <= 15).Distinct().ToList();
        var wa = Regex.Match(html, @"(?:wa\.me/|api\.whatsapp\.com/send\?phone=)(\d{8,15})").Groups[1].Value;

        // pictures: og:image first, then big-looking images on the page (no icons, flags, sprites)
        var imgs = new List<string>();
        void Add(string? src)
        {
            if (string.IsNullOrWhiteSpace(src) || src.StartsWith("data:")) return;
            if (!Uri.TryCreate(page, WebUtility.HtmlDecode(src.Trim()), out var abs) || abs.Scheme is not ("http" or "https")) return;
            var s = abs.ToString();
            var path = abs.AbsolutePath.ToLowerInvariant();
            if (!Regex.IsMatch(path, @"\.(jpe?g|png|webp)$")) return;
            if (Regex.IsMatch(path, @"(icon|flag|sprite|pixel|avatar|emoji|badge|payment|visa|mastercard|loader|spinner|arrow|/en\.|/ar\.|/ru\.)")) return;
            if (!imgs.Contains(s)) imgs.Add(s);
        }
        Add(Meta("og:image")); Add(Meta("twitter:image"));
        foreach (Match m in Regex.Matches(html, @"url\(\s*[""']?([^""')]+\.(?:jpe?g|png|webp)[^""')]*)[""']?\s*\)", RegexOptions.IgnoreCase)) Add(m.Groups[1].Value);
        foreach (Match m in Regex.Matches(html, @"<img[^>]+?(?:data-src|data-lazy-src|src)\s*=\s*[""']([^""']+)[""']", RegexOptions.IgnoreCase)) Add(m.Groups[1].Value);
        var logoSrc = Regex.Match(html, @"<img[^>]+?src\s*=\s*[""']([^""']*logo[^""']*\.(?:png|jpe?g|webp))[""']", RegexOptions.IgnoreCase).Groups[1].Value;

        // ---- sort the text into the boxes: AI writer, else rules ----
        var cleanTitle = (ogTitle ?? pageTitle)?.Split(new[] { " | ", " – ", " - " }, StringSplitOptions.None)[0].Trim();
        JsonObject? j = null;
        var method = "rules";
        if (text.Length > 80)
        {
            try
            {
                j = await ai.JsonAsync("writer", ownerId,
                    "You fill a small one-page website from the text of an existing web page. Use ONLY facts that are in the text; never invent prices, dates, " +
                    "addresses, phone numbers or claims. Plain text, no HTML or markdown. Answer JSON with: title (≤80 chars), tagline (≤160), about (2-3 short " +
                    "paragraphs, ≤1200 chars), highlights (≤6 of {icon: one emoji, title ≤40, text ≤80}), faqs (≤6 of {q, a}), infos (≤6 of {title, text}: practical " +
                    "information such as how to reach, what is included, rules), schedule (≤20 of {day, time, title, text}: only for an event programme), notices " +
                    "(≤3 of {title, text}: announcements on the page), venueName, venueAddress, eventStart and eventEnd (ISO yyyy-MM-ddTHH:mm, only if the page states " +
                    "them), contactPhone. Leave a field empty when the page doesn't say it." + (kind == "Event" ? " This is an EVENT site." : " This is a PRODUCT / service site."),
                    $"Page: {page}\nTitle: {pageTitle}\nDescription: {desc}\n\n{Short(text, 9000)}", 2500,
                    simulated: () => Rules(cleanTitle, desc, text, phones));
                if (j != null) method = "ai";
            }
            catch (AppException e) { log.LogInformation("Copy from website: AI not used ({Why})", e.Message); }
        }
        j ??= Rules(cleanTitle, desc, text, phones);

        // ---- pictures onto our server ----
        var copied = new List<string>();
        foreach (var src in imgs.Take(12))
        {
            if (copied.Count >= 8) break;
            var mine = await CopyPictureAsync(src);
            if (mine != null) copied.Add(mine);
        }
        string? logo = string.IsNullOrEmpty(logoSrc) ? null : await CopyPictureAsync(new Uri(page, logoSrc).ToString());

        static string? S(JsonNode? n, int max) { var v = n?.GetValue<object>()?.ToString()?.Trim(); return string.IsNullOrWhiteSpace(v) ? null : v.Length > max ? v[..max] : v; }
        static DateTime? D(JsonNode? n) => DateTime.TryParse(n?.ToString(), out var d) && d.Year >= DateTime.UtcNow.Year - 1 ? d : null;
        List<T> L<T>(string key, Func<JsonNode, T?> f, int max) where T : class =>
            (j![key] as JsonArray)?.Where(x => x != null).Select(x => { try { return f(x!); } catch { return null; } }).Where(x => x != null).Take(max).Cast<T>().ToList() ?? [];

        var thin = text.Length < 400;
        var note = (method == "ai" ? "Sorted by the AI writer from the page's text. " : "Filled by simple rules (AI writer off or unavailable). ") +
                   (thin ? "This page builds its content in the browser, so only a little text could be read: check and add the rest by hand. " : "") +
                   $"{copied.Count} picture(s) copied. Please check everything before going live.";
        var title = S(j["title"], 120) ?? cleanTitle;
        return new MiniCopyResult(page.ToString(), method, title, S(j["tagline"], 200) ?? Short(desc, 200), S(j["about"], 4000),
            L<MiniHighlight>("highlights", x => S(x["title"], 80) is { } t ? new MiniHighlight(S(x["icon"], 8) ?? "✨", t, S(x["text"], 300)) : null, 6),
            L<MiniFaq>("faqs", x => S(x["q"], 200) is { } q ? new MiniFaq(q, S(x["a"], 1500) ?? "") : null, 8),
            L<MiniInfo>("infos", x => S(x["title"], 100) is { } t ? new MiniInfo(t, S(x["text"], 1500) ?? "") : null, 8),
            L<MiniScheduleItem>("schedule", x => S(x["title"], 150) is { } t ? new MiniScheduleItem(S(x["day"], 40), S(x["time"], 20), t, S(x["text"], 500)) : null, 30),
            L<MiniNotice>("notices", x => S(x["title"], 150) is { } t ? new MiniNotice(null, t, S(x["text"], 1500), "info") : null, 3),
            S(j["venueName"], 200), S(j["venueAddress"], 400), D(j["eventStart"]), D(j["eventEnd"]),
            S(j["contactPhone"], 40) ?? phones.FirstOrDefault(), string.IsNullOrEmpty(wa) ? null : "+" + wa, page.GetLeftPart(UriPartial.Authority) + "/",
            copied.FirstOrDefault(), logo, copied.Skip(1).ToList(), theme is { } t2 && Regex.IsMatch(t2, "^#[0-9a-fA-F]{6}$") ? t2 : null, note);
    }

    /// <summary>The rules when the AI writer can't: title / description / the page's first real paragraphs / a phone.</summary>
    private static JsonObject Rules(string? title, string? desc, string text, List<string> phones)
    {
        var paras = text.Split('\n').Select(p => p.Trim()).Where(p => p.Length >= 80 && p.Count(char.IsLetter) > p.Length / 2).Distinct().Take(3).ToList();
        return new JsonObject { ["title"] = title, ["tagline"] = desc, ["about"] = paras.Count > 0 ? string.Join("\n\n", paras) : desc, ["contactPhone"] = phones.FirstOrDefault() };
    }

    private async Task<string> GetTextAsync(Uri page)
    {
        using var req = new HttpRequestMessage(HttpMethod.Get, page);
        req.Headers.UserAgent.ParseAdd(Agent);
        req.Headers.Accept.ParseAdd("text/html,application/xhtml+xml");
        using var res = await Http.SendAsync(req, HttpCompletionOption.ResponseHeadersRead);
        if (!res.IsSuccessStatusCode) throw new HttpRequestException($"the site answered {(int)res.StatusCode}");
        var type = res.Content.Headers.ContentType?.MediaType ?? "";
        if (!type.Contains("html")) throw new HttpRequestException("that address is not a web page");
        var bytes = await ReadCappedAsync(res, SafeHttp.MaxResponseBytes);
        return Encoding.UTF8.GetString(bytes);
    }

    private async Task<string?> CopyPictureAsync(string src)
    {
        try
        {
            using var req = new HttpRequestMessage(HttpMethod.Get, src);
            req.Headers.UserAgent.ParseAdd(Agent);
            using var res = await Http.SendAsync(req, HttpCompletionOption.ResponseHeadersRead);
            if (!res.IsSuccessStatusCode) return null;
            var type = res.Content.Headers.ContentType?.MediaType ?? "";
            var ext = type switch { "image/jpeg" => ".jpg", "image/png" => ".png", "image/webp" => ".webp", _ => null };
            if (ext == null) return null;
            var bytes = await ReadCappedAsync(res, 8_000_000);
            if (bytes.Length < 8_000) return null; // icons and tiny pictures
            await using var ms = new MemoryStream(bytes);
            var file = new FormFile(ms, 0, bytes.Length, "file", "copied" + ext) { Headers = new HeaderDictionary(), ContentType = type };
            var u = await guard.CheckAsync(file, UploadAreas.Pictures, new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase) { [type] = ext },
                "Only JPG, PNG or WEBP pictures.", "Empty picture.", "Not a valid picture.");
            var month = DateTime.UtcNow.ToString("yyyyMM");
            var dir = Path.Combine(Path.GetFullPath(config["Uploads:Path"] ?? Path.Combine(env.ContentRootPath, "uploads")), month);
            Directory.CreateDirectory(dir);
            var name = Guid.NewGuid().ToString("N") + u.Ext;
            await File.WriteAllBytesAsync(Path.Combine(dir, name), u.Bytes);
            await guard.AcceptedAsync(u, $"{month}/{name}");
            return $"/uploads/{month}/{name}";
        }
        catch (Exception e) when (e is not OperationCanceledException) { log.LogInformation("Copy from website: picture skipped ({Src}: {Why})", src, Short(e.Message)); return null; }
    }

    private static async Task<byte[]> ReadCappedAsync(HttpResponseMessage res, long cap)
    {
        await using var s = await res.Content.ReadAsStreamAsync();
        using var ms = new MemoryStream();
        var buf = new byte[64 * 1024];
        int n;
        while ((n = await s.ReadAsync(buf)) > 0)
        {
            if (ms.Length + n > cap) throw new HttpRequestException("the page is too large");
            ms.Write(buf, 0, n);
        }
        return ms.ToArray();
    }

    /// <summary>Readable text of a page: scripts / styles / navigation dropped, blocks as lines.</summary>
    private static string Text(string html)
    {
        var s = Regex.Replace(html, @"<(script|style|noscript|svg|template|iframe)\b.*?</\1>", " ", RegexOptions.IgnoreCase | RegexOptions.Singleline);
        s = Regex.Replace(s, @"<!--.*?-->", " ", RegexOptions.Singleline);
        s = Regex.Replace(s, @"<(br|/p|/div|/li|/h[1-6]|/tr|/section|/article|/header|/footer)\b[^>]*>", "\n", RegexOptions.IgnoreCase);
        s = Regex.Replace(s, @"<[^>]+>", " ");
        s = WebUtility.HtmlDecode(s);
        s = Regex.Replace(s, @"[ \t ]+", " ");
        s = Regex.Replace(s, @"\s*\n\s*", "\n");
        return Regex.Replace(s, @"\n{2,}", "\n").Trim();
    }

    private static string? Decode(string? s) => string.IsNullOrWhiteSpace(s) ? null : WebUtility.HtmlDecode(Regex.Replace(s, @"\s+", " ")).Trim();
    private static string? Short(string? s, int n = 160) => s == null ? null : s.Length > n ? s[..n] : s;
}
