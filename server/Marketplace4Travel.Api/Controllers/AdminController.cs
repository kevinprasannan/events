using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Marketplace4Travel.Api.Infrastructure;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Controllers;

[ApiController]
[Authorize(Roles = nameof(UserRole.Admin))]
[Route("api/admin")]
public class AdminController(AppDbContext db, NotificationService notify) : ControllerBase
{
    /// <summary>
    /// Network map (view only): every agency, who is connected with whom (handshake / my agent, accepted or pending)
    /// and the portal sub-agents under each agency.
    /// </summary>
    [HttpGet("network")]
    public async Task<IActionResult> Network()
    {
        var agencies = await db.Users.AsNoTracking().Where(u => u.Role == UserRole.Agent)
            .Select(u => new { id = u.Id, name = u.AgencyName, plan = u.Plan, market = u.MarketCode, status = u.Status, city = u.City }).ToListAsync();
        var links = await db.Connections.AsNoTracking().Where(c => c.Status == ConnectionStatus.Accepted || c.Status == ConnectionStatus.Pending)
            .Select(c => new { seller = c.SellerId, buyer = c.BuyerId, kind = c.Kind, status = c.Status, credit = c.CreditLimit }).ToListAsync();
        var subAgents = await db.PortalCustomers.AsNoTracking().Where(c => c.Status != PortalCustomerStatus.Blocked)
            .Select(c => new { id = c.Id, name = c.Company ?? c.Name, owner = c.Portal.OwnerId, status = c.Status }).ToListAsync();
        return Ok(new { agencies, links, subAgents });
    }

    /// <summary>
    /// Inventory map (view only): listings counted by place and product. The place is where the product is: departure for flights,
    /// buses, cars, cruises and helicopters; destination for holidays; the visa country for visas; else the city. The browser maps places.
    /// </summary>
    [HttpGet("inventory-map")]
    public async Task<IActionResult> InventoryMap()
    {
        var rows = await db.Inventories.AsNoTracking().Where(i => i.SourceInventoryId == null && i.SupplierConnectionId == null && i.IssuedForId == null && Products.On.Contains(i.Category))
            .Select(i => new { i.Category, i.Status, i.Origin, i.Destination, i.VisaJson, i.AttributesJson, Market = i.Seller.MarketCode, i.SellerId, i.Visibility }).ToListAsync();
        string? Clean(string? s) => string.IsNullOrWhiteSpace(s) ? null : System.Text.RegularExpressions.Regex.Replace(s, @"\s*\([^)]*\)", "").Split('→', '|', ',')[0].Trim();
        var places = rows.Select(r =>
        {
            string? place, country = null;
            if (r.Category == InventoryCategory.Visa)
            {
                country = Visas.Parse(r.VisaJson)?.Country ?? (Json.ParseObject(r.AttributesJson) as System.Text.Json.Nodes.JsonObject)?["country"]?.ToString() ?? r.Origin;
                place = null;
            }
            else if (r.Category == InventoryCategory.Holidays) place = Clean(r.Destination) ?? Clean(r.Origin);
            else place = Clean(r.Origin) ?? Clean(r.Destination);
            return new { place, country, r.Market, category = r.Category.ToString(), active = r.Status == InventoryStatus.Active, marketplace = r.Visibility == Visibility.Marketplace, r.SellerId };
        });
        var grouped = places.GroupBy(x => (x.place, x.country, x.Market, x.category))
            .Select(g => new { g.Key.place, g.Key.country, market = g.Key.Market, g.Key.category, total = g.Count(), active = g.Count(x => x.active), marketplace = g.Count(x => x.active && x.marketplace), suppliers = g.Select(x => x.SellerId).Distinct().Count() })
            .OrderByDescending(x => x.total).ToList();
        return Ok(grouped);
    }

