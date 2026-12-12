using System.Text.Json.Nodes;
using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>An ID document a buyer can upload. Back: the document has a back side; BackRequired: both sides are needed.</summary>
public record DocIdType(string Code, string Label, bool Back, bool BackRequired, string? Note = null);

/// <summary>
/// What the booking form asks for. Need: "none" / "anyId" / "passport". Mode: "required" (before the booking is placed), "optional",
/// "later" (due DaysBefore days before travel). Source: "default" (by product), "seller" (the listing's own setting) or "visa".
/// </summary>
public record DocRuleDto(string Need, string Mode, int DaysBefore, bool Required, bool International, string Source, string Reason, List<DocIdType> Types,
    string DefaultNeed, string DefaultMode);

/// <summary>The seller's own setting on a listing (attribute "docRule"): need "default" / "none" / "anyId" / "passport", mode, days before travel.</summary>
public record DocRuleSetting(string? Need, string? Mode, int? DaysBefore);

/// <summary>
/// Travellers' documents by product (owner, 26 Nov 2026: "All the booking passport documents, is it good? Necessary page only, or select the ID type,
/// or any better idea" → all four: rules by product, the ID type by the buyer's market, the seller's own setting per listing, upload later).
/// The one place that decides what a booking asks for; the booking form, the booking's documents box, the to-do and the reminder job read it.
/// </summary>
public static class DocRules
{
    public const string AttrKey = "docRule";
    public const int DefaultDaysBefore = 7;
    public static readonly string[] Needs = ["none", "anyId", "passport"];
    public static readonly string[] Modes = ["required", "optional", "later"];

    /// <summary>Every document type on a booking (Passport / PanCard / Other kept for older rows).</summary>
    public static readonly string[] AllTypes = ["Passport", "Aadhaar", "PanCard", "DrivingLicence", "VoterId", "EmiratesId", "NationalId", "Other"];
    public static readonly string[] IdTypes = ["Passport", "Aadhaar", "PanCard", "DrivingLicence", "VoterId", "EmiratesId", "NationalId"];

    public static string Label(string type, string? market = null) => type switch
    {
        "PanCard" => "PAN card", "Aadhaar" => "Aadhaar (masked)", "DrivingLicence" => market == "US" ? "Driver's licence" : "Driving licence",
        "VoterId" => "Voter ID", "EmiratesId" => "Emirates ID", "NationalId" => "National ID", _ => type,
    };

    /// <summary>Both sides needed (passport, Aadhaar); the rest need the front, the back is optional.</summary>
    public static bool BackRequired(string type) => type is "Passport" or "Aadhaar";

    private static DocIdType T(string code, string? market, string? note = null) =>
        new(code, Label(code, market), true, BackRequired(code), note);

    /// <summary>The ID types by the buyer agency's market (owner: IN Passport / Aadhaar (masked) / PAN / Driving licence / Voter ID; AE Passport / Emirates ID;
    /// US Passport / Driver's licence; others Passport / National ID / Driving licence).</summary>
    public static List<DocIdType> TypesFor(string? market, string need, bool aadhaarAllowed = true)
    {
        if (need == "none") return [];
        if (need == "passport") return [T("Passport", market)];
        return market switch
        {
            "IN" => new List<DocIdType?> { T("Passport", market), aadhaarAllowed ? T("Aadhaar", market, "Masked Aadhaar only (last 4 digits visible)") : null, T("PanCard", market), T("DrivingLicence", market), T("VoterId", market) }
                .OfType<DocIdType>().ToList(),
            "AE" => [T("Passport", market), T("EmiratesId", market)],
            "US" => [T("Passport", market), T("DrivingLicence", market)],
            _ => [T("Passport", market), T("NationalId", market), T("DrivingLicence", market)],
        };
    }

    public static string CountryOfMarket(string? market, string? fallback = null) => market switch
    {
        "IN" => "India", "AE" => "United Arab Emirates", "US" => "United States", _ => string.IsNullOrWhiteSpace(fallback) ? "India" : fallback!,
    };

    // ---------------- International ----------------

