using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

// Sales targets + the Matsya-yantra celebration (owner, 26 Nov 2026: "Target need to set monthly, product and account manager; when target
// reached, Arjuna arrow target fish animation; if target in control like monthly divided daily, till-date average is well means 'in control',
// less means need to push the workforce"). Chose all of: MP4 admin targets per product and per account manager, agencies' own targets (per
// own product, per staff login, overall); sales value and / or bookings count; below pace on screen + a daily alert + a weekly summary.
//
// Rules (same counting as Sales pulse): a sale counts on the day it was confirmed (a later cancellation doesn't move it), a rejected booking
// never. MP4 admin targets: the whole platform on India time, a resale chain once at the end sale, website / API orders once.
//  - product   = confirmed sales of that product.
//  - manager   = business of the manager's agencies (User.AccountManagerId): confirmed bookings where one of them is the seller (incl. its
//                website / API and in-house sales) or the buying agency; a booking between two of them counts once.
//  - total     = all confirmed sales.
// Agency targets (agency's own clock): product / total = the agency's own confirmed sales (network, website & API, in-house);
//  - staff     = confirmed bookings made by that staff login (the audit log names who created each booking), whatever the side.
// Pace: expected so far = target × day of month / days in month (today counts); Achieved ≥ 100%, In control = actual ≥ expected,
// Push needed below it (amber from 85% of expected, red under).

public class SalesTarget
{
    public int Id { get; set; }
    /// <summary>0 = MP4 admin targets, else the agency's id.</summary>
    public int OwnerId { get; set; }
    /// <summary>The first day of the month (a plain date).</summary>
    public DateTime Month { get; set; }
    /// <summary>product | manager | staff | total</summary>
    public string Kind { get; set; } = "total";
    /// <summary>product: the category number; manager: the admin's user id; staff: the staff login id; total: 0.</summary>
    public int RefId { get; set; }
    public string Currency { get; set; } = "INR";
    public decimal? ValueTarget { get; set; }
    public int? CountTarget { get; set; }
    public string? Note { get; set; }
    public int CreatedById { get; set; }
    public int? CreatedByStaffId { get; set; }
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
    /// <summary>Stamped once the value / count target is reached (the alert and the celebration fire once).</summary>
    public DateTime? AchievedValueAt { get; set; }
    public DateTime? AchievedCountAt { get; set; }
    /// <summary>The last local day a "behind pace" alert went out for this target (once a day).</summary>
    public DateTime? BehindAlertOn { get; set; }
}

public record TargetPace(string Measure, decimal Target, decimal Actual, double Pct, decimal ExpectedNow, double? PaceRatio, string Status, string Label, string Tone,
    decimal? NeedPerDay, int DaysLeft, decimal Projected, DateTime? AchievedAt, string Text);
public record TargetView(int Id, string Kind, int RefId, string Name, string? Sub, string Month, string Currency, string? Note, TargetPace? Value, TargetPace? Count, bool Mine);
public record TargetOption(int Id, string Name, string? Sub);
public record TargetsReport(string Scope, string Month, string MonthLabel, string Zone, DateTime Now, int Day, int DaysInMonth, string Phase, List<TargetView> Targets,
    bool CanEdit, string HomeCurrency, List<string> Currencies, List<TargetOption> Products, List<TargetOption> People, string PeopleLabel, Dictionary<string, string> Rules);
public record TargetItem(string Kind, int RefId, string? Currency, decimal? ValueTarget, int? CountTarget, string? Note);
public record SaveTargetsRequest(string Month, List<TargetItem> Items, bool Replace = true);

public class SalesTargetService(AppDbContext db)
{
    public const string Product = "product", Manager = "manager", Staff = "staff", Total = "total";
    public static readonly string[] Currencies = ["INR", "AED", "USD"];

    public static readonly Dictionary<string, string> AdminRules = new()
    {
        [Product] = "Confirmed sales of the product on the whole platform (India time; a resale chain once, at the end sale).",
        [Manager] = "Business of the manager's agencies: confirmed bookings where one of them is the seller (incl. its website / API and in-house sales) or the buying agency; a booking between two of them counts once.",
        [Total] = "All confirmed sales on the platform.",
        ["pace"] = "Expected so far = target × day of the month / days in the month. In control = at or above it; Push needed = below it.",
    };
    public static readonly Dictionary<string, string> AgencyRules = new()
    {
        [Product] = "Your confirmed sales of the product (network, website & API, in-house), on your clock.",
        [Staff] = "Confirmed bookings made by that staff login (bought, sold or in-house).",
        [Total] = "All your confirmed sales.",
        ["pace"] = "Expected so far = target × day of the month / days in the month. In control = at or above it; Push needed = below it.",
    };

    public static DateTime? Utc(DateTime? at) => at == null ? null : at.Value.Kind switch
    {
        DateTimeKind.Local => at.Value.ToUniversalTime(),
        DateTimeKind.Unspecified => DateTime.SpecifyKind(at.Value, DateTimeKind.Utc),
        _ => at.Value,
    };

    public async Task<string> ZoneAsync(int ownerId) => ownerId == 0 ? "Asia/Kolkata" : await AgencyTime.ZoneAsync(db, ownerId);

