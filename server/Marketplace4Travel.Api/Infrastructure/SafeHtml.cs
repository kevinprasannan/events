using System.Net;
using System.Text;
using System.Text.RegularExpressions;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>
/// Rich-text replies from the CRM (owner, 27 Nov 2026: "reply mail box like rich text"): the editor's HTML is cut down to a small allow-list
/// before it is emailed: paragraphs, line breaks, bold / italic / underline, bullet and numbered lists, quotes, and links (http, https, mailto
/// only). Every other tag is dropped (its text kept), every attribute except a link's address is dropped, scripts and styles are removed.
/// </summary>
public static partial class SafeHtml
{
    private static readonly HashSet<string> Allowed = ["p", "br", "b", "strong", "i", "em", "u", "ul", "ol", "li", "a", "div", "blockquote", "span"];

    public static string Clean(string? html, int max = 20000)
    {
        if (string.IsNullOrWhiteSpace(html)) return "";
        if (html.Length > max * 2) html = html[..(max * 2)];
        html = DropBlocks().Replace(html, "");
        html = Comments().Replace(html, "");
        var sb = new StringBuilder();
        var last = 0;
        foreach (Match m in Tag().Matches(html))
        {
            sb.Append(Text(html[last..m.Index]));
            last = m.Index + m.Length;
            var close = m.Groups[1].Value == "/";
            var name = m.Groups[2].Value.ToLowerInvariant();
            if (!Allowed.Contains(name)) continue;
            if (name == "br") { sb.Append("<br>"); continue; }
            if (close) { sb.Append("</").Append(name).Append('>'); continue; }
            if (name == "a")
            {
                var href = Href().Match(m.Groups[3].Value) is { Success: true } h ? WebUtility.HtmlDecode(h.Groups[2].Value.Trim()) : null;
                if (href != null && Uri.TryCreate(href, UriKind.Absolute, out var u) && u.Scheme is "http" or "https" or "mailto")
                    sb.Append("<a href=\"").Append(WebUtility.HtmlEncode(u.ToString())).Append("\" target=\"_blank\" rel=\"noopener\">");
                else sb.Append("<a>");
                continue;
            }
            sb.Append('<').Append(name).Append('>');
        }
        sb.Append(Text(html[last..]));
        var s = sb.ToString();
        return s.Length > max ? s[..max] : s;
    }

    /// <summary>Text between tags: decoded then encoded again, so only plain text (and entities) passes.</summary>
    private static string Text(string t) => t.Length == 0 ? t : WebUtility.HtmlEncode(WebUtility.HtmlDecode(t)).Replace("&#160;", "&nbsp;");

    /// <summary>The email body around the cleaned HTML: plain, readable, no MP4 branding (it is the agency writing to its client).</summary>
    public static string Email(string cleanHtml) =>
        $"<!doctype html><html><body style=\"margin:0;padding:16px;background:#ffffff\"><div style=\"font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.6;color:#071d2e;max-width:640px\">{cleanHtml}</div></body></html>";

    [GeneratedRegex(@"<\s*(script|style|iframe|object|embed|svg|math|template|noscript)[^>]*>.*?<\s*/\s*\1\s*>", RegexOptions.IgnoreCase | RegexOptions.Singleline)]
    private static partial Regex DropBlocks();
    [GeneratedRegex(@"<!--.*?-->", RegexOptions.Singleline)]
    private static partial Regex Comments();
    [GeneratedRegex(@"<\s*(/?)\s*([a-zA-Z][a-zA-Z0-9]*)([^>]*)>")]
    private static partial Regex Tag();
    [GeneratedRegex(@"href\s*=\s*([""'])(.*?)\1", RegexOptions.IgnoreCase)]
    private static partial Regex Href();
}
