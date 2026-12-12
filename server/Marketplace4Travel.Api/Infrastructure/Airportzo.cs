using System.Collections.Concurrent;
using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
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
/// Airportzo (owner, 27 Nov 2026: "it's another airport services"; "Don't book the ticket"): a second live supplier inside the Airport services
/// product, next to Airssist and the agencies' own listings. Same owner choices as Airssist: (a) MP4's own Airportzo account, resold to every agency
/// at Airportzo's price + MP4's margin, paid online first through MP4's gateway (run by the same platform agency as MP4's Airssist account), and
/// (b) agencies' own Airportzo logins on Supplier APIs (type AIRPORTZO; Instant / Request; handshake / open at the seller's markups).
/// Airportzo prices a whole flight journey (get-business → journey token → pull-services for one station), so its packages need the flight
/// number and the airport at the other end. Sending: Instant = at once, Request = when the seller confirms, MP4 account = once paid; once only;
/// the Airportzo booking_number = the booking's confirmation no. Unlike Airssist, Airportzo can cancel (cancel-booking.php) and report status
/// (get-detail.php). Its create call needs e_ticket = a link to the traveller's flight e-ticket: the buyer uploads it, and Airportzo gets an
/// unguessable, expiring link (GET /api/airport/eticket/{token}) that serves only that file.
/// </summary>
public class AirportzoBooking
{
    public int Id { get; set; }
    public int BookingId { get; set; }
    public int ConnectionId { get; set; }
    public bool Mp4Account { get; set; }
    /// <summary>Airportzo's booking_number (also the booking's confirmation no.). Set once: never sent twice.</summary>
    public string? BookingNumber { get; set; }
    /// <summary>Waiting, Sending, Booked, Failed, RefundDue, Refunded, Cancelled.</summary>
    public string Status { get; set; } = "Waiting";
    public string? Error { get; set; }
    public int Attempts { get; set; }
    /// <summary>What is sent (journey legs, passengers, station, service token, counts); no passwords, no e-ticket link.</summary>
    public string RequestJson { get; set; } = "{}";
    /// <summary>Airportzo's total for the party (incl. GST), in Currency: the amount sent as paid_amount.</summary>
    public decimal PartyNet { get; set; }
    public string Currency { get; set; } = "INR";
    public string ServiceType { get; set; } = "";
    public string Airport { get; set; } = "";
    public string? Terminal { get; set; }
    public DateTime ServiceTime { get; set; }
    public string PackageName { get; set; } = "";
    public string ServiceToken { get; set; } = "";
    /// <summary>The flight e-ticket, private (private-files/airportzo/...).</summary>
    public string? ETicketPath { get; set; }
    public string? ETicketName { get; set; }
    /// <summary>SHA-256 of the current link token (the token itself is never stored).</summary>
    public string? ETicketHash { get; set; }
    public DateTime? ETicketExpiresAt { get; set; }
    public int ETicketFetches { get; set; }
    /// <summary>Cancellation policy (JSON list of { hoursBefore, feePercent }), from the package or get-detail.</summary>
    public string? PolicyJson { get; set; }
    public string? RemoteStatus { get; set; }
    public decimal? CancellationFee { get; set; }
    public decimal? RefundedAmount { get; set; }
    public DateTime? RemoteCancelledAt { get; set; }
    public DateTime? LastCheckedAt { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
    public DateTime? SentAt { get; set; }
    public DateTime? RefundedAt { get; set; }
    public string? RefundReference { get; set; }
}

public record AzLeg(string FlightNumber, string From, string FromTerminal, DateTime Depart, string To, string ToTerminal, DateTime Arrive);
public record AzLegDto(string? FlightNumber, string? From, string? FromTerminal, DateTime? Depart, string? To, string? ToTerminal, DateTime? Arrive);
public record AzStation(string AirportCode, string Category, string Terminal, string TypeName, List<string> Tokens);
public record AzPolicy(int HoursBefore, decimal FeePercent);
public record AzPackage(string ServiceToken, string Name, string PackageType, List<string> Includes, decimal Adult, decimal Child, string Currency, string? Provider, List<AzPolicy> Policy);
public record AzOrder(string? OrderId, string? Status, decimal? CancellationFee, decimal? RefundedAmount, List<AzPolicy> Policy);
public record AzDetail(string? Status, List<AzOrder> Orders, decimal? CancelFee);
public record AzAccount(string? Url, string User, string Pass, bool Simulated);

public class AirportzoException(string message, bool answered) : AppException(message)
{
    /// <summary>True when Airportzo itself answered with a refusal; false = no / unreadable answer (it may have been booked).</summary>
    public bool Answered { get; } = answered;
}

/// <summary>
/// Reads Airportzo answers, in one place. Confirmed with the real test login (27 Nov 2026): get-business → { journey_token, data: [{ airport_code,
/// category_name, terminal_name, type_name, service_collection: [{ token, name }] }] }; pull-services → { journey_token, currency, station_data: [{
/// airport_code, category_name, terminal_name, type_name, service_collection: [{ service_token, package_type, business_names[], service_features[],
/// price_adult, price_children (incl. GST; numbers in INR, TEXT in USD), adult_amount, adult_gst_amount, ... }] }]. The real pull answer has NO
/// service_name / provider / cancellation policy (their Postman docs show them): read when present. create / get-detail / cancel answers are
/// from their docs only (never called against the real server): { status_code, message, data: { booking_number, ... } }.
/// </summary>
public static class AirportzoParse
{
    private static readonly CultureInfo Inv = CultureInfo.InvariantCulture;

    /// <summary>A refusal: status_code other than 200 (number or text), with Airportzo's message.</summary>
    public static string? Error(JsonElement r)
    {
        if (r.ValueKind != JsonValueKind.Object || !r.TryGetProperty("status_code", out var sc)) return null;
        var code = sc.ValueKind == JsonValueKind.Number ? sc.GetRawText() : sc.ValueKind == JsonValueKind.String ? sc.GetString() : null;
        if (code is null or "200") return null;
        var m = (Str(r, "message") ?? Str(r, "msg") ?? $"Airportzo answered {code}.").Trim();
        return m.Length > 300 ? m[..300] : m;
    }

    public static string? JourneyToken(JsonElement r) => Str(r, "journey_token") ?? Str(Child(r, "data"), "journey_token");

    public static List<AzStation> Stations(JsonElement r)
    {
        var list = new List<AzStation>();
        foreach (var st in Arr(r, "data", "station_data"))
        {
            var code = Str(st, "airport_code"); var cat = Str(st, "category_name");
            if (code == null || cat == null) continue;
            var tokens = Arr(st, "service_collection").Select(x => Str(x, "token") ?? Str(x, "unique_business_token")).Where(x => x != null).Select(x => x!).Distinct().ToList();
            list.Add(new AzStation(code.ToUpperInvariant(), cat, Str(st, "terminal_name") ?? "T1", Str(st, "type_name") ?? "", tokens));
        }
        return list;
    }

    /// <summary>The packages at one station. Name: service_name when Airportzo sends one, else "Arrival · Bundle: Meet and Greet, Porter".</summary>
    public static List<AzPackage> Packages(JsonElement r, string airport, string category, string currency)
    {
        var list = new List<AzPackage>();
        var cur = (Str(r, "currency") ?? currency).ToUpperInvariant();
        foreach (var st in Arr(r, "station_data", "data"))
        {
            if (!string.Equals(Str(st, "airport_code"), airport, StringComparison.OrdinalIgnoreCase) || !string.Equals(Str(st, "category_name"), category, StringComparison.OrdinalIgnoreCase)) continue;
            foreach (var p in Arr(st, "service_collection"))
            {
                var token = Str(p, "service_token");
                var adult = Num(p, "price_adult") ?? Sum(Num(p, "adult_amount"), Num(p, "adult_gst_amount"));
                if (token == null || adult is not > 0) continue;
                var child = Num(p, "price_children") ?? Sum(Num(p, "children_amount"), Num(p, "children_gst_amount")) ?? adult;
                var type = Str(p, "package_type") ?? "";
                var names = Texts(p, "business_names");
                var name = Str(p, "service_name") ?? $"{category} · {(type.Length > 0 ? type + ": " : "")}{(names.Count > 0 ? string.Join(", ", names) : "Airport service")}";
                list.Add(new AzPackage(token, name.Trim(), type, Texts(p, "service_features"), Math.Round(adult.Value, 2), Math.Round(child!.Value, 2),
                    (Str(p, "currency") ?? cur).ToUpperInvariant(), Str(p, "service_provider_name") ?? Str(p, "provider_name"), Policy(p)));
            }
        }
        return list.DistinctBy(p => p.ServiceToken).ToList();
    }

    public static List<AzPolicy> Policy(JsonElement p)
    {
        var list = new List<AzPolicy>();
        foreach (var x in Arr(p, "cancellation_policy_detail", "cancellation_policy"))
        {
            var h = Num(x, "hours_before_cancelling") ?? Num(x, "hours_before") ?? Num(x, "hours");
            var f = Num(x, "cancellation_fee_percentage") ?? Num(x, "fee_percentage") ?? Num(x, "percentage");
            if (h != null && f != null) list.Add(new AzPolicy((int)h.Value, Math.Clamp(f.Value, 0, 100)));
        }
        return list.DistinctBy(x => x.HoursBefore).OrderByDescending(x => x.HoursBefore).ToList();
    }

    public static string? BookingNumber(JsonElement r)
    {
        foreach (var o in new[] { Child(r, "data"), r })
            foreach (var k in new[] { "booking_number", "bookingNumber", "booking_no" })
                if (Str(o, k) is { Length: > 0 } v) return v.Length > 100 ? v[..100] : v;
        return null;
    }

    public static AzDetail Detail(JsonElement r)
    {
        var d = Child(r, "data").ValueKind == JsonValueKind.Object ? Child(r, "data") : r;
        var orders = new List<AzOrder>();
        foreach (var st in Arr(d, "station_array"))
            foreach (var o in Arr(st, "service_array"))
                orders.Add(new AzOrder(Str(o, "order_id"), Str(o, "status"), Num(o, "cancellation_fee"), Num(o, "refunded_amount"), Policy(o)));
        return new AzDetail(Str(d, "status") ?? Str(d, "booking_status"), orders, Num(d, "airportzo_cancel_fee"));
    }

