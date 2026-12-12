using System.Globalization;
using System.Net;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>
/// Airport services (owner, 26 Nov 2026: "Airssist API, new product need to develop"): a 16th product, meet &amp; greet / fast track / VIP for
/// arrival, departure and transit. Agencies list their own airport services like any product; live packages come from Airssist (an airport
/// meet &amp; assist reseller API) through (a) MP4's own Airssist reseller account, resold to every agency at Airssist's price + MP4's margin,
/// paid online first through MP4's gateway, and (b) agencies' own Airssist keys connected on Supplier APIs (handshake / open marketplace,
/// with their markups, Instant or Request). Airssist is always paid from the reseller's Airssist wallet (payment_way "wallet"; never card data).
/// A booking is sent to Airssist automatically: Instant = at once, Request = when the seller confirms, MP4 account = once paid online.
/// </summary>
public class AirssistBooking
{
    public int Id { get; set; }
    public int BookingId { get; set; }
    public int ConnectionId { get; set; }
    /// <summary>Booked on MP4's own Airssist account (paid online to MP4; a refused booking is refunded by MP4 Finance).</summary>
    public bool Mp4Account { get; set; }
    /// <summary>Airssist's booking uid (also the booking's confirmation no.). Set once: the booking is never sent twice.</summary>
    public string? Uid { get; set; }
    /// <summary>Waiting (not sent yet), Sending, Booked, Failed, RefundDue, Refunded, Cancelled.</summary>
    public string Status { get; set; } = "Waiting";
    public string? Error { get; set; }
    public int Attempts { get; set; }
    /// <summary>The make-booking request (no keys or card data), built when the agent booked.</summary>
    public string RequestJson { get; set; } = "{}";
    /// <summary>What Airssist charges the reseller's wallet for the party (package + add-ons), in Currency.</summary>
    public decimal PartyNet { get; set; }
    public string Currency { get; set; } = "INR";
    public string ServiceType { get; set; } = "";
    public string Airport { get; set; } = "";
    public DateTime ServiceTime { get; set; }
    public string PackageName { get; set; } = "";
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
    public DateTime? SentAt { get; set; }
    public DateTime? RefundedAt { get; set; }
    public string? RefundReference { get; set; }
}

public record AirssistAddon(string Id, string Name, decimal Price);
public record AirssistPackage(string Id, string Name, string? Description, decimal Price, string Currency, string? ServiceType, string? Terminal, List<string> Includes, List<AirssistAddon> Addons);
public record AirssistQuery(string ServiceType, DateTime ServiceTime, string Airport, string? Terminal, int Adults, int Children, int Infants, int Luggage, string Currency);
public class AirssistException(string message, bool answered) : AppException(message)
{
    /// <summary>True when Airssist itself answered with a refusal (safe to treat as "not booked"); false = no / unreadable answer.</summary>
    public bool Answered { get; } = answered;
}

/// <summary>
/// Reads Airssist answers. IMPORTANT: Airssist shared only request examples (Postman collection), no example answers. Every shape read here is a
/// tolerant GUESS (token at data.access_token; packages as an array at the root, in data, or in data.packages / results / items; booking uid under
/// data). Check each method against real sample answers as soon as Airssist sends them, and tighten it.
/// </summary>
public static class AirssistParse
{
    private static readonly CultureInfo Inv = CultureInfo.InvariantCulture;

    /// <summary>GUESS: the OAuth answer is { data: { access_token, expires_in? } } (the Postman collection reads data.access_token).</summary>
    public static string? Token(JsonElement r) => Str(Data(r), "access_token") ?? Str(r, "access_token") ?? Str(Data(r), "token") ?? Str(r, "token") ?? Str(Data(r), "accessToken");
    public static int? ExpiresIn(JsonElement r) => (int?)(Num(Data(r), "expires_in") ?? Num(r, "expires_in") ?? Num(Data(r), "expiresIn"));

    /// <summary>GUESS: a refusal is success:false / status:false|"error", an "error" text or object, or an "errors" list; the text is in message / error / msg.</summary>
    public static string? Error(JsonElement r)
    {
        if (r.ValueKind != JsonValueKind.Object) return null;
        var failed = (r.TryGetProperty("success", out var s) && (s.ValueKind == JsonValueKind.False || (s.ValueKind == JsonValueKind.String && s.GetString() is "false" or "0")))
                     || (r.TryGetProperty("status", out var st) && (st.ValueKind == JsonValueKind.False || (st.ValueKind == JsonValueKind.String && st.GetString()?.ToLowerInvariant() is "error" or "fail" or "failed")));
        string? err = null;
        if (r.TryGetProperty("error", out var e))
            err = e.ValueKind switch { JsonValueKind.String => e.GetString(), JsonValueKind.Object => Str(e, "message") ?? Str(e, "msg") ?? e.GetRawText(), _ => null };
        if (err == null && r.TryGetProperty("errors", out var es))
            err = es.ValueKind switch
            {
                JsonValueKind.Array => string.Join("; ", es.EnumerateArray().Select(x => x.ValueKind == JsonValueKind.String ? x.GetString() : Str(x, "message") ?? x.GetRawText()).Where(x => !string.IsNullOrWhiteSpace(x))),
                JsonValueKind.Object => string.Join("; ", es.EnumerateObject().Select(p => $"{p.Name}: {(p.Value.ValueKind == JsonValueKind.Array ? string.Join(", ", p.Value.EnumerateArray().Select(x => x.ToString())) : p.Value.ToString())}")),
                JsonValueKind.String => es.GetString(), _ => null,
            };
        if (string.IsNullOrWhiteSpace(err)) err = null;
        if (!failed && err == null) return null;
        var text = err ?? Str(r, "message") ?? Str(r, "msg") ?? "Airssist refused the request.";
        return text.Length > 300 ? text[..300] : text;
    }

    /// <summary>
    /// GUESS: packages = an array at the root, in "data", or in data.packages / data.results / data.items (also at the root). Fields read, first
    /// found wins: id | package_id | packageId | uid; name | title | package_name; description; price = total_price | totalPrice | price | amount |
    /// total (number, text, or an object with amount / value / total); currency | currency_unit; service_type; terminal; inclusions | features |
    /// includes | services (texts or objects with name / title); addons | add_ons | addOns | extras ({ id | addon_id, name | title, price }).
    /// A package without an id or a price above 0 is left out.
    /// </summary>
    public static List<AirssistPackage> Packages(JsonElement r, string currency)
    {
        var list = new List<AirssistPackage>();
        foreach (var p in Items(r))
        {
            if (p.ValueKind != JsonValueKind.Object) continue;
            var id = Str(p, "id") ?? Str(p, "package_id") ?? Str(p, "packageId") ?? Str(p, "uid");
            var price = Money(p, "total_price") ?? Money(p, "totalPrice") ?? Money(p, "price") ?? Money(p, "amount") ?? Money(p, "total");
            if (string.IsNullOrWhiteSpace(id) || price is not > 0) continue;
            var name = Str(p, "name") ?? Str(p, "title") ?? Str(p, "package_name") ?? Str(p, "packageName") ?? Str(p, "service_name") ?? $"Package {id}";
            var cur = Str(p, "currency") ?? Str(p, "currency_unit") ?? Str(p, "currencyUnit") ?? CurrencyIn(p, "price") ?? currency;
            var includes = Texts(p, "inclusions", "features", "includes", "services", "included");
            var addons = new List<AirssistAddon>();
            foreach (var key in new[] { "addons", "add_ons", "addOns", "extras" })
                if (p.TryGetProperty(key, out var arr) && arr.ValueKind == JsonValueKind.Array)
                    foreach (var a in arr.EnumerateArray())
                    {
                        var aid = Str(a, "id") ?? Str(a, "addon_id") ?? Str(a, "addonId");
                        var ap = Money(a, "price") ?? Money(a, "amount") ?? Money(a, "total_price") ?? Money(a, "totalPrice");
                        if (aid != null && ap is >= 0) addons.Add(new AirssistAddon(aid, Str(a, "name") ?? Str(a, "title") ?? $"Add-on {aid}", Math.Round(ap.Value, 2)));
                    }
            list.Add(new AirssistPackage(id, name.Trim(), Str(p, "description") ?? Str(p, "details"), Math.Round(price.Value, 2), cur.Trim().ToUpperInvariant(),
                Str(p, "service_type") ?? Str(p, "serviceType"), Str(p, "terminal"), includes, addons.DistinctBy(a => a.Id).ToList()));
        }
        return list.DistinctBy(p => p.Id).ToList();
    }

    /// <summary>GUESS: the make-booking answer carries the booking uid under data (uid | booking_uid | bookingUid | booking_id | id | reference), or data.booking.uid, or at the root.</summary>
    public static string? BookingUid(JsonElement r)
    {
        foreach (var o in new[] { Data(r), Child(Data(r), "booking"), r, Child(r, "booking") })
            foreach (var k in new[] { "uid", "booking_uid", "bookingUid", "booking_id", "bookingId", "reference", "booking_reference", "id" })
                if (Str(o, k) is { Length: > 0 } v) return v.Length > 100 ? v[..100] : v;
        return null;
    }

    private static IEnumerable<JsonElement> Items(JsonElement r)
    {
        if (r.ValueKind == JsonValueKind.Array) return r.EnumerateArray();
        var d = Data(r);
        if (d.ValueKind == JsonValueKind.Array) return d.EnumerateArray();
        foreach (var o in new[] { d, r })
            foreach (var k in new[] { "packages", "results", "items", "list", "data" })
                if (o.ValueKind == JsonValueKind.Object && o.TryGetProperty(k, out var a) && a.ValueKind == JsonValueKind.Array) return a.EnumerateArray();
        return [];
    }

    private static List<string> Texts(JsonElement p, params string[] keys)
    {
        foreach (var k in keys)
            if (p.TryGetProperty(k, out var a))
            {
                if (a.ValueKind == JsonValueKind.Array)
                    return a.EnumerateArray().Select(x => x.ValueKind == JsonValueKind.String ? x.GetString() : Str(x, "name") ?? Str(x, "title") ?? Str(x, "description"))
                        .Where(x => !string.IsNullOrWhiteSpace(x)).Select(x => x!.Trim()).Take(20).ToList();
                if (a.ValueKind == JsonValueKind.String && !string.IsNullOrWhiteSpace(a.GetString()))
                    return a.GetString()!.Split(['\n', ',', ';'], StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).Take(20).ToList();
            }
        return [];
    }

