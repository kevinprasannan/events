using Marketplace4Travel.Api.Contracts;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>
/// A transfer on one day of a package. Kind: Arrival (airport / station → hotel), Departure (hotel → airport / station),
/// Inter-city (hotel → hotel in another place), Sightseeing (a day with the vehicle), Local (any other drop).
/// </summary>
public record PackageTransfer(string Kind, string? From, string? To, string? Time, string? Vehicle, bool Shared, int? Minutes, int? Km, string? Notes);
public record PackageMeals(bool Breakfast, bool Lunch, bool Dinner);
public record PackageHotel(string? Name, int? Stars, string? RoomType, int? Nights, string? Location);
public record PackageFlight(string? Airline, string? FlightNumber, string? From, string? To, string? Depart, string? Arrive);
/// <summary>One day of the itinerary. Hotel / flight are optional; activities are short lines.</summary>
/// <remarks>Coach and Guide (owner, 22 Nov 2026, from a day-by-day itinerary form: "Coach: Private coach, Guide: Local guide"): optional, added.</remarks>
public record PackageDay(int Day, string Title, string? Description, string? Image, string? Location, List<PackageTransfer>? Transfers, PackageMeals? Meals,
    PackageHotel? Hotel, PackageFlight? Flight, List<string>? Activities, string? Coach = null, string? Guide = null, List<PackageDayItem>? Items = null);
/// <summary>A tour / service on one day (owner, 22 Nov 2026, from a day-wise form: Type, Vehicle, Guide, Optional tour, Itinerary): optional, added.</summary>
public record PackageDayItem(string Type, string? Vehicle, string? Guide, bool Optional, string? Details);
/// <summary>An optional extra the buyer can tick (priced per person, net to the seller like the package price).</summary>
public record PackageAddon(string Id, string Name, string? Description, decimal Price);
public record PackageFaq(string Question, string Answer);
/// <summary>Payment milestone (owner, 20 Nov 2026): a share of the price, due on confirmation (DaysBefore = null) or N days before departure.</summary>
public record PayMilestone(string Label, decimal Percent, int? DaysBefore);
/// <summary>Cancellation step: cancelled at least DaysBefore days before departure → RefundPercent back. Closer than the last step: no refund.</summary>
public record CancelStep(int DaysBefore, decimal RefundPercent);
/// <summary>
/// Holiday prices per person by occupancy (owner, 20 Nov 2026), the seller's own prices in the listing currency: twin / double share (the
/// listing price), single supplement (on top of twin), triple share, child with bed, child without bed, infant; GST / TCS notes.
/// </summary>
public record PackageFares(decimal Twin, decimal? SingleSupplement, decimal? Triple, decimal? ChildWithBed, decimal? ChildNoBed, decimal? Infant, bool Gst = false, bool Tcs = false);
/// <summary>The buyer's travellers by occupancy for a holiday with <see cref="PackageFares"/>.</summary>
public record PackagePick(int Twin, int Single, int Triple, int ChildBed, int ChildNoBed, int Infant);
/// <summary>
/// A choice in a holiday package's option group (owner, 26 Nov 2026: "multiple options: flight pairs, different hotels, car for two or SUV
/// or sharing, extra bed"; chose hotel category, flights, transport and meal plan, each priced as a difference on the base package).
/// Adult / Child / Infant = the difference per person (meals: per person per night; private transport: Adult = per vehicle for the whole
/// trip, Seats = persons per vehicle). Child empty = same as adult (hotels: child with bed only), Infant empty = 0. The first choice of a
/// group is the one included in the base price.
/// </summary>
public record PkgChoice(string Id, string Name, string? Detail, decimal Adult, decimal? Child = null, decimal? Infant = null, int? Seats = null, string? Kind = null);
public record PkgOptionGroups(List<PkgChoice>? Hotels = null, List<PkgChoice>? Flights = null, List<PkgChoice>? Transport = null, List<PkgChoice>? Meals = null);
public record PackageDestination(string City, string? State, string Country);
/// <summary>Tours (sightseeing / activities): a departure time with its own places per date.</summary>
public record TourSlot(string Id, string Time, int Capacity, string? Label);
/// <summary>Tours: a ticket type priced on its own (seller's net price per person), e.g. Adult 12+, Child 3-11.</summary>
public record TourTicket(string Id, string Name, string? AgeRange, decimal Price);
/// <summary>Tours: a stop on the route, with how long and whether admission is included.</summary>
public record TourStop(string Name, string? Duration, string? Description, string? Image, bool Admission);
/// <summary>What the buyer picked on a tour: the time and how many of each ticket.</summary>
public record TourPick(string? SlotId, Dictionary<string, int>? Tickets);
public record TourTicketView(string Id, string Name, string? AgeRange, decimal? Price);
public record TourSlotLeft(string Id, string Time, string? Label, int Capacity, int Left);