    /// <summary>Sample activity between the demo agencies, so every screen has something to check (test servers).</summary>
    [HttpGet("demo-activity")]
    public async Task<IActionResult> DemoActivityStatus([FromServices] DemoActivity demo) =>
        Ok(new { added = await demo.AlreadyAsync(), demoAgencies = await db.Users.CountAsync(u => u.Email.EndsWith("@demo.m4t")) });

    [HttpPost("demo-activity")]
    public async Task<DemoActivityResult> DemoActivityRun([FromServices] DemoActivity demo) => await demo.RunAsync();

    /// <summary>Showcase data (test servers): more agencies, packages and activity so every screen looks full. Once per database.</summary>
    [HttpGet("showcase-data")]
    public async Task<IActionResult> ShowcaseStatus([FromServices] ShowcaseData showcase) =>
        Ok(new { added = await showcase.AlreadyAsync(), agencies = await db.Users.CountAsync(u => u.Email.EndsWith(ShowcaseData.Domain)) });

    [HttpPost("showcase-data")]
    public async Task<IActionResult> ShowcaseRun([FromServices] ShowcaseData showcase) => Ok(new { done = await showcase.RunAsync() });

    /// <summary>CRM sample enquiries for the test agencies (test servers). Once per database.</summary>
    [HttpGet("crm-sample")]
    public async Task<IActionResult> CrmSampleStatus([FromServices] CrmSampleData sample) => Ok(new { added = await sample.AlreadyAsync() });

    [HttpPost("crm-sample")]
    public async Task<IActionResult> CrmSampleRun([FromServices] CrmSampleData sample) => Ok(new { done = await sample.RunAsync() });

    [HttpGet("stats")]
    public async Task<IActionResult> Stats()
    {
        var bookingValues = await db.Bookings.Where(b => b.Status == BookingStatus.Confirmed && b.Source == BookingSource.Network)
            .Select(b => b.TotalAmount).ToListAsync();
        var plans = await db.Users.Where(u => u.Role == UserRole.Agent).GroupBy(u => u.Plan)
            .Select(g => new { plan = g.Key, count = g.Count() }).ToListAsync();
        var categories = await db.Inventories.Where(i => i.SupplierConnectionId == null && Products.On.Contains(i.Category)).GroupBy(i => i.Category)
            .Select(g => new { category = g.Key, count = g.Count() }).ToListAsync();

        return Ok(new
        {
            agents = await db.Users.CountAsync(u => u.Role == UserRole.Agent),
            pendingAgents = await db.Users.CountAsync(u => u.Status == AccountStatus.Pending),
            inventory = await db.Inventories.CountAsync(i => i.SupplierConnectionId == null),
            marketplaceInventory = await db.Inventories.CountAsync(i => i.Visibility == Visibility.Marketplace && i.Status == InventoryStatus.Active),
            bookings = await db.Bookings.CountAsync(),
            networkBookingValue = bookingValues.Sum(),
            connections = await db.Connections.CountAsync(c => c.Status == ConnectionStatus.Accepted),
            pendingPlanRequests = await db.PlanRequests.CountAsync(r => r.Status == RequestStatus.Pending),
            openTickets = await db.SupportTickets.CountAsync(t => t.Status == RequestStatus.Pending),
            plans,
            categories
        });
    }

