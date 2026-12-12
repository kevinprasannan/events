using System.Text.Json;
using System.Text.RegularExpressions;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>An airport from the world list: IATA code, name, city, country, IANA time zone and its standard UTC offset (hours), position.</summary>
public record AirportInfo(string Code, string Name, string City, string Country, string? TimeZone, double? Offset, double? Lat, double? Lng)
{
    /// <summary>"Chennai (MAA)".</summary>
    public string Label => $"{City} ({Code})";
}

/// <summary>
/// The world airport list (OpenFlights open data, ODbL, openflights.org; ships inside the app in Data/Master). Kept from the old flight master
/// (flights removed in the events-only phase 2) as place data: a city's country and map position for documents rules and maps.
/// </summary>
public static partial class AirportList
{
    private record RawAirport(string c, string n, string ci, string co, string? tz, double? o, double? la, double? lo);

    private static readonly Lazy<Dictionary<string, AirportInfo>> AirportsLazy = new(() =>
    {
        var asm = typeof(AirportList).Assembly;
        var name = asm.GetManifestResourceNames().First(n => n.EndsWith(".Master.airports.json", StringComparison.Ordinal));
        using var s = asm.GetManifestResourceStream(name)!;
        return JsonSerializer.Deserialize<List<RawAirport>>(s)!.Select(a => new AirportInfo(a.c, a.n, a.ci, a.co, a.tz, a.o, a.la, a.lo)).ToDictionary(a => a.Code);
    });

    public static IReadOnlyDictionary<string, AirportInfo> Airports => AirportsLazy.Value;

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

    [GeneratedRegex(@"\(([A-Za-z]{3})\)")] private static partial Regex CodeInBrackets();
}
