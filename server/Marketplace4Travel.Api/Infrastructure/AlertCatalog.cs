using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>
/// The alert list (owner, 28 Nov 2026: "Alerts by email only, not able to find what template, which template ... and alert interval, it will go
/// and come multiple places"; chose a full alert list, shown together and edited in one place). Admin → Email &amp; alerts → Alert list: every
/// alert type in plain words with who gets it, when / how often, where it goes (bell always, email, admin digest or at once, WhatsApp
/// template), how many went out in 7 days, email on / off for that one alert (over its group), digest / at once for admin alerts, and a preview
/// of the real email (the latest one of that type, else a sample). Per-type email switches: SiteSettings `mail.typeOverrides`
/// ({type: "on" | "off"}), read by `MailRules.EmailOn`.
/// </summary>
public record AlertDef(string Type, string Label, string Who, string When);
public record AlertRow(string Type, string Label, string Group, string GroupLabel, string Who, string When, bool ToAdmins, bool EmailOn, string? EmailOverride,
    bool GroupOff, bool AlwaysEmail, bool AtOnce, string WhatsApp, string? WaTemplate, int Sent7, DateTime? LastAt, string? LastTitle, bool Edited = false);
public record AlertPreviewRequest(AlertTemplate? Template);
public record AlertListView(List<AlertRow> Items, bool DigestOn, int DigestHours, bool WaReady, string WaAlertTemplate, List<MailGroup> Groups, List<string> OffGroups);
public record AlertTypeSave(string? Email, bool? AtOnce);

public static class AlertCatalog
{
    private const string Ag = "The agency it is about", Buyer = "The buying agency", Seller = "The selling agency (supplier)", Both = "Buyer and seller agencies",
        Mp4 = "MP4 admins (+ extra admin addresses)", Staff = "The agency's staff login", Now = "At once, when it happens";

