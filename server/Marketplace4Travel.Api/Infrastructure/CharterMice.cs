using System.Globalization;
using System.Text.Json.Nodes;
using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>One charter extra: per booking, per guest or per hour / day of the charter.</summary>
public record CharterExtra(string Id, string Name, decimal Price, string Per = "booking");
/// <summary>
/// How a charter is priced: the listing price is the rate per trip, per hour or per day; minimum / maximum hours or days; the most guests
/// one aircraft / boat / vehicle takes; extras (catering, crew, fuel surcharge, decorations ...).
/// </summary>
public record CharterTerms(string Basis = "trip", int MinUnits = 1, int MaxUnits = 1, int MaxGuests = 1, List<CharterExtra>? Extras = null);
/// <summary>What the buyer picked: hours or days (1 for a trip), guests, start time, the route / plan and the extras.</summary>
public record CharterPick(int Units, int Guests, string? Time = null, string? Route = null, List<string>? Extras = null);

/// <summary>
/// Charter and MICE (owner, 25 Nov 2026: "Charter & MICE can add two products, so round about 15 products").
/// Charter: aircraft / private jet, helicopter, yacht / boat, coach / bus / car with driver; each listing is one type; priced per trip, per hour
/// (minimum hours) or per day with the most guests and extras; the buyer picks date, start time, hours / days, guests and extras; the
/// quantity is the number of aircraft / boats / vehicles; online, request or offline like every listing. The terms are in the attribute
/// "charter"; buyers see them at their own level as "charterView". MICE: packages priced per delegate with a minimum group (attribute
/// "minGroup"), built with the package builder (day-by-day programme, hotels, transfers, meals, add-ons); a MICE enquiry is a product request.
/// </summary>
public static class CharterMice
{
    public const string TermsKey = "charter", MinGroupKey = "minGroup";
    public static readonly string[] Bases = ["trip", "hour", "day"];
    public static readonly string[] Pers = ["booking", "guest", "unit"];

    private static string? Text(JsonNode? n) => n is JsonValue v && v.TryGetValue<string>(out var s) ? s : n?.ToJsonString();
    private static CharterTerms? Read(JsonNode? n) { try { return Text(n) is { Length: > 0 } t ? Json.Deserialize<CharterTerms>(t) : null; } catch { return null; } }

    public static CharterTerms? Terms(Inventory i) =>
        i.Category == InventoryCategory.Charter && Json.ParseObject(i.AttributesJson) is JsonObject a ? Read(a[TermsKey]) ?? new CharterTerms() : null;

    public static int MinGroup(Inventory i) =>
        i.Category == InventoryCategory.Mice && Json.ParseObject(i.AttributesJson) is JsonObject a && int.TryParse(Text(a[MinGroupKey]), NumberStyles.Integer, CultureInfo.InvariantCulture, out var n) ? Math.Max(0, n) : 0;

    public static string UnitWord(string basis, int n) => basis switch { "hour" => n == 1 ? "hour" : "hours", "day" => n == 1 ? "day" : "days", _ => n == 1 ? "trip" : "trips" };

    /// <summary>Checks the charter terms on save (and the MICE minimum group).</summary>
    public static void Prepare(InventoryCategory cat, JsonObject attrs)
    {
        if (cat == InventoryCategory.Mice)
        {
            var t = Text(attrs[MinGroupKey]);
            if (!string.IsNullOrWhiteSpace(t) && (!int.TryParse(t, out var n) || n < 1 || n > 10000)) throw new AppException("Minimum group: a number of delegates (1 to 10,000).");
            return;
        }
        if (cat != InventoryCategory.Charter) return;
        var c = Read(attrs[TermsKey]) ?? new CharterTerms();
        if (!Bases.Contains(c.Basis)) throw new AppException("Price the charter per trip, per hour or per day.");
        var min = c.Basis == "trip" ? 1 : Math.Max(1, c.MinUnits);
        var max = c.Basis == "trip" ? 1 : Math.Max(min, c.MaxUnits);
        if (max > (c.Basis == "hour" ? 72 : 60)) throw new AppException(c.Basis == "hour" ? "Up to 72 hours." : "Up to 60 days.");
        if (c.MaxGuests is < 1 or > 2000) throw new AppException("Enter the most guests one charter takes (1 to 2,000).");
        var extras = new List<CharterExtra>();
        foreach (var e in c.Extras ?? [])
        {
            if (string.IsNullOrWhiteSpace(e.Name)) continue;
            if (e.Price < 0 || e.Price > 100_000_000) throw new AppException($"Check the price of \"{e.Name}\".");
            if (!Pers.Contains(e.Per)) throw new AppException($"\"{e.Name}\": per booking, per guest or per {UnitWord(c.Basis, 1)}.");
            extras.Add(e with { Id = string.IsNullOrWhiteSpace(e.Id) ? Guid.NewGuid().ToString("N")[..8] : e.Id.Trim(), Name = e.Name.Trim()[..Math.Min(100, e.Name.Trim().Length)] });
        }
        if (extras.Count > 20) throw new AppException("Up to 20 extras.");
        attrs[TermsKey] = Json.Serialize(c with { MinUnits = min, MaxUnits = max, Extras = extras });
    }

