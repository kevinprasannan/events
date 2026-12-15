using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Anthropic;
using Anthropic.Models.Messages;
using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>
/// AI in the product (owner, 23 Nov 2026: "want to use AI based applications in this product"; chose AI search & requests, a listing /
/// package writer, an agent assistant and AI for suppliers & admin, with both providers and admin choosing per feature).
/// One layer for every AI feature: provider (Gemini or Claude) and model per feature, on/off, daily limits per agency and in total,
/// every call logged (AiUsages). The Claude key is stored encrypted here; Gemini uses the key in Keys & Gateways.
/// When a feature is off, over its limit, has no key or the provider fails, callers fall back to the normal screens.
/// `Ai:Simulated=true` (tests) answers with simple rules instead of calling a provider.
/// </summary>
public class AiUsage
{
    public long Id { get; set; }
    public int? UserId { get; set; }
    public string Feature { get; set; } = "";
    public string Provider { get; set; } = "";
    public string Model { get; set; } = "";
    public bool Ok { get; set; }
    public int InputTokens { get; set; }
    public int OutputTokens { get; set; }
    public string? Error { get; set; }
    public DateTime At { get; set; } = DateTime.UtcNow;
    /// <summary>How an agency's request was paid while "bookings earn free AI" is on: "free" (today's free quota), "credit" (earned from bookings)
    /// or "wallet" (Wallet & Services). Null = not charged (switched off, admin, failed call).</summary>
    public string? PaidWith { get; set; }
}

public record AiFeatureDto(string Key, string Label, string Description, bool Enabled, string Provider, string Model, int PerAgencyDaily, int TotalDaily, int UsedToday);
public record AiSettingsDto(List<AiFeatureDto> Features, bool ClaudeKeySet, string? ClaudeKeyLast4, bool GeminiKeySet, bool Simulated, string? GeminiKeyLast4 = null,
    bool OpenAiKeySet = false, string? OpenAiKeyLast4 = null);
/// <summary>Both AI keys live on this screen (owner, 23 Nov 2026: "why segregate ... gateways different"): the Gemini key is saved in the same encrypted key store the scanner uses.</summary>
public record AiSettingsUpdate(List<AiFeatureDto> Features, string? ClaudeKey, bool ClearClaudeKey, string? GeminiKey = null, bool ClearGeminiKey = false,
    string? OpenAiKey = null, bool ClearOpenAiKey = false);
public record AiUsageRow(DateTime At, string Feature, string Provider, string Model, bool Ok, int InputTokens, int OutputTokens, string? Agency, string? Error, string? PaidWith = null);

