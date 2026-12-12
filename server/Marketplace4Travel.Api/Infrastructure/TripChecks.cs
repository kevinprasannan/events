using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;

namespace Marketplace4Travel.Api.Infrastructure;

// Before-travel checklist (owner, 3 Dec 2026: "Mostly these are offline booking inventory..before travel day we need some confirmation check
// list..or webcheck alert..mostly hotel confirm no generated before 2 or 3 days..flights group upload d-3..holiday voucher copy..some level duty
// care"; chose admin default per product + the seller per listing, the seller ticks its items and the buying agency sees them and has its own,
// alerts to the seller + the buying agency + to-do + Staff SLA, MP4 admin watches only, traveller messages (web check-in, voucher) at the
// buyer's choice). Each item is due N days before travel (D-N) at an hour on the responsible agency's clock. Seller items live on the top
// booking of a resale chain (the supplier's), the buyer's items on the end buyer's booking. Some items tick themselves (PNR / confirmation no.
// or ticket on the booking); the traveller items are sent and ticked by the job when the buying agency switched traveller messages on.

/// <summary>A done item. One row per booking + item; removing the tick deletes it.</summary>
public class TripCheck
{
    public int Id { get; set; }
    public int BookingId { get; set; }
    public string ItemKey { get; set; } = "";
    public string Label { get; set; } = "";
    /// <summary>seller / buyer.</summary>
    public string Side { get; set; } = "seller";
    public DateTime DoneAt { get; set; } = DateTime.UtcNow;
    public int ByUserId { get; set; }
    public int? ByStaffId { get; set; }
    public string? ByName { get; set; }
    /// <summary>What was entered (hotel confirmation no., driver and vehicle …).</summary>
    public string? Value { get; set; }
    public string? Note { get; set; }
    /// <summary>Ticked by the job (traveller message sent).</summary>
    public bool Automatic { get; set; }
}

/// <summary>One checklist item. Side seller / buyer; Days = D-N; Value = asks for a text (confirmation no.); Auto = ticks itself from the booking
/// ("pnr": a PNR / confirmation no. or ticket details on it, "ticket": the ticket / voucher issued); Traveller = the job sends it to the traveller
/// ("webcheckin", "voucher") when the buying agency switched traveller messages on.</summary>
public record TripCheckItem(string Key, string Label, string Side = "seller", int Days = 2, bool Value = false, string? Auto = null, string? Traveller = null, string? Hint = null);

/// <summary>Admin settings (SiteSettings "tripchecks.settings"). Defaults: per product (key = category name); missing = built in, empty list = no checklist.</summary>
public record TripCheckSettings(bool Enabled = true, Dictionary<string, List<TripCheckItem>>? Defaults = null, bool SellerMaySet = true, int DueHour = 18,
    int RemindHours = 24, bool TellBuyer = true, int ShowDays = 14);

/// <summary>The buying agency's choice (SiteSettings "tripchecks.agency.{id}"): traveller messages, web check-in hours before departure.</summary>
public record TripAgencySettings(bool Traveller = false, int WebCheckinHours = 48, bool Email = true, bool WhatsApp = true);

public record TripCheckRowDto(string Key, string Label, string Side, int Days, bool NeedsValue, string? Hint, string? Traveller, DateTime Due, string State,
    DateTime? DoneAt, string? Value, string? By, string? Note, bool Auto, bool CanTick, bool Mine);
public record TripChecklistDto(int BookingId, string Reference, DateTime? TravelDate, bool Active, int Done, int Total, int Late, List<TripCheckRowDto> Items, string? Message, bool TravellerOn);
public record TripReadyDto(int BookingId, string Reference, string Title, string Category, DateTime? TravelDate, string Side, string Other, string? Customer,
    int Done, int Total, int Late, int MyOpen, DateTime? NextDue, string? NextLabel, string Link, string? Seller = null, string? Buyer = null);
public record TripReadyListDto(bool Enabled, List<TripReadyDto> Rows, int Late, int NotReady, int Ready, TripAgencySettings Settings, bool CanEdit, string Zone);
public record TripCheckTickRequest(string Key, bool Done = true, string? Value = null, string? Note = null);
public record TripDefaultsDto(bool Enabled, bool SellerMaySet, List<TripCheckItem> Seller, List<TripCheckItem> Buyer, int DueHour);
public record TripAdminDto(TripCheckSettings Settings, Dictionary<string, List<TripCheckItem>> Effective, List<TripReadyDto> Rows, int Late, int NotReady, int Ready);

public class TripCheckService(AppDbContext db, IMemoryCache cache, NotificationService notify, WhatsAppService wa, MessageQueue queue, IConfiguration config)
{
    public const string SettingsKey = "tripchecks.settings";
    public const string AttrKey = "tripChecks";
    public static string AgencyKey(int id) => $"tripchecks.agency.{id}";
    public static string SentKey(int bookingId) => $"tripchk.sent.{bookingId}";

    // ---------------- Built-in lists (admin can change them) ----------------
    private static TripCheckItem S(string k, string l, int d, bool v = false, string? auto = null, string? hint = null) => new(k, l, "seller", d, v, auto, null, hint);
    private static TripCheckItem B(string k, string l, int d, string? trav = null, string? hint = null) => new(k, l, "buyer", d, false, null, trav, hint);

