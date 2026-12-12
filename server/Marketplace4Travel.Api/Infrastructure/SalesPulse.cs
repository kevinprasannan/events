using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

// Sales pulse (owner, 26 Nov 2026: "yesterday highest sale, record sale or low sale, below average or moving based low; if I see today at 12,
// the average sale till 12, good or bad ... all levels ... seller wise ... inventory view count"; chose a tab on Overview / Dashboard and its
// own page, confirmed sales as the main figure with bookings made as a second line, and every level: MP4 admin (whole platform), sellers (own
// sales), buyers (own purchases), agency website / API sales).
// Days run on the viewer's clock: India time for MP4 admin, the agency's work clock for agencies. Sales are counted on the day they were
// confirmed (a later cancellation doesn't move them); "bookings made" on the day they were created. Listing views come from ListingStats (UTC days).

public record PulseDay(DateTime Day, decimal Value, int Count, decimal MadeValue, int Made);
public record PulseHour(int Hour, decimal? Today, decimal Usual);
public record PulseVerdict(string Key, string Label, string Tone, string Text);
public record PulseRow(string Key, string Name, string? Sub, decimal Today, decimal Yesterday, decimal Last7, decimal Prev7, decimal Avg30, int Count30,
    double? Trend, int? Views7, int? ViewsToday, int? Quotes7, int? Bookings30, string? Link, string? Change = null, decimal Base7 = 0);
/// <summary>Requests & fulfilment (owner, 26 Nov 2026: "instant, offline, request, how much fulfilled, product request, count these all"):
/// bookings made in the period by the listing's booking mode and where they stand now.</summary>
public record PulseModeStat(string Mode, string Label, int Made, int Instant, int Confirmed, int Ticketed, int Waiting, int Rejected, int Expired, int Cancelled,
    double? ConfirmedPct, double? TicketedPct, double? AvgAnswerHours);
/// <summary>Product requests in the period. Buyers / admin: raised, with offers, deals; sellers: offers sent, won, lost.</summary>
public record PulsePreqStat(int Raised, int WithOffers, int Offers, int Deals, int Open, int Cancelled, int Expired, double? DealPct,
    int? Offered = null, int? Won = null, int? Lost = null, int? Declined = null, int? StillOpen = null);
public record PulsePeriod(string Key, string Label, List<PulseModeStat> Modes, PulseModeStat Total, PulsePreqStat Preq);
/// <summary>A sudden change: kind peak / drop / quiet / burst; level today / yesterday / hour / seller / product / listing / supplier.</summary>
public record PulseChange(string Kind, string Level, string Name, string Text, string Tone, string Key, int? Id);
/// <summary>Sudden peak / drop rules (Admin → Sales pulse → Sudden-change settings; SiteSettings pulse.settings).</summary>
public record PulseSettings
{
    public bool Labels { get; init; } = true;
    /// <summary>Peak = at least this many times the usual (7-day average, or the usual by this hour today).</summary>
    public decimal PeakX { get; init; } = 2m;
    /// <summary>Drop = this share of the usual or less.</summary>
    public decimal DropX { get; init; } = 0.5m;
    /// <summary>The usual must be at least this much a day (per currency) before a peak / drop is called, so small sellers don't trigger it.</summary>
    public Dictionary<string, decimal> MinDaily { get; init; } = new() { ["INR"] = 5000, ["AED"] = 250, ["USD"] = 100 };
    /// <summary>Gone quiet: at least QuietMinSales sales in 30 days and none for the last QuietDays days (and none today).</summary>
    public int QuietDays { get; init; } = 2;
    public int QuietMinSales { get; init; } = 10;
    /// <summary>Sudden hour: at least HourMinBookings bookings made in one hour and HourX times the usual for that hour.</summary>
    public int HourMinBookings { get; init; } = 5;
    public decimal HourX { get; init; } = 3m;
    /// <summary>Today's drop is judged only from this hour (local); a peak any time.</summary>
    public int TodayFromHour { get; init; } = 14;
    public bool AlertAdmins { get; init; } = true;
    public bool AlertSellerChanges { get; init; } = true;
    public bool AlertAgencies { get; init; } = true;
    /// <summary>Daily sales report (27 Nov 2026) to selling agencies and MP4 admins at this hour of their own clock (email, bell, WhatsApp add-on).</summary>
    public bool DailyReport { get; init; }
    public int DailyHour { get; init; } = 21;
    /// <summary>Weekly sales analysis, Monday from 09:00: last week against the week before, best product / seller / day.</summary>
    public bool WeeklyAnalysis { get; init; }
}
public record PulseListingViews(int Id, string Title, string Category, string? Seller, int ViewsToday, int Views7, int Views30, int Quotes7, int Bookings30, double? LookToBook);
public record PulseReport(
    string Scope, string Zone, string ZoneName, DateTime Now, string Currency, List<string> Currencies, string Channel, List<string> Channels, string? Filter,
    decimal TodayValue, int TodayCount, decimal TodayMadeValue, int TodayMade, decimal UsualByNow, decimal UsualSameWeekday, decimal UsualFullDay, decimal Projected,
    PulseVerdict Today,
    DateTime YesterdayDate, decimal YesterdayValue, int YesterdayCount, decimal YesterdayMadeValue, int YesterdayMade,
    decimal Avg30, decimal Ma7, decimal SameWeekdayAvg, decimal Record, DateTime? RecordDate, decimal? Lowest30, DateTime? LowestDate,
    List<PulseVerdict> Yesterday, List<PulseDay> Days, List<PulseHour> Hours, List<PulseDay> BestDays,
    List<PulseRow> ByChannel, List<PulseRow> ByProduct, List<PulseRow> ByParty, string PartyLabel,
    int ViewsToday, int Views7, int Views30, int Quotes7, List<PulseListingViews> Listings, List<PulseChange> Changes, PulseSettings Rules, List<PulsePeriod> Fulfilment);

/// <summary>Leaderboard (owner, 26 Nov 2026: "weekly & monthly leaderboard"; chose sellers, buyers and listings, MP4 admin only,
/// calendar week (Monday on) and month with the rank change against the period before, to the same day).</summary>
public record LeaderRow(int Rank, int Id, string Name, string? Sub, decimal Value, int Count, double Share, int? PrevRank, int? Move, decimal PrevValue, double? Change, int? SellerId = null);
public record LeaderBoard(string Key, string Label, DateTime From, DateTime To, string CompareLabel, DateTime PrevFrom, DateTime PrevTo, string Currency, List<string> Currencies,
    decimal Total, int Count, decimal PrevTotal, int ActiveSellers, int ActiveBuyers, List<LeaderRow> Sellers, List<LeaderRow> Buyers, List<LeaderRow> Listings);

public class SalesPulseService(AppDbContext db)
{
    public const string Market = "market", Site = "site", InHouse = "inhouse", All = "all";

    private sealed record Ev(int Id, DateTime Created, DateTime? Confirmed, decimal Amount, string Currency, int SellerId, int BuyerId,
        InventoryCategory Category, int InventoryId, string Channel, bool Live);

    public sealed record Viewer(string Scope, int AgencyId, string Zone);

    public const string SettingsKey = "pulse.settings";
    public async Task<PulseSettings> SettingsAsync()
    {
        var raw = await db.SiteSettings.AsNoTracking().Where(x => x.Key == SettingsKey).Select(x => x.Value).FirstOrDefaultAsync();
        try { return raw == null ? new PulseSettings() : Json.Deserialize<PulseSettings>(raw) ?? new PulseSettings(); } catch { return new PulseSettings(); }
    }
    /// <summary>For the alert job: the changes, whether or not the screen shows the labels.</summary>
    public async Task<(PulseReport Report, List<PulseChange> Changes)> ChangesAsync(Viewer v, string currency)
    {
        var r = await ReportAsync(v, currency, All, null, forAlerts: true);
        return (r, r.Changes);
    }
    public async Task<PulseSettings> SaveSettingsAsync(PulseSettings v)
    {
        if (v.PeakX is < 1.1m or > 20 || v.DropX is < 0.05m or > 0.95m || v.QuietDays is < 1 or > 30 || v.QuietMinSales is < 1 or > 1000
            || v.HourMinBookings is < 1 or > 1000 || v.HourX is < 1.1m or > 50 || v.TodayFromHour is < 0 or > 23 || (v.MinDaily ?? []).Values.Any(x => x < 0) || v.DailyHour is < 0 or > 23)
            throw new AppException("Check the numbers: peak 1.1 to 20 times, drop 5% to 95%, quiet 1 to 30 days.");
        var clean = v with { MinDaily = (v.MinDaily ?? []).Where(kv => kv.Key is { Length: 3 }).ToDictionary(kv => kv.Key.ToUpperInvariant(), kv => kv.Value) };
        var row = await db.SiteSettings.FirstOrDefaultAsync(x => x.Key == SettingsKey);
        if (row == null) db.SiteSettings.Add(new SiteSetting { Key = SettingsKey, Value = Json.Serialize(clean) }); else row.Value = Json.Serialize(clean);
        await db.SaveChangesAsync();
        return clean;
    }