    private static JsonElement Data(JsonElement r) => Child(r, "data");
    private static JsonElement Child(JsonElement r, string k) => r.ValueKind == JsonValueKind.Object && r.TryGetProperty(k, out var d) ? d : default;
    internal static string? Str(JsonElement e, string p) => e.ValueKind == JsonValueKind.Object && e.TryGetProperty(p, out var v) ? v.ValueKind switch
    {
        JsonValueKind.String => string.IsNullOrWhiteSpace(v.GetString()) ? null : v.GetString(), JsonValueKind.Number => v.GetRawText(), _ => null,
    } : null;
    private static decimal? Num(JsonElement e, string p) =>
        e.ValueKind == JsonValueKind.Object && e.TryGetProperty(p, out var v) ? v.ValueKind switch
        {
            JsonValueKind.Number => v.TryGetDecimal(out var d) ? d : null,
            JsonValueKind.String => decimal.TryParse(v.GetString()?.Replace(",", ""), NumberStyles.Number, Inv, out var d) ? d : null,
            _ => null,
        } : null;
    /// <summary>A price as a number, a text ("120.50") or an object ({ amount | value | total, currency }).</summary>
    private static decimal? Money(JsonElement e, string p)
    {
        if (Num(e, p) is { } n) return n;
        var o = Child(e, p);
        return o.ValueKind == JsonValueKind.Object ? Num(o, "amount") ?? Num(o, "value") ?? Num(o, "total") : null;
    }
    private static string? CurrencyIn(JsonElement e, string p) { var o = Child(e, p); return o.ValueKind == JsonValueKind.Object ? Str(o, "currency") ?? Str(o, "currency_unit") : null; }
}

/// <summary>
/// The Airssist reseller API (base = ".../public-interface/v1/"): token (GET oauth2/token with the Api-Key header, kept ~50 minutes or its expires_in,
/// fetched again once on a 401), find-packages, make-booking (wallet payment), corporate receipt PDF. With Airssist:Simulated=true, or on a
/// development server with no address set, a built-in simulated Airssist answers instead (no network).
/// </summary>
public class AirssistClient(IHttpClientFactory http, IMemoryCache cache, IConfiguration config, IWebHostEnvironment env, ILogger<AirssistClient> log)
{
    public static bool Simulated(IConfiguration config, IHostEnvironment env, string? url) =>
        config.GetValue<bool>("Airssist:Simulated") || (env.IsDevelopment() && string.IsNullOrWhiteSpace(url));
    public bool IsSimulated(string? url) => Simulated(config, env, url);

    private static string Base(string url) { var u = url.Trim(); return u.EndsWith('/') ? u : u + "/"; }
    private static readonly CultureInfo Inv = CultureInfo.InvariantCulture;
    public static string Time(DateTime t) => t.ToString("yyyy-MM-dd HH:mm:ss", Inv);

    public async Task<List<AirssistPackage>> FindAsync(string? url, string key, AirssistQuery q)
    {
        if (IsSimulated(url)) return AirssistSim.Packages(q);
        var qs = new Dictionary<string, string?>
        {
            ["service_type"] = q.ServiceType, ["service_time"] = Time(q.ServiceTime), ["airport"] = q.Airport, ["terminal"] = q.Terminal ?? "",
            ["adult_count"] = q.Adults.ToString(Inv), ["child_count"] = q.Children.ToString(Inv), ["luggage_count"] = q.Luggage.ToString(Inv),
            ["infant_count"] = q.Infants.ToString(Inv), ["currency_unit"] = q.Currency,
        };
        var path = "resellers/find-packages?" + string.Join("&", qs.Select(kv => $"{kv.Key}={Uri.EscapeDataString(kv.Value ?? "")}"));
        var (status, text, _, _) = await CallAsync(url!, key, b => new HttpRequestMessage(HttpMethod.Get, b + path));
        return AirssistParse.Packages(Json(text, status), q.Currency);
    }

    /// <summary>Books on Airssist (paid from the reseller's Airssist wallet). Returns the Airssist booking uid.</summary>
    public async Task<string> BookAsync(string? url, string key, JsonObject body)
    {
        if (IsSimulated(url)) return AirssistSim.Book(body);
        var json = body.ToJsonString();
        var (status, text, _, _) = await CallAsync(url!, key, b => new HttpRequestMessage(HttpMethod.Post, b + "resellers/make-booking") { Content = new StringContent(json, Encoding.UTF8, "application/json") });
        var root = Json(text, status);
        // Accepted but no uid we recognise: never treat it as refused (it may be booked); the admin / seller checks in Airssist before sending again.
        return AirssistParse.BookingUid(root) ?? throw new AirssistException("Airssist answered without a booking reference. Check the booking in your Airssist account before sending it again.", false);
    }

    public async Task<byte[]> ReceiptAsync(string? url, string key, string uid)
    {
        if (IsSimulated(url)) return AirssistSim.Pdf(uid);
        var (status, text, bytes, type) = await CallAsync(url!, key, b => new HttpRequestMessage(HttpMethod.Get, b + "resellers/corporate_receipt_as_pdf/?booking_uid=" + Uri.EscapeDataString(uid)));
        if (status is >= 200 and < 300 && (type?.Contains("pdf") == true || (bytes.Length > 4 && bytes[0] == '%' && bytes[1] == 'P' && bytes[2] == 'D' && bytes[3] == 'F'))) return bytes;
        Json(text, status); // throws Airssist's own error when it sent one
        throw new AirssistException("Airssist did not send a PDF receipt.", true);
    }

    private async Task<string> TokenAsync(string url, string key, bool fresh)
    {
        var ck = "airssist:tok:" + Crypto.Sha256(Base(url) + "|" + key);
        if (!fresh && cache.TryGetValue(ck, out string? t) && t != null) return t;
        using var req = new HttpRequestMessage(HttpMethod.Get, Base(url) + "oauth2/token");
        req.Headers.TryAddWithoutValidation("Api-Key", key);
        HttpResponseMessage resp;
        try { resp = await http.CreateClient("airssist").SendAsync(req); }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException) { throw new AirssistException("Airssist did not answer. Try again in a minute.", false); }
        using (resp)
        {
            var text = await resp.Content.ReadAsStringAsync();
            if (resp.StatusCode is HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden) throw new AirssistException("Airssist refused the API key. Check the key.", true);
            var root = Json(text, (int)resp.StatusCode);
            var token = AirssistParse.Token(root) ?? throw new AirssistException("Airssist did not give an access token. Check the API key.", true);
            cache.Set(ck, token, TimeSpan.FromSeconds(Math.Clamp((AirssistParse.ExpiresIn(root) ?? 3000) - 120, 60, 3000)));
            return token;
        }
    }

    private async Task<(int Status, string Text, byte[] Bytes, string? Type)> CallAsync(string url, string key, Func<string, HttpRequestMessage> make)
    {
        for (var attempt = 0; attempt < 2; attempt++)
        {
            var token = await TokenAsync(url, key, attempt > 0);
            using var req = make(Base(url));
            req.Headers.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", token);
            HttpResponseMessage resp;
            try { resp = await http.CreateClient("airssist").SendAsync(req); }
            catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException)
            {
                log.LogWarning("Airssist call failed: {Error}", ex.Message);
                throw new AirssistException("Airssist did not answer. Try again in a minute.", false);
            }
            using (resp)
            {
                if (resp.StatusCode == HttpStatusCode.Unauthorized && attempt == 0) continue; // token expired early: fetch a new one, once
                var bytes = await resp.Content.ReadAsByteArrayAsync();
                return ((int)resp.StatusCode, Encoding.UTF8.GetString(bytes), bytes, resp.Content.Headers.ContentType?.MediaType);
            }
        }
        throw new AirssistException("Airssist refused the API key (401).", true);
    }

    /// <summary>Parses an answer; non-2xx or an error in the answer = AirssistException with Airssist's own message.</summary>
    private static JsonElement Json(string text, int status)
    {
        JsonElement root;
        try { root = JsonDocument.Parse(string.IsNullOrWhiteSpace(text) ? "{}" : text).RootElement.Clone(); }
        catch (JsonException)
        {
            if (status is >= 200 and < 300) throw new AirssistException("Airssist sent an answer that isn't JSON.", false);
            throw new AirssistException($"Airssist answered {status}.", status is >= 400 and < 500);
        }
        if (AirssistParse.Error(root) is { } err) throw new AirssistException($"Airssist: {err}", true);
        if (status is < 200 or >= 300) throw new AirssistException($"Airssist answered {status}.", status is >= 400 and < 500);
        return root;
    }
}

/// <summary>The simulated Airssist (test servers and tests): steady packages per airport and service, two add-ons, a fake uid, a tiny PDF.</summary>
public static class AirssistSim
{
    private static readonly Dictionary<string, decimal> PerUsd = new() { ["USD"] = 1, ["INR"] = 84, ["AED"] = 3.67m, ["EUR"] = 0.92m, ["GBP"] = 0.79m };

    public static List<AirssistPackage> Packages(AirssistQuery q)
    {
        var fx = PerUsd.GetValueOrDefault(q.Currency, 1);
        var seed = Math.Abs(Hash(q.Airport + q.ServiceType)) % 20;
        (string Id, string Name, decimal Adult, string[] Inc)[] kinds =
        [
            ("101", "Meet & Greet", 45, ["Personal greeter with a name board", "Help through immigration and customs", "Escort to your car"]),
            ("102", "Fast Track", 65, ["Fast-track immigration and security", "Dedicated lane", "Greeter at the gate"]),
            ("103", "VIP Lounge + Fast Track", 150, ["Private lounge with refreshments", "Fast-track immigration", "Buggy to the gate"]),
        ];
        var transit = q.ServiceType == "Transit" ? 1.2m : 1m;
        return kinds.Select(k =>
        {
            var adult = (k.Adult + seed) * transit;
            var party = adult * q.Adults + adult * 0.5m * q.Children;
            return new AirssistPackage(k.Id, k.Name, $"{k.Name} for {q.ServiceType.ToLowerInvariant()} at {q.Airport}{(q.Terminal is { Length: > 0 } t ? $" terminal {t}" : "")}.",
                Math.Round(party * fx, 2), q.Currency, q.ServiceType, q.Terminal, k.Inc.ToList(),
                [new AirssistAddon("201", "Porter (per bag)", Math.Round(5 * fx, 2)), new AirssistAddon("202", "Buggy ride", Math.Round(20 * fx, 2))]);
        }).ToList();
    }

    /// <summary>A last name "REFUSE" makes the simulated Airssist refuse the booking (to test failures and refunds).</summary>
    public static string Book(JsonObject body)
    {
        if (body["lead_passenger"]?["last_name"]?.GetValue<string>()?.Equals("REFUSE", StringComparison.OrdinalIgnoreCase) == true)
            throw new AirssistException("Airssist: the simulated Airssist refused this booking (test).", true);
        return "SIMAS" + Crypto.RandomCode(8);
    }