    public static List<TripCheckItem> BuiltIn(InventoryCategory c) => c switch
    {
        InventoryCategory.Airline =>
        [
            S("names", "Passenger names sent to the airline (group name list)", 3, hint: "Upload / send the name list for group seats"),
            S("pnr", "PNR / ticket number given", 2, true, "pnr"),
            B("webcheckin", "Web check-in reminder to the traveller", 2, "webcheckin", "Web check-in usually opens 48 h (domestic) or 24 h before departure"),
            B("ticketcopy", "Ticket copy sent to the traveller", 1, "voucher"),
        ],
        InventoryCategory.Hotel =>
        [
            S("confno", "Hotel confirmation number", 3, true, "pnr"),
            S("rooming", "Rooming list / guest names sent to the hotel", 3),
            S("requests", "Special requests confirmed (check-in time, bed type …)", 2),
            B("voucher", "Hotel voucher sent to the guest", 1, "voucher"),
        ],
        InventoryCategory.Holidays =>
        [
            S("hotels", "Hotel confirmations for every stay", 5, true, hint: "Hotel name: confirmation no. for each stay"),
            S("services", "Transfers and sightseeing confirmed", 3),
            S("voucher", "Holiday voucher copy (with confirmation nos.)", 2, auto: "ticket"),
            S("driver", "Driver / guide name and contact", 1, true),
            B("tvoucher", "Final itinerary and voucher sent to the traveller", 1, "voucher"),
            B("call", "Welcome call to the traveller", 1),
        ],
        InventoryCategory.Mice =>
        [
            S("venue", "Venue, rooms and rooming list confirmed", 7, true),
            S("setup", "Hall set-up and AV confirmed", 3),
            S("transport", "Transfers / coaches confirmed", 2),
            B("programme", "Final programme sent to the delegates", 2, "voucher"),
        ],
        InventoryCategory.Bus =>
        [
            S("seats", "Seat numbers and bus number", 1, true, "pnr"),
            B("ticket", "Ticket sent to the traveller", 1, "voucher"),
        ],
        InventoryCategory.Car =>
        [
            S("driver", "Driver name, mobile and vehicle number", 1, true),
            B("pickup", "Pickup details sent to the traveller", 1, "voucher"),
        ],
        InventoryCategory.Activity or InventoryCategory.Sightseeing =>
        [
            S("tickets", "Tickets / booking confirmation", 2, auto: "ticket"),
            S("pickup", "Pickup time and point confirmed", 1, true),
            B("voucher", "Voucher sent to the traveller", 1, "voucher"),
        ],
        InventoryCategory.Cruise =>
        [
            S("cabins", "Cabin numbers and cruise booking no.", 5, true, "pnr"),
            S("boarding", "Boarding passes / e-tickets", 3, auto: "ticket"),
            B("docs", "Boarding documents sent to the traveller", 2, "voucher"),
        ],
        InventoryCategory.Event =>
        [
            S("tickets", "E-tickets issued", 2, auto: "ticket"),
            B("sent", "Tickets sent to the guests", 1, "voucher"),
        ],
        InventoryCategory.Helicopter or InventoryCategory.Charter =>
        [
            S("slot", "Flight / trip time reconfirmed with the operator", 2),
            S("crew", "Pilot, crew or driver details", 1, true),
            B("voucher", "Boarding details sent to the traveller", 1, "voucher"),
        ],
        InventoryCategory.Insurance =>
        [
            S("policy", "Policy number issued", 2, true, "pnr"),
            B("copy", "Policy copy sent to the traveller", 1, "voucher"),
        ],
        InventoryCategory.Rail =>
        [
            S("pass", "Pass / ticket number issued", 3, true, "pnr"),
            B("copy", "Pass / ticket sent to the traveller", 1, "voucher"),
        ],
        InventoryCategory.AirportService =>
        [
            S("conf", "Service confirmation number", 2, true, "pnr"),
            B("meet", "Meeting point and contact sent to the traveller", 1, "voucher"),
        ],
        _ => [], // visas have their own tracker
    };

    // ---------------- Settings ----------------
    public async Task<TripCheckSettings> SettingsAsync()
    {
        if (cache.TryGetValue(SettingsKey, out TripCheckSettings? c) && c != null) return c;
        var raw = await db.SiteSettings.AsNoTracking().Where(s => s.Key == SettingsKey).Select(s => s.Value).FirstOrDefaultAsync();
        TripCheckSettings s;
        try { s = raw == null ? new TripCheckSettings() : Json.Deserialize<TripCheckSettings>(raw) ?? new TripCheckSettings(); } catch { s = new TripCheckSettings(); }
        if (config.GetValue<bool?>("TripChecks:Enabled") == false) s = s with { Enabled = false };
        cache.Set(SettingsKey, s, TimeSpan.FromSeconds(30));
        return s;
    }

    public async Task<TripCheckSettings> SaveAsync(TripCheckSettings u)
    {
        Dictionary<string, List<TripCheckItem>>? defs = null;
        if (u.Defaults != null)
        {
            defs = new();
            foreach (var c in Enum.GetValues<InventoryCategory>())
                if (u.Defaults.TryGetValue(c.ToString(), out var l) && l != null) defs[c.ToString()] = Clean(l, null);
        }
        var s = new TripCheckSettings(u.Enabled, defs, u.SellerMaySet, Math.Clamp(u.DueHour, 0, 23), Math.Clamp(u.RemindHours, 0, 168), u.TellBuyer, Math.Clamp(u.ShowDays, 3, 60));
        await SetAsync(SettingsKey, Json.Serialize(s));
        cache.Remove(SettingsKey);
        return s;
    }

    public async Task<TripAgencySettings> AgencyAsync(int id)
    {
        var raw = await db.SiteSettings.AsNoTracking().Where(s => s.Key == AgencyKey(id)).Select(s => s.Value).FirstOrDefaultAsync();
        try { return raw == null ? new TripAgencySettings() : Json.Deserialize<TripAgencySettings>(raw) ?? new TripAgencySettings(); } catch { return new TripAgencySettings(); }
    }

    public async Task<TripAgencySettings> SaveAgencyAsync(int id, TripAgencySettings u)
    {
        var s = u with { WebCheckinHours = Math.Clamp(u.WebCheckinHours, 2, 96) };
        await SetAsync(AgencyKey(id), Json.Serialize(s));
        return s;
    }

    private async Task SetAsync(string key, string value)
    {
        var row = await db.SiteSettings.FirstOrDefaultAsync(x => x.Key == key);
        if (row == null) db.SiteSettings.Add(new SiteSetting { Key = key, Value = value }); else row.Value = value;
        await db.SaveChangesAsync();
    }

