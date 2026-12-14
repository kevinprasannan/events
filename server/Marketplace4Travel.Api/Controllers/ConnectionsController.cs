using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Marketplace4Travel.Api.Infrastructure;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Controllers;

/// <summary>
/// The handshake. A buyer requests access to a seller, or a seller invites a buyer.
/// Once accepted, the seller sets a markup and credit limit for that buyer.
/// </summary>
[ApiController]
[Authorize]
[Route("api/connections")]
public class ConnectionsController(AppDbContext db, MarketService market, NotificationService notify, ManualPayService manual) : ControllerBase
{
    private IQueryable<Connection> WithParties => db.Connections.Include(c => c.Buyer).Include(c => c.Seller);

    /// <summary>role = "suppliers" (I am the buyer) or "buyers" (I am the seller).</summary>
    [HttpGet]
    public async Task<ActionResult<List<ConnectionDto>>> List([FromQuery] string role = "suppliers", [FromQuery] ConnectionStatus? status = null)
    {
        var me = User.UserId();
        var q = role == "buyers" ? WithParties.Where(c => c.SellerId == me) : WithParties.Where(c => c.BuyerId == me);
        if (status.HasValue) q = q.Where(c => c.Status == status);
        var list = await q.OrderByDescending(c => c.Id).ToListAsync();
        return await ToDtos(list, me);
    }

    /// <summary>Pending handshakes waiting for my answer.</summary>
    [HttpGet("inbox")]
    public async Task<ActionResult<List<ConnectionDto>>> Inbox()
    {
        var me = User.UserId();
        var list = await WithParties
            .Where(c => c.Status == ConnectionStatus.Pending &&
                        ((!c.InitiatedBySeller && c.SellerId == me) || (c.InitiatedBySeller && c.BuyerId == me)))
            .OrderByDescending(c => c.Id).ToListAsync();
        return await ToDtos(list, me);
    }

    /// <summary>Buyer asks a seller for access (the "Request only" flow).</summary>
    [HttpPost("request")]
    public async Task<ActionResult<ConnectionDto>> SendRequest(ConnectionRequest req)
    {
        if (!PlatformRole.Handshakes) throw new AppException(PlatformRole.NoHandshakes, 403);
        var me = User.UserId();
        if (req.SellerId == me) throw new AppException("You can't send a request to yourself.");
        var seller = await db.Users.FirstOrDefaultAsync(u => u.Id == req.SellerId && u.Status == AccountStatus.Active)
                     ?? throw new AppException("Seller not found.", 404);

        var existing = await db.Connections.FirstOrDefaultAsync(c => c.BuyerId == me && c.SellerId == seller.Id);
        // The listing the request is about must be the seller's own (otherwise any listing's title could be read back).
        var aboutListing = req.InventoryId is int iid && await db.Inventories.AnyAsync(i => i.Id == iid && i.SellerId == seller.Id) ? req.InventoryId : null;
        if (existing != null)
        {
            switch (existing.Status)
            {
                case ConnectionStatus.Accepted: throw new AppException("You are already connected with this seller.");
                case ConnectionStatus.Pending: throw new AppException("Your request is already pending.");
                case ConnectionStatus.Blocked: throw new AppException("This seller is not accepting requests from you.", 403);
            }
            // A rejected request can be sent again.
            existing.Status = ConnectionStatus.Pending;
            existing.InitiatedBySeller = false;
            existing.RequestMessage = req.Message?.Trim();
            existing.InventoryId = aboutListing;
            existing.CreatedAt = DateTime.UtcNow;
            existing.RespondedAt = null;
        }
        else
        {
            existing = new Connection
            {
                BuyerId = me,
                SellerId = seller.Id,
                RequestMessage = req.Message?.Trim(),
                InventoryId = aboutListing
            };
            db.Connections.Add(existing);
        }
        var requester = await db.Users.AsNoTracking().FirstAsync(u => u.Id == me);
        await notify.NotifyAsync(seller.Id, "connection.request", "New handshake request",
            $"{requester.AgencyName} ({requester.City}) wants to buy from you." + (string.IsNullOrWhiteSpace(req.Message) ? "" : $" Message: \"{req.Message.Trim()}\""),
            "/app/network", sms: true);
        await db.SaveChangesAsync();
        return await One(existing.Id, me);
    }

