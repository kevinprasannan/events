using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>
/// Multilingual (owner, 29 Nov 2026: "multilingual possible? UAE requires Arabic, planning to expand Chinese also"; chose public + agency websites
/// first, AI draft + a reviewer, sellers' listings AI-translated and saved, Arabic + Chinese (Simplified) + Hindi). One row per text and language:
/// Kind "ui" = screen text (the sources come from the client build, wwwroot/i18n-source.json, made by client/scripts/i18n-extract.mjs from t('…')),
/// "page" = website content (CMS pages, collected by the admin screen), "listing" = sellers' listing texts (translated on first view, kept).
/// Status: missing (no text yet) → ai (AI draft, shown to visitors) → reviewed (checked by a person). Visitors never trigger AI on free text:
/// only by listing id, and only for texts the server reads from that listing.
/// </summary>
public class Translation
{
    public int Id { get; set; }
    public string Lang { get; set; } = "";
    public string Kind { get; set; } = "ui";
    public string Hash { get; set; } = "";
    public string Source { get; set; } = "";
    public string? Text { get; set; }
    public string Status { get; set; } = "missing";
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
    public string? UpdatedBy { get; set; }
}

public record TransRow(int Id, string Lang, string Kind, string Source, string? Text, string Status, DateTime UpdatedAt, string? UpdatedBy);
public record TransCounts(int Total, int Missing, int Ai, int Reviewed);
public record TransPage(List<TransRow> Items, int Total, Dictionary<string, TransCounts> Counts, bool AiOn, string? AiWhy);
public record TransEdit(string? Text, bool Reviewed);
public record TransCollect(string Kind, List<string> Texts);
public record TransRun(string Lang, string? Kind, int Max = 200);
public record TransRunResult(int Translated, int Left, string? Error);
/// <summary>Owner, 29 Nov 2026 ("disclaimer ok, develop all without cost"; chose Gemini + a free translator as backup, and the disclaimer bar
/// on every translated page, hidden once a page is reviewed, legal pages English-binding, admin on / off per language). Stored in
/// SiteSettings i18n.settings. FreeUrl = a LibreTranslate server (open source, e.g. http://127.0.0.1:5000 on the same machine) used when the
/// AI is off, not set up or over its daily limit; its optional key is encrypted (protector i18n-free-key).</summary>
public record I18nSettings(bool AutoFill = true, Dictionary<string, bool>? Notice = null, string? FreeUrl = null, string? FreeKeyProtected = null, bool FreeOn = true);
public record I18nSettingsView(bool AutoFill, Dictionary<string, bool> Notice, string? FreeUrl, bool FreeKeySet, bool FreeOn, bool AiOn, string? AiWhy);
public record I18nSettingsSave(bool AutoFill, Dictionary<string, bool>? Notice, string? FreeUrl, string? FreeKey, bool ClearFreeKey, bool FreeOn);
/// <summary>What visitors load: t = translations (screen + page texts), a = those still AI / free-translator drafts (not reviewed), n = show the "translated automatically" note.</summary>
public record I18nDict(Dictionary<string, string> T, List<string> A, bool N);

