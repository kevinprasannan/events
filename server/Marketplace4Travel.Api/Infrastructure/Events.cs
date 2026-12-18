using System.Globalization;
using System.Text.RegularExpressions;
using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

public record EventArtist(string Name, string? Role, string? Photo);
public record EventScheduleItem(string Time, string Title);
public record EventFaq(string Question, string Answer);
/// <summary>
/// A part of the venue, placed on the venue canvas (X, Y, W, H in % of the canvas, stage at the top).
/// Kind: Seated (rows × seats, optional curve and aisles), Tables (tables × seats per table, e.g. a banquet hall) or Standing (an open zone with a capacity).
/// Price = the seller's own (Mine) price per ticket in this section; a show can override it.
/// </summary>
public record EventSection(string Id, string Name, string Kind, string? Color, double X, double Y, double W, double H, decimal Price,
    int Rows = 0, int SeatsPerRow = 0, bool Curved = false, string? FirstRow = "A", List<int>? AisleAfter = null,
    List<string>? Blocked = null, List<string>? Wheelchair = null, int Capacity = 0, int Tables = 0, int SeatsPerTable = 0, string? Note = null,
    double Rotate = 0, double Arc = 0, int Taper = 0, string? Shape = null, decimal? ChildPrice = null, Dictionary<string, decimal>? RowPrices = null);
// RowPrices (18 Dec 2026, owner: "seat based price"): seated sections only, row label → the seller's own price of a seat in that row (rows not
// listed cost the section price). A show's own section price moves every row by the same amount (row price + show price − section price).
// ChildPrice (13 Dec 2026): the seller's own price of a child ticket in this section (null = children pay the full price); it applies to every
// show and is never more than that show's full price. Children are "under EventInfo.ChildAge years" and still get their own seat and ticket.
// Shapes (owner, 20 Nov 2026: auditorium layouts fan, horseshoe, U, L, T, Y, V, wedge, bowl, amphitheatre, arena, courtyard, butterfly, dumbbell, crescent, kidney, freeform):
// Rotate = the section turned by degrees (side wings, angled arms); Arc = seated rows on concentric arcs spanning this many degrees (0 = straight, up to 300 for a bowl);
// Taper = seats added per row going back (fan / wedge; negative = reverse fan); Shape of a standing zone: Rect, Rounded, Ellipse, Kidney.
/// <summary>One performance: date and start time, gates open and end (HH:mm), stop sales, and per-section price overrides.</summary>
public record EventShow(string Id, DateTime Start, string? GatesOpen, string? Ends, bool Closed = false, Dictionary<string, decimal>? Prices = null);
/// <summary>Where the seller sells this event besides the Marketplace (visibility): own / partners' websites for travellers (B2C), sub-agents (B2B), partner API.</summary>
public record EventChannels(bool PortalB2C = true, bool PortalB2B = true, bool Api = true);

/// <summary>
/// An event with seat allotment (owner, 20 Nov 2026): venue (hall, auditorium, open ground, stadium) built with the section designer,
/// several shows with seats held per show, rich content, early-bird and group offers, a maximum per order and a seat hold while paying.
/// </summary>
public record EventInfo(
    string? EventType, string? Organiser, string VenueName, string? VenueAddress, string? City, string VenueKind,
    List<EventSection> Sections, List<EventShow> Shows,
    string? Stage = "Stage", double? Latitude = null, double? Longitude = null,
    string? Language = null, string? AgeLimit = null, string? Duration = null,
    List<EventArtist>? LineUp = null, List<EventScheduleItem>? Schedule = null, List<string>? Highlights = null, List<string>? GoodToKnow = null,
    List<EventFaq>? Faqs = null, string? Banner = null,
    DateTime? EarlyBirdUntil = null, decimal? EarlyBirdPercent = null, int? GroupMin = null, decimal? GroupPercent = null,
    int MaxPerOrder = 10, int HoldMinutes = 10, EventChannels? Channels = null,
    double? StageX = null, double? StageY = null, double? StageW = null, bool StageRound = false, string? Layout = null,
    int? ChildAge = null, string? Entry = null);