    /// <summary>The country of a typed place: airport code, the place list (cities, points, pins), a country name, then the world airports' cities.</summary>
    public static string? CountryOf(string? text)
    {
        if (string.IsNullOrWhiteSpace(text)) return null;
        if (FlightMaster.CodeOf(text) is { } code && FlightMaster.Airport(code) is { } a) return a.Country;
        foreach (var part in Places.StripPin(text).Split(',').Select(x => x.Trim()).Where(x => x.Length > 0).Reverse())
        {
            if (Places.Tree.FirstOrDefault(c => c.Name.Equals(part, StringComparison.OrdinalIgnoreCase)) is { } c) return c.Name;
            if (Places.HomeOf(part).Country is { } h) return h;
        }
        if (Places.Find(text) is { } p && !string.IsNullOrWhiteSpace(p.Country)) return p.Country;
        var first = Places.StripPin(text).Split(',')[0].Trim();
        return FlightMaster.Airports.Values.FirstOrDefault(x => x.City.Equals(first, StringComparison.OrdinalIgnoreCase))?.Country;
    }

    /// <summary>The countries a listing goes to: origin / destination, package destinations, cruise ports, visa country.</summary>
    public static HashSet<string> Countries(Inventory i)
    {
        var set = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        void Add(string? place) { if (CountryOf(place) is { } c) set.Add(c); }
        Add(i.Origin); Add(i.Destination);
        if (Packages.Parse(i.PackageJson) is { } p)
            foreach (var d in p.Destinations ?? []) { if (Places.HomeOf(d.City).Country is { } hc) set.Add(hc); else if (!string.IsNullOrWhiteSpace(d.Country)) set.Add(d.Country); }
        if (Cruises.Parse(i.CruiseJson) is { } cr)
            foreach (var d in cr.Days ?? []) { if (d.AtSea) continue; if (!string.IsNullOrWhiteSpace(d.Country)) set.Add(d.Country!); else Add(d.Port); }
        if (Visas.Parse(i.VisaJson) is { } v) Add(v.Country);
        return set;
    }

    /// <summary>International for this buyer: a place of the listing is outside the buyer agency's country (a package typed International counts too).</summary>
    public static bool IsInternational(Inventory i, string buyerCountry)
    {
        if (Packages.Parse(i.PackageJson)?.PackageType is { } t && t.Equals("International", StringComparison.OrdinalIgnoreCase)) return true;
        return Countries(i).Any(c => !c.Equals(buyerCountry, StringComparison.OrdinalIgnoreCase));
    }

    // ---------------- The rule ----------------

    /// <summary>By product (owner's table): visa passport required; flights, holidays and cruises passport when international, else any ID;
    /// hotel, bus, helicopter, charter any ID (optional); activities, sightseeing, car / transfers, airport services, insurance, rail, MICE, events none.</summary>
    public static (string Need, string Mode) Default(InventoryCategory cat, bool international) => cat switch
    {
        InventoryCategory.Visa => ("passport", "required"),
        InventoryCategory.Airline or InventoryCategory.Holidays or InventoryCategory.Cruise => international ? ("passport", "optional") : ("anyId", "optional"),
        InventoryCategory.Hotel or InventoryCategory.Bus or InventoryCategory.Charter or InventoryCategory.Helicopter => ("anyId", "optional"),
        _ => ("none", "optional"),
    };

    /// <summary>The seller's setting in the listing attributes (a JSON object or JSON text).</summary>
    public static DocRuleSetting? Setting(string? attributesJson)
    {
        var node = (Json.ParseObject(attributesJson) as JsonObject)?[AttrKey];
        return Read(node);
    }

    private static DocRuleSetting? Read(JsonNode? node)
    {
        if (node == null) return null;
        try
        {
            var obj = node is JsonValue v && v.TryGetValue<string>(out var s) ? JsonNode.Parse(s) as JsonObject : node as JsonObject;
            if (obj == null) return null;
            int? days = null;
            if (obj["daysBefore"] is JsonValue dv) { if (dv.TryGetValue<int>(out var di)) days = di; else if (dv.TryGetValue<string>(out var ds) && int.TryParse(ds, out var dp)) days = dp; }
            return new DocRuleSetting(obj["need"]?.ToString(), obj["mode"]?.ToString(), days);
        }
        catch { return null; }
    }

