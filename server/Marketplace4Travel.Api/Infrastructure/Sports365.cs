using System.Collections.Concurrent;
using System.Globalization;
using System.Net;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>
/// Sports Events 365 (owner, 26 Nov 2026: "New product Sports 365, it also looks like event; integrate with the same search as events").
/// Sports Events 365 is an official sports-ticket / hospitality broker with a B2B API. Its live events show inside the Events product and its
/// search (no new category): MP4's own Sports 365 account (resold to every agency at the broker's price + MP4's margin, paid online first
/// through MP4's gateway) and agencies' own Sports 365 accounts on Supplier APIs (handshake / open marketplace, their markups, Instant or
/// Request). Prices above the printed face value are allowed for this official broker: the Ticket resale rules (printed-price cap, blocked
/// events) are for agencies reselling tickets and do not apply here. Tickets are delivered later by the broker: an order is "Confirmed,
/// tickets to follow" and <see cref="Sports365Job"/> polls each order until its tickets arrive, stores them privately and tells both agencies.
/// </summary>
public class Sports365Order
{
    public int Id { get; set; }
    public int BookingId { get; set; }
    public int ConnectionId { get; set; }
    /// <summary>Booked on MP4's own Sports 365 account (paid online to MP4; a refused order is refunded by MP4 Finance).</summary>
    public bool Mp4Account { get; set; }
    /// <summary>The broker's order id (also the booking's confirmation no.). Set once: the order is never sent twice.</summary>
    public string? BrokerOrderId { get; set; }
    public string EventId { get; set; } = "";
    public string EventName { get; set; } = "";
    /// <summary>Start of the event, local time at the venue.</summary>
    public DateTime EventDate { get; set; }
    public string TicketOptionId { get; set; } = "";
    public string TicketCategory { get; set; } = "";
    public int Quantity { get; set; }
    /// <summary>What the broker charges for the whole order (tickets × price), in Currency.</summary>
    public decimal PartyNet { get; set; }
    public string Currency { get; set; } = "INR";
    /// <summary>Waiting (not sent yet), Sending, Ordered (tickets to follow), Delivered, NotReceived, BrokerCancelled, Failed, RefundDue, Refunded, Cancelled.</summary>
    public string Status { get; set; } = "Waiting";
    public string? Error { get; set; }
    public int Attempts { get; set; }
    /// <summary>The order request (event, ticket option, quantity, lead, attendees; never the login), built when the agent booked.</summary>
    public string RequestJson { get; set; } = "{}";
    public string? DeliveryMethod { get; set; }
    public DateTime? ExpectedDelivery { get; set; }
    public DateTime? DeliveredAt { get; set; }
    /// <summary>JSON list of the ticket file names kept in private-files/sports365/{BookingId}/.</summary>
    public string? TicketFiles { get; set; }
    public DateTime? LastPolledAt { get; set; }
    public DateTime? SentAt { get; set; }
    public DateTime? RefundedAt { get; set; }
    public string? RefundReference { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
}

// ---------------- The broker API, as an interface (real client + simulated) ----------------
/// <summary>
/// Optional admin overrides of four Sports Events 365 API v2 paths. Empty = the real paths from their Postman collection (owner, 26 Nov 2026):
/// Events = the search used when no filter is chosen (events/major), Tickets = tickets/{eventId}, Order = orders/create, Status = orders/{orderId}.
/// </summary>
public record S365Paths(string? Events = null, string? Tickets = null, string? Order = null, string? Status = null);
/// <summary>Every call sends HTTP Basic (Username:Password) AND the apiKey query parameter. Simulated = answered by <see cref="Sports365Simulated"/>.</summary>
public record S365Account(string? Url, string Username, string Password, string ApiKey, S365Paths Paths, bool Simulated = false);
/// <summary>An id + name from their static lists: event types (= sports), tournaments, participants (= teams / players), countries, cities, shipping types.</summary>
public record S365Ref(string Id, string Name);
public enum S365Lookup { Sports, Tournaments, Teams, Countries, Cities, Shipping }
/// <summary>Search filters as Sports Events 365 ids (picked by the agent from the lookups).</summary>
public record S365Filters(string? SportId, string? TournamentId, string? TeamId, string? CityId, string? CountryId, DateTime? From, DateTime? To, string Currency);
/// <summary>A sports event. Start = local time at the venue. MinPrice = the cheapest ticket in Currency (null = not given).</summary>
public record S365Event(string Id, string Name, string? Sport, string? Tournament, string? HomeTeam, string? AwayTeam, string? Venue, string? City, string? Country,
    DateTime Start, string? Image, decimal? MinPrice, string Currency, string? SportId = null, string? TournamentId = null);
/// <summary>A delivery (shipping) method offered for a ticket: id (their shipping type), name, price per order.</summary>
public record S365Delivery(string? Id, string? Name, decimal Price);
/// <summary>
/// A ticket option on sale for an event. Price per ticket in Currency. Splits = the quantities that may be bought (empty = any from Min to Max).
/// Deliveries = the methods the broker offers; the service picks one that needs no home / hotel address and sets Delivery / DeliveryId /
/// DeliveryPrice (per order). AttendeeFields = what each ticket holder gives: name, nationality, dateOfBirth always (their order sample sends
/// them for every ticket), plus idNumber (passport) and cityOfBirth when the ticket asks for them.
/// </summary>
public record S365TicketOption(string Id, string Category, string? Description, string? Block, decimal Price, string Currency, int Available, int MinQty, int MaxQty,
    List<int> Splits, string Delivery, DateTime? ExpectedDelivery, string? Restrictions, List<string> AttendeeFields, bool Hospitality,
    string? DeliveryId = null, decimal DeliveryPrice = 0, List<S365Delivery>? Deliveries = null);
/// <summary>A ticket holder. NationalityCountryId = a Sports Events 365 country id (their /countries list); Nationality = its name (for our screens).</summary>
public record S365Attendee(string Name, string? NationalityCountryId, string? Nationality, DateTime? DateOfBirth, string? PassportNumber, string? CityOfBirth);
/// <summary>The end customer (their "lead customer").</summary>
public record S365Lead(string Name, string? Email, string? Phone);
/// <summary>The buyer on the order = the reseller: MP4 (its contact details on the admin screen) or the selling agency.</summary>
public record S365Reseller(string Name, string Email, string Phone, string Country);
public record S365OrderRequest(string EventId, string TicketId, int Quantity, decimal PricePerTicket, string Currency, string? DeliveryId, decimal DeliveryPrice,
    string Reference, string? Notes, S365Reseller Buyer, S365Lead Lead, List<S365Attendee> Attendees);
public record S365OrderResult(string OrderId, string? Status);
public record S365TicketFile(string Name, byte[] Bytes);
/// <summary>Delivered = the tickets are ready (Files holds them); Cancelled = the broker cancelled the order.</summary>
public record S365OrderState(string Status, bool Delivered, bool Cancelled, string? Message, List<S365TicketFile> Files);

public interface ISports365
{
    /// <summary>Static lists: Sports = GET /event-types; Tournaments = /tournaments?eventTypeId=; Teams = /participants?tournamentId=&amp;eventTypeId=;
    /// Countries = /countries; Cities = /countries/{id}/city; Shipping = /shipping-types.</summary>
    Task<List<S365Ref>> LookupAsync(S365Account a, S365Lookup kind, string? id1, string? id2);
    Task<List<S365Event>> SearchEventsAsync(S365Account a, S365Filters f);
    /// <summary>GET /tickets/{eventId}?currency=</summary>
    Task<List<S365TicketOption>> GetTicketOptionsAsync(S365Account a, string eventId, string currency);
    /// <summary>POST /orders/create</summary>
    Task<S365OrderResult> CreateOrderAsync(S365Account a, S365OrderRequest r);
    /// <summary>GET /orders/{id}</summary>
    Task<S365OrderState> OrderStatusAsync(S365Account a, string orderId);
}

public class Sports365Exception(string message, bool answered) : AppException(message)
{
    /// <summary>True when the broker itself answered with a refusal (safe to treat as "not ordered"); false = no / unreadable answer.</summary>
    public bool Answered { get; } = answered;
}

/// <summary>
/// Reads Sports Events 365 answers. The endpoints and request bodies come from their Postman collection, but it has NO example answers, so
/// EVERY field name read here is a tolerant GUESS: check against real responses (sandbox first) and tighten each method then.
/// </summary>
public static class Sports365Parse
{
    private static readonly CultureInfo Inv = CultureInfo.InvariantCulture;

    /// <summary>GUESS (check against real responses): a refusal is success:false / status "error", an "error" text or object, or an "errors" list / object.</summary>
    public static string? Error(JsonElement r)
    {
        if (r.ValueKind != JsonValueKind.Object) return null;
        var failed = (r.TryGetProperty("success", out var s) && (s.ValueKind == JsonValueKind.False || (s.ValueKind == JsonValueKind.String && s.GetString() is "false" or "0")))
                     || (r.TryGetProperty("status", out var st) && st.ValueKind == JsonValueKind.String && st.GetString()?.ToLowerInvariant() is "error" or "fail" or "failed");
        string? err = null;
        if (r.TryGetProperty("error", out var e))
            err = e.ValueKind switch { JsonValueKind.String => e.GetString(), JsonValueKind.Object => Str(e, "message") ?? Str(e, "msg") ?? e.GetRawText(), _ => null };
        if (err == null && r.TryGetProperty("errors", out var es))
            err = es.ValueKind switch
            {
                JsonValueKind.Array => string.Join("; ", es.EnumerateArray().Select(x => x.ValueKind == JsonValueKind.String ? x.GetString() : Str(x, "message") ?? x.GetRawText())),
                JsonValueKind.Object => string.Join("; ", es.EnumerateObject().Select(p => $"{p.Name}: {(p.Value.ValueKind == JsonValueKind.Array ? string.Join(", ", p.Value.EnumerateArray().Select(v => v.ToString())) : p.Value.ToString())}")),
                _ => null,
            };
        if (string.IsNullOrWhiteSpace(err)) err = null;
        if (!failed && err == null) return null;
        var text = err ?? Str(r, "message") ?? "Sports Events 365 refused the request.";
        return text.Length > 300 ? text[..300] : text;
    }

    /// <summary>
    /// GUESS (check against real responses): a list = an array at the root or in data / items / results / {listKeys}; each row's id at id | {kind}Id,
    /// name at name | title | {kind}Name (a text, or an object of translations: en_us / en / value). Used for every lookup.
    /// </summary>
    public static List<S365Ref> Refs(JsonElement r, params string[] listKeys) =>
        Items(r, listKeys).Where(x => x.ValueKind == JsonValueKind.Object)
            .Select(x => (Id: Str(x, "id") ?? listKeys.Select(k => Str(x, k.TrimEnd('s') + "Id")).FirstOrDefault(v => v != null), Name: NameOf(x)))
            .Where(x => x.Id != null && x.Name != null).Select(x => new S365Ref(x.Id!, x.Name!)).DistinctBy(x => x.Id).ToList();

    /// <summary>
    /// GUESS (check against real responses): events = an array at the root or in data / events / items / results. Fields, first found wins:
    /// id | eventId; name | title | eventName (text or translations); start = dateTime | date | eventDate | startDate | date_time (+ time | startTime),
    /// read as the venue's local time; eventType | sport (object { id, name } or text, or eventTypeId + eventTypeName); tournament (object or text,
    /// or tournamentId + tournamentName); homeTeam / awayTeam (text or { name }), else participants [{ name, home | isHome }]; venue (text or
    /// { name, city, country }); city / country (text or { name }) or cityName / countryName; image | imageUrl | picture | logo;
    /// minPrice | minTicketPrice | priceFrom | lowestPrice | min_price; currency.
    /// </summary>
    public static List<S365Event> Events(JsonElement r, string currency)
    {
        var list = new List<S365Event>();
        foreach (var e in Items(r, "events"))
        {
            if (e.ValueKind != JsonValueKind.Object) continue;
            var id = Str(e, "id") ?? Str(e, "eventId") ?? Str(e, "event_id");
            var start = When(e);
            if (id == null || start == null) continue;
            var venue = Child(e, "venue");
            var (home, away) = Teams(e);
            var name = NameOf(e) ?? Str(e, "eventName") ?? (home != null && away != null ? $"{home} vs {away}" : $"Event {id}");
            var (sportId, sport) = RefOf(e, "eventType", "sport");
            var (tournamentId, tournament) = RefOf(e, "tournament", "competition");
            var city = Named(e, "city", "cityName") ?? Named(venue, "city", "cityName");
            var country = Named(e, "country", "countryName") ?? Named(venue, "country", "countryName");
            list.Add(new S365Event(id, name.Trim(), sport, tournament, home, away,
                venue.ValueKind == JsonValueKind.Object ? NameOf(venue) : Str(e, "venue") ?? Str(e, "venueName"), city, country, start.Value,
                Str(e, "image") ?? Str(e, "imageUrl") ?? Str(e, "picture") ?? Str(e, "logo"),
                Num(e, "minPrice") ?? Num(e, "minTicketPrice") ?? Num(e, "priceFrom") ?? Num(e, "lowestPrice") ?? Num(e, "min_price"),
                (Str(e, "currency") ?? Str(Child(e, "currency"), "code") ?? currency).ToUpperInvariant(), sportId, tournamentId));
        }
        return list.DistinctBy(x => x.Id).ToList();
    }

    /// <summary>
    /// GUESS (check against real responses): ticket options = an array at the root or in data / tickets / items. Fields:
    /// id | ticketId; category = categoryName | category (text or { name }) | sittingArrangement | name; block | blockName | section;
    /// description | details | notes; price | ticketPrice (number, text or { amount }); currency; available = quantity | availableQuantity | available;
    /// minQuantity | min; maxQuantity | max; splits = splits | allowedQuantities | sellingLimitation ("buy_all" = all at once, "even" = pairs,
    /// or numbers); deliveries = shippingMethods | deliveryMethods | shippingTypes [{ id, name, price }] or flat deliveryId | shippingTypeId +
    /// deliveryPrice | shippingPrice + deliveryName | shippingMethod; expected delivery = deliveryDate | expectedDeliveryDate | shippingDate;
    /// restrictions = restrictions | restrictionText (text or list), ids in categoryRestrictionIds | restrictionIds (texts fetched separately);
    /// passport / city of birth needed = requiresPassport | passportRequired | isPassportRequired, requiresCityOfBirth | cityOfBirthRequired,
    /// or requiredFields / attendeeFields lists; hospitality | isHospitality.
    /// </summary>
    public static List<(S365TicketOption Option, List<string> RestrictionIds)> Tickets(JsonElement r, string currency)
    {
        var list = new List<(S365TicketOption, List<string>)>();
        foreach (var t in Items(r, "tickets"))
        {
            if (t.ValueKind != JsonValueKind.Object) continue;
            var id = Str(t, "id") ?? Str(t, "ticketId") ?? Str(t, "ticket_id");
            var price = Num(t, "price") ?? Num(t, "ticketPrice") ?? Num(t, "pricePerTicket");
            if (id == null || price is not > 0) continue;
            var available = (int)(Num(t, "quantity") ?? Num(t, "availableQuantity") ?? Num(t, "available") ?? 0);
            var min = Math.Max(1, (int)(Num(t, "minQuantity") ?? Num(t, "min") ?? 1));
            var max = Math.Max(min, (int)(Num(t, "maxQuantity") ?? Num(t, "max") ?? Math.Max(min, Math.Min(available, 10))));
            var splits = Ints(t, "splits", "allowedQuantities", "split_options");
            var limit = (Str(t, "sellingLimitation") ?? Str(t, "selling_limitation") ?? "").ToLowerInvariant();
            if (splits.Count == 0 && limit.Contains("all") && available > 0) splits = [available];
            else if (splits.Count == 0 && (limit.Contains("even") || limit.Contains("pair"))) splits = Enumerable.Range(1, Math.Min(available, 20) / 2).Select(n => n * 2).ToList();
            else if (splits.Count == 0 && limit.Length > 0) splits = Ints(t, "sellingLimitation");

            var fields = new List<string> { "name", "nationality", "dateOfBirth" };
            var req = Texts(t, "requiredFields", "attendeeFields").Select(x => x.ToLowerInvariant().Replace("_", "")).ToList();
            if (True(t, "requiresPassport", "passportRequired", "isPassportRequired") || req.Any(x => x.Contains("passport"))) fields.Add("idNumber");
            if (True(t, "requiresCityOfBirth", "cityOfBirthRequired", "isCityOfBirthRequired") || req.Any(x => x.Contains("cityofbirth"))) fields.Add("cityOfBirth");

            var deliveries = new List<S365Delivery>();
            foreach (var k in new[] { "shippingMethods", "deliveryMethods", "shippingTypes", "deliveries" })
                if (t.TryGetProperty(k, out var arr) && arr.ValueKind == JsonValueKind.Array)
                    deliveries.AddRange(arr.EnumerateArray().Where(x => x.ValueKind == JsonValueKind.Object)
                        .Select(x => new S365Delivery(Str(x, "id") ?? Str(x, "deliveryId") ?? Str(x, "shippingTypeId"), NameOf(x), Num(x, "price") ?? Num(x, "deliveryPrice") ?? 0)));
            if (deliveries.Count == 0)
            {
                var sm = Child(t, "shippingMethod").ValueKind == JsonValueKind.Object ? Child(t, "shippingMethod") : Child(t, "delivery");
                var dId = Str(t, "deliveryId") ?? Str(t, "shippingTypeId") ?? Str(t, "shippingMethodId") ?? Str(sm, "id");
                var dName = Str(t, "deliveryName") ?? Str(t, "shippingMethod") ?? Str(t, "deliveryMethod") ?? Str(t, "delivery") ?? NameOf(sm);
                if (dId != null || dName != null) deliveries.Add(new S365Delivery(dId, dName, Num(t, "deliveryPrice") ?? Num(t, "shippingPrice") ?? Num(sm, "price") ?? 0));
            }
            var restr = Texts(t, "restrictions", "restrictionText", "restrictionTexts");
            var restrIds = Texts(t, "categoryRestrictionIds", "restrictionIds").Concat(Ints(t, "categoryRestrictionIds", "restrictionIds").Select(n => n.ToString(Inv))).Distinct().ToList();
            var category = Str(t, "categoryName") ?? Named(t, "category") ?? Str(t, "sittingArrangement") ?? Str(t, "name") ?? $"Category {id}";
            var option = new S365TicketOption(id, category.Trim(), Str(t, "description") ?? Str(t, "details") ?? Str(t, "notes"),
                Str(t, "block") ?? Str(t, "blockName") ?? Str(t, "section"), Math.Round(price.Value, 2),
                (Str(t, "currency") ?? Str(Child(t, "currency"), "code") ?? currency).ToUpperInvariant(), available, min, max, splits, "",
                Date(Str(t, "deliveryDate") ?? Str(t, "expectedDeliveryDate") ?? Str(t, "shippingDate") ?? Str(t, "expected_delivery")),
                restr.Count > 0 ? string.Join(" ", restr) : null, fields, True(t, "hospitality", "isHospitality"), null, 0, deliveries);
            list.Add((option, restrIds));
        }
        return list.DistinctBy(x => x.Item1.Id).ToList();
    }