    public static byte[] Pdf(string uid)
    {
        var text = $"Airssist receipt {uid} (simulated)".Replace("(", "[").Replace(")", "]");
        var content = $"BT /F1 14 Tf 50 750 Td ({text}) Tj ET";
        var objs = new List<string>
        {
            "<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
            $"<< /Length {content.Length} >>\nstream\n{content}\nendstream", "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        };
        var sb = new StringBuilder("%PDF-1.4\n");
        var offsets = new List<int>();
        for (var i = 0; i < objs.Count; i++) { offsets.Add(sb.Length); sb.Append($"{i + 1} 0 obj\n{objs[i]}\nendobj\n"); }
        var xref = sb.Length;
        sb.Append($"xref\n0 {objs.Count + 1}\n0000000000 65535 f \n");
        foreach (var o in offsets) sb.Append($"{o:D10} 00000 n \n");
        sb.Append($"trailer\n<< /Size {objs.Count + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n");
        return Encoding.ASCII.GetBytes(sb.ToString());
    }

    private static int Hash(string s) { unchecked { var h = 17; foreach (var ch in s) h = h * 31 + ch; return h & 0x7fffffff; } }
}

// ---------------- DTOs ----------------
public record AirportMp4Row(bool Enabled, string Environment, decimal MarginPercent, decimal MarginFixed, string? KeyEncrypted, int? ConnectionId, int? SellerId);
public record AirportMp4Dto(bool Enabled, string Environment, decimal MarginPercent, decimal MarginFixed, bool HasKey, bool Simulated, string Status, bool AddressSet,
    bool GatewayOn, string? LastError, DateTime? LastSearchAt, int Searches, int Bookings, string Currency);
public record AirportMp4Request(bool Enabled, string? Environment, decimal MarginPercent, decimal MarginFixed, string? Key, bool ClearKey = false);
public record AirportTestRequest(string? Airport, string? ServiceType, DateTime? Date);
/// <summary>FlightNumber / OtherAirport (flying from for Arrival and Transit, flying to for Departure) and, for Transit, OnwardFlightNumber /
/// OnwardAirport: optional, needed for Airportzo packages (Airportzo prices a whole flight journey, 27 Nov 2026).</summary>
public record AirportSearchRequest(string ServiceType, string Airport, string? Terminal, DateTime Date, string? Time, int Adults = 1, int Children = 0, int Infants = 0, int Bags = 0,
    string? FlightNumber = null, string? OtherAirport = null, string? OnwardFlightNumber = null, string? OnwardAirport = null);
public record AirportAddonDto(string Id, string Name, decimal? Price);
/// <summary>A live Airssist package for the whole party at the viewer's price (Price = party total). Mp4 = MP4's own account (pay online first).</summary>
public record AirportOfferDto(string OfferId, string SellerName, int SellerId, bool Mp4, string PackageId, string Name, string? Description, List<string> Includes,
    List<AirportAddonDto> Addons, decimal? Price, decimal? PerPerson, string Currency, string How, bool Instant, string Label, decimal? CreditAvailable, string Access,
    int InventoryId, bool PayOnline, string ServiceType, string Airport, string? Terminal, DateTime ServiceTime, int Adults, int Children, int Infants, int Bags,
    string Supplier = "Airssist", List<string>? Policy = null, List<AzLegDto>? Journey = null, decimal? AdultPrice = null, decimal? ChildPrice = null, string? Provider = null);
public record AirportSearchResultDto(List<AirportOfferDto> Live, ProductSearchResultDto? Listings, string? Message, List<string> Notes);
public record AirportAddonPick(string Id, int Quantity);
public record AirportQuoteRequest(string OfferId, List<AirportAddonPick>? Addons);
public record AirportQuoteDto(decimal Total, decimal PerPerson, string Currency);
public record AirportFlightDto(string? FlightNumber, string? DepartureAirport, string? DepartureTerminal, DateTime? DepartureTime, string? ArrivalAirport, string? ArrivalTerminal, DateTime? ArrivalTime);
public record AirportLeadDto(string? Title, string? FirstName, string? LastName, string? Nationality, string? TicketClass, string? SignText);
public record AirportBookRequest(string OfferId, AirportLeadDto Lead, AirportFlightDto? ArrivingFlight, AirportFlightDto? DepartingFlight, List<AirportAddonPick>? Addons,
    string? CustomerName, string? CustomerPhone, string? CustomerEmail, string? Notes, bool PayOnCredit, List<TravellerDto>? Travellers);
public record AirportBookResultDto(int BookingId, string Reference, string Status, decimal Total, string Currency, bool PayOnline, string? AirssistUid, string Message);
public record AirssistStatusDto(bool Mp4, string Status, string? Uid, string? Error, int Attempts, DateTime? SentAt, bool CanResend, bool CanReceipt, string Package,
    string ServiceType, string Airport, DateTime ServiceTime, DateTime? RefundedAt, string? RefundReference);
public record AirportAdminBookingDto(int Id, int BookingId, string Reference, string BookingStatus, bool Mp4, string Status, string? Uid, string? Error, int Attempts,
    string Buyer, string Seller, decimal Total, string Currency, decimal PartyNet, string NetCurrency, string Package, string ServiceType, string Airport, DateTime ServiceTime,
    DateTime CreatedAt, DateTime? SentAt, DateTime? RefundedAt, string? RefundReference, bool PaidOnline);
public record AirportRefundRequest(string? Reference, string? Note);
public record AirssistSendResult(bool Ok, string? Error, bool Answered);

/// <summary>What is sealed into an offer id (by this server only: nobody can change the price). Final = made at booking time, after the live re-check.</summary>
public record AirportSeal(int ConnectionId, int InventoryId, bool Mp4, string ServiceType, string Airport, string? Terminal, DateTime ServiceTime, int Adults, int Children,
    int Infants, int Luggage, string PackageId, string PackageName, List<AirssistAddon> Offered, List<AirportAddonPick> Picks, decimal PartyNet, decimal SaleNet,
    string Currency, string Summary, long Expires, int BuyerId, bool Final);

public class AirportService(AppDbContext db, MarketService market, SupplierApiService sapi, NotificationService notify, AirssistClient client,
    IDataProtectionProvider protection, IMemoryCache cache, PaymentGateway gateway, IServiceProvider services, ILogger<AirportService> log)
{
    public const string TypeCode = "AIRSSIST";
    public const string OptionPrefix = "air:";
    private bool SimPaidOk => SimulatedSuppliers.PaidAllowed(services.GetRequiredService<IConfiguration>(), services.GetRequiredService<IHostEnvironment>(), gateway);
    /// <summary>The platform agency that owns MP4's Airssist account (made on first use; no one logs in to it).</summary>
    public const string PlatformEmail = "airport-services@platform.m4t";
    public const string Mp4SettingsKey = "airssist.mp4";
    public const string Mp4Currency = "INR"; // paid online through MP4's gateway, which takes INR
    public static readonly string[] ServiceTypes = ["Arrival", "Departure", "Transit"];
    private IDataProtector KeyProtector => protection.CreateProtector("airssist-mp4-key");
    private IDataProtector Sealer => protection.CreateProtector("airport-offers");

    public static bool IsPlatformSeller(User? u) => u != null && string.Equals(u.Email, PlatformEmail, StringComparison.OrdinalIgnoreCase);
    public static string TradeCurrency(User u) => (u.TradeCurrencies ?? "INR").Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).FirstOrDefault() ?? "INR";

    // ---------------- MP4's own Airssist account (admin) ----------------
    private async Task<AirportMp4Row> RowAsync()
    {
        var raw = await db.SiteSettings.AsNoTracking().Where(s => s.Key == Mp4SettingsKey).Select(s => s.Value).FirstOrDefaultAsync();
        return Json.Deserialize<AirportMp4Row>(raw) ?? new AirportMp4Row(false, "Test", 10, 0, null, null, null);
    }

    private async Task SaveRowAsync(AirportMp4Row r)
    {
        var row = await db.SiteSettings.FirstOrDefaultAsync(x => x.Key == Mp4SettingsKey);
        if (row == null) db.SiteSettings.Add(new SiteSetting { Key = Mp4SettingsKey, Value = Json.Serialize(r) });
        else row.Value = Json.Serialize(r);
        await db.SaveChangesAsync();
    }

    private string? Mp4Key(AirportMp4Row r) { try { return r.KeyEncrypted == null ? null : KeyProtector.Unprotect(r.KeyEncrypted); } catch { return null; } }

    private async Task<string?> TypeUrlAsync(string environment)
    {
        var type = (await sapi.SettingsAsync()).Types.FirstOrDefault(t => t.Code == TypeCode);
        return environment == "Live" ? type?.LiveUrl : type?.TestUrl;
    }

    /// <summary>MP4 account settings for the admin screen. The key is never sent back (only whether one is saved).</summary>
    public async Task<AirportMp4Dto> Mp4Async()
    {
        var r = await RowAsync();
        var url = await TypeUrlAsync(r.Environment);
        var sim = client.IsSimulated(url);
        var c = r.ConnectionId == null ? null : await db.SupplierConnections.AsNoTracking().FirstOrDefaultAsync(x => x.Id == r.ConnectionId);
        var bookings = c == null ? 0 : await db.Bookings.CountAsync(b => b.InventoryId == c.InventoryId);
        var status = !r.Enabled ? "Off"
            : url == null && !sim ? $"No {r.Environment.ToLowerInvariant()} address set yet (Airssist card below)"
            : r.KeyEncrypted == null && !sim ? "No API key yet"
            : !gateway.Enabled ? "Online payment is off (Keys & Gateways)"
            : sim && !SimPaidOk ? SimulatedSuppliers.HiddenStatus
            : c?.AdminSuspended == true ? "Suspended" : "Live";
        return new AirportMp4Dto(r.Enabled, r.Environment, r.MarginPercent, r.MarginFixed, r.KeyEncrypted != null, sim, status, url != null, gateway.Enabled,
            c?.LastError, c?.LastSearchAt, c?.Searches ?? 0, bookings, Mp4Currency);
    }

    public async Task<AirportMp4Dto> SaveMp4Async(AirportMp4Request q)
    {
        if (q.MarginPercent is < 0 or > 100) throw new AppException("MP4 margin: 0 to 100%.");
        if (q.MarginFixed is < 0 or > 100000) throw new AppException("Fixed margin per booking: 0 to 1,00,000.");
        var r = await RowAsync();
        var key = q.ClearKey ? null : r.KeyEncrypted;
        if (!string.IsNullOrWhiteSpace(q.Key))
        {
            var k = q.Key.Trim();
            if (k.Length > 500) throw new AppException("That key is too long.");
            key = KeyProtector.Protect(k);
        }
        r = r with { Enabled = q.Enabled, Environment = q.Environment == "Live" ? "Live" : "Test", MarginPercent = Math.Round(q.MarginPercent, 2), MarginFixed = Math.Round(q.MarginFixed, 2), KeyEncrypted = key };
        if (q.Enabled || r.ConnectionId != null)
        {
            var (sellerId, connId) = await EnsurePlatformAsync(r.Environment, q.Enabled);
            r = r with { SellerId = sellerId, ConnectionId = connId };
        }
        await SaveRowAsync(r);
        Forget(r.ConnectionId ?? 0);
        return await Mp4Async();
    }