    /// <summary>Seller invites an agent (by email, mobile or referral code) and proposes terms.</summary>
    [HttpPost("invite")]
    public async Task<ActionResult<ConnectionDto>> Invite(InviteRequest req)
    {
        if (!PlatformRole.Handshakes) throw new AppException(PlatformRole.NoHandshakes, 403);
        var me = User.UserId();
        var seller = await db.Users.FindAsync(me) ?? throw new AppException("Not found", 404);
        if (!PlanRules.CanCreateInventory(seller.Plan))
            throw new AppException($"Inviting buyers needs the {PlanRules.Name(PlanTier.BasicPlus)} plan or higher.", 403);
        ValidateTerms(req.MarkupType, req.MarkupValue, req.CreditLimit);

        var id = (req.Identifier ?? "").Trim();
        var phone = AuthController.NormalizePhone(id);
        var lower = id.ToLowerInvariant();
        var upper = id.ToUpperInvariant();
        var buyer = await db.Users.FirstOrDefaultAsync(u =>
                        u.Status == AccountStatus.Active && u.Role == UserRole.Agent &&
                        (u.Email == lower || u.ReferralCode == upper || (phone.Length >= 8 && u.Phone == phone)))
                    ?? throw new AppException("No active agent found with that email, mobile or referral code.", 404);
        if (buyer.Id == me) throw new AppException("You can't invite yourself.");

        var c = await db.Connections.FirstOrDefaultAsync(x => x.BuyerId == buyer.Id && x.SellerId == me);
        if (c is { Status: ConnectionStatus.Accepted }) throw new AppException("This agent is already connected.");
        if (c is { Status: ConnectionStatus.Pending })
        {
            // If the buyer already asked for access, the invite counts as accepting it.
            if (!c.InitiatedBySeller)
            {
                Accept(c, req.MarkupType, req.MarkupValue, req.CreditLimit);
                c.Kind = req.Kind;
                await notify.NotifyAsync(buyer.Id, "connection.accepted", "Handshake accepted",
                    $"{seller.AgencyName} accepted your request. You can now see prices and book their inventory.", "/app/marketplace?sellerId=" + me);
                await db.SaveChangesAsync();
                return await One(c.Id, me);
            }
            throw new AppException("An invitation is already pending.");
        }

        if (c == null)
        {
            c = new Connection { BuyerId = buyer.Id, SellerId = me };
            db.Connections.Add(c);
        }
        c.Status = ConnectionStatus.Pending;
        c.InitiatedBySeller = true;
        c.Kind = req.Kind;
        c.RequestMessage = req.Message?.Trim();
        c.MarkupType = req.MarkupType;
        c.MarkupValue = req.MarkupValue;
        c.CreditLimit = req.CreditLimit;
        c.CreatedAt = DateTime.UtcNow;
        c.RespondedAt = null;
        await notify.NotifyAsync(buyer.Id, "connection.invite", "You're invited to buy from a supplier",
            $"{seller.AgencyName} ({seller.City}) invited you to buy their inventory. Accept to see prices and book.", "/app/network");
        await db.SaveChangesAsync();
        return await One(c.Id, me);
    }