    public static DateTime ParseMonth(string? month, DateTime today)
    {
        if (month is { Length: >= 7 } m && DateTime.TryParseExact(m[..7], "yyyy-MM", null, System.Globalization.DateTimeStyles.None, out var d)) return new DateTime(d.Year, d.Month, 1);
        return new DateTime(today.Year, today.Month, 1);
    }

    private sealed record Ev(int BookingId, DateTime Day, decimal Amount, string Currency, int SellerId, int BuyerId, InventoryCategory Category);

    /// <summary>Confirmed sales whose confirmation falls in [from, to] (local days). ownerId 0 = platform; else the agency's own sales.</summary>
    private async Task<List<Ev>> SalesAsync(int ownerId, TimeZoneInfo tz, DateTime from, DateTime to)
    {
        var fromUtc = TimeZoneInfo.ConvertTimeToUtc(from, tz);
        var toUtc = TimeZoneInfo.ConvertTimeToUtc(to.AddDays(1), tz);
        var bq = db.Bookings.AsNoTracking().Where(b => b.ConfirmedAt != null && b.ConfirmedAt >= fromUtc && b.ConfirmedAt < toUtc && b.Status != BookingStatus.Rejected);
        if (ownerId > 0) bq = bq.Where(b => b.SellerId == ownerId);
        var bookings = await bq.Select(b => new { b.Id, b.ConfirmedAt, b.TotalAmount, b.Currency, b.SellerId, b.BuyerId, b.Source, b.Inventory.Category }).ToListAsync();
        var oq = db.ChannelOrders.AsNoTracking().Where(o => o.CreatedAt >= fromUtc.AddDays(-120) && o.CreatedAt < toUtc);
        if (ownerId > 0) oq = oq.Where(o => o.OwnerId == ownerId);
        var orders = await oq.Select(o => new
        {
            o.Id, o.CreatedAt, o.Paid, o.PaidAt, o.TotalAmount, o.Currency, o.OwnerId, o.Inventory.Category, o.BookingId,
            BStatus = o.Booking != null ? (BookingStatus?)o.Booking.Status : null, BConfirmed = o.Booking != null ? o.Booking.ConfirmedAt : null,
        }).ToListAsync();
        var orderBookings = orders.Where(o => o.BookingId != null).Select(o => o.BookingId!.Value).ToHashSet();
        // Platform: a resale chain is one sale to the end buyer (the legs up the chain are the resellers' own purchases).
        var ids = bookings.Select(b => b.Id).ToList();
        var legs = ownerId == 0 && ids.Count > 0
            ? (await db.Bookings.AsNoTracking().Where(b => b.UpstreamBookingId != null && ids.Contains(b.UpstreamBookingId!.Value)).Select(b => b.UpstreamBookingId!.Value).ToListAsync()).ToHashSet()
            : [];
        DateTime L(DateTime utc) => TimeZoneInfo.ConvertTimeFromUtc(DateTime.SpecifyKind(utc, DateTimeKind.Utc), tz).Date;
        var evs = new List<Ev>();
        foreach (var b in bookings)
        {
            if (orderBookings.Contains(b.Id) || legs.Contains(b.Id)) continue;
            evs.Add(new Ev(b.Id, L(b.ConfirmedAt!.Value), b.TotalAmount, b.Currency, b.SellerId, b.Source == BookingSource.Network ? b.BuyerId : 0, b.Category));
        }
        foreach (var o in orders)
        {
            if (o.BStatus == BookingStatus.Rejected) continue;
            DateTime? c = o.BConfirmed ?? (o.Paid ? o.PaidAt ?? o.CreatedAt : null);
            if (c == null) continue;
            var d = L(c.Value);
            if (d < from || d > to) continue;
            evs.Add(new Ev(o.BookingId ?? 0, d, o.TotalAmount, o.Currency, o.OwnerId, 0, o.Category));
        }
        return evs;
    }

    /// <summary>Confirmed bookings made by the agency's staff logins (booking.created in the audit log), confirmed in [from, to].</summary>
    private async Task<Dictionary<int, List<Ev>>> StaffSalesAsync(int agencyId, List<int> staffIds, TimeZoneInfo tz, DateTime from, DateTime to)
    {
        var res = staffIds.ToDictionary(i => i, _ => new List<Ev>());
        if (staffIds.Count == 0) return res;
        var fromUtc = TimeZoneInfo.ConvertTimeToUtc(from, tz);
        var toUtc = TimeZoneInfo.ConvertTimeToUtc(to.AddDays(1), tz);
        var made = await db.AuditLogs.AsNoTracking()
            .Where(a => a.Action == "booking.created" && a.EntityType == "Booking" && a.ActorStaffId != null && staffIds.Contains(a.ActorStaffId!.Value) && a.ActorUserId == agencyId
                && a.At >= fromUtc.AddDays(-400) && a.At < toUtc)
            .Select(a => new { a.EntityId, a.ActorStaffId }).ToListAsync();
        var byBooking = new Dictionary<int, int>();
        foreach (var m in made) if (int.TryParse(m.EntityId, out var id)) byBooking[id] = m.ActorStaffId!.Value;
        if (byBooking.Count == 0) return res;
        var ids = byBooking.Keys.ToList();
        var rows = await db.Bookings.AsNoTracking().Where(b => ids.Contains(b.Id) && b.ConfirmedAt != null && b.ConfirmedAt >= fromUtc && b.ConfirmedAt < toUtc && b.Status != BookingStatus.Rejected)
            .Select(b => new { b.Id, b.ConfirmedAt, b.TotalAmount, b.Currency, b.SellerId, b.BuyerId, b.Inventory.Category }).ToListAsync();
        foreach (var b in rows)
            res[byBooking[b.Id]].Add(new Ev(b.Id, TimeZoneInfo.ConvertTimeFromUtc(DateTime.SpecifyKind(b.ConfirmedAt!.Value, DateTimeKind.Utc), tz).Date, b.TotalAmount, b.Currency, b.SellerId, b.BuyerId, b.Category));
        return res;
    }

