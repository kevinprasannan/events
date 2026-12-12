using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>
/// Support answers from MP4's own knowledge (RAG) (owner, 30 Nov 2026: "RAG concept can you integrate for support free-text reply"; chose the
/// agency support chat, draft + automatic ticket replies, the Payment help bubble and a help bubble for website visitors; knowledge = the
/// training guide + help articles, admin's FAQ / articles, website pages and past tickets marked useful; hybrid search (keywords + AI
/// embeddings); replies on its own everywhere). The articles are split into chunks; a question is matched by keywords (BM25) and by meaning
/// (Gemini embeddings, cosine), the two lists merged (reciprocal rank fusion); the best chunks go to the AI (feature "support"), which answers
/// only from them, says which it used, and says so when they don't cover the question (then a person from MP4 support follows up).
/// Audience: public (visitors) ⊂ agency ⊂ admin. MP4 is a technical provider: booking problems are pointed to "Request to supplier".
/// Every question is logged (KbQuestions) so admin sees what is asked and what wasn't answered.
/// </summary>
public class KbArticle
{
    public int Id { get; set; }
    /// <summary>guide (training guide) | article (help articles) | faq (admin) | page (website) | ticket (a past ticket marked useful) | doc (an uploaded PDF / Word document, one row per part) | site (an agency's own website FAQ)</summary>
    public string Kind { get; set; } = "faq";
    public string Title { get; set; } = "";
    public string Body { get; set; } = "";
    /// <summary>public | agency | admin</summary>
    public string Audience { get; set; } = "agency";
    /// <summary>Where it came from (file name, page slug, ticket id); unique for guide / article / page / ticket.</summary>
    public string? Source { get; set; }
    public string? Keywords { get; set; }
    public bool Active { get; set; } = true;
    public string Hash { get; set; } = "";
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
    public string? UpdatedBy { get; set; }
}
public class KbChunk
{
    public int Id { get; set; }
    public int ArticleId { get; set; }
    public int Seq { get; set; }
    public string Text { get; set; } = "";
    /// <summary>The meaning vector (float32 bytes, normalised); null until the AI is available to make it.</summary>
    public byte[]? Embedding { get; set; }
}
public class KbQuestion
{
    public long Id { get; set; }
    public DateTime At { get; set; } = DateTime.UtcNow;
    public int? UserId { get; set; }
    /// <summary>chat | ticket | complaint | payhelp | public | draft | try</summary>
    public string Channel { get; set; } = "";
    public string Question { get; set; } = "";
    public string? Answer { get; set; }
    public bool Confident { get; set; }
    public string? Sources { get; set; }
    public bool? Helpful { get; set; }
    public string? Ip { get; set; }
}

public record KbSettings(bool Chat = true, bool Tickets = true, bool PayHelp = true, bool Public = true, int PublicPerIpDaily = 20, int AgencyDaily = 50);
public record KbSource(int Id, string Title, string Kind);
public record KbAnswer(string Answer, bool Confident, List<KbSource> Sources, long QuestionId, bool Ai, List<ChatProduct>? Products = null);
/// <summary>An agency's own FAQ for its website chat (kind "site", only ever used on that agency's website).</summary>
public record SiteFaqRow(int Id, string Title, string Body, bool Active, DateTime UpdatedAt);
public record KbAsk(string Question);
public record KbArticleRow(int Id, string Kind, string Title, string Audience, string? Source, bool Active, int Chunks, int Embedded, DateTime UpdatedAt, string? UpdatedBy, string Body, string? Keywords);
public record KbArticleSave(string Title, string Body, string Audience, string? Keywords, bool Active);
public record KbPages(List<KbPageIn> Pages);
public record KbPageIn(string Slug, string Title, string Text);
public record KbAdminView(KbSettings Settings, List<KbArticleRow> Articles, int Chunks, int Embedded, bool AiOn, string? AiWhy, Dictionary<string, int> Asked);
public record KbQuestionRow(long Id, DateTime At, string Channel, string? Who, string Question, string? Answer, bool Confident, string? Sources, bool? Helpful);

