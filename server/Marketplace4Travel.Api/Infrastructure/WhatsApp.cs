using System.Collections.Concurrent;
using System.Net;
using System.Security.Claims;
using System.Text.Json;
using System.Text.RegularExpressions;
using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>One WhatsApp message MP4 sent (or tried to): login codes and alerts. Counts the free messages per month and what was charged.</summary>
public class WhatsAppMessage
{
    public int Id { get; set; }
    /// <summary>The agency the message is for (null = an admin / platform test).</summary>
    public int? UserId { get; set; }
    /// <summary>otp / alert / test.</summary>
    public string Purpose { get; set; } = "alert";
    /// <summary>Mp4 (MP4's number) or Own (the agency's own account).</summary>
    public string Via { get; set; } = "Mp4";
    public string Provider { get; set; } = "Nexa";
    public string ToMasked { get; set; } = "";
    public string Template { get; set; } = "";
    /// <summary>Sent / Failed / Skipped.</summary>
    public string Status { get; set; } = "Sent";
    public string? ErrorCode { get; set; }
    public string? Error { get; set; }
    public string? ProviderMessageId { get; set; }
    public string? MetaMessageId { get; set; }
    public decimal Charged { get; set; }
    public bool Free { get; set; }
    public DateTime At { get; set; } = DateTime.UtcNow;
}

/// <summary>Admin: MP4's WhatsApp supplier (NEXA now; others later), the login-code and alert templates, and the agency add-on.</summary>
public record WaSettings(bool Enabled = false, string Provider = "Nexa", string BaseUrl = "", string ApiKeyProtected = "", string Language = "",
    bool OtpOn = true, string OtpTemplate = "login_otp", bool OtpSms = false,
    string AlertTemplate = "mp4_alert", int AlertVars = 3, bool AgenciesOn = true, List<string>? Plans = null, Dictionary<string, int>? FreePerPlan = null, decimal PricePerMessage = 0.50m,
    Dictionary<string, WaTpl>? Templates = null);
/// <summary>A purpose template's name in NEXA and whether it is in use (switched on once approved in NEXA; off = the general alert template).</summary>
public record WaTpl(string Name = "", bool On = false);
/// <summary>One purpose with its own WhatsApp template (owner, 27 Nov 2026: "different ticket copy, enquiry, sales report, sales achieve, analysis";
/// chose booking + ticket copy, payment + travel reminders, enquiry, sales report + targets + analysis; end customers too).
/// Every purpose template has the same three variables: {{1}} name, {{2}} the message, {{3}} a link. Body = the suggested text to create in NEXA.</summary>
public record WaPurpose(string Key, string Label, string DefaultName, string Audience, string[] Types, string Body, string[] Example);
public record WaPurposeView(string Key, string Label, string Name, bool On, string Audience, string Body, List<string> Example, int SentThisMonth);
public record WaAdminView(bool Enabled, string Provider, List<string> Providers, string BaseUrl, bool KeySet, string Language, bool OtpOn, string OtpTemplate, bool OtpSms,
    string AlertTemplate, int AlertVars, bool AgenciesOn, List<string> Plans, Dictionary<string, int> FreePerPlan, decimal PricePerMessage, int AgenciesUsing, int SentThisMonth,
    List<WaPurposeView>? Purposes = null);
public record WaAdminUpdate(bool Enabled, string Provider, string? BaseUrl, string? ApiKey, string? Language, bool OtpOn, string? OtpTemplate, bool OtpSms,
    string? AlertTemplate, int AlertVars, bool AgenciesOn, List<string>? Plans, Dictionary<string, int>? FreePerPlan, decimal PricePerMessage,
    Dictionary<string, WaTpl>? Templates = null);
/// <summary>An agency's WhatsApp alerts add-on: MP4's number (free per plan, then per message from the wallet) or its own account.</summary>
public record WaAgency(bool On = false, string Mode = "Mp4", List<string>? Groups = null, string? Phone = null, string Provider = "Nexa", string BaseUrl = "",
    string ApiKeyProtected = "", string AlertTemplate = "", string Language = "", int AlertVars = 3,
    bool CustomerTicket = false, bool CustomerReminder = false, DateTime? CustomerSince = null);
public record WaAgencyView(bool Allowed, string? WhyNot, bool On, string Mode, List<string> Groups, List<MailGroup> AllGroups, string? Phone, string Provider, List<string> Providers,
    string BaseUrl, bool OwnKeySet, string AlertTemplate, int AlertVars, int FreePerMonth, int UsedThisMonth, decimal PricePerMessage, decimal ChargedThisMonth, decimal? WalletBalance, List<WaLogRow> Recent,
    bool CustomerTicket = false, bool CustomerReminder = false, bool TicketTemplateReady = false, bool ReminderTemplateReady = false, int CustomerSentThisMonth = 0);
public record WaAgencyUpdate(bool On, string Mode, List<string>? Groups, string? Phone, string? Provider, string? BaseUrl, string? ApiKey, string? AlertTemplate, int AlertVars,
    bool? CustomerTicket = null, bool? CustomerReminder = null);
public record WaLogRow(int Id, DateTime At, string? Agency, string Purpose, string Via, string Provider, string To, string Template, string Status, string? ErrorCode, string? Error, decimal Charged, bool Free);
public record WaTestRequest(string To, string Kind);
public record WaSend(string To, string Template, string Language, Dictionary<string, string>? Variables, string? OtpCode);
public record WaResult(bool Ok, string? ProviderMessageId = null, string? MetaMessageId = null, string? ErrorCode = null, string? Error = null);