    /// <summary>Tidies a list: keys made safe and unique, labels 3–120 characters, days 0–60, at most 12 items. side = forced side (null = as given).</summary>
    public static List<TripCheckItem> Clean(IEnumerable<TripCheckItem?> items, string? side)
    {
        var used = new HashSet<string>();
        var list = new List<TripCheckItem>();
        foreach (var i in items)
        {
            if (i == null) continue;
            var label = (i.Label ?? "").Trim();
            if (label.Length < 3) continue;
            if (label.Length > 120) label = label[..120];
            var sd = side ?? (i.Side == "buyer" ? "buyer" : "seller");
            var key = Regex.Replace((i.Key ?? "").Trim().ToLowerInvariant(), "[^a-z0-9_-]", "");
            if (key.Length == 0) key = Regex.Replace(label.ToLowerInvariant(), "[^a-z0-9]", "");
            if (key.Length > 30) key = key[..30];
            if (key.Length == 0) key = "item";
            var k = key; for (var n = 2; !used.Add(k); n++) k = $"{key}{n}";
            var auto = sd == "seller" && i.Auto is "pnr" or "ticket" ? i.Auto : null;
            var trav = sd == "buyer" && i.Traveller is "webcheckin" or "voucher" ? i.Traveller : null;
            var hint = string.IsNullOrWhiteSpace(i.Hint) ? null : i.Hint.Trim()[..Math.Min(i.Hint.Trim().Length, 200)];
            list.Add(new TripCheckItem(k, label, sd, Math.Clamp(i.Days, 0, 60), sd == "seller" && i.Value, auto, trav, hint));
            if (list.Count >= 12) break;
        }
        return list;
    }

    // ---------------- Which items apply ----------------
    public static List<TripCheckItem> Defaults(InventoryCategory c, TripCheckSettings s) =>
        s.Defaults != null && s.Defaults.TryGetValue(c.ToString(), out var l) ? l : BuiltIn(c);

    /// <summary>The seller's own list on a listing (attribute tripChecks: JSON list, or "none"); null = the product default.</summary>
    public static List<TripCheckItem>? ListingItems(Inventory inv)
    {
        try
        {
            var a = JsonNode.Parse(string.IsNullOrWhiteSpace(inv.AttributesJson) ? "{}" : inv.AttributesJson) as JsonObject;
            var v = a?[AttrKey]?.ToString();
            if (string.IsNullOrWhiteSpace(v)) return null;
            if (v == "none") return [];
            return Clean(Json.Deserialize<List<TripCheckItem>>(v) ?? [], "seller");
        }
        catch { return null; }
    }

    /// <summary>The listing form: keeps a valid seller list (or "none"), drops anything else (= product default).</summary>
    public static void Normalize(JsonObject attrs)
    {
        var v = attrs[AttrKey]?.ToString();
        if (string.IsNullOrWhiteSpace(v)) { attrs.Remove(AttrKey); return; }
        if (v == "none") return;
        try
        {
            var l = Clean(Json.Deserialize<List<TripCheckItem>>(v) ?? [], "seller");
            if (l.Count == 0) attrs[AttrKey] = "none"; else attrs[AttrKey] = Json.Serialize(l);
        }
        catch { attrs.Remove(AttrKey); }
    }

    public static List<TripCheckItem> SellerItems(Inventory inv, TripCheckSettings s) =>
        (s.SellerMaySet ? ListingItems(inv) : null) ?? Defaults(inv.Category, s).Where(i => i.Side == "seller").ToList();
    public static List<TripCheckItem> BuyerItems(Inventory inv, TripCheckSettings s) => Defaults(inv.Category, s).Where(i => i.Side == "buyer").ToList();

    // ---------------- Working out the state ----------------
    public sealed record Row(Booking Booking, TripCheckItem Item, int Responsible, DateTime Due, TripCheck? Check, DateTime? AutoAt, string? AutoValue)
    {
        public bool Done => Check != null || AutoAt != null;
        public DateTime? DoneAt => Check?.DoneAt ?? AutoAt;
        public string State(DateTime now, int remindHours) => Done ? "done" : now >= Due ? "late" : now >= Due.AddHours(-Math.Max(remindHours, 1)) ? "soon" : "open";
    }

    private readonly Dictionary<int, string> _zones = new();
    private async Task<string> ZoneAsync(int id)
    {
        if (_zones.TryGetValue(id, out var z)) return z;
        return _zones[id] = await AgencyTime.ZoneAsync(db, id) ?? "Asia/Kolkata";
    }

    /// <summary>D-N at the due hour on the agency's clock; never sooner than 3 hours after the booking was confirmed / made.</summary>
    public async Task<DateTime> DueAsync(Booking b, TripCheckItem i, int responsible, TripCheckSettings s)
    {
        var zone = await ZoneAsync(responsible);
        var local = b.TravelDate!.Value.Date.AddDays(-i.Days).AddHours(s.DueHour);
        DateTime due;
        try { due = TimeZoneInfo.ConvertTimeToUtc(DateTime.SpecifyKind(local, DateTimeKind.Unspecified), AgencyTime.Info(zone)); }
        catch { due = DateTime.SpecifyKind(local, DateTimeKind.Utc); }
        var floor = (b.ConfirmedAt ?? b.CreatedAt).AddHours(3);
        return due < floor ? floor : due;
    }

    private static (DateTime? At, string? Value) AutoDone(Booking b, TripCheckItem i)
    {
        var at = b.FulfilledAt ?? b.ConfirmedAt ?? b.CreatedAt;
        if (i.Auto == "pnr" && (!string.IsNullOrWhiteSpace(b.SupplierReference) || !string.IsNullOrWhiteSpace(b.TicketDetails)))
            return (at, string.IsNullOrWhiteSpace(b.SupplierReference) ? null : b.SupplierReference);
        if (i.Auto == "ticket" && (b.FulfilledAt != null || !string.IsNullOrWhiteSpace(b.TicketDetails)))
            return (at, string.IsNullOrWhiteSpace(b.SupplierReference) ? null : b.SupplierReference);
        return (null, null);
    }