public class KnowledgeService(AppDbContext db, AiService ai, IMemoryCache cache, ILogger<KnowledgeService> log)
{
    public const string SettingsKey = "kb.settings";
    private const string IndexKey = "kb.index.v1";
    private static string Hash(string s) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(s))).ToLowerInvariant();
    private static readonly string[] Levels = ["public", "agency", "admin"];
    private static bool Sees(string viewer, string audience) => Array.IndexOf(Levels, audience) <= Array.IndexOf(Levels, viewer);

    public async Task<KbSettings> SettingsAsync()
    {
        var v = await db.SiteSettings.AsNoTracking().Where(x => x.Key == SettingsKey).Select(x => x.Value).FirstOrDefaultAsync();
        return (v != null ? Json.Deserialize<KbSettings>(v) : null) ?? new KbSettings();
    }
    public async Task SaveSettingsAsync(KbSettings s)
    {
        s = s with { PublicPerIpDaily = Math.Clamp(s.PublicPerIpDaily, 0, 1000), AgencyDaily = Math.Clamp(s.AgencyDaily, 0, 10000) };
        var row = await db.SiteSettings.FirstOrDefaultAsync(x => x.Key == SettingsKey);
        if (row == null) db.SiteSettings.Add(row = new SiteSetting { Key = SettingsKey });
        row.Value = Json.Serialize(s);
        await db.SaveChangesAsync();
    }

    // ---------------- Sources ----------------
    /// <summary>The training guide and the help articles built into the app → articles (added / updated / switched off when removed).</summary>
    // The AI's JSON is read loosely: a number or yes / no may come as text, a list item as an object.
    private static string? Str(JsonNode? n) => n is JsonValue v ? (v.TryGetValue<string>(out var s) ? s : v.ToJsonString()) : null;
    private static bool Bool(JsonNode? n) => n is JsonValue v && (v.TryGetValue<bool>(out var b) ? b : v.TryGetValue<string>(out var s) && s.Trim().Equals("true", StringComparison.OrdinalIgnoreCase));
    private static int? Int(JsonNode? n) => n is JsonValue v ? (v.TryGetValue<int>(out var i) ? i : v.TryGetValue<double>(out var d) ? (int)d : v.TryGetValue<string>(out var s) && int.TryParse(s.Trim(), out var j) ? j : null) : null;

    public async Task<int> SyncBuiltInAsync()
    {
        var asm = Assembly.GetExecutingAssembly();
        var seen = new HashSet<string>();
        var changed = 0;
        foreach (var name in asm.GetManifestResourceNames().Where(n => n.StartsWith("kb.")))
        {
            using var st = asm.GetManifestResourceStream(name)!;
            using var rd = new StreamReader(st);
            var text = Brand.Fill(await rd.ReadToEndAsync()); // {brand} in a help article = the brand name (a rename re-indexes it at the next sync)
            var kind = name.StartsWith("kb.training.") ? "guide" : "article";
            var file = name[(name.IndexOf('.', 3) + 1)..];
            var (title, audience, keywords, body) = Parse(text, file);
            if (kind == "guide") audience = file.StartsWith("07-") ? "admin" : file.StartsWith("00-") ? "public" : "agency";
            seen.Add($"{kind}:{file}");
            if (await UpsertAsync(kind, $"{kind}:{file}", title, body, audience, keywords, "Built in")) changed++;
        }
        foreach (var a in await db.Set<KbArticle>().Where(a => (a.Kind == "guide" || a.Kind == "article") && a.Active).ToListAsync())
            if (a.Source != null && !seen.Contains(a.Source)) { a.Active = false; changed++; }
        await db.SaveChangesAsync();
        if (changed > 0) cache.Remove(IndexKey);
        return changed;
    }

    /// <summary>"---" header (title / audience / keywords) then the text; without a header the first "# " line is the title.</summary>
    private static (string Title, string Audience, string? Keywords, string Body) Parse(string text, string file)
    {
        string title = file, audience = "agency"; string? keywords = null;
        var body = text.Replace("\r\n", "\n").Trim();
        if (body.StartsWith("---\n"))
        {
            var end = body.IndexOf("\n---", 4);
            if (end > 0)
            {
                foreach (var line in body[4..end].Split('\n'))
                {
                    var i = line.IndexOf(':'); if (i < 0) continue;
                    var k = line[..i].Trim().ToLowerInvariant(); var v = line[(i + 1)..].Trim();
                    if (k == "title") title = v; else if (k == "audience" && Levels.Contains(v)) audience = v; else if (k == "keywords") keywords = v;
                }
                body = body[(end + 4)..].Trim();
            }
        }
        if (title == file && Regex.Match(body, @"^#\s+(.+)$", RegexOptions.Multiline) is { Success: true } m) title = m.Groups[1].Value.Trim();
        return (title, audience, keywords, body);
    }

    /// <summary>Adds or updates an article by its source; a changed text is split and indexed again. True = changed.</summary>
    private async Task<bool> UpsertAsync(string kind, string source, string title, string body, string audience, string? keywords, string by)
    {
        var h = Hash($"{title}\n{audience}\n{keywords}\n{body}");
        var a = await db.Set<KbArticle>().FirstOrDefaultAsync(x => x.Source == source);
        if (a != null && a.Hash == h && a.Active) return false;
        if (a == null) db.Set<KbArticle>().Add(a = new KbArticle { Kind = kind, Source = source });
        a.Title = Cut(title, 300); a.Body = Cut(body, 12000); a.Audience = audience; a.Keywords = keywords == null ? null : Cut(keywords, 500); a.Active = true; a.Hash = h;
        a.UpdatedAt = DateTime.UtcNow; a.UpdatedBy = by;
        await db.SaveChangesAsync();
        await RechunkAsync(a);
        return true;
    }
    private static string Cut(string s, int n) => s.Length > n ? s[..n] : s;
    /// <summary>One part of an uploaded help document (KnowledgeDocs.cs): kind "doc", source doc:{key}:{n}.</summary>
    public Task<bool> UpsertDocAsync(string source, string title, string body, string audience, string? keywords, string by) =>
        UpsertAsync("doc", source, title, body, audience, string.IsNullOrWhiteSpace(keywords) ? null : keywords.Trim(), by);
    /// <summary>After several articles changed: the search index again and the meaning (embeddings) of the new parts.</summary>
    public async Task AfterBulkAsync() { cache.Remove(IndexKey); _ = await EmbedMissingAsync(); }

    /// <summary>Splits an article into chunks of about 900 characters along paragraphs / headings, each starting with the title.</summary>
    private async Task RechunkAsync(KbArticle a)
    {
        await db.Set<KbChunk>().Where(c => c.ArticleId == a.Id).ExecuteDeleteAsync();
        var parts = new List<string>(); var cur = new StringBuilder();
        foreach (var para in Regex.Split(a.Body, @"\n\s*\n"))
        {
            var p = para.Trim(); if (p.Length == 0) continue;
            if (cur.Length > 0 && (cur.Length + p.Length > 900 || p.StartsWith('#'))) { parts.Add(cur.ToString()); cur.Clear(); }
            while (p.Length > 1200) { parts.Add(p[..1200]); p = p[1200..]; }
            if (cur.Length > 0) cur.Append("\n\n");
            cur.Append(p);
        }
        if (cur.Length > 0) parts.Add(cur.ToString());
        if (parts.Count == 0) parts.Add(a.Title);
        var seq = 0;
        foreach (var p in parts) db.Set<KbChunk>().Add(new KbChunk { ArticleId = a.Id, Seq = seq++, Text = Cut($"{a.Title}\n{(a.Keywords != null ? $"({a.Keywords})\n" : "")}{p}", 2000) });
        await db.SaveChangesAsync();
        cache.Remove(IndexKey);
    }

    /// <summary>Makes the meaning vectors for chunks that have none (when the AI is available). Returns how many were made.</summary>
    public async Task<int> EmbedMissingAsync(int max = 500)
    {
        var todo = await db.Set<KbChunk>().Where(c => c.Embedding == null).OrderBy(c => c.Id).Take(max).ToListAsync();
        if (todo.Count == 0) return 0;
        var vecs = await ai.EmbedAsync([.. todo.Select(c => c.Text)], query: false);
        if (vecs == null) return 0;
        for (var i = 0; i < todo.Count; i++) todo[i].Embedding = ToBytes(vecs[i]);
        await db.SaveChangesAsync();
        cache.Remove(IndexKey);
        return todo.Count;
    }
    private static byte[] ToBytes(float[] v) { var b = new byte[v.Length * 4]; Buffer.BlockCopy(v, 0, b, 0, b.Length); return b; }
    private static float[] ToFloats(byte[] b) { var v = new float[b.Length / 4]; Buffer.BlockCopy(b, 0, v, 0, b.Length); return v; }

    // ---------------- Search ----------------
    private sealed record Doc(int ChunkId, int ArticleId, string Title, string Kind, string Audience, string Text, string[] Terms, float[]? Vec, string? Source);
    private sealed record Index(List<Doc> Docs, Dictionary<string, int> Df, double AvgLen);
    private static readonly HashSet<string> Stop = new(["the", "and", "for", "you", "your", "are", "can", "how", "what", "with", "this", "that", "from", "have", "has", "not", "but", "all", "any", "our", "who", "why", "when", "where", "will", "was", "its", "into", "one", "there", "their", "them", "then", "than", "does", "did", "get", "use", "about", "which", "also", "more", "only", "need", "want", "please", "mp4", "marketplace4travel"]);
    private static string[] Terms(string s) => [.. Regex.Split(s.ToLowerInvariant(), @"[^\p{L}\p{N}]+").Where(w => w.Length > 2 && !Stop.Contains(w)).Select(w => w.Length > 5 && w.EndsWith('s') ? w[..^1] : w)];

    private async Task<Index> IndexAsync() => (await cache.GetOrCreateAsync(IndexKey, async e =>
    {
        e.AbsoluteExpirationRelativeToNow = TimeSpan.FromMinutes(10);
        var rows = await (from c in db.Set<KbChunk>().AsNoTracking() join a in db.Set<KbArticle>().AsNoTracking() on c.ArticleId equals a.Id where a.Active
                          select new { c.Id, c.ArticleId, a.Title, a.Kind, a.Audience, c.Text, c.Embedding, a.Source }).ToListAsync();
        var docs = rows.Select(r => new Doc(r.Id, r.ArticleId, r.Title, r.Kind, r.Audience, r.Text, Terms(r.Text), r.Embedding == null ? null : ToFloats(r.Embedding), r.Source)).ToList();
        var df = new Dictionary<string, int>();
        foreach (var d in docs) foreach (var t in d.Terms.Distinct()) df[t] = df.GetValueOrDefault(t) + 1;
        return new Index(docs, df, docs.Count == 0 ? 1 : docs.Average(d => d.Terms.Length));
    }))!;

    /// <summary>Hybrid search: BM25 keywords + embedding cosine, merged by reciprocal rank fusion. Returns the best chunks the viewer may see.</summary>
    private async Task<List<(Doc Doc, double Score, double Keyword)>> SearchAsync(string question, string viewer, int k = 6, int? siteOwner = null)
    {
        var ix = await IndexAsync();
        // MP4's help never includes agencies' own FAQs; an agency website uses only its own.
        var docs = siteOwner is int o ? ix.Docs.Where(d => d.Kind == "site" && d.Source != null && d.Source.StartsWith($"site:{o}:")).ToList()
            : ix.Docs.Where(d => d.Kind != "site" && Sees(viewer, d.Audience)).ToList();
        if (docs.Count == 0) return [];
        var q = Terms(question).Distinct().ToArray();
        int n = ix.Docs.Count;
        double Bm25(Doc d)
        {
            double s = 0; const double k1 = 1.4, b = 0.75;
            foreach (var t in q)
            {
                var tf = d.Terms.Count(x => x == t); if (tf == 0) continue;
                var idf = Math.Log(1 + (n - ix.Df.GetValueOrDefault(t) + 0.5) / (ix.Df.GetValueOrDefault(t) + 0.5));
                s += idf * tf * (k1 + 1) / (tf + k1 * (1 - b + b * d.Terms.Length / ix.AvgLen));
            }
            return s;
        }
        var kw = docs.Select(d => (d, s: Bm25(d))).Where(x => x.s > 0).OrderByDescending(x => x.s).Take(30).ToList();
        var sem = new List<(Doc d, double s)>();
        if (docs.Any(d => d.Vec != null) && await ai.EmbedAsync([question], query: true) is [var qv])
            sem = [.. docs.Where(d => d.Vec != null && d.Vec.Length == qv.Length).Select(d => (d, s: (double)Dot(d.Vec!, qv))).Where(x => x.s > 0.35).OrderByDescending(x => x.s).Take(30)];
        var fused = new Dictionary<int, (Doc Doc, double Score, double Keyword)>();
        // Rank fusion, plus a share of the keyword score itself: a rare exact word (a place, a product name) must win over a vaguely similar page.
        var kwMax = kw.Count > 0 ? kw[0].s : 1;
        for (var i = 0; i < kw.Count; i++) fused[kw[i].d.ChunkId] = (kw[i].d, 1.0 / (60 + i) + 0.03 * kw[i].s / kwMax, kw[i].s);
        for (var i = 0; i < sem.Count; i++)
            fused[sem[i].d.ChunkId] = fused.TryGetValue(sem[i].d.ChunkId, out var f) ? (f.Doc, f.Score + 1.0 / (60 + i) + sem[i].s / 100, f.Keyword) : (sem[i].d, 1.0 / (60 + i) + sem[i].s / 100, 0);
        return [.. fused.Values.OrderByDescending(x => x.Score).Take(k)];
    }
    private static float Dot(float[] a, float[] b) { float s = 0; for (var i = 0; i < a.Length; i++) s += a[i] * b[i]; return s; }

    // ---------------- Answer ----------------
    /// <summary>
    /// Answers a free-text question for a viewer level from the knowledge (never from general knowledge). Logs it. When the AI is off / over
    /// its limit the best matching article is quoted instead (not "confident"). Null-safe: never throws for the AI.
    /// </summary>
    public async Task<KbAnswer> AnswerAsync(string question, string viewer, string channel, int? userId, string? ip, List<ChatProduct>? products = null)
    {
        var qText = Cut(question.Trim(), 1000);
        var hits = await SearchAsync(qText, viewer);
        products ??= [];
        string answer; bool confident = false, usedAi = false; var used = new List<KbSource>();
        var sources = hits.Select((h, i) => (n: i + 1, h)).ToList();
        if (hits.Count > 0)
        {
            var system = $"You are {Brand.Name}'s support assistant ({Brand.Name}, an event ticketing platform where organisers, venues, promoters and agencies sell event tickets and resell them through each other). " +
                "Answer ONLY from the numbered help extracts the user message gives; never use other knowledge, never invent menus, prices, policies or promises. " +
                $"{Brand.Name} is a technical provider: problems with a booking (PNR, tickets, delays, refunds, changes, complaints about the service) are between the buyer agency and the supplier; " +
                $"point them to the booking's \"Request to supplier\" (a reply is not guaranteed) and never say {Brand.Name} will fix a booking. " +
                "Write a short, friendly answer (under 120 words) with the exact menu path when the extracts give one, numbered steps when there are steps. " +
                "If the extracts don't answer the question, say so in one sentence and set confident to false. " +
                "Answer only JSON: {\"answer\":\"…\",\"used\":[numbers of the extracts you used],\"confident\":true|false}.";
            var user = new StringBuilder($"Question ({(viewer == "public" ? "a website visitor, not logged in" : viewer == "admin" ? $"{Brand.Name} support staff" : "a logged-in organiser or agency")}): {qText}\n\nHelp extracts:\n");
            foreach (var (n, h) in sources) user.Append($"[{n}] {h.Doc.Text}\n\n");
            if (products.Count > 0) user.Append("Matching listings shown to the user as cards under your answer (mention them briefly if the question is about products; never invent others):\n" + string.Join("\n", products.Select(p => $"- {p.Title} ({p.Category}{(p.Place != null ? ", " + p.Place : "")}{(p.Price is { } pr ? $", from {pr:N0} {p.Currency}" : "")})")) + "\n");
            try
            {
                var obj = await ai.JsonAsync("support", viewer == "agency" ? userId : null, system, user.ToString(), 1200, () =>
                {
                    // Test stand-in: "confident" only when at least half the question's words are in the best extract (the real AI judges relevance).
                    var top = hits[0];
                    var qt = Terms(qText).Distinct().ToList();
                    var cover = qt.Count == 0 ? 0 : qt.Count(t => top.Doc.Terms.Contains(t)) / (double)qt.Count;
                    return new JsonObject { ["answer"] = Excerpt(top.Doc), ["used"] = new JsonArray(1), ["confident"] = top.Keyword >= 2.0 && cover >= 0.5 };
                });
                if (Str(obj?["answer"]) is { Length: > 0 } a)
                {
                    answer = a.Trim(); usedAi = true;
                    confident = Bool(obj!["confident"]);
                    foreach (var u in obj["used"] as JsonArray ?? [])
                        if (Int(u) is int n && n >= 1 && n <= sources.Count && used.All(x => x.Id != sources[n - 1].h.Doc.ArticleId))
                            used.Add(new KbSource(sources[n - 1].h.Doc.ArticleId, sources[n - 1].h.Doc.Title, sources[n - 1].h.Doc.Kind));
                }
                else answer = Fallback(hits, used);
            }
            catch (Exception ex) { if (ex is not AppException) log.LogWarning(ex, "Support answer failed"); answer = Fallback(hits, used); }
        }
        else answer = viewer == "public"
            ? "I couldn't find that in our help. Please use the contact form or WhatsApp on this page and our team will answer."
            : $"I couldn't find that in our help articles. A person from {Brand.Name} support will answer you here.";
        // A product question answered by listings counts as answered.
        if (products.Count > 0 && !confident)
        {
            answer = products.Count == 1 ? "Here is a matching option:" : $"Here are {products.Count} matching options:";
            confident = true;
        }
        if (!confident && hits.Count > 0 && !usedAi) answer += viewer == "public" ? "" : $"\n\nIf this doesn't answer it, a person from {Brand.Name} support will reply here.";
        var row = new KbQuestion { UserId = userId, Channel = channel, Question = qText, Answer = Cut(answer, 4000), Confident = confident, Sources = Cut(string.Join(" | ", used.Select(s => s.Title)), 500), Ip = ip };
        db.Set<KbQuestion>().Add(row);
        await db.SaveChangesAsync();
        return new KbAnswer(answer, confident, used, row.Id, usedAi, products);
    }

    /// <summary>
    /// The chat on an agency's website: answers a traveller from that agency's own FAQ, its about / contact details and the details of its
    /// matching listings (never MP4's help, never other agencies or suppliers), with the listings as cards to view and book.
    /// </summary>
    public async Task<KbAnswer> SiteAnswerAsync(int ownerId, string brand, string about, string question, List<ChatProduct> products, string productDetails, string? ip)
    {
        var qText = Cut(question.Trim(), 1000);
        var hits = await SearchAsync(qText, "public", 5, ownerId);
        var system = $"You are the online assistant of {brand}, which sells event tickets, chatting with a visitor on its website. " +
            "Answer ONLY from the extracts in the user message (the agency's FAQ, its about / contact details and the details of its own listings); never invent prices, dates, inclusions or policies. " +
            $"Never mention {Brand.Name}, other agencies or suppliers. Be warm and short (under 110 words). When listings match, invite them to open one and book it, or to send an enquiry. " +
            "If the extracts don't answer, say the team will help and suggest the enquiry form or contact details, and set confident to false. " +
            "Answer only JSON: {\"answer\":\"…\",\"confident\":true|false}.";
        var user = new StringBuilder($"Traveller's question: {qText}\n\nAbout the agency: {Cut(about, 1500)}\n\n");
        foreach (var (h, n) in hits.Select((h, i) => (h, i + 1))) user.Append($"FAQ [{n}] {h.Doc.Text}\n\n");
        if (products.Count > 0) user.Append("The agency's matching listings (shown as cards):\n" + productDetails);
        string answer; bool confident = false, usedAi = false;
        try
        {
            var obj = await ai.JsonAsync("support", null, system, user.ToString(), 1200, () =>
                new JsonObject { ["answer"] = products.Count > 0 ? $"We have {products.Count} option{(products.Count == 1 ? "" : "s")} for you. Open one to see the details and book." : hits.Count > 0 ? Excerpt(hits[0].Doc) : "Our team will help you: please send an enquiry.",
                                 ["confident"] = products.Count > 0 || hits.Count > 0 });
            answer = Str(obj?["answer"])?.Trim() ?? "";
            confident = Bool(obj?["confident"]); usedAi = answer.Length > 0;
        }
        catch { answer = ""; }
        if (answer.Length == 0)
            answer = products.Count > 0 ? $"Here {(products.Count == 1 ? "is an option" : $"are {products.Count} options")} for you. Open one to see the details and book."
                : hits.Count > 0 ? Excerpt(hits[0].Doc) : "Our team will be happy to help. Please send us an enquiry and we'll get back to you.";
        if (products.Count > 0) confident = true;
        var row = new KbQuestion { UserId = ownerId, Channel = "site", Question = qText, Answer = Cut(answer, 4000), Confident = confident, Sources = Cut(string.Join(" | ", hits.Select(h => h.Doc.Title).Distinct()), 500), Ip = ip };
        db.Set<KbQuestion>().Add(row);
        await db.SaveChangesAsync();
        return new KbAnswer(answer, confident, [.. hits.Select(h => new KbSource(h.Doc.ArticleId, h.Doc.Title, "site")).DistinctBy(x => x.Id)], row.Id, usedAi, products);
    }

    // ---- An agency's own FAQ (its website chat) ----
    public async Task<List<SiteFaqRow>> SiteFaqAsync(int ownerId) =>
        await db.Set<KbArticle>().AsNoTracking().Where(a => a.Kind == "site" && a.Source!.StartsWith($"site:{ownerId}:")).OrderBy(a => a.Title)
            .Select(a => new SiteFaqRow(a.Id, a.Title, a.Body, a.Active, a.UpdatedAt)).ToListAsync();

    public async Task<int> SaveSiteFaqAsync(int ownerId, int? id, KbArticleSave r, string by)
    {
        if (string.IsNullOrWhiteSpace(r.Title) || string.IsNullOrWhiteSpace(r.Body)) throw new AppException("Write the question and the answer.");
        if (Regex.IsMatch(r.Body + r.Title, @"<\s*/?\s*script", RegexOptions.IgnoreCase)) throw new AppException("No scripts.");
        KbArticle a;
        if (id is int i) a = await db.Set<KbArticle>().FirstOrDefaultAsync(x => x.Id == i && x.Kind == "site" && x.Source!.StartsWith($"site:{ownerId}:")) ?? throw new AppException("Not found.", 404);
        else
        {
            if (await db.Set<KbArticle>().CountAsync(x => x.Kind == "site" && x.Source!.StartsWith($"site:{ownerId}:")) >= 200) throw new AppException("Up to 200 questions per website.");
            db.Set<KbArticle>().Add(a = new KbArticle { Kind = "site", Audience = "public", Source = $"site:{ownerId}:{Guid.NewGuid():N}"[..Math.Min(120, $"site:{ownerId}:".Length + 32)] });
        }
        a.Title = Cut(r.Title.Trim(), 300); a.Body = Cut(r.Body.Trim(), 6000); a.Keywords = string.IsNullOrWhiteSpace(r.Keywords) ? null : Cut(r.Keywords.Trim(), 500);
        a.Active = r.Active; a.UpdatedAt = DateTime.UtcNow; a.UpdatedBy = by; a.Hash = Hash($"{a.Title}\n{a.Keywords}\n{a.Body}");
        await db.SaveChangesAsync();
        await RechunkAsync(a);
        _ = await EmbedMissingAsync();
        return a.Id;
    }

    public async Task DeleteSiteFaqAsync(int ownerId, int id)
    {
        var a = await db.Set<KbArticle>().FirstOrDefaultAsync(x => x.Id == id && x.Kind == "site" && x.Source!.StartsWith($"site:{ownerId}:")) ?? throw new AppException("Not found.", 404);
        await db.Set<KbChunk>().Where(c => c.ArticleId == id).ExecuteDeleteAsync();
        db.Set<KbArticle>().Remove(a);
        await db.SaveChangesAsync();
        cache.Remove(IndexKey);
    }
    private static string Excerpt(Doc d)
    {
        var t = d.Text[(d.Text.IndexOf('\n') + 1)..].Trim();
        if (t.StartsWith('(')) t = t[(t.IndexOf('\n') + 1)..].Trim();
        return t.Length > 600 ? t[..600].TrimEnd() + "…" : t;
    }
    private static string Fallback(List<(Doc Doc, double Score, double Keyword)> hits, List<KbSource> used)
    {
        var top = hits[0].Doc;
        used.Add(new KbSource(top.ArticleId, top.Title, top.Kind));
        return $"From our help, \"{top.Title}\":\n{Excerpt(top)}";
    }

    /// <summary>How many questions this agency / IP asked today on a channel (daily caps).</summary>
    public Task<int> AskedTodayAsync(int? userId, string? ip, string channel)
    {
        var since = DateTime.UtcNow.Date;
        return db.Set<KbQuestion>().CountAsync(q => q.At >= since && q.Channel == channel && (userId != null ? q.UserId == userId : q.Ip == ip));
    }

    // ---------------- Admin ----------------
    public async Task<KbAdminView> AdminAsync()
    {
        var arts = await db.Set<KbArticle>().AsNoTracking().Where(a => a.Kind != "site").OrderBy(a => a.Kind).ThenBy(a => a.Title).ToListAsync();
        var counts = await db.Set<KbChunk>().AsNoTracking().GroupBy(c => c.ArticleId).Select(g => new { g.Key, N = g.Count(), E = g.Count(c => c.Embedding != null) }).ToDictionaryAsync(x => x.Key);
        var since = DateTime.UtcNow.AddDays(-30);
        var asked = await db.Set<KbQuestion>().AsNoTracking().Where(q => q.At >= since).GroupBy(q => q.Confident).Select(g => new { g.Key, N = g.Count() }).ToListAsync();
        var (_, why) = await ai.CheckAsync("support", null);
        return new KbAdminView(await SettingsAsync(),
            [.. arts.Select(a => new KbArticleRow(a.Id, a.Kind, a.Title, a.Audience, a.Source, a.Active, counts.GetValueOrDefault(a.Id)?.N ?? 0, counts.GetValueOrDefault(a.Id)?.E ?? 0, a.UpdatedAt, a.UpdatedBy, a.Body, a.Keywords))],
            counts.Values.Sum(c => c.N), counts.Values.Sum(c => c.E), why == null, why,
            new() { ["answered"] = asked.Where(x => x.Key).Sum(x => x.N), ["notAnswered"] = asked.Where(x => !x.Key).Sum(x => x.N) });
    }

    public async Task<int> SaveArticleAsync(int? id, KbArticleSave r, string by)
    {
        if (string.IsNullOrWhiteSpace(r.Title) || string.IsNullOrWhiteSpace(r.Body)) throw new AppException("Write a title and the answer.");
        if (!Levels.Contains(r.Audience)) throw new AppException("Pick who may see it.");
        if (Regex.IsMatch(r.Body, @"<\s*/?\s*script", RegexOptions.IgnoreCase)) throw new AppException("No scripts in an article.");
        KbArticle a;
        if (id is int i)
        {
            a = await db.Set<KbArticle>().FirstOrDefaultAsync(x => x.Id == i) ?? throw new AppException("Not found.", 404);
            if (a.Kind is "guide" or "article" && (a.Title != r.Title.Trim() || a.Body != r.Body.Trim()))
                throw new AppException("Built-in help can only be switched on or off here; add your own FAQ to correct it.");
        }
        else db.Set<KbArticle>().Add(a = new KbArticle { Kind = "faq" });
        var changed = a.Title != r.Title.Trim() || a.Body != r.Body.Trim() || a.Audience != r.Audience || a.Keywords != r.Keywords?.Trim();
        a.Title = Cut(r.Title.Trim(), 300); a.Body = Cut(r.Body.Trim(), 12000); a.Audience = r.Audience; a.Keywords = string.IsNullOrWhiteSpace(r.Keywords) ? null : Cut(r.Keywords.Trim(), 500);
        a.Active = r.Active; a.UpdatedAt = DateTime.UtcNow; a.UpdatedBy = by; a.Hash = Hash($"{a.Title}\n{a.Audience}\n{a.Keywords}\n{a.Body}");
        await db.SaveChangesAsync();
        if (changed || id == null) await RechunkAsync(a);
        cache.Remove(IndexKey);
        _ = await EmbedMissingAsync();
        return a.Id;
    }

    public async Task DeleteArticleAsync(int id)
    {
        var a = await db.Set<KbArticle>().FirstOrDefaultAsync(x => x.Id == id) ?? throw new AppException("Not found.", 404);
        if (a.Kind is "guide" or "article") throw new AppException("Built-in help can't be deleted; switch it off instead.");
        await db.Set<KbChunk>().Where(c => c.ArticleId == id).ExecuteDeleteAsync();
        db.Set<KbArticle>().Remove(a);
        await db.SaveChangesAsync();
        cache.Remove(IndexKey);
    }

    /// <summary>Website pages sent by the admin screen (built-in defaults + published CMS pages) → articles (public).</summary>
    public async Task<int> ImportPagesAsync(KbPages p, string by)
    {
        var n = 0;
        foreach (var page in p.Pages.Take(100))
            if (!string.IsNullOrWhiteSpace(page.Text) && await UpsertAsync("page", $"page:{Cut(page.Slug, 80)}", Brand.Fill(string.IsNullOrWhiteSpace(page.Title) ? page.Slug : page.Title), Brand.Fill(page.Text), "public", null, by)) n++;
        _ = await EmbedMissingAsync();
        return n;
    }

    /// <summary>A replied support ticket made into an article (agency audience) so the next agency gets the answer at once.</summary>
    public async Task<int> FromTicketAsync(int ticketId, string by)
    {
        var t = await db.SupportTickets.AsNoTracking().FirstOrDefaultAsync(x => x.Id == ticketId) ?? throw new AppException("Not found.", 404);
        if (string.IsNullOrWhiteSpace(t.Reply)) throw new AppException("Reply to the ticket first; the reply becomes the answer.");
        await UpsertAsync("ticket", $"ticket:{t.Id}", t.Subject, $"Question: {t.Message}\n\nAnswer: {t.Reply}", "agency", null, by);
        _ = await EmbedMissingAsync();
        return (await db.Set<KbArticle>().AsNoTracking().FirstAsync(a => a.Source == $"ticket:{t.Id}")).Id;
    }

    public async Task<List<KbQuestionRow>> QuestionsAsync(bool unanswered, int take = 200)
    {
        var q = db.Set<KbQuestion>().AsNoTracking().AsQueryable();
        if (unanswered) q = q.Where(x => !x.Confident);
        return await q.OrderByDescending(x => x.Id).Take(take)
            .Select(x => new KbQuestionRow(x.Id, x.At, x.Channel, x.UserId == null ? (x.Ip != null ? "Visitor" : null) : db.Users.Where(u => u.Id == x.UserId).Select(u => u.AgencyName).FirstOrDefault(),
                x.Question, x.Answer, x.Confident, x.Sources, x.Helpful)).ToListAsync();
    }

    public async Task RateAsync(long id, bool helpful, int? userId, string? ip)
    {
        var q = await db.Set<KbQuestion>().FirstOrDefaultAsync(x => x.Id == id && (userId != null ? x.UserId == userId : x.Ip == ip));
        if (q == null) return;
        q.Helpful = helpful;
        await db.SaveChangesAsync();
    }
}