public class TranslationService(AppDbContext db, IMemoryCache cache, IWebHostEnvironment env, AiService ai, ILogger<TranslationService> log, IDataProtectionProvider protection, IHttpClientFactory http)
{
    public static readonly (string Code, string Name, string Native, bool Rtl)[] Langs =
        [("ar", "Arabic", "العربية", true), ("zh", "Chinese (Simplified)", "简体中文", false), ("hi", "Hindi", "हिन्दी", false)];
    public static bool Known(string? lang) => Langs.Any(l => l.Code == lang);
    public static string Hash(string s) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(s))).ToLowerInvariant();
    private static string CacheKey(string lang) => $"i18n.dict.{lang}";
    private void Forget() { foreach (var l in Langs) cache.Remove(CacheKey(l.Code)); }

    /// <summary>Screen texts + website content for one language (only those with a text). Cached 5 minutes.</summary>
    public async Task<I18nDict> DictAsync(string lang)
    {
        if (!Known(lang)) return new([], [], false);
        return (await cache.GetOrCreateAsync(CacheKey(lang), async e =>
        {
            e.AbsoluteExpirationRelativeToNow = TimeSpan.FromMinutes(5);
            var rows = await db.Set<Translation>().AsNoTracking().Where(t => t.Lang == lang && (t.Kind == "ui" || t.Kind == "page") && t.Text != null)
                .Select(t => new { t.Source, t.Text, t.Status }).ToListAsync();
            var d = new Dictionary<string, string>();
            foreach (var r in rows) d[r.Source] = r.Text!;
            var s = await SettingsAsync();
            return new I18nDict(d, rows.Where(r => r.Status != "reviewed").Select(r => r.Source).ToList(), s.Notice!.GetValueOrDefault(lang, true));
        }))!;
    }

    // ---------------- Settings ----------------
    public const string SettingsKey = "i18n.settings";
    private IDataProtector FreeKeyProtector => protection.CreateProtector("i18n-free-key");
    public async Task<I18nSettings> SettingsAsync()
    {
        var v = await db.SiteSettings.AsNoTracking().Where(x => x.Key == SettingsKey).Select(x => x.Value).FirstOrDefaultAsync();
        var st = (v != null ? Json.Deserialize<I18nSettings>(v) : null) ?? new I18nSettings();
        var notice = Langs.ToDictionary(l => l.Code, l => st.Notice?.GetValueOrDefault(l.Code, true) ?? true);
        return st with { Notice = notice };
    }
    public async Task<I18nSettingsView> SettingsViewAsync()
    {
        var st = await SettingsAsync();
        var (_, why) = await ai.CheckAsync("translate", null);
        return new I18nSettingsView(st.AutoFill, st.Notice!, st.FreeUrl, !string.IsNullOrEmpty(st.FreeKeyProtected), st.FreeOn, why == null, why);
    }
    public async Task<I18nSettingsView> SaveSettingsAsync(I18nSettingsSave r)
    {
        var cur = await SettingsAsync();
        var url = string.IsNullOrWhiteSpace(r.FreeUrl) ? null : r.FreeUrl.Trim().TrimEnd('/');
        if (url != null && !(Uri.TryCreate(url, UriKind.Absolute, out var u) && (u.Scheme == "http" || u.Scheme == "https")))
            throw new AppException("The free translator address must start with http:// or https://");
        var key = r.ClearFreeKey ? null : !string.IsNullOrWhiteSpace(r.FreeKey) ? FreeKeyProtector.Protect(r.FreeKey.Trim()) : cur.FreeKeyProtected;
        var notice = Langs.ToDictionary(l => l.Code, l => r.Notice?.GetValueOrDefault(l.Code, true) ?? true);
        var row = await db.SiteSettings.FirstOrDefaultAsync(x => x.Key == SettingsKey);
        if (row == null) db.SiteSettings.Add(row = new SiteSetting { Key = SettingsKey });
        row.Value = Json.Serialize(new I18nSettings(r.AutoFill, notice, url, key, r.FreeOn));
        await db.SaveChangesAsync();
        Forget();
        return await SettingsViewAsync();
    }

    /// <summary>Tries the free translator with one short text (admin "Test").</summary>
    public async Task<string> TestFreeAsync(string lang)
    {
        var res = await FreeAsync(Known(lang) ? lang : "ar", ["Book now"], await SettingsAsync());
        return res?[0] is { Length: > 0 } t ? $"OK: \"Book now\" → \"{t}\"" : throw new AppException("The free translator did not answer. Check the address (and key), and that it has this language.");
    }

    /// <summary>Screen-text sources shipped with the client build.</summary>
    public List<string> UiSources()
    {
        try
        {
            var file = Path.Combine(env.WebRootPath ?? "", "i18n-source.json");
            if (!File.Exists(file)) return [];
            return System.Text.Json.JsonSerializer.Deserialize<List<string>>(File.ReadAllText(file)) ?? [];
        }
        catch (Exception ex) { log.LogWarning(ex, "i18n-source.json could not be read"); return []; }
    }

    /// <summary>Adds rows (status missing) for texts not yet known, for every language.</summary>
    public async Task<int> EnsureAsync(string kind, IEnumerable<string> texts)
    {
        var list = texts.Select(t => t.Trim()).Where(t => t.Length is > 0 and <= 4000).Distinct().ToList();
        if (list.Count == 0) return 0;
        var hashes = list.ToDictionary(Hash, t => t);
        var have = (await db.Set<Translation>().AsNoTracking().Where(t => t.Kind == kind && hashes.Keys.Contains(t.Hash)).Select(t => new { t.Lang, t.Hash }).ToListAsync())
            .Select(x => (x.Lang, x.Hash)).ToHashSet();
        var added = 0;
        foreach (var (h, src) in hashes)
            foreach (var l in Langs)
                if (!have.Contains((l.Code, h))) { db.Set<Translation>().Add(new Translation { Lang = l.Code, Kind = kind, Hash = h, Source = src }); added++; }
        if (added > 0) await db.SaveChangesAsync();
        return added;
    }

    public async Task<TransPage> ListAsync(string lang, string? kind, string? status, string? q, int page)
    {
        await EnsureAsync("ui", UiSources());
        var rows = db.Set<Translation>().AsNoTracking().Where(t => t.Lang == lang);
        if (!string.IsNullOrWhiteSpace(kind)) rows = rows.Where(t => t.Kind == kind);
        if (!string.IsNullOrWhiteSpace(status)) rows = rows.Where(t => t.Status == status);
        if (!string.IsNullOrWhiteSpace(q)) rows = rows.Where(t => t.Source.Contains(q) || (t.Text != null && t.Text.Contains(q)));
        var total = await rows.CountAsync();
        var items = await rows.OrderBy(t => t.Status == "missing" ? 0 : t.Status == "ai" ? 1 : 2).ThenBy(t => t.Kind).ThenBy(t => t.Id).Skip(Math.Max(0, page - 1) * 100).Take(100)
            .Select(t => new TransRow(t.Id, t.Lang, t.Kind, t.Source, t.Text, t.Status, t.UpdatedAt, t.UpdatedBy)).ToListAsync();
        var counts = (await db.Set<Translation>().AsNoTracking().GroupBy(t => new { t.Lang, t.Status }).Select(g => new { g.Key.Lang, g.Key.Status, N = g.Count() }).ToListAsync())
            .GroupBy(x => x.Lang).ToDictionary(g => g.Key, g => new TransCounts(g.Sum(x => x.N), g.Where(x => x.Status == "missing").Sum(x => x.N), g.Where(x => x.Status == "ai").Sum(x => x.N), g.Where(x => x.Status == "reviewed").Sum(x => x.N)));
        var (_, why) = await ai.CheckAsync("translate", null);
        return new TransPage(items, total, counts, why == null, why);
    }

    public async Task<TransRow> EditAsync(int id, TransEdit e, string by)
    {
        var t = await db.Set<Translation>().FirstOrDefaultAsync(x => x.Id == id) ?? throw new AppException("Not found.", 404);
        var text = e.Text?.Trim();
        if (text is { Length: > 4000 }) throw new AppException("Too long (4,000 characters at most).");
        if (text != null && Regex.IsMatch(text, @"<\s*/?\s*script", RegexOptions.IgnoreCase)) throw new AppException("No scripts in a translation.");
        t.Text = string.IsNullOrEmpty(text) ? null : text;
        t.Status = t.Text == null ? "missing" : e.Reviewed ? "reviewed" : "ai";
        t.UpdatedAt = DateTime.UtcNow; t.UpdatedBy = by;
        await db.SaveChangesAsync();
        Forget();
        return new TransRow(t.Id, t.Lang, t.Kind, t.Source, t.Text, t.Status, t.UpdatedAt, t.UpdatedBy);
    }

    /// <summary>AI drafts for missing rows of one language (batches of 40), up to max. Never overwrites a person's text.</summary>
    public async Task<TransRunResult> RunAsync(string lang, string? kind, int max, string by)
    {
        if (!Known(lang)) throw new AppException("Unknown language.");
        if (kind is null or "ui") await EnsureAsync("ui", UiSources());
        var q = db.Set<Translation>().Where(t => t.Lang == lang && t.Status == "missing");
        if (!string.IsNullOrWhiteSpace(kind)) q = q.Where(t => t.Kind == kind);
        var todo = await q.OrderBy(t => t.Id).Take(Math.Clamp(max, 1, 1000)).ToListAsync();
        var done = 0; string? error = null;
        foreach (var batch in todo.Chunk(40))
        {
            var (res, engine) = await TranslateAsync(lang, batch.Select(b => b.Source).ToList());
            if (res == null) { error = "Neither the AI nor the free translator is available (switched off, not set up or over the daily limit). Try again later or translate by hand."; break; }
            for (var i = 0; i < batch.Length; i++)
                if (res[i] is { Length: > 0 } txt) { batch[i].Text = txt; batch[i].Status = "ai"; batch[i].UpdatedAt = DateTime.UtcNow; batch[i].UpdatedBy = $"{engine} ({by})"; done++; }
            await db.SaveChangesAsync();
        }
        Forget();
        var left = await db.Set<Translation>().CountAsync(t => t.Lang == lang && t.Status == "missing" && (kind == null || t.Kind == kind));
        return new TransRunResult(done, left, error);
    }

    /// <summary>AI first; when it can't (off, not set up, over the limit, failed), the free translator. Null = neither.</summary>
    private async Task<(List<string?>? Texts, string Engine)> TranslateAsync(string lang, List<string> texts)
    {
        var (_, why) = await ai.CheckAsync("translate", null);
        if (why == null)
        {
            var a = await AiTranslateAsync(lang, texts);
            if (a != null) return (a, "AI");
            // One answer that couldn't be read (seen on live: "no JSON in the answer") → try again in two halves before the free translator.
            if (texts.Count > 1)
            {
                var half = texts.Count / 2;
                var a1 = await AiTranslateAsync(lang, texts[..half]);
                var a2 = a1 != null ? await AiTranslateAsync(lang, texts[half..]) : null;
                if (a1 != null && a2 != null) return ([.. a1, .. a2], "AI");
            }
        }
        var st = await SettingsAsync();
        var f = st.FreeOn && st.FreeUrl != null ? await FreeAsync(lang, texts, st) : null;
        return (f, "Free translator");
    }

    /// <summary>LibreTranslate: POST {url}/translate {q: [...], source: "en", target, format: "text", api_key?} → {translatedText: [...]}.</summary>
    private async Task<List<string?>?> FreeAsync(string lang, List<string> texts, I18nSettings st)
    {
        if (st.FreeUrl == null) return null;
        string? key = null;
        if (!string.IsNullOrEmpty(st.FreeKeyProtected)) { try { key = FreeKeyProtector.Unprotect(st.FreeKeyProtected); } catch { } }
        var client = http.CreateClient("i18n-free");
        client.Timeout = TimeSpan.FromSeconds(60);
        // Newer LibreTranslate names Simplified Chinese "zh-Hans", older ones "zh".
        foreach (var target in lang == "zh" ? new[] { "zh-Hans", "zh" } : [lang])
        {
            try
            {
                var body = new JsonObject { ["q"] = new JsonArray(texts.Select(t => (JsonNode)JsonValue.Create(t)!).ToArray()), ["source"] = "en", ["target"] = target, ["format"] = "text" };
                if (key != null) body["api_key"] = key;
                using var resp = await client.PostAsync(st.FreeUrl + "/translate", new StringContent(body.ToJsonString(), Encoding.UTF8, "application/json"));
                if (!resp.IsSuccessStatusCode) continue;
                var node = JsonNode.Parse(await resp.Content.ReadAsStringAsync());
                if (node?["translatedText"] is JsonArray arr && arr.Count == texts.Count)
                    return [.. arr.Select(x => x?.GetValue<string>()?.Trim())];
            }
            catch (Exception ex) { log.LogWarning(ex, "Free translator failed"); return null; }
        }
        return null;
    }

    /// <summary>Asks the AI to translate a list (same order back). Null = AI unavailable.</summary>
    private async Task<List<string?>?> AiTranslateAsync(string lang, List<string> texts)
    {
        var name = Langs.First(l => l.Code == lang).Name;
        var input = new JsonObject { ["items"] = new JsonArray(texts.Select((t, i) => (JsonNode)new JsonObject { ["i"] = i, ["t"] = t }).ToArray()) };
        var system = $"You translate the user interface and travel content of Marketplace4Travel, a B2B travel marketplace for travel agencies, from English into {name}. " +
            "Use natural, polite business wording a travel agent in that market would use. Keep placeholders like {name} or {0} exactly as they are, keep numbers, " +
            "currency codes, flight numbers, airport codes, brand names (Marketplace4Travel, MP4, WhatsApp, Razorpay) and URLs unchanged. Do not add explanations. " +
            "Answer only JSON: {\"items\":[{\"i\":0,\"t\":\"translation\"}]} with every i from the input.";
        try
        {
            var obj = await ai.JsonAsync("translate", null, system, input.ToJsonString(), Math.Min(8000, 400 + texts.Sum(t => t.Length) * 4),
                () => new JsonObject { ["items"] = new JsonArray(texts.Select((t, i) => (JsonNode)new JsonObject { ["i"] = i, ["t"] = $"[{lang}] {t}" }).ToArray()) });
            if (obj?["items"] is not JsonArray arr) return null;
            var outList = new List<string?>(new string?[texts.Count]);
            foreach (var n in arr)
                if (n is JsonObject o && o["i"]?.GetValue<int>() is int i && i >= 0 && i < texts.Count) outList[i] = o["t"]?.GetValue<string>()?.Trim();
            return outList;
        }
        catch (AppException) { return null; }
        catch (Exception ex) { log.LogWarning(ex, "AI translation failed"); return null; }
    }

    /// <summary>The background fill (setting "Fill missing texts automatically"): up to 400 a language a run.</summary>
    public async Task AutoFillAsync()
    {
        var st = await SettingsAsync();
        if (!st.AutoFill) return;
        await EnsureAsync("ui", UiSources());
        foreach (var l in Langs)
            if (await db.Set<Translation>().AnyAsync(t => t.Lang == l.Code && t.Status == "missing" && t.Kind != "listing"))
            {
                var r = await RunAsync(l.Code, null, 400, "automatic");
                if (r.Error != null) continue; // one language failing never stops the others
            }
    }

    // ---------------- Listings ----------------
    private static readonly Regex Skip = new(@"^(https?://|/|data:)|^[A-Z0-9_\-:./ ]{1,12}$|^\d[\d\s.,:/\-]*$|^[a-z][a-zA-Z0-9]*$", RegexOptions.Compiled);
    private static readonly HashSet<string> SkipKeys = new(StringComparer.OrdinalIgnoreCase)
        { "id", "image", "images", "photo", "photos", "url", "link", "icon", "code", "currency", "date", "time", "from", "to", "start", "end", "type", "kind", "unit", "key", "flightNumber", "pnr", "email", "phone" };

    /// <summary>The visible texts of a listing: title, description and text values of its details (private seller fields left out).</summary>
    public static List<string> ListingTexts(Inventory i)
    {
        var list = new List<string> { i.Title };
        if (!string.IsNullOrWhiteSpace(i.Description)) list.Add(i.Description);
        void Walk(JsonNode? n, string? key)
        {
            switch (n)
            {
                case JsonObject o: foreach (var kv in o) if (!MarketService.PrivateAttributes.Contains(kv.Key)) Walk(kv.Value, kv.Key); break;
                case JsonArray a: foreach (var x in a) Walk(x, key); break;
                case JsonValue v when v.TryGetValue<string>(out var s):
                    s = s.Trim();
                    if (s.Length is >= 3 and <= 2000 && s.Any(char.IsLetter) && !Skip.IsMatch(s) && (key == null || !SkipKeys.Contains(key))) list.Add(s);
                    break;
            }
        }
        foreach (var json in new[] { i.AttributesJson, i.PackageJson, i.CruiseJson, i.EventJson, i.VisaJson, i.HotelJson })
        {
            if (string.IsNullOrWhiteSpace(json)) continue;
            try { Walk(JsonNode.Parse(json), null); } catch { }
        }
        return list.Distinct().Take(400).ToList();
    }

    /// <summary>A listing's texts in a language: saved ones, the missing ones translated now (and saved). AI unavailable = what is saved.</summary>
    public async Task<Dictionary<string, string>> ListingAsync(int id, string lang, bool loggedIn)
    {
        if (!Known(lang)) return [];
        var inv = await db.Inventories.AsNoTracking().FirstOrDefaultAsync(x => x.Id == id) ?? throw new AppException("Not found.", 404);
        if (inv.Status != InventoryStatus.Active || (!loggedIn && inv.Visibility == Visibility.Private)) throw new AppException("Not found.", 404);
        var texts = ListingTexts(inv);
        var hashes = texts.ToDictionary(Hash, t => t);
        var rows = await db.Set<Translation>().Where(t => t.Lang == lang && t.Kind == "listing" && hashes.Keys.Contains(t.Hash)).ToListAsync();
        var have = rows.Where(r => r.Text != null).ToDictionary(r => r.Source, r => r.Text!);
        var missing = texts.Where(t => !have.ContainsKey(t)).ToList();
        if (missing.Count > 0)
        {
            foreach (var batch in missing.Chunk(40))
            {
                var (res, engine) = await TranslateAsync(lang, [.. batch]);
                if (res == null) break;
                for (var k = 0; k < batch.Length; k++)
                {
                    if (res[k] is not { Length: > 0 } txt) continue;
                    var h = Hash(batch[k]);
                    var row = rows.FirstOrDefault(r => r.Hash == h);
                    if (row == null) { row = new Translation { Lang = lang, Kind = "listing", Hash = h, Source = batch[k] }; db.Set<Translation>().Add(row); rows.Add(row); }
                    row.Text = txt; row.Status = "ai"; row.UpdatedAt = DateTime.UtcNow; row.UpdatedBy = engine;
                    have[batch[k]] = txt;
                }
                await db.SaveChangesAsync();
            }
        }
        return have;
    }
}

