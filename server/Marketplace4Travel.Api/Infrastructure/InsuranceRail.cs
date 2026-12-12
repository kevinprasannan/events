using System.Globalization;
using System.Text.Json.Nodes;
using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>Insurance: the trip length (days) and each traveller's age. Rail: the pass option and travellers by type.</summary>
public record InsurancePick(int Days, List<int> Ages);
public record RailPick(string OptionId, int Adults, int Youths = 0, int Seniors = 0, int Children = 0);
/// <summary>Price per traveller: rows = trip length up to N days, columns = age up to N years.</summary>
public record InsuranceRates(List<int> DayBands, List<int> AgeBands, List<List<decimal>> Prices);
public record RailOption(string Id, string Name, string? Class, decimal Adult, decimal? Youth, decimal? Senior, decimal? Child);

/// <summary>
/// Travel / holiday insurance and rail passes (owner, 25 Nov 2026: "can we start travel insurance, holiday insurance, Euro rail"; chose
/// insurance plans listed by licensed agencies only (IRDAI licence / POSP number, verified by MP4 admin before other agents see them) +
/// "Add travel insurance" at booking; one "Rail" category for Eurail / rail passes; IRCTC not now, an insurer API later). Prices live with
/// the listing's details: "insuranceRates" (per traveller by trip length × age) and "railOptions" (per pass option by traveller type); both
/// are the seller's own prices, so buyers get them through the normal levels (MarketService) and never see the base table.
/// </summary>
public static class InsuranceRail
{
    public const string RatesKey = "insuranceRates", OptionsKey = "railOptions";
    public static readonly string[] Private = [RatesKey, OptionsKey];

    /// <summary>The table as JSON: the listing form keeps details as text, so a table may come as a JSON string or as an object.</summary>
    private static string? Text(JsonNode? n) => n is JsonValue v && v.TryGetValue<string>(out var s) ? s : n?.ToJsonString();
    private static T? Read<T>(JsonNode? n) where T : class { try { return Text(n) is { Length: > 0 } t ? Json.Deserialize<T>(t) : null; } catch { return null; } }

    public static InsuranceRates? Rates(Inventory i) =>
        i.Category == InventoryCategory.Insurance && Json.ParseObject(i.AttributesJson) is JsonObject a ? Read<InsuranceRates>(a[RatesKey]) : null;
    public static List<RailOption>? Options(Inventory i) =>
        i.Category == InventoryCategory.Rail && Json.ParseObject(i.AttributesJson) is JsonObject a ? Read<List<RailOption>>(a[OptionsKey]) : null;

    /// <summary>The price for one traveller, or null when the plan doesn't cover that trip length or age.</summary>
    public static decimal? Price(InsuranceRates r, int days, int age)
    {
        var d = r.DayBands.FindIndex(x => days <= x); var g = r.AgeBands.FindIndex(x => age <= x);
        if (d < 0 || g < 0 || d >= r.Prices.Count || g >= r.Prices[d].Count) return null;
        var p = r.Prices[d][g];
        return p > 0 ? p : null;
    }

    public static decimal? RailPrice(RailOption o, string type) => type switch
    {
        "adult" => o.Adult, "youth" => o.Youth ?? o.Adult, "senior" => o.Senior ?? o.Adult, "child" => o.Child, _ => null,
    };

