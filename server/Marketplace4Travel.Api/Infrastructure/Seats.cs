using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

// Seats button (owner, 26 Nov 2026: "after opening inventory I want to add or reduce or block seats possible?"; chose a quick Seats button,
// per date too, per fare bucket, and a history log). Add / reduce change what is for sale; block holds units back (not for sale, e.g. kept
// for an own offline sale) and release puts them back. TotalQuantity stays "for sale", so sold = Total − Available everywhere as before;
// blocked units sit in Inventory / InventoryRate.BlockedQuantity and, for flights with fare buckets, in the bucket (FareBucket.Blocked) or,
// on series fares, in that date's bucket (RateBucket.Blocked). Bus seat maps, events and cruises keep their own maps / cabins.

public record SeatsRequest(string Action, int Quantity, DateTime? From = null, DateTime? To = null, List<DayOfWeek>? Weekdays = null, string? BucketId = null, string? Note = null);
public record SeatsBucketRow(string Id, string Name, int Seats, int Sold, int Left, int Blocked, decimal Price);
public record SeatsDateBucket(string Id, int Left, int Blocked);
public record SeatsDateRow(DateTime Date, int ForSale, int Sold, int Blocked, int Available, bool Closed, List<SeatsDateBucket>? Buckets);
public record StockChangeDto(int Id, string Action, int Quantity, DateTime? DateFrom, DateTime? DateTo, int Dates, string? BucketName, string? Note, string ByName, string After, DateTime CreatedAt);
public record SeatsView(int Id, string Title, string Unit, bool Supported, string? NotSupported, bool Calendar, int ForSale, int Sold, int Blocked, int Available,
    List<SeatsBucketRow>? Buckets, List<SeatsDateRow> Dates, List<StockChangeDto> History);
public record SeatsResult(string Message, SeatsView View);

public class SeatsService(AppDbContext db, AuditService audit)
{
    static readonly string[] Actions = ["add", "reduce", "block", "release"];

    private static string? Unsupported(Inventory i) =>
        i.IsResale ? "This is a resale listing: its stock comes from your supplier."
        : i.SupplierConnectionId != null || i.IssuedForId != null ? "This listing's stock can't be changed here."
        : i.BusJson != null ? "This bus sells from a seat map: add, remove or mark seats \"Not for sale\" in the seat map (Edit)."
        : i.EventJson != null ? "This event sells from its venue plan: change sections or block seats in the section designer (Edit)."
        : i.CruiseJson != null ? "This cruise sells cabins per sail date: change the cabins for sale in the cruise details (Edit)."
        : null;

    public async Task<Inventory> LoadAsync(int id, int sellerId) =>
        await db.Inventories.Include(i => i.Rates).FirstOrDefaultAsync(i => i.Id == id && i.SellerId == sellerId) ?? throw new AppException("Listing not found.", 404);

    public async Task<SeatsView> ViewAsync(Inventory inv)
    {
        var today = DateTime.UtcNow.Date;
        var fb = FareBuckets.Parse(inv.FareBucketsJson);
        List<SeatsBucketRow>? buckets = null;
        if (fb != null)
        {
            if (inv.UseRateCalendar)
                buckets = fb.Select(b => new SeatsBucketRow(b.Id, b.Name, b.Seats, 0, b.Seats, b.Blocked, b.Price)).ToList();
            else
            {
                var per = FareBuckets.PerBucket(fb, Math.Max(0, inv.TotalQuantity - inv.AvailableQuantity));
                buckets = fb.Select(b => new SeatsBucketRow(b.Id, b.Name, b.Seats, per[b.Id].Sold, per[b.Id].Left, b.Blocked, b.Price)).ToList();
            }
        }
        var dates = inv.UseRateCalendar
            ? inv.Rates.Where(r => r.Date >= today).OrderBy(r => r.Date).Take(400).Select(r =>
            {
                List<SeatsDateBucket>? db2 = null;
                if (fb != null)
                {
                    var eff = FareBuckets.ForDate(fb, r);
                    var per = FareBuckets.PerBucket(eff, Math.Max(0, r.TotalQuantity - r.AvailableQuantity));
                    var blk = FareBuckets.ParseRate(r.BucketsJson)?.ToDictionary(x => x.Id, x => x.Blocked) ?? [];
                    db2 = eff.Select(b => new SeatsDateBucket(b.Id, per[b.Id].Left, blk.GetValueOrDefault(b.Id))).ToList();
                }
                return new SeatsDateRow(r.Date, r.TotalQuantity, r.TotalQuantity - r.AvailableQuantity, r.BlockedQuantity, r.AvailableQuantity, r.IsClosed, db2);
            }).ToList()
            : [];
        var history = await db.StockChanges.AsNoTracking().Where(c => c.InventoryId == inv.Id).OrderByDescending(c => c.Id).Take(100)
            .Select(c => new StockChangeDto(c.Id, c.Action, c.Quantity, c.DateFrom, c.DateTo, c.Dates, c.BucketName, c.Note, c.ByName, c.After, c.CreatedAt)).ToListAsync();
        int forSale, sold, blocked, avail;
        if (inv.UseRateCalendar)
        {
            var up = inv.Rates.Where(r => r.Date >= today && !r.IsClosed).ToList();
            forSale = up.Sum(r => r.TotalQuantity); avail = up.Sum(r => r.AvailableQuantity); blocked = up.Sum(r => r.BlockedQuantity); sold = forSale - avail;
        }
        else { forSale = inv.TotalQuantity; avail = inv.AvailableQuantity; blocked = inv.BlockedQuantity; sold = forSale - avail; }
        var why = Unsupported(inv);
        return new SeatsView(inv.Id, inv.Title, inv.Unit, why == null, why, inv.UseRateCalendar, forSale, sold, blocked, avail, buckets, dates, history);
    }

