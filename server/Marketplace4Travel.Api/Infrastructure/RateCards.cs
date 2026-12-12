using System.Globalization;
using System.Text.Json;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>
/// A car's rate card: priced services (airport/station transfers by zone, hourly hire, tours, day trips) and extras.
/// Prices are the seller's own ("Mine") prices; each buyer's price level (My agent / Handshake / Open, portal markup,
/// resale chain) is applied on top, exactly as for a normal listing price.
/// Transfers (airport / train station / bus station) also carry: a return price, private (per vehicle) or shared (per person),
/// journey time, free waiting time and meet &amp; greet; the card's transfer rules add a night surcharge, a minimum notice and
/// free-cancellation hours. The vehicle's seats and bags (listing details) limit how many passengers and bags one vehicle takes.
/// </summary>
public record RateOption(string Id, string Group, string? Place, string Title, decimal Price, decimal? GuidedPrice,
    int? Hours, int? Km, string? Description, string? Inclusions, string? Exclusions,
    decimal? ReturnPrice = null, bool Shared = false, int? Minutes = null, int? FreeWaitMinutes = null, bool MeetGreet = false);
public record RateExtra(string Id, string Label, decimal Price);
/// <summary>Transfer rules for the whole card. Night window is local time at the pickup ("22:00" to "06:00").</summary>
public record TransferRules(decimal NightPercent = 0, string? NightFrom = "22:00", string? NightTo = "06:00", int? FreeCancelHours = null, int? MinNoticeHours = null);
/// <summary>
/// Ola / Uber style price by distance for this vehicle (owner, 20 Nov 2026): base fare (covers <see cref="IncludedKm"/>), then per km,
/// never below the minimum fare. Serves pickups or drops in <see cref="Cities"/> (empty = the listing's city), up to <see cref="MaxKm"/>.
/// Return = twice the one-way fare. The night surcharge of the transfer rules applies per leg.
/// </summary>
public record KmRate(decimal BaseFare, decimal PerKm, decimal MinFare, int IncludedKm = 0, int MaxKm = 300, List<string>? Cities = null, int? FreeWaitMinutes = null, bool MeetGreet = false);
/// <summary>
/// Another vehicle on the same car listing (owner, 21 Nov 2026: "car for 1-3, SUV up to 5, van up to 15"), with its own seats, bags and
/// its own price for each service (service id → price; a service without a price is not offered with this vehicle) and price per km.
/// The listing's own vehicle (its seats / bags details and the service prices) is the first choice.
/// </summary>
public record VehicleChoice(string Id, string Name, int Seats, int Bags, Dictionary<string, decimal>? Prices = null, KmRate? Km = null);
public record RateCard(List<RateOption> Options, List<RateExtra> Extras, TransferRules? Transfer = null, KmRate? Km = null, List<VehicleChoice>? Vehicles = null);

/// <summary>
/// The journey a buyer books on a transfer: one way or return, pickup date/time (local), flight / train number, passengers and bags,
/// exact pickup and drop addresses. Reverse = travelling from the zone to the airport / station (a departure transfer).
/// </summary>
public record TransferTrip(bool Return, DateTime PickupAt, string? FlightNumber, int Adults, int Children, int Bags,
    string? PickupAddress, string? DropAddress, DateTime? ReturnAt, string? ReturnFlightNumber, int Infants = 0, bool Reverse = false,
    string? From = null, string? To = null, decimal? Km = null);

/// <summary>What the buyer picked: one service (guided or not, where offered), any extras and, for transfers, the journey.</summary>
public record RateSelection(string OptionId = "", bool Guided = false, List<string>? Extras = null, TransferTrip? Trip = null, BusPick? Bus = null, TourPick? Tour = null, VisaPick? Visa = null, CruisePick? Cruise = null, EventPick? Event = null, PackagePick? Package = null, HotelPick? Hotel = null, string? VehicleId = null,
    InsurancePick? Insurance = null, RailPick? Rail = null, CharterPick? Charter = null,
    // Holiday package choices: group key (hotel / flight / transport / meal) → choice id; a group not given = its first (included) choice.
    Dictionary<string, string>? Choices = null);