    [HttpGet("users")]
    public async Task<ActionResult<PagedResult<UserDto>>> Users([FromQuery] string? q, [FromQuery] AccountStatus? status,
        [FromQuery] PlanTier? plan, [FromQuery] int page = 1, [FromQuery] int pageSize = 50, [FromQuery] string? manager = null, [FromQuery] string? source = null)
    {
        // Agents only: admin team members are managed under Admin Team.
        var query = db.Users.Where(u => u.Role == UserRole.Agent);
        if (status.HasValue) query = query.Where(u => u.Status == status);
        if (plan.HasValue) query = query.Where(u => u.Plan == plan);
        // Account manager: "me" = my agencies, "none" = no manager, else an admin id. Source: an option, "none" = not asked.
        if (manager == "me") { var me = User.UserId(); query = query.Where(u => u.AccountManagerId == me); }
        else if (manager == "none") query = query.Where(u => u.AccountManagerId == null);
        else if (int.TryParse(manager, out var mid) && mid > 0) query = query.Where(u => u.AccountManagerId == mid);
        if (source == "none") query = query.Where(u => u.HeardFrom == null);
        else if (!string.IsNullOrWhiteSpace(source)) query = query.Where(u => u.HeardFrom == source);
        if (!string.IsNullOrWhiteSpace(q))
        {
            var t = q.Trim().ToLowerInvariant();
            query = query.Where(u => u.Email.Contains(t) || u.Phone.Contains(t) || u.AgencyName.ToLower().Contains(t) ||
                                     u.FirstName.ToLower().Contains(t) || u.LastName.ToLower().Contains(t));
        }
        var total = await query.CountAsync();
        pageSize = Math.Clamp(pageSize, 10, 200);
        var items = await query.OrderByDescending(u => u.Id).Skip((Math.Max(page, 1) - 1) * pageSize).Take(pageSize).ToListAsync();
        return new PagedResult<UserDto>(items.Select(UserDto.From).ToList(), total, page, pageSize);
    }

    [HttpPut("users/{id:int}")]
    public async Task<ActionResult<UserDto>> UpdateUser(int id, AdminUserUpdate req)
    {
        var u = await db.Users.FindAsync(id) ?? throw new AppException("Not found", 404);
        // Admin accounts are changed only under Admin Team (Super admins), never from the Agents page.
        if (u.Role == UserRole.Admin) throw new AppException("This is an admin team account. Manage it under Admin Team.", 403);
        // Plans are money: Support admins can approve / suspend accounts but not change plans.
        if ((req.Plan.HasValue || req.PlanExpiresAt.HasValue) &&
            await db.Users.Where(x => x.Id == User.UserId()).Select(x => x.AdminRole).FirstOrDefaultAsync() is AdminRole.Support or AdminRole.ReadOnly)
            throw new AppException("Only Super admins and Finance can change plans.", 403);
        if (u.Id == User.UserId() && req.Status is AccountStatus.Suspended) throw new AppException("You can't suspend yourself.");
        var reason = string.IsNullOrWhiteSpace(req.Reason) ? null : req.Reason.Trim()[..Math.Min(500, req.Reason.Trim().Length)];
        var suspended = req.Status == AccountStatus.Suspended && u.Status != AccountStatus.Suspended;
        if (suspended && reason == null) throw new AppException("Give the reason for suspending; the agency is told.");
        var reactivated = req.Status == AccountStatus.Active && u.Status == AccountStatus.Suspended;
        var activated = req.Status == AccountStatus.Active && u.Status != AccountStatus.Active;
        if (req.Status.HasValue) u.Status = req.Status.Value; SessionCheck.Forget(HttpContext, u.Id);
        if (req.Plan.HasValue && req.Plan != u.Plan)
            await SetPlanCoreAsync(u, new AdminSetPlan(req.Plan.Value, req.PlanExpiresAt, null, null, "Changed from the agents list"));
        else if (req.PlanExpiresAt.HasValue) u.PlanExpiresAt = req.PlanExpiresAt;
        // The agency is told by email too (a suspended agency can't log in to see the bell) (24 Nov 2026).
        if (suspended)
            await notify.NotifyAsync(u.Id, "account.suspended", "Your account is suspended", $"Your Marketplace4Travel account {u.AgencyName} has been suspended. Reason: {reason}. Your listings are not visible while it is suspended. Contact support if you have questions.", null, sms: true);
        else if (reactivated)
            await notify.NotifyAsync(u.Id, "account.activated", "Your account is active again", $"Your Marketplace4Travel account {u.AgencyName} is active again.{(reason != null ? $" {reason}" : "")} You can log in now.", "/app");
        else if (activated)
        {
            // Approved (28 Nov 2026): the approval email with the login, a Log in button and a set-password link; still waiting for the email
            // check = the confirm link again (they can log in once they click it).
            var signup = HttpContext.RequestServices.GetRequiredService<SignupEmailService>();
            if (u.EmailUnconfirmed) await signup.SendConfirmAsync(u);
            else await signup.SendApprovedAsync(u);
        }
        await db.SaveChangesAsync();
        return UserDto.From(u);
    }

