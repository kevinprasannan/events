using System.Globalization;
using System.Text;
using System.Xml.Linq;
using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

// ============================================================================================================================================
// Accounts (owner, 25 Nov 2026: "need a small accounting software, all levels: admin different, buyer, buyer and seller, website white label,
// allow all country logics"; chose proper double-entry, every report (P&L + balance sheet + trial balance, party ledgers + ageing, tax per
// country, day book + cash & bank book), built-in tax rules with admin control, and Excel / CSV, Tally, Zoho Books / QuickBooks exports).
// One set of books per agency (book = the agency's user id) and one for MP4 itself (book 0). The platform's own records post themselves
// (idempotent, keyed by source): sales and purchases on confirmed bookings (each side in its own books), payments received / paid, credit
// account payments, refunds and cancellations, website (white-label) orders, MP4 plans, platform-fee bills, wallet top-ups and service
// charges, ad campaigns and gateway collections / payouts. Manual vouchers (receipt, payment, expense, income, journal, contra) cover the rest.
// Amounts stay in their own currency (each report is per currency). Tax: prices are tax-inclusive (the listing's "GST % (included)");
// India GST splits CGST + SGST within one state and IGST across states / abroad, UAE VAT, US sales tax (admin rates, 0 by default).
// ============================================================================================================================================

public enum AcctType { Asset = 1, Liability = 2, Equity = 3, Income = 4, Expense = 5 }