/// <summary>Keeps the built-in help in step with the app and makes missing meaning vectors (once at start, then every 30 minutes).</summary>
public class KnowledgeJob(IServiceScopeFactory scopes, ILogger<KnowledgeJob> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        try { await Task.Delay(TimeSpan.FromSeconds(40), ct); } catch (OperationCanceledException) { return; }
        while (!ct.IsCancellationRequested)
        {
            try
            {
                using var scope = scopes.CreateScope();
                var kb = scope.ServiceProvider.GetRequiredService<KnowledgeService>();
                await kb.SyncBuiltInAsync();
                await kb.EmbedMissingAsync(1000);
            }
            catch (Exception ex) { log.LogWarning(ex, "Knowledge sync failed"); }
            try { await Task.Delay(TimeSpan.FromMinutes(30), ct); } catch (OperationCanceledException) { return; }
        }
    }
}

[ApiController]
[Route("api")]
public class KnowledgeController(KnowledgeService kb, AppDbContext db, ChatProductService products, PublicViewService publicView, CatalogService flights) : ControllerBase
{
    /// <summary>An agency (or its staff) asks: Payment help / the help panel.</summary>
    [Authorize, HttpPost("support-ai/ask")]
    public async Task<IActionResult> Ask(KbAsk r, [FromQuery] string channel = "payhelp")
    {
        var s = await kb.SettingsAsync();
        var admin = User.IsInRole(nameof(UserRole.Admin));
        if (!admin && channel == "payhelp" && !s.PayHelp) return StatusCode(409, new { message = "Help answers are switched off." });
        if (string.IsNullOrWhiteSpace(r.Question)) throw new AppException("Write your question.");
        var me = User.UserId();
        if (!admin && s.AgencyDaily > 0 && await kb.AskedTodayAsync(me, null, channel) >= s.AgencyDaily) return StatusCode(429, new { message = "You've asked a lot of questions today. Please try again tomorrow or open a support ticket." });
        // Product questions also get matching listings at the agency's own level and price (its own stock included).
        var found = admin ? [] : await products.FindAsync(new CatalogViewer.Agent(me, true), r.Question, id => $"/app/marketplace/{id}", showSeller: true);
        return Ok(await kb.AnswerAsync(r.Question, admin ? "admin" : "agency", admin ? "try" : channel, me, null, found));
    }

