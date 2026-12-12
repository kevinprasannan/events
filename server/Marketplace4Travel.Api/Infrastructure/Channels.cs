using System.Globalization;
using System.Security.Claims;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.EntityFrameworkCore;
using Microsoft.IdentityModel.JsonWebTokens;
using Microsoft.IdentityModel.Tokens;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>Admin rules for agents' own portals and partner APIs.</summary>
public record ChannelSettingsDto(
    Dictionary<PlanTier, bool> PortalPlans, Dictionary<PlanTier, bool> ApiPlans,
    bool PortalAddonEnabled, decimal PortalAddonPrepaid, decimal PortalAddonPayLater,
    bool ApiAddonEnabled, decimal ApiAddonPrepaid, decimal ApiAddonPayLater,
    int MaxApiPartners, bool AllowSubdomains, bool AllowCustomDomains, string BaseDomain, bool B2COnlinePaymentsAllowed,
    /// <summary>Agencies' websites can be installed as an app (name, icon and colours of the agency).</summary>
    bool AllowInstallableApp = true);

/// <summary>
/// Who is ordering, and with which markup. <paramref name="OwnKey"/> = the agency's own API key (Distribution API v1, owner 26 Nov 2026):
/// its own listings with "API distribution" on, at its own net price, booked as its own API orders (no partner, no credit).
/// </summary>
/// <summary><paramref name="Only"/> / <paramref name="MiniSiteId"/>: a mini-site (2 Dec 2026) shows only the owner's listings it picked; its Portal is a stand-in (never saved).</summary>
public record ChannelContext(int OwnerId, ChannelKind Channel, Portal? Portal, PortalCustomer? Customer, ApiPartner? Partner, bool OwnKey = false, IReadOnlySet<int>? Only = null, int? MiniSiteId = null)
{
    public (MarkupType Type, decimal Value) Markup => Channel switch
    {
        ChannelKind.Api when Partner == null => (MarkupType.Percent, 0m),
        ChannelKind.Api => (Partner.MarkupType, Partner.MarkupValue),
        ChannelKind.PortalB2B when Customer?.MarkupType != null && Customer.MarkupValue != null => (Customer.MarkupType.Value, Customer.MarkupValue.Value),
        ChannelKind.PortalB2B => (Portal!.B2BMarkupType, Portal.B2BMarkup),
        _ => (Portal!.B2CMarkupType, Portal.B2CMarkup),
    };
}

public record CatalogEntry(Inventory Inv, Connection? Conn, decimal Cost);