/// <summary>
/// Package builder (owner reference: a holiday detail page with quick facts, day-by-day itinerary, add-ons with a live quote,
/// FAQs and "good to know"). Stored as JSON on the listing (Holidays; a lighter version for Activities and Sightseeing).
/// Departures and seats use the listing's own dates and stock (or the date-wise calendar).
/// </summary>
public record PackageInfo(
    string? Overview, List<string>? Highlights, List<string>? Tags, string? PackageType,
    int? Nights, int? Days, List<PackageDestination>? Destinations, int? StarRating, string? HotelCategory, string? GroupSize, string? Difficulty,
    bool TourManager, bool Guide, bool AirportTransfer, bool VisaRequired, bool PassportRequired, string? Meals,
    List<PackageDay>? Itinerary, List<PackageAddon>? Addons, decimal? ChildPrice, decimal? SingleSupplement,
    int? BookingDeadlineDays, bool Waitlist, List<PackageFaq>? Faqs, List<string>? GoodToKnow, string? Label,
    // Tours (sightseeing / activities): what makes the page attractive, and bookable times and ticket types.
    string? TourCategory = null, string? DurationText = null, List<string>? Languages = null, string? MeetingPoint = null, bool Pickup = false, string? PickupArea = null,
    List<TourStop>? Stops = null, List<TourTicket>? Tickets = null, List<TourSlot>? Slots = null,
    bool SkipLine = false, bool MobileTicket = false, bool Wheelchair = false, int? FreeCancelHours = null,
    // International packages: is the visa part of it? Included / Not included / On arrival / Not required, with a note.
    string? Visa = null, string? VisaNote = null,
    // Holidays: when the money is due, and how much comes back on a cancellation.
    List<PayMilestone>? Payments = null, List<CancelStep>? Cancellation = null,
    PackageFares? Fares = null,
    // Holidays: choices the buyer picks (hotel category, flights, transport, meal plan), each a difference on the base price.
    PkgOptionGroups? Options = null);

/// <summary>The package as a buyer sees it: add-on prices already at the buyer's price.</summary>
public record PackageAddonView(string Id, string Name, string? Description, decimal? Price);

public static class Packages
{
    public static readonly string[] TransferKinds = ["Arrival", "Departure", "Inter-city", "Sightseeing", "Local"];
    public static readonly HashSet<Domain.InventoryCategory> Categories = [Domain.InventoryCategory.Holidays, Domain.InventoryCategory.Activity, Domain.InventoryCategory.Sightseeing, Domain.InventoryCategory.Mice];

    public static PackageInfo? Parse(string? json) => string.IsNullOrWhiteSpace(json) ? null : Json.Deserialize<PackageInfo>(json);

    private static string? C(string? s, int max) => string.IsNullOrWhiteSpace(s) ? null : s.Trim().Length > max ? s.Trim()[..max] : s.Trim();
    private static List<string> L(List<string>? l, int count, int max) => (l ?? []).Select(x => C(x, max)).Where(x => x != null).Select(x => x!).Take(count).ToList();