    /// <summary>The rule for a buyer of a listing (resale: pass the root listing; its rule applies down the chain).</summary>
    public static DocRuleDto For(Inventory root, string? buyerMarket, string? buyerCountry = null, bool aadhaarAllowed = true) =>
        For(root.Category, IsInternational(root, CountryOfMarket(buyerMarket, buyerCountry)), Setting(root.AttributesJson), buyerMarket, aadhaarAllowed);

    public static DocRuleDto For(InventoryCategory cat, bool intl, DocRuleSetting? s, string? buyerMarket, bool aadhaarAllowed = true)
    {
        var (dNeed, dMode) = Default(cat, intl);
        var need = dNeed; var mode = dMode; var source = "default";
        var days = DefaultDaysBefore;
        if (s != null && cat != InventoryCategory.Visa)
        {
            if (s.Need is { } n && Needs.Contains(n) && n != need) { need = n; source = "seller"; }
            if (s.Mode is { } m && Modes.Contains(m) && m != mode) { mode = m; source = "seller"; }
            if (s.DaysBefore is { } d) days = Math.Clamp(d, 0, 60);
        }
        // Visa listings never go below "passport required" (the visa tracker needs it).
        if (cat == InventoryCategory.Visa) { need = "passport"; mode = "required"; source = "visa"; }
        if (need == "none") mode = "optional";
        var reason = need switch
        {
            "none" => "No travellers' documents needed",
            "passport" => cat == InventoryCategory.Visa ? "Visa: passport front and back needed" : intl ? "International trip: passport needed" : "Passport needed",
            _ => cat == InventoryCategory.Helicopter ? "Any government ID (the operator checks ID)" : "Any government ID",
        };
        if (need != "none")
            reason += mode switch
            {
                "required" => cat == InventoryCategory.Visa ? "" : " · required before booking",
                "later" => $" · upload later, due {days} day{(days == 1 ? "" : "s")} before travel",
                _ => " (optional)",
            };
        return new DocRuleDto(need, mode, days, need != "none" && mode == "required", intl, source, reason, TypesFor(buyerMarket, need, aadhaarAllowed), dNeed, dMode);
    }

    /// <summary>Listing save: keeps a valid seller setting (or none). Visa listings can't go below passport required; "default" + "optional" = nothing stored.</summary>
    public static void Normalize(InventoryCategory cat, JsonObject attrs)
    {
        if (!attrs.ContainsKey(AttrKey)) return;
        var s = Read(attrs[AttrKey]);
        attrs.Remove(AttrKey);
        if (s == null || cat == InventoryCategory.Visa) return;
        var need = s.Need is { } n && Needs.Contains(n) ? n : "default";
        var mode = s.Mode is { } m && Modes.Contains(m) ? m : "default";
        if (need == "default" && mode == "default") return;
        var days = Math.Clamp(s.DaysBefore ?? DefaultDaysBefore, 0, 60);
        attrs[AttrKey] = Json.Serialize(new { need, mode, daysBefore = days });
    }

    // ---------------- Documents on a booking ----------------

    /// <summary>Has this traveller got what the rule needs? Passport: front and back. Any ID: one ID type with its front (and back for passport / Aadhaar).</summary>
    public static bool Satisfied(string need, IEnumerable<TravellerDocument> docs)
    {
        if (need == "none") return true;
        var list = docs.ToList();
        bool Has(string type) => list.Any(d => d.DocType == type && d.Part == "Front") && (!BackRequired(type) || list.Any(d => d.DocType == type && d.Part == "Back"));
        return need == "passport" ? Has("Passport") : IdTypes.Any(Has);
    }

    /// <summary>Upload later: due N days before travel; a travel date closer than that = due at once (the booking day).</summary>
    public static DateTime? DueDate(DateTime? travelDate, DateTime bookedAt, int daysBefore)
    {
        if (travelDate == null) return null;
        var due = travelDate.Value.Date.AddDays(-daysBefore);
        return due < bookedAt.Date ? bookedAt.Date : due;
    }
}

/// <summary>A booking whose travellers' documents are to be uploaded later (the end buyer's booking, the root where the documents live).</summary>
public record DocsDueRow(Booking Leaf, Booking Root, DocRuleDto Rule, DateTime Due, int Missing, int Travellers);

