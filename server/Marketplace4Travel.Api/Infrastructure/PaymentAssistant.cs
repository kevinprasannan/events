using System.Net.Http.Json;
using System.Text.Json;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Options;

namespace Marketplace4Travel.Api.Infrastructure;

public record AssistantLink(string Label, string To);
public record AssistantReply(string Text, List<string> Quick, List<AssistantLink> Links, bool Ai);
public record AssistantAsk(string? Message);

/// <summary>
/// Small chat bot for the payment process (owner, 21 Nov 2026; chose rules + AI with an admin switch). It answers from the person's own
/// payments: what is due, what to collect, where a manual payment stands (level 1 / level 2), how to pay online, the manual rules, confirming
/// and disputing, and hands over to MP4 support. With "AI answers" on (Admin → Payments) free-text questions go to Gemini with the same facts;
/// rules answer when AI is off, the key is missing, the daily limit is used up or Gemini fails.
/// </summary>
public class PaymentAssistant(KnowledgeService kb, ChatProductService chatProducts, AppDbContext db, PaymentFollowUpService follow, ManualPayService manual, IOptions<OcrOptions> ocr, PlatformKeyStore keys,
    IHttpClientFactory http, IMemoryCache cache, ILogger<PaymentAssistant> log)
{
    public const int AiPerDay = 40;
    static readonly List<string> Menu = ["What do I have to pay?", "Money to collect", "Where is my payment?", "How do I pay online?", "Manual payment rules", "Talk to support"];

    private record Facts(List<PayItemDto> Pay, List<PayItemDto> Collect, List<PaymentClaim> Claims, ManualPaySettingsDto Rules, bool Seller);

    private async Task<Facts> FactsAsync(int me)
    {
        var user = await db.Users.AsNoTracking().FirstAsync(u => u.Id == me);
        var pay = (await follow.ListAsync(me, "pay")).Items;
        var seller = user.Plan >= PlanTier.BasicPlus;
        var collect = seller ? (await follow.ListAsync(me, "collect")).Items : [];
        var claims = await db.PaymentClaims.AsNoTracking().Include(c => c.Booking).Include(c => c.Buyer).Include(c => c.Seller)
            .Where(c => (c.BuyerId == me || c.SellerId == me)).OrderByDescending(c => c.Id).Take(30).ToListAsync();
        return new Facts(pay, collect, claims, await manual.GetAsync(), seller);
    }

    static string Money(string cur, decimal v) => $"{cur} {v:N0}";
    static string When(PayItemDto i) => i.OverdueDays > 0 ? $"overdue {i.OverdueDays} day{(i.OverdueDays == 1 ? "" : "s")}" : i.NextDue != null ? $"due {i.NextDue:dd MMM yyyy}" : "no date";
    static string Name(PayItemDto i) => i.Reference != null ? $"{i.Reference} ({i.Title})" : $"credit account with {i.Counterparty}";

    public async Task<AssistantReply> HelloAsync(int me)
    {
        var f = await FactsAsync(me);
        var waiting = f.Claims.Count(c => c.BuyerId == me && c.Status == PaymentClaimStatus.PendingBuyer) + f.Claims.Count(c => c.SellerId == me && c.Status is PaymentClaimStatus.Pending or PaymentClaimStatus.PendingApproval);
        var who = await AssistantProfiles.GetAsync(db);
        var lines = new List<string> { $"Hi, I'm {who.Name}! I can help with payments." };
        if (f.Pay.Count > 0) lines.Add($"You have {f.Pay.Count} item{(f.Pay.Count == 1 ? "" : "s")} to pay ({string.Join(", ", f.Pay.GroupBy(i => i.Currency).Select(g => Money(g.Key, g.Sum(i => i.Outstanding))))}).");
        if (f.Collect.Count > 0) lines.Add($"{f.Collect.Count} to collect from buyers.");
        if (waiting > 0) lines.Add($"{waiting} manual payment{(waiting == 1 ? " is" : "s are")} waiting for your confirmation.");
        lines.Add("Ask me anything, or tap a question.");
        return new AssistantReply(string.Join(" ", lines), waiting > 0 ? ["What do I need to confirm?", .. Menu] : Menu, [], false);
    }

    public async Task<AssistantReply> AskAsync(int me, string? message)
    {
        var q = (message ?? "").Trim();
        if (q.Length == 0) return await HelloAsync(me);
        if (q.Length > 500) q = q[..500];
        var f = await FactsAsync(me);
        var rule = Rules(me, q, f);
        if (rule.Matched) return rule.Reply;
        // Support answers from MP4's help (RAG, 30 Nov 2026): a question the payment rules don't cover is answered from the help articles.
        if (await kb.SettingsAsync() is { PayHelp: true })
        {
            try
            {
                var found = await chatProducts.FindAsync(new CatalogViewer.Agent(me, true), q, i => $"/app/marketplace/{i}", showSeller: true);
                var a = await kb.AnswerAsync(q, "agency", "payhelp", me, null, found);
                List<AssistantLink> links = found.Count > 0 ? [.. found.Select(p => new AssistantLink($"{p.Title}{(p.Price is { } pr && pr > 0 ? $" · {p.Currency} {pr:N0}" : "")}", p.Link))] : rule.Reply.Links;
                if (a.Confident) return new AssistantReply(a.Answer + (a.Sources.Count > 0 ? $"\n\nFrom our help: {string.Join(" · ", a.Sources.Select(x => x.Title))}" : ""), rule.Reply.Quick, links, a.Ai);
            }
            catch { }
        }
        if (!f.Rules.AssistantAi) return rule.Reply;
        var ai = await AiAsync(me, q, f);
        return ai ?? rule.Reply;
    }

    // ---------------- Rules ----------------
    private (bool Matched, AssistantReply Reply) Rules(int me, string q, Facts f)
    {
        var t = q.ToLowerInvariant();
        bool Has(params string[] w) => w.Any(t.Contains);
        AssistantReply R(string text, List<string>? quick = null, List<AssistantLink>? links = null) => new(text, quick ?? Menu, links ?? [], false);

        // A booking reference in the question: tell its payment status.
        var hit = f.Pay.Concat(f.Collect).FirstOrDefault(i => i.Reference != null && t.Contains(i.Reference.ToLowerInvariant()));
        var claimHit = f.Claims.FirstOrDefault(c => c.Booking != null && t.Contains(c.Booking.Reference.ToLowerInvariant()));
        if (hit != null || claimHit != null)
        {
            var parts = new List<string>();
            if (hit != null) parts.Add($"{Name(hit)}: {Money(hit.Currency, hit.Outstanding)} still to pay of {Money(hit.Currency, hit.Total)}, {When(hit)}.");
            else parts.Add($"{claimHit!.Booking!.Reference}: nothing is waiting to be paid.");
            if (claimHit != null) parts.Add($"Latest manual payment {Money(claimHit.Currency, claimHit.Final)}: {PaymentClaimService.Stage(claimHit)}.");
            return (true, R(string.Join(" ", parts), null, [new("Open payments", f.Pay.Contains(hit!) ? "/app/payments?tab=pay" : "/app/payments")]));
        }
        if (Has("support", "human", "agent help", "talk to", "call me", "complain"))
            return (true, R($"{Brand.Name} support can help with any payment question or dispute. Open a support chat and mention the booking reference.", null, [new("Open support", "/app/support")]));
        if (Has("confirm", "level 2", "verify", "approve"))
        {
            var mine = f.Claims.Where(c => c.BuyerId == me && c.Status == PaymentClaimStatus.PendingBuyer).ToList();
            var l1 = f.Claims.Where(c => c.SellerId == me && c.Status == PaymentClaimStatus.Pending).ToList();
            var l2 = f.Claims.Where(c => c.SellerId == me && c.Status == PaymentClaimStatus.PendingApproval).ToList();
            if (mine.Count == 0 && l1.Count == 0 && l2.Count == 0)
                return (true, R(FlowText(f.Rules, "Nothing is waiting for you.")));
            var lines = mine.Select(c => $"• Confirm {Money(c.Currency, c.Final)} from {c.Seller.AgencyName} for {(c.Booking?.Reference ?? "the credit account")} (level 2)")
                .Concat(l1.Select(c => $"• Check your bank and mark {Money(c.Currency, c.Amount)} sent by {c.Buyer.AgencyName} for {(c.Booking?.Reference ?? "the credit account")} as received (level 1)"))
                .Concat(l2.Select(c => $"• Approve {Money(c.Currency, c.Final)} from {c.Buyer.AgencyName} for {(c.Booking?.Reference ?? "the credit account")}, marked received by {c.Level1By} (level 2: the owner or a Manager, not the same person)"));
            return (true, R("Waiting for you:\n" + string.Join("\n", lines) + "\nOpen Payments follow-up and use Confirm, or say it doesn't match.", null, [new("Open payments", mine.Count > 0 ? "/app/payments?tab=pay" : "/app/payments")]));
        }
        if (Has("dispute", "doesn't match", "does not match", "wrong amount", "not match", "mismatch"))
            return (true, R(f.Rules.Flow == "New" && f.Rules.TwoLevel
                ? "If the seller marked a different amount as received than you sent, open Payments follow-up → To pay and choose \"Doesn't match\" on that payment with what is wrong. Nothing is marked paid; settle it with the seller, who can correct the amount."
                : "If the amount or reference the supplier recorded is wrong, open Payments follow-up → To pay, and choose \"Doesn't match\" on that payment with what is wrong. Nothing is marked paid until it is sorted out with the supplier."
                , null, [new("Open To pay", "/app/payments?tab=pay")]));
        if (Has("where", "status", "pending", "stuck", "my payment", "proof"))
        {
            var open = f.Claims.Where(c => ManualPayService.Open.Contains(c.Status)).Take(5).ToList();
            if (open.Count == 0) return (true, R("You have no manual payment waiting. Online payments are marked paid at once. To send a manual payment, open the booking (or Handshakes → Pay) and attach the proof."));
            return (true, R("Your open manual payments:\n" + string.Join("\n", open.Select(c => $"• {Money(c.Currency, c.Final)} {(c.BuyerId == me ? $"to {c.Seller.AgencyName}" : $"from {c.Buyer.AgencyName}")} for {(c.Booking?.Reference ?? "the credit account")}: {PaymentClaimService.Stage(c)}{(c.EscalatedAt != null ? $" ({Brand.Name} support is following up)" : "")}")),
                null, [new("Open payments", "/app/payments")]));
        }
        if (Has("collect", "receivable", "buyers owe", "owe me", "to receive"))
        {
            if (!f.Seller || f.Collect.Count == 0) return (true, R("Nothing to collect right now."));
            var top = f.Collect.Take(5).Select(i => $"• {i.Counterparty}: {Money(i.Currency, i.Outstanding)} for {Name(i)}, {When(i)}");
            return (true, R("To collect:\n" + string.Join("\n", top) + "\nUse Remind on Payments follow-up, or record money you received (the buyer then confirms it).", null, [new("Open To collect", "/app/payments")]));
        }
        if (Has("owe", "to pay", "due", "pay?", "outstanding", "balance", "what do i have"))
        {
            if (f.Pay.Count == 0) return (true, R("You have nothing to pay right now."));
            var top = f.Pay.Take(5).Select(i => $"• {Money(i.Currency, i.NextAmount > 0 ? i.NextAmount : i.Outstanding)} to {i.Counterparty} for {Name(i)}, {When(i)}{(i.NextLabel != null && i.Kind == "booking" ? $" ({i.NextLabel})" : "")}");
            return (true, R("To pay:\n" + string.Join("\n", top) + "\nPay online from Payments follow-up → To pay; it is marked paid at once.", null, [new("Open To pay", "/app/payments?tab=pay")]));
        }
        if (Has("online", "how do i pay", "how to pay", "pay now", "gateway", "card", "netbanking"))
            return (true, R($"Paying online is the quickest: open Payments follow-up → To pay (or the booking) and press Pay. It goes through the supplier's own gateway or {Brand.Name}'s, and the booking is marked paid at once, with no confirmations needed.",
                null, [new("Open To pay", "/app/payments?tab=pay")]));
        if (Has("manual", "offline", "bank transfer", "upi", "cash", "cheque", "neft", "rtgs", "rule", "limit", "why can't", "not allowed"))
        {
            var s = f.Rules;
            var rules = new List<string>();
            if (s.OnlineFirst) rules.Add("pay online when it's available; a manual payment then needs a reason");
            if (s.ProofRequired) rules.Add("a transaction reference (UTR / UPI / cheque or receipt number) and a proof file are required");
            if (s.BlockDuplicateRefs) rules.Add("the same reference can't be used twice");
            var lim = s.MaxPerPayment.Where(x => x.Value > 0).Select(x => $"{x.Key} {x.Value:N0} each").Concat(s.MaxPerMonth.Where(x => x.Value > 0).Select(x => $"{x.Key} {x.Value:N0} a month")).ToList();
            if (lim.Count > 0) rules.Add("limits: " + string.Join(", ", lim));
            if (s.TrustedOnly) rules.Add("some plans or agencies may be online only");
            var steps = " " + FlowText(s, "Then:").TrimStart();
            return (true, R("Manual payments: " + (rules.Count > 0 ? string.Join("; ", rules) + "." : "allowed.") + steps));
        }
        if (Has("hi", "hello", "hey", "help", "menu", "start"))
            return (true, R("I can tell you what to pay or collect, where a manual payment stands, how to pay online and the manual payment rules. Tap a question below."));
        return (false, R($"Sorry, I didn't get that. Try one of these questions, or ask {Brand.Name} support.", null, [new("Open support", "/app/support")]));
    }

    /// <summary>The confirmation steps in words, for the flow the admin chose.</summary>
    static string FlowText(ManualPaySettingsDto s, string lead) => !s.TwoLevel ? $"{lead} the supplier approves it with the proof, then it counts."
        : s.Flow == "New"
            ? $"{lead} a manual payment is checked twice at the seller: level 1, a person at the seller checks the bank and marks \"Money arrived\" with the amount (within {s.SupplierHours} h); level 2, a different person (the owner or a Manager) approves it (within {s.BuyerHours} h{(s.AutoApproveNewFlow ? ", after that it is approved automatically" : ", after that the owner and Managers are reminded")}). It is marked paid only after level 2. The buyer sees Sent, Received by seller, then Approved / paid (or Rejected with the reason)."
            : $"{lead} a manual payment needs two confirmations: level 1, the supplier confirms the money arrived (within {s.SupplierHours} h); level 2, the buyer agency confirms the amount and reference (within {s.BuyerHours} h{(s.AutoConfirmSilentBuyer ? ", after that it is confirmed automatically" : "")}). It counts only after both.";

    // ---------------- AI (Gemini) ----------------
    private async Task<AssistantReply?> AiAsync(int me, string q, Facts f)
    {
        var o = keys.Ocr(ocr.Value);
        var simulated = o.Provider == "Simulated";
        if (!simulated && (o.Provider != "Gemini" || string.IsNullOrWhiteSpace(o.Gemini.ApiKey))) return null;
        var k = $"payassist:{me}:{DateTime.UtcNow:yyyyMMdd}";
        var used = cache.GetOrCreate(k, e => { e.AbsoluteExpirationRelativeToNow = TimeSpan.FromDays(1); return 0; });
        if (used >= AiPerDay) return null;
        cache.Set(k, used + 1, TimeSpan.FromDays(1));
        var facts = new
        {
            toPay = f.Pay.Take(15).Select(i => new { i.Reference, i.Title, supplier = i.Counterparty, i.Currency, i.Outstanding, i.NextAmount, i.NextLabel, i.NextDue, i.OverdueDays, i.ProofStage }),
            toCollect = f.Collect.Take(15).Select(i => new { i.Reference, i.Title, buyer = i.Counterparty, i.Currency, i.Outstanding, i.NextDue, i.OverdueDays, i.ProofStage }),
            manualPayments = f.Claims.Take(15).Select(c => new { booking = c.Booking?.Reference, c.Currency, amount = c.Final, stage = PaymentClaimService.Stage(c), mine = c.BuyerId == me ? "I paid" : "I receive", c.CreatedAt }),
            rules = new { f.Rules.TwoLevel, f.Rules.OnlineFirst, f.Rules.MaxPerPayment, f.Rules.MaxPerMonth, f.Rules.ProofRequired, f.Rules.SupplierHours, f.Rules.BuyerHours, f.Rules.AutoConfirmSilentBuyer },
        };
        if (simulated) return new AssistantReply($"(AI) I looked at your payments: {f.Pay.Count} to pay, {f.Collect.Count} to collect, {f.Claims.Count(c => ManualPayService.Open.Contains(c.Status))} manual payment(s) open. Ask about a booking reference for details.", Menu, [new("Open payments", "/app/payments")], true);
        var prompt = $"You are the payments helper of {Brand.Name}, a B2B travel marketplace for agencies. Answer in at most 5 short sentences, plain text, " +
            $"using ONLY the facts below (amounts, due dates, stages). If the facts don't answer it, say so and suggest {Brand.Name} support. Never promise refunds or change anything. " +
            "Payments online are marked paid at once; manual ones need the supplier (level 1) then the buyer agency (level 2) to confirm.\n" +
            $"Facts (JSON): {JsonSerializer.Serialize(facts)}\nQuestion: {q}";
        try
        {
            var body = new { contents = new[] { new { parts = new object[] { new { text = prompt } } } }, generationConfig = new { temperature = 0.2, maxOutputTokens = 400 } };
            using var req = new HttpRequestMessage(HttpMethod.Post, $"https://generativelanguage.googleapis.com/v1beta/models/{Uri.EscapeDataString(o.Gemini.Model)}:generateContent") { Content = JsonContent.Create(body) };
            req.Headers.Add("x-goog-api-key", o.Gemini.ApiKey);
            using var res = await http.CreateClient("ocr").SendAsync(req);
            var text = await res.Content.ReadAsStringAsync();
            if (!res.IsSuccessStatusCode) { log.LogWarning("Payment assistant Gemini {Status}", (int)res.StatusCode); return null; }
            using var doc = JsonDocument.Parse(text);
            var answer = doc.RootElement.GetProperty("candidates")[0].GetProperty("content").GetProperty("parts")[0].GetProperty("text").GetString()?.Trim();
            return string.IsNullOrWhiteSpace(answer) ? null : new AssistantReply(answer.Length > 1200 ? answer[..1200] : answer, Menu, [new("Open payments", "/app/payments")], true);
        }
        catch (Exception e) { log.LogWarning(e, "Payment assistant AI failed"); return null; }
    }
}