    /// <summary>Admin changes an agent's plan directly: any plan, valid until a chosen date, optional payment received; the agency is told.</summary>
    [HttpPost("users/{id:int}/plan")]
    public async Task<ActionResult<AdminPlanChangeResult>> SetPlan(int id, AdminSetPlan req)
    {
        var u = await db.Users.FindAsync(id) ?? throw new AppException("Not found", 404);
        if (u.Role != UserRole.Agent) throw new AppException("Plans apply to agent accounts only.");
        var r = await SetPlanCoreAsync(u, req);
        await db.SaveChangesAsync();
        return r;
    }

    private async Task<AdminPlanChangeResult> SetPlanCoreAsync(User u, AdminSetPlan req)
    {
        if (req.Paid is < 0) throw new AppException("The amount can't be negative.");
        var reason = string.IsNullOrWhiteSpace(req.Note) ? throw new AppException("Give a reason for the plan change. It goes to the agency and the audit log.") : req.Note.Trim();
        var admin = await db.Users.AsNoTracking().Where(x => x.Id == User.UserId()).Select(x => x.FirstName + " " + x.LastName).FirstOrDefaultAsync() ?? "Admin";
        var pay = (req.Paid is > 0 ? $", payment received {req.Paid:0.##}" : ", no payment") + (req.Reference is { Length: > 0 } rf ? $" (ref {rf.Trim()})" : "");
        var source = $"Set by admin ({admin.Trim()}){pay}: {reason}";
        if (source.Length > 480) source = source[..480];
        HttpContext.Items[AuditInterceptor.PlanReasonKey] = source; // shown on the plan entry in the audit log
        var subs = HttpContext.RequestServices.GetRequiredService<Subscriptions>();
        var (old, now, until, paused, restored) = await subs.AdminSetPlanAsync(u, req.Plan, req.ValidUntil, req.Paid ?? 0, source);
        var name = PlanRules.Name(now);
        var change = old == now ? "renewed" : now > old ? "upgraded" : "changed";
        var msg = now == PlanTier.Basic
            ? $"An administrator changed your plan from {PlanRules.Name(old)} to Basic (buy only)." + (paused > 0 ? $" {paused} listing(s) are paused, not deleted: they come back when you move to a selling plan." : "")
            : $"Your plan has been {change} to {name}, valid until {until:dd MMM yyyy}." + (restored > 0 ? $" {restored} paused listing(s) are active again." : "") + (paused > 0 ? $" {paused} listing(s) shared beyond what {name} allows are paused." : "");
        msg += " Reason: " + reason;
        // Critical change: the agency is always told (in-app, email, SMS).
        await notify.NotifyAsync(u.Id, "plan.changed", now == PlanTier.Basic ? "Your plan is now Basic" : $"Your plan is now {name}", msg, "/app/plans", sms: true);
        return new AdminPlanChangeResult(UserDto.From(u), PlanRules.Name(old), name, until, paused, restored, true, msg);
    }