    /// <summary>GUESS: the texts answer of POST /languages/get-short-text: an object { "1200": "text" }, or a list of { id, text | shortText | name }.</summary>
    public static Dictionary<string, string> ShortTexts(JsonElement r)
    {
        var map = new Dictionary<string, string>();
        var d = Child(r, "data").ValueKind != JsonValueKind.Undefined ? Child(r, "data") : r;
        if (d.ValueKind == JsonValueKind.Object)
            foreach (var p in d.EnumerateObject())
                if (p.Value.ValueKind == JsonValueKind.String && !string.IsNullOrWhiteSpace(p.Value.GetString())) map[p.Name] = p.Value.GetString()!.Trim();
        foreach (var x in Items(r, "texts"))
            if ((Str(x, "id") is { } id) && (Str(x, "text") ?? Str(x, "shortText") ?? Str(x, "name")) is { } text) map[id] = text;
        return map;
    }

    /// <summary>GUESS: the order answer carries the order id at orderId | order_id | id (root, data or data.order) and a status text.</summary>
    public static S365OrderResult? Order(JsonElement r)
    {
        foreach (var o in new[] { Child(Child(r, "data"), "order"), Child(r, "data"), Child(r, "order"), r })
            foreach (var k in new[] { "orderId", "order_id", "id", "orderNumber", "reference" })
                if (Str(o, k) is { Length: > 0 } v) return new S365OrderResult(v.Length > 100 ? v[..100] : v, Str(o, "status") ?? Str(o, "orderStatus") ?? NameOf(Child(o, "status")));
        return null;
    }

    /// <summary>
    /// GUESS (check against real responses of GET /orders/{id}): status = status | orderStatus (text or { name }) at the root, data or data.order;
    /// delivered when it reads delivered / completed / sent / ready / dispatched, or ticket files are listed; cancelled when it reads cancel /
    /// refund / reject / declined. Ticket files = tickets | files | documents | eTickets with url | downloadUrl | fileUrl | link, or base64 | content.
    /// </summary>
    public static (string Status, bool Delivered, bool Cancelled, string? Message, List<(string Name, string? Url, byte[]? Bytes)> Files) State(JsonElement r)
    {
        var o = Child(Child(r, "data"), "order").ValueKind == JsonValueKind.Object ? Child(Child(r, "data"), "order") : Child(r, "data").ValueKind == JsonValueKind.Object ? Child(r, "data") : r;
        var status = Str(o, "status") ?? Str(o, "orderStatus") ?? NameOf(Child(o, "status")) ?? Str(r, "status") ?? "Unknown";
        var s = status.ToLowerInvariant();
        var files = new List<(string, string?, byte[]?)>();
        foreach (var k in new[] { "tickets", "files", "documents", "eTickets", "e_tickets" })
            if (o.ValueKind == JsonValueKind.Object && o.TryGetProperty(k, out var arr) && arr.ValueKind == JsonValueKind.Array)
                foreach (var f in arr.EnumerateArray())
                {
                    var url = Str(f, "url") ?? Str(f, "downloadUrl") ?? Str(f, "fileUrl") ?? Str(f, "link") ?? Str(f, "eTicketUrl") ?? (f.ValueKind == JsonValueKind.String ? f.GetString() : null);
                    byte[]? bytes = null;
                    if ((Str(f, "base64") ?? Str(f, "content")) is { } b64) try { bytes = Convert.FromBase64String(b64); } catch (FormatException) { }
                    if (url != null || bytes != null) files.Add((Str(f, "name") ?? Str(f, "fileName") ?? $"ticket-{files.Count + 1}.pdf", url, bytes));
                }
        var cancelled = s.Contains("cancel") || s.Contains("refund") || s.Contains("reject") || s.Contains("declin");
        var delivered = files.Count > 0 || s.Contains("deliver") || s.Contains("complete") || s.Contains("ready") || s.Contains("dispatch") || s == "sent";
        return (status, delivered && !cancelled, cancelled, Str(o, "message") ?? Str(o, "note"), files);
    }

    private static (string? Home, string? Away) Teams(JsonElement e)
    {
        var home = Named(e, "homeTeam", "home_team", "home"); var away = Named(e, "awayTeam", "away_team", "away");
        if ((home == null || away == null) && e.TryGetProperty("participants", out var ps) && ps.ValueKind == JsonValueKind.Array)
        {
            var all = ps.EnumerateArray().Where(p => p.ValueKind == JsonValueKind.Object).ToList();
            var h = all.FindIndex(p => True(p, "home", "isHome", "isHomeTeam"));
            var hi = h >= 0 ? h : 0;
            if (all.Count > 0) home ??= NameOf(all[hi]);
            if (all.Count > 1) away ??= NameOf(all[hi == 0 ? 1 : 0]);
        }
        return (home, away);
    }

    /// <summary>An id + name from a nested object ({ id, name }), a text, or flat {key}Id + {key}Name.</summary>
    private static (string? Id, string? Name) RefOf(JsonElement e, params string[] keys)
    {
        foreach (var k in keys)
        {
            var c = Child(e, k);
            if (c.ValueKind == JsonValueKind.Object) return (Str(c, "id"), NameOf(c));
            if (Str(e, k) is { } text) return (Str(e, k + "Id"), text);
            if (Str(e, k + "Id") is { } id) return (id, Str(e, k + "Name"));
            if (Str(e, k + "Name") is { } name) return (null, name);
        }
        return (null, null);
    }

    /// <summary>A name: name | title (a text, or translations { en_us | en | value }).</summary>
    internal static string? NameOf(JsonElement x)
    {
        if (x.ValueKind == JsonValueKind.String) return string.IsNullOrWhiteSpace(x.GetString()) ? null : x.GetString()!.Trim();
        if (x.ValueKind != JsonValueKind.Object) return null;
        foreach (var k in new[] { "name", "title", "shortName", "text" })
        {
            if (Str(x, k) is { } s) return s;
            var c = Child(x, k);
            if (c.ValueKind == JsonValueKind.Object) return Str(c, "en_us") ?? Str(c, "en") ?? Str(c, "value") ?? c.EnumerateObject().Select(p => p.Value.ValueKind == JsonValueKind.String ? p.Value.GetString() : null).FirstOrDefault(v => !string.IsNullOrWhiteSpace(v));
        }
        return null;
    }

    private static bool True(JsonElement e, params string[] keys) => e.ValueKind == JsonValueKind.Object && keys.Any(k => e.TryGetProperty(k, out var v)
        && (v.ValueKind == JsonValueKind.True || (v.ValueKind == JsonValueKind.Number && v.GetRawText() != "0") || (v.ValueKind == JsonValueKind.String && v.GetString()?.ToLowerInvariant() is "true" or "1" or "yes")));

    private static DateTime? When(JsonElement e)
    {
        var d = Str(e, "dateTime") ?? Str(e, "date_time") ?? Str(e, "eventDate") ?? Str(e, "startDate") ?? Str(e, "start_date") ?? Str(e, "date") ?? Str(e, "start");
        if (d == null) return null;
        var t = Str(e, "time") ?? Str(e, "startTime") ?? Str(e, "start_time");
        if (t != null && d.Length <= 10) d = $"{d} {t}";
        // The venue's local time: an offset in the answer is dropped (the wall-clock time is kept), never converted to UTC.
        if (DateTimeOffset.TryParse(d, Inv, DateTimeStyles.AllowWhiteSpaces, out var dto)) return dto.DateTime;
        if (DateTime.TryParseExact(d, ["dd/MM/yyyy HH:mm", "dd/MM/yyyy HH:mm:ss", "dd/MM/yyyy"], Inv, DateTimeStyles.AllowWhiteSpaces, out var dmy)) return dmy;
        return DateTime.TryParse(d, Inv, DateTimeStyles.AllowWhiteSpaces, out var dt) ? dt : null;
    }
    private static DateTime? Date(string? s) =>
        s == null ? null : DateTime.TryParseExact(s, ["dd/MM/yyyy", "dd/MM/yyyy HH:mm"], Inv, DateTimeStyles.AllowWhiteSpaces, out var x) ? x.Date
        : DateTime.TryParse(s, Inv, DateTimeStyles.AllowWhiteSpaces, out var d) ? d.Date : null;

    private static IEnumerable<JsonElement> Items(JsonElement r, params string[] keys)
    {
        if (r.ValueKind == JsonValueKind.Array) return r.EnumerateArray();
        var d = Child(r, "data");
        if (d.ValueKind == JsonValueKind.Array) return d.EnumerateArray();
        foreach (var o in new[] { d, r })
            foreach (var k in keys.Concat(["items", "results", "list", "data"]))
                if (o.ValueKind == JsonValueKind.Object && o.TryGetProperty(k, out var a) && a.ValueKind == JsonValueKind.Array) return a.EnumerateArray();
        return [];
    }
    private static List<string> Texts(JsonElement p, params string[] keys)
    {
        foreach (var k in keys)
            if (p.ValueKind == JsonValueKind.Object && p.TryGetProperty(k, out var a))
            {
                if (a.ValueKind == JsonValueKind.Array) return a.EnumerateArray().Select(x => x.ValueKind == JsonValueKind.String ? x.GetString() : NameOf(x) ?? Str(x, "description")).OfType<string>().ToList();
                if (a.ValueKind == JsonValueKind.String) return a.GetString()!.Split([',', ';'], StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).ToList();
            }
        return [];
    }
    private static List<int> Ints(JsonElement p, params string[] keys) =>
        Texts(p, keys).Concat(keys.SelectMany(k => p.ValueKind == JsonValueKind.Object && p.TryGetProperty(k, out var a) && a.ValueKind == JsonValueKind.Array
                ? a.EnumerateArray().Where(x => x.ValueKind == JsonValueKind.Number).Select(x => x.GetRawText()) : []))
            .Select(x => int.TryParse(x, NumberStyles.Integer, Inv, out var n) ? n : 0).Where(n => n is > 0 and <= 5000).Distinct().Order().ToList();
    private static string? Named(JsonElement e, params string[] keys)
    {
        foreach (var k in keys)
        {
            if (Str(e, k) is { } s) return s;
            if (NameOf(Child(e, k)) is { } n && Child(e, k).ValueKind == JsonValueKind.Object) return n;
        }
        return null;
    }
    private static JsonElement Child(JsonElement r, string k) => r.ValueKind == JsonValueKind.Object && r.TryGetProperty(k, out var d) ? d : default;
    internal static string? Str(JsonElement e, string p) => e.ValueKind == JsonValueKind.Object && e.TryGetProperty(p, out var v) ? v.ValueKind switch
    {
        JsonValueKind.String => string.IsNullOrWhiteSpace(v.GetString()) ? null : v.GetString()!.Trim(), JsonValueKind.Number => v.GetRawText(), _ => null,
    } : null;
    private static decimal? Num(JsonElement e, string p) =>
        e.ValueKind == JsonValueKind.Object && e.TryGetProperty(p, out var v) ? v.ValueKind switch
        {
            JsonValueKind.Number => v.TryGetDecimal(out var d) ? d : null,
            JsonValueKind.String => decimal.TryParse(v.GetString()?.Replace(",", ""), NumberStyles.Number, Inv, out var d) ? d : null,
            JsonValueKind.Object => Num(v, "amount") ?? Num(v, "value"),
            _ => null,
        } : null;
}

/// <summary>
/// The real Sports Events 365 API v2 client (endpoints from their Postman collection, owner 26 Nov 2026): HTTP Basic (username:password) AND
/// the apiKey query parameter on every request, Accept: application/json. Base address from Supplier APIs → the Sports Events 365 card
/// (Test = sandbox, Live = production). The answers are read by <see cref="Sports365Parse"/> (guessed field names).
/// </summary>
public class Sports365Client(IHttpClientFactory http, ILogger<Sports365Client> log) : ISports365
{
    /// <summary>Production and sandbox base addresses (owner, 26 Nov 2026). Prefilled on the Supplier APIs card (Live / Test).</summary>
    public const string LiveUrl = "https://api-v2.sportsevents365.com";
    public const string SandboxUrl = "https://api-v2.sandbox365.com";
    public const string DefaultEventsPath = "events/major";
    public const string DefaultTicketsPath = "tickets/{eventId}";
    public const string DefaultOrderPath = "orders/create";
    public const string DefaultStatusPath = "orders/{orderId}";
    private const int PerPage = 100;
    private static readonly CultureInfo Inv = CultureInfo.InvariantCulture;

    private static string? Blank(string? s) => string.IsNullOrWhiteSpace(s) ? null : s.Trim().TrimStart('/');
    /// <summary>The paths in use: the admin's override, else the real default.</summary>
    public static S365Paths Effective(S365Paths? p) => new(Blank(p?.Events) ?? DefaultEventsPath, Blank(p?.Tickets) ?? DefaultTicketsPath, Blank(p?.Order) ?? DefaultOrderPath, Blank(p?.Status) ?? DefaultStatusPath);
    private static string E(string v) => Uri.EscapeDataString(v);

    /// <summary>
    /// Our filters → their search endpoint: team → /events/participant/{id}[/city/{id} | /country/{id}]; tournament → /events/tournament/{id}[/city|/country];
    /// city → /events/city/{id}; country → /events/country/{id}; sport only → /events/event-type/{id}; nothing → /events/major. The sport also
    /// goes as eventTypeId on the others, and a team + tournament search is narrowed to the tournament here.
    /// </summary>
    public static string EventsPath(S365Filters f, S365Paths? p)
    {
        var place = f.CityId != null ? $"/city/{E(f.CityId)}" : f.CountryId != null ? $"/country/{E(f.CountryId)}" : "";
        if (f.TeamId != null) return $"events/participant/{E(f.TeamId)}{place}";
        if (f.TournamentId != null) return $"events/tournament/{E(f.TournamentId)}{place}";
        if (f.CityId != null) return $"events/city/{E(f.CityId)}";
        if (f.CountryId != null) return $"events/country/{E(f.CountryId)}";
        if (f.SportId != null) return $"events/event-type/{E(f.SportId)}";
        return Effective(p).Events!;
    }

    private static string Query(params (string Key, string? Value)[] qs) =>
        string.Join("&", qs.Where(kv => !string.IsNullOrWhiteSpace(kv.Value)).Select(kv => $"{kv.Key}={E(kv.Value!)}"));
    private static string With(string path, string query) => query.Length == 0 ? path : path + (path.Contains('?') ? "&" : "?") + query;

    public async Task<List<S365Ref>> LookupAsync(S365Account a, S365Lookup kind, string? id1, string? id2)
    {
        var (path, keys) = kind switch
        {
            S365Lookup.Sports => ("event-types", new[] { "eventTypes" }),
            S365Lookup.Tournaments => (With("tournaments", Query(("eventTypeId", id1))), new[] { "tournaments" }),
            S365Lookup.Teams => (With("participants", Query(("tournamentId", id1), ("eventTypeId", id2))), new[] { "participants" }),
            S365Lookup.Countries => ("countries", new[] { "countries" }),
            S365Lookup.Cities => ($"countries/{E(id1 ?? throw new AppException("Choose a country first."))}/city", new[] { "cities" }),
            _ => ("shipping-types", new[] { "shippingTypes" }),
        };
        // Pages until one is empty or brings nothing new (their page size limit is not known).
        var all = new List<S365Ref>();
        for (var page = 1; page <= 10; page++)
        {
            var root = await CallAsync(a, HttpMethod.Get, With(path, Query(("page", page.ToString(Inv)), ("perPage", "200"))), null);
            var rows = Sports365Parse.Refs(root, keys);
            var fresh = rows.Where(x => all.All(y => y.Id != x.Id)).ToList();
            all.AddRange(fresh);
            if (rows.Count == 0 || fresh.Count == 0) break;
        }
        return all;
    }

    public async Task<List<S365Event>> SearchEventsAsync(S365Account a, S365Filters f)
    {
        var path = EventsPath(f, a.Paths);
        // dateFrom / dateTo format: GUESS yyyy-MM-dd (check against the real API).
        var q = Query(("eventTypeId", path.StartsWith("events/event-type/") ? null : f.SportId), ("dateFrom", f.From?.ToString("yyyy-MM-dd", Inv)),
            ("dateTo", f.To?.ToString("yyyy-MM-dd", Inv)), ("currency", f.Currency), ("perPage", PerPage.ToString(Inv)));
        var list = new List<S365Event>();
        for (var page = 1; page <= 3; page++)
        {
            var root = await CallAsync(a, HttpMethod.Get, With(path, q + $"&page={page}"), null);
            var rows = Sports365Parse.Events(root, f.Currency);
            var fresh = rows.Where(x => list.All(y => y.Id != x.Id)).ToList();
            list.AddRange(fresh);
            if (rows.Count < PerPage || fresh.Count == 0) break;
        }
        // Narrow what the endpoint can't (a team's events in one tournament / sport); rows without the id are kept.
        return list.Where(e => (f.TournamentId == null || f.TeamId == null || e.TournamentId == null || e.TournamentId == f.TournamentId)
                               && (f.SportId == null || e.SportId == null || e.SportId == f.SportId)
                               && (f.From == null || e.Start.Date >= f.From.Value.Date) && (f.To == null || e.Start.Date <= f.To.Value.Date)).ToList();
    }