public class AiService(AppDbContext db, IHttpClientFactory http, IDataProtectionProvider protection, PlatformKeyStore keys, IOptions<OcrOptions> ocr,
    IConfiguration config, ILogger<AiService> log, AiCreditService credits)
{
    public static readonly (string Key, string Label, string Description)[] Features =
    [
        ("search", "AI search & requests", "Agents type what they need in plain words (or paste a client's message): the search filters or a product request are filled in."),
        ("writer", "AI listing & package writer", "Sellers get descriptions, itineraries, inclusions and FAQs drafted from a few lines."),
        ("assistant", "AI agent assistant", "A chat that answers from the agency's own bookings, payments, visas and requests."),
        ("insights", "AI for suppliers & admin", "Price suggestions, summaries of reviews and complaints, unusual patterns flagged."),
        ("support", "AI support answers", $"Answers agencies' and visitors' support questions from {Brand.Name}'s own help articles, FAQ and website pages (support chat, Ask Sakha (payment help), the website help bubble, tickets), with the sources it used."),
        ("translate", "AI translation", "Arabic / Chinese / Hindi drafts of the website texts for your reviewer, and sellers' listings translated for visitors (saved, so each text is translated once)."),
    ];
    public const string DefaultClaudeModel = "claude-opus-5-5";
    public const string DefaultGeminiModel = "gemini-2.5-flash";
    /// <summary>ChatGPT (OpenAI), added 23 Nov 2026 (owner: "add chat gpt also").</summary>
    public const string DefaultOpenAiModel = "gpt-4o-mini";
    private IDataProtector OpenAiProtector => protection.CreateProtector("ai-openai-key");
    private IDataProtector Protector => protection.CreateProtector("ai-claude-key");
    public bool Simulated => config.GetValue("Ai:Simulated", false);

    // ---------------- Settings ----------------
    public async Task<AiSettingsDto> SettingsAsync()
    {
        var s = await db.SiteSettings.AsNoTracking().Where(x => x.Key.StartsWith("ai.")).ToDictionaryAsync(x => x.Key, x => x.Value);
        string G(string k, string d) => s.TryGetValue(k, out var v) ? v : d;
        var since = DateTime.UtcNow.Date;
        var used = await db.AiUsages.AsNoTracking().Where(u => u.At >= since && u.Ok).GroupBy(u => u.Feature).Select(g => new { g.Key, N = g.Count() }).ToDictionaryAsync(x => x.Key, x => x.N);
        var list = Features.Select(f => new AiFeatureDto(f.Key, f.Label, f.Description, G($"ai.{f.Key}.enabled", "true") == "true",
            G($"ai.{f.Key}.provider", "Gemini"), G($"ai.{f.Key}.model", ""), int.TryParse(G($"ai.{f.Key}.perAgency", "30"), out var a) ? a : 30,
            int.TryParse(G($"ai.{f.Key}.total", "2000"), out var t) ? t : 2000, used.GetValueOrDefault(f.Key))).ToList();
        var key = ClaudeKey(s);
        var gk = GeminiKey();
        var ok = OpenAiKey(s);
        return new AiSettingsDto(list, key != null, key?.Length > 4 ? key[^4..] : null, !string.IsNullOrWhiteSpace(gk), Simulated, gk?.Length > 4 ? gk[^4..] : null,
            ok != null, ok?.Length > 4 ? ok[^4..] : null);
    }

    public async Task SaveSettingsAsync(AiSettingsUpdate u)
    {
        var values = new Dictionary<string, string>();
        foreach (var f in u.Features.Where(f => Features.Any(x => x.Key == f.Key)))
        {
            values[$"ai.{f.Key}.enabled"] = f.Enabled ? "true" : "false";
            values[$"ai.{f.Key}.provider"] = f.Provider is "Claude" or "Gemini" or "OpenAI" ? f.Provider : "Gemini";
            values[$"ai.{f.Key}.model"] = Regex.IsMatch(f.Model ?? "", @"^[a-z0-9.\-]{0,60}$") ? f.Model ?? "" : "";
            values[$"ai.{f.Key}.perAgency"] = Math.Clamp(f.PerAgencyDaily, 0, 10000).ToString();
            values[$"ai.{f.Key}.total"] = Math.Clamp(f.TotalDaily, 0, 1000000).ToString();
        }
        // The Gemini key: checked, then saved in the shared key store (Keys & Gateways keeps the scanner's engine / model).
        if (u.ClearGeminiKey) await keys.SaveAsync(new PlatformKeysUpdate(null, null, null, null, null, null, null, null, null, "", null));
        else if (!string.IsNullOrWhiteSpace(u.GeminiKey))
        {
            if (!Simulated && await PlatformKeyStore.TestGeminiAsync(http, u.GeminiKey.Trim()) is { } problem) throw new AppException($"Gemini key: {problem}");
            await keys.SaveAsync(new PlatformKeysUpdate(null, null, null, null, null, null, null, null, null, u.GeminiKey.Trim(), null));
        }
        if (u.ClearOpenAiKey) values["ai.openaiKey"] = "";
        else if (!string.IsNullOrWhiteSpace(u.OpenAiKey)) values["ai.openaiKey"] = OpenAiProtector.Protect(u.OpenAiKey.Trim());
        if (u.ClearClaudeKey) values["ai.claudeKey"] = "";
        else if (!string.IsNullOrWhiteSpace(u.ClaudeKey)) values["ai.claudeKey"] = Protector.Protect(u.ClaudeKey.Trim());
        var rows = await db.SiteSettings.Where(x => values.Keys.Contains(x.Key)).ToListAsync();
        foreach (var (k, v) in values)
        {
            var row = rows.FirstOrDefault(r => r.Key == k);
            if (row == null) db.SiteSettings.Add(new SiteSetting { Key = k, Value = v }); else row.Value = v;
        }
        await db.SaveChangesAsync();
    }

    private string? ClaudeKey(Dictionary<string, string> s)
    {
        if (s.TryGetValue("ai.claudeKey", out var enc) && !string.IsNullOrEmpty(enc)) { try { return Protector.Unprotect(enc); } catch { /* key ring changed */ } }
        var env = config["Ai:Claude:ApiKey"];
        return string.IsNullOrWhiteSpace(env) ? null : env;
    }
    private string? OpenAiKey(Dictionary<string, string> s)
    {
        if (s.TryGetValue("ai.openaiKey", out var enc) && !string.IsNullOrEmpty(enc)) { try { return OpenAiProtector.Unprotect(enc); } catch { /* key ring changed */ } }
        var env = config["Ai:OpenAI:ApiKey"];
        return string.IsNullOrWhiteSpace(env) ? null : env;
    }
    private string? GeminiKey() => keys.Ocr(ocr.Value).Gemini.ApiKey is { Length: > 0 } k ? k : null;

    /// <summary>
    /// Text embeddings for the support knowledge search (owner, 30 Nov 2026: RAG for support free-text replies; chose hybrid search).
    /// Gemini (`gemini-embedding-001`, 768 numbers per text, batches of 100), task "document" or "query". Null = not available (no Gemini key,
    /// failed); the search then uses keywords alone. `Ai:Simulated=true` = a stable made-up embedding (hashed words), for tests.
    /// </summary>
    public async Task<List<float[]>?> EmbedAsync(List<string> texts, bool query)
    {
        if (texts.Count == 0) return [];
        if (Simulated) return [.. texts.Select(SimEmbed)];
        var key = GeminiKey();
        if (key == null) return null;
        var all = new List<float[]>();
        foreach (var batch in texts.Chunk(100))
        {
            var body = new
            {
                requests = batch.Select(t => new { model = "models/gemini-embedding-001", content = new { parts = new[] { new { text = t.Length > 6000 ? t[..6000] : t } } },
                    taskType = query ? "RETRIEVAL_QUERY" : "RETRIEVAL_DOCUMENT", outputDimensionality = 768 }).ToArray(),
            };
            try
            {
                using var req = new HttpRequestMessage(HttpMethod.Post, "https://generativelanguage.googleapis.com/v1beta/models/gemini-embedding-001:batchEmbedContents") { Content = JsonContent.Create(body) };
                req.Headers.Add("x-goog-api-key", key);
                using var res = await http.CreateClient().SendAsync(req);
                if (!res.IsSuccessStatusCode) return null;
                var json = await res.Content.ReadFromJsonAsync<JsonObject>();
                if (json?["embeddings"] is not JsonArray arr || arr.Count != batch.Length) return null;
                foreach (var e in arr) all.Add(Norm([.. (e?["values"] as JsonArray ?? []).Select(v => v!.GetValue<float>())]));
            }
            catch { return null; }
        }
        return all;
    }
    private static float[] Norm(float[] v) { var n = MathF.Sqrt(v.Sum(x => x * x)); if (n > 0) for (var i = 0; i < v.Length; i++) v[i] /= n; return v; }
    private static uint Fnv(string w) { uint h = 2166136261; foreach (var c in w) { h ^= c; h *= 16777619; } return h; }
    private static float[] SimEmbed(string t)
    {
        var v = new float[256];
        foreach (var w in Regex.Split(t.ToLowerInvariant(), @"[^a-z0-9]+").Where(w => w.Length > 2))
            v[(int)(Fnv(w) % 256)] += 1; // stable across restarts (string.GetHashCode is not)
        return Norm(v);
    }

    public async Task<List<AiUsageRow>> UsageAsync(int take = 200) =>
        await db.AiUsages.AsNoTracking().OrderByDescending(u => u.Id).Take(take)
            .Select(u => new AiUsageRow(u.At, u.Feature, u.Provider, u.Model, u.Ok, u.InputTokens, u.OutputTokens,
                db.Users.Where(x => x.Id == u.UserId).Select(x => x.AgencyName).FirstOrDefault(), u.Error, u.PaidWith)).ToListAsync();

    // ---------------- Calling a model ----------------
    /// <summary>Is the feature usable for this agency right now? (null = yes, else why not)</summary>
    public async Task<(AiFeatureDto? Feature, string? Why)> CheckAsync(string feature, int? userId)
    {
        var s = await SettingsAsync();
        var f = s.Features.FirstOrDefault(x => x.Key == feature);
        if (f == null || !f.Enabled) return (f, "This AI feature is switched off.");
        if (!Simulated && f.Provider == "Claude" && !s.ClaudeKeySet) return (f, "AI is not set up yet (no Claude key).");
        if (!Simulated && f.Provider == "Gemini" && !s.GeminiKeySet) return (f, "AI is not set up yet (no Gemini key).");
        if (!Simulated && f.Provider == "OpenAI" && !s.OpenAiKeySet) return (f, "AI is not set up yet (no ChatGPT / OpenAI key).");
        if (f.TotalDaily > 0 && f.UsedToday >= f.TotalDaily) return (f, "Today's AI limit for the platform is used up. Try again tomorrow.");
        if (userId != null && f.PerAgencyDaily > 0)
        {
            var since = DateTime.UtcNow.Date;
            if (await db.AiUsages.CountAsync(u => u.UserId == userId && u.Feature == feature && u.Ok && u.At >= since) >= f.PerAgencyDaily)
                return (f, $"You have used today's {f.PerAgencyDaily} AI requests. Try again tomorrow.");
        }
        return (f, null);
    }

    /// <summary>Asks the feature's model for a JSON object. Returns null (and logs why) when it can't; callers then fall back.</summary>
    public async Task<JsonObject?> JsonAsync(string feature, int? userId, string system, string user, int maxTokens, Func<JsonObject?>? simulated = null)
    {
        var (f, why) = await CheckAsync(feature, userId);
        if (why != null) throw new AppException(why, 409);
        // Bookings earn free AI (owner, 26 Nov 2026): free today → booking credits → wallet; refused before calling a provider when nothing can pay.
        var paidWith = await credits.DecideAsync(userId);
        var label = Features.FirstOrDefault(x => x.Key == feature).Label ?? feature;
        if (Simulated)
        {
            // Tests: a simulated rule may return null = a failed provider call (logged, never charged).
            var sim = simulated == null ? new JsonObject() : simulated();
            if (sim != null && paidWith != null) await credits.ChargeAsync(userId!.Value, paidWith, label);
            db.AiUsages.Add(new AiUsage { UserId = userId, Feature = feature, Provider = "Simulated", Model = "rules", Ok = sim != null, PaidWith = sim != null ? paidWith : null, Error = sim == null ? "simulated failure" : null });
            await db.SaveChangesAsync();
            return sim;
        }
        var provider = f!.Provider;
        var model = string.IsNullOrWhiteSpace(f.Model) ? (provider == "Claude" ? DefaultClaudeModel : provider == "OpenAI" ? DefaultOpenAiModel : DefaultGeminiModel) : f.Model;
        var usage = new AiUsage { UserId = userId, Feature = feature, Provider = provider, Model = model };
        string? text = null;
        try
        {
            if (provider == "Claude")
            {
                var key = ClaudeKey(await db.SiteSettings.AsNoTracking().Where(x => x.Key == "ai.claudeKey").ToDictionaryAsync(x => x.Key, x => x.Value))!;
                var client = new AnthropicClient { ApiKey = key };
                var resp = await client.Messages.Create(new MessageCreateParams
                {
                    Model = model,
                    MaxTokens = maxTokens,
                    System = system,
                    OutputConfig = new OutputConfig { Effort = Effort.Low },
                    Messages = [new UserMessageParam { Content = user }],
                });
                usage.InputTokens = (int)resp.Usage.InputTokens; usage.OutputTokens = (int)resp.Usage.OutputTokens;
                if (resp.StopReason == "refusal") usage.Error = "refused";
                else text = string.Concat(resp.Content.Select(b => b.Value).OfType<TextBlock>().Select(t => t.Text));
            }
            else if (provider == "OpenAI")
            {
                // ChatGPT: OpenAI chat completions with a JSON object answer.
                var key = OpenAiKey(await db.SiteSettings.AsNoTracking().Where(x => x.Key == "ai.openaiKey").ToDictionaryAsync(x => x.Key, x => x.Value))!;
                var body = new
                {
                    model,
                    messages = new object[] { new { role = "system", content = system }, new { role = "user", content = user } },
                    response_format = new { type = "json_object" },
                    max_completion_tokens = maxTokens,
                };
                using var req = new HttpRequestMessage(HttpMethod.Post, "https://api.openai.com/v1/chat/completions") { Content = JsonContent.Create(body) };
                req.Headers.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", key);
                using var res = await http.CreateClient().SendAsync(req);
                var json = await res.Content.ReadFromJsonAsync<JsonObject>();
                if (!res.IsSuccessStatusCode) usage.Error = AuditInterceptor.Cut($"HTTP {(int)res.StatusCode} {json?["error"]?["message"]}", 200);
                else
                {
                    if (json?["choices"]?[0]?["message"]?["refusal"] is JsonValue r && r.ToString().Length > 0) usage.Error = "refused";
                    else text = json?["choices"]?[0]?["message"]?["content"]?.GetValue<string>();
                    usage.InputTokens = json?["usage"]?["prompt_tokens"]?.GetValue<int>() ?? 0;
                    usage.OutputTokens = json?["usage"]?["completion_tokens"]?.GetValue<int>() ?? 0;
                }
            }
            else
            {
                var body = new
                {
                    systemInstruction = new { parts = new[] { new { text = system } } },
                    contents = new[] { new { role = "user", parts = new[] { new { text = user } } } },
                    // Gemini 2.5 Flash "thinks" first and that thinking uses the output allowance: answers came back cut off ("no JSON in the
                    // answer", seen on live 30 Nov 2026). Thinking off for Flash models: the whole allowance goes to the answer (faster, cheaper).
                    generationConfig = model.Contains("flash", StringComparison.OrdinalIgnoreCase)
                        ? (object)new { responseMimeType = "application/json", maxOutputTokens = maxTokens, temperature = 0.2, thinkingConfig = new { thinkingBudget = 0 } }
                        : new { responseMimeType = "application/json", maxOutputTokens = maxTokens, temperature = 0.2 },
                };
                using var req = new HttpRequestMessage(HttpMethod.Post, $"https://generativelanguage.googleapis.com/v1beta/models/{Uri.EscapeDataString(model)}:generateContent") { Content = JsonContent.Create(body) };
                req.Headers.Add("x-goog-api-key", GeminiKey());
                using var res = await http.CreateClient().SendAsync(req);
                var json = await res.Content.ReadFromJsonAsync<JsonObject>();
                if (!res.IsSuccessStatusCode) usage.Error = $"HTTP {(int)res.StatusCode}";
                else
                {
                    text = json?["candidates"]?[0]?["content"]?["parts"]?[0]?["text"]?.GetValue<string>();
                    usage.InputTokens = json?["usageMetadata"]?["promptTokenCount"]?.GetValue<int>() ?? 0;
                    usage.OutputTokens = json?["usageMetadata"]?["candidatesTokenCount"]?.GetValue<int>() ?? 0;
                }
            }
        }
        catch (Exception e) when (e is not AppException) { usage.Error = AuditInterceptor.Cut(e.Message, 200); log.LogWarning(e, "AI {Feature} via {Provider} failed", feature, provider); }
        var obj = ParseObject(text);
        usage.Ok = obj != null;
        if (!usage.Ok && usage.Error == null) usage.Error = "no JSON in the answer";
        // Only a successful answer is counted / charged; a failed call costs the agency nothing.
        if (usage.Ok && paidWith != null)
        {
            try { await credits.ChargeAsync(userId!.Value, paidWith, label); usage.PaidWith = paidWith; }
            catch (AppException) { usage.PaidWith = null; } // the wallet emptied meanwhile: this one answer is not charged
        }
        db.AiUsages.Add(usage);
        await db.SaveChangesAsync();
        return obj;
    }

    /// <summary>The first JSON object in a model's answer (models sometimes wrap it in ```json fences).</summary>
    public static JsonObject? ParseObject(string? text)
    {
        if (string.IsNullOrWhiteSpace(text)) return null;
        var a = text.IndexOf('{'); var b = text.LastIndexOf('}');
        if (a < 0 || b <= a) return null;
        try { return JsonNode.Parse(text[a..(b + 1)]) as JsonObject; } catch { return null; }
    }
}

