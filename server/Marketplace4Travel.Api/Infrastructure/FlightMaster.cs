using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>An airport from the world list: IATA code, name, city, country, IANA time zone and its standard UTC offset (hours).</summary>
public record AirportInfo(string Code, string Name, string City, string Country, string? TimeZone, double? Offset, double? Lat, double? Lng)
{
    /// <summary>The value flight listings and flight search use: "Chennai (MAA)".</summary>
    public string Label => $"{City} ({Code})";
}
public record AirlineInfo(string Code, string Name, string Country);
/// <summary>Day change and duration worked out from both airports' time zones (GMT based).</summary>
public record FlightTiming(int ArrivalDayOffset, int Minutes, string Duration, string? FromZone, string? ToZone, string Note);
/// <summary>
/// One flight of a connecting journey, stored in the listing attributes (<c>legs</c> outbound, <c>returnLegs</c> return) and sent to search,
/// listing and booking screens. Times are local to each airport. Worked out on save: ArriveDayOffset (arrival vs this leg's departure day),
/// DepartDayOffset (this leg's departure vs the previous leg's arrival day), DepartDay / ArriveDay (vs the journey's first day, for "+1" marks),
/// DurationMin (this flight) and LayoverMin (the wait at the airport before this flight).
/// </summary>
public record FlightLeg(string? FlightNumber, string? Airline, string? From, string? To, string? DepartTime, string? ArriveTime,
    int ArriveDayOffset = 0, string? Aircraft = null, int? DepartDayOffset = null, int DepartDay = 0, int ArriveDay = 0, int? DurationMin = null, int? LayoverMin = null);
/// <summary>A journey worked out from its legs: total time, arrival day, stops, and the problems to fix (empty = fine).</summary>
public record JourneyResult(List<FlightLeg> Legs, int Minutes, string Duration, int ArrivalDayOffset, string Stops, List<string> Errors, List<string> Notes);
/// <summary>The listing form asks for a journey check while typing.</summary>
public record JourneyRequest(string? Origin, string? Destination, DateTime? Date, string? FlightNumber, string? Airline, string? Aircraft,
    string? DepartureTime, string? ArrivalTime, List<FlightLeg>? Legs);
/// <summary>Flight details filled from a flight number: an earlier listing on the platform, or the airline from its code.</summary>
public record FlightLookup(string FlightNumber, string? Airline, string? Origin, string? Destination, string? DepartureTime, string? ArrivalTime,
    string? Duration, string? Aircraft, string? ArrivalDayOffset, string Source);

/// <summary>
/// Airport and airline master (owner, 22 Nov 2026: "IATA airport list and airline master ... auto MAA BLR ... if anyone puts the flight no,
/// get it from our DB or market data"). The lists come from the OpenFlights open data (ODbL, openflights.org) with today's names for
/// Indian cities, new airports (Navi Mumbai, Mopa, Noida) and the main carriers corrected; they ship inside the app (Data/Master).
/// </summary>
public static partial class FlightMaster
{
    private record RawAirport(string c, string n, string ci, string co, string? tz, double? o, double? la, double? lo);
    private record RawAirline(string c, string n, string co);

    private static readonly Lazy<Dictionary<string, AirportInfo>> AirportsLazy = new(() =>
        Load<List<RawAirport>>("airports.json").Select(a => new AirportInfo(a.c, a.n, a.ci, a.co, a.tz, a.o, a.la, a.lo)).ToDictionary(a => a.Code));
    private static readonly Lazy<Dictionary<string, AirlineInfo>> AirlinesLazy = new(() =>
        Load<List<RawAirline>>("airlines.json").Select(a => new AirlineInfo(a.c, a.n, a.co)).ToDictionary(a => a.Code));

    public static IReadOnlyDictionary<string, AirportInfo> Airports => AirportsLazy.Value;
    public static IReadOnlyDictionary<string, AirlineInfo> Airlines => AirlinesLazy.Value;

    private static T Load<T>(string file)
    {
        var asm = typeof(FlightMaster).Assembly;
        var name = asm.GetManifestResourceNames().First(n => n.EndsWith(".Master." + file, StringComparison.Ordinal));
        using var s = asm.GetManifestResourceStream(name)!;
        return JsonSerializer.Deserialize<T>(s)!;
    }

    public static AirportInfo? Airport(string? code) => code is { Length: 3 } && Airports.TryGetValue(code.ToUpperInvariant(), out var a) ? a : null;