/// <summary>The rate card with the viewer's own prices (null prices when the viewer may not see prices).</summary>
public record RateOptionView(string Id, string Group, string? Place, string Title, decimal? Price, decimal? GuidedPrice,
    int? Hours, int? Km, string? Description, string? Inclusions, string? Exclusions,
    decimal? ReturnPrice = null, bool Shared = false, int? Minutes = null, int? FreeWaitMinutes = null, bool MeetGreet = false);
public record RateExtraView(string Id, string Label, decimal? Price);
/// <summary>Price-by-km facts buyers may see (no seller prices: the price comes from a quote for the trip).</summary>
public record KmInfoView(List<string> Cities, int MaxKm, int? FreeWaitMinutes, bool MeetGreet);
public record VehicleView(string Id, string Name, int Seats, int Bags, Dictionary<string, decimal?> Prices, bool Km);
public record RateCardView(List<RateOptionView> Options, List<RateExtraView> Extras, TransferRules? Transfer = null, KmInfoView? Km = null, List<VehicleView>? Vehicles = null);

public static class RateCards
{
    /// <summary>The virtual service id of the price-by-km option.</summary>
    public const string KmOption = "km";
    public static readonly string[] Groups = ["Airport transfer", "Train station", "Bus station", "Hourly hire", "Tour", "Day trip", "Other"];
    public static readonly string[] TransferGroups = ["Airport transfer", "Train station", "Bus station"];
    public static bool IsTransfer(string group) => TransferGroups.Contains(group);
    private static readonly JsonSerializerOptions Web = new(JsonSerializerDefaults.Web);

    public static RateCard? Parse(string? json)
    {
        if (string.IsNullOrWhiteSpace(json)) return null;
        try
        {
            var c = JsonSerializer.Deserialize<RateCard>(json, Web);
            return c == null || (c.Options.Count == 0 && c.Km == null) ? null : c;
        }
        catch (JsonException) { return null; }
    }

    public static string? Serialize(RateCard? c) => c == null || (c.Options.Count == 0 && c.Km == null) ? null : JsonSerializer.Serialize(c, Web);

    private static TimeSpan? Clock(string? s) =>
        TimeSpan.TryParseExact(s?.Trim(), [@"hh\:mm", @"h\:mm"], CultureInfo.InvariantCulture, out var t) && t < TimeSpan.FromHours(24) ? t : null;

