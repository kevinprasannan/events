using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>
/// Admin → Agents & plans → Agency usage (owner, 29 Nov 2026: "which agency the plan, if he is using own WhatsApp or own mail or how many
/// suppliers, all angles agency-wise or whole wide just a count; if I select WhatsApp, who is using, all dimensions").
/// Read only: every dimension is worked out from what the features already store (grouped queries, no new tables). The counts follow the
/// plan / market / status / search filters; picking a feature lists the agencies using it (or, with "not", the ones that don't).
/// </summary>
public record UsageFeature(string Key, string Label, string Group, string Kind, int Agencies, double Total, string? Hint = null);
public record UsageRow(int Id, string Name, string Email, string City, string Market, string Plan, string Status, DateTime CreatedAt, Dictionary<string, double> V);
public record UsageCount(string Key, int Count);
public record AgencyUsageReport(int Agencies, List<UsageCount> Plans, List<UsageCount> Markets, List<UsageFeature> Features, List<UsageRow> Rows, int RowsTotal, int Days);

public class AgencyUsageService(AppDbContext db, RoeService roe)
{
    // Key, label, group, kind ("yes" = on / off, "count" = a number), hint
    public static readonly (string Key, string Label, string Group, string Kind, string? Hint)[] Defs =
    [
        ("wa", "WhatsApp alerts on", "Own setup", "yes", "Any way: MP4's number or own account"),
        ("wa_own", "Own WhatsApp account", "Own setup", "yes", "Own NEXA address + key"),
        ("wa_mp4", "WhatsApp on MP4's number", "Own setup", "yes", null),
        ("mail_own", "Own email (SMTP)", "Own setup", "yes", "Emails to their customers go from their own mailbox"),
        ("mail_in", "Email enquiries into CRM", "Own setup", "yes", null),
        ("gateway", "Own payment gateway", "Own setup", "count", "Razorpay / Paytm connected"),
        ("supplier_api", "Supplier API connections", "Own setup", "count", "Active connections (JCP, Airssist, Airportzo, Sports Events 365…)"),
        ("website", "Own website", "Own setup", "yes", "Agency website at /p/{slug}"),
        ("domain", "Own domain / subdomain", "Own setup", "yes", null),
        ("own_api", "Own API key", "Own setup", "yes", "Distribution API v1"),
        ("partner_keys", "Partner API keys", "Own setup", "count", null),
        ("callbacks", "API callbacks", "Own setup", "count", null),
        ("staff", "Staff logins", "Own setup", "count", "Active staff logins"),
        ("staff_sla", "Staff SLA on", "Own setup", "yes", null),
        ("suppliers", "Handshake suppliers", "Network", "count", "Suppliers they buy from on a handshake (accepted)"),
        ("buyers", "Handshake buyers", "Network", "count", "Agents connected to them as seller (accepted)"),
        ("my_agents", "My agents (own agents)", "Network", "count", "Buyers marked as the seller's own agents"),
        ("joined", "Joined by their join link", "Network", "count", null),
        ("listings", "Active listings", "Selling", "count", "Own listings on sale (not resale copies, supplier-API or one-off)"),
        ("show_home", "Fares on MP4 home page", "Selling", "yes", null),
        ("offers", "Offers & vouchers", "Selling", "count", null),
        ("gift_cards", "Coupons & vouchers sold", "Selling", "count", "Food coupons, service vouchers and gift cards issued (not cancelled)"),
        ("announcements", "Deal announcements", "Selling", "count", null),
        ("brochures", "Brochures", "Selling", "count", null),
        ("mini_sites", "Mini-sites", "Own setup", "count", "Mini-sites (event / product websites) not released"),
        ("site_chat", "Chat on their website", "Own setup", "yes", "Website chat add-on switched on"),
        ("bought", "Bookings bought", "Activity", "count", "Confirmed in the period"),
        ("sold", "Bookings sold", "Activity", "count", "Confirmed in the period"),
        ("crm", "CRM leads", "Activity", "count", "New leads in the period (spam left out)"),
        ("ai", "AI requests", "Activity", "count", "Successful AI answers in the period"),
        ("planner", "Trip planner trips", "Activity", "count", "Made in the period"),
        ("paid_plan", "On a paid plan", "Subscriptions & add-ons", "yes", "Any plan above Basic"),
        ("plan_ending", "Plan ends in 30 days", "Subscriptions & add-ons", "yes", null),
        ("auto_renew", "Plan auto-renew on", "Subscriptions & add-ons", "yes", "Razorpay card / UPI mandate active"),
        ("portal_addon", "Website add-on bought", "Subscriptions & add-ons", "yes", "Paid add-on running"),
        ("api_addon", "API add-on bought", "Subscriptions & add-ons", "yes", "Paid add-on running"),
        ("wa_customers", "WhatsApp to customers", "Subscriptions & add-ons", "yes", "Ticket copy / travel reminder to their customers"),
        ("price_sub", "Price service subscription", "Subscriptions & add-ons", "yes", "Monthly subscription running"),
        ("wallet", "Money in Wallet & Services", "Subscriptions & add-ons", "count", "Agencies with a balance; total in INR"),
        ("trip_tracker", "Trip & payment tracker on", "Subscriptions & add-ons", "yes", "Switched on by the agency"),
        ("ads_on", "Ads allowed on their tickets", "Advertising", "yes", "Not switched off by the agency"),
        ("ads_off", "Ads switched off", "Advertising", "yes", null),
        ("ad_points", "Ad reward points earned", "Advertising", "count", "Points earned from tickets with an ad"),
    ];