[ApiController]
[Route("api")]
public class TranslationsController(TranslationService svc, AppDbContext db) : ControllerBase
{
    /// <summary>The languages on offer (English is the source).</summary>
    [HttpGet("i18n/langs")]
    public object Langs() => TranslationService.Langs.Select(l => new { code = l.Code, name = l.Name, native = l.Native, rtl = l.Rtl });

    /// <summary>Screen texts + website content in one language (no login).</summary>
    [HttpGet("i18n/{lang}")]
    public async Task<IActionResult> Dict(string lang)
    {
        Response.Headers.CacheControl = "public, max-age=300";
        return Ok(await svc.DictAsync(lang));
    }

    /// <summary>A listing's texts in a language (translated on first view, then saved). Rate limited per IP.</summary>
    [HttpGet("i18n/listing/{id:int}"), EnableRateLimiting("places")]
    public Task<Dictionary<string, string>> Listing(int id, [FromQuery] string lang) => svc.ListingAsync(id, lang, User.Identity?.IsAuthenticated == true);

    [Authorize(Roles = nameof(UserRole.Admin)), HttpGet("admin/i18n")]
    public Task<TransPage> List([FromQuery] string lang = "ar", [FromQuery] string? kind = null, [FromQuery] string? status = null, [FromQuery] string? q = null, [FromQuery] int page = 1) =>
        svc.ListAsync(lang, kind, status, q, page);