    /// <summary>Checks the tables on save and returns the "from" price for the listing (the lowest price), or null when there is no table.</summary>
    public static decimal? Prepare(InventoryCategory cat, JsonObject attrs)
    {
        if (cat == InventoryCategory.Insurance)
        {
            var r = Read<InsuranceRates>(attrs[RatesKey]);
            if (r == null || r.DayBands.Count == 0 || r.AgeBands.Count == 0) throw new AppException("Enter the price table: trip length (days) × age, price per traveller.");
            if (r.DayBands.Count > 20 || r.AgeBands.Count > 10) throw new AppException("Up to 20 trip lengths and 10 age bands.");
            if (r.DayBands.Any(x => x is < 1 or > 400) || r.DayBands.Zip(r.DayBands.Skip(1)).Any(p => p.Second <= p.First)) throw new AppException("Trip lengths must go up (e.g. 7, 15, 30, 60, 90, 180 days).");
            if (r.AgeBands.Any(x => x is < 0 or > 120) || r.AgeBands.Zip(r.AgeBands.Skip(1)).Any(p => p.Second <= p.First)) throw new AppException("Age bands must go up (e.g. 40, 60, 70, 80 years).");
            if (r.Prices.Count != r.DayBands.Count || r.Prices.Any(row => row.Count != r.AgeBands.Count)) throw new AppException("Fill in a price for every trip length and age (0 = not covered).");
            if (r.Prices.SelectMany(x => x).Any(p => p < 0 || p > 10_000_000)) throw new AppException("Check the prices.");
            var min = r.Prices.SelectMany(x => x).Where(p => p > 0).DefaultIfEmpty(0).Min();
            if (min <= 0) throw new AppException("At least one price must be more than 0.");
            attrs[RatesKey] = Json.Serialize(r with { Prices = r.Prices.Select(row => row.Select(p => Math.Round(p, 2)).ToList()).ToList() });
            return min;
        }
        if (cat == InventoryCategory.Rail)
        {
            var o = Read<List<RailOption>>(attrs[OptionsKey]);
            if (o == null || o.Count == 0) return null; // a simple rail listing at one price per unit
            if (o.Count > 30) throw new AppException("Up to 30 pass options.");
            var clean = new List<RailOption>();
            foreach (var x in o)
            {
                if (string.IsNullOrWhiteSpace(x.Name)) throw new AppException("Give each pass option a name (e.g. Global Pass, 4 days in 1 month).");
                if (x.Adult <= 0 || x.Adult > 10_000_000 || x.Youth is < 0 || x.Senior is < 0 || x.Child is < 0) throw new AppException($"Check the prices of \"{x.Name}\".");
                clean.Add(x with { Id = string.IsNullOrWhiteSpace(x.Id) ? Guid.NewGuid().ToString("N")[..8] : x.Id.Trim(), Name = x.Name.Trim()[..Math.Min(120, x.Name.Trim().Length)], Class = x.Class?.Trim() });
            }
            attrs[OptionsKey] = Json.Serialize(clean);
            return clean.Min(x => new[] { x.Adult, x.Youth ?? x.Adult, x.Senior ?? x.Adult }.Min());
        }
        return null;
    }

    /// <summary>The buyer's view on the listing page: the same tables at the buyer's level (null prices when the buyer may not see prices).</summary>
    public static void View(Inventory stock, JsonObject attrs, Func<decimal, decimal?> level)
    {
        foreach (var k in Private) attrs.Remove(k);
        if (Rates(stock) is { } r)
            attrs["insuranceTable"] = JsonNode.Parse(Json.Serialize(new { r.DayBands, r.AgeBands, Prices = r.Prices.Select(row => row.Select(p => p > 0 ? level(p) : null).ToList()).ToList() }));
        if (Options(stock) is { } o)
            attrs["railPrices"] = JsonNode.Parse(Json.Serialize(o.Select(x => new { x.Id, x.Name, x.Class, Adult = level(x.Adult), Youth = x.Youth is { } y ? level(y) : null, Senior = x.Senior is { } s ? level(s) : null, Child = x.Child is { } c ? (c == 0 ? 0 : level(c)) : null })));
    }

    /// <summary>Each traveller's base price for a booking (insurance by age, rail by type), with a summary for the booking.</summary>
    public static (List<decimal> People, string Summary)? People(Inventory stock, RateSelection? rate, int quantity)
    {
        if (stock.Category == InventoryCategory.Insurance && rate?.Insurance is { } ip)
        {
            var r = Rates(stock) ?? throw new AppException("This plan has no price table.");
            if (ip.Days is < 1 or > 400) throw new AppException("Enter the trip length in days.");
            if (ip.Ages.Count == 0 || ip.Ages.Count != quantity) throw new AppException($"Enter the age of each traveller ({quantity}).");
            var list = new List<decimal>();
            foreach (var age in ip.Ages)
                list.Add(Price(r, ip.Days, age) ?? throw new AppException(ip.Days > r.DayBands[^1] ? $"This plan covers trips up to {r.DayBands[^1]} days." : $"This plan does not cover a traveller aged {age}."));
            return (list, $"Insurance: {ip.Days} day(s), {ip.Ages.Count} traveller(s), ages {string.Join(", ", ip.Ages)}");
        }
        if (stock.Category == InventoryCategory.Rail && rate?.Rail is { } rp)
        {
            var o = Options(stock)?.FirstOrDefault(x => x.Id == rp.OptionId) ?? throw new AppException("Choose a pass option.");
            if (rp.Adults < 0 || rp.Youths < 0 || rp.Seniors < 0 || rp.Children < 0) throw new AppException("Check the travellers.");
            var n = rp.Adults + rp.Youths + rp.Seniors + rp.Children;
            if (n == 0 || n != quantity) throw new AppException($"Choose the travellers ({quantity}).");
            if (rp.Children > 0 && o.Child == null) throw new AppException($"\"{o.Name}\" has no child price.");
            var list = new List<decimal>();
            void Add(int k, string t) { for (var x = 0; x < k; x++) list.Add(RailPrice(o, t)!.Value); }
            Add(rp.Adults, "adult"); Add(rp.Youths, "youth"); Add(rp.Seniors, "senior"); Add(rp.Children, "child");
            var parts = new[] { (rp.Adults, "adult"), (rp.Youths, "youth"), (rp.Seniors, "senior"), (rp.Children, "child") }.Where(p => p.Item1 > 0).Select(p => $"{p.Item1} {p.Item2}");
            return (list, $"{o.Name}{(o.Class != null ? $" · {o.Class}" : "")}: {string.Join(", ", parts)}");
        }
        return null;
    }
}