    public async Task<PulseReport> ReportAsync(Viewer v, string? currency, string? channel, int? partyId, bool forAlerts = false)
    {
        var rules = await SettingsAsync();
        var tz = AgencyTime.Info(v.Zone);
        var nowUtc = DateTime.UtcNow;
        var nowLocal = TimeZoneInfo.ConvertTimeFromUtc(nowUtc, tz);
        var today = nowLocal.Date;
        var sinceUtc = nowUtc.AddDays(-400);

        // ---- the events: bookings (marketplace / in-house) and website / API orders ----
        var bq = db.Bookings.AsNoTracking().Where(b => b.CreatedAt >= sinceUtc || (b.ConfirmedAt != null && b.ConfirmedAt >= sinceUtc));
        bq = v.Scope switch
        {
            "sell" => bq.Where(b => b.SellerId == v.AgencyId),
            "buy" => bq.Where(b => b.BuyerId == v.AgencyId && b.Source == BookingSource.Network),
            _ => bq,
        };
        var bookings = await bq.Select(b => new
        {
            b.Id, b.CreatedAt, b.ConfirmedAt, b.TotalAmount, b.Currency, b.SellerId, b.BuyerId, b.Inventory.Category, b.InventoryId, b.Source, b.Status, b.UpstreamBookingId,
        }).ToListAsync();
        // Website / API orders carry their own booking; that booking is counted under "Website & API", not twice.
        var oq = db.ChannelOrders.AsNoTracking().Where(o => o.CreatedAt >= sinceUtc);
        if (v.Scope == "sell") oq = oq.Where(o => o.OwnerId == v.AgencyId);
        var orders = v.Scope == "buy" ? [] : await oq.Select(o => new
        {
            o.Id, o.CreatedAt, o.Paid, o.PaidAt, o.CancelledAt, o.TotalAmount, o.Currency, o.OwnerId, o.Inventory.Category, o.InventoryId, o.BookingId,
            BStatus = o.Booking != null ? (BookingStatus?)o.Booking.Status : null, BConfirmed = o.Booking != null ? o.Booking.ConfirmedAt : null,
        }).ToListAsync();
        var orderBookings = orders.Where(o => o.BookingId != null).Select(o => o.BookingId!.Value).ToHashSet();
        // Platform totals: a resale chain is one sale to the end buyer (the legs up the chain are the resellers' purchases).
        var upstreamLegs = v.Scope == "admin" ? bookings.Where(b => b.UpstreamBookingId != null).Select(b => b.UpstreamBookingId!.Value).ToHashSet() : [];

        var evs = new List<Ev>();
        foreach (var b in bookings)
        {
            if (orderBookings.Contains(b.Id) || upstreamLegs.Contains(b.Id)) continue;
            var ch = b.Source == BookingSource.InHouse ? InHouse : Market;
            if (v.Scope == "buy") ch = Market;
            var confirmed = b.ConfirmedAt != null && b.Status != BookingStatus.Rejected ? b.ConfirmedAt : null;
            evs.Add(new Ev(b.Id, b.CreatedAt, confirmed, b.TotalAmount, b.Currency, b.SellerId, b.BuyerId, b.Category, b.InventoryId, ch, b.Status != BookingStatus.Rejected));
        }
        foreach (var o in orders)
        {
            DateTime? confirmed = o.BConfirmed ?? (o.Paid ? o.PaidAt ?? o.CreatedAt : null);
            if (o.BStatus == BookingStatus.Rejected) confirmed = null;
            evs.Add(new Ev(-o.Id, o.CreatedAt, confirmed, o.TotalAmount, o.Currency, o.OwnerId, 0, o.Category, o.InventoryId, Site, o.BStatus != BookingStatus.Rejected));
        }

        // ---- currency, channel and the drill-down filter ----
        var currencies = evs.GroupBy(e => e.Currency).OrderByDescending(g => g.Count()).Select(g => g.Key).ToList();
        var homeCur = v.Scope == "admin" ? "INR" : await db.Users.Where(u => u.Id == v.AgencyId).Select(u => u.MarketCode).FirstOrDefaultAsync() switch { "AE" => "AED", "US" => "USD", _ => "INR" };
        if (!currencies.Contains(homeCur)) currencies.Insert(0, homeCur);
        var cur = currency is { Length: 3 } c && currencies.Contains(c.ToUpperInvariant()) ? c.ToUpperInvariant() : (currencies.Contains(homeCur) && evs.Any(e => e.Currency == homeCur) ? homeCur : currencies[0]);
        var channels = v.Scope == "buy" ? new List<string> { All } : new List<string> { All, Market, Site, InHouse };
        var chosen = channels.Contains(channel ?? "") ? channel! : All;
        string? filterName = null;
        IEnumerable<Ev> sel = evs.Where(e => e.Currency == cur && (chosen == All || e.Channel == chosen));
        if (partyId is int pid && pid > 0)
        {
            sel = v.Scope switch { "buy" => sel.Where(e => e.SellerId == pid), "admin" => sel.Where(e => e.SellerId == pid), _ => sel.Where(e => e.InventoryId == pid) };
            filterName = v.Scope == "sell"
                ? await db.Inventories.Where(i => i.Id == pid).Select(i => i.Title).FirstOrDefaultAsync()
                : await db.Users.Where(u => u.Id == pid).Select(u => u.AgencyName).FirstOrDefaultAsync();
        }
        var list = sel.ToList();
        var min = rules.MinDaily.GetValueOrDefault(cur);

        DateTime L(DateTime utc) => TimeZoneInfo.ConvertTimeFromUtc(DateTime.SpecifyKind(utc, DateTimeKind.Utc), tz);
        var conf = list.Where(e => e.Confirmed != null).Select(e => (At: L(e.Confirmed!.Value), e)).ToList();
        var made = list.Where(e => e.Live).Select(e => (At: L(e.Created), e)).ToList();

        // ---- days (365 back) ----
        var start = today.AddDays(-364);
        var byDay = conf.Where(x => x.At.Date >= start).GroupBy(x => x.At.Date).ToDictionary(g => g.Key, g => (V: g.Sum(x => x.e.Amount), N: g.Count()));
        var madeDay = made.Where(x => x.At.Date >= start).GroupBy(x => x.At.Date).ToDictionary(g => g.Key, g => (V: g.Sum(x => x.e.Amount), N: g.Count()));
        // The series starts at the first day with any activity (so a new agency isn't compared with months of zeros).
        var first = conf.Select(x => x.At.Date).Concat(made.Select(x => x.At.Date)).Where(d => d >= start).DefaultIfEmpty(today).Min();
        var days = new List<PulseDay>();
        for (var d = start; d <= today; d = d.AddDays(1))
        {
            if (d < first) continue;
            byDay.TryGetValue(d, out var s); madeDay.TryGetValue(d, out var m);
            days.Add(new PulseDay(d, s.V, s.N, m.V, m.N));
        }
        var past = days.Where(d => d.Day < today).ToList();
        decimal Avg(IEnumerable<PulseDay> x) { var a = x.ToList(); return a.Count == 0 ? 0 : Math.Round(a.Average(d => d.Value), 2); }

        var yDate = today.AddDays(-1);
        var y = days.FirstOrDefault(d => d.Day == yDate) ?? new PulseDay(yDate, 0, 0, 0, 0);
        var before = past.Where(d => d.Day < yDate).ToList();
        var avg30 = Avg(before.Where(d => d.Day >= yDate.AddDays(-30)));
        var ma7 = Avg(before.Where(d => d.Day >= yDate.AddDays(-7)));
        var sameWd = Avg(before.Where(d => d.Day.DayOfWeek == yDate.DayOfWeek && d.Day >= yDate.AddDays(-28)));
        var recordDay = past.Where(d => d.Value > 0).OrderByDescending(d => d.Value).ThenByDescending(d => d.Day).FirstOrDefault();
        var prevRecord = before.Where(d => d.Value > 0).Select(d => d.Value).DefaultIfEmpty(0).Max();
        var last30 = past.Where(d => d.Day >= today.AddDays(-30)).ToList();
        var lowest = last30.Count >= 7 ? last30.OrderBy(d => d.Value).ThenByDescending(d => d.Day).First() : null;

        // ---- yesterday's verdicts ----
        var yv = new List<PulseVerdict>();
        if (y.Value > 0 && y.Value >= prevRecord && before.Count >= 7)
            yv.Add(new("record", "Record day", "green", $"Highest day so far (the previous best was {prevRecord:N0} {cur})."));
        if (before.Count >= 3)
        {
            yv.Add(Compare("avg", "the 30-day average", y.Value, avg30, cur));
            yv.Add(Compare("ma7", "the 7-day moving average", y.Value, ma7, cur));
            if (sameWd > 0) yv.Add(Compare("weekday", $"an average {yDate:dddd}", y.Value, sameWd, cur));
        }
        else yv.Add(new("new", "Not enough days yet", "slate", "Good / bad needs a few days of sales to compare with."));
        if (lowest != null && lowest.Day == yDate && avg30 > 0) yv.Add(new("lowest", "Lowest in 30 days", "red", "The weakest day of the last 30."));

        // ---- today against the usual by this time ----
        var tod = nowLocal - today;
        var todayEvents = conf.Where(x => x.At.Date == today).ToList();
        var todayValue = todayEvents.Sum(x => x.e.Amount);
        var todayMade = made.Where(x => x.At.Date == today).ToList();
        var lookback = Enumerable.Range(1, 28).Select(i => today.AddDays(-i)).Where(d => d >= first).ToList();
        decimal ByTime(DateTime day, TimeSpan upTo) => conf.Where(x => x.At.Date == day && x.At - day <= upTo).Sum(x => x.e.Amount);
        var usualByNow = lookback.Count == 0 ? 0 : Math.Round(lookback.Average(d => ByTime(d, tod)), 2);
        var sameWdDays = lookback.Where(d => d.DayOfWeek == today.DayOfWeek).ToList();
        var usualWd = sameWdDays.Count == 0 ? 0 : Math.Round(sameWdDays.Average(d => ByTime(d, tod)), 2);
        var usualFull = lookback.Count == 0 ? 0 : Math.Round(lookback.Average(d => days.FirstOrDefault(x => x.Day == d)?.Value ?? 0), 2);
        var projected = Math.Max(todayValue, Math.Round(todayValue + Math.Max(0, usualFull - usualByNow), 2));
        PulseVerdict tv;
        if (lookback.Count < 3) tv = new("new", "Not enough days yet", "slate", "Good / bad needs a few days of sales to compare with.");
        else if (usualByNow <= 0 && todayValue <= 0) tv = new("quiet", "Quiet as usual", "slate", $"Usually nothing is sold by {nowLocal:HH:mm} either.");
        else if (usualByNow <= 0) tv = new("good", "Good", "green", $"Sales already, when usually there are none by {nowLocal:HH:mm}.");
        else
        {
            var r = (double)(todayValue / usualByNow);
            tv = r >= 1.2 ? new("verygood", "Very good", "green", $"{Pct(r)} above the usual by {nowLocal:HH:mm}.")
               : r >= 1.0 ? new("good", "Good", "green", $"{Pct(r)} above the usual by {nowLocal:HH:mm}.")
               : r >= 0.8 ? new("bitlow", "A little low", "amber", $"{Pct(r)} below the usual by {nowLocal:HH:mm}.")
               : new("low", "Low", "red", $"{Pct(r)} below the usual by {nowLocal:HH:mm}.");
        }

        // ---- the hour curve: today so far against the usual, cumulative ----
        var hours = new List<PulseHour>();
        for (var h = 1; h <= 24; h++)
        {
            var upTo = TimeSpan.FromHours(h);
            var usual = lookback.Count == 0 ? 0 : Math.Round(lookback.Average(d => ByTime(d, upTo)), 2);
            decimal? t = upTo - TimeSpan.FromHours(1) <= tod ? todayEvents.Where(x => x.At - today <= upTo).Sum(x => x.e.Amount) : null;
            hours.Add(new PulseHour(h, t, usual));
        }

        // ---- breakdowns ----
        PulseRow Row(string key, string name, string? sub, IEnumerable<(DateTime At, Ev e)> xs, string? link)
        {
            var a = xs.ToList();
            decimal Sum(DateTime from, DateTime to) => a.Where(x => x.At.Date >= from && x.At.Date <= to).Sum(x => x.e.Amount);
            var l7 = Sum(today.AddDays(-7), yDate); var p7 = Sum(today.AddDays(-14), today.AddDays(-8));
            var c30 = a.Count(x => x.At.Date >= today.AddDays(-30) && x.At.Date <= yDate);
            var yv = Sum(yDate, yDate); var b7 = Math.Round(Sum(today.AddDays(-8), today.AddDays(-2)) / 7m, 2);
            var quietFrom = today.AddDays(-rules.QuietDays);
            string? change = c30 >= rules.QuietMinSales && !a.Any(x => x.At.Date >= quietFrom) ? "quiet"
                : b7 >= min && b7 > 0 && yv <= b7 * rules.DropX ? "drop"
                : b7 >= min && b7 > 0 && yv >= b7 * rules.PeakX ? "peak" : null;
            return new PulseRow(key, name, sub, Sum(today, today), yv, l7, p7, Math.Round(Sum(today.AddDays(-30), yDate) / 30m, 2), c30,
                p7 > 0 ? Math.Round((double)((l7 - p7) / p7) * 100, 1) : null, null, null, null, null, link, change, b7);
        }
        var chName = new Dictionary<string, string> { [Market] = "Marketplace", [Site] = "Website & API", [InHouse] = "In-house (own customers)" };
        var byChannel = v.Scope == "buy" ? [] : channels.Where(c => c != All).Select(c => Row(c, chName[c], null,
            evs.Where(e => e.Currency == cur && e.Channel == c && e.Confirmed != null && (partyId is not int p || p <= 0 || (v.Scope == "sell" ? e.InventoryId == p : e.SellerId == p)))
               .Select(e => (L(e.Confirmed!.Value), e)), null)).ToList();
        var byProduct = conf.GroupBy(x => x.e.Category).Select(g => Row(g.Key.ToString(), g.Key.ToString(), null, g, null))
            .Where(r => r.Today + r.Last7 + r.Prev7 + r.Avg30 > 0).OrderByDescending(r => r.Last7).ThenByDescending(r => r.Avg30).ToList();

        // Who: admin = sellers, seller = listings, buyer = suppliers. Views next to each (not for buyers' suppliers).
        var viewSince = DateTime.UtcNow.Date.AddDays(-29);
        var utcToday = DateTime.UtcNow.Date;
        var invIds = v.Scope switch
        {
            "sell" => await db.Inventories.Where(i => i.SellerId == v.AgencyId && i.SupplierConnectionId == null && i.IssuedForId == null).Select(i => i.Id).ToListAsync(),
            _ => null,
        };
        var statsQ = db.ListingStats.AsNoTracking().Where(s => s.Day >= viewSince);
        if (invIds != null) statsQ = statsQ.Where(s => invIds.Contains(s.InventoryId));
        var stats = v.Scope == "buy" ? [] : await statsQ.Join(db.Inventories, s => s.InventoryId, i => i.Id, (s, i) => new { s.InventoryId, s.Day, s.Views, s.Quotes, i.SellerId }).ToListAsync();
        if (v.Scope == "admin" && partyId is int sp && sp > 0) stats = stats.Where(s => s.SellerId == sp).ToList();
        if (v.Scope == "sell" && partyId is int lp && lp > 0) stats = stats.Where(s => s.InventoryId == lp).ToList();

        string partyLabel; List<PulseRow> byParty;
        if (v.Scope == "sell")
        {
            partyLabel = "Listing";
            var titles = await db.Inventories.Where(i => i.SellerId == v.AgencyId && i.IssuedForId == null).Select(i => new { i.Id, i.Title, i.Category }).ToDictionaryAsync(i => i.Id);
            byParty = conf.GroupBy(x => x.e.InventoryId).Select(g => Row(g.Key.ToString(), titles.TryGetValue(g.Key, out var t) ? t.Title : $"Listing {g.Key}", titles.TryGetValue(g.Key, out var t2) ? t2.Category.ToString() : null, g, $"/app/inventory/{g.Key}")).ToList();
        }
        else
        {
            partyLabel = v.Scope == "admin" ? "Seller" : "Supplier";
            var ids = conf.Select(x => x.e.SellerId).Distinct().ToList();
            var names = await db.Users.Where(u => ids.Contains(u.Id)).Select(u => new { u.Id, u.AgencyName, u.City }).ToDictionaryAsync(u => u.Id);
            byParty = conf.GroupBy(x => x.e.SellerId).Select(g => Row(g.Key.ToString(), names.TryGetValue(g.Key, out var n) ? n.AgencyName : $"Agency {g.Key}", names.TryGetValue(g.Key, out var n2) ? n2.City : null, g, null)).ToList();
        }
        byParty = byParty.Select(r =>
        {
            if (v.Scope == "buy") return r;
            var id = int.Parse(r.Key);
            var mine = v.Scope == "sell" ? stats.Where(s => s.InventoryId == id) : stats.Where(s => s.SellerId == id);
            var m = mine.ToList();
            return r with { Views7 = m.Where(s => s.Day >= utcToday.AddDays(-6)).Sum(s => s.Views), ViewsToday = m.Where(s => s.Day == utcToday).Sum(s => s.Views), Quotes7 = m.Where(s => s.Day >= utcToday.AddDays(-6)).Sum(s => s.Quotes), Bookings30 = r.Count30 };
        }).OrderByDescending(r => r.Today).ThenByDescending(r => r.Last7).ThenByDescending(r => r.Avg30).Take(50).ToList();

        // ---- listing views (sellers: own listings; admin: the most viewed) ----
        var listings = new List<PulseListingViews>();
        if (v.Scope != "buy")
        {
            var top = stats.GroupBy(s => s.InventoryId).Select(g => new
            {
                Id = g.Key, Today = g.Where(s => s.Day == utcToday).Sum(s => s.Views), D7 = g.Where(s => s.Day >= utcToday.AddDays(-6)).Sum(s => s.Views),
                D30 = g.Sum(s => s.Views), Q7 = g.Where(s => s.Day >= utcToday.AddDays(-6)).Sum(s => s.Quotes),
            }).OrderByDescending(x => x.D7).ThenByDescending(x => x.D30).Take(v.Scope == "sell" ? 200 : 50).ToList();
            var ids = top.Select(t => t.Id).ToList();
            if (v.Scope == "sell" && invIds != null)
                ids = ids.Concat(await db.Inventories.Where(i => i.SellerId == v.AgencyId && i.SupplierConnectionId == null && i.IssuedForId == null && i.Status == InventoryStatus.Active).Select(i => i.Id).ToListAsync()).Distinct().ToList();
            var info = await db.Inventories.Where(i => ids.Contains(i.Id)).Select(i => new { i.Id, i.Title, i.Category, Seller = i.Seller.AgencyName }).ToDictionaryAsync(i => i.Id);
            var b30 = evs.Where(e => e.Confirmed != null && L(e.Confirmed.Value).Date >= today.AddDays(-30)).GroupBy(e => e.InventoryId).ToDictionary(g => g.Key, g => g.Count());
            foreach (var id in ids)
            {
                if (!info.TryGetValue(id, out var i)) continue;
                var t = top.FirstOrDefault(x => x.Id == id);
                var bk = b30.GetValueOrDefault(id);
                var d30 = t?.D30 ?? 0;
                listings.Add(new PulseListingViews(id, i.Title, i.Category.ToString(), v.Scope == "admin" ? i.Seller : null, t?.Today ?? 0, t?.D7 ?? 0, d30, t?.Q7 ?? 0, bk,
                    bk > 0 && d30 > 0 ? Math.Round((double)d30 / bk, 1) : null));
            }
            listings = listings.OrderByDescending(l => l.Views7).ThenByDescending(l => l.Views30).ThenBy(l => l.Title).ToList();
        }

        // ---- sudden changes ----
        var changes = new List<PulseChange>();
        static string X(decimal r) => r >= 10 ? $"{r:0}x" : $"{r:0.#}x";
        var ex = v.Scope == "buy" ? "purchases" : "sales";
        if (lookback.Count >= 3 && usualFull >= min && usualByNow > 0)
        {
            var r = todayValue / usualByNow;
            if (r >= rules.PeakX) changes.Add(new("peak", "today", "Today", $"Sudden peak: {cur} {todayValue:N0} by {nowLocal:HH:mm}, {X(r)} the usual {cur} {usualByNow:N0}.", "green", "today", null));
            else if (nowLocal.Hour >= rules.TodayFromHour && r <= rules.DropX) changes.Add(new("drop", "today", "Today", $"Sudden drop: {cur} {todayValue:N0} by {nowLocal:HH:mm}, only {r * 100:0}% of the usual {cur} {usualByNow:N0}.", "red", "today", null));
        }
        if (before.Count >= 7 && ma7 >= min && ma7 > 0)
        {
            var r = y.Value / ma7;
            if (r >= rules.PeakX) changes.Add(new("peak", "yesterday", "Yesterday", $"Sudden peak yesterday: {cur} {y.Value:N0}, {X(r)} the 7-day average {cur} {ma7:N0}.", "green", "yesterday", null));
            else if (r <= rules.DropX) changes.Add(new("drop", "yesterday", "Yesterday", $"Sudden drop yesterday: {cur} {y.Value:N0}, only {r * 100:0}% of the 7-day average {cur} {ma7:N0}.", "red", "yesterday", null));
        }
        // Sudden hour: bookings made this hour or the last one against the usual for that hour of the day.
        if (lookback.Count >= 3)
            foreach (var hStart in new[] { today.AddHours(nowLocal.Hour), today.AddHours(nowLocal.Hour - 1) })
            {
                if (hStart < today) continue;
                var n = made.Count(x => x.At >= hStart && x.At < hStart.AddHours(1));
                var usualH = (decimal)lookback.Average(d => made.Count(x => x.At >= d.AddHours(hStart.Hour) && x.At < d.AddHours(hStart.Hour + 1)));
                if (n >= rules.HourMinBookings && n >= usualH * rules.HourX)
                {
                    changes.Add(new("burst", "hour", $"{hStart:HH}:00 to {hStart.AddHours(1):HH}:00", $"Sudden hour: {n} bookings made between {hStart:HH}:00 and {hStart.AddHours(1):HH}:00 (usually {usualH:0.#}).", "amber", $"hour:{hStart:yyyyMMddHH}", null));
                    break;
                }
            }
        var level = v.Scope switch { "admin" => "seller", "sell" => "listing", _ => "supplier" };
        PulseChange RowChange(PulseRow r, string lvl) => r.Change switch
        {
            "quiet" => new("quiet", lvl, r.Name, $"{r.Name} has gone quiet: no {ex} for {rules.QuietDays}+ days (usually {r.Count30} in 30 days).", "red", $"{lvl}:{r.Key}", int.TryParse(r.Key, out var i1) ? i1 : null),
            "drop" => new("drop", lvl, r.Name, $"{r.Name}: sudden drop yesterday, {cur} {r.Yesterday:N0} against a usual {cur} {r.Base7:N0} a day.", "red", $"{lvl}:{r.Key}", int.TryParse(r.Key, out var i2) ? i2 : null),
            _ => new("peak", lvl, r.Name, $"{r.Name}: sudden peak yesterday, {cur} {r.Yesterday:N0} against a usual {cur} {r.Base7:N0} a day ({X(r.Base7 > 0 ? r.Yesterday / r.Base7 : 0)}).", "green", $"{lvl}:{r.Key}", int.TryParse(r.Key, out var i3) ? i3 : null),
        };
        foreach (var r in byParty.Where(r => r.Change != null)) changes.Add(RowChange(r, level));
        foreach (var r in byProduct.Where(r => r.Change != null)) changes.Add(RowChange(r, "product"));
        // Today / yesterday / hour first, then sellers or listings, then products; quiet and drops before peaks.
        changes = changes.OrderBy(c => c.Level is "today" or "yesterday" or "hour" ? 0 : c.Level == "product" ? 2 : 1).ThenBy(c => c.Kind switch { "quiet" => 0, "drop" => 1, "burst" => 2, _ => 3 }).ToList();
        if (!rules.Labels && !forAlerts)
        {
            byParty = byParty.Select(r => r with { Change = null }).ToList();
            byProduct = byProduct.Select(r => r with { Change = null }).ToList();
        }

        var fulfilment = await FulfilmentAsync(v, partyId, tz, today);

        var zoneName = AgencyTime.Zones.FirstOrDefault(z => z.Id == v.Zone)?.Label ?? v.Zone;
        return new PulseReport(v.Scope, v.Zone, zoneName, nowLocal, cur, currencies, chosen, channels, filterName,
            todayValue, todayEvents.Count, todayMade.Sum(x => x.e.Amount), todayMade.Count, usualByNow, usualWd, usualFull, projected, tv,
            yDate, y.Value, y.Count, y.MadeValue, y.Made, avg30, ma7, sameWd, recordDay?.Value ?? 0, recordDay?.Day, lowest?.Value, lowest?.Day,
            yv, days.Where(d => d.Day >= today.AddDays(-59)).ToList(), hours, past.Where(d => d.Value > 0).OrderByDescending(d => d.Value).Take(5).ToList(),
            byChannel, byProduct, byParty, partyLabel,
            stats.Where(s => s.Day == utcToday).Sum(s => s.Views), stats.Where(s => s.Day >= utcToday.AddDays(-6)).Sum(s => s.Views), stats.Sum(s => s.Views),
            stats.Where(s => s.Day >= utcToday.AddDays(-6)).Sum(s => s.Quotes), listings, rules.Labels || forAlerts ? changes : [], rules, fulfilment);
    }