    /// <summary>A website visitor asks (no login): only public help, a daily cap per IP, rate limited.</summary>
    [AllowAnonymous, HttpPost("public/support-ai/ask"), EnableRateLimiting("places")]
    public async Task<IActionResult> PublicAsk(KbAsk r)
    {
        var s = await kb.SettingsAsync();
        if (!s.Public) return StatusCode(409, new { message = "Help answers are switched off." });
        if (string.IsNullOrWhiteSpace(r.Question)) throw new AppException("Write your question.");
        var ip = HttpContext.Connection.RemoteIpAddress?.ToString();
        if (s.PublicPerIpDaily > 0 && await kb.AskedTodayAsync(null, ip, "public") >= s.PublicPerIpDaily) return StatusCode(429, new { message = "You've asked a lot of questions today. Please use the contact form and our team will answer." });
        // Visitors: the public view of listings (no supplier names; prices as the public flight setting allows), never a category admin switched off.
        var fs = await flights.OptionsAsync();
        var found = (await products.FindAsync(new CatalogViewer.Public(fs.PublicMode == PublicSearchMode.LoginToSee), r.Question, id => $"/app/marketplace/{id}", showSeller: false, max: 3));
        var shown = new List<ChatProduct>();
        foreach (var p in found) if (await publicView.ModeAsync(p.Cat) != PublicViewMode.Off) shown.Add(p);
        return Ok(await kb.AnswerAsync(r.Question, "public", "public", null, ip, shown));
    }