    /// <summary>The platform agency that runs MP4's own airport-service accounts (Airssist and Airportzo); made on first use, nobody logs in.</summary>
    public static async Task<User> PlatformUserAsync(AppDbContext db)
    {
        var u = await db.Users.FirstOrDefaultAsync(x => x.Email == PlatformEmail);
        if (u == null)
        {
            u = new User
            {
                Title = "Mr.", FirstName = "Airport", LastName = "Services", AgencyName = "Marketplace4Travel Airport Services", Email = PlatformEmail, Phone = "",
                PasswordHash = BCrypt.Net.BCrypt.HashPassword(Crypto.RandomToken(32)), City = "Chennai", Country = "India", MarketCode = "IN", TradeCurrencies = Mp4Currency,
                Role = UserRole.Agent, Status = AccountStatus.Active, Plan = PlanTier.PremiumPlusApi, PlanExpiresAt = new DateTime(2099, 12, 31),
                ReferralCode = "MP4AIR" + Crypto.RandomCode(4), About = "Marketplace4Travel's own Airssist account for airport services (managed by MP4 admin).",
            };
            db.Users.Add(u);
            await db.SaveChangesAsync();
        }
        return u;
    }

    /// <summary>The platform agency + its Airssist connection + hidden listing (Online, INR, no markups: MP4's margin is in the price).</summary>
    private async Task<(int SellerId, int ConnectionId)> EnsurePlatformAsync(string environment, bool active)
    {
        var u = await PlatformUserAsync(db);
        var c = await db.SupplierConnections.FirstOrDefaultAsync(x => x.SellerId == u.Id && x.Type == TypeCode && !x.Deleted);
        if (c == null)
        {
            c = new SupplierConnection { SellerId = u.Id, Type = TypeCode, Name = "MP4 Airssist account", Login = "", Mode = SupplierApiMode.Instant, Audience = SupplierApiAudience.Open };
            db.SupplierConnections.Add(c);
        }
        c.Environment = environment; c.Active = active; c.UpdatedAt = DateTime.UtcNow;
        var inv = c.InventoryId == 0 ? null : await db.Inventories.FirstOrDefaultAsync(i => i.Id == c.InventoryId);
        if (inv == null)
        {
            inv = new Inventory
            {
                SellerId = u.Id, Category = InventoryCategory.AirportService, Status = InventoryStatus.Paused, Visibility = Visibility.Private, Unit = "pax",
                Currency = Mp4Currency, TotalQuantity = 0, AvailableQuantity = 0, NetPrice = 0, BookingMode = BookingMode.Online,
                Title = "Airport services (Marketplace4Travel)", Description = "Live Airssist airport services on Marketplace4Travel's own account. Paid online, sent to Airssist once paid.",
            };
            db.Inventories.Add(inv);
        }
        await db.SaveChangesAsync();
        if (inv.SupplierConnectionId != c.Id || c.InventoryId != inv.Id) { inv.SupplierConnectionId = c.Id; c.InventoryId = inv.Id; await db.SaveChangesAsync(); }
        return (u.Id, c.Id);
    }

    public async Task<SupplierTestDto> TestMp4Async(AirportTestRequest r)
    {
        var row = await RowAsync();
        var url = await TypeUrlAsync(row.Environment);
        if (url == null && !client.IsSimulated(url)) throw new AppException($"Set Airssist's {row.Environment.ToLowerInvariant()} address first (Airssist card below).");
        var key = Mp4Key(row);
        if (key == null && !client.IsSimulated(url)) throw new AppException("Save MP4's Airssist API key first.");
        return await TestAsync(url, key ?? "simulated", Mp4Currency, r.Airport, r.ServiceType, r.Date);
    }

    /// <summary>Supplier APIs → Test on an agency's own Airssist connection.</summary>
    public async Task<SupplierTestDto> TestConnectionAsync(SupplierConnection c, string? url, string? key, string? airport, string? serviceType, DateTime? date)
    {
        if (url == null && !client.IsSimulated(url)) throw new AppException($"Marketplace4Travel hasn't set Airssist's {c.Environment.ToLowerInvariant()} address yet.");
        if (key == null && !client.IsSimulated(url)) throw new AppException("The saved API key can't be read. Enter it again on the connection.");
        var currency = await db.Inventories.Where(i => i.Id == c.InventoryId).Select(i => i.Currency).FirstOrDefaultAsync() ?? "INR";
        var res = await TestAsync(url, key ?? "simulated", currency, airport, serviceType, date);
        var tracked = await db.SupplierConnections.FirstAsync(x => x.Id == c.Id);
        tracked.LastSearchAt = DateTime.UtcNow; tracked.Searches++;
        if (!res.Ok) { tracked.LastError = res.Message[..Math.Min(res.Message.Length, 400)]; tracked.LastErrorAt = DateTime.UtcNow; } else tracked.LastError = null;
        await db.SaveChangesAsync();
        return res;
    }

    private async Task<SupplierTestDto> TestAsync(string? url, string key, string currency, string? airport, string? serviceType, DateTime? date)
    {
        var code = CatalogService.Code(airport) ?? (airport?.Trim().Length == 3 ? airport.Trim().ToUpperInvariant() : "DXB");
        var type = ServiceTypes.FirstOrDefault(t => t.Equals(serviceType, StringComparison.OrdinalIgnoreCase)) ?? "Arrival";
        var when = (date ?? DateTime.UtcNow.Date.AddDays(14)).Date.AddHours(10);
        try
        {
            var p = await client.FindAsync(url, key, new AirssistQuery(type, when, code, null, 1, 0, 0, 1, currency));
            return new SupplierTestDto(true, p.Count == 0 ? $"Connected. No packages for {type.ToLowerInvariant()} at {code} on {when:dd MMM yyyy}." : $"Connected{(client.IsSimulated(url) ? " (simulated Airssist)" : "")}: {p.Count} package(s) for {type.ToLowerInvariant()} at {code} on {when:dd MMM yyyy}.",
                p.Count, p.Count == 0 ? null : p.Min(x => x.Price), p.FirstOrDefault()?.Currency, p.OrderBy(x => x.Price).Take(5).Select(x => $"{x.Name} · {x.Currency} {x.Price:N2} (1 adult)").ToList());
        }
        catch (AppException ex) { return new SupplierTestDto(false, ex.Message, 0, null, null, []); }
    }

    // ---------------- Usable connections ----------------
    private record Air(SupplierConnection C, Inventory Inv, string? Url, string Key, bool Mp4, decimal MarginPercent, decimal MarginFixed);

    /// <summary>
    /// Airssist connections that can serve now: MP4's account (its own switch, key, MP4's gateway on) and agencies' own connections
    /// (Supplier APIs switches: module on, Airssist type on, plan, blocks, the seller's own switch, not suspended).
    /// </summary>
    private async Task<List<Air>> UsableAsync(int? connectionId = null)
    {
        var s = await sapi.SettingsAsync();
        var type = s.Types.FirstOrDefault(t => t.Code == TypeCode);
        var r = await RowAsync();
        var min = Enum.Parse<PlanTier>(s.MinPlan);
        var q = db.SupplierConnections.AsNoTracking().Include(c => c.Seller)
            .Where(c => c.Type == TypeCode && !c.Deleted && c.Active && !c.AdminSuspended && c.Seller.Status == AccountStatus.Active);
        if (connectionId != null) q = q.Where(c => c.Id == connectionId);
        var rows = await q.ToListAsync();
        var invIds = rows.Select(x => x.InventoryId).ToList();
        var invs = await db.Inventories.AsNoTracking().Where(i => invIds.Contains(i.Id)).ToDictionaryAsync(i => i.Id);
        var list = new List<Air>();
        foreach (var c in rows)
        {
            if (!invs.TryGetValue(c.InventoryId, out var inv)) continue;
            var url = SupplierApiService.Url(type, c);
            var sim = client.IsSimulated(url);
            if (url == null && !sim) continue;
            if (c.Id == r.ConnectionId)
            {
                if (!r.Enabled || !gateway.Enabled) continue;
                if (sim && !SimPaidOk) continue; // simulated supplier + MP4's real money: hidden (SimulatedSuppliers)
                var key = Mp4Key(r);
                if (key == null && !sim) continue;
                list.Add(new Air(c, inv, url, key ?? "simulated", true, r.MarginPercent, r.MarginFixed));
            }
            else
            {
                if (!s.Enabled || type is not { Enabled: true } || s.BlockedAgencyIds.Contains(c.SellerId) || c.Seller.Plan < min) continue;
                var key = sapi.SecretOf(c);
                if (key == null && !sim) continue;
                list.Add(new Air(c, inv, url, key ?? "simulated", false, 0, 0));
            }
        }
        return list;
    }

    private static decimal Margin(Air u, decimal partyNet) => u.Mp4 ? Math.Round(partyNet * (1 + u.MarginPercent / 100m) + u.MarginFixed, 2) : partyNet;

    private void Forget(int connectionId) => cache.Remove($"air:gen:{connectionId}");
    private int Generation(int connectionId) => cache.GetOrCreate($"air:gen:{connectionId}", _ => Random.Shared.Next())!;