// ---------------- AI search & requests ----------------
public record AiParseRequest(string Text);
public record AiParsed(InventoryCategory? Category, string? Title, string? Origin, string? Destination, DateTime? TravelDate, DateTime? EndDate, int? Nights,
    int Adults, int Children, int Quantity, decimal? Budget, string? Currency, string? Details, List<PrField> Fields, string? Keywords, string Summary, string Provider)
{
    /// <summary>Email sorting (28 Nov 2026): what a client message is about, how urgent and the client's mood, when the AI could tell (else null).</summary>
    public string? Intent { get; init; }
    public string? Urgency { get; init; }
    public string? Mood { get; init; }
}

public class AiSearchService(AiService ai)
{
    // Only the products this platform sells (Domain/Products.cs: events only), so the AI never answers with a removed product.
    private static readonly string Cats = string.Join(", ", Products.On.Select(c => c.ToString()));

    /// <summary>Reads what an agent typed (or a pasted client message) into search filters / a product request. Never invents prices or suppliers.</summary>
    public async Task<AiParsed> ParseAsync(int userId, string text)
    {
        text = (text ?? "").Trim();
        if (text.Length < 3) throw new AppException("Type what you need, e.g. \"4 tickets for a comedy show in Mumbai this weekend\".");
        if (text.Length > 4000) text = text[..4000];
        var today = DateTime.UtcNow.AddMinutes(330).Date;
        var system = $$"""
            You read event ticket requests written by event organisers, venues, promoters and ticket agencies (often short, informal, with typos, or a pasted client email / WhatsApp message) for a B2B event ticketing network in India, UAE and USA.
            Today is {{today:yyyy-MM-dd}} (India time). Reply with only one JSON object, no other text:
            {"category": one of [{{Cats}}] or null, "title": short title of what is needed (max 80 chars),
             "origin": null unless the guests travel from somewhere, "destination": the city (or venue / country) of the event or null,
             "travelDate": "yyyy-MM-dd" event date or null, "endDate": "yyyy-MM-dd" last day (festivals, several days) or null, "nights": number or null,
             "adults": guests (default 1), "children": number (default 0), "quantity": tickets needed (default = adults + children, at least 1),
             "budget": total budget number or null, "currency": "INR"|"AED"|"USD" or null,
             "details": the client's wishes and constraints in one or two plain sentences or null,
             "fields": [{"label": "...", "value": "..."}] for specific needs such as section / seat type (VIP, balcony, standing), seats together, wheelchair access, event type (max 8),
             "keywords": 1-4 words to search event titles (artist, event, venue) or null,
             "intent": what the message is mainly about, one of ["Enquiry","Booking","Cancellation","Reschedule","Escalation","Payment","Documents"] or null
               (Booking = asks to book / confirm / go ahead; Reschedule = change the show, date or names on tickets; Escalation = complaint, anger, threat, refund demand;
                Payment = paid / invoice / receipt / refund status; Documents = IDs, e-tickets / vouchers asked or sent),
             "urgency": "critical"|"high"|"normal"|"low" or null (critical = the event is within a day, guests stuck at the gate, legal threat or serious complaint; low = just thanks / no action),
             "mood": "happy"|"neutral"|"upset" or null}
            Rules: dates in the future only (a month without a year means the next such month; "this weekend" = the coming Saturday); "k" = thousand, "L"/"lakh" = 100000;
            concerts, comedy, festivals, sports matches, conferences, theatre and shows are all "Event". Never invent prices, organisers or details that are not in the text.
            """;
        var json = await ai.JsonAsync("search", userId, system, text, 800, () => Simulate(text, today));
        if (json == null) throw new AppException("The AI couldn't read that. Try a shorter sentence, or use the normal search.", 422);
        return From(json, ai.Simulated ? "Simulated" : "AI");
    }