    public static string PolicyText(AzPolicy p) => p.FeePercent == 0 ? $"{p.HoursBefore} h or more before the service: free cancellation" : $"{p.HoursBefore} h or more before the service: {p.FeePercent:0.##}% fee";
    public static List<string> PolicyTexts(List<AzPolicy>? list)
    {
        if (list is not { Count: > 0 }) return [];
        var sorted = list.OrderByDescending(x => x.HoursBefore).ToList();
        var t = new List<string>();
        for (var i = 0; i < sorted.Count; i++)
            t.Add(sorted[i].HoursBefore > 0 || i == 0 ? PolicyText(sorted[i])
                : $"Less than {sorted[i - 1].HoursBefore} h before: {(sorted[i].FeePercent >= 100 ? "no refund" : $"{sorted[i].FeePercent:0.##}% fee")}");
        return t;
    }

    private static decimal? Sum(decimal? a, decimal? b) => a == null ? null : a + (b ?? 0);
    private static JsonElement Child(JsonElement r, string k) => r.ValueKind == JsonValueKind.Object && r.TryGetProperty(k, out var d) ? d : default;
    private static IEnumerable<JsonElement> Arr(JsonElement e, params string[] keys)
    {
        foreach (var k in keys) if (Child(e, k) is { ValueKind: JsonValueKind.Array } a) return a.EnumerateArray().Where(x => x.ValueKind == JsonValueKind.Object).ToList();
        return [];
    }
    private static List<string> Texts(JsonElement p, string key) =>
        Child(p, key) is { ValueKind: JsonValueKind.Array } a
            ? a.EnumerateArray().Select(x => x.ValueKind == JsonValueKind.String ? x.GetString() : Str(x, "name")).Where(x => !string.IsNullOrWhiteSpace(x)).Select(x => x!.Trim()).Take(20).ToList()
            : [];
    internal static string? Str(JsonElement e, string p) => e.ValueKind == JsonValueKind.Object && e.TryGetProperty(p, out var v) ? v.ValueKind switch
    {
        JsonValueKind.String => string.IsNullOrWhiteSpace(v.GetString()) ? null : v.GetString()!.Trim(), JsonValueKind.Number => v.GetRawText(), _ => null,
    } : null;
    internal static decimal? Num(JsonElement e, string p) =>
        e.ValueKind == JsonValueKind.Object && e.TryGetProperty(p, out var v) ? v.ValueKind switch
        {
            JsonValueKind.Number => v.TryGetDecimal(out var d) ? d : null,
            JsonValueKind.String => decimal.TryParse(v.GetString()?.Replace(",", ""), NumberStyles.Number, Inv, out var d) ? d : null,
            _ => null,
        } : null;
}

/// <summary>
/// The Airportzo API (base "{extServiceUrl}", e.g. https://airportzo.net.in/ext-services): HTTP Basic username:password on every call, JSON,
/// User-Agent "Marketplace4Travel/1.0" (Cloudflare in front refuses default client agents with 403 "error code: 1010"). With Airportzo:Simulated=true,
/// or on a development server without an address or a login, the built-in simulated Airportzo answers instead (no network).
/// </summary>
public class AirportzoClient(IHttpClientFactory http, IConfiguration config, IWebHostEnvironment env, ILogger<AirportzoClient> log)
{
    public static bool Simulated(IConfiguration config, IHostEnvironment env, string? url, bool hasLogin) =>
        config.GetValue<bool>("Airportzo:Simulated") || (env.IsDevelopment() && (string.IsNullOrWhiteSpace(url) || !hasLogin));
    public bool IsSimulated(string? url, bool hasLogin) => Simulated(config, env, url, hasLogin);
    private static readonly CultureInfo Inv = CultureInfo.InvariantCulture;
    public static string Time(DateTime t) => t.ToString("yyyy-MM-dd HH:mm:ss", Inv);

    public static JsonObject JourneyBody(List<AzLeg> legs) => new()
    {
        ["journey_array"] = new JsonArray(legs.Select(l => (JsonNode)new JsonObject
        {
            ["departure_airport"] = l.From, ["departure_terminal"] = l.FromTerminal, ["departure_datetime"] = Time(l.Depart),
            ["arrival_airport"] = l.To, ["arrival_terminal"] = l.ToTerminal, ["arrival_datetime"] = Time(l.Arrive), ["flight_number"] = l.FlightNumber,
        }).ToArray()),
    };

    public static JsonObject ServicesBody(string journeyToken, DateTime date, string currency, AzStation st) => new()
    {
        ["journey_token"] = journeyToken, ["journey_date"] = Time(date.Date), ["currency"] = currency,
        ["service_collection"] = new JsonArray(new JsonObject { ["airport_code"] = st.AirportCode, ["category_name"] = st.Category, ["services"] = new JsonArray(st.Tokens.Select(t => (JsonNode)JsonValue.Create(t)!).ToArray()) }),
    };

    public Task<JsonElement> BusinessAsync(AzAccount a, List<AzLeg> legs) =>
        a.Simulated ? Sim(() => AirportzoSim.Business(legs)) : CallAsync(a, HttpMethod.Post, "/services/get-business.php", JourneyBody(legs).ToJsonString(), "get-business");

    public Task<JsonElement> ServicesAsync(AzAccount a, string journeyToken, DateTime date, string currency, AzStation st) =>
        a.Simulated ? Sim(() => AirportzoSim.Services(journeyToken, currency, st)) : CallAsync(a, HttpMethod.Post, "/services/pull-services.php", ServicesBody(journeyToken, date, currency, st).ToJsonString(), "pull-services");

    /// <summary>users-booking/create.php. NEVER run against Airportzo's real server from tests (owner: "Don't book the ticket").</summary>
    public Task<JsonElement> CreateAsync(AzAccount a, JsonObject body) =>
        a.Simulated ? Sim(() => AirportzoSim.Create(body)) : CallAsync(a, HttpMethod.Post, "/users-booking/create.php", body.ToJsonString(), "create");

    public Task<JsonElement> DetailAsync(AzAccount a, string bookingNumber) =>
        a.Simulated ? Sim(() => AirportzoSim.Detail(bookingNumber)) : CallAsync(a, HttpMethod.Post, "/users-booking/get-detail.php?booking_number=" + Uri.EscapeDataString(bookingNumber), "{}", "get-detail");

    public Task<JsonElement> CancelAsync(AzAccount a, string bookingNumber) =>
        a.Simulated ? Sim(() => AirportzoSim.Cancel(bookingNumber)) : CallAsync(a, HttpMethod.Put, "/users-booking/cancel-booking.php", new JsonObject { ["booking_number"] = bookingNumber }.ToJsonString(), "cancel-booking");

    /// <summary>The simulated answers go through the same refusal check as real ones.</summary>
    private static Task<JsonElement> Sim(Func<JsonElement> answer)
    {
        var r = answer();
        if (AirportzoParse.Error(r) is { } err) throw new AirportzoException($"Airportzo: {err}", true);
        return Task.FromResult(r);
    }

    private async Task<JsonElement> CallAsync(AzAccount a, HttpMethod method, string path, string json, string what)
    {
        if (string.IsNullOrWhiteSpace(a.Url)) throw new AirportzoException("No Airportzo address is set.", false);
        using var req = new HttpRequestMessage(method, a.Url.Trim().TrimEnd('/') + path) { Content = new StringContent(json, Encoding.UTF8, "application/json") };
        req.Headers.Authorization = new AuthenticationHeaderValue("Basic", Convert.ToBase64String(Encoding.UTF8.GetBytes($"{a.User}:{a.Pass}")));
        req.Headers.UserAgent.ParseAdd("Marketplace4Travel/1.0");
        req.Headers.Accept.ParseAdd("application/json");
        HttpResponseMessage resp;
        try { resp = await http.CreateClient("airportzo").SendAsync(req); }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException)
        {
            log.LogWarning("Airportzo {What} failed: {Error}", what, ex.Message);
            throw new AirportzoException("Airportzo did not answer. Try again in a minute.", false);
        }
        using (resp)
        {
            var text = await resp.Content.ReadAsStringAsync();
            var code = (int)resp.StatusCode;
            if (resp.StatusCode == HttpStatusCode.Unauthorized) throw new AirportzoException("Airportzo refused the username / password (401).", true);
            if (resp.StatusCode == HttpStatusCode.Forbidden) throw new AirportzoException("Airportzo refused the request (403). Ask Airportzo to whitelist this server's IP address.", true);
            if (resp.StatusCode == HttpStatusCode.NoContent) return JsonDocument.Parse("{}").RootElement.Clone(); // nothing for that journey
            JsonElement root;
            try { root = JsonDocument.Parse(string.IsNullOrWhiteSpace(text) ? "{}" : text).RootElement.Clone(); }
            catch (JsonException)
            {
                if (code is >= 200 and < 300) throw new AirportzoException("Airportzo sent an answer that isn't JSON.", false);
                throw new AirportzoException(code is 400 or 417 or 428 ? $"Airportzo refused the request ({code}). Check the airports, terminals (e.g. T1), flight number and times." : $"Airportzo answered {code}.", code is >= 400 and < 500);
            }
            if (AirportzoParse.Error(root) is { } err) throw new AirportzoException($"Airportzo: {err}", true);
            if (code is < 200 or >= 300) throw new AirportzoException($"Airportzo answered {code}.", code is >= 400 and < 500);
            return root;
        }
    }
}

/// <summary>
/// The simulated Airportzo (test servers and tests), answering in the REAL shapes (modelled on a real pull-services answer): four packages per
/// station (two bundles, porter, lounge), prices incl. GST (INR numbers, other currencies as text like the real one), a cancellation policy,
/// booking numbers SIMAZ…, a primary passenger named "… REFUSE" refused with "Order creation error !", paid_amount checked like the real one.
/// </summary>
public static class AirportzoSim
{
    private static readonly ConcurrentDictionary<string, List<AzLeg>> Journeys = new();
    private static readonly ConcurrentDictionary<string, (decimal Adult, decimal Child, string Currency)> Prices = new();
    private static readonly ConcurrentDictionary<string, JsonObject> Bookings = new();
    private static readonly Dictionary<string, decimal> PerInr = new() { ["INR"] = 1, ["USD"] = 1 / 84m, ["AED"] = 1 / 22.9m, ["EUR"] = 1 / 91m, ["GBP"] = 1 / 106m };
    public static readonly string[] Tokens = ["9876543210", "6767676767", "R5UQAGOZ39", "6767676761"];
    private static readonly AzPolicy[] Policy = [new(48, 0), new(24, 50), new(0, 100)];

    private static JsonElement J(JsonNode n) => JsonDocument.Parse(n.ToJsonString()).RootElement.Clone();
    private static JsonElement Fail(string message) => J(new JsonObject { ["status_code"] = 400, ["message"] = message });

    private static string TypeName(string a, string b)
    {
        bool India(string c) => FlightMaster.Airport(c)?.Country is "India";
        return India(a) && India(b) ? "Domestic" : "International";
    }

    public static JsonElement Business(List<AzLeg> legs)
    {
        if (legs.Count == 0 || legs.Any(l => l.From.Length != 3 || l.To.Length != 3 || string.IsNullOrWhiteSpace(l.FlightNumber) || !l.FromTerminal.StartsWith('T') || !l.ToTerminal.StartsWith('T')))
            return Fail("Invalid journey !");
        var token = Convert.ToHexString(Guid.NewGuid().ToByteArray())[..10].ToLowerInvariant();
        Journeys[token] = legs;
        var stations = new JsonArray();
        JsonObject St(string code, string cat, string term, string type) => new()
        {
            ["airport_code"] = code, ["airport_name"] = (FlightMaster.Airport(code)?.Name ?? code) + " Airport", ["category_name"] = cat, ["country_code"] = "IN",
            ["terminal_name"] = term, ["type_name"] = type, ["gmt"] = "+05:30",
            ["service_collection"] = new JsonArray(new JsonObject { ["token"] = Tokens[0], ["name"] = "Meet and Greet" }, new JsonObject { ["token"] = Tokens[1], ["name"] = "Porter" },
                new JsonObject { ["token"] = Tokens[3], ["name"] = "Lounge" }),
        };
        stations.Add(St(legs[0].From, "Departure", legs[0].FromTerminal, TypeName(legs[0].From, legs[0].To)));
        if (legs.Count > 1) stations.Add(St(legs[0].To, "Transit", legs[0].ToTerminal, $"{TypeName(legs[0].From, legs[0].To)}-{TypeName(legs[1].From, legs[1].To)}"));
        var last = legs[^1];
        stations.Add(St(last.To, "Arrival", last.ToTerminal, TypeName(last.From, last.To)));
        return J(new JsonObject { ["journey_token"] = token, ["data"] = stations });
    }

    private static string TokenFor(string s)
    {
        const string chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
        var h = Hash(s); var sb = new StringBuilder();
        for (var i = 0; i < 10; i++) { sb.Append(chars[(int)(h % 36)]); h = unchecked(h * 31 + 7 + i) & 0x7fffffffffffL; }
        return sb.ToString();
    }

