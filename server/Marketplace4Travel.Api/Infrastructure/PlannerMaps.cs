using System.Globalization;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Marketplace4Travel.Api.Data;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>A real place on the planner: from Google Places (API New), the simulated stand-in (tests) or our own place list.</summary>
public record PlanPlace(string Id, string Name, double Lat, double Lng, string? Address = null, double? Rating = null, int? Ratings = null,
    string? Type = null, string? PriceLevel = null, string? MapsUrl = null, string Source = "list");

/// <summary>One drive between two points: km, minutes and (Google) the road line as an encoded polyline.</summary>
public record PlanLeg(double Km, int Minutes);
public record PlanRoute(List<int> Order, List<PlanLeg> Legs, string? Polyline, string Source);

/// <summary>
/// AI Travel Planner maps (owner, 27 Nov 2026): places and routes. The server alone calls Google with the SERVER key
/// (Places API (New) searchText / searchNearby / place details, Routes API computeRoutes with optimizeWaypointOrder), with field masks
/// and a 24 h memory cache. Every Google call counts against the Google Maps daily limit (Keys &amp; Gateways) and the planner's own limit.
/// No key, switched off or a limit reached: our own place list (cities, airports, stations, areas) and straight line × road factor
/// distances, and the screen says results are limited. `Planner:GoogleSimulated=true` (tests) answers with stable made-up places
/// near the asked point ("source": simulated), never a real Google call.
/// </summary>
public class PlannerMaps(GoogleMapsService google, IHttpClientFactory http, IMemoryCache cache, IConfiguration config, AppDbContext db, ILogger<PlannerMaps> log)
{
    public const double RoadFactor = 1.3;
    public const double AvgKmh = 45;
    private const string PlaceMask = "places.id,places.displayName,places.formattedAddress,places.location,places.rating,places.userRatingCount,places.primaryType,places.priceLevel,places.googleMapsUri";
    private const string DetailMask = "id,displayName,formattedAddress,location,rating,userRatingCount,primaryType,priceLevel,googleMapsUri";
    private const string RouteMask = "routes.distanceMeters,routes.duration,routes.legs.distanceMeters,routes.legs.duration,routes.optimizedIntermediateWaypointIndex,routes.polyline.encodedPolyline";

    public bool Simulated => config.GetValue("Planner:GoogleSimulated", false);
    /// <summary>True once a search or route this request fell back to our own list (no key / off / limit).</summary>
    public bool Limited { get; private set; }

    /// <summary>"google", "simulated" or "list" for the next call (the Google key is taken and counted only when a call is really made).</summary>
    public async Task<string> ModeAsync()
    {
        if (Simulated) return "simulated";
        var s = await PlannerSettingsStore.GetAsync(db, cache);
        if (!s.Google) return "list";
        return await google.ServerKeyAsync() != null ? "google" : "list";
    }

    /// <summary>One counted Google call: the planner's own daily limit, then the shared Google daily limit. Null = use the free list.</summary>
    private async Task<string?> KeyAsync()
    {
        var s = await PlannerSettingsStore.GetAsync(db, cache);
        if (!s.Google && !Simulated) return null;
        var today = DateTime.UtcNow.Date;
        if (s.GoogleDailyLimit > 0 && await db.PlannerUsages.CountAsync(u => u.Kind == "google" && u.At >= today) >= s.GoogleDailyLimit) return null;
        // The simulated stand-in (tests) is counted like Google against the planner's own limit, never the shared Google counter.
        var key = Simulated ? "simulated" : await google.UseKeyAsync();
        if (key == null) return null;
        db.PlannerUsages.Add(new PlannerUsage { Kind = "google", Channel = "server" });
        await db.SaveChangesAsync();
        return key;
    }

    private void Remember(IEnumerable<PlanPlace> places) { foreach (var p in places) cache.Set("planner:pl:" + p.Id, p, TimeSpan.FromHours(24)); }
    public PlanPlace? Known(string? id) => id != null && cache.TryGetValue("planner:pl:" + id, out PlanPlace? p) ? p : null;