    /// <summary>Checks and tidies a rate card from the listing form. Returns null when it has no services.</summary>
    public static RateCard? Normalize(RateCard? c)
    {
        if (c == null || ((c.Options == null || c.Options.Count == 0) && c.Km == null)) return null;
        c = c with { Options = c.Options ?? [] };
        if (c.Options.Count > 100) throw new AppException("A rate card can have up to 100 services.");
        if ((c.Extras?.Count ?? 0) > 30) throw new AppException("A rate card can have up to 30 extras.");
        static string? T(string? s, int max) => string.IsNullOrWhiteSpace(s) ? null : s.Trim()[..Math.Min(max, s.Trim().Length)];
        var used = new HashSet<string>();
        string Id(string? id, string prefix, int k)
        {
            var v = string.IsNullOrWhiteSpace(id) ? $"{prefix}{k + 1}" : id.Trim()[..Math.Min(20, id.Trim().Length)];
            while (!used.Add(v)) v += "x";
            return v;
        }
        var options = c.Options.Select((o, k) =>
        {
            var title = T(o.Title, 120) ?? throw new AppException($"Service {k + 1}: enter a name (e.g. Central London).");
            if (o.Price <= 0) throw new AppException($"{title}: enter a price above 0.");
            if (o.GuidedPrice is <= 0) throw new AppException($"{title}: the guided price must be above 0, or left empty.");
            if (o.Hours is < 0 or > 240 || o.Km is < 0 or > 5000) throw new AppException($"{title}: hours or km look wrong.");
            var group = Groups.Contains(o.Group) ? o.Group : "Other";
            var transfer = IsTransfer(group);
            if (transfer && string.IsNullOrWhiteSpace(o.Place)) throw new AppException($"{title}: enter the pickup point (airport or station).");
            if (o.ReturnPrice is <= 0) throw new AppException($"{title}: the return price must be above 0, or left empty (twice the one-way price).");
            if (o.Minutes is < 0 or > 2880 || o.FreeWaitMinutes is < 0 or > 600) throw new AppException($"{title}: journey or waiting time looks wrong.");
            return new RateOption(Id(o.Id, "s", k), group, T(o.Place, 80), title, Math.Round(o.Price, 2), o.GuidedPrice == null ? null : Math.Round(o.GuidedPrice.Value, 2),
                o.Hours, o.Km, T(o.Description, 600), T(o.Inclusions, 400), T(o.Exclusions, 400),
                transfer && o.ReturnPrice != null ? Math.Round(o.ReturnPrice.Value, 2) : null, transfer && o.Shared, transfer ? o.Minutes : null,
                transfer ? o.FreeWaitMinutes : null, transfer && o.MeetGreet);
        }).ToList();
        var extras = (c.Extras ?? []).Where(e => !string.IsNullOrWhiteSpace(e.Label)).Select((e, k) =>
        {
            if (e.Price < 0) throw new AppException($"{e.Label}: the price can't be negative.");
            return new RateExtra(Id(e.Id, "e", k), T(e.Label, 80)!, Math.Round(e.Price, 2));
        }).ToList();
        KmRate? km = null;
        if (c.Km is { } k)
        {
            if (k.PerKm <= 0) throw new AppException("Price per km: enter the rate per km (above 0).");
            if (k.BaseFare < 0 || k.MinFare < 0) throw new AppException("Price per km: base and minimum fare can't be negative.");
            if (k.IncludedKm is < 0 or > 500 || k.MaxKm is < 1 or > 3000) throw new AppException("Price per km: included km 0 to 500, longest trip 1 to 3000 km.");
            if (k.FreeWaitMinutes is < 0 or > 600) throw new AppException("Price per km: free waiting time looks wrong.");
            var cities = (k.Cities ?? []).Select(x => T(x, 60)).OfType<string>().Distinct(StringComparer.OrdinalIgnoreCase).Take(30).ToList();
            km = new KmRate(Math.Round(k.BaseFare, 2), Math.Round(k.PerKm, 2), Math.Round(k.MinFare, 2), k.IncludedKm, k.MaxKm, cities, k.FreeWaitMinutes, k.MeetGreet);
        }
        TransferRules? rules = null;
        if (c.Transfer is { } r && (options.Any(o => IsTransfer(o.Group)) || km != null))
        {
            if (r.NightPercent is < 0 or > 200) throw new AppException("The night surcharge must be 0 to 200%.");
            if (r.NightPercent > 0 && (Clock(r.NightFrom) == null || Clock(r.NightTo) == null)) throw new AppException("Enter the night hours as HH:mm, e.g. 22:00 to 06:00.");
            if (r.FreeCancelHours is < 0 or > 720 || r.MinNoticeHours is < 0 or > 720) throw new AppException("Notice and cancellation hours must be 0 to 720.");
            rules = new TransferRules(Math.Round(r.NightPercent, 2), r.NightPercent > 0 ? Clock(r.NightFrom)!.Value.ToString(@"hh\:mm") : null,
                r.NightPercent > 0 ? Clock(r.NightTo)!.Value.ToString(@"hh\:mm") : null, r.FreeCancelHours, r.MinNoticeHours);
        }
        var vehicles = (c.Vehicles ?? []).Where(v => !string.IsNullOrWhiteSpace(v.Name)).Take(6).Select((v, k) =>
        {
            var name = T(v.Name, 60)!;
            if (v.Seats is < 1 or > 60 || v.Bags is < 0 or > 60) throw new AppException($"{name}: seats 1 to 60, bags 0 to 60.");
            var prices = (v.Prices ?? []).Where(p => p.Value > 0 && options.Any(o => o.Id == p.Key)).ToDictionary(p => p.Key, p => Math.Round(p.Value, 2));
            KmRate? vkm = null;
            if (v.Km is { PerKm: > 0 } k2)
            {
                if (k2.BaseFare < 0 || k2.MinFare < 0) throw new AppException($"{name}: base and minimum fare can't be negative.");
                vkm = new KmRate(Math.Round(k2.BaseFare, 2), Math.Round(k2.PerKm, 2), Math.Round(k2.MinFare, 2), km?.IncludedKm ?? k2.IncludedKm, km?.MaxKm ?? k2.MaxKm, km?.Cities, km?.FreeWaitMinutes, km?.MeetGreet ?? false);
            }
            if (prices.Count == 0 && vkm == null) throw new AppException($"{name}: enter a price for at least one service (or a price per km).");
            return new VehicleChoice(Id(v.Id, "v", k), name, v.Seats, v.Bags, prices, vkm);
        }).ToList();
        return new RateCard(options, extras, rules, km, vehicles.Count > 0 ? vehicles : null);
    }

