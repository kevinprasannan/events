using System.Globalization;
using System.Text.RegularExpressions;
using Marketplace4Travel.Api.Contracts;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>One seat on the map. Deck 0 = lower, 1 = upper. Kind: Seater or Sleeper. Ladies = only a woman may book it.</summary>
public record BusSeat(string Id, int Deck, int Row, int Col, string Kind, bool Ladies, bool Blocked);
/// <summary>A boarding or dropping point. Time HH:mm; DayOffset 1 = the next day (overnight buses).</summary>
public record BusStop(string Id, string Name, string Time, int DayOffset, string? Landmark, string? Phone);
/// <summary>Cancellation: up to this many hours before departure, this % is refunded.</summary>
public record BusCancelSlab(int HoursBefore, int RefundPercent);

/// <summary>
/// A bus listing's seat map and route details (owner decision: a rich bus interface). Prices are the seller's own (Mine) per seat type;
/// each buyer's level is applied on top like any other price. Empty seat-type prices fall back to the listing price.
/// </summary>
public record BusInfo(string Layout, int Decks, int Rows, int Cols, List<BusSeat> Seats,
    decimal? SeaterPrice, decimal? LowerSleeperPrice, decimal? UpperSleeperPrice,
    List<BusStop> Boarding, List<BusStop> Dropping, List<string>? Amenities, List<BusCancelSlab>? Cancellation, string? Duration = null);

/// <summary>What the buyer picked: seat numbers (one traveller each, in order), boarding and dropping point.</summary>
public record BusPick(List<string> Seats, string? BoardingId, string? DroppingId);

/// <summary>The seat map for a viewer: prices at the viewer's level (null when hidden).</summary>
public record BusSeatView(string Id, int Deck, int Row, int Col, string Kind, bool Ladies, bool Blocked, decimal? Price);
public record BusView(string Layout, int Decks, int Rows, int Cols, List<BusSeatView> Seats, List<BusStop> Boarding, List<BusStop> Dropping,
    List<string> Amenities, List<BusCancelSlab> Cancellation, string? Duration, decimal? FromPrice);
/// <summary>Seats already held on a date: Female = booked by a woman (shown so others can choose a neighbour).</summary>
public record BusTakenDto(DateTime Date, List<string> Taken, List<string> Female, int Free);

public static class Buses
{
    public static readonly string[] Kinds = ["Seater", "Sleeper"];
    public static readonly string[] AmenityList = ["Water bottle", "Blanket", "Charging point", "Reading light", "CCTV", "Emergency exit", "GPS live tracking", "Wi-Fi", "Movie / TV", "Snacks", "Toilet", "Pillow", "Track my bus", "Fire extinguisher"];

    public static BusInfo? Parse(string? json) => string.IsNullOrWhiteSpace(json) ? null : Json.Deserialize<BusInfo>(json);
    public static string? Serialize(BusInfo? b) => b == null ? null : Json.Serialize(b);

    private static string? C(string? s, int max) => string.IsNullOrWhiteSpace(s) ? null : s.Trim().Length > max ? s.Trim()[..max] : s.Trim();
    private static string? Clock(string? s) =>
        TimeSpan.TryParseExact(s?.Trim(), [@"hh\:mm", @"h\:mm"], CultureInfo.InvariantCulture, out var t) && t < TimeSpan.FromHours(24) ? t.ToString(@"hh\:mm") : null;

    /// <summary>Checks the map and points from the listing form. Returns null when there is no layout.</summary>
    public static BusInfo? Normalize(BusInfo? b)
    {
        if (b == null || b.Seats == null || b.Seats.Count == 0) return null;
        if (b.Decks is < 1 or > 2 || b.Rows is < 1 or > 25 || b.Cols is < 1 or > 6) throw new AppException("The seat map must be 1-2 decks, up to 25 rows and 6 columns.");
        if (b.Seats.Count > 120) throw new AppException("A bus can have up to 120 seats.");
        var ids = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var cells = new HashSet<(int, int, int)>();
        var seats = b.Seats.Select(s =>
        {
            var id = C(s.Id, 6)?.ToUpperInvariant();
            if (id == null || !Regex.IsMatch(id, "^[A-Z0-9]+$")) throw new AppException("Every seat needs a short number, e.g. L1 or 12.");
            if (!ids.Add(id)) throw new AppException($"Seat {id} appears twice.");
            if (s.Deck < 0 || s.Deck >= b.Decks || s.Row < 0 || s.Row >= b.Rows || s.Col < 0 || s.Col >= b.Cols) throw new AppException($"Seat {id} is outside the map.");
            if (!cells.Add((s.Deck, s.Row, s.Col))) throw new AppException($"Two seats share the place of {id}.");
            return new BusSeat(id, s.Deck, s.Row, s.Col, Kinds.Contains(s.Kind) ? s.Kind : "Seater", s.Ladies, s.Blocked);
        }).ToList();
        if (!seats.Any(s => !s.Blocked)) throw new AppException("At least one seat must be for sale.");
        foreach (var p in new[] { b.SeaterPrice, b.LowerSleeperPrice, b.UpperSleeperPrice })
            if (p is <= 0) throw new AppException("Seat prices must be above 0, or left empty to use the listing price.");
        List<BusStop> Stops(List<BusStop>? l, string what, string prefix)
        {
            var list = (l ?? []).Where(x => !string.IsNullOrWhiteSpace(x.Name)).Take(25).Select((x, k) => new BusStop(
                $"{prefix}{k + 1}", C(x.Name, 100)!, Clock(x.Time) ?? throw new AppException($"{what} \"{x.Name}\": enter the time as HH:mm."),
                Math.Clamp(x.DayOffset, 0, 3), C(x.Landmark, 150), C(x.Phone, 30))).ToList();
            if (list.Count == 0) throw new AppException($"Add at least one {what.ToLowerInvariant()} point.");
            return list;
        }
        var slabs = (b.Cancellation ?? []).Where(x => x.HoursBefore >= 0 && x.RefundPercent is >= 0 and <= 100).OrderByDescending(x => x.HoursBefore).Take(6).ToList();
        return new BusInfo(b.Layout is { Length: > 0 and <= 40 } ? b.Layout : "Custom", b.Decks, b.Rows, b.Cols, seats,
            b.SeaterPrice is { } sp ? Math.Round(sp, 2) : null, b.LowerSleeperPrice is { } lp ? Math.Round(lp, 2) : null, b.UpperSleeperPrice is { } up ? Math.Round(up, 2) : null,
            Stops(b.Boarding, "Boarding", "b"), Stops(b.Dropping, "Dropping", "d"),
            (b.Amenities ?? []).Where(AmenityList.Contains).Distinct().ToList(), slabs, C(b.Duration, 20));
    }