/// <summary>Upload later: what is due, the buyer's to-do and the reminders (3 days before, on the day, overdue to the seller).</summary>
public class DocsDueService(AppDbContext db, NotificationService notify)
{
    public async Task<bool> AadhaarAllowedAsync() =>
        await db.SiteSettings.AsNoTracking().Where(s => s.Key == "docs.aadhaar").Select(s => s.Value).FirstOrDefaultAsync() != "false";

    /// <summary>The root booking (where documents live) above a booking.</summary>
    public async Task<Booking> RootAsync(Booking b)
    {
        var root = b;
        for (var k = 0; k < MarketService.MaxChainDepth && root.UpstreamBookingId != null; k++)
            root = await db.Bookings.AsNoTracking().Include(x => x.Inventory).FirstOrDefaultAsync(x => x.Id == root.UpstreamBookingId) ?? root;
        return root;
    }

    /// <summary>End buyers' bookings (or one buyer's) with "upload later" documents still missing, travel not long past.</summary>
    public async Task<List<DocsDueRow>> PendingAsync(int? buyerId = null, DateTime? at = null)
    {
        var today = (at ?? DateTime.UtcNow).Date;
        var from = today.AddDays(-3);
        var q = db.Bookings.AsNoTracking().Include(b => b.Inventory).Include(b => b.Buyer).Include(b => b.Seller)
            .Where(b => (b.Status == BookingStatus.Pending || b.Status == BookingStatus.Confirmed) && b.BuyerId != b.SellerId && b.TravelDate != null && b.TravelDate >= from
                        && b.Inventory.Category != InventoryCategory.Visa
                        && (b.Inventory.AttributesJson.Contains("later") || b.Inventory.SourceInventoryId != null)
                        && !db.Bookings.Any(x => x.UpstreamBookingId == b.Id));
        if (buyerId != null) q = q.Where(b => b.BuyerId == buyerId);
        var leaves = await q.OrderBy(b => b.TravelDate).Take(500).ToListAsync();
        var aadhaar = await AadhaarAllowedAsync();
        var rows = new List<DocsDueRow>();
        foreach (var leaf in leaves)
        {
            var root = leaf.UpstreamBookingId == null ? leaf : await RootAsync(leaf);
            var rule = DocRules.For(root.Inventory, leaf.Buyer.MarketCode, leaf.Buyer.Country, aadhaar);
            if (rule.Mode != "later" || rule.Need == "none") continue;
            var due = DocRules.DueDate(leaf.TravelDate, leaf.CreatedAt, rule.DaysBefore)!.Value;
            var (missing, count) = await MissingAsync(root, rule.Need);
            if (missing > 0) rows.Add(new DocsDueRow(leaf, root, rule, due, missing, count));
        }
        return rows;
    }

    /// <summary>Travellers without the needed document on the root booking.</summary>
    public async Task<(int Missing, int Travellers)> MissingAsync(Booking root, string need)
    {
        var people = Json.Deserialize<List<TravellerDto>>(root.TravellersJson) ?? [];
        var count = Math.Max(1, people.Count);
        if (need == "none") return (0, count);
        var docs = await db.TravellerDocuments.AsNoTracking().Where(d => d.BookingId == root.Id).ToListAsync();
        var missing = Enumerable.Range(0, count).Count(k => !DocRules.Satisfied(need, docs.Where(d => d.TravellerIndex == k)));
        return (missing, count);
    }