    public static TargetPace Pace(string measure, decimal target, decimal actual, DateTime month, DateTime today, string currency, DateTime? achievedAt)
    {
        var dim = DateTime.DaysInMonth(month.Year, month.Month);
        var monthEnd = month.AddDays(dim - 1);
        var phase = today < month ? "upcoming" : today > monthEnd ? "past" : "current";
        var d = phase == "upcoming" ? 0 : phase == "past" ? dim : today.Day;
        var expected = Math.Round(target * d / dim, 2);
        var pct = target > 0 ? Math.Round((double)(actual / target) * 100, 1) : 0;
        double? ratio = expected > 0 ? Math.Round((double)(actual / expected), 3) : null;
        var daysLeft = phase == "current" ? dim - d + 1 : phase == "upcoming" ? dim : 0;
        decimal? need = daysLeft > 0 && actual < target ? Math.Round((target - actual) / daysLeft, measure == "count" ? 1 : 2) : null;
        var projected = d > 0 ? Math.Round(actual / d * dim, 2) : actual;
        string F(decimal v) => measure == "count" ? $"{v:0.#} booking{(v == 1 ? "" : "s")}" : $"{currency} {v:N0}";
        string status, label, tone, text;
        if (actual >= target && target > 0) { status = "achieved"; label = "Achieved"; tone = "green"; text = $"Target reached: {F(actual)} of {F(target)}."; }
        else if (phase == "upcoming") { status = "upcoming"; label = "Starts " + month.ToString("dd MMM yyyy"); tone = "slate"; text = $"Needs {F(need ?? 0)} a day over {dim} days."; }
        else if (phase == "past") { status = "missed"; label = "Missed"; tone = "red"; text = $"Ended at {F(actual)} of {F(target)} ({pct:0}%)."; }
        else if (actual >= expected) { status = "control"; label = "In control"; tone = "green"; text = $"{F(actual)} against {F(expected)} expected by today. Keep {F(need ?? 0)} a day for the {daysLeft} day{(daysLeft == 1 ? "" : "s")} left."; }
        else
        {
            status = "push"; label = "Push needed"; tone = ratio >= 0.85 ? "amber" : "red";
            text = $"{F(actual)} against {F(expected)} expected by today. Need {F(need ?? 0)} a day for the {daysLeft} day{(daysLeft == 1 ? "" : "s")} left.";
        }
        return new TargetPace(measure, target, actual, pct, expected, ratio, status, label, tone, need, daysLeft, projected, achievedAt, text);
    }