    [Authorize(Roles = nameof(UserRole.Admin)), HttpPut("admin/i18n/{id:int}")]
    public async Task<TransRow> Edit(int id, TransEdit e) => await svc.EditAsync(id, e, await Name());

    /// <summary>Website texts (CMS pages, defaults) sent by the admin screen so they can be translated.</summary>
    [Authorize(Roles = nameof(UserRole.Admin)), HttpPost("admin/i18n/collect")]
    public async Task<IActionResult> Collect(TransCollect c)
    {
        if (c.Kind != "page" || c.Texts.Count > 5000) throw new AppException("Send up to 5,000 website texts.");
        return Ok(new { added = await svc.EnsureAsync("page", c.Texts), message = "Website texts collected" });
    }

    [Authorize(Roles = nameof(UserRole.Admin)), HttpGet("admin/i18n/settings")]
    public Task<I18nSettingsView> Settings() => svc.SettingsViewAsync();

    [Authorize(Roles = nameof(UserRole.Admin)), HttpPut("admin/i18n/settings")]
    public async Task<IActionResult> SaveSettings(I18nSettingsSave r)
    {
        if (await db.Users.AsNoTracking().Where(u => u.Id == User.UserId()).Select(u => u.AdminRole).FirstOrDefaultAsync() is not (null or AdminRole.SuperAdmin))
            return StatusCode(403, new { message = "Only a Super admin can change the translation settings." });
        return Ok(await svc.SaveSettingsAsync(r));
    }