/// <summary>A WhatsApp supplier. NEXA today; another supplier = another class with its own Type, added to <see cref="WhatsAppService.Providers"/>.</summary>
public interface IWaProvider
{
    string Type { get; }
    Task<WaResult> SendAsync(string baseUrl, string apiKey, WaSend s, CancellationToken ct);
}

/// <summary>
/// NEXA external API (developer guide v1.0, 25 Nov 2026): POST {base}/api/external/messages/send with X-Api-Key; approved templates only;
/// numbers digits only with country code; branch on success / errorCode; retry only on 429 (short, growing wait); never log the key or the code.
/// </summary>
public class NexaProvider(IHttpClientFactory http) : IWaProvider
{
    public string Type => "Nexa";
    public async Task<WaResult> SendAsync(string baseUrl, string apiKey, WaSend s, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(baseUrl) || string.IsNullOrWhiteSpace(apiKey)) return new WaResult(false, ErrorCode: "NOT_SET_UP", Error: "The NEXA address or key is missing.");
        var client = http.CreateClient("nexa");
        client.Timeout = TimeSpan.FromSeconds(30);
        var body = new Dictionary<string, object?> { ["toNumber"] = s.To, ["templateName"] = s.Template };
        if (!string.IsNullOrWhiteSpace(s.Language)) body["language"] = s.Language;
        if (s.OtpCode != null) body["otpCode"] = s.OtpCode; else if (s.Variables is { Count: > 0 }) body["variables"] = s.Variables;
        for (var attempt = 1; ; attempt++)
        {
            // A plain JSON body with its length (not chunked), as every server expects.
            using var req = new HttpRequestMessage(HttpMethod.Post, baseUrl.TrimEnd('/') + "/api/external/messages/send") { Content = new StringContent(JsonSerializer.Serialize(body), System.Text.Encoding.UTF8, "application/json") };
            req.Headers.Add("X-Api-Key", apiKey);
            HttpResponseMessage res;
            try { res = await client.SendAsync(req, ct); }
            catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException && !ct.IsCancellationRequested)
            { return new WaResult(false, ErrorCode: "NETWORK", Error: "NEXA could not be reached (timeout or network). Not retried, so no double message."); }
            using (res)
            {
                JsonElement root = default; var parsed = false;
                try { root = JsonDocument.Parse(await res.Content.ReadAsStringAsync(ct)).RootElement; parsed = true; } catch { /* not JSON */ }
                string? Str(JsonElement e, string k) => e.ValueKind == JsonValueKind.Object && e.TryGetProperty(k, out var v) && v.ValueKind is JsonValueKind.String or JsonValueKind.Number ? v.ToString() : null;
                var code = parsed ? Str(root, "errorCode") : null;
                if (res.StatusCode == (HttpStatusCode)429 && code == "RATE_LIMIT_EXCEEDED" && attempt < 4)
                {
                    await Task.Delay(TimeSpan.FromSeconds(2 * attempt), ct);
                    continue;
                }
                var success = parsed && root.ValueKind == JsonValueKind.Object && root.TryGetProperty("success", out var sv) && sv.ValueKind == JsonValueKind.True;
                if (res.IsSuccessStatusCode && success)
                {
                    var data = root.TryGetProperty("data", out var d) ? d : default;
                    return new WaResult(true, Str(data, "messageLogId"), Str(data, "metaMessageId"));
                }
                return new WaResult(false, ErrorCode: code ?? $"HTTP_{(int)res.StatusCode}", Error: (parsed ? Str(root, "message") : null) ?? $"NEXA answered {(int)res.StatusCode}.");
            }
        }
    }
}

/// <summary>Test servers: sends nothing. Template "missing" = TEMPLATE_NOT_FOUND, a number ending 0000 = Meta refused it.</summary>
public class SimulatedWaProvider : IWaProvider
{
    public string Type => "Simulated";
    public Task<WaResult> SendAsync(string baseUrl, string apiKey, WaSend s, CancellationToken ct) =>
        Task.FromResult(s.Template == "missing" ? new WaResult(false, ErrorCode: "TEMPLATE_NOT_FOUND", Error: "No template of that name for this company.")
            : s.To.EndsWith("0000") ? new WaResult(false, ErrorCode: "META_REFUSED", Error: "This number is not on WhatsApp.")
            : new WaResult(true, $"sim-{Random.Shared.Next(100000, 999999)}", $"wamid.SIM{Guid.NewGuid():N}"));
}