    /// <summary>Bookings by booking mode (instant / offline / request only) and product requests, for today, yesterday, 7 and 30 days.</summary>
    private async Task<List<PulsePeriod>> FulfilmentAsync(Viewer v, int? partyId, TimeZoneInfo tz, DateTime today)
    {
        var fromUtc = TimeZoneInfo.ConvertTimeToUtc(today.AddDays(-29), tz);
        // In-house bookings (own stock, own customers) are always instant and not a request, so they are left out.
        var q = db.Bookings.AsNoTracking().Where(b => b.CreatedAt >= fromUtc && b.Source == BookingSource.Network);
        q = v.Scope switch { "sell" => q.Where(b => b.SellerId == v.AgencyId), "buy" => q.Where(b => b.BuyerId == v.AgencyId), _ => q };
        if (partyId is int p && p > 0) q = v.Scope == "sell" ? q.Where(b => b.InventoryId == p) : q.Where(b => b.SellerId == p);
        var rows = await q.Select(b => new { b.Id, b.CreatedAt, b.ConfirmedAt, b.FulfilledAt, b.RespondedAt, b.AutoExpiredAt, b.Status, b.UpstreamBookingId, Mode = b.Inventory.BookingMode }).ToListAsync();
        if (v.Scope == "admin")
        {
            // A resale chain is one request: the legs up the chain (the resellers' own purchases) are left out.
            var legs = rows.Where(r => r.UpstreamBookingId != null).Select(r => r.UpstreamBookingId!.Value).ToHashSet();
            rows = rows.Where(r => !legs.Contains(r.Id)).ToList();
        }

        var pq = db.ProductRequests.AsNoTracking().Where(r => r.CreatedAt >= fromUtc);
        if (v.Scope == "buy") pq = pq.Where(r => r.BuyerId == v.AgencyId);
        var preqOffers = v.Scope == "sell" ? [] : await db.ProductRequestOffers.AsNoTracking().Where(o => o.Request.CreatedAt >= fromUtc && (v.Scope != "buy" || o.Request.BuyerId == v.AgencyId)
            && (partyId == null || partyId <= 0 || v.Scope == "sell" || o.SupplierId == partyId)).Select(o => new { o.RequestId, ReqCreated = o.Request.CreatedAt, o.Status }).ToListAsync();
        var preqFull = v.Scope == "sell" ? [] : await pq.Select(r => new { r.Id, r.CreatedAt, r.Status }).ToListAsync();
        var myOffers = v.Scope == "sell" ? await db.ProductRequestOffers.AsNoTracking().Where(o => o.SupplierId == v.AgencyId && o.CreatedAt >= fromUtc).Select(o => new { o.CreatedAt, o.Status, o.RequestId }).ToListAsync() : [];

        DateTime L(DateTime utc) => TimeZoneInfo.ConvertTimeFromUtc(DateTime.SpecifyKind(utc, DateTimeKind.Utc), tz).Date;
        var periods = new (string Key, string Label, DateTime From, DateTime To)[]
        {
            ("today", "Today", today, today), ("yesterday", "Yesterday", today.AddDays(-1), today.AddDays(-1)),
            ("7d", "Last 7 days", today.AddDays(-6), today), ("30d", "Last 30 days", today.AddDays(-29), today),
        };
        static double? Pc(int a, int b) => b > 0 ? Math.Round(100.0 * a / b, 1) : null;
        var label = new Dictionary<BookingMode, string> { [BookingMode.Online] = "Instant (online)", [BookingMode.Offline] = "Offline", [BookingMode.RequestOnly] = "Request only" };
        var result = new List<PulsePeriod>();
        foreach (var (key, name, from, to) in periods)
        {
            var inP = rows.Where(r => { var d = L(r.CreatedAt); return d >= from && d <= to; }).ToList();
            PulseModeStat Stat(string mode, string lbl)
            {
                var a = inP.Where(r => mode == "all" || r.Mode.ToString() == mode).ToList();
                var made = a.Count;
                var waiting = a.Count(r => r.Status == BookingStatus.Pending);
                var confirmed = a.Count(r => r.ConfirmedAt != null && r.Status != BookingStatus.Rejected);
                var instant = a.Count(r => r.ConfirmedAt != null && (r.ConfirmedAt.Value - r.CreatedAt).TotalMinutes <= 2 && r.Status != BookingStatus.Rejected);
                var ticketed = a.Count(r => r.FulfilledAt != null);
                var expired = a.Count(r => r.AutoExpiredAt != null);
                var rejected = a.Count(r => r.Status == BookingStatus.Rejected && r.AutoExpiredAt == null);
                var cancelled = a.Count(r => r.Status == BookingStatus.Cancelled);
                // Answer time only where the seller had to answer (not confirmed at once).
                var answered = a.Where(r => r.RespondedAt != null && !(r.ConfirmedAt != null && (r.ConfirmedAt.Value - r.CreatedAt).TotalMinutes <= 2)).ToList();
                double? avg = answered.Count > 0 ? Math.Round(answered.Average(r => (r.RespondedAt!.Value - r.CreatedAt).TotalHours), 1) : null;
                return new PulseModeStat(mode, lbl, made, instant, confirmed, ticketed, waiting, rejected, expired, cancelled, Pc(confirmed, made - waiting), Pc(ticketed, confirmed), avg);
            }
            var modes = new[] { BookingMode.Online, BookingMode.Offline, BookingMode.RequestOnly }.Select(m => Stat(m.ToString(), label[m])).ToList();
            var total = Stat("all", "All");

            PulsePreqStat preq;
            if (v.Scope == "sell")
            {
                var o = myOffers.Where(x => { var d = L(x.CreatedAt); return d >= from && d <= to; }).ToList();
                var won = o.Count(x => x.Status == ProductOfferStatus.Won);
                preq = new PulsePreqStat(o.Select(x => x.RequestId).Distinct().Count(), 0, o.Count, won, 0, 0, 0, Pc(won, o.Count),
                    o.Count, won, o.Count(x => x.Status is ProductOfferStatus.Lost or ProductOfferStatus.Expired), o.Count(x => x.Status is ProductOfferStatus.Declined or ProductOfferStatus.Withdrawn),
                    o.Count(x => x.Status == ProductOfferStatus.Offered));
            }
            else
            {
                var r = preqFull.Where(x => { var d = L(x.CreatedAt); return d >= from && d <= to; }).ToList();
                var ids = r.Select(x => x.Id).ToHashSet();
                var offs = preqOffers.Where(x => ids.Contains(x.RequestId) && x.Status != ProductOfferStatus.Declined).ToList();
                var deals = r.Count(x => x.Status == ProductRequestStatus.Deal);
                preq = new PulsePreqStat(r.Count, offs.Select(x => x.RequestId).Distinct().Count(), offs.Count, deals, r.Count(x => x.Status == ProductRequestStatus.Open),
                    r.Count(x => x.Status == ProductRequestStatus.Cancelled), r.Count(x => x.Status == ProductRequestStatus.Expired), Pc(deals, r.Count(x => x.Status != ProductRequestStatus.Open)));
            }
            result.Add(new PulsePeriod(key, name, modes, total, preq));
        }
        return result;
    }