[ApiController]
[Authorize]
[Route("api/payassist")]
public class PaymentAssistantController(PaymentAssistant bot, ManualPayService manual) : ControllerBase
{
    private async Task On() { if (!(await manual.GetAsync()).Assistant) throw new AppException("The payment assistant is switched off.", 404); }

    /// <summary>The assistant's name, subtitle and picture (any login; admin edits them, 1 Dec 2026).</summary>
    [HttpGet("profile")]
    public Task<AssistantProfile> Profile([FromServices] AppDbContext db) => AssistantProfiles.GetAsync(db);

    [HttpGet("hello")]
    public async Task<AssistantReply> Hello() { await On(); return await bot.HelloAsync(User.UserId()); }

    [HttpPost]
    public async Task<AssistantReply> Ask(AssistantAsk a) { await On(); return await bot.AskAsync(User.UserId(), a.Message); }
}

/// <summary>
/// The assistant's name, subtitle and picture for everything (owner, 1 Dec 2026: "editable name in admin and one image like the guide tour image";
/// then "it's now not payment only, it's for all": its own settings page, a general subtitle, the same name on the support-chat bot, ticket
/// answers and the website help bubble):
/// default "Sakha" with the guide-tour character. SiteSettings assistant.profile; edited on Admin → All settings → Assistant (`/admin/assistant`,
/// Super admin). The picture is an uploaded image (/uploads/…) or the guide character (/guide/…).
/// </summary>
public record AssistantProfile(string Name = "Sakha", string Subtitle = "", string? Image = "/guide/mascot.webp");