// ChildAge: child tickets are for children under this age (shown on tickets and at the gate). Entry (13 Dec 2026, owner: "one bar code 5 person, 3 came, 2 late"):
// how guests enter: "Each" = a QR per person (default), "Group" = one QR for the whole booking, "Both". Gate staff can admit part of a booking either way.

/// <summary>What the buyer picked: the show, exact seats (seated / table sections) and tickets per standing section.</summary>
public record EventPick(string? ShowId, List<string>? Seats, Dictionary<string, int>? Standing, List<string>? ChildSeats = null, Dictionary<string, int>? ChildStanding = null);
/// <summary>What the buyer picked on a booking: the option (an event's "event", a manual booking's "issued", an agreed product request "preq:…") and, for events, the show and tickets.</summary>
public record RateSelection(string OptionId = "", bool Guided = false, List<string>? Extras = null, EventPick? Event = null);
/// <summary>Seats taken on a show and tickets left per standing section.</summary>
public record EventTakenDto(string ShowId, List<string> Taken, Dictionary<string, int> StandingLeft, int Left);

public static class Events
{
    public static readonly string[] Kinds = ["Seated", "Tables", "Standing"];
    public static readonly string[] VenueKinds = ["Auditorium", "Hall", "Open ground", "Stadium", "Theatre", "Club", "Other"];
    public static readonly string[] Types = ["Concert", "Comedy", "Theatre", "Conference", "Sports", "Festival", "Workshop", "Exhibition", "Party", "Other"];
    public static readonly string[] EntryModes = ["Each", "Group", "Both"];
    public static string EntryOf(EventInfo e) => EntryModes.Contains(e.Entry) ? e.Entry! : "Each";
    public static bool HasChildPrices(EventInfo e) => e.Sections.Any(s => s.ChildPrice != null);

    public static EventInfo? Parse(string? json) => string.IsNullOrWhiteSpace(json) ? null : Json.Deserialize<EventInfo>(json);
    public static string? Serialize(EventInfo? e) => e == null ? null : Json.Serialize(e);

    private static string? C(string? s, int max) => string.IsNullOrWhiteSpace(s) ? null : s.Trim().Length > max ? s.Trim()[..max] : s.Trim();
    private static string? Clock(string? s) =>
        TimeSpan.TryParseExact(s?.Trim(), [@"hh\:mm", @"h\:mm"], CultureInfo.InvariantCulture, out var t) && t < TimeSpan.FromHours(24) ? t.ToString(@"hh\:mm") : null;
    private static List<string> L(List<string>? l, int n, int max) => (l ?? []).Select(x => C(x, max)).OfType<string>().Distinct().Take(n).ToList();
    private static string? Image(string? s)
    {
        var x = C(s, 500);
        return x != null && (x.StartsWith("/uploads/") || x.StartsWith("/demo/") || x.StartsWith("https://")) ? x : null;
    }
    private static double Pct(double v) => Math.Round(Math.Clamp(double.IsFinite(v) ? v : 0, 0, 100), 2);

    /// <summary>Row label: A, B … Z, AA, AB … starting from the section's first row letter.</summary>
    public static string RowLabel(string? first, int k)
    {
        var start = string.IsNullOrWhiteSpace(first) || !char.IsLetter(first.Trim()[0]) ? 0 : char.ToUpperInvariant(first.Trim()[0]) - 'A';
        var n = start + k;
        return n < 26 ? ((char)('A' + n)).ToString() : $"{(char)('A' + n / 26 - 1)}{(char)('A' + n % 26)}";
    }

    /// <summary>Every seat id of a seated or table section ("S1-A12", "S2-T3-4"); empty for standing.</summary>
    public static IEnumerable<string> SeatIds(EventSection s) => s.Kind switch
    {
        "Seated" => Enumerable.Range(0, s.Rows).SelectMany(r => Enumerable.Range(1, RowSeats(s, r)).Select(n => $"{s.Id}-{RowLabel(s.FirstRow, r)}{n}")),
        "Tables" => Enumerable.Range(1, s.Tables).SelectMany(t => Enumerable.Range(1, s.SeatsPerTable).Select(n => $"{s.Id}-T{t}-{n}")),
        _ => [],
    };