    /// <summary>Weekly / monthly leaderboard of sellers, buyers and listings (India time; confirmed sales, a resale chain once at the end sale;
    /// website / API orders count for the seller and the listing, not as a buyer; in-house bookings count for the seller, not as a buyer).</summary>
    public async Task<LeaderBoard> LeaderboardAsync(string? period, string? currency, int top = 20)
    {
        var tz = AgencyTime.Info("Asia/Kolkata");
        var today = TimeZoneInfo.ConvertTimeFromUtc(DateTime.UtcNow, tz).Date;
        var weekStart = today.AddDays(-(((int)today.DayOfWeek + 6) % 7));
        var monthStart = new DateTime(today.Year, today.Month, 1);
        // The period before runs to the same day, so a week / month in progress is compared fairly.
        static DateTime Min(DateTime a, DateTime b) => a < b ? a : b;
        (string Key, string Label, DateTime From, DateTime To, string Cmp, DateTime PFrom, DateTime PTo) p = period switch
        {
            "lastweek" => ("lastweek", "Last week", weekStart.AddDays(-7), weekStart.AddDays(-1), "the week before", weekStart.AddDays(-14), weekStart.AddDays(-8)),
            "month" => ("month", "This month", monthStart, today, "last month to the same day", monthStart.AddMonths(-1), Min(monthStart.AddMonths(-1).AddDays((today - monthStart).Days), monthStart.AddDays(-1))),
            "lastmonth" => ("lastmonth", "Last month", monthStart.AddMonths(-1), monthStart.AddDays(-1), "the month before", monthStart.AddMonths(-2), monthStart.AddMonths(-1).AddDays(-1)),
            _ => ("week", "This week", weekStart, today, "last week to the same day", weekStart.AddDays(-7), weekStart.AddDays(-7 + (today - weekStart).Days)),
        };
        var fromUtc = TimeZoneInfo.ConvertTimeToUtc(p.PFrom, tz).AddDays(-1);

        var bookings = await db.Bookings.AsNoTracking().Where(b => b.ConfirmedAt != null && b.ConfirmedAt >= fromUtc && b.Status != BookingStatus.Rejected)
            .Select(b => new { b.Id, b.ConfirmedAt, b.TotalAmount, b.Currency, b.SellerId, b.BuyerId, b.InventoryId, b.Source }).ToListAsync();
        // A resale chain is one sale to the end buyer: the legs up the chain (the resellers' own purchases) are left out.
        var upstream = (await db.Bookings.AsNoTracking().Where(b => b.UpstreamBookingId != null && b.ConfirmedAt != null && b.ConfirmedAt >= fromUtc)
            .Select(b => b.UpstreamBookingId!.Value).ToListAsync()).ToHashSet();
        var orders = await db.ChannelOrders.AsNoTracking().Where(o => o.CreatedAt >= fromUtc.AddDays(-60))
            .Select(o => new { o.Id, o.CreatedAt, o.Paid, o.PaidAt, o.TotalAmount, o.Currency, o.OwnerId, o.InventoryId, o.BookingId,
                BStatus = o.Booking != null ? (BookingStatus?)o.Booking.Status : null, BConfirmed = o.Booking != null ? o.Booking.ConfirmedAt : null }).ToListAsync();
        var orderBookings = orders.Where(o => o.BookingId != null).Select(o => o.BookingId!.Value).ToHashSet();

        DateTime L(DateTime utc) => TimeZoneInfo.ConvertTimeFromUtc(DateTime.SpecifyKind(utc, DateTimeKind.Utc), tz).Date;
        var evs = new List<LEv>();
        foreach (var b in bookings)
        {
            if (orderBookings.Contains(b.Id) || upstream.Contains(b.Id)) continue;
            evs.Add(new LEv(L(b.ConfirmedAt!.Value), b.TotalAmount, b.Currency, b.SellerId, b.Source == BookingSource.Network ? b.BuyerId : 0, b.InventoryId));
        }
        foreach (var o in orders)
        {
            if (o.BStatus == BookingStatus.Rejected) continue;
            DateTime? c = o.BConfirmed ?? (o.Paid ? o.PaidAt ?? o.CreatedAt : null);
            if (c == null || c < fromUtc) continue;
            evs.Add(new LEv(L(c.Value), o.TotalAmount, o.Currency, o.OwnerId, 0, o.InventoryId));
        }

        var inP = evs.Where(e => e.Day >= p.From && e.Day <= p.To).ToList();
        var currencies = evs.GroupBy(e => e.Cur).OrderByDescending(g => g.Count()).Select(g => g.Key).ToList();
        if (!currencies.Contains("INR")) currencies.Insert(0, "INR");
        var cur = currency is { Length: 3 } cc && currencies.Contains(cc.ToUpperInvariant()) ? cc.ToUpperInvariant()
            : inP.Any(e => e.Cur == "INR") ? "INR"
            : inP.GroupBy(e => e.Cur).OrderByDescending(g => g.Count()).Select(g => g.Key).FirstOrDefault() ?? "INR";
        var now = inP.Where(e => e.Cur == cur).ToList();
        var prev = evs.Where(e => e.Cur == cur && e.Day >= p.PFrom && e.Day <= p.PTo).ToList();
        var total = now.Sum(e => e.Amount);

        static List<(int Id, decimal V, int N)> Rank(IEnumerable<LEv> x, Func<LEv, int> key)
            => x.Where(e => key(e) > 0).GroupBy(key).Select(g => (Id: g.Key, V: g.Sum(e => e.Amount), N: g.Count()))
                .OrderByDescending(r => r.V).ThenByDescending(r => r.N).ThenBy(r => r.Id).ToList();
        List<(int Id, decimal V, int N, int R, int? PR, decimal PV)> Board(Func<LEv, int> key)
        {
            var a = Rank(now, key);
            var pr = Rank(prev, key).Select((r, i) => (r.Id, Rank: i + 1, r.V)).ToDictionary(r => r.Id);
            return a.Take(top).Select((r, i) => (r.Id, r.V, r.N, i + 1, pr.TryGetValue(r.Id, out var q) ? q.Rank : (int?)null, pr.TryGetValue(r.Id, out var q2) ? q2.V : 0m)).ToList();
        }
        var sellers = Board(e => e.Seller); var buyers = Board(e => e.Buyer); var listings = Board(e => e.Listing);

        var lids = listings.Select(r => r.Id).ToList();
        var items = await db.Inventories.AsNoTracking().Where(i => lids.Contains(i.Id)).Select(i => new { i.Id, i.Title, i.Category, i.SellerId }).ToDictionaryAsync(i => i.Id);
        var agencyIds = sellers.Select(r => r.Id).Concat(buyers.Select(r => r.Id)).Concat(items.Values.Select(i => i.SellerId)).Distinct().ToList();
        var names = await db.Users.AsNoTracking().Where(u => agencyIds.Contains(u.Id)).Select(u => new { u.Id, u.AgencyName, u.City, u.MarketCode }).ToDictionaryAsync(u => u.Id);

        LeaderRow Row((int Id, decimal V, int N, int R, int? PR, decimal PV) r, string name, string? sub, int? sellerId = null)
            => new(r.R, r.Id, name, sub, r.V, r.N, total > 0 ? Math.Round((double)(r.V / total) * 100, 1) : 0, r.PR, r.PR is int pr ? pr - r.R : null, r.PV,
                r.PV > 0 ? Math.Round((double)((r.V - r.PV) / r.PV) * 100, 0) : null, sellerId);
        string Agency(int id) => names.TryGetValue(id, out var n) ? n.AgencyName : $"Agency {id}";
        string? City(int id) => names.TryGetValue(id, out var n) ? string.Join(", ", new[] { n.City, n.MarketCode }.Where(x => !string.IsNullOrWhiteSpace(x))) : null;

        return new LeaderBoard(p.Key, p.Label, p.From, p.To, p.Cmp, p.PFrom, p.PTo, cur, currencies, total, now.Count, prev.Sum(e => e.Amount),
            now.Select(e => e.Seller).Distinct().Count(), now.Where(e => e.Buyer > 0).Select(e => e.Buyer).Distinct().Count(),
            sellers.Select(r => Row(r, Agency(r.Id), City(r.Id))).ToList(),
            buyers.Select(r => Row(r, Agency(r.Id), City(r.Id))).ToList(),
            listings.Select(r => items.TryGetValue(r.Id, out var it)
                ? Row(r, it.Title, $"{it.Category} · {Agency(it.SellerId)}", it.SellerId)
                : Row(r, $"Listing {r.Id}", null)).ToList());
    }
    private sealed record LEv(DateTime Day, decimal Amount, string Cur, int Seller, int Buyer, int Listing);