    public async Task<List<S365TicketOption>> GetTicketOptionsAsync(S365Account a, string eventId, string currency)
    {
        var path = Effective(a.Paths).Tickets!.Replace("{eventId}", E(eventId));
        var root = await CallAsync(a, HttpMethod.Get, With(path, Query(("currency", currency), ("page", "1"), ("perPage", PerPage.ToString(Inv)))), null);
        var rows = Sports365Parse.Tickets(root, currency);
        // Restriction texts by id (POST /languages/get-short-text, body {"id[]": ...}); best effort: without them the ids are shown.
        var ids = rows.SelectMany(x => x.RestrictionIds).Distinct().Take(50).ToList();
        var texts = new Dictionary<string, string>();
        if (ids.Count > 0)
            try
            {
                var body = new JsonObject { ["id[]"] = ids.Count == 1 ? JsonValue.Create(int.TryParse(ids[0], out var one) ? one : 0) : new JsonArray(ids.Select(i => (JsonNode)JsonValue.Create(int.TryParse(i, out var n) ? n : 0)).ToArray()) };
                texts = Sports365Parse.ShortTexts(await CallAsync(a, HttpMethod.Post, "languages/get-short-text", body.ToJsonString()));
            }
            catch (AppException ex) { log.LogInformation("Sports Events 365 restriction texts not read: {Error}", ex.Message); }
        return rows.Select(x =>
        {
            if (x.RestrictionIds.Count == 0) return x.Option;
            var extra = string.Join(" ", x.RestrictionIds.Select(i => texts.GetValueOrDefault(i)).OfType<string>());
            if (extra.Length == 0 && x.Option.Restrictions == null) extra = $"Restrictions apply (codes {string.Join(", ", x.RestrictionIds)}).";
            return x.Option with { Restrictions = string.Join(" ", new[] { x.Option.Restrictions, extra }.Where(s => !string.IsNullOrWhiteSpace(s))) };
        }).ToList();
    }

    /// <summary>The body exactly as their Postman sample (amounts and ids as text, attendees one per ticket, birthDate dd/MM/yyyy); insuranceId left out.</summary>
    public static JsonObject OrderBody(S365OrderRequest r)
    {
        string M(decimal v) => v.ToString("0.0#", Inv);
        return new JsonObject
        {
            ["fullName"] = r.Buyer.Name, ["email"] = r.Buyer.Email, ["phone"] = new string(r.Buyer.Phone.Where(char.IsDigit).ToArray()), ["country"] = r.Buyer.Country,
            ["ticketId"] = r.TicketId, ["quantity"] = r.Quantity.ToString(Inv), ["deliveryId"] = r.DeliveryId ?? "", ["deliveryPrice"] = M(r.DeliveryPrice),
            ["ticketPrice"] = M(r.PricePerTicket), ["orderTotalPrice"] = M(r.PricePerTicket * r.Quantity + r.DeliveryPrice), ["currency"] = r.Currency,
            ["shippingDetails"] = new JsonObject { ["hotelDelivery"] = new JsonObject(), ["homeDelivery"] = new JsonObject() },
            ["leadCustomerName"] = r.Lead.Name, ["leadCustomerEmail"] = r.Lead.Email ?? r.Buyer.Email, ["leadCustomerPhoneNumber"] = r.Lead.Phone ?? r.Buyer.Phone,
            ["attendeesDetails"] = new JsonArray(r.Attendees.Select(x => (JsonNode)new JsonObject
            {
                ["fullName"] = x.Name,
                ["nationalityCountryId"] = int.TryParse(x.NationalityCountryId, NumberStyles.Integer, Inv, out var n) ? JsonValue.Create(n) : JsonValue.Create(x.NationalityCountryId ?? ""),
                ["birthDate"] = x.DateOfBirth?.ToString("dd/MM/yyyy", Inv) ?? "", ["passportNumber"] = x.PassportNumber ?? "", ["cityOfBirth"] = x.CityOfBirth ?? "",
            }).ToArray()),
            ["notes"] = string.IsNullOrWhiteSpace(r.Notes) ? r.Reference : $"{r.Reference} · {r.Notes}",
            ["purchaseAlertConfirmation"] = false,
        };
    }

    public async Task<S365OrderResult> CreateOrderAsync(S365Account a, S365OrderRequest r)
    {
        var root = await CallAsync(a, HttpMethod.Post, Effective(a.Paths).Order!, OrderBody(r).ToJsonString());
        // Accepted but no order id we recognise: never treated as refused (it may be ordered); MP4 / the seller checks with Sports Events 365 first.
        return Sports365Parse.Order(root) ?? throw new Sports365Exception("Sports Events 365 answered without an order number. Check the order in your Sports Events 365 account before sending it again.", false);
    }

    public async Task<S365OrderState> OrderStatusAsync(S365Account a, string orderId)
    {
        var root = await CallAsync(a, HttpMethod.Get, Effective(a.Paths).Status!.Replace("{orderId}", E(orderId)), null);
        var st = Sports365Parse.State(root);
        var files = new List<S365TicketFile>();
        foreach (var (name, url, bytes) in st.Files.Take(20))
        {
            if (bytes != null) { files.Add(new S365TicketFile(name, bytes)); continue; }
            if (url == null || !Uri.TryCreate(url, UriKind.Absolute, out var uri) || uri.Scheme != "https") continue;
            // GUESS: links on their own host need the same login + apiKey; other hosts (pre-signed links) get nothing.
            var same = a.Url != null && Uri.TryCreate(a.Url, UriKind.Absolute, out var b0) && b0.Host == uri.Host;
            using var req = new HttpRequestMessage(HttpMethod.Get, same ? new Uri(uri + (uri.Query.Length > 0 ? "&" : "?") + "apiKey=" + E(a.ApiKey)) : uri);
            if (same) req.Headers.Authorization = Auth(a);
            try
            {
                using var resp = await http.CreateClient("sports365").SendAsync(req);
                if (resp.IsSuccessStatusCode) files.Add(new S365TicketFile(name, await resp.Content.ReadAsByteArrayAsync()));
            }
            catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException) { log.LogWarning("Sports Events 365 ticket file not fetched: {Error}", ex.Message); }
        }
        // Delivered only when the files came too (a "delivered" status without files keeps polling).
        return new S365OrderState(st.Status, st.Delivered && files.Count > 0, st.Cancelled, st.Message, files);
    }

    private static System.Net.Http.Headers.AuthenticationHeaderValue Auth(S365Account a) =>
        new("Basic", Convert.ToBase64String(Encoding.UTF8.GetBytes($"{a.Username}:{a.Password}")));

    private async Task<JsonElement> CallAsync(S365Account a, HttpMethod method, string path, string? json)
    {
        if (string.IsNullOrWhiteSpace(a.Url)) throw new Sports365Exception("No Sports Events 365 address is set.", false);
        var url = a.Url.Trim().TrimEnd('/') + "/" + path.TrimStart('/');
        url += (url.Contains('?') ? "&" : "?") + "apiKey=" + E(a.ApiKey); // every request: Basic auth + apiKey (owner)
        using var req = new HttpRequestMessage(method, url);
        req.Headers.Authorization = Auth(a);
        req.Headers.Accept.ParseAdd("application/json");
        if (json != null) req.Content = new StringContent(json, Encoding.UTF8, "application/json");
        HttpResponseMessage resp;
        try { resp = await http.CreateClient("sports365").SendAsync(req); }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException)
        {
            log.LogWarning("Sports Events 365 call failed: {Error}", ex.Message);
            throw new Sports365Exception("Sports Events 365 did not answer. Try again in a minute.", false);
        }
        using (resp)
        {
            var text = await resp.Content.ReadAsStringAsync();
            var status = (int)resp.StatusCode;
            if (resp.StatusCode is HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden) throw new Sports365Exception("Sports Events 365 refused the username, password or API key.", true);
            JsonElement root;
            try { root = JsonDocument.Parse(string.IsNullOrWhiteSpace(text) ? "{}" : text).RootElement.Clone(); }
            catch (JsonException)
            {
                if (status is >= 200 and < 300) throw new Sports365Exception("Sports Events 365 sent an answer that isn't JSON.", false);
                throw new Sports365Exception($"Sports Events 365 answered {status}.", status is >= 400 and < 500);
            }
            if (Sports365Parse.Error(root) is { } err) throw new Sports365Exception($"Sports Events 365: {err}", true);
            if (status is < 200 or >= 300) throw new Sports365Exception($"Sports Events 365 answered {status}.", status is >= 400 and < 500);
            return root;
        }
    }
}

/// <summary>
/// The simulated Sports Events 365 (test servers and tests, no network): its own lookups (sports, tournaments, teams, countries, cities, shipping
/// types) with ids, and football, Champions League, F1 3-day pass, a tennis Grand Slam session and a cricket Test, each with several categories
/// incl. hospitality, prices in GBP / EUR / USD converted to the asked currency, limited quantities, delivery 3–7 days before the event; one
/// category offers only home delivery (needs an address, so it is not sold). An order whose lead or attendee is named "REFUSE" is refused.
/// Tickets are ready once the expected delivery date has passed, or at once after <see cref="Deliver"/> (admin "Deliver now (simulated)").
/// </summary>
public class Sports365Simulated : ISports365
{
    private static readonly Dictionary<string, decimal> PerUsd = new() { ["USD"] = 1, ["INR"] = 84, ["AED"] = 3.67m, ["EUR"] = 0.92m, ["GBP"] = 0.79m };
    private static readonly ConcurrentDictionary<string, bool> Delivered = new();
    public static void Deliver(string orderId) => Delivered[orderId] = true;

    // Lookups (ids like theirs: numbers as text).
    private static readonly S365Ref[] SportsList = [new("1000", "Football"), new("1001", "Formula 1"), new("1002", "Tennis"), new("1003", "Cricket")];
    private record Trn(string Id, string Name, string SportId);
    private static readonly Trn[] TournamentsList =
        [new("2001", "Premier League", "1000"), new("2002", "UEFA Champions League", "1000"), new("2003", "La Liga", "1000"), new("2004", "Formula 1 World Championship", "1001"),
         new("2005", "Australian Open", "1002"), new("2006", "India tour of England (Test series)", "1003")];
    private record Team(string Id, string Name, string[] TournamentIds, string SportId);
    private static readonly Team[] TeamsList =
        [new("3001", "Manchester United", ["2001"], "1000"), new("3002", "Liverpool", ["2001"], "1000"), new("3003", "Bayern Munich", ["2002"], "1000"), new("3004", "Paris Saint-Germain", ["2002"], "1000"),
         new("3005", "Real Madrid", ["2003", "2002"], "1000"), new("3006", "FC Barcelona", ["2003", "2002"], "1000"), new("3007", "England", ["2006"], "1003"), new("3008", "India", ["2006"], "1003")];
    private static readonly S365Ref[] CountriesList =
        [new("1001", "United Kingdom"), new("1002", "Germany"), new("1003", "Spain"), new("1004", "United Arab Emirates"), new("1005", "Australia"), new("1006", "India"), new("1007", "United States")];
    private record Cty(string Id, string Name, string CountryId);
    private static readonly Cty[] CitiesList =
        [new("4001", "Manchester", "1001"), new("4002", "London", "1001"), new("4003", "Munich", "1002"), new("4004", "Madrid", "1003"), new("4005", "Abu Dhabi", "1004"), new("4006", "Melbourne", "1005")];
    private static readonly S365Ref[] ShippingList = [new("1006", "E-ticket (PDF)"), new("1007", "Mobile ticket"), new("1004", "Collection at the venue"), new("1002", "Home delivery (courier)")];

    private record Cat(string Id, string Name, string? Block, decimal Price, int Available, int[] Splits, string[] Deliveries, bool Hospitality, string? Description = null);
    private record Ev(string Id, string Name, string SportId, string TournamentId, string? HomeId, string? AwayId, string Venue, string CityId, int InDays, string Time,
        string Currency, string[] Fields, int DeliverDaysBefore, string? Restrictions, Cat[] Cats);

    private static List<Ev> Catalogue() =>
    [
        new("SIM-1001", "Manchester United vs Liverpool", "1000", "2001", "3001", "3002", "Old Trafford", "4001", 18, "16:30",
            "GBP", [], 3, "Away-fan areas are not sold. Tickets are personal: carry photo ID that matches the name.",
            [new("C1", "Longside Lower Tier", "Block N1404", 165, 12, [1, 2, 3, 4], ["1007"], false), new("C2", "Shortside Upper Tier", "Stretford End upper", 120, 20, [2, 4], ["1007"], false),
             new("C3", "Hospitality: Red Café", "Lounge seat, halfway line", 450, 6, [1, 2, 4], ["1006"], true, "Three-course meal, drinks, matchday programme, padded seat.")]),
        new("SIM-1002", "Bayern Munich vs Paris Saint-Germain", "1000", "2002", "3003", "3004", "Allianz Arena", "4003", 25, "21:00",
            "EUR", ["idNumber"], 5, "UEFA rules: the name and passport number on each ticket must match at the gate.",
            [new("C1", "Category 3", "Upper tier behind the goal", 210, 16, [1, 2, 3, 4, 5, 6], ["1006"], false), new("C2", "Category 1", "Lower tier, longside", 390, 8, [2, 4], ["1006"], false),
             new("C3", "VIP Business Club", "Business seat + lounge", 1250, 4, [1, 2], ["1006"], true, "Business seat, buffet, drinks, parking pass.")]),
        new("SIM-1003", "Real Madrid vs FC Barcelona", "1000", "2003", "3005", "3006", "Santiago Bernabéu", "4004", 32, "21:00",
            "EUR", ["idNumber", "cityOfBirth"], 4, null,
            [new("C1", "Lateral Upper", "Fondo Sur upper", 260, 24, [1, 2, 3, 4], ["1007"], false), new("C2", "Lateral Lower", "Lateral Este lower", 520, 10, [2, 4], ["1002"], false)]),
        new("SIM-1004", "Abu Dhabi Grand Prix · 3-day pass", "1001", "2004", null, null, "Yas Marina Circuit", "4005", 40, "13:00",
            "USD", [], 7, "Valid Friday to Sunday. Children under 12 need their own ticket.",
            [new("C1", "General Admission (Abu Dhabi Hill)", null, 330, 40, [1, 2, 3, 4, 5, 6], ["1006"], false), new("C2", "Main Grandstand", "Seat facing the start / finish line", 1450, 12, [1, 2, 4], ["1002", "1004"], false),
             new("C3", "Paddock Club", "Above the team garages", 6900, 4, [1, 2], ["1004"], true, "Pit-lane walks, gourmet food, open bar, view of the grid.")]),
        new("SIM-1005", "Australian Open · Rod Laver Arena day session", "1002", "2005", null, null, "Rod Laver Arena, Melbourne Park", "4006", 55, "11:00",
            "USD", [], 3, null,
            [new("C1", "Upper level", null, 140, 30, [1, 2, 3, 4], ["1007"], false), new("C2", "Lower level, centre", null, 390, 10, [1, 2], ["1007"], false)]),
        new("SIM-1006", "England vs India · Test match, day 1", "1003", "2006", "3007", "3008", "Lord's", "4002", 60, "11:00",
            "GBP", [], 6, "Day 1 only. No re-entry after 15:00.",
            [new("C1", "Grand Stand", "Lower tier", 120, 18, [1, 2, 3, 4], ["1006"], false), new("C2", "Hospitality: Thomas Lord Suite", null, 640, 6, [2, 4], ["1006"], true, "Breakfast, lunch, afternoon tea and drinks.")]),
    ];

    private static decimal Fx(decimal amount, string from, string to) => Math.Round(amount / PerUsd.GetValueOrDefault(from, 1) * PerUsd.GetValueOrDefault(to, 1), 2);
    private static DateTime Start(Ev e) => DateTime.UtcNow.Date.AddDays(e.InDays) + TimeSpan.Parse(e.Time, CultureInfo.InvariantCulture);
    private static DateTime DeliverBy(Ev e) => Start(e).Date.AddDays(-e.DeliverDaysBefore);
    private static string? NameOf(IEnumerable<S365Ref> list, string? id) => list.FirstOrDefault(x => x.Id == id)?.Name;
    private static Cty? City(Ev e) => CitiesList.FirstOrDefault(c => c.Id == e.CityId);

    public Task<List<S365Ref>> LookupAsync(S365Account a, S365Lookup kind, string? id1, string? id2) => Task.FromResult(kind switch
    {
        S365Lookup.Sports => SportsList.ToList(),
        S365Lookup.Tournaments => TournamentsList.Where(t => id1 == null || t.SportId == id1).Select(t => new S365Ref(t.Id, t.Name)).ToList(),
        S365Lookup.Teams => TeamsList.Where(t => (id1 == null || t.TournamentIds.Contains(id1)) && (id2 == null || t.SportId == id2)).Select(t => new S365Ref(t.Id, t.Name)).ToList(),
        S365Lookup.Countries => CountriesList.ToList(),
        S365Lookup.Cities => CitiesList.Where(c => c.CountryId == id1).Select(c => new S365Ref(c.Id, c.Name)).ToList(),
        _ => ShippingList.ToList(),
    });

    public Task<List<S365Event>> SearchEventsAsync(S365Account a, S365Filters f) => Task.FromResult(Catalogue()
        .Where(e => (f.SportId == null || e.SportId == f.SportId) && (f.TournamentId == null || e.TournamentId == f.TournamentId)
                    && (f.TeamId == null || e.HomeId == f.TeamId || e.AwayId == f.TeamId) && (f.CityId == null || e.CityId == f.CityId)
                    && (f.CountryId == null || City(e)?.CountryId == f.CountryId)
                    && (f.From == null || Start(e).Date >= f.From.Value.Date) && (f.To == null || Start(e).Date <= f.To.Value.Date))
        .Select(e => new S365Event(e.Id, e.Name, NameOf(SportsList, e.SportId), TournamentsList.First(t => t.Id == e.TournamentId).Name,
            TeamsList.FirstOrDefault(t => t.Id == e.HomeId)?.Name, TeamsList.FirstOrDefault(t => t.Id == e.AwayId)?.Name, e.Venue, City(e)?.Name,
            NameOf(CountriesList, City(e)?.CountryId), Start(e), null, Fx(e.Cats.Min(c => c.Price), e.Currency, f.Currency), f.Currency, e.SportId, e.TournamentId)).ToList());