    private async Task<(List<AirssistPackage> Packages, string? Error)> FetchAsync(Air u, AirssistQuery q, bool useCache, int cacheMinutes)
    {
        var key = $"air:res:{u.C.Id}:{Generation(u.C.Id)}:{q.ServiceType}:{q.Airport}:{q.Terminal}:{q.ServiceTime:yyyyMMddHHmm}:{q.Adults}-{q.Children}-{q.Infants}-{q.Luggage}:{q.Currency}";
        if (useCache && cacheMinutes > 0 && cache.TryGetValue(key, out List<AirssistPackage>? hit) && hit != null) return (hit, null);
        try
        {
            var list = await client.FindAsync(u.Url, u.Key, q);
            // A package in another currency than asked can't be priced on this listing: left out (and logged).
            var other = list.Where(p => !p.Currency.Equals(q.Currency, StringComparison.OrdinalIgnoreCase)).ToList();
            if (other.Count > 0) log.LogWarning("Airssist connection {Id}: {Count} package(s) in another currency than {Currency} left out", u.C.Id, other.Count, q.Currency);
            list = list.Except(other).ToList();
            if (cacheMinutes > 0) cache.Set(key, list, TimeSpan.FromMinutes(cacheMinutes));
            return (list, null);
        }
        catch (AppException ex) { return ([], ex.Message); }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            log.LogWarning(ex, "Airssist connection {Id} search failed", u.C.Id);
            return ([], "Airssist's answer could not be read.");
        }
    }

    private async Task RecordAsync(int connectionId, string? error)
    {
        var c = await db.SupplierConnections.FirstOrDefaultAsync(x => x.Id == connectionId);
        if (c == null) return;
        c.LastSearchAt = DateTime.UtcNow; c.Searches++;
        if (error != null) { c.LastError = error[..Math.Min(error.Length, 400)]; c.LastErrorAt = DateTime.UtcNow; }
        else if (c.LastError != null && c.LastErrorAt < DateTime.UtcNow.AddMinutes(-5)) c.LastError = null;
    }

    /// <summary>May this agency see / book this connection's packages? MP4's account: every agency; an agency's own: handshake buyers, or all when opened.</summary>
    private async Task<(bool Ok, Connection? Accepted, bool Own)> AccessAsync(Air u, int viewerId, Dictionary<int, Connection>? conns = null)
    {
        var own = u.C.SellerId == viewerId;
        var hs = conns != null ? conns.GetValueOrDefault(u.C.SellerId) : await db.Connections.AsNoTracking().FirstOrDefaultAsync(c => c.BuyerId == viewerId && c.SellerId == u.C.SellerId);
        if (hs?.Status == ConnectionStatus.Blocked) return (false, null, own);
        var accepted = hs?.Status == ConnectionStatus.Accepted ? hs : null;
        if (u.Mp4) return (!own, null, false);
        if (!own && (await sapi.SettingsAsync()).BlockedAgencyIds.Contains(viewerId)) return (false, null, own);
        return (own || accepted != null || u.C.Audience == SupplierApiAudience.Open, accepted, own);
    }

    // ---------------- Search ----------------
    private static (string Type, string Airport, DateTime When, AirssistQuery Q) Validate(AirportSearchRequest r, string currency)
    {
        var type = ServiceTypes.FirstOrDefault(t => t.Equals(r.ServiceType?.Trim(), StringComparison.OrdinalIgnoreCase)) ?? throw new AppException("Choose arrival, departure or transit.");
        var code = AirportCode(r.Airport) ?? throw new AppException("Choose the airport.");
        if (r.Date.Date < DateTime.UtcNow.Date.AddDays(-1)) throw new AppException("The date can't be in the past.");
        var time = TimeSpan.TryParseExact(r.Time?.Trim() ?? "", ["hh\\:mm", "h\\:mm"], CultureInfo.InvariantCulture, out var t) ? t : TimeSpan.FromHours(10);
        if (r.Adults is < 1 or > 20 || r.Children is < 0 or > 20 || r.Infants is < 0 or > 10 || r.Bags is < 0 or > 40) throw new AppException("Adults 1–20, children 0–20, infants 0–10, bags 0–40.");
        var when = r.Date.Date + time;
        var terminal = string.IsNullOrWhiteSpace(r.Terminal) ? null : r.Terminal.Trim().TrimStart('T', 't').Trim();
        return (type, code, when, new AirssistQuery(type, when, code, terminal is { Length: > 0 and <= 10 } ? terminal : null, r.Adults, r.Children, r.Infants, r.Bags, currency));
    }

    public static string? AirportCode(string? s)
    {
        if (string.IsNullOrWhiteSpace(s)) return null;
        if (CatalogService.Code(s) is { } c) return c;
        var t = s.Trim().ToUpperInvariant();
        return t.Length == 3 && t.All(char.IsLetter) ? t : null;
    }

    public async Task<AirportSearchResultDto> SearchAsync(int viewerId, bool includeOwn, AirportSearchRequest r)
    {
        var (type, code, when, _) = Validate(r, "INR");
        var notes = new List<string>();
        var live = await LiveAsync(viewerId, r, notes);
        // Airportzo (27 Nov 2026): a second live supplier, mixed in cheapest first.
        try { live = live.Concat(await services.GetRequiredService<AirportzoService>().LiveAsync(viewerId, r, notes)).OrderBy(o => o.Price ?? decimal.MaxValue).ToList(); }
        catch (AppException ex) { notes.Add(ex.Message); }

        // The agencies' own airport-service listings at that airport (normal visibility and prices).
        ProductSearchResultDto? listings = null;
        try
        {
            // Listings name the airport "Dubai (DXB)"; a bare code ("DXB") is matched through a listing at that airport.
            var place = r.Airport;
            if (CatalogService.Place(place)?.Equals(code, StringComparison.OrdinalIgnoreCase) == true
                && await db.Inventories.AsNoTracking().Where(i => i.Category == InventoryCategory.AirportService && i.Origin != null && i.Origin.Contains("(" + code + ")"))
                    .Select(i => i.Origin).FirstOrDefaultAsync() is { } named) place = named;
            var found = await services.GetRequiredService<ProductSearch>().SearchAsync(new CatalogViewer.Agent(viewerId, includeOwn),
                new ProductSearchRequest(InventoryCategory.AirportService, place, null, null, r.Date.Date, null, Math.Max(1, r.Adults + r.Children)));
            bool Fits(ProductResultDto x) => !x.Facets.TryGetValue("serviceType", out var st) || st == type || (st == "Arrival & Departure" && type != "Transit");
            listings = found with { Results = found.Results.Where(Fits).ToList() };
        }
        catch (AppException) { /* no listings / search off */ }
        var none = live.Count == 0 && (listings?.Results.Count ?? 0) == 0;
        return new AirportSearchResultDto(live, listings, none ? $"No airport services found for {type.ToLowerInvariant()} at {code} on {when:dd MMM yyyy}. Try another time or terminal." : null, notes);
    }

    private async Task<List<AirportOfferDto>> LiveAsync(int viewerId, AirportSearchRequest r, List<string> notes)
    {
        var res = new List<AirportOfferDto>();
        var all = await UsableAsync();
        if (all.Count == 0) return res;
        var conns = await market.ConnectionsAsBuyer(viewerId);
        var visible = new List<(Air U, Connection? Accepted, bool Own)>();
        foreach (var u in all)
        {
            var (ok, accepted, own) = await AccessAsync(u, viewerId, conns);
            if (ok) visible.Add((u, accepted, own));
        }
        if (visible.Count == 0) return res;

        // Look-to-book: the same daily caps as other supplier APIs (agents without a handshake get the lower one).
        var s = await sapi.SettingsAsync();
        var handshakeOnly = visible.All(v => v.Own || v.Accepted != null);
        var cap = handshakeOnly ? s.HandshakeDailySearches : s.OpenDailySearches;
        var used = cache.GetOrCreate($"air:looks:{viewerId}:{DateTime.UtcNow:yyyyMMdd}", e => { e.AbsoluteExpirationRelativeToNow = TimeSpan.FromHours(25); return new int[1]; })!;
        if (cap > 0 && Interlocked.Increment(ref used[0]) > cap)
        {
            notes.Add("You reached today's limit of live airport-service searches. Listings still show; live packages come back tomorrow.");
            return res;
        }

        var results = await Task.WhenAll(visible.Select(async v =>
        {
            var (_, _, _, q) = Validate(r, v.U.Inv.Currency);
            var (pk, error) = await FetchAsync(v.U, q, true, s.CacheMinutes);
            return (v, q, pk, error);
        }));
        foreach (var (v, _, _, error) in results) await RecordAsync(v.U.C.Id, error);
        await db.SaveChangesAsync();
        var qty = Math.Max(1, r.Adults + r.Children);
        foreach (var (v, q, packages, error) in results)
        {
            if (error != null && v.Own) notes.Add($"Your Airssist connection \"{v.U.C.Name}\": {error}");
            var tier = MarketService.TierFor(v.Accepted, v.Own);
            var instant = v.U.Mp4 || v.Own || (v.Accepted != null && v.U.C.Mode == SupplierApiMode.Instant);
            var how = v.Own ? "Own" : v.U.Mp4 ? "Online" : instant ? "Online" : "Request";
            var label = v.Own ? "Live · your own Airssist account" : v.U.Mp4 ? "Live · pay online, confirmed at once" : instant ? "Live · instant on credit" : "Live · seller confirms";
            foreach (var p in packages)
            {
                var saleNet = Margin(v.U, p.Price);
                var unitNet = Math.Round(saleNet / qty, 2);
                var unit = MarketService.UnitPrice(v.U.Inv, tier, v.Accepted, unitNet);
                var total = Math.Round(unit * qty, 2);
                var ratio = p.Price > 0 ? total / p.Price : 1;
                var seal = new AirportSeal(v.U.C.Id, v.U.Inv.Id, v.U.Mp4, q.ServiceType, q.Airport, q.Terminal, q.ServiceTime, q.Adults, q.Children, q.Infants, q.Luggage,
                    p.Id, p.Name, p.Addons, [], p.Price, saleNet, p.Currency, "", DateTimeOffset.UtcNow.AddMinutes(30).ToUnixTimeSeconds(), viewerId, false);
                res.Add(new AirportOfferDto(Seal(seal), v.U.C.Seller.AgencyName, v.U.C.SellerId, v.U.Mp4, p.Id, p.Name, p.Description, p.Includes,
                    p.Addons.Select(a => new AirportAddonDto(a.Id, a.Name, Math.Round(a.Price * ratio, 2))).ToList(), total, unit, v.U.Inv.Currency, how, instant, label,
                    v.Accepted?.CreditAvailable, v.Own ? MarketService.AccessState.Own : v.Accepted != null ? MarketService.AccessState.Connected : MarketService.AccessState.None,
                    v.U.Inv.Id, v.U.Mp4, q.ServiceType, q.Airport, q.Terminal, q.ServiceTime, q.Adults, q.Children, q.Infants, q.Luggage));
            }
        }
        return res.OrderBy(o => o.Price ?? decimal.MaxValue).ToList();
    }

    private string Seal(AirportSeal s) => OptionPrefix + Sealer.Protect(JsonSerializer.Serialize(s));

    public AirportSeal? Open(string? optionId)
    {
        if (optionId == null || !optionId.StartsWith(OptionPrefix)) return null;
        try { return JsonSerializer.Deserialize<AirportSeal>(Sealer.Unprotect(optionId[OptionPrefix.Length..])); }
        catch { throw new AppException("This airport service offer has expired. Please search again."); }
    }

    private static decimal AddonsNet(AirportSeal seal, List<AirssistAddon> offered, List<AirportAddonPick>? picks, out List<AirportAddonPick> clean, out string text)
    {
        clean = []; decimal sum = 0; var names = new List<string>();
        foreach (var p in (picks ?? []).Where(p => p.Quantity > 0).GroupBy(p => p.Id).Select(g => new AirportAddonPick(g.Key, g.Sum(x => x.Quantity))))
        {
            var a = offered.FirstOrDefault(x => x.Id == p.Id) ?? throw new AppException("An add-on you picked is no longer offered. Please search again.");
            var n = Math.Clamp(p.Quantity, 1, 20);
            clean.Add(new AirportAddonPick(a.Id, n)); sum += a.Price * n; names.Add($"{a.Name} ×{n}");
        }
        text = string.Join(", ", names);
        return Math.Round(sum, 2);
    }

    /// <summary>The total for an offer with the add-ons picked (no live call; the live re-check happens at booking).</summary>
    public async Task<AirportQuoteDto> QuoteAsync(int viewerId, AirportQuoteRequest r)
    {
        var seal = Open(r.OfferId) ?? throw new AppException("Unknown offer. Please search again.");
        if (seal.BuyerId != viewerId) throw new AppException("This offer was found by another agency. Please search again.", 403);
        var u = (await UsableAsync(seal.ConnectionId)).FirstOrDefault() ?? throw new AppException("These live airport services are not available right now.");
        var (ok, accepted, own) = await AccessAsync(u, viewerId);
        if (!ok) throw new AppException("These live airport services are not open to your agency.", 403);
        var addons = AddonsNet(seal, seal.Offered, r.Addons, out _, out _);
        var qty = Math.Max(1, seal.Adults + seal.Children);
        var unit = MarketService.UnitPrice(u.Inv, MarketService.TierFor(accepted, own), accepted, Math.Round(Margin(u, seal.PartyNet + addons) / qty, 2));
        return new AirportQuoteDto(Math.Round(unit * qty, 2), unit, u.Inv.Currency);
    }

    // ---------------- Booking ----------------
    /// <summary>MarketService.QuoteAsync: a final (booking-time) sealed offer = the price per passenger (whole party / passengers).</summary>
    public (decimal UnitNet, string Summary, DateTime Date)? Fare(string? optionId, Inventory stock, int quantity)
    {
        if (optionId == null || !optionId.StartsWith(OptionPrefix)) return null;
        var seal = Open(optionId)!;
        if (!seal.Final) throw new AppException("Book live airport services from Search → Airport services.");
        if (seal.InventoryId != stock.Id) throw new AppException("This offer belongs to another listing. Please search again.");
        if (DateTimeOffset.UtcNow.ToUnixTimeSeconds() > seal.Expires) throw new AppException("This airport service offer has expired. Please search again.");
        var qty = Math.Max(1, seal.Adults + seal.Children);
        if (quantity != qty) throw new AppException("The number of passengers changed. Please search again.");
        return (Math.Round(seal.SaleNet / qty, 2), seal.Summary, seal.ServiceTime.Date);
    }

    /// <summary>MarketService: may this buyer book on the hidden listing with this offer?</summary>
    public async Task<bool> CanBookAsync(string? optionId, Inventory inv, int buyerId)
    {
        if (inv.SupplierConnectionId == null || inv.Category != InventoryCategory.AirportService || Open(optionId) is not { Final: true } seal || seal.BuyerId != buyerId) return false;
        var u = (await UsableAsync(inv.SupplierConnectionId)).FirstOrDefault();
        return u != null && (await AccessAsync(u, buyerId)).Ok;
    }

    private static string? Clip(string? s, int n) => string.IsNullOrWhiteSpace(s) ? null : (s.Trim().Length > n ? s.Trim()[..n] : s.Trim());
    private static readonly string[] Titles = ["Mr", "Mrs", "Ms", "Miss", "Mstr", "Dr"];

    /// <summary>"EK 407", "ek407", "EK-407" → "EK-407" (Airssist's format).</summary>
    public static string? FlightNo(string? s)
    {
        if (string.IsNullOrWhiteSpace(s)) return null;
        var m = System.Text.RegularExpressions.Regex.Match(s.Trim().ToUpperInvariant(), @"^([A-Z0-9]{2})\s*-?\s*(\d{1,5}[A-Z]?)$");
        return m.Success ? $"{m.Groups[1].Value}-{m.Groups[2].Value}" : null;
    }

    private static JsonObject? FlightJson(AirportFlightDto? f, string label, bool atDeparture, string airport, string? terminal, DateTime serviceTime)
    {
        if (f == null) throw new AppException($"Enter the {label}.");
        var no = FlightNo(f.FlightNumber) ?? throw new AppException($"Enter the {label} number (e.g. EK 407).");
        var depAirport = AirportCode(f.DepartureAirport) ?? (atDeparture ? airport : null);
        var arrAirport = AirportCode(f.ArrivalAirport) ?? (atDeparture ? null : airport);
        var dep = f.DepartureTime ?? (atDeparture ? serviceTime : null);
        var arr = f.ArrivalTime ?? (atDeparture ? null : serviceTime);
        if (atDeparture ? dep == null : arr == null) throw new AppException($"Enter the {label}'s {(atDeparture ? "departure" : "arrival")} time.");
        if (dep != null && arr != null && arr < dep.Value.AddHours(-14)) throw new AppException($"The {label}: check the departure and arrival times.");
        // Only what we know is sent (Airssist's example has every field; missing ones are left out rather than sent empty).
        var o = new JsonObject { ["flight_number"] = no };
        if (dep != null) o["departure_time"] = AirssistClient.Time(dep.Value);
        if (depAirport != null) o["departure_airport"] = depAirport;
        if ((Clip(f.DepartureTerminal, 10) ?? (atDeparture ? terminal : null)) is { } dt) o["departure_terminal"] = dt;
        if (arr != null) o["arrival_time"] = AirssistClient.Time(arr.Value);
        if (arrAirport != null) o["arrival_airport"] = arrAirport;
        if ((Clip(f.ArrivalTerminal, 10) ?? (atDeparture ? null : terminal)) is { } at) o["arrival_terminal"] = at;
        return o;
    }

    private static JsonNode Id(string id) => long.TryParse(id, NumberStyles.Integer, CultureInfo.InvariantCulture, out var n) ? JsonValue.Create(n) : JsonValue.Create(id);

    public async Task<AirportBookResultDto> BookAsync(int buyerId, AirportBookRequest r)
    {
        var seal = Open(r.OfferId) ?? throw new AppException("Unknown offer. Please search again.");
        if (seal.Final) throw new AppException("Please search again.");
        if (seal.BuyerId != buyerId) throw new AppException("This offer was found by another agency. Please search again.", 403);
        if (DateTimeOffset.UtcNow.ToUnixTimeSeconds() > seal.Expires) throw new AppException("This offer has expired. Please search again.");
        var u = (await UsableAsync(seal.ConnectionId)).FirstOrDefault() ?? throw new AppException("These live airport services are not available right now.");
        var (ok, accepted, own) = await AccessAsync(u, buyerId);
        if (!ok) throw new AppException("These live airport services are not open to your agency.", 403);

        // Lead passenger and flights (Arrival = the arriving flight; Departure = the departing flight; Transit = both: the departing flight
        // INTO the transit airport and the onward "arriving" flight, as in Airssist's own example).
        var lead = r.Lead ?? throw new AppException("Enter the lead passenger.");
        var first = Clip(lead.FirstName, 60) ?? throw new AppException("Enter the lead passenger's first name.");
        var last = Clip(lead.LastName, 60) ?? throw new AppException("Enter the lead passenger's last name.");
        var title = Titles.FirstOrDefault(t => t.Equals(lead.Title?.Trim().TrimEnd('.'), StringComparison.OrdinalIgnoreCase)) ?? "Mr";
        var cls = (lead.TicketClass ?? "E").Trim().ToUpperInvariant() is var c0 && c0 is "E" or "B" or "F" ? c0 : "E";
        var leadJson = new JsonObject
        {
            ["title"] = title, ["first_name"] = first, ["last_name"] = last, ["nationality"] = Clip(lead.Nationality, 60) ?? "",
            ["ticket_class"] = cls, ["sign_text"] = Clip(lead.SignText, 80) ?? $"{title} {first} {last}".ToUpperInvariant(),
        };
        var body = new JsonObject
        {
            ["adult_count"] = seal.Adults, ["child_count"] = seal.Children, ["infant_count"] = seal.Infants, ["luggage_count"] = seal.Luggage,
            ["lead_passenger"] = leadJson, ["payment_way"] = "wallet", // owner: wallet only, never card data / vcard
        };
        if (seal.ServiceType is "Arrival" or "Transit")
            body["arriving_flight"] = FlightJson(r.ArrivingFlight, seal.ServiceType == "Transit" ? "onward flight" : "arriving flight", seal.ServiceType == "Transit", seal.Airport, seal.Terminal, seal.ServiceTime);
        if (seal.ServiceType is "Departure" or "Transit")
            body["departing_flight"] = FlightJson(r.DepartingFlight, seal.ServiceType == "Transit" ? "flight into " + seal.Airport : "departing flight", seal.ServiceType == "Departure", seal.Airport, seal.Terminal, seal.ServiceTime);

        // Live re-check with Airssist just before booking (same package); a small rise within the admin's tolerance is accepted.
        var s = await sapi.SettingsAsync();
        var q = new AirssistQuery(seal.ServiceType, seal.ServiceTime, seal.Airport, seal.Terminal, seal.Adults, seal.Children, seal.Infants, seal.Luggage, u.Inv.Currency);
        var (fresh, error) = await FetchAsync(u, q, false, s.CacheMinutes);
        await RecordAsync(u.C.Id, error);
        await db.SaveChangesAsync();
        if (error != null) throw new AppException($"The price could not be checked with Airssist: {error}");
        var pkg = fresh.FirstOrDefault(p => p.Id == seal.PackageId) ?? throw new AppException("This package is no longer offered for that time. Please search again.");
        if (pkg.Price > seal.PartyNet * (1 + s.PriceRiseTolerancePercent / 100m) + 0.5m)
            throw new AppException($"The price went up from {seal.Currency} {seal.PartyNet:N2} to {pkg.Currency} {pkg.Price:N2} (whole party). Search again to book at the new price.");
        var addonsNet = AddonsNet(seal, pkg.Addons, r.Addons, out var picks, out var addonText);
        var partyNet = pkg.Price + addonsNet;
        var service = new JsonObject { ["package_id"] = Id(pkg.Id), ["addons"] = new JsonArray(picks.Select(p => (JsonNode)new JsonObject { ["addon_id"] = Id(p.Id), ["quantity"] = p.Quantity }).ToArray()) };
        body[seal.ServiceType switch { "Arrival" => "arrival_service", "Departure" => "departure_service", _ => "transit_service" }] = service;
        body["totalPrice"] = partyNet; body["currency"] = pkg.Currency;

        var qty = Math.Max(1, seal.Adults + seal.Children);
        var summary = $"{pkg.Name} · {seal.ServiceType} · {seal.Airport}{(seal.Terminal != null ? $" T{seal.Terminal}" : "")} · {seal.ServiceTime:dd MMM yyyy HH:mm}"
            + $" · {seal.Adults} adult(s){(seal.Children > 0 ? $", {seal.Children} child(ren)" : "")}{(seal.Infants > 0 ? $", {seal.Infants} infant(s)" : "")}{(seal.Luggage > 0 ? $", {seal.Luggage} bag(s)" : "")}"
            + (addonText.Length > 0 ? $" · Add-ons: {addonText}" : "") + $" · Lead: {title} {first} {last}"
            + (body["arriving_flight"]?["flight_number"] is { } af ? $" · Arriving {af}" : "") + (body["departing_flight"]?["flight_number"] is { } df ? $" · Departing {df}" : "")
            + $" · Live Airssist package {pkg.Id}{(u.Mp4 ? " (Marketplace4Travel account)" : "")}";
        var final = seal with { Final = true, PartyNet = partyNet, SaleNet = Margin(u, partyNet), Picks = picks, Offered = pkg.Addons, Summary = summary[..Math.Min(summary.Length, 1900)],
            Expires = DateTimeOffset.UtcNow.AddMinutes(15).ToUnixTimeSeconds() };

        var market0 = await db.Users.Where(x => x.Id == buyerId).Select(x => x.MarketCode).FirstAsync();
        var phone = Phones.RequiredOnBookings ? Phones.Require(r.CustomerPhone, market0) : Clip(r.CustomerPhone, 30);
        var travellers = (r.Travellers ?? []).Where(t => !string.IsNullOrWhiteSpace(t.Name)).ToList();
        if (travellers.Count == 0) travellers = [new TravellerDto($"{title} {first} {last}", null, null, null)];
        // MP4's account: always paid online first (MP4's gateway). An agency's own connection: on credit for its handshake buyers, else a request.
        var payDirect = u.Mp4 || !(r.PayOnCredit && accepted != null);
        var booking = await market.CreateBookingAsync(buyerId, new CreateBookingRequest(u.Inv.Id, qty, seal.ServiceTime.Date, travellers,
            Clip(r.CustomerName, 120) ?? $"{first} {last}", phone, Clip(r.Notes, 1000), null, payDirect, new RateSelection(Seal(final)), null, Clip(r.CustomerEmail, 200)));
        var tracked = await db.Bookings.FirstAsync(b => b.Id == booking.Id);
        tracked.CostAmount = partyNet; // seller only: what Airssist charges the seller's wallet
        body["reseller_booking_id"] = booking.Reference;
        db.AirssistBookings.Add(new AirssistBooking
        {
            BookingId = booking.Id, ConnectionId = u.C.Id, Mp4Account = u.Mp4, RequestJson = body.ToJsonString(), PartyNet = partyNet, Currency = pkg.Currency,
            ServiceType = seal.ServiceType, Airport = seal.Airport, ServiceTime = seal.ServiceTime, PackageName = pkg.Name[..Math.Min(pkg.Name.Length, 150)],
        });
        await db.SaveChangesAsync();

        string? uid = null, sendError = null;
        if (tracked.Status == BookingStatus.Confirmed)
        {
            var sent = await SendAsync(booking.Id);
            sendError = sent.Error;
            uid = (await db.AirssistBookings.AsNoTracking().FirstAsync(x => x.BookingId == booking.Id)).Uid;
        }
        var seller = u.C.Seller.AgencyName;
        var msg = tracked.Status == BookingStatus.Confirmed
            ? uid != null ? $"Confirmed. Airssist booking {uid}." : $"Confirmed with {seller}; it could not be sent to Airssist yet ({sendError}). {seller} has been told."
            : tracked.PayOnline ? "Pay now to confirm. Once paid, it is booked with Airssist at once."
            : tracked.OverCredit ? $"More than your credit with {seller}, so it was sent as a request. Once they accept, you pay it separately."
            : $"Request sent to {seller}. When they confirm, it is booked with Airssist automatically.";
        return new AirportBookResultDto(booking.Id, booking.Reference, tracked.Status.ToString(), tracked.TotalAmount, tracked.Currency, tracked.PayOnline, uid, msg);
    }

    // ---------------- Sending to Airssist ----------------
    private async Task<(string? Url, string Key)> AccessKeyAsync(SupplierConnection c, bool mp4)
    {
        var type = (await sapi.SettingsAsync()).Types.FirstOrDefault(t => t.Code == TypeCode);
        var url = SupplierApiService.Url(type, c);
        var sim = client.IsSimulated(url);
        if (url == null && !sim) throw new AirssistException($"No Airssist {c.Environment.ToLowerInvariant()} address is set.", false);
        var key = mp4 ? Mp4Key(await RowAsync()) : sapi.SecretOf(c);
        if (key == null && !sim) throw new AirssistException(mp4 ? "MP4's Airssist API key is not set." : "The Airssist API key can't be read. Enter it again on Supplier APIs.", false);
        return (url, key ?? "simulated");
    }

    /// <summary>
    /// Sends a booking to Airssist (wallet payment) once: Instant = right after booking, Request = when the seller confirms, MP4 account =
    /// once paid online. Idempotent: a booking with an Airssist uid is never sent again; one being sent is not sent twice.
    /// On success the uid becomes the booking's confirmation no.; on failure the error is kept and the seller (MP4 admins for MP4's account) told.
    /// </summary>
    public async Task<AirssistSendResult> SendAsync(int bookingId)
    {
        var row = await db.AirssistBookings.FirstOrDefaultAsync(x => x.BookingId == bookingId);
        if (row == null) return new AirssistSendResult(true, null, true);
        if (row.Uid != null) return new AirssistSendResult(true, null, true);
        if (row.Status == "Sending" && row.UpdatedAt > DateTime.UtcNow.AddMinutes(-2)) return new AirssistSendResult(false, "It is being sent to Airssist right now. Try again in a minute.", false);
        var b = await db.Bookings.Include(x => x.Inventory).Include(x => x.Seller).Include(x => x.Buyer).FirstAsync(x => x.Id == bookingId);
        if (b.Status is BookingStatus.Cancelled or BookingStatus.Rejected) return new AirssistSendResult(false, "This booking is closed.", true);
        var c = await db.SupplierConnections.AsNoTracking().FirstAsync(x => x.Id == row.ConnectionId);
        row.Status = "Sending"; row.Attempts++; row.UpdatedAt = DateTime.UtcNow;
        await db.SaveChangesAsync();
        try
        {
            var (url, key) = await AccessKeyAsync(c, row.Mp4Account);
            var body = JsonNode.Parse(row.RequestJson) as JsonObject ?? new JsonObject();
            body["reseller_booking_id"] = b.Reference;
            var uid = await client.BookAsync(url, key, body);
            row.Uid = uid; row.Status = "Booked"; row.Error = null; row.SentAt = DateTime.UtcNow; row.UpdatedAt = DateTime.UtcNow;
            if (string.IsNullOrWhiteSpace(b.SupplierReference)) b.SupplierReference = uid;
            b.TicketDetails = string.IsNullOrWhiteSpace(b.TicketDetails) ? $"Airssist booking {uid}" : b.TicketDetails.Contains(uid) ? b.TicketDetails : $"{b.TicketDetails}\nAirssist booking {uid}";
            if (b.Status == BookingStatus.Confirmed)
            {
                b.FulfilledAt ??= DateTime.UtcNow;
                await notify.NotifyAsync(b.BuyerId, "booking.ticket", "Airport service booked", $"{b.Reference}: booked with Airssist ({uid}). The receipt is on the booking.", "/app/trips");
                await market.PropagateTicketAsync(b);
            }
            await db.SaveChangesAsync();
            log.LogInformation("Booking {Ref} sent to Airssist: {Uid}", b.Reference, uid);
            return new AirssistSendResult(true, null, true);
        }
        catch (AppException ex)
        {
            var answered = ex is not AirssistException ae || ae.Answered;
            row.Status = "Failed"; row.Error = ex.Message[..Math.Min(ex.Message.Length, 480)]; row.UpdatedAt = DateTime.UtcNow;
            if (row.Mp4Account)
                await notify.NotifyAdminsAsync("airport.failed", "Airport service not booked with Airssist",
                    $"{b.Reference} ({b.Buyer.AgencyName}, {b.Currency} {b.TotalAmount:N0}) could not be sent to Airssist on MP4's account: {row.Error}", "/admin/supplier-apis?tab=airport");
            else if (b.Status == BookingStatus.Confirmed)
                await notify.NotifyAsync(b.SellerId, "airport.failed", "Not booked with Airssist yet",
                    $"{b.Reference} ({b.Buyer.AgencyName}) is confirmed but Airssist did not take it: {row.Error} Open the sale and press \"Send to Airssist again\", or cancel it.", "/app/sales", whatsapp: true);
            await db.SaveChangesAsync();
            return new AirssistSendResult(false, row.Error, answered);
        }
    }

    /// <summary>Before a seller confirms a request: send it to Airssist first; when Airssist refuses, the booking stays pending (the seller sees why).</summary>
    public async Task BeforeConfirmAsync(int bookingId)
    {
        var row = await db.AirssistBookings.AsNoTracking().FirstOrDefaultAsync(x => x.BookingId == bookingId);
        if (row == null || row.Uid != null) return;
        var res = await SendAsync(bookingId);
        if (!res.Ok) throw new AppException($"Airssist did not accept this booking: {res.Error} Check it with the buyer and try again, or reject the request.");
    }

    /// <summary>
    /// MP4's account, paid online: sent to Airssist at once. When Airssist refuses it, the booking is cancelled and the money is a refund due
    /// (no automatic gateway refund exists: MP4 Finance refunds it and marks it refunded). When Airssist gives no answer, it stays for an
    /// admin to check in Airssist and send again, or cancel and refund.
    /// </summary>
    public async Task AfterPaidAsync(int bookingId)
    {
        var row = await db.AirssistBookings.FirstOrDefaultAsync(x => x.BookingId == bookingId);
        if (row == null || row.Uid != null) return;
        var res = await SendAsync(bookingId);
        if (res.Ok || !row.Mp4Account || !res.Answered) return;
        await CancelForRefundAsync(bookingId, $"Airssist could not book it: {res.Error}");
    }

    private async Task CancelForRefundAsync(int bookingId, string reason)
    {
        var row = await db.AirssistBookings.FirstAsync(x => x.BookingId == bookingId);
        var b = await db.Bookings.Include(x => x.Inventory).Include(x => x.Buyer).Include(x => x.Seller).FirstAsync(x => x.Id == bookingId);
        var paid = b.PaymentStatus == BookingPaymentStatus.Paid || b.PaidAmount > 0;
        if (b.Status is not (BookingStatus.Cancelled or BookingStatus.Rejected))
        {
            b.Status = BookingStatus.Cancelled; b.CancelledAt = DateTime.UtcNow; b.CancelReason = reason[..Math.Min(reason.Length, 480)];
            await market.ReleaseAsync(b, $"Booking {b.Reference}: airport service not booked");
        }
        row.Status = paid ? "RefundDue" : "Cancelled"; row.UpdatedAt = DateTime.UtcNow;
        if (paid)
        {
            await notify.NotifyAsync(b.BuyerId, "booking.refund", "Airport service not booked: refund due",
                $"{b.Reference}: Airssist could not book this airport service, so it was cancelled. Marketplace4Travel will refund {b.Currency} {b.PaidAmount:N2} to you.", "/app/cancellations");
            await notify.NotifyAdminsAsync("refund.due", "Refund due: airport service not booked",
                $"{b.Reference}: {b.Buyer.AgencyName} paid {b.Currency} {b.PaidAmount:N2} online but Airssist could not book it ({reason}). Refund the buyer, then mark it refunded.", "/admin/supplier-apis?tab=airport");
        }
        else
            await notify.NotifyAsync(b.BuyerId, "booking.cancelled", "Airport service not booked", $"{b.Reference}: {reason}", "/app/cancellations");
        await db.SaveChangesAsync();
    }

    // ---------------- Booking page: status, resend, receipt ----------------
    private async Task<(AirssistBooking Row, Booking B)> ForUserAsync(int bookingId, int userId, bool admin)
    {
        var row = await db.AirssistBookings.FirstOrDefaultAsync(x => x.BookingId == bookingId) ?? throw new AppException("Not found", 404);
        var b = await db.Bookings.FirstOrDefaultAsync(x => x.Id == bookingId && (admin || x.BuyerId == userId || x.SellerId == userId)) ?? throw new AppException("Not found", 404);
        return (row, b);
    }

    public async Task<AirssistStatusDto> StatusAsync(int bookingId, int userId, bool admin)
    {
        var (row, b) = await ForUserAsync(bookingId, userId, admin);
        var seller = admin || b.SellerId == userId;
        return new AirssistStatusDto(row.Mp4Account, row.Status, row.Uid, seller ? row.Error : row.Error == null ? null : "Not booked with Airssist yet.", row.Attempts, row.SentAt,
            seller && !row.Mp4Account && row.Uid == null && b.Status == BookingStatus.Confirmed,
            row.Uid != null && (seller || row.Mp4Account), row.PackageName, row.ServiceType, row.Airport, row.ServiceTime, row.RefundedAt, row.RefundReference);
    }

    /// <summary>Seller: send a confirmed booking on their own Airssist connection again (MP4's account: admin only).</summary>
    public async Task<AirssistStatusDto> ResendAsync(int bookingId, int userId, bool admin)
    {
        var (row, b) = await ForUserAsync(bookingId, userId, admin);
        if (!admin && (b.SellerId != userId || row.Mp4Account)) throw new AppException("Only the seller can send it again.", 403);
        if (row.Uid != null) throw new AppException($"Already booked with Airssist ({row.Uid}).");
        if (b.Status != BookingStatus.Confirmed) throw new AppException(b.Status == BookingStatus.Pending ? "Confirm the request: it is sent to Airssist when you confirm." : "This booking is closed.");
        var res = await SendAsync(bookingId);
        if (!res.Ok) throw new AppException($"Airssist did not accept it: {res.Error}");
        return await StatusAsync(bookingId, userId, admin);
    }

    /// <summary>
    /// The Airssist receipt PDF. The seller and MP4 admins always; the buyer only on MP4's account (on an agency's own account the corporate
    /// receipt shows the seller's own Airssist cost, so the seller passes it on).
    /// </summary>
    public async Task<(byte[] Pdf, string Name)> ReceiptAsync(int bookingId, int userId, bool admin)
    {
        var (row, b) = await ForUserAsync(bookingId, userId, admin);
        if (!admin && b.SellerId != userId && !row.Mp4Account) throw new AppException("Ask the seller for the Airssist receipt.", 403);
        if (row.Uid == null) throw new AppException("Not booked with Airssist yet.");
        var c = await db.SupplierConnections.AsNoTracking().FirstAsync(x => x.Id == row.ConnectionId);
        var (url, key) = await AccessKeyAsync(c, row.Mp4Account);
        return (await client.ReceiptAsync(url, key, row.Uid), $"{b.Reference}-airssist-{row.Uid}.pdf");
    }

    // ---------------- Admin: every Airssist booking, refunds ----------------
    public async Task<List<AirportAdminBookingDto>> AdminBookingsAsync()
    {
        var rows = await db.AirssistBookings.AsNoTracking().OrderByDescending(x => x.Id).Take(300).ToListAsync();
        var ids = rows.Select(x => x.BookingId).ToList();
        var bs = await db.Bookings.AsNoTracking().Include(b => b.Buyer).Include(b => b.Seller).Where(b => ids.Contains(b.Id)).ToDictionaryAsync(b => b.Id);
        return rows.Where(x => bs.ContainsKey(x.BookingId)).Select(x =>
        {
            var b = bs[x.BookingId];
            return new AirportAdminBookingDto(x.Id, b.Id, b.Reference, b.Status.ToString(), x.Mp4Account, x.Status, x.Uid, x.Error, x.Attempts, b.Buyer.AgencyName, b.Seller.AgencyName,
                b.TotalAmount, b.Currency, x.PartyNet, x.Currency, x.PackageName, x.ServiceType, x.Airport, x.ServiceTime, x.CreatedAt, x.SentAt, x.RefundedAt, x.RefundReference,
                b.PaidVia == PaymentMode.Online && b.PaidAmount > 0);
        }).ToList();
    }

    public async Task AdminCancelAsync(int bookingId, AirportRefundRequest r)
    {
        var row = await db.AirssistBookings.FirstOrDefaultAsync(x => x.BookingId == bookingId) ?? throw new AppException("Not found", 404);
        if (!row.Mp4Account) throw new AppException("Bookings on an agency's own Airssist account are the agency's to cancel.", 403);
        if (row.Uid != null) throw new AppException($"It is booked with Airssist ({row.Uid}): cancel it in Airssist first.");
        if (string.IsNullOrWhiteSpace(r.Note)) throw new AppException("Give a reason: the agency sees it.");
        await CancelForRefundAsync(bookingId, r.Note.Trim());
    }

    public async Task AdminRefundedAsync(int bookingId, AirportRefundRequest r)
    {
        var row = await db.AirssistBookings.FirstOrDefaultAsync(x => x.BookingId == bookingId) ?? throw new AppException("Not found", 404);
        if (row.Status != "RefundDue") throw new AppException("No refund is due on this booking.");
        var reference = Clip(r.Reference, 100) ?? throw new AppException("Enter the refund reference (gateway refund ID or bank UTR).");
        var b = await db.Bookings.FirstAsync(x => x.Id == bookingId);
        row.Status = "Refunded"; row.RefundedAt = DateTime.UtcNow; row.RefundReference = reference; row.UpdatedAt = DateTime.UtcNow;
        b.RefundedAt = DateTime.UtcNow; b.RefundReference = reference;
        await notify.NotifyAsync(b.BuyerId, "booking.refund", "Refund sent", $"{b.Reference}: Marketplace4Travel refunded {b.Currency} {b.PaidAmount:N2} (ref {reference}).", "/app/cancellations");
        await db.SaveChangesAsync();
    }
}