    private static string Pct(double r) => $"{Math.Abs(Math.Round((r - 1) * 100)):0}%";

    private static PulseVerdict Compare(string key, string what, decimal value, decimal avg, string cur)
    {
        if (avg <= 0) return value > 0 ? new(key, "Above " + what, "green", $"Sales, when {what} is nothing.") : new(key, "Same as " + what, "slate", $"Nothing sold, as usual ({what} is 0).");
        var r = (double)(value / avg);
        return r >= 1.1 ? new(key, "Above " + what, "green", $"{Pct(r)} above {what} ({avg:N0} {cur}).")
             : r >= 0.9 ? new(key, "Around " + what, "slate", $"Within 10% of {what} ({avg:N0} {cur}).")
             : new(key, "Below " + what, r >= 0.7 ? "amber" : "red", $"{Pct(r)} below {what} ({avg:N0} {cur}).");
    }
}

[ApiController]
[Authorize]
[Route("api/sales-pulse")]
public class SalesPulseController(SalesPulseService svc, AppDbContext db) : ControllerBase
{
    /// <summary>The agency's own pulse: side = sell (own sales, incl. website / API and in-house) or buy (own purchases).</summary>
    [HttpGet]
    public async Task<PulseReport> Get([FromQuery] string? side, [FromQuery] string? currency, [FromQuery] string? channel, [FromQuery] int? id)
    {
        if (!User.IsInRole(nameof(UserRole.Agent))) throw new AppException("Not available.", 403);
        var me = User.UserId();
        var zone = await AgencyTime.WorkZoneAsync(db, me, User.StaffId());
        return await svc.ReportAsync(new SalesPulseService.Viewer(side == "buy" ? "buy" : "sell", me, zone), currency, channel, id);
    }
}