    // ---------------- Cities / bases ----------------
    /// <summary>A town or city: our own list first (free), then the world airport cities, then one Google / simulated text search.</summary>
    public async Task<PlanPlace?> CityAsync(string? name)
    {
        name = (name ?? "").Trim();
        if (name.Length < 2 || name.Length > 120) return null;
        var p = Places.Find(name);
        if (p != null && (p.Kind == "City" || p.Name.Equals(name, StringComparison.OrdinalIgnoreCase)))
            return Mem(new PlanPlace("list:" + p.Name, p.Name, p.Lat, p.Lng, string.Join(", ", new[] { p.City != p.Name ? p.City : null, p.State, p.Country }.Where(x => !string.IsNullOrEmpty(x))), Type: p.Kind.ToLowerInvariant()));
        // A state or country ("Kerala", "Goa"): its first city with a position.
        var st = Places.Tree.SelectMany(c => c.States.Select(s => (s, c))).FirstOrDefault(x => x.s.Name.Equals(name, StringComparison.OrdinalIgnoreCase));
        if (st.s != null) foreach (var c in st.s.Cities) if (Places.Find(c) is { } cp) return Mem(new PlanPlace("list:" + cp.Name, cp.Name, cp.Lat, cp.Lng, $"{st.s.Name}, {st.c.Name}", Type: "city"));
        var loc = PlaceLocateController.Locate(name);
        if (loc.Lat != null && loc.Lng != null) return Mem(new PlanPlace("list:" + name, loc.City ?? name, loc.Lat.Value, loc.Lng.Value, loc.Country, Type: "city"));
        if (p != null) return Mem(new PlanPlace("list:" + p.Name, p.Name, p.Lat, p.Lng, p.City, Type: p.Kind.ToLowerInvariant()));
        var (found, _) = await SearchAsync(name, null, 0, null, 1);
        return found.FirstOrDefault();
    }

    private PlanPlace Mem(PlanPlace p) { Remember([p]); return p; }

    // ---------------- Places search ----------------
    /// <summary>Kinds the screens offer → Google place types (the text search keeps the word when Google has no type for it).</summary>
    public static readonly Dictionary<string, (string? Type, string Words)> Kinds = new(StringComparer.OrdinalIgnoreCase)
    {
        ["hotel"] = ("lodging", "hotel"), ["attraction"] = ("tourist_attraction", "tourist attraction"), ["restaurant"] = ("restaurant", "restaurant"),
        ["park"] = ("park", "park"), ["museum"] = ("museum", "museum"), ["waterfall"] = (null, "waterfall"), ["viewpoint"] = (null, "viewpoint"),
        ["beach"] = (null, "beach"), ["temple"] = ("hindu_temple", "temple"), ["family"] = ("amusement_park", "family attraction"), ["shopping"] = ("shopping_mall", "shopping"),
        ["break"] = ("cafe", "cafe"), ["activity"] = ("tourist_attraction", "activity"), ["fuel"] = ("gas_station", "petrol pump"),
    };

    /// <summary>Text search near a point (radius km, 0 = anywhere). Results are remembered for 24 h so a place added later is the one Google gave.</summary>
    public async Task<(List<PlanPlace> Places, string Source)> SearchAsync(string query, (double Lat, double Lng)? near, double radiusKm, string? type, int max)
    {
        query = Regex.Replace((query ?? "").Trim(), @"\s+", " ");
        if (query.Length < 2) return ([], "list");
        if (query.Length > 150) query = query[..150];
        max = Math.Clamp(max, 1, 10);
        var mode = await ModeAsync();
        var ck = FormattableString.Invariant($"planner:q:{mode}:{query.ToLowerInvariant()}:{near?.Lat:0.00}:{near?.Lng:0.00}:{radiusKm:0}:{type}:{max}");
        if (cache.TryGetValue(ck, out List<PlanPlace>? hit) && hit != null) return (hit, mode);
        List<PlanPlace>? list = null;
        if (mode == "simulated") list = await KeyAsync() != null ? Simulate(query, near, radiusKm, type, max) : null;
        else if (mode == "google" && await KeyAsync() is { } key) list = await GoogleTextAsync(key, query, near, radiusKm, type, max);
        if (list == null) { mode = "list"; Limited = true; list = FromList(query, near, radiusKm, max); }
        Remember(list);
        if (mode != "list") cache.Set(ck, list, TimeSpan.FromHours(24)); // a fallback is not kept under the Google / simulated key
        return (list, mode);
    }