    [AllowAnonymous, HttpPost("public/support-ai/rate/{id:long}")]
    public async Task<IActionResult> RatePublic(long id, [FromQuery] bool helpful) { await kb.RateAsync(id, helpful, null, HttpContext.Connection.RemoteIpAddress?.ToString()); return Ok(new { }); }
    [Authorize, HttpPost("support-ai/rate/{id:long}")]
    public async Task<IActionResult> Rate(long id, [FromQuery] bool helpful) { await kb.RateAsync(id, helpful, User.UserId(), null); return Ok(new { }); }

    [AllowAnonymous, HttpGet("public/support-ai/on")]
    public async Task<object> PublicOn() => new { on = (await kb.SettingsAsync()).Public };

    // ---- An agency's own FAQ for its website chat (owner or Manager) ----
    [Authorize(Roles = nameof(UserRole.Agent)), HttpGet("site-faq")]
    public Task<List<SiteFaqRow>> SiteFaq() => kb.SiteFaqAsync(User.UserId());
    [Authorize(Roles = nameof(UserRole.Agent)), HttpPost("site-faq")]
    public async Task<IActionResult> AddSiteFaq(KbArticleSave r) => Ok(new { id = await kb.SaveSiteFaqAsync(User.UserId(), null, r, await Name()), message = "Question added" });
    [Authorize(Roles = nameof(UserRole.Agent)), HttpPut("site-faq/{id:int}")]
    public async Task<IActionResult> EditSiteFaq(int id, KbArticleSave r) { await kb.SaveSiteFaqAsync(User.UserId(), id, r, await Name()); return Ok(new { message = "Saved" }); }
    [Authorize(Roles = nameof(UserRole.Agent)), HttpDelete("site-faq/{id:int}")]
    public async Task<IActionResult> DeleteSiteFaq(int id) { await kb.DeleteSiteFaqAsync(User.UserId(), id); return Ok(new { message = "Deleted" }); }