    public static JsonElement Services(string journeyToken, string currency, AzStation st)
    {
        if (!Journeys.ContainsKey(journeyToken)) return Fail("Invalid journey token !");
        var fx = PerInr.GetValueOrDefault(currency.ToUpperInvariant(), 1);
        var seed = (decimal)(Hash(st.AirportCode + st.Category + st.Terminal) % 300);
        var transit = st.Category == "Transit" ? 1.2m : 1m;
        (string Type, string[] Names, decimal Adult, decimal Child, string[] Features)[] kinds =
        [
            ("Bundle", ["Porter", "Meet and Greet", "Buggy Transfer"], 2600, 1820, ["Assistance from the gate", "Porter assistance (max. 3 bags per person)", "Buggy transfer (subject to availability)"]),
            ("Bundle", ["Lounge", "Porter", "Meet and Greet", "Buggy Transfer"], 4500, 3150, ["Lounge access", "Porter assistance", "Assistance up to the car park"]),
            ("Individual", ["Porter"], 850, 850, ["Baggage assistance (max. 3 bags per person)"]),
            ("Individual", ["Lounge"], 2213, 2213, []),
        ];
        var items = new JsonArray();
        foreach (var k in kinds)
        {
            var token = TokenFor($"{st.AirportCode}|{st.Category}|{st.Terminal}|{string.Join("+", k.Names)}");
            var adult = Math.Round((k.Adult + seed) * transit * fx, fx == 1 ? 0 : 2);
            var child = Math.Round((k.Child + seed) * transit * fx, fx == 1 ? 0 : 2);
            Prices[token] = (adult, child, currency);
            JsonNode P(decimal v) => fx == 1 ? JsonValue.Create((int)v) : JsonValue.Create(v.ToString("0.00", CultureInfo.InvariantCulture));
            items.Add(new JsonObject
            {
                ["service__location_token"] = TokenFor(token + "loc"), ["airport_ttr_token"] = TokenFor(token + "ttr"), ["package_type"] = k.Type,
                ["service_provider_token"] = "8036067822", ["unique_business_token"] = Tokens[0], ["service_token"] = token, ["gst_percentage"] = 18,
                ["business_names"] = new JsonArray(k.Names.Select(n => (JsonNode)JsonValue.Create(n)).ToArray()),
                ["service_features"] = new JsonArray(k.Features.Select(n => (JsonNode)JsonValue.Create(n)).ToArray()),
                ["gst"] = "0.18", ["hsn"] = "996761", ["price_adult"] = P(adult), ["price_children"] = P(child),
                ["service_provider_name"] = "Simulated airport partner",
                ["cancellation_policy_detail"] = new JsonArray(Policy.Select(p => (JsonNode)new JsonObject { ["hours_before_cancelling"] = p.HoursBefore, ["cancellation_fee_percentage"] = p.FeePercent }).ToArray()),
            });
        }
        return J(new JsonObject
        {
            ["journey_token"] = journeyToken, ["currency"] = currency,
            ["station_data"] = new JsonArray(new JsonObject { ["airport_code"] = st.AirportCode, ["category_name"] = st.Category, ["terminal_name"] = st.Terminal, ["type_name"] = st.TypeName, ["service_collection"] = items }),
        });
    }

    public static JsonElement Create(JsonObject body)
    {
        var token = body["journey_token"]?.GetValue<string>() ?? "";
        if (!Journeys.TryGetValue(token, out var legs)) return Fail("Invalid journey token !");
        if (string.IsNullOrWhiteSpace(body["e_ticket"]?.GetValue<string>())) return Fail("E-ticket is required !");
        var primary = body["passenger_list"]?.AsArray().FirstOrDefault(p => p?["passenger_type"]?.GetValue<string>() == "Primary");
        if (primary == null) return Fail("Passenger details error !");
        if ((primary["name"]?.GetValue<string>() ?? "").Contains("REFUSE", StringComparison.OrdinalIgnoreCase)) return Fail("Order creation error !");
        decimal total = 0; var orders = new JsonArray(); var n = 0; DateTime when = DateTime.UtcNow.AddDays(30);
        foreach (var st in body["station_array"]?.AsArray() ?? [])
            foreach (var sv in st?["service_array"]?.AsArray() ?? [])
            {
                var t = sv?["service_token"]?.GetValue<string>() ?? "";
                if (!Prices.TryGetValue(t, out var pr)) return Fail("Service token error !");
                var a = sv?["adult_count"]?.GetValue<int>() ?? 0; var c = sv?["children_count"]?.GetValue<int>() ?? 0;
                total += pr.Adult * a + pr.Child * c;
                if (DateTime.TryParse(sv?["service_date_time"]?.GetValue<string>(), CultureInfo.InvariantCulture, DateTimeStyles.None, out var dt)) when = dt;
                orders.Add(new JsonObject { ["order_id"] = $"SIMAZO{++n}{Random.Shared.Next(1000, 9999)}", ["service_token"] = t, ["status"] = "Confirmed", ["amount"] = pr.Adult * a + pr.Child * c,
                    ["service_date_time"] = AirportzoClient.Time(when),
                    ["cancellation_policy_detail"] = new JsonArray(Policy.Select(p => (JsonNode)new JsonObject { ["hours_before_cancelling"] = p.HoursBefore, ["cancellation_fee_percentage"] = p.FeePercent }).ToArray()) });
            }
        if (n == 0) return Fail("Order creation error !");
        if (!decimal.TryParse(body["paid_amount"]?.ToString(), NumberStyles.Number, CultureInfo.InvariantCulture, out var paid) || Math.Abs(paid - total) > 0.01m) return Fail("Payment mismatch error !");
        var number = "SIMAZ" + Random.Shared.Next(10000000, 99999999).ToString(CultureInfo.InvariantCulture);
        var journey = string.Join(" - ", new[] { legs[0].From }.Concat(legs.Select(l => l.To)));
        Bookings[number] = new JsonObject
        {
            ["booking_number"] = number, ["journey"] = journey, ["status"] = "Confirmed", ["price_detail"] = new JsonObject { ["total"] = total, ["currency"] = body["currency"]?.GetValue<string>() },
            ["airportzo_cancel_fee"] = 0, ["station_array"] = new JsonArray(new JsonObject { ["service_array"] = orders }),
        };
        return J(new JsonObject { ["status_code"] = 200, ["message"] = "Order placed successfuly !", ["data"] = new JsonObject { ["journey"] = journey, ["booking_number"] = number } });
    }

    public static JsonElement Detail(string number) =>
        Bookings.TryGetValue(number, out var b) ? J(new JsonObject { ["status_code"] = 200, ["message"] = "Success", ["data"] = b.DeepClone() }) : Fail("Booking number error !");

    public static JsonElement Cancel(string number)
    {
        if (!Bookings.TryGetValue(number, out var b)) return Fail("Booking number error !");
        if (b["status"]?.GetValue<string>() == "Cancelled") return Fail("Booking already cancelled !");
        foreach (var o in b["station_array"]![0]!["service_array"]!.AsArray())
        {
            var amount = o!["amount"]!.GetValue<decimal>();
            var when = DateTime.Parse(o["service_date_time"]!.GetValue<string>(), CultureInfo.InvariantCulture);
            var hours = (when - DateTime.UtcNow).TotalHours;
            var pct = Policy.OrderByDescending(p => p.HoursBefore).FirstOrDefault(p => hours >= p.HoursBefore)?.FeePercent ?? 100;
            var fee = Math.Round(amount * pct / 100m, 2);
            o["status"] = "Cancelled"; o["cancellation_fee"] = fee; o["refunded_amount"] = amount - fee;
        }
        b["status"] = "Cancelled";
        return Detail(number);
    }

