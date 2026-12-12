using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>
/// Chat that sells (owner, 30 Nov 2026: "support chat for product queries; admin level small chat support; customer portal chat: all the
/// packages, activities, offline content using chat, need to get buy"; chose matching listings + help, admin chat = help + live figures +
/// find products / agencies, agency-website chat = its listings (with details) + its own FAQ + about / contact, buying on the website).
/// ChatProductService finds listings for a free-text question through the same visibility and prices as Search (an agency its own level,
/// an agency website its catalogue at its markup, a visitor the public view), loosely by words (title, places, description), cheapest first.
/// </summary>
public record ChatProduct(int Id, string Title, string Category, string? Place, decimal? Price, string Currency, string Unit, string? Image, string? Seller, string Link, bool Instant, InventoryCategory Cat = default);

public class ChatProductService(CatalogService flights, ILogger<ChatProductService> log)
{
    private static readonly (string Word, InventoryCategory Cat)[] Words =
    [
        ("holiday", InventoryCategory.Holidays), ("package", InventoryCategory.Holidays), ("honeymoon", InventoryCategory.Holidays), ("itinerary", InventoryCategory.Holidays),
        ("hotel", InventoryCategory.Hotel), ("resort", InventoryCategory.Hotel), ("room", InventoryCategory.Hotel), ("stay", InventoryCategory.Hotel), ("villa", InventoryCategory.Hotel),
        ("sightseeing", InventoryCategory.Sightseeing), ("city tour", InventoryCategory.Sightseeing), ("excursion", InventoryCategory.Sightseeing),
        ("activit", InventoryCategory.Activity), ("adventure", InventoryCategory.Activity), ("safari", InventoryCategory.Activity), ("surf", InventoryCategory.Activity), ("diving", InventoryCategory.Activity),
        ("cruise", InventoryCategory.Cruise), ("visa", InventoryCategory.Visa), ("insurance", InventoryCategory.Insurance),
        ("car ", InventoryCategory.Car), ("cab", InventoryCategory.Car), ("taxi", InventoryCategory.Car), ("transfer", InventoryCategory.Car),
        ("bus", InventoryCategory.Bus), ("train", InventoryCategory.Rail), ("rail", InventoryCategory.Rail), ("eurail", InventoryCategory.Rail),
        ("event", InventoryCategory.Event), ("concert", InventoryCategory.Event), ("show", InventoryCategory.Event), ("match", InventoryCategory.Event),
        ("charter", InventoryCategory.Charter), ("yacht", InventoryCategory.Charter), ("private jet", InventoryCategory.Charter),
        ("mice", InventoryCategory.Mice), ("conference", InventoryCategory.Mice), ("incentive", InventoryCategory.Mice),
        ("helicopter", InventoryCategory.Helicopter), ("airport", InventoryCategory.AirportService), ("meet and greet", InventoryCategory.AirportService), ("lounge", InventoryCategory.AirportService),
    ];
    private static readonly InventoryCategory[] TripCats = [InventoryCategory.Holidays, InventoryCategory.Sightseeing, InventoryCategory.Activity, InventoryCategory.Hotel, InventoryCategory.Cruise, InventoryCategory.Event, InventoryCategory.Visa];
    private static readonly HashSet<string> Generic = new(["have", "any", "show", "available", "there", "package", "packages", "holiday", "holidays", "tour", "tours", "trip", "trips", "days", "day",
        "nights", "night", "cheap", "best", "price", "prices", "cost", "book", "booking", "want", "need", "looking", "family", "couple", "please", "options", "option", "some", "from", "with",
        "hotel", "hotels", "activity", "activities", "visa", "cruise", "cruises", "event", "events", "car", "cars", "bus", "train", "rail", "under", "below", "budget", "near", "list", "give", "tell"]);
    private static readonly Regex HowTo = new(@"^\s*(how\s+(do|can|to|should)|where\s+(do|can|is)|why|what\s+(is|does|are)\s+(the\s+)?(plan|add-?on|wallet|handshake|credit|fee|staff|role|crm|api|portal|website|setting))", RegexOptions.IgnoreCase);

    /// <summary>Whether a question looks like it is about products (a product word, or a place / name that matches a listing).</summary>
    public static bool Looks(string q) => !HowTo.IsMatch(q) || Words.Any(w => q.Contains(w.Word, StringComparison.OrdinalIgnoreCase));