    /// <summary>Seats in a row: the seats per row plus the taper for each row back (at least 1).</summary>
    public static int RowSeats(EventSection s, int row) => Math.Max(1, s.SeatsPerRow + row * s.Taper);
    public static readonly string[] Shapes = ["Rect", "Rounded", "Ellipse", "Kidney"];

    /// <summary>Tickets for sale in a section for one show.</summary>
    public static int Sellable(EventSection s) => s.Kind == "Standing" ? s.Capacity : SeatIds(s).Count() - (s.Blocked?.Count ?? 0);
    public static int SellablePerShow(EventInfo e) => e.Sections.Sum(Sellable);
    public static IEnumerable<EventShow> Upcoming(EventInfo e) => e.Shows.Where(s => !s.Closed && s.Start > DateTime.UtcNow);

    /// <summary>Checks the event from the listing form. Returns null when there is no event.</summary>
    public static EventInfo? Normalize(EventInfo? e)
    {
        if (e == null) return null;
        var venue = C(e.VenueName, 120) ?? throw new AppException("Enter the venue name.");
        var ids = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var sections = (e.Sections ?? []).Where(s => !string.IsNullOrWhiteSpace(s.Name)).Take(40).Select((s, k) =>
        {
            var id = C(s.Id, 6)?.ToUpperInvariant();
            if (id == null || !Regex.IsMatch(id, "^[A-Z0-9]+$") || ids.Contains(id)) { id = $"S{k + 1}"; while (ids.Contains(id)) id += "X"; }
            ids.Add(id);
            var name = C(s.Name, 60)!;
            var kind = Kinds.Contains(s.Kind) ? s.Kind : "Seated";
            if (s.Price <= 0) throw new AppException($"\"{name}\": enter the ticket price.");
            if (s.ChildPrice is { } cp && (cp <= 0 || cp > s.Price)) throw new AppException($"\"{name}\": the child price must be above 0 and not more than the ticket price (leave it empty when children pay the full price).");
            var x = new EventSection(id, name, kind, Regex.IsMatch(s.Color ?? "", "^#[0-9a-fA-F]{6}$") ? s.Color : null,
                Pct(s.X), Pct(s.Y), Math.Max(4, Pct(s.W)), Math.Max(4, Pct(s.H)), Math.Round(s.Price, 2),
                kind == "Seated" ? Math.Clamp(s.Rows, 1, 60) : 0, kind == "Seated" ? Math.Clamp(s.SeatsPerRow, 1, 80) : 0, kind == "Seated" && s.Curved,
                kind == "Seated" ? (C(s.FirstRow, 1)?.ToUpperInvariant() is { } fr && char.IsLetter(fr[0]) ? fr : "A") : null,
                kind == "Seated" ? (s.AisleAfter ?? []).Where(n => n > 0 && n < s.SeatsPerRow + Math.Max(0, (s.Rows - 1) * Math.Clamp(s.Taper, -10, 10))).Distinct().OrderBy(n => n).Take(10).ToList() : [],
                null, null,
                kind == "Standing" ? s.Capacity : 0, kind == "Tables" ? Math.Clamp(s.Tables, 1, 200) : 0, kind == "Tables" ? Math.Clamp(s.SeatsPerTable, 1, 20) : 0, C(s.Note, 120),
                double.IsFinite(s.Rotate) ? Math.Round(Math.Clamp(s.Rotate, -180, 180), 1) : 0, kind == "Seated" && double.IsFinite(s.Arc) ? Math.Round(Math.Clamp(s.Arc, 0, 300), 1) : 0,
                kind == "Seated" ? Math.Clamp(s.Taper, -10, 10) : 0, kind == "Standing" && Shapes.Contains(s.Shape) ? s.Shape : null,
                s.ChildPrice is > 0 and var cpx ? Math.Round(cpx, 2) : null);
            if (kind == "Seated" && s.SeatsPerRow + (s.Rows - 1) * x.Taper < 1) throw new AppException($"\"{name}\": with {x.Taper} seats per row the last rows would be empty. Add seats per row or fewer rows.");
            if (kind == "Standing" && s.Capacity is < 1 or > 100000) throw new AppException($"\"{name}\": capacity must be 1 to 100,000.");
            if (kind == "Seated" && (s.Rows < 1 || s.SeatsPerRow < 1)) throw new AppException($"\"{name}\": enter the rows and seats per row.");
            if (kind == "Tables" && (s.Tables < 1 || s.SeatsPerTable < 1)) throw new AppException($"\"{name}\": enter the tables and seats per table.");
            var all = SeatIds(x).ToHashSet();
            List<string> Keep(List<string>? l) => (l ?? []).Select(v => v.Trim().ToUpperInvariant()).Where(all.Contains).Distinct().ToList();
            Dictionary<string, decimal>? rowPrices = null;
            if (kind == "Seated" && s.RowPrices is { Count: > 0 })
            {
                var rows = Enumerable.Range(0, x.Rows).Select(r => RowLabel(x.FirstRow, r)).ToHashSet();
                rowPrices = new();
                foreach (var (row, price) in s.RowPrices)
                {
                    var r = row.Trim().ToUpperInvariant();
                    if (!rows.Contains(r) || price == x.Price) continue;
                    if (price <= 0) throw new AppException($"\"{name}\" row {r}: enter a price above 0, or leave it empty to use the section price.");
                    rowPrices[r] = Math.Round(price, 2);
                }
                if (rowPrices.Count == 0) rowPrices = null;
            }
            return x with { Blocked = Keep(s.Blocked), Wheelchair = Keep(s.Wheelchair), RowPrices = rowPrices };
        }).ToList();
        if (sections.Count == 0) throw new AppException("Add at least one section to the venue (seated rows, tables or a standing zone).");
        if (sections.Sum(Sellable) < 1) throw new AppException("At least one ticket must be for sale.");
        if (sections.Sum(Sellable) > 200000) throw new AppException("A venue can hold up to 200,000 tickets per show.");
        var showDates = new HashSet<DateTime>();
        var shows = (e.Shows ?? []).Take(100).Select((s, k) =>
        {
            if (s.Start.Year < 2000) throw new AppException("Every show needs a date and start time.");
            var start = new DateTime(s.Start.Year, s.Start.Month, s.Start.Day, s.Start.Hour, s.Start.Minute, 0);
            if (!showDates.Add(start)) throw new AppException($"The show on {start:dd MMM yyyy HH:mm} appears twice.");
            var prices = (s.Prices ?? []).Where(p => sections.Any(x => x.Id == p.Key.ToUpperInvariant()) && p.Value > 0).ToDictionary(p => p.Key.ToUpperInvariant(), p => Math.Round(p.Value, 2));
            return new EventShow($"p{k + 1}", start, Clock(s.GatesOpen), Clock(s.Ends), s.Closed, prices.Count > 0 ? prices : null);
        }).OrderBy(s => s.Start).ToList();
        if (shows.Count == 0) throw new AppException("Add at least one show (date and time).");
        if (e.EarlyBirdPercent is < 0 or > 90 || e.GroupPercent is < 0 or > 90) throw new AppException("Offers can be 0 to 90% off.");
        if ((e.EarlyBirdPercent ?? 0) > 0 && e.EarlyBirdUntil == null) throw new AppException("Early bird: enter the last day of the offer.");
        if ((e.GroupPercent ?? 0) > 0 && e.GroupMin is not > 1) throw new AppException("Group offer: enter the minimum tickets (2 or more).");
        return new EventInfo(C(e.EventType, 40) is { } t && Types.Contains(t) ? t : "Other", C(e.Organiser, 100), venue, C(e.VenueAddress, 300), C(e.City, 80),
            VenueKinds.Contains(e.VenueKind) ? e.VenueKind : "Other", sections, shows, C(e.Stage, 40),
            e.Latitude is >= -90 and <= 90 ? e.Latitude : null, e.Longitude is >= -180 and <= 180 ? e.Longitude : null,
            C(e.Language, 60), C(e.AgeLimit, 40), C(e.Duration, 40),
            (e.LineUp ?? []).Where(a => !string.IsNullOrWhiteSpace(a.Name)).Take(20).Select(a => new EventArtist(C(a.Name, 80)!, C(a.Role, 60), Image(a.Photo))).ToList(),
            (e.Schedule ?? []).Where(x => !string.IsNullOrWhiteSpace(x.Title)).Take(20).Select(x => new EventScheduleItem(Clock(x.Time) ?? C(x.Time, 10) ?? "", C(x.Title, 120)!)).ToList(),
            L(e.Highlights, 10, 150), L(e.GoodToKnow, 15, 200),
            (e.Faqs ?? []).Where(f => !string.IsNullOrWhiteSpace(f.Question) && !string.IsNullOrWhiteSpace(f.Answer)).Take(20).Select(f => new EventFaq(C(f.Question, 200)!, C(f.Answer, 1000)!)).ToList(),
            Image(e.Banner),
            (e.EarlyBirdPercent ?? 0) > 0 ? e.EarlyBirdUntil?.Date : null, (e.EarlyBirdPercent ?? 0) > 0 ? e.EarlyBirdPercent : null,
            (e.GroupPercent ?? 0) > 0 ? e.GroupMin : null, (e.GroupPercent ?? 0) > 0 ? e.GroupPercent : null,
            Math.Clamp(e.MaxPerOrder, 1, 50), Math.Clamp(e.HoldMinutes, 5, 60), e.Channels ?? new EventChannels(),
            e.StageX is { } sx && double.IsFinite(sx) ? Pct(sx) : null, e.StageY is { } sy && double.IsFinite(sy) ? Math.Round(Math.Clamp(sy, 0, 150), 1) : null,
            e.StageW is { } sw && double.IsFinite(sw) ? Math.Max(6, Pct(sw)) : null, e.StageRound, C(e.Layout, 40),
            sections.Any(x => x.ChildPrice != null) ? ChildAgeOf(e.ChildAge) : null, EntryModes.Contains(e.Entry) && e.Entry != "Each" ? e.Entry : null);
    }