[ApiController]
[Authorize(Roles = nameof(UserRole.Admin))]
[Route("api/admin/sales-pulse")]
public class AdminSalesPulseController(SalesPulseService svc, AppDbContext db, NotificationService notify) : ControllerBase
{
    [HttpGet("settings")] public Task<PulseSettings> Settings() => svc.SettingsAsync();

    /// <summary>Sudden peak / drop rules and alerts: Super admin.</summary>
    [HttpPut("settings")]
    public async Task<PulseSettings> Save(PulseSettings v)
    {
        await SuperAdminOnly.CheckAsync(db, User);
        var saved = await svc.SaveSettingsAsync(v);
        return saved;
    }

    /// <summary>Runs the sudden-change alerts now (tests, or to check the settings).</summary>
    [HttpPost("check-now")]
    public async Task<object> CheckNow()
    {
        await SuperAdminOnly.CheckAsync(db, User);
        var n = await SalesPulseAlerts.RunAsync(svc, db, notify, ignoreSent: true);
        return new { message = n == 0 ? "No sudden changes to tell." : $"{n} alert(s) sent." };
    }

    /// <summary>Sends the daily report / weekly analysis now (Super admin; "Send me one now" and tests). kind = daily | weekly; at = as of a time (tests).</summary>
    [HttpPost("report-now")]
    public async Task<object> ReportNow([FromQuery] string? kind, [FromQuery] DateTime? at, [FromQuery] bool all = false)
    {
        await SuperAdminOnly.CheckAsync(db, User);
        var n = await SalesPulseReports.RunAsync(svc, db, notify, at, force: kind == "weekly" ? "weekly" : "daily", onlyUserId: all ? null : User.UserId());
        return new { sent = n, message = n == 0 ? "Nothing to report (no sales in the last 30 days)." : $"{n} report(s) sent." };
    }