    public async Task<List<ChatProduct>> FindAsync(CatalogViewer viewer, string question, Func<int, string> link, bool showSeller, int max = 4)
    {
        try
        {
            var q = " " + question.ToLowerInvariant() + " ";
            if (HowTo.IsMatch(question) && !Words.Any(w => q.Contains(w.Word))) return [];
            var cats = Words.Where(w => q.Contains(w.Word)).Select(w => w.Cat).Distinct().ToList();
            var tokens = Regex.Split(q, @"[^\p{L}\p{N}]+").Where(t => t.Length >= 4 && !Generic.Contains(t) && !Regex.IsMatch(t, @"^\d+$")).Distinct().ToList();
            if (cats.Count == 0 && tokens.Count == 0) return [];
            var found = new List<(int Score, decimal? Price, ChatProduct P)>();
            var today = DateTime.UtcNow.Date;
            // A product word ranks; it only narrows the search when nothing else was named ("a houseboat cruise in Kerala" is an activity).
            var searchCats = tokens.Count > 0 ? cats.Concat(TripCats).Distinct().ToList() : cats;
            foreach (var cat in searchCats)
            {
                foreach (var c in await flights.CandidatesAsync(viewer, cat))
                {
                    var i = c.Inv;
                    var hay = $"{i.Title} {i.Origin} {i.Destination} {i.Description} {i.PackageJson}".ToLowerInvariant();
                    var score = tokens.Count(t => hay.Contains(t)) * 2 + (cats.Contains(i.Category) ? 1 : 0);
                    if (tokens.Count > 0 && score < 2) continue;
                    if (cats.Count == 0 && score == 0) continue;
                    decimal? price = null;
                    var hidden = viewer is CatalogViewer.Portal { PricesHidden: true } or CatalogViewer.Public { PricesHidden: true };
                    if (!hidden)
                    {
                        var date = c.Start is { } s && s > today ? s : today.AddDays(7);
                        if (c.End is { } e && date > e) date = e;
                        try { price = await c.Price(date, 1, i.IsPerNight ? 1 : null, null); } catch { }
                    }
                    var image = Json.ParseList(i.ImagesJson).FirstOrDefault();
                    found.Add((score, price, new ChatProduct(i.Id, i.Title, CategoryName(i.Category), i.Destination ?? i.Origin, price, i.Currency, i.Unit, image, showSeller ? c.SellerName : null, link(i.Id), c.Instant, i.Category)));
                }
            }
            return [.. found.GroupBy(x => x.P.Id).Select(g => g.First()).OrderByDescending(x => x.Score).ThenBy(x => x.Price ?? decimal.MaxValue).Take(max).Select(x => x.P)];
        }
        catch (Exception ex) { log.LogWarning(ex, "Chat product search failed"); return []; }
    }

    public static string CategoryName(InventoryCategory c) => c switch
    {
        InventoryCategory.Holidays => "Holiday", InventoryCategory.AirportService => "Airport service", InventoryCategory.Mice => "MICE", _ => c.ToString(),
    };

    /// <summary>Text the AI may use about a few listings (title, place, price and their visible details, private seller fields left out).</summary>
    public static string Details(IEnumerable<(Inventory Inv, ChatProduct P)> items)
    {
        var sb = new StringBuilder();
        foreach (var (inv, p) in items)
        {
            sb.Append($"Listing \"{p.Title}\" ({p.Category}{(p.Place != null ? $", {p.Place}" : "")}{(p.Price is { } pr ? $", from {pr:N0} {p.Currency} per {p.Unit}" : "")}): ");
            var texts = TranslationService.ListingTexts(inv).Skip(1).Take(25);
            var t = string.Join(" | ", texts);
            sb.Append(t.Length > 1500 ? t[..1500] : t).Append("\n\n");
        }
        return sb.ToString();
    }
}

/// <summary>
/// The admin's own chat (owner, 30 Nov 2026: "admin level small chat support"; chose the help, live figures, find products / agencies). Live
/// figures and finding are answered straight from the database (read only, no AI cost); anything else from the help (all articles).
/// </summary>
public record AdminChatReply(string Text, List<AdminChatLink> Links, List<ChatProduct> Products, bool Ai);
public record AdminChatLink(string Label, string Url);