    /// <summary>The card as one of its other vehicles sees it: that vehicle's prices (return price scaled the same way), price per km and seats / bags.</summary>
    public static (RateCard Card, int? Seats, int? Bags, string? Name) ForVehicle(RateCard c, string? vehicleId, int? seats, int? bags)
    {
        if (string.IsNullOrEmpty(vehicleId)) return (c, seats, bags, null);
        var v = c.Vehicles?.FirstOrDefault(x => x.Id == vehicleId) ?? throw new AppException("That vehicle is no longer offered. Please choose again.");
        var options = c.Options.Where(o => v.Prices?.ContainsKey(o.Id) == true).Select(o =>
        {
            var p = v.Prices![o.Id];
            var factor = o.Price > 0 ? p / o.Price : 1;
            return o with { Price = p, ReturnPrice = o.ReturnPrice == null ? null : Math.Round(o.ReturnPrice.Value * factor, 2), GuidedPrice = o.GuidedPrice == null ? null : Math.Round(o.GuidedPrice.Value * factor, 2) };
        }).ToList();
        return (c with { Options = options, Km = v.Km }, v.Seats, v.Bags, v.Name);
    }

    /// <summary>The fare for one leg of <paramref name="km"/> km.</summary>
    public static decimal KmFare(KmRate k, decimal km) => Math.Round(Math.Max(k.MinFare, k.BaseFare + k.PerKm * Math.Max(0, Math.Ceiling(km) - k.IncludedKm)), 2);

    /// <summary>The cheapest service: used as the listing's "from" price on cards and in deals.</summary>
    public static decimal FromPrice(RateCard c) => c.Options.Count > 0 ? c.Options.Min(o => o.Price) : Math.Max(c.Km!.MinFare, c.Km.BaseFare);

    public static string Name(RateOption o) => o.Place == null ? $"{o.Group}: {o.Title}" : $"{o.Place} → {o.Title}";

    private static bool AtNight(TransferRules? r, DateTime at)
    {
        if (r == null || r.NightPercent <= 0 || Clock(r.NightFrom) is not { } from || Clock(r.NightTo) is not { } to) return false;
        var t = at.TimeOfDay;
        return from > to ? t >= from || t < to : t >= from && t < to;
    }

    /// <summary>How many vehicles a group needs (private transfers), from the vehicle's seats and bags.</summary>
    public static int VehiclesNeeded(int passengers, int bags, int? seats, int? vehicleBags)
    {
        var bySeats = seats is > 0 ? (int)Math.Ceiling(passengers / (double)seats.Value) : 1;
        var byBags = vehicleBags is > 0 ? (int)Math.Ceiling(bags / (double)vehicleBags.Value) : 1;
        return Math.Max(1, Math.Max(bySeats, byBags));
    }