    public static readonly List<AlertDef> Defs =
    [
        // Bookings
        new("booking.request", "New booking request", Seller, Now), new("booking.requested", "Booking request sent", Buyer, Now),
        new("booking.created", "New booking (instant)", Seller, Now), new("booking.pending", "Booking waiting for the seller", Buyer, Now),
        new("booking.acknowledged", "Seller acknowledged the request", Buyer, Now), new("booking.confirmed", "Booking confirmed", Buyer, Now),
        new("booking.counter", "Counter offer from the seller", Buyer, Now), new("booking.rejected", "Booking request declined", Buyer, Now),
        new("booking.cancelled", "Booking cancelled", Both, Now), new("booking.expired", "Booking cancelled: not paid in time", Buyer, Now),
        new("booking.ticket", "Ticket / PNR issued", Buyer, Now), new("booking.paid", "Booking paid online", Both, Now),
        new("booking.refund", "Refund on a booking", Buyer, Now), new("booking.refunded", "Booking refunded", Buyer, Now),
        new("booking.remind", "Reminder: request still unanswered", Seller, "Before the answer deadline, once"),
        new("booking.change", "Schedule / booking change from the seller", Buyer, Now), new("booking.change.answer", "Buyer answered a booking change", Seller, Now),
        new("booking.change.reminder", "Reminder: answer the booking change", Buyer, "Before the answer deadline, once"),
        new("booking.change.noanswer", "Booking change not answered in time", "Seller + MP4 admins", "When the deadline passes, once"),
        new("booking.correction", "Booking correction request", Seller, Now), new("booking.offline", "Booking completed offline", Both, Now),
        new("booking.lost", "Buyer booked elsewhere", "Seller + MP4 admins", Now), new("booking.issued", "Manual booking issued to you", Buyer, Now),
        new("booking.updated", "Booking details updated", Both, Now), new("docs.due", "Travellers' documents due", Buyer, "3 days before the due date, on the due date, once when overdue"),
        new("booking.checklist_due", "Before travel: checklist items due soon", "The agency that does the item (supplier or buying agency)", "Once per item, a set number of hours before its due time (admin, default 24 h)"),
        new("booking.checklist_late", "Before travel: checklist items late", "The agency that does the item (supplier or buying agency)", "Once per item, when its due time (D-N) has passed"),
        new("booking.checklist_supplier", "Before travel: the supplier is late", Buyer, "Once per item, when the supplier's item is late (admin switch)"),
        new("booking.checklist_done", "Before travel: the supplier added a confirmation", Buyer, Now),
        // Payments
        new("payment.reminder", "Payment reminder", Buyer, "Days before, on the due day, then every few days while overdue (Payments settings)"),
        new("payment.overdue", "Payment overdue", Seller, "Once when it becomes overdue"), new("payment.received", "Payment received", Seller, Now),
        new("payment.claim", "Payment proof sent", Seller, Now), new("payment.claim.approved", "Payment proof approved", Buyer, Now),
        new("payment.claim.rejected", "Payment proof rejected", Buyer, Now), new("payment.confirm", "Confirm a manual payment", "The agency whose turn it is", Now),
        new("payment.approve", "Manual payment to approve (level 2)", "Owner + Managers", "At once, then reminder after the time limit"),
        new("payment.disputed", "Manual payment disputed", Both, Now), new("payment.resolved", "Manual payment settled", Both, Now),
        new("payment.verified", "Manual payment confirmed", Both, Now),
        new("payment.incomplete", "Your payment didn't go through", "The agency that paid", "Once, 15 min after a payment not finished (or failed)"),
        new("payment.attempt", "Payment not completed (someone tried)", Mp4, "Once per payment, 15 min after it was started"),
        new("payment.recheck", "Payment completed after a gateway check", Mp4, Now),
        new("payment.plan", "Plan bought online", Mp4, Now), new("payment.fees", "Platform fee bill paid", Mp4, Now),
        new("payment.booking", "Payout due to a seller (booking)", Mp4, Now), new("payment.settlement", "Payout due to a seller (credit account)", Mp4, Now),
        new("payment.portal", "Payout due to a website owner", Mp4, Now), new("payment.wallet", "Wallet top-up", Mp4, Now),
        new("payment.servicebill", "Wallet & Services bill paid", Mp4, Now), new("payout.settled", "Payout sent to you", Seller, Now),
        new("refund.due", "Refund due (MP4 collected the money)", Mp4, Now), new("credit.payment", "Credit-account payment", Both, Now), new("account.terms", "Account terms changed by the supplier (credit / top-up, payment days)", "The buying agency", Now), new("account.topup", "Top-up balance: money back to it or given back", "The buying agency", Now), new("account.statement", "Account statement ready", "The buying agency (+ the supplier)", "Once per statement, the day after it ends"), new("account.due", "Account payment due soon / today / overdue", "The buying agency", "Before the due date, on the day, then every few days (supplier's setting)"), new("account.overdue", "A buyer's account payment is overdue", "The supplier", "Once, the day after the due date"),
        new("gateway.enabled", "Your payment gateway switched on", Ag, Now), new("gateway.disabled", "Your payment gateway switched off", Ag, Now),
        // Plans & account
        new("account.verify", "Confirm your email (sign-up)", "The new agency", "On sign-up and on \"send again\""),
        new("account.approved", "Account approved: login + set password", "The new agency", "When approved (or when the email is confirmed)"),
        new("account.activated", "Account active again", Ag, Now), new("account.suspended", "Account suspended", Ag, Now),
        new("account.signed_out", "Signed out everywhere", Ag, Now), new("account.listing", "Listing taken off / back on sale by MP4", Ag, Now),
        new("account.manager", "Your account manager", Ag, Now),
        new("plan.expiring", "Plan ending soon", Ag, "30, 7 and 1 day before the end"), new("plan.expired", "Plan ended", Ag, "Once"),
        new("plan.downgraded", "Moved to Basic after the grace days", Ag, "Once"), new("plan.changed", "Plan changed by MP4", Ag, Now),
        new("plan.approved", "Plan request approved", Ag, Now), new("plan.rejected", "Plan request not approved", Ag, Now),
        new("plan.request", "New plan request", Mp4, Now), new("plan.restored", "Listings back after renewal", Ag, Now),
        new("plan.autorenew", "Plan renewed automatically", Ag, Now), new("plan.autorenew.failed", "Automatic renewal failed", Ag, Now),
        new("plan.autorenew.off", "Automatic renewal stopped", Ag, Now), new("addon.expiring", "Add-on ending soon", Ag, "3 and 1 day before the end"),
        new("autorenew.halted", "Auto-renew halted at the gateway", Mp4, Now), new("autorenew.mismatch", "Auto-renew amount mismatch", Mp4, Now),
        // Fees & services
        new("fees.bill", "Monthly platform-fee bill", Seller, "Once a month"), new("fees.overdue", "Platform-fee bill overdue", "Seller + MP4 admins", "Once when overdue"),
        new("fees.paid", "Platform-fee bill paid", Seller, Now), new("fees.paused", "Listings paused: fee bill unpaid", Seller, "Once"),
        new("fees.restored", "Listings back after paying the bill", Seller, Now),
        new("service.topup", "Wallet topped up", Ag, Now), new("service.lowbalance", "Wallet balance low", Ag, "Once when it falls under the level"),
        new("service.denied", "Service refused: wallet empty", Ag, Now), new("service.billpaid", "Wallet & Services bill paid", Ag, Now),
        new("service.adjust", "Wallet adjusted by MP4", Ag, Now), new("crm.usage_due", "CRM usage amount due", Ag, "Once a day while something is due"),
        new("deal.announce", "Deal announced by a supplier", "Agencies the supplier picked (My agents / Handshake / Open)", "When the supplier sends it; email / WhatsApp only when the supplier chose them"),
        new("account.announcement", "Deal announcement taken down by MP4", Ag, Now),
        // Handshakes
        new("connection.request", "New handshake request", Seller, Now), new("connection.accepted", "Handshake accepted", Buyer, Now),
        new("connection.rejected", "Handshake declined", Buyer, Now), new("connection.invite", "Handshake invitation", Buyer, Now),
        new("connection.terms", "Handshake terms changed", Buyer, Now),
        // Requests
        new("preq.new", "New product request for you", "Suppliers who opted in", Now), new("preq.offer", "New offer on your request", Buyer, Now),
        new("preq.talks", "Buyer wants to talk about your offer", Seller, Now), new("preq.message", "New message on a product request", "The other side", Now),
        new("preq.won", "Your offer won", Seller, Now), new("preq.lost", "Another offer was chosen", Seller, Now),
        new("preq.withdrawn", "Offer withdrawn", Buyer, Now), new("preq.cancelled", "Request cancelled", Seller, Now), new("preq.expired", "Request expired", Buyer, "Once"),
        new("transfer.request", "New transfer request", "Car suppliers in that city", Now), new("transfer.quote", "Transfer quote received", Buyer, Now),
        new("transfer.booked", "Transfer quote accepted", Seller, Now), new("transfer.lost", "Transfer request went to another supplier", Seller, Now),
        new("flight.enquiry", "Airline fare request", Mp4, Now),
        // Visas
        new("visa.status", "Visa status changed", Both, Now), new("visa.stage", "Visa work step changed", Both, Now),
        new("visa.document", "Visa document uploaded", Seller, Now), new("visa.document.rejected", "Visa document rejected", Buyer, Now),
        new("visa.info.overdue", "Visa: extra information overdue", Both, "Once when the reply date passes"), new("visa.delayed", "Visa delayed", "Agencies + MP4 admins", "Once when past the expected date"),
        // Support, SLA, reviews
        new("complaint.new", "New complaint (technical)", Mp4, Now), new("complaint.against", "Request to supplier", Seller, Now),
        new("complaint.status", "Complaint / request updated", "The other side", Now), new("chat.message", "New chat message", "The other side", Now),
        new("chat.support", "New support chat message", Mp4, Now), new("support.ticket", "New support ticket", Mp4, Now), new("support.reply", "Support replied", Ag, Now),
        new("escalation.supplier", "Request not acknowledged in time", Seller, "When the acknowledge time passes"), new("escalation.buyer", "Your request is delayed", Buyer, "When the acknowledge time passes"),
        new("escalation.admin", "Supplier late (SLA)", Mp4, "When the acknowledge time passes"), new("escalation.ticket", "Ticket late (SLA)", Both, "When the ticket time passes"),
        new("escalation.refund", "Refund late (SLA)", Mp4, Now), new("penalty.applied", "SLA penalty applied", "Seller + MP4 admins", Now), new("penalty.cancelled", "SLA penalty removed", Seller, Now),
        new("review.request", "Please rate your supplier", Buyer, "After travel"), new("review.reminder", "Reminder to rate your supplier", Buyer, "Once, a few days later"),
        new("review.traveller", "Traveller left a review", Seller, Now), new("trust.verify", "Agency asks for verification", Mp4, Now), new("trust.verified", "You're verified", Ag, Now),
        new("trust.dispute", "Trust score disputed", Mp4, Now), new("insurance.licence", "Insurance licence checked", Ag, Now),
        // CRM & to-do & staff
        new("crm.enquiry", "New website / brochure enquiry", "The agency (+ the assigned staff)", Now), new("crm.email", "New enquiry by email", "The agency (+ the assigned staff)", Now),
        new("crm.urgent", "Urgent / critical email (CRM)", "The agency, Managers + assigned staff", Now), new("crm.assigned", "CRM lead assigned to you", Staff, Now),
        new("crm.followup", "CRM follow-up due", "The agency / assigned staff", "At the follow-up time"), new("todo.task", "Task given to you", "The person given the task", Now),
        new("staffsla.reminder", "Staff SLA: due soon", Staff, "30 min before it is due (Staff SLA settings)"), new("staffsla.late", "Staff SLA: late", "Staff + owner + Managers", "Once when late"),
        new("staffsla.handover", "Work handed over to you", Staff, Now), new("staffsla.daily", "Staff SLA daily summary", "Each staff login + owner", "Once a day at 09:00 (agency clock)"),
        // Stock
        new("stock.low", "Low stock", Seller, "Once when it falls under the level"), new("stock.soldout", "Sold out", Seller, "Once"),
        new("stock.expiring", "Listing stops selling soon", Seller, "7 and 1 day before the last sale time"), new("stock.expired", "Listing expired (off sale)", Seller, "Once"),
        new("risk.autoprice", "Price changed by auto-pricing", Seller, Now),
        // Sales
        new("pulse.change", "Sudden sales peak / drop", "MP4 admins + the agency", "Checked every 15 min, each case once a day"),
        new("pulse.daily", "Daily sales report", "MP4 admins + selling agencies", "Once a day at 21:00 (when switched on)"),
        new("pulse.weekly", "Weekly sales analysis", "MP4 admins + selling agencies", "Monday 09:00 (when switched on)"),
        new("target.achieved", "Sales target achieved", "Manager / owner / Super admins", "Once per target"),
        new("target.behind", "Sales target behind pace", "Manager / owner", "Once a day from 11:00"), new("target.weekly", "Weekly targets summary", "Owner / Super admins", "Monday 09:00"),
        // Channels
        new("channel.order", "New website / API order", "The website owner", Now), new("channel.paid", "Website order paid online", "The website owner", Now),
        new("channel.cancelled", "Website order cancelled", "The website owner", Now), new("channel.failed", "Website order couldn't be booked", "The website owner", Now),
        new("channel.refund", "Website order refund", "The website owner", Now), new("portal.agent", "New sub-agent on your website", "The website owner", Now),
        new("minisite.closed", "Event mini-site closed (event over)", "The site's owner", "Once, the day after the event"), new("minisite.released", "Event mini-site address released", "The site's owner", "Once"),
        new("minisite.suspended", "Mini-site taken down by MP4", "The site's owner", Now), new("minisite.restored", "Mini-site back on", "The site's owner", Now),
        new("minisite.domain", "Mini-site own domain live", "The site's owner", Now), new("minisite.unpaid", "Mini-site paused (monthly price unpaid)", "The site's owner", "Once a month when the wallet is short"),
        new("minisite.price", "Mini-site free period started (then the monthly price)", "The site's owner", "Once per product site"),
        new("giftcard.received", "Coupon / voucher received from a supplier or MP4", "The agency holding the card", Now), new("giftcard.redeemed", "Coupon / voucher used (at the counter or on a booking)", "The card's holder / issuer", Now),
        new("giftcard.restored", "Coupon / voucher balance back (booking rejected / cancelled)", "The agency holding the card", "Once per booking"), new("giftcard.cancelled", "Coupon / voucher cancelled by its issuer", "The agency holding the card", Now),
        new("giftcard.sent", "Coupon / voucher email to a customer", "The customer (from the agency)", Now),
        new("reward.given", "Booking reward given (by a rule or by hand)", "The agency that gives it", Now), new("reward.received", "Booking reward received (for you or your traveller)", "The buying agency", Now),
        new("reward.stock", "Reward voucher stock low / empty, or a reward couldn't be given", "The stock's owner (MP4 admins for MP4's stock)", "Once a day per stock"), new("reward.sent", "Reward email to a traveller", "The traveller (from the agency)", Now),
        new("portal.domain", "Own domain to approve", Mp4, Now), new("contact.message", "Contact form message", Mp4, Now),
        // Tickets, ads, supplier APIs, products
        new("ticket.sold", "Resale ticket sold", Seller, Now), new("ticket.bought", "Resale ticket bought", Buyer, Now), new("ticket.released", "Ticket money released", Seller, Now),
        new("ticket.refunded", "Ticket refunded", Buyer, Now), new("ticket.dispute", "Ticket dispute", Mp4, Now), new("ticket.payout", "Ticket payout due", Mp4, Now),
        new("ticket.review", "Ticket listing to review", Mp4, Now), new("ticket.report", "Ticket listing reported", Mp4, Now),
        new("ads.review", "Ad campaign to review", Mp4, Now), new("ads.advertiser", "New advertiser", Mp4, Now), new("ads.approved", "Ad campaign approved", "The advertiser", Now),
        new("ads.rejected", "Ad campaign rejected", "The advertiser", Now), new("ads.ended", "Ad campaign ended", "The advertiser", Now), new("ads.points", "Reward points earned", Seller, Now),
        new("supplierapi.suspend", "Supplier API connection suspended", Seller, Now), new("airport.failed", "Airport service not sent to the supplier", "Seller + MP4 admins", Now),
        new("sports365.failed", "Sports ticket order failed", "Seller + MP4 admins", Now), new("sports365.late", "Sports tickets not received", "Agencies + MP4 admins", "Once, 3 days after the event"),
        new("sports365.cancelled", "Sports ticket order cancelled", Both, Now), new("resale.new", "Your listing resold", Seller, Now),
        new("resale.failed", "Resale purchase failed", Seller, Now), new("resale.cancelled", "Resale cancelled", Seller, Now),
        // Platform health & security
        new("system.health", "Server / service health problem", Mp4, "Once an hour per problem"), new("security.suspicious", "Suspicious login activity", "Super admins", "Once an hour per case"),
        new("security.waf", "Security filter (WAF) is blocking requests", Mp4, "Once an hour per server"),
        new("security.uploads", "Upload limit reached", Mp4, "Once an hour per agency"), new("roe.failed", "Exchange rates couldn't be fetched", Mp4, "Once a day"),
        new("manager.premium", "A premium / VIP agency raised a support ticket or technical complaint", "The account manager", Now),
        new("signup.interest", "New sign-up interested in selling / a paid plan (no account manager)", Mp4, Now),
        new("signup.new", "New sign-up (every agency, with what it wants)", Mp4, Now),
        new("manager.interest", "New sign-up of your agency interested in selling / a paid plan", "The account manager", Now),
        new("plan.trial", "Free plan trial started (picked at sign-up)", Ag, "Once, at sign-up"),
        new("manager.assigned", "Agency given to you (account manager)", "The account manager", Now), new("manager.removed", "Agency moved to another manager", "The account manager", Now),
        new("manager.*", "Your agency's plan / account / fee alerts (copy)", "The account manager", "Same time as the agency"),
        new("l2b.*", "Look-to-book limit reached", "MP4 admins / the agency", "Once a day per agency"),
        new("alert.*", "Audit alert rules (picked on Alert rules)", Mp4, "As set on Admin → Alert rules"),
    ];

