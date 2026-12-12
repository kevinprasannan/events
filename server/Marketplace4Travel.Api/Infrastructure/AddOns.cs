using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>
/// All add-ons on one page (owner, 29 Nov 2026: "all addons in one page"). Read only: each card comes from the add-on's own view
/// (WhatsApp, own email, email enquiries, website / API add-on, price service, scanner, AI, trip planner, CRM usage, deal announcements,
/// supplier APIs, own gateway, trip &amp; payment tracker); this month's cost per add-on from the Wallet &amp; Services statement
/// (ServiceUsages by kind). Agencies: GET /api/addons; admin: GET /api/admin/addons (platform switch, price, agencies using it, revenue).
/// Every switch and price stays on the add-on's own page; the cards link there. A card that fails to load is left out, never an error.
/// </summary>
/// <param name="State">on | off (available, not switched on) | not_included (plan) | unavailable (MP4 has it off)</param>
public record AddOnCard(string Key, string Title, string Text, string Group, string State, string? Note, string Price, string? Usage, decimal CostThisMonth, string Link, string Action);
public record AddOnsView(decimal Wallet, decimal CostThisMonth, string Month, string Plan, List<AddOnCard> Items);
public record AddOnAdminRow(string Key, string Title, string Group, bool PlatformOn, string? Plans, string Price, int Agencies, decimal RevenueThisMonth, string SettingsLink,
    string Text = "", List<string>? Amounts = null);
public record AddOnsAdminView(string Month, decimal RevenueThisMonth, List<AddOnAdminRow> Items);

public class AddOnService(AppDbContext db, IServiceProvider services)
{
    private T S<T>() where T : notnull => services.GetRequiredService<T>();
    private static string Inr(decimal v) => v == 0 ? "free" : $"₹{v:0.##}";
    private static DateTime MonthStart => new(DateTime.UtcNow.Year, DateTime.UtcNow.Month, 1, 0, 0, 0, DateTimeKind.Utc);
    private static string MonthName => DateTime.UtcNow.ToString("MMMM yyyy");
    private static string PlanName(string p) => Enum.TryParse<PlanTier>(p, out var t) ? PlanRules.Name(t) : p;
    /// <summary>"Basic 0 · Basic Plus 2 · …" for a per-plan amount table.</summary>
    private static string PerPlan(IDictionary<string, int>? d) => d == null || d.Count == 0 ? "—" : string.Join(" · ", Enum.GetNames<PlanTier>().Where(d.ContainsKey).Select(p => $"{PlanName(p)} {d[p]}"));
    private static string Plans(IEnumerable<string>? ps) { var l = (ps ?? []).ToList(); return l.Count == 0 ? "No plans" : l.Count >= 5 ? "All plans" : string.Join(", ", l.Select(PlanName)); }

    /// <summary>Wallet charges this month per usage kind (positive amounts; top-ups, payments and adjustments left out).</summary>
    private async Task<Dictionary<UsageKind, decimal>> CostsAsync(int? userId)
    {
        var from = MonthStart;
        var q = db.ServiceUsages.AsNoTracking().Where(u => u.CreatedAt >= from && u.Amount > 0 && u.Kind != UsageKind.TopUp && u.Kind != UsageKind.BillPayment && u.Kind != UsageKind.Adjustment);
        if (userId != null) q = q.Where(u => u.UserId == userId);
        return (await q.GroupBy(u => u.Kind).Select(g => new { g.Key, A = g.Sum(x => x.Amount) }).ToListAsync()).ToDictionary(x => x.Key, x => x.A);
    }

    private static async Task Add(List<AddOnCard> list, Func<Task<AddOnCard?>> f) { try { if (await f() is { } c) list.Add(c); } catch { /* one card failing never breaks the page */ } }
    private static async Task Add(List<AddOnAdminRow> list, Func<Task<AddOnAdminRow?>> f) { try { if (await f() is { } c) list.Add(c); } catch { } }