    private static string? Clip(string? s, int max) => string.IsNullOrWhiteSpace(s) ? null : s.Trim().Length > max ? s.Trim()[..max] : s.Trim();

    /// <summary>
    /// The seller's own price for one vehicle (or, for shared transfers, the whole party) with this selection, and a readable summary
    /// for the booking. <paramref name="booking"/>: a transfer must then carry the journey. Seats / bags come from the listing details.
    /// </summary>
    public static (decimal Base, string Summary) Price(RateCard c, RateSelection? sel, int quantity = 1, int? seats = null, int? bags = null, bool booking = false)
    {
        if (sel == null || string.IsNullOrWhiteSpace(sel.OptionId)) throw new AppException("Choose a service from the rate card.");
        if (sel.OptionId == KmOption) return KmPrice(c, sel, quantity, seats, bags, booking);
        var o = c.Options.FirstOrDefault(x => x.Id == sel.OptionId) ?? throw new AppException("That service is no longer offered. Please choose again.");
        if (sel.Guided && o.GuidedPrice == null) throw new AppException($"{o.Title} has no guided option.");
        decimal price;
        var parts = new List<string>();
        if (IsTransfer(o.Group))
        {
            var t = sel.Trip;
            if (t == null && booking) throw new AppException("Enter the pickup date and time, passengers and bags for the transfer.");
            var pax = t == null ? 1 : t.Adults + t.Children;
            var ret = t?.Return == true;
            if (t != null)
            {
                if (t.Adults < 1 || t.Adults > 60 || t.Children is < 0 or > 60 || t.Infants is < 0 or > 20 || t.Bags is < 0 or > 100) throw new AppException("Check the number of passengers and bags.");
                var notice = c.Transfer?.MinNoticeHours ?? 0;
                if (t.PickupAt < DateTime.UtcNow.AddHours(notice)) throw new AppException(notice > 0 ? $"Pickup must be at least {notice} hour(s) from now." : "The pickup time is in the past.");
                if (ret && (t.ReturnAt == null || t.ReturnAt <= t.PickupAt)) throw new AppException("Enter a return date and time after the pickup.");
                if (o.Shared && quantity != 1) throw new AppException("A shared transfer is booked once for the whole party: enter the passengers instead.");
                if (!o.Shared)
                {
                    var need = VehiclesNeeded(pax + t.Infants, t.Bags, seats, bags);
                    if (need > quantity)
                        throw new AppException($"This vehicle takes up to {(seats is > 0 ? $"{seats} passengers" : "")}{(seats is > 0 && bags is > 0 ? " and " : "")}{(bags is > 0 ? $"{bags} bags" : "")}. Book {need} vehicles or choose a bigger one.");
                }
            }
            var trip = ret ? o.ReturnPrice ?? o.Price * 2 : o.Price;
            var leg = ret ? trip / 2 : trip;
            var nightLegs = t == null ? 0 : (AtNight(c.Transfer, t.PickupAt) ? 1 : 0) + (ret && AtNight(c.Transfer, t.ReturnAt!.Value) ? 1 : 0);
            var night = Math.Round(leg * (c.Transfer?.NightPercent ?? 0) / 100m * nightLegs, 2);
            price = (trip + night) * (o.Shared ? pax : 1);

            var route = t?.Reverse == true ? $"{o.Title} → {o.Place}" : $"{o.Place} → {o.Title}";
            parts.Add($"{route} · {(o.Shared ? "Shared" : "Private")} · {(ret ? "Return" : "One way")}");
            if (t != null)
            {
                parts.Add($"Pickup {t.PickupAt:dd MMM yyyy HH:mm}{(Clip(t.FlightNumber, 20) is { } f ? $" ({f})" : "")}");
                parts.Add($"{t.Adults} adult(s){(t.Children > 0 ? $", {t.Children} child(ren)" : "")}{(t.Infants > 0 ? $", {t.Infants} infant(s)" : "")}, {t.Bags} bag(s)");
                if (Clip(t.PickupAddress, 150) is { } pa) parts.Add($"From: {pa}");
                if (Clip(t.DropAddress, 150) is { } da) parts.Add($"To: {da}");
                if (ret) parts.Add($"Return {t.ReturnAt:dd MMM yyyy HH:mm}{(Clip(t.ReturnFlightNumber, 20) is { } rf ? $" ({rf})" : "")}");
                if (night > 0) parts.Add($"Night surcharge {c.Transfer!.NightPercent:0.##}%");
            }
            if (o.MeetGreet) parts.Add("Meet & greet");
            if (o.FreeWaitMinutes is > 0) parts.Add($"{o.FreeWaitMinutes} min free waiting");
            if (c.Transfer?.FreeCancelHours is > 0) parts.Add($"Free cancellation up to {c.Transfer.FreeCancelHours} h before pickup");
        }
        else
        {
            price = sel.Guided ? o.GuidedPrice!.Value : o.Price;
            parts.Add(Name(o) + (o.GuidedPrice != null ? (sel.Guided ? " (guided)" : " (non-guided)") : ""));
            if (o.Hours != null || o.Km != null) parts[0] += $" · {string.Join(" / ", new[] { o.Hours != null ? $"{o.Hours} hrs" : null, o.Km != null ? $"{o.Km} km" : null }.Where(x => x != null))}";
        }
        foreach (var id in (sel.Extras ?? []).Distinct())
        {
            var e = c.Extras.FirstOrDefault(x => x.Id == id) ?? throw new AppException("An extra you chose is no longer offered. Please choose again.");
            price += e.Price;
            parts.Add($"+ {e.Label}");
        }
        var summary = string.Join(IsTransfer(o.Group) ? " · " : " ", parts);
        return (price, summary.Length > 1000 ? summary[..1000] : summary);
    }