    public Task<List<S365TicketOption>> GetTicketOptionsAsync(S365Account a, string eventId, string currency)
    {
        var e = Catalogue().FirstOrDefault(x => x.Id == eventId) ?? throw new Sports365Exception("Sports Events 365: event not found.", true);
        var deliver = DeliverBy(e) < DateTime.UtcNow.Date.AddDays(1) ? DateTime.UtcNow.Date.AddDays(1) : DeliverBy(e);
        return Task.FromResult(e.Cats.Select(c => new S365TicketOption(c.Id, c.Name, c.Description, c.Block, Fx(c.Price, e.Currency, currency), currency, c.Available,
            c.Splits.Min(), c.Splits.Max(), c.Splits.ToList(), "", deliver, e.Restrictions, ["name", "nationality", "dateOfBirth", .. e.Fields], c.Hospitality, null, 0,
            c.Deliveries.Select(d => new S365Delivery(d, null, d == "1002" ? Fx(25, "USD", currency) : 0)).ToList())).ToList());
    }

    public Task<S365OrderResult> CreateOrderAsync(S365Account a, S365OrderRequest r)
    {
        if (r.Lead.Name.Contains("REFUSE", StringComparison.OrdinalIgnoreCase) || r.Attendees.Any(x => x.Name.Contains("REFUSE", StringComparison.OrdinalIgnoreCase)))
            throw new Sports365Exception("Sports Events 365: the simulated broker refused this order (test).", true);
        var e = Catalogue().FirstOrDefault(x => x.Id == r.EventId) ?? throw new Sports365Exception("Sports Events 365: event not found.", true);
        if (e.Cats.FirstOrDefault(c => c.Id == r.TicketId) is not { } cat || r.Quantity > cat.Available) throw new Sports365Exception("Sports Events 365: not enough tickets left.", true);
        if (r.Attendees.Count != r.Quantity || r.Attendees.Any(x => string.IsNullOrEmpty(x.NationalityCountryId) || x.DateOfBirth == null))
            throw new Sports365Exception("Sports Events 365: attendeesDetails needs one entry per ticket with nationalityCountryId and birthDate.", true);
        if (r.DeliveryId == null || !cat.Deliveries.Contains(r.DeliveryId)) throw new Sports365Exception("Sports Events 365: unknown deliveryId for this ticket.", true);
        if (string.IsNullOrWhiteSpace(r.Buyer.Email) || string.IsNullOrWhiteSpace(r.Buyer.Name)) throw new Sports365Exception("Sports Events 365: fullName and email are required.", true);
        // The order id carries the delivery date and the quantity, so the simulated status needs no memory.
        return Task.FromResult(new S365OrderResult($"SIMSE{DeliverBy(e):yyyyMMdd}{r.Quantity:D2}{Crypto.RandomCode(6)}", "Confirmed"));
    }