/// <summary>The purpose templates (27 Nov 2026). Add a purpose here: key, label, default NEXA name, who gets it, the alert types it covers, the text.</summary>
public static class WaTemplates
{
    public const string Ticket = "ticket", Travel = "travel";
    public static readonly WaPurpose[] All =
    [
        new("booking", "Booking confirmed (to the buying agency)", "mp4_booking_confirmed", "Agency", ["booking.confirmed"],
            $"Hello {{{{1}}}}, your booking is confirmed ✅\n\n{{{{2}}}}\n\nView the booking: {{{{3}}}}\n\n– {Brand.Name}",
            ["Priya", "BK00123: Goa Beach Holiday 4N, 12 Dec 2026, 2 adults, confirmed by Coastal Beach Festivals. PNR ABC123", "https://your-domain.com/app/trips?booking=123"]),
        new(Ticket, "Ticket / voucher copy (to the end customer)", "mp4_ticket_copy", "Customer", [],
            "Dear {{1}}, your booking is confirmed ✅\n\n{{2}}\n\nYour ticket / voucher: {{3}}\n\nHave a great trip!",
            ["Ravi Kumar", "Goa Beach Holiday 4N on Sat, 12 Dec 2026. Ref BK00123, PNR ABC123. Booked by Skyline Travels, +91 98450 11223", "https://your-domain.com/voucher/1x-AbCdEf123"]),
        new("payment", "Payment reminder (to the buying agency)", "mp4_payment_reminder", "Agency", ["payment.reminder"],
            $"Hello {{{{1}}}}, a payment reminder 💳\n\n{{{{2}}}}\n\nPay or see the details: {{{{3}}}}\n\n– {Brand.Name}",
            ["Priya", "Coastal Beach Festivals: INR 12,500 for BK00123 (Goa Beach Holiday) is due on 15 Dec 2026.", "https://your-domain.com/app/payments?tab=pay"]),
        new(Travel, "Travel reminder, 1 day before (to the end customer)", "mp4_travel_reminder", "Customer", [],
            "Dear {{1}}, a reminder for your trip tomorrow 🧳\n\n{{2}}\n\nYour ticket / voucher: {{3}}\n\nHave a great trip!",
            ["Ravi Kumar", "Goa Beach Holiday 4N on Sat, 12 Dec 2026. Ref BK00123, PNR ABC123. Questions: Skyline Travels, +91 98450 11223", "https://your-domain.com/voucher/1x-AbCdEf123"]),
        new("enquiry", "New enquiry / CRM follow-up (to the agency or its staff)", "mp4_new_enquiry", "Agency", ["crm.enquiry", "crm.email", "crm.assigned", "crm.followup", "crm.lead", "crm.urgent"],
            $"Hello {{{{1}}}}, you have a new enquiry 📩\n\n{{{{2}}}}\n\nOpen the CRM: {{{{3}}}}\n\n– {Brand.Name}",
            ["Priya", "New website enquiry: Ravi Kumar asked about Kerala 5 nights for 2 adults. Call back: +91 90000 00001.", "https://your-domain.com/app/crm"]),
        new("report", $"Daily sales report (to the agency owner / {Brand.Name} admins)", "mp4_sales_report", "Agency", ["pulse.daily"],
            $"Hello {{{{1}}}}, here is your sales report 📊\n\n{{{{2}}}}\n\nFull report: {{{{3}}}}\n\n– {Brand.Name}",
            ["Priya", "Today INR 1,25,000 from 14 sales (usual day INR 98,000): Good. Top product: Flights INR 80,000.", "https://your-domain.com/app/sales-pulse"]),
        new("target", "Sales target achieved / behind pace / weekly", "mp4_target_update", "Agency", ["target.achieved", "target.behind", "target.weekly"],
            $"Hello {{{{1}}}}, sales target update 🎯\n\n{{{{2}}}}\n\nSee your targets: {{{{3}}}}\n\n– {Brand.Name}",
            ["Priya", "Target achieved! November sales INR 10,00,000 reached on 27 Nov (target INR 9,50,000).", "https://your-domain.com/app/targets"]),
        new("analysis", "Sales analysis: weekly summary, sudden peaks / drops", "mp4_sales_analysis", "Agency", ["pulse.weekly", "pulse.change"],
            $"Hello {{{{1}}}}, your sales analysis 📈\n\n{{{{2}}}}\n\nOpen Sales pulse: {{{{3}}}}\n\n– {Brand.Name}",
            ["Priya", "Last week INR 6,40,000 from 52 sales, up 18% on the week before. Best product: Holidays. Best day: Fri INR 1,90,000.", "https://your-domain.com/app/sales-pulse"]),
    ];

    public static WaPurpose? ForType(string? type) => type == null ? null : All.FirstOrDefault(p => p.Types.Contains(type));

    /// <summary>The template to use for a purpose (MP4's account), or null while it is off (= the general alert template).</summary>
    public static string? Active(WaSettings s, string key) =>
        s.Templates != null && s.Templates.TryGetValue(key, out var t) && t.On ? (t.Name.Length > 0 ? t.Name : All.First(p => p.Key == key).DefaultName) : null;
}

/// <summary>Process-wide WhatsApp rules (loaded at start and after every save), so a notification needs no extra database read.</summary>
public static class WaRules
{
    public static volatile WaSettings? Platform;
    public static readonly ConcurrentDictionary<int, WaAgency> Agencies = new();
    public static bool Ready => Platform is { Enabled: true } p && (p.Provider == "Simulated" || (p.BaseUrl.Length > 0 && p.ApiKeyProtected.Length > 0));
    public static bool OtpByWhatsApp => Ready && Platform!.OtpOn && Platform.OtpTemplate.Length > 0;
    /// <summary>Should this alert go to the agency on WhatsApp (add-on on, group picked)?</summary>
    public static bool AlertFor(int userId, string type) =>
        Ready && Platform!.AgenciesOn && Agencies.TryGetValue(userId, out var a) && a.On && (a.Groups ?? []).Contains(MailRules.GroupOf(type));
}