public record InsuranceLicenceRequest(string Number, string Type, string? Insurer);
public record InsuranceLicenceView(string? Number, string? Type, string? Insurer, DateTime? VerifiedAt, string? Note);
public record InsuranceLicenceRow(int UserId, string Agency, string City, string Plan, string? Number, string? Type, string? Insurer, DateTime? VerifiedAt, int Plans);
public record InsuranceVerifyRequest(bool Verify, string? Note);
public record InsuranceQuoteRow(int InventoryId, string Title, string Seller, string? Insurer, string? PlanType, string? Region, string? SumInsured, decimal Total, string Currency, string Access);

[ApiController]
[Authorize]
public class InsuranceController(AppDbContext db, MarketService market, NotificationService notify, AuditService audit) : ControllerBase
{
    public static readonly string[] Types = ["IRDAI corporate agent", "IRDAI broker", "POSP", "Insurer (direct)", "Other licence"];

    [HttpGet("/api/account/insurance-licence")]
    public async Task<InsuranceLicenceView> Mine()
    {
        var u = await db.Users.AsNoTracking().FirstAsync(x => x.Id == User.UserId());
        return new InsuranceLicenceView(u.InsuranceLicence, u.InsuranceLicenceType, u.InsuranceInsurer, u.InsuranceVerifiedAt, null);
    }

    /// <summary>The agency enters its licence; a change of number needs MP4 to verify again.</summary>
    [HttpPut("/api/account/insurance-licence")]
    public async Task<InsuranceLicenceView> Save(InsuranceLicenceRequest r)
    {
        if (User.StaffId() != null && User.StaffRoleOf() != StaffRole.Manager) throw new AppException("Only the agency owner or a Manager can change the licence.", 403);
        var u = await db.Users.FirstAsync(x => x.Id == User.UserId());
        var num = (r.Number ?? "").Trim();
        if (num.Length is < 4 or > 60) throw new AppException("Enter your IRDAI licence / POSP number.");
        if (!Types.Contains(r.Type)) throw new AppException("Choose the licence type.");
        if (num != u.InsuranceLicence) u.InsuranceVerifiedAt = null;
        u.InsuranceLicence = num; u.InsuranceLicenceType = r.Type; u.InsuranceInsurer = string.IsNullOrWhiteSpace(r.Insurer) ? null : r.Insurer.Trim()[..Math.Min(120, r.Insurer.Trim().Length)];
        await db.SaveChangesAsync();
        if (u.InsuranceVerifiedAt == null)
            foreach (var a in await db.Users.AsNoTracking().Where(x => x.Role == UserRole.Admin && x.Status == AccountStatus.Active).Select(x => x.Id).ToListAsync())
                await notify.NotifyAsync(a, "insurance.licence", "Insurance licence to verify", $"{u.AgencyName} entered {r.Type} {num}.", "/admin/insurance", email: false);
        await db.SaveChangesAsync();
        return await Mine();
    }