    public Task<S365OrderState> OrderStatusAsync(S365Account a, string orderId)
    {
        if (!orderId.StartsWith("SIMSE") || orderId.Length < 15) throw new Sports365Exception("Sports Events 365: order not found.", true);
        var by = DateTime.TryParseExact(orderId[5..13], "yyyyMMdd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var d) ? d : DateTime.MaxValue;
        var qty = int.TryParse(orderId[13..15], out var q) ? Math.Max(1, q) : 1;
        if (!Delivered.ContainsKey(orderId) && DateTime.UtcNow.Date < by) return Task.FromResult(new S365OrderState("Pending delivery", false, false, null, []));
        var files = Enumerable.Range(1, qty).Select(k => new S365TicketFile($"ticket-{k}.pdf", Pdf($"Sports Events 365 ticket {k} of {qty} - order {orderId} (simulated)"))).ToList();
        return Task.FromResult(new S365OrderState("Tickets ready", true, false, null, files));
    }

    /// <summary>A tiny valid one-page PDF with one line of text.</summary>
    public static byte[] Pdf(string line)
    {
        var text = line.Replace("(", "[").Replace(")", "]");
        var content = $"BT /F1 14 Tf 50 750 Td ({text}) Tj ET";
        var objs = new List<string>
        {
            "<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
            $"<< /Length {content.Length} >>\nstream\n{content}\nendstream", "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        };
        var sb = new StringBuilder("%PDF-1.4\n");
        var offsets = new List<int>();
        for (var i = 0; i < objs.Count; i++) { offsets.Add(sb.Length); sb.Append($"{i + 1} 0 obj\n{objs[i]}\nendobj\n"); }
        var xref = sb.Length;
        sb.Append($"xref\n0 {objs.Count + 1}\n0000000000 65535 f \n");
        foreach (var o in offsets) sb.Append($"{o:D10} 00000 n \n");
        sb.Append($"trailer\n<< /Size {objs.Count + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n");
        return Encoding.ASCII.GetBytes(sb.ToString());
    }
}

/// <summary>
/// Picks the real client or the simulated broker: simulated when Sports365:Simulated=true, or on a development server with no address or no
/// username / password / API key for the account (so dev and test servers show live sports without an account; once one is entered the real
/// sandbox / production answers).
/// </summary>
public class Sports365Api(Sports365Client real, Sports365Simulated sim, IConfiguration config, IWebHostEnvironment env)
{
    public static bool Simulated(IConfiguration config, IHostEnvironment env, string? url, bool hasLogin) =>
        config.GetValue<bool>("Sports365:Simulated") || (env.IsDevelopment() && (string.IsNullOrWhiteSpace(url) || !hasLogin));
    public bool IsSimulated(string? url, bool hasLogin) => Simulated(config, env, url, hasLogin);
    public ISports365 For(S365Account a) => a.Simulated ? sim : real;
}

/// <summary>MP4's own platform agencies (Airssist, Sports Events 365): MP4 keeps the money (no payout, no platform-fee bill), paid online first.</summary>
public static class PlatformSellers
{
    public static readonly string[] Emails = [AirportService.PlatformEmail, Sports365Service.PlatformEmail];
    public static bool Is(User? u) => u != null && Emails.Contains(u.Email, StringComparer.OrdinalIgnoreCase);
}

// ---------------- DTOs ----------------
public record S365Mp4Row(bool Enabled, string Environment, decimal MarginPercent, decimal MarginFixed, string? UsernameEncrypted, string? PasswordEncrypted,
    int? ConnectionId, int? SellerId, int PollMinutes = 30, S365Paths? Paths = null, string? ApiKeyEncrypted = null,
    string? ResellerName = null, string? ResellerEmail = null, string? ResellerPhone = null, string? ResellerCountry = null);
public record S365Mp4Dto(bool Enabled, string Environment, decimal MarginPercent, decimal MarginFixed, bool HasLogin, string? UsernameHint, bool HasPassword, bool HasApiKey, bool Simulated,
    string Status, bool AddressSet, bool GatewayOn, int PollMinutes, S365Paths Paths, S365Paths DefaultPaths, string? LastError, DateTime? LastSearchAt, int Searches, int Bookings, string Currency,
    string? ResellerName, string? ResellerEmail, string? ResellerPhone, string? ResellerCountry);
public record S365Mp4Request(bool Enabled, string? Environment, decimal MarginPercent, decimal MarginFixed, string? Username, string? Password, int? PollMinutes, S365Paths? Paths,
    bool ClearLogin = false, string? ApiKey = null, string? ResellerName = null, string? ResellerEmail = null, string? ResellerPhone = null, string? ResellerCountry = null);
/// <summary>Live search filters: Sports Events 365 ids from the lookups (GET /api/sports365/lookup/...).</summary>
public record S365SearchRequest(string? SportId, string? TournamentId, string? TeamId, string? CountryId, string? CityId, DateTime? From, DateTime? To);
/// <summary>A live sports event at the viewer's level. From = cheapest ticket per ticket (MP4's fixed fee per order not included). Start = venue local time.</summary>
public record SportsLiveEventDto(string EventToken, int ConnectionId, bool Mp4, string SellerName, int SellerId, string Label, bool Instant, string How, string Access,
    decimal? CreditAvailable, string EventId, string Name, string? Sport, string? Tournament, string? HomeTeam, string? AwayTeam, string? Venue, string? City, string? Country,
    DateTime Start, string? Image, decimal? From, string Currency);
public record S365SearchResultDto(List<SportsLiveEventDto> Events, List<string> Notes, bool Available);
public record S365TicketsRequest(string EventToken);
public record SportsTicketOfferDto(string OfferId, string Category, string? Description, string? Block, decimal PricePerTicket, string Currency, int Available, List<int> Quantities,
    string Delivery, DateTime? ExpectedDelivery, string? Restrictions, List<string> AttendeeFields, bool Hospitality, decimal DeliveryPrice);
public record S365TicketsDto(SportsLiveEventDto Event, List<SportsTicketOfferDto> Options, string? Message);
public record S365QuoteRequest(string OfferId, int Quantity);
public record S365QuoteDto(decimal Total, decimal PerTicket, string Currency);
/// <summary>A ticket holder: NationalityId = a Sports Events 365 country id (GET /api/sports365/lookup/countries).</summary>
public record S365AttendeeDto(string? Name, string? NationalityId, DateTime? DateOfBirth, string? PassportNumber, string? CityOfBirth);
public record S365BookRequest(string OfferId, int Quantity, List<S365AttendeeDto>? Attendees, string? CustomerName, string? CustomerPhone, string? CustomerEmail, string? Notes, bool PayOnCredit);
public record S365BookResultDto(int BookingId, string Reference, string Status, decimal Total, string Currency, bool PayOnline, string? OrderId, DateTime? ExpectedDelivery, string Message);
public record S365StatusDto(bool Mp4, string Status, string? OrderId, string? Error, int Attempts, DateTime? SentAt, bool CanResend, string EventName, DateTime EventDate,
    string Category, int Quantity, string? Delivery, DateTime? ExpectedDelivery, DateTime? DeliveredAt, List<string> Files, DateTime? LastPolledAt, DateTime? RefundedAt, string? RefundReference);
public record S365AdminOrderDto(int Id, int BookingId, string Reference, string BookingStatus, bool Mp4, string Status, string? OrderId, string? Error, int Attempts, string Buyer,
    string Seller, decimal Total, string Currency, decimal PartyNet, string NetCurrency, string EventName, DateTime EventDate, string Category, int Quantity, string? Delivery,
    DateTime? ExpectedDelivery, DateTime? DeliveredAt, DateTime CreatedAt, DateTime? SentAt, DateTime? LastPolledAt, DateTime? RefundedAt, string? RefundReference, bool PaidOnline, bool Simulated);
public record S365RefundRequest(string? Reference, string? Note);
public record S365SendResult(bool Ok, string? Error, bool Answered);

/// <summary>What is sealed into an event token (by this server only).</summary>
public record S365EventSeal(int ConnectionId, int InventoryId, bool Mp4, S365Event Event, int BuyerId, long Expires);
/// <summary>What is sealed into a ticket offer id: Final = made at booking time after the live re-check (quantity and price fixed).</summary>
public record S365Seal(int ConnectionId, int InventoryId, bool Mp4, S365Event Event, S365TicketOption Option, int Quantity, decimal PartyNet, decimal SaleNet,
    string Currency, string Summary, long Expires, int BuyerId, bool Final);

public class Sports365Service(AppDbContext db, MarketService market, SupplierApiService sapi, NotificationService notify, Sports365Api api,
    IDataProtectionProvider protection, IMemoryCache cache, PaymentGateway gateway, IConfiguration config, IWebHostEnvironment env, ILogger<Sports365Service> log)
{
    public const string TypeCode = "SPORTS365";
    public const string OptionPrefix = "s365:";
    public const string EventPrefix = "s365e:";
    /// <summary>The platform agency that owns MP4's Sports Events 365 account (made on first use; no one logs in to it).</summary>
    public const string PlatformEmail = "sports-events@platform.m4t";
    public const string Mp4SettingsKey = "sports365.mp4";
    public const string Mp4Currency = "INR"; // paid online through MP4's gateway, which takes INR
    public const string BrokerName = "Sports Events 365";
    public static readonly string[] Sports = ["Football", "Cricket", "Tennis", "Formula 1", "Motorsport", "Rugby", "Basketball", "Golf", "Athletics", "Boxing / MMA", "Horse racing", "Other"];
    private IDataProtector LoginProtector => protection.CreateProtector("sports365-mp4-login");
    private IDataProtector Sealer => protection.CreateProtector("sports365-offers");
    private string Dir => Path.Combine(Path.GetFullPath(config["PrivateFiles:Path"] ?? Path.Combine(env.ContentRootPath, "private-files")), "sports365");

    public static bool IsPlatformSeller(User? u) => u != null && string.Equals(u.Email, PlatformEmail, StringComparison.OrdinalIgnoreCase);

    private record SecretPair(string? Password, string? ApiKey);
    /// <summary>
    /// An agency's own connection keeps its password AND API key together in SupplierConnection.SecretEncrypted (one encrypted JSON, no schema
    /// change). An older plain value is read as the password only.
    /// </summary>
    public static (string? Password, string? ApiKey) SplitSecret(string? plain)
    {
        if (string.IsNullOrEmpty(plain)) return (null, null);
        if (plain.StartsWith('{'))
            try { var p = JsonSerializer.Deserialize<SecretPair>(plain); if (p != null) return (string.IsNullOrEmpty(p.Password) ? null : p.Password, string.IsNullOrEmpty(p.ApiKey) ? null : p.ApiKey); }
            catch (JsonException) { }
        return (plain, null);
    }
    public static string JoinSecret(string? password, string? apiKey) => JsonSerializer.Serialize(new SecretPair(password, apiKey));

    // ---------------- MP4's own account (admin) ----------------
    private async Task<S365Mp4Row> RowAsync()
    {
        var raw = await db.SiteSettings.AsNoTracking().Where(s => s.Key == Mp4SettingsKey).Select(s => s.Value).FirstOrDefaultAsync();
        return Json.Deserialize<S365Mp4Row>(raw) ?? new S365Mp4Row(false, "Test", 8, 0, null, null, null, null);
    }

    private async Task SaveRowAsync(S365Mp4Row r)
    {
        var row = await db.SiteSettings.FirstOrDefaultAsync(x => x.Key == Mp4SettingsKey);
        if (row == null) db.SiteSettings.Add(new SiteSetting { Key = Mp4SettingsKey, Value = Json.Serialize(r) });
        else row.Value = Json.Serialize(r);
        await db.SaveChangesAsync();
    }

    private string? Unprotect(string? s) { try { return s == null ? null : LoginProtector.Unprotect(s); } catch { return null; } }

    private async Task<string?> TypeUrlAsync(string environment)
    {
        var type = (await sapi.SettingsAsync()).Types.FirstOrDefault(t => t.Code == TypeCode);
        return environment == "Live" ? type?.LiveUrl : type?.TestUrl;
    }

    /// <summary>MP4 account settings for the admin screen. The password is never sent back; the username only as a hint ("ab•••").</summary>
    public async Task<S365Mp4Dto> Mp4Async()
    {
        var r = await RowAsync();
        var url = await TypeUrlAsync(r.Environment);
        var hasLogin = r.UsernameEncrypted != null && r.PasswordEncrypted != null && r.ApiKeyEncrypted != null;
        var sim = api.IsSimulated(url, hasLogin);
        var c = r.ConnectionId == null ? null : await db.SupplierConnections.AsNoTracking().FirstOrDefaultAsync(x => x.Id == r.ConnectionId);
        var bookings = c == null ? 0 : await db.Bookings.CountAsync(b => b.InventoryId == c.InventoryId);
        var user = Unprotect(r.UsernameEncrypted);
        var status = !r.Enabled ? "Off"
            : url == null && !sim ? $"No {r.Environment.ToLowerInvariant()} address set yet (Sports Events 365 card above)"
            : !hasLogin && !sim ? "No username / password / API key yet"
            : !gateway.Enabled ? "Online payment is off (Keys & Gateways)"
            : sim && !SimulatedSuppliers.PaidAllowed(config, env, gateway) ? SimulatedSuppliers.HiddenStatus
            : c?.AdminSuspended == true ? "Suspended" : "Live";
        return new S365Mp4Dto(r.Enabled, r.Environment, r.MarginPercent, r.MarginFixed, r.UsernameEncrypted != null, user == null ? null : user[..Math.Min(2, user.Length)] + "•••",
            r.PasswordEncrypted != null, r.ApiKeyEncrypted != null, sim, status, url != null, gateway.Enabled, r.PollMinutes, r.Paths ?? new S365Paths(), Sports365Client.Effective(null),
            c?.LastError, c?.LastSearchAt, c?.Searches ?? 0, bookings, Mp4Currency, r.ResellerName, r.ResellerEmail, r.ResellerPhone, r.ResellerCountry);
    }

    public async Task<S365Mp4Dto> SaveMp4Async(S365Mp4Request q)
    {
        if (q.MarginPercent is < 0 or > 100) throw new AppException("MP4 margin: 0 to 100%.");
        if (q.MarginFixed is < 0 or > 100000) throw new AppException("Fixed margin per order: 0 to 1,00,000.");
        var poll = q.PollMinutes ?? 30;
        if (poll is < 5 or > 1440) throw new AppException("Check for tickets every 5 to 1,440 minutes.");
        var r = await RowAsync();
        var user = q.ClearLogin ? null : r.UsernameEncrypted;
        var pass = q.ClearLogin ? null : r.PasswordEncrypted;
        var key = q.ClearLogin ? null : r.ApiKeyEncrypted;
        if (!string.IsNullOrWhiteSpace(q.ApiKey)) { if (q.ApiKey.Trim().Length > 500) throw new AppException("That API key is too long."); key = LoginProtector.Protect(q.ApiKey.Trim()); }
        if (!string.IsNullOrWhiteSpace(q.Username)) { if (q.Username.Trim().Length > 200) throw new AppException("That username is too long."); user = LoginProtector.Protect(q.Username.Trim()); }
        if (!string.IsNullOrWhiteSpace(q.Password)) { if (q.Password.Length > 500) throw new AppException("That password is too long."); pass = LoginProtector.Protect(q.Password); }
        static string? P(string? s) => string.IsNullOrWhiteSpace(s) ? null : s.Trim().Length > 300 ? throw new AppException("An API path is too long.") : s.Trim();
        var paths = q.Paths == null ? r.Paths : new S365Paths(P(q.Paths.Events), P(q.Paths.Tickets), P(q.Paths.Order), P(q.Paths.Status));
        var email = Clip(q.ResellerEmail, 200);
        if (email != null && !EmailRx.IsMatch(email)) throw new AppException("Enter a valid email for MP4's contact details.");
        r = r with
        {
            Enabled = q.Enabled, Environment = q.Environment == "Live" ? "Live" : "Test", MarginPercent = Math.Round(q.MarginPercent, 2), MarginFixed = Math.Round(q.MarginFixed, 2),
            UsernameEncrypted = user, PasswordEncrypted = pass, ApiKeyEncrypted = key, PollMinutes = poll, Paths = paths,
            ResellerName = Clip(q.ResellerName, 120), ResellerEmail = email, ResellerPhone = Clip(q.ResellerPhone, 30), ResellerCountry = Clip(q.ResellerCountry, 60),
        };
        if (q.Enabled || r.ConnectionId != null)
        {
            var (sellerId, connId) = await EnsurePlatformAsync(r.Environment, q.Enabled);
            r = r with { SellerId = sellerId, ConnectionId = connId };
        }
        await SaveRowAsync(r);
        Forget(r.ConnectionId ?? 0);
        return await Mp4Async();
    }

    /// <summary>The platform agency + its Sports Events 365 connection + hidden Event listing (Online, INR, no markups: MP4's margin is in the price).</summary>
    private async Task<(int SellerId, int ConnectionId)> EnsurePlatformAsync(string environment, bool active)
    {
        var u = await db.Users.FirstOrDefaultAsync(x => x.Email == PlatformEmail);
        if (u == null)
        {
            u = new User
            {
                Title = "Mr.", FirstName = "Sports", LastName = "Events", AgencyName = "Marketplace4Travel Sports Events", Email = PlatformEmail, Phone = "",
                PasswordHash = BCrypt.Net.BCrypt.HashPassword(Crypto.RandomToken(32)), City = "Chennai", Country = "India", MarketCode = "IN", TradeCurrencies = Mp4Currency,
                Role = UserRole.Agent, Status = AccountStatus.Active, Plan = PlanTier.PremiumPlusApi, PlanExpiresAt = new DateTime(2099, 12, 31),
                ReferralCode = "MP4SPT" + Crypto.RandomCode(4), About = "Marketplace4Travel's own Sports Events 365 account for live sports tickets (managed by MP4 admin).",
            };
            db.Users.Add(u);
            await db.SaveChangesAsync();
        }
        var c = await db.SupplierConnections.FirstOrDefaultAsync(x => x.SellerId == u.Id && x.Type == TypeCode && !x.Deleted);
        if (c == null)
        {
            c = new SupplierConnection { SellerId = u.Id, Type = TypeCode, Name = "MP4 Sports Events 365 account", Login = "", Mode = SupplierApiMode.Instant, Audience = SupplierApiAudience.Open };
            db.SupplierConnections.Add(c);
        }
        c.Environment = environment; c.Active = active; c.UpdatedAt = DateTime.UtcNow;
        var inv = c.InventoryId == 0 ? null : await db.Inventories.FirstOrDefaultAsync(i => i.Id == c.InventoryId);
        if (inv == null)
        {
            inv = new Inventory
            {
                SellerId = u.Id, Category = InventoryCategory.Event, Status = InventoryStatus.Paused, Visibility = Visibility.Private, Unit = "ticket",
                Currency = Mp4Currency, TotalQuantity = 0, AvailableQuantity = 0, NetPrice = 0, BookingMode = BookingMode.Online,
                Title = "Live sports events (Marketplace4Travel)", Description = "Live Sports Events 365 tickets on Marketplace4Travel's own account. Paid online, ordered once paid.",
            };
            db.Inventories.Add(inv);
        }
        await db.SaveChangesAsync();
        if (inv.SupplierConnectionId != c.Id || c.InventoryId != inv.Id) { inv.SupplierConnectionId = c.Id; c.InventoryId = inv.Id; await db.SaveChangesAsync(); }
        return (u.Id, c.Id);
    }

    public async Task<SupplierTestDto> TestMp4Async()
    {
        var row = await RowAsync();
        var url = await TypeUrlAsync(row.Environment);
        var user = Unprotect(row.UsernameEncrypted); var pass = Unprotect(row.PasswordEncrypted); var key = Unprotect(row.ApiKeyEncrypted);
        var hasLogin = user != null && pass != null && key != null;
        var sim = api.IsSimulated(url, hasLogin);
        if (url == null && !sim) throw new AppException($"Set Sports Events 365's {row.Environment.ToLowerInvariant()} address first (Sports Events 365 card above).");
        if (!hasLogin && !sim) throw new AppException("Save MP4's Sports Events 365 username, password and API key first.");
        return await TestAsync(new S365Account(url, user ?? "simulated", pass ?? "simulated", key ?? "simulated", row.Paths ?? new S365Paths(), sim), Mp4Currency);
    }

    /// <summary>Supplier APIs → Test on an agency's own Sports Events 365 connection.</summary>
    public async Task<SupplierTestDto> TestConnectionAsync(SupplierConnection c, string? url, string? secret)
    {
        var paths = (await RowAsync()).Paths;
        var (password, key) = SplitSecret(secret);
        var hasLogin = c.Login.Length > 0 && password != null && key != null;
        var sim = api.IsSimulated(url, hasLogin);
        if (url == null && !sim) throw new AppException($"Marketplace4Travel hasn't set Sports Events 365's {c.Environment.ToLowerInvariant()} address yet.");
        if (!hasLogin && !sim) throw new AppException("The saved password or API key can't be read. Enter them again on the connection.");
        var currency = await db.Inventories.Where(i => i.Id == c.InventoryId).Select(i => i.Currency).FirstOrDefaultAsync() ?? "INR";
        var res = await TestAsync(new S365Account(url, c.Login, password ?? "simulated", key ?? "simulated", paths ?? new S365Paths(), sim), currency);
        var tracked = await db.SupplierConnections.FirstAsync(x => x.Id == c.Id);
        tracked.LastSearchAt = DateTime.UtcNow; tracked.Searches++;
        if (!res.Ok) { tracked.LastError = res.Message[..Math.Min(res.Message.Length, 400)]; tracked.LastErrorAt = DateTime.UtcNow; } else tracked.LastError = null;
        await db.SaveChangesAsync();
        return res;
    }

    /// <summary>"Test connection": GET /event-types (the login works), then the major events of the next 120 days.</summary>
    private async Task<SupplierTestDto> TestAsync(S365Account a, string currency)
    {
        try
        {
            var sports = await api.For(a).LookupAsync(a, S365Lookup.Sports, null, null);
            var from = DateTime.UtcNow.Date; var to = from.AddDays(120);
            var list = await api.For(a).SearchEventsAsync(a, new S365Filters(null, null, null, null, null, from, to, currency));
            var sim = a.Simulated ? " (simulated Sports Events 365)" : "";
            return new SupplierTestDto(true, $"Connected{sim}: {sports.Count} sport(s); {(list.Count == 0 ? "no major events" : $"{list.Count} major event(s)")} in the next 120 days.",
                list.Count, list.Where(x => x.MinPrice != null).Select(x => x.MinPrice).Min(), list.FirstOrDefault()?.Currency,
                list.OrderBy(x => x.Start).Take(5).Select(x => $"{x.Name} · {x.Start:dd MMM yyyy}{(x.MinPrice != null ? $" · from {x.Currency} {x.MinPrice:N0}" : "")}").ToList());
        }
        catch (AppException ex) { return new SupplierTestDto(false, ex.Message, 0, null, null, []); }
    }

    // ---------------- Usable accounts ----------------
    private record Acc(SupplierConnection C, Inventory Inv, S365Account Account, bool Mp4, decimal MarginPercent, decimal MarginFixed);

    /// <summary>
    /// Accounts that can serve now: MP4's account (its own switch, login, MP4's gateway on) and agencies' own connections (Supplier APIs switches:
    /// module on, Sports Events 365 type on, plan, blocks, the seller's own switch, not suspended).
    /// </summary>
    private async Task<List<Acc>> UsableAsync(int? connectionId = null)
    {
        var s = await sapi.SettingsAsync();
        var type = s.Types.FirstOrDefault(t => t.Code == TypeCode);
        var r = await RowAsync();
        var paths = r.Paths ?? new S365Paths();
        var min = Enum.Parse<PlanTier>(s.MinPlan);
        var q = db.SupplierConnections.AsNoTracking().Include(c => c.Seller)
            .Where(c => c.Type == TypeCode && !c.Deleted && c.Active && !c.AdminSuspended && c.Seller.Status == AccountStatus.Active);
        if (connectionId != null) q = q.Where(c => c.Id == connectionId);
        var rows = await q.ToListAsync();
        var invIds = rows.Select(x => x.InventoryId).ToList();
        var invs = await db.Inventories.AsNoTracking().Where(i => invIds.Contains(i.Id)).ToDictionaryAsync(i => i.Id);
        var list = new List<Acc>();
        foreach (var c in rows)
        {
            if (!invs.TryGetValue(c.InventoryId, out var inv)) continue;
            var url = SupplierApiService.Url(type, c);
            if (c.Id == r.ConnectionId)
            {
                if (!r.Enabled || !gateway.Enabled) continue;
                var user = Unprotect(r.UsernameEncrypted); var pass = Unprotect(r.PasswordEncrypted); var key = Unprotect(r.ApiKeyEncrypted);
                var sim = api.IsSimulated(url, user != null && pass != null && key != null);
                if (sim && !SimulatedSuppliers.PaidAllowed(config, env, gateway)) continue; // simulated broker + MP4's real money: hidden
                if ((url == null || user == null || pass == null || key == null) && !sim) continue;
                list.Add(new Acc(c, inv, new S365Account(url, user ?? "simulated", pass ?? "simulated", key ?? "simulated", paths, sim), true, r.MarginPercent, r.MarginFixed));
            }
            else
            {
                if (!s.Enabled || type is not { Enabled: true } || s.BlockedAgencyIds.Contains(c.SellerId) || c.Seller.Plan < min) continue;
                var (pass, key) = SplitSecret(sapi.SecretOf(c));
                var sim = api.IsSimulated(url, c.Login.Length > 0 && pass != null && key != null);
                if ((url == null || pass == null || key == null) && !sim) continue;
                list.Add(new Acc(c, inv, new S365Account(url, c.Login, pass ?? "simulated", key ?? "simulated", paths, sim), false, 0, 0));
            }
        }
        return list;
    }

    private static decimal Margin(Acc u, decimal partyNet) => u.Mp4 ? Math.Round(partyNet * (1 + u.MarginPercent / 100m) + u.MarginFixed, 2) : partyNet;

    private void Forget(int connectionId) => cache.Remove($"s365:gen:{connectionId}");
    private int Generation(int connectionId) => cache.GetOrCreate($"s365:gen:{connectionId}", _ => Random.Shared.Next())!;

    private async Task RecordAsync(int connectionId, string? error)
    {
        var c = await db.SupplierConnections.FirstOrDefaultAsync(x => x.Id == connectionId);
        if (c == null) return;
        c.LastSearchAt = DateTime.UtcNow; c.Searches++;
        if (error != null) { c.LastError = error[..Math.Min(error.Length, 400)]; c.LastErrorAt = DateTime.UtcNow; }
        else if (c.LastError != null && c.LastErrorAt < DateTime.UtcNow.AddMinutes(-5)) c.LastError = null;
    }

    /// <summary>May this agency see / book this account's events? MP4's account: every agency; an agency's own: handshake buyers, or all when opened.</summary>
    private async Task<(bool Ok, Connection? Accepted, bool Own)> AccessAsync(Acc u, int viewerId, Dictionary<int, Connection>? conns = null)
    {
        var own = u.C.SellerId == viewerId;
        var hs = conns != null ? conns.GetValueOrDefault(u.C.SellerId) : await db.Connections.AsNoTracking().FirstOrDefaultAsync(c => c.BuyerId == viewerId && c.SellerId == u.C.SellerId);
        if (hs?.Status == ConnectionStatus.Blocked) return (false, null, own);
        var accepted = hs?.Status == ConnectionStatus.Accepted ? hs : null;
        if (u.Mp4) return (!own, null, false);
        if (!own && (await sapi.SettingsAsync()).BlockedAgencyIds.Contains(viewerId)) return (false, null, own);
        return (own || accepted != null || u.C.Audience == SupplierApiAudience.Open, accepted, own);
    }

    private static string? Clip(string? s, int n) => string.IsNullOrWhiteSpace(s) ? null : (s.Trim().Length > n ? s.Trim()[..n] : s.Trim());
    private static readonly System.Text.RegularExpressions.Regex IdRx = new(@"^[A-Za-z0-9_.-]{1,40}$");
    /// <summary>A Sports Events 365 id from the screen (it goes into their address): letters, digits, - _ . only.</summary>
    private static string? Id(string? s) => string.IsNullOrWhiteSpace(s) ? null : IdRx.IsMatch(s.Trim()) ? s.Trim() : throw new AppException("Unknown choice. Please pick it from the list again.");

    // ---------------- Lookups (drop-downs of the Events search: sports, tournaments, teams, countries, cities) ----------------
    /// <summary>Their static lists for this account, cached 12 hours per address (failures 2 minutes, as an empty list).</summary>
    private async Task<List<S365Ref>> CachedLookupAsync(S365Account a, S365Lookup kind, string? id1, string? id2)
    {
        var key = $"s365:lk:{(a.Simulated ? "sim" : a.Url)}:{kind}:{id1}:{id2}";
        if (cache.TryGetValue(key, out List<S365Ref>? hit) && hit != null) return hit;
        try
        {
            var list = (await api.For(a).LookupAsync(a, kind, id1, id2)).OrderBy(x => x.Name, StringComparer.OrdinalIgnoreCase).ToList();
            cache.Set(key, list, TimeSpan.FromHours(12));
            return list;
        }
        catch (Exception ex) when (ex is AppException or JsonException or InvalidOperationException)
        {
            log.LogWarning("Sports Events 365 lookup {Kind} failed: {Error}", kind, ex.Message);
            cache.Set(key, new List<S365Ref>(), TimeSpan.FromMinutes(2));
            return [];
        }
    }

    /// <summary>
    /// A lookup for the agent's screen, from the first account the agency can use (MP4's first, then Live accounts). All accounts are assumed
    /// to share Sports Events 365's ids (sandbox and production may not: check when a real sandbox and live account are both connected).
    /// </summary>
    public async Task<List<S365Ref>> LookupAsync(int viewerId, S365Lookup kind, string? id1, string? id2)
    {
        id1 = Id(id1); id2 = Id(id2);
        if (kind == S365Lookup.Cities && id1 == null) return [];
        foreach (var u in (await UsableAsync()).OrderByDescending(x => x.Mp4).ThenByDescending(x => x.C.Environment == "Live"))
            if ((await AccessAsync(u, viewerId)).Ok) return await CachedLookupAsync(u.Account, kind, id1, id2);
        return [];
    }

    // ---------------- Search (inside the Events search) ----------------
    public async Task<S365SearchResultDto> SearchAsync(int viewerId, S365SearchRequest r)
    {
        var notes = new List<string>();
        var all = await UsableAsync();
        var res = new List<SportsLiveEventDto>();
        if (all.Count == 0) return new S365SearchResultDto(res, notes, false);
        var conns = await market.ConnectionsAsBuyer(viewerId);
        var visible = new List<(Acc U, Connection? Accepted, bool Own)>();
        foreach (var u in all)
        {
            var (ok, accepted, own) = await AccessAsync(u, viewerId, conns);
            if (ok) visible.Add((u, accepted, own));
        }
        if (visible.Count == 0) return new S365SearchResultDto(res, notes, false);

        var from = (r.From ?? DateTime.UtcNow).Date; if (from < DateTime.UtcNow.Date) from = DateTime.UtcNow.Date;
        var to = (r.To ?? from.AddDays(365)).Date; if (to < from) throw new AppException("The end date is before the start date.");
        if (to > from.AddDays(730)) to = from.AddDays(730);
        var (sportId, tournamentId, teamId, countryId, cityId) = (Id(r.SportId), Id(r.TournamentId), Id(r.TeamId), Id(r.CountryId), Id(r.CityId));

        // Look-to-book: the same daily caps as other supplier APIs (agents without a handshake get the lower one).
        var s = await sapi.SettingsAsync();
        var cap = visible.All(v => v.Own || v.Accepted != null) ? s.HandshakeDailySearches : s.OpenDailySearches;
        var used = cache.GetOrCreate($"s365:looks:{viewerId}:{DateTime.UtcNow:yyyyMMdd}", e => { e.AbsoluteExpirationRelativeToNow = TimeSpan.FromHours(25); return new int[1]; })!;
        if (cap > 0 && Interlocked.Increment(ref used[0]) > cap)
        {
            notes.Add("You reached today's limit of live sports searches. Agencies' own events still show; live events come back tomorrow.");
            return new S365SearchResultDto(res, notes, true);
        }

        var results = await Task.WhenAll(visible.Select(async v =>
        {
            var f = new S365Filters(sportId, tournamentId, teamId, cityId, countryId, from, to, v.U.Inv.Currency);
            var key = $"s365:res:{v.U.C.Id}:{Generation(v.U.C.Id)}:{f.SportId}|{f.TournamentId}|{f.TeamId}|{f.CityId}|{f.CountryId}|{from:yyyyMMdd}|{to:yyyyMMdd}|{f.Currency}";
            if (s.CacheMinutes > 0 && cache.TryGetValue(key, out List<S365Event>? hit) && hit != null) return (v, hit, (string?)null);
            try
            {
                var list = (await api.For(v.U.Account).SearchEventsAsync(v.U.Account, f)).Where(e => e.Currency.Equals(f.Currency, StringComparison.OrdinalIgnoreCase) || e.MinPrice == null).ToList();
                if (s.CacheMinutes > 0) cache.Set(key, list, TimeSpan.FromMinutes(s.CacheMinutes));
                return (v, list, null);
            }
            catch (AppException ex) { return (v, new List<S365Event>(), ex.Message); }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                log.LogWarning(ex, "Sports Events 365 connection {Id} search failed", v.U.C.Id);
                return (v, new List<S365Event>(), "Sports Events 365's answer could not be read.");
            }
        }));
        foreach (var (v, _, error) in results) await RecordAsync(v.U.C.Id, error);
        await db.SaveChangesAsync();
        foreach (var (v, events, error) in results)
        {
            if (error != null && v.Own) notes.Add($"Your Sports Events 365 connection \"{v.U.C.Name}\": {error}");
            foreach (var e in events.Where(e => e.Start >= DateTime.UtcNow.AddHours(-12)))
                res.Add(Live(v.U, v.Accepted, v.Own, e, viewerId));
        }
        return new S365SearchResultDto(res.OrderBy(x => x.Start).ThenBy(x => x.From ?? decimal.MaxValue).ToList(), notes, true);
    }

    private SportsLiveEventDto Live(Acc u, Connection? accepted, bool own, S365Event e, int viewerId)
    {
        var tier = MarketService.TierFor(accepted, own);
        var instant = u.Mp4 || own || (accepted != null && u.C.Mode == SupplierApiMode.Instant);
        var how = own ? "Own" : u.Mp4 ? "Online" : instant ? "Online" : "Request";
        var label = own ? "Live · your own Sports Events 365 account" : u.Mp4 ? "Live · Sports Events 365" : instant ? $"Live · {u.C.Seller.AgencyName} · instant on credit" : $"Live · {u.C.Seller.AgencyName} · seller confirms";
        decimal? from = e.MinPrice is { } mp ? MarketService.UnitPrice(u.Inv, tier, accepted, u.Mp4 ? Math.Round(mp * (1 + u.MarginPercent / 100m), 2) : mp) : null;
        var token = EventPrefix + Sealer.Protect(JsonSerializer.Serialize(new S365EventSeal(u.C.Id, u.Inv.Id, u.Mp4, e, viewerId, DateTimeOffset.UtcNow.AddMinutes(60).ToUnixTimeSeconds())));
        return new SportsLiveEventDto(token, u.C.Id, u.Mp4, u.Mp4 ? BrokerName : u.C.Seller.AgencyName, u.C.SellerId, label, instant, how,
            own ? MarketService.AccessState.Own : accepted != null ? MarketService.AccessState.Connected : MarketService.AccessState.None, accepted?.CreditAvailable,
            e.Id, e.Name, e.Sport, e.Tournament, e.HomeTeam, e.AwayTeam, e.Venue, e.City, e.Country, e.Start, e.Image, from, u.Inv.Currency);
    }

    private S365EventSeal OpenEvent(string? token, int viewerId)
    {
        if (token == null || !token.StartsWith(EventPrefix)) throw new AppException("Unknown event. Please search again.");
        S365EventSeal? s;
        try { s = JsonSerializer.Deserialize<S365EventSeal>(Sealer.Unprotect(token[EventPrefix.Length..])); }
        catch { throw new AppException("This event has expired. Please search again."); }
        if (s == null) throw new AppException("Unknown event. Please search again.");
        if (s.BuyerId != viewerId) throw new AppException("This event was found by another agency. Please search again.", 403);
        if (DateTimeOffset.UtcNow.ToUnixTimeSeconds() > s.Expires) throw new AppException("This event has expired. Please search again.");
        return s;
    }

    private string Seal(S365Seal s) => OptionPrefix + Sealer.Protect(JsonSerializer.Serialize(s));

    public S365Seal? Open(string? optionId)
    {
        if (optionId == null || !optionId.StartsWith(OptionPrefix)) return null;
        try { return JsonSerializer.Deserialize<S365Seal>(Sealer.Unprotect(optionId[OptionPrefix.Length..])); }
        catch { throw new AppException("This ticket offer has expired. Please search again."); }
    }

    /// <summary>The quantities a buyer may choose: the broker's splits (or min..max), never more than are left.</summary>
    public static List<int> Quantities(S365TicketOption o)
    {
        var q = (o.Splits.Count > 0 ? o.Splits : Enumerable.Range(Math.Max(1, o.MinQty), Math.Max(0, Math.Min(o.MaxQty, 20) - Math.Max(1, o.MinQty) + 1)).ToList())
            .Where(n => n >= 1 && n <= o.Available && n <= 20).Distinct().Order().ToList();
        return q;
    }

    /// <summary>What the broker charges for qty tickets of this option: tickets + the delivery price (per order).</summary>
    public static decimal PartyNet(S365TicketOption o, int qty) => Math.Round(o.Price * qty + o.DeliveryPrice, 2);

    private static decimal Total(Acc u, Connection? accepted, bool own, decimal partyNet, int qty)
    {
        var unitNet = Math.Round(Margin(u, partyNet) / qty, 2);
        return Math.Round(MarketService.UnitPrice(u.Inv, MarketService.TierFor(accepted, own), accepted, unitNet) * qty, 2);
    }

    private async Task<(Acc U, Connection? Accepted, bool Own)> UseAsync(int connectionId, int viewerId)
    {
        var u = (await UsableAsync(connectionId)).FirstOrDefault() ?? throw new AppException("These live sports events are not available right now.");
        var (ok, accepted, own) = await AccessAsync(u, viewerId);
        if (!ok) throw new AppException("These live sports events are not open to your agency.", 403);
        return (u, accepted, own);
    }

    private static readonly string[] AddressWords = ["home", "hotel", "courier", "post", "address", "shipping to", "fedex", "dhl", "ups"];
    /// <summary>A delivery method that needs a home / hotel address (we don't collect one yet, so it is not offered).</summary>
    public static bool NeedsAddress(string? name) => name != null && AddressWords.Any(w => name.Contains(w, StringComparison.OrdinalIgnoreCase));

    /// <summary>
    /// The delivery sent with the order: the cheapest method that needs no home / hotel address (names from GET /shipping-types when the ticket
    /// gives only ids). Null = every method needs an address: the option is left out. An option with no delivery data at all is kept (no deliveryId).
    /// </summary>
    private static S365TicketOption? PickDelivery(S365TicketOption o, List<S365Ref> shipping)
    {
        var ds = (o.Deliveries ?? []).Select(d => d with { Name = d.Name ?? shipping.FirstOrDefault(s => s.Id == d.Id)?.Name }).ToList();
        if (ds.Count == 0) return o with { Delivery = string.IsNullOrWhiteSpace(o.Delivery) ? "Delivered by Sports Events 365" : o.Delivery };
        var ok = ds.Where(d => !NeedsAddress(d.Name)).OrderBy(d => d.Price).FirstOrDefault();
        if (ok == null) return null;
        return o with { Delivery = ok.Name ?? $"Delivery {ok.Id}", DeliveryId = ok.Id, DeliveryPrice = Math.Round(ok.Price, 2), Deliveries = [ok] };
    }

    private async Task<(List<S365TicketOption> List, int NeedAddress, string? Error)> FetchTicketsAsync(Acc u, string eventId, bool useCache)
    {
        var s = await sapi.SettingsAsync();
        var key = $"s365:tix:{u.C.Id}:{Generation(u.C.Id)}:{eventId}:{u.Inv.Currency}";
        if (useCache && s.CacheMinutes > 0 && cache.TryGetValue(key, out (List<S365TicketOption>, int) hit) && hit.Item1 != null) return (hit.Item1, hit.Item2, null);
        try
        {
            var raw = (await api.For(u.Account).GetTicketOptionsAsync(u.Account, eventId, u.Inv.Currency))
                .Where(o => o.Currency.Equals(u.Inv.Currency, StringComparison.OrdinalIgnoreCase) && o.Available > 0).ToList();
            var shipping = raw.Any(o => (o.Deliveries ?? []).Any(d => d.Name == null)) ? await CachedLookupAsync(u.Account, S365Lookup.Shipping, null, null) : [];
            var picked = raw.Select(o => PickDelivery(o, shipping)).ToList();
            var list = picked.OfType<S365TicketOption>().ToList();
            var needAddress = picked.Count(x => x == null);
            if (s.CacheMinutes > 0) cache.Set(key, (list, needAddress), TimeSpan.FromMinutes(Math.Min(s.CacheMinutes, 3)));
            return (list, needAddress, null);
        }
        catch (AppException ex) { return ([], 0, ex.Message); }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            log.LogWarning(ex, "Sports Events 365 connection {Id} tickets failed", u.C.Id);
            return ([], 0, "Sports Events 365's answer could not be read.");
        }
    }