public static class AssistantProfiles
{
    public const string Key = "assistant.profile";
    public static async Task<AssistantProfile> GetAsync(AppDbContext db)
    {
        var v = await db.SiteSettings.AsNoTracking().Where(x => x.Key == Key).Select(x => x.Value).FirstOrDefaultAsync();
        try { if (v != null && System.Text.Json.JsonSerializer.Deserialize<AssistantProfile>(v, Marketplace4Travel.Api.Contracts.Json.Options) is { } p) return Fill(p); } catch { }
        return Fill(new AssistantProfile());
    }
    /// <summary>An empty subtitle follows the brand name ("Your {brand} assistant").</summary>
    private static AssistantProfile Fill(AssistantProfile p) => string.IsNullOrWhiteSpace(p.Subtitle) ? p with { Subtitle = $"Your {Brand.Name} assistant" } : p;
    public static async Task<AssistantProfile> SaveAsync(AppDbContext db, AssistantProfile p)
    {
        var name = (p.Name ?? "").Trim();
        if (name.Length is < 2 or > 30) throw new AppException("The name must be 2 to 30 characters.");
        if (System.Text.RegularExpressions.Regex.IsMatch(name, @"[<>{}]")) throw new AppException("The name can't contain < > { }.");
        var sub = (p.Subtitle ?? "").Trim();
        if (sub.Length > 60) throw new AppException("The subtitle can be at most 60 characters.");
        var img = string.IsNullOrWhiteSpace(p.Image) ? null : p.Image.Trim();
        if (img != null && !(img.StartsWith("/uploads/") || img.StartsWith("/guide/")) || img?.Contains("..") == true)
            throw new AppException("Upload the picture here, or use the guide character.");
        var clean = new AssistantProfile(name, sub, img);
        var row = await db.SiteSettings.FirstOrDefaultAsync(x => x.Key == Key);
        if (row == null) db.SiteSettings.Add(row = new SiteSetting { Key = Key });
        row.Value = System.Text.Json.JsonSerializer.Serialize(clean, Marketplace4Travel.Api.Contracts.Json.Options);
        await db.SaveChangesAsync();
        return Fill(clean);
    }
}

/// <summary>The website help bubble shows the same name and picture (no login).</summary>
[ApiController]
[AllowAnonymous]
[Route("api/public/assistant-profile")]
public class PublicAssistantProfileController(AppDbContext db) : ControllerBase
{
    [HttpGet] public Task<AssistantProfile> Get() => AssistantProfiles.GetAsync(db);
}

[ApiController]
[Authorize(Roles = nameof(UserRole.Admin))]
[Route("api/admin/assistant-profile")]
public class AssistantProfileController(AppDbContext db) : ControllerBase
{
    [HttpGet] public Task<AssistantProfile> Get() => AssistantProfiles.GetAsync(db);

    [HttpPut]
    public async Task<IActionResult> Save(AssistantProfile p)
    {
        await SuperAdminOnly.CheckAsync(db, User);
        return Ok(new { profile = await AssistantProfiles.SaveAsync(db, p), message = "Assistant name and picture saved" });
    }
}