public class AcctAccount
{
    public int Id { get; set; }
    public int BookId { get; set; }
    public string Code { get; set; } = "";
    public string Name { get; set; } = "";
    public AcctType Type { get; set; }
    /// <summary>Shown in the cash &amp; bank book.</summary>
    public bool IsBank { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

public class AcctEntry
{
    public int Id { get; set; }
    public int BookId { get; set; }
    public string Number { get; set; } = "";
    public DateTime Date { get; set; }
    /// <summary>Sale, Purchase, Receipt, Payment, Expense, Income, Journal, Contra, Fee, Plan, Wallet, Service, Order, Reversal.</summary>
    public string Kind { get; set; } = "";
    /// <summary>Unique per book for automatic entries (e.g. "bk:12:sale"); null for manual vouchers.</summary>
    public string? SourceKey { get; set; }
    public string Narration { get; set; } = "";
    public string Currency { get; set; } = "INR";
    public string? Reference { get; set; }
    public bool Manual { get; set; }
    public int? CreatedById { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public List<AcctLine> Lines { get; set; } = [];
}

public class AcctLine
{
    public int Id { get; set; }
    public int EntryId { get; set; }
    public AcctEntry Entry { get; set; } = null!;
    public string AccountCode { get; set; } = "";
    public decimal Debit { get; set; }
    public decimal Credit { get; set; }
    /// <summary>The other party (an agency id; 0 = Marketplace4Travel) and its name, for party ledgers and ageing.</summary>
    public int? PartyId { get; set; }
    public string? PartyName { get; set; }
    /// <summary>Tax lines: the tax name ("CGST 2.5%", "IGST 5%", "VAT 5%") and the taxable value it was charged on.</summary>
    public string? TaxLabel { get; set; }
    public decimal? Taxable { get; set; }
}

public record AcctSettings(bool Enabled = true, List<string>? Plans = null, Dictionary<string, decimal>? Mp4TaxRate = null, string Mp4State = "Tamil Nadu",
    decimal TcsPercent = 5, Dictionary<string, decimal>? UsStateRates = null,
    // Settings based (owner, 26 Nov 2026: "accounts also need setting based ... give account to the customer or not, enable export also which he needs"):
    // exports everyone may use, per-agency access (on / off over the plan) and exports, and the tax rule of each country.
    List<string>? Exports = null, Dictionary<string, AcctAgencyAccess>? Agencies = null, Dictionary<string, AcctTaxRule>? TaxRules = null);
/// <summary>Admin's choice for one agency: Accounts on / off (null = by plan) and the exports it may use (null = everyone's).</summary>
public record AcctAgencyAccess(bool? Enabled = null, List<string>? Exports = null);
/// <summary>A country's tax: its name on screens, India-style split into central + state tax within one state, and tax-free products.</summary>
public record AcctTaxRule(string Name = "GST", bool SplitInState = false, List<string>? Exempt = null);
/// <summary>An agency's (or MP4's) own accounting settings.</summary>
public record AcctBookSettings(int FyStartMonth = 0, string? TaxNumber = null, string? State = null, string VoucherPrefix = "", DateTime? LockedUntil = null,
    Dictionary<string, string>? Names = null, List<AcctOpening>? Opening = null, DateTime? OpeningDate = null,
    bool AutoSales = true, bool AutoPurchases = true, bool AutoPayments = true, bool AutoOrders = true, bool AutoMp4 = true);
public record AcctOpening(string Account, decimal Debit, decimal Credit, string? Party = null);

/// <summary>Country tax rules (built in, rates from the listing or admin settings).</summary>
public static class TaxRules
{
    public static string Name(string market) => market switch { "AE" => "VAT", "US" => "Sales tax", _ => "GST" };
    public static readonly string[] AllExports = ["csv", "tally", "zoho", "quickbooks"];
    public static Dictionary<string, AcctTaxRule> DefaultRules() => new() { ["IN"] = new("GST", true), ["AE"] = new("VAT"), ["US"] = new("Sales tax") };

    /// <summary>The Indian state of a city (from the shared place list), or null.</summary>
    public static string? IndianState(string? city)
    {
        if (string.IsNullOrWhiteSpace(city)) return null;
        var india = Places.Tree.FirstOrDefault(c => c.Name == "India");
        var s = india?.States.FirstOrDefault(x => x.Cities.Any(y => string.Equals(y, city.Trim(), StringComparison.OrdinalIgnoreCase)) || string.Equals(x.Name, city.Trim(), StringComparison.OrdinalIgnoreCase));
        return s?.Name;
    }

    /// <summary>Splits a tax-inclusive amount into taxable value and tax lines for the seller's market and place of supply.</summary>
    public static (decimal Taxable, List<(string Label, decimal Amount)> Taxes) Split(decimal gross, decimal rate, string sellerMarket, string? sellerState, string buyerMarket, string? buyerState, AcctTaxRule? rule = null)
    {
        if (rate <= 0 || gross == 0) return (gross, []);
        if (rule != null && !(sellerMarket == "IN" && rule.SplitInState))
        {
            var t = Math.Round(gross * rate / (100 + rate), 2);
            return (gross - t, [($"{rule.Name} {rate.ToString("0.##", CultureInfo.InvariantCulture)}%", t)]);
        }
        var tax = Math.Round(gross * rate / (100 + rate), 2);
        var taxable = gross - tax;
        var r = rate.ToString("0.##", CultureInfo.InvariantCulture);
        var half = (rate / 2).ToString("0.##", CultureInfo.InvariantCulture);
        if (sellerMarket == "IN")
        {
            if (buyerMarket == "IN" && sellerState != null && sellerState == buyerState)
            {
                var c = Math.Round(tax / 2, 2);
                return (taxable, [($"CGST {half}%", c), ($"SGST {half}%", tax - c)]);
            }
            return (taxable, [(buyerMarket == "IN" ? $"IGST {r}%" : $"IGST {r}% (export)", tax)]);
        }
        return (taxable, [($"{Name(sellerMarket)} {r}%", tax)]);
    }
}

public record AcctAccountDto(string Code, string Name, AcctType Type, bool System, bool IsBank);
public record AcctLineDto(string Account, string AccountName, decimal Debit, decimal Credit, int? PartyId, string? PartyName, string? TaxLabel);
public record AcctEntryDetail(AcctEntryDto Entry, string? SourceKey, string? Source, string? Link);
public record AcctEntryDto(int Id, string Number, DateTime Date, string Kind, string Narration, string Currency, string? Reference, bool Manual, List<AcctLineDto> Lines);
public record AcctVoucherLine(string Account, decimal Debit, decimal Credit, string? PartyName);
public record AcctVoucher(DateTime Date, string Kind, string Narration, string Currency, string? Reference, List<AcctVoucherLine> Lines);
public record AcctNewAccount(string Name, AcctType Type, bool IsBank);
public record AcctRow(string Code, string Name, AcctType Type, decimal Debit, decimal Credit, decimal Balance);
public record AcctAgeRow(int? PartyId, string Party, decimal Balance, decimal D0_30, decimal D31_60, decimal D61_90, decimal D90);
public record AcctTaxRow(string Label, string Side, decimal Taxable, decimal Tax, int Entries);
public record AcctBookRow(int EntryId, string Number, DateTime Date, string Kind, string Narration, string? Party, decimal Debit, decimal Credit, decimal Balance);
public record AcctSummary(string Currency, List<string> Currencies, decimal Income, decimal Expense, decimal Profit, decimal Receivable, decimal Payable, decimal CashBank, decimal TaxPayable,
    int Entries, DateTime? LastEntry, bool Allowed, string? WhyNot, string Book, List<string>? Exports = null, int FyStartMonth = 0, DateTime? LockedUntil = null);

public class AccountingService(AppDbContext db)
{
    public const string SettingsKey = "acct.settings";
    public const string Mp4Name = "Marketplace4Travel";

    // The system chart (every book); custom accounts are added per book.
    public static readonly AcctAccountDto[] Chart =
    [
        new("1000", "Cash", AcctType.Asset, true, true), new("1010", "Bank", AcctType.Asset, true, true), new("1020", "Online payments (gateway)", AcctType.Asset, true, true),
        new("1100", "Accounts receivable", AcctType.Asset, true, false), new("1200", "Input tax (GST / VAT)", AcctType.Asset, true, false),
        new("1210", "TDS receivable", AcctType.Asset, true, false), new("1300", "Wallet & Services balance", AcctType.Asset, true, false),
        new("2000", "Accounts payable", AcctType.Liability, true, false), new("2100", "Output tax (GST / VAT)", AcctType.Liability, true, false),
        new("2110", "TCS payable", AcctType.Liability, true, false), new("2200", "Customer wallets / advances", AcctType.Liability, true, false),
        new("2300", "Collected for sellers (payouts due)", AcctType.Liability, true, false),
        new("3000", "Owner's capital", AcctType.Equity, true, false), new("3100", "Retained earnings", AcctType.Equity, true, false),
        new("4000", "Sales (travel)", AcctType.Income, true, false), new("4010", "Platform fee income", AcctType.Income, true, false),
        new("4020", "Plan income", AcctType.Income, true, false), new("4030", "Service income", AcctType.Income, true, false),
        new("4040", "Advertising income", AcctType.Income, true, false), new("4100", "Other income", AcctType.Income, true, false),
        new("5000", "Purchases (travel)", AcctType.Expense, true, false), new("5100", "Platform fees (MP4)", AcctType.Expense, true, false),
        new("5110", "Plan subscription (MP4)", AcctType.Expense, true, false), new("5120", "Services (MP4 wallet)", AcctType.Expense, true, false),
        new("5200", "Discounts allowed", AcctType.Expense, true, false), new("5300", "Salaries", AcctType.Expense, true, false),
        new("5310", "Rent", AcctType.Expense, true, false), new("5320", "Office & admin", AcctType.Expense, true, false),
        new("5900", "Other expenses", AcctType.Expense, true, false),
    ];

    public async Task<AcctSettings> SettingsAsync()
    {
        var raw = await db.SiteSettings.AsNoTracking().Where(s => s.Key == SettingsKey).Select(s => s.Value).FirstOrDefaultAsync();
        AcctSettings s;
        try { s = raw == null ? new AcctSettings() : Json.Deserialize<AcctSettings>(raw) ?? new AcctSettings(); } catch { s = new AcctSettings(); }
        return s with
        {
            Plans = s.Plans ?? Enum.GetNames<PlanTier>().ToList(),
            Mp4TaxRate = s.Mp4TaxRate ?? new() { ["IN"] = 18, ["AE"] = 5, ["US"] = 0 },
            UsStateRates = s.UsStateRates ?? [],
            Exports = s.Exports ?? TaxRules.AllExports.ToList(),
            Agencies = s.Agencies ?? [],
            TaxRules = s.TaxRules is { Count: > 0 } r ? r : TaxRules.DefaultRules(),
        };
    }

    // ---- each book's own settings (agency or MP4 = book 0) ----
    public static string BookKey(int book) => $"acct.book.{book}";
    public async Task<AcctBookSettings> BookSettingsAsync(int book)
    {
        var raw = await db.SiteSettings.AsNoTracking().Where(x => x.Key == BookKey(book)).Select(x => x.Value).FirstOrDefaultAsync();
        try { return raw == null ? new AcctBookSettings() : Json.Deserialize<AcctBookSettings>(raw) ?? new AcctBookSettings(); } catch { return new AcctBookSettings(); }
    }
    public async Task<AcctBookSettings> SaveBookSettingsAsync(int book, AcctBookSettings b, string currency)
    {
        if (b.FyStartMonth is < 0 or > 12) throw new AppException("Financial year start: a month 1 to 12.");
        if ((b.VoucherPrefix ?? "").Length > 10) throw new AppException("Voucher prefix: up to 10 characters.");
        var accounts = (await AccountsAsync(book)).ToDictionary(a => a.Code);
        var names = (b.Names ?? []).Where(kv => accounts.ContainsKey(kv.Key) && !string.IsNullOrWhiteSpace(kv.Value)).ToDictionary(kv => kv.Key, kv => kv.Value.Trim()[..Math.Min(80, kv.Value.Trim().Length)]);
        var opening = (b.Opening ?? []).Where(o => o.Debit != 0 || o.Credit != 0).ToList();
        if (opening.Any(o => !accounts.ContainsKey(o.Account) || o.Debit < 0 || o.Credit < 0)) throw new AppException("Opening balances: choose an account and a positive debit or credit.");
        var clean = b with { Names = names, Opening = opening, VoucherPrefix = (b.VoucherPrefix ?? "").Trim().ToUpperInvariant(), TaxNumber = b.TaxNumber?.Trim(), State = string.IsNullOrWhiteSpace(b.State) ? null : b.State.Trim(),
            LockedUntil = b.LockedUntil?.Date, OpeningDate = b.OpeningDate?.Date };
        var row = await db.SiteSettings.FirstOrDefaultAsync(x => x.Key == BookKey(book));
        if (row == null) db.SiteSettings.Add(new SiteSetting { Key = BookKey(book), Value = Json.Serialize(clean) }); else row.Value = Json.Serialize(clean);
        // Opening balances = one entry, made again on every save; what doesn't balance goes to Owner's capital.
        var old = await db.Set<AcctEntry>().Include(e => e.Lines).Where(e => e.BookId == book && e.SourceKey == "opening").ToListAsync();
        foreach (var e in old) { db.RemoveRange(e.Lines); db.Remove(e); }
        if (opening.Count > 0)
        {
            var lines = opening.Select(o => new AcctLine { AccountCode = o.Account, Debit = Math.Round(o.Debit, 2), Credit = Math.Round(o.Credit, 2), PartyName = string.IsNullOrWhiteSpace(o.Party) ? null : o.Party.Trim() }).ToList();
            var diff = lines.Sum(l => l.Debit) - lines.Sum(l => l.Credit);
            if (diff != 0) lines.Add(new AcctLine { AccountCode = "3000", Debit = diff < 0 ? -diff : 0, Credit = diff > 0 ? diff : 0 });
            var fy = FyStart(clean, currency, DateTime.UtcNow);
            db.Add(new AcctEntry { BookId = book, SourceKey = "opening", Number = "OPENING", Date = clean.OpeningDate ?? fy, Kind = "Opening", Narration = "Opening balances", Currency = currency, Lines = lines });
        }
        await db.SaveChangesAsync();
        return clean;
    }
    public static int FyMonth(AcctBookSettings b, string currency) => b.FyStartMonth is >= 1 and <= 12 ? b.FyStartMonth : currency == "INR" ? 4 : 1;
    public static DateTime FyStart(AcctBookSettings b, string currency, DateTime at)
    {
        var m = FyMonth(b, currency);
        return new DateTime(at.Month >= m ? at.Year : at.Year - 1, m, 1);
    }
    public async Task<AcctSettings> SaveSettingsAsync(AcctSettings s)
    {
        if (s.TcsPercent is < 0 or > 30 || (s.Mp4TaxRate ?? []).Values.Any(v => v is < 0 or > 50)) throw new AppException("Check the tax rates.");
        if ((s.Exports ?? []).Concat((s.Agencies ?? []).Values.SelectMany(a => a.Exports ?? [])).Any(x => !TaxRules.AllExports.Contains(x))) throw new AppException("Unknown export.");
        if ((s.TaxRules ?? []).Values.Any(r => string.IsNullOrWhiteSpace(r.Name) || r.Name.Length > 30)) throw new AppException("Give each country's tax a short name (e.g. GST, VAT).");
        if ((s.Agencies ?? []).Keys.Any(k => !int.TryParse(k, out _))) throw new AppException("Unknown agency.");
        var row = await db.SiteSettings.FirstOrDefaultAsync(x => x.Key == SettingsKey);
        var json = Json.Serialize(s);
        if (row == null) db.SiteSettings.Add(new SiteSetting { Key = SettingsKey, Value = json }); else row.Value = json;
        await db.SaveChangesAsync();
        return await SettingsAsync();
    }

    public async Task<List<AcctAccountDto>> AccountsAsync(int book)
    {
        var custom = await db.Set<AcctAccount>().AsNoTracking().Where(a => a.BookId == book).OrderBy(a => a.Code).ToListAsync();
        var names = (await BookSettingsAsync(book)).Names ?? [];
        // The book's own names for accounts (Settings → Rename accounts).
        return Chart.Concat(custom.Select(c => new AcctAccountDto(c.Code, c.Name, c.Type, false, c.IsBank)))
            .Select(a => names.TryGetValue(a.Code, out var n) ? a with { Name = n } : a).ToList();
    }

    public async Task<AcctAccountDto> AddAccountAsync(int book, AcctNewAccount r)
    {
        var name = (r.Name ?? "").Trim();
        if (name.Length is < 2 or > 80) throw new AppException("Give the account a name.");
        var all = await AccountsAsync(book);
        if (all.Any(a => string.Equals(a.Name, name, StringComparison.OrdinalIgnoreCase))) throw new AppException("An account with this name already exists.");
        var prefix = r.Type switch { AcctType.Asset => 1, AcctType.Liability => 2, AcctType.Equity => 3, AcctType.Income => 4, _ => 5 };
        var used = all.Select(a => int.TryParse(a.Code, out var n) ? n : 0).Where(n => n / 1000 == prefix).DefaultIfEmpty(prefix * 1000).Max();
        var code = (Math.Max(used, prefix * 1000 + 500) + 1).ToString(CultureInfo.InvariantCulture);
        db.Add(new AcctAccount { BookId = book, Code = code, Name = name, Type = r.Type, IsBank = r.IsBank && r.Type == AcctType.Asset });
        await db.SaveChangesAsync();
        return new AcctAccountDto(code, name, r.Type, false, r.IsBank && r.Type == AcctType.Asset);
    }

    // ------------------------------------------------------------------ automatic posting ------------------------------------------------
    private sealed class Poster(int book)
    {
        public int Book = book;
        public readonly List<AcctEntry> New = [];
        public HashSet<string> Have = [];
        /// <summary>Books locked up to this date: a late automatic entry is dated the day after (said in its narration).</summary>
        public DateTime? Locked;
        public void Post(string key, DateTime date, string kind, string narration, string currency, string? reference, params (string Acc, decimal Dr, decimal Cr, int? PartyId, string? Party, string? Tax, decimal? Taxable)[] lines)
        {
            if (Have.Contains(key)) return;
            var ls = lines.Where(l => l.Dr != 0 || l.Cr != 0).Select(l => new AcctLine
            {
                AccountCode = l.Acc, Debit = Math.Round(l.Dr, 2), Credit = Math.Round(l.Cr, 2), PartyId = l.PartyId, PartyName = l.Party, TaxLabel = l.Tax, Taxable = l.Taxable,
            }).ToList();
            if (ls.Count == 0) return;
            var diff = ls.Sum(l => l.Debit) - ls.Sum(l => l.Credit);
            if (diff != 0) { var big = ls.OrderByDescending(l => Math.Max(l.Debit, l.Credit)).First(); if (big.Debit > 0) big.Debit -= diff; else big.Credit += diff; }
            if (Locked is { } lk && date.Date <= lk) { narration += $" (dated {date:dd MMM yyyy}; books locked)"; date = lk.AddDays(1); }
            New.Add(new AcctEntry { BookId = Book, SourceKey = key, Date = date, Kind = kind, Narration = narration.Length > 300 ? narration[..300] : narration, Currency = currency, Reference = reference, Lines = ls });
            Have.Add(key);
        }
    }

    private static (string, decimal, decimal, int?, string?, string?, decimal?) L(string acc, decimal dr, decimal cr, int? pid = null, string? party = null, string? tax = null, decimal? taxable = null)
        => (acc, dr, cr, pid, party, tax, taxable);

    /// <summary>Posts everything new from the platform's records into one book (an agency, or MP4 = 0). Safe to run any time.</summary>
    public async Task SyncAsync(int book)
    {
        var bs = await BookSettingsAsync(book);
        var p = new Poster(book) { Have = (await db.Set<AcctEntry>().Where(e => e.BookId == book && e.SourceKey != null).Select(e => e.SourceKey!).ToListAsync()).ToHashSet(), Locked = bs.LockedUntil };
        var settings = await SettingsAsync();
        if (book == 0) await SyncMp4Async(p, settings); else await SyncAgencyAsync(p, book, settings, bs);
        if (p.New.Count == 0) return;
        var n = await db.Set<AcctEntry>().CountAsync(e => e.BookId == book);
        foreach (var e in p.New.OrderBy(e => e.Date)) e.Number = $"JV-{++n:00000}";
        db.AddRange(p.New);
        try { await db.SaveChangesAsync(); }
        catch (DbUpdateException) { foreach (var e in p.New) db.Entry(e).State = EntityState.Detached; } // another request posted them first
    }

    private async Task SyncAgencyAsync(Poster p, int me, AcctSettings settings, AcctBookSettings bs)
    {
        var self = await db.Users.AsNoTracking().FirstAsync(u => u.Id == me);
        var myState = self.MarketCode == "IN" ? bs.State ?? TaxRules.IndianState(self.City) : null;
        var rules = settings.TaxRules ?? TaxRules.DefaultRules();
        AcctTaxRule? Rule(string market) => rules.GetValueOrDefault(market);
        decimal Rate(string market, InventoryCategory cat, decimal rate) => Rule(market)?.Exempt?.Contains(cat.ToString()) == true ? 0 : rate;
        // Sales and purchases: confirmed bookings (not in-house), each side in its own books.
        var bookings = await db.Bookings.AsNoTracking().Where(b => (b.SellerId == me || b.BuyerId == me) && b.SellerId != b.BuyerId && b.PaymentMethod != BookingPaymentMethod.InHouse && b.ConfirmedAt != null)
            .Select(b => new { b.Id, b.Reference, b.SellerId, b.BuyerId, b.TotalAmount, b.Currency, b.GstPercent, b.ConfirmedAt, b.CancelledAt, b.Status, b.PaidAmount, b.PaidAt, b.PaidVia, b.RefundedAt,
                b.PaymentMethod, b.Discount, b.DiscountByPlatform, Title = b.Inventory.Title, Category = b.Inventory.Category,
                SellerName = b.Seller.AgencyName, SellerMarket = b.Seller.MarketCode, SellerCity = b.Seller.City, BuyerName = b.Buyer.AgencyName, BuyerMarket = b.Buyer.MarketCode, BuyerCity = b.Buyer.City })
            .ToListAsync();
        foreach (var b in bookings)
        {
            var selling = b.SellerId == me;
            // The agency's Settings can switch sales or purchases off (books kept elsewhere).
            if (selling ? !bs.AutoSales : !bs.AutoPurchases) continue;
            var sellerState = b.SellerMarket == "IN" ? (selling ? myState : TaxRules.IndianState(b.SellerCity)) : null;
            var buyerState = b.BuyerMarket == "IN" ? (selling ? TaxRules.IndianState(b.BuyerCity) : myState) : null;
            var (taxable, taxes) = TaxRules.Split(b.TotalAmount, Rate(b.SellerMarket, b.Category, b.GstPercent), b.SellerMarket, sellerState, b.BuyerMarket, buyerState, Rule(b.SellerMarket));
            var date = b.ConfirmedAt!.Value;
            var what = $"{b.Reference} · {b.Title}";
            if (selling)
            {
                var lines = new List<(string, decimal, decimal, int?, string?, string?, decimal?)> { L("1100", b.TotalAmount, 0, b.BuyerId, b.BuyerName), L("4000", 0, taxable, b.BuyerId, b.BuyerName) };
                lines.AddRange(taxes.Select(t => L("2100", 0, t.Amount, b.BuyerId, b.BuyerName, t.Label, taxable)));
                // An offer MP4 pays for: MP4 owes the seller the discount.
                if (b.DiscountByPlatform && b.Discount > 0) { lines.Add(L("1100", b.Discount, 0, 0, Mp4Name)); lines.Add(L("4000", 0, b.Discount, 0, Mp4Name)); }
                p.Post($"bk:{b.Id}:sale", date, "Sale", $"Sale {what} to {b.BuyerName}", b.Currency, b.Reference, lines.ToArray());
                if (b.SellerMarket == "IN" && b.Category == InventoryCategory.Holidays && b.BuyerMarket == "IN" && settings.TcsPercent > 0)
                    { /* TCS on overseas packages is shown in the tax report (not posted): the seller decides when it applies. */ }
            }
            else
            {
                var lines = new List<(string, decimal, decimal, int?, string?, string?, decimal?)> { L("2000", 0, b.TotalAmount, b.SellerId, b.SellerName), L("5000", taxable, 0, b.SellerId, b.SellerName) };
                lines.AddRange(taxes.Select(t => L("1200", t.Amount, 0, b.SellerId, b.SellerName, t.Label, taxable)));
                p.Post($"bk:{b.Id}:buy", date, "Purchase", $"Purchase {what} from {b.SellerName}", b.Currency, b.Reference, lines.ToArray());
            }
            // Paid separately (part or all): the money received / paid.
            if (bs.AutoPayments && b.PaymentMethod == BookingPaymentMethod.Direct && b.PaidAmount > 0)
            {
                var acc = b.PaidVia == PaymentMode.Online ? "1020" : "1010";
                var key = $"bk:{b.Id}:paid:{b.PaidAmount.ToString("0.##", CultureInfo.InvariantCulture)}";
                var prior = p.Have.Where(k => k.StartsWith($"bk:{b.Id}:paid:")).Select(k => decimal.Parse(k.Split(':')[3], CultureInfo.InvariantCulture)).DefaultIfEmpty(0).Max();
                var delta = b.PaidAmount - prior;
                if (delta > 0)
                {
                    if (selling) p.Post(key, b.PaidAt ?? date, "Receipt", $"Received for {b.Reference} from {b.BuyerName}", b.Currency, b.Reference, L(acc, delta, 0), L("1100", 0, delta, b.BuyerId, b.BuyerName));
                    else p.Post(key, b.PaidAt ?? date, "Payment", $"Paid for {b.Reference} to {b.SellerName}", b.Currency, b.Reference, L("2000", delta, 0, b.SellerId, b.SellerName), L(acc, 0, delta));
                }
            }
            // Cancelled after it was confirmed: the sale / purchase is reversed; a refund paid back reverses the payment.
            if (b.Status == BookingStatus.Cancelled)
            {
                var when = b.CancelledAt ?? date;
                if (selling)
                {
                    var lines = new List<(string, decimal, decimal, int?, string?, string?, decimal?)> { L("1100", 0, b.TotalAmount, b.BuyerId, b.BuyerName), L("4000", taxable, 0, b.BuyerId, b.BuyerName) };
                    lines.AddRange(taxes.Select(t => L("2100", t.Amount, 0, b.BuyerId, b.BuyerName, t.Label, -taxable)));
                    p.Post($"bk:{b.Id}:sale:rev", when, "Reversal", $"Cancelled {what}", b.Currency, b.Reference, lines.ToArray());
                }
                else
                {
                    var lines = new List<(string, decimal, decimal, int?, string?, string?, decimal?)> { L("2000", b.TotalAmount, 0, b.SellerId, b.SellerName), L("5000", 0, taxable, b.SellerId, b.SellerName) };
                    lines.AddRange(taxes.Select(t => L("1200", 0, t.Amount, b.SellerId, b.SellerName, t.Label, -taxable)));
                    p.Post($"bk:{b.Id}:buy:rev", when, "Reversal", $"Cancelled {what}", b.Currency, b.Reference, lines.ToArray());
                }
                if (bs.AutoPayments && b.RefundedAt != null && b.PaidAmount > 0)
                {
                    if (selling) p.Post($"bk:{b.Id}:refund", b.RefundedAt.Value, "Payment", $"Refund {b.Reference} to {b.BuyerName}", b.Currency, b.Reference, L("1100", b.PaidAmount, 0, b.BuyerId, b.BuyerName), L("1010", 0, b.PaidAmount));
                    else p.Post($"bk:{b.Id}:refund", b.RefundedAt.Value, "Receipt", $"Refund {b.Reference} from {b.SellerName}", b.Currency, b.Reference, L("1010", b.PaidAmount, 0), L("2000", 0, b.PaidAmount, b.SellerId, b.SellerName));
                }
            }
        }

        // Credit accounts (handshakes): payments the buyer made against the credit.
        var pays = await db.LedgerEntries.AsNoTracking().Where(l => l.Type == LedgerEntryType.Payment && (l.Connection.SellerId == me || l.Connection.BuyerId == me))
            .Select(l => new { l.Id, l.Amount, l.CreatedAt, l.Note, l.Connection.SellerId, l.Connection.BuyerId, Seller = l.Connection.Seller.AgencyName, Buyer = l.Connection.Buyer.AgencyName,
                Currency = l.Connection.Seller.TradeCurrencies }).ToListAsync();
        foreach (var l in pays.Where(_ => bs.AutoPayments))
        {
            var amt = Math.Abs(l.Amount);
            var cur = (l.Currency ?? "INR").Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).FirstOrDefault() ?? "INR";
            if (l.SellerId == me) p.Post($"le:{l.Id}", l.CreatedAt, "Receipt", $"Credit account payment from {l.Buyer}", cur, null, L("1010", amt, 0), L("1100", 0, amt, l.BuyerId, l.Buyer));
            else p.Post($"le:{l.Id}", l.CreatedAt, "Payment", $"Credit account payment to {l.Seller}", cur, null, L("2000", amt, 0, l.SellerId, l.Seller), L("1010", 0, amt));
        }

        // White-label website orders (the agency's own customers and sub-agents): the sale to them. The purchase from the supplier is its own booking.
        var orders = await db.ChannelOrders.AsNoTracking().Where(o => o.OwnerId == me && (o.Paid || (o.Booking != null && o.Booking.Status == BookingStatus.Confirmed)))
            .Select(o => new { o.Id, o.Reference, o.TotalAmount, o.Currency, o.CustomerName, o.CreatedAt, o.Paid, o.PaidAt, o.CancelledAt, o.Channel, Gst = o.Inventory.GstPercent, ConfirmedAt = o.Booking != null ? o.Booking.ConfirmedAt : null })
            .ToListAsync();
        foreach (var o in orders.Where(_ => bs.AutoOrders))
        {
            var party = $"{o.CustomerName} ({(o.Channel == ChannelKind.PortalB2C ? "website customer" : o.Channel == ChannelKind.PortalB2B ? "sub-agent" : "API partner")})";
            var (taxable, taxes) = TaxRules.Split(o.TotalAmount, o.Gst, self.MarketCode, myState, self.MarketCode, myState, Rule(self.MarketCode));
            var lines = new List<(string, decimal, decimal, int?, string?, string?, decimal?)> { L("1100", o.TotalAmount, 0, null, party), L("4000", 0, taxable, null, party) };
            lines.AddRange(taxes.Select(t => L("2100", 0, t.Amount, null, party, t.Label, taxable)));
            p.Post($"co:{o.Id}:sale", o.ConfirmedAt ?? o.PaidAt ?? o.CreatedAt, "Sale", $"Website order {o.Reference} · {party}", o.Currency, o.Reference, lines.ToArray());
            if (o.Paid) p.Post($"co:{o.Id}:paid", o.PaidAt ?? o.CreatedAt, "Receipt", $"Website order {o.Reference} paid", o.Currency, o.Reference, L("1020", o.TotalAmount, 0), L("1100", 0, o.TotalAmount, null, party));
            if (o.CancelledAt != null)
            {
                var rev = new List<(string, decimal, decimal, int?, string?, string?, decimal?)> { L("1100", 0, o.TotalAmount, null, party), L("4000", taxable, 0, null, party) };
                rev.AddRange(taxes.Select(t => L("2100", t.Amount, 0, null, party, t.Label, -taxable)));
                p.Post($"co:{o.Id}:rev", o.CancelledAt.Value, "Reversal", $"Website order {o.Reference} cancelled", o.Currency, o.Reference, rev.ToArray());
            }
        }

        // What the agency pays MP4: plans, wallet top-ups, service charges, platform-fee bills (switchable in the agency's Settings).
        if (!bs.AutoMp4) return;
        var mp4Rate = (settings.Mp4TaxRate ?? []).GetValueOrDefault(self.MarketCode);
        var mp4Taxes = (decimal gross) => TaxRules.Split(gross, mp4Rate, "IN", settings.Mp4State, self.MarketCode, myState);
        var payments = await db.Payments.AsNoTracking().Where(x => x.UserId == me && x.Status == PaymentStatus.Paid && x.SellerGatewayId == null
                && (x.Purpose == PaymentPurpose.PlanUpgrade || x.Purpose == PaymentPurpose.WalletTopUp || x.Purpose == PaymentPurpose.ServiceBill)).ToListAsync();
        foreach (var x in payments)
        {
            var when = x.PaidAt ?? x.CreatedAt;
            if (x.Purpose == PaymentPurpose.PlanUpgrade)
            {
                var (t, tx) = mp4Taxes(x.Amount);
                var lines = new List<(string, decimal, decimal, int?, string?, string?, decimal?)> { L("5110", t, 0, 0, Mp4Name), L("1020", 0, x.Amount) };
                lines.AddRange(tx.Select(z => L("1200", z.Amount, 0, 0, Mp4Name, z.Label, t)));
                p.Post($"pay:{x.Id}", when, "Plan", $"Plan {x.PlanTier} ({x.PlanCycle}) paid to Marketplace4Travel", x.Currency, x.GatewayPaymentId, lines.ToArray());
            }
            else if (x.Purpose == PaymentPurpose.WalletTopUp) p.Post($"pay:{x.Id}", when, "Wallet", "Wallet & Services top-up", x.Currency, x.GatewayPaymentId, L("1300", x.Amount, 0, 0, Mp4Name), L("1020", 0, x.Amount));
            else p.Post($"pay:{x.Id}", when, "Payment", "Service bill paid to Marketplace4Travel", x.Currency, x.GatewayPaymentId, L("2000", x.Amount, 0, 0, Mp4Name), L("1020", 0, x.Amount));
        }
        foreach (var u in await ChargesAsync(me))
        {
            var payLater = u.Method == BillingMethod.PayLater;
            p.Post($"su:{u.Id}", u.CreatedAt, "Service", u.Description, "INR", null, L("5120", u.Amount, 0, 0, Mp4Name), payLater ? L("2000", 0, u.Amount, 0, Mp4Name) : L("1300", 0, u.Amount, 0, Mp4Name));
        }
        foreach (var b in await db.Set<PlatformBill>().AsNoTracking().Where(x => x.SellerId == me && x.Amount > 0).ToListAsync())
        {
            var (t, tx) = mp4Taxes(b.Amount);
            var lines = new List<(string, decimal, decimal, int?, string?, string?, decimal?)> { L("5100", t, 0, 0, Mp4Name), L("2000", 0, b.Amount, 0, Mp4Name) };
            lines.AddRange(tx.Select(z => L("1200", z.Amount, 0, 0, Mp4Name, z.Label, t)));
            p.Post($"pb:{b.Id}", b.CreatedAt, "Fee", $"Platform-fee bill {b.Number}", "INR", b.Number, lines.ToArray());
            if (b.Status == PlatformBillStatus.Paid) p.Post($"pb:{b.Id}:paid", b.PaidAt ?? b.CreatedAt, "Payment", $"Platform-fee bill {b.Number} paid", "INR", b.PaymentReference, L("2000", b.Amount, 0, 0, Mp4Name), L(b.PaidVia == "Online" ? "1020" : "1010", 0, b.Amount));
            if (b.Status == PlatformBillStatus.Waived) p.Post($"pb:{b.Id}:waived", b.PaidAt ?? b.CreatedAt, "Reversal", $"Platform-fee bill {b.Number} waived", "INR", b.Number,
                [L("2000", b.Amount, 0, 0, Mp4Name), L("5100", 0, t, 0, Mp4Name), .. tx.Select(z => L("1200", 0, z.Amount, 0, Mp4Name, z.Label, -t))]);
        }
    }

    /// <summary>Wallet / pay-later service charges (price checks, featured, scanner, request fees, WhatsApp, add-ons).</summary>
    private Task<List<ServiceUsage>> ChargesAsync(int? user) =>
        db.Set<ServiceUsage>().AsNoTracking().Where(u => (user == null || u.UserId == user) && u.Amount > 0 && u.CoveredBy == null
            && u.Kind != UsageKind.TopUp && u.Kind != UsageKind.BillPayment && u.Kind != UsageKind.Adjustment).ToListAsync();

    private async Task SyncMp4Async(Poster p, AcctSettings settings)
    {
        var users = await db.Users.AsNoTracking().Select(u => new { u.Id, u.AgencyName, u.MarketCode, u.City }).ToDictionaryAsync(u => u.Id);
        string Name(int id) => users.TryGetValue(id, out var u) ? u.AgencyName : $"Agency {id}";
        (decimal, List<(string Label, decimal Amount)>) Tx(int id, decimal gross)
        {
            var u = users.GetValueOrDefault(id);
            var m = u?.MarketCode ?? "IN";
            return TaxRules.Split(gross, (settings.Mp4TaxRate ?? []).GetValueOrDefault(m), "IN", settings.Mp4State, m, m == "IN" ? TaxRules.IndianState(u?.City) : null);
        }
        (string, decimal, decimal, int?, string?, string?, decimal?)[] Income(string acc, int id, decimal gross, string debitAcc, int? debitParty)
        {
            var (t, tx) = Tx(id, gross);
            return [L(debitAcc, gross, 0, debitParty, debitParty == null ? null : Name(id)), L(acc, 0, t, id, Name(id)), .. tx.Select(z => L("2100", 0, z.Amount, id, Name(id), z.Label, t))];
        }
        foreach (var x in await db.Payments.AsNoTracking().Where(x => x.Status == PaymentStatus.Paid && x.SellerGatewayId == null).ToListAsync())
        {
            var when = x.PaidAt ?? x.CreatedAt; var who = Name(x.UserId);
            switch (x.Purpose)
            {
                case PaymentPurpose.PlanUpgrade: p.Post($"pay:{x.Id}", when, "Plan", $"Plan {x.PlanTier} ({x.PlanCycle}) from {who}", x.Currency, x.GatewayPaymentId, Income("4020", x.UserId, x.Amount, "1020", null)); break;
                case PaymentPurpose.WalletTopUp: p.Post($"pay:{x.Id}", when, "Wallet", $"Wallet top-up by {who}", x.Currency, x.GatewayPaymentId, L("1020", x.Amount, 0), L("2200", 0, x.Amount, x.UserId, who)); break;
                case PaymentPurpose.ServiceBill: p.Post($"pay:{x.Id}", when, "Receipt", $"Service bill paid by {who}", x.Currency, x.GatewayPaymentId, L("1020", x.Amount, 0), L("1100", 0, x.Amount, x.UserId, who)); break;
                case PaymentPurpose.AdCampaign: p.Post($"pay:{x.Id}", when, "Income", $"Ad campaign paid by {who}", x.Currency, x.GatewayPaymentId, Income("4040", x.UserId, x.Amount, "1020", null)); break;
                case PaymentPurpose.BookingPayment or PaymentPurpose.CreditSettlement or PaymentPurpose.PortalOrder or PaymentPurpose.TicketResale:
                    var seller = x.BookingId != null ? await db.Bookings.Where(b => b.Id == x.BookingId).Select(b => (int?)b.SellerId).FirstOrDefaultAsync()
                        : x.ConnectionId != null ? await db.Connections.Where(c => c.Id == x.ConnectionId).Select(c => (int?)c.SellerId).FirstOrDefaultAsync()
                        : x.ChannelOrderId != null ? await db.ChannelOrders.Where(o => o.Id == x.ChannelOrderId).Select(o => (int?)o.OwnerId).FirstOrDefaultAsync() : null;
                    var sid = seller ?? x.UserId;
                    p.Post($"pay:{x.Id}", when, "Receipt", $"Collected online for {Name(sid)} ({x.Purpose})", x.Currency, x.GatewayPaymentId, L("1020", x.Amount, 0), L("2300", 0, x.Amount, sid, Name(sid)));
                    if (x.PayoutStatus == PayoutStatus.Settled)
                        p.Post($"pay:{x.Id}:payout", x.PayoutAt ?? when, "Payment", $"Payout to {Name(sid)}", x.Currency, x.PayoutReference, L("2300", x.Amount, 0, sid, Name(sid)), L("1010", 0, x.Amount));
                    break;
            }
        }
        foreach (var u in await ChargesAsync(null))
        {
            var payLater = u.Method == BillingMethod.PayLater;
            p.Post($"su:{u.Id}", u.CreatedAt, "Service", $"{u.Description} · {Name(u.UserId)}", "INR", null, Income("4030", u.UserId, u.Amount, payLater ? "1100" : "2200", u.UserId));
        }
        foreach (var b in await db.Set<PlatformBill>().AsNoTracking().Where(x => x.Amount > 0).ToListAsync())
        {
            p.Post($"pb:{b.Id}", b.CreatedAt, "Fee", $"Platform-fee bill {b.Number} · {Name(b.SellerId)}", "INR", b.Number, Income("4010", b.SellerId, b.Amount, "1100", b.SellerId));
            if (b.Status == PlatformBillStatus.Paid) p.Post($"pb:{b.Id}:paid", b.PaidAt ?? b.CreatedAt, "Receipt", $"Platform-fee bill {b.Number} paid", "INR", b.PaymentReference,
                L(b.PaidVia == "Online" ? "1020" : "1010", b.Amount, 0), L("1100", 0, b.Amount, b.SellerId, Name(b.SellerId)));
            if (b.Status == PlatformBillStatus.Waived)
            {
                var (t, tx) = Tx(b.SellerId, b.Amount);
                p.Post($"pb:{b.Id}:waived", b.PaidAt ?? b.CreatedAt, "Reversal", $"Platform-fee bill {b.Number} waived", "INR", b.Number,
                    [L("1100", 0, b.Amount, b.SellerId, Name(b.SellerId)), L("4010", t, 0, b.SellerId, Name(b.SellerId)), .. tx.Select(z => L("2100", z.Amount, 0, b.SellerId, Name(b.SellerId), z.Label, -t))]);
            }
        }
        // Offers MP4 pays for: MP4 owes the seller the discount.
        foreach (var b in await db.Bookings.AsNoTracking().Where(b => b.DiscountByPlatform && b.Discount > 0 && b.ConfirmedAt != null).Select(b => new { b.Id, b.Reference, b.SellerId, b.Discount, b.Currency, b.ConfirmedAt }).ToListAsync())
            p.Post($"bk:{b.Id}:mp4offer", b.ConfirmedAt!.Value, "Expense", $"Offer paid by MP4 on {b.Reference}", b.Currency, b.Reference, L("5200", b.Discount, 0, b.SellerId, Name(b.SellerId)), L("2000", 0, b.Discount, b.SellerId, Name(b.SellerId)));
    }

    // ------------------------------------------------------------------ manual vouchers --------------------------------------------------
    public static readonly string[] VoucherKinds = ["Receipt", "Payment", "Expense", "Income", "Journal", "Contra"];

    public async Task<AcctEntryDto> AddVoucherAsync(int book, int? by, AcctVoucher v)
    {
        if (!VoucherKinds.Contains(v.Kind)) throw new AppException("Choose the voucher type.");
        if (string.IsNullOrWhiteSpace(v.Narration)) throw new AppException("Write what the voucher is for.");
        var cur = (v.Currency ?? "").Trim().ToUpperInvariant();
        if (cur.Length != 3) throw new AppException("Choose the currency.");
        var lines = (v.Lines ?? []).Where(l => l.Debit != 0 || l.Credit != 0).ToList();
        if (lines.Count < 2) throw new AppException("A voucher needs at least two lines (debit and credit).");
        if (lines.Any(l => l.Debit < 0 || l.Credit < 0 || (l.Debit > 0 && l.Credit > 0))) throw new AppException("Each line is either a debit or a credit, not both, and never minus.");
        if (lines.Sum(l => l.Debit) != lines.Sum(l => l.Credit)) throw new AppException($"Debits ({lines.Sum(l => l.Debit):0.##}) and credits ({lines.Sum(l => l.Credit):0.##}) must be equal.");
        var accounts = (await AccountsAsync(book)).ToDictionary(a => a.Code);
        if (lines.FirstOrDefault(l => !accounts.ContainsKey(l.Account)) is { } bad) throw new AppException($"Unknown account {bad.Account}.");
        if (v.Date.Date > DateTime.UtcNow.Date.AddDays(1)) throw new AppException("The date is in the future.");
        var bs = await BookSettingsAsync(book);
        if (bs.LockedUntil is { } lk && v.Date.Date <= lk) throw new AppException($"The books are locked up to {lk:dd MMM yyyy}: choose a later date (or unlock in Settings).");
        var n = await db.Set<AcctEntry>().CountAsync(e => e.BookId == book);
        var e = new AcctEntry
        {
            BookId = book, Number = $"{bs.VoucherPrefix}{v.Kind[..2].ToUpperInvariant()}-{n + 1:00000}", Date = v.Date.Date, Kind = v.Kind, Narration = v.Narration.Trim()[..Math.Min(300, v.Narration.Trim().Length)],
            Currency = cur, Reference = v.Reference?.Trim(), Manual = true, CreatedById = by,
            Lines = lines.Select(l => new AcctLine { AccountCode = l.Account, Debit = Math.Round(l.Debit, 2), Credit = Math.Round(l.Credit, 2), PartyName = string.IsNullOrWhiteSpace(l.PartyName) ? null : l.PartyName.Trim() }).ToList(),
        };
        db.Add(e);
        await db.SaveChangesAsync();
        return Dto(e, accounts);
    }

    public async Task DeleteVoucherAsync(int book, int id)
    {
        var e = await db.Set<AcctEntry>().Include(x => x.Lines).FirstOrDefaultAsync(x => x.Id == id && x.BookId == book) ?? throw new AppException("Voucher not found.");
        if (!e.Manual) throw new AppException("Automatic entries come from bookings and payments and can't be deleted: post a journal to adjust.");
        if ((await BookSettingsAsync(book)).LockedUntil is { } lk && e.Date.Date <= lk) throw new AppException($"The books are locked up to {lk:dd MMM yyyy}.");
        db.RemoveRange(e.Lines); db.Remove(e);
        await db.SaveChangesAsync();
    }

    /// <summary>
    /// Zoom in (owner, 30 Nov 2026: "account zoom in zoom out"): one voucher with what it came from: the booking, website order, payment,
    /// fee bill or wallet charge behind an automatic entry, as a label + a link to that screen (agency or MP4 admin).
    /// </summary>
    public async Task<AcctEntryDetail> EntryAsync(int book, int id)
    {
        var e = await db.Set<AcctEntry>().AsNoTracking().Include(x => x.Lines).FirstOrDefaultAsync(x => x.Id == id && x.BookId == book) ?? throw new AppException("Voucher not found.", 404);
        var acc = (await AccountsAsync(book)).ToDictionary(a => a.Code);
        var admin = book == 0;
        string? label = null, link = null;
        var k = (e.SourceKey ?? "").Split(':');
        int.TryParse(k.ElementAtOrDefault(1), out var sid);
        switch (k[0])
        {
            case "bk":
                var b = await db.Bookings.AsNoTracking().Where(x => x.Id == sid).Select(x => new { x.Reference, x.SellerId, x.BuyerId }).FirstOrDefaultAsync();
                if (b != null)
                {
                    var selling = k.ElementAtOrDefault(2) is "sale" or "mp4offer" || (k.ElementAtOrDefault(2) == "refund" && b.SellerId == book);
                    label = $"Booking {b.Reference}";
                    link = admin ? $"/admin/bookings?q={Uri.EscapeDataString(b.Reference)}" : $"/app/{(selling ? "sales" : "trips")}?booking={sid}";
                }
                break;
            case "co":
                var o = await db.ChannelOrders.AsNoTracking().Where(x => x.Id == sid).Select(x => x.Reference).FirstOrDefaultAsync();
                if (o != null) { label = $"Website / API order {o}"; link = admin ? null : "/app/my-portal?tab=orders"; }
                break;
            case "le": label = "Credit account payment (handshake)"; link = admin ? null : "/app/payments"; break;
            case "pay":
                var pr = await db.Payments.AsNoTracking().Where(x => x.Id == sid).Select(x => new { x.Purpose, x.GatewayOrderId }).FirstOrDefaultAsync();
                if (pr != null) { label = $"Payment ({pr.Purpose}){(pr.GatewayOrderId != "" ? $" · {pr.GatewayOrderId}" : "")}"; link = admin ? "/admin/payments?tab=all" : "/app/price-service"; }
                break;
            case "su": label = "Wallet & Services charge"; link = admin ? "/admin/billing" : "/app/price-service"; break;
            case "pb": label = "Platform-fee bill"; link = admin ? "/admin/platform-fees" : "/app/platform-fees"; break;
            case "opening": label = "Opening balances (Accounts → Settings)"; break;
        }
        if (e.Manual) label = "Manual voucher";
        return new AcctEntryDetail(Dto(e, acc), e.SourceKey, label, link);
    }

    private static AcctEntryDto Dto(AcctEntry e, Dictionary<string, AcctAccountDto> acc) => new(e.Id, e.Number, e.Date, e.Kind, e.Narration, e.Currency, e.Reference, e.Manual,
        e.Lines.Select(l => new AcctLineDto(l.AccountCode, acc.TryGetValue(l.AccountCode, out var a) ? a.Name : l.AccountCode, l.Debit, l.Credit, l.PartyId, l.PartyName, l.TaxLabel)).ToList());

    // ------------------------------------------------------------------ reports --------------------------------------------------------
    private async Task<List<AcctLine>> LinesAsync(int book, string currency, DateTime? from, DateTime? to) =>
        await db.Set<AcctLine>().AsNoTracking().Include(l => l.Entry)
            .Where(l => l.Entry.BookId == book && l.Entry.Currency == currency && (from == null || l.Entry.Date >= from) && (to == null || l.Entry.Date < to)).ToListAsync();

    public async Task<List<string>> CurrenciesAsync(int book, string fallback)
    {
        var c = await db.Set<AcctEntry>().Where(e => e.BookId == book).Select(e => e.Currency).Distinct().ToListAsync();
        if (!c.Contains(fallback)) c.Insert(0, fallback);
        return c;
    }

    private static decimal Bal(AcctType t, decimal dr, decimal cr) => t is AcctType.Asset or AcctType.Expense ? dr - cr : cr - dr;

    public async Task<List<AcctRow>> TrialAsync(int book, string cur, DateTime? from, DateTime? to)
    {
        var acc = await AccountsAsync(book);
        var lines = await LinesAsync(book, cur, from, to);
        return acc.Select(a =>
        {
            var ls = lines.Where(l => l.AccountCode == a.Code).ToList();
            var dr = ls.Sum(l => l.Debit); var cr = ls.Sum(l => l.Credit);
            return new AcctRow(a.Code, a.Name, a.Type, dr, cr, Bal(a.Type, dr, cr));
        }).Where(r => r.Debit != 0 || r.Credit != 0).ToList();
    }

    public async Task<AcctSummary> SummaryAsync(int book, string cur, bool allowed, string? whyNot, string bookName)
    {
        var tb = await TrialAsync(book, cur, null, null);
        var inc = tb.Where(r => r.Type == AcctType.Income).Sum(r => r.Balance); var exp = tb.Where(r => r.Type == AcctType.Expense).Sum(r => r.Balance);
        var banks = (await AccountsAsync(book)).Where(a => a.IsBank).Select(a => a.Code).ToHashSet();
        var last = await db.Set<AcctEntry>().Where(e => e.BookId == book).OrderByDescending(e => e.Date).Select(e => (DateTime?)e.Date).FirstOrDefaultAsync();
        return new AcctSummary(cur, await CurrenciesAsync(book, cur), inc, exp, inc - exp,
            tb.Where(r => r.Code == "1100").Sum(r => r.Balance), tb.Where(r => r.Code is "2000" or "2300").Sum(r => r.Balance), tb.Where(r => banks.Contains(r.Code)).Sum(r => r.Balance),
            tb.Where(r => r.Code == "2100").Sum(r => r.Balance) - tb.Where(r => r.Code == "1200").Sum(r => r.Balance),
            await db.Set<AcctEntry>().CountAsync(e => e.BookId == book && e.Currency == cur), last, allowed, whyNot, bookName);
    }

    public async Task<List<AcctEntryDto>> DayBookAsync(int book, string cur, DateTime? from, DateTime? to, string? kind, string? q)
    {
        var acc = (await AccountsAsync(book)).ToDictionary(a => a.Code);
        var list = await db.Set<AcctEntry>().AsNoTracking().Include(e => e.Lines)
            .Where(e => e.BookId == book && e.Currency == cur && (from == null || e.Date >= from) && (to == null || e.Date < to) && (kind == null || e.Kind == kind))
            .OrderByDescending(e => e.Date).ThenByDescending(e => e.Id).Take(2000).ToListAsync();
        if (!string.IsNullOrWhiteSpace(q)) list = list.Where(e => (e.Narration + " " + e.Number + " " + e.Reference + " " + string.Join(" ", e.Lines.Select(l => l.PartyName))).Contains(q.Trim(), StringComparison.OrdinalIgnoreCase)).ToList();
        return list.Select(e => Dto(e, acc)).ToList();
    }

    /// <summary>One account's book (cash / bank / any account), optionally one party, with a running balance.</summary>
    public async Task<(decimal Opening, List<AcctBookRow> Rows)> LedgerAsync(int book, string cur, string account, int? partyId, string? partyName, DateTime? from, DateTime? to)
    {
        var a = (await AccountsAsync(book)).FirstOrDefault(x => x.Code == account) ?? throw new AppException("Unknown account.");
        bool Party(AcctLine l) => (partyId == null && partyName == null) || (partyId != null ? l.PartyId == partyId : l.PartyName == partyName);
        var all = (await LinesAsync(book, cur, null, to)).Where(l => l.AccountCode == account && Party(l)).OrderBy(l => l.Entry.Date).ThenBy(l => l.EntryId).ToList();
        var opening = all.Where(l => from != null && l.Entry.Date < from).Sum(l => Bal(a.Type, l.Debit, l.Credit));
        var bal = opening; var rows = new List<AcctBookRow>();
        foreach (var l in all.Where(l => from == null || l.Entry.Date >= from))
        {
            bal += Bal(a.Type, l.Debit, l.Credit);
            rows.Add(new AcctBookRow(l.EntryId, l.Entry.Number, l.Entry.Date, l.Entry.Kind, l.Entry.Narration, l.PartyName, l.Debit, l.Credit, bal));
        }
        return (opening, rows);
    }

    /// <summary>Receivables (1100) or payables (2000 + 2300) by party, aged by the open amounts (oldest settled first).</summary>
    public async Task<List<AcctAgeRow>> AgeingAsync(int book, string cur, bool receivable, DateTime asOf)
    {
        var codes = receivable ? new[] { "1100" } : ["2000", "2300"];
        var lines = (await LinesAsync(book, cur, null, asOf.Date.AddDays(1))).Where(l => codes.Contains(l.AccountCode)).ToList();
        var rows = new List<AcctAgeRow>();
        foreach (var g in lines.GroupBy(l => (l.PartyId, Party: l.PartyName ?? "(no party)")))
        {
            // Open items: amounts owed (debit for receivables, credit for payables), settled oldest first by the other side.
            var owed = g.Where(l => receivable ? l.Debit > 0 : l.Credit > 0).OrderBy(l => l.Entry.Date).Select(l => (l.Entry.Date, Amt: receivable ? l.Debit : l.Credit)).ToList();
            var paid = g.Sum(l => receivable ? l.Credit : l.Debit);
            var open = new List<(DateTime Date, decimal Amt)>();
            foreach (var o in owed) { var take = Math.Min(paid, o.Amt); paid -= take; if (o.Amt - take > 0) open.Add((o.Date, o.Amt - take)); }
            var total = open.Sum(o => o.Amt) - paid;
            if (total == 0) continue;
            decimal B(int lo, int hi) => open.Where(o => (asOf - o.Date).TotalDays >= lo && (asOf - o.Date).TotalDays <= hi).Sum(o => o.Amt);
            rows.Add(new AcctAgeRow(g.Key.PartyId, g.Key.Party, total, B(0, 30) - paid, B(31, 60), B(61, 90), B(91, 100000)));
        }
        return rows.OrderByDescending(r => r.Balance).ToList();
    }

    public async Task<List<AcctTaxRow>> TaxAsync(int book, string cur, DateTime? from, DateTime? to)
    {
        var lines = (await LinesAsync(book, cur, from, to)).Where(l => l.TaxLabel != null).ToList();
        return lines.GroupBy(l => (l.TaxLabel!, Side: l.AccountCode == "2100" ? "Output (on sales)" : "Input (on purchases)"))
            .Select(g => new AcctTaxRow(g.Key.Item1, g.Key.Side, g.Sum(l => l.Taxable ?? 0), g.Sum(l => l.AccountCode == "2100" ? l.Credit - l.Debit : l.Debit - l.Credit), g.Select(l => l.EntryId).Distinct().Count()))
            .OrderBy(r => r.Side).ThenBy(r => r.Label).ToList();
    }

    /// <summary>India: confirmed overseas holiday sales where TCS may apply (shown, not posted).</summary>
    public async Task<List<object>> TcsAsync(int book, DateTime? from, DateTime? to, decimal pct)
    {
        if (book == 0 || pct <= 0) return [];
        var me = await db.Users.AsNoTracking().FirstAsync(u => u.Id == book);
        if (me.MarketCode != "IN") return [];
        var list = await db.Bookings.AsNoTracking().Where(b => b.SellerId == book && b.Status == BookingStatus.Confirmed && b.Inventory.Category == InventoryCategory.Holidays && b.Currency == "INR"
                && (from == null || b.ConfirmedAt >= from) && (to == null || b.ConfirmedAt < to))
            .Select(b => new { b.Reference, b.ConfirmedAt, b.TotalAmount, Buyer = b.Buyer.AgencyName, b.Inventory.Destination, b.Inventory.PackageJson }).ToListAsync();
        return list.Where(b => Packages.Parse(b.PackageJson) is { } pk && (pk.PackageType == "International" || (pk.Destinations ?? []).Any(d => d.Country != null && d.Country != "India")))
            .Select(b => (object)new { b.Reference, b.ConfirmedAt, b.Buyer, b.Destination, b.TotalAmount, Tcs = Math.Round(b.TotalAmount * pct / 100, 2) }).ToList();
    }

    // ------------------------------------------------------------------ exports ---------------------------------------------------------
    public async Task<(string Name, string Type, byte[] Body)> ExportAsync(int book, string format, string cur, DateTime? from, DateTime? to)
    {
        var entries = (await DayBookAsync(book, cur, from, to, null, null)).OrderBy(e => e.Date).ThenBy(e => e.Id).ToList();
        string Csv(string s) => CsvText.Cell(s); // formula-safe (CSV injection)
        string N(decimal d) => d.ToString("0.00", CultureInfo.InvariantCulture);
        switch (format)
        {
            case "tally":
                {
                    // Tally Prime / ERP 9: Import Data → Vouchers (XML). Ledger names = our account names (party lines use the party's name).
                    var msgs = entries.Select(e => new XElement("TALLYMESSAGE", new XAttribute(XNamespace.Xmlns + "UDF", "TallyUDF"),
                        new XElement("VOUCHER", new XAttribute("VCHTYPE", TallyType(e.Kind)), new XAttribute("ACTION", "Create"),
                            new XElement("DATE", e.Date.ToString("yyyyMMdd")), new XElement("VOUCHERTYPENAME", TallyType(e.Kind)), new XElement("VOUCHERNUMBER", e.Number),
                            new XElement("NARRATION", e.Narration + (e.Reference != null ? $" ({e.Reference})" : "")),
                            e.Lines.Select(l => new XElement("ALLLEDGERENTRIES.LIST",
                                new XElement("LEDGERNAME", l.PartyName != null && l.Account is "1100" or "2000" or "2300" ? l.PartyName : l.AccountName),
                                new XElement("ISDEEMEDPOSITIVE", l.Debit > 0 ? "Yes" : "No"),
                                new XElement("AMOUNT", l.Debit > 0 ? "-" + N(l.Debit) : N(l.Credit))))))).ToList();
                    var doc = new XDocument(new XElement("ENVELOPE", new XElement("HEADER", new XElement("TALLYREQUEST", "Import Data")),
                        new XElement("BODY", new XElement("IMPORTDATA", new XElement("REQUESTDESC", new XElement("REPORTNAME", "Vouchers")), new XElement("REQUESTDATA", msgs)))));
                    return ($"tally-vouchers-{cur}.xml", "application/xml", Encoding.UTF8.GetBytes(doc.ToString()));
                }
            case "zoho":
                {
                    var sb = new StringBuilder("Journal Date,Reference Number,Journal Number Prefix,Journal Number Suffix,Notes,Journal Type,Currency,Account,Description,Contact Name,Debit,Credit\n");
                    foreach (var e in entries) foreach (var l in e.Lines)
                        sb.AppendLine(string.Join(",", e.Date.ToString("yyyy-MM-dd"), Csv(e.Reference ?? e.Number), "MP4-", Csv(e.Number), Csv(e.Narration), "both", e.Currency, Csv(l.AccountName), Csv(e.Kind), Csv(l.PartyName ?? ""), l.Debit > 0 ? N(l.Debit) : "", l.Credit > 0 ? N(l.Credit) : ""));
                    return ($"zoho-journals-{cur}.csv", "text/csv", Encoding.UTF8.GetBytes(sb.ToString()));
                }
            case "quickbooks":
                {
                    var sb = new StringBuilder("JournalNo,JournalDate,Currency,Memo,AccountName,Debits,Credits,Description,Name\n");
                    foreach (var e in entries) foreach (var l in e.Lines)
                        sb.AppendLine(string.Join(",", Csv(e.Number), e.Date.ToString("MM/dd/yyyy"), e.Currency, Csv(e.Narration), Csv(l.AccountName), l.Debit > 0 ? N(l.Debit) : "", l.Credit > 0 ? N(l.Credit) : "", Csv(e.Kind), Csv(l.PartyName ?? "")));
                    return ($"quickbooks-journals-{cur}.csv", "text/csv", Encoding.UTF8.GetBytes(sb.ToString()));
                }
            default:
                {
                    var sb = new StringBuilder("Date,Number,Type,Narration,Reference,Account,Party,Tax,Debit,Credit,Currency\n");
                    foreach (var e in entries) foreach (var l in e.Lines)
                        sb.AppendLine(string.Join(",", e.Date.ToString("yyyy-MM-dd"), Csv(e.Number), Csv(e.Kind), Csv(e.Narration), Csv(e.Reference ?? ""), Csv($"{l.Account} {l.AccountName}"), Csv(l.PartyName ?? ""), Csv(l.TaxLabel ?? ""), N(l.Debit), N(l.Credit), e.Currency));
                    return ($"day-book-{cur}.csv", "text/csv", Encoding.UTF8.GetBytes(sb.ToString()));
                }
        }
    }
    private static string TallyType(string kind) => kind switch { "Sale" => "Sales", "Purchase" => "Purchase", "Receipt" => "Receipt", "Payment" => "Payment", "Contra" => "Contra", _ => "Journal" };
}

/// <summary>Agencies' own books (/api/accounts) and MP4's books (/api/admin/accounts).</summary>
[ApiController]
[Authorize]
public class AccountsController(AccountingService acct, AppDbContext db) : ControllerBase
{
    private async Task<(int Book, string Currency, string Name, bool Allowed, string? WhyNot)> BookAsync(bool admin)
    {
        if (admin) return (0, "INR", "Marketplace4Travel", true, null);
        var me = await db.Users.AsNoTracking().FirstAsync(u => u.Id == User.UserId());
        var s = await acct.SettingsAsync();
        // Admin's choice for this agency wins over the plan (on or off).
        var over = (s.Agencies ?? []).GetValueOrDefault(me.Id.ToString())?.Enabled;
        var allowed = s.Enabled && (over ?? (s.Plans ?? []).Contains(me.Plan.ToString()));
        var cur = (me.TradeCurrencies ?? "").Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).FirstOrDefault() ?? "INR";
        return (me.Id, cur, me.AgencyName, allowed, !s.Enabled ? "Accounts are switched off by Marketplace4Travel." : allowed ? null : over == false ? "Accounts are switched off for your agency by Marketplace4Travel." : "Accounts are not part of your plan.");
    }
    /// <summary>The exports this book may use: MP4 all; an agency its own list from admin, else everyone's.</summary>
    private async Task<List<string>> ExportsAsync(bool admin)
    {
        if (admin) return TaxRules.AllExports.ToList();
        var s = await acct.SettingsAsync();
        return (s.Agencies ?? []).GetValueOrDefault(User.UserId().ToString())?.Exports ?? s.Exports ?? TaxRules.AllExports.ToList();
    }
    private async Task<(int Book, string Cur)> OpenAsync(bool admin, string? currency, bool sync = true)
    {
        var b = await BookAsync(admin);
        if (!b.Allowed) throw new AppException(b.WhyNot!, 403);
        if (sync) await acct.SyncAsync(b.Book);
        return (b.Book, string.IsNullOrWhiteSpace(currency) ? b.Currency : currency.Trim().ToUpperInvariant());
    }
    private static DateTime? End(DateTime? to) => to?.Date.AddDays(1);

    // Agency routes
    [HttpGet("/api/accounts/summary")] public Task<AcctSummary> Summary([FromQuery] string? currency) => SummaryFor(false, currency);
    [HttpGet("/api/accounts/chart")] public async Task<List<AcctAccountDto>> Chart() => await acct.AccountsAsync((await OpenAsync(false, null, false)).Book);
    [HttpPost("/api/accounts/chart")] public async Task<AcctAccountDto> AddAccount(AcctNewAccount r) => await acct.AddAccountAsync((await OpenAsync(false, null, false)).Book, r);
    [HttpGet("/api/accounts/report/{kind}")] public Task<object> Report(string kind, [FromQuery] string? currency, [FromQuery] DateTime? from, [FromQuery] DateTime? to, [FromQuery] string? account, [FromQuery] int? partyId, [FromQuery] string? partyName, [FromQuery] string? type, [FromQuery] string? q) => ReportFor(false, kind, currency, from, to, account, partyId, partyName, type, q);
    [HttpPost("/api/accounts/vouchers")] public async Task<AcctEntryDto> Voucher(AcctVoucher v) => await acct.AddVoucherAsync((await OpenAsync(false, null, false)).Book, User.UserId(), v);
    [HttpGet("/api/accounts/entries/{id:int}")] public async Task<AcctEntryDetail> Entry(int id) => await acct.EntryAsync((await OpenAsync(false, null, false)).Book, id);
    [HttpGet("/api/admin/accounts/entries/{id:int}"), Authorize(Roles = nameof(UserRole.Admin))] public Task<AcctEntryDetail> AEntry(int id) => acct.EntryAsync(0, id);
    [HttpDelete("/api/accounts/vouchers/{id:int}")] public async Task<IActionResult> Delete(int id) { await acct.DeleteVoucherAsync((await OpenAsync(false, null, false)).Book, id); return Ok(new { message = "Voucher deleted" }); }
    [HttpGet("/api/accounts/export/{format}")] public Task<IActionResult> Export(string format, [FromQuery] string? currency, [FromQuery] DateTime? from, [FromQuery] DateTime? to) => ExportFor(false, format, currency, from, to);

    // MP4's own books (admin)
    [HttpGet("/api/admin/accounts/summary"), Authorize(Roles = nameof(UserRole.Admin))] public Task<AcctSummary> ASummary([FromQuery] string? currency) => SummaryFor(true, currency);
    [HttpGet("/api/admin/accounts/chart"), Authorize(Roles = nameof(UserRole.Admin))] public Task<List<AcctAccountDto>> AChart() => acct.AccountsAsync(0);
    [HttpPost("/api/admin/accounts/chart"), Authorize(Roles = nameof(UserRole.Admin))] public Task<AcctAccountDto> AAddAccount(AcctNewAccount r) => acct.AddAccountAsync(0, r);
    [HttpGet("/api/admin/accounts/report/{kind}"), Authorize(Roles = nameof(UserRole.Admin))] public Task<object> AReport(string kind, [FromQuery] string? currency, [FromQuery] DateTime? from, [FromQuery] DateTime? to, [FromQuery] string? account, [FromQuery] int? partyId, [FromQuery] string? partyName, [FromQuery] string? type, [FromQuery] string? q) => ReportFor(true, kind, currency, from, to, account, partyId, partyName, type, q);
    [HttpPost("/api/admin/accounts/vouchers"), Authorize(Roles = nameof(UserRole.Admin))] public Task<AcctEntryDto> AVoucher(AcctVoucher v) => acct.AddVoucherAsync(0, User.UserId(), v);
    [HttpDelete("/api/admin/accounts/vouchers/{id:int}"), Authorize(Roles = nameof(UserRole.Admin))] public async Task<IActionResult> ADelete(int id) { await acct.DeleteVoucherAsync(0, id); return Ok(new { message = "Voucher deleted" }); }
    [HttpGet("/api/admin/accounts/export/{format}"), Authorize(Roles = nameof(UserRole.Admin))] public Task<IActionResult> AExport(string format, [FromQuery] string? currency, [FromQuery] DateTime? from, [FromQuery] DateTime? to) => ExportFor(true, format, currency, from, to);
    [HttpGet("/api/admin/accounts/settings"), Authorize(Roles = nameof(UserRole.Admin))] public Task<AcctSettings> Settings() => acct.SettingsAsync();
    // Each book's own settings: the agency's (owner or Manager) and MP4's (admin).
    [HttpGet("/api/accounts/settings")] public async Task<AcctBookSettings> BookSettings() => await acct.BookSettingsAsync((await OpenAsync(false, null, false)).Book);
    [HttpPut("/api/accounts/settings")] public async Task<AcctBookSettings> SaveBookSettings(AcctBookSettings b)
    {
        if (User.FindFirst("staff_role")?.Value is { } r && r != "Manager") throw new AppException("Only the agency owner or a Manager can change the accounts settings.", 403);
        var bk = await BookAsync(false);
        if (!bk.Allowed) throw new AppException(bk.WhyNot!, 403);
        return await acct.SaveBookSettingsAsync(bk.Book, b, bk.Currency);
    }
    [HttpGet("/api/admin/accounts/book-settings"), Authorize(Roles = nameof(UserRole.Admin))] public Task<AcctBookSettings> MpBookSettings() => acct.BookSettingsAsync(0);
    [HttpPut("/api/admin/accounts/book-settings"), Authorize(Roles = nameof(UserRole.Admin))] public Task<AcctBookSettings> MpSaveBookSettings(AcctBookSettings b) => acct.SaveBookSettingsAsync(0, b, "INR");
    [HttpPut("/api/admin/accounts/settings"), Authorize(Roles = nameof(UserRole.Admin))] public Task<AcctSettings> SaveSettings(AcctSettings s) => acct.SaveSettingsAsync(s);

    private async Task<AcctSummary> SummaryFor(bool admin, string? currency)
    {
        var b = await BookAsync(admin);
        if (!b.Allowed) return new AcctSummary(b.Currency, [b.Currency], 0, 0, 0, 0, 0, 0, 0, 0, null, false, b.WhyNot, b.Name);
        await acct.SyncAsync(b.Book);
        var sum = await acct.SummaryAsync(b.Book, string.IsNullOrWhiteSpace(currency) ? b.Currency : currency.ToUpperInvariant(), true, null, b.Name);
        var bs = await acct.BookSettingsAsync(b.Book);
        return sum with { Exports = await ExportsAsync(admin), FyStartMonth = AccountingService.FyMonth(bs, b.Currency), LockedUntil = bs.LockedUntil };
    }

    private async Task<object> ReportFor(bool admin, string kind, string? currency, DateTime? from, DateTime? to, string? account, int? partyId, string? partyName, string? type, string? q)
    {
        var (book, cur) = await OpenAsync(admin, currency);
        switch (kind)
        {
            case "trial": return await acct.TrialAsync(book, cur, from, End(to));
            case "pl":
                {
                    var tb = await acct.TrialAsync(book, cur, from, End(to));
                    var inc = tb.Where(r => r.Type == AcctType.Income).ToList(); var exp = tb.Where(r => r.Type == AcctType.Expense).ToList();
                    return new { income = inc, expenses = exp, totalIncome = inc.Sum(r => r.Balance), totalExpenses = exp.Sum(r => r.Balance), profit = inc.Sum(r => r.Balance) - exp.Sum(r => r.Balance) };
                }
            case "bs":
                {
                    var tb = await acct.TrialAsync(book, cur, null, End(to));
                    var profit = tb.Where(r => r.Type == AcctType.Income).Sum(r => r.Balance) - tb.Where(r => r.Type == AcctType.Expense).Sum(r => r.Balance);
                    var assets = tb.Where(r => r.Type == AcctType.Asset).ToList(); var liab = tb.Where(r => r.Type == AcctType.Liability).ToList(); var eq = tb.Where(r => r.Type == AcctType.Equity).ToList();
                    return new { assets, liabilities = liab, equity = eq, profit, totalAssets = assets.Sum(r => r.Balance), totalLiabilities = liab.Sum(r => r.Balance), totalEquity = eq.Sum(r => r.Balance) + profit };
                }
            case "daybook": return await acct.DayBookAsync(book, cur, from, End(to), type, q);
            case "ledger":
                {
                    if (string.IsNullOrWhiteSpace(account)) throw new AppException("Choose an account.");
                    var (opening, rows) = await acct.LedgerAsync(book, cur, account, partyId, partyName, from, End(to));
                    return new { opening, rows, closing = rows.Count > 0 ? rows[^1].Balance : opening };
                }
            case "receivables": return await acct.AgeingAsync(book, cur, true, to ?? DateTime.UtcNow);
            case "payables": return await acct.AgeingAsync(book, cur, false, to ?? DateTime.UtcNow);
            case "tax":
                {
                    var s = await acct.SettingsAsync();
                    return new { rows = await acct.TaxAsync(book, cur, from, End(to)), tcs = cur == "INR" ? await acct.TcsAsync(book, from, End(to), s.TcsPercent) : [], tcsPercent = s.TcsPercent };
                }
            case "parties":
                {
                    var lines = await db.Set<AcctLine>().AsNoTracking().Where(l => l.Entry.BookId == book && l.Entry.Currency == cur && l.PartyName != null).Select(l => new { l.PartyId, l.PartyName }).Distinct().ToListAsync();
                    return lines.OrderBy(x => x.PartyName).ToList();
                }
            default: throw new AppException("Unknown report.");
        }
    }

    private async Task<IActionResult> ExportFor(bool admin, string format, string? currency, DateTime? from, DateTime? to)
    {
        var (book, cur) = await OpenAsync(admin, currency);
        if (!(await ExportsAsync(admin)).Contains(format)) throw new AppException("This export is not enabled for your agency. Ask Marketplace4Travel.", 403);
        var (name, type, body) = await acct.ExportAsync(book, format, cur, from, End(to));
        return File(body, type, name);
    }
}