    /// <summary>"Chennai (MAA)", "MAA", "Chennai Airport (MAA)" → "MAA".</summary>
    public static string? CodeOf(string? place)
    {
        if (string.IsNullOrWhiteSpace(place)) return null;
        var m = CodeInBrackets().Match(place);
        if (m.Success) return m.Groups[1].Value.ToUpperInvariant();
        var t = place.Trim();
        return t.Length == 3 && t.All(char.IsLetter) ? t.ToUpperInvariant() : null;
    }

    /// <summary>Type-ahead: exact code first, then city / airport names starting with the text, then containing it.</summary>
    public static List<AirportInfo> SearchAirports(string? q, int take = 15)
    {
        q = q?.Trim() ?? "";
        if (q.Length == 0) return [];
        var all = Airports.Values;
        var exact = q.Length == 3 && Airports.TryGetValue(q.ToUpperInvariant(), out var e) ? new List<AirportInfo> { e } : [];
        bool Starts(AirportInfo a) => a.City.StartsWith(q, StringComparison.OrdinalIgnoreCase) || a.Name.StartsWith(q, StringComparison.OrdinalIgnoreCase);
        bool Has(AirportInfo a) => a.City.Contains(q, StringComparison.OrdinalIgnoreCase) || a.Name.Contains(q, StringComparison.OrdinalIgnoreCase) || a.Country.Equals(q, StringComparison.OrdinalIgnoreCase);
        var starts = all.Where(a => !exact.Contains(a) && Starts(a)).OrderBy(a => a.Country == "India" ? 0 : 1).ThenBy(a => a.City);
        IEnumerable<AirportInfo> has = q.Length < 3 ? [] : all.Where(a => !exact.Contains(a) && !Starts(a) && Has(a)).OrderBy(a => a.City);
        return exact.Concat(starts).Concat(has).Take(take).ToList();
    }

    /// <summary>"6E 1461", "6e1461", "EK-511" → ("6E", "1461"); null when it doesn't look like a flight number.</summary>
    public static (string Airline, string Number)? SplitFlightNo(string? no)
    {
        if (string.IsNullOrWhiteSpace(no)) return null;
        var m = FlightNo().Match(no.Trim().ToUpperInvariant());
        return m.Success ? (m.Groups[1].Value, m.Groups[2].Value.TrimStart('0') is { Length: > 0 } n ? n : "0") : null;
    }
    public static string? NormalFlightNo(string? no) => SplitFlightNo(no) is { } f ? $"{f.Airline} {f.Number}" : null;

    private static TimeZoneInfo? Zone(AirportInfo a)
    {
        if (a.TimeZone != null)
            try { return TimeZoneInfo.FindSystemTimeZoneById(a.TimeZone); } catch { /* fall back to the fixed offset */ }
        return a.Offset is { } o ? TimeZoneInfo.CreateCustomTimeZone(a.Code, TimeSpan.FromHours(o), a.Code, a.Code) : null;
    }

    /// <summary>
    /// Works out the arrival day (+1 for a night departure landing next morning, +2, or −1 flying west over the date line) and the
    /// duration from both airports' time zones: the shortest flight time that fits (up to 20 hours) is taken. Null when an airport or a
    /// time is unknown.
    /// </summary>
    public static FlightTiming? Timing(string? from, string? to, DateTime? date, string? dep, string? arr)
    {
        var a = Airport(CodeOf(from)); var b = Airport(CodeOf(to));
        if (a == null || b == null || !TimeSpan.TryParse(dep, CultureInfo.InvariantCulture, out var d) || !TimeSpan.TryParse(arr, CultureInfo.InvariantCulture, out var r)) return null;
        var za = Zone(a); var zb = Zone(b);
        if (za == null || zb == null) return null;
        var day = (date ?? DateTime.UtcNow).Date;
        var depUtc = TimeZoneInfo.ConvertTimeToUtc(DateTime.SpecifyKind(day + d, DateTimeKind.Unspecified), za);
        foreach (var off in new[] { 0, 1, -1, 2 })
        {
            var arrUtc = TimeZoneInfo.ConvertTimeToUtc(DateTime.SpecifyKind(day.AddDays(off) + r, DateTimeKind.Unspecified), zb);
            var mins = (int)Math.Round((arrUtc - depUtc).TotalMinutes);
            if (mins is <= 0 or > 20 * 60) continue;
            static string Gmt(TimeZoneInfo z, DateTime at) { var o = z.GetUtcOffset(at); return $"GMT{(o < TimeSpan.Zero ? "-" : "+")}{o:hh\\:mm}"; }
            var note = $"{a.Code} {Gmt(za, depUtc)} → {b.Code} {Gmt(zb, arrUtc)}" + off switch { 1 => ", arrives the next day", 2 => ", arrives 2 days later", -1 => ", arrives the day before (local time)", _ => ", same day" };
            return new FlightTiming(off, mins, $"{mins / 60}h {mins % 60:00}m", za.Id, zb.Id, note);
        }
        return null;
    }