    /// <summary>Rows for bookings (Inventory loaded). Seller items on roots (no booking above), buyer items on leaves (no booking below).</summary>
    public async Task<List<Row>> RowsAsync(List<Booking> list, TripCheckSettings s)
    {
        var rows = new List<Row>();
        if (list.Count == 0) return rows;
        var ids = list.Select(b => b.Id).ToList();
        var below = (await db.Bookings.AsNoTracking().Where(x => x.UpstreamBookingId != null && ids.Contains(x.UpstreamBookingId.Value)).Select(x => x.UpstreamBookingId!.Value).ToListAsync()).ToHashSet();
        var checks = (await db.Set<TripCheck>().AsNoTracking().Where(c => ids.Contains(c.BookingId)).ToListAsync()).GroupBy(c => c.BookingId).ToDictionary(g => g.Key, g => g.ToList());
        foreach (var b in list)
        {
            if (b.TravelDate == null) continue;
            var mine = checks.GetValueOrDefault(b.Id) ?? [];
            if (b.UpstreamBookingId == null)
                foreach (var i in SellerItems(b.Inventory, s))
                {
                    var (aAt, aVal) = AutoDone(b, i);
                    rows.Add(new Row(b, i, b.SellerId, await DueAsync(b, i, b.SellerId, s), mine.FirstOrDefault(c => c.ItemKey == i.Key && c.Side == "seller"), aAt, aVal));
                }
            if (!below.Contains(b.Id))
                foreach (var i in BuyerItems(b.Inventory, s))
                    rows.Add(new Row(b, i, b.BuyerId, await DueAsync(b, i, b.BuyerId, s), mine.FirstOrDefault(c => c.ItemKey == i.Key && c.Side == "buyer"), null, null));
        }
        return rows;
    }

    private async Task<(Booking Root, Booking Leaf)> ChainAsync(Booking b)
    {
        var root = b;
        for (var k = 0; k < MarketService.MaxChainDepth && root.UpstreamBookingId != null; k++)
            root = await db.Bookings.AsNoTracking().Include(x => x.Inventory).FirstOrDefaultAsync(x => x.Id == root.UpstreamBookingId) ?? root;
        var leaf = b;
        for (var k = 0; k < MarketService.MaxChainDepth; k++)
        {
            var next = await db.Bookings.AsNoTracking().Include(x => x.Inventory).FirstOrDefaultAsync(x => x.UpstreamBookingId == leaf.Id);
            if (next == null) break;
            leaf = next;
        }
        return (root, leaf);
    }

    private static bool Live(Booking b) => b.Status == BookingStatus.Confirmed && b.TravelDate != null;

    // ---------------- The booking window ----------------
    public async Task<TripChecklistDto> ForBookingAsync(int bookingId, int viewerId, bool isAdmin, DateTime? at = null)
    {
        var b = await db.Bookings.AsNoTracking().Include(x => x.Inventory).FirstOrDefaultAsync(x => x.Id == bookingId && (isAdmin || x.BuyerId == viewerId || x.SellerId == viewerId))
                ?? throw new AppException("Booking not found.", 404);
        var s = await SettingsAsync();
        var now = at ?? DateTime.UtcNow;
        if (!s.Enabled) return new TripChecklistDto(b.Id, b.Reference, b.TravelDate, false, 0, 0, 0, [], "The before-travel checklist is switched off.", false);
        if (b.TravelDate == null) return new TripChecklistDto(b.Id, b.Reference, null, false, 0, 0, 0, [], "No travel date on this booking.", false);
        var (root, leaf) = await ChainAsync(b);
        var rows = (await RowsAsync([root], s)).Where(r => r.Item.Side == "seller").ToList();
        if (leaf.Id == b.Id) rows.AddRange((await RowsAsync([leaf], s)).Where(r => r.Item.Side == "buyer"));
        var staffNames = new Dictionary<int, string>();
        var items = rows.OrderBy(r => r.Due).ThenBy(r => r.Item.Side).Select(r =>
        {
            var canTick = !isAdmin && r.Responsible == viewerId && Live(r.Booking) && r.Check?.Automatic != true;
            string? by = r.Check == null ? (r.AutoAt != null ? "From the booking" : null)
                : r.Check.Automatic ? "Sent automatically"
                : r.Check.ByUserId == viewerId && !isAdmin ? (r.Check.ByName is { Length: > 0 } n ? $"You ({n})" : "You")
                : r.Booking.SellerId == r.Check.ByUserId && r.Item.Side == "seller" ? "Supplier" : "Buying agency";
            return new TripCheckRowDto(r.Item.Key, r.Item.Label, r.Item.Side, r.Item.Days, r.Item.Value, r.Item.Hint, r.Item.Traveller, r.Due, r.State(now, s.RemindHours),
                r.DoneAt, r.Check?.Value ?? r.AutoValue, by, r.Check?.Note, r.Check == null && r.AutoAt != null, canTick, !isAdmin && r.Responsible == viewerId);
        }).ToList();
        var traveller = leaf.Id == b.Id && (await AgencyAsync(leaf.BuyerId)).Traveller;
        return new TripChecklistDto(b.Id, b.Reference, b.TravelDate, Live(b), items.Count(i => i.State == "done"), items.Count, items.Count(i => i.State == "late"), items,
            items.Count == 0 ? "No checklist for this product." : !Live(b) ? "The checklist starts when the booking is confirmed." : null, traveller);
    }