    /// <summary>Cleans and checks what the seller sent (limits keep the page fast).</summary>
    public static PackageInfo Normalize(PackageInfo p)
    {
        if ((p.Itinerary?.Count ?? 0) > 60) throw new AppException("A package can have up to 60 days.");
        if ((p.Addons?.Count ?? 0) > 30) throw new AppException("A package can have up to 30 add-ons.");
        if ((p.Faqs?.Count ?? 0) > 30) throw new AppException("A package can have up to 30 questions.");
        if (p.Nights is < 0 or > 365 || p.Days is < 0 or > 366) throw new AppException("Check the number of nights / days.");
        if (p.ChildPrice is < 0 || p.SingleSupplement is < 0) throw new AppException("Prices can't be negative.");
        if (p.BookingDeadlineDays is < 0 or > 365) throw new AppException("Booking deadline must be 0 to 365 days before travel.");
        var addons = (p.Addons ?? []).Where(a => !string.IsNullOrWhiteSpace(a.Name)).Select((a, k) =>
        {
            if (a.Price < 0) throw new AppException("Add-on prices can't be negative.");
            var id = string.IsNullOrWhiteSpace(a.Id) ? $"a{k + 1}" : new string(a.Id.Trim().Where(char.IsLetterOrDigit).Take(20).ToArray());
            return new PackageAddon(id.Length == 0 ? $"a{k + 1}" : id, C(a.Name, 120)!, C(a.Description, 300), Math.Round(a.Price, 2));
        }).ToList();
        if (addons.Select(a => a.Id).Distinct().Count() != addons.Count) addons = addons.Select((a, k) => a with { Id = $"a{k + 1}" }).ToList();
        var days = (p.Itinerary ?? []).Where(d => !string.IsNullOrWhiteSpace(d.Title) || !string.IsNullOrWhiteSpace(d.Description)).Select((d, k) => new PackageDay(
            k + 1, C(d.Title, 120) ?? $"Day {k + 1}", C(d.Description, 2000), Image(d.Image), C(d.Location, 120),
            (d.Transfers ?? []).Where(t => !string.IsNullOrWhiteSpace(t.From) || !string.IsNullOrWhiteSpace(t.To) || !string.IsNullOrWhiteSpace(t.Vehicle)).Take(6)
                .Select(t => new PackageTransfer(TransferKinds.Contains(t.Kind) ? t.Kind : "Local", C(t.From, 120), C(t.To, 120), C(t.Time, 20), C(t.Vehicle, 80), t.Shared,
                    t.Minutes is > 0 and <= 2880 ? t.Minutes : null, t.Km is > 0 and <= 5000 ? t.Km : null, C(t.Notes, 300))).ToList(),
            d.Meals is { } m && (m.Breakfast || m.Lunch || m.Dinner) ? m : null,
            d.Hotel is { } h && !string.IsNullOrWhiteSpace(h.Name) ? new PackageHotel(C(h.Name, 120), h.Stars is >= 1 and <= 7 ? h.Stars : null, C(h.RoomType, 80), h.Nights is >= 1 and <= 60 ? h.Nights : null, C(h.Location, 120)) : null,
            d.Flight is { } f && (!string.IsNullOrWhiteSpace(f.Airline) || !string.IsNullOrWhiteSpace(f.FlightNumber)) ? new PackageFlight(C(f.Airline, 60), C(f.FlightNumber, 20), C(f.From, 60), C(f.To, 60), C(f.Depart, 20), C(f.Arrive, 20)) : null,
            L(d.Activities, 15, 160), C(d.Coach, 80), C(d.Guide, 80),
            (d.Items ?? []).Where(x => !string.IsNullOrWhiteSpace(x.Type) || !string.IsNullOrWhiteSpace(x.Details)).Take(10)
                .Select(x => new PackageDayItem(C(x.Type, 80) ?? "Tour", C(x.Vehicle, 80), C(x.Guide, 80), x.Optional, C(x.Details, 1000))).ToList() is { Count: > 0 } items ? items : null)).ToList();
        if ((p.Tickets?.Count ?? 0) > 10 || (p.Slots?.Count ?? 0) > 24 || (p.Stops?.Count ?? 0) > 20) throw new AppException("Up to 10 ticket types, 24 time slots and 20 stops.");
        var tickets = (p.Tickets ?? []).Where(t => !string.IsNullOrWhiteSpace(t.Name)).Select((t, k) =>
        {
            if (t.Price < 0) throw new AppException($"{t.Name}: the price can't be negative.");
            return new TourTicket($"t{k + 1}", C(t.Name, 40)!, C(t.AgeRange, 20), Math.Round(t.Price, 2));
        }).ToList();
        var slots = (p.Slots ?? []).Where(x => !string.IsNullOrWhiteSpace(x.Time)).Select((x, k) =>
        {
            var time = TimeSpan.TryParse(x.Time, out var ts) && ts < TimeSpan.FromHours(24) ? ts.ToString(@"hh\:mm") : throw new AppException($"Time slot \"{x.Time}\": enter it as HH:mm.");
            if (x.Capacity is < 1 or > 1000) throw new AppException($"Time slot {time}: places must be 1 to 1000.");
            return new TourSlot($"s{k + 1}", time, x.Capacity, C(x.Label, 40));
        }).OrderBy(x => x.Time).ToList();
        if (slots.Select(x => x.Time).Distinct().Count() != slots.Count) throw new AppException("Two time slots have the same time.");
        var stops = (p.Stops ?? []).Where(x => !string.IsNullOrWhiteSpace(x.Name)).Select(x => new TourStop(C(x.Name, 100)!, C(x.Duration, 30), C(x.Description, 600), Image(x.Image), x.Admission)).ToList();
        if (p.FreeCancelHours is < 0 or > 720) throw new AppException("Free cancellation must be 0 to 720 hours before.");
        var pays = (p.Payments ?? []).Where(x => x.Percent > 0).Take(6).Select((x, k) =>
        {
            if (x.Percent > 100) throw new AppException("A payment milestone can't be more than 100%.");
            if (x.DaysBefore is < 0 or > 365) throw new AppException("Payment milestones: days before departure must be 0 to 365.");
            return new PayMilestone(C(x.Label, 40) ?? (k == 0 ? "Booking" : $"Payment {k + 1}"), Math.Round(x.Percent, 2), x.DaysBefore);
        }).OrderBy(x => x.DaysBefore == null ? 0 : 1).ThenByDescending(x => x.DaysBefore).ToList();
        if (pays.Count > 0 && pays.Sum(x => x.Percent) != 100) throw new AppException($"Payment milestones must add up to 100% (now {pays.Sum(x => x.Percent):0.##}%).");
        PackageFares? fares = null;
        if (p.Fares is { } f && f.Twin > 0)
        {
            if (new[] { f.SingleSupplement, f.Triple, f.ChildWithBed, f.ChildNoBed, f.Infant }.Any(x => x is < 0)) throw new AppException("Package prices can't be negative.");
            decimal? R(decimal? x) => x == null ? null : Math.Round(x.Value, 2);
            fares = new PackageFares(Math.Round(f.Twin, 2), R(f.SingleSupplement), R(f.Triple), R(f.ChildWithBed), R(f.ChildNoBed), R(f.Infant), f.Gst, f.Tcs);
        }
        else if (p.Fares != null && p.Fares.Twin <= 0 && new[] { p.Fares.SingleSupplement, p.Fares.Triple, p.Fares.ChildWithBed, p.Fares.ChildNoBed, p.Fares.Infant }.Any(x => x > 0))
            throw new AppException("Enter the twin / double share price first.");
        var cancel = (p.Cancellation ?? []).Take(8).Select(x =>
        {
            if (x.DaysBefore is < 0 or > 365) throw new AppException("Cancellation schedule: days before departure must be 0 to 365.");
            if (x.RefundPercent is < 0 or > 100) throw new AppException("Cancellation schedule: refund must be 0 to 100%.");
            return new CancelStep(x.DaysBefore, Math.Round(x.RefundPercent, 2));
        }).OrderByDescending(x => x.DaysBefore).ToList();
        if (cancel.Select(x => x.DaysBefore).Distinct().Count() != cancel.Count) throw new AppException("Cancellation schedule: each step needs different days.");
        for (var k = 1; k < cancel.Count; k++)
            if (cancel[k].RefundPercent > cancel[k - 1].RefundPercent) throw new AppException("Cancellation schedule: the refund can't grow closer to departure.");
        return new PackageInfo(C(p.Overview, 3000), L(p.Highlights, 20, 160), L(p.Tags, 12, 40), C(p.PackageType, 40), p.Nights, p.Days,
            (p.Destinations ?? []).Where(x => !string.IsNullOrWhiteSpace(x.City)).Take(15).Select(x => new PackageDestination(C(x.City, 80)!, C(x.State, 80), C(x.Country, 80) ?? "India")).ToList(),
            p.StarRating is >= 1 and <= 7 ? p.StarRating : null, C(p.HotelCategory, 60), C(p.GroupSize, 60), C(p.Difficulty, 40),
            p.TourManager, p.Guide, p.AirportTransfer || days.Any(d => d.Transfers?.Any(t => t.Kind is "Arrival" or "Departure") == true),
            p.VisaRequired, p.PassportRequired, C(p.Meals, 120),
            days, addons, p.ChildPrice, p.SingleSupplement, p.BookingDeadlineDays, p.Waitlist,
            (p.Faqs ?? []).Where(f => !string.IsNullOrWhiteSpace(f.Question) && !string.IsNullOrWhiteSpace(f.Answer)).Take(30).Select(f => new PackageFaq(C(f.Question, 300)!, C(f.Answer, 2000)!)).ToList(),
            L(p.GoodToKnow, 20, 300), C(p.Label, 40),
            C(p.TourCategory, 40), C(p.DurationText, 30), L(p.Languages, 10, 30), C(p.MeetingPoint, 300), p.Pickup, C(p.PickupArea, 200),
            stops, tickets, slots, p.SkipLine, p.MobileTicket, p.Wheelchair, p.FreeCancelHours is > 0 ? p.FreeCancelHours : null,
            p.Visa is "Included" or "Not included" or "On arrival" or "Not required" ? p.Visa : null, C(p.VisaNote, 300),
            pays.Count > 0 ? pays : null, cancel.Count > 0 ? cancel : null, fares, NormalizeOptions(p.Options));
    }