    public async Task<SeatsResult> ApplyAsync(Inventory inv, SeatsRequest r, int userId, int? staffId, string byName)
    {
        if (Unsupported(inv) is { } why) throw new AppException(why);
        var action = (r.Action ?? "").Trim().ToLowerInvariant();
        if (!Actions.Contains(action)) throw new AppException("Choose add, reduce, block or release.");
        if (r.Quantity is < 1 or > 10_000) throw new AppException("Enter how many (1 to 10,000).");
        var n = r.Quantity;
        var u = inv.Unit;
        var note = string.IsNullOrWhiteSpace(r.Note) ? null : r.Note.Trim()[..Math.Min(500, r.Note.Trim().Length)];
        var fb = FareBuckets.Parse(inv.FareBucketsJson);
        FareBucket? bucket = null;
        if (fb != null)
        {
            bucket = r.BucketId is { Length: > 0 } bid ? fb.FirstOrDefault(b => b.Id == bid) ?? throw new AppException("Pick one of the fare buckets.")
                : fb.Count == 1 ? fb[0] : throw new AppException("Pick the fare bucket (Saver, Value…).");
        }
        DateTime? dFrom = null, dTo = null; var dates = 0;
        var today = DateTime.UtcNow.Date;

        if (!inv.UseRateCalendar)
        {
            var sold = inv.TotalQuantity - inv.AvailableQuantity;
            if (fb != null)
            {
                var left = FareBuckets.PerBucket(fb, sold)[bucket!.Id].Left;
                var b = bucket;
                b = action switch
                {
                    "add" => b.Seats + n > 1000 ? throw new AppException("A fare bucket holds up to 1,000 seats.") : b with { Seats = b.Seats + n },
                    "reduce" => n > left ? throw new AppException($"Only {left} unsold seat(s) in {b.Name}.") : b with { Seats = b.Seats - n },
                    "block" => n > left ? throw new AppException($"Only {left} unsold seat(s) in {b.Name} to block.") : b with { Seats = b.Seats - n, Blocked = b.Blocked + n },
                    _ => n > b.Blocked ? throw new AppException($"Only {b.Blocked} blocked seat(s) in {b.Name}.") : b with { Seats = b.Seats + n, Blocked = b.Blocked - n },
                };
                if (b.Seats + b.Blocked <= 0) throw new AppException($"{b.Name} would have no seats left: remove the bucket in Edit instead.");
                fb = fb.Select(x => x.Id == b.Id ? b : x).ToList();
                inv.FareBucketsJson = FareBuckets.Serialize(fb);
                inv.TotalQuantity = FareBuckets.Seats(fb);
                inv.AvailableQuantity = inv.TotalQuantity - sold;
                inv.BlockedQuantity = fb.Sum(x => x.Blocked);
            }
            else
            {
                switch (action)
                {
                    case "add": inv.TotalQuantity += n; inv.AvailableQuantity += n; break;
                    case "reduce":
                        if (n > inv.AvailableQuantity) throw new AppException($"Only {inv.AvailableQuantity} unsold {u}(s) to take away ({sold} already booked).");
                        inv.TotalQuantity -= n; inv.AvailableQuantity -= n; break;
                    case "block":
                        if (n > inv.AvailableQuantity) throw new AppException($"Only {inv.AvailableQuantity} unsold {u}(s) to block.");
                        inv.TotalQuantity -= n; inv.AvailableQuantity -= n; inv.BlockedQuantity += n; break;
                    default:
                        if (n > inv.BlockedQuantity) throw new AppException($"Only {inv.BlockedQuantity} blocked {u}(s) to release.");
                        inv.TotalQuantity += n; inv.AvailableQuantity += n; inv.BlockedQuantity -= n; break;
                }
            }
            if (inv.AvailableQuantity == 0 && inv.Status == InventoryStatus.Active) inv.Status = InventoryStatus.SoldOut;
            else if (inv.AvailableQuantity > 0 && inv.Status == InventoryStatus.SoldOut) inv.Status = InventoryStatus.Active;
        }
        else if (fb != null && action is "add" or "reduce" && r.From == null)
        {
            // Series fare: adding / taking away seats in a bucket changes every upcoming date (like the bucket's seats in Edit).
            var future = inv.Rates.Where(x => x.Date >= today).ToList();
            if (action == "reduce")
                foreach (var x in future)
                {
                    var left = FareBuckets.PerBucket(FareBuckets.ForDate(fb, x), x.TotalQuantity - x.AvailableQuantity)[bucket!.Id].Left;
                    if (n > left) throw new AppException($"Only {left} unsold seat(s) in {bucket.Name} on {x.Date:dd MMM yyyy}.");
                }
            var b = action == "add" ? bucket! with { Seats = bucket!.Seats + n } : bucket! with { Seats = bucket!.Seats - n };
            if (b.Seats > 1000) throw new AppException("A fare bucket holds up to 1,000 seats.");
            if (b.Seats + b.Blocked <= 0) throw new AppException($"{b.Name} would have no seats left: remove the bucket in Edit instead.");
            fb = fb.Select(x => x.Id == b.Id ? b : x).ToList();
            inv.FareBucketsJson = FareBuckets.Serialize(fb);
            foreach (var x in future)
            {
                var s = x.TotalQuantity - x.AvailableQuantity;
                x.TotalQuantity += action == "add" ? n : -n; x.AvailableQuantity = x.TotalQuantity - s;
            }
            dates = future.Count;
            MarketService.RecalcCalendarSummary(inv);
        }
        else
        {
            if (r.From == null) throw new AppException("Pick the date (or the first and last date).");
            dFrom = r.From.Value.Date; dTo = (r.To ?? r.From).Value.Date;
            if (dTo < dFrom) throw new AppException("The last date can't be before the first.");
            if (dTo.Value < today) throw new AppException("Pick dates that are still to come.");
            var days = r.Weekdays is { Count: > 0 } ? r.Weekdays.ToHashSet() : null;
            var list = inv.Rates.Where(x => x.Date >= dFrom && x.Date <= dTo && x.Date >= today && (days == null || days.Contains(x.Date.DayOfWeek))).OrderBy(x => x.Date).ToList();
            if (list.Count == 0) throw new AppException("No dates on sale in that range. Add dates on the rate calendar first.");
            // All or nothing: check every date first.
            foreach (var x in list)
            {
                var sold = x.TotalQuantity - x.AvailableQuantity;
                if (fb != null)
                {
                    var eff = FareBuckets.ForDate(fb, x);
                    var left = FareBuckets.PerBucket(eff, sold)[bucket!.Id].Left;
                    var blk = FareBuckets.ParseRate(x.BucketsJson)?.FirstOrDefault(y => y.Id == bucket.Id)?.Blocked ?? 0;
                    if (action == "block" && n > left) throw new AppException($"Only {left} unsold seat(s) in {bucket.Name} on {x.Date:dd MMM yyyy}.");
                    if (action == "release" && n > blk) throw new AppException($"Only {blk} blocked seat(s) in {bucket.Name} on {x.Date:dd MMM yyyy}.");
                }
                else
                {
                    if (action is "reduce" or "block" && n > x.AvailableQuantity) throw new AppException($"Only {x.AvailableQuantity} unsold {u}(s) on {x.Date:dd MMM yyyy}.");
                    if (action == "release" && n > x.BlockedQuantity) throw new AppException($"Only {x.BlockedQuantity} blocked {u}(s) on {x.Date:dd MMM yyyy}.");
                }
            }
            foreach (var x in list)
            {
                if (fb != null)
                {
                    var rows = FareBuckets.ParseRate(x.BucketsJson) ?? [];
                    var i = rows.FindIndex(y => y.Id == bucket!.Id);
                    var cur = i >= 0 ? rows[i].Blocked : 0;
                    var nb = action == "block" ? cur + n : cur - n;
                    if (i >= 0) rows[i] = rows[i] with { Blocked = nb }; else rows.Add(new RateBucket(bucket!.Id, null, null, nb));
                    x.BucketsJson = FareBuckets.SerializeRate(rows);
                }
                var d = action switch { "add" => n, "release" => n, _ => -n };
                x.TotalQuantity += d; x.AvailableQuantity += d;
                if (action == "block") x.BlockedQuantity += n;
                if (action == "release") x.BlockedQuantity -= n;
            }
            dates = list.Count;
            dFrom = list[0].Date; dTo = list[^1].Date;
            MarketService.RecalcCalendarSummary(inv);
        }
        StockRules.Rearm(inv);
        inv.UpdatedAt = DateTime.UtcNow;

        var view = await ViewForAfter(inv);
        var after = $"For sale {view.ForSale} · Sold {view.Sold} · Blocked {view.Blocked} · Left {view.Available}";
        db.StockChanges.Add(new StockChange
        {
            InventoryId = inv.Id, SellerId = inv.SellerId, Action = action, Quantity = n, DateFrom = dFrom, DateTo = dTo, Dates = dates,
            BucketId = bucket?.Id, BucketName = bucket?.Name, Note = note, ByUserId = userId, ByStaffId = staffId, ByName = byName, After = after,
        });
        await db.SaveChangesAsync();
        var verb = action switch { "add" => "added", "reduce" => "taken away", "block" => "blocked (not for sale)", _ => "released for sale" };
        var where = (bucket != null ? $" in {bucket.Name}" : "") + (dFrom != null ? dates == 1 ? $" on {dFrom:dd MMM yyyy}" : $" on {dates} dates ({dFrom:dd MMM yyyy} – {dTo:dd MMM yyyy})" : dates > 0 ? $" on all {dates} upcoming dates" : "");
        // Audit log (owner, 26 Nov 2026: "logs"): its own entry with the dates, bucket and note, besides the listing's old → new totals.
        await audit.LogAsync(AuditCategory.Change, $"seats.{action}", $"Seats: {n} {u}(s) {verb}{where} · {inv.Title}", inv.SellerId, action is "reduce" or "block" ? AuditSeverity.Warning : AuditSeverity.Info,
            [new("Action", null, verb), new("Quantity", null, n.ToString()), new("Dates", null, dFrom == null ? (dates > 0 ? $"all {dates} upcoming dates" : "whole listing") : $"{dFrom:yyyy-MM-dd} – {dTo:yyyy-MM-dd} ({dates})"),
             new("Fare bucket", null, bucket?.Name ?? "—"), new("Note", null, note ?? "—"), new("After", null, after)],
            byName, "Agent", userId, entityType: "Inventory", entityId: inv.Id.ToString());
        return new SeatsResult($"{n} {u}(s) {verb}{where}. {after}.", await ViewAsync(inv));
    }