    /// <summary>
    /// Fills a flight from its number: the latest flight listing on the platform with the same number (any seller; schedule facts only,
    /// never prices or PNRs), else just the airline from its code.
    /// </summary>
    public static async Task<FlightLookup?> LookupAsync(AppDbContext db, string? flightNo, string? from, string? to)
    {
        if (SplitFlightNo(flightNo) is not { } f) return null;
        var normal = $"{f.Airline} {f.Number}";
        var fromCode = CodeOf(from); var toCode = CodeOf(to);
        var recent = await db.Inventories.AsNoTracking()
            .Where(i => i.Category == InventoryCategory.Airline && i.SupplierConnectionId == null && i.AttributesJson.Contains(f.Number))
            .OrderByDescending(i => i.UpdatedAt).Take(200).Select(i => new { i.Origin, i.Destination, i.AttributesJson }).ToListAsync();
        var hit = recent.Select(i => (i.Origin, i.Destination, A: JsonNode.Parse(i.AttributesJson) as JsonObject))
            .Where(x => x.A != null && NormalFlightNo((string?)x.A["flightNumber"]) == normal)
            .OrderByDescending(x => (fromCode != null && CodeOf(x.Origin) == fromCode ? 2 : 0) + (toCode != null && CodeOf(x.Destination) == toCode ? 1 : 0))
            .FirstOrDefault();
        var airline = Airlines.TryGetValue(f.Airline, out var al) ? al.Name : null;
        if (hit.A == null)
        {
            // A flight that is one leg of a connecting listing (e.g. EK 354 DXB → SIN after EK 511): its own airports and times.
            var leg = recent.SelectMany(i => (Contracts.Json.ParseObject(i.AttributesJson) is JsonObject o ? new[] { SafeLegs(o[LegsKey]), SafeLegs(o[ReturnLegsKey]) } : [])
                    .SelectMany(x => x ?? []))
                .Where(l => NormalFlightNo(l.FlightNumber) == normal)
                .OrderByDescending(l => (fromCode != null && CodeOf(l.From) == fromCode ? 2 : 0) + (toCode != null && CodeOf(l.To) == toCode ? 1 : 0))
                .FirstOrDefault();
            if (leg != null)
                return new FlightLookup(normal, leg.Airline ?? airline, leg.From, leg.To, leg.DepartTime, leg.ArriveTime,
                    leg.DurationMin is { } m ? Dur(m) : null, leg.Aircraft, DayText(leg.ArriveDayOffset), "An earlier listing with this flight as a connection");
        }
        if (hit.A is { } a)
            return new FlightLookup(normal, (string?)a["airline"] ?? airline, hit.Origin, hit.Destination, (string?)a["departureTime"], (string?)a["arrivalTime"],
                (string?)a["duration"], (string?)a["aircraft"], (string?)a["arrivalDayOffset"], "An earlier listing of this flight on Marketplace4Travel");
        return airline == null ? null : new FlightLookup(normal, airline, null, null, null, null, null, null, null, "Airline from the flight code");
    }