    /// <summary>Reminders, each once: 3 days before the due date and on it (buyer), overdue (buyer + seller). Returns how many were sent.</summary>
    public async Task<int> RunAsync(DateTime? at = null)
    {
        var today = (at ?? DateTime.UtcNow).Date;
        var sent = 0;
        foreach (var r in await PendingAsync(null, at))
        {
            var key = $"docs.sent.{r.Leaf.Id}";
            var row = await db.SiteSettings.FirstOrDefaultAsync(s => s.Key == key);
            var done = (row?.Value ?? "").Split(',', StringSplitOptions.RemoveEmptyEntries).ToHashSet();
            var b = r.Leaf;
            var what = r.Rule.Need == "passport" ? "passport (front and back)" : "government ID";
            var link = $"/app/trips?booking={b.Id}";
            var step = today > r.Due ? "over" : today == r.Due ? "due" : today >= r.Due.AddDays(-3) ? "r3" : null;
            if (step == null || done.Contains(step)) continue;
            if (step == "over")
            {
                await notify.NotifyAsync(b.BuyerId, "docs.due", $"Travellers' documents overdue: {b.Reference}",
                    $"{r.Missing} of {r.Travellers} traveller(s) on {b.Reference} ({b.Inventory.Title}) still need their {what}. They were due by {r.Due:dd MMM yyyy}. Upload them on the booking.", link);
                await notify.NotifyAsync(b.SellerId, "docs.due", $"Documents missing: {b.Reference}",
                    $"{b.Buyer.AgencyName} has not uploaded the travellers' documents for {b.Reference} ({b.Inventory.Title}): {r.Missing} traveller(s) missing, due by {r.Due:dd MMM yyyy}.", $"/app/sales?booking={b.Id}");
                if (r.Root.Id != b.Id && r.Root.SellerId != b.SellerId)
                    await notify.NotifyAsync(r.Root.SellerId, "docs.due", $"Documents missing: {r.Root.Reference}",
                        $"Travellers' documents for {r.Root.Reference} ({r.Root.Inventory.Title}) are overdue: {r.Missing} traveller(s) missing.", $"/app/sales?booking={r.Root.Id}");
            }
            else
                await notify.NotifyAsync(b.BuyerId, "docs.due", step == "due" ? $"Travellers' documents due today: {b.Reference}" : $"Travellers' documents due by {r.Due:dd MMM yyyy}: {b.Reference}",
                    $"Upload the {what} for {r.Missing} traveller(s) on {b.Reference} ({b.Inventory.Title}) by {r.Due:dd MMM yyyy}.", link);
            done.Add(step);
            if (step == "over") done.Add("due");
            if (row == null) db.SiteSettings.Add(new SiteSetting { Key = key, Value = string.Join(',', done) }); else row.Value = string.Join(',', done);
            await db.SaveChangesAsync();
            sent++;
        }
        return sent;
    }
}

/// <summary>Reminds buyers about travellers' documents to upload later (every 30 minutes; once-only job in cluster mode).</summary>
public class DocsDueJob(IServiceScopeFactory scopes, ILogger<DocsDueJob> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        try { await Task.Delay(TimeSpan.FromSeconds(90), ct); } catch (OperationCanceledException) { return; }
        while (!ct.IsCancellationRequested)
        {
            try { using var scope = scopes.CreateScope(); var n = await scope.ServiceProvider.GetRequiredService<DocsDueService>().RunAsync(); if (n > 0) log.LogInformation("Sent {Count} document reminder(s)", n); }
            catch (OperationCanceledException) { return; }
            catch (Exception ex) { log.LogWarning(ex, "Document reminders failed"); }
            try { await Task.Delay(TimeSpan.FromMinutes(30), ct); } catch (OperationCanceledException) { return; }
        }
    }
}

[ApiController]
[Authorize]
public class DocRulesController(AppDbContext db, DocsDueService due) : ControllerBase
{
    public record DocRulePreviewRequest(InventoryCategory Category, string? Origin, string? Destination, string? PackageType, List<string>? Places);

    /// <summary>The listing form: the product default for this listing (as the seller's own market would see it), so the form never re-implements the rules.</summary>
    [HttpPost("/api/doc-rules/preview")]
    public async Task<DocRuleDto> Preview(DocRulePreviewRequest r)
    {
        var me = await db.Users.AsNoTracking().FirstAsync(u => u.Id == User.UserId());
        var country = DocRules.CountryOfMarket(me.MarketCode, me.Country);
        var intl = (r.PackageType?.Equals("International", StringComparison.OrdinalIgnoreCase) ?? false)
            || new[] { r.Origin, r.Destination }.Concat(r.Places ?? []).Select(DocRules.CountryOf).Any(c => c != null && !c.Equals(country, StringComparison.OrdinalIgnoreCase));
        return DocRules.For(r.Category, intl, null, me.MarketCode, await due.AadhaarAllowedAsync());
    }

    /// <summary>Runs the document reminders now (admin; tests pass a date).</summary>
    [HttpPost("/api/admin/docs-due/run"), Authorize(Roles = nameof(UserRole.Admin))]
    public async Task<IActionResult> Run([FromQuery] DateTime? at) => Ok(new { sent = await due.RunAsync(at) });
}