public class ChannelService(AppDbContext db, MarketService market, NotificationService notify, ServiceBilling billing, PortalBalances balances,
    Microsoft.Extensions.Options.IOptions<JwtOptions> jwt, MailService mail, ListingExpiryService expiry)
{
    public static readonly string[] ReservedSlugs = ["app", "admin", "api", "p", "www", "print", "login", "uploads", "static", "assets", "marketplace4travel"];

    // ---------------- Settings & entitlement ----------------

    /// <summary>
    /// Owner, 24 Nov 2026: "online / offline / request only is the seller's choice on the marketplace, no restriction; beyond the
    /// marketplace (API or white-label website) access needs Premium Plus" (chose Premium Plus and up). Below this plan there is no own
    /// website or partner API, by plan setting or add-on; add-ons already paid keep running to their end date but can't be bought again.
    /// </summary>
    public const PlanTier ChannelFloor = PlanTier.PremiumPlus;
    public static bool ChannelsAllowed(PlanTier plan) => plan >= ChannelFloor;

    public async Task<ChannelSettingsDto> GetSettingsAsync()
    {
        var all = await db.SiteSettings.AsNoTracking().Where(s => s.Key.StartsWith("channels.")).ToDictionaryAsync(s => s.Key, s => s.Value);
        string S(string k, string d) => all.TryGetValue("channels." + k, out var v) ? v : d;
        bool B(string k, bool d) => S(k, d ? "true" : "false") == "true";
        decimal M(string k, decimal d) => decimal.TryParse(S(k, d.ToString(CultureInfo.InvariantCulture)), NumberStyles.Number, CultureInfo.InvariantCulture, out var v) ? v : d;
        var tiers = Enum.GetValues<PlanTier>();
        return new ChannelSettingsDto(
            tiers.ToDictionary(t => t, t => ChannelsAllowed(t) && B($"portal.{t}", t >= PlanTier.PremiumPlus)),
            tiers.ToDictionary(t => t, t => ChannelsAllowed(t) && B($"api.{t}", t == PlanTier.PremiumPlusApi)),
            B("portalAddon", true), M("portalAddonPrepaid", 999), M("portalAddonPayLater", 1299),
            B("apiAddon", true), M("apiAddonPrepaid", 1499), M("apiAddonPayLater", 1999),
            int.TryParse(S("maxApiPartners", "10"), out var mp) ? mp : 10,
            B("subdomains", false), B("customDomains", false), S("baseDomain", "marketplace4travel.com"), B("b2cOnline", true), B("app", true));
    }

    public async Task SaveSettingsAsync(ChannelSettingsDto s)
    {
        if (new[] { s.PortalAddonPrepaid, s.PortalAddonPayLater, s.ApiAddonPrepaid, s.ApiAddonPayLater }.Any(x => x < 0)) throw new AppException("Prices can't be negative.");
        if (s.MaxApiPartners is < 0 or > 1000) throw new AppException("Partner limit must be between 0 and 1,000.");
        if (string.IsNullOrWhiteSpace(s.BaseDomain) || !Regex.IsMatch(s.BaseDomain.Trim(), @"^[a-z0-9.-]+\.[a-z]{2,}$", RegexOptions.IgnoreCase)) throw new AppException("Enter the main domain, e.g. marketplace4travel.com.");
        string Bo(bool v) => v ? "true" : "false";
        string D(decimal v) => v.ToString(CultureInfo.InvariantCulture);
        var values = new Dictionary<string, string>
        {
            ["channels.portalAddon"] = Bo(s.PortalAddonEnabled), ["channels.portalAddonPrepaid"] = D(s.PortalAddonPrepaid), ["channels.portalAddonPayLater"] = D(s.PortalAddonPayLater),
            ["channels.apiAddon"] = Bo(s.ApiAddonEnabled), ["channels.apiAddonPrepaid"] = D(s.ApiAddonPrepaid), ["channels.apiAddonPayLater"] = D(s.ApiAddonPayLater),
            ["channels.maxApiPartners"] = s.MaxApiPartners.ToString(CultureInfo.InvariantCulture),
            ["channels.subdomains"] = Bo(s.AllowSubdomains), ["channels.customDomains"] = Bo(s.AllowCustomDomains), ["channels.app"] = Bo(s.AllowInstallableApp),
            ["channels.baseDomain"] = s.BaseDomain.Trim().ToLowerInvariant(), ["channels.b2cOnline"] = Bo(s.B2COnlinePaymentsAllowed),
        };
        foreach (var (t, on) in s.PortalPlans) values[$"channels.portal.{t}"] = Bo(on && ChannelsAllowed(t));
        foreach (var (t, on) in s.ApiPlans) values[$"channels.api.{t}"] = Bo(on && ChannelsAllowed(t));
        var existing = await db.SiteSettings.Where(x => values.Keys.Contains(x.Key)).ToDictionaryAsync(x => x.Key);
        foreach (var (k, v) in values)
            if (existing.TryGetValue(k, out var row)) row.Value = v;
            else db.SiteSettings.Add(new SiteSetting { Key = k, Value = v });
        await db.SaveChangesAsync();
    }

    public record Entitlement(bool Portal, bool PortalByPlan, DateTime? PortalAddonUntil, bool Api, bool ApiByPlan, DateTime? ApiAddonUntil, bool AddonAllowed = true, string MinPlan = "Premium Plus");

    public async Task<Entitlement> EntitlementAsync(int userId)
    {
        var s = await GetSettingsAsync();
        var plan = await db.Users.Where(u => u.Id == userId).Select(u => u.Plan).FirstAsync();
        var acc = await db.SellerAccounts.AsNoTracking().FirstOrDefaultAsync(a => a.UserId == userId);
        var now = DateTime.UtcNow;
        var pPlan = s.PortalPlans.GetValueOrDefault(plan); var aPlan = s.ApiPlans.GetValueOrDefault(plan);
        return new Entitlement(pPlan || acc?.PortalAddonUntil > now, pPlan, acc?.PortalAddonUntil, aPlan || acc?.ApiAddonUntil > now, aPlan, acc?.ApiAddonUntil, ChannelsAllowed(plan));
    }

    /// <summary>Buys 30 days of the portal or partner-API add-on, from the wallet or the pay-later bill.</summary>
    public async Task<DateTime> BuyAddonAsync(int userId, string kind, BillingMethod payWith)
    {
        var s = await GetSettingsAsync();
        var portal = kind == "portal";
        if (!portal && kind != "api") throw new AppException("Unknown add-on.");
        if (portal ? !s.PortalAddonEnabled : !s.ApiAddonEnabled) throw new AppException("This add-on is not offered.");
        var plan = await db.Users.Where(u => u.Id == userId).Select(u => u.Plan).FirstAsync();
        if (!ChannelsAllowed(plan)) throw new AppException($"{(portal ? "Your own website" : "The partner API")} needs the Premium Plus plan or above. Upgrade on Plans.");
        var acc = await billing.AccountAsync(userId);
        await billing.ChargeAsync(acc, payWith, portal ? s.PortalAddonPrepaid : s.ApiAddonPrepaid, portal ? s.PortalAddonPayLater : s.ApiAddonPayLater,
            UsageKind.Addon, null, portal ? "Own portal add-on · 30 days" : "Partner API add-on · 30 days");
        var now = DateTime.UtcNow;
        var from = portal ? (acc.PortalAddonUntil > now ? acc.PortalAddonUntil.Value : now) : (acc.ApiAddonUntil > now ? acc.ApiAddonUntil.Value : now);
        if (portal) acc.PortalAddonUntil = from.AddDays(30); else acc.ApiAddonUntil = from.AddDays(30);
        Subscriptions.RecordAddon(db, userId, portal ? SubscriptionKind.Portal : SubscriptionKind.Api, from, from.AddDays(30),
            payWith == BillingMethod.PayLater ? (portal ? s.PortalAddonPayLater : s.ApiAddonPayLater) : (portal ? s.PortalAddonPrepaid : s.ApiAddonPrepaid), payWith.ToString());
        await db.SaveChangesAsync();
        return portal ? acc.PortalAddonUntil!.Value : acc.ApiAddonUntil!.Value;
    }

    // ---------------- Catalog & prices ----------------

    public static decimal ApplyMarkup(decimal cost, MarkupType type, decimal value) =>
        Math.Round(Math.Max(0, cost + (type == MarkupType.Percent ? cost * value / 100m : value)), 2);

    /// <summary>
    /// What the owner can sell in their channels: their own listings and their handshake suppliers' listings,
    /// in both cases only where the seller ticked "Allow in partner portals &amp; API". Cost = the owner's own buying price.
    /// </summary>
    /// <param name="channel">When set, events the seller (or admin) doesn't sell on this channel are left out.</param>
    /// <param name="apiDistribution">The agency's own API key (v1): its own listings with "API distribution" on instead of "Allow in partner portals &amp; API".</param>
    public async Task<List<CatalogEntry>> CatalogAsync(int ownerId, bool includeOwn, bool includeSuppliers, ChannelKind? channel = null, bool apiDistribution = false, IReadOnlySet<int>? only = null)
    {
        var today = DateTime.UtcNow.Date;
        var list = new List<CatalogEntry>();
        bool Bookable(Inventory i) => i.Status == InventoryStatus.Active && (i.UseRateCalendar ? i.EndDate == null || i.EndDate >= today : (i.EndDate == null || i.EndDate >= today) && i.AvailableQuantity > 0);
        // A mini-site: exactly the owner's listings it picked (the owner chose them, so "Allow in partner portals" isn't needed), in its order.
        if (only != null)
        {
            var ids = only.ToList();
            var picked = await db.Inventories.AsNoTracking().Include(i => i.Rates)
                .Where(i => i.SellerId == ownerId && ids.Contains(i.Id) && i.SourceInventoryId == null && i.SupplierConnectionId == null && i.IssuedForId == null && i.Status == InventoryStatus.Active).ToListAsync();
            return picked.Where(Bookable).OrderBy(i => ids.IndexOf(i.Id)).Select(i => new CatalogEntry(i, null, i.NetPrice)).ToList();
        }
        if (includeOwn)
        {
            var own = await db.Inventories.AsNoTracking().Include(i => i.Rates)
                .Where(i => i.SellerId == ownerId && (apiDistribution ? i.ApiDistribution : i.AllowPartnerChannels) && i.SourceInventoryId == null
                            && i.SupplierConnectionId == null && i.IssuedForId == null && i.Status == InventoryStatus.Active).ToListAsync();
            list.AddRange(own.Where(Bookable).Select(i => new CatalogEntry(i, null, i.NetPrice)));
        }
        if (includeSuppliers)
        {
            var conns = await db.Connections.AsNoTracking().Where(c => c.BuyerId == ownerId && c.Status == ConnectionStatus.Accepted).ToDictionaryAsync(c => c.SellerId);
            if (conns.Count > 0)
            {
                var ids = conns.Keys.ToList();
                var items = await market.VisibleTo(ownerId, await market.MarketOf(ownerId)).AsNoTracking().Include(i => i.Seller)
                    .Where(i => ids.Contains(i.SellerId) && i.AllowPartnerChannels && i.SourceInventoryId == null).ToListAsync();
                foreach (var i in items.Where(Bookable))
                {
                    var c = conns[i.SellerId];
                    list.Add(new CatalogEntry(i, c, MarketService.UnitPrice(i, MarketService.TierFor(c, false), c, i.NetPrice)));
                }
            }
        }
        if (channel is { } ch && list.Any(e => e.Inv.Category == InventoryCategory.Event))
        {
            var settings = await Events.SettingsAsync(db);
            list = list.Where(e => e.Inv.Category != InventoryCategory.Event || Events.AllowedOn(Events.Parse(e.Inv.EventJson), ch, settings)).ToList();
        }
        return list.OrderBy(e => e.Inv.StartDate ?? DateTime.MaxValue).ThenBy(e => e.Inv.Title).ToList();
    }

    public static ChannelItemDto ToItem(CatalogEntry e, (MarkupType Type, decimal Value) markup, bool details)
    {
        var i = e.Inv;
        var attrs = Json.ParseObject(i.AttributesJson);
        if (attrs is System.Text.Json.Nodes.JsonObject o) foreach (var k in MarketService.PrivateAttributes) o.Remove(k);
        var instant = e.Conn == null || (i.BookingMode == BookingMode.Online);
        // Supplier content is sold under the owner's brand: drop any sentence that names the supplier.
        var description = e.Conn != null && i.Seller != null ? HideSupplier(i.Description, i.Seller.AgencyName) : i.Description;
        var terms = e.Conn != null && i.Seller != null ? HideSupplier(i.CancellationPolicy, i.Seller.AgencyName) : i.CancellationPolicy;
        return new ChannelItemDto(i.Id, i.Category, i.Title, details ? description : Trim(description, 200), i.Origin, i.Destination, i.StartDate, i.EndDate,
            i.AvailableQuantity, i.Unit, i.Currency, ApplyMarkup(e.Cost, markup.Type, markup.Value), i.IsPerNight, i.UseRateCalendar,
            attrs, Json.ParseList(i.ImagesJson), details ? i.Inclusions : null, details ? i.Exclusions : null, details ? terms : null, instant,
            RateCards.Parse(i.RateCardJson) is { } card && !i.UseRateCalendar
                ? RateCards.View(card, b => ApplyMarkup(e.Conn == null ? b : MarketService.UnitPrice(i, MarketService.TierFor(e.Conn, false), e.Conn, b), markup.Type, markup.Value))
                : null,
            details ? Packages.View(Packages.Parse(i.PackageJson), b => ApplyMarkup(e.Conn == null ? b : MarketService.UnitPrice(i, MarketService.TierFor(e.Conn, false), e.Conn, b), markup.Type, markup.Value), i.NetPrice) : null,
            details && Buses.Parse(i.BusJson) is { } bus ? Buses.View(bus, b => ApplyMarkup(e.Conn == null ? b : MarketService.UnitPrice(i, MarketService.TierFor(e.Conn, false), e.Conn, b), markup.Type, markup.Value), i.NetPrice) : null,
            details && Visas.Parse(i.VisaJson) is { } visa ? Visas.View(visa, b => ApplyMarkup(e.Conn == null ? b : MarketService.UnitPrice(i, MarketService.TierFor(e.Conn, false), e.Conn, b), markup.Type, markup.Value)) : null,
            details && Cruises.Parse(i.CruiseJson) is { } cruise ? Cruises.View(cruise, b => ApplyMarkup(e.Conn == null ? b : MarketService.UnitPrice(i, MarketService.TierFor(e.Conn, false), e.Conn, b), markup.Type, markup.Value)) : null,
            details && Events.Parse(i.EventJson) is { } ev ? Events.View(ev, b => ApplyMarkup(e.Conn == null ? b : MarketService.UnitPrice(i, MarketService.TierFor(e.Conn, false), e.Conn, b), markup.Type, markup.Value)) : null);
    }

    public static string? HideSupplier(string? text, string supplierName)
    {
        if (string.IsNullOrWhiteSpace(text) || string.IsNullOrWhiteSpace(supplierName) || !text.Contains(supplierName, StringComparison.OrdinalIgnoreCase)) return text;
        var kept = Regex.Split(text, @"(?<=[.!?\n])\s+").Where(s => !s.Contains(supplierName, StringComparison.OrdinalIgnoreCase));
        var result = string.Join(" ", kept).Trim();
        return result.Length == 0 ? null : result;
    }

    private static string? Trim(string? s, int n) => s == null || s.Length <= n ? s : s[..n].TrimEnd() + "…";

    public async Task<CatalogEntry> FindAsync(ChannelContext ctx, int inventoryId)
    {
        var own = ctx.Portal?.IncludeOwnInventory ?? true;
        var sup = !ctx.OwnKey && (ctx.Portal?.IncludeSupplierContent ?? true);
        return (await CatalogAsync(ctx.OwnerId, own, sup, ctx.Channel, ctx.OwnKey, ctx.Only)).FirstOrDefault(e => e.Inv.Id == inventoryId) ?? throw new AppException("This product is not available.", 404);
    }

    /// <summary>The products an API key may see and book (v1 own key: own "API distribution" listings; v2 partner: own + allowed supplier content).</summary>
    public Task<List<CatalogEntry>> ApiCatalogAsync(ChannelContext ctx) => CatalogAsync(ctx.OwnerId, true, !ctx.OwnKey, ChannelKind.Api, ctx.OwnKey);

    /// <summary>The orders made with one API key: a partner's, or the agency's own key's (API orders without a partner).</summary>
    public IQueryable<ChannelOrder> ApiOrders(ChannelContext ctx) => ctx.Partner != null
        ? Orders.Where(o => o.ApiPartnerId == ctx.Partner.Id)
        : Orders.Where(o => o.OwnerId == ctx.OwnerId && o.Channel == ChannelKind.Api && o.ApiPartnerId == null);

    /// <summary>Customer prices per open date for a calendar listing.</summary>
    public async Task<List<ChannelRateDto>> RatesAsync(ChannelContext ctx, int inventoryId)
    {
        var e = await FindAsync(ctx, inventoryId);
        var today = DateTime.UtcNow.Date;
        var rates = await db.InventoryRates.AsNoTracking().Where(r => r.InventoryId == inventoryId && r.Date >= today && !r.IsClosed && r.AvailableQuantity > 0)
            .OrderBy(r => r.Date).Take(120).ToListAsync();
        var m = ctx.Markup;
        return rates.Select(r =>
        {
            var cost = e.Conn == null ? r.NetPrice : MarketService.UnitPrice(e.Inv, MarketService.TierFor(e.Conn, false), e.Conn, r.NetPrice);
            return new ChannelRateDto(r.Date, ApplyMarkup(cost, m.Type, m.Value), r.AvailableQuantity);
        }).ToList();
    }

    public async Task<ChannelQuoteDto> QuoteAsync(ChannelContext ctx, ChannelQuoteRequest req)
    {
        if (req.Quantity < 1) throw new AppException("Quantity must be at least 1.");
        if (req.Nights is < 1) throw new AppException("Nights must be at least 1.");
        var e = await FindAsync(ctx, req.InventoryId);
        var qty = req.Quantity;
        // API keys (v1 and v2, 26 Nov 2026): a quote refuses whatever the booking would refuse (dates, MICE minimum group, choices).
        var strict = ctx.Channel == ChannelKind.Api;
        if (strict)
        {
            MarketService.CheckChosenDate(e.Inv, req.TravelDate ?? req.Rate?.Trip?.PickupAt.Date);
            await expiry.CheckAsync(e.Inv, req.TravelDate ?? req.Rate?.Trip?.PickupAt.Date);
            if (e.Inv.Category == InventoryCategory.Insurance && req.Rate?.Insurance == null)
                throw new AppException($"Insurance is priced per traveller: send rate.insurance with the trip length in days and the age of each traveller ({qty}).");
            if (e.Inv.Category == InventoryCategory.Rail && InsuranceRail.Options(e.Inv) is { Count: > 0 } && req.Rate?.Rail == null)
                throw new AppException($"This rail pass has options: send rate.rail with the option id and the travellers ({qty}).");
        }
        var q = await market.QuoteAsync(e.Inv, MarketService.TierFor(e.Conn, e.Conn == null), e.Conn, req.TravelDate ?? req.Rate?.Trip?.PickupAt.Date ?? e.Inv.StartDate, req.Nights, qty, req.Rate, booking: strict);
        var m = ctx.Markup;
        var unit = ApplyMarkup(q.UnitNet + q.UnitMarkup, m.Type, m.Value);
        return new ChannelQuoteDto(unit, unit * qty, q.Nights, e.Inv.Currency, q.ServiceDetails);
    }

    // ---------------- Orders ----------------

    /// <summary>Credit a sub-agent or API partner is using with the owner: unpaid credit orders that are still live.</summary>
    public async Task<decimal> CreditUsedAsync(int? customerId, int? partnerId)
    {
        var rows = await db.ChannelOrders.AsNoTracking().Include(o => o.Booking)
            .Where(o => o.Payment == OrderPayment.Credit && !o.Paid && o.CancelledAt == null &&
                        (customerId != null ? o.PortalCustomerId == customerId : o.ApiPartnerId == partnerId))
            .Select(o => new { o.TotalAmount, Status = o.Booking == null ? (BookingStatus?)null : o.Booking.Status }).ToListAsync();
        return rows.Where(r => r.Status is not (BookingStatus.Cancelled or BookingStatus.Rejected)).Sum(r => r.TotalAmount);
    }

    public async Task<ChannelOrder> PlaceOrderAsync(ChannelContext ctx, ChannelOrderRequest req, bool onlinePaymentAvailable)
    {
        if (req.Quantity < 1) throw new AppException("Quantity must be at least 1.");
        if (string.IsNullOrWhiteSpace(req.CustomerName)) throw new AppException("Enter the lead traveller's name.");
        if (ctx.Channel == ChannelKind.PortalB2C && (string.IsNullOrWhiteSpace(req.CustomerEmail) || string.IsNullOrWhiteSpace(req.CustomerPhone)))
            throw new AppException("Enter your email and mobile number so the agency can reach you.");
        var e = await FindAsync(ctx, req.InventoryId);
        var quote = await QuoteAsync(ctx, new ChannelQuoteRequest(req.InventoryId, req.Quantity, req.TravelDate, req.Nights, req.Rate));
        var qty = req.Quantity;

        var payment = ctx.Channel switch
        {
            // The agency's own API key: its own sale, collected by the agency outside MP4.
            ChannelKind.Api when ctx.OwnKey => OrderPayment.Offline,
            ChannelKind.PortalB2C => onlinePaymentAvailable ? OrderPayment.Online : OrderPayment.Offline,
            ChannelKind.PortalB2B => ctx.Customer!.BalanceMode == BalanceMode.Prepaid ? OrderPayment.Prepaid : ctx.Customer.CreditLimit > 0 ? OrderPayment.Credit : OrderPayment.Offline,
            _ => ctx.Partner!.CreditLimit > 0 ? OrderPayment.Credit : OrderPayment.Offline,
        };
        if (payment == OrderPayment.Credit)
        {
            var limit = ctx.Customer?.CreditLimit ?? ctx.Partner!.CreditLimit;
            var used = await CreditUsedAsync(ctx.Customer?.Id, ctx.Partner?.Id);
            if (used + quote.Total > limit)
                throw new AppException($"This order ({e.Inv.Currency} {quote.Total:N2}) is more than your available credit ({limit - used:N2}). Please contact the agency.");
        }
        // Prepaid sub-agent: the amount comes off the balance now (back automatically if the order is cancelled).
        if (payment == OrderPayment.Prepaid) balances.Charge(ctx.Customer!, quote.Total, e.Inv.Currency);

        // The owner's own booking behind the order: in-house for their stock, or bought from the supplier on handshake credit.
        Booking booking;
        try
        {
            booking = await market.CreateBookingAsync(ctx.OwnerId, new CreateBookingRequest(e.Inv.Id, qty, req.TravelDate, req.Travellers,
                req.CustomerName.Trim(), req.CustomerPhone?.Trim(), Clean(req.Notes), req.Nights, PayDirect: false, Rate: req.Rate));
        }
        catch (AppException ex) when (e.Conn != null)
        {
            await notify.NotifyAsync(ctx.OwnerId, "channel.failed", "Portal order could not be placed",
                $"A {Label(ctx.Channel)} order for {e.Inv.Title} failed at your supplier: {ex.Message}", "/app/my-portal?tab=orders");
            throw new AppException("This product is temporarily unavailable. Please try again later or contact the agency.");
        }

        var order = new ChannelOrder
        {
            Reference = $"{(ctx.Channel == ChannelKind.Api ? "API" : "WEB")}{DateTime.UtcNow:yyMMdd}{Crypto.RandomCode(5)}",
            Channel = ctx.Channel, OwnerId = ctx.OwnerId, PortalId = ctx.MiniSiteId != null ? null : ctx.Portal?.Id, MiniSiteId = ctx.MiniSiteId, PortalCustomerId = ctx.Customer?.Id, ApiPartnerId = ctx.Partner?.Id,
            InventoryId = e.Inv.Id, BookingId = booking.Id, Quantity = qty, TravelDate = booking.TravelDate, Nights = booking.Nights,
            TravellersJson = Json.Serialize(req.Travellers ?? []), CustomerName = req.CustomerName.Trim(),
            CustomerEmail = req.CustomerEmail?.Trim(), CustomerPhone = req.CustomerPhone?.Trim(), Notes = Clean(req.Notes),
            ExternalReference = Clean(req.ExternalReference), Currency = e.Inv.Currency, UnitPrice = quote.UnitPrice, TotalAmount = quote.Total,
            CostAmount = booking.TotalAmount, Payment = payment,
            Paid = payment == OrderPayment.Prepaid, PaidAt = payment == OrderPayment.Prepaid ? DateTime.UtcNow : null,
        };
        db.ChannelOrders.Add(order);
        await db.SaveChangesAsync();
        if (payment == OrderPayment.Prepaid) { balances.RecordCharge(ctx.Customer!, order, e.Inv.Title); await db.SaveChangesAsync(); }

        var who = ctx.Channel switch
        {
            ChannelKind.Api when ctx.OwnKey => "your own API key",
            ChannelKind.Api => $"API partner {ctx.Partner!.Name}",
            ChannelKind.PortalB2B => $"sub-agent {ctx.Customer!.Name}{(ctx.Customer.Company != null ? $" ({ctx.Customer.Company})" : "")}",
            _ => $"traveller {order.CustomerName}",
        };
        await notify.NotifyAsync(ctx.OwnerId, "channel.order", $"New {Label(ctx.Channel)} order",
            $"{order.Reference}: {who} booked {qty} × {e.Inv.Title} for {order.Currency} {order.TotalAmount:N0} " +
            $"(your cost {order.Currency} {order.CostAmount:N0}). {(booking.Status == BookingStatus.Confirmed ? "Confirmed." : e.Conn != null ? "Waiting for your supplier to confirm." : "Please confirm it.")}",
            ctx.MiniSiteId is { } msid ? $"/app/mini-sites?orders={msid}" : "/app/my-portal?tab=orders", sms: booking.Status != BookingStatus.Confirmed);
        // The traveller / sub-agent gets the order by email, from the agency's own email when set up (24 Nov 2026). API partners don't.
        if (ctx.Channel != ChannelKind.Api)
        {
            var brand = ctx.Portal?.BrandName is { Length: > 0 } bn ? bn : await db.Users.AsNoTracking().Where(u => u.Id == ctx.OwnerId).Select(u => u.AgencyName).FirstAsync();
            var to = order.CustomerEmail ?? ctx.Customer?.Email;
            if (!string.IsNullOrWhiteSpace(to))
                mail.ForAgency(ctx.OwnerId, to, $"Booking {order.Reference} {(booking.Status == BookingStatus.Confirmed ? "confirmed" : "received")} | {brand}",
                    $"Hello {order.CustomerName},\n\nThank you for booking with {brand}.\n\nReference: {order.Reference}\n{qty} × {e.Inv.Title}" +
                    (order.TravelDate is { } td ? $"\nTravel date: {td:dd MMM yyyy}" : "") + $"\nTotal: {order.Currency} {order.TotalAmount:N2}\n\n" +
                    (booking.Status == BookingStatus.Confirmed ? "Your booking is confirmed." : "We have received your booking and will confirm it shortly.") +
                    $"\n\n{brand}");
        }
        return order;
    }

    public static string Label(ChannelKind k) => k switch { ChannelKind.Api => "API", ChannelKind.PortalB2B => "portal (agent)", _ => "portal (traveller)" };
    private static string? Clean(string? s) => string.IsNullOrWhiteSpace(s) ? null : s.Trim();

    public static string StatusOf(ChannelOrder o)
    {
        if (o.CancelledAt != null) return "Cancelled";
        if (o.Booking == null) return "Failed";
        return o.Booking.Status switch
        {
            BookingStatus.Confirmed when o.CancelRequested || o.Booking.CancellationRequested => "CancellationRequested",
            var s => s.ToString(),
        };
    }

    public static ChannelOrderDto ToDto(ChannelOrder o, bool forOwner)
    {
        var b = o.Booking;
        var travellers = JsonSerializer.Deserialize<List<TravellerDto>>(o.TravellersJson, new JsonSerializerOptions(JsonSerializerDefaults.Web)) ?? [];
        var confirmed = b?.Status == BookingStatus.Confirmed;
        return new ChannelOrderDto(o.Id, o.Reference, o.Channel, StatusOf(o), o.ExternalReference, o.InventoryId, o.Inventory.Title, o.Inventory.Category,
            o.Inventory.Origin, o.Inventory.Destination, o.TravelDate, o.Nights, o.Quantity, travellers, o.CustomerName, o.CustomerEmail, o.CustomerPhone,
            o.Currency, o.UnitPrice, o.TotalAmount, o.Payment, o.Paid, confirmed ? b!.SupplierReference : null, confirmed ? b!.TicketDetails : null,
            confirmed ? b!.AttachmentUrl : null, o.CancelRequested, o.CreatedAt,
            forOwner ? o.CostAmount : null, forOwner ? b?.Reference : null,
            forOwner ? o.Channel switch
            {
                ChannelKind.Api => o.ApiPartner?.Name ?? (o.ApiPartnerId == null ? "Your API key" : null),
                ChannelKind.PortalB2B => o.PortalCustomer == null ? null : $"{o.PortalCustomer.Name}{(o.PortalCustomer.Company != null ? $" · {o.PortalCustomer.Company}" : "")}",
                _ => "Traveller",
            } : null,
            forOwner && b != null && b.SellerId != o.OwnerId, b?.ServiceDetails);
    }

    public IQueryable<ChannelOrder> Orders => db.ChannelOrders.Include(o => o.Inventory).Include(o => o.Booking).Include(o => o.PortalCustomer).Include(o => o.ApiPartner);

    /// <summary>
    /// Customer cancels: a pending order is cancelled at once (and the owner's booking withdrawn);
    /// a confirmed one becomes a cancellation request for the owner.
    /// </summary>
    public async Task CustomerCancelAsync(ChannelOrder o, string? reason)
    {
        var status = StatusOf(o);
        if (status is "Cancelled" or "Rejected" or "Failed") throw new AppException("This order is already closed.");
        if (status == "Pending")
        {
            await CancelBookingAsBuyerAsync(o, reason ?? "Customer cancelled");
            o.CancelledAt = DateTime.UtcNow; o.CancelReason = Clean(reason);
            await notify.NotifyAsync(o.OwnerId, "channel.cancelled", "Portal order cancelled", $"{o.Reference} ({o.Inventory.Title}) was cancelled by the customer before confirmation.", "/app/my-portal?tab=orders", email: false);
        }
        else
        {
            if (o.CancelRequested) throw new AppException("Cancellation already requested.");
            o.CancelRequested = true; o.CancelReason = Clean(reason);
            await notify.NotifyAsync(o.OwnerId, "channel.cancel-request", "Cancellation requested",
                $"{o.Reference} ({o.Inventory.Title}): the customer asked to cancel.{(o.CancelReason != null ? $" Reason: {o.CancelReason}" : "")}", "/app/my-portal?tab=orders", sms: true);
        }
        await db.SaveChangesAsync();
    }

    /// <summary>Owner cancels an order: their own stock is released; a supplier booking is withdrawn (pending) or a cancellation is requested (confirmed).</summary>
    public async Task<string> OwnerCancelAsync(ChannelOrder o, string? reason)
    {
        if (o.CancelledAt != null) throw new AppException("This order is already cancelled.");
        var b = o.Booking;
        var msg = "Order cancelled.";
        if (b != null && b.Status is not (BookingStatus.Cancelled or BookingStatus.Rejected))
        {
            if (b.Status == BookingStatus.Confirmed && b.SellerId != o.OwnerId)
            {
                if (!b.CancellationRequested)
                {
                    b.CancellationRequested = true; b.CancelReason = Clean(reason);
                    var seller = await db.Users.AsNoTracking().FirstAsync(u => u.Id == b.BuyerId);
                    await notify.NotifyAsync(b.SellerId, "booking.cancel-request", "Cancellation requested",
                        $"{seller.AgencyName} asked to cancel {b.Reference} ({o.Inventory.Title}).{(b.CancelReason != null ? $" Reason: {b.CancelReason}" : "")}", "/app/sales", sms: true);
                }
                o.CancelRequested = true; o.CancelReason = Clean(reason);
                await db.SaveChangesAsync();
                return "Cancellation requested from your supplier. The order closes when they approve.";
            }
            await CancelBookingAsBuyerAsync(o, reason ?? "Cancelled by the agency");
        }
        o.CancelledAt = DateTime.UtcNow; o.CancelReason = Clean(reason) ?? o.CancelReason; o.CancelRequested = false;
        await db.SaveChangesAsync();
        return msg;
    }

    private async Task CancelBookingAsBuyerAsync(ChannelOrder o, string reason)
    {
        var b = await db.Bookings.Include(x => x.Inventory).FirstAsync(x => x.Id == o.BookingId);
        if (b.Status is BookingStatus.Cancelled or BookingStatus.Rejected) return;
        b.Status = BookingStatus.Cancelled; b.CancelledAt = DateTime.UtcNow; b.CancelReason = reason; b.CancellationRequested = false;
        await market.ReleaseAsync(b, $"Booking {b.Reference} cancelled ({o.Reference})");
        await market.PropagateCancelUpAsync(b, reason);
        if (b.SellerId != o.OwnerId)
        {
            var owner = await db.Users.AsNoTracking().FirstAsync(u => u.Id == o.OwnerId);
            await notify.NotifyAsync(b.SellerId, "booking.cancelled", "Booking request withdrawn",
                $"{owner.AgencyName} withdrew booking request {b.Reference} for {b.Inventory.Title}.", "/app/cancellations");
        }
    }

    // ---------------- Portal customer sign-in (separate token audience) ----------------

    public string PortalAudience => jwt.Value.Audience + "-portal";

    public string CreateCustomerToken(PortalCustomer c)
    {
        var claims = new List<Claim> { new("pcid", c.Id.ToString()), new("portal", c.PortalId.ToString()), new(ClaimTypes.Name, c.Name) };
        var descriptor = new SecurityTokenDescriptor
        {
            Issuer = jwt.Value.Issuer, Audience = PortalAudience, Subject = new ClaimsIdentity(claims),
            Expires = DateTime.UtcNow.AddDays(7),
            SigningCredentials = new SigningCredentials(new SymmetricSecurityKey(Encoding.UTF8.GetBytes(jwt.Value.Key)), SecurityAlgorithms.HmacSha256),
        };
        return new JsonWebTokenHandler().CreateToken(descriptor);
    }

    // ---------------- Partner API keys ----------------

    public static string NewPartnerKey() => "m4tp_" + Crypto.RandomCode(32).ToLowerInvariant();

    public async Task<ApiPartner> AuthenticatePartnerAsync(string? key)
    {
        if (string.IsNullOrWhiteSpace(key)) throw new AppException("Missing X-Api-Key header.", 401);
        var hash = Crypto.Sha256(key.Trim());
        var p = await db.ApiPartners.Include(x => x.Owner).FirstOrDefaultAsync(x => x.KeyHash == hash);
        if (p == null || !p.IsActive || p.Owner.Status != AccountStatus.Active) throw new AppException("Invalid API key.", 401);
        if (!(await EntitlementAsync(p.OwnerId)).Api) throw new AppException("This seller's partner API is not active. Ask them to renew it.", 403);
        if (p.LastUsedAt == null || p.LastUsedAt < DateTime.UtcNow.AddMinutes(-5)) { p.LastUsedAt = DateTime.UtcNow; await db.SaveChangesAsync(); }
        return p;
    }
}