    /// <summary>On save of a flight listing: airline from the flight code, then day change and duration from the time zones when not typed.
    /// With connections (attribute <c>legs</c>, and <c>returnLegs</c> on a round trip) the whole journey is worked out and checked
    /// (<see cref="Journey"/>): stops, duration and arrival day follow the legs; a broken journey is refused.</summary>
    public static void FillAttributes(JsonObject attrs, string? origin, string? destination, DateTime? date, DateTime? returnDate = null)
    {
        if (NormalFlightNo((string?)attrs["flightNumber"]) is { } fn)
        {
            attrs["flightNumber"] = fn;
            if (string.IsNullOrWhiteSpace((string?)attrs["airline"]) && Airlines.TryGetValue(fn[..2], out var al)) attrs["airline"] = al.Name;
        }
        if (Timing(origin, destination, date, (string?)attrs["departureTime"], (string?)attrs["arrivalTime"]) is { } t)
        {
            if (string.IsNullOrWhiteSpace((string?)attrs["arrivalDayOffset"])) attrs["arrivalDayOffset"] = DayText(t.ArrivalDayOffset);
            if (string.IsNullOrWhiteSpace((string?)attrs["duration"])) attrs["duration"] = t.Duration;
        }
        string? S(string k) => attrs[k] is JsonValue v && v.TryGetValue<string>(out var s) && !string.IsNullOrWhiteSpace(s) ? s.Trim() : null;
        ApplyJourney(attrs, LegsKey, "stops", "duration", "arrivalDayOffset", origin, destination, date, S("flightNumber"), S("airline"), S("aircraft"), S("departureTime"), S("arrivalTime"), "");
        if (string.Equals(S("tripType"), "Round trip", StringComparison.OrdinalIgnoreCase))
        {
            // The return flight's airline from its own code (e.g. TG 404 = Thai), else the listing's airline.
            var retNo = NormalFlightNo(S("returnFlightNumber")) ?? S("returnFlightNumber");
            var retAirline = SplitFlightNo(retNo) is { } rf && Airlines.TryGetValue(rf.Airline, out var ra) ? ra.Name : S("airline");
            ApplyJourney(attrs, ReturnLegsKey, "returnStops", "returnDuration", "returnArrivalDayOffset", destination, origin, returnDate ?? date,
                retNo, retAirline, null, S("returnDepartureTime"), S("returnArrivalTime"), "Return: ");
        }
        else attrs.Remove(ReturnLegsKey);
    }

    private static string DayText(int d) => d > 0 ? $"+{d}" : d.ToString(CultureInfo.InvariantCulture);

    // ---------------- Connecting flights (owner, 26 Nov 2026: "build the connection section; need stops, at least 2 connections") ----------------

    public const string LegsKey = "legs", ReturnLegsKey = "returnLegs";
    public const int MaxConnections = 3, MinLayover = 30, MaxLayover = 24 * 60;

    /// <summary>Stops text from the number of connections.</summary>
    public static string StopsText(int connections) => connections <= 0 ? "Non-stop" : connections == 1 ? "1 stop" : $"{connections} stops";

    /// <summary>The legs stored on a listing (a JSON text or array); null when it has no connections.</summary>
    public static List<FlightLeg>? ParseLegs(JsonNode? node)
    {
        try
        {
            var list = node switch
            {
                JsonArray a => a.Deserialize<List<FlightLeg>>(Contracts.Json.Options),
                JsonValue v when v.TryGetValue<string>(out var s) && !string.IsNullOrWhiteSpace(s) => JsonSerializer.Deserialize<List<FlightLeg>>(s, Contracts.Json.Options),
                _ => null,
            };
            return list is { Count: > 1 } ? list : null;
        }
        catch (JsonException) { throw new AppException("The connections could not be read. Please enter them again."); }
    }
    public static List<FlightLeg>? ParseLegs(string? attributesJson, string key = LegsKey) =>
        Contracts.Json.ParseObject(attributesJson) is JsonObject o ? SafeLegs(o[key]) : null;
    private static List<FlightLeg>? SafeLegs(JsonNode? n) { try { return ParseLegs(n); } catch (AppException) { return null; } }

    private static void ApplyJourney(JsonObject attrs, string key, string stopsKey, string durationKey, string dayKey, string? origin, string? destination, DateTime? date,
        string? flightNo, string? airline, string? aircraft, string? dep, string? arr, string prefix)
    {
        var legs = ParseLegs(attrs[key]);
        if (legs == null) { attrs.Remove(key); return; }
        var j = Journey(legs, origin, destination, date, flightNo, airline, aircraft, dep, arr);
        if (j.Errors.Count > 0) throw new AppException(prefix + j.Errors[0]);
        attrs[key] = JsonSerializer.Serialize(j.Legs, Contracts.Json.Options);
        attrs[stopsKey] = j.Stops;
        attrs[durationKey] = j.Duration;
        attrs[dayKey] = DayText(j.ArrivalDayOffset);
    }