    /// <summary>The targets of one owner (0 = MP4) for a month, with actuals and pace. at = the clock (tests).</summary>
    public async Task<TargetsReport> ReportAsync(int ownerId, string? month, DateTime? atUtc, bool canEdit, int? viewerAdminId = null, int? viewerStaffId = null, bool staffOnlyOwn = false)
    {
        var zone = await ZoneAsync(ownerId);
        var tz = AgencyTime.Info(zone);
        var now = TimeZoneInfo.ConvertTimeFromUtc(Utc(atUtc) ?? DateTime.UtcNow, tz);
        var today = now.Date;
        var m = ParseMonth(month, today);
        var dim = DateTime.DaysInMonth(m.Year, m.Month);
        var monthEnd = m.AddDays(dim - 1);
        var upTo = today < monthEnd ? today : monthEnd;

        var rows = await db.Set<SalesTarget>().AsNoTracking().Where(t => t.OwnerId == ownerId && t.Month == m).ToListAsync();
        if (staffOnlyOwn) rows = rows.Where(t => t.Kind != Staff || t.RefId == viewerStaffId).ToList();

        var evs = rows.Count == 0 || upTo < m ? [] : await SalesAsync(ownerId, tz, m, upTo);
        Dictionary<int, HashSet<int>> managerAgencies = [];
        var managerIds = rows.Where(t => t.Kind == Manager).Select(t => t.RefId).Distinct().ToList();
        if (ownerId == 0 && managerIds.Count > 0)
        {
            var ag = await db.Users.AsNoTracking().Where(u => u.Role == UserRole.Agent && u.AccountManagerId != null && managerIds.Contains(u.AccountManagerId!.Value))
                .Select(u => new { u.Id, M = u.AccountManagerId!.Value }).ToListAsync();
            managerAgencies = managerIds.ToDictionary(i => i, i => ag.Where(a => a.M == i).Select(a => a.Id).ToHashSet());
        }
        var staffIds = rows.Where(t => t.Kind == Staff).Select(t => t.RefId).Distinct().ToList();
        var staffEvs = ownerId > 0 && upTo >= m ? await StaffSalesAsync(ownerId, staffIds, tz, m, upTo) : [];

        var products = CategoryFields.MarketOrder.Select(c => new TargetOption((int)c, CategoryLabel(c), null)).ToList();
        List<TargetOption> people;
        if (ownerId == 0)
        {
            var loads = await db.Users.AsNoTracking().Where(u => u.Role == UserRole.Agent && u.AccountManagerId != null).GroupBy(u => u.AccountManagerId!.Value).Select(g => new { g.Key, N = g.Count() }).ToListAsync();
            people = (await db.Users.AsNoTracking().Where(u => u.Role == UserRole.Admin).OrderBy(u => u.FirstName).Select(u => new { u.Id, u.FirstName, u.LastName, u.Status }).ToListAsync())
                .Where(u => u.Status == AccountStatus.Active || managerIds.Contains(u.Id))
                .Select(u => new TargetOption(u.Id, $"{u.FirstName} {u.LastName}".Trim(), (loads.FirstOrDefault(l => l.Key == u.Id)?.N ?? 0) is var n1 && n1 == 1 ? "1 agency" : $"{n1} agencies")).ToList();
        }
        else
            people = (await db.StaffMembers.AsNoTracking().Where(s => s.AgencyId == ownerId).OrderBy(s => s.Name).Select(s => new { s.Id, s.Name, s.Role, s.Active }).ToListAsync())
                .Where(s => s.Active || staffIds.Contains(s.Id)).Where(s => !staffOnlyOwn || s.Id == viewerStaffId)
                .Select(s => new TargetOption(s.Id, s.Name, s.Role.ToString() + (s.Active ? "" : " · off"))).ToList();

        var home = ownerId == 0 ? "INR" : await db.Users.Where(u => u.Id == ownerId).Select(u => u.MarketCode).FirstOrDefaultAsync() switch { "AE" => "AED", "US" => "USD", _ => "INR" };
        var views = new List<TargetView>();
        foreach (var t in rows.OrderBy(t => t.Kind switch { Total => 0, Product => 1, _ => 2 }).ThenBy(t => t.Kind == Product ? Array.IndexOf(CategoryFields.MarketOrder, (InventoryCategory)t.RefId) : 0).ThenBy(t => t.RefId))
        {
            IEnumerable<Ev> sel = t.Kind switch
            {
                Product => evs.Where(e => (int)e.Category == t.RefId),
                Manager => managerAgencies.TryGetValue(t.RefId, out var set) ? evs.Where(e => set.Contains(e.SellerId) || (e.BuyerId > 0 && set.Contains(e.BuyerId))) : [],
                Staff => staffEvs.TryGetValue(t.RefId, out var se) ? se : [],
                _ => evs,
            };
            var mine = sel.Where(e => e.Currency == t.Currency).ToList();
            var (name, sub) = t.Kind switch
            {
                Product => (CategoryLabel((InventoryCategory)t.RefId), "Product"),
                Manager => (people.FirstOrDefault(p => p.Id == t.RefId)?.Name ?? $"Admin {t.RefId}", "Account manager · " + (managerAgencies.TryGetValue(t.RefId, out var s2) ? (s2.Count == 1 ? "1 agency" : $"{s2.Count} agencies") : "0 agencies")),
                Staff => (people.FirstOrDefault(p => p.Id == t.RefId)?.Name ?? $"Staff {t.RefId}", "Staff login"),
                _ => (ownerId == 0 ? "Whole platform" : "All my sales", "Overall"),
            };
            views.Add(new TargetView(t.Id, t.Kind, t.RefId, name, sub, m.ToString("yyyy-MM"), t.Currency, t.Note,
                t.ValueTarget is > 0 ? Pace("value", t.ValueTarget.Value, mine.Sum(e => e.Amount), m, today, t.Currency, t.AchievedValueAt) : null,
                t.CountTarget is > 0 ? Pace("count", t.CountTarget.Value, mine.Count, m, today, t.Currency, t.AchievedCountAt) : null,
                (t.Kind == Manager && t.RefId == viewerAdminId) || (t.Kind == Staff && t.RefId == viewerStaffId)));
        }
        var phase = today < m ? "upcoming" : today > monthEnd ? "past" : "current";
        return new TargetsReport(ownerId == 0 ? "admin" : "agency", m.ToString("yyyy-MM"), m.ToString("MMMM yyyy"), zone, now, phase == "current" ? today.Day : phase == "past" ? dim : 0, dim, phase,
            views, canEdit, home, Currencies.ToList(), products, people, ownerId == 0 ? "Account manager" : "Staff login", ownerId == 0 ? AdminRules : AgencyRules);
    }