    /// <summary>The buyer's view: the terms with the extras at the buyer's level (the seller's own extra prices never leave the server).</summary>
    public static void View(Inventory stock, JsonObject attrs, Func<decimal, decimal?> level)
    {
        attrs.Remove(TermsKey);
        if (Terms(stock) is not { } c) return;
        attrs["charterView"] = JsonNode.Parse(Json.Serialize(new
        {
            c.Basis, c.MinUnits, c.MaxUnits, c.MaxGuests,
            Extras = (c.Extras ?? []).Select(e => new { e.Id, e.Name, e.Per, Price = e.Price == 0 ? 0 : level(e.Price) }),
        }));
    }

    /// <summary>The seller's base price of one charter (rate × hours / days + extras) and the booking summary.</summary>
    public static (decimal PerCharter, string Summary) Price(CharterTerms c, decimal rate, CharterPick? p, int quantity, bool booking)
    {
        p ??= new CharterPick(c.MinUnits, 1);
        var units = c.Basis == "trip" ? 1 : p.Units;
        if (c.Basis != "trip" && (units < c.MinUnits || units > c.MaxUnits))
            throw new AppException(c.MinUnits == c.MaxUnits ? $"This charter is for {c.MinUnits} {UnitWord(c.Basis, c.MinUnits)}." : $"Choose {c.MinUnits} to {c.MaxUnits} {UnitWord(c.Basis, 2)}.");
        if (p.Guests < 1) throw new AppException("Enter the number of guests.");
        if (p.Guests > c.MaxGuests * quantity)
            throw new AppException(quantity == 1 ? $"One charter takes up to {c.MaxGuests} guests: book {(int)Math.Ceiling(p.Guests / (double)c.MaxGuests)} or fewer guests." : $"{quantity} charters take up to {c.MaxGuests * quantity} guests.");
        if (booking && p.Time is { Length: > 0 } t && !TimeOnly.TryParse(t, CultureInfo.InvariantCulture, out _)) throw new AppException("Check the start time.");
        var picked = (p.Extras ?? []).Distinct().Select(id => (c.Extras ?? []).FirstOrDefault(e => e.Id == id) ?? throw new AppException("An extra you chose is no longer offered.")).ToList();
        // Per guest extras are shared over the charters of the booking (guests are for the whole booking).
        var perCharterGuests = p.Guests / (decimal)quantity;
        decimal total = rate * units;
        foreach (var e in picked) total += e.Per switch { "guest" => e.Price * perCharterGuests, "unit" => e.Price * units, _ => e.Price };
        var parts = new List<string> { c.Basis == "trip" ? "Per trip" : $"{units} {UnitWord(c.Basis, units)}", $"{p.Guests} guest(s)" };
        if (p.Time is { Length: > 0 }) parts.Add($"start {p.Time}");
        if (picked.Count > 0) parts.Add("extras: " + string.Join(", ", picked.Select(e => e.Name)));
        if (p.Route is { Length: > 0 } r) parts.Add($"route: {r.Trim()[..Math.Min(200, r.Trim().Length)]}");
        return (Math.Round(total, 2), "Charter: " + string.Join(" · ", parts));
    }
}