    /// <summary>The agency's plan changes from the audit log (every source: admin, online, approval, expiry).</summary>
    [HttpGet("users/{id:int}/plan-history")]
    public async Task<List<PlanHistoryDto>> PlanHistory(int id)
    {
        var rows = await db.AuditLogs.AsNoTracking().Where(a => a.OwnerUserId == id && (a.Action == "plan.changed" || a.Action == "plan.renewed"))
            .OrderByDescending(a => a.Id).Take(20).ToListAsync();
        return rows.Select(a =>
        {
            var ch = Json.Deserialize<List<AuditChange>>(a.ChangesJson) ?? [];
            string? F(string f) => ch.FirstOrDefault(c => c.Field == f)?.New;
            return new PlanHistoryDto(a.At, a.Title, a.ActorName ?? "System", a.ActorRole ?? "", F("PlanExpiresAt"), F("Reason"), a.Severity.ToString());
        }).ToList();
    }

    [HttpGet("plan-requests")]
    public async Task<ActionResult<List<PlanRequestDto>>> PlanRequests([FromQuery] RequestStatus? status)
    {
        var q = db.PlanRequests.Include(r => r.User).AsQueryable();
        if (status.HasValue) q = q.Where(r => r.Status == status);
        var list = await q.OrderByDescending(r => r.Id).Take(300).ToListAsync();
        return list.Select(PlanRequestDto.From).ToList();
    }

    [HttpPost("plan-requests/{id:int}/decide")]
    public async Task<ActionResult<PlanRequestDto>> DecidePlan(int id, AdminDecision req)
    {
        var r = await db.PlanRequests.Include(x => x.User).FirstOrDefaultAsync(x => x.Id == id) ?? throw new AppException("Not found", 404);
        if (r.Status != RequestStatus.Pending) throw new AppException("Already processed.");
        r.Status = req.Approve ? RequestStatus.Approved : RequestStatus.Rejected;
        r.AdminNote = req.Note?.Trim();
        r.ProcessedAt = DateTime.UtcNow;
        if (req.Approve)
        {
            var subs = HttpContext.RequestServices.GetRequiredService<Subscriptions>();
            var quote = await subs.QuoteAsync(r.User, r.RequestedPlan, r.Cycle);
            await subs.ApplyPlanAsync(r.User, r.RequestedPlan, quote?.PayNow ?? 0, null, $"Offline, approved by admin{(r.PaymentReference != null ? $" (ref {r.PaymentReference})" : "")}", r.Cycle);
        }
        var plan = PlanRules.Name(r.RequestedPlan);
        var note = r.AdminNote != null ? " Note: " + r.AdminNote : "";
        if (req.Approve)
            await notify.NotifyAsync(r.UserId, "plan.approved", $"You're now on {plan}", $"Your plan has been upgraded to {plan}, valid for one {Subscriptions.CycleWord(r.Cycle)} (until {r.User.PlanExpiresAt:dd MMM yyyy}).{note}", "/app/plans");
        else
            await notify.NotifyAsync(r.UserId, "plan.rejected", "Plan request not approved", $"Your request for {plan} was not approved.{note}", "/app/plans");
        await db.SaveChangesAsync();
        return PlanRequestDto.From(r);
    }

    [HttpGet("inventory")]
    public async Task<IActionResult> Inventory([FromQuery] string? q, [FromQuery] InventoryCategory? category)
    {
        var query = db.Inventories.Include(i => i.Seller).Where(i => i.SupplierConnectionId == null && i.IssuedForId == null && Products.On.Contains(i.Category));
        if (category.HasValue) query = query.Where(i => i.Category == category);
        if (!string.IsNullOrWhiteSpace(q)) query = query.Where(i => i.Title.ToLower().Contains(q.ToLower()) || i.Seller.AgencyName.ToLower().Contains(q.ToLower()));
        var list = await query.OrderByDescending(i => i.Id).Take(300).ToListAsync();
        return Ok(list.Select(i => new
        {
            i.Id, i.Category, i.Title, i.Origin, i.Destination, i.StartDate, i.NetPrice, i.Currency,
            i.TotalQuantity, i.AvailableQuantity, i.Visibility, i.BookingMode, i.Status, i.CreatedAt,
            seller = AgentSummary.From(i.Seller)
        }));
    }