    public async Task<AddOnsView> AgencyAsync(int id)
    {
        var u = await db.Users.AsNoTracking().FirstAsync(x => x.Id == id);
        var cost = await CostsAsync(id);
        decimal C(params UsageKind[] k) => k.Sum(x => cost.GetValueOrDefault(x));
        var wallet = await db.SellerAccounts.AsNoTracking().Where(a => a.UserId == id).Select(a => a.WalletBalance).FirstOrDefaultAsync();
        var list = new List<AddOnCard>();

        // ---- Messages ----
        await Add(list, async () =>
        {
            var v = await S<WhatsAppService>().AgencyViewAsync(id);
            var ws = await S<WhatsAppService>().SettingsAsync();
            var st = !(ws.Enabled && ws.AgenciesOn) ? "unavailable" : !v.Allowed ? "not_included" : v.On ? "on" : "off";
            var usage = v.On ? $"{v.UsedThisMonth} sent this month ({v.FreePerMonth} free)" + (v.CustomerTicket || v.CustomerReminder ? $" · {v.CustomerSentThisMonth} to customers" : "") : null;
            return new("whatsapp", "WhatsApp alerts", "Alerts you choose on WhatsApp, on MP4's number or your own account; ticket copies and travel reminders to your customers.", "Messages",
                st, !v.Allowed ? v.WhyNot : v.On ? (v.Mode == "Own" ? "Your own WhatsApp account (no charge)" : "MP4's number") : null,
                v.Mode == "Own" && v.On ? "Own account: no charge" : $"{v.FreePerMonth} free a month, then {Inr(v.PricePerMessage)} a message", usage, C(UsageKind.WhatsApp), "/app/whatsapp", v.On ? "Settings" : "Switch on");
        });
        await Add(list, async () =>
        {
            var v = await S<MailService>().AgencyViewAsync(id);
            return new("email", "Own email (SMTP)", "Emails to your customers and sub-agents go from your own address.", "Messages",
                !v.Allowed ? "not_included" : v.Set && v.Enabled ? "on" : "off", !v.Allowed ? v.WhyNot : v.Set && v.Enabled ? v.FromAddress : "MP4 sends for you until you set it up",
                "No charge", v.LastSentAt is { } at ? $"Last email {at:dd MMM yyyy}" : null, 0, "/app/email-settings", v.Set ? "Settings" : "Set up");
        });
        await Add(list, async () =>
        {
            var v = await S<EmailEnquiryService>().AgencyViewAsync(id);
            var on = (await S<EmailEnquiryService>().SettingsAsync()).Enabled;
            return new("mail-in", "Email enquiries into CRM", "Your forwarding address: enquiry emails become CRM leads, sorted by type and priority.", "Messages",
                !on ? "unavailable" : !v.Allowed ? "not_included" : v.Enabled ? "on" : "off", !v.Allowed ? v.WhyNot : v.Enabled ? v.Address : null, "No charge (CRM usage pricing may apply)", null, 0, "/app/crm?mail=1", v.Enabled ? "Settings" : "Switch on");
        });

        // ---- Website, API & integrations ----
        try
        {
            var sub = await S<Subscriptions>().GetAsync(id);
            foreach (var a in sub.AddOns)
            {
                var key = a.Kind switch { "Portal" => "website", "Api" => "api", _ => "price-sub" };
                var on = a.Status is "Active" or "Included in plan";
                list.Add(new(key, a.Kind switch { "Portal" => "Own website (portal)", "Api" => "Partner API", _ => "Price Insights subscription" },
                    a.Kind switch { "Portal" => "Your branded website for sub-agents and travellers, own domain and app.", "Api" => "Your own distribution API and keys for partners who book through it.", _ => "Market price checks on your listings, monthly." },
                    a.Kind == "PriceService" ? "Selling tools" : "Website & API", on ? "on" : "off",
                    a.Status == "Included in plan" ? "Included in your plan" : a.Status == "Active" && a.DaysLeft is { } d ? $"Active · {d} days left" : a.Status,
                    a.Status == "Included in plan" ? "Included" : a.Price is { } p ? $"₹{p:N0} / {a.PriceUnit}" : "—", null,
                    a.Kind == "PriceService" ? C(UsageKind.Subscription, UsageKind.AutoCheck, UsageKind.ManualCheck, UsageKind.Featured) : 0,
                    a.Kind == "PriceService" ? "/app/price-service" : "/app/plans", on ? "Manage" : "Buy"));
            }
        }
        catch { }
        await Add(list, async () =>
        {
            var s = await S<SupplierApiService>().SettingsAsync();
            if (!s.Enabled) return null;
            var ok = Enum.TryParse<PlanTier>(s.MinPlan, out var min) && u.Plan >= min;
            var n = await db.SupplierConnections.AsNoTracking().CountAsync(c => c.SellerId == id && c.Active);
            return new("supplier-apis", "Supplier APIs", "Connect your own supplier accounts (JCP, Airssist, Airportzo, Sports Events 365) and sell their live fares.", "Website & API",
                !ok ? "not_included" : n > 0 ? "on" : "off", !ok ? $"From the {PlanName(s.MinPlan)} plan" : n > 0 ? $"{n} connection{(n == 1 ? "" : "s")}" : null, "No charge", null, 0, "/app/supplier-apis", n > 0 ? "Manage" : "Connect");
        });
        await Add(list, async () =>
        {
            var n = await db.SellerGateways.AsNoTracking().CountAsync(g => g.UserId == id);
            return new("gateway", "Own payment gateway", "Your own Razorpay / Paytm: buyers pay you online directly.", "Website & API", n > 0 ? "on" : "off", n > 0 ? $"{n} connected" : null, "No charge from MP4", null, 0, "/app/receive-payments", n > 0 ? "Manage" : "Connect");
        });

        await Add(list, async () =>
        {
            var v = await S<SiteChatAddon>().StatusAsync(id);
            if (v.WhyNot?.StartsWith("MP4") == true) return null;
            return new("sitechat", "Chat on your website", "Travellers chat on your own website: your packages and activities as cards, availability for a date, an enquiry in the chat and \"check my booking\".", "Website & API",
                !v.Available ? "not_included" : v.On ? "on" : "off", !v.Available ? v.WhyNot : $"{v.FreeLeft} of {v.FreePerMonth} free conversations left this month{(v.Mode == "enquiry" ? " · wallet empty: enquiry only" : "")}",
                $"{v.FreePerMonth} free a month, then {Inr(v.PricePerChat)} a conversation", v.UsedThisMonth > 0 ? $"{v.UsedThisMonth} conversations this month" : null, C(UsageKind.SiteChat), "/app/my-portal?tab=chat", "Open");
        });

        await Add(list, async () =>
        {
            var e = await S<MiniSiteService>().EntitlementAsync(id);
            if (e.WhyNot?.StartsWith("MP4") == true) return null;
            var s = e.Settings;
            var price = s.EventPrice <= 0 && s.ProductMonthly <= 0 ? "Free" : $"Event site {(s.EventPrice > 0 ? Inr(s.EventPrice) + " once" : "free")} · product site {(s.ProductMonthly > 0 ? Inr(s.ProductMonthly) + " a month" : "free")}";
            return new("minisites", "Mini-sites", "A small website for one event (closes by itself after the event) or for your own products (bus routes, car fleet, tours, helicopter, cruise, hotel), with notices, FAQ and booking or a link to your own booking page.", "Website & API",
                !e.Available ? "not_included" : e.Used > 0 ? "on" : "off", !e.Available ? e.WhyNot : $"{e.Used} of {s.MaxSites} sites", price, null, C(UsageKind.MiniSite), "/app/mini-sites", e.Used > 0 ? "Manage" : "Create");
        });

        await Add(list, async () =>
        {
            var e = await S<GiftCardService>().EntitlementAsync(id);
            if (e.WhyNot?.StartsWith("MP4") == true) return null;
            var n = await db.GiftCards.AsNoTracking().CountAsync(c => c.IssuerId == id && c.Status != "Cancelled");
            return new("giftcards", "Coupons & vouchers", "Sell your own food / meal coupons, service vouchers and gift cards to customers (counter or bulk, code by email / WhatsApp) or to other agencies; redeem them at the counter or on bookings with you.", "Selling tools",
                !e.Available ? "not_included" : n > 0 ? "on" : "off", !e.Available ? e.WhyNot : $"{n} cards issued", e.Settings.FeePerCard > 0 ? $"{Inr(e.Settings.FeePerCard)} per card" : "Free", null, C(UsageKind.GiftCard), "/app/gift-cards", n > 0 ? "Manage" : "Start");
        });

        // ---- Selling tools ----
        await Add(list, async () =>
        {
            var v = await S<AnnouncementService>().MineAsync(id);
            if (!v.Enabled) return null;
            var allowed = v.Levels.Any(l => l.Allowed);
            var sent = v.Items.Count(i => i.CreatedAt >= MonthStart);
            return new("announce", "Deal announcements", "Announce a better deal to your agents, handshake agents or every agency: bell, feed, email, WhatsApp.", "Selling tools",
                !allowed ? "not_included" : sent > 0 ? "on" : "off", !allowed ? "Not included in your plan" : $"{v.FreeLeft} free left this month",
                string.Join(" · ", v.Levels.Select(l => $"{l.Label} {Inr(l.Price)}")), sent > 0 ? $"{sent} sent this month" : null, C(UsageKind.Announcement), "/app/announcements", "Open");
        });
        await Add(list, async () =>
        {
            var v = await S<TripTrackerService>().AgencyAsync(id);
            var s = await S<TripTrackerService>().SettingsAsync();
            if (!s.Enabled) return null;
            return new("trip-tracker", "Trip & payment tracker", "Holidays after booking: payment collection, traveller details, vouchers, live tracking, guidance and support.", "Selling tools",
                !v.Available ? "not_included" : v.On ? "on" : "off", v.WhyNot ?? (v.Ready ? null : "Being built"), v.PriceText ?? "Free", null, 0, "/app/trip-tracker", v.On ? "Open" : "Switch on");
        });

        // ---- AI & data ----
        await Add(list, async () =>
        {
            var v = await S<AiCreditService>().BalanceAsync(id);
            var n = await db.AiUsages.AsNoTracking().CountAsync(a => a.UserId == id && a.Ok && a.At >= MonthStart);
            return new("ai", "AI requests", "AI search, reading emails, the trip planner and the writer.", "AI & data", "on",
                v.Enabled ? $"{v.FreeLeft} of {v.FreePerDay} free today · {v.Credits} earned credits" : "Free within the daily limits",
                v.Enabled ? $"{v.FreePerDay} free a day, bookings earn credits, then {Inr(v.PricePerRequest)} a request" : "Free", n > 0 ? $"{n} requests this month" : null, C(UsageKind.Ai), "/app/price-service", "Details");
        });
        await Add(list, async () =>
        {
            var s = await PlannerSettingsStore.GetAsync(db, S<Microsoft.Extensions.Caching.Memory.IMemoryCache>());
            if (!s.Enabled || !s.Agents) return null;
            var free = s.Pricing != "paid" || s.FreePlans.Contains(u.Plan.ToString());
            var n = await db.PlannerTrips.AsNoTracking().CountAsync(t => t.OwnerId == id && t.Channel == "agent" && t.CreatedAt >= MonthStart);
            return new("planner", "AI Trip Planner", "Plan a trip from plain words: route, days, budget, matching listings.", "AI & data", "on",
                free ? (s.Pricing == "paid" ? "Included in your plan" : null) : null, free ? "Included" : $"{Inr(s.Price)} per {(s.PriceUnit == "month" ? "month" : "new trip")}",
                n > 0 ? $"{n} trips this month" : null, C(UsageKind.Planner), "/app/planner", "Open");
        });
        await Add(list, async () =>
        {
            var v = await S<OcrService>().StatusAsync(id);
            return new("scanner", "Document scanner", "Reads passports and PAN cards into the booking and visa forms.", "AI & data",
                v.Available ? "on" : !(await S<OcrService>().GetSettingsAsync()).Enabled ? "unavailable" : "not_included", v.Available ? (v.OwnKey ? "Your own scanner key" : $"{v.FreeLeft} free scans left this month") : v.Reason,
                v.OwnKey ? "Own key: no charge" : $"{Inr(v.PricePerScan)} a scan after the free ones", v.UsedToday > 0 ? $"{v.UsedToday} today" : null, C(UsageKind.Ocr), "/app/price-service", "Details");
        });
        await Add(list, async () =>
        {
            var v = await S<CrmBillingService>().UsageAsync(id);
            if (!v.Enabled) return null;
            return new("crm", "CRM usage", "Leads, emails, staff seats and automation in the CRM: a free amount each month, then per use.", "AI & data", "on",
                v.Due > 0 ? $"₹{v.Due:N2} due (top up the wallet)" : null, "Free amount per plan, then per use",
                string.Join(" · ", v.Lines.Where(l => l.Used > 0).Select(l => $"{l.Used} {l.Label.ToLowerInvariant()}")), v.Charged, "/app/crm?view=dashboard", "Details");
        });

        var total = list.Sum(c => c.CostThisMonth);
        return new AddOnsView(wallet, total, MonthName, PlanRules.Name(u.Plan), list);
    }