    private static int ChildAgeOf(int? age)
    {
        if (age is { } a && (a < 1 || a > 17)) throw new AppException("Child tickets: enter the age limit (1 to 17 years, e.g. under 12).");
        return age ?? 12;
    }

    public static bool EarlyBird(EventInfo e) => e.EarlyBirdPercent is > 0 && e.EarlyBirdUntil is { } until && DateTime.UtcNow.Date <= until.Date;

    /// <summary>The row of a seat id ("S1-AB12" → "AB"); null for tables, standing or a malformed id.</summary>
    public static string? RowOf(string? seatId)
    {
        var dash = seatId?.IndexOf('-') ?? -1;
        if (dash < 0) return null;
        var rest = seatId![(dash + 1)..];
        var n = rest.TakeWhile(char.IsLetter).Count();
        return n == 0 || rest.StartsWith("T", StringComparison.Ordinal) && rest.Contains('-') ? null : rest[..n];
    }

    /// <summary>A seat's full price before offers: the section's price on the show, moved to the row's own price when the row has one.</summary>
    public static decimal BasePrice(EventSection s, EventShow? show, string? row = null)
    {
        var sec = show?.Prices?.GetValueOrDefault(s.Id) is > 0 and var o ? o : s.Price;
        return row != null && s.RowPrices?.GetValueOrDefault(row) is > 0 and var rp ? Math.Max(1, rp + sec - s.Price) : sec;
    }