    [HttpPatch("inventory/{id:int}/status")]
    public async Task<IActionResult> SetInventoryStatus(int id, InventoryStatusRequest req)
    {
        var i = await db.Inventories.FindAsync(id) ?? throw new AppException("Not found", 404);
        var old = i.Status;
        if (old == req.Status) return NoContent();
        var reason = string.IsNullOrWhiteSpace(req.Reason) ? null : req.Reason.Trim()[..Math.Min(500, req.Reason.Trim().Length)];
        // Taking a listing off sale needs a reason; the seller is always told (24 Nov 2026: "admin blocked ... but it's not notified to agency").
        if (req.Status != InventoryStatus.Active && reason == null) throw new AppException("Give the reason; the agency is told.");
        i.Status = req.Status;
        var what = req.Status switch
        {
            InventoryStatus.Active => "is back on sale",
            InventoryStatus.Paused => "was paused (taken off sale)",
            InventoryStatus.Draft => "was moved to drafts (taken off sale)",
            InventoryStatus.SoldOut => "was marked sold out",
            _ => "was marked expired",
        };
        await notify.NotifyAsync(i.SellerId, "account.listing", req.Status == InventoryStatus.Active ? "Listing back on sale" : "Listing taken off sale by Marketplace4Travel",
            $"Your listing \"{i.Title}\" {what} by Marketplace4Travel.{(reason != null ? $" Reason: {reason}" : "")}", $"/app/inventory/{i.Id}/edit");
        await db.SaveChangesAsync();
        return NoContent();
    }

    [HttpGet("bookings")]
    public async Task<IActionResult> Bookings([FromQuery] string? q, [FromQuery] BookingStatus? status)
    {
        var query = db.Bookings.Include(b => b.Inventory).Include(b => b.Buyer).Include(b => b.Seller).AsQueryable();
        if (status.HasValue) query = query.Where(b => b.Status == status);
        if (!string.IsNullOrWhiteSpace(q)) query = query.Where(b => b.Reference.ToLower().Contains(q.ToLower()) || b.Inventory.Title.ToLower().Contains(q.ToLower()));
        var list = await query.OrderByDescending(b => b.Id).Take(300).ToListAsync();
        // The admin sees everything, so map with the seller as the viewer to include the net and markup split.
        return Ok(list.Select(b => BookingDto.From(b, b.SellerId)));
    }

    [HttpGet("tickets")]
    public async Task<ActionResult<List<TicketDto>>> Tickets()
    {
        var list = await db.SupportTickets.Include(t => t.User).OrderBy(t => t.Status).ThenByDescending(t => t.Id).Take(300).ToListAsync();
        // Premium / VIP agencies first among the open tickets (badge setting "support first").
        var (bs, bm) = await HttpContext.RequestServices.GetRequiredService<CustomerBadgeService>().MapAsync();
        if (bs.SupportFirst) list = [.. list.OrderBy(t => t.Status).ThenByDescending(t => t.Status == RequestStatus.Pending && bm.ContainsKey(t.UserId)).ThenByDescending(t => t.Id)];
        return list.Select(TicketDto.From).ToList();
    }

    [HttpPost("tickets/{id:int}/reply")]
    public async Task<ActionResult<TicketDto>> Reply(int id, TicketReply req)
    {
        var t = await db.SupportTickets.Include(x => x.User).FirstOrDefaultAsync(x => x.Id == id) ?? throw new AppException("Not found", 404);
        t.Reply = req.Reply.Trim();
        if (req.Close) t.Status = RequestStatus.Approved;
        await notify.NotifyAsync(t.UserId, "support.reply", "Support replied to your ticket", $"#{t.Id} {t.Subject}: {t.Reply}", "/app/support");
        await db.SaveChangesAsync();
        return TicketDto.From(t);
    }

    // ---------- Plan pricing ----------

