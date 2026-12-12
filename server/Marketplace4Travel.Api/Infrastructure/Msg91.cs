using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.Extensions.Options;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>
/// MSG91 (owner decision: one provider for SMS, WhatsApp and missed-call alerts). Set in /etc/marketplace4travel.env:
/// Msg91__AuthKey, Msg91__SenderId, Msg91__SmsTemplateId (DLT-approved flow with a ##message## variable),
/// Msg91__WhatsAppNumber + Msg91__WhatsAppTemplate (+ Msg91__WhatsAppNamespace), Msg91__VoiceTemplate + Msg91__VoiceCallerId.
/// A channel without its settings is skipped (logged), so nothing breaks before the account is ready.
/// </summary>
public class Msg91Options
{
    public string AuthKey { get; set; } = "";
    public string BaseUrl { get; set; } = "https://control.msg91.com";
    public string CountryCode { get; set; } = "91";
    public string SenderId { get; set; } = "";
    public string SmsTemplateId { get; set; } = "";
    public string WhatsAppNumber { get; set; } = "";
    public string WhatsAppTemplate { get; set; } = "";
    public string WhatsAppNamespace { get; set; } = "";
    public string WhatsAppLanguage { get; set; } = "en";
    public string VoiceTemplate { get; set; } = "";
    public string VoiceCallerId { get; set; } = "";
    public bool Configured => !string.IsNullOrWhiteSpace(AuthKey);
}

/// <summary>WhatsApp and missed-call alerts (SMS goes through ISmsSender).</summary>
public interface IAlertSender
{
    Task WhatsAppAsync(string phone, string title, string text, CancellationToken ct);
    Task CallAsync(string phone, string text, CancellationToken ct);
}

public class Msg91Sender(IHttpClientFactory http, IOptions<Msg91Options> options, ILogger<Msg91Sender> log, IHostEnvironment env) : ISmsSender, IAlertSender
{
    private Msg91Options O => options.Value;

    /// <summary>"9811000005" → "919811000005"; numbers that already carry a country code are kept.</summary>
    public string Number(string phone)
    {
        var d = new string(phone.Where(char.IsDigit).ToArray());
        return d.Length == 10 ? O.CountryCode + d : d;
    }

    private async Task PostAsync(string path, object body, string what, CancellationToken ct)
    {
        var client = http.CreateClient("msg91");
        using var req = new HttpRequestMessage(HttpMethod.Post, O.BaseUrl.TrimEnd('/') + path) { Content = JsonContent.Create(body) };
        req.Headers.Add("authkey", O.AuthKey);
        req.Headers.Add("accept", "application/json");
        using var res = await client.SendAsync(req, ct);
        var text = await res.Content.ReadAsStringAsync(ct);
        if (!res.IsSuccessStatusCode || text.Contains("\"type\":\"error\"", StringComparison.OrdinalIgnoreCase))
            throw new InvalidOperationException($"MSG91 {what} failed ({(int)res.StatusCode}): {(text.Length > 200 ? text[..200] : text)}");
    }

    public async Task SendAsync(string phone, string text, CancellationToken ct)
    {
        if (!O.Configured || string.IsNullOrWhiteSpace(O.SmsTemplateId))
        {
            if (env.IsDevelopment()) log.LogInformation("[SMS] to {Phone}: {Text}", phone, text);
            else log.LogWarning("SMS not sent to {Phone}: MSG91 SMS is not configured", Messaging.Mask(phone));
            return;
        }
        await PostAsync("/api/v5/flow", new
        {
            template_id = O.SmsTemplateId, sender = O.SenderId, short_url = "0",
            recipients = new[] { new Dictionary<string, string> { ["mobiles"] = Number(phone), ["message"] = text.Length > 300 ? text[..300] : text } },
        }, "SMS", ct);
    }

    public async Task WhatsAppAsync(string phone, string title, string text, CancellationToken ct)
    {
        if (!O.Configured || string.IsNullOrWhiteSpace(O.WhatsAppNumber) || string.IsNullOrWhiteSpace(O.WhatsAppTemplate))
        {
            if (env.IsDevelopment()) log.LogInformation("[WHATSAPP] to {Phone}: {Title} - {Text}", phone, title, text);
            else log.LogWarning("WhatsApp not sent to {Phone}: MSG91 WhatsApp is not configured", Messaging.Mask(phone));
            return;
        }
        await PostAsync("/api/v5/whatsapp/whatsapp-outbound-message/bulk/", new
        {
            integrated_number = O.WhatsAppNumber, content_type = "template",
            payload = new
            {
                messaging_product = "whatsapp", type = "template",
                template = new
                {
                    name = O.WhatsAppTemplate, language = new { code = O.WhatsAppLanguage, policy = "deterministic" }, @namespace = O.WhatsAppNamespace,
                    to_and_components = new[] { new { to = new[] { Number(phone) }, components = new Dictionary<string, object>
                    {
                        ["body_1"] = new { type = "text", value = title.Length > 60 ? title[..60] : title },
                        ["body_2"] = new { type = "text", value = text.Length > 900 ? text[..900] : text },
                    } } },
                },
            },
        }, "WhatsApp", ct);
    }

    public async Task CallAsync(string phone, string text, CancellationToken ct)
    {
        if (!O.Configured || string.IsNullOrWhiteSpace(O.VoiceTemplate))
        {
            if (env.IsDevelopment()) log.LogInformation("[CALL] to {Phone}: {Text}", phone, text);
            else log.LogWarning("Alert call not made to {Phone}: MSG91 voice is not configured", Messaging.Mask(phone));
            return;
        }
        await PostAsync("/api/v5/voice/call/", new { template = O.VoiceTemplate, caller_id = O.VoiceCallerId, client_number = Number(phone), variables = new { message = text.Length > 200 ? text[..200] : text } }, "voice call", ct);
    }
}