    public static string CategoryLabel(InventoryCategory c) => c switch
    {
        InventoryCategory.Airline => "Flights", InventoryCategory.Hotel => "Hotels", InventoryCategory.AirportService => "Airport services", InventoryCategory.Activity => "Activities",
        InventoryCategory.Mice => "MICE", InventoryCategory.Event => "Events", InventoryCategory.Car => "Car & transfers", _ => c.ToString(),
    };

    /// <summary>Sets the month's targets: each item replaces the one with the same kind / ref / currency; an item with no value and no count removes it.
    /// Replace = targets of the month not in the list are removed (the screen sends the whole table).</summary>
    public async Task<int> SaveAsync(int ownerId, SaveTargetsRequest r, int byId, int? byStaffId)
    {
        var tz = AgencyTime.Info(await ZoneAsync(ownerId));
        var today = TimeZoneInfo.ConvertTimeFromUtc(DateTime.UtcNow, tz).Date;
        var m = ParseMonth(r.Month, today);
        if (m < new DateTime(today.Year, today.Month, 1).AddMonths(-1) || m > new DateTime(today.Year, today.Month, 1).AddMonths(12))
            throw new AppException("Targets can be set from last month up to 12 months ahead.");
        var kinds = ownerId == 0 ? new[] { Product, Manager, Total } : new[] { Product, Staff, Total };
        var admins = ownerId == 0 ? await db.Users.Where(u => u.Role == UserRole.Admin).Select(u => u.Id).ToListAsync() : [];
        var staff = ownerId > 0 ? await db.StaffMembers.Where(s => s.AgencyId == ownerId).Select(s => s.Id).ToListAsync() : [];
        var clean = new Dictionary<(string, int, string), TargetItem>();
        foreach (var it in r.Items ?? [])
        {
            var kind = (it.Kind ?? "").Trim().ToLowerInvariant();
            if (!kinds.Contains(kind)) throw new AppException(ownerId == 0 ? "Targets are per product, per account manager or overall." : "Targets are per product, per staff login or overall.");
            var refId = kind == Total ? 0 : it.RefId;
            if (kind == Product && !Enum.IsDefined(typeof(InventoryCategory), refId)) throw new AppException("Unknown product.");
            if (kind == Manager && !admins.Contains(refId)) throw new AppException("Pick an admin team member as the account manager.");
            if (kind == Staff && !staff.Contains(refId)) throw new AppException("Pick one of your staff logins.");
            var cur = (it.Currency ?? "INR").Trim().ToUpperInvariant();
            if (!Currencies.Contains(cur)) throw new AppException("Currency must be INR, AED or USD.");
            if (it.ValueTarget is < 0 or > 1_000_000_000_000m || it.CountTarget is < 0 or > 10_000_000) throw new AppException("Check the target numbers.");
            var note = string.IsNullOrWhiteSpace(it.Note) ? null : it.Note.Trim()[..Math.Min(300, it.Note.Trim().Length)];
            clean[(kind, refId, cur)] = it with { Kind = kind, RefId = refId, Currency = cur, Note = note, ValueTarget = it.ValueTarget is > 0 ? Math.Round(it.ValueTarget.Value, 2) : null, CountTarget = it.CountTarget is > 0 ? it.CountTarget : null };
        }
        var existing = await db.Set<SalesTarget>().Where(t => t.OwnerId == ownerId && t.Month == m).ToListAsync();
        var n = 0;
        foreach (var t in existing)
        {
            if (clean.TryGetValue((t.Kind, t.RefId, t.Currency), out var it))
            {
                if (it.ValueTarget == null && it.CountTarget == null) { db.Remove(t); continue; }
                if (t.ValueTarget != it.ValueTarget) { t.AchievedValueAt = null; t.ValueTarget = it.ValueTarget; }
                if (t.CountTarget != it.CountTarget) { t.AchievedCountAt = null; t.CountTarget = it.CountTarget; }
                t.Note = it.Note; t.UpdatedAt = DateTime.UtcNow; t.CreatedById = byId; t.CreatedByStaffId = byStaffId; n++;
                clean.Remove((t.Kind, t.RefId, t.Currency));
            }
            else if (r.Replace) db.Remove(t);
        }
        foreach (var it in clean.Values.Where(x => x.ValueTarget != null || x.CountTarget != null))
        {
            db.Add(new SalesTarget { OwnerId = ownerId, Month = m, Kind = it.Kind, RefId = it.RefId, Currency = it.Currency!, ValueTarget = it.ValueTarget, CountTarget = it.CountTarget, Note = it.Note, CreatedById = byId, CreatedByStaffId = byStaffId });
            n++;
        }
        await db.SaveChangesAsync();
        return n;
    }