    public static int SellableSeats(BusInfo b) => b.Seats.Count(s => !s.Blocked);

    /// <summary>The seller's own price for one seat: by seat type, else the listing price.</summary>
    public static decimal SeatPrice(BusInfo b, BusSeat s, decimal listing) =>
        (s.Kind == "Sleeper" ? (s.Deck == 0 ? b.LowerSleeperPrice : b.UpperSleeperPrice) ?? b.LowerSleeperPrice ?? b.UpperSleeperPrice : b.SeaterPrice) ?? listing;

    public static decimal FromPrice(BusInfo b, decimal listing) => b.Seats.Where(s => !s.Blocked).Select(s => SeatPrice(b, s, listing)).DefaultIfEmpty(listing).Min();

    public static string SeatType(BusSeat s) => s.Kind == "Sleeper" ? (s.Deck == 0 ? "lower sleeper" : "upper sleeper") : s.Deck == 1 ? "upper seater" : "seater";

    public static BusView View(BusInfo b, Func<decimal, decimal>? viewerPrice, decimal listing) =>
        new(b.Layout, b.Decks, b.Rows, b.Cols,
            b.Seats.Select(s => new BusSeatView(s.Id, s.Deck, s.Row, s.Col, s.Kind, s.Ladies, s.Blocked, viewerPrice == null || s.Blocked ? null : viewerPrice(SeatPrice(b, s, listing)))).ToList(),
            b.Boarding, b.Dropping, b.Amenities ?? [], b.Cancellation ?? [], b.Duration, viewerPrice == null ? null : viewerPrice(FromPrice(b, listing)));

    /// <summary>Checks the pick against the map and the seats already taken. Returns the seats and a summary for the booking.</summary>
    public static (List<BusSeat> Seats, string Summary) Check(BusInfo b, BusPick p, int quantity, ICollection<string> taken, bool booking)
    {
        var chosen = (p.Seats ?? []).Select(x => x.Trim().ToUpperInvariant()).Where(x => x.Length > 0).ToList();
        if (chosen.Count == 0) throw new AppException("Choose your seats on the seat map.");
        if (chosen.Distinct().Count() != chosen.Count) throw new AppException("The same seat is chosen twice.");
        if (chosen.Count != quantity) throw new AppException($"You chose {chosen.Count} seat(s) for {quantity} traveller(s).");
        var seats = chosen.Select(id => b.Seats.FirstOrDefault(s => s.Id == id) ?? throw new AppException($"Seat {id} is not on this bus.")).ToList();
        if (seats.FirstOrDefault(s => s.Blocked) is { } bl) throw new AppException($"Seat {bl.Id} is not for sale.");
        if (seats.FirstOrDefault(s => taken.Contains(s.Id)) is { } t) throw new AppException($"Seat {t.Id} was just booked by someone else. Please choose another.");
        var board = b.Boarding.FirstOrDefault(x => x.Id == p.BoardingId);
        var drop = b.Dropping.FirstOrDefault(x => x.Id == p.DroppingId);
        if (booking && board == null) throw new AppException("Choose your boarding point.");
        if (booking && drop == null) throw new AppException("Choose your dropping point.");
        var parts = new List<string> { $"Seats {string.Join(", ", seats.Select(s => $"{s.Id} ({SeatType(s)}{(s.Ladies ? ", ladies" : "")})"))}" };
        if (board != null) parts.Add($"Boarding: {board.Name} {board.Time}{(board.Landmark != null ? $" ({board.Landmark})" : "")}");
        if (drop != null) parts.Add($"Dropping: {drop.Name} {drop.Time}{(drop.DayOffset > 0 ? $" (+{drop.DayOffset} day)" : "")}");
        var summary = string.Join(" · ", parts);
        return (seats, summary.Length > 1000 ? summary[..1000] : summary);
    }
}