    /// <summary>Every full price a section has on a show (the section price and each row's), for "from" prices.</summary>
    public static IEnumerable<decimal> AllPrices(EventSection s, EventShow? show) =>
        new[] { BasePrice(s, show) }.Concat((s.RowPrices ?? []).Keys.Select(r => BasePrice(s, show, r)));

    /// <summary>The seller's own price of one ticket in a section on a show (a seat: its row's price), with the early-bird and group offers.</summary>
    public static decimal TicketPrice(EventInfo e, EventShow show, EventSection s, int ticketsInOrder, bool child = false, string? seatId = null)
    {
        var p = BasePrice(s, show, RowOf(seatId));
        if (child && s.ChildPrice is { } cp) p = Math.Min(cp, p);
        if (EarlyBird(e)) p *= 1 - e.EarlyBirdPercent!.Value / 100m;
        if (e.GroupMin is { } min && ticketsInOrder >= min && e.GroupPercent is > 0) p *= 1 - e.GroupPercent.Value / 100m;
        return Math.Round(p, 2);
    }

    public static EventShow? FindShow(EventInfo e, string? showId, DateTime? day) =>
        e.Shows.FirstOrDefault(s => showId != null && s.Id == showId) ?? (day == null ? null : e.Shows.FirstOrDefault(s => s.Start.Date == day.Value.Date));