    private static Task<(int ForSale, int Sold, int Blocked, int Available)> Totals(Inventory inv)
    {
        var today = DateTime.UtcNow.Date;
        if (!inv.UseRateCalendar) return Task.FromResult((inv.TotalQuantity, inv.TotalQuantity - inv.AvailableQuantity, inv.BlockedQuantity, inv.AvailableQuantity));
        var up = inv.Rates.Where(r => r.Date >= today && !r.IsClosed).ToList();
        return Task.FromResult((up.Sum(r => r.TotalQuantity), up.Sum(r => r.TotalQuantity - r.AvailableQuantity), up.Sum(r => r.BlockedQuantity), up.Sum(r => r.AvailableQuantity)));
    }
    private static async Task<(int ForSale, int Sold, int Blocked, int Available)> ViewForAfter(Inventory inv) => await Totals(inv);
}

[ApiController]
[Authorize]
[Route("api/inventory/{id:int}/seats")]
public class SeatsController(SeatsService svc, AppDbContext db) : ControllerBase
{
    [HttpGet]
    public async Task<SeatsView> Get(int id) => await svc.ViewAsync(await svc.LoadAsync(id, User.UserId()));

    [HttpPost]
    public async Task<SeatsResult> Post(int id, SeatsRequest r)
    {
        var inv = await svc.LoadAsync(id, User.UserId());
        var name = User.StaffName() ?? await db.Users.Where(u => u.Id == User.UserId()).Select(u => u.FirstName + " " + u.LastName).FirstOrDefaultAsync() ?? "";
        return await svc.ApplyAsync(inv, r, User.UserId(), User.StaffId(), name.Trim());
    }
}