    public async Task<TripChecklistDto> TickAsync(int bookingId, int viewerId, int? staffId, string? staffName, TripCheckTickRequest r)
    {
        var b = await db.Bookings.AsNoTracking().Include(x => x.Inventory).Include(x => x.Buyer).Include(x => x.Seller)
                    .FirstOrDefaultAsync(x => x.Id == bookingId && (x.BuyerId == viewerId || x.SellerId == viewerId))
                ?? throw new AppException("Booking not found.", 404);
        var s = await SettingsAsync();
        if (!s.Enabled) throw new AppException("The before-travel checklist is switched off.");
        var (root, leaf) = await ChainAsync(b);
        var rows = (await RowsAsync([root], s)).Where(x => x.Item.Side == "seller").ToList();
        if (leaf.Id == b.Id) rows.AddRange((await RowsAsync([leaf], s)).Where(x => x.Item.Side == "buyer"));
        var row = rows.FirstOrDefault(x => x.Item.Key == r.Key) ?? throw new AppException("This item is not on the checklist.");
        if (row.Responsible != viewerId) throw new AppException(row.Item.Side == "seller" ? "Only the supplier ticks this item." : "Only the buying agency ticks this item.", 403);
        if (!Live(row.Booking)) throw new AppException("The checklist starts when the booking is confirmed.");
        var existing = await db.Set<TripCheck>().FirstOrDefaultAsync(c => c.BookingId == row.Booking.Id && c.ItemKey == row.Item.Key && c.Side == row.Item.Side);
        var value = string.IsNullOrWhiteSpace(r.Value) ? null : r.Value.Trim()[..Math.Min(r.Value.Trim().Length, 300)];
        var note = string.IsNullOrWhiteSpace(r.Note) ? null : r.Note.Trim()[..Math.Min(r.Note.Trim().Length, 1000)];
        if (!r.Done)
        {
            if (existing != null && !existing.Automatic) { db.Remove(existing); await db.SaveChangesAsync(); } // a message already sent stays ticked
            return await ForBookingAsync(bookingId, viewerId, false);
        }
        if (row.Item.Value && value == null && row.AutoValue == null) throw new AppException($"Enter the {row.Item.Label.ToLowerInvariant()}.");
        var byName = staffName;
        if (byName == null)
        {
            var u = await db.Users.AsNoTracking().Where(x => x.Id == viewerId).Select(x => new { x.FirstName, x.LastName }).FirstAsync();
            byName = $"{u.FirstName} {u.LastName}".Trim();
        }
        if (existing == null)
        {
            existing = new TripCheck { BookingId = row.Booking.Id, ItemKey = row.Item.Key, Label = row.Item.Label, Side = row.Item.Side };
            db.Add(existing);
        }
        existing.DoneAt = DateTime.UtcNow; existing.ByUserId = viewerId; existing.ByStaffId = staffId; existing.ByName = byName;
        existing.Value = value; existing.Note = note; existing.Automatic = false;
        await db.SaveChangesAsync();
        // A confirmation no. / detail the supplier enters is told to the agency it sold to (the next one down the chain).
        if (row.Item.Side == "seller" && value != null && row.Booking.BuyerId != row.Booking.SellerId)
            await notify.NotifyAsync(row.Booking.BuyerId, "booking.checklist_done", $"{row.Item.Label}: {row.Booking.Reference}",
                $"{b.Seller.AgencyName} added \"{row.Item.Label}\" for {row.Booking.Reference} ({row.Booking.Inventory.Title}, travel {row.Booking.TravelDate:dd MMM yyyy}): {value}",
                $"/app/trips?booking={row.Booking.Id}");
        await db.SaveChangesAsync();
        return await ForBookingAsync(bookingId, viewerId, false);
    }

    // ---------------- Lists (agency page, admin, to-do) ----------------
    /// <summary>Confirmed bookings travelling within the window (and up to a day ago) for an agency (null = all agencies).</summary>
    private async Task<List<Booking>> UpcomingAsync(int? agencyId, DateTime now, int days)
    {
        var from = now.Date.AddDays(-1);
        var to = now.Date.AddDays(days + 1);
        var q = db.Bookings.AsNoTracking().Include(b => b.Inventory).Include(b => b.Buyer).Include(b => b.Seller)
            .Where(b => b.Status == BookingStatus.Confirmed && b.TravelDate != null && b.TravelDate >= from && b.TravelDate <= to && b.Inventory.Category != InventoryCategory.Visa);
        if (agencyId is { } a) q = q.Where(b => b.SellerId == a || b.BuyerId == a);
        return await q.OrderBy(b => b.TravelDate).Take(3000).ToListAsync();
    }

    private static TripReadyDto Ready(Booking b, List<Row> rows, DateTime now, int remind, int? viewer)
    {
        var mineOpen = rows.Where(r => !r.Done && viewer != null && r.Responsible == viewer).ToList();
        var open = rows.Where(r => !r.Done).OrderBy(r => r.Due).ToList();
        var nxt = (viewer != null ? mineOpen.OrderBy(r => r.Due).FirstOrDefault() : null) ?? open.FirstOrDefault();
        var side = viewer == null ? "Booking" : b.SellerId == b.BuyerId ? "In-house" : b.SellerId == viewer ? "Selling" : "Buying";
        var other = viewer == null ? $"{b.Seller.AgencyName} → {b.Buyer.AgencyName}" : b.SellerId == viewer ? b.Buyer.AgencyName : b.Seller.AgencyName;
        var link = viewer == null ? $"/admin/bookings?q={b.Reference}" : side == "Buying" ? $"/app/trips?booking={b.Id}" : $"/app/sales?booking={b.Id}";
        return new TripReadyDto(b.Id, b.Reference, b.Inventory.Title, b.Inventory.Category.ToString(), b.TravelDate, side, other, b.CustomerName,
            rows.Count(r => r.Done), rows.Count, rows.Count(r => r.State(now, remind) == "late"), mineOpen.Count, nxt?.Due, nxt?.Item.Label, link,
            b.Seller.AgencyName, b.Buyer.AgencyName);
    }