    // ---- Admin ----
    [Authorize(Roles = nameof(UserRole.Admin)), HttpGet("admin/knowledge")]
    public Task<KbAdminView> Admin() => kb.AdminAsync();

    [Authorize(Roles = nameof(UserRole.Admin)), HttpPut("admin/knowledge/settings")]
    public async Task<IActionResult> SaveSettings(KbSettings s) { if (!await SuperOrSupport()) return Forbid403(); await kb.SaveSettingsAsync(s); return Ok(new { message = "Saved" }); }

    [Authorize(Roles = nameof(UserRole.Admin)), HttpPost("admin/knowledge/articles")]
    public async Task<IActionResult> Add(KbArticleSave r) { if (!await SuperOrSupport()) return Forbid403(); return Ok(new { id = await kb.SaveArticleAsync(null, r, await Name()), message = "Article added" }); }

    [Authorize(Roles = nameof(UserRole.Admin)), HttpPut("admin/knowledge/articles/{id:int}")]
    public async Task<IActionResult> Edit(int id, KbArticleSave r) { if (!await SuperOrSupport()) return Forbid403(); await kb.SaveArticleAsync(id, r, await Name()); return Ok(new { message = "Article saved" }); }

    [Authorize(Roles = nameof(UserRole.Admin)), HttpDelete("admin/knowledge/articles/{id:int}")]
    public async Task<IActionResult> Delete(int id) { if (!await SuperOrSupport()) return Forbid403(); await kb.DeleteArticleAsync(id); return Ok(new { message = "Article deleted" }); }