    /// <summary>
    /// Works out a journey with connections: leg 1 starts at From with the listing's flight number and departure time, the last leg ends at To
    /// with the listing's arrival time, every other leg runs between via airports. Each leg's times are local to its own airports (time zones
    /// from the master list); the layover at a via airport is the time between landing and the next take-off (the next flight leaves the same
    /// day, or the next day when its time is earlier, unless DepartDayOffset says otherwise) and must be 30 minutes to 24 hours. Errors are
    /// collected (for the form); nothing throws.
    /// </summary>
    public static JourneyResult Journey(List<FlightLeg> input, string? origin, string? destination, DateTime? date,
        string? flightNo, string? airline, string? aircraft, string? dep, string? arr)
    {
        var errors = new List<string>(); var notes = new List<string>();
        static string? T(string? s) => string.IsNullOrWhiteSpace(s) ? null : s.Trim();
        if (input.Count > MaxConnections + 1)
            return new JourneyResult(input, 0, "", 0, StopsText(input.Count - 1), [$"Up to {MaxConnections} connections ({MaxConnections + 1} flights) each way."], notes);
        var legs = input.Select(l => l with { FlightNumber = T(l.FlightNumber), Airline = T(l.Airline), From = T(l.From), To = T(l.To), Aircraft = T(l.Aircraft) }).ToList();
        legs[0] = legs[0] with { From = T(origin) ?? legs[0].From, FlightNumber = T(flightNo) ?? legs[0].FlightNumber, Airline = T(airline) ?? legs[0].Airline,
            DepartTime = T(dep) ?? legs[0].DepartTime, Aircraft = legs[0].Aircraft ?? T(aircraft) };
        legs[^1] = legs[^1] with { To = T(destination) ?? legs[^1].To, ArriveTime = T(arr) ?? legs[^1].ArriveTime };

        var day0 = (date ?? DateTime.UtcNow).Date;
        var outLegs = new List<FlightLeg>();
        DateTime firstDepUtc = default, prevArrUtc = default, prevArrLocal = default;
        AirportInfo? prevTo = null;
        for (var k = 0; k < legs.Count; k++)
        {
            var l = legs[k]; var n = k + 1; var last = k == legs.Count - 1;
            var a = Airport(CodeOf(l.From)); var b = Airport(CodeOf(l.To));
            if (a == null) { errors.Add(k == 0 ? "Pick the From airport from the list, e.g. New Delhi (DEL)." : $"Connection {k}: pick the via airport from the list, e.g. Dubai (DXB)."); break; }
            if (b == null) { errors.Add(last ? "Pick the To airport from the list, e.g. Singapore (SIN)." : $"Connection {n}: pick the via airport from the list, e.g. Dubai (DXB)."); break; }
            if (prevTo != null && a.Code != prevTo.Code) { errors.Add($"Flight {n} must leave from {prevTo.Label}, where flight {k} lands."); break; }
            if (a.Code == b.Code) { errors.Add($"Flight {n}: the via airport can't be the same as where the flight leaves ({a.Label})."); break; }
            if (k > 0 && string.IsNullOrWhiteSpace(l.FlightNumber)) { errors.Add($"Connection {k}: enter the flight number of the flight from {a.Label}."); break; }
            if (!TimeSpan.TryParse(l.DepartTime, CultureInfo.InvariantCulture, out var d) || d < TimeSpan.Zero || d >= TimeSpan.FromDays(1))
            { errors.Add(k == 0 ? "Enter the departure time." : $"Connection {k}: enter the departure time from {a.Label} (HH:mm)."); break; }
            if (!TimeSpan.TryParse(l.ArriveTime, CultureInfo.InvariantCulture, out var r) || r < TimeSpan.Zero || r >= TimeSpan.FromDays(1))
            { errors.Add(last ? "Enter the arrival time." : $"Connection {n}: enter the arrival time at {b.Label} (HH:mm)."); break; }
            var za = Zone(a); var zb = Zone(b);
            if (za == null || zb == null) { errors.Add($"Flight {n}: the time zone of {(za == null ? a : b).Label} is not known."); break; }

            var depDay = k == 0 ? day0 : prevArrLocal.Date.AddDays(l.DepartDayOffset ?? (d <= prevArrLocal.TimeOfDay ? 1 : 0));
            var depUtc = TimeZoneInfo.ConvertTimeToUtc(DateTime.SpecifyKind(depDay + d, DateTimeKind.Unspecified), za);
            int? layover = null;
            if (k > 0)
            {
                layover = (int)Math.Round((depUtc - prevArrUtc).TotalMinutes);
                var where = $"{a.City} ({a.Code})";
                if (layover < MinLayover) { errors.Add($"Connection {k}: the layover in {where} is {Dur(Math.Max(0, layover.Value))}, under 30 minutes. Check the times (or the next flight's day)."); break; }
                if (layover > MaxLayover) { errors.Add($"Connection {k}: the layover in {where} is {Dur(layover.Value)}, over 24 hours. A stay that long is two separate flights."); break; }
                notes.Add($"Layover {Dur(layover.Value)} in {where}");
            }
            var t = Timing(a.Label, b.Label, depDay, l.DepartTime, l.ArriveTime);
            if (t == null) { errors.Add($"Flight {n} ({a.Code} → {b.Code}): no flight time fits these times. Check the departure and arrival (local times)."); break; }
            var arrUtc = depUtc.AddMinutes(t.Minutes);
            var arrLocal = TimeZoneInfo.ConvertTimeFromUtc(arrUtc, zb);
            if (k == 0) firstDepUtc = depUtc;
            var fn = NormalFlightNo(l.FlightNumber) ?? l.FlightNumber;
            var al = l.Airline ?? (SplitFlightNo(fn) is { } sf && Airlines.TryGetValue(sf.Airline, out var ai) ? ai.Name : null);
            outLegs.Add(new FlightLeg(fn, al, a.Label, b.Label, $"{d:hh\\:mm}", $"{r:hh\\:mm}", t.ArrivalDayOffset, l.Aircraft,
                k == 0 ? null : (int)(depDay - prevArrLocal.Date).TotalDays, (depDay - day0).Days, (arrLocal.Date - day0).Days, t.Minutes, layover));
            prevArrUtc = arrUtc; prevArrLocal = arrLocal; prevTo = b;
        }
        if (errors.Count > 0) return new JourneyResult(legs, 0, "", 0, StopsText(legs.Count - 1), errors, notes);
        var mins = (int)Math.Round((prevArrUtc - firstDepUtc).TotalMinutes);
        return new JourneyResult(outLegs, mins, Dur(mins), outLegs[^1].ArriveDay, StopsText(outLegs.Count - 1), errors, notes);
    }