    private static long Hash(string s) { unchecked { long h = 17; foreach (var ch in s) h = h * 31 + ch; return h & 0x7fffffff; } }
}

// ---------------- DTOs ----------------
public record AzMp4Row(bool Enabled, string Environment, decimal MarginPercent, decimal MarginFixed, string? UserEncrypted, string? PassEncrypted, int? ConnectionId, int? SellerId);
public record AzMp4Dto(bool Enabled, string Environment, decimal MarginPercent, decimal MarginFixed, bool HasLogin, string? UsernameHint, bool HasPassword, bool Simulated, string Status,
    bool AddressSet, bool GatewayOn, string? LastError, DateTime? LastSearchAt, int Searches, int Bookings, string Currency);
public record AzMp4Request(bool Enabled, string? Environment, decimal MarginPercent, decimal MarginFixed, string? Username, string? Password, bool ClearLogin = false);
public record AzLeadDto(string? Title, string? FirstName, string? LastName, DateTime? DateOfBirth, string? Email, string? Mobile);
public record AzPassengerDto(string? Name, DateTime? DateOfBirth);
public record AzBookRequest(string OfferId, AzLeadDto Lead, List<AzPassengerDto>? Passengers, List<AzLegDto>? Journey, string? ETicketRef,
    string? CustomerName, string? CustomerPhone, string? CustomerEmail, string? Notes, bool PayOnCredit);
public record AzUploadDto(string Ref, string Name);
public record AzStatusDto(bool Mp4, string Status, string? BookingNumber, string? Error, int Attempts, DateTime? SentAt, bool CanResend, bool CanCheck, string Package,
    string ServiceType, string Airport, string? Terminal, DateTime ServiceTime, List<string> Policy, string? RemoteStatus, decimal? CancellationFee, decimal? RefundedAmount,
    string? Currency, DateTime? RemoteCancelledAt, DateTime? LastCheckedAt, DateTime? RefundedAt, string? RefundReference, bool HasETicket);
public record AzAdminBookingDto(int Id, int BookingId, string Reference, string BookingStatus, bool Mp4, string Status, string? BookingNumber, string? Error, int Attempts,
    string Buyer, string Seller, decimal Total, string Currency, decimal PartyNet, string NetCurrency, string Package, string ServiceType, string Airport, DateTime ServiceTime,
    DateTime CreatedAt, DateTime? SentAt, DateTime? RefundedAt, string? RefundReference, bool PaidOnline, string? RemoteStatus, decimal? CancellationFee, decimal? RefundedAmount,
    bool CancellationRequested, int ETicketFetches);
public record AzSendResult(bool Ok, string? Error, bool Answered);

/// <summary>Sealed into an offer id by this server (nobody can change the price). Final = made at booking time after the live re-check.</summary>
public record AzSeal(int ConnectionId, int InventoryId, bool Mp4, string ServiceType, string Airport, string? Terminal, DateTime ServiceTime, int Adults, int Children, int Infants,
    List<AzLeg> Legs, string ServiceToken, string PackageName, decimal Adult, decimal Child, decimal PartyNet, decimal SaleNet, string Currency, List<AzPolicy> Policy,
    string Summary, long Expires, int BuyerId, bool Final);

public class AirportzoService(AppDbContext db, MarketService market, SupplierApiService sapi, NotificationService notify, AirportzoClient client,
    IDataProtectionProvider protection, IMemoryCache cache, PaymentGateway gateway, IConfiguration config, IWebHostEnvironment env, AuditService audit,
    ILogger<AirportzoService> log)
{
    public const string TypeCode = "AIRPORTZO";
    public const string OptionPrefix = "azo:";
    public const string Mp4SettingsKey = "airportzo.mp4";
    public const string Mp4Currency = "INR";
    /// <summary>The address in Airportzo's Postman collection. Not confirmed whether it is their test (beta) or live server (owner, 27 Nov 2026).</summary>
    public const string DocsUrl = "https://airportzo.net.in/ext-services";
    private IDataProtector LoginProtector => protection.CreateProtector("airportzo-mp4-login");
    private IDataProtector Sealer => protection.CreateProtector("airportzo-offers");
    private IDataProtector UploadSealer => protection.CreateProtector("airportzo-eticket");
    private string Dir => Path.Combine(Path.GetFullPath(config["PrivateFiles:Path"] ?? Path.Combine(env.ContentRootPath, "private-files")), "airportzo");
    private static string? Clip(string? s, int n) => string.IsNullOrWhiteSpace(s) ? null : (s.Trim().Length > n ? s.Trim()[..n] : s.Trim());
    private static readonly string[] Titles = ["Mr", "Mrs", "Ms", "Miss", "Mstr", "Dr"];

    // ---------------- MP4's own Airportzo account (admin) ----------------
    private async Task<AzMp4Row> RowAsync()
    {
        var raw = await db.SiteSettings.AsNoTracking().Where(s => s.Key == Mp4SettingsKey).Select(s => s.Value).FirstOrDefaultAsync();
        return Json.Deserialize<AzMp4Row>(raw) ?? new AzMp4Row(false, "Test", 10, 0, null, null, null, null);
    }

    private async Task SaveRowAsync(AzMp4Row r)
    {
        var row = await db.SiteSettings.FirstOrDefaultAsync(x => x.Key == Mp4SettingsKey);
        if (row == null) db.SiteSettings.Add(new SiteSetting { Key = Mp4SettingsKey, Value = Json.Serialize(r) });
        else row.Value = Json.Serialize(r);
        await db.SaveChangesAsync();
    }

    private string? Un(string? enc) { try { return enc == null ? null : LoginProtector.Unprotect(enc); } catch { return null; } }

    private async Task<string?> TypeUrlAsync(string environment)
    {
        var type = (await sapi.SettingsAsync()).Types.FirstOrDefault(t => t.Code == TypeCode);
        return environment == "Live" ? type?.LiveUrl : type?.TestUrl;
    }

    private AzAccount Mp4Account(AzMp4Row r, string? url)
    {
        var (u, p) = (Un(r.UserEncrypted), Un(r.PassEncrypted));
        var has = u != null && p != null;
        return new AzAccount(url, u ?? "", p ?? "", client.IsSimulated(url, has));
    }

    public async Task<AzMp4Dto> Mp4Async()
    {
        var r = await RowAsync();
        var url = await TypeUrlAsync(r.Environment);
        var acct = Mp4Account(r, url);
        var c = r.ConnectionId == null ? null : await db.SupplierConnections.AsNoTracking().FirstOrDefaultAsync(x => x.Id == r.ConnectionId);
        var bookings = c == null ? 0 : await db.Bookings.CountAsync(b => b.InventoryId == c.InventoryId);
        var hasLogin = r.UserEncrypted != null && r.PassEncrypted != null;
        var status = !r.Enabled ? "Off"
            : url == null && !acct.Simulated ? $"No {r.Environment.ToLowerInvariant()} address set yet (Airportzo card below)"
            : !hasLogin && !acct.Simulated ? "No username / password yet"
            : !gateway.Enabled ? "Online payment is off (Keys & Gateways)"
            : acct.Simulated && !SimulatedSuppliers.PaidAllowed(config, env, gateway) ? SimulatedSuppliers.HiddenStatus
            : c?.AdminSuspended == true ? "Suspended" : "Live";
        var user = Un(r.UserEncrypted);
        return new AzMp4Dto(r.Enabled, r.Environment, r.MarginPercent, r.MarginFixed, hasLogin, user == null ? null : user[..Math.Min(2, user.Length)] + "•••", r.PassEncrypted != null,
            acct.Simulated, status, url != null, gateway.Enabled, c?.LastError, c?.LastSearchAt, c?.Searches ?? 0, bookings, Mp4Currency);
    }

    public async Task<AzMp4Dto> SaveMp4Async(AzMp4Request q)
    {
        if (q.MarginPercent is < 0 or > 100) throw new AppException("MP4 margin: 0 to 100%.");
        if (q.MarginFixed is < 0 or > 100000) throw new AppException("Fixed margin per booking: 0 to 1,00,000.");
        var r = await RowAsync();
        var (user, pass) = q.ClearLogin ? ((string?)null, (string?)null) : (r.UserEncrypted, r.PassEncrypted);
        if (!string.IsNullOrWhiteSpace(q.Username)) { if (q.Username.Trim().Length > 200) throw new AppException("That username is too long."); user = LoginProtector.Protect(q.Username.Trim()); }
        if (!string.IsNullOrWhiteSpace(q.Password)) { if (q.Password.Length > 500) throw new AppException("That password is too long."); pass = LoginProtector.Protect(q.Password); }
        r = r with { Enabled = q.Enabled, Environment = q.Environment == "Live" ? "Live" : "Test", MarginPercent = Math.Round(q.MarginPercent, 2), MarginFixed = Math.Round(q.MarginFixed, 2),
            UserEncrypted = user, PassEncrypted = pass };
        if (q.Enabled || r.ConnectionId != null)
        {
            var (sellerId, connId) = await EnsurePlatformAsync(r.Environment, q.Enabled);
            r = r with { SellerId = sellerId, ConnectionId = connId };
        }
        await SaveRowAsync(r);
        Forget(r.ConnectionId ?? 0);
        return await Mp4Async();
    }

    /// <summary>MP4's Airportzo connection + hidden listing under the same platform agency as MP4's Airssist account.</summary>
    private async Task<(int SellerId, int ConnectionId)> EnsurePlatformAsync(string environment, bool active)
    {
        var u = await AirportService.PlatformUserAsync(db);
        var c = await db.SupplierConnections.FirstOrDefaultAsync(x => x.SellerId == u.Id && x.Type == TypeCode && !x.Deleted);
        if (c == null)
        {
            c = new SupplierConnection { SellerId = u.Id, Type = TypeCode, Name = "MP4 Airportzo account", Login = "", Mode = SupplierApiMode.Instant, Audience = SupplierApiAudience.Open };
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
                Title = "Airport services (Marketplace4Travel, Airportzo)", Description = "Live Airportzo airport services on Marketplace4Travel's own account. Paid online, sent to Airportzo once paid.",
            };
            db.Inventories.Add(inv);
        }
        await db.SaveChangesAsync();
        if (inv.SupplierConnectionId != c.Id || c.InventoryId != inv.Id) { inv.SupplierConnectionId = c.Id; c.InventoryId = inv.Id; await db.SaveChangesAsync(); }
        return (u.Id, c.Id);
    }

    /// <summary>"Test connection": get-business + pull-services for a sample journey (read-only calls).</summary>
    public async Task<SupplierTestDto> TestMp4Async(AirportTestRequest r)
    {
        var row = await RowAsync();
        var url = await TypeUrlAsync(row.Environment);
        var acct = Mp4Account(row, url);
        if (url == null && !acct.Simulated) throw new AppException($"Set Airportzo's {row.Environment.ToLowerInvariant()} address first (Airportzo card above).");
        if ((acct.User.Length == 0 || acct.Pass.Length == 0) && !acct.Simulated) throw new AppException("Save MP4's Airportzo username and password first.");
        return await TestAsync(acct, Mp4Currency, r.Airport, r.ServiceType, r.Date);
    }

    public async Task<SupplierTestDto> TestConnectionAsync(SupplierConnection c, string? url, string? airport, string? serviceType, DateTime? date)
    {
        var pass = sapi.SecretOf(c);
        var acct = new AzAccount(url, c.Login, pass ?? "", client.IsSimulated(url, c.Login.Length > 0 && pass != null));
        if (url == null && !acct.Simulated) throw new AppException($"Marketplace4Travel hasn't set Airportzo's {c.Environment.ToLowerInvariant()} address yet.");
        if (pass == null && !acct.Simulated) throw new AppException("The saved password can't be read. Enter it again on the connection.");
        var currency = await db.Inventories.Where(i => i.Id == c.InventoryId).Select(i => i.Currency).FirstOrDefaultAsync() ?? "INR";
        var res = await TestAsync(acct, currency, airport, serviceType, date);
        var tracked = await db.SupplierConnections.FirstAsync(x => x.Id == c.Id);
        tracked.LastSearchAt = DateTime.UtcNow; tracked.Searches++;
        if (!res.Ok) { tracked.LastError = res.Message[..Math.Min(res.Message.Length, 400)]; tracked.LastErrorAt = DateTime.UtcNow; } else tracked.LastError = null;
        await db.SaveChangesAsync();
        return res;
    }

    private async Task<SupplierTestDto> TestAsync(AzAccount acct, string currency, string? airport, string? serviceType, DateTime? date)
    {
        var code = AirportService.AirportCode(airport) ?? "DEL";
        var type = serviceType is "Departure" ? "Departure" : "Arrival";
        var other = code == "BOM" ? "DEL" : "BOM";
        var when = (date ?? DateTime.UtcNow.Date.AddDays(14)).Date.AddHours(10);
        var legs = type == "Arrival" ? new List<AzLeg> { new("6E 368", other, "T1", when.AddHours(-2), code, "T1", when) } : [new("6E 368", code, "T1", when, other, "T1", when.AddHours(2))];
        try
        {
            var (p, _, _) = await FetchLiveAsync(acct, legs, code, type, when, currency);
            var sim = acct.Simulated ? " (simulated Airportzo)" : "";
            return new SupplierTestDto(true, p.Count == 0 ? $"Connected{sim}. No services for {type.ToLowerInvariant()} at {code} T1 on {when:dd MMM yyyy}." : $"Connected{sim}: {p.Count} service(s) for {type.ToLowerInvariant()} at {code} T1 on {when:dd MMM yyyy}.",
                p.Count, p.Count == 0 ? null : p.Min(x => x.Adult), p.FirstOrDefault()?.Currency, p.OrderBy(x => x.Adult).Take(5).Select(x => $"{x.Name} · {x.Currency} {x.Adult:N2} per adult").ToList());
        }
        catch (AppException ex) { return new SupplierTestDto(false, ex.Message, 0, null, null, []); }
    }

    // ---------------- Usable connections ----------------
    private record Az(SupplierConnection C, Inventory Inv, AzAccount Acct, bool Mp4, decimal MarginPercent, decimal MarginFixed);

    private async Task<List<Az>> UsableAsync(int? connectionId = null)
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
        var list = new List<Az>();
        foreach (var c in rows)
        {
            if (!invs.TryGetValue(c.InventoryId, out var inv)) continue;
            var url = SupplierApiService.Url(type, c);
            if (c.Id == r.ConnectionId)
            {
                if (!r.Enabled || !gateway.Enabled) continue;
                var a = Mp4Account(r, url);
                if (a.Simulated && !SimulatedSuppliers.PaidAllowed(config, env, gateway)) continue; // simulated + MP4's real money: hidden
                if (!a.Simulated && (url == null || a.User.Length == 0 || a.Pass.Length == 0)) continue;
                list.Add(new Az(c, inv, a, true, r.MarginPercent, r.MarginFixed));
            }
            else
            {
                if (!s.Enabled || type is not { Enabled: true } || s.BlockedAgencyIds.Contains(c.SellerId) || c.Seller.Plan < min) continue;
                var pass = sapi.SecretOf(c);
                var a = new AzAccount(url, c.Login, pass ?? "", client.IsSimulated(url, c.Login.Length > 0 && pass != null));
                if (!a.Simulated && (url == null || pass == null || c.Login.Length == 0)) continue;
                list.Add(new Az(c, inv, a, false, 0, 0));
            }
        }
        return list;
    }

    private static decimal Margin(Az u, decimal partyNet) => u.Mp4 ? Math.Round(partyNet * (1 + u.MarginPercent / 100m) + u.MarginFixed, 2) : partyNet;
    private void Forget(int connectionId) => cache.Remove($"azo:gen:{connectionId}");
    private int Generation(int connectionId) => cache.GetOrCreate($"azo:gen:{connectionId}", _ => Random.Shared.Next())!;

    /// <summary>get-business for the journey, then pull-services for our station. Returns the packages, the station and the journey token.</summary>
    private async Task<(List<AzPackage> Packages, AzStation? Station, string? Token)> FetchLiveAsync(AzAccount acct, List<AzLeg> legs, string airport, string category, DateTime date, string currency)
    {
        var biz = await client.BusinessAsync(acct, legs);
        var stations = AirportzoParse.Stations(biz);
        if (stations.Count == 0) return ([], null, null); // 204: nothing for that journey
        var token = AirportzoParse.JourneyToken(biz) ?? throw new AirportzoException("Airportzo gave no journey token.", false);
        var st = stations.FirstOrDefault(s => s.AirportCode == airport && s.Category.Equals(category, StringComparison.OrdinalIgnoreCase));
        if (st == null || st.Tokens.Count == 0) return ([], st, token);
        var pull = await client.ServicesAsync(acct, token, date, currency, st);
        var list = AirportzoParse.Packages(pull, airport, st.Category, currency).Where(p => p.Currency.Equals(currency, StringComparison.OrdinalIgnoreCase)).ToList();
        return (list, st, token);
    }