    /// <summary>Places of a kind around a point (Places searchNearby; a kind without a Google type uses a text search).</summary>
    public async Task<(List<PlanPlace> Places, string Source)> NearbyAsync(double lat, double lng, double radiusKm, string kind, int max)
    {
        var (type, words) = Kinds.TryGetValue(kind, out var k) ? k : (null, kind);
        if (type == null) return await SearchAsync(words, (lat, lng), radiusKm, null, max);
        var mode = await ModeAsync();
        var ck = FormattableString.Invariant($"planner:n:{mode}:{lat:0.00}:{lng:0.00}:{radiusKm:0}:{type}:{max}");
        if (cache.TryGetValue(ck, out List<PlanPlace>? hit) && hit != null) return (hit, mode);
        List<PlanPlace>? list = null;
        if (mode == "simulated") list = await KeyAsync() != null ? Simulate(words, (lat, lng), radiusKm, type, max) : null;
        else if (mode == "google" && await KeyAsync() is { } key) list = await GoogleNearbyAsync(key, lat, lng, radiusKm, type, max);
        if (list == null) { mode = "list"; Limited = true; list = FromList(words, (lat, lng), radiusKm, max); }
        Remember(list);
        if (mode != "list") cache.Set(ck, list, TimeSpan.FromHours(24));
        return (list, mode);
    }

    /// <summary>A place by its id: remembered from a search, our own list, else Google place details. Null = not a real place we know.</summary>
    public async Task<PlanPlace?> ResolveIdAsync(string? id)
    {
        if (string.IsNullOrWhiteSpace(id) || id.Length > 300) return null;
        if (Known(id) is { } k) return k;
        if (id.StartsWith("list:"))
        {
            var name = id[5..];
            if (Places.Find(name) is { } p) return Mem(new PlanPlace(id, p.Name, p.Lat, p.Lng, p.City, Type: p.Kind.ToLowerInvariant()));
            var loc = PlaceLocateController.Locate(name);
            return loc.Lat != null && loc.Lng != null ? Mem(new PlanPlace(id, loc.City ?? name, loc.Lat.Value, loc.Lng.Value, loc.Country, Type: "city")) : null;
        }
        if (id.StartsWith("sim:")) return null; // simulated places live only in the cache
        if (!Regex.IsMatch(id, @"^[A-Za-z0-9_\-]{10,300}$")) return null;
        if (Simulated || await KeyAsync() is not { } key) return null;
        try
        {
            using var req = new HttpRequestMessage(HttpMethod.Get, $"https://places.googleapis.com/v1/places/{Uri.EscapeDataString(id)}?languageCode=en");
            req.Headers.Add("X-Goog-Api-Key", key); req.Headers.Add("X-Goog-FieldMask", DetailMask);
            using var res = await http.CreateClient("maps").SendAsync(req);
            if (!res.IsSuccessStatusCode) return null;
            var o = await res.Content.ReadFromJsonAsync<JsonObject>();
            return o == null ? null : FromGoogle(o) is { } g ? Mem(g) : null;
        }
        catch (Exception e) { log.LogWarning(e, "Planner: Google place details failed"); return null; }
    }

    private async Task<List<PlanPlace>?> GoogleTextAsync(string key, string query, (double Lat, double Lng)? near, double radiusKm, string? type, int max)
    {
        var body = new JsonObject { ["textQuery"] = query, ["pageSize"] = max, ["languageCode"] = "en" };
        if (near is { } n && radiusKm > 0)
            body["locationBias"] = new JsonObject { ["circle"] = new JsonObject { ["center"] = new JsonObject { ["latitude"] = n.Lat, ["longitude"] = n.Lng }, ["radius"] = Math.Min(50000, radiusKm * 1000) } };
        if (type != null) body["includedType"] = type;
        return await PostPlacesAsync(key, "https://places.googleapis.com/v1/places:searchText", body);
    }

    private async Task<List<PlanPlace>?> GoogleNearbyAsync(string key, double lat, double lng, double radiusKm, string type, int max)
    {
        var body = new JsonObject
        {
            ["includedTypes"] = new JsonArray(type), ["maxResultCount"] = max, ["rankPreference"] = "POPULARITY", ["languageCode"] = "en",
            ["locationRestriction"] = new JsonObject { ["circle"] = new JsonObject { ["center"] = new JsonObject { ["latitude"] = lat, ["longitude"] = lng }, ["radius"] = Math.Clamp(radiusKm * 1000, 500, 50000) } },
        };
        return await PostPlacesAsync(key, "https://places.googleapis.com/v1/places:searchNearby", body);
    }