public class WhatsAppService(AppDbContext db, IDataProtectionProvider protection, IEnumerable<IWaProvider> providers, ILogger<WhatsAppService> log, IConfiguration config)
{
    private const string Key = "wa.settings";
    private static string AgencyKey(int id) => $"wa.agency.{id}";
    private IDataProtector P => protection.CreateProtector("whatsapp-key");
    public static readonly string[] Providers = ["Nexa", "Simulated"];
    public static readonly string[] AllPlans = Enum.GetNames<PlanTier>();
    public static Dictionary<string, int> DefaultFree => new() { ["Basic"] = 0, ["BasicPlus"] = 25, ["Premium"] = 50, ["PremiumPlus"] = 100, ["PremiumPlusApi"] = 200 };
    private IWaProvider Provider(string type) => providers.FirstOrDefault(p => p.Type == type) ?? providers.First(p => p.Type == "Simulated");

    // ---------------- Settings ----------------
    public async Task<WaSettings> SettingsAsync()
    {
        var v = await db.SiteSettings.AsNoTracking().Where(s => s.Key == Key).Select(s => s.Value).FirstOrDefaultAsync();
        var s = (v != null ? Json.Deserialize<WaSettings>(v) : null) ?? new WaSettings();
        return s with { Plans = s.Plans ?? [.. AllPlans], FreePerPlan = s.FreePerPlan ?? DefaultFree };
    }

    public async Task LoadAsync()
    {
        WaRules.Platform = await SettingsAsync();
        var rows = await db.SiteSettings.AsNoTracking().Where(s => s.Key.StartsWith("wa.agency.")).ToListAsync();
        WaRules.Agencies.Clear();
        foreach (var r in rows)
            if (int.TryParse(r.Key["wa.agency.".Length..], out var id) && Json.Deserialize<WaAgency>(r.Value) is { } a) WaRules.Agencies[id] = a;
    }

    private async Task PutAsync(string key, object value)
    {
        var row = await db.SiteSettings.FirstOrDefaultAsync(x => x.Key == key);
        if (row == null) db.SiteSettings.Add(row = new SiteSetting { Key = key });
        row.Value = Json.Serialize(value);
        await db.SaveChangesAsync();
    }

    private static readonly Regex TemplateName = new("^[a-z0-9_]{1,100}$");
    /// <summary>https only; plain http just for a NEXA running on this machine (local testing).</summary>
    private static bool GoodUrl(string u) => Uri.TryCreate(u, UriKind.Absolute, out var x) && (x.Scheme == Uri.UriSchemeHttps || (x.Scheme == Uri.UriSchemeHttp && x.IsLoopback));
    private static string Tpl(string? t, string fallback) => string.IsNullOrWhiteSpace(t) ? fallback : t.Trim().ToLowerInvariant();

    public async Task<WaAdminView> AdminViewAsync()
    {
        var s = await SettingsAsync();
        var month = new DateTime(DateTime.UtcNow.Year, DateTime.UtcNow.Month, 1, 0, 0, 0, DateTimeKind.Utc);
        var sent = await db.WhatsAppMessages.CountAsync(m => m.At >= month && m.Status == "Sent");
        var byTpl = await db.WhatsAppMessages.Where(m => m.At >= month && m.Status == "Sent").GroupBy(m => m.Template).Select(g => new { g.Key, N = g.Count() }).ToDictionaryAsync(x => x.Key, x => x.N);
        var purposes = WaTemplates.All.Select(p =>
        {
            var t = s.Templates?.GetValueOrDefault(p.Key) ?? new WaTpl();
            var name = t.Name.Length > 0 ? t.Name : p.DefaultName;
            return new WaPurposeView(p.Key, p.Label, name, t.On, p.Audience, p.Body, [.. p.Example], byTpl.GetValueOrDefault(name));
        }).ToList();
        return new WaAdminView(s.Enabled, s.Provider, [.. Providers], s.BaseUrl, s.ApiKeyProtected.Length > 0, s.Language, s.OtpOn, s.OtpTemplate, s.OtpSms, s.AlertTemplate, s.AlertVars,
            s.AgenciesOn, s.Plans!, s.FreePerPlan!, s.PricePerMessage, WaRules.Agencies.Count(a => a.Value.On), sent, purposes);
    }