    private static AiParsed From(JsonObject j, string provider)
    {
        string? S(string k) => j[k] is JsonValue v && v.TryGetValue<string>(out var s) && !string.IsNullOrWhiteSpace(s) && s != "null" ? s.Trim() : null;
        decimal? N(string k) => j[k] is JsonValue v && decimal.TryParse(v.ToString().Trim('"'), System.Globalization.NumberStyles.Number, System.Globalization.CultureInfo.InvariantCulture, out var d) ? d : null;
        DateTime? D(string k) => DateTime.TryParse(S(k), out var d) && d.Date >= DateTime.UtcNow.Date ? d.Date : null;
        InventoryCategory? cat = Enum.TryParse<InventoryCategory>(S("category"), true, out var c) ? c : null;
        var fields = (j["fields"] as JsonArray ?? []).OfType<JsonObject>().Select(f => new PrField(f["label"]?.ToString() ?? "", f["value"]?.ToString() ?? ""))
            .Where(f => f.Label.Length > 0 && f.Value.Length > 0).Take(8).Select(f => new PrField(Cut(f.Label, 60), Cut(f.Value, 200))).ToList();
        var travel = D("travelDate"); var nights = (int?)N("nights");
        var end = D("endDate") ?? (travel != null && nights > 0 ? travel.Value.AddDays(nights.Value) : null);
        var cur = S("currency")?.ToUpperInvariant();
        var p = new AiParsed(cat, S("title") is { } t ? Cut(t, 120) : null, S("origin"), S("destination"), travel, end, nights,
            Math.Clamp((int?)N("adults") ?? 1, 0, 999), Math.Clamp((int?)N("children") ?? 0, 0, 999), Math.Clamp((int?)N("quantity") ?? 1, 1, 999),
            N("budget") is > 0 and var b ? b : null, cur is "INR" or "AED" or "USD" ? cur : null, S("details") is { } dt ? Cut(dt, 1000) : null, fields, S("keywords"), "", provider)
        {
            Intent = CrmTriage.Intents.FirstOrDefault(x => string.Equals(x, S("intent"), StringComparison.OrdinalIgnoreCase)),
            Urgency = S("urgency")?.ToLowerInvariant() is "critical" or "high" or "normal" or "low" ? S("urgency")!.ToLowerInvariant() : null,
            Mood = S("mood")?.ToLowerInvariant() is "happy" or "neutral" or "upset" ? S("mood")!.ToLowerInvariant() : null,
        };
        var bits = new List<string?> { cat?.ToString(), p.Origin != null && p.Destination != null ? $"{p.Origin} → {p.Destination}" : p.Destination ?? p.Origin,
            travel?.ToString("dd MMM yyyy"), nights > 0 ? $"{nights} nights" : null, $"{p.Adults} adult(s){(p.Children > 0 ? $", {p.Children} child(ren)" : "")}",
            p.Budget != null ? $"budget {p.Currency ?? ""} {p.Budget:N0}".Trim() : null };
        return p with { Summary = string.Join(" · ", bits.Where(x => !string.IsNullOrWhiteSpace(x))) };
    }