    /// <summary>The agency's trips coming up with their checklist (its sales: the supplier's items; its purchases: its own + the supplier's).</summary>
    public async Task<TripReadyListDto> ListAsync(int agencyId, bool canEdit, int? days, DateTime? at = null)
    {
        var s = await SettingsAsync();
        var now = at ?? DateTime.UtcNow;
        var zone = await ZoneAsync(agencyId);
        var settings = await AgencyAsync(agencyId);
        if (!s.Enabled) return new TripReadyListDto(false, [], 0, 0, 0, settings, canEdit, AgencyTime.Short(zone));
        var list = await UpcomingAsync(agencyId, now, Math.Clamp(days ?? s.ShowDays, 1, 60));
        var all = await RowsAsync(list, s);
        // A middle agency of a resale chain also sees the supplier's items of the top booking.
        var byBooking = all.GroupBy(r => r.Booking.Id).ToDictionary(g => g.Key, g => g.ToList());
        var outRows = new List<TripReadyDto>();
        foreach (var b in list)
        {
            var rows = byBooking.GetValueOrDefault(b.Id) ?? [];
            if (b.UpstreamBookingId != null)
            {
                var (root, _) = await ChainAsync(b);
                if (root.TravelDate != null) rows = rows.Concat((await RowsAsync([root], s)).Where(r => r.Item.Side == "seller")).ToList();
            }
            if (rows.Count == 0) continue;
            outRows.Add(Ready(b, rows, now, s.RemindHours, agencyId));
        }
        outRows = outRows.OrderByDescending(r => r.Late > 0).ThenByDescending(r => r.MyOpen > 0).ThenBy(r => r.TravelDate).ToList();
        return new TripReadyListDto(true, outRows, outRows.Count(r => r.Late > 0), outRows.Count(r => r.Done < r.Total), outRows.Count(r => r.Done == r.Total),
            settings, canEdit, AgencyTime.Short(zone));
    }

    public async Task<TripAdminDto> AdminAsync(int? days, DateTime? at = null)
    {
        var s = await SettingsAsync();
        var now = at ?? DateTime.UtcNow;
        var eff = Enum.GetValues<InventoryCategory>().ToDictionary(c => c.ToString(), c => Defaults(c, s));
        var list = await UpcomingAsync(null, now, Math.Clamp(days ?? 7, 1, 60));
        var rows = (await RowsAsync(list, s)).GroupBy(r => r.Booking.Id).ToDictionary(g => g.Key, g => g.ToList());
        var outRows = list.Where(b => rows.ContainsKey(b.Id)).Select(b => Ready(b, rows[b.Id], now, s.RemindHours, null))
            .OrderByDescending(r => r.Late).ThenBy(r => r.TravelDate).Take(500).ToList();
        return new TripAdminDto(s, eff, outRows, outRows.Count(r => r.Late > 0), outRows.Count(r => r.Done < r.Total), outRows.Count(r => r.Done == r.Total));
    }

    /// <summary>The agency's own open items due within 2 days or late (to-do: one line per booking).</summary>
    public async Task<List<(Booking Booking, List<Row> Open)>> TodoAsync(int agencyId, DateTime? at = null)
    {
        var s = await SettingsAsync();
        if (!s.Enabled) return [];
        var now = at ?? DateTime.UtcNow;
        var list = await UpcomingAsync(agencyId, now, 60);
        var rows = await RowsAsync(list, s);
        return rows.Where(r => r.Responsible == agencyId && !r.Done && r.Due <= now.AddDays(2) && r.Item.Traveller == null
                               || r.Responsible == agencyId && !r.Done && r.Item.Traveller != null && r.Due < now)
            .GroupBy(r => r.Booking.Id).Select(g => (g.First().Booking, g.OrderBy(r => r.Due).ToList())).ToList();
    }

    /// <summary>Staff SLA: the agency's items due in the window (done or not).</summary>
    public async Task<List<Row>> SlaRowsAsync(int agencyId, DateTime since, DateTime until)
    {
        var s = await SettingsAsync();
        if (!s.Enabled) return [];
        var from = since.Date.AddDays(-1);
        var to = until.Date.AddDays(61);
        var list = await db.Bookings.AsNoTracking().Include(b => b.Inventory)
            .Where(b => (b.SellerId == agencyId || b.BuyerId == agencyId) && b.Status == BookingStatus.Confirmed && b.TravelDate != null && b.TravelDate >= from && b.TravelDate <= to
                        && b.Inventory.Category != InventoryCategory.Visa)
            .Take(3000).ToListAsync();
        return (await RowsAsync(list, s)).Where(r => r.Responsible == agencyId && r.Due >= since && r.Due.AddDays(-1) < until && (r.Check == null || !r.Check.Automatic)).ToList();
    }

    // ---------------- The job: reminders, late alerts, traveller messages ----------------
    private string BaseUrl => (config["App:BaseUrl"] ?? "").TrimEnd('/') is { Length: > 0 } u ? u : "https://marketplace4travel.com";