    public async Task SaveAdminAsync(WaAdminUpdate u)
    {
        var s = await SettingsAsync();
        var provider = Providers.Contains(u.Provider) ? u.Provider : "Nexa";
        var baseUrl = (u.BaseUrl ?? "").Trim().TrimEnd('/');
        if (baseUrl.Length > 0 && !GoodUrl(baseUrl)) throw new AppException("Enter the NEXA address with https://, e.g. https://api.nexa.example.");
        var otpTpl = Tpl(u.OtpTemplate, "login_otp"); var alertTpl = Tpl(u.AlertTemplate, "mp4_alert");
        if (!TemplateName.IsMatch(otpTpl) || !TemplateName.IsMatch(alertTpl)) throw new AppException("Template names: small letters, digits and _ only, as in the NEXA panel.");
        if (u.AlertVars is < 1 or > 3) throw new AppException("The alert template has 1, 2 or 3 variables.");
        if (u.PricePerMessage is < 0 or > 100) throw new AppException("Check the price per message.");
        var key = string.IsNullOrEmpty(u.ApiKey) ? s.ApiKeyProtected : P.Protect(u.ApiKey.Trim());
        if (u.Enabled && provider == "Nexa" && (baseUrl.Length == 0 || key.Length == 0)) throw new AppException("To switch on, enter the NEXA address and API key.");
        var free = AllPlans.ToDictionary(p => p, p => Math.Clamp(u.FreePerPlan?.GetValueOrDefault(p) ?? 0, 0, 100000));
        // Purpose templates: a screen that doesn't send them (older page) keeps what was saved.
        var tpls = new Dictionary<string, WaTpl>();
        foreach (var p in WaTemplates.All)
        {
            var t = u.Templates?.GetValueOrDefault(p.Key) ?? s.Templates?.GetValueOrDefault(p.Key) ?? new WaTpl();
            var name = (t.Name ?? "").Trim().ToLowerInvariant();
            if (name.Length > 0 && !TemplateName.IsMatch(name)) throw new AppException($"{p.Label}: template names are small letters, digits and _ only, as in the NEXA panel.");
            tpls[p.Key] = new WaTpl(name == p.DefaultName ? "" : name, t.On);
        }
        await PutAsync(Key, new WaSettings(u.Enabled, provider, baseUrl, key, string.IsNullOrWhiteSpace(u.Language) ? "" : u.Language.Trim(), u.OtpOn, otpTpl, u.OtpSms, alertTpl, u.AlertVars,
            u.AgenciesOn, (u.Plans ?? []).Where(p => AllPlans.Contains(p)).Distinct().ToList(), free, Math.Round(u.PricePerMessage, 2), tpls));
        await LoadAsync();
    }

    // ---------------- Agency add-on ----------------
    private async Task<(bool Ok, string? Why, WaSettings S, User U)> AllowedAsync(int userId)
    {
        var s = await SettingsAsync();
        var u = await db.Users.AsNoTracking().FirstAsync(x => x.Id == userId);
        if (!s.Enabled || !s.AgenciesOn) return (false, $"WhatsApp alerts are not switched on by {Brand.Name} yet.", s, u);
        if (!s.Plans!.Contains(u.Plan.ToString())) return (false, $"WhatsApp alerts are not included in the {PlanRules.Name(u.Plan)} plan.", s, u);
        return (true, null, s, u);
    }

    private async Task<WaAgency> AgencyAsync(int userId)
    {
        var v = await db.SiteSettings.AsNoTracking().Where(x => x.Key == AgencyKey(userId)).Select(x => x.Value).FirstOrDefaultAsync();
        return (v != null ? Json.Deserialize<WaAgency>(v) : null) ?? new WaAgency(Groups: ["booking", "payment", "requests"]);
    }

    private static DateTime MonthStart => new(DateTime.UtcNow.Year, DateTime.UtcNow.Month, 1, 0, 0, 0, DateTimeKind.Utc);

    public async Task<WaAgencyView> AgencyViewAsync(int userId)
    {
        var (ok, why, s, u) = await AllowedAsync(userId);
        var a = await AgencyAsync(userId);
        var used = await db.WhatsAppMessages.CountAsync(m => m.UserId == userId && m.Purpose == "alert" && m.Via == "Mp4" && m.Status == "Sent" && m.At >= MonthStart);
        var charged = await db.WhatsAppMessages.Where(m => m.UserId == userId && m.At >= MonthStart).SumAsync(m => (decimal?)m.Charged) ?? 0;
        var wallet = await db.SellerAccounts.AsNoTracking().Where(x => x.UserId == userId).Select(x => (decimal?)x.WalletBalance).FirstOrDefaultAsync();
        var recent = await LogAsync(userId, 20);
        var cust = await db.WhatsAppMessages.CountAsync(m => m.UserId == userId && m.Purpose == "customer" && m.Status == "Sent" && m.At >= MonthStart);
        return new WaAgencyView(ok, why, a.On && ok, a.Mode, a.Groups ?? [], MailRules.Groups, a.Phone ?? Phones.Normalise(u.Phone, u.MarketCode), a.Provider, ["Nexa"],
            a.BaseUrl, a.ApiKeyProtected.Length > 0, a.AlertTemplate, a.AlertVars, s.FreePerPlan!.GetValueOrDefault(u.Plan.ToString()), used, s.PricePerMessage, charged, wallet, recent,
            a.CustomerTicket, a.CustomerReminder, WaTemplates.Active(s, WaTemplates.Ticket) != null, WaTemplates.Active(s, WaTemplates.Travel) != null, cust);
    }