    private static string Cut(string s, int n) => s.Length <= n ? s : s[..n];

    /// <summary>Tests / no provider: a few simple rules (category words, a known place, numbers).</summary>
    private static JsonObject? Simulate(string text, DateTime today)
    {
        var t = text.ToLowerInvariant();
        if (t.Contains("#simulate-failure#")) return null; // tests: a provider call that fails (not charged)
        var cat = Products.On[0].ToString(); // events only: every request is for that product
        var known = new[] { "Goa", "Kerala", "Dubai", "Manali", "Bali", "Singapore", "Kochi", "Mumbai", "Delhi", "Chennai", "Bengaluru", "Hyderabad", "Pune", "Kolkata", "Jaipur", "Abu Dhabi", "New York" };
        var places = known.Where(k => t.Contains(k.ToLowerInvariant())).ToList();
        var nights = Regex.Match(t, @"(\d+)\s*n\b") is { Success: true } m ? int.Parse(m.Groups[1].Value) : (int?)null;
        var tickets = Regex.Match(t, @"(\d+)\s*(tickets?|seats?|passes?)") is { Success: true } q ? int.Parse(q.Groups[1].Value) : (int?)null;
        var adults = Regex.Match(t, @"(\d+)\s*(adults?|pax|people|persons?|guests?)") is { Success: true } a ? int.Parse(a.Groups[1].Value) : tickets ?? (Regex.IsMatch(t, @"\bfor 2\b|couple") ? 2 : 1);
        var budget = Regex.Match(t, @"(\d+)\s*k\b") is { Success: true } k ? decimal.Parse(k.Groups[1].Value) * 1000 : (decimal?)null;
        var date = Regex.IsMatch(t, @"\bdec") ? new DateTime(today.Month == 12 ? today.Year + 1 : today.Year, 12, 15) : today.AddDays(30);
        return new JsonObject
        {
            ["category"] = cat, ["title"] = text.Length > 80 ? text[..80] : text, ["origin"] = places.Count > 1 ? places[0] : null, ["destination"] = places.LastOrDefault(),
            ["travelDate"] = date.ToString("yyyy-MM-dd"), ["nights"] = nights, ["adults"] = adults, ["children"] = 0, ["quantity"] = tickets ?? Math.Max(1, adults),
            ["budget"] = budget, ["currency"] = budget != null ? "INR" : null, ["details"] = text, ["fields"] = new JsonArray(), ["keywords"] = null,
        };
    }
}

