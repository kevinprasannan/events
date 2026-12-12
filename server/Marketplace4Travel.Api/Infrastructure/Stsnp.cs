using System.Collections.Concurrent;
using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Domain;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>STSNP settings (stored as JSON on the provider; the password is the provider's encrypted API key).</summary>
public record StsnpConfig(string? LoginUrl, string? Username, string? LoginBody, string? TokenPath, string? AgentId, string? TenantId, string? Module, string? Cabin);

/// <summary>
/// STSNP: the owner's own OTA search (otasearch.mywebcheck.in) as a flight price API (owner decision: "one of the price APIs like Google").
/// Logs in with the stored credentials (token kept until it expires, renewed on 401), posts the availability search to the
/// server-sent-events stream, and takes the lowest fare (and its airline) across the streamed results.
/// </summary>
public partial class MarketPriceService
{
    public const string StsnpDefaultUrl = "https://otasearch.mywebcheck.in/api/avail/stream";
    public const string StsnpDefaultLoginUrl = "https://otaappservice.mywebcheck.in/api/user/auth/login";
    public const string StsnpDefaultLoginBody = "{\"tenantCode\":\"{tenant}\",\"username\":\"{username}\",\"password\":\"{password}\"}";
    private static readonly Dictionary<string, string> AirlineNames = new(StringComparer.OrdinalIgnoreCase)
    {
        ["6E"] = "IndiGo", ["AI"] = "Air India", ["IX"] = "Air India Express", ["QP"] = "Akasa Air", ["SG"] = "SpiceJet", ["UK"] = "Vistara", ["I5"] = "AIX Connect",
        ["EK"] = "Emirates", ["FZ"] = "flydubai", ["EY"] = "Etihad", ["G9"] = "Air Arabia", ["QR"] = "Qatar Airways", ["SQ"] = "Singapore Airlines", ["TG"] = "Thai Airways",
        ["LH"] = "Lufthansa", ["BA"] = "British Airways", ["AF"] = "Air France", ["KL"] = "KLM", ["UA"] = "United", ["AA"] = "American Airlines", ["DL"] = "Delta",
        ["WY"] = "Oman Air", ["GF"] = "Gulf Air", ["SV"] = "Saudia", ["MH"] = "Malaysia Airlines", ["AK"] = "AirAsia", ["TR"] = "Scoot", ["CX"] = "Cathay Pacific", ["TK"] = "Turkish Airlines",
    };
    private static readonly ConcurrentDictionary<int, (string Token, DateTime Until)> StsnpTokens = new();
    private static readonly string[] FareKeys = ["totalFare", "totalPrice", "grandTotal", "totalAmount", "total", "netFare", "publishedFare", "fare", "price", "amount"];
    private static readonly string[] CarrierKeys = ["airlineName", "carrierName", "airline", "carrier", "marketingCarrier", "validatingCarrier", "airlineCode"];

    /// <summary>"EK 511", "ek-0511" → "EK511"; null when it doesn't look like a flight number.</summary>
    public static string? FlightNo(string? s)
    {
        var m = System.Text.RegularExpressions.Regex.Match((s ?? "").ToUpperInvariant().Replace(" ", "").Replace("-", ""), @"^([A-Z0-9]{2})0*(\d{1,4})[A-Z]?$");
        return m.Success ? m.Groups[1].Value + m.Groups[2].Value : null;
    }

    /// <summary>The airline's 2-letter code: from the flight number, a code typed as the airline, or the airline's name.</summary>
    public static string? AirlineCode(string? airline, string? flight)
    {
        if (flight is { Length: > 2 }) return flight[..2];
        var a = (airline ?? "").Trim();
        if (a.Length == 2) return a.ToUpperInvariant();
        // Exact name first ("Air India Express" must not become "Air India"), then a name the text starts with (longest wins).
        var exact = AirlineNames.FirstOrDefault(x => x.Value.Equals(a, StringComparison.OrdinalIgnoreCase));
        if (exact.Key != null) return exact.Key;
        return AirlineNames.Where(x => a.StartsWith(x.Value, StringComparison.OrdinalIgnoreCase)).OrderByDescending(x => x.Value.Length).Select(x => x.Key).FirstOrDefault();
    }

    /// <summary>Forget the cached token (the login was changed).</summary>
    public static void ForgetStsnpToken(int providerId) => StsnpTokens.TryRemove(providerId, out _);

    public static StsnpConfig StsnpOf(PriceProvider p) => (string.IsNullOrWhiteSpace(p.ConfigJson) ? null : Json.Deserialize<StsnpConfig>(p.ConfigJson)) ?? new StsnpConfig(null, null, null, null, null, null, null, null);

    private bool StsnpUsable(PriceProvider p)
    {
        var c = StsnpOf(p);
        return !string.IsNullOrWhiteSpace(p.UrlTemplate) && !string.IsNullOrWhiteSpace(c.LoginUrl) && !string.IsNullOrWhiteSpace(c.Username) && KeyOf(p) != null;
    }

    /// <summary>When a JWT expires (its "exp"), else in 20 minutes.</summary>
    private static DateTime TokenUntil(string token)
    {
        try
        {
            var part = token.Split('.')[1].Replace('-', '+').Replace('_', '/');
            part += new string('=', (4 - part.Length % 4) % 4);
            using var doc = JsonDocument.Parse(Convert.FromBase64String(part));
            if (doc.RootElement.TryGetProperty("exp", out var exp) && exp.TryGetInt64(out var s)) return DateTimeOffset.FromUnixTimeSeconds(s).UtcDateTime;
        }
        catch { /* not a JWT */ }
        return DateTime.UtcNow.AddMinutes(20);
    }

    private async Task<string> StsnpTokenAsync(PriceProvider p, StsnpConfig c, bool renew, CancellationToken ct)
    {
        if (!renew && StsnpTokens.TryGetValue(p.Id, out var t) && t.Until > DateTime.UtcNow.AddMinutes(1)) return t.Token;
        var password = KeyOf(p) ?? throw new AppException("STSNP: the password is not set.");
        var body = (string.IsNullOrWhiteSpace(c.LoginBody) ? (p.Kind == "StsnpHotel" ? StsnpHotelDefaultLoginBody : StsnpDefaultLoginBody) : c.LoginBody)
            .Replace("{tenant}", JsonEncodedText.Encode(c.TenantId ?? "").ToString()).Replace("{username}", JsonEncodedText.Encode(c.Username ?? "").ToString()).Replace("{password}", JsonEncodedText.Encode(password).ToString());
        using var req = new HttpRequestMessage(HttpMethod.Post, c.LoginUrl) { Content = new StringContent(body, Encoding.UTF8, "application/json") };
        using var res = await http.CreateClient("priceapi").SendAsync(req, ct);
        var text = await res.Content.ReadAsStringAsync(ct);
        if (!res.IsSuccessStatusCode) throw new AppException($"STSNP login failed ({(int)res.StatusCode}). Check the user name and password.");
        string? token = null;
        try
        {
            using var doc = JsonDocument.Parse(text);
            var paths = string.IsNullOrWhiteSpace(c.TokenPath) ? new[] { "token", "accessToken", "access_token", "jwt", "data.token", "data.accessToken", "result.token", "data.access_token" } : [c.TokenPath!];
            token = paths.SelectMany(path => JsonPath.Strings(doc.RootElement, path)).FirstOrDefault(s => s.Length > 20);
        }
        catch (JsonException) { token = text.Trim().Trim('"'); }
        if (string.IsNullOrWhiteSpace(token)) throw new AppException("STSNP login answered without a token. Set where the token is (Token path).");
        if (token.StartsWith("Bearer ", StringComparison.OrdinalIgnoreCase)) token = token[7..];
        StsnpTokens[p.Id] = (token, TokenUntil(token));
        return token;
    }

    private async Task FetchStsnpAsync(PriceProvider p, MarketLookup l, MarketPriceQuote q, CancellationToken ct, Action<string>? raw = null)
    {
        var c = StsnpOf(p);
        var f = l.Fields;
        var sectors = new List<object> { new { origin = f["from"], destination = f["to"], departDate = f["date"], cabin = string.IsNullOrWhiteSpace(c.Cabin) ? "E" : c.Cabin, fareType = "" } };
        if (f.TryGetValue("return", out var ret)) sectors.Add(new { origin = f["to"], destination = f["from"], departDate = ret, cabin = string.IsNullOrWhiteSpace(c.Cabin) ? "E" : c.Cabin, fareType = "" });
        var payload = JsonSerializer.Serialize(new
        {
            tripType = f.ContainsKey("return") ? "R" : "O", sectors, pax = new { adult = 1, child = 0, infant = 0 }, currency = l.Currency,
            agent = new { agentId = string.IsNullOrWhiteSpace(c.AgentId) ? "web-guest" : c.AgentId, tenantId = c.TenantId ?? "", module = c.Module ?? "" },
        });
        var (status, events, error) = await StsnpStreamAsync(p.UrlTemplate!, await StsnpTokenAsync(p, c, false, ct), payload, ct);
        if (status == HttpStatusCode.Unauthorized) (status, events, error) = await StsnpStreamAsync(p.UrlTemplate!, await StsnpTokenAsync(p, c, true, ct), payload, ct);
        if (raw != null)
        {
            var text = events.Count == 0 ? "(no data events in the stream)" : $"{events.Count} event(s). First ones:\n" + string.Join("\n", events.Take(5).Select(e => e.RootElement.GetRawText()));
            raw(text.Length > 3000 ? text[..3000] : text);
        }
        if ((int)status >= 400) { q.Error = $"STSNP search failed ({(int)status}){(string.IsNullOrWhiteSpace(error) ? "." : ": " + error)}"; return; }
        decimal? best = null; string? carrier = null;
        var want = new StsnpWant(AirlineCode(f.GetValueOrDefault("airline"), f.GetValueOrDefault("flight")), f.GetValueOrDefault("flight"), f.GetValueOrDefault("returnFlight"));
        var match = new StsnpMatch();
        foreach (var e in events)
        {
            using var doc = e;
            if (!string.IsNullOrWhiteSpace(p.PricePath))
            {
                foreach (var v in JsonPath.Numbers(doc.RootElement, p.PricePath!).Where(v => v > 0))
                    if (best == null || v < best) { best = v; carrier = string.IsNullOrWhiteSpace(p.CarrierPath) ? carrier : JsonPath.Strings(doc.RootElement, p.CarrierPath!).FirstOrDefault(); }
            }
            else if (!StsnpCombinations(doc.RootElement, want, match)) ScanFares(doc.RootElement, null, ref best, ref carrier);
        }
        if (match.Seen)
        {
            // Like for like: the same flight, else the same airline's lowest fare that day. Never another airline's fare.
            var name = want.Code == null ? null : AirlineNames.GetValueOrDefault(want.Code, want.Code);
            if (match.Flight is { } fx) { best = fx.Price; carrier = $"{fx.Label} · same flight"; }
            else if (match.Airline is { } ax) { best = ax.Price; carrier = $"{ax.Label} · {name} lowest that day" + (want.Flight != null ? $" ({want.Flight} not found)" : ""); }
            else if (want.Code == null && match.Any is { } any) { best = any.Price; carrier = $"{any.Label} · lowest on the route (listing has no airline)"; }
            else
            {
                q.Error = $"STSNP has no {name ?? "such"} flight on this route that day" + (match.Any is { } r ? $" (route lowest {r.Price:0} on {r.Label})." : ".");
                return;
            }
        }
        if (best == null) { q.Error = "STSNP returned no fares for this route and date."; return; }
        q.LowestPrice = Math.Round(best.Value, 0);
        q.Carrier = carrier ?? l.MatchName;
    }

    public const int StsnpWaitSeconds = 60;

    /// <summary>Posts the search and reads the server-sent events (data: lines) for up to 60 seconds; a slow search keeps what arrived.</summary>
    private async Task<(HttpStatusCode Status, List<JsonDocument> Events, string? Error)> StsnpStreamAsync(string url, string token, string payload, CancellationToken ct)
    {
        using var cts = CancellationTokenSource.CreateLinkedTokenSource(ct);
        cts.CancelAfter(TimeSpan.FromSeconds(StsnpWaitSeconds));
        using var req = new HttpRequestMessage(HttpMethod.Post, url) { Content = new StringContent(payload, Encoding.UTF8, "application/json") };
        req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        req.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("text/event-stream"));
        var events = new List<JsonDocument>();
        HttpResponseMessage res;
        try { res = await http.CreateClient("stsnp").SendAsync(req, HttpCompletionOption.ResponseHeadersRead, cts.Token); }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested)
        {
            return (HttpStatusCode.RequestTimeout, events, $"no answer within {StsnpWaitSeconds} seconds. It will be retried later");
        }
        using var _ = res;
        if (!res.IsSuccessStatusCode)
        {
            var err = (await res.Content.ReadAsStringAsync(cts.Token)).Trim();
            return (res.StatusCode, events, err.Length > 200 ? err[..200] : err);
        }
        using var reader = new StreamReader(await res.Content.ReadAsStreamAsync(cts.Token));
        var data = new StringBuilder();
        void Flush()
        {
            var s = data.ToString().Trim(); data.Clear();
            if (s.Length == 0 || s == "[DONE]") return;
            try { events.Add(JsonDocument.Parse(s)); } catch (JsonException) { /* keep-alive or text */ }
        }
        try
        {
            string? line;
            while ((line = await reader.ReadLineAsync(cts.Token)) != null && events.Count < 2000)
            {
                if (line.StartsWith("data:")) data.Append(line[5..]);
                else if (line.Length == 0) Flush();
                else if (line.TrimStart().StartsWith('{') || line.TrimStart().StartsWith('[')) data.Append(line); // plain JSON lines
            }
            Flush();
        }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested) { Flush(); } // time's up: use what arrived
        return (res.StatusCode, events, null);
    }

    /// <summary>
    /// STSNP's own format: each "supplier-result" event has result.Combinations (whole-journey prices: SellFare / TotalFare,
    /// round trips included) and result.Legs (PlatingCarrier, segments). Returns false when the event isn't in that format.
    /// </summary>
    private record StsnpWant(string? Code, string? Flight, string? ReturnFlight);
    private record StsnpFare(decimal Price, string Label);
    private class StsnpMatch { public bool Seen; public StsnpFare? Flight, Airline, Any; }
    [System.Text.RegularExpressions.GeneratedRegex(@"([A-Z0-9]{2})0*(\d{1,4})-\d{8,12}")] private static partial System.Text.RegularExpressions.Regex FingerprintFlight();

    private static bool StsnpCombinations(JsonElement root, StsnpWant want, StsnpMatch match)
    {
        if (root.ValueKind != JsonValueKind.Object || !root.TryGetProperty("result", out var res) || res.ValueKind != JsonValueKind.Object
            || !res.TryGetProperty("Combinations", out var combos) || combos.ValueKind != JsonValueKind.Array) return false;
        var legs = new Dictionary<string, JsonElement>();
        if (res.TryGetProperty("Legs", out var ls) && ls.ValueKind == JsonValueKind.Array)
            foreach (var leg in ls.EnumerateArray()) if (Str(leg, "LegId") is { } id) legs[id] = leg;
        match.Seen = true;
        foreach (var c in combos.EnumerateArray())
        {
            var v = Num(c, "SellFare") ?? Num(c, "TotalFare") ?? Num(c, "NetFare");
            if (v is not > 0) continue;
            // Flights in the itinerary, e.g. "AI2986-202612292245-Economy||AI2999-202701032200-Economy" → AI2986, AI2999.
            var flights = FingerprintFlight().Matches(Str(c, "ItineraryFingerprint") ?? "").Select(m => m.Groups[1].Value + m.Groups[2].Value).ToList();
            var code = Str(c, "OutboundLegId") is { } lid && legs.TryGetValue(lid, out var leg) && Str(leg, "PlatingCarrier") is { Length: > 0 } pc ? pc
                : flights.FirstOrDefault() is { } f0 ? f0[..2] : null;
            var label = code == null ? "?" : (AirlineNames.TryGetValue(code, out var name) ? name : code) + (flights.Count > 0 ? $" ({string.Join(" / ", flights)})" : "");
            var fare = new StsnpFare(v.Value, label);
            if (match.Any == null || v < match.Any.Price) match.Any = fare;
            if (want.Code == null) continue;
            if (code != want.Code && !flights.Any(x => x.StartsWith(want.Code))) continue;
            if (match.Airline == null || v < match.Airline.Price) match.Airline = fare;
            if (want.Flight != null && flights.Contains(want.Flight) && (want.ReturnFlight == null || flights.Contains(want.ReturnFlight))
                && (match.Flight == null || v < match.Flight.Price)) match.Flight = fare;
        }
        return true;
    }

    /// <summary>Finds the lowest fare anywhere in an event: per object, the first fare-like number (totals first), with an airline nearby.</summary>
    private static void ScanFares(JsonElement e, string? carrierAbove, ref decimal? best, ref string? carrier)
    {
        if (e.ValueKind == JsonValueKind.Array) { foreach (var x in e.EnumerateArray()) ScanFares(x, carrierAbove, ref best, ref carrier); return; }
        if (e.ValueKind != JsonValueKind.Object) return;
        var props = e.EnumerateObject().ToList();
        string? Prop(string[] names) => names.Select(n => props.FirstOrDefault(pr => pr.Name.Equals(n, StringComparison.OrdinalIgnoreCase))).Where(pr => pr.Value.ValueKind == JsonValueKind.String).Select(pr => pr.Value.GetString()).FirstOrDefault(s => !string.IsNullOrWhiteSpace(s));
        var here = Prop(CarrierKeys) ?? carrierAbove;
        foreach (var key in FareKeys)
        {
            var pr = props.FirstOrDefault(x => x.Name.Equals(key, StringComparison.OrdinalIgnoreCase));
            if (pr.Value.ValueKind is not (JsonValueKind.Number or JsonValueKind.String)) continue;
            if (!decimal.TryParse(pr.Value.ToString(), System.Globalization.NumberStyles.Number, System.Globalization.CultureInfo.InvariantCulture, out var v) || v <= 0) continue;
            if (best == null || v < best) { best = v; carrier = here; }
            break;
        }
        foreach (var pr in props.Where(x => x.Value.ValueKind is JsonValueKind.Object or JsonValueKind.Array)) ScanFares(pr.Value, here, ref best, ref carrier);
    }
}