[ApiController]
[Authorize]
[Route("api/airport")]
public class AirportController(AirportService svc) : ControllerBase
{
    private bool Admin => User.IsInRole(nameof(UserRole.Admin));

    [HttpPost("search")]
    public async Task<AirportSearchResultDto> Search(AirportSearchRequest r, [FromServices] LookToBook l2b, [FromServices] TrustService trust)
    {
        Response.LookWarning(await l2b.AgentAsync(User.UserId(), User.IsSwitched()));
        var res = await svc.SearchAsync(User.UserId(), Request.Headers["X-M4T-Own"] == "1", r);
        return res.Listings == null ? res : res with { Listings = await trust.WithTrustAsync(res.Listings) };
    }

    [HttpPost("quote")] public Task<AirportQuoteDto> Quote(AirportQuoteRequest r) => svc.QuoteAsync(User.UserId(), r);
    [HttpPost("book")] public Task<AirportBookResultDto> Book(AirportBookRequest r) => svc.BookAsync(User.UserId(), r);
    [HttpGet("bookings/{id:int}")] public Task<AirssistStatusDto> Status(int id) => svc.StatusAsync(id, User.UserId(), Admin);
    [HttpPost("bookings/{id:int}/send")] public Task<AirssistStatusDto> Send(int id) => svc.ResendAsync(id, User.UserId(), false);