    private async Task<List<PlanPlace>?> PostPlacesAsync(string key, string url, JsonObject body)
    {
        try
        {
            using var req = new HttpRequestMessage(HttpMethod.Post, url) { Content = JsonContent.Create(body) };
            req.Headers.Add("X-Goog-Api-Key", key); req.Headers.Add("X-Goog-FieldMask", PlaceMask);
            using var res = await http.CreateClient("maps").SendAsync(req);
            var o = await res.Content.ReadFromJsonAsync<JsonObject>();
            if (!res.IsSuccessStatusCode) { log.LogWarning("Planner: Google Places answered {Status}: {Message}", (int)res.StatusCode, o?["error"]?["message"]); return null; }
            return (o?["places"] as JsonArray ?? []).OfType<JsonObject>().Select(FromGoogle).OfType<PlanPlace>().ToList();
        }
        catch (Exception e) { log.LogWarning(e, "Planner: Google Places failed"); return null; }
    }

    private static PlanPlace? FromGoogle(JsonObject p)
    {
        var id = p["id"]?.GetValue<string>();
        var name = p["displayName"]?["text"]?.GetValue<string>();
        var lat = p["location"]?["latitude"]?.GetValue<double>(); var lng = p["location"]?["longitude"]?.GetValue<double>();
        if (id == null || name == null || lat == null || lng == null) return null;
        return new PlanPlace(id, Cut(name, 150), lat.Value, lng.Value, p["formattedAddress"]?.GetValue<string>() is { } a ? Cut(a, 250) : null,
            p["rating"]?.GetValue<double>(), p["userRatingCount"]?.GetValue<int>(), p["primaryType"]?.GetValue<string>(), p["priceLevel"]?.GetValue<string>(),
            p["googleMapsUri"]?.GetValue<string>() is { } u && u.StartsWith("https://") ? Cut(u, 300) : null, "google");
    }

    private static string Cut(string s, int n) => s.Length <= n ? s : s[..n];

    // ---------------- Our own list (no key / limit) ----------------
    private static List<PlanPlace> FromList(string query, (double Lat, double Lng)? near, double radiusKm, int max)
    {
        var words = Regex.Split(query.ToLowerInvariant(), @"[^a-z0-9]+").Where(w => w.Length >= 3 && w is not ("near" or "the" or "and" or "hotel" or "hotels")).ToList();
        // Town names say where, not what ("waterfall near Munnar" must not find Munnar itself).
        var cities = CityWords;
        if (words.Any(w => !cities.Contains(w))) words = words.Where(w => !cities.Contains(w)).ToList();
        if (words.Count == 0) return [];
        var r = radiusKm > 0 ? radiusKm : 20000;
        return Places.Points
            .Where(p => words.Any(w => p.Name.ToLowerInvariant().Contains(w) || p.City.ToLowerInvariant() == w))
            .Select(p => (p, km: near is { } n ? Places.Km(n.Lat, n.Lng, p.Lat, p.Lng) : 0))
            .Where(x => x.km <= r).OrderBy(x => x.p.Kind == "City" ? 1 : 0).ThenBy(x => x.km).Take(max)
            .Select(x => new PlanPlace("list:" + x.p.Name, x.p.Name, x.p.Lat, x.p.Lng, string.Join(", ", new[] { x.p.City != x.p.Name ? x.p.City : null, x.p.State, x.p.Country }.Where(s => !string.IsNullOrEmpty(s))), Type: x.p.Kind.ToLowerInvariant()))
            .ToList();
    }

    private static HashSet<string>? _cityWords;
    private static HashSet<string> CityWords => _cityWords ??= Places.Points.Where(p => p.Kind == "City").SelectMany(p => Regex.Split(p.Name.ToLowerInvariant(), @"[^a-z0-9]+")).Where(w => w.Length >= 3).ToHashSet();