public class AdminChatService(AppDbContext db, KnowledgeService kb)
{
    public async Task<AdminChatReply> AskAsync(int me, string question)
    {
        var q = question.Trim();
        var t = q.ToLowerInvariant();
        bool Has(params string[] w) => w.Any(t.Contains);
        var today = DateTime.UtcNow.Date;
        var istToday = DateTime.UtcNow.AddHours(5.5).Date.AddHours(-5.5);
        var since = Has("week") ? DateTime.UtcNow.AddDays(-7) : Has("month") ? DateTime.UtcNow.AddDays(-30) : Has("yesterday") ? istToday.AddDays(-1) : istToday;
        var period = Has("week") ? "in the last 7 days" : Has("month") ? "in the last 30 days" : Has("yesterday") ? "since yesterday" : "today (India time)";
        // Help first (owner, 30 Nov 2026: "fix ask chat, help first"): live figures only for a clear figures question ("how many", "today",
        // "this week"…), listings only when asked for listings or when the help has no answer; everything else goes to the help (documents too).
        var howTo = Has("how do", "how can", "how to", "how does", "what is", "what are", "what's", "why", "explain", "policy", "rule", "when does", "when do", "where");
        var figures = !howTo && Has("how many", "count", "number of", "figures", "stats", "total", "today", "yesterday", "week", "month", "so far", "right now", "open now");

        // ---- Live figures ----
        if (figures && Has("booking", "sale", "sold", "revenue"))
        {
            var b = db.Bookings.AsNoTracking();
            var made = await b.CountAsync(x => x.CreatedAt >= since);
            var conf = await b.CountAsync(x => x.Status == BookingStatus.Confirmed && x.ConfirmedAt >= since);
            var pend = await b.CountAsync(x => x.Status == BookingStatus.Pending);
            var value = await b.Where(x => x.Status == BookingStatus.Confirmed && x.ConfirmedAt >= since).GroupBy(x => x.Currency).Select(g => new { g.Key, V = g.Sum(x => x.TotalAmount) }).ToListAsync();
            return new($"Bookings {period}: {made} made, {conf} confirmed ({(value.Count == 0 ? "no value yet" : string.Join(", ", value.Select(v => $"{v.V:N0} {v.Key}")))}). {pend} requests are waiting for the supplier now.",
                [new("Bookings", "/admin/bookings"), new("Sales pulse", "/admin/sales-pulse")], [], false);
        }
        if (!howTo && Has("sign up", "signup", "signed up", "new agenc", "registration", "registered", "approve", "approval", "waiting") && (figures || Has("new agenc", "waiting for approval", "to approve", "pending approval")))
        {
            var u = db.Users.AsNoTracking().Where(x => x.Role == UserRole.Agent && !x.Email.EndsWith("@platform.m4t"));
            var newOnes = await u.Where(x => x.CreatedAt >= since).OrderByDescending(x => x.CreatedAt).Select(x => new { x.Id, x.AgencyName, x.City, x.Status }).Take(8).ToListAsync();
            var waiting = await u.CountAsync(x => x.Status == AccountStatus.Pending);
            return new($"New agencies {period}: {newOnes.Count}{(newOnes.Count > 0 ? ": " + string.Join(", ", newOnes.Select(n => $"{n.AgencyName} ({n.City})")) : "")}. {waiting} waiting for approval.",
                [new("Agents", "/admin/agents"), .. newOnes.Take(4).Select(n => new AdminChatLink(n.AgencyName, $"/admin/agents?q={Uri.EscapeDataString(n.AgencyName)}"))], [], false);
        }
        if (!howTo && Has("ticket", "complaint", "support") && (figures || Has("open ", "pending", "unanswered")))
        {
            var tickets = await db.SupportTickets.AsNoTracking().CountAsync(x => x.Status == RequestStatus.Pending);
            var compl = await db.Complaints.AsNoTracking().CountAsync(x => x.BookingId == null && (x.Status == ComplaintStatus.Open || x.Status == ComplaintStatus.InProgress));
            var notCovered = await db.Set<KbQuestion>().AsNoTracking().CountAsync(x => !x.Confident && x.At >= since);
            return new($"Open now: {tickets} support tickets, {compl} technical complaints. Questions the help didn't cover {period}: {notCovered}.",
                    [new("Support tickets", "/admin/support"), new("Complaints", "/admin/escalation"), new("Questions asked", "/admin/knowledge")], [], false);
        }
        if (!howTo && Has("payment") && (figures || Has("fail", "unfinished", "not finished", "pending")))
        {
            var p = db.Payments.AsNoTracking().Where(x => x.CreatedAt >= since);
            var paid = await p.CountAsync(x => x.Status == PaymentStatus.Paid);
            var failed = await p.CountAsync(x => x.Status == PaymentStatus.Failed);
            var open = await p.CountAsync(x => x.Status == PaymentStatus.Created);
            return new($"Payments {period}: {paid} paid, {failed} failed, {open} not finished.", [new("Payments & payouts", "/admin/payments?tab=attempts")], [], false);
        }
        // ---- Find an agency ----
        var agencyQ = Regex.Match(q, @"(?:find|search|show|open)?\s*(?:the\s+)?agen(?:cy|t)\s+(?:named\s+|called\s+)?(.{2,60})$", RegexOptions.IgnoreCase);
        if (agencyQ.Success)
        {
            var name = agencyQ.Groups[1].Value.Trim().Trim('"', '?', '.');
            var hits = await db.Users.AsNoTracking().Where(x => x.Role == UserRole.Agent && (x.AgencyName.ToLower().Contains(name.ToLower()) || x.Email.ToLower().Contains(name.ToLower())))
                .OrderBy(x => x.AgencyName).Select(x => new { x.AgencyName, x.City, x.Plan, x.Status }).Take(8).ToListAsync();
            if (hits.Count > 0)
                return new($"Agencies matching \"{name}\": " + string.Join("; ", hits.Select(h => $"{h.AgencyName} ({h.City}, {PlanRules.Name(h.Plan)}{(h.Status != AccountStatus.Active ? $", {h.Status}" : "")})")),
                    [.. hits.Select(h => new AdminChatLink(h.AgencyName, $"/admin/agents?q={Uri.EscapeDataString(h.AgencyName)}"))], [], false);
        }
        // ---- Asked for listings: listings first ----
        var askedListings = !howTo && Has("listing", "listings", "inventory") && Has("show", "find", "search", "list", "any", "which", "how many");
        if (askedListings && await ListingsAsync() is { } direct) return direct;

        // ---- The help first (articles, uploaded documents, FAQ, website pages) ----
        var a = await kb.AnswerAsync(q, "admin", "admin", me, null);
        if (a.Confident || howTo || !ChatProductService.Looks(q))
            return new(a.Answer + (a.Sources.Count > 0 ? $"\n\nFrom our help: {string.Join(" · ", a.Sources.Select(s => s.Title))}" : ""), [new("Support help", "/admin/knowledge")], [], a.Ai);
        // The help has no answer and it sounds like a product: matching listings, else the help's answer.
        return await ListingsAsync() ?? new(a.Answer, [new("Support help", "/admin/knowledge")], [], a.Ai);

        // ---- Find products (all active listings, admin sees everything) ----
        async Task<AdminChatReply?> ListingsAsync()
        {
            var tokens = Regex.Split(t, @"[^\p{L}\p{N}]+").Where(w => w.Length >= 4 && !new[] { "show", "find", "listing", "listings", "product", "products", "inventory", "with", "from", "have", "list" }.Contains(w)).ToList();
            if (tokens.Count > 0)
            {
                var all = await db.Inventories.AsNoTracking().Include(i => i.Seller).Where(i => i.Status == InventoryStatus.Active && i.SourceInventoryId == null && i.SupplierConnectionId == null && i.IssuedForId == null)
                    .Select(i => new { i.Id, i.Title, i.Category, i.Origin, i.Destination, i.NetPrice, i.Currency, i.Unit, Seller = i.Seller.AgencyName, i.Description }).ToListAsync();
                var hits = all.Select(i => (i, s: tokens.Count(w => $"{i.Title} {i.Origin} {i.Destination} {i.Description} {i.Seller}".ToLowerInvariant().Contains(w)))).Where(x => x.s > 0)
                    .OrderByDescending(x => x.s).ThenBy(x => x.i.NetPrice).Take(6).Select(x => x.i).ToList();
                if (hits.Count > 0)
                    return new($"{hits.Count} matching active listing{(hits.Count == 1 ? "" : "s")} (the seller's own price shown):", [new("Inventory", "/admin/inventory")],
                        [.. hits.Select(h => new ChatProduct(h.Id, h.Title, ChatProductService.CategoryName(h.Category), h.Destination ?? h.Origin, h.NetPrice, h.Currency, h.Unit, null, h.Seller, $"/admin/inventory?q={Uri.EscapeDataString(h.Title)}", false))], false);
            }
            return null;
        }
    }
}

[ApiController]
[Route("api/admin/assistant")]
[Authorize(Roles = nameof(UserRole.Admin))]
public class AdminChatController(AdminChatService chat) : ControllerBase
{
    [HttpPost]
    public async Task<AdminChatReply> Ask(KbAsk r)
    {
        if (string.IsNullOrWhiteSpace(r.Question)) throw new AppException("Write your question.");
        return await chat.AskAsync(User.UserId(), r.Question.Length > 1000 ? r.Question[..1000] : r.Question);
    }
}