    private static readonly HashSet<string> AdminTypes = new(StringComparer.Ordinal)
    {
        "ads.advertiser", "ads.review", "airport.failed", "autorenew.halted", "autorenew.mismatch", "booking.change.noanswer", "booking.correction", "booking.lost", "chat.support",
        "complaint.new", "contact.message", "escalation.admin", "escalation.refund", "fees.overdue", "flight.enquiry", "payment.attempt", "payment.booking", "payment.disputed",
        "payment.fees", "payment.overdue", "payment.plan", "payment.portal", "payment.recheck", "payment.servicebill", "payment.settlement", "payment.wallet", "penalty.applied",
        "plan.request", "portal.domain", "pulse.change", "refund.due", "roe.failed", "security.uploads", "security.waf", "security.suspicious", "sports365.failed", "sports365.late", "support.ticket",
        "system.health", "ticket.dispute", "ticket.payout", "ticket.report", "ticket.review", "trust.dispute", "trust.verify", "visa.delayed", "alert.*", "pulse.daily", "pulse.weekly",
        "target.achieved", "target.weekly", "l2b.*", "signup.interest", "signup.new",
    };

    public static AlertDef? Find(string type) =>
        Defs.FirstOrDefault(d => d.Type == type) ?? Defs.FirstOrDefault(d => d.Type.EndsWith(".*") && type.StartsWith(d.Type[..^1]));
    public static bool ToAdmins(string type) => AdminTypes.Contains(type);
}