    // ---------------- Simulated Google (tests) ----------------
    private static readonly string[] Suffix = ["", " II", " III", " IV", " V", " VI", " VII", " VIII", " IX", " X"];
    private static List<PlanPlace> Simulate(string query, (double Lat, double Lng)? near, double radiusKm, string? type, int max)
    {
        var center = near ?? (Places.Find(query) is { } f ? (f.Lat, f.Lng) : (20.6, 78.9));
        var town = Places.Nearest(center.Lat, center.Lng, 200)?.City ?? "Sample";
        // "waterfall near Munnar" → "Munnar Waterfall"; "budget hotel in Kochi" → "Kochi Budget Hotel".
        var core = Regex.Replace(query, @"\b(near|in|at|around|along|the|of)\b.*$", "", RegexOptions.IgnoreCase).Trim();
        if (core.Length == 0) core = query;
        core = string.Join(' ', core.Split(' ', StringSplitOptions.RemoveEmptyEntries).Where(w => !w.Equals(town, StringComparison.OrdinalIgnoreCase))
            .Select(w => char.ToUpperInvariant(w[0]) + w[1..]));
        if (core.Length == 0) core = "Point";
        var h = Fnv(query.ToLowerInvariant() + FormattableString.Invariant($"{center.Lat:0.0},{center.Lng:0.0}"));
        var spread = Math.Clamp(radiusKm > 0 ? radiusKm * 0.6 : 15, 2, 25);
        var list = new List<PlanPlace>();
        for (var i = 0; i < max; i++)
        {
            var ang = ((h + (uint)i * 97u) % 360) * Math.PI / 180;
            var km = 1.5 + ((h >> 4) + (uint)i * 37u) % (uint)(spread * 10) / 10.0;
            var lat = center.Lat + km / 111.0 * Math.Cos(ang);
            var lng = center.Lng + km / (111.0 * Math.Max(0.2, Math.Cos(center.Lat * Math.PI / 180))) * Math.Sin(ang);
            var name = $"{town} {core}{Suffix[i % Suffix.Length]}";
            list.Add(new PlanPlace($"sim:{Fnv(name + lat.ToString("0.000", CultureInfo.InvariantCulture)):x8}", name, Math.Round(lat, 5), Math.Round(lng, 5),
                $"{i + 1} Sample Road, {town}", Math.Round(3.9 + (h + (uint)i) % 10 / 10.0, 1), 50 + (int)((h + (uint)i * 13u) % 900),
                type ?? "tourist_attraction", type == "lodging" ? (core.Contains("Budget", StringComparison.OrdinalIgnoreCase) ? "PRICE_LEVEL_INEXPENSIVE" : core.Contains("Luxury", StringComparison.OrdinalIgnoreCase) || core.Contains("Premium", StringComparison.OrdinalIgnoreCase) ? "PRICE_LEVEL_EXPENSIVE" : "PRICE_LEVEL_MODERATE") : null,
                null, "simulated"));
        }
        return list;
    }

    private static uint Fnv(string s) { uint h = 2166136261; foreach (var c in s) { h ^= c; h *= 16777619; } return h; }

    // ---------------- Routes ----------------
    public static PlanLeg Estimate(PlanPlace a, PlanPlace b)
    {
        var km = Places.Km(a.Lat, a.Lng, b.Lat, b.Lng) * RoadFactor;
        return new PlanLeg(Math.Round(km, 1), (int)Math.Round(km / AvgKmh * 60));
    }