    [HttpGet("bookings/{id:int}/receipt")]
    public async Task<IActionResult> Receipt(int id)
    {
        var (pdf, name) = await svc.ReceiptAsync(id, User.UserId(), Admin);
        return File(pdf, "application/pdf", name);
    }
}

[ApiController]
[Route("api/admin/airport")]
[Authorize(Roles = nameof(UserRole.Admin))]
public class AdminAirportController(AirportService svc, AppDbContext db) : ControllerBase
{
    [HttpGet("mp4")] public Task<AirportMp4Dto> Mp4() => svc.Mp4Async();

    /// <summary>MP4's Airssist account: Super admin only (it spends MP4's Airssist wallet).</summary>
    [HttpPut("mp4")]
    public async Task<AirportMp4Dto> SaveMp4(AirportMp4Request r) { await SuperAdminOnly.CheckAsync(db, User); return await svc.SaveMp4Async(r); }

    [HttpPost("mp4/test")]
    public async Task<SupplierTestDto> Test(AirportTestRequest r) { await SuperAdminOnly.CheckAsync(db, User); return await svc.TestMp4Async(r); }

    [HttpGet("bookings")] public Task<List<AirportAdminBookingDto>> Bookings() => svc.AdminBookingsAsync();
    [HttpPost("bookings/{id:int}/send")] public Task<AirssistStatusDto> Send(int id) => svc.ResendAsync(id, User.UserId(), true);
    [HttpPost("bookings/{id:int}/cancel")]
    public async Task<IActionResult> Cancel(int id, AirportRefundRequest r) { await svc.AdminCancelAsync(id, r); return Ok(new { message = "Cancelled. The refund is now due." }); }
    [HttpPost("bookings/{id:int}/refunded")]
    public async Task<IActionResult> Refunded(int id, AirportRefundRequest r) { await svc.AdminRefundedAsync(id, r); return Ok(new { message = "Marked refunded." }); }
}