[ApiController]
[Authorize(Roles = nameof(UserRole.Admin))]
[Route("api/admin/mail/alerts")]
public class AlertCatalogController(AppDbContext db, MailService mail, MailGuard guard, IConfiguration config, AuditService audit) : ControllerBase
{
    private string BaseUrl => (config["App:BaseUrl"] ?? "").TrimEnd('/');

    [HttpGet]
    public async Task<AlertListView> Get()
    {
        var since = DateTime.UtcNow.AddDays(-7);
        var counts = await db.Notifications.AsNoTracking().Where(n => n.CreatedAt >= since).GroupBy(n => n.Type)
            .Select(g => new { Type = g.Key, N = g.Count(), Last = g.Max(x => x.CreatedAt) }).ToListAsync();
        var s = guard.Settings;
        var wa = WaRules.Platform;
        // Types sent in the last 7 days that the list doesn't name yet still show (with their code as the name).
        var extra = counts.Where(c => AlertCatalog.Find(c.Type) == null).Select(c => new AlertDef(c.Type, c.Type, "", "")).ToList();
        int Sent(string t) => t.EndsWith(".*") ? counts.Where(c => c.Type.StartsWith(t[..^1])).Sum(c => c.N) : counts.FirstOrDefault(c => c.Type == t)?.N ?? 0;
        DateTime? Last(string t) => t.EndsWith(".*") ? counts.Where(c => c.Type.StartsWith(t[..^1])).Select(c => (DateTime?)c.Last).Max() : counts.FirstOrDefault(c => c.Type == t)?.Last;
        var items = AlertCatalog.Defs.Concat(extra).Select(d =>
        {
            var probe = d.Type.EndsWith(".*") ? d.Type[..^1] + "x" : d.Type;
            var group = MailRules.GroupOf(probe);
            var admins = AlertCatalog.ToAdmins(d.Type);
            var atOnce = s.AtOnce.Any(p => p.Length > 0 && probe.StartsWith(p));
            var purpose = WaTemplates.ForType(d.Type);
            var waTpl = wa == null ? null : purpose != null ? WaTemplates.Active(wa, purpose.Key) ?? wa.AlertTemplate : wa.AlertTemplate;
            var waText = admins ? "MP4 admins: no WhatsApp" : $"Agencies that picked \"{MailRules.Groups.First(g => g.Key == group).Label.Split(':')[0]}\" on their WhatsApp alerts page";
            return new AlertRow(d.Type, d.Label, group, MailRules.Groups.First(g => g.Key == group).Label, d.Who, d.When, admins,
                MailRules.EmailOn(probe), MailRules.TypeOverride(d.Type), MailRules.Off.Contains(group), probe.StartsWith("account."), atOnce,
                waText, admins ? null : waTpl, Sent(d.Type), Last(d.Type), null, MailTemplates.All.ContainsKey(d.Type));
        }).OrderBy(r => MailRules.Groups.FindIndex(g => g.Key == r.Group)).ToList();
        return new AlertListView(items, s.DigestOn, s.DigestHours, WaRules.Ready, wa?.AlertTemplate ?? "mp4_alert", MailRules.Groups, [.. MailRules.Off]);
    }