    private async Task<(List<AzPackage> Packages, AzStation? Station, string? Error)> FetchAsync(Az u, List<AzLeg> legs, string airport, string category, DateTime date, string currency, bool useCache, int cacheMinutes)
    {
        var key = $"azo:res:{u.C.Id}:{Generation(u.C.Id)}:{category}:{airport}:{currency}:{string.Join("|", legs.Select(l => $"{l.FlightNumber}{l.From}{l.FromTerminal}{l.Depart:yyyyMMddHHmm}{l.To}{l.ToTerminal}{l.Arrive:yyyyMMddHHmm}"))}";
        if (useCache && cacheMinutes > 0 && cache.TryGetValue(key, out (List<AzPackage>, AzStation?) hit)) return (hit.Item1, hit.Item2, null);
        try
        {
            var (list, st, _) = await FetchLiveAsync(u.Acct, legs, airport, category, date, currency);
            if (cacheMinutes > 0) cache.Set(key, (list, st), TimeSpan.FromMinutes(cacheMinutes));
            return (list, st, null);
        }
        catch (AppException ex) { return ([], null, ex.Message); }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            log.LogWarning(ex, "Airportzo connection {Id} search failed", u.C.Id);
            return ([], null, "Airportzo's answer could not be read.");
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

    private async Task<(bool Ok, Connection? Accepted, bool Own)> AccessAsync(Az u, int viewerId, Dictionary<int, Connection>? conns = null)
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
    private static string Term(string? t) { var x = (t ?? "").Trim().ToUpperInvariant().TrimStart('T').Trim(); return x.Length is > 0 and <= 5 ? "T" + x : "T1"; }
    private static string? Flight(string? s) => FlightMaster.NormalFlightNo(s);

    /// <summary>The journey Airportzo prices, from the search. Times at the other end are estimates (2 h flights); the booking form can correct them.</summary>
    public static List<AzLeg>? Legs(AirportSearchRequest r, string type, string code, DateTime when)
    {
        var no = Flight(r.FlightNumber); var other = AirportService.AirportCode(r.OtherAirport);
        if (no == null || other == null || other == code) return null;
        var here = Term(r.Terminal);
        return type switch
        {
            "Arrival" => [new AzLeg(no, other, "T1", when.AddHours(-2), code, here, when)],
            "Departure" => [new AzLeg(no, code, here, when, other, "T1", when.AddHours(2))],
            _ => Flight(r.OnwardFlightNumber) is { } on && AirportService.AirportCode(r.OnwardAirport) is { } to && to != code
                ? [new AzLeg(no, other, "T1", when.AddHours(-2), code, here, when), new AzLeg(on, code, here, when.AddHours(2), to, "T1", when.AddHours(4))] : null,
        };
    }

    private static (string Type, string Code, DateTime When) Basics(AirportSearchRequest r)
    {
        var type = AirportService.ServiceTypes.FirstOrDefault(t => t.Equals(r.ServiceType?.Trim(), StringComparison.OrdinalIgnoreCase)) ?? throw new AppException("Choose arrival, departure or transit.");
        var code = AirportService.AirportCode(r.Airport) ?? throw new AppException("Choose the airport.");
        var time = TimeSpan.TryParseExact(r.Time?.Trim() ?? "", ["hh\\:mm", "h\\:mm"], CultureInfo.InvariantCulture, out var t) ? t : TimeSpan.FromHours(10);
        return (type, code, r.Date.Date + time);
    }

    private static List<AzLegDto> Dto(List<AzLeg> legs) => legs.Select(l => new AzLegDto(l.FlightNumber, l.From, l.FromTerminal, l.Depart, l.To, l.ToTerminal, l.Arrive)).ToList();

    public async Task<List<AirportOfferDto>> LiveAsync(int viewerId, AirportSearchRequest r, List<string> notes)
    {
        var res = new List<AirportOfferDto>();
        var all = await UsableAsync();
        if (all.Count == 0) return res;
        var conns = await market.ConnectionsAsBuyer(viewerId);
        var visible = new List<(Az U, Connection? Accepted, bool Own)>();
        foreach (var u in all)
        {
            var (ok, accepted, own) = await AccessAsync(u, viewerId, conns);
            if (ok) visible.Add((u, accepted, own));
        }
        if (visible.Count == 0) return res;
        var (type, code, when) = Basics(r);
        var legs = Legs(r, type, code, when);
        if (legs == null)
        {
            notes.Add(type == "Transit"
                ? "For Airportzo packages at a transit airport, add both flight numbers and where the journey starts and ends."
                : $"For Airportzo packages, add the flight number and the airport the flight {(type == "Arrival" ? "comes from" : "goes to")}.");
            return res;
        }
        var s = await sapi.SettingsAsync();
        var handshakeOnly = visible.All(v => v.Own || v.Accepted != null);
        var cap = handshakeOnly ? s.HandshakeDailySearches : s.OpenDailySearches;
        var used = cache.GetOrCreate($"azo:looks:{viewerId}:{DateTime.UtcNow:yyyyMMdd}", e => { e.AbsoluteExpirationRelativeToNow = TimeSpan.FromHours(25); return new int[1]; })!;
        if (cap > 0 && Interlocked.Increment(ref used[0]) > cap)
        {
            notes.Add("You reached today's limit of live Airportzo searches. Other results still show; Airportzo packages come back tomorrow.");
            return res;
        }
        var results = await Task.WhenAll(visible.Select(async v => (v, await FetchAsync(v.U, legs, code, type, when, v.U.Inv.Currency, true, s.CacheMinutes))));
        foreach (var (v, f) in results) await RecordAsync(v.U.C.Id, f.Error);
        await db.SaveChangesAsync();
        var qty = Math.Max(1, r.Adults + r.Children);
        foreach (var (v, (packages, st, error)) in results)
        {
            if (error != null && v.Own) notes.Add($"Your Airportzo connection \"{v.U.C.Name}\": {error}");
            var tier = MarketService.TierFor(v.Accepted, v.Own);
            var instant = v.U.Mp4 || v.Own || (v.Accepted != null && v.U.C.Mode == SupplierApiMode.Instant);
            var how = v.Own ? "Own" : v.U.Mp4 ? "Online" : instant ? "Online" : "Request";
            var label = v.Own ? "Live · your own Airportzo account" : v.U.Mp4 ? "Live · pay online, confirmed at once" : instant ? "Live · instant on credit" : "Live · seller confirms";
            foreach (var p in packages)
            {
                var party = Math.Round(p.Adult * r.Adults + p.Child * r.Children, 2);
                var saleNet = Margin(v.U, party);
                var unitNet = Math.Round(saleNet / qty, 2);
                var unit = MarketService.UnitPrice(v.U.Inv, tier, v.Accepted, unitNet);
                var total = Math.Round(unit * qty, 2);
                var ratio = party > 0 ? total / party : 1;
                var seal = new AzSeal(v.U.C.Id, v.U.Inv.Id, v.U.Mp4, type, code, st?.Terminal, when, r.Adults, r.Children, r.Infants, legs, p.ServiceToken, p.Name, p.Adult, p.Child,
                    party, saleNet, p.Currency, p.Policy, "", DateTimeOffset.UtcNow.AddMinutes(30).ToUnixTimeSeconds(), viewerId, false);
                var desc = (p.Provider != null ? $"By {p.Provider}. " : "") + (r.Infants > 0 ? "Infants go free (Airportzo prices adults and children only)." : "");
                res.Add(new AirportOfferDto(Seal(seal), v.U.C.Seller.AgencyName, v.U.C.SellerId, v.U.Mp4, p.ServiceToken, p.Name, desc.Length > 0 ? desc.Trim() : null, p.Includes,
                    [], total, unit, v.U.Inv.Currency, how, instant, label, v.Accepted?.CreditAvailable,
                    v.Own ? MarketService.AccessState.Own : v.Accepted != null ? MarketService.AccessState.Connected : MarketService.AccessState.None,
                    v.U.Inv.Id, v.U.Mp4, type, code, st?.Terminal?.TrimStart('T'), when, r.Adults, r.Children, r.Infants, r.Bags,
                    "Airportzo", AirportzoParse.PolicyTexts(p.Policy), Dto(legs), Math.Round(p.Adult * ratio, 2), Math.Round(p.Child * ratio, 2), p.Provider));
            }
        }
        return res;
    }

    private string Seal(AzSeal s) => OptionPrefix + Sealer.Protect(JsonSerializer.Serialize(s));

    public AzSeal? Open(string? optionId)
    {
        if (optionId == null || !optionId.StartsWith(OptionPrefix)) return null;
        try { return JsonSerializer.Deserialize<AzSeal>(Sealer.Unprotect(optionId[OptionPrefix.Length..])); }
        catch { throw new AppException("This airport service offer has expired. Please search again."); }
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

    public async Task<bool> CanBookAsync(string? optionId, Inventory inv, int buyerId)
    {
        if (inv.SupplierConnectionId == null || inv.Category != InventoryCategory.AirportService || optionId?.StartsWith(OptionPrefix) != true || Open(optionId) is not { Final: true } seal || seal.BuyerId != buyerId) return false;
        var u = (await UsableAsync(inv.SupplierConnectionId)).FirstOrDefault();
        return u != null && (await AccessAsync(u, buyerId)).Ok;
    }

    /// <summary>The traveller's flight e-ticket (PDF / JPG / PNG, checked by UploadGuard), kept privately; returns a sealed reference for the booking.</summary>
    public async Task<AzUploadDto> UploadETicketAsync(int userId, IFormFile? file, UploadGuard guard)
    {
        var up = await guard.CheckAsync(file, UploadAreas.Travellers, UploadGuard.PdfJpgPng, "Upload the flight e-ticket as a PDF, JPG or PNG.", "Attach the flight e-ticket.");
        Directory.CreateDirectory(Dir);
        var name = Guid.NewGuid().ToString("N") + up.Ext;
        await File.WriteAllBytesAsync(Path.Combine(Dir, name), up.Bytes);
        await guard.AcceptedAsync(up, "airportzo/" + name);
        var original = Clip(Path.GetFileName(file!.FileName), 120) ?? "e-ticket" + up.Ext;
        var sealedRef = UploadSealer.Protect(JsonSerializer.Serialize(new string[] { name, original, userId.ToString(CultureInfo.InvariantCulture), DateTimeOffset.UtcNow.AddHours(6).ToUnixTimeSeconds().ToString(CultureInfo.InvariantCulture) }));
        return new AzUploadDto(sealedRef, original);
    }

    private (string Name, string Original) OpenUpload(string? r, int userId)
    {
        if (string.IsNullOrWhiteSpace(r)) throw new AppException("Upload the traveller's flight e-ticket: Airportzo needs it.");
        string[]? a;
        try { a = JsonSerializer.Deserialize<string[]>(UploadSealer.Unprotect(r)); } catch { a = null; }
        if (a is not { Length: 4 } || a[2] != userId.ToString(CultureInfo.InvariantCulture) || long.Parse(a[3], CultureInfo.InvariantCulture) < DateTimeOffset.UtcNow.ToUnixTimeSeconds()
            || !File.Exists(Path.Combine(Dir, a[0])))
            throw new AppException("Upload the flight e-ticket again.");
        return (a[0], a[1]);
    }

    private static List<AzLeg> CheckJourney(AzSeal seal, List<AzLegDto>? input)
    {
        if (input is not { Count: > 0 }) return seal.Legs;
        if (input.Count != seal.Legs.Count) throw new AppException("The journey changed. Please search again.");
        var legs = new List<AzLeg>();
        for (var i = 0; i < input.Count; i++)
        {
            var x = input[i]; var label = input.Count == 1 ? "flight" : i == 0 ? "first flight" : "onward flight";
            var no = Flight(x.FlightNumber) ?? throw new AppException($"Enter the {label}'s number (e.g. 6E 368).");
            var from = AirportService.AirportCode(x.From) ?? throw new AppException($"Enter the {label}'s departure airport.");
            var to = AirportService.AirportCode(x.To) ?? throw new AppException($"Enter the {label}'s arrival airport.");
            if (x.Depart == null || x.Arrive == null) throw new AppException($"Enter the {label}'s departure and arrival times.");
            if (x.Arrive < x.Depart.Value.AddHours(-14) || x.Arrive > x.Depart.Value.AddHours(24)) throw new AppException($"The {label}: check the departure and arrival times.");
            legs.Add(new AzLeg(no, from, Term(x.FromTerminal), x.Depart.Value, to, Term(x.ToTerminal), x.Arrive.Value));
        }
        var ok = seal.ServiceType switch
        {
            "Arrival" => legs[0].To == seal.Airport, "Departure" => legs[0].From == seal.Airport,
            _ => legs.Count == 2 && legs[0].To == seal.Airport && legs[1].From == seal.Airport,
        };
        if (!ok) throw new AppException($"The flight must {(seal.ServiceType == "Departure" ? "leave from" : seal.ServiceType == "Arrival" ? "land at" : "connect at")} {seal.Airport}. To change the airport, search again.");
        if (StationTime(seal.ServiceType, legs).Date != seal.ServiceTime.Date) throw new AppException("The flight date changed. Please search again for the new date.");
        return legs;
    }

    private static DateTime StationTime(string type, List<AzLeg> legs) => type == "Departure" ? legs[0].Depart : legs[0].Arrive;

    /// <summary>"+91 98450 11000" → ("+91", "9845011000").</summary>
    private static (string Code, string Number) SplitMobile(string normalised)
    {
        var sp = normalised.IndexOf(' ');
        var code = sp > 0 ? normalised[..sp] : normalised[..Math.Min(3, normalised.Length)];
        return (code, new string(normalised[code.Length..].Where(char.IsDigit).ToArray()));
    }

    public async Task<AirportBookResultDto> BookAsync(int buyerId, AzBookRequest r)
    {
        var seal = Open(r.OfferId) ?? throw new AppException("Unknown offer. Please search again.");
        if (seal.Final) throw new AppException("Please search again.");
        if (seal.BuyerId != buyerId) throw new AppException("This offer was found by another agency. Please search again.", 403);
        if (DateTimeOffset.UtcNow.ToUnixTimeSeconds() > seal.Expires) throw new AppException("This offer has expired. Please search again.");
        var u = (await UsableAsync(seal.ConnectionId)).FirstOrDefault() ?? throw new AppException("These live airport services are not available right now.");
        var (ok, accepted, _) = await AccessAsync(u, buyerId);
        if (!ok) throw new AppException("These live airport services are not open to your agency.", 403);

        var market0 = await db.Users.Where(x => x.Id == buyerId).Select(x => x.MarketCode).FirstAsync();
        var lead = r.Lead ?? throw new AppException("Enter the lead passenger.");
        var first = Clip(lead.FirstName, 60) ?? throw new AppException("Enter the lead passenger's first name.");
        var last = Clip(lead.LastName, 60) ?? throw new AppException("Enter the lead passenger's last name.");
        var title = Titles.FirstOrDefault(t => t.Equals(lead.Title?.Trim().TrimEnd('.'), StringComparison.OrdinalIgnoreCase)) ?? "Mr";
        DateTime Dob(DateTime? d, string who)
        {
            if (d == null) throw new AppException($"Enter {who}'s date of birth.");
            if (d.Value.Date >= DateTime.UtcNow.Date || d.Value.Date < DateTime.UtcNow.Date.AddYears(-120)) throw new AppException($"Check {who}'s date of birth.");
            return d.Value.Date;
        }
        var dob = Dob(lead.DateOfBirth, "the lead passenger");
        var email = Clip(lead.Email, 200);
        if (email == null || !email.Contains('@') || email.Length < 5) throw new AppException("Enter the lead passenger's email.");
        var mobile = Phones.Normalise(lead.Mobile, market0) ?? throw new AppException("Enter the lead passenger's mobile with the country code, e.g. +91 98450 11000.");
        var (cc, mobileNo) = SplitMobile(mobile);
        var pax = new JsonArray(new JsonObject
        {
            ["passenger_type"] = "Primary", ["title"] = title, ["name"] = $"{first} {last}", ["country_code"] = cc, ["mobile_number"] = mobileNo, ["email_id"] = email,
            ["date_of_birth"] = dob.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
        });
        var others = (r.Passengers ?? []).Where(p => !string.IsNullOrWhiteSpace(p.Name)).ToList();
        if (others.Count > seal.Adults + seal.Children - 1) throw new AppException($"Only {seal.Adults + seal.Children - 1} more passenger(s) in this party.");
        foreach (var p in others)
            pax.Add(new JsonObject { ["passenger_type"] = "Secondary", ["title"] = "", ["name"] = Clip(p.Name, 120), ["country_code"] = cc, ["mobile_number"] = "", ["email_id"] = "",
                ["date_of_birth"] = Dob(p.DateOfBirth, p.Name!.Trim()).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture) });
        var legs = CheckJourney(seal, r.Journey);
        var (fileName, original) = OpenUpload(r.ETicketRef, buyerId);

        // Live re-check just before booking (same service token on the journey as now entered); a small rise within the admin's tolerance is accepted.
        var s = await sapi.SettingsAsync();
        var when = StationTime(seal.ServiceType, legs);
        var (fresh, st, error) = await FetchAsync(u, legs, seal.Airport, seal.ServiceType, when, u.Inv.Currency, false, 0);
        await RecordAsync(u.C.Id, error);
        await db.SaveChangesAsync();
        if (error != null) throw new AppException($"The price could not be checked with Airportzo: {error}");
        var pkg = fresh.FirstOrDefault(p => p.ServiceToken == seal.ServiceToken) ?? throw new AppException("This service is no longer offered for that flight. Please search again.");
        var party = Math.Round(pkg.Adult * seal.Adults + pkg.Child * seal.Children, 2);
        if (party > seal.PartyNet * (1 + s.PriceRiseTolerancePercent / 100m) + 0.5m)
            throw new AppException($"The price went up from {seal.Currency} {seal.PartyNet:N2} to {pkg.Currency} {party:N2} (whole party). Search again to book at the new price.");
        var policy = pkg.Policy.Count > 0 ? pkg.Policy : seal.Policy;

        var qty = Math.Max(1, seal.Adults + seal.Children);
        var journey = string.Join(" | ", legs.Select(l => $"{l.FlightNumber} {l.From} {l.FromTerminal} {l.Depart:dd MMM yyyy, HH:mm} → {l.To} {l.ToTerminal} {l.Arrive:dd MMM yyyy, HH:mm}"));
        var summary = $"{pkg.Name} · {seal.ServiceType} · {seal.Airport} {st?.Terminal} · {when:dd MMM yyyy HH:mm}"
            + $" · {seal.Adults} adult(s){(seal.Children > 0 ? $", {seal.Children} child(ren)" : "")}{(seal.Infants > 0 ? $", {seal.Infants} infant(s) (free)" : "")}"
            + $" · Lead: {title} {first} {last} · Flight: {journey} · Live Airportzo service {pkg.ServiceToken}{(u.Mp4 ? " (Marketplace4Travel account)" : "")}"
            + (policy.Count > 0 ? " · Cancellation: " + string.Join("; ", AirportzoParse.PolicyTexts(policy)) : "");
        var final = seal with { Final = true, Legs = legs, ServiceTime = when, PartyNet = party, SaleNet = Margin(u, party), Policy = policy, Summary = summary[..Math.Min(summary.Length, 1900)],
            Expires = DateTimeOffset.UtcNow.AddMinutes(15).ToUnixTimeSeconds() };

        var phone = Phones.RequiredOnBookings ? Phones.Require(r.CustomerPhone ?? lead.Mobile, market0) : Clip(r.CustomerPhone, 30);
        var travellers = new List<TravellerDto> { new($"{title} {first} {last}", null, null, null) };
        travellers.AddRange(others.Select(p => new TravellerDto(p.Name!.Trim(), null, null, null)));
        var payDirect = u.Mp4 || !(r.PayOnCredit && accepted != null);
        var booking = await market.CreateBookingAsync(buyerId, new CreateBookingRequest(u.Inv.Id, qty, when.Date, travellers,
            Clip(r.CustomerName, 120) ?? $"{first} {last}", phone, Clip(r.Notes, 1000), null, payDirect, new RateSelection(Seal(final)), null, Clip(r.CustomerEmail, 200) ?? email));
        var tracked = await db.Bookings.FirstAsync(b => b.Id == booking.Id);
        tracked.CostAmount = party; // seller only: what Airportzo charges
        var request = new JsonObject
        {
            ["legs"] = JsonSerializer.SerializeToNode(legs), ["passengers"] = pax, ["adults"] = seal.Adults, ["children"] = seal.Children, ["infants"] = seal.Infants,
            ["notes"] = Clip(r.Notes, 200) ?? "",
        };
        db.AirportzoBookings.Add(new AirportzoBooking
        {
            BookingId = booking.Id, ConnectionId = u.C.Id, Mp4Account = u.Mp4, RequestJson = request.ToJsonString(), PartyNet = party, Currency = pkg.Currency,
            ServiceType = seal.ServiceType, Airport = seal.Airport, Terminal = st?.Terminal, ServiceTime = when, PackageName = pkg.Name[..Math.Min(pkg.Name.Length, 150)],
            ServiceToken = pkg.ServiceToken, ETicketPath = fileName, ETicketName = original, ETicketExpiresAt = when.Date.AddDays(15),
            PolicyJson = policy.Count > 0 ? JsonSerializer.Serialize(policy) : null,
        });
        await db.SaveChangesAsync();

        string? number = null, sendError = null;
        if (tracked.Status == BookingStatus.Confirmed)
        {
            var sent = await SendAsync(booking.Id);
            sendError = sent.Error;
            number = (await db.AirportzoBookings.AsNoTracking().FirstAsync(x => x.BookingId == booking.Id)).BookingNumber;
        }
        var seller = u.C.Seller.AgencyName;
        var msg = tracked.Status == BookingStatus.Confirmed
            ? number != null ? $"Confirmed. Airportzo booking {number}." : $"Confirmed with {seller}; it could not be sent to Airportzo yet ({sendError}). {seller} has been told."
            : tracked.PayOnline ? "Pay now to confirm. Once paid, it is booked with Airportzo at once."
            : tracked.OverCredit ? $"More than your credit with {seller}, so it was sent as a request. Once they accept, you pay it separately."
            : $"Request sent to {seller}. When they confirm, it is booked with Airportzo automatically.";
        return new AirportBookResultDto(booking.Id, booking.Reference, tracked.Status.ToString(), tracked.TotalAmount, tracked.Currency, tracked.PayOnline, number, msg);
    }

    // ---------------- Sending to Airportzo ----------------
    private async Task<AzAccount> AccountForAsync(AirportzoBooking row)
    {
        var c = await db.SupplierConnections.AsNoTracking().FirstAsync(x => x.Id == row.ConnectionId);
        var type = (await sapi.SettingsAsync()).Types.FirstOrDefault(t => t.Code == TypeCode);
        var url = SupplierApiService.Url(type, c);
        AzAccount a;
        if (row.Mp4Account) a = Mp4Account(await RowAsync(), url);
        else { var pass = sapi.SecretOf(c); a = new AzAccount(url, c.Login, pass ?? "", client.IsSimulated(url, c.Login.Length > 0 && pass != null)); }
        if (!a.Simulated && url == null) throw new AirportzoException($"No Airportzo {c.Environment.ToLowerInvariant()} address is set.", false);
        if (!a.Simulated && (a.User.Length == 0 || a.Pass.Length == 0)) throw new AirportzoException(row.Mp4Account ? "MP4's Airportzo login is not set." : "The Airportzo password can't be read. Enter it again on Supplier APIs.", false);
        return a;
    }

    /// <summary>A fresh link to the e-ticket for Airportzo (the token is not stored, only its hash), valid until 14 days after the service.</summary>
    private string NewETicketLink(AirportzoBooking row)
    {
        var baseUrl = (config["App:BaseUrl"] ?? "").TrimEnd('/');
        if (baseUrl.Length == 0) throw new AirportzoException("The website address (App:BaseUrl) is not set, so Airportzo can't be given the e-ticket link.", false);
        var token = Crypto.RandomToken(32);
        row.ETicketHash = Crypto.Sha256(token);
        row.ETicketExpiresAt = row.ServiceTime.Date.AddDays(15);
        return $"{baseUrl}/api/airport/eticket/{token}";
    }

    private static string Amount(decimal v) => v == Math.Round(v) ? ((long)v).ToString(CultureInfo.InvariantCulture) : v.ToString("0.00", CultureInfo.InvariantCulture);

    /// <summary>
    /// Sends a booking to Airportzo once: Instant = right after booking, Request = when the seller confirms, MP4 account = once paid. The journey is
    /// priced again (get-business + pull-services) and paid_amount = Airportzo's exact total (they refuse any other amount). Idempotent.
    /// </summary>
    public async Task<AzSendResult> SendAsync(int bookingId)
    {
        var row = await db.AirportzoBookings.FirstOrDefaultAsync(x => x.BookingId == bookingId);
        if (row == null || row.BookingNumber != null) return new AzSendResult(true, null, true);
        if (row.Status == "Sending" && row.UpdatedAt > DateTime.UtcNow.AddMinutes(-2)) return new AzSendResult(false, "It is being sent to Airportzo right now. Try again in a minute.", false);
        var b = await db.Bookings.Include(x => x.Inventory).Include(x => x.Seller).Include(x => x.Buyer).FirstAsync(x => x.Id == bookingId);
        if (b.Status is BookingStatus.Cancelled or BookingStatus.Rejected) return new AzSendResult(false, "This booking is closed.", true);
        row.Status = "Sending"; row.Attempts++; row.UpdatedAt = DateTime.UtcNow;
        await db.SaveChangesAsync();
        try
        {
            var acct = await AccountForAsync(row);
            var req = JsonNode.Parse(row.RequestJson) as JsonObject ?? new JsonObject();
            var legs = req["legs"]?.Deserialize<List<AzLeg>>() ?? throw new AirportzoException("The journey of this booking is missing.", true);
            int adults = req["adults"]?.GetValue<int>() ?? 1, children = req["children"]?.GetValue<int>() ?? 0;
            var (packages, st, token) = await FetchLiveAsync(acct, legs, row.Airport, row.ServiceType, row.ServiceTime, row.Currency);
            var pkg = packages.FirstOrDefault(p => p.ServiceToken == row.ServiceToken);
            if (pkg == null || st == null || token == null) throw new AirportzoException("Airportzo no longer offers this service for that flight.", true);
            var total = Math.Round(pkg.Adult * adults + pkg.Child * children, 2);
            var tol = (await sapi.SettingsAsync()).PriceRiseTolerancePercent;
            if (total > row.PartyNet * (1 + tol / 100m) + 0.5m) throw new AirportzoException($"Airportzo's price went up from {row.Currency} {row.PartyNet:N2} to {total:N2}.", true);
            var body = new JsonObject
            {
                ["journey_token"] = token, ["currency"] = row.Currency, ["paid_amount"] = Amount(total), ["e_ticket"] = NewETicketLink(row),
                ["passenger_list"] = req["passengers"]?.DeepClone() ?? new JsonArray(),
                ["station_array"] = new JsonArray(new JsonObject
                {
                    ["airport_code"] = st.AirportCode, ["category_name"] = st.Category, ["terminal_name"] = st.Terminal, ["type_name"] = st.TypeName,
                    ["service_array"] = new JsonArray(new JsonObject { ["service_token"] = pkg.ServiceToken, ["adult_count"] = adults, ["children_count"] = children,
                        ["service_date_time"] = AirportzoClient.Time(row.ServiceTime), ["notes"] = $"{b.Reference} {req["notes"]?.GetValue<string>()}".Trim() }),
                }),
                ["panNumber"] = "", ["gst_name"] = "", ["gst_number"] = "",
            };
            await db.SaveChangesAsync(); // the link's hash is stored before Airportzo may fetch it
            var answer = await client.CreateAsync(acct, body);
            var number = AirportzoParse.BookingNumber(answer)
                ?? throw new AirportzoException("Airportzo answered without a booking number. Check the booking with Airportzo before sending it again.", false);
            row.BookingNumber = number; row.Status = "Booked"; row.Error = null; row.SentAt = DateTime.UtcNow; row.UpdatedAt = DateTime.UtcNow; row.PartyNet = total;
            if (pkg.Policy.Count > 0) row.PolicyJson = JsonSerializer.Serialize(pkg.Policy);
            b.CostAmount = total;
            if (string.IsNullOrWhiteSpace(b.SupplierReference)) b.SupplierReference = number;
            b.TicketDetails = string.IsNullOrWhiteSpace(b.TicketDetails) ? $"Airportzo booking {number}" : b.TicketDetails.Contains(number) ? b.TicketDetails : $"{b.TicketDetails}\nAirportzo booking {number}";
            if (b.Status == BookingStatus.Confirmed)
            {
                b.FulfilledAt ??= DateTime.UtcNow;
                await notify.NotifyAsync(b.BuyerId, "booking.ticket", "Airport service booked", $"{b.Reference}: booked with Airportzo ({number}).", "/app/trips");
                await market.PropagateTicketAsync(b);
            }
            await db.SaveChangesAsync();
            log.LogInformation("Booking {Ref} sent to Airportzo: {Number}", b.Reference, number);
            try { await CheckAsync(row, acct); await db.SaveChangesAsync(); } catch (AppException) { /* status / policy later via Check status */ }
            return new AzSendResult(true, null, true);
        }
        catch (AppException ex)
        {
            var answered = ex is not AirportzoException ae || ae.Answered;
            row.Status = "Failed"; row.Error = ex.Message[..Math.Min(ex.Message.Length, 480)]; row.UpdatedAt = DateTime.UtcNow;
            if (row.Mp4Account)
                await notify.NotifyAdminsAsync("airport.failed", "Airport service not booked with Airportzo",
                    $"{b.Reference} ({b.Buyer.AgencyName}, {b.Currency} {b.TotalAmount:N0}) could not be sent to Airportzo on MP4's account: {row.Error}", "/admin/supplier-apis?tab=airportzo");
            else if (b.Status == BookingStatus.Confirmed)
                await notify.NotifyAsync(b.SellerId, "airport.failed", "Not booked with Airportzo yet",
                    $"{b.Reference} ({b.Buyer.AgencyName}) is confirmed but Airportzo did not take it: {row.Error} Open the sale and press \"Send to Airportzo again\", or cancel it.", "/app/sales", whatsapp: true);
            await db.SaveChangesAsync();
            return new AzSendResult(false, row.Error, answered);
        }
    }

    public async Task BeforeConfirmAsync(int bookingId)
    {
        var row = await db.AirportzoBookings.AsNoTracking().FirstOrDefaultAsync(x => x.BookingId == bookingId);
        if (row == null || row.BookingNumber != null) return;
        var res = await SendAsync(bookingId);
        if (!res.Ok) throw new AppException($"Airportzo did not accept this booking: {res.Error} Check it with the buyer and try again, or reject the request.");
    }

    public async Task AfterPaidAsync(int bookingId)
    {
        var row = await db.AirportzoBookings.FirstOrDefaultAsync(x => x.BookingId == bookingId);
        if (row == null || row.BookingNumber != null) return;
        var res = await SendAsync(bookingId);
        if (res.Ok || !row.Mp4Account || !res.Answered) return;
        await CancelForRefundAsync(bookingId, $"Airportzo could not book it: {res.Error}");
    }

    private async Task CancelForRefundAsync(int bookingId, string reason)
    {
        var row = await db.AirportzoBookings.FirstAsync(x => x.BookingId == bookingId);
        var b = await db.Bookings.Include(x => x.Inventory).Include(x => x.Buyer).Include(x => x.Seller).FirstAsync(x => x.Id == bookingId);
        var paid = b.PaymentStatus == BookingPaymentStatus.Paid || b.PaidAmount > 0;
        if (b.Status is not (BookingStatus.Cancelled or BookingStatus.Rejected))
        {
            b.Status = BookingStatus.Cancelled; b.CancelledAt = DateTime.UtcNow; b.CancelReason = reason[..Math.Min(reason.Length, 480)]; b.CancellationRequested = false;
            await market.ReleaseAsync(b, $"Booking {b.Reference}: airport service cancelled");
        }
        row.Status = paid ? "RefundDue" : "Cancelled"; row.UpdatedAt = DateTime.UtcNow;
        if (paid)
        {
            await notify.NotifyAsync(b.BuyerId, "booking.refund", "Airport service cancelled: refund due",
                $"{b.Reference}: {reason}. Marketplace4Travel will refund you as per the cancellation policy.", "/app/cancellations");
            await notify.NotifyAdminsAsync("refund.due", "Refund due: Airportzo airport service",
                $"{b.Reference}: {b.Buyer.AgencyName} paid {b.Currency} {b.PaidAmount:N2} online; {reason}" +
                (row.RefundedAmount != null ? $" Airportzo refunds {row.Currency} {row.RefundedAmount:N2} (fee {row.CancellationFee:N2})." : "") + " Refund the buyer, then mark it refunded.", "/admin/supplier-apis?tab=airportzo");
        }
        else await notify.NotifyAsync(b.BuyerId, "booking.cancelled", "Airport service cancelled", $"{b.Reference}: {reason}", "/app/cancellations");
        await db.SaveChangesAsync();
    }

    /// <summary>cancel-booking.php on a booked Airportzo booking; records Airportzo's status, fee and refund. Throws when Airportzo does not cancel it.</summary>
    private async Task CancelRemoteAsync(AirportzoBooking row)
    {
        var acct = await AccountForAsync(row);
        var answer = await client.CancelAsync(acct, row.BookingNumber!);
        var d = AirportzoParse.Detail(answer);
        row.RemoteStatus = Clip(d.Status, 50) ?? "Cancelled";
        row.CancellationFee = d.Orders.Count > 0 && d.Orders.Any(o => o.CancellationFee != null) ? d.Orders.Sum(o => o.CancellationFee ?? 0) + (d.CancelFee ?? 0) : d.CancelFee;
        row.RefundedAmount = d.Orders.Any(o => o.RefundedAmount != null) ? d.Orders.Sum(o => o.RefundedAmount ?? 0) : null;
        row.RemoteCancelledAt = DateTime.UtcNow; row.Status = "Cancelled"; row.UpdatedAt = DateTime.UtcNow; row.Error = null;
    }

    /// <summary>
    /// Before a booking is cancelled in MP4 (the seller, or a pending request withdrawn): a booking already booked with Airportzo is cancelled there
    /// first (their fee per their policy); if Airportzo refuses, nothing changes here. Not sent yet = just closed.
    /// </summary>
    public async Task BeforeCancelAsync(int bookingId)
    {
        var row = await db.AirportzoBookings.FirstOrDefaultAsync(x => x.BookingId == bookingId);
        if (row == null || row.Status is "Cancelled" or "RefundDue" or "Refunded") return;
        if (row.BookingNumber == null) { row.Status = "Cancelled"; row.UpdatedAt = DateTime.UtcNow; return; }
        try { await CancelRemoteAsync(row); }
        catch (AppException ex) { throw new AppException($"Airportzo did not cancel booking {row.BookingNumber}: {ex.Message} Nothing was changed; try again."); }
        var b = await db.Bookings.FirstAsync(x => x.Id == bookingId);
        b.SellerNotes = $"{b.SellerNotes}\nCancelled with Airportzo: fee {row.Currency} {row.CancellationFee ?? 0:N2}, refunded {row.RefundedAmount ?? 0:N2}.".Trim();
    }

    private async Task CheckAsync(AirportzoBooking row, AzAccount acct)
    {
        var d = AirportzoParse.Detail(await client.DetailAsync(acct, row.BookingNumber!));
        row.RemoteStatus = Clip(d.Status, 50) ?? row.RemoteStatus;
        var pol = d.Orders.SelectMany(o => o.Policy).DistinctBy(p => p.HoursBefore).OrderByDescending(p => p.HoursBefore).ToList();
        if (pol.Count > 0) row.PolicyJson = JsonSerializer.Serialize(pol);
        if (d.Orders.Any(o => o.RefundedAmount != null)) row.RefundedAmount = d.Orders.Sum(o => o.RefundedAmount ?? 0);
        if (d.Orders.Any(o => o.CancellationFee != null)) row.CancellationFee = d.Orders.Sum(o => o.CancellationFee ?? 0);
        row.LastCheckedAt = DateTime.UtcNow; row.UpdatedAt = DateTime.UtcNow;
    }

    // ---------------- Booking page ----------------
    private async Task<(AirportzoBooking Row, Booking B)> ForUserAsync(int bookingId, int userId, bool admin)
    {
        var row = await db.AirportzoBookings.FirstOrDefaultAsync(x => x.BookingId == bookingId) ?? throw new AppException("Not found", 404);
        var b = await db.Bookings.FirstOrDefaultAsync(x => x.Id == bookingId && (admin || x.BuyerId == userId || x.SellerId == userId)) ?? throw new AppException("Not found", 404);
        return (row, b);
    }

    public async Task<AzStatusDto> StatusAsync(int bookingId, int userId, bool admin)
    {
        var (row, b) = await ForUserAsync(bookingId, userId, admin);
        var seller = admin || b.SellerId == userId;
        var money = seller || row.Mp4Account; // fee amounts are on the supplier's cost: the seller, admins, and buyers on MP4's account
        var policy = row.PolicyJson == null ? [] : JsonSerializer.Deserialize<List<AzPolicy>>(row.PolicyJson) ?? [];
        return new AzStatusDto(row.Mp4Account, row.Status, row.BookingNumber, seller ? row.Error : row.Error == null ? null : "Not booked with Airportzo yet.", row.Attempts, row.SentAt,
            seller && !row.Mp4Account && row.BookingNumber == null && b.Status == BookingStatus.Confirmed, row.BookingNumber != null,
            row.PackageName, row.ServiceType, row.Airport, row.Terminal, row.ServiceTime, AirportzoParse.PolicyTexts(policy), row.RemoteStatus,
            money ? row.CancellationFee : null, money ? row.RefundedAmount : null, money ? row.Currency : null, row.RemoteCancelledAt, row.LastCheckedAt, row.RefundedAt, row.RefundReference,
            row.ETicketPath != null);
    }

    public async Task<AzStatusDto> ResendAsync(int bookingId, int userId, bool admin)
    {
        var (row, b) = await ForUserAsync(bookingId, userId, admin);
        if (!admin && (b.SellerId != userId || row.Mp4Account)) throw new AppException("Only the seller can send it again.", 403);
        if (row.BookingNumber != null) throw new AppException($"Already booked with Airportzo ({row.BookingNumber}).");
        if (b.Status != BookingStatus.Confirmed) throw new AppException(b.Status == BookingStatus.Pending ? "Confirm the request: it is sent to Airportzo when you confirm." : "This booking is closed.");
        var res = await SendAsync(bookingId);
        if (!res.Ok) throw new AppException($"Airportzo did not accept it: {res.Error}");
        return await StatusAsync(bookingId, userId, admin);
    }

    /// <summary>"Check status" = get-detail.php (read only): Airportzo's status and cancellation policy.</summary>
    public async Task<AzStatusDto> CheckStatusAsync(int bookingId, int userId, bool admin)
    {
        var (row, _) = await ForUserAsync(bookingId, userId, admin);
        if (row.BookingNumber == null) throw new AppException("Not booked with Airportzo yet.");
        await CheckAsync(row, await AccountForAsync(row));
        await db.SaveChangesAsync();
        return await StatusAsync(bookingId, userId, admin);
    }

    /// <summary>The e-ticket for Airportzo: by the unguessable link token only, until it expires; every fetch is audited.</summary>
    public async Task<(byte[] Bytes, string Type, string Name)> ETicketAsync(string token)
    {
        if (string.IsNullOrWhiteSpace(token) || token.Length is < 20 or > 100) throw new AppException("Not found", 404);
        var hash = Crypto.Sha256(token);
        var row = await db.AirportzoBookings.FirstOrDefaultAsync(x => x.ETicketHash == hash);
        if (row?.ETicketPath == null || row.ETicketExpiresAt < DateTime.UtcNow) throw new AppException("Not found", 404);
        var path = Path.Combine(Dir, row.ETicketPath);
        if (!File.Exists(path)) throw new AppException("Not found", 404);
        row.ETicketFetches++;
        await db.SaveChangesAsync();
        var b = await db.Bookings.AsNoTracking().FirstAsync(x => x.Id == row.BookingId);
        await audit.LogAsync(AuditCategory.Security, "airportzo.eticket", $"Flight e-ticket of {b.Reference} fetched through the Airportzo link", b.SellerId,
            entityType: "Booking", entityId: b.Id.ToString(CultureInfo.InvariantCulture));
        var type = row.ETicketPath.EndsWith(".pdf") ? "application/pdf" : row.ETicketPath.EndsWith(".png") ? "image/png" : "image/jpeg";
        return (await File.ReadAllBytesAsync(path), type, $"{b.Reference}-eticket{Path.GetExtension(row.ETicketPath)}");
    }

    // ---------------- Admin ----------------
    public async Task<List<AzAdminBookingDto>> AdminBookingsAsync()
    {
        var rows = await db.AirportzoBookings.AsNoTracking().OrderByDescending(x => x.Id).Take(300).ToListAsync();
        var ids = rows.Select(x => x.BookingId).ToList();
        var bs = await db.Bookings.AsNoTracking().Include(b => b.Buyer).Include(b => b.Seller).Where(b => ids.Contains(b.Id)).ToDictionaryAsync(b => b.Id);
        return rows.Where(x => bs.ContainsKey(x.BookingId)).Select(x =>
        {
            var b = bs[x.BookingId];
            return new AzAdminBookingDto(x.Id, b.Id, b.Reference, b.Status.ToString(), x.Mp4Account, x.Status, x.BookingNumber, x.Error, x.Attempts, b.Buyer.AgencyName, b.Seller.AgencyName,
                b.TotalAmount, b.Currency, x.PartyNet, x.Currency, x.PackageName, x.ServiceType, x.Airport, x.ServiceTime, x.CreatedAt, x.SentAt, x.RefundedAt, x.RefundReference,
                b.PaidVia == PaymentMode.Online && b.PaidAmount > 0, x.RemoteStatus, x.CancellationFee, x.RefundedAmount, b.CancellationRequested, x.ETicketFetches);
        }).ToList();
    }

    /// <summary>Admin, MP4's account only: cancel with Airportzo (when booked) and in MP4; a paid booking becomes a refund due.</summary>
    public async Task AdminCancelAsync(int bookingId, AirportRefundRequest r)
    {
        var row = await db.AirportzoBookings.FirstOrDefaultAsync(x => x.BookingId == bookingId) ?? throw new AppException("Not found", 404);
        if (!row.Mp4Account) throw new AppException("Bookings on an agency's own Airportzo account are the agency's to cancel.", 403);
        if (string.IsNullOrWhiteSpace(r.Note)) throw new AppException("Give a reason: the agency sees it.");
        if (row.Status is "RefundDue" or "Refunded") throw new AppException("This booking is already cancelled.");
        if (row.BookingNumber != null && row.RemoteCancelledAt == null)
        {
            try { await CancelRemoteAsync(row); }
            catch (AppException ex) { throw new AppException($"Airportzo did not cancel booking {row.BookingNumber}: {ex.Message}"); }
            await db.SaveChangesAsync();
        }
        await CancelForRefundAsync(bookingId, r.Note.Trim());
    }

    public async Task AdminRefundedAsync(int bookingId, AirportRefundRequest r)
    {
        var row = await db.AirportzoBookings.FirstOrDefaultAsync(x => x.BookingId == bookingId) ?? throw new AppException("Not found", 404);
        if (row.Status != "RefundDue") throw new AppException("No refund is due on this booking.");
        var reference = Clip(r.Reference, 100) ?? throw new AppException("Enter the refund reference (gateway refund ID or bank UTR).");
        var b = await db.Bookings.FirstAsync(x => x.Id == bookingId);
        row.Status = "Refunded"; row.RefundedAt = DateTime.UtcNow; row.RefundReference = reference; row.UpdatedAt = DateTime.UtcNow;
        b.RefundedAt = DateTime.UtcNow; b.RefundReference = reference;
        await notify.NotifyAsync(b.BuyerId, "booking.refund", "Refund sent", $"{b.Reference}: Marketplace4Travel sent your refund (ref {reference}).", "/app/cancellations");
        await db.SaveChangesAsync();
    }
}

[ApiController]
[Authorize]
[Route("api/airportzo")]
public class AirportzoController(AirportzoService svc) : ControllerBase
{
    private bool Admin => User.IsInRole(nameof(UserRole.Admin));