    /// <summary>The ticket categories on sale for a live event, priced per ticket at the viewer's level (at the smallest quantity allowed, delivery included).</summary>
    public async Task<S365TicketsDto> TicketsAsync(int viewerId, S365TicketsRequest r)
    {
        var ev = OpenEvent(r.EventToken, viewerId);
        var (u, accepted, own) = await UseAsync(ev.ConnectionId, viewerId);
        var (options, needAddress, error) = await FetchTicketsAsync(u, ev.Event.Id, true);
        await RecordAsync(u.C.Id, error);
        await db.SaveChangesAsync();
        if (error != null) throw new AppException($"The tickets could not be loaded from Sports Events 365: {error}");
        var list = new List<SportsTicketOfferDto>();
        foreach (var o in options)
        {
            var qs = Quantities(o);
            if (qs.Count == 0) continue;
            var seal = new S365Seal(u.C.Id, u.Inv.Id, u.Mp4, ev.Event, o, 0, o.Price, Margin(u, o.Price), o.Currency, "", DateTimeOffset.UtcNow.AddMinutes(30).ToUnixTimeSeconds(), viewerId, false);
            list.Add(new SportsTicketOfferDto(Seal(seal), o.Category, o.Description, o.Block, Math.Round(Total(u, accepted, own, PartyNet(o, qs[0]), qs[0]) / qs[0], 2), u.Inv.Currency, o.Available, qs,
                o.Delivery, o.ExpectedDelivery, o.Restrictions, o.AttendeeFields, o.Hospitality, o.DeliveryPrice));
        }
        var msg = list.Count == 0 ? "No tickets on sale for this event right now." : null;
        if (needAddress > 0) msg = $"{(msg != null ? msg + " " : "")}{needAddress} more categor{(needAddress == 1 ? "y is" : "ies are")} sent only to a home or hotel address, which can't be booked here yet.";
        return new S365TicketsDto(Live(u, accepted, own, ev.Event, viewerId), list.OrderBy(x => x.PricePerTicket).ToList(), msg);
    }

    public async Task<S365QuoteDto> QuoteAsync(int viewerId, S365QuoteRequest r)
    {
        var seal = Open(r.OfferId) ?? throw new AppException("Unknown offer. Please search again.");
        if (seal.BuyerId != viewerId) throw new AppException("This offer was found by another agency. Please search again.", 403);
        if (seal.Final) throw new AppException("Please search again.");
        if (!Quantities(seal.Option).Contains(r.Quantity)) throw new AppException($"Choose {string.Join(", ", Quantities(seal.Option))} ticket(s): the seller sells this category only in these numbers.");
        var (u, accepted, own) = await UseAsync(seal.ConnectionId, viewerId);
        var total = Total(u, accepted, own, PartyNet(seal.Option, r.Quantity), r.Quantity);
        return new S365QuoteDto(total, Math.Round(total / r.Quantity, 2), u.Inv.Currency);
    }

    // ---------------- Booking ----------------
    /// <summary>MarketService.QuoteAsync: a final (booking-time) sealed offer = the price per ticket.</summary>
    public (decimal UnitNet, string Summary, DateTime Date)? Fare(string? optionId, Inventory stock, int quantity)
    {
        if (optionId == null || !optionId.StartsWith(OptionPrefix)) return null;
        var seal = Open(optionId)!;
        if (!seal.Final) throw new AppException("Book live sports tickets from Search → Events.");
        if (seal.InventoryId != stock.Id) throw new AppException("This offer belongs to another listing. Please search again.");
        if (DateTimeOffset.UtcNow.ToUnixTimeSeconds() > seal.Expires) throw new AppException("This ticket offer has expired. Please search again.");
        if (quantity != seal.Quantity) throw new AppException("The number of tickets changed. Please search again.");
        return (Math.Round(seal.SaleNet / seal.Quantity, 2), seal.Summary, seal.Event.Start.Date);
    }

    /// <summary>MarketService: may this buyer book on the hidden listing with this offer?</summary>
    public async Task<bool> CanBookAsync(string? optionId, Inventory inv, int buyerId)
    {
        if (inv.SupplierConnectionId == null || inv.Category != InventoryCategory.Event || Open(optionId) is not { Final: true } seal || seal.BuyerId != buyerId) return false;
        var u = (await UsableAsync(inv.SupplierConnectionId)).FirstOrDefault();
        return u != null && (await AccessAsync(u, buyerId)).Ok;
    }

    private static readonly System.Text.RegularExpressions.Regex EmailRx = new(@"^[^@\s]+@[^@\s]+\.[^@\s]+$");

    /// <summary>
    /// One ticket holder per ticket (their order sends attendeesDetails for every ticket): full name, nationality (a Sports Events 365 country id
    /// from their list), date of birth; passport no. / city of birth when this ticket asks for them.
    /// </summary>
    private async Task<List<S365Attendee>> AttendeesAsync(Acc u, S365TicketOption o, int qty, List<S365AttendeeDto>? given)
    {
        var need = o.AttendeeFields;
        var list = (given ?? []).Take(qty).ToList();
        if (list.Count < qty) throw new AppException($"Enter the details of each ticket holder ({qty} ticket(s)): Sports Events 365 needs them.");
        var countries = await CachedLookupAsync(u.Account, S365Lookup.Countries, null, null);
        var res = new List<S365Attendee>();
        for (var k = 0; k < qty; k++)
        {
            var a = list[k]; var n = k + 1;
            var name = Clip(a.Name, 120) ?? throw new AppException($"Ticket {n}: enter the ticket holder's full name.");
            var natId = Clip(a.NationalityId, 40) ?? throw new AppException($"Ticket {n}: choose the nationality.");
            var nat = countries.FirstOrDefault(c => c.Id == natId);
            if (nat == null && (countries.Count > 0 || !IdRx.IsMatch(natId))) throw new AppException($"Ticket {n}: choose the nationality from the list.");
            if (a.DateOfBirth == null || a.DateOfBirth.Value.Date >= DateTime.UtcNow.Date || a.DateOfBirth.Value.Year < 1900) throw new AppException($"Ticket {n}: enter the date of birth.");
            var passport = Clip(a.PassportNumber, 40); var cityOfBirth = Clip(a.CityOfBirth, 80);
            if (need.Contains("idNumber") && passport == null) throw new AppException($"Ticket {n}: enter the passport number.");
            if (need.Contains("cityOfBirth") && cityOfBirth == null) throw new AppException($"Ticket {n}: enter the city of birth.");
            res.Add(new S365Attendee(name, natId, nat?.Name, a.DateOfBirth.Value.Date, need.Contains("idNumber") ? passport : null, need.Contains("cityOfBirth") ? cityOfBirth : null));
        }
        return res;
    }