    /// <summary>Copies a month's targets into another month (targets already set there are kept).</summary>
    public async Task<int> CopyAsync(int ownerId, string? from, string? to, int byId, int? byStaffId)
    {
        var tz = AgencyTime.Info(await ZoneAsync(ownerId));
        var today = TimeZoneInfo.ConvertTimeFromUtc(DateTime.UtcNow, tz).Date;
        var t = ParseMonth(to, today);
        var f = from is { Length: >= 7 } ? ParseMonth(from, today) : t.AddMonths(-1);
        if (f == t) throw new AppException("Pick a different month to copy from.");
        if (t < new DateTime(today.Year, today.Month, 1).AddMonths(-1) || t > new DateTime(today.Year, today.Month, 1).AddMonths(12))
            throw new AppException("Targets can be set from last month up to 12 months ahead.");
        var src = await db.Set<SalesTarget>().AsNoTracking().Where(x => x.OwnerId == ownerId && x.Month == f).ToListAsync();
        if (src.Count == 0) throw new AppException($"No targets in {f:MMMM yyyy} to copy.");
        var have = (await db.Set<SalesTarget>().AsNoTracking().Where(x => x.OwnerId == ownerId && x.Month == t).Select(x => new { x.Kind, x.RefId, x.Currency }).ToListAsync())
            .Select(x => (x.Kind, x.RefId, x.Currency)).ToHashSet();
        var n = 0;
        foreach (var s in src.Where(s => !have.Contains((s.Kind, s.RefId, s.Currency))))
        {
            db.Add(new SalesTarget { OwnerId = ownerId, Month = t, Kind = s.Kind, RefId = s.RefId, Currency = s.Currency, ValueTarget = s.ValueTarget, CountTarget = s.CountTarget, Note = s.Note, CreatedById = byId, CreatedByStaffId = byStaffId });
            n++;
        }
        await db.SaveChangesAsync();
        return n;
    }
}

/// <summary>Target alerts (bell + email group "Sales targets"): achieved (once per target and measure), behind pace (once a day from 11:00
/// local, one message per person listing every target behind) and the Monday 09:00 weekly summary (Super admins: every MP4 target;
/// agencies: their own).</summary>
public static class SalesTargetAlerts
{
    public record Result(int Achieved, int Behind, int Weekly);

    public static async Task<Result> RunAsync(SalesTargetService svc, AppDbContext db, NotificationService notify, MessageQueue queue, DateTime? atUtc = null, bool weeklyNow = false)
    {
        var nowUtc = SalesTargetService.Utc(atUtc) ?? DateTime.UtcNow;
        var monthsAround = new[] { nowUtc.AddDays(-2), nowUtc, nowUtc.AddDays(2) }.Select(d => new DateTime(d.Year, d.Month, 1)).Distinct().ToList();
        var owners = await db.Set<SalesTarget>().AsNoTracking().Where(t => monthsAround.Contains(t.Month)).Select(t => t.OwnerId).Distinct().ToListAsync();
        var superAdmins = await db.Users.Where(u => u.Role == UserRole.Admin && u.Status == AccountStatus.Active && (u.AdminRole == null || u.AdminRole == AdminRole.SuperAdmin)).Select(u => u.Id).ToListAsync();
        int achieved = 0, behind = 0, weekly = 0;
        foreach (var owner in owners)
        {
            if (owner > 0 && !await db.Users.AnyAsync(u => u.Id == owner && u.Role == UserRole.Agent && u.Status == AccountStatus.Active)) continue;
            var r = await svc.ReportAsync(owner, null, nowUtc, false);
            if (r.Phase != "current") continue;
            var rows = await db.Set<SalesTarget>().Where(t => t.OwnerId == owner && t.Month == new DateTime(r.Now.Year, r.Now.Month, 1)).ToDictionaryAsync(t => t.Id);
            var link = owner == 0 ? "/admin/targets" : "/app/targets";
            var behindBy = new Dictionary<int, List<string>>(); // recipient (user id; -staffId for a staff login) → lines
            void Behind(int who, string line) { if (!behindBy.TryGetValue(who, out var l)) behindBy[who] = l = []; l.Add(line); }
            foreach (var v in r.Targets)
            {
                if (!rows.TryGetValue(v.Id, out var t)) continue;
                var who = Recipients(owner, v, superAdmins);
                foreach (var p in new[] { v.Value, v.Count })
                {
                    if (p is not { Status: "achieved" }) continue;
                    var stamped = p.Measure == "value" ? t.AchievedValueAt : t.AchievedCountAt;
                    if (stamped != null) continue;
                    if (p.Measure == "value") t.AchievedValueAt = nowUtc; else t.AchievedCountAt = nowUtc;
                    var what = p.Measure == "value" ? $"{v.Currency} {p.Actual:N0} of {v.Currency} {p.Target:N0}" : $"{p.Actual:0} of {p.Target:0} bookings";
                    var title = $"Target achieved: {v.Name}";
                    var msg = $"{v.Name} ({r.MonthLabel}) reached its {(p.Measure == "value" ? "sales" : "bookings")} target on day {r.Day}: {what}.";
                    await Tell(db, notify, queue, owner, who, "target.achieved", title, msg, link);
                    achieved++;
                }
                if (r.Now.Hour >= 11 && t.BehindAlertOn != r.Now.Date)
                {
                    var lines = new[] { v.Value, v.Count }.Where(p => p is { Status: "push" }).Select(p => $"{v.Name} ({(p!.Measure == "value" ? "sales" : "bookings")}): {p.Pct:0}% done on day {r.Day} of {r.DaysInMonth}; {p.Text}").ToList();
                    if (lines.Count > 0)
                    {
                        t.BehindAlertOn = r.Now.Date;
                        foreach (var w in who) foreach (var l in lines) Behind(w, l);
                        behind++;
                    }
                }
            }
            await db.SaveChangesAsync();
            foreach (var (w, lines) in behindBy)
                await Tell(db, notify, queue, owner, [w], "target.behind", lines.Count == 1 ? "Push needed: behind the sales target" : $"Push needed: {lines.Count} targets behind pace",
                    string.Join(" ", lines.Take(8)) + (lines.Count > 8 ? $" And {lines.Count - 8} more." : ""), link);
            await db.SaveChangesAsync(); // the bell notifications are saved with the caller's SaveChanges

            // Weekly summary: Monday from 09:00 on the owner's clock, once.
            var key = $"target.weekly.{owner}";
            var last = await db.SiteSettings.Where(x => x.Key == key).Select(x => x.Value).FirstOrDefaultAsync();
            if ((weeklyNow || (r.Now.DayOfWeek == DayOfWeek.Monday && r.Now.Hour >= 9)) && last != r.Now.ToString("yyyy-MM-dd") && r.Targets.Count > 0)
            {
                var lines = r.Targets.SelectMany(v => new[] { v.Value, v.Count }.Where(p => p != null).Select(p =>
                    $"• {v.Name}{(v.Kind == "manager" ? " (account manager)" : v.Kind == "staff" ? " (staff)" : "")}, {(p!.Measure == "value" ? $"sales {v.Currency} {p.Actual:N0} / {p.Target:N0}" : $"bookings {p.Actual:0} / {p.Target:0}")} ({p.Pct:0}%): {p.Label}")).ToList();
                var counts = r.Targets.SelectMany(v => new[] { v.Value, v.Count }).Where(p => p != null).GroupBy(p => p!.Status).ToDictionary(g => g.Key, g => g.Count());
                var head = $"{r.MonthLabel}, day {r.Day} of {r.DaysInMonth}: {counts.GetValueOrDefault("achieved")} achieved, {counts.GetValueOrDefault("control")} in control, {counts.GetValueOrDefault("push")} behind.";
                var body = head + "\n\n" + string.Join("\n", lines);
                foreach (var to in owner == 0 ? superAdmins : [owner]) await notify.NotifyAsync(to, "target.weekly", $"Weekly sales targets: {r.MonthLabel}", body, link);
                var row = await db.SiteSettings.FirstOrDefaultAsync(x => x.Key == key);
                if (row == null) db.SiteSettings.Add(new SiteSetting { Key = key, Value = r.Now.ToString("yyyy-MM-dd") }); else row.Value = r.Now.ToString("yyyy-MM-dd");
                await db.SaveChangesAsync();
                weekly++;
            }
        }
        return new Result(achieved, behind, weekly);
    }