    [Authorize(Roles = nameof(UserRole.Admin)), HttpPost("admin/knowledge/pages")]
    public async Task<IActionResult> Pages(KbPages p) { if (!await SuperOrSupport()) return Forbid403(); return Ok(new { changed = await kb.ImportPagesAsync(p, await Name()), message = "Website pages imported" }); }

    [Authorize(Roles = nameof(UserRole.Admin)), HttpPost("admin/knowledge/from-ticket/{id:int}")]
    public async Task<IActionResult> FromTicket(int id) { if (!await SuperOrSupport()) return Forbid403(); return Ok(new { id = await kb.FromTicketAsync(id, await Name()), message = "Added to the help" }); }

    [Authorize(Roles = nameof(UserRole.Admin)), HttpPost("admin/knowledge/reindex")]
    public async Task<IActionResult> Reindex() { if (!await SuperOrSupport()) return Forbid403(); var c = await kb.SyncBuiltInAsync(); var e = await kb.EmbedMissingAsync(2000); return Ok(new { changed = c, embedded = e, message = $"Help updated: {c} changed, {e} indexed by meaning" }); }

    [Authorize(Roles = nameof(UserRole.Admin)), HttpGet("admin/knowledge/questions")]
    public Task<List<KbQuestionRow>> Questions([FromQuery] bool unanswered = false) => kb.QuestionsAsync(unanswered);