    public async Task<WaAgencyView> AgencySaveAsync(int userId, WaAgencyUpdate r, ClaimsPrincipal? who = null)
    {
        var (ok, why, _, u) = await AllowedAsync(userId);
        if (r.On && !ok) throw new AppException(why ?? "Not available.");
        var old = await AgencyAsync(userId);
        var mode = r.Mode == "Own" ? "Own" : "Mp4";
        var phone = string.IsNullOrWhiteSpace(r.Phone) ? null : Phones.Normalise(r.Phone, u.MarketCode) ?? throw new AppException("Enter the WhatsApp number with its country code, e.g. +91 98450 11223.");
        var groups = (r.Groups ?? []).Where(g => MailRules.Groups.Any(x => x.Key == g)).Distinct().ToList();
        if (r.On && groups.Count == 0) throw new AppException("Pick at least one kind of alert.");
        var baseUrl = (r.BaseUrl ?? "").Trim().TrimEnd('/');
        if (baseUrl.Length > 0 && !GoodUrl(baseUrl)) throw new AppException("Enter your NEXA address with https://.");
        // An admin switched into the agency may not point its alerts at another WhatsApp account (27 Nov 2026).
        if (who != null && mode == "Own" && (old.Mode != "Own" || baseUrl != old.BaseUrl || !string.IsNullOrEmpty(r.ApiKey)))
            who.BlockWhenSwitched("change the agency's own WhatsApp account");
        var key = string.IsNullOrEmpty(r.ApiKey) ? old.ApiKeyProtected : P.Protect(r.ApiKey.Trim());
        var tpl = (r.AlertTemplate ?? "").Trim().ToLowerInvariant();
        if (mode == "Own" && r.On && (baseUrl.Length == 0 || key.Length == 0 || !TemplateName.IsMatch(tpl)))
            throw new AppException("With your own WhatsApp account, enter your NEXA address, API key and the approved alert template name.");
        if (r.AlertVars is < 1 or > 3) throw new AppException("The alert template has 1, 2 or 3 variables.");
        var ct = r.CustomerTicket ?? old.CustomerTicket; var cr = r.CustomerReminder ?? old.CustomerReminder;
        // Messages to customers start from the moment they are switched on (no flood of older bookings).
        var since = (ct || cr) ? (old.CustomerTicket || old.CustomerReminder ? old.CustomerSince ?? DateTime.UtcNow : DateTime.UtcNow) : (DateTime?)null;
        var a = new WaAgency(r.On, mode, groups, phone, "Nexa", baseUrl, key, tpl, "en", r.AlertVars, ct, cr, since);
        await PutAsync(AgencyKey(userId), a);
        WaRules.Agencies[userId] = a;
        return await AgencyViewAsync(userId);
    }

    // ---------------- Sending ----------------
    public static string Digits(string phone) => Regex.Replace(phone ?? "", @"\D", "");
    public static string Mask(string digits) => digits.Length > 4 ? new string('•', digits.Length - 4) + digits[^4..] : digits;
    /// <summary>WhatsApp variables can't have new lines, tabs or 4+ spaces (Meta rule); kept short.</summary>
    public static string Clean(string? s, int max) { var t = Regex.Replace((s ?? "").Replace('\n', ' ').Replace('\r', ' ').Replace('\t', ' '), " {2,}", " ").Trim(); return t.Length > max ? t[..(max - 1)] + "…" : t; }

    private async Task<WhatsAppMessage> SendLoggedAsync(int? userId, string purpose, string via, string provider, string baseUrl, string apiKey, WaSend send, CancellationToken ct)
    {
        var res = await Provider(provider).SendAsync(baseUrl, apiKey, send, ct);
        var m = new WhatsAppMessage
        {
            UserId = userId, Purpose = purpose, Via = via, Provider = provider, ToMasked = Mask(send.To), Template = send.Template, Status = res.Ok ? "Sent" : "Failed",
            ErrorCode = res.ErrorCode, Error = res.Error is { } e ? e[..Math.Min(400, e.Length)] : null, ProviderMessageId = res.ProviderMessageId, MetaMessageId = res.MetaMessageId,
        };
        db.WhatsAppMessages.Add(m);
        await db.SaveChangesAsync(ct);
        if (!res.Ok) log.LogWarning("WhatsApp {Purpose} to {To} failed: {Code}", purpose, m.ToMasked, res.ErrorCode); // never the key, the code or the full number
        return m;
    }

    private string Unprotect(string protectedKey) { try { return protectedKey.Length == 0 ? "" : P.Unprotect(protectedKey); } catch { return ""; } }

    /// <summary>Login code by MP4's WhatsApp (NEXA OTP template: the code only; Meta writes the text).</summary>
    public async Task SendOtpAsync(int userId, string phone, string code, CancellationToken ct)
    {
        var s = WaRules.Platform ?? await SettingsAsync();
        var to = Digits(phone);
        if (to.Length < 10) return;
        await SendLoggedAsync(userId, "otp", "Mp4", s.Provider, s.BaseUrl, Unprotect(s.ApiKeyProtected), new WaSend(to, s.OtpTemplate, s.Language, null, code), ct);
    }

    private static Dictionary<string, string> Vars(int count, string name, string title, string text) => count switch
    {
        1 => new() { ["1"] = Clean($"{title}: {text}", 1000) },
        2 => new() { ["1"] = Clean(title, 200), ["2"] = Clean(text, 900) },
        _ => new() { ["1"] = Clean(name, 60), ["2"] = Clean(title, 200), ["3"] = Clean(text, 900) },
    };