    /// <summary>Who hears about a target: MP4 product / overall = Super admins; a manager target = that manager; agency targets = the agency
    /// owner; a staff target = the owner and the staff login (negative id = staff, by email).</summary>
    private static List<int> Recipients(int owner, TargetView v, List<int> superAdmins) => owner == 0
        ? (v.Kind == SalesTargetService.Manager ? [v.RefId] : superAdmins)
        : (v.Kind == SalesTargetService.Staff ? [owner, -v.RefId] : [owner]);

    private static async Task Tell(AppDbContext db, NotificationService notify, MessageQueue queue, int owner, IEnumerable<int> who, string type, string title, string msg, string link)
    {
        foreach (var w in who.Distinct())
        {
            if (w > 0) { await notify.NotifyAsync(w, type, title, msg, link); continue; }
            // A staff login works in the agency's login (the bell is the agency's): an email to the staff member.
            if (!MailRules.EmailOn(type)) continue;
            var s = await db.StaffMembers.AsNoTracking().Where(x => x.Id == -w && x.AgencyId == owner && x.Active).Select(x => new { x.Name, x.Email }).FirstOrDefaultAsync();
            if (s == null || string.IsNullOrWhiteSpace(s.Email)) continue;
            var agency = await db.Users.AsNoTracking().Where(u => u.Id == owner).Select(u => u.AgencyName).FirstAsync();
            queue.Enqueue(new OutgoingMessage("email", s.Email, $"{title} | {agency}", $"Hello {s.Name},\n\n{msg}\n\nSee it on Marketplace4Travel → Sales targets.", null, false, owner));
        }
    }
}

/// <summary>Checks the targets every 30 minutes (once-only job in cluster mode).</summary>
public class SalesTargetJob(IServiceScopeFactory scopes, ILogger<SalesTargetJob> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        try { await Task.Delay(TimeSpan.FromMinutes(3), ct); } catch { return; }
        while (!ct.IsCancellationRequested)
        {
            try
            {
                using var scope = scopes.CreateScope();
                var sp = scope.ServiceProvider;
                var r = await SalesTargetAlerts.RunAsync(sp.GetRequiredService<SalesTargetService>(), sp.GetRequiredService<AppDbContext>(), sp.GetRequiredService<NotificationService>(), sp.GetRequiredService<MessageQueue>());
                if (r.Achieved + r.Behind + r.Weekly > 0) log.LogInformation("Sales targets: {A} achieved, {B} behind, {W} weekly", r.Achieved, r.Behind, r.Weekly);
            }
            catch (Exception ex) { log.LogWarning(ex, "Sales target alerts failed"); }
            try { await Task.Delay(TimeSpan.FromMinutes(30), ct); } catch { return; }
        }
    }
}