    public static string SeatLabel(EventInfo e, string ticket)
    {
        var star = ticket.IndexOf('*');
        if (star > 0) { var sec = e.Sections.FirstOrDefault(x => x.Id == ticket[..star]); return $"{sec?.Name ?? ticket[..star]} × {ticket[(star + 1)..]}"; }
        var dash = ticket.IndexOf('-');
        var s = dash > 0 ? e.Sections.FirstOrDefault(x => x.Id == ticket[..dash]) : null;
        return s == null ? ticket : $"{s.Name} {ticket[(dash + 1)..]}";
    }

    /// <summary>Checks the pick against the venue and what's taken. Returns each ticket (seat id, or section for standing) with its price and a summary for the booking.</summary>
    public static (List<(string Ticket, string SectionId, decimal Price)> Tickets, string Summary) Check(EventInfo e, EventShow show, EventPick p, int quantity, EventTakenDto taken)
    {
        var seats = (p.Seats ?? []).Select(x => x.Trim().ToUpperInvariant()).Where(x => x.Length > 0).ToList();
        var standing = (p.Standing ?? []).Where(x => x.Value > 0).ToDictionary(x => x.Key.Trim().ToUpperInvariant(), x => x.Value);
        var total = seats.Count + standing.Values.Sum();
        if (total == 0) throw new AppException("Choose your seats or tickets.");
        if (total != quantity) throw new AppException($"{total} ticket(s) chosen for a booking of {quantity}.");
        if (total > e.MaxPerOrder) throw new AppException($"Up to {e.MaxPerOrder} tickets per booking.");
        if (seats.Distinct().Count() != seats.Count) throw new AppException("The same seat is chosen twice.");
        var childSeats = (p.ChildSeats ?? []).Select(x => x.Trim().ToUpperInvariant()).Where(x => x.Length > 0).ToHashSet();
        var childStanding = (p.ChildStanding ?? []).Where(x => x.Value > 0).ToDictionary(x => x.Key.Trim().ToUpperInvariant(), x => x.Value);
        if (childSeats.Any(x => !seats.Contains(x))) throw new AppException("A child ticket must be one of the seats you chose.");
        if (childStanding.Any(x => x.Value > standing.GetValueOrDefault(x.Key))) throw new AppException("More child tickets than tickets in a standing area.");
        bool ChildOk(EventSection sec) => sec.ChildPrice != null;
        foreach (var id in childSeats) if (e.Sections.FirstOrDefault(x => x.Id == id.Split('-')[0]) is { } cs && !ChildOk(cs)) throw new AppException($"{cs.Name} has no child price: choose an adult ticket there.");
        foreach (var id in childStanding.Keys) if (e.Sections.FirstOrDefault(x => x.Id == id) is { } cs && !ChildOk(cs)) throw new AppException($"{cs.Name} has no child price: choose an adult ticket there.");
        var result = new List<(string, string, decimal)>();
        var parts = new List<string>();
        foreach (var g in seats.GroupBy(id => id.Split('-')[0]))
        {
            var sec = e.Sections.FirstOrDefault(x => x.Id == g.Key && x.Kind != "Standing") ?? throw new AppException($"Seat {g.First()} is not in this venue.");
            var all = SeatIds(sec).ToHashSet();
            foreach (var id in g)
            {
                if (!all.Contains(id)) throw new AppException($"Seat {id} is not in this venue.");
                if (sec.Blocked?.Contains(id) == true) throw new AppException($"Seat {SeatLabel(e, id)} is not for sale.");
                if (taken.Taken.Contains(id)) throw new AppException($"Seat {SeatLabel(e, id)} was just booked by someone else. Please choose another.");
                result.Add((id, sec.Id, TicketPrice(e, show, sec, total, childSeats.Contains(id), id)));
            }
            parts.Add($"{sec.Name}: {string.Join(", ", g.Select(id => id[(id.IndexOf('-') + 1)..] + (childSeats.Contains(id) ? " (child)" : "")))}");
        }
        foreach (var (id, n) in standing)
        {
            var sec = e.Sections.FirstOrDefault(x => x.Id == id && x.Kind == "Standing") ?? throw new AppException("A ticket type you chose is no longer offered.");
            var left = taken.StandingLeft.GetValueOrDefault(sec.Id);
            if (left < n) throw new AppException(left == 0 ? $"{sec.Name} is sold out for this show." : $"Only {left} ticket(s) left in {sec.Name}.");
            var kids = childStanding.GetValueOrDefault(sec.Id);
            for (var k = 0; k < n; k++) result.Add(($"{sec.Id}*1", sec.Id, TicketPrice(e, show, sec, total, k < kids)));
            parts.Add($"{sec.Name} × {n}{(kids > 0 ? $" ({kids} child{(kids > 1 ? "ren" : "")})" : "")}");
        }
        var offers = new List<string>();
        if (EarlyBird(e)) offers.Add($"early bird {e.EarlyBirdPercent:0.#}% off");
        if (e.GroupMin is { } min && total >= min && e.GroupPercent is > 0) offers.Add($"group {e.GroupPercent:0.#}% off");
        var summary = $"Show {show.Start:ddd dd MMM yyyy HH:mm} · {e.VenueName} · {string.Join(" · ", parts)}{(offers.Count > 0 ? $" · {string.Join(", ", offers)}" : "")}";
        return (result, summary.Length > 1000 ? summary[..1000] : summary);
    }