    [HttpPost("{id:int}/respond")]
    public async Task<ActionResult<ConnectionDto>> Respond(int id, RespondRequest req)
    {
        var me = User.UserId();
        var c = await db.Connections.FindAsync(id) ?? throw new AppException("Not found", 404);
        if (c.Status != ConnectionStatus.Pending) throw new AppException("This request has already been answered.");
        var canRespond = c.InitiatedBySeller ? c.BuyerId == me : c.SellerId == me;
        if (!canRespond) throw new AppException("You can't respond to this request.", 403);

        if (!req.Accept)
        {
            c.Status = ConnectionStatus.Rejected;
            c.RespondedAt = DateTime.UtcNow;
        }
        else if (c.SellerId == me)
        {
            var type = req.MarkupType ?? MarkupType.Fixed;
            var value = req.MarkupValue ?? 0;
            var limit = req.CreditLimit ?? 0;
            ValidateTerms(type, value, limit);
            Accept(c, type, value, limit);
            if (req.Kind.HasValue) c.Kind = req.Kind.Value;
            // Approving an agent who came from the join link: they see the seller's "Selected agents" listings too (all products).
            if (c.RequestMessage == JoinLinkService.Note) await JoinLinkService.ShareAsync(db, me, c.BuyerId);
        }
        else
        {
            // The buyer accepts the seller's invitation and the terms the seller proposed.
            c.Status = ConnectionStatus.Accepted;
            c.RespondedAt = DateTime.UtcNow;
        }

        var responder = await db.Users.AsNoTracking().FirstAsync(u => u.Id == me);
        var other = c.SellerId == me ? c.BuyerId : c.SellerId;
        if (c.Status == ConnectionStatus.Accepted)
            await notify.NotifyAsync(other, "connection.accepted", "Handshake accepted",
                c.SellerId == me
                    ? $"{responder.AgencyName} accepted your request. You can now see prices and book their inventory."
                    : $"{responder.AgencyName} accepted your invitation and can now book your shared inventory.",
                c.SellerId == me ? $"/app/marketplace?sellerId={me}" : "/app/network?tab=buyers");
        else
            await notify.NotifyAsync(other, "connection.rejected", "Handshake declined",
                $"{responder.AgencyName} declined the handshake.", "/app/network");
        await db.SaveChangesAsync();
        return await One(id, me);
    }

    /// <summary>Seller updates the markup and credit limit for a connected buyer.</summary>
    [HttpPut("{id:int}/terms")]
    public async Task<ActionResult<ConnectionDto>> UpdateTerms(int id, TermsRequest req)
    {
        var me = User.UserId();
        var c = await db.Connections.FirstOrDefaultAsync(x => x.Id == id && x.SellerId == me) ?? throw new AppException("Not found", 404);
        ValidateTerms(req.MarkupType, req.MarkupValue, req.CreditLimit);
        var limitChanged = c.CreditLimit != req.CreditLimit;
        if (req.Kind.HasValue) c.Kind = req.Kind.Value;
        c.MarkupType = req.MarkupType;
        c.MarkupValue = req.MarkupValue;
        c.CreditLimit = req.CreditLimit;
        if (limitChanged)
        {
            var seller = await db.Users.AsNoTracking().FirstAsync(u => u.Id == me);
            await notify.NotifyAsync(c.BuyerId, "connection.terms", "Credit limit updated",
                $"{seller.AgencyName} set your credit limit to INR {req.CreditLimit:N0}.", "/app/network?tab=suppliers");
        }
        await db.SaveChangesAsync();
        return await One(id, me);
    }

    /// <summary>Seller blocks a buyer, or restores a blocked buyer.</summary>
    [HttpPost("{id:int}/block")]
    public async Task<ActionResult<ConnectionDto>> Block(int id, [FromQuery] bool unblock = false)
    {
        var me = User.UserId();
        var c = await db.Connections.FirstOrDefaultAsync(x => x.Id == id && x.SellerId == me) ?? throw new AppException("Not found", 404);
        c.Status = unblock ? ConnectionStatus.Accepted : ConnectionStatus.Blocked;
        c.RespondedAt = DateTime.UtcNow;
        await db.SaveChangesAsync();
        return await One(id, me);
    }