    /// <summary>Email on / off for one alert type ("default" = its group), and "at once" instead of the admin digest.</summary>
    [HttpPut("{type}")]
    public async Task<IActionResult> Save(string type, AlertTypeSave req)
    {
        if (await db.Users.Where(u => u.Id == User.UserId()).Select(u => u.AdminRole).FirstOrDefaultAsync() is not (null or AdminRole.SuperAdmin))
            throw new AppException("Only a Super admin can change which alerts go by email.", 403);
        if (AlertCatalog.Find(type) == null && !await db.Notifications.AnyAsync(n => n.Type == type)) throw new AppException("Unknown alert type.", 404);
        if (type.StartsWith("account.") && req.Email == "off") throw new AppException("Account emails (sign-up, approval, suspension) always go.");
        if (req.Email is "on" or "off" or "default") await mail.SetTypeOverrideAsync(type, req.Email == "default" ? null : req.Email);
        if (req.AtOnce is { } once)
        {
            var g = guard.Settings;
            var prefix = type.EndsWith(".*") ? type[..^1] : type;
            var list = g.AtOnce.Where(p => p != prefix).ToList();
            if (once) list.Add(prefix);
            g.AtOnce = list;
            await mail.SetGuardAsync(g);
        }
        await audit.LogAsync(AuditCategory.Settings, "mail.alert.saved", $"Alert \"{type}\": email {req.Email ?? "unchanged"}{(req.AtOnce is { } a ? a ? ", at once" : ", in the digest" : "")}", null,
            actorName: User.Identity?.Name, actorRole: "Admin", actorUserId: User.UserId());
        return Ok(new { message = "Saved." });
    }

