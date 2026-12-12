using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using Marketplace4Travel.Api.Domain;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>
/// STSNP hotels: the owner's own OTA hotel search as a hotel price API (owner: "STSNP has a hotel API", on the office network for now).
/// Same login as STSNP flights. Like for like: the listing's own hotel (looked up by name, matched to the listing's city), one room,
/// 2 adults, one night from the listing's date. The supplier behind the fare is never shown.
/// </summary>
public partial class MarketPriceService
{
    public const string StsnpHotelDefaultUrl = "http://192.168.0.24/OTA_HOTEL";
    public const string StsnpHotelDefaultLoginUrl = "http://192.168.0.24/TENANT_SERVICE/api/user/auth/login";
    public const string StsnpHotelDefaultLoginBody = "{\"tenantCode\":\"{tenant}\",\"username\":\"{username}\",\"password\":\"{password}\",\"ipAddress\":\"\",\"deviceId\":\"marketplace4travel\",\"platform\":\"web\",\"fcmToken\":\"\",\"environment\":\"Web\"}";

    private static string NormName(string? s) => System.Text.RegularExpressions.Regex.Replace((s ?? "").ToLowerInvariant().Replace("&", " and "), @"[^a-z0-9]+", " ").Trim();

    private async Task<(HttpStatusCode Status, JsonElement? Body, string? Error)> StsnpHotelCallAsync(HttpMethod method, string url, string token, object? body, CancellationToken ct)
    {
        using var cts = CancellationTokenSource.CreateLinkedTokenSource(ct);
        cts.CancelAfter(TimeSpan.FromSeconds(StsnpWaitSeconds));
        using var req = new HttpRequestMessage(method, url);
        if (body != null) req.Content = new StringContent(JsonSerializer.Serialize(body), Encoding.UTF8, "application/json");
        req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        try
        {
            using var res = await http.CreateClient("stsnp").SendAsync(req, cts.Token);
            var text = await res.Content.ReadAsStringAsync(cts.Token);
            if (!res.IsSuccessStatusCode) return (res.StatusCode, null, text.Length > 200 ? text[..200] : text.Trim());
            using var doc = JsonDocument.Parse(text);
            return (res.StatusCode, doc.RootElement.Clone(), null);
        }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested) { return (HttpStatusCode.RequestTimeout, null, $"no answer within {StsnpWaitSeconds} seconds"); }
    }

    /// <summary>A call that logs in again once when the token was refused.</summary>
    private async Task<(HttpStatusCode Status, JsonElement? Body, string? Error)> StsnpHotelAsync(PriceProvider p, StsnpConfig c, HttpMethod method, string path, object? body, CancellationToken ct)
    {
        var url = p.UrlTemplate!.TrimEnd('/') + path;
        var r = await StsnpHotelCallAsync(method, url, await StsnpTokenAsync(p, c, false, ct), body, ct);
        if (r.Status == HttpStatusCode.Unauthorized) r = await StsnpHotelCallAsync(method, url, await StsnpTokenAsync(p, c, true, ct), body, ct);
        return r;
    }

    private static double Km(double lat1, double lon1, double lat2, double lon2)
    {
        double R(double d) => d * Math.PI / 180;
        var a = Math.Pow(Math.Sin(R(lat2 - lat1) / 2), 2) + Math.Cos(R(lat1)) * Math.Cos(R(lat2)) * Math.Pow(Math.Sin(R(lon2 - lon1) / 2), 2);
        return 6371 * 2 * Math.Asin(Math.Sqrt(a));
    }

    private async Task FetchStsnpHotelAsync(PriceProvider p, MarketLookup l, MarketPriceQuote q, CancellationToken ct, Action<string>? raw = null)
    {
        var c = StsnpOf(p);
        var f = l.Fields;
        var hotel = f.GetValueOrDefault("hotel") ?? ""; var city = f.GetValueOrDefault("city") ?? "";
        var log = new StringBuilder();

        // 1. Where the city is (to tell same-named hotels apart).
        double? cityLat = null, cityLon = null;
        if (city.Length > 1)
        {
            var (_, cb, _) = await StsnpHotelAsync(p, c, HttpMethod.Get, $"/api/v1/hotels/autocomplete?q={Uri.EscapeDataString(city)}&limit=10", null, ct);
            if (cb is { ValueKind: JsonValueKind.Array } cities)
            {
                var hit = cities.EnumerateArray().FirstOrDefault(x => Str(x, "searchType")?.Equals("CITY", StringComparison.OrdinalIgnoreCase) == true);
                if (hit.ValueKind == JsonValueKind.Object) { cityLat = Dbl(hit, "latitude"); cityLon = Dbl(hit, "longitude"); log.AppendLine($"City: {Str(hit, "fullLocation")}"); }
            }
        }

        // 2. The hotel by name: same name, in the listing's city (by address, else within 60 km of the city).
        var (st, hb, err) = await StsnpHotelAsync(p, c, HttpMethod.Get, $"/api/v1/hotels/autocomplete?q={Uri.EscapeDataString(hotel)}&limit=15", null, ct);
        if (hb is not { ValueKind: JsonValueKind.Array } found) { q.Error = $"STSNP hotel lookup failed ({(int)st}){(string.IsNullOrWhiteSpace(err) ? "." : ": " + err)}"; raw?.Invoke(log.ToString()); return; }
        var want = NormName(hotel); var cityN = NormName(city);
        var candidates = found.EnumerateArray()
            .Where(x => Str(x, "searchType")?.Equals("HOTEL", StringComparison.OrdinalIgnoreCase) == true && x.TryGetProperty("masterHotelID", out _))
            .Select(x =>
            {
                var name = NormName(Str(x, "displayName"));
                var nameOk = name == want || name.Contains(want) || want.Contains(name);
                var loc = NormName(Str(x, "fullLocation"));
                var lat = Dbl(x, "latitude"); var lon = Dbl(x, "longitude");
                double? km = cityLat != null && lat is { } la && lon is { } lo && (la != 0 || lo != 0) ? Km(cityLat.Value, cityLon!.Value, la, lo) : null;
                var placeOk = (cityN.Length > 0 && loc.Contains(cityN)) || km is < 60;
                return (x, nameOk, placeOk, km, id: x.GetProperty("masterHotelID").GetInt64());
            })
            .Where(x => x.nameOk && (x.placeOk || cityN.Length == 0))
            .OrderBy(x => x.km ?? 9999).Take(3).ToList();
        log.AppendLine($"Hotel matches: {(candidates.Count == 0 ? "none" : string.Join(", ", candidates.Select(x => $"{Str(x.x, "fullLocation")} (#{x.id})")))}");
        if (candidates.Count == 0) { q.Error = $"STSNP has no hotel named \"{hotel}\" in {city}."; raw?.Invoke(log.ToString()); return; }

        // 3. Price for each match (one room, 2 adults, one night); the lowest wins.
        var checkIn = f.GetValueOrDefault("checkin"); var checkOut = f.GetValueOrDefault("checkout");
        decimal? best = null; string? label = null;
        foreach (var cand in candidates)
        {
            var (sst, sb, serr) = await StsnpHotelAsync(p, c, HttpMethod.Post, "/api/v1/hotels/search", new
            {
                searchType = 2, locationCode = Str(cand.x, "supplierLocationID") ?? "", searchTerm = Str(cand.x, "displayName"), masterHotelID = cand.id,
                pageNumber = 1, pageSize = 10, checkIn, checkOut, adults = 2, rooms = 1, includeFare = true, HostSearch = true,
                displayCurrency = l.Currency, guestNationality = "IN",
            }, ct);
            if (sb is not { } body) { log.AppendLine($"Search #{cand.id}: failed ({(int)sst}) {serr}"); continue; }
            if (body.TryGetProperty("note", out var note)) log.AppendLine($"Search #{cand.id}: {note.GetString()?[..Math.Min(400, note.GetString()!.Length)]}");
            if (!body.TryGetProperty("results", out var results) || results.ValueKind != JsonValueKind.Array) continue;
            foreach (var h in results.EnumerateArray())
            {
                if (!h.TryGetProperty("cheapestFare", out var fare) || fare.ValueKind != JsonValueKind.Object || !fare.TryGetProperty("price", out var price)) continue;
                if (Num(price, "totalFare") is not { } v || v <= 0) continue;
                if (best != null && v >= best) continue;
                best = v;
                var room = fare.TryGetProperty("room", out var rm) ? Str(rm, "roomName") : null; var meal = fare.TryGetProperty("room", out var rm2) ? Str(rm2, "mealType") : null;
                label = $"{Str(h, "displayName") ?? hotel}" + (room != null ? $" · {room}" : "") + (meal != null ? $", {meal}" : "");
            }
        }
        raw?.Invoke(log.ToString());
        if (best == null) { q.Error = $"STSNP found {hotel} but no rooms for {checkIn}."; return; }
        q.LowestPrice = Math.Round(best.Value, 0);
        q.Carrier = label;
    }

    private static double? Dbl(JsonElement e, string p) => e.TryGetProperty(p, out var v) && v.ValueKind == JsonValueKind.Number ? v.GetDouble() : null;
}