    [HttpGet("plan-prices")]
    public async Task<ActionResult<List<PlanPriceDto>>> PlanPrices()
    {
        var prices = await db.PlanPrices.ToDictionaryAsync(p => p.Tier);
        return PlanCatalog.All.Select(p => new PlanPriceDto(p.Tier, p.Name, prices.GetValueOrDefault(p.Tier)?.AmountPerYear ?? 0, prices.GetValueOrDefault(p.Tier)?.AmountPerMonth ?? 0)).ToList();
    }

    [HttpPut("plan-prices")]
    public async Task<ActionResult<List<PlanPriceDto>>> SetPlanPrices(PlanPriceUpdate req)
    {
        foreach (var p in req.Prices)
        {
            if (p.AmountPerYear < 0 || p.AmountPerMonth < 0) throw new AppException("Price can't be negative.");
            var row = await db.PlanPrices.FindAsync(p.Tier);
            if (row == null) db.PlanPrices.Add(new PlanPrice { Tier = p.Tier, AmountPerYear = p.AmountPerYear, AmountPerMonth = p.AmountPerMonth });
            else { row.AmountPerYear = p.AmountPerYear; row.AmountPerMonth = p.AmountPerMonth; row.UpdatedAt = DateTime.UtcNow; }
        }
        await db.SaveChangesAsync();
        return await PlanPrices();
    }

    [HttpGet("payments")]
    public async Task<ActionResult<List<PaymentDto>>> Payments([FromQuery] PaymentPurpose? purpose, [FromQuery] PayoutStatus? payout, [FromQuery] bool attempts = false)
    {
        var q = db.Payments.Include(p => p.User).Include(p => p.Connection).ThenInclude(c => c!.Seller)
            .Include(p => p.Booking).ThenInclude(b => b!.Seller).AsQueryable();
        if (purpose.HasValue) q = q.Where(p => p.Purpose == purpose);
        if (payout.HasValue) q = q.Where(p => p.PayoutStatus == payout);
        // Payments started and not finished, or failed (28 Nov 2026), last 30 days, newest first.
        if (attempts) { var since = DateTime.UtcNow.AddDays(-30); q = q.Where(p => p.Status != PaymentStatus.Paid && p.CreatedAt >= since); }
        var list = await q.OrderByDescending(p => p.Id).Take(300).ToListAsync();
        return list.Select(PaymentDto.From).ToList();
    }

    /// <summary>Marks a credit settlement as paid out to the seller (bank transfer done outside the system).</summary>
    [HttpPost("payments/{id:int}/payout")]
    public async Task<ActionResult<PaymentDto>> MarkPayout(int id, PayoutRequest req)
    {
        var p = await db.Payments.Include(x => x.User).Include(x => x.Connection).ThenInclude(c => c!.Seller)
                    .Include(x => x.Booking).ThenInclude(b => b!.Seller)
                    .FirstOrDefaultAsync(x => x.Id == id) ?? throw new AppException("Not found", 404);
        if (p.PayoutStatus != PayoutStatus.Pending) throw new AppException("This payment has no pending payout.");
        if (string.IsNullOrWhiteSpace(req.Reference)) throw new AppException("Enter the bank transfer reference.");
        p.PayoutStatus = PayoutStatus.Settled;
        p.PayoutReference = req.Reference.Trim();
        p.PayoutAt = DateTime.UtcNow;
        var sellerId = p.Connection?.SellerId ?? p.Booking!.SellerId;
        await notify.NotifyAsync(sellerId, "payout.settled", "Payout sent",
            $"INR {p.Amount:N0} collected from {p.User.AgencyName} has been transferred to you. Reference: {p.PayoutReference}.", "/app/network?tab=buyers");
        await db.SaveChangesAsync();
        return PaymentDto.From(p);
    }

    [HttpGet("contacts")]
    public async Task<IActionResult> Contacts() =>
        Ok(await db.ContactMessages.OrderByDescending(c => c.Id).Take(300).ToListAsync());
}