    /// <summary>A tour with bookable times or ticket types.</summary>
    public static bool IsTour(PackageInfo? p) => p != null && ((p.Tickets?.Count ?? 0) > 0 || (p.Slots?.Count ?? 0) > 0);

    /// <summary>Day photos: uploaded files or web links only.</summary>
    private static string? Image(string? s)
    {
        s = C(s, 500);
        return s != null && (s.StartsWith("/uploads/") || s.StartsWith("/demo/") || s.StartsWith("https://") || s.StartsWith("http://")) ? s : null;
    }

    public static string Serialize(PackageInfo p) => Json.Serialize(p);

    public static readonly (string Key, string Label)[] ChoiceGroups = [("hotel", "Hotels"), ("flight", "Flights"), ("transport", "Transport"), ("meal", "Meals")];
    public static List<PkgChoice>? Group(PkgOptionGroups? o, string key) => key switch { "hotel" => o?.Hotels, "flight" => o?.Flights, "transport" => o?.Transport, "meal" => o?.Meals, _ => null };

    /// <summary>Checks the option groups on save (names, prices, private vehicles' seats); empty groups are dropped.</summary>
    public static PkgOptionGroups? NormalizeOptions(PkgOptionGroups? o)
    {
        if (o == null) return null;
        List<PkgChoice>? Clean(List<PkgChoice>? l, string what, bool transport = false)
        {
            var list = (l ?? []).Where(c => !string.IsNullOrWhiteSpace(c.Name)).Take(10).Select((c, i) =>
            {
                if (Math.Abs(c.Adult) > 10_000_000 || Math.Abs(c.Child ?? 0) > 10_000_000 || Math.Abs(c.Infant ?? 0) > 10_000_000) throw new AppException($"Check the prices of \"{c.Name}\".");
                var kind = transport ? (c.Kind == "Private" ? "Private" : "Sharing") : null;
                if (kind == "Private" && c.Seats is not (>= 1 and <= 60)) throw new AppException($"\"{c.Name}\": how many persons per vehicle (1 to 60)?");
                return c with { Id = string.IsNullOrWhiteSpace(c.Id) ? Guid.NewGuid().ToString("N")[..8] : c.Id.Trim(), Name = c.Name.Trim()[..Math.Min(80, c.Name.Trim().Length)],
                    Detail = c.Detail?.Trim() is { Length: > 0 } d ? d[..Math.Min(600, d.Length)] : null, Kind = kind, Seats = kind == "Private" ? c.Seats : null };
            }).ToList();
            if (list.Count == 1) throw new AppException($"{what}: add at least two choices, or none (the first one is included in the base price).");
            return list.Count == 0 ? null : list;
        }
        var r = new PkgOptionGroups(Clean(o.Hotels, "Hotel category"), Clean(o.Flights, "Flights"), Clean(o.Transport, "Transport", true), Clean(o.Meals, "Meal plan"));
        return r.Hotels == null && r.Flights == null && r.Transport == null && r.Meals == null ? null : r;
    }

