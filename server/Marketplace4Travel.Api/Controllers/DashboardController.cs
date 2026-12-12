using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Marketplace4Travel.Api.Infrastructure;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Controllers;

[ApiController]
[Authorize]
[Route("api/dashboard")]
public class DashboardController(AppDbContext db, MarketService market) : ControllerBase
{
    [HttpGet]
    public async Task<IActionResult> Get()
    {
        var me = User.UserId();
        var today = DateTime.UtcNow.Date;

        // Money is summed in memory because SQLite can't aggregate decimals on the server.
        var purchases = await db.Bookings.Where(b => b.BuyerId == me && b.Source == BookingSource.Network && b.Status == BookingStatus.Confirmed)
            .Select(b => b.TotalAmount).ToListAsync();
        var sales = await db.Bookings.Where(b => b.SellerId == me && b.Source == BookingSource.Network && b.Status == BookingStatus.Confirmed)
            .Select(b => new { b.TotalAmount, b.UnitMarkup, b.Quantity }).ToListAsync();
        var asBuyer = await db.Connections.Where(c => c.BuyerId == me && c.Status == ConnectionStatus.Accepted)
            .Select(c => new { c.CreditLimit, c.CreditUsed }).ToListAsync();
        var asSeller = await db.Connections.Where(c => c.SellerId == me && c.Status == ConnectionStatus.Accepted)
            .Select(c => c.CreditUsed).ToListAsync();

        // Stock alerts: my own listings that are sold out or at/below their low-stock level.
        var mine = await db.Inventories.Include(i => i.Rates)
            .Where(i => i.SellerId == me && i.RootInventoryId == null && (i.Status == InventoryStatus.Active || i.Status == InventoryStatus.SoldOut))
            .ToListAsync();
        var stockAlerts = mine.Where(StockRules.NeedsAttention)
            .Select(i => new StockAlertDto(i.Id, i.Title, i.Category, i.AvailableQuantity, i.TotalQuantity, i.Unit, i.Status,
                i.UseRateCalendar ? StockRules.LowDates(i).Count : 0, i.UseRateCalendar))
            .OrderBy(a => a.Available).Take(8).ToList();

        var recent = await db.Bookings.Include(b => b.Inventory).Include(b => b.Buyer).Include(b => b.Seller)
            .Where(b => b.BuyerId == me || b.SellerId == me).OrderByDescending(b => b.Id).Take(8).ToListAsync();

        return Ok(new
        {
            marketplaceListings = await market.VisibleTo(me, await market.MarketOf(me)).CountAsync(),
            myInventory = await db.Inventories.CountAsync(i => i.SellerId == me && i.SupplierConnectionId == null && i.IssuedForId == null),
            myActiveInventory = await db.Inventories.CountAsync(i => i.SellerId == me && i.Status == InventoryStatus.Active),
            upcomingTrips = await db.Bookings.CountAsync(b => b.BuyerId == me && b.Status == BookingStatus.Confirmed && b.TravelDate >= today),
            pendingSales = await db.Bookings.CountAsync(b => b.SellerId == me && b.Source == BookingSource.Network && b.Status == BookingStatus.Pending),
            cancellationRequests = await db.Bookings.CountAsync(b => b.SellerId == me && b.CancellationRequested),
            pendingHandshakes = await db.Connections.CountAsync(c => c.Status == ConnectionStatus.Pending &&
                ((!c.InitiatedBySeller && c.SellerId == me) || (c.InitiatedBySeller && c.BuyerId == me))),
            paymentsDue = await db.Bookings.CountAsync(b => b.BuyerId == me && b.PaymentStatus == BookingPaymentStatus.Requested
                && b.Status != BookingStatus.Cancelled && b.Status != BookingStatus.Rejected),
            suppliers = asBuyer.Count,
            buyers = asSeller.Count,
            purchaseValue = purchases.Sum(),
            salesValue = sales.Sum(s => s.TotalAmount),
            markupEarned = sales.Sum(s => s.UnitMarkup * s.Quantity),
            creditAvailable = asBuyer.Sum(c => c.CreditLimit - c.CreditUsed),
            creditUsed = asBuyer.Sum(c => c.CreditUsed),
            receivables = asSeller.Sum(),
            stockAlerts,
            recentBookings = recent.Select(b => BookingDto.From(b, me))
        });
    }
}

