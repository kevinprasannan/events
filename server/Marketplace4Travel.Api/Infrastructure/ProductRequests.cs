using System.Text.RegularExpressions;
using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>
/// Product requests (owner, 22 Nov 2026: a buyer agency asks for any product it needs or a customised one: typed by hand, or started from a
/// listing with the details filled in and edited; it goes to every supplier who opted in; suppliers accept with a quote and an expiry or
/// decline with a reason; the buyer enquires with a few of them and closes the deal with one, or cancels any time; "buyer agency needs to
/// spend some very small amount ... business converts ok else entry fee will waive").
/// Owner's choices: the fee is held from the wallet and charged only when the deal converts (the booking is confirmed), released otherwise;
/// suppliers opt in by category + place; the chosen quote becomes a normal booking; limits: open requests per plan, suppliers in talks,
/// request and quote expiry, daily cap, blocked agencies. All numbers are admin settings.
/// </summary>
public enum ProductRequestStatus { Open = 1, Deal = 2, Expired = 3, Cancelled = 4 }
public enum RequestFeeStatus { None = 0, Held = 1, Charged = 2, Released = 3 }
public enum ProductOfferStatus { Offered = 1, Declined = 2, Withdrawn = 3, Won = 4, Lost = 5, Expired = 6 }

public class ProductRequest
{
    public int Id { get; set; }
    public int BuyerId { get; set; }
    public User Buyer { get; set; } = null!;
    public InventoryCategory Category { get; set; }
    public string Title { get; set; } = "";
    public string? Details { get; set; }
    public string? Origin { get; set; }
    public string? Destination { get; set; }
    public DateTime? TravelDate { get; set; }
    public DateTime? EndDate { get; set; }
    public int Quantity { get; set; } = 1;
    public int Adults { get; set; } = 1;
    public int Children { get; set; }
    public decimal? Budget { get; set; }
    public string? BudgetCurrency { get; set; }
    /// <summary>The listing the request was started from (its details were filled in and edited).</summary>
    public int? FromInventoryId { get; set; }
    /// <summary>The product details as edited by the buyer: [{label, value}].</summary>
    public string FieldsJson { get; set; } = "[]";
    public ProductRequestStatus Status { get; set; } = ProductRequestStatus.Open;
    public DateTime ExpiresAt { get; set; }
    public int MaxInTalks { get; set; } = 3;
    public int SentTo { get; set; }
    public decimal FeeAmount { get; set; }
    public RequestFeeStatus FeeStatus { get; set; }
    public int? WonOfferId { get; set; }
    public int? BookingId { get; set; }
    public string? CloseNote { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime? ClosedAt { get; set; }
    public List<ProductRequestOffer> Offers { get; set; } = [];
}

public class ProductRequestOffer
{
    public int Id { get; set; }
    public int RequestId { get; set; }
    public ProductRequest Request { get; set; } = null!;
    public int SupplierId { get; set; }
    public User Supplier { get; set; } = null!;
    public ProductOfferStatus Status { get; set; } = ProductOfferStatus.Offered;
    /// <summary>Total price for the whole request, in the supplier's currency.</summary>
    public decimal Price { get; set; }
    public string Currency { get; set; } = "INR";
    public DateTime ValidUntil { get; set; }
    public string? Note { get; set; }
    /// <summary>The supplier's own listing to book on (same category); null = a private "custom offer" listing is made when the deal closes.</summary>
    public int? InventoryId { get; set; }
    public string? Reason { get; set; }
    /// <summary>The buyer is talking to this supplier (counts against the limit of suppliers in talks).</summary>
    public bool InTalks { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
}

public class ProductRequestMessage
{
    public int Id { get; set; }
    public int OfferId { get; set; }
    public int SenderId { get; set; }
    public string SenderName { get; set; } = "";
    public string Body { get; set; } = "";
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

/// <summary>A supplier's choice to receive product requests, by category and place (empty = all).</summary>
public class ProductRequestPref
{
    public int UserId { get; set; }
    public bool Enabled { get; set; }
    public string Categories { get; set; } = "";
    public string Places { get; set; } = "";
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
}

public record PrField(string Label, string Value);
public record PrCreate(InventoryCategory Category, string Title, string? Details, string? Origin, string? Destination, DateTime? TravelDate, DateTime? EndDate,
    int Quantity, int Adults, int Children, decimal? Budget, string? BudgetCurrency, int? FromInventoryId, List<PrField>? Fields, int? ExpiryHours);
public record PrOfferCreate(decimal Price, string Currency, int ValidHours, string? Note, int? InventoryId);
public record PrReason(string? Reason);
public record PrMessageCreate(string Body);
public record PrPrefsDto(bool Enabled, List<string> Categories, List<string> Places, bool CanReceive, string? Why);
public record PrSettingsDto(bool Enabled, decimal Fee, Dictionary<string, decimal> FeeByCategory, int ExpiryHours, int MaxExpiryHours, int MaxInTalks, int DailyCap,
    Dictionary<string, int> MaxOpenByPlan, string MinSupplierPlan, int MaxQuoteHours, List<int> BlockedAgencyIds);
public record PrMessageDto(int Id, string Sender, bool Mine, string Body, DateTime At);
public record PrOfferDto(int Id, int SupplierId, string Supplier, string? SupplierCity, ProductOfferStatus Status, decimal Price, string Currency, DateTime ValidUntil, bool Valid,
    string? Note, int? InventoryId, string? InventoryTitle, string? Reason, bool InTalks, double? Rating, int? SlaScore, DateTime CreatedAt, List<PrMessageDto> Messages,
    decimal? Approx = null, string? ApproxCurrency = null);
public record PrDto(int Id, string Reference, InventoryCategory Category, string Title, string? Details, string? Origin, string? Destination, DateTime? TravelDate, DateTime? EndDate,
    int Quantity, int Adults, int Children, decimal? Budget, string? BudgetCurrency, int? FromInventoryId, List<PrField> Fields, ProductRequestStatus Status, DateTime ExpiresAt,
    int MaxInTalks, int InTalks, int SentTo, decimal FeeAmount, RequestFeeStatus FeeStatus, int? BookingId, string? BookingReference, string? CloseNote, DateTime CreatedAt, DateTime? ClosedAt,
    string? Buyer, string? BuyerCity, List<PrOfferDto> Offers, PrOfferDto? MyOffer);
public record PrNewInfo(bool Enabled, decimal Fee, decimal WalletBalance, int Open, int MaxOpen, int TodayCount, int DailyCap, int ExpiryHours, int MaxExpiryHours, int MaxInTalks, string? Blocked);

public class ProductRequestService(AppDbContext db, NotificationService notify, MarketService market, ServiceBilling billing, RoeService roe)
{
    // ---------------- Settings ----------------
    public static readonly Dictionary<PlanTier, int> DefaultMaxOpen = new()
    {
        [PlanTier.Basic] = 3, [PlanTier.BasicPlus] = 5, [PlanTier.Premium] = 10, [PlanTier.PremiumPlus] = 15, [PlanTier.PremiumPlusApi] = 20,
    };