    /// <summary>
    /// The buyer's choices: the total difference for the whole booking (net) split into the part for persons who take a place and the part
    /// for infants, and a summary for the booking. A group not picked = its first choice.
    /// </summary>
    public static (decimal Persons, decimal Infants, string? Summary) Choices(PackageInfo? p, Dictionary<string, string>? picks, int adults, int childBed, int childNoBed, int infants)
    {
        var o = p?.Options;
        if (o == null) return (0, 0, null);
        var nights = Math.Max(1, p!.Nights ?? 1);
        var children = childBed + childNoBed;
        decimal persons = 0, inf = 0; var parts = new List<string>();
        foreach (var (key, label) in ChoiceGroups)
        {
            var list = Group(o, key);
            if (list == null || list.Count == 0) continue;
            var id = picks?.GetValueOrDefault(key);
            var c = id == null ? list[0] : list.FirstOrDefault(x => x.Id == id) ?? throw new AppException($"A {label.ToLowerInvariant()} choice is no longer offered. Please choose again.");
            switch (key)
            {
                case "hotel": persons += c.Adult * adults + (c.Child ?? c.Adult) * childBed + (c.Child ?? 0) * childNoBed; inf += (c.Infant ?? 0) * infants; break;
                case "flight": persons += c.Adult * adults + (c.Child ?? c.Adult) * children; inf += (c.Infant ?? 0) * infants; break;
                case "meal": persons += (c.Adult * adults + (c.Child ?? c.Adult) * children) * nights; break;
                case "transport":
                    if (c.Kind == "Private") { var vehicles = (int)Math.Ceiling((adults + children) / (double)Math.Max(1, c.Seats ?? 1)); persons += c.Adult * vehicles; parts.Add($"{label}: {c.Name} × {vehicles}"); continue; }
                    persons += c.Adult * adults + (c.Child ?? c.Adult) * children; break;
            }
            parts.Add($"{label}: {c.Name}");
        }
        return (persons, inf, parts.Count == 0 ? null : string.Join(" · ", parts));
    }