    /// <summary>
    /// The drive through the points in order (first = start, last = end). optimize = the stops in between may be reordered
    /// (Routes API optimizeWaypointOrder; without Google: nearest next stop). Order = the new order of the stops in between.
    /// </summary>
    public async Task<PlanRoute> RouteAsync(List<PlanPlace> pts, bool optimize)
    {
        var mid = Math.Max(0, pts.Count - 2);
        var order = Enumerable.Range(0, mid).ToList();
        if (pts.Count < 2) return new PlanRoute(order, [], null, "list");
        var mode = await ModeAsync();
        if (mode == "google" && pts.Count <= 27)
        {
            var ck = "planner:r:" + string.Join("|", pts.Select(p => FormattableString.Invariant($"{p.Lat:0.0000},{p.Lng:0.0000}"))) + (optimize ? ":o" : "");
            if (cache.TryGetValue(ck, out PlanRoute? hit) && hit != null) return hit;
            if (await KeyAsync() is { } key && await GoogleRouteAsync(key, pts, optimize && mid > 1) is { } r) { cache.Set(ck, r, TimeSpan.FromHours(24)); return r; }
        }
        if (mode != "simulated") Limited = true;
        if (optimize && mid > 1)
        {
            // Nearest next stop from the start, the end kept last.
            var left = new List<int>(order); order = [];
            var at = pts[0];
            while (left.Count > 0)
            {
                var next = left.OrderBy(i => Places.Km(at.Lat, at.Lng, pts[i + 1].Lat, pts[i + 1].Lng)).First();
                order.Add(next); left.Remove(next); at = pts[next + 1];
            }
        }
        if (optimize && mid > 1)
        {
            double Cost(List<int> o) { var q = new List<PlanPlace> { pts[0] }; q.AddRange(o.Select(i => pts[i + 1])); q.Add(pts[^1]); return q.Zip(q.Skip(1), (a, b) => Places.Km(a.Lat, a.Lng, b.Lat, b.Lng)).Sum(); }
            var given = Enumerable.Range(0, mid).ToList();
            if (Cost(given) < Cost(order)) order = given;
            for (var improved = true; improved;)
            {
                improved = false;
                for (var i = 0; i < mid - 1; i++)
                    for (var j = i + 1; j < mid; j++)
                    {
                        var c = new List<int>(order); c.Reverse(i, j - i + 1);
                        if (Cost(c) + 0.01 < Cost(order)) { order = c; improved = true; }
                    }
            }
        }
        var seq = new List<PlanPlace> { pts[0] }; seq.AddRange(order.Select(i => pts[i + 1])); seq.Add(pts[^1]);
        var legs = seq.Zip(seq.Skip(1), Estimate).ToList();
        return new PlanRoute(order, legs, null, mode == "simulated" ? "simulated" : "estimate");
    }

    private async Task<PlanRoute?> GoogleRouteAsync(string key, List<PlanPlace> pts, bool optimize)
    {
        JsonObject Wp(PlanPlace p) => new() { ["location"] = new JsonObject { ["latLng"] = new JsonObject { ["latitude"] = p.Lat, ["longitude"] = p.Lng } } };
        var body = new JsonObject
        {
            ["origin"] = Wp(pts[0]), ["destination"] = Wp(pts[^1]), ["travelMode"] = "DRIVE", ["polylineQuality"] = "OVERVIEW",
            ["intermediates"] = new JsonArray(pts.Skip(1).Take(pts.Count - 2).Select(p => (JsonNode)Wp(p)).ToArray()),
            ["optimizeWaypointOrder"] = optimize,
        };
        try
        {
            using var req = new HttpRequestMessage(HttpMethod.Post, "https://routes.googleapis.com/directions/v2:computeRoutes") { Content = JsonContent.Create(body) };
            req.Headers.Add("X-Goog-Api-Key", key); req.Headers.Add("X-Goog-FieldMask", RouteMask);
            using var res = await http.CreateClient("maps").SendAsync(req);
            var o = await res.Content.ReadFromJsonAsync<JsonObject>();
            if (!res.IsSuccessStatusCode || o?["routes"]?[0] is not JsonObject route) { log.LogWarning("Planner: Google Routes answered {Status}: {Message}", (int)res.StatusCode, o?["error"]?["message"]); return null; }
            var mid = pts.Count - 2;
            var order = (route["optimizedIntermediateWaypointIndex"] as JsonArray)?.Select(x => x!.GetValue<int>()).Where(i => i >= 0 && i < mid).ToList();
            if (order == null || order.Count != mid) order = Enumerable.Range(0, mid).ToList();
            static int Sec(JsonNode? d) => int.TryParse((d?.GetValue<string>() ?? "0s").TrimEnd('s'), NumberStyles.Integer, CultureInfo.InvariantCulture, out var s) ? s : 0;
            var legs = (route["legs"] as JsonArray ?? []).OfType<JsonObject>()
                .Select(l => new PlanLeg(Math.Round((l["distanceMeters"]?.GetValue<int>() ?? 0) / 1000.0, 1), (int)Math.Round(Sec(l["duration"]) / 60.0))).ToList();
            if (legs.Count != pts.Count - 1) return null;
            return new PlanRoute(order, legs, route["polyline"]?["encodedPolyline"]?.GetValue<string>(), "google");
        }
        catch (Exception e) { log.LogWarning(e, "Planner: Google Routes failed"); return null; }
    }
}