[ApiController]
[Authorize]
[Route("api/ai")]
public class AiController(AiService ai, AiSearchService search) : ControllerBase
{
    /// <summary>Which AI features this user can use now (the screens show or hide their AI buttons).</summary>
    [HttpGet("status")]
    public async Task<Dictionary<string, string?>> Status()
    {
        var res = new Dictionary<string, string?>();
        foreach (var f in AiService.Features) res[f.Key] = (await ai.CheckAsync(f.Key, User.IsInRole(nameof(UserRole.Agent)) ? User.UserId() : null)).Why;
        return res;
    }

    [HttpPost("parse"), Authorize(Roles = nameof(UserRole.Agent))]
    public Task<AiParsed> Parse(AiParseRequest r) => search.ParseAsync(User.UserId(), r.Text);
}

[ApiController]
[Authorize(Roles = nameof(UserRole.Admin))]
[Route("api/admin/ai")]
public class AdminAiController(AiService ai) : ControllerBase
{
    [HttpGet("settings")] public Task<AiSettingsDto> Settings() => ai.SettingsAsync();
    [HttpPut("settings")] public async Task<AiSettingsDto> Save(AiSettingsUpdate u) { await ai.SaveSettingsAsync(u); return await ai.SettingsAsync(); }
    [HttpGet("usage")] public Task<List<AiUsageRow>> Usage() => ai.UsageAsync();
}