    /// <summary>The value stored on the booking: seat ids, and "S3*4" for 4 standing tickets in section S3.</summary>
    public static string Stored(EventPick p) => string.Join(",",
        (p.Seats ?? []).Select(x => x.Trim().ToUpperInvariant()).Where(x => x.Length > 0)
            .Concat((p.Standing ?? []).Where(x => x.Value > 0).Select(x => $"{x.Key.Trim().ToUpperInvariant()}*{x.Value}")));

    /// <summary>The child tickets kept on the booking, in the same form as <see cref="Stored"/> (null = none).</summary>
    public static string? ChildStored(EventPick p)
    {
        var seats = (p.Seats ?? []).Select(x => x.Trim().ToUpperInvariant()).ToHashSet();
        var s = string.Join(",",
            (p.ChildSeats ?? []).Select(x => x.Trim().ToUpperInvariant()).Where(seats.Contains).Distinct()
                .Concat((p.ChildStanding ?? []).Where(x => x.Value > 0).Select(x => $"{x.Key.Trim().ToUpperInvariant()}*{x.Value}")));
        return s.Length == 0 ? null : s;
    }

    /// <summary>The event for a viewer: ticket prices at the viewer's level (null when hidden).</summary>
    public static object View(EventInfo e, Func<decimal, decimal>? viewerPrice)
    {
        decimal? P(decimal v) => viewerPrice == null ? null : Math.Round(viewerPrice(v), 2);
        decimal Offer(decimal v) => EarlyBird(e) ? Math.Round(v * (1 - e.EarlyBirdPercent!.Value / 100m), 2) : v;
        var shows = Upcoming(e).Select(s => new
        {
            s.Id, s.Start, s.GatesOpen, s.Ends,
            Prices = e.Sections.ToDictionary(x => x.Id, x => P(Offer(s.Prices?.GetValueOrDefault(x.Id) is > 0 and var o ? o : x.Price))),
            ChildPrices = e.Sections.Where(x => x.ChildPrice != null)
                .ToDictionary(x => x.Id, x => P(Offer(Math.Min(x.ChildPrice!.Value, s.Prices?.GetValueOrDefault(x.Id) is > 0 and var o ? o : x.Price)))),
            RowPrices = e.Sections.Where(x => x.RowPrices is { Count: > 0 })
                .ToDictionary(x => x.Id, x => x.RowPrices!.Keys.ToDictionary(r => r, r => P(Offer(BasePrice(x, s, r))))),
            From = e.Sections.SelectMany(x => AllPrices(x, s)).Select(v => P(Offer(v))).Min(),
        }).ToList();
        return new
        {
            e.EventType, e.Organiser, e.VenueName, e.VenueAddress, e.City, e.VenueKind, e.Stage, e.Latitude, e.Longitude, e.Language, e.AgeLimit, e.Duration,
            e.StageX, e.StageY, e.StageW, e.StageRound, e.Layout,
            Sections = e.Sections.Select(x => new
            {
                x.Id, x.Name, x.Kind, x.Color, x.X, x.Y, x.W, x.H, x.Rows, x.SeatsPerRow, x.Curved, x.FirstRow, AisleAfter = x.AisleAfter ?? [], x.Rotate, x.Arc, x.Taper, x.Shape,
                Blocked = x.Blocked ?? [], Wheelchair = x.Wheelchair ?? [], x.Capacity, x.Tables, x.SeatsPerTable, x.Note,
                Price = P(Offer(x.Price)), FullPrice = EarlyBird(e) ? P(x.Price) : null, ChildPrice = x.ChildPrice is { } cp ? P(Offer(cp)) : null,
                RowPrices = x.RowPrices?.ToDictionary(r => r.Key, r => P(Offer(r.Value))),
            }).ToList(),
            e.ChildAge, Entry = EntryOf(e),
            Shows = shows,
            LineUp = e.LineUp ?? [], Schedule = e.Schedule ?? [], Highlights = e.Highlights ?? [], GoodToKnow = e.GoodToKnow ?? [], Faqs = e.Faqs ?? [], e.Banner,
            EarlyBird = EarlyBird(e), EarlyBirdUntil = EarlyBird(e) ? e.EarlyBirdUntil : null, EarlyBirdPercent = EarlyBird(e) ? e.EarlyBirdPercent : null,
            e.GroupMin, e.GroupPercent, e.MaxPerOrder, e.HoldMinutes,
            From = shows.Select(s => s.From).Where(v => v != null).Min(),
        };
    }

    // ---------------- Admin switches ----------------
    public const string MarketplaceKey = "events.marketplace", PortalB2CKey = "events.portalB2C", PortalB2BKey = "events.portalB2B", ApiKey = "events.api";

    /// <summary>May this event be sold on the channel? The seller's choice and the admin switch.</summary>
    public static bool AllowedOn(EventInfo? e, ChannelKind channel, IReadOnlyDictionary<string, string> settings)
    {
        var ch = e?.Channels ?? new EventChannels();
        bool On(string key) => settings.GetValueOrDefault(key) != "false";
        return channel switch
        {
            ChannelKind.PortalB2C => ch.PortalB2C && On(PortalB2CKey),
            ChannelKind.PortalB2B => ch.PortalB2B && On(PortalB2BKey),
            _ => ch.Api && On(ApiKey),
        };
    }

    public static async Task<Dictionary<string, string>> SettingsAsync(AppDbContext db) =>
        await db.SiteSettings.AsNoTracking().Where(s => s.Key.StartsWith("events.")).ToDictionaryAsync(s => s.Key, s => s.Value);
}