    [Authorize(Roles = nameof(UserRole.Admin)), HttpPost("admin/i18n/settings/test")]
    public async Task<IActionResult> TestFree([FromQuery] string lang = "ar") => Ok(new { message = await svc.TestFreeAsync(lang) });

    [Authorize(Roles = nameof(UserRole.Admin)), HttpPost("admin/i18n/translate")]
    public async Task<TransRunResult> Run(TransRun r) => await svc.RunAsync(r.Lang, r.Kind, r.Max, await Name());

    private async Task<string> Name() => await db.Users.AsNoTracking().Where(u => u.Id == User.UserId()).Select(u => u.AgencyName).FirstOrDefaultAsync() ?? "Admin";
}

/// <summary>Fills missing translations in the background (setting "Fill missing texts automatically", on): every 30 minutes, AI first,
/// the free translator as backup.</summary>
public class TranslationJob(IServiceScopeFactory scopes, ILogger<TranslationJob> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        try { await Task.Delay(TimeSpan.FromMinutes(2), ct); } catch (OperationCanceledException) { return; }
        while (!ct.IsCancellationRequested)
        {
            try { using var scope = scopes.CreateScope(); await scope.ServiceProvider.GetRequiredService<TranslationService>().AutoFillAsync(); }
            catch (Exception ex) { log.LogWarning(ex, "Translation auto-fill failed"); }
            try { await Task.Delay(TimeSpan.FromMinutes(30), ct); } catch (OperationCanceledException) { return; }
        }
    }
}