    /// <summary>Weekly / monthly leaderboard: period = week | lastweek | month | lastmonth; top = rows per board (default 20, up to 1000).</summary>
    [HttpGet("leaderboard")]
    public Task<LeaderBoard> Leaderboard([FromQuery] string? period, [FromQuery] string? currency, [FromQuery] int? top) => svc.LeaderboardAsync(period, currency, Math.Clamp(top ?? 20, 1, 1000));

    /// <summary>The whole platform on India time; id = one seller.</summary>
    [HttpGet]
    public Task<PulseReport> Get([FromQuery] string? currency, [FromQuery] string? channel, [FromQuery] int? id)
        => svc.ReportAsync(new SalesPulseService.Viewer("admin", 0, "Asia/Kolkata"), currency, channel, id);
}

/// <summary>Sudden peak / drop / gone quiet / sudden hour alerts (bell + email group "Sales pulse"), each case once a day (an hour: once).</summary>
public static class SalesPulseAlerts
{
    private const string SentKey = "pulse.sent";

    public static async Task<int> RunAsync(SalesPulseService svc, AppDbContext db, NotificationService notify, bool ignoreSent = false)
    {
        var rules = await svc.SettingsAsync();
        if (!rules.AlertAdmins && !rules.AlertAgencies) return 0;
        var raw = await db.SiteSettings.Where(x => x.Key == SentKey).Select(x => x.Value).FirstOrDefaultAsync();
        Dictionary<string, DateTime> sent;
        try { sent = raw == null ? [] : Json.Deserialize<Dictionary<string, DateTime>>(raw) ?? []; } catch { sent = []; }
        foreach (var k in sent.Where(kv => kv.Value < DateTime.UtcNow.AddDays(-3)).Select(kv => kv.Key).ToList()) sent.Remove(k);
        var count = 0;

        // The key carries the local day (an hour for a sudden hour), so a case is told once.
        List<PulseChange> Fresh(string who, PulseReport r, IEnumerable<PulseChange> cs)
        {
            var day = r.Now.ToString("yyyyMMdd");
            var list = new List<PulseChange>();
            foreach (var c in cs)
            {
                // Yesterday's changes are told from 09:00 local, so the day before is complete and nobody is woken at midnight.
                if (c.Level != "today" && c.Level != "hour" && r.Now.Hour < 9) continue;
                var key = $"{who}|{r.Currency}|{c.Kind}|{c.Key}|{day}";
                if (!ignoreSent && sent.ContainsKey(key)) continue;
                sent[key] = DateTime.UtcNow;
                list.Add(c);
            }
            return list;
        }
        static string Body(List<PulseChange> cs) => string.Join(" ", cs.Take(6).Select(c => c.Text)) + (cs.Count > 6 ? $" And {cs.Count - 6} more." : "");
        static string Title(List<PulseChange> cs) => cs.Count == 1
            ? (cs[0].Kind switch { "peak" => "Sudden peak", "drop" => "Sudden drop", "quiet" => "Gone quiet", _ => "Sudden hour" }) + (cs[0].Level is "today" or "yesterday" or "hour" ? "" : $": {cs[0].Name}")
            : $"{cs.Count} sudden changes in sales";

        if (rules.AlertAdmins)
        {
            var since = DateTime.UtcNow.AddDays(-30);
            var curs = await db.Bookings.Where(b => b.ConfirmedAt >= since).Select(b => b.Currency).Distinct().ToListAsync();
            foreach (var cur in curs)
            {
                var (r, cs) = await svc.ChangesAsync(new SalesPulseService.Viewer("admin", 0, "Asia/Kolkata"), cur);
                var fresh = Fresh("admin", r, cs.Where(c => rules.AlertSellerChanges || c.Level is "today" or "yesterday" or "hour"));
                if (fresh.Count == 0) continue;
                await notify.NotifyAdminsAsync("pulse.change", $"Sales pulse ({cur}): {Title(fresh)}", Body(fresh), "/admin/sales-pulse");
                count += fresh.Count;
            }
        }
        if (rules.AlertAgencies)
        {
            var since = DateTime.UtcNow.AddDays(-35);
            var sellers = await db.Bookings.Where(b => b.ConfirmedAt >= since).Select(b => new { b.SellerId, b.Currency }).Distinct().ToListAsync();
            var agencies = await db.Users.Where(u => u.Role == UserRole.Agent && u.Status == AccountStatus.Active).Select(u => new { u.Id, u.TimeZone, u.MarketCode }).ToDictionaryAsync(u => u.Id);
            foreach (var g in sellers.GroupBy(x => x.SellerId))
            {
                if (!agencies.TryGetValue(g.Key, out var a)) continue;
                var zone = a.TimeZone is { Length: > 0 } z && AgencyTime.Zones.Any(x => x.Id == z) ? z : AgencyTime.DefaultFor(a.MarketCode);
                foreach (var cur in g.Select(x => x.Currency).Distinct())
                {
                    var (r, cs) = await svc.ChangesAsync(new SalesPulseService.Viewer("sell", a.Id, zone), cur);
                    var fresh = Fresh($"a{a.Id}", r, cs);
                    if (fresh.Count == 0) continue;
                    await notify.NotifyAsync(a.Id, "pulse.change", $"Sales pulse ({cur}): {Title(fresh)}", Body(fresh), "/app/sales-pulse");
                    count += fresh.Count;
                }
            }
        }
        var row = await db.SiteSettings.FirstOrDefaultAsync(x => x.Key == SentKey);
        if (row == null) db.SiteSettings.Add(new SiteSetting { Key = SentKey, Value = Json.Serialize(sent) }); else row.Value = Json.Serialize(sent);
        await db.SaveChangesAsync();
        return count;
    }
}

/// <summary>
/// Daily sales report + weekly sales analysis (owner, 27 Nov 2026: "sales report different, sales achieve, one more just analysis"): to MP4's admins
/// (whole platform, India time) and to each agency that sold in the last 30 days (its own sales, its own clock), by bell + email (designed layout)
/// + WhatsApp (add-on group "Sales pulse": templates mp4_sales_report / mp4_sales_analysis). Each once a day / week (SiteSettings pulse.reports).
/// </summary>
public static class SalesPulseReports
{
    private const string SentKey = "pulse.reports";
    private static string M(string cur, decimal v) => $"{cur} {v:N0}";
    private static string Pct(decimal now, decimal before) => before <= 0 ? (now > 0 ? "new" : "same") : $"{(now >= before ? "up" : "down")} {Math.Abs((now - before) / before * 100):0}%";