[ApiController]
[Route("api/support")]
public class SupportController(AppDbContext db, NotificationService notify, CustomerBadgeService badges) : ControllerBase
{
    [Authorize]
    [HttpGet("tickets")]
    public async Task<ActionResult<List<TicketDto>>> Mine()
    {
        var me = User.UserId();
        var list = await db.SupportTickets.Include(t => t.User).Where(t => t.UserId == me).OrderByDescending(t => t.Id).ToListAsync();
        return list.Select(TicketDto.From).ToList();
    }

    [Authorize]
    [HttpPost("tickets")]
    public async Task<ActionResult<TicketDto>> Create(TicketRequest req)
    {
        if (string.IsNullOrWhiteSpace(req.Subject) || string.IsNullOrWhiteSpace(req.Message))
            throw new AppException("Subject and message are required.");
        var me = await db.Users.FindAsync(User.UserId()) ?? throw new AppException("Not found", 404);
        var t = new SupportTicket { UserId = me.Id, User = me, Subject = req.Subject.Trim(), Message = req.Message.Trim(), BookingReference = req.BookingReference?.Trim() };
        db.SupportTickets.Add(t);
        var premium = CustomerBadgeService.Label((await badges.MapAsync()).Map.GetValueOrDefault(me.Id));
        await notify.NotifyAdminsAsync("support.ticket", premium != null ? $"New support ticket ({premium})" : "New support ticket", $"{(premium != null ? $"★ {premium} · " : "")}{me.AgencyName}: {t.Subject}", "/admin/support");
        await db.SaveChangesAsync();
        if (premium != null) await badges.AlertManagerAsync(notify, me.Id, $"support ticket #{t.Id}", t.Subject, "/admin/support");
        // Support answers from MP4's help (RAG, 30 Nov 2026): when the help covers the question the ticket gets an answer at once; it stays open
        // for MP4 support, who can replace the reply.
        var kb = HttpContext.RequestServices.GetRequiredService<KnowledgeService>();
        if ((await kb.SettingsAsync()).Tickets)
        {
            try
            {
                var a = await kb.AnswerAsync($"{t.Subject}\n{t.Message}", "agency", "ticket", me.Id, null);
                if (a.Confident)
                {
                    t.Reply = $"{(await AssistantProfiles.GetAsync(db)).Name}, MP4 assistant (automatic answer from our help):\n{a.Answer}" + (a.Sources.Count > 0 ? $"\n\nFrom: {string.Join(" · ", a.Sources.Select(x => x.Title))}" : "") +
                        "\n\nYour ticket stays open: MP4 support will follow up if you need more help.";
                    await notify.NotifyAsync(me.Id, "support.reply", "Answer to your support ticket", $"#{t.Id} {t.Subject}: answered from our help.", "/app/support");
                    await db.SaveChangesAsync();
                }
            }
            catch { /* MP4 support answers as before */ }
        }
        return TicketDto.From(t);
    }

    [HttpPost("/api/contact")]
    [Microsoft.AspNetCore.RateLimiting.EnableRateLimiting("auth")]
    public async Task<IActionResult> Contact(ContactRequest req)
    {
        if (string.IsNullOrWhiteSpace(req.Name) || string.IsNullOrWhiteSpace(req.Email) || string.IsNullOrWhiteSpace(req.Message))
            throw new AppException("Name, email and message are required.");
        db.ContactMessages.Add(new ContactMessage { Name = req.Name.Trim(), Email = req.Email.Trim(), Phone = req.Phone?.Trim(), Message = req.Message.Trim() });
        await notify.NotifyAdminsAsync("contact.message", "New website enquiry", $"{req.Name.Trim()} ({req.Email.Trim()})", "/admin/support");
        await db.SaveChangesAsync();
        return Ok(new { message = "Thank you. Our team will get back to you shortly." });
    }
}