    public async Task<S365BookResultDto> BookAsync(int buyerId, S365BookRequest r)
    {
        var seal = Open(r.OfferId) ?? throw new AppException("Unknown offer. Please search again.");
        if (seal.Final) throw new AppException("Please search again.");
        if (seal.BuyerId != buyerId) throw new AppException("This offer was found by another agency. Please search again.", 403);
        if (DateTimeOffset.UtcNow.ToUnixTimeSeconds() > seal.Expires) throw new AppException("This offer has expired. Please search again.");
        if (seal.Event.Start < DateTime.UtcNow.AddHours(-12)) throw new AppException("This event has started.");
        var (u, accepted, _) = await UseAsync(seal.ConnectionId, buyerId);
        if (!Quantities(seal.Option).Contains(r.Quantity)) throw new AppException($"Choose {string.Join(", ", Quantities(seal.Option))} ticket(s): this category is sold only in these numbers.");

        var market0 = await db.Users.Where(x => x.Id == buyerId).Select(x => x.MarketCode).FirstAsync();
        var phone = Phones.RequiredOnBookings ? Phones.Require(r.CustomerPhone, market0) : Clip(r.CustomerPhone, 30);
        var lead = Clip(r.CustomerName, 120) ?? Clip(r.Attendees?.FirstOrDefault()?.Name, 120) ?? throw new AppException("Enter the customer's name.");
        var email = Clip(r.CustomerEmail, 200);
        if (email != null && !EmailRx.IsMatch(email)) throw new AppException("Enter a valid customer email.");
        var attendees = await AttendeesAsync(u, seal.Option, r.Quantity, r.Attendees);

        // Live re-check with Sports Events 365 just before booking (same category): still on sale, enough left, a small rise within the admin's tolerance.
        var s = await sapi.SettingsAsync();
        var (fresh, _, error) = await FetchTicketsAsync(u, seal.Event.Id, false);
        await RecordAsync(u.C.Id, error);
        await db.SaveChangesAsync();
        if (error != null) throw new AppException($"The price could not be checked with Sports Events 365: {error}");
        var opt = fresh.FirstOrDefault(o => o.Id == seal.Option.Id) ?? throw new AppException("This ticket category is no longer on sale. Please choose another one.");
        if (!Quantities(opt).Contains(r.Quantity)) throw new AppException($"Only {opt.Available} ticket(s) left in {opt.Category} ({string.Join(", ", Quantities(opt))} at a time). Please choose again.");
        var partyNet = PartyNet(opt, r.Quantity);
        if (partyNet > PartyNet(seal.Option, r.Quantity) * (1 + s.PriceRiseTolerancePercent / 100m) + 0.5m)
            throw new AppException($"The price went up from {seal.Currency} {seal.Option.Price:N2} to {opt.Currency} {opt.Price:N2} per ticket. Search again to book at the new price.");
        var e = seal.Event;
        var summary = $"{opt.Category} × {r.Quantity} · {e.Name}{(e.Tournament != null ? $" · {e.Tournament}" : "")} · {string.Join(", ", new[] { e.Venue, e.City, e.Country }.Where(x => !string.IsNullOrWhiteSpace(x)))}"
            + $" · {e.Start:dd MMM yyyy HH:mm} (venue time) · Delivery: {opt.Delivery}{(opt.DeliveryPrice > 0 ? $" ({opt.Currency} {opt.DeliveryPrice:N2})" : "")}{(opt.ExpectedDelivery is { } ed ? $", expected by {ed:dd MMM yyyy}" : "")}"
            + $" · Ticket holders: {string.Join(", ", attendees.Select(a => a.Name))}"
            + $" · Price set by {BrokerName} (official broker; may be above face value) · Live {BrokerName} ticket {opt.Id}{(u.Mp4 ? " (Marketplace4Travel account)" : "")}";
        var final = seal with { Final = true, Option = opt, Quantity = r.Quantity, PartyNet = partyNet, SaleNet = Margin(u, partyNet), Summary = summary[..Math.Min(summary.Length, 1900)],
            Expires = DateTimeOffset.UtcNow.AddMinutes(15).ToUnixTimeSeconds() };

        var travellers = attendees.Select(a => new TravellerDto(a.Name, a.DateOfBirth is { } dob ? Age(dob) : null, null, a.PassportNumber)).ToList();
        // MP4's account: always paid online first (MP4's gateway). An agency's own connection: on credit for its handshake buyers, else a request.
        var payDirect = u.Mp4 || !(r.PayOnCredit && accepted != null);
        var booking = await market.CreateBookingAsync(buyerId, new CreateBookingRequest(u.Inv.Id, r.Quantity, e.Start.Date, travellers, lead, phone, Clip(r.Notes, 1000), null, payDirect,
            new RateSelection(Seal(final)), null, email));
        var tracked = await db.Bookings.FirstAsync(b => b.Id == booking.Id);
        tracked.CostAmount = partyNet; // seller only: what the broker charges
        var body = new JsonObject
        {
            ["eventId"] = e.Id, ["ticketId"] = opt.Id, ["quantity"] = r.Quantity, ["pricePerTicket"] = opt.Price, ["currency"] = opt.Currency,
            ["deliveryId"] = opt.DeliveryId, ["deliveryPrice"] = opt.DeliveryPrice, ["notes"] = Clip(r.Notes, 300),
            ["lead"] = new JsonObject { ["name"] = lead, ["email"] = email, ["phone"] = phone },
            ["attendees"] = JsonSerializer.SerializeToNode(attendees),
        };
        db.Sports365Orders.Add(new Sports365Order
        {
            BookingId = booking.Id, ConnectionId = u.C.Id, Mp4Account = u.Mp4, RequestJson = body.ToJsonString(), PartyNet = partyNet, Currency = opt.Currency,
            EventId = e.Id[..Math.Min(e.Id.Length, 100)], EventName = e.Name[..Math.Min(e.Name.Length, 200)], EventDate = e.Start, TicketOptionId = opt.Id[..Math.Min(opt.Id.Length, 100)],
            TicketCategory = opt.Category[..Math.Min(opt.Category.Length, 150)], Quantity = r.Quantity, DeliveryMethod = Clip(opt.Delivery, 100), ExpectedDelivery = opt.ExpectedDelivery,
        });
        await db.SaveChangesAsync();

        string? orderId = null, sendError = null;
        if (tracked.Status == BookingStatus.Confirmed)
        {
            var sent = await SendAsync(booking.Id);
            sendError = sent.Error;
            orderId = (await db.Sports365Orders.AsNoTracking().FirstAsync(x => x.BookingId == booking.Id)).BrokerOrderId;
        }
        var seller = u.Mp4 ? BrokerName : u.C.Seller.AgencyName;
        var expect = opt.ExpectedDelivery is { } d0 ? $" Tickets expected by {d0:dd MMM yyyy}." : " Tickets to follow.";
        var msg = tracked.Status == BookingStatus.Confirmed
            ? orderId != null ? $"Confirmed: {BrokerName} order {orderId}.{expect}" : $"Confirmed with {seller}; it could not be ordered from {BrokerName} yet ({sendError}). {seller} has been told."
            : tracked.PayOnline ? $"Pay now to confirm. Once paid, the tickets are ordered from {BrokerName} at once."
            : tracked.OverCredit ? $"More than your credit with {seller}, so it was sent as a request. Once they accept, you pay it separately."
            : $"Request sent to {seller}. When they confirm, the tickets are ordered from {BrokerName} automatically.";
        return new S365BookResultDto(booking.Id, booking.Reference, tracked.Status.ToString(), tracked.TotalAmount, tracked.Currency, tracked.PayOnline, orderId, opt.ExpectedDelivery, msg);
    }

    private static int? Age(DateTime dob)
    {
        var today = DateTime.UtcNow.Date; var age = today.Year - dob.Year;
        if (dob.Date > today.AddYears(-age)) age--;
        return age is >= 0 and < 130 ? age : null;
    }
    // ---------------- Ordering from the broker ----------------
    private async Task<S365Account> AccountAsync(SupplierConnection c, bool mp4)
    {
        var type = (await sapi.SettingsAsync()).Types.FirstOrDefault(t => t.Code == TypeCode);
        var url = SupplierApiService.Url(type, c);
        var row = await RowAsync();
        var paths = row.Paths ?? new S365Paths();
        if (mp4)
        {
            var user = Unprotect(row.UsernameEncrypted); var pass = Unprotect(row.PasswordEncrypted); var key = Unprotect(row.ApiKeyEncrypted);
            var sim0 = api.IsSimulated(url, user != null && pass != null && key != null);
            if (url == null && !sim0) throw new Sports365Exception($"No {BrokerName} {c.Environment.ToLowerInvariant()} address is set.", false);
            if ((user == null || pass == null || key == null) && !sim0) throw new Sports365Exception($"MP4's {BrokerName} username / password / API key is not set.", false);
            return new S365Account(url, user ?? "simulated", pass ?? "simulated", key ?? "simulated", paths, sim0);
        }
        var (secret, apiKey) = SplitSecret(sapi.SecretOf(c));
        var sim = api.IsSimulated(url, c.Login.Length > 0 && secret != null && apiKey != null);
        if (url == null && !sim) throw new Sports365Exception($"No {BrokerName} {c.Environment.ToLowerInvariant()} address is set.", false);
        if ((secret == null || apiKey == null) && !sim) throw new Sports365Exception($"The {BrokerName} password or API key can't be read. Enter them again on Supplier APIs.", false);
        return new S365Account(url, c.Login, secret ?? "simulated", apiKey ?? "simulated", paths, sim);
    }

    /// <summary>
    /// The buyer on the order (their fullName / email / phone / country) = the reseller: for MP4's account MP4's contact details from the admin
    /// screen (missing parts: the buying agency's), for an agency's own account the selling agency's company details.
    /// </summary>
    private async Task<S365Reseller> ResellerAsync(Booking b, bool mp4)
    {
        var who = mp4 ? b.Buyer : b.Seller;
        var r = mp4 ? await RowAsync() : null;
        return new S365Reseller(r?.ResellerName ?? (mp4 ? "Marketplace4Travel" : who.AgencyName), r?.ResellerEmail ?? who.Email, r?.ResellerPhone ?? who.Phone ?? "",
            r?.ResellerCountry ?? (string.IsNullOrWhiteSpace(who.Country) ? "India" : who.Country));
    }