    public async Task<int> RunAsync(DateTime? at = null, CancellationToken ct = default)
    {
        var s = await SettingsAsync();
        if (!s.Enabled) return 0;
        var now = at ?? DateTime.UtcNow;
        var list = await UpcomingAsync(null, now, 60);
        var rows = await RowsAsync(list, s);
        var sent = 0;
        var agencies = new Dictionary<int, TripAgencySettings>();
        foreach (var g in rows.GroupBy(r => r.Booking.Id))
        {
            var b = g.First().Booking;
            var key = SentKey(b.Id);
            var mark = await db.SiteSettings.FirstOrDefaultAsync(x => x.Key == key, ct);
            var done = (mark?.Value ?? "").Split(',', StringSplitOptions.RemoveEmptyEntries).ToHashSet();
            var changed = false;
            var soon = new List<Row>(); var late = new List<Row>(); var supplierLate = new List<Row>();
            foreach (var r in g)
            {
                if (r.Done) continue;
                // Traveller messages: sent by the job when the buying agency switched them on.
                if (r.Item.Traveller != null)
                {
                    if (!agencies.TryGetValue(r.Responsible, out var ag)) agencies[r.Responsible] = ag = await AgencyAsync(r.Responsible);
                    if (ag.Traveller && !done.Contains($"{r.Item.Key}:t") && await SendTravellerAsync(r, ag, now, ct) is { } how)
                    {
                        done.Add($"{r.Item.Key}:t"); changed = true; sent++;
                        continue;
                    }
                }
                var st = r.State(now, s.RemindHours);
                if (st == "soon" && !done.Contains($"{r.Item.Key}:soon")) { soon.Add(r); done.Add($"{r.Item.Key}:soon"); changed = true; }
                if (st == "late" && !done.Contains($"{r.Item.Key}:late"))
                {
                    late.Add(r); done.Add($"{r.Item.Key}:late"); done.Add($"{r.Item.Key}:soon"); changed = true;
                    if (r.Item.Side == "seller" && s.TellBuyer && b.BuyerId != b.SellerId) supplierLate.Add(r);
                }
            }
            if (!changed) continue;
            var title = $"{b.Reference} · {b.Inventory.Title} · travel {b.TravelDate:dd MMM yyyy}";
            foreach (var side in new[] { "seller", "buyer" })
            {
                var who = side == "seller" ? b.SellerId : b.BuyerId;
                var link = side == "seller" && b.SellerId != b.BuyerId ? $"/app/sales?booking={b.Id}" : $"/app/trips?booking={b.Id}";
                var zone = await ZoneAsync(who);
                var l = late.Where(r => r.Item.Side == side).ToList();
                var so = soon.Where(r => r.Item.Side == side).ToList();
                if (l.Count > 0)
                {
                    await notify.NotifyAsync(who, "booking.checklist_late", $"Before travel: {l.Count} item(s) late on {b.Reference}",
                        $"{title}. Not done yet: {string.Join("; ", l.Select(r => $"{r.Item.Label} (due {AgencyTime.Format(r.Due, zone)})"))}. Tick them on the booking's checklist.", link);
                    sent++;
                }
                if (so.Count > 0)
                {
                    await notify.NotifyAsync(who, "booking.checklist_due", $"Before travel: {so.Count} item(s) due soon on {b.Reference}",
                        $"{title}. Due: {string.Join("; ", so.Select(r => $"{r.Item.Label} by {AgencyTime.Format(r.Due, zone)} {AgencyTime.Short(zone)} time"))}.", link);
                    sent++;
                }
            }
            if (supplierLate.Count > 0)
            {
                await notify.NotifyAsync(b.BuyerId, "booking.checklist_supplier", $"Supplier hasn't done {supplierLate.Count} before-travel item(s): {b.Reference}",
                    $"{title}. {b.Seller.AgencyName} has not done: {string.Join("; ", supplierLate.Select(r => r.Item.Label))}. Contact them; a request to the supplier can be raised from the booking.",
                    $"/app/trips?booking={b.Id}");
                sent++;
            }
            var v = string.Join(',', done);
            if (mark == null) db.SiteSettings.Add(new SiteSetting { Key = key, Value = v }); else mark.Value = v;
            await db.SaveChangesAsync(ct);
        }
        return sent;
    }

    /// <summary>Sends a traveller item when it is time (web check-in: N hours before departure; voucher: D-N from 10:00). Ticks it. Null = not now / nothing sent.</summary>
    private async Task<string?> SendTravellerAsync(Row r, TripAgencySettings ag, DateTime now, CancellationToken ct)
    {
        var b = r.Booking;
        if (string.IsNullOrWhiteSpace(b.CustomerPhone) && string.IsNullOrWhiteSpace(b.CustomerEmail)) return null;
        var zone = await ZoneAsync(b.BuyerId);
        DateTime sendAt;
        if (r.Item.Traveller == "webcheckin")
        {
            var start = ListingExpiryService.StartTime(b.Inventory) ?? TimeSpan.FromHours(6);
            var depLocal = b.TravelDate!.Value.Date + start;
            DateTime dep;
            try { dep = TimeZoneInfo.ConvertTimeToUtc(DateTime.SpecifyKind(depLocal, DateTimeKind.Unspecified), AgencyTime.Info(await ZoneAsync(b.SellerId))); }
            catch { dep = DateTime.SpecifyKind(depLocal, DateTimeKind.Utc); }
            sendAt = dep.AddHours(-ag.WebCheckinHours);
            if (now > dep) return null;
        }
        else
        {
            var local = b.TravelDate!.Value.Date.AddDays(-r.Item.Days).AddHours(10);
            try { sendAt = TimeZoneInfo.ConvertTimeToUtc(DateTime.SpecifyKind(local, DateTimeKind.Unspecified), AgencyTime.Info(zone)); }
            catch { sendAt = DateTime.SpecifyKind(local, DateTimeKind.Utc); }
            if (now.Date > b.TravelDate.Value.Date) return null;
        }
        if (now < sendAt) return null;
        var local2 = AgencyTime.Local(now, zone);
        if (local2.Hour < 7 || local2.Hour >= 22) return null; // not at night on the agency's clock

        var buyer = b.Buyer;
        var name = string.IsNullOrWhiteSpace(b.CustomerName) ? "traveller" : b.CustomerName!.Trim();
        var url = $"{BaseUrl}/voucher/{await VoucherLinks.TokenAsync(db, b.Id)}";
        var contact = $"{buyer.AgencyName}{(buyer.Phone is { Length: > 0 } ph ? ", " + (Phones.Normalise(ph, buyer.MarketCode) ?? ph) : "")}";
        var when = $"{b.TravelDate:ddd, dd MMM yyyy}" + (b.TimeSlot is { Length: < 12 } ts && ts.Contains(':') ? $" {ts}" : "");
        var pnr = b.SupplierReference is { Length: > 0 } p ? $" PNR / confirmation: {p}." : "";
        string subject, text;
        if (r.Item.Traveller == "webcheckin")
        {
            subject = $"Web check-in for your flight on {b.TravelDate:dd MMM yyyy}";
            text = $"Web check-in for {b.Inventory.Title} on {when} is open now on the airline's website or app.{pnr} Your ticket: {url} Questions: {contact}";
        }
        else
        {
            subject = $"Your travel voucher: {b.Inventory.Title}, {b.TravelDate:dd MMM yyyy}";
            text = $"Your voucher for {b.Inventory.Title} on {when}.{pnr} Open or print it: {url} Questions: {contact}";
        }
        var how = new List<string>();
        if (ag.WhatsApp && !string.IsNullOrWhiteSpace(b.CustomerPhone)
            && await wa.SendCustomerAsync(b.BuyerId, b.CustomerPhone!, r.Item.Traveller == "webcheckin" ? WaTemplates.Travel : WaTemplates.Ticket, name, text, url, ct) is { Status: "Sent" })
            how.Add("WhatsApp");
        if (ag.Email && b.CustomerEmail is { Length: > 3 } em && em.Contains('@'))
        {
            queue.Enqueue(new OutgoingMessage("Email", em, subject, $"Hello {name},\n\n{text}\n\nOpen: {url}\n\n{buyer.AgencyName}", SenderAgencyId: b.BuyerId, Kind: "booking.traveller", Link: url));
            how.Add("email");
        }
        if (how.Count == 0) return null;
        var check = await db.Set<TripCheck>().FirstOrDefaultAsync(c => c.BookingId == b.Id && c.ItemKey == r.Item.Key && c.Side == "buyer", ct);
        if (check == null) db.Add(check = new TripCheck { BookingId = b.Id, ItemKey = r.Item.Key, Label = r.Item.Label, Side = "buyer" });
        check.DoneAt = now; check.ByUserId = b.BuyerId; check.ByName = "Sent automatically"; check.Automatic = true;
        check.Value = $"Sent to the traveller by {string.Join(" + ", how)}";
        await db.SaveChangesAsync(ct);
        return string.Join("+", how);
    }
}