    /// <summary>Seller records a payment received from the buyer, which frees up credit.</summary>
    [HttpPost("{id:int}/payments")]
    public async Task<ActionResult<ConnectionDto>> RecordPayment(int id, PaymentRequest req)
    {
        var me = User.UserId();
        var c = await db.Connections.FirstOrDefaultAsync(x => x.Id == id && x.SellerId == me) ?? throw new AppException("Not found", 404);
        if (req.Amount <= 0) throw new AppException("Amount must be greater than zero.");
        if (req.Amount > AgencyAccountService.MaxPayment(c)) throw new AppException($"Amount is more than the outstanding balance ({c.CreditUsed:N2}). Switch the account to Top-up or Both to take money in advance.");
        var claim = await manual.RecordBySellerAsync(me, null, c, Math.Round(req.Amount, 2), PaymentMode.Offline, req.Reference, req.Note, req.Reason, AgencyAccountService.Picks(req.BookingIds));
        if (claim.Status == PaymentClaimStatus.Approved)
        {
            var sellerUser = await db.Users.AsNoTracking().FirstAsync(u => u.Id == me);
            await notify.NotifyAsync(c.BuyerId, "credit.payment", "Payment recorded",
                $"{sellerUser.AgencyName} recorded your payment of INR {req.Amount:N0}. Available credit: INR {c.CreditLeft:N0}.", "/app/network?tab=suppliers");
        }
        await db.SaveChangesAsync();
        return await One(id, me);
    }

    [HttpGet("{id:int}/ledger")]
    public async Task<ActionResult<List<LedgerDto>>> Ledger(int id)
    {
        var me = User.UserId();
        var c = await db.Connections.FirstOrDefaultAsync(x => x.Id == id && (x.SellerId == me || x.BuyerId == me))
                ?? throw new AppException("Not found", 404);
        var entries = await db.LedgerEntries.Include(l => l.Booking).Where(l => l.ConnectionId == c.Id)
            .OrderByDescending(l => l.Id).ToListAsync();
        return entries.Select(l => new LedgerDto(l.Id, l.Type, l.Amount, l.BalanceAfter, l.Note, l.Booking?.Reference, l.CreatedAt)).ToList();
    }

    private static void Accept(Connection c, MarkupType type, decimal value, decimal limit)
    {
        c.Status = ConnectionStatus.Accepted;
        c.MarkupType = type;
        c.MarkupValue = value;
        c.CreditLimit = limit;
        c.RespondedAt = DateTime.UtcNow;
    }

    private static void ValidateTerms(MarkupType type, decimal value, decimal limit)
    {
        if (value < 0) throw new AppException("Markup can't be negative.");
        if (type == MarkupType.Percent && value > 100) throw new AppException("Percentage markup can't be more than 100%.");
        if (limit < 0) throw new AppException("Credit limit can't be negative.");
    }

    private async Task<ConnectionDto> One(int id, int me)
    {
        var c = await WithParties.FirstAsync(x => x.Id == id);
        return (await ToDtos([c], me))[0];
    }

    private async Task<List<ConnectionDto>> ToDtos(List<Connection> list, int me)
    {
        var invIds = list.Where(c => c.InventoryId.HasValue).Select(c => c.InventoryId!.Value).Distinct().ToList();
        var titles = await db.Inventories.Where(i => invIds.Contains(i.Id)).ToDictionaryAsync(i => i.Id, i => i.Title);
        var acc = HttpContext.RequestServices.GetRequiredService<AgencyAccountService>();
        var result = new List<ConnectionDto>();
        foreach (var c in list)
        {
            var dto = ConnectionDto.From(c, me, c.InventoryId.HasValue ? titles.GetValueOrDefault(c.InventoryId.Value) : null);
            if (c.Status is ConnectionStatus.Accepted or ConnectionStatus.Blocked && c.CreditUsed > 0 && c.TermsJson != null)
            {
                var d = await acc.DueAsync(c);
                dto = dto with { Overdue = d.Overdue, NextDue = d.NextDue };
            }
            result.Add(dto);
        }
        return result;
    }
}