    /// <summary>A draft reply for a support ticket or a technical complaint (MP4 staff edit and send).</summary>
    [Authorize(Roles = nameof(UserRole.Admin)), HttpGet("admin/knowledge/draft")]
    public async Task<KbAnswer> Draft([FromQuery] int? ticketId, [FromQuery] int? complaintId)
    {
        string text;
        if (ticketId is int t) text = await db.SupportTickets.AsNoTracking().Where(x => x.Id == t).Select(x => x.Subject + "\n" + x.Message).FirstOrDefaultAsync() ?? throw new AppException("Not found.", 404);
        else if (complaintId is int c) text = await db.Complaints.AsNoTracking().Where(x => x.Id == c).Select(x => x.Subject + "\n" + x.Description).FirstOrDefaultAsync() ?? throw new AppException("Not found.", 404);
        else throw new AppException("Which ticket or complaint?");
        return await kb.AnswerAsync(text, "agency", "draft", null, null);
    }

    private IActionResult Forbid403() => StatusCode(403, new { message = "Only a Super admin or Support admin can change the help." });
    private async Task<bool> SuperOrSupport() => await db.Users.AsNoTracking().Where(u => u.Id == User.UserId()).Select(u => u.AdminRole).FirstOrDefaultAsync() is null or AdminRole.SuperAdmin or AdminRole.Support;
    private async Task<string> Name() => await db.Users.AsNoTracking().Where(u => u.Id == User.UserId()).Select(u => u.AgencyName).FirstOrDefaultAsync() ?? "Admin";
}