    private async Task SuperOnlyAsync()
    {
        if (await db.Users.Where(u => u.Id == User.UserId()).Select(u => u.AdminRole).FirstOrDefaultAsync() is not (null or AdminRole.SuperAdmin))
            throw new AppException("Only a Super admin can change alert emails.", 403);
    }

    [HttpGet("{type}/template")]
    public AlertTemplate Template(string type) => MailTemplates.All.TryGetValue(type, out var t) ? t : new AlertTemplate();

    /// <summary>Saves one alert's template (empty fields = the normal text). Plain text only; the design adds the layout.</summary>
    [HttpPut("{type}/template")]
    public async Task<IActionResult> SaveTemplate(string type, AlertTemplate t)
    {
        await SuperOnlyAsync();
        if (AlertCatalog.Find(type) == null && !await db.Notifications.AnyAsync(n => n.Type == type)) throw new AppException("Unknown alert type.", 404);
        static string? Clean(string? v, int max) => string.IsNullOrWhiteSpace(v) ? null : v.Trim().Length > max ? throw new AppException($"Keep it under {max} characters.") : v.Trim();
        var x = new AlertTemplate
        {
            Subject = Clean(t.Subject, 150), Heading = Clean(t.Heading, 150), Badge = Clean(t.Badge, 40), Intro = Clean(t.Intro, 1500), Outro = Clean(t.Outro, 1500),
            Body = Clean(t.Body, 3000), ButtonText = Clean(t.ButtonText, 40), WaText = Clean(t.WaText, 900),
            Tone = t.Tone is { Length: > 0 } tone ? (MailTemplates.Tones.Contains(tone) ? tone : throw new AppException("Unknown colour.")) : null,
        };
        foreach (var f in new[] { x.Subject, x.Heading, x.Badge, x.Intro, x.Outro, x.Body, x.ButtonText, x.WaText })
            if (f != null && System.Text.RegularExpressions.Regex.IsMatch(f, @"<\s*/?\s*[a-zA-Z]")) throw new AppException("Plain text only: no HTML tags. The email design adds the layout.");
        // Account emails carry sign-in / set-password links inside the alert's own text: the whole-body text must keep {message}.
        if (type.StartsWith("account.") && x.Body != null && !x.Body.Contains("{message}"))
            throw new AppException("Account emails must keep {message} in the whole-body text: it carries the confirm / set-password link.");
        var empty = new[] { x.Subject, x.Heading, x.Badge, x.Intro, x.Outro, x.Body, x.ButtonText, x.WaText, x.Tone }.All(f => f == null);
        await mail.SetTemplateAsync(type, empty ? null : x);
        await audit.LogAsync(AuditCategory.Settings, "mail.template.saved", $"Alert email \"{type}\" {(empty ? "back to the normal text" : "template saved")}", null,
            actorName: User.Identity?.Name, actorRole: "Admin", actorUserId: User.UserId());
        return Ok(new { message = empty ? "Back to the normal email." : "Template saved." });
    }

