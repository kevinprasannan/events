using System.Net;
using System.Text;
using System.Text.RegularExpressions;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>One detail line in an email's details card ("PNR: AB12CD").</summary>
public record EmailFact(string Label, string Value);

/// <summary>
/// Branded HTML emails (owner, 27 Nov 2026: "mail alert and mail login all like plain text ... improvise"; chose a branded layout for every email plus
/// designed layouts for the login code, booking confirmed, payment reminder and the sales report). Every email still carries its plain text as the
/// text part, so nothing is lost in a client that shows text only. Inline styles and tables only (email clients ignore style sheets), 600 px wide,
/// readable on phones. Emails an agency sends to its own customers carry the agency's name, not MP4's logo.
/// </summary>
public static partial class EmailLayout
{
    /// <summary>The main colour from the brand setting (Admin → Brand & logo).</summary>
    private static string BrandColour => Brand.Current.Primary;
    private const string Orange = "#b45309", Paper = "#f3f6f8", Ink = "#0f1f2c", Muted = "#566576", Line = "#d9e2e8";

    public record Content(string Title, string? Greeting = null, List<string>? Paragraphs = null, IReadOnlyList<EmailFact>? Facts = null, string? Code = null,
        string? CodeNote = null, string? ButtonText = null, string? ButtonUrl = null, string? Note = null, string? SignOff = null, string? Preheader = null,
        string? Tone = null, string? Badge = null);

    private static string H(string? s) => WebUtility.HtmlEncode(s ?? "");

    /// <summary>Plain text → HTML: escaped, links made clickable, single line breaks kept.</summary>
    private static string Text(string s)
    {
        var e = H(s);
        e = UrlRx().Replace(e, m => $"<a href=\"{m.Value}\" style=\"color:{BrandColour};text-decoration:underline\">{m.Value}</a>");
        return e.Replace("\n", "<br>");
    }

    [GeneratedRegex(@"https?://[^\s<]+", RegexOptions.IgnoreCase)] private static partial Regex UrlRx();
    [GeneratedRegex(@"^([A-Za-z][A-Za-z0-9 /().'&-]{1,38}):\s+(\S.{0,300})$")] private static partial Regex FactRx();
    [GeneratedRegex(@"^(Open|View|Pay|Link)( it)?( here)?:\s*(https?://\S+)$", RegexOptions.IgnoreCase)] private static partial Regex OpenRx();