    public async Task<PrSettingsDto> SettingsAsync()
    {
        var s = await db.SiteSettings.AsNoTracking().Where(x => x.Key.StartsWith("preq.")).ToDictionaryAsync(x => x.Key, x => x.Value);
        string G(string k, string d) => s.TryGetValue(k, out var v) ? v : d;
        int I(string k, int d) => int.TryParse(G(k, ""), out var n) ? n : d;
        var feeBy = Json.Deserialize<Dictionary<string, decimal>>(G("preq.feeByCategory", "{}")) ?? [];
        var maxOpen = DefaultMaxOpen.ToDictionary(k => k.Key.ToString(), k => I($"preq.maxOpen.{k.Key}", k.Value));
        var blocked = G("preq.blocked", "").Split(',', StringSplitOptions.RemoveEmptyEntries).Select(x => int.TryParse(x, out var n) ? n : 0).Where(n => n > 0).ToList();
        return new PrSettingsDto(G("preq.enabled", "true") == "true", decimal.TryParse(G("preq.fee", "49"), out var fee) ? fee : 49, feeBy,
            I("preq.expiryHours", 48), I("preq.maxExpiryHours", 168), I("preq.maxInTalks", 3), I("preq.dailyCap", 10), maxOpen,
            Enum.TryParse<PlanTier>(G("preq.minSupplierPlan", "BasicPlus"), out var mp) ? mp.ToString() : "BasicPlus", I("preq.maxQuoteHours", 168), blocked);
    }

    public async Task SaveSettingsAsync(PrSettingsDto x)
    {
        var values = new Dictionary<string, string>
        {
            ["preq.enabled"] = x.Enabled ? "true" : "false", ["preq.fee"] = Math.Clamp(x.Fee, 0, 100000).ToString(System.Globalization.CultureInfo.InvariantCulture),
            ["preq.feeByCategory"] = Json.Serialize(x.FeeByCategory.Where(k => Enum.TryParse<InventoryCategory>(k.Key, out _) && k.Value >= 0).ToDictionary(k => k.Key, k => k.Value)),
            ["preq.expiryHours"] = Math.Clamp(x.ExpiryHours, 1, 720).ToString(), ["preq.maxExpiryHours"] = Math.Clamp(x.MaxExpiryHours, 1, 2160).ToString(),
            ["preq.maxInTalks"] = Math.Clamp(x.MaxInTalks, 1, 50).ToString(), ["preq.dailyCap"] = Math.Clamp(x.DailyCap, 0, 1000).ToString(),
            ["preq.minSupplierPlan"] = Enum.TryParse<PlanTier>(x.MinSupplierPlan, out var mp) ? mp.ToString() : "BasicPlus",
            ["preq.maxQuoteHours"] = Math.Clamp(x.MaxQuoteHours, 1, 2160).ToString(), ["preq.blocked"] = string.Join(",", x.BlockedAgencyIds.Distinct()),
        };
        foreach (var (plan, n) in x.MaxOpenByPlan) if (Enum.TryParse<PlanTier>(plan, out var p)) values[$"preq.maxOpen.{p}"] = Math.Clamp(n, 0, 1000).ToString();
        var rows = await db.SiteSettings.Where(r => values.Keys.Contains(r.Key)).ToListAsync();
        foreach (var (k, v) in values)
        {
            var row = rows.FirstOrDefault(r => r.Key == k);
            if (row == null) db.SiteSettings.Add(new SiteSetting { Key = k, Value = v }); else row.Value = v;
        }
        await db.SaveChangesAsync();
    }

    public static decimal FeeFor(PrSettingsDto s, InventoryCategory c) => s.FeeByCategory.TryGetValue(c.ToString(), out var f) ? f : s.Fee;
    public static string Ref(int id) => $"PR{id:D5}";

    // ---------------- Supplier opt-in ----------------
    public async Task<PrPrefsDto> PrefsAsync(int userId)
    {
        var s = await SettingsAsync();
        var me = await db.Users.AsNoTracking().FirstAsync(u => u.Id == userId);
        var p = await db.ProductRequestPrefs.AsNoTracking().FirstOrDefaultAsync(x => x.UserId == userId);
        var (can, why) = CanReceive(me, s);
        return new PrPrefsDto(p?.Enabled == true, Split(p?.Categories), Split(p?.Places), can, why);
    }

    private static (bool, string?) CanReceive(User u, PrSettingsDto s)
    {
        var min = Enum.Parse<PlanTier>(s.MinSupplierPlan);
        if (u.Plan < min) return (false, $"Receiving product requests needs the {PlanRules.Name(min)} plan or higher.");
        if (s.BlockedAgencyIds.Contains(u.Id)) return (false, "Product requests are blocked for your agency. Contact Marketplace4Travel.");
        return (true, null);
    }

    public async Task<PrPrefsDto> SavePrefsAsync(int userId, PrPrefsDto dto)
    {
        var me = await db.Users.AsNoTracking().FirstAsync(u => u.Id == userId);
        var (can, why) = CanReceive(me, await SettingsAsync());
        if (dto.Enabled && !can) throw new AppException(why!);
        var p = await db.ProductRequestPrefs.FirstOrDefaultAsync(x => x.UserId == userId);
        if (p == null) { p = new ProductRequestPref { UserId = userId }; db.ProductRequestPrefs.Add(p); }
        p.Enabled = dto.Enabled;
        p.Categories = string.Join(",", dto.Categories.Where(c => Enum.TryParse<InventoryCategory>(c, out _)).Distinct());
        p.Places = Cut(string.Join("|", dto.Places.Select(x => x.Trim()).Where(x => x.Length > 0).Distinct(StringComparer.OrdinalIgnoreCase).Take(40)), 1000)!;
        p.UpdatedAt = DateTime.UtcNow;
        await db.SaveChangesAsync();
        return await PrefsAsync(userId);
    }