    /// <param name="force">"daily" / "weekly": send that one now, whatever the hour or the settings (tests, "send me one now").</param>
    /// <param name="onlyUserId">With force: just this admin (MP4's report) or agency.</param>
    public static async Task<int> RunAsync(SalesPulseService svc, AppDbContext db, NotificationService notify, DateTime? at = null, string? force = null, int? onlyUserId = null)
    {
        var rules = await svc.SettingsAsync();
        if (force == null && !rules.DailyReport && !rules.WeeklyAnalysis) return 0;
        var now = at ?? DateTime.UtcNow;
        var raw = await db.SiteSettings.Where(x => x.Key == SentKey).Select(x => x.Value).FirstOrDefaultAsync();
        Dictionary<string, DateTime> sent;
        try { sent = raw == null ? [] : Json.Deserialize<Dictionary<string, DateTime>>(raw) ?? []; } catch { sent = []; }
        foreach (var k in sent.Where(kv => kv.Value < now.AddDays(-10)).Select(kv => kv.Key).ToList()) sent.Remove(k);
        var count = 0;

        bool Due(string kind, DateTime local)
        {
            if (force != null) return force == kind;
            return kind == "daily" ? rules.DailyReport && local.Hour >= rules.DailyHour
                : rules.WeeklyAnalysis && local.DayOfWeek == DayOfWeek.Monday && local.Hour >= 9;
        }

        async Task Report(string who, SalesPulseService.Viewer v, string cur, Func<string, string, string, List<EmailFact>, Task> send)
        {
            var local = AgencyTime.Local(now, v.Zone);
            foreach (var kind in new[] { "daily", "weekly" })
            {
                if (!Due(kind, local)) continue;
                var key = $"{kind}|{who}|{cur}|{local:yyyyMMdd}";
                if (force == null && sent.ContainsKey(key)) continue;
                var r = await svc.ReportAsync(v, cur, SalesPulseService.All, null, forAlerts: true);
                if (r.Days.TakeLast(30).Sum(d => d.Value) <= 0 && r.TodayValue <= 0 && force == null) continue; // nothing sold in 30 days: no report
                string title, text; List<EmailFact> facts;
                if (kind == "daily")
                {
                    var top = r.ByProduct.Where(p => p.Today > 0).OrderByDescending(p => p.Today).FirstOrDefault();
                    title = $"Sales report {local:dd MMM yyyy}: {(r.TodayValue > 0 ? M(cur, r.TodayValue) : "no sales yet")}";
                    text = r.TodayValue > 0
                        ? $"Today {M(cur, r.TodayValue)} from {r.TodayCount} sale{(r.TodayCount == 1 ? "" : "s")} (usual full day {M(cur, r.UsualFullDay)}): {r.Today.Label}." + (top != null ? $" Top product: {top.Name} {M(cur, top.Today)}." : "")
                        : $"No confirmed sales yet today (usual full day {M(cur, r.UsualFullDay)}). {r.TodayMade} booking(s) made today.";
                    facts = [new("Sales today", $"{M(cur, r.TodayValue)} ({r.TodayCount} confirmed)"), new("Bookings made today", $"{r.TodayMade} ({M(cur, r.TodayMadeValue)})"),
                        new("Usual full day", M(cur, r.UsualFullDay)), new("How today went", r.Today.Label), new("Yesterday", $"{M(cur, r.YesterdayValue)} ({r.YesterdayCount})"),
                        new("30-day average", M(cur, r.Avg30))];
                    if (top != null) facts.Add(new("Top product today", $"{top.Name}: {M(cur, top.Today)}"));
                }
                else
                {
                    // Last calendar week (Monday to Sunday) against the week before.
                    var monday = local.Date.AddDays(-(((int)local.DayOfWeek + 6) % 7));
                    var lastFrom = monday.AddDays(-7); var prevFrom = monday.AddDays(-14);
                    var last = r.Days.Where(d => d.Day >= lastFrom && d.Day < monday).ToList();
                    var prev = r.Days.Where(d => d.Day >= prevFrom && d.Day < lastFrom).ToList();
                    decimal lv = last.Sum(d => d.Value), pv = prev.Sum(d => d.Value); int lc = last.Sum(d => d.Count);
                    var best = last.OrderByDescending(d => d.Value).FirstOrDefault();
                    var topP = r.ByProduct.OrderByDescending(p => p.Last7).FirstOrDefault(p => p.Last7 > 0);
                    var topParty = r.ByParty.OrderByDescending(p => p.Last7).FirstOrDefault(p => p.Last7 > 0);
                    title = $"Weekly sales analysis {lastFrom:dd MMM yyyy} – {monday.AddDays(-1):dd MMM yyyy}: {M(cur, lv)}";
                    text = $"Last week {M(cur, lv)} from {lc} sale{(lc == 1 ? "" : "s")}, {Pct(lv, pv)} on the week before ({M(cur, pv)})."
                        + (topP != null ? $" Best product: {topP.Name}." : "") + (best is { Value: > 0 } ? $" Best day: {best.Day:ddd dd MMM yyyy} {M(cur, best.Value)}." : "");
                    facts = [new("Last week", $"{M(cur, lv)} ({lc} sales)"), new("Week before", M(cur, pv)), new("Change", Pct(lv, pv))];
                    if (best is { Value: > 0 }) facts.Add(new("Best day", $"{best.Day:ddd, dd MMM yyyy}: {M(cur, best.Value)}"));
                    if (topP != null) facts.Add(new("Best product", $"{topP.Name}: {M(cur, topP.Last7)}"));
                    if (topParty != null) facts.Add(new(r.PartyLabel is { Length: > 0 } pl ? $"Top {pl.ToLowerInvariant().TrimEnd('s')}" : "Top", $"{topParty.Name}: {M(cur, topParty.Last7)}"));
                    facts.Add(new("Record day (60 days)", r.RecordDate is { } rd ? $"{rd:dd MMM yyyy}: {M(cur, r.Record)}" : M(cur, r.Record)));
                    var quiet = r.Changes.Count(c => c.Kind == "quiet");
                    if (quiet > 0) facts.Add(new("Gone quiet", $"{quiet} {(v.Scope == "admin" ? "seller(s)" : "item(s)")} with no sales for {rules.QuietDays}+ days"));
                }
                await send(kind == "daily" ? "pulse.daily" : "pulse.weekly", title, text, facts);
                sent[key] = now;
                count++;
            }
        }

        var since = now.AddDays(-35);
        var admin = onlyUserId == null || await db.Users.AnyAsync(u => u.Id == onlyUserId && u.Role == UserRole.Admin);
        if (admin)
        {
            var curs = await db.Bookings.Where(b => b.ConfirmedAt >= since).Select(b => b.Currency).Distinct().ToListAsync();
            if (force != null && curs.Count == 0) curs = ["INR"];
            var admins = onlyUserId is { } oid ? [oid] : await db.Users.Where(u => u.Role == UserRole.Admin && u.Status == AccountStatus.Active).Select(u => u.Id).ToListAsync();
            foreach (var cur in curs)
                await Report("admin", new SalesPulseService.Viewer("admin", 0, "Asia/Kolkata"), cur, async (type, title, text, facts) =>
                {
                    foreach (var id in admins) await notify.NotifyAsync(id, type, $"{title} (platform)", text, "/admin/sales-pulse", facts: facts);
                });
        }
        if (onlyUserId == null || !admin)
        {
            var sellers = await db.Bookings.Where(b => b.ConfirmedAt >= since && (onlyUserId == null || b.SellerId == onlyUserId)).Select(b => new { b.SellerId, b.Currency }).Distinct().ToListAsync();
            var agencies = await db.Users.Where(u => u.Role == UserRole.Agent && u.Status == AccountStatus.Active && u.Plan != PlanTier.Basic).Select(u => new { u.Id, u.TimeZone, u.MarketCode }).ToDictionaryAsync(u => u.Id);
            foreach (var g in sellers.GroupBy(x => x.SellerId))
            {
                if (!agencies.TryGetValue(g.Key, out var a)) continue;
                var zone = a.TimeZone is { Length: > 0 } z && AgencyTime.Zones.Any(x => x.Id == z) ? z : AgencyTime.DefaultFor(a.MarketCode);
                foreach (var cur in g.Select(x => x.Currency).Distinct())
                    await Report($"a{a.Id}", new SalesPulseService.Viewer("sell", a.Id, zone), cur, (type, title, text, facts) =>
                        notify.NotifyAsync(a.Id, type, title, text, "/app/sales-pulse", facts: facts));
            }
        }
        var row = await db.SiteSettings.FirstOrDefaultAsync(x => x.Key == SentKey);
        if (row == null) db.SiteSettings.Add(new SiteSetting { Key = SentKey, Value = Json.Serialize(sent) }); else row.Value = Json.Serialize(sent);
        await db.SaveChangesAsync();
        return count;
    }
}

/// <summary>Checks for sudden changes every 15 minutes (once-only job in cluster mode).</summary>
public class SalesPulseJob(IServiceScopeFactory scopes, ILogger<SalesPulseJob> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        try { await Task.Delay(TimeSpan.FromMinutes(2), ct); } catch { return; }
        while (!ct.IsCancellationRequested)
        {
            try
            {
                using var scope = scopes.CreateScope();
                var sp = scope.ServiceProvider;
                var n = await SalesPulseAlerts.RunAsync(sp.GetRequiredService<SalesPulseService>(), sp.GetRequiredService<AppDbContext>(), sp.GetRequiredService<NotificationService>());
                if (n > 0) log.LogInformation("Sales pulse: {Count} sudden change(s) told", n);
                var rep = await SalesPulseReports.RunAsync(sp.GetRequiredService<SalesPulseService>(), sp.GetRequiredService<AppDbContext>(), sp.GetRequiredService<NotificationService>());
                if (rep > 0) log.LogInformation("Sales pulse: {Count} report(s) sent", rep);
            }
            catch (Exception ex) { log.LogWarning(ex, "Sales pulse alerts failed"); }
            try { await Task.Delay(TimeSpan.FromMinutes(15), ct); } catch { return; }
        }
    }
}