/// <summary>Before-travel reminders, late alerts and traveller messages (every 30 minutes; once-only job in cluster mode).</summary>
public class TripCheckJob(IServiceScopeFactory scopes, ILogger<TripCheckJob> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        try { await Task.Delay(TimeSpan.FromSeconds(140), ct); } catch (OperationCanceledException) { return; }
        while (!ct.IsCancellationRequested)
        {
            try { using var scope = scopes.CreateScope(); var n = await scope.ServiceProvider.GetRequiredService<TripCheckService>().RunAsync(ct: ct); if (n > 0) log.LogInformation("Before-travel checklist: {Count} alert(s) / message(s)", n); }
            catch (OperationCanceledException) { return; }
            catch (Exception ex) { log.LogWarning(ex, "Before-travel checklist failed"); }
            try { await Task.Delay(TimeSpan.FromMinutes(30), ct); } catch (OperationCanceledException) { return; }
        }
    }
}

[ApiController]
[Authorize]
public class TripChecksController(TripCheckService svc, AppDbContext db, AuditService audit) : ControllerBase
{
    private bool OwnerOrManager => User.IsSwitched() || User.StaffId() == null || User.StaffRoleOf() == StaffRole.Manager;

    [HttpGet("/api/bookings/{id:int}/checklist")]
    public Task<TripChecklistDto> Get(int id) => svc.ForBookingAsync(id, User.UserId(), User.IsInRole(nameof(UserRole.Admin)));

    [HttpPost("/api/bookings/{id:int}/checklist")]
    public async Task<TripChecklistDto> Tick(int id, TripCheckTickRequest r)
    {
        if (User.IsInRole(nameof(UserRole.Admin))) throw new AppException("MP4 watches the checklist; the agencies tick it.", 403);
        if (User.StaffRoleOf() == StaffRole.ReadOnly && !User.IsSwitched()) throw new AppException("A read-only login can't change the checklist.", 403);
        return await svc.TickAsync(id, User.UserId(), User.IsSwitched() ? null : User.StaffId(), User.IsSwitched() ? null : User.StaffName(), r);
    }

    [HttpGet("/api/trip-checks")]
    public Task<TripReadyListDto> List([FromQuery] int? days) => svc.ListAsync(User.UserId(), OwnerOrManager, days);

    [HttpPut("/api/trip-checks/settings")]
    public async Task<IActionResult> SaveAgency(TripAgencySettings s)
    {
        if (!OwnerOrManager) throw new AppException("Only the agency owner or a Manager can change this.", 403);
        var saved = await svc.SaveAgencyAsync(User.UserId(), s);
        return Ok(new { message = saved.Traveller ? "Traveller messages switched on." : "Saved.", settings = saved });
    }

    /// <summary>The listing form: the product's default items (seller and buyer side).</summary>
    [HttpGet("/api/trip-checks/defaults")]
    public async Task<TripDefaultsDto> Defaults([FromQuery] InventoryCategory category)
    {
        var s = await svc.SettingsAsync();
        var d = TripCheckService.Defaults(category, s);
        return new TripDefaultsDto(s.Enabled, s.SellerMaySet, d.Where(i => i.Side == "seller").ToList(), d.Where(i => i.Side == "buyer").ToList(), s.DueHour);
    }

    [HttpGet("/api/admin/trip-checks"), Authorize(Roles = nameof(UserRole.Admin))]
    public Task<TripAdminDto> Admin([FromQuery] int? days) => svc.AdminAsync(days);

    [HttpPut("/api/admin/trip-checks"), Authorize(Roles = nameof(UserRole.Admin))]
    public async Task<IActionResult> Save(TripCheckSettings s)
    {
        await SuperAdminOnly.CheckAsync(db, User);
        var saved = await svc.SaveAsync(s);
        await audit.LogAsync(AuditCategory.Settings, TripCheckService.SettingsKey, "Before-travel checklist settings changed", null, AuditSeverity.Warning, actorRole: "Admin", actorUserId: User.UserId());
        return Ok(new { message = "Before-travel checklist settings saved.", settings = saved });
    }

    /// <summary>Runs the reminders now (admin; tests pass a time).</summary>
    [HttpPost("/api/admin/trip-checks/run"), Authorize(Roles = nameof(UserRole.Admin))]
    public async Task<IActionResult> Run([FromQuery] DateTime? at) => Ok(new { sent = await svc.RunAsync(at), message = "Checked." });
}