    private static List<string> Split(string? s) => (s ?? "").Split(s?.Contains('|') == true ? '|' : ',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).ToList();

    /// <summary>Every place a request is about: the cities typed, their state and country.</summary>
    private static HashSet<string> PlacesOf(params string?[] values)
    {
        var set = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var v in values.Where(v => !string.IsNullOrWhiteSpace(v)))
            foreach (var part in Regex.Replace(v!, @"\([^)]*\)", "").Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
                set.Add(part);
        var exact = new HashSet<string>(set);
        Places.Expand(exact);
        foreach (var x in exact) set.Add(x);
        return set;
    }

    /// <summary>Is this request for this supplier's categories and places (Staff SLA, 26 Nov 2026: product-request offers on time)?</summary>
    public static bool IsFor(ProductRequestPref p, ProductRequest r) => p.Enabled && Matches(p, r, PlacesOf(r.Origin, r.Destination));

    private static bool Matches(ProductRequestPref p, ProductRequest r, HashSet<string> places)
    {
        var cats = Split(p.Categories);
        if (cats.Count > 0 && !cats.Contains(r.Category.ToString())) return false;
        var mine = Split(p.Places);
        return mine.Count == 0 || mine.Any(places.Contains);
    }

    /// <summary>The suppliers a request goes to: opted in, category + place match, plan high enough, active, not blocked, not the buyer.</summary>
    private async Task<List<int>> RecipientsAsync(ProductRequest r, PrSettingsDto s)
    {
        var min = Enum.Parse<PlanTier>(s.MinSupplierPlan);
        var prefs = await db.ProductRequestPrefs.AsNoTracking().Where(p => p.Enabled && p.UserId != r.BuyerId).ToListAsync();
        var ids = prefs.Select(p => p.UserId).ToList();
        var ok = await db.Users.AsNoTracking().Where(u => ids.Contains(u.Id) && u.Role == UserRole.Agent && u.Status == AccountStatus.Active && u.Plan >= min).Select(u => u.Id).ToListAsync();
        var blockedByBuyer = await db.Connections.AsNoTracking().Where(c => c.BuyerId == r.BuyerId && c.Status == ConnectionStatus.Blocked).Select(c => c.SellerId).ToListAsync();
        var places = PlacesOf(r.Origin, r.Destination);
        return prefs.Where(p => ok.Contains(p.UserId) && !s.BlockedAgencyIds.Contains(p.UserId) && !blockedByBuyer.Contains(p.UserId) && Matches(p, r, places)).Select(p => p.UserId).ToList();
    }

    // ---------------- Buyer ----------------
    public async Task<PrNewInfo> NewInfoAsync(int buyerId, InventoryCategory? category)
    {
        var s = await SettingsAsync();
        var me = await db.Users.AsNoTracking().FirstAsync(u => u.Id == buyerId);
        var acc = await db.SellerAccounts.AsNoTracking().FirstOrDefaultAsync(a => a.UserId == buyerId);
        var open = await db.ProductRequests.CountAsync(r => r.BuyerId == buyerId && r.Status == ProductRequestStatus.Open);
        var today = await db.ProductRequests.CountAsync(r => r.BuyerId == buyerId && r.CreatedAt >= DateTime.UtcNow.AddHours(-24));
        return new PrNewInfo(s.Enabled, category is { } c ? FeeFor(s, c) : s.Fee, acc?.WalletBalance ?? 0, open, s.MaxOpenByPlan.GetValueOrDefault(me.Plan.ToString()), today, s.DailyCap,
            s.ExpiryHours, s.MaxExpiryHours, s.MaxInTalks, s.BlockedAgencyIds.Contains(buyerId) ? "Product requests are blocked for your agency. Contact Marketplace4Travel." : null);
    }

    public async Task<PrDto> CreateAsync(int buyerId, PrCreate c)
    {
        var s = await SettingsAsync();
        if (!s.Enabled) throw new AppException("Product requests are switched off.", 403);
        if (s.BlockedAgencyIds.Contains(buyerId)) throw new AppException("Product requests are blocked for your agency. Contact Marketplace4Travel.", 403);
        var me = await db.Users.FirstAsync(u => u.Id == buyerId);
        var max = s.MaxOpenByPlan.GetValueOrDefault(me.Plan.ToString());
        if (await db.ProductRequests.CountAsync(r => r.BuyerId == buyerId && r.Status == ProductRequestStatus.Open) >= max)
            throw new AppException(max == 0 ? "Your plan can't raise product requests." : $"You already have {max} open requests (your plan's limit). Close or cancel one first.");
        if (s.DailyCap > 0 && await db.ProductRequests.CountAsync(r => r.BuyerId == buyerId && r.CreatedAt >= DateTime.UtcNow.AddHours(-24)) >= s.DailyCap)
            throw new AppException($"You have raised {s.DailyCap} requests in the last 24 hours (the daily limit). Try again later.");
        var title = (c.Title ?? "").Trim();
        if (title.Length < 3) throw new AppException("Say what you need (a short title).");
        var today = AgencyTime.EarliestToday;
        if (c.TravelDate is { } td && td.Date < today) throw new AppException("The travel date can't be in the past.");
        if (c.EndDate is { } ed && c.TravelDate is { } st && ed.Date < st.Date) throw new AppException("The end date can't be before the start date.");
        if (c.FromInventoryId is { } fromId && !await db.Inventories.AnyAsync(i => i.Id == fromId)) throw new AppException("That product was not found.");
        var hours = Math.Clamp(c.ExpiryHours ?? s.ExpiryHours, 1, s.MaxExpiryHours);
        var fields = (c.Fields ?? []).Where(f => !string.IsNullOrWhiteSpace(f.Label) && !string.IsNullOrWhiteSpace(f.Value)).Take(30)
            .Select(f => new PrField(Cut(f.Label.Trim(), 60)!, Cut(f.Value.Trim(), 300)!)).ToList();
        var r = new ProductRequest
        {
            BuyerId = buyerId, Category = c.Category, Title = Cut(title, 200)!, Details = Cut(c.Details?.Trim(), 3000), Origin = Cut(c.Origin?.Trim(), 200), Destination = Cut(c.Destination?.Trim(), 200),
            TravelDate = c.TravelDate?.Date, EndDate = c.EndDate?.Date, Quantity = Math.Clamp(c.Quantity, 1, 999), Adults = Math.Clamp(c.Adults, 0, 999), Children = Math.Clamp(c.Children, 0, 999),
            Budget = c.Budget > 0 ? c.Budget : null, BudgetCurrency = c.Budget > 0 ? (c.BudgetCurrency ?? "INR").ToUpperInvariant() : null, FromInventoryId = c.FromInventoryId,
            FieldsJson = Json.Serialize(fields), ExpiresAt = DateTime.UtcNow.AddHours(hours), MaxInTalks = s.MaxInTalks,
        };
        var to = await RecipientsAsync(r, s);
        if (to.Count == 0) throw new AppException("No supplier receives requests for this product and place yet. Try a wider place (e.g. the country) or another category.");
        r.SentTo = to.Count;

        // The fee is held from the wallet now; it is charged only when the deal converts.
        var fee = FeeFor(s, c.Category);
        if (fee > 0)
        {
            var acc = await billing.AccountAsync(buyerId);
            if (acc.WalletBalance < fee) throw new AppException($"Raising a request holds ₹{fee:0.##} from your wallet (charged only if you get a confirmed booking). Your wallet has ₹{acc.WalletBalance:N2}: top up under Wallet & Services.");
            acc.WalletBalance -= fee;
            r.FeeAmount = fee; r.FeeStatus = RequestFeeStatus.Held;
        }
        db.ProductRequests.Add(r);
        await db.SaveChangesAsync();
        if (fee > 0)
        {
            db.ServiceUsages.Add(new ServiceUsage { UserId = buyerId, Kind = UsageKind.RequestFee, Amount = fee, Method = BillingMethod.Prepaid, Description = $"Product request {Ref(r.Id)}: fee held (charged only if a booking is confirmed)" });
            await db.SaveChangesAsync();
        }
        var where = string.Join(" → ", new[] { r.Origin, r.Destination }.Where(x => !string.IsNullOrWhiteSpace(x)));
        foreach (var sid in to)
            await notify.NotifyAsync(sid, "preq.new", "New product request", $"{Ref(r.Id)}: {r.Title}{(where.Length > 0 ? $" ({where})" : "")}{(r.TravelDate != null ? $", {r.TravelDate:dd MMM yyyy}" : "")}. Send your price before {await AgencyTime.FormatForAsync(db, sid, r.ExpiresAt)}.",
                "/app/product-requests?tab=incoming", email: false);
        await db.SaveChangesAsync(); // the alerts above are stored with this save
        return await DtoAsync(r.Id, buyerId);
    }

    public async Task<List<PrDto>> MineAsync(int buyerId)
    {
        await HousekeepAsync();
        var ids = await db.ProductRequests.AsNoTracking().Where(r => r.BuyerId == buyerId).OrderByDescending(r => r.Id).Select(r => r.Id).Take(200).ToListAsync();
        return await ManyAsync(ids, buyerId);
    }

    public async Task<PrDto> TalkAsync(int buyerId, int requestId, int offerId, bool start)
    {
        var r = await OpenOfBuyerAsync(buyerId, requestId);
        var o = r.Offers.FirstOrDefault(x => x.Id == offerId && x.Status == ProductOfferStatus.Offered) ?? throw new AppException("That offer is no longer open.");
        if (start && !o.InTalks)
        {
            if (r.Offers.Count(x => x.InTalks && x.Status == ProductOfferStatus.Offered) >= r.MaxInTalks)
                throw new AppException($"You can talk to {r.MaxInTalks} suppliers at a time on one request. End talks with one first.");
            o.InTalks = true;
            await notify.NotifyAsync(o.SupplierId, "preq.talks", "Buyer wants to talk", $"{Ref(r.Id)}: {r.Buyer.AgencyName} opened talks on your offer.", "/app/product-requests?tab=incoming", email: false);
        }
        else if (!start) o.InTalks = false;
        o.UpdatedAt = DateTime.UtcNow;
        await db.SaveChangesAsync();
        return await DtoAsync(requestId, buyerId);
    }

    /// <summary>The buyer closes the deal with one offer: it becomes a normal booking at the agreed price; the others are told.</summary>
    public async Task<PrDto> CloseDealAsync(int buyerId, int requestId, int offerId)
    {
        var r = await OpenOfBuyerAsync(buyerId, requestId);
        var o = r.Offers.FirstOrDefault(x => x.Id == offerId && x.Status == ProductOfferStatus.Offered) ?? throw new AppException("That offer is no longer open.");
        if (o.ValidUntil < DateTime.UtcNow) throw new AppException("That offer has expired. Ask the supplier for a new price.");
        var inv = o.InventoryId is { } iid ? await db.Inventories.FirstOrDefaultAsync(i => i.Id == iid && i.SellerId == o.SupplierId) : null;
        if (inv == null || inv.AvailableQuantity < r.Quantity || inv.Status != InventoryStatus.Active || inv.UseRateCalendar)
            inv = await CustomListingAsync(r, o);
        o.Status = ProductOfferStatus.Won; o.InventoryId = inv.Id; o.UpdatedAt = DateTime.UtcNow;
        r.Status = ProductRequestStatus.Deal; r.WonOfferId = o.Id; r.ClosedAt = DateTime.UtcNow;
        await db.SaveChangesAsync();
        Booking booking;
        try
        {
            var travellers = Enumerable.Range(0, Math.Max(0, Math.Min(r.Adults + r.Children, r.Quantity * 10))).Select(i => new TravellerDto($"Traveller {i + 1}", null, null, null)).ToList();
            booking = await market.CreateBookingAsync(buyerId, new CreateBookingRequest(inv.Id, r.Quantity, r.TravelDate ?? (inv.StartDate > DateTime.UtcNow.Date ? inv.StartDate : DateTime.UtcNow.Date), travellers.Count > 0 ? travellers : null, null, null,
                $"Product request {Ref(r.Id)}: {r.Title}", null, false, new RateSelection($"preq:{o.Id}")));
        }
        catch
        {
            o.Status = ProductOfferStatus.Offered; r.Status = ProductRequestStatus.Open; r.WonOfferId = null; r.ClosedAt = null;
            await db.SaveChangesAsync();
            throw;
        }
        r.BookingId = booking.Id;
        foreach (var other in r.Offers.Where(x => x.Id != o.Id && x.Status == ProductOfferStatus.Offered))
        {
            other.Status = ProductOfferStatus.Lost; other.InTalks = false;
            await notify.NotifyAsync(other.SupplierId, "preq.lost", "Request closed with another supplier", $"{Ref(r.Id)}: the buyer chose another offer. Thank you for quoting.", "/app/product-requests?tab=incoming", email: false);
        }
        await db.SaveChangesAsync();
        await notify.NotifyAsync(o.SupplierId, "preq.won", "You won a product request", $"{Ref(r.Id)} is now booking {booking.Reference} ({r.Title}). Confirm it in Sales.", "/app/sales", sms: true, whatsapp: true);
        await db.SaveChangesAsync(); // the alerts above are stored with this save
        return await DtoAsync(requestId, buyerId);
    }

    /// <summary>A private listing for a custom offer (made when the deal closes, when the supplier didn't quote on one of their listings).</summary>
    private async Task<Inventory> CustomListingAsync(ProductRequest r, ProductRequestOffer o)
    {
        var start = r.TravelDate ?? DateTime.UtcNow.Date;
        var inv = new Inventory
        {
            SellerId = o.SupplierId, Category = r.Category, Title = Cut($"{Ref(r.Id)} · {r.Title}", 200)!, Description = Cut($"Custom offer for product request {Ref(r.Id)}.{(o.Note != null ? " " + o.Note : "")}", 2000),
            Origin = r.Origin, Destination = r.Destination, StartDate = start, EndDate = r.EndDate ?? start, TotalQuantity = r.Quantity, AvailableQuantity = r.Quantity,
            Unit = "unit", Currency = o.Currency, NetPrice = Math.Round(o.Price / r.Quantity, 2), Visibility = Visibility.Private, BookingMode = BookingMode.Offline,
            Status = InventoryStatus.Active, AdvertiseDeal = false, AttributesJson = Json.Serialize(new Dictionary<string, string> { ["productRequest"] = Ref(r.Id) }),
        };
        db.Inventories.Add(inv);
        await db.SaveChangesAsync();
        return inv;
    }

    public async Task<PrDto> CancelAsync(int buyerId, int requestId, string? reason)
    {
        var r = await OpenOfBuyerAsync(buyerId, requestId);
        r.Status = ProductRequestStatus.Cancelled; r.ClosedAt = DateTime.UtcNow; r.CloseNote = Cut(reason?.Trim(), 300);
        foreach (var o in r.Offers.Where(x => x.Status == ProductOfferStatus.Offered))
        {
            o.Status = ProductOfferStatus.Lost; o.InTalks = false;
            await notify.NotifyAsync(o.SupplierId, "preq.cancelled", "Product request cancelled", $"{Ref(r.Id)}: the buyer cancelled the request.", "/app/product-requests?tab=incoming", email: false);
        }
        await ReleaseFeeAsync(r, "cancelled");
        await db.SaveChangesAsync();
        return await DtoAsync(requestId, buyerId);
    }

    private async Task<ProductRequest> OpenOfBuyerAsync(int buyerId, int requestId)
    {
        await HousekeepAsync();
        var r = await db.ProductRequests.Include(x => x.Offers).Include(x => x.Buyer).FirstOrDefaultAsync(x => x.Id == requestId && x.BuyerId == buyerId) ?? throw new AppException("Request not found.", 404);
        if (r.Status != ProductRequestStatus.Open) throw new AppException("This request is closed.");
        return r;
    }

    // ---------------- Supplier ----------------
    public async Task<List<PrDto>> IncomingAsync(int supplierId)
    {
        await HousekeepAsync();
        var s = await SettingsAsync();
        var pref = await db.ProductRequestPrefs.AsNoTracking().FirstOrDefaultAsync(p => p.UserId == supplierId);
        var mineIds = await db.ProductRequestOffers.AsNoTracking().Where(o => o.SupplierId == supplierId).Select(o => o.RequestId).ToListAsync();
        var ids = new HashSet<int>(mineIds);
        if (pref?.Enabled == true)
        {
            var open = await db.ProductRequests.AsNoTracking().Where(r => r.Status == ProductRequestStatus.Open && r.BuyerId != supplierId).OrderByDescending(r => r.Id).Take(300).ToListAsync();
            var me = await db.Users.AsNoTracking().FirstAsync(u => u.Id == supplierId);
            if (CanReceive(me, s).Item1)
                foreach (var r in open.Where(r => Matches(pref, r, PlacesOf(r.Origin, r.Destination)))) ids.Add(r.Id);
        }
        return await ManyAsync(ids.OrderByDescending(x => x).Take(200).ToList(), supplierId);
    }

    public async Task<PrDto> OfferAsync(int supplierId, int requestId, PrOfferCreate c)
    {
        await HousekeepAsync();
        var s = await SettingsAsync();
        var r = await db.ProductRequests.Include(x => x.Offers).Include(x => x.Buyer).FirstOrDefaultAsync(x => x.Id == requestId) ?? throw new AppException("Request not found.", 404);
        if (r.Status != ProductRequestStatus.Open || r.ExpiresAt < DateTime.UtcNow) throw new AppException("This request is closed.");
        var me = await db.Users.FirstAsync(u => u.Id == supplierId);
        var pref = await db.ProductRequestPrefs.AsNoTracking().FirstOrDefaultAsync(p => p.UserId == supplierId);
        var (can, why) = CanReceive(me, s);
        if (!can) throw new AppException(why!, 403);
        if (pref?.Enabled != true || !Matches(pref, r, PlacesOf(r.Origin, r.Destination))) throw new AppException("This request is not for your categories or places.", 403);
        if (r.BuyerId == supplierId) throw new AppException("You can't quote on your own request.");
        if (c.Price <= 0) throw new AppException("Enter your price.");
        var cur = (c.Currency ?? "").ToUpperInvariant();
        if (!Currencies.Split(me.TradeCurrencies).Contains(cur)) throw new AppException($"Quote in one of your trade currencies ({me.TradeCurrencies}).");
        int? invId = null;
        if (c.InventoryId is { } iid)
        {
            var inv = await db.Inventories.AsNoTracking().FirstOrDefaultAsync(i => i.Id == iid && i.SellerId == supplierId) ?? throw new AppException("That listing is not yours.");
            if (inv.Category != r.Category) throw new AppException("Pick a listing of the same product type, or send a custom offer.");
            if (inv.Currency != cur) throw new AppException($"That listing is priced in {inv.Currency}: quote in {inv.Currency}.");
            invId = inv.Id;
        }
        var hours = Math.Clamp(c.ValidHours, 1, s.MaxQuoteHours);
        var o = r.Offers.FirstOrDefault(x => x.SupplierId == supplierId);
        if (o != null && o.Status is ProductOfferStatus.Won or ProductOfferStatus.Lost) throw new AppException("This request is closed for you.");
        var isNew = o == null;
        if (o == null) { o = new ProductRequestOffer { RequestId = r.Id, SupplierId = supplierId }; db.ProductRequestOffers.Add(o); }
        o.Status = ProductOfferStatus.Offered; o.Price = Math.Round(c.Price, 2); o.Currency = cur; o.ValidUntil = DateTime.UtcNow.AddHours(hours);
        o.Note = Cut(c.Note?.Trim(), 1000); o.InventoryId = invId; o.Reason = null; o.UpdatedAt = DateTime.UtcNow;
        await db.SaveChangesAsync();
        await notify.NotifyAsync(r.BuyerId, "preq.offer", isNew ? "New offer on your request" : "Offer updated", $"{Ref(r.Id)}: {me.AgencyName} offers {cur} {o.Price:N2} (valid {hours} h).", "/app/product-requests", email: false);
        await db.SaveChangesAsync(); // the alerts above are stored with this save
        return await DtoAsync(requestId, supplierId);
    }

    /// <summary>The supplier declines (before quoting) or withdraws an offer, with a reason the buyer sees.</summary>
    public async Task<PrDto> DeclineAsync(int supplierId, int requestId, string? reason)
    {
        await HousekeepAsync();
        var r = await db.ProductRequests.Include(x => x.Offers).FirstOrDefaultAsync(x => x.Id == requestId) ?? throw new AppException("Request not found.", 404);
        if (r.Status != ProductRequestStatus.Open) throw new AppException("This request is closed.");
        var text = Cut(reason?.Trim(), 300);
        if (string.IsNullOrWhiteSpace(text)) throw new AppException("Give the buyer a short reason.");
        var o = r.Offers.FirstOrDefault(x => x.SupplierId == supplierId);
        var withdrawing = o?.Status == ProductOfferStatus.Offered;
        if (o == null) { o = new ProductRequestOffer { RequestId = r.Id, SupplierId = supplierId, Currency = "INR", ValidUntil = DateTime.UtcNow }; db.ProductRequestOffers.Add(o); }
        else if (o.Status is ProductOfferStatus.Won or ProductOfferStatus.Lost) throw new AppException("This request is closed for you.");
        o.Status = withdrawing ? ProductOfferStatus.Withdrawn : ProductOfferStatus.Declined; o.Reason = text; o.InTalks = false; o.UpdatedAt = DateTime.UtcNow;
        await db.SaveChangesAsync();
        if (withdrawing)
            await notify.NotifyAsync(r.BuyerId, "preq.withdrawn", "Supplier withdrew an offer", $"{Ref(r.Id)}: {(await db.Users.Where(u => u.Id == supplierId).Select(u => u.AgencyName).FirstAsync())} withdrew: {text}", "/app/product-requests", email: false);
        await db.SaveChangesAsync(); // the alerts above are stored with this save
        return await DtoAsync(requestId, supplierId);
    }

    // ---------------- Messages (buyer ↔ a supplier in talks) ----------------
    public async Task<PrDto> MessageAsync(int userId, string userName, int requestId, int offerId, string body)
    {
        var o = await db.ProductRequestOffers.Include(x => x.Request).FirstOrDefaultAsync(x => x.Id == offerId && x.RequestId == requestId) ?? throw new AppException("Not found.", 404);
        var buyer = o.Request.BuyerId == userId;
        if (!buyer && o.SupplierId != userId) throw new AppException("Not found.", 404);
        if (o.Request.Status != ProductRequestStatus.Open && o.Status != ProductOfferStatus.Won) throw new AppException("This request is closed.");
        if (!o.InTalks && o.Status != ProductOfferStatus.Won) throw new AppException(buyer ? "Open talks with this supplier first." : "The buyer hasn't opened talks with you yet.");
        var text = (body ?? "").Trim();
        if (text.Length == 0) throw new AppException("Write a message.");
        db.ProductRequestMessages.Add(new ProductRequestMessage { OfferId = o.Id, SenderId = userId, SenderName = Cut(userName, 120)!, Body = Cut(text, 2000)! });
        await db.SaveChangesAsync();
        await notify.NotifyAsync(buyer ? o.SupplierId : o.Request.BuyerId, "preq.message", "New message on a product request", $"{Ref(o.RequestId)}: {Cut(text, 120)}",
            buyer ? $"/app/product-requests?tab=incoming&id={o.RequestId}" : $"/app/product-requests?id={o.RequestId}", email: false);
        await db.SaveChangesAsync(); // the alerts above are stored with this save
        return await DtoAsync(requestId, userId);
    }

    // ---------------- Reading ----------------
    public async Task<PrDto> DtoAsync(int requestId, int viewerId) => (await ManyAsync([requestId], viewerId)).FirstOrDefault() ?? throw new AppException("Request not found.", 404);

    private async Task<List<PrDto>> ManyAsync(List<int> ids, int? viewerId, bool admin = false)
    {
        if (ids.Count == 0) return [];
        var list = await db.ProductRequests.AsNoTracking().Include(r => r.Buyer).Include(r => r.Offers).ThenInclude(o => o.Supplier).Where(r => ids.Contains(r.Id)).ToListAsync();
        var offerIds = list.SelectMany(r => r.Offers).Select(o => o.Id).ToList();
        var msgs = (await db.ProductRequestMessages.AsNoTracking().Where(m => offerIds.Contains(m.OfferId)).OrderBy(m => m.Id).ToListAsync()).GroupBy(m => m.OfferId).ToDictionary(g => g.Key, g => g.ToList());
        var invIds = list.SelectMany(r => r.Offers).Where(o => o.InventoryId != null).Select(o => o.InventoryId!.Value).Distinct().ToList();
        var invTitles = await db.Inventories.AsNoTracking().Where(i => invIds.Contains(i.Id)).ToDictionaryAsync(i => i.Id, i => i.Title);
        var bookingIds = list.Where(r => r.BookingId != null).Select(r => r.BookingId!.Value).ToList();
        var refs = await db.Bookings.AsNoTracking().Where(b => bookingIds.Contains(b.Id)).ToDictionaryAsync(b => b.Id, b => b.Reference);
        var supplierIds = list.SelectMany(r => r.Offers).Select(o => o.SupplierId).Distinct().ToList();
        var ratings = (await db.SupplierRatings.AsNoTracking().Where(x => supplierIds.Contains(x.SellerId)).GroupBy(x => x.SellerId)
            .Select(g => new { g.Key, Avg = g.Average(x => (double)x.Stars) }).ToListAsync()).ToDictionary(x => x.Key, x => Math.Round(x.Avg, 1));
        var now = DateTime.UtcNow;
        // Offers in other currencies are compared in the buyer's own currency (platform ROE, for information).
        var roeSettings = await roe.SettingsAsync();
        var roeMarket = await roe.MarketAsync();
        decimal? Approx(ProductRequestOffer o, string to) => o.Currency == to ? null : RoeService.Quote(o.Currency, to, null, roeSettings, roeMarket) is { } q ? Math.Round(o.Price * q.Rate, 0) : null;

        PrOfferDto OfferDto(ProductRequestOffer o) => new(o.Id, o.SupplierId, o.Supplier.AgencyName, o.Supplier.City, o.Status, o.Price, o.Currency, o.ValidUntil,
            o.Status == ProductOfferStatus.Offered && o.ValidUntil > now, o.Note, o.InventoryId, o.InventoryId is { } i && invTitles.TryGetValue(i, out var t) ? t : null, o.Reason, o.InTalks,
            ratings.TryGetValue(o.SupplierId, out var rt) ? rt : null, null, o.CreatedAt,
            (msgs.TryGetValue(o.Id, out var m) ? m : []).Select(x => new PrMessageDto(x.Id, x.SenderName, x.SenderId == viewerId, x.Body, x.CreatedAt)).ToList(),
            Approx(o, BuyerCur(o.Request.Buyer)), o.Currency == BuyerCur(o.Request.Buyer) ? null : BuyerCur(o.Request.Buyer));
        static string BuyerCur(User b) => b.DisplayCurrency ?? Currencies.Split(b.TradeCurrencies).FirstOrDefault() ?? "INR";

        return list.OrderByDescending(r => r.Id).Select(r =>
        {
            var isBuyer = admin || r.BuyerId == viewerId;
            var cur = BuyerCur(r.Buyer);
            var visible = isBuyer ? r.Offers.OrderBy(o => o.Status == ProductOfferStatus.Offered ? 0 : 1).ThenBy(o => o.Currency == cur ? o.Price : Approx(o, cur) ?? decimal.MaxValue).ToList() : [];
            var mine = isBuyer ? null : r.Offers.FirstOrDefault(o => o.SupplierId == viewerId);
            return new PrDto(r.Id, Ref(r.Id), r.Category, r.Title, r.Details, r.Origin, r.Destination, r.TravelDate, r.EndDate, r.Quantity, r.Adults, r.Children, r.Budget, r.BudgetCurrency,
                r.FromInventoryId, Json.Deserialize<List<PrField>>(r.FieldsJson) ?? [], r.Status, r.ExpiresAt, r.MaxInTalks, r.Offers.Count(o => o.InTalks && o.Status == ProductOfferStatus.Offered),
                isBuyer ? r.SentTo : 0, isBuyer ? r.FeeAmount : 0, isBuyer ? r.FeeStatus : RequestFeeStatus.None,
                r.BookingId, r.BookingId is { } b && refs.TryGetValue(b, out var rf) ? rf : null, r.CloseNote, r.CreatedAt, r.ClosedAt,
                r.Buyer.AgencyName, r.Buyer.City, visible.Select(OfferDto).ToList(), mine == null ? null : OfferDto(mine));
        }).ToList();
    }

    public async Task<List<PrDto>> AdminListAsync(string? status)
    {
        await HousekeepAsync();
        var q = db.ProductRequests.AsNoTracking().AsQueryable();
        if (Enum.TryParse<ProductRequestStatus>(status, out var st)) q = q.Where(r => r.Status == st);
        var ids = await q.OrderByDescending(r => r.Id).Select(r => r.Id).Take(300).ToListAsync();
        return await ManyAsync(ids, null, admin: true);
    }

    // ---------------- Booking at the agreed price (MarketService) ----------------
    /// <summary>The won offer's price per unit (the supplier's own price for this buyer) and a summary for the booking.</summary>
    public static async Task<(decimal UnitPrice, string Summary)?> AgreedAsync(AppDbContext db, string? optionId, int inventoryId, int? buyerId)
    {
        if (optionId == null || !optionId.StartsWith("preq:") || !int.TryParse(optionId[5..], out var oid)) return null;
        var o = await db.ProductRequestOffers.AsNoTracking().Include(x => x.Request).FirstOrDefaultAsync(x => x.Id == oid && x.InventoryId == inventoryId && x.Status == ProductOfferStatus.Won)
                ?? throw new AppException("This offer is no longer valid.");
        if (buyerId != null && o.Request.BuyerId != buyerId) throw new AppException("This offer is for another agency.", 403);
        var r = o.Request;
        var parts = new List<string> { $"Product request {Ref(r.Id)}: {r.Title}" };
        if (r.Origin != null || r.Destination != null) parts.Add(string.Join(" → ", new[] { r.Origin, r.Destination }.Where(x => x != null)));
        foreach (var f in Json.Deserialize<List<PrField>>(r.FieldsJson) ?? []) parts.Add($"{f.Label}: {f.Value}");
        parts.Add($"Agreed price {o.Currency} {o.Price:N2}");
        return (Math.Round(o.Price / Math.Max(1, r.Quantity), 2), Cut(string.Join(" · ", parts), 1500)!);
    }

    // ---------------- Expiry and the fee ----------------
    private static DateTime _lastHousekeep = DateTime.MinValue;
    /// <summary>Requests past their expiry close (fee released); offers past their validity expire; a deal's fee is charged once its booking
    /// is confirmed and released when the booking is rejected or cancelled without being confirmed.</summary>
    public async Task HousekeepAsync(bool force = false)
    {
        if (!force && (DateTime.UtcNow - _lastHousekeep).TotalSeconds < 10) return;
        _lastHousekeep = DateTime.UtcNow;
        var now = DateTime.UtcNow;
        var due = await db.ProductRequests.Include(r => r.Offers).Where(r => r.Status == ProductRequestStatus.Open && r.ExpiresAt < now).ToListAsync();
        foreach (var r in due)
        {
            r.Status = ProductRequestStatus.Expired; r.ClosedAt = now;
            foreach (var o in r.Offers.Where(o => o.Status == ProductOfferStatus.Offered)) { o.Status = ProductOfferStatus.Lost; o.InTalks = false; }
            await ReleaseFeeAsync(r, "expired");
            await notify.NotifyAsync(r.BuyerId, "preq.expired", "Product request expired", $"{Ref(r.Id)}: {r.Title} expired without a deal.{(r.FeeAmount > 0 ? $" The ₹{r.FeeAmount:0.##} fee was released to your wallet." : "")}", "/app/product-requests", email: false);
        }
        await db.ProductRequestOffers.Where(o => o.Status == ProductOfferStatus.Offered && o.ValidUntil < now).ExecuteUpdateAsync(x => x.SetProperty(o => o.Status, ProductOfferStatus.Expired).SetProperty(o => o.InTalks, false));
        var deals = await db.ProductRequests.Where(r => r.Status == ProductRequestStatus.Deal && r.FeeStatus == RequestFeeStatus.Held && r.BookingId != null).ToListAsync();
        if (deals.Count > 0)
        {
            var bids = deals.Select(r => r.BookingId!.Value).ToList();
            var bs = await db.Bookings.AsNoTracking().Where(b => bids.Contains(b.Id)).Select(b => new { b.Id, b.Status, b.ConfirmedAt }).ToDictionaryAsync(b => b.Id);
            foreach (var r in deals)
            {
                if (!bs.TryGetValue(r.BookingId!.Value, out var b)) continue;
                if (b.ConfirmedAt != null)
                {
                    r.FeeStatus = RequestFeeStatus.Charged;
                    db.ServiceUsages.Add(new ServiceUsage { UserId = r.BuyerId, Kind = UsageKind.RequestFee, Amount = 0, Method = BillingMethod.Prepaid, Description = $"Product request {Ref(r.Id)}: deal confirmed, ₹{r.FeeAmount:0.##} fee charged" });
                }
                else if (b.Status is BookingStatus.Rejected or BookingStatus.Cancelled) await ReleaseFeeAsync(r, "the booking was not confirmed");
            }
        }
        if (db.ChangeTracker.HasChanges()) await db.SaveChangesAsync();
    }

    private async Task ReleaseFeeAsync(ProductRequest r, string why)
    {
        if (r.FeeStatus != RequestFeeStatus.Held || r.FeeAmount <= 0) { if (r.FeeStatus == RequestFeeStatus.Held) r.FeeStatus = RequestFeeStatus.Released; return; }
        var acc = await billing.AccountAsync(r.BuyerId);
        acc.WalletBalance += r.FeeAmount;
        r.FeeStatus = RequestFeeStatus.Released;
        db.ServiceUsages.Add(new ServiceUsage { UserId = r.BuyerId, Kind = UsageKind.RequestFee, Amount = -r.FeeAmount, Method = BillingMethod.Prepaid, Description = $"Product request {Ref(r.Id)}: fee released ({why})" });
    }

    private static string? Cut(string? s, int n) => s == null ? null : s.Length <= n ? s : s[..n];
}

/// <summary>Expires requests and offers and settles the fee every 5 minutes (also done whenever the lists are opened).</summary>
public class ProductRequestJob(IServiceScopeFactory scopes, ILogger<ProductRequestJob> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stop)
    {
        await Task.Delay(TimeSpan.FromSeconds(30), stop);
        while (!stop.IsCancellationRequested)
        {
            try { using var scope = scopes.CreateScope(); await scope.ServiceProvider.GetRequiredService<ProductRequestService>().HousekeepAsync(); }
            catch (Exception e) when (e is not OperationCanceledException) { log.LogWarning(e, "Product request housekeeping failed"); }
            await Task.Delay(TimeSpan.FromMinutes(5), stop);
        }
    }
}

[ApiController]
[Authorize(Roles = nameof(UserRole.Agent))]
[Route("api/product-requests")]
public class ProductRequestsController(ProductRequestService svc) : ControllerBase
{
    private string Name => User.FindFirst(System.Security.Claims.ClaimTypes.Name)?.Value ?? "Agent";

    [HttpGet("new-info")] public Task<PrNewInfo> NewInfo([FromQuery] InventoryCategory? category) => svc.NewInfoAsync(User.UserId(), category);
    [HttpGet] public Task<List<PrDto>> Mine() => svc.MineAsync(User.UserId());
    [HttpPost] public Task<PrDto> Create(PrCreate c) => svc.CreateAsync(User.UserId(), c);
    [HttpPost("{id:int}/offers/{offerId:int}/talk")] public Task<PrDto> Talk(int id, int offerId) => svc.TalkAsync(User.UserId(), id, offerId, true);
    [HttpPost("{id:int}/offers/{offerId:int}/end-talk")] public Task<PrDto> EndTalk(int id, int offerId) => svc.TalkAsync(User.UserId(), id, offerId, false);
    [HttpPost("{id:int}/offers/{offerId:int}/deal")] public Task<PrDto> Deal(int id, int offerId) => svc.CloseDealAsync(User.UserId(), id, offerId);
    [HttpPost("{id:int}/cancel")] public Task<PrDto> Cancel(int id, PrReason r) => svc.CancelAsync(User.UserId(), id, r.Reason);
    [HttpPost("{id:int}/offers/{offerId:int}/messages")] public Task<PrDto> Message(int id, int offerId, PrMessageCreate m) => svc.MessageAsync(User.UserId(), Name, id, offerId, m.Body);

    [HttpGet("incoming")] public Task<List<PrDto>> Incoming() => svc.IncomingAsync(User.UserId());
    [HttpPost("{id:int}/offer")] public Task<PrDto> Offer(int id, PrOfferCreate o) => svc.OfferAsync(User.UserId(), id, o);
    [HttpPost("{id:int}/decline")] public Task<PrDto> Decline(int id, PrReason r) => svc.DeclineAsync(User.UserId(), id, r.Reason);

    [HttpGet("prefs")] public Task<PrPrefsDto> Prefs() => svc.PrefsAsync(User.UserId());
    [HttpPut("prefs")] public Task<PrPrefsDto> SavePrefs(PrPrefsDto p) => svc.SavePrefsAsync(User.UserId(), p);
}

[ApiController]
[Authorize(Roles = nameof(UserRole.Admin))]
[Route("api/admin/product-requests")]
public class AdminProductRequestsController(ProductRequestService svc) : ControllerBase
{
    [HttpGet] public Task<List<PrDto>> List([FromQuery] string? status) => svc.AdminListAsync(status);
    [HttpGet("settings")] public Task<PrSettingsDto> Settings() => svc.SettingsAsync();
    [HttpPut("settings")] public async Task<PrSettingsDto> Save(PrSettingsDto s) { await svc.SaveSettingsAsync(s); return await svc.SettingsAsync(); }
}

/// <summary>
/// Test servers: product requests in every state between the demo / showcase / test agencies, made through the real service
/// (suppliers opted in, wallets credited, requests open with and without offers, talks with messages, a declined offer,
/// deals pending and confirmed, cancelled and expired). Once per database, marker "demo.preq".
/// </summary>
public static class ProductRequestSampleData
{
    public const string Marker = "demo.preq";
    public static Task<bool> AlreadyAsync(AppDbContext db) => db.SiteSettings.AnyAsync(s => s.Key == Marker);

    public static async Task RunAsync(IServiceProvider sp)
    {
        var db = sp.GetRequiredService<AppDbContext>();
        var svc = sp.GetRequiredService<ProductRequestService>();
        var billing = sp.GetRequiredService<ServiceBilling>();
        var market = sp.GetRequiredService<MarketService>();
        async Task<int?> Id(string email) => await db.Users.Where(u => u.Email == email).Select(u => (int?)u.Id).FirstOrDefaultAsync();
        int? coastal = await Id("coastal@demo.m4t"), himalaya = await Id("himalaya@demo.m4t"), desert = await Id("desert@demo.m4t"), liberty = await Id("liberty@demo.m4t"),
            ppapi = await Id("test.premiumplusapi@test.m4t"), skyline = await Id("skyline@demo.m4t");
        int? globe = await Id("globe@demo.m4t"), wander = await Id("buyer@demo.m4t"), basic = await Id("test.basic@test.m4t"), getaways = await Id("getaways@demo.m4t");

        // Suppliers opt in.
        async Task OptIn(int? id, string[] cats, string[] places) { if (id != null) await svc.SavePrefsAsync(id.Value, new PrPrefsDto(true, [.. cats], [.. places], true, null)); }
        await OptIn(coastal, ["Holidays", "Hotel", "Activity"], ["Goa", "Kerala"]);
        await OptIn(himalaya, ["Holidays", "Activity", "Car"], ["India"]);
        await OptIn(desert, [], ["United Arab Emirates"]);
        await OptIn(liberty, ["Holidays"], []);
        await OptIn(ppapi, [], []);
        await OptIn(skyline, ["Airline"], ["India"]);

        // Buyers' wallets (the fee is held from them).
        foreach (var b in new[] { globe, wander, basic, getaways }.Where(x => x != null))
        {
            var acc = await billing.AccountAsync(b!.Value);
            await db.SaveChangesAsync();
            if (acc.WalletBalance < 1000) await billing.AdjustAsync(b.Value, 1000 - acc.WalletBalance, "Sample wallet balance for product requests");
            await db.SaveChangesAsync();
        }

        DateTime D(int days) => DateTime.UtcNow.Date.AddDays(days);
        PrCreate Req(InventoryCategory c, string title, string? details, string? from, string? to, int inDays, int nights, int qty, int adults, int children, decimal? budget, string? cur, params (string, string)[] fields) =>
            new(c, title, details, from, to, D(inDays), nights > 0 ? D(inDays + nights) : null, qty, adults, children, budget, cur, null, fields.Select(f => new PrField(f.Item1, f.Item2)).ToList(), 48);
        async Task<PrDto?> Try(Func<Task<PrDto>> f) { try { return await f(); } catch (AppException) { return null; } }
        async Task Offer(int? supplier, PrDto? r, decimal price, string cur, string note) { if (supplier != null && r != null) await Try(() => svc.OfferAsync(supplier.Value, r.Id, new PrOfferCreate(price, cur, 72, note, null))); }
        int? OfferOf(PrDto r, int? supplier) => r.Offers.FirstOrDefault(o => o.SupplierId == supplier)?.Id;

        // 1. Globe: Goa honeymoon, three offers, talks with two, messages.
        if (globe != null)
        {
            var r = await Try(() => svc.CreateAsync(globe.Value, Req(InventoryCategory.Holidays, "Goa honeymoon 4N, private pool villa", "Couple from Mumbai, sea view, candlelight dinner one night.",
                "Mumbai", "Goa", 30, 4, 1, 2, 0, 80000, "INR", ("Hotel", "5 star villa"), ("Meal plan", "MAP"), ("Transfers", "Private airport transfers"))));
            await Offer(coastal, r, 72000, "INR", "Pool villa at Candolim, MAP, airport transfers, one candlelight dinner.");
            await Offer(himalaya, r, 76500, "INR", "Beach resort in South Goa, breakfast and dinner, spa session included.");
            await Offer(ppapi, r, 69900, "INR", "4N villa with private pool, breakfast only, transfers by sedan.");
            if (r != null)
            {
                var rr = await svc.DtoAsync(r.Id, globe.Value);
                if (OfferOf(rr, coastal) is { } c1)
                {
                    await Try(() => svc.TalkAsync(globe.Value, rr.Id, c1, true));
                    await Try(() => svc.MessageAsync(globe.Value, "Globe Trotters", rr.Id, c1, "Can the dinner be on the beach?"));
                    await Try(() => svc.MessageAsync(coastal!.Value, "Coastal Holidays", rr.Id, c1, "Yes, a beach-side table at sunset, same price."));
                }
                if (OfferOf(rr, ppapi) is { } c3)
                {
                    await Try(() => svc.TalkAsync(globe.Value, rr.Id, c3, true));
                    await Try(() => svc.MessageAsync(globe.Value, "Globe Trotters", rr.Id, c3, "Could you add dinner?"));
                }
            }
        }

        // 2. Test Agency - Basic: Kerala family trip, no offers yet (suppliers see it as new).
        if (basic != null)
            await Try(() => svc.CreateAsync(basic.Value, Req(InventoryCategory.Holidays, "Kerala family 5N: Munnar, Thekkady, houseboat", "Two adults, two children (8 and 11). Vegetarian food.",
                "Chennai", "Kochi", 45, 5, 1, 2, 2, 95000, "INR", ("Houseboat", "1 night, private"), ("Hotel category", "4 star"))));

        // 3. Wanderlust: Dubai, an offer in AED and one declined with a reason.
        if (wander != null)
        {
            var r = await Try(() => svc.CreateAsync(wander.Value, Req(InventoryCategory.Activity, "Dubai desert safari + Burj Khalifa for 6", "Group of 6 adults, evening safari with BBQ dinner, Burj at sunset.",
                null, "Dubai", 25, 0, 6, 6, 0, null, null, ("Pick-up", "Deira hotel"))));
            await Offer(desert, r, 2400, "AED", "Premium desert safari with BBQ, dune bashing, Burj At the Top at sunset, private transfers.");
            if (r != null && ppapi != null) await Try(() => svc.DeclineAsync(ppapi.Value, r.Id, "We do not operate in Dubai on these dates."));
        }

        // 4. Test Agency - Basic: Manali snow trip, deal closed, booking waiting for the supplier (fee held).
        if (basic != null && himalaya != null)
        {
            var r = await Try(() => svc.CreateAsync(basic.Value, Req(InventoryCategory.Holidays, "Manali snow trip 3N with Solang valley", "Group of 4 friends, Volvo from Delhi both ways.",
                "Delhi", "Manali", 35, 3, 1, 4, 0, 60000, "INR", ("Hotel", "3 star with heater"), ("Activities", "Snow point, paragliding"))));
            await Offer(himalaya, r, 54000, "INR", "Volvo both ways, 3N hotel with breakfast and dinner, Solang valley tour, snow gear.");
            if (r != null && OfferOf(await svc.DtoAsync(r.Id, basic.Value), himalaya) is { } oid) await Try(() => svc.CloseDealAsync(basic.Value, r.Id, oid));
        }

        // 5. Globe: Goa hotel, deal closed and confirmed (fee charged).
        if (globe != null && coastal != null)
        {
            var r = await Try(() => svc.CreateAsync(globe.Value, Req(InventoryCategory.Hotel, "Goa beach hotel, 3 rooms for a wedding party", "Three deluxe rooms near Baga, 2 nights, early check-in.",
                null, "Goa", 50, 2, 3, 6, 0, null, null, ("Room type", "Deluxe sea view"))));
            await Offer(coastal, r, 42000, "INR", "3 deluxe sea-view rooms, 2 nights with breakfast, early check-in.");
            if (r != null && OfferOf(await svc.DtoAsync(r.Id, globe.Value), coastal) is { } oid && await Try(() => svc.CloseDealAsync(globe.Value, r.Id, oid)) is { BookingId: { } bid })
            {
                try { await market.ConfirmAsync(bid, coastal.Value, "Sample deal confirmed", "GOA-WED-3RM", null, null); } catch (AppException) { }
            }
        }

        // 6. Wanderlust: cancelled (fee released). 7. Getaways: expired without a deal (fee released).
        if (wander != null)
        {
            var r = await Try(() => svc.CreateAsync(wander.Value, Req(InventoryCategory.Car, "Innova for Kerala 6 days", null, "Kochi", "Munnar", 20, 6, 1, 5, 0, 25000, "INR")));
            await Offer(himalaya, r, 23500, "INR", "Innova Crysta with driver, 6 days, all tolls and parking.");
            if (r != null) await Try(() => svc.CancelAsync(wander.Value, r.Id, "Client changed plans"));
        }
        if (getaways != null)
        {
            var r = await Try(() => svc.CreateAsync(getaways.Value, Req(InventoryCategory.Holidays, "Goa New Year 3N for 2", null, "New York", "Goa", 40, 3, 1, 2, 0, 1500, "USD")));
            await Offer(liberty, r, 1350, "USD", "3N with New Year gala dinner, flights not included.");
            if (r != null) await db.ProductRequests.Where(x => x.Id == r.Id).ExecuteUpdateAsync(x => x.SetProperty(p => p.ExpiresAt, DateTime.UtcNow.AddMinutes(-1)));
        }
        await svc.HousekeepAsync(force: true);

        db.SiteSettings.Add(new SiteSetting { Key = Marker, Value = DateTime.UtcNow.ToString("O") });
        await db.SaveChangesAsync();
    }
}