    private static string Dur(int m) => $"{m / 60}h {m % 60:00}m";

    /// <summary>"EK 511 DEL 23:00 → DXB 01:15 (+1) | 2h 15m in DXB | EK 354 DXB 03:30 → SIN 14:50 (+1)": one line per direction for the booking.</summary>
    public static string? JourneyLine(List<FlightLeg>? legs)
    {
        if (legs is not { Count: > 1 }) return null;
        static string Day(int d) => d > 0 ? $" (+{d})" : d < 0 ? $" ({d})" : "";
        var parts = new List<string>();
        foreach (var l in legs)
        {
            if (l.LayoverMin is { } lay) parts.Add($"{Dur(lay)} in {CodeOf(l.From)}");
            parts.Add($"{l.FlightNumber} {CodeOf(l.From)} {l.DepartTime}{Day(l.DepartDay)} → {CodeOf(l.To)} {l.ArriveTime}{Day(l.ArriveDay)}".Trim());
        }
        return string.Join(" | ", parts);
    }

    /// <summary>The journey of a connecting flight listing as booking text (outbound, and the return on a round trip); null when non-stop.</summary>
    public static string? JourneyText(string? attributesJson)
    {
        var o = JourneyLine(ParseLegs(attributesJson)); var r = JourneyLine(ParseLegs(attributesJson, ReturnLegsKey));
        if (o == null && r == null) return null;
        return string.Join(" · ", new[] { o == null ? null : $"Journey: {o}", r == null ? null : $"Return: {r}" }.Where(x => x != null));
    }

    /// <summary>A booking's service details with the connecting journey added (kept within the 1,000-character column).</summary>
    public static string? WithJourney(string? details, string? attributesJson)
    {
        if (JourneyText(attributesJson) is not { } j) return details;
        var s = string.IsNullOrEmpty(details) ? j : $"{details} · {j}";
        return s.Length > 1000 ? s[..1000] : s;
    }

    [GeneratedRegex(@"\(([A-Za-z]{3})\)")] private static partial Regex CodeInBrackets();
    [GeneratedRegex(@"^([A-Z0-9]{2})[\s-]*0*(\d{1,4})[A-Z]?$")] private static partial Regex FlightNo();
}

