using System.Text.Json;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>
/// Hotel room prices by occupancy (owner, 21 Nov 2026: "like cruise"), per room per night, the seller's own prices: double occupancy is the
/// listing price (or the date-wise rate), single occupancy is its own room price, and each extra adult (3rd / 4th) and child (with an extra
/// bed or sharing the bed) is added on top. Buyers book room by room with adults and children.
/// </summary>
public record HotelRooms(decimal? Single, decimal? ExtraAdult, decimal? ChildWithBed, decimal? ChildNoBed, int MaxAdults = 3, int MaxChildren = 2, int ChildMaxAge = 11);
public record HotelRoomPick(int Adults, int ChildBed, int ChildNoBed);
public record HotelPick(List<HotelRoomPick> Rooms);

public static class Hotels
{
    private static readonly JsonSerializerOptions Web = new(JsonSerializerDefaults.Web);
    public static HotelRooms? Parse(string? json)
    {
        if (string.IsNullOrWhiteSpace(json)) return null;
        try { return JsonSerializer.Deserialize<HotelRooms>(json, Web); } catch (JsonException) { return null; }
    }
    public static string? Serialize(HotelRooms? h) => h == null ? null : JsonSerializer.Serialize(h, Web);

    public static HotelRooms? Normalize(HotelRooms? h)
    {
        if (h == null) return null;
        if (new[] { h.Single, h.ExtraAdult, h.ChildWithBed, h.ChildNoBed }.Any(x => x is < 0)) throw new AppException("Room prices can't be negative.");
        if (h.MaxAdults is < 1 or > 8) throw new AppException("Adults per room must be 1 to 8.");
        if (h.MaxChildren is < 0 or > 6) throw new AppException("Children per room must be 0 to 6.");
        if (h.ChildMaxAge is < 1 or > 17) throw new AppException("Child age must be 1 to 17.");
        if (h.MaxAdults > 2 && h.ExtraAdult == null) throw new AppException("Enter the extra adult price (3rd adult), or allow 2 adults per room.");
        decimal? R(decimal? x) => x == null ? null : Math.Round(x.Value, 2);
        return new HotelRooms(R(h.Single), R(h.ExtraAdult), R(h.ChildWithBed), R(h.ChildNoBed), h.MaxAdults, h.MaxChildren, h.ChildMaxAge);
    }

    /// <summary>What one room costs above (or below) the double rate per night, in the seller's own prices.</summary>
    public static decimal Delta(HotelRooms h, HotelRoomPick r, decimal doubleRate)
    {
        if (r.Adults < 1) throw new AppException("Each room needs at least one adult.");
        if (r.Adults > h.MaxAdults) throw new AppException($"Up to {h.MaxAdults} adults per room.");
        if (r.ChildBed < 0 || r.ChildNoBed < 0 || r.ChildBed + r.ChildNoBed > h.MaxChildren) throw new AppException($"Up to {h.MaxChildren} children per room.");
        if (r.ChildBed > 0 && h.ChildWithBed == null) throw new AppException("This hotel has no extra bed for children.");
        if (r.ChildNoBed > 0 && h.ChildNoBed == null) throw new AppException("This hotel has no price for a child without bed.");
        var d = r.Adults == 1 ? (h.Single ?? doubleRate) - doubleRate : r.Adults > 2 ? (r.Adults - 2) * (h.ExtraAdult ?? 0) : 0;
        return d + r.ChildBed * (h.ChildWithBed ?? 0) + r.ChildNoBed * (h.ChildNoBed ?? 0);
    }

    public static string Summary(HotelPick p) => string.Join(" · ", p.Rooms.Select((r, k) =>
        $"Room {k + 1}: {r.Adults} adult{(r.Adults == 1 ? "" : "s")}{(r.Adults == 1 ? " (single)" : "")}{(r.ChildBed > 0 ? $" + {r.ChildBed} child (extra bed)" : "")}{(r.ChildNoBed > 0 ? $" + {r.ChildNoBed} child (no bed)" : "")}"));

    /// <summary>The room prices at the viewer's level: single as a room price, extras as the amount they add.</summary>
    public static object View(HotelRooms h, decimal net, Func<decimal, decimal>? viewerPrice)
    {
        decimal? Add(decimal? extra) => extra == null || viewerPrice == null ? null : Math.Round(viewerPrice(net + extra.Value) - viewerPrice(net), 2);
        return new
        {
            Single = h.Single is { } s ? viewerPrice?.Invoke(s) : null, ExtraAdult = Add(h.ExtraAdult), ChildWithBed = Add(h.ChildWithBed), ChildNoBed = Add(h.ChildNoBed),
            HasSingle = h.Single != null, HasExtraAdult = h.ExtraAdult != null, HasChildBed = h.ChildWithBed != null, HasChildNoBed = h.ChildNoBed != null,
            h.MaxAdults, h.MaxChildren, h.ChildMaxAge,
        };
    }
}