    [HttpDelete("{type}/template")]
    public async Task<IActionResult> ResetTemplate(string type)
    {
        await SuperOnlyAsync();
        await mail.SetTemplateAsync(type, null);
        await audit.LogAsync(AuditCategory.Settings, "mail.template.reset", $"Alert email \"{type}\" back to the normal text", null, actorName: User.Identity?.Name, actorRole: "Admin", actorUserId: User.UserId());
        return Ok(new { message = "Back to the normal email." });
    }

    /// <summary>Preview with an unsaved template (the editor).</summary>
    [HttpPost("{type}/preview")]
    public Task<IActionResult> PreviewDraft(string type, AlertPreviewRequest req) => Build(type, req.Template ?? new AlertTemplate());

    /// <summary>The email as it is sent: the latest one of this type (its real text), else a sample.</summary>
    [HttpGet("{type}/preview")]
    public Task<IActionResult> Preview(string type) => Build(type, null);

    private async Task<IActionResult> Build(string type, AlertTemplate? draft)
    {
        var def = AlertCatalog.Find(type);
        var q = db.Notifications.AsNoTracking().Include(n => n.User).Where(n => n.Type == type || (type.EndsWith(".*") && n.Type.StartsWith(type.Substring(0, type.Length - 1))));
        var last = await q.OrderByDescending(n => n.Id).FirstOrDefaultAsync();
        string first = last?.User.FirstName ?? "Priya", agency = last?.User.AgencyName ?? "Skyline Travels", title = last?.Title ?? def?.Label ?? type,
            message = last?.Message ?? $"This is how the \"{def?.Label ?? type}\" email looks. The real one carries the details of what happened.";
        var link = last?.Link ?? "/app";
        var kind = last?.Type ?? type.TrimEnd('*', '.');
        var url = BaseUrl.Length > 0 ? BaseUrl + link : "http://localhost:5082" + link;
        var (subject, body) = MailTemplates.Email(kind, first, agency, title, message, null, url, draft);
        var m = new OutgoingMessage("email", "preview@example.com", subject, body, Kind: kind);
        var html = EmailLayout.For(m, BaseUrl, null, draft);
        var wa = MailTemplates.WhatsApp(kind, first, agency, title, message, url, draft);
        return Ok(new { subject = m.Subject, html, real = last != null, at = last?.CreatedAt, whatsApp = wa });
    }
}