[ApiController]
[Authorize(Roles = nameof(UserRole.Admin))]
[Route("api/admin/targets")]
public class AdminTargetsController(SalesTargetService svc, AppDbContext db, NotificationService notify, MessageQueue queue) : ControllerBase
{
    private async Task<AdminRole> RoleAsync() => await db.Users.Where(u => u.Id == User.UserId()).Select(u => u.AdminRole).FirstOrDefaultAsync() ?? AdminRole.SuperAdmin;
    /// <summary>Super admin and Finance set MP4's targets; others see them.</summary>
    private async Task<bool> CanEditAsync() => await RoleAsync() is AdminRole.SuperAdmin or AdminRole.Finance;
    private async Task<DateTime?> AtAsync(DateTime? at) => at != null && await RoleAsync() == AdminRole.SuperAdmin ? at : null;

    /// <summary>MP4's targets for a month (yyyy-MM). mine = only my own account-manager target. at = the clock (Super admin, tests).</summary>
    [HttpGet]
    public async Task<TargetsReport> Get([FromQuery] string? month, [FromQuery] bool mine, [FromQuery] DateTime? at)
    {
        var r = await svc.ReportAsync(0, month, await AtAsync(at), await CanEditAsync(), User.UserId());
        return mine ? r with { Targets = r.Targets.Where(t => t.Mine).ToList() } : r;
    }

    [HttpPut]
    public async Task<object> Save(SaveTargetsRequest r)
    {
        if (!await CanEditAsync()) throw new AppException("Only a Super admin or Finance admin can set targets.", 403);
        var n = await svc.SaveAsync(0, r, User.UserId(), null);
        return new { message = $"Targets saved ({n}).", saved = n };
    }

    [HttpPost("copy")]
    public async Task<object> Copy([FromQuery] string? from, [FromQuery] string? to)
    {
        if (!await CanEditAsync()) throw new AppException("Only a Super admin or Finance admin can set targets.", 403);
        var n = await svc.CopyAsync(0, from, to, User.UserId(), null);
        return new { message = $"{n} target(s) copied.", copied = n };
    }

    /// <summary>An agency's own targets (read only; Super admin may pass at).</summary>
    [HttpGet("agency/{id:int}")]
    public async Task<TargetsReport> Agency(int id, [FromQuery] string? month, [FromQuery] DateTime? at)
    {
        if (!await db.Users.AnyAsync(u => u.Id == id && u.Role == UserRole.Agent)) throw new AppException("Agency not found.", 404);
        return await svc.ReportAsync(id, month, await AtAsync(at), false);
    }

    /// <summary>Runs the target alerts now (Super admin): achieved, behind pace and (weekly=true) the weekly summary. at = the clock.</summary>
    [HttpPost("run")]
    public async Task<object> Run([FromQuery] DateTime? at, [FromQuery] bool weekly)
    {
        await SuperAdminOnly.CheckAsync(db, User);
        var r = await SalesTargetAlerts.RunAsync(svc, db, notify, queue, at, weekly);
        return new { message = $"{r.Achieved} achieved, {r.Behind} behind pace, {r.Weekly} weekly summary(ies).", r.Achieved, r.Behind, r.Weekly };
    }
}

[ApiController]
[Authorize]
[Route("api/targets")]
public class TargetsController(SalesTargetService svc) : ControllerBase
{
    private void Agent() { if (!User.IsInRole(nameof(UserRole.Agent))) throw new AppException("Not available.", 403); }
    /// <summary>The agency owner and Manager staff set targets; Staff and Read-only see the agency's targets and their own.</summary>
    private bool CanEdit => User.StaffRoleOf() is null or StaffRole.Manager;

    [HttpGet]
    public Task<TargetsReport> Get([FromQuery] string? month)
    {
        Agent();
        return svc.ReportAsync(User.UserId(), month, null, CanEdit, null, User.StaffId(), staffOnlyOwn: !CanEdit);
    }

    [HttpPut]
    public async Task<object> Save(SaveTargetsRequest r)
    {
        Agent();
        if (!CanEdit) throw new AppException("Only the agency owner or a Manager can set targets.", 403);
        var n = await svc.SaveAsync(User.UserId(), r, User.UserId(), User.StaffId());
        return new { message = $"Targets saved ({n}).", saved = n };
    }

    [HttpPost("copy")]
    public async Task<object> Copy([FromQuery] string? from, [FromQuery] string? to)
    {
        Agent();
        if (!CanEdit) throw new AppException("Only the agency owner or a Manager can set targets.", 403);
        var n = await svc.CopyAsync(User.UserId(), from, to, User.UserId(), User.StaffId());
        return new { message = $"{n} target(s) copied.", copied = n };
    }
}