    /// <summary>Price by distance: the km come from the server's distance check (MarketService), never from the buyer.</summary>
    private static (decimal Base, string Summary) KmPrice(RateCard c, RateSelection sel, int quantity, int? seats, int? bags, bool booking)
    {
        var k = c.Km ?? throw new AppException("This vehicle has no price per km.");
        var t = sel.Trip ?? throw new AppException("Enter the pickup, drop, date and time for the transfer.");
        if (string.IsNullOrWhiteSpace(t.From) || string.IsNullOrWhiteSpace(t.To)) throw new AppException("Choose the pickup and the drop.");
        if (t.Km is not { } km || km <= 0) throw new AppException("We couldn't work out the distance for this trip. Choose places from the list, or send a transfer request.");
        if (km > k.MaxKm) throw new AppException($"This vehicle takes trips up to {k.MaxKm} km (this one is about {km:0} km).");
        if (t.Adults < 1 || t.Adults > 60 || t.Children is < 0 or > 60 || t.Infants is < 0 or > 20 || t.Bags is < 0 or > 100) throw new AppException("Check the number of passengers and bags.");
        var notice = c.Transfer?.MinNoticeHours ?? 0;
        if (t.PickupAt < Places.LocalNow(t.From).AddHours(notice)) throw new AppException(notice > 0 ? $"Pickup must be at least {notice} hour(s) from now." : "The pickup time is in the past.");
        if (t.Return && (t.ReturnAt == null || t.ReturnAt <= t.PickupAt)) throw new AppException("Enter a return date and time after the pickup.");
        var need = VehiclesNeeded(t.Adults + t.Children + t.Infants, t.Bags, seats, bags);
        if (booking && need > quantity) throw new AppException($"Your group needs {need} vehicles of this type. Book {need} or choose a bigger one.");
        var leg = KmFare(k, km);
        var nightLegs = (AtNight(c.Transfer, t.PickupAt) ? 1 : 0) + (t.Return && AtNight(c.Transfer, t.ReturnAt!.Value) ? 1 : 0);
        var night = Math.Round(leg * (c.Transfer?.NightPercent ?? 0) / 100m * nightLegs, 2);
        var price = leg * (t.Return ? 2 : 1) + night;
        var parts = new List<string> { $"{Clip(t.From, 80)} → {Clip(t.To, 80)} · about {km:0} km · Private · {(t.Return ? "Return" : "One way")}",
            $"Pickup {t.PickupAt:dd MMM yyyy HH:mm}{(Clip(t.FlightNumber, 20) is { } f ? $" ({f})" : "")}",
            $"{t.Adults} adult(s){(t.Children > 0 ? $", {t.Children} child(ren)" : "")}{(t.Infants > 0 ? $", {t.Infants} infant(s)" : "")}, {t.Bags} bag(s)" };
        if (Clip(t.PickupAddress, 150) is { } pa) parts.Add($"From: {pa}");
        if (Clip(t.DropAddress, 150) is { } da) parts.Add($"To: {da}");
        if (t.Return) parts.Add($"Return {t.ReturnAt:dd MMM yyyy HH:mm}{(Clip(t.ReturnFlightNumber, 20) is { } rf ? $" ({rf})" : "")}");
        if (night > 0) parts.Add($"Night surcharge {c.Transfer!.NightPercent:0.##}%");
        if (k.MeetGreet) parts.Add("Meet & greet");
        if (k.FreeWaitMinutes is > 0) parts.Add($"{k.FreeWaitMinutes} min free waiting");
        if (c.Transfer?.FreeCancelHours is > 0) parts.Add($"Free cancellation up to {c.Transfer.FreeCancelHours} h before pickup");
        foreach (var id in (sel.Extras ?? []).Distinct())
        {
            var e = c.Extras.FirstOrDefault(x => x.Id == id) ?? throw new AppException("An extra you chose is no longer offered. Please choose again.");
            price += e.Price; parts.Add($"+ {e.Label}");
        }
        var summary = string.Join(" · ", parts);
        return (price, summary.Length > 1000 ? summary[..1000] : summary);
    }