    /// <summary>An alert to an agency: its own account (no charge), or MP4's number (free per plan per month, then per message from the wallet).</summary>
    /// <param name="exactPhone">Send to this number (a staff login's), not the agency's add-on number.</param>
    public async Task SendAlertAsync(int userId, string phone, string title, string text, CancellationToken ct, bool exactPhone = false, string? kind = null, string? link = null)
    {
        var s = WaRules.Platform ?? await SettingsAsync();
        if (!WaRules.Agencies.TryGetValue(userId, out var a) || !a.On) return;
        var u = await db.Users.AsNoTracking().FirstOrDefaultAsync(x => x.Id == userId, ct);
        if (u == null) return;
        var to = Digits(exactPhone ? Phones.Normalise(phone, u.MarketCode) ?? phone : a.Phone ?? Phones.Normalise(phone, u.MarketCode) ?? phone);
        if (to.Length < 10) return;
        var name = u.FirstName.Length > 0 ? u.FirstName : u.AgencyName;
        var url = link == null ? null : link.StartsWith("http") ? link : BaseUrl.Length > 0 ? BaseUrl + link : null;
        if (a.Mode == "Own")
        {
            await SendLoggedAsync(userId, "alert", "Own", a.Provider, a.BaseUrl, Unprotect(a.ApiKeyProtected), new WaSend(to, a.AlertTemplate, a.Language, Vars(a.AlertVars, name, title, WithLink(text, url)), null), ct);
            return;
        }
        // Its own template when the purpose has one switched on (27 Nov 2026): {{1}} name, {{2}} the message, {{3}} the link; else the general alert template.
        var purpose = WaTemplates.ForType(kind);
        var tpl = purpose != null ? WaTemplates.Active(s, purpose.Key) : null;
        var send = tpl != null
            ? new WaSend(to, tpl, s.Language, PurposeVars(name, $"{title}: {text}", url), null)
            : new WaSend(to, s.AlertTemplate, s.Language, Vars(s.AlertVars, name, title, WithLink(text, url)), null);
        await SendChargedAsync(u, "alert", send, $"WhatsApp alert: {Clean(title, 120)}", ct);
    }

    private string BaseUrl => (config["App:BaseUrl"] ?? "").TrimEnd('/');
    private static string WithLink(string text, string? url) => url == null ? text : $"{text} {url}";
    /// <summary>The three variables of every purpose template; a link is never empty (Meta refuses empty variables).</summary>
    private Dictionary<string, string> PurposeVars(string name, string message, string? url) => new()
        { ["1"] = Clean(name, 60), ["2"] = Clean(message, 900), ["3"] = Clean(url ?? (BaseUrl.Length > 0 ? BaseUrl : Brand.SiteUrl), 300) };

    /// <summary>MP4's number: free per plan per month (alerts and customer messages together), then the price per message from the wallet.</summary>
    private async Task<WhatsAppMessage?> SendChargedAsync(User u, string purpose, WaSend send, string what, CancellationToken ct)
    {
        var s = WaRules.Platform ?? await SettingsAsync();
        var userId = u.Id;
        var free = s.FreePerPlan!.GetValueOrDefault(u.Plan.ToString());
        var used = await db.WhatsAppMessages.CountAsync(m => m.UserId == userId && (m.Purpose == "alert" || m.Purpose == "customer") && m.Via == "Mp4" && m.Status == "Sent" && m.At >= MonthStart, ct);
        SellerAccount? acc = null;
        if (used >= free && s.PricePerMessage > 0)
        {
            acc = await db.SellerAccounts.FirstOrDefaultAsync(x => x.UserId == userId, ct);
            if (acc == null || acc.WalletBalance < s.PricePerMessage)
            {
                var skipped = new WhatsAppMessage { UserId = userId, Purpose = purpose, Via = "Mp4", Provider = s.Provider, ToMasked = Mask(send.To), Template = send.Template, Status = "Skipped",
                    ErrorCode = "WALLET_EMPTY", Error = $"Free WhatsApp messages used ({free}) and the wallet has less than ₹{s.PricePerMessage:0.00}." };
                db.WhatsAppMessages.Add(skipped);
                await db.SaveChangesAsync(ct);
                return skipped;
            }
        }
        var m = await SendLoggedAsync(userId, purpose, "Mp4", s.Provider, s.BaseUrl, Unprotect(s.ApiKeyProtected), send, ct);
        if (m.Status != "Sent") return m;
        if (acc == null) { m.Free = true; await db.SaveChangesAsync(ct); return m; }
        // Charged only for a message NEXA accepted (a refused one costs nothing there either).
        acc.WalletBalance -= s.PricePerMessage; m.Charged = s.PricePerMessage;
        db.ServiceUsages.Add(new ServiceUsage { UserId = userId, Kind = UsageKind.WhatsApp, Description = what, Amount = s.PricePerMessage, Method = BillingMethod.Prepaid });
        await db.SaveChangesAsync(ct);
        return m;
    }

    /// <summary>A message to an agency's end customer (ticket / voucher copy, travel reminder) on MP4's number with MP4's customer template,
    /// counted and charged like the agency's alerts. Null = not sent (switched off, template not ready, bad number).</summary>
    public async Task<WhatsAppMessage?> SendCustomerAsync(int agencyId, string phone, string purposeKey, string name, string message, string url, CancellationToken ct = default)
    {
        var s = WaRules.Platform ?? await SettingsAsync();
        if (!WaRules.Ready || !s.AgenciesOn) return null;
        var tpl = WaTemplates.Active(s, purposeKey);
        if (tpl == null) return null;
        var u = await db.Users.AsNoTracking().FirstOrDefaultAsync(x => x.Id == agencyId, ct);
        if (u == null || !s.Plans!.Contains(u.Plan.ToString())) return null;
        var to = Digits(Phones.Normalise(phone, u.MarketCode) ?? phone);
        if (to.Length < 10) return null;
        return await SendChargedAsync(u, "customer", new WaSend(to, tpl, s.Language, PurposeVars(name, message, url), null),
            $"WhatsApp to customer: {(purposeKey == WaTemplates.Ticket ? "ticket copy" : "travel reminder")}", ct);
    }