    /// <summary>"Finance level" (owner, 29 Nov 2026: "need one check box enable finance level, show amount and order by"): amounts in INR
    /// for the period (wallet = now). Only computed when asked.</summary>
    public static readonly (string Key, string Label, string Group, string Kind, string? Hint)[] FinanceDefs =
    [
        ("fin_paid_mp4", "Paid to MP4", "Finance", "money", "Plans, wallet top-ups, service bills and platform-fee bills paid in the period"),
        ("fin_plan", "Plan & add-on payments", "Finance", "money", "Plan purchases paid in the period"),
        ("fin_spend", "Add-on & service spend", "Finance", "money", "Charged from Wallet & Services in the period (WhatsApp, AI, scanner, planner, CRM, announcements, price service…)"),
        ("fin_fees", "Platform fees billed", "Finance", "money", "Monthly platform-fee bills for months in the period"),
        ("fin_wallet", "Wallet balance now", "Finance", "money", null),
        ("fin_sold", "Sales value", "Finance", "money", "Confirmed sales in the period, in INR at today's ROE"),
        ("fin_bought", "Purchase value", "Finance", "money", "Confirmed purchases in the period, in INR at today's ROE"),
    ];

    public async Task<AgencyUsageReport> ReportAsync(string? plan, string? market, string? status, string? q, string? feature, bool not, int days, bool finance = false, string? sort = null)
    {
        days = Math.Clamp(days <= 0 ? 30 : days, 1, 365);
        var since = DateTime.UtcNow.AddDays(-days);
        var users = await db.Users.AsNoTracking()
            .Where(u => u.Role == UserRole.Agent && !u.Email.EndsWith("@platform.m4t"))
            .Select(u => new { u.Id, u.AgencyName, u.Email, u.City, u.MarketCode, u.Plan, u.Status, u.CreatedAt, u.ShowOnHome, HasKey = u.ApiKeyHash != null, u.PlanExpiresAt })
            .ToListAsync();

        var defs = finance ? [.. Defs, .. FinanceDefs] : Defs;
        var v = defs.ToDictionary(d => d.Key, _ => new Dictionary<int, double>());
        void Put(string key, IEnumerable<(int Id, double N)> rows) { foreach (var (id, n) in rows) if (n > 0) v[key][id] = n; }

        // Settings-based switches
        var settings = await db.SiteSettings.AsNoTracking()
            .Where(s => s.Key.StartsWith("wa.agency.") || s.Key.StartsWith("ads.optout.") || s.Key.StartsWith("triptrack.on.") || s.Key.StartsWith("mailin.on.") || s.Key.StartsWith("staffsla."))
            .Select(s => new { s.Key, s.Value }).ToListAsync();
        foreach (var s in settings)
        {
            var dot = s.Key.LastIndexOf('.');
            if (!int.TryParse(s.Key[(dot + 1)..], out var id)) continue;
            if (s.Key.StartsWith("wa.agency."))
            {
                var a = Json.Deserialize<WaAgency>(s.Value);
                if (a is { On: true }) { v["wa"][id] = 1; v[a.Mode == "Own" ? "wa_own" : "wa_mp4"][id] = 1; if (a.CustomerTicket || a.CustomerReminder) v["wa_customers"][id] = 1; }
            }
            else if (s.Key.StartsWith("triptrack.on.")) { if (s.Value == "true") v["trip_tracker"][id] = 1; }
            else if (s.Key.StartsWith("ads.optout.")) { if (s.Value == "true") v["ads_off"][id] = 1; }
            else if (s.Key.StartsWith("mailin.on.")) { if (s.Value == "true") v["mail_in"][id] = 1; }
            else if (s.Value.Contains("\"enabled\":true")) v["staff_sla"][id] = 1;
        }

        Put("mail_own", (await db.AgencyMailAccounts.AsNoTracking().Where(m => m.Enabled && m.Host != "").Select(m => m.UserId).ToListAsync()).Select(id => (id, 1d)));
        Put("gateway", (await db.SellerGateways.AsNoTracking().GroupBy(g => g.UserId).Select(g => new { g.Key, N = g.Count() }).ToListAsync()).Select(x => (x.Key, (double)x.N)));
        Put("supplier_api", (await db.SupplierConnections.AsNoTracking().Where(c => c.Active && !c.AdminSuspended).GroupBy(c => c.SellerId).Select(g => new { g.Key, N = g.Count() }).ToListAsync()).Select(x => (x.Key, (double)x.N)));
        var portals = await db.Portals.AsNoTracking().Where(p => p.IsActive).Select(p => new { p.OwnerId, Dom = (p.CustomDomain != null && p.CustomDomainApproved) || p.Subdomain != null }).ToListAsync();
        Put("website", portals.Select(p => (p.OwnerId, 1d)));
        Put("domain", portals.Where(p => p.Dom).Select(p => (p.OwnerId, 1d)));
        Put("own_api", users.Where(u => u.HasKey).Select(u => (u.Id, 1d)));
        Put("partner_keys", (await db.ApiPartners.AsNoTracking().GroupBy(p => p.OwnerId).Select(g => new { g.Key, N = g.Count() }).ToListAsync()).Select(x => (x.Key, (double)x.N)));
        Put("callbacks", (await db.ApiCallbacks.AsNoTracking().Where(c => c.Enabled).GroupBy(c => c.OwnerId).Select(g => new { g.Key, N = g.Count() }).ToListAsync()).Select(x => (x.Key, (double)x.N)));
        Put("staff", (await db.StaffMembers.AsNoTracking().Where(s => s.Active).GroupBy(s => s.AgencyId).Select(g => new { g.Key, N = g.Count() }).ToListAsync()).Select(x => (x.Key, (double)x.N)));

        var conns = db.Connections.AsNoTracking().Where(c => c.Status == ConnectionStatus.Accepted);
        Put("suppliers", (await conns.GroupBy(c => c.BuyerId).Select(g => new { g.Key, N = g.Count() }).ToListAsync()).Select(x => (x.Key, (double)x.N)));
        Put("buyers", (await conns.GroupBy(c => c.SellerId).Select(g => new { g.Key, N = g.Count() }).ToListAsync()).Select(x => (x.Key, (double)x.N)));
        Put("my_agents", (await conns.Where(c => c.Kind == ConnectionKind.MyAgent).GroupBy(c => c.SellerId).Select(g => new { g.Key, N = g.Count() }).ToListAsync()).Select(x => (x.Key, (double)x.N)));
        Put("joined", (await conns.Where(c => c.RequestMessage != null && c.RequestMessage.StartsWith("Joined with")).GroupBy(c => c.SellerId).Select(g => new { g.Key, N = g.Count() }).ToListAsync()).Select(x => (x.Key, (double)x.N)));

        Put("listings", (await db.Inventories.AsNoTracking()
            .Where(i => i.Status == InventoryStatus.Active && i.SourceInventoryId == null && i.SupplierConnectionId == null && i.IssuedForId == null)
            .GroupBy(i => i.SellerId).Select(g => new { g.Key, N = g.Count() }).ToListAsync()).Select(x => (x.Key, (double)x.N)));
        Put("show_home", users.Where(u => u.ShowOnHome).Select(u => (u.Id, 1d)));
        Put("offers", (await db.Promotions.AsNoTracking().Where(p => p.CreatorId != null).GroupBy(p => p.CreatorId!.Value).Select(g => new { g.Key, N = g.Count() }).ToListAsync()).Select(x => (x.Key, (double)x.N)));
        Put("announcements", (await db.Announcements.AsNoTracking().GroupBy(a => a.SellerId).Select(g => new { g.Key, N = g.Count() }).ToListAsync()).Select(x => (x.Key, (double)x.N)));
        Put("site_chat", (await db.SiteSettings.AsNoTracking().Where(x => x.Key.StartsWith("sitechat.on.") && x.Value == "true").Select(x => x.Key).ToListAsync())
            .Select(k => int.TryParse(k["sitechat.on.".Length..], out var n) ? (n, 1d) : (0, 0d)).Where(x => x.Item1 > 0));
        Put("gift_cards", (await db.GiftCards.AsNoTracking().Where(c => c.IssuerId > 0 && c.Status != "Cancelled").GroupBy(c => c.IssuerId).Select(g => new { g.Key, N = g.Count() }).ToListAsync()).Select(x => (x.Key, (double)x.N)));
        Put("mini_sites", (await db.MiniSites.AsNoTracking().Where(m => m.ReleasedAt == null).GroupBy(m => m.OwnerId).Select(g => new { g.Key, N = g.Count() }).ToListAsync()).Select(x => (x.Key, (double)x.N)));
        Put("brochures", (await db.Brochures.AsNoTracking().Where(b => b.DeletedAt == null).GroupBy(b => b.OwnerId).Select(g => new { g.Key, N = g.Count() }).ToListAsync()).Select(x => (x.Key, (double)x.N)));

        var confirmed = db.Bookings.AsNoTracking().Where(b => b.Status == BookingStatus.Confirmed && b.ConfirmedAt >= since);
        Put("bought", (await confirmed.Where(b => b.BuyerId != b.SellerId).GroupBy(b => b.BuyerId).Select(g => new { g.Key, N = g.Count() }).ToListAsync()).Select(x => (x.Key, (double)x.N)));
        Put("sold", (await confirmed.GroupBy(b => b.SellerId).Select(g => new { g.Key, N = g.Count() }).ToListAsync()).Select(x => (x.Key, (double)x.N)));
        Put("crm", (await db.CrmLeads.AsNoTracking().Where(l => l.CreatedAt >= since && l.SpamAt == null).GroupBy(l => l.OwnerId).Select(g => new { g.Key, N = g.Count() }).ToListAsync()).Select(x => (x.Key, (double)x.N)));
        Put("ai", (await db.AiUsages.AsNoTracking().Where(a => a.Ok && a.At >= since && a.UserId != null).GroupBy(a => a.UserId!.Value).Select(g => new { g.Key, N = g.Count() }).ToListAsync()).Select(x => (x.Key, (double)x.N)));
        Put("planner", (await db.PlannerTrips.AsNoTracking().Where(t => t.Channel == "agent" && t.OwnerId != null && t.CreatedAt >= since).GroupBy(t => t.OwnerId!.Value).Select(g => new { g.Key, N = g.Count() }).ToListAsync()).Select(x => (x.Key, (double)x.N)));

        var now = DateTime.UtcNow;
        Put("paid_plan", users.Where(u => u.Plan != PlanTier.Basic).Select(u => (u.Id, 1d)));
        Put("plan_ending", users.Where(u => u.Plan != PlanTier.Basic && u.PlanExpiresAt != null && u.PlanExpiresAt > now && u.PlanExpiresAt <= now.AddDays(30)).Select(u => (u.Id, 1d)));
        Put("auto_renew", (await db.AutoRenewals.AsNoTracking().Where(a => a.Status == AutoRenewStatus.Active).Select(a => a.UserId).Distinct().ToListAsync()).Select(id => (id, 1d)));
        var accounts = await db.SellerAccounts.AsNoTracking().Select(a => new { a.UserId, a.PortalAddonUntil, a.ApiAddonUntil, a.SubscriptionUntil, a.WalletBalance }).ToListAsync();
        Put("portal_addon", accounts.Where(a => a.PortalAddonUntil > now).Select(a => (a.UserId, 1d)));
        Put("api_addon", accounts.Where(a => a.ApiAddonUntil > now).Select(a => (a.UserId, 1d)));
        Put("price_sub", accounts.Where(a => a.SubscriptionUntil > now).Select(a => (a.UserId, 1d)));
        Put("wallet", accounts.Where(a => a.WalletBalance > 0).Select(a => (a.UserId, (double)a.WalletBalance)));
        Put("ads_on", users.Where(u => !v["ads_off"].ContainsKey(u.Id)).Select(u => (u.Id, 1d)));
        Put("ad_points", (await db.AdRewards.AsNoTracking().Where(r => r.Kind == "Earn").GroupBy(r => r.AgencyId).Select(g => new { g.Key, N = g.Sum(r => r.Points) }).ToListAsync()).Select(x => (x.Key, (double)x.N)));

        if (finance)
        {
            var paidMp4 = new[] { PaymentPurpose.PlanUpgrade, PaymentPurpose.WalletTopUp, PaymentPurpose.ServiceBill, PaymentPurpose.PlatformBill };
            var paid = await db.Payments.AsNoTracking().Where(p => p.Status == PaymentStatus.Paid && p.PaidAt >= since && paidMp4.Contains(p.Purpose))
                .GroupBy(p => new { p.UserId, p.Purpose }).Select(g => new { g.Key.UserId, g.Key.Purpose, A = g.Sum(x => x.Amount) }).ToListAsync();
            Put("fin_paid_mp4", paid.GroupBy(x => x.UserId).Select(g => (g.Key, (double)g.Sum(x => x.A))));
            Put("fin_plan", paid.Where(x => x.Purpose == PaymentPurpose.PlanUpgrade).GroupBy(x => x.UserId).Select(g => (g.Key, (double)g.Sum(x => x.A))));
            Put("fin_spend", (await db.ServiceUsages.AsNoTracking().Where(u => u.CreatedAt >= since && u.Amount > 0 && u.Kind != UsageKind.TopUp && u.Kind != UsageKind.BillPayment && u.Kind != UsageKind.Adjustment)
                .GroupBy(u => u.UserId).Select(g => new { g.Key, A = g.Sum(x => x.Amount) }).ToListAsync()).Select(x => (x.Key, (double)x.A)));
            var monthFrom = new DateTime(since.Year, since.Month, 1, 0, 0, 0, DateTimeKind.Utc);
            Put("fin_fees", (await db.PlatformBills.AsNoTracking().Where(b => b.Month >= monthFrom).GroupBy(b => b.SellerId).Select(g => new { g.Key, A = g.Sum(x => x.Amount) }).ToListAsync()).Select(x => (x.Key, (double)x.A)));
            Put("fin_wallet", (await db.SellerAccounts.AsNoTracking().Where(a => a.WalletBalance > 0).Select(a => new { a.UserId, a.WalletBalance }).ToListAsync()).Select(x => (x.UserId, (double)x.WalletBalance)));
            var deals = await db.Bookings.AsNoTracking().Where(b => b.Status == BookingStatus.Confirmed && b.ConfirmedAt >= since)
                .GroupBy(b => new { b.SellerId, b.BuyerId, b.Currency }).Select(g => new { g.Key.SellerId, g.Key.BuyerId, g.Key.Currency, A = g.Sum(x => x.TotalAmount) }).ToListAsync();
            var rate = new Dictionary<string, decimal>();
            foreach (var c in deals.Select(d => d.Currency).Distinct()) rate[c] = (await roe.QuoteAsync(c, "INR", null))?.Rate ?? (c == "INR" ? 1 : 0);
            Put("fin_sold", deals.GroupBy(d => d.SellerId).Select(g => (g.Key, (double)Math.Round(g.Sum(d => d.A * rate[d.Currency]), 2))));
            Put("fin_bought", deals.Where(d => d.BuyerId != d.SellerId).GroupBy(d => d.BuyerId).Select(g => (g.Key, (double)Math.Round(g.Sum(d => d.A * rate[d.Currency]), 2))));
        }

        // Filters (the counts follow them)
        var set = users.AsEnumerable();
        if (!string.IsNullOrWhiteSpace(plan) && Enum.TryParse<PlanTier>(plan, true, out var p)) set = set.Where(u => u.Plan == p);
        if (!string.IsNullOrWhiteSpace(market)) set = set.Where(u => string.Equals(u.MarketCode, market, StringComparison.OrdinalIgnoreCase));
        if (!string.IsNullOrWhiteSpace(status) && Enum.TryParse<AccountStatus>(status, true, out var st)) set = set.Where(u => u.Status == st);
        if (!string.IsNullOrWhiteSpace(q))
        {
            var t = q.Trim();
            set = set.Where(u => u.AgencyName.Contains(t, StringComparison.OrdinalIgnoreCase) || u.Email.Contains(t, StringComparison.OrdinalIgnoreCase)
                || u.City.Contains(t, StringComparison.OrdinalIgnoreCase) || u.Id.ToString() == t);
        }
        var scope = set.ToList();
        var ids = scope.Select(u => u.Id).ToHashSet();

        var features = defs.Select(d =>
        {
            var m = v[d.Key].Where(kv => ids.Contains(kv.Key)).ToList();
            return new UsageFeature(d.Key, d.Label, d.Group, d.Kind, m.Count, m.Sum(kv => kv.Value), d.Hint);
        }).ToList();
        // The plan / market chips count only the search + status filters, so picking a plan still shows the others.
        var forChips = users.Where(u => (string.IsNullOrWhiteSpace(status) || u.Status.ToString().Equals(status, StringComparison.OrdinalIgnoreCase)));
        var plans = Enum.GetValues<PlanTier>().Select(x => new UsageCount(x.ToString(), forChips.Count(u => u.Plan == x))).ToList();
        var markets = forChips.GroupBy(u => u.MarketCode).OrderByDescending(g => g.Count()).Select(g => new UsageCount(g.Key, g.Count())).ToList();

        var rowsSet = scope.AsEnumerable();
        if (!string.IsNullOrWhiteSpace(feature) && v.TryGetValue(feature, out var fv))
            rowsSet = not ? rowsSet.Where(u => !fv.ContainsKey(u.Id)) : rowsSet.Where(u => fv.ContainsKey(u.Id)).OrderByDescending(u => fv[u.Id]);
        // Finance level: order by an amount (most first)
        if (!string.IsNullOrWhiteSpace(sort) && v.TryGetValue(sort, out var sv)) rowsSet = rowsSet.OrderByDescending(u => sv.GetValueOrDefault(u.Id));
        var all = rowsSet.ToList();
        var rows = all.Take(1000).Select(u => new UsageRow(u.Id, u.AgencyName, u.Email, u.City, u.MarketCode, u.Plan.ToString(), u.Status.ToString(), u.CreatedAt,
            v.Where(kv => kv.Value.ContainsKey(u.Id)).ToDictionary(kv => kv.Key, kv => kv.Value[u.Id]))).ToList();
        return new AgencyUsageReport(scope.Count, plans, markets, features, rows, all.Count, days);
    }
}

[ApiController]
[Route("api/admin/agency-usage")]
[Authorize(Roles = nameof(UserRole.Admin))]
public class AgencyUsageController(AgencyUsageService svc) : ControllerBase
{
    [HttpGet]
    public Task<AgencyUsageReport> Get([FromQuery] string? plan, [FromQuery] string? market, [FromQuery] string? status, [FromQuery] string? q,
        [FromQuery] string? feature, [FromQuery] bool not = false, [FromQuery] int days = 30, [FromQuery] bool finance = false, [FromQuery] string? sort = null) => svc.ReportAsync(plan, market, status, q, feature, not, days, finance, sort);
}