/// <summary>
/// Fare buckets on one flight (owner, 22 Nov 2026: "50 seats: 20 at one price, 20 at another, 10 at another"; chose cheapest first and a
/// PNR per bucket): buckets sell in price order, so buyers always get the lowest open fare and the price moves up when a bucket is sold out.
/// What is sold comes from the listing's own stock (total − available), so cancellations give seats back to the cheapest bucket again.
/// The PNR of a bucket is private to the seller (like the listing's PNR).
/// </summary>
/// <summary>Cost = the seller's buying cost per seat in this bucket (private; 25 Nov 2026), the default for every date.</summary>
/// <param name="Seats">Seats for sale in this bucket.</param><param name="Blocked">Seats held back, not for sale (Seats button, 26 Nov 2026).</param>
public record FareBucket(string Id, string Name, int Seats, decimal Price, string? Pnr = null, decimal? Cost = null, int Blocked = 0);
/// <summary>One date's own PNR and buying cost for a bucket (private; empty = the bucket's defaults).</summary>
/// <param name="Blocked">Seats of this bucket held back on this date only (series fares, 26 Nov 2026).</param>
public record RateBucket(string Id, string? Pnr, decimal? Cost, int Blocked = 0);

public static class FareBuckets
{
    public static List<FareBucket>? Parse(string? json) =>
        string.IsNullOrWhiteSpace(json) ? null : JsonSerializer.Deserialize<List<FareBucket>>(json, Contracts.Json.Options) is { Count: > 0 } l ? l : null;
    public static string? Serialize(List<FareBucket>? b) => b is { Count: > 0 } ? JsonSerializer.Serialize(b, Contracts.Json.Options) : null;

    /// <param name="steps">Date-wise rates (owner, 25 Nov 2026: "fare buckets ... can we apply date-wise rate"; chose date fare + step): each
    /// bucket's Price is then the step added to the date's fare (the cheapest bucket usually +0).</param>
    public static List<FareBucket>? Normalize(List<FareBucket>? list, bool steps = false)
    {
        if (list == null) return null;
        var rows = list.Where(b => b.Seats > 0 || b.Price > 0 || !string.IsNullOrWhiteSpace(b.Name)).ToList();
        if (rows.Count == 0) return null;
        if (rows.Count > 10) throw new AppException("Up to 10 fare buckets.");
        // A bucket may have 0 seats for sale only when all its seats are blocked (Seats button).
        if (rows.Any(b => b.Blocked < 0 || b.Seats < 0 || b.Seats + b.Blocked <= 0 || b.Seats > 1000)) throw new AppException("Each fare bucket needs its number of seats (1-1000).");
        // Steps may be minus (a bucket cheaper than the date's fare, owner 25 Nov 2026); the seat price is checked per date when quoting.
        if (!steps && rows.Any(b => b.Price <= 0)) throw new AppException("Each fare bucket needs a price.");
        if (steps && rows.Any(b => Math.Abs(b.Price) > 10_000_000)) throw new AppException("Check the fare bucket steps.");
        if (rows.Any(b => b.Cost is < 0)) throw new AppException("A buying cost can't be negative.");
        static string? C(string? s, int max) => string.IsNullOrWhiteSpace(s) ? null : s.Trim()[..Math.Min(max, s.Trim().Length)];
        return rows.OrderBy(b => b.Price)
            .Select((b, k) => new FareBucket($"b{k + 1}", C(b.Name, 40) ?? $"Bucket {k + 1}", b.Seats, Math.Round(b.Price, 2), C(b.Pnr, 40)?.ToUpperInvariant(),
                b.Cost is > 0 ? Math.Round(b.Cost.Value, 2) : null, Math.Max(0, b.Blocked))).ToList();
    }

    public static List<RateBucket>? ParseRate(string? json) =>
        string.IsNullOrWhiteSpace(json) ? null : JsonSerializer.Deserialize<List<RateBucket>>(json, Contracts.Json.Options);

    /// <summary>A date's bucket PNRs / costs as stored (only rows with something set); throws on a negative cost.</summary>
    public static string? SerializeRate(List<RateBucket>? list)
    {
        if (list == null) return null;
        if (list.Any(x => x.Cost is < 0)) throw new AppException("A buying cost can't be negative.");
        var rows = list.Where(x => !string.IsNullOrWhiteSpace(x.Id) && (!string.IsNullOrWhiteSpace(x.Pnr) || x.Cost is > 0 || x.Blocked > 0))
            .Select(x => new RateBucket(x.Id.Trim(), string.IsNullOrWhiteSpace(x.Pnr) ? null : x.Pnr.Trim().ToUpperInvariant()[..Math.Min(40, x.Pnr.Trim().Length)], x.Cost is > 0 ? Math.Round(x.Cost.Value, 2) : null, Math.Max(0, x.Blocked))).ToList();
        return rows.Count == 0 ? null : JsonSerializer.Serialize(rows, Contracts.Json.Options);
    }