/// <summary>
/// Alert email templates per alert type (owner, 28 Nov 2026: "edit the row templates"; chose subject + heading + intro / closing text, the
/// whole body, badge / button colour and the WhatsApp text). Empty fields = the normal email. Placeholders: {name} (first name), {agency},
/// {title} (the alert's own title), {message} (its own text), {details} (its detail lines), {link} (the address of the button), {date}.
/// Stored one per alert in SiteSettings `mail.tpl.{type}`; loaded with the email rules (MailService.LoadAsync).
/// </summary>
public class AlertTemplate
{
    public string? Subject { get; set; }
    public string? Heading { get; set; }
    public string? Badge { get; set; }
    public string? Intro { get; set; }
    public string? Outro { get; set; }
    /// <summary>The whole email text instead of the normal one (greeting, message, details stay available as placeholders).</summary>
    public string? Body { get; set; }
    public string? ButtonText { get; set; }
    /// <summary>good (green) / warn (amber) / bad (red) / brand (brand blue); null = the normal colour.</summary>
    public string? Tone { get; set; }
    /// <summary>The WhatsApp message text (sent as the template's message variable; the NEXA template itself is approved in NEXA).</summary>
    public string? WaText { get; set; }
}

public static class MailTemplates
{
    public static volatile Dictionary<string, AlertTemplate> All = new();
    public static readonly string[] Tones = ["good", "warn", "bad", "brand"];
    public static AlertTemplate? Get(string? type) =>
        type == null ? null : All.TryGetValue(type, out var t) ? t : All.Where(kv => kv.Key.EndsWith(".*") && type.StartsWith(kv.Key[..^1])).Select(kv => kv.Value).FirstOrDefault();

    public static string Fill(string text, IReadOnlyDictionary<string, string> v) =>
        System.Text.RegularExpressions.Regex.Replace(text, @"\{(name|agency|title|message|details|link|date)\}", m => v.TryGetValue(m.Groups[1].Value, out var s) ? s : m.Value);

    private static Dictionary<string, string> Vars(string firstName, string agency, string title, string message, string details, string? linkUrl) => new()
    {
        ["name"] = firstName, ["agency"] = agency, ["title"] = title, ["message"] = message, ["details"] = details, ["link"] = linkUrl ?? "",
        ["date"] = AgencyTime.Format(DateTime.UtcNow, "Asia/Kolkata", "dd MMM yyyy"),
    };

    /// <summary>Subject and plain-text body of an alert email, with the template of its type when there is one.</summary>
    public static (string Subject, string Body) Email(string? type, string firstName, string agency, string title, string message,
        IReadOnlyList<EmailFact>? facts, string? linkUrl, AlertTemplate? draft = null)
    {
        var t = draft ?? Get(type);
        var details = facts is { Count: > 0 } ? string.Join("\n", facts.Select(f => $"{f.Label}: {f.Value}")) : "";
        var v = Vars(firstName, agency, title, message, details, linkUrl);
        var subject = (t?.Subject is { Length: > 0 } s ? Fill(s, v) : title) + " | Marketplace4Travel";
        string body;
        if (t?.Body is { Length: > 0 } b)
        {
            body = Fill(b, v).Trim();
            if (linkUrl != null && !b.Contains("{link}")) body += $"\n\nOpen: {linkUrl}";
        }
        else
        {
            body = $"Hello {firstName},\n\n" + (t?.Intro is { Length: > 0 } i ? Fill(i, v) + "\n\n" : "") + message + "\n\n" +
                   (details.Length > 0 ? details + "\n\n" : "") + (t?.Outro is { Length: > 0 } o ? Fill(o, v) + "\n\n" : "") +
                   (linkUrl != null ? $"Open: {linkUrl}\n\n" : "") + "Team Marketplace4Travel";
        }
        return (subject, body);
    }

    /// <summary>The WhatsApp message text (one line) for an alert.</summary>
    public static string WhatsApp(string? type, string firstName, string agency, string title, string message, string? linkUrl, AlertTemplate? draft = null)
    {
        var t = draft ?? Get(type);
        if (t?.WaText is not { Length: > 0 } w) return message;
        return System.Text.RegularExpressions.Regex.Replace(Fill(w, Vars(firstName, agency, title, message, "", linkUrl)), @"\s*\n\s*", " ").Trim();
    }

    /// <summary>Heading, badge, button text and colour over the email design.</summary>
    public static EmailLayout.Content Apply(EmailLayout.Content c, string? type, AlertTemplate? draft = null)
    {
        var t = draft ?? Get(type);
        if (t == null) return c;
        if (t.Heading is { Length: > 0 } h) c = c with { Title = h };
        if (t.Badge is { Length: > 0 } bd) c = c with { Badge = bd };
        if (t.ButtonText is { Length: > 0 } bt && c.ButtonUrl != null) c = c with { ButtonText = bt };
        if (t.Tone is { Length: > 0 } tone) c = c with { Tone = tone == "brand" ? null : tone };
        return c;
    }
}