    /// <summary>Add-ons the buyer ticked: their total (net, per person) and a summary line for the booking.</summary>
    public static (decimal Net, string? Summary) Addons(PackageInfo? p, IEnumerable<string>? chosen)
    {
        var ids = (chosen ?? []).Distinct().ToList();
        if (ids.Count == 0 || p?.Addons == null || p.Addons.Count == 0) return (0, null);
        var picked = new List<PackageAddon>();
        foreach (var id in ids) picked.Add(p.Addons.FirstOrDefault(a => a.Id == id) ?? throw new AppException("An add-on you chose is no longer offered. Please choose again."));
        return (picked.Sum(a => a.Price), "Add-ons: " + string.Join(", ", picked.Select(a => a.Name)));
    }

    /// <summary>The package for a buyer: add-on prices at the buyer's price (markup applied like the package itself), or hidden.</summary>
    public static object? View(PackageInfo? p, Func<decimal, decimal>? viewerPrice, decimal reference)
    {
        if (p == null) return null;
        // A choice's difference at the buyer's level (markup applied like the package), or hidden.
        decimal? Diff(decimal d) => viewerPrice == null ? null : Math.Round(viewerPrice(reference + d) - viewerPrice(reference), 2);
        var addons = (p.Addons ?? []).Select(a => new PackageAddonView(a.Id, a.Name, a.Description,
            viewerPrice == null ? null : Math.Round(viewerPrice(reference + a.Price) - viewerPrice(reference), 2))).ToList();
        return new
        {
            p.Overview, p.Highlights, p.Tags, p.PackageType, p.Nights, p.Days, p.Destinations, p.StarRating, p.HotelCategory, p.GroupSize, p.Difficulty,
            p.TourManager, p.Guide, p.AirportTransfer, p.VisaRequired, p.PassportRequired, p.Meals, p.Itinerary, Addons = addons,
            p.BookingDeadlineDays, p.Waitlist, p.Faqs, p.GoodToKnow, p.Label,
            p.Visa, p.VisaNote, p.Payments, p.Cancellation,
            Options = p.Options == null ? null : ChoiceGroups.Select(g => (g.Key, g.Label, List: Group(p.Options, g.Key))).Where(g => g.List is { Count: > 0 })
                .Select(g => new { g.Key, g.Label, Choices = g.List!.Select(c => new { c.Id, c.Name, c.Detail, c.Kind, c.Seats,
                    Adult = Diff(c.Adult), Child = c.Child is { } ch ? Diff(ch) : null, Infant = c.Infant is { } i ? Diff(i) : null }) }).ToList(),
            Fares = p.Fares == null ? null : new
            {
                Twin = viewerPrice?.Invoke(p.Fares.Twin),
                SingleSupplement = p.Fares.SingleSupplement is { } ss && viewerPrice != null ? Math.Round(viewerPrice(p.Fares.Twin + ss) - viewerPrice(p.Fares.Twin), 2) : (decimal?)null,
                Triple = p.Fares.Triple is { } tr ? viewerPrice?.Invoke(tr) : null,
                ChildWithBed = p.Fares.ChildWithBed is { } cb ? viewerPrice?.Invoke(cb) : null,
                ChildNoBed = p.Fares.ChildNoBed is { } cn ? viewerPrice?.Invoke(cn) : null,
                Infant = p.Fares.Infant is { } inf ? viewerPrice?.Invoke(inf) : null,
                HasSingle = p.Fares.SingleSupplement != null, HasTriple = p.Fares.Triple != null, HasChildBed = p.Fares.ChildWithBed != null, HasChildNoBed = p.Fares.ChildNoBed != null, HasInfant = p.Fares.Infant != null,
                p.Fares.Gst, p.Fares.Tcs,
            },
            p.TourCategory, p.DurationText, p.Languages, p.MeetingPoint, p.Pickup, p.PickupArea, p.Stops, p.Slots, p.SkipLine, p.MobileTicket, p.Wheelchair, p.FreeCancelHours,
            Tickets = (p.Tickets ?? []).Select(t => new TourTicketView(t.Id, t.Name, t.AgeRange, viewerPrice == null ? null : Math.Round(viewerPrice(t.Price), 2))).ToList(),
        };
    }
}