    public static int Seats(List<FareBucket> b) => b.Sum(x => x.Seats);

    /// <summary>A date's own buckets on a series fare: each bucket less the seats blocked on that date only.</summary>
    public static List<FareBucket> ForDate(List<FareBucket> b, InventoryRate? r)
    {
        var blocked = r == null ? null : ParseRate(r.BucketsJson)?.Where(x => x.Blocked > 0).ToDictionary(x => x.Id, x => x.Blocked);
        return blocked is not { Count: > 0 } ? b : b.Select(x => x with { Seats = Math.Max(0, x.Seats - blocked.GetValueOrDefault(x.Id)) }).ToList();
    }
    public static int DateBlocked(InventoryRate r) => ParseRate(r.BucketsJson)?.Sum(x => x.Blocked) ?? 0;

    /// <summary>Unsold seats in each bucket when <paramref name="sold"/> seats are gone (sold fill the cheapest first).</summary>
    public static Dictionary<string, (int Sold, int Left)> PerBucket(List<FareBucket> b, int sold)
    {
        var res = new Dictionary<string, (int, int)>(); var start = 0;
        foreach (var x in b)
        {
            var s = Math.Clamp(sold - start, 0, x.Seats);
            res[x.Id] = (s, x.Seats - s); start += x.Seats;
        }
        return res;
    }

    /// <summary>The price of the next seat when <paramref name="sold"/> seats are gone (the last bucket's price once all are sold).</summary>
    public static decimal Next(List<FareBucket> b, int sold)
    {
        var n = 0;
        foreach (var x in b) { n += x.Seats; if (sold < n) return x.Price; }
        return b[^1].Price;
    }

    /// <summary>Seats taken from each bucket for the next <paramref name="qty"/> seats.</summary>
    public static List<(FareBucket Bucket, int Seats)> Take(List<FareBucket> b, int sold, int qty)
    {
        var res = new List<(FareBucket, int)>(); var start = 0;
        foreach (var x in b)
        {
            var end = start + x.Seats;
            var from = Math.Max(start, sold); var to = Math.Min(end, sold + qty);
            if (to > from) res.Add((x, to - from));
            start = end;
        }
        var left = qty - res.Sum(r => r.Item2);
        if (left > 0) res.Add((b[^1], left));
        return res;
    }

    /// <summary>Average seller price per seat for the next qty seats, priced seat by seat across buckets.</summary>
    public static decimal Average(List<FareBucket> b, int sold, int qty) =>
        qty <= 0 ? Next(b, sold) : Math.Round(Take(b, sold, qty).Sum(t => t.Bucket.Price * t.Seats) / qty, 2);

    public static string Summary(List<FareBucket> b, int sold, int qty) =>
        "Fare: " + string.Join(" + ", Take(b, sold, qty).Select(t => $"{t.Seats} × {t.Bucket.Name}"));

    /// <summary>Keeps the listing's price on the open bucket (what buyers see now).</summary>
    public static void Sync(Inventory inv)
    {
        if (inv.UseRateCalendar || Parse(inv.FareBucketsJson) is not { } b) return;
        inv.NetPrice = Next(b, Math.Max(0, inv.TotalQuantity - inv.AvailableQuantity));
    }
}

/// <summary>Whenever a flight listing with fare buckets is saved (a booking, a cancellation, an edit), its price follows the open bucket.</summary>
public class FareBucketSync : SaveChangesInterceptor
{
    private static void Run(DbContext? db)
    {
        if (db == null) return;
        foreach (var e in db.ChangeTracker.Entries<Inventory>())
            if (e.State is EntityState.Added or EntityState.Modified && e.Entity.FareBucketsJson != null) FareBuckets.Sync(e.Entity);
    }
    public override InterceptionResult<int> SavingChanges(DbContextEventData eventData, InterceptionResult<int> result)
    { Run(eventData.Context); return result; }
    public override ValueTask<InterceptionResult<int>> SavingChangesAsync(DbContextEventData eventData, InterceptionResult<int> result, CancellationToken ct = default)
    { Run(eventData.Context); return ValueTask.FromResult(result); }
}