    /// <summary>A test message now (admin: MP4's account; agency: its add-on), with the result shown at once.</summary>
    public async Task<WhatsAppMessage> TestAsync(int? agencyId, string toPhone, string kind)
    {
        var s = await SettingsAsync();
        var market = agencyId is { } aid ? await db.Users.AsNoTracking().Where(x => x.Id == aid).Select(x => x.MarketCode).FirstAsync() : "IN";
        var to = Digits(Phones.Normalise(toPhone, market) ?? toPhone);
        if (to.Length < 10) throw new AppException("Enter a WhatsApp number with its country code.");
        if (agencyId is { } id && (await AgencyAsync(id)) is { Mode: "Own" } own)
            return await SendLoggedAsync(id, "test", "Own", own.Provider, own.BaseUrl, Unprotect(own.ApiKeyProtected), new WaSend(to, own.AlertTemplate, own.Language, Vars(own.AlertVars, "Test", "Test alert", $"WhatsApp alerts from {Brand.Name} work."), null), CancellationToken.None);
        if (!s.Enabled && agencyId != null) throw new AppException($"WhatsApp is not switched on by {Brand.Name} yet.");
        // A purpose template (27 Nov 2026): its own name (even while switched off, so it can be tried before use) with the example values.
        var purpose = WaTemplates.All.FirstOrDefault(p => p.Key == kind);
        var send = kind == "otp" ? new WaSend(to, s.OtpTemplate, s.Language, null, "123456")
            : purpose != null
                ? new WaSend(to, s.Templates?.GetValueOrDefault(purpose.Key) is { Name.Length: > 0 } t ? t.Name : purpose.DefaultName, s.Language,
                    new() { ["1"] = purpose.Example[0], ["2"] = purpose.Example[1], ["3"] = purpose.Example[2] }, null)
            : new WaSend(to, s.AlertTemplate, s.Language, Vars(s.AlertVars, "Test", "Test alert", $"WhatsApp alerts from {Brand.Name} work."), null);
        return await SendLoggedAsync(agencyId, "test", "Mp4", s.Provider, s.BaseUrl, Unprotect(s.ApiKeyProtected), send, CancellationToken.None);
    }

    public async Task<List<WaLogRow>> LogAsync(int? userId, int take)
    {
        var q = db.WhatsAppMessages.AsNoTracking().AsQueryable();
        if (userId != null) q = q.Where(m => m.UserId == userId);
        var rows = await q.OrderByDescending(m => m.Id).Take(take).ToListAsync();
        var ids = rows.Where(r => r.UserId != null).Select(r => r.UserId!.Value).Distinct().ToList();
        var names = await db.Users.AsNoTracking().Where(u => ids.Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.AgencyName);
        return rows.Select(m => new WaLogRow(m.Id, m.At, m.UserId is { } i ? names.GetValueOrDefault(i) : null, m.Purpose, m.Via, m.Provider, m.ToMasked, m.Template, m.Status, m.ErrorCode, m.Error, m.Charged, m.Free)).ToList();
    }
}

/// <summary>Loads the WhatsApp rules at start.</summary>
public class WaRulesLoader(IServiceScopeFactory scopes, ILogger<WaRulesLoader> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        try { using var scope = scopes.CreateScope(); await scope.ServiceProvider.GetRequiredService<WhatsAppService>().LoadAsync(); }
        catch (Exception ex) { log.LogWarning(ex, "WhatsApp rules not loaded"); }
    }
}

[ApiController]
[Authorize]
public class WhatsAppController(WhatsAppService wa) : ControllerBase
{
    private static object Result(WhatsAppMessage m) => new { ok = m.Status == "Sent", message = m.Status == "Sent" ? $"Sent to {m.ToMasked} (NEXA id {m.ProviderMessageId})." : $"Not sent: {m.ErrorCode} {m.Error}" };

    [HttpGet("/api/admin/whatsapp"), Authorize(Roles = nameof(UserRole.Admin))] public Task<WaAdminView> Get() => wa.AdminViewAsync();
    [HttpPut("/api/admin/whatsapp"), Authorize(Roles = nameof(UserRole.Admin))] public async Task<WaAdminView> Save(WaAdminUpdate u) { await wa.SaveAdminAsync(u); return await wa.AdminViewAsync(); }
    [HttpPost("/api/admin/whatsapp/test"), Authorize(Roles = nameof(UserRole.Admin))] public async Task<IActionResult> Test(WaTestRequest r) => Ok(Result(await wa.TestAsync(null, r.To, r.Kind)));
    [HttpGet("/api/admin/whatsapp/log"), Authorize(Roles = nameof(UserRole.Admin))] public Task<List<WaLogRow>> Log() => wa.LogAsync(null, 100);

    [HttpGet("/api/account/whatsapp")] public Task<WaAgencyView> Mine() => wa.AgencyViewAsync(User.UserId());
    [HttpPut("/api/account/whatsapp")]
    public Task<WaAgencyView> SaveMine(WaAgencyUpdate u)
    {
        if (User.StaffId() != null && User.StaffRoleOf() != StaffRole.Manager) throw new AppException("Only the agency owner or a Manager can change WhatsApp alerts.", 403);
        return wa.AgencySaveAsync(User.UserId(), u, User);
    }
    [HttpPost("/api/account/whatsapp/test")] public async Task<IActionResult> TestMine(WaTestRequest r) => Ok(Result(await wa.TestAsync(User.UserId(), r.To, "alert")));
}