    [HttpGet("/api/admin/insurance-licences"), Authorize(Roles = nameof(UserRole.Admin))]
    public async Task<List<InsuranceLicenceRow>> List()
    {
        var rows = await db.Users.AsNoTracking().Where(u => u.Role == UserRole.Agent && u.InsuranceLicence != null).OrderBy(u => u.InsuranceVerifiedAt != null).ThenBy(u => u.AgencyName).ToListAsync();
        var ids = rows.Select(r => r.Id).ToList();
        var plans = await db.Inventories.AsNoTracking().Where(i => ids.Contains(i.SellerId) && i.Category == InventoryCategory.Insurance && i.IssuedForId == null).GroupBy(i => i.SellerId).Select(g => new { g.Key, N = g.Count() }).ToDictionaryAsync(x => x.Key, x => x.N);
        return rows.Select(u => new InsuranceLicenceRow(u.Id, u.AgencyName, u.City, PlanRules.Name(u.Plan), u.InsuranceLicence, u.InsuranceLicenceType, u.InsuranceInsurer, u.InsuranceVerifiedAt, plans.GetValueOrDefault(u.Id))).ToList();
    }

    [HttpPost("/api/admin/insurance-licences/{id:int}"), Authorize(Roles = nameof(UserRole.Admin))]
    public async Task<IActionResult> Verify(int id, InsuranceVerifyRequest r)
    {
        var u = await db.Users.FirstOrDefaultAsync(x => x.Id == id && x.Role == UserRole.Agent && x.InsuranceLicence != null) ?? throw new AppException("Not found", 404);
        if (!r.Verify && string.IsNullOrWhiteSpace(r.Note)) throw new AppException("Give a reason: the agency is told.");
        u.InsuranceVerifiedAt = r.Verify ? DateTime.UtcNow : null;
        await notify.NotifyAsync(u.Id, "insurance.licence", r.Verify ? "Insurance licence verified" : "Insurance licence not accepted",
            r.Verify ? "Your insurance plans can now be seen and booked by other agents." : $"Your insurance plans are hidden from other agents. Reason: {r.Note!.Trim()}", "/app/profile");
        await db.SaveChangesAsync();
        await audit.LogAsync(AuditCategory.Change, r.Verify ? "insurance.verified" : "insurance.unverified", $"Insurance licence of {u.AgencyName} {(r.Verify ? "verified" : $"not accepted: {r.Note}")}", u.Id, AuditSeverity.Warning);
        return Ok(new { message = r.Verify ? "Verified." : "Not accepted." });
    }

    /// <summary>"Add travel insurance" at booking: the plans this agent can book, priced for the trip length and ages at the agent's level.</summary>
    [HttpGet("/api/insurance/quotes")]
    public async Task<List<InsuranceQuoteRow>> Quotes([FromQuery] int days, [FromQuery] string ages, [FromQuery] DateTime? date)
    {
        var me = User.UserId();
        var list = ages.Split(',', StringSplitOptions.RemoveEmptyEntries).Select(x => int.TryParse(x.Trim(), out var a) ? a : -1).ToList();
        if (days is < 1 or > 400 || list.Count is 0 or > 30 || list.Any(a => a is < 0 or > 120)) throw new AppException("Enter the trip length and each traveller's age.");
        var items = await market.VisibleTo(me, await market.MarketOf(me)).Include(i => i.Seller).Where(i => i.Category == InventoryCategory.Insurance && i.SourceInventoryId == null).ToListAsync();
        var conns = await market.ConnectionsAsBuyer(me);
        var rows = new List<InsuranceQuoteRow>();
        foreach (var i in items)
        {
            var c = conns.GetValueOrDefault(i.SellerId); var access = MarketService.AccessFor(me, i, c);
            if (!MarketService.CanRequest(i, access) || InsuranceRail.Rates(i) is not { } r) continue;
            var accepted = c?.Status == ConnectionStatus.Accepted ? c : null;
            var tier = MarketService.TierFor(accepted, false);
            decimal total = 0; var ok = true;
            foreach (var a in list) { if (InsuranceRail.Price(r, days, a) is { } p) total += MarketService.UnitPrice(i, tier, accepted, p); else { ok = false; break; } }
            if (!ok) continue;
            var at = Json.ParseObject(i.AttributesJson) as JsonObject;
            string? A(string k) => at?[k]?.ToString();
            rows.Add(new InsuranceQuoteRow(i.Id, i.Title, i.Seller.AgencyName, A("insurer"), A("planType"), A("region"), A("sumInsured"), Math.Round(total, 2), i.Currency, access.ToString()));
        }
        return rows.OrderBy(r => r.Total).Take(20).ToList();
    }
}