    [HttpPost("eticket"), RequestSizeLimit(UploadGuard.RequestLimit)]
    public Task<AzUploadDto> Upload(IFormFile? file, [FromServices] UploadGuard guard) => svc.UploadETicketAsync(User.UserId(), file, guard);
    [HttpPost("book")] public Task<AirportBookResultDto> Book(AzBookRequest r) => svc.BookAsync(User.UserId(), r);
    [HttpGet("bookings/{id:int}")] public Task<AzStatusDto> Status(int id) => svc.StatusAsync(id, User.UserId(), Admin);
    [HttpPost("bookings/{id:int}/send")] public Task<AzStatusDto> Send(int id) => svc.ResendAsync(id, User.UserId(), false);
    [HttpPost("bookings/{id:int}/check")] public Task<AzStatusDto> Check(int id) => svc.CheckStatusAsync(id, User.UserId(), Admin);
}

/// <summary>The flight e-ticket link given to Airportzo: no login, the long random token is the key; rate limited; expires 14 days after the service.</summary>
[ApiController]
[AllowAnonymous]
[Route("api/airport/eticket")]
public class AirportzoETicketController(AirportzoService svc) : ControllerBase
{
    [HttpGet("{token}"), EnableRateLimiting("auth")]
    public async Task<IActionResult> Get(string token)
    {
        var (bytes, type, name) = await svc.ETicketAsync(token);
        Response.Headers["Cache-Control"] = "no-store";
        Response.Headers["X-Robots-Tag"] = "noindex";
        return File(bytes, type, name);
    }
}

[ApiController]
[Route("api/admin/airportzo")]
[Authorize(Roles = nameof(UserRole.Admin))]
public class AdminAirportzoController(AirportzoService svc, AppDbContext db) : ControllerBase
{
    [HttpGet("mp4")] public Task<AzMp4Dto> Mp4() => svc.Mp4Async();
    [HttpPut("mp4")]
    public async Task<AzMp4Dto> SaveMp4(AzMp4Request r) { await SuperAdminOnly.CheckAsync(db, User); return await svc.SaveMp4Async(r); }
    [HttpPost("mp4/test")]
    public async Task<SupplierTestDto> Test(AirportTestRequest r) { await SuperAdminOnly.CheckAsync(db, User); return await svc.TestMp4Async(r); }
    [HttpGet("bookings")] public Task<List<AzAdminBookingDto>> Bookings() => svc.AdminBookingsAsync();
    [HttpPost("bookings/{id:int}/send")] public Task<AzStatusDto> Send(int id) => svc.ResendAsync(id, User.UserId(), true);
    [HttpPost("bookings/{id:int}/check")] public Task<AzStatusDto> Check(int id) => svc.CheckStatusAsync(id, User.UserId(), true);
    [HttpPost("bookings/{id:int}/cancel")]
    public async Task<IActionResult> Cancel(int id, AirportRefundRequest r) { await svc.AdminCancelAsync(id, r); return Ok(new { message = "Cancelled. The refund is now due if it was paid." }); }
    [HttpPost("bookings/{id:int}/refunded")]
    public async Task<IActionResult> Refunded(int id, AirportRefundRequest r) { await svc.AdminRefundedAsync(id, r); return Ok(new { message = "Marked refunded." }); }
}