    /// <param name="brand">The name in the header (MP4 or the agency).</param>
    /// <param name="logoUrl">An absolute logo address for MP4's own emails; null = the brand name only (agency emails).</param>
    public static string Render(Content c, string brand, string? logoUrl, string footer)
    {
        var accent = c.Tone switch { "good" => "#15803d", "warn" => "#b45309", "bad" => "#b91c1c", _ => BrandColour };
        var sb = new StringBuilder();
        sb.Append("<!doctype html><html><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">")
          .Append("<meta name=\"color-scheme\" content=\"light\"><title>").Append(H(c.Title)).Append("</title></head>")
          .Append($"<body style=\"margin:0;padding:0;background:{Paper};font-family:Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:{Ink}\">");
        if (c.Preheader is { Length: > 0 } pre)
            sb.Append("<div style=\"display:none;max-height:0;overflow:hidden;opacity:0\">").Append(H(pre)).Append("</div>");
        sb.Append($"<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" style=\"background:{Paper};padding:24px 12px\"><tr><td align=\"center\">")
          .Append("<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" style=\"max-width:600px;background:#ffffff;border-radius:14px;overflow:hidden;box-shadow:0 2px 10px rgba(92,45,145,.08)\">");
        // Header: logo on a white plate (works on any logo) over the brand colour.
        sb.Append($"<tr><td style=\"background:{BrandColour};padding:18px 24px\">");
        if (logoUrl != null)
            sb.Append($"<table role=\"presentation\" cellpadding=\"0\" cellspacing=\"0\"><tr><td style=\"background:#ffffff;border-radius:10px;padding:6px 10px\"><img src=\"{H(logoUrl)}\" alt=\"{H(brand)}\" height=\"34\" style=\"display:block;height:34px;max-width:200px;border:0\"></td></tr></table>");
        else
            sb.Append($"<div style=\"color:#ffffff;font-size:20px;font-weight:700;letter-spacing:.2px\">{H(brand)}</div>");
        sb.Append("</td></tr>");
        sb.Append($"<tr><td style=\"height:4px;background:{(c.Tone == null ? Orange : accent)};font-size:0;line-height:0\">&nbsp;</td></tr>");
        sb.Append("<tr><td style=\"padding:26px 28px 8px 28px\">");
        if (c.Badge is { Length: > 0 } badge)
            sb.Append($"<div style=\"display:inline-block;background:{accent}1a;color:{accent};font-size:12px;font-weight:700;border-radius:999px;padding:4px 10px;margin-bottom:10px\">{H(badge)}</div>");
        sb.Append($"<h1 style=\"margin:0 0 14px 0;font-size:21px;line-height:1.3;color:{Ink}\">{H(c.Title)}</h1>");
        if (c.Greeting is { Length: > 0 } g) sb.Append($"<p style=\"margin:0 0 12px 0;font-size:15px;line-height:1.55\">{H(g)}</p>");
        foreach (var p in c.Paragraphs ?? []) sb.Append($"<p style=\"margin:0 0 12px 0;font-size:15px;line-height:1.55\">{Text(p)}</p>");
        if (c.Code is { Length: > 0 } code)
        {
            sb.Append($"<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" style=\"margin:8px 0 14px 0\"><tr><td align=\"center\" style=\"background:{Paper};border:1px dashed {BrandColour};border-radius:12px;padding:18px\">")
              .Append($"<div style=\"font-family:Consolas,Menlo,monospace;font-size:34px;font-weight:700;letter-spacing:8px;color:{BrandColour}\">{H(code)}</div>");
            if (c.CodeNote is { Length: > 0 } cn) sb.Append($"<div style=\"margin-top:8px;font-size:13px;color:{Muted}\">{H(cn)}</div>");
            sb.Append("</td></tr></table>");
        }
        if (c.Facts is { Count: > 0 } facts)
        {
            sb.Append($"<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" style=\"margin:6px 0 16px 0;border:1px solid {Line};border-radius:12px;border-collapse:separate;overflow:hidden\">");
            for (var i = 0; i < facts.Count; i++)
            {
                var bg = i % 2 == 0 ? "#faf8fc" : "#ffffff";
                sb.Append($"<tr><td style=\"background:{bg};padding:9px 14px;font-size:13px;color:{Muted};width:38%;vertical-align:top\">{H(facts[i].Label)}</td>")
                  .Append($"<td style=\"background:{bg};padding:9px 14px;font-size:14px;font-weight:600;color:{Ink};vertical-align:top\">{Text(facts[i].Value)}</td></tr>");
            }
            sb.Append("</table>");
        }
        if (c.ButtonUrl is { Length: > 0 } url)
            sb.Append("<table role=\"presentation\" cellpadding=\"0\" cellspacing=\"0\" style=\"margin:6px 0 18px 0\"><tr>")
              .Append($"<td style=\"background:{(c.Tone == null ? BrandColour : accent)};border-radius:10px\"><a href=\"{H(url)}\" style=\"display:inline-block;padding:12px 22px;color:#ffffff;font-size:15px;font-weight:700;text-decoration:none\">{H(c.ButtonText ?? "Open")}</a></td>")
              .Append("</tr></table>");
        if (c.Note is { Length: > 0 } note) sb.Append($"<p style=\"margin:0 0 12px 0;font-size:13px;line-height:1.5;color:{Muted}\">{Text(note)}</p>");
        if (c.SignOff is { Length: > 0 } so) sb.Append($"<p style=\"margin:8px 0 18px 0;font-size:15px;line-height:1.55\">{Text(so)}</p>");
        sb.Append("</td></tr>");
        sb.Append($"<tr><td style=\"padding:16px 28px 22px 28px;border-top:1px solid {Line};font-size:12px;line-height:1.5;color:{Muted}\">{Text(footer)}</td></tr>");
        sb.Append("</table></td></tr></table></body></html>");
        return sb.ToString();
    }

    /// <summary>Any plain-text email in the branded layout: "Hello X," = greeting, "Key: value" lines = the details card, "Open: link" = a button,
    /// "Team …" / "Regards" = the sign-off, the rest paragraphs.</summary>
    public static Content FromPlain(string subject, string body)
    {
        var title = subject.Split(" | ")[0].Trim();
        var blocks = Regex.Split((body ?? "").Replace("\r\n", "\n").Trim(), @"\n\s*\n").Select(b => b.Trim()).Where(b => b.Length > 0).ToList();
        string? greeting = null, button = null, signOff = null;
        var paras = new List<string>();
        var facts = new List<EmailFact>();
        for (var i = 0; i < blocks.Count; i++)
        {
            var b = blocks[i];
            var lines = b.Split('\n').Select(l => l.Trim()).Where(l => l.Length > 0).ToList();
            if (i == 0 && lines.Count == 1 && Regex.IsMatch(b, @"^(Hello|Hi|Dear)\b.{0,60},?$")) { greeting = b; continue; }
            if (i == blocks.Count - 1 && i > 0 && Regex.IsMatch(lines[0], @$"^(Team|Regards|Thanks|Thank you|Best|{Regex.Escape(Brand.Name)}$)", RegexOptions.IgnoreCase) && lines.Count <= 3) { signOff = b; continue; }
            var kept = new List<string>();
            foreach (var l in lines)
            {
                if (OpenRx().Match(l) is { Success: true } om && button == null) { button = om.Groups[4].Value; continue; }
                kept.Add(l);
            }
            if (kept.Count == 0) continue;
            if (kept.Count >= 2 && kept.All(l => FactRx().IsMatch(l) && !l.StartsWith("http", StringComparison.OrdinalIgnoreCase)))
            {
                foreach (var l in kept) { var m = FactRx().Match(l); facts.Add(new EmailFact(m.Groups[1].Value.Trim(), m.Groups[2].Value.Trim())); }
                continue;
            }
            paras.Add(string.Join("\n", kept));
        }
        var preheader = paras.FirstOrDefault() is { } first ? (first.Length > 110 ? first[..110] + "…" : first) : null;
        return new Content(title, greeting, paras, facts.Count > 0 ? facts : null, ButtonText: button != null ? "Open" : null, ButtonUrl: button, SignOff: signOff, Preheader: preheader);
    }

    /// <summary>The finished HTML for a queued email: MP4's look, or the agency's name for its own customers.</summary>
    public static string For(OutgoingMessage m, string baseUrl, string? agencyName, AlertTemplate? draft = null)
    {
        var c = FromPlain(m.Subject, m.Body);
        var agency = m.SenderAgencyId != null && agencyName != null;
        var brand = agency ? agencyName! : $"{Brand.Name}";
        var logo = !agency && baseUrl.Length > 0 ? baseUrl + (BrandingController.ActiveUrl ?? "/logo.png") : null;
        var footer = agency
            ? $"Sent by {agencyName} through {Brand.Name}."
            : (Brand.Current.Tagline.Length > 0 ? $"{Brand.Name}: {Brand.Current.Tagline}." : Brand.Name) + (baseUrl.Length > 0 ? $"\n{baseUrl}" : "")
              + $"\nYou get this email because of your {Brand.Name} account.";
        if (c.ButtonText == "Open") c = c with { ButtonText = agency ? "View details" : $"Open in {Brand.Name}" };
        // Designed looks for the main kinds (badge + colour + button words).
        var overdue = c.Title.Contains("overdue", StringComparison.OrdinalIgnoreCase);
        var btn = c.ButtonUrl != null;
        c = (m.Kind ?? "") switch
        {
            "booking.confirmed" => c with { Badge = "Booking confirmed", Tone = "good", ButtonText = btn ? "View the booking" : null },
            "payment.reminder" => c with { Badge = overdue ? "Payment overdue" : "Payment due", Tone = overdue ? "bad" : "warn", ButtonText = btn ? "Pay now" : null },
            "pulse.daily" => c with { Badge = "Daily sales report", ButtonText = btn ? "Open Sales pulse" : null },
            "pulse.weekly" => c with { Badge = "Weekly sales analysis", ButtonText = btn ? "Open Sales pulse" : null },
            "account.verify" => c with { Badge = "Confirm your email", ButtonText = btn ? "Confirm my email" : null },
            "account.approved" => c with { Badge = "Account approved", Tone = "good", ButtonText = btn ? "Log in now" : null },
            "target.achieved" => c with { Badge = "Target achieved", Tone = "good" },
            "target.behind" => c with { Badge = "Behind pace", Tone = "warn" },
            var k when k.StartsWith("crm.") => c with { Badge = "Enquiry", ButtonText = btn ? "Open the CRM" : null },
            var k when k.StartsWith("stock.expir") => c with { Badge = "Listing expiry", Tone = "warn", ButtonText = btn ? "Open the listing" : null },
            _ => c,
        };
        c = MailTemplates.Apply(c, m.Kind, draft); // the alert's own heading / badge / button / colour (Alert list → Edit)
        return Render(c, brand, logo, footer);
    }

    /// <summary>The login / verification code email.</summary>
    public static (string Text, string Html) Otp(string firstName, string code, string what, string baseUrl)
    {
        var text = $"Hello {firstName},\n\n{code} is your {Brand.Name} {what} code. It is valid for 10 minutes. Do not share it with anyone: {Brand.Name} staff will never ask for it.\n\nIf you didn't try to log in, change your password.\n\nTeam {Brand.Name}";
        var html = Render(new Content($"Your {what} code", $"Hello {firstName},", [$"Use this code to finish your {what}:"], Code: code, CodeNote: "Valid for 10 minutes · Never share it with anyone",
                Note: $"{Brand.Name} staff will never ask you for this code. If you didn't try to log in, change your password.", SignOff: $"Team {Brand.Name}",
                Preheader: $"{code} is your {what} code (valid 10 minutes)"),
            $"{Brand.Name}", baseUrl.Length > 0 ? baseUrl + (BrandingController.ActiveUrl ?? "/logo.png") : null,
            $"This code was asked for on {Brand.Name}. Codes expire after 10 minutes.");
        return (text, html);
    }
}