    /// <summary>
    /// Orders the tickets from the broker once: Instant = right after booking, Request = when the seller confirms, MP4 account = once paid online.
    /// Idempotent: an order with a broker order id is never sent again; one being sent is not sent twice. On success the order id becomes the
    /// booking's confirmation no. ("Confirmed, tickets to follow"); on failure the error is kept and the seller (MP4 admins for MP4's account) told.
    /// </summary>
    public async Task<S365SendResult> SendAsync(int bookingId)
    {
        var row = await db.Sports365Orders.FirstOrDefaultAsync(x => x.BookingId == bookingId);
        if (row == null || row.BrokerOrderId != null) return new S365SendResult(true, null, true);
        if (row.Status == "Sending" && row.UpdatedAt > DateTime.UtcNow.AddMinutes(-2)) return new S365SendResult(false, $"It is being sent to {BrokerName} right now. Try again in a minute.", false);
        var b = await db.Bookings.Include(x => x.Inventory).Include(x => x.Seller).Include(x => x.Buyer).FirstAsync(x => x.Id == bookingId);
        if (b.Status is BookingStatus.Cancelled or BookingStatus.Rejected) return new S365SendResult(false, "This booking is closed.", true);
        var c = await db.SupplierConnections.AsNoTracking().FirstAsync(x => x.Id == row.ConnectionId);
        row.Status = "Sending"; row.Attempts++; row.UpdatedAt = DateTime.UtcNow;
        await db.SaveChangesAsync();
        try
        {
            var a = await AccountAsync(c, row.Mp4Account);
            var body = JsonNode.Parse(row.RequestJson) as JsonObject ?? new JsonObject();
            var leadNode = body["lead"];
            var req = new S365OrderRequest(row.EventId, row.TicketOptionId, row.Quantity, body["pricePerTicket"]?.GetValue<decimal>() ?? Math.Round(row.PartyNet / Math.Max(1, row.Quantity), 2),
                row.Currency, body["deliveryId"]?.GetValue<string>(), body["deliveryPrice"]?.GetValue<decimal>() ?? 0, b.Reference, body["notes"]?.GetValue<string>(),
                await ResellerAsync(b, row.Mp4Account),
                new S365Lead(leadNode?["name"]?.GetValue<string>() ?? b.CustomerName ?? "", leadNode?["email"]?.GetValue<string?>(), leadNode?["phone"]?.GetValue<string?>()),
                body["attendees"]?.Deserialize<List<S365Attendee>>() ?? []);
            var res = await api.For(a).CreateOrderAsync(a, req);
            row.BrokerOrderId = res.OrderId; row.Status = "Ordered"; row.Error = null; row.SentAt = DateTime.UtcNow; row.UpdatedAt = DateTime.UtcNow;
            if (string.IsNullOrWhiteSpace(b.SupplierReference)) b.SupplierReference = res.OrderId;
            var line = $"{BrokerName} order {res.OrderId}: tickets to follow{(row.ExpectedDelivery is { } ed ? $" (expected by {ed:dd MMM yyyy}" + (row.DeliveryMethod != null ? $", {row.DeliveryMethod})" : ")") : "")}";
            b.TicketDetails = string.IsNullOrWhiteSpace(b.TicketDetails) ? line : b.TicketDetails.Contains(res.OrderId) ? b.TicketDetails : $"{b.TicketDetails}\n{line}";
            if (b.Status == BookingStatus.Confirmed)
            {
                // The broker accepted the order: that is the confirmation (the tickets themselves arrive later and are tracked on the order).
                b.FulfilledAt ??= DateTime.UtcNow;
                await notify.NotifyAsync(b.BuyerId, "booking.ticket", "Sports tickets ordered",
                    $"{b.Reference}: {row.EventName} · {row.Quantity} × {row.TicketCategory}. Confirmed with {BrokerName} (order {res.OrderId}); tickets to follow{(row.ExpectedDelivery is { } d ? $" by {d:dd MMM yyyy}" : "")}.", "/app/trips");
                await market.PropagateTicketAsync(b);
            }
            await db.SaveChangesAsync();
            log.LogInformation("Booking {Ref} ordered from Sports Events 365: {Order}", b.Reference, res.OrderId);
            return new S365SendResult(true, null, true);
        }
        catch (AppException ex)
        {
            var answered = ex is not Sports365Exception se || se.Answered;
            row.Status = "Failed"; row.Error = ex.Message[..Math.Min(ex.Message.Length, 480)]; row.UpdatedAt = DateTime.UtcNow;
            if (row.Mp4Account)
                await notify.NotifyAdminsAsync("sports365.failed", "Sports tickets not ordered",
                    $"{b.Reference} ({b.Buyer.AgencyName}, {b.Currency} {b.TotalAmount:N0}) could not be ordered from {BrokerName} on MP4's account: {row.Error}", "/admin/supplier-apis?tab=sports365");
            else if (b.Status == BookingStatus.Confirmed)
                await notify.NotifyAsync(b.SellerId, "sports365.failed", $"Not ordered from {BrokerName} yet",
                    $"{b.Reference} ({b.Buyer.AgencyName}) is confirmed but {BrokerName} did not take the order: {row.Error} Open the sale and press \"Order again\", or cancel it.", "/app/sales", whatsapp: true);
            await db.SaveChangesAsync();
            return new S365SendResult(false, row.Error, answered);
        }
    }

    /// <summary>Before a seller confirms a request: order from the broker first; when it refuses, the booking stays pending (the seller sees why).</summary>
    public async Task BeforeConfirmAsync(int bookingId)
    {
        var row = await db.Sports365Orders.AsNoTracking().FirstOrDefaultAsync(x => x.BookingId == bookingId);
        if (row == null || row.BrokerOrderId != null) return;
        var res = await SendAsync(bookingId);
        if (!res.Ok) throw new AppException($"{BrokerName} did not accept this order: {res.Error} Check it with the buyer and try again, or reject the request.");
    }

    /// <summary>
    /// MP4's account, paid online: ordered at once. When the broker refuses, the booking is cancelled and the money is a refund due (no automatic
    /// gateway refund exists: MP4 Finance refunds it and marks it refunded). No clear answer = stays for an admin to check and order again or cancel.
    /// </summary>
    public async Task AfterPaidAsync(int bookingId)
    {
        var row = await db.Sports365Orders.FirstOrDefaultAsync(x => x.BookingId == bookingId);
        if (row == null || row.BrokerOrderId != null) return;
        var res = await SendAsync(bookingId);
        if (res.Ok || !row.Mp4Account || !res.Answered) return;
        await CancelForRefundAsync(bookingId, $"{BrokerName} could not take the order: {res.Error}");
    }

    private async Task CancelForRefundAsync(int bookingId, string reason)
    {
        var row = await db.Sports365Orders.FirstAsync(x => x.BookingId == bookingId);
        var b = await db.Bookings.Include(x => x.Inventory).Include(x => x.Buyer).Include(x => x.Seller).FirstAsync(x => x.Id == bookingId);
        var paid = b.PaymentStatus == BookingPaymentStatus.Paid || b.PaidAmount > 0;
        if (b.Status is not (BookingStatus.Cancelled or BookingStatus.Rejected))
        {
            b.Status = BookingStatus.Cancelled; b.CancelledAt = DateTime.UtcNow; b.CancelReason = reason[..Math.Min(reason.Length, 480)];
            await market.ReleaseAsync(b, $"Booking {b.Reference}: sports tickets not ordered");
        }
        row.Status = paid ? "RefundDue" : "Cancelled"; row.UpdatedAt = DateTime.UtcNow;
        if (paid)
        {
            await notify.NotifyAsync(b.BuyerId, "booking.refund", "Sports tickets not ordered: refund due",
                $"{b.Reference}: {BrokerName} could not supply {row.EventName}, so it was cancelled. Marketplace4Travel will refund {b.Currency} {b.PaidAmount:N2} to you.", "/app/cancellations");
            await notify.NotifyAdminsAsync("refund.due", "Refund due: sports tickets not ordered",
                $"{b.Reference}: {b.Buyer.AgencyName} paid {b.Currency} {b.PaidAmount:N2} online but {BrokerName} could not supply it ({reason}). Refund the buyer, then mark it refunded.", "/admin/supplier-apis?tab=sports365");
        }
        else
            await notify.NotifyAsync(b.BuyerId, "booking.cancelled", "Sports tickets not ordered", $"{b.Reference}: {reason}", "/app/cancellations");
        await db.SaveChangesAsync();
    }

    // ---------------- Ticket delivery: polling ----------------
    /// <summary>The background job's step: poll each undelivered order when due; after the event + 3 days stop and flag "tickets not received".</summary>
    public async Task<int> PollDueAsync()
    {
        var minutes = (await RowAsync()).PollMinutes;
        var now = DateTime.UtcNow;
        var rows = await db.Sports365Orders.AsNoTracking().Where(x => x.Status == "Ordered" && x.BrokerOrderId != null && x.DeliveredAt == null)
            .OrderBy(x => x.LastPolledAt).Take(50).ToListAsync();
        var n = 0;
        foreach (var r in rows)
        {
            if (now > r.EventDate.AddDays(3)) { await NotReceivedAsync(r.BookingId); continue; }
            if (r.LastPolledAt != null && r.LastPolledAt > now.AddMinutes(-minutes)) continue;
            try { await PollAsync(r.BookingId); n++; }
            catch (Exception ex) when (ex is not OperationCanceledException) { log.LogWarning(ex, "Sports Events 365 poll of booking {Id} failed", r.BookingId); }
        }
        return n;
    }

    /// <summary>Asks the broker for the order's state; stores the tickets privately when they are ready and tells both agencies.</summary>
    public async Task<string> PollAsync(int bookingId)
    {
        var row = await db.Sports365Orders.FirstOrDefaultAsync(x => x.BookingId == bookingId) ?? throw new AppException("Not found", 404);
        if (row.BrokerOrderId == null) return $"Not ordered from {BrokerName} yet.";
        if (row.DeliveredAt != null) return "The tickets are already here.";
        var b = await db.Bookings.Include(x => x.Buyer).Include(x => x.Seller).FirstAsync(x => x.Id == bookingId);
        var c = await db.SupplierConnections.AsNoTracking().FirstAsync(x => x.Id == row.ConnectionId);
        row.LastPolledAt = DateTime.UtcNow; row.UpdatedAt = DateTime.UtcNow;
        S365OrderState st;
        try
        {
            var a = await AccountAsync(c, row.Mp4Account);
            st = await api.For(a).OrderStatusAsync(a, row.BrokerOrderId);
        }
        catch (AppException ex)
        {
            row.Error = ex.Message[..Math.Min(ex.Message.Length, 480)];
            await db.SaveChangesAsync();
            return $"Could not check the order: {ex.Message}";
        }
        row.Error = null;
        if (st.Cancelled)
        {
            row.Status = "BrokerCancelled";
            await db.SaveChangesAsync();
            if (row.Mp4Account) await CancelForRefundAsync(bookingId, $"{BrokerName} cancelled the order ({st.Status}{(st.Message != null ? $": {st.Message}" : "")})");
            else
            {
                await notify.NotifyAsync(b.SellerId, "sports365.cancelled", $"{BrokerName} cancelled an order",
                    $"{b.Reference} ({row.EventName}): {BrokerName} cancelled order {row.BrokerOrderId} ({st.Status}). Tell {b.Buyer.AgencyName} and cancel / refund the booking.", "/app/sales", whatsapp: true);
                await db.SaveChangesAsync();
            }
            return $"{BrokerName} cancelled the order ({st.Status}).";
        }
        if (!st.Delivered || st.Files.Count == 0) { await db.SaveChangesAsync(); return $"Not delivered yet ({st.Status})."; }

        var dir = Path.Combine(Dir, bookingId.ToString(CultureInfo.InvariantCulture));
        Directory.CreateDirectory(dir);
        var names = new List<string>();
        foreach (var (f, k) in st.Files.Take(20).Select((f, k) => (f, k)))
        {
            var ext = Path.GetExtension(f.Name).ToLowerInvariant() is { Length: > 1 and <= 5 } x && x.All(ch => ch == '.' || char.IsLetterOrDigit(ch)) ? x : ".pdf";
            var name = $"ticket-{k + 1}{ext}";
            await File.WriteAllBytesAsync(Path.Combine(dir, name), f.Bytes);
            names.Add(name);
        }
        row.TicketFiles = Json.Serialize(names); row.DeliveredAt = DateTime.UtcNow; row.Status = "Delivered";
        var line = $"{BrokerName} tickets ready ({names.Count} file(s)) on {DateTime.UtcNow:dd MMM yyyy}";
        b.TicketDetails = string.IsNullOrWhiteSpace(b.TicketDetails) ? line : $"{b.TicketDetails}\n{line}";
        b.FulfilledAt ??= DateTime.UtcNow;
        await notify.NotifyAsync(b.BuyerId, "booking.ticket", "Your tickets are ready",
            $"Your tickets for {row.EventName} are ready ({b.Reference}). Download them from the booking.", $"/app/trips?booking={b.Id}", whatsapp: true);
        if (!row.Mp4Account)
            await notify.NotifyAsync(b.SellerId, "booking.ticket", "Tickets delivered",
                $"{BrokerName} delivered the tickets for {row.EventName} ({b.Reference}, {b.Buyer.AgencyName}). The buyer can download them from the booking.", $"/app/sales?booking={b.Id}");
        await db.SaveChangesAsync();
        return $"Tickets ready: {names.Count} file(s).";
    }

    private async Task NotReceivedAsync(int bookingId)
    {
        var row = await db.Sports365Orders.FirstAsync(x => x.BookingId == bookingId);
        if (row.Status != "Ordered") return;
        var b = await db.Bookings.Include(x => x.Buyer).FirstAsync(x => x.Id == bookingId);
        row.Status = "NotReceived"; row.UpdatedAt = DateTime.UtcNow;
        var text = $"{b.Reference}: the tickets for {row.EventName} ({row.EventDate:dd MMM yyyy}) never arrived from {BrokerName} (order {row.BrokerOrderId}). Check with {BrokerName}.";
        if (row.Mp4Account) await notify.NotifyAdminsAsync("sports365.late", "Sports tickets not received", text, "/admin/supplier-apis?tab=sports365");
        else await notify.NotifyAsync(b.SellerId, "sports365.late", "Sports tickets not received", text, "/app/sales", whatsapp: true);
        await db.SaveChangesAsync();
    }

    /// <summary>When an order counts as late: a day after the expected delivery, else 2 days before the event.</summary>
    public static DateTime LateAt(Sports365Order x) => x.ExpectedDelivery?.Date.AddDays(1) ?? x.EventDate.Date.AddDays(-2);

    private async Task<bool> SimulatedAsync(SupplierConnection c, bool mp4)
    {
        try { return (await AccountAsync(c, mp4)).Simulated; } catch (AppException) { return false; }
    }

    // ---------------- Booking page: status, resend, ticket files ----------------
    private async Task<(Sports365Order Row, Booking B)> ForUserAsync(int bookingId, int userId, bool admin)
    {
        var row = await db.Sports365Orders.FirstOrDefaultAsync(x => x.BookingId == bookingId) ?? throw new AppException("Not found", 404);
        var b = await db.Bookings.FirstOrDefaultAsync(x => x.Id == bookingId && (admin || x.BuyerId == userId || x.SellerId == userId)) ?? throw new AppException("Not found", 404);
        return (row, b);
    }

    private static List<string> Files(Sports365Order r) => Json.Deserialize<List<string>>(r.TicketFiles) ?? [];

    public async Task<S365StatusDto> StatusAsync(int bookingId, int userId, bool admin)
    {
        var (row, b) = await ForUserAsync(bookingId, userId, admin);
        var seller = admin || b.SellerId == userId;
        return new S365StatusDto(row.Mp4Account, row.Status, row.BrokerOrderId, seller ? row.Error : row.Error == null || row.Status == "Ordered" ? null : $"Not ordered from {BrokerName} yet.",
            row.Attempts, row.SentAt, seller && !row.Mp4Account && row.BrokerOrderId == null && b.Status == BookingStatus.Confirmed,
            row.EventName, row.EventDate, row.TicketCategory, row.Quantity, row.DeliveryMethod, row.ExpectedDelivery, row.DeliveredAt,
            b.Status is BookingStatus.Cancelled or BookingStatus.Rejected ? [] : Files(row), row.LastPolledAt, row.RefundedAt, row.RefundReference);
    }

    /// <summary>Seller: order a confirmed booking on their own account again (MP4's account: admin only).</summary>
    public async Task<S365StatusDto> ResendAsync(int bookingId, int userId, bool admin)
    {
        var (row, b) = await ForUserAsync(bookingId, userId, admin);
        if (!admin && (b.SellerId != userId || row.Mp4Account)) throw new AppException("Only the seller can order it again.", 403);
        if (row.BrokerOrderId != null) throw new AppException($"Already ordered from {BrokerName} ({row.BrokerOrderId}).");
        if (b.Status != BookingStatus.Confirmed) throw new AppException(b.Status == BookingStatus.Pending ? $"Confirm the request: it is ordered from {BrokerName} when you confirm." : "This booking is closed.");
        var res = await SendAsync(bookingId);
        if (!res.Ok) throw new AppException($"{BrokerName} did not accept it: {res.Error}");
        return await StatusAsync(bookingId, userId, admin);
    }

    /// <summary>A delivered ticket file: the buyer, the seller and MP4 admins.</summary>
    public async Task<(byte[] Bytes, string Name, string Type)> TicketFileAsync(int bookingId, int n, int userId, bool admin)
    {
        var (row, b) = await ForUserAsync(bookingId, userId, admin);
        if (b.Status is BookingStatus.Cancelled or BookingStatus.Rejected) throw new AppException("This booking is cancelled.");
        var files = Files(row);
        if (n < 1 || n > files.Count) throw new AppException("The tickets have not arrived yet.", 404);
        var full = Path.GetFullPath(Path.Combine(Dir, bookingId.ToString(CultureInfo.InvariantCulture), files[n - 1]));
        if (!full.StartsWith(Path.GetFullPath(Dir), StringComparison.Ordinal) || !File.Exists(full)) throw new AppException("The ticket file is not on this server yet. Try again in a minute.", 404);
        var ext = Path.GetExtension(full).ToLowerInvariant();
        var type = ext switch { ".pdf" => "application/pdf", ".png" => "image/png", ".jpg" or ".jpeg" => "image/jpeg", ".pkpass" => "application/vnd.apple.pkpass", _ => "application/octet-stream" };
        return (await File.ReadAllBytesAsync(full), $"{b.Reference}-{files[n - 1]}", type);
    }

    // ---------------- Admin ----------------
    public async Task<List<S365AdminOrderDto>> AdminOrdersAsync()
    {
        var rows = await db.Sports365Orders.AsNoTracking().OrderByDescending(x => x.Id).Take(300).ToListAsync();
        var ids = rows.Select(x => x.BookingId).ToList();
        var bs = await db.Bookings.AsNoTracking().Include(b => b.Buyer).Include(b => b.Seller).Where(b => ids.Contains(b.Id)).ToDictionaryAsync(b => b.Id);
        var connIds = rows.Select(r => r.ConnectionId).Distinct().ToList();
        var conns = await db.SupplierConnections.AsNoTracking().Where(c => connIds.Contains(c.Id)).ToDictionaryAsync(c => c.Id);
        var simBy = new Dictionary<(int, bool), bool>();
        foreach (var k in rows.Select(r => (r.ConnectionId, r.Mp4Account)).Distinct())
            simBy[k] = conns.TryGetValue(k.ConnectionId, out var cc) && await SimulatedAsync(cc, k.Mp4Account);
        return rows.Where(x => bs.ContainsKey(x.BookingId)).Select(x =>
        {
            var b = bs[x.BookingId];
            var sim = simBy[(x.ConnectionId, x.Mp4Account)];
            return new S365AdminOrderDto(x.Id, b.Id, b.Reference, b.Status.ToString(), x.Mp4Account, x.Status, x.BrokerOrderId, x.Error, x.Attempts, b.Buyer.AgencyName, b.Seller.AgencyName,
                b.TotalAmount, b.Currency, x.PartyNet, x.Currency, x.EventName, x.EventDate, x.TicketCategory, x.Quantity, x.DeliveryMethod, x.ExpectedDelivery, x.DeliveredAt,
                x.CreatedAt, x.SentAt, x.LastPolledAt, x.RefundedAt, x.RefundReference, b.PaidVia == PaymentMode.Online && b.PaidAmount > 0, sim);
        }).ToList();
    }

    public async Task AdminCancelAsync(int bookingId, S365RefundRequest r)
    {
        var row = await db.Sports365Orders.FirstOrDefaultAsync(x => x.BookingId == bookingId) ?? throw new AppException("Not found", 404);
        if (!row.Mp4Account) throw new AppException($"Orders on an agency's own {BrokerName} account are the agency's to cancel.", 403);
        if (row.BrokerOrderId != null && row.Status is "Ordered" or "Delivered") throw new AppException($"It is ordered from {BrokerName} ({row.BrokerOrderId}): cancel it with {BrokerName} first.");
        if (string.IsNullOrWhiteSpace(r.Note)) throw new AppException("Give a reason: the agency sees it.");
        await CancelForRefundAsync(bookingId, r.Note.Trim());
    }

    public async Task AdminRefundedAsync(int bookingId, S365RefundRequest r)
    {
        var row = await db.Sports365Orders.FirstOrDefaultAsync(x => x.BookingId == bookingId) ?? throw new AppException("Not found", 404);
        if (row.Status != "RefundDue") throw new AppException("No refund is due on this booking.");
        var reference = Clip(r.Reference, 100) ?? throw new AppException("Enter the refund reference (gateway refund ID or bank UTR).");
        var b = await db.Bookings.FirstAsync(x => x.Id == bookingId);
        row.Status = "Refunded"; row.RefundedAt = DateTime.UtcNow; row.RefundReference = reference; row.UpdatedAt = DateTime.UtcNow;
        b.RefundedAt = DateTime.UtcNow; b.RefundReference = reference;
        await notify.NotifyAsync(b.BuyerId, "booking.refund", "Refund sent", $"{b.Reference}: Marketplace4Travel refunded {b.Currency} {b.PaidAmount:N2} (ref {reference}).", "/app/cancellations");
        await db.SaveChangesAsync();
    }

    /// <summary>Test servers only: the simulated broker delivers this order's tickets now, then the order is checked at once.</summary>
    public async Task<string> SimulateDeliveryAsync(int bookingId)
    {
        var row = await db.Sports365Orders.AsNoTracking().FirstOrDefaultAsync(x => x.BookingId == bookingId) ?? throw new AppException("Not found", 404);
        if (row.BrokerOrderId == null) throw new AppException($"Not ordered from {BrokerName} yet.");
        var c = await db.SupplierConnections.AsNoTracking().FirstAsync(x => x.Id == row.ConnectionId);
        if (!await SimulatedAsync(c, row.Mp4Account)) throw new AppException($"Only the simulated {BrokerName} can deliver on request.", 403);
        Sports365Simulated.Deliver(row.BrokerOrderId);
        return await PollAsync(bookingId);
    }
}

/// <summary>Checks undelivered Sports Events 365 orders (every minute; each order every N minutes, admin setting). Once-only job in cluster mode.</summary>
public class Sports365Job(IServiceScopeFactory scopes, ILogger<Sports365Job> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stop)
    {
        try { await Task.Delay(TimeSpan.FromSeconds(40), stop); } catch (OperationCanceledException) { return; }
        while (!stop.IsCancellationRequested)
        {
            try { using var scope = scopes.CreateScope(); await scope.ServiceProvider.GetRequiredService<Sports365Service>().PollDueAsync(); }
            catch (Exception e) when (e is not OperationCanceledException) { log.LogWarning(e, "Sports Events 365 polling failed"); }
            try { await Task.Delay(TimeSpan.FromMinutes(1), stop); } catch (OperationCanceledException) { return; }
        }
    }
}

[ApiController]
[Authorize]
[Route("api/sports365")]
public class Sports365Controller(Sports365Service svc) : ControllerBase
{
    private bool Admin => User.IsInRole(nameof(UserRole.Admin));

    [HttpPost("search")]
    public async Task<S365SearchResultDto> Search(S365SearchRequest r, [FromServices] LookToBook l2b)
    {
        Response.LookWarning(await l2b.AgentAsync(User.UserId(), User.IsSwitched()));
        return await svc.SearchAsync(User.UserId(), r);
    }

    [HttpPost("search/tickets")] public Task<S365TicketsDto> Tickets(S365TicketsRequest r) => svc.TicketsAsync(User.UserId(), r);

    /// <summary>Drop-downs of the Events search: sports | tournaments?sportId= | teams?tournamentId=&amp;sportId= | countries | cities?countryId= (cached 12 h).</summary>
    [HttpGet("lookup/{kind}")]
    public Task<List<S365Ref>> Lookup(string kind, string? sportId, string? tournamentId, string? countryId) => kind.ToLowerInvariant() switch
    {
        "sports" => svc.LookupAsync(User.UserId(), S365Lookup.Sports, null, null),
        "tournaments" => svc.LookupAsync(User.UserId(), S365Lookup.Tournaments, sportId, null),
        "teams" => svc.LookupAsync(User.UserId(), S365Lookup.Teams, tournamentId, sportId),
        "countries" => svc.LookupAsync(User.UserId(), S365Lookup.Countries, null, null),
        "cities" => svc.LookupAsync(User.UserId(), S365Lookup.Cities, countryId, null),
        _ => throw new AppException("Not found", 404),
    };
    [HttpPost("quote")] public Task<S365QuoteDto> Quote(S365QuoteRequest r) => svc.QuoteAsync(User.UserId(), r);
    [HttpPost("book")] public Task<S365BookResultDto> Book(S365BookRequest r) => svc.BookAsync(User.UserId(), r);
    [HttpGet("bookings/{id:int}")] public Task<S365StatusDto> Status(int id) => svc.StatusAsync(id, User.UserId(), Admin);
    [HttpPost("bookings/{id:int}/send")] public Task<S365StatusDto> Send(int id) => svc.ResendAsync(id, User.UserId(), false);

    [HttpGet("bookings/{id:int}/tickets/{n:int}")]
    public async Task<IActionResult> Ticket(int id, int n)
    {
        var (bytes, name, type) = await svc.TicketFileAsync(id, n, User.UserId(), Admin);
        return File(bytes, type, name);
    }
}

[ApiController]
[Route("api/admin/sports365")]
[Authorize(Roles = nameof(UserRole.Admin))]
public class AdminSports365Controller(Sports365Service svc, AppDbContext db) : ControllerBase
{
    [HttpGet("mp4")] public Task<S365Mp4Dto> Mp4() => svc.Mp4Async();

    /// <summary>MP4's Sports Events 365 account: Super admin only (it spends MP4's money with the broker).</summary>
    [HttpPut("mp4")]
    public async Task<S365Mp4Dto> SaveMp4(S365Mp4Request r) { await SuperAdminOnly.CheckAsync(db, User); return await svc.SaveMp4Async(r); }

    [HttpPost("mp4/test")]
    public async Task<SupplierTestDto> Test() { await SuperAdminOnly.CheckAsync(db, User); return await svc.TestMp4Async(); }

    [HttpGet("bookings")] public Task<List<S365AdminOrderDto>> Bookings() => svc.AdminOrdersAsync();
    [HttpPost("bookings/{id:int}/send")] public Task<S365StatusDto> Send(int id) => svc.ResendAsync(id, User.UserId(), true);
    [HttpPost("bookings/{id:int}/poll")]
    public async Task<IActionResult> Poll(int id) => Ok(new { message = await svc.PollAsync(id) });
    [HttpPost("bookings/{id:int}/simulate-delivery")]
    public async Task<IActionResult> Simulate(int id) => Ok(new { message = await svc.SimulateDeliveryAsync(id) });
    [HttpPost("bookings/{id:int}/cancel")]
    public async Task<IActionResult> Cancel(int id, S365RefundRequest r) { await svc.AdminCancelAsync(id, r); return Ok(new { message = "Cancelled. The refund is now due." }); }
    [HttpPost("bookings/{id:int}/refunded")]
    public async Task<IActionResult> Refunded(int id, S365RefundRequest r) { await svc.AdminRefundedAsync(id, r); return Ok(new { message = "Marked refunded." }); }
}