    /// <summary>The card with each price turned into the viewer's price. <paramref name="viewerPrice"/> maps a seller base price to the viewer's price.</summary>
    public static RateCardView View(RateCard c, Func<decimal, decimal>? viewerPrice)
    {
        decimal? P(decimal b) => viewerPrice == null ? null : viewerPrice(b);
        var reference = FromPrice(c);
        return new RateCardView(
            c.Options.Select(o => new RateOptionView(o.Id, o.Group, o.Place, o.Title, P(o.Price), o.GuidedPrice == null ? null : P(o.GuidedPrice.Value),
                o.Hours, o.Km, o.Description, o.Inclusions, o.Exclusions,
                IsTransfer(o.Group) ? P(o.ReturnPrice ?? o.Price * 2) : null, o.Shared, o.Minutes, o.FreeWaitMinutes, o.MeetGreet)).ToList(),
            // An extra adds the same amount whichever service is chosen (percent or fixed price levels).
            c.Extras.Select(e => new RateExtraView(e.Id, e.Label, viewerPrice == null ? null : Math.Round(viewerPrice(reference + e.Price) - viewerPrice(reference), 2))).ToList(),
            c.Transfer, c.Km == null && c.Vehicles?.Any(v => v.Km != null) != true ? null : new KmInfoView((c.Km ?? c.Vehicles!.First(v => v.Km != null).Km!).Cities ?? [], (c.Km ?? c.Vehicles!.First(v => v.Km != null).Km!).MaxKm, c.Km?.FreeWaitMinutes, c.Km?.MeetGreet ?? false),
            c.Vehicles?.Select(v => new VehicleView(v.Id, v.Name, v.Seats, v.Bags, (v.Prices ?? []).ToDictionary(p => p.Key, p => P(p.Value)), v.Km != null)).ToList());
    }
}