    public async Task<AddOnsAdminView> AdminAsync()
    {
        var cost = await CostsAsync(null);
        decimal C(params UsageKind[] k) => k.Sum(x => cost.GetValueOrDefault(x));
        var from = MonthStart;
        async Task<int> Users(params UsageKind[] k) => await db.ServiceUsages.AsNoTracking().Where(u => u.CreatedAt >= from && k.Contains(u.Kind)).Select(u => u.UserId).Distinct().CountAsync();
        var usage = (await S<AgencyUsageService>().ReportAsync(null, null, null, null, null, false, 30)).Features.ToDictionary(f => f.Key, f => f.Agencies);
        var list = new List<AddOnAdminRow>();

        await Add(list, async () =>
        {
            var s = await S<WhatsAppService>().SettingsAsync();
            return new("whatsapp", "WhatsApp alerts", "Messages", s.Enabled && s.AgenciesOn, Plans(s.Plans), $"Free per plan, then {Inr(s.PricePerMessage)} a message", usage.GetValueOrDefault("wa"), C(UsageKind.WhatsApp), "/admin/whatsapp",
                "Alerts the agency picks, on MP4's NEXA number (charged) or its own account (free); ticket copies and travel reminders to its customers. Login codes are never charged.",
                [$"Price per message: {Inr(s.PricePerMessage)}", $"Free messages a month: {PerPlan(s.FreePerPlan)}", $"Plans: {Plans(s.Plans)}"]);
        });
        await Add(list, async () => new AddOnAdminRow("email", "Agencies' own email", "Messages", true, null, "No charge", usage.GetValueOrDefault("mail_own"), 0, "/admin/email",
            "Emails to the agency's customers and sub-agents go from its own SMTP; MP4's email sends \"via\" when it isn't set up.", ["No charge"]));
        await Add(list, async () =>
        {
            var s = await S<EmailEnquiryService>().SettingsAsync();
            return new("mail-in", "Email enquiries into CRM", "Messages", s.Enabled, Plans(s.Plans), "No charge", usage.GetValueOrDefault("mail_in"), 0, "/admin/mail-in",
                "A forwarding address per agency: enquiry emails become CRM leads, read by AI and sorted by type and priority.", ["No charge (CRM usage pricing counts the emails when it is on)", $"Plans: {Plans(s.Plans)}"]);
        });
        await Add(list, async () =>
        {
            var s = await S<ChannelService>().GetSettingsAsync();
            var inc = Plans(s.PortalPlans.Where(x => x.Value).Select(x => x.Key.ToString()));
            return new("website", "Own website add-on", "Website & API", s.PortalAddonEnabled, inc + " (included)", $"₹{s.PortalAddonPrepaid:N0} / 30 days", usage.GetValueOrDefault("website"), 0, "/admin/portals",
                "The agency's branded website for sub-agents and travellers, own domain and app.", [$"Add-on price: ₹{s.PortalAddonPrepaid:N0} for 30 days", $"Included in: {inc}", "Premium Plus and up only"]);
        });
        await Add(list, async () =>
        {
            var s = await S<ChannelService>().GetSettingsAsync();
            var inc = Plans(s.ApiPlans.Where(x => x.Value).Select(x => x.Key.ToString()));
            return new("api", "Partner API add-on", "Website & API", s.ApiAddonEnabled, inc + " (included)", $"₹{s.ApiAddonPrepaid:N0} / 30 days", usage.GetValueOrDefault("own_api"), 0, "/admin/portals",
                "The agency's own distribution API and keys for its partners, with callbacks.", [$"Add-on price: ₹{s.ApiAddonPrepaid:N0} for 30 days", $"Included in: {inc}", "Premium Plus and up only"]);
        });
        await Add(list, async () =>
        {
            var s = await S<SupplierApiService>().SettingsAsync();
            return new("supplier-apis", "Supplier APIs", "Website & API", s.Enabled, $"From {PlanName(s.MinPlan)}", "No charge", usage.GetValueOrDefault("supplier_api"), 0, "/admin/supplier-apis",
                "Sellers connect their own supplier accounts (JCP, Airssist, Airportzo, Sports Events 365) and sell their live fares.", [$"Minimum plan: {PlanName(s.MinPlan)}", "No charge"]);
        });
        await Add(list, async () =>
        {
            var s = await S<ServiceBilling>().GetSettingsAsync();
            return new("price-sub", "Price service (checks, subscription, featured)", "Selling tools", s.Enabled, null, $"Subscription ₹{s.SubscriptionFee:N0} / month; checks and featured per use", usage.GetValueOrDefault("price_sub"),
                C(UsageKind.Subscription, UsageKind.AutoCheck, UsageKind.ManualCheck, UsageKind.Featured), "/admin/billing",
                "Market price checks against Google Flights / Hotels on the seller's listings, and featured placement in deals.",
                [$"Prepaid check: ₹{s.PrepaidRate:0.##}", $"Pay-later check: ₹{s.PayLaterRate:0.##} (limit ₹{s.PayLaterLimit:N0})",
                 $"Subscription: ₹{s.SubscriptionFee:N0} / month for {s.SubscriptionChecks} checks{(s.SubscriptionEnabled ? "" : " (off)")}",
                 $"Featured: ₹{s.FeaturedPrepaid:N0} prepaid / ₹{s.FeaturedPayLater:N0} pay later for {s.FeaturedDays} days",
                 $"Free checks a month: {PerPlan(s.PlanFreeChecks.ToDictionary(kv => kv.Key.ToString(), kv => kv.Value))}"]);
        });
        await Add(list, async () =>
        {
            var g = await S<GiftCardService>().SettingsAsync();
            var gn = await db.GiftCards.AsNoTracking().Where(c => c.IssuerId > 0).Select(c => c.IssuerId).Distinct().CountAsync();
            list.Add(new("giftcards", "Coupons & vouchers", "Selling tools", g.Enabled, string.Join(", ", g.Plans!.Select(PlanName)), g.FeePerCard > 0 ? $"{Inr(g.FeePerCard)} per card" : "Free", gn, C(UsageKind.GiftCard), "/admin/gift-cards",
                "Agencies sell their own food / meal coupons, service vouchers and gift cards (spent only with them); suppliers give cards to buyer agencies (pay bookings with them); MP4 gives agencies cards for Wallet & Services.",
                [$"Fee per card issued: {(g.FeePerCard > 0 ? Inr(g.FeePerCard) + " (from Wallet & Services)" : "free")}", $"Up to {g.MaxBulk} cards at a time, value up to {g.MaxValue:N0}, valid up to {g.MaxValidDays} days"]));
            var s = await S<MiniSiteService>().SettingsAsync();
            var n = await db.MiniSites.AsNoTracking().Where(m => m.ReleasedAt == null).Select(m => m.OwnerId).Distinct().CountAsync();
            return new("minisites", "Mini-sites (event & product websites)", "Website & API", s.Enabled, string.Join(", ", s.Plans!.Select(PlanName)),
                s.EventPrice <= 0 && s.ProductMonthly <= 0 ? "Free" : $"Event {Inr(s.EventPrice)} once · product {Inr(s.ProductMonthly)} a month", n, C(UsageKind.MiniSite), "/admin/mini-sites",
                "One seller's small website: an event site that closes by itself after the event (then the address is released), or a product site (bus, car, tours, helicopter, cruise, hotel). /e/{address}, a subdomain or an own domain.",
                [$"Event site: {(s.EventPrice > 0 ? Inr(s.EventPrice) + " once, when it goes live" : "free")}", $"Product site: {(s.ProductMonthly > 0 ? Inr(s.ProductMonthly) + " per 30 days" : "free")} (from Wallet & Services)",
                 $"Up to {s.MaxSites} sites per agency, {s.MaxListings} listings per site", $"Event sites close {s.DefaultCloseDays} day(s) after the event by default; address released {s.ReleaseDays} days later"]);
        });
        await Add(list, async () =>
        {
            var s = await S<SiteChatAddon>().SettingsAsync();
            return new("sitechat", "Chat on agency websites", "Website & API", s.Enabled, string.Join(", ", s.Plans!.Select(PlanName)), $"{Inr(s.PricePerChat)} a conversation", await Users(UsageKind.SiteChat), C(UsageKind.SiteChat), "/admin/knowledge?tab=sitechat",
                "Travellers chat on an agency's own website: its listings as cards, availability, an enquiry in the chat and check my booking. A conversation = one visitor on one day.",
                [$"Per conversation over the free amount: {Inr(s.PricePerChat)} from Wallet & Services (wallet empty = enquiry only)", $"Free conversations a month: {PerPlan(s.FreePerMonth)}",
                 $"Availability {(s.Availability ? "on" : "off")} · enquiry {(s.Enquiry ? "on" : "off")} · booking check {(s.BookingCheck ? "on" : "off")}"]);
        });
        await Add(list, async () =>
        {
            var s = await S<AnnouncementService>().SettingsAsync();
            string L(string k) => k == "myagents" ? "My agents" : k == "handshake" ? "Handshake" : "Open";
            return new("announce", "Deal announcements", "Selling tools", s.Enabled, null, string.Join(" · ", s.PricePerLevel.Select(kv => $"{L(kv.Key)} {Inr(kv.Value)}")), await Users(UsageKind.Announcement), C(UsageKind.Announcement), "/admin/announcements",
                "Sellers announce a better deal to their own agents, handshake agents or every agency: bell, feed, email, WhatsApp.",
                [$"Per announcement: {string.Join(" · ", s.PricePerLevel.Select(kv => $"{L(kv.Key)} {Inr(kv.Value)}"))}",
                 $"Per email {Inr(s.PricePerEmail)} · per WhatsApp {Inr(s.PricePerWhatsApp)}", $"Free announcements a month: {PerPlan(s.FreePerMonth)}"]);
        });
        await Add(list, async () =>
        {
            var v = await S<TripTrackerService>().AdminAsync(); var s = v.Settings;
            return new("trip-tracker", "Trip & payment tracker", "Selling tools", s.Enabled, Plans(s.Plans), TripTrackerService.PriceText(s, 0), v.AgenciesOn, 0, "/admin/trip-tracker",
                "Holidays after booking: payment collection, traveller details, vouchers, live tracking, guidance and support (separate app).",
                [$"Products: {string.Join(", ", s.Products ?? [])}", $"Pricing: {TripTrackerService.PriceText(s, 0)}", $"Free a month: {PerPlan(s.FreePerPlan)}", "Charged only once the tracker app is connected"]);
        });
        await Add(list, async () =>
        {
            var s = await S<AiCreditService>().SettingsAsync();
            List<string> amounts = s.Enabled
                ? [$"Free requests a day: {s.FreePerDay}", $"Credits per confirmed booking: {s.CreditsPerBooking} (expire after {s.ExpiryDays} days)", $"Then {Inr(s.PricePerRequest)} a request"]
                : ["Free within the per-feature daily caps (booking credits off)"];
            return new("ai", "AI requests", "AI & data", true, null, s.Enabled ? "Free per day + booking credits, then per request" : "Free within daily limits", usage.GetValueOrDefault("ai"), C(UsageKind.Ai), "/admin/ai",
                "AI search, reading client emails, the trip planner and the writer.", amounts);
        });
        await Add(list, async () =>
        {
            var s = await PlannerSettingsStore.GetAsync(db, S<Microsoft.Extensions.Caching.Memory.IMemoryCache>());
            List<string> amounts = s.Pricing == "paid" ? [$"Price: {Inr(s.Price)} per {(s.PriceUnit == "month" ? "month" : "new trip")}", $"Free on: {Plans(s.FreePlans)}"] : ["Free within the daily limits"];
            return new("planner", "AI Trip Planner", "AI & data", s.Enabled && s.Agents, s.Pricing == "paid" ? $"Free on {Plans(s.FreePlans)}" : null, s.Pricing == "paid" ? $"{Inr(s.Price)} per {(s.PriceUnit == "month" ? "month" : "trip")}" : "Free within limits",
                usage.GetValueOrDefault("planner"), C(UsageKind.Planner), "/admin/planner",
                "Plan a trip from plain words: route on a map, days, budget, matching listings; save as a package or send as a request.", amounts);
        });
        await Add(list, async () =>
        {
            var s = await S<OcrService>().GetSettingsAsync();
            return new("scanner", "Document scanner", "AI & data", s.Enabled, Plans(s.Plans.Where(x => x.Value).Select(x => x.Key)), $"{Inr(s.PricePerScan)} a scan after the free ones", await Users(UsageKind.Ocr), C(UsageKind.Ocr), "/admin/payments?tab=settings",
                "Reads passports and PAN cards into booking travellers and visa applications.",
                [$"Price per scan: {Inr(s.PricePerScan)}", $"Free scans a month: {PerPlan(s.FreeScansPerMonth)}", $"Limits: {s.DailyLimit} a day, {s.MonthlyLimit} a month", s.AllowOwnKey ? "Agencies may use their own key (free)" : "Own keys not allowed"]);
        });
        await Add(list, async () =>
        {
            var s = await S<CrmBillingService>().SettingsAsync();
            return new("crm", "CRM usage pricing", "AI & data", s.Enabled, null, "Free per plan, then per lead / email / seat / auto-fill", usage.GetValueOrDefault("crm"), C(UsageKind.Crm), "/admin/crm?tab=pricing",
                "Leads, emails, staff seats and auto-fill in the CRM: free each month per plan, then from the wallet; never blocked.",
                [$"Lead {Inr(s.Leads.Price)} · free {PerPlan(s.Leads.Free)}", $"Email {Inr(s.Emails.Price)} · free {PerPlan(s.Emails.Free)}",
                 $"Staff seat {Inr(s.Seats.Price)} / month · free {PerPlan(s.Seats.Free)}", $"Auto-fill {Inr(s.Automation.Price)} · free {PerPlan(s.Automation.Free)}"]);
        });

        return new AddOnsAdminView(MonthName, list.Sum(r => r.RevenueThisMonth), list);
    }
}

[ApiController]
[Route("api")]
public class AddOnsController(AddOnService svc) : ControllerBase
{
    [Authorize(Roles = nameof(UserRole.Agent)), HttpGet("addons")]
    public Task<AddOnsView> Mine() => svc.AgencyAsync(User.UserId());

    [Authorize(Roles = nameof(UserRole.Admin)), HttpGet("admin/addons")]
    public Task<AddOnsAdminView> Admin() => svc.AdminAsync();
}
