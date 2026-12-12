using System.Globalization;
using System.Text.Json.Nodes;
using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Domain;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>
/// Helicopter fares (owner, 21 Nov 2026: "No of person (price per person) AED 715 / Private flight (up to five person) AED 3,575"; chose both fare
/// types): the listing price is per person; a listing may also offer the whole helicopter privately for one price, up to N persons. A private
/// flight books (and holds) all N seats on that date; the seller's private price is their own (Mine) price, and each buyer sees it at their level
/// like every other price. Stored with the listing's other details (attributes "privatePrice", "privateSeats").
/// </summary>
public static class Helicopters
{
    public const string PrivateOption = "private";

    /// <summary>The private-flight base price (the seller's own) and how many persons it carries, when the listing offers one.</summary>
    public static (decimal Price, int Seats)? Private(Inventory i)
    {
        if (i.Category != InventoryCategory.Helicopter || Json.ParseObject(i.AttributesJson) is not JsonObject a) return null;
        var price = decimal.TryParse(a["privatePrice"]?.ToString(), NumberStyles.Number, CultureInfo.InvariantCulture, out var p) ? p : 0;
        var seats = int.TryParse(a["privateSeats"]?.ToString(), NumberStyles.Integer, CultureInfo.InvariantCulture, out var s) ? s : 0;
        return price > 0 && seats is > 0 and <= 50 ? (price, seats) : null;
    }

    public static string Summary(int seats) => $"Private flight: the whole helicopter for up to {seats} person{(seats == 1 ? "" : "s")}";
}
