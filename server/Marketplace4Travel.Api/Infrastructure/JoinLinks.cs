using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>Approve = the seller accepts each agent who joins (else connected at once with these terms).</summary>
/// <summary>ShareListings = add every agent who joins to the seller's "Selected agents" listings (all products).</summary>
public record JoinSettingsDto(bool Enabled, ConnectionKind Kind, MarkupType MarkupType, decimal MarkupValue, decimal CreditLimit, bool Approve, bool ShareListings = true);
public record JoinInfoDto(string Code, string Link, JoinSettingsDto Settings, int Joined, bool Allowed);
public record JoinPublicDto(string Code, string AgencyName, string City, string Country, bool Open);
public record JoinResultDto(string Status, string Seller, string Message);

/// <summary>
/// A seller's join link (owner, 25 Nov 2026: a hotel wants "his known agents created as buyers, create themselves, like handshake"; chose the
/// join link): `/join/{referral code}`. An agent who signs up from it, or an agent who already has an account and opens it, is connected to the
/// seller at once with the seller's default terms (My agent price, markup, credit), or sent to the seller for approval when the seller wants that.
/// </summary>
public class JoinLinkService(AppDbContext db, NotificationService notify)
{
    public const string Note = "Joined with your join link";
    private static string Key(int sellerId) => $"join.{sellerId}";
    public static JoinSettingsDto Defaults => new(true, ConnectionKind.MyAgent, MarkupType.Fixed, 0, 0, false, true);

    /// <summary>
    /// Every product, not only hotels (owner, 25 Nov 2026: "not only hotel, like this all product"): an agent who joined is added to all the
    /// seller's listings shared with "Selected agents" (any category), so they see the same products as the seller's other agents.
    /// Called when the agent is connected (at once, or when the seller approves the join).
    /// </summary>
    public static async Task<int> ShareAsync(AppDbContext db, int sellerId, int buyerId)
    {
        var raw = await db.SiteSettings.AsNoTracking().Where(s => s.Key == Key(sellerId)).Select(s => s.Value).FirstOrDefaultAsync();
        var s = (raw != null ? Json.Deserialize<JoinSettingsDto>(raw) : null) ?? Defaults;
        if (!s.ShareListings) return 0;
        var listings = await db.Inventories.Include(i => i.SelectedAgents)
            .Where(i => i.SellerId == sellerId && i.Visibility == Visibility.SelectedAgents && i.IssuedForId == null
                        && i.Status != InventoryStatus.Draft && !i.SelectedAgents.Any(a => a.AgentId == buyerId))
            .ToListAsync();
        foreach (var i in listings) i.SelectedAgents.Add(new InventorySelectedAgent { AgentId = buyerId });
        return listings.Count;
    }

    public async Task<JoinSettingsDto> SettingsAsync(int sellerId)
    {
        var v = await db.SiteSettings.AsNoTracking().Where(s => s.Key == Key(sellerId)).Select(s => s.Value).FirstOrDefaultAsync();
        return (v != null ? Json.Deserialize<JoinSettingsDto>(v) : null) ?? Defaults;
    }

    public async Task<JoinSettingsDto> SaveAsync(int sellerId, JoinSettingsDto s)
    {
        if (s.MarkupValue < 0) throw new AppException("Markup can't be negative.");
        if (s.MarkupType == MarkupType.Percent && s.MarkupValue > 100) throw new AppException("Percentage markup can't be more than 100%.");
        if (s.CreditLimit < 0 || s.CreditLimit > 1_000_000_000) throw new AppException("Check the credit limit.");
        s = s with { Kind = Enum.IsDefined(s.Kind) ? s.Kind : ConnectionKind.MyAgent, MarkupValue = Math.Round(s.MarkupValue, 2), CreditLimit = Math.Round(s.CreditLimit, 2) };
        var row = await db.SiteSettings.FirstOrDefaultAsync(x => x.Key == Key(sellerId));
        if (row == null) db.SiteSettings.Add(row = new SiteSetting { Key = Key(sellerId) });
        row.Value = Json.Serialize(s);
        await db.SaveChangesAsync();
        return s;
    }

    public async Task<JoinInfoDto> InfoAsync(int sellerId, string baseUrl)
    {
        var u = await db.Users.AsNoTracking().FirstAsync(x => x.Id == sellerId);
        var joined = await db.Connections.CountAsync(c => c.SellerId == sellerId && c.RequestMessage == Note);
        return new JoinInfoDto(u.ReferralCode, $"{baseUrl.TrimEnd('/')}/join/{u.ReferralCode}", await SettingsAsync(sellerId), joined, PlanRules.CanCreateInventory(u.Plan));
    }

    /// <summary>The seller behind a join code, when its link is open (active agency, selling plan, link switched on).</summary>
    public async Task<(User Seller, JoinSettingsDto Settings)?> OpenSellerAsync(string? code)
    {
        var c = (code ?? "").Trim().ToUpperInvariant();
        if (c.Length is < 3 or > 20) return null;
        var seller = await db.Users.AsNoTracking().FirstOrDefaultAsync(u => u.ReferralCode == c && u.Role == UserRole.Agent);
        if (seller == null || seller.Status != AccountStatus.Active || !PlanRules.CanCreateInventory(seller.Plan)) return null;
        var s = await SettingsAsync(seller.Id);
        return s.Enabled ? (seller, s) : null;
    }

    public async Task<JoinPublicDto?> PublicAsync(string code)
    {
        var c = (code ?? "").Trim().ToUpperInvariant();
        var seller = await db.Users.AsNoTracking().FirstOrDefaultAsync(u => u.ReferralCode == c && u.Role == UserRole.Agent && u.Status == AccountStatus.Active);
        if (seller == null) return null;
        return new JoinPublicDto(seller.ReferralCode, seller.AgencyName, seller.City, seller.Country, await OpenSellerAsync(c) != null);
    }

    /// <summary>Connects the agent to the seller of the join link (a new sign-up or an agent who already has an account).</summary>
    public async Task<JoinResultDto> ConnectAsync(int buyerId, string code)
    {
        if (!PlatformRole.Handshakes) throw new AppException(PlatformRole.NoHandshakes, 403);
        var open = await OpenSellerAsync(code) ?? throw new AppException("This join link is not active. Ask the agency for a new one.");
        var (seller, s) = open;
        if (seller.Id == buyerId) throw new AppException("This is your own join link: share it with your agents.");
        var buyer = await db.Users.AsNoTracking().FirstAsync(u => u.Id == buyerId);
        if (buyer.Role != UserRole.Agent) throw new AppException("Only agencies can join.", 403);
        var c = await db.Connections.FirstOrDefaultAsync(x => x.BuyerId == buyerId && x.SellerId == seller.Id);
        if (c?.Status == ConnectionStatus.Accepted) return new JoinResultDto("Accepted", seller.AgencyName, $"You are already connected to {seller.AgencyName}.");
        if (c?.Status == ConnectionStatus.Blocked) throw new AppException($"{seller.AgencyName} is not accepting you as a buyer.", 403);
        if (c == null) { c = new Connection { BuyerId = buyerId, SellerId = seller.Id }; db.Connections.Add(c); }
        c.Kind = s.Kind; c.MarkupType = s.MarkupType; c.MarkupValue = s.MarkupValue; c.CreditLimit = s.CreditLimit;
        c.InitiatedBySeller = false; c.RequestMessage = Note; c.CreatedAt = DateTime.UtcNow;
        var where = string.IsNullOrWhiteSpace(buyer.City) ? "" : $" ({buyer.City})";
        if (s.Approve)
        {
            c.Status = ConnectionStatus.Pending; c.RespondedAt = null;
            await notify.NotifyAsync(seller.Id, "connection.request", "New agent from your join link",
                $"{buyer.AgencyName}{where} joined with your join link and is waiting for your approval on Handshakes.", "/app/network", sms: true);
            await db.SaveChangesAsync();
            return new JoinResultDto("Pending", seller.AgencyName, $"Sent to {seller.AgencyName}. You can book their products as soon as they approve you.");
        }
        c.Status = ConnectionStatus.Accepted; c.RespondedAt = DateTime.UtcNow;
        await ShareAsync(db, seller.Id, buyerId);
        await notify.NotifyAsync(seller.Id, "connection.accepted", "New agent joined",
            $"{buyer.AgencyName}{where} joined with your join link and is now your {(s.Kind == ConnectionKind.MyAgent ? "agent" : "handshake buyer")}" +
            (s.CreditLimit > 0 ? $" with credit {s.CreditLimit:N0}" : "") + ". Change their terms on Handshakes.", "/app/network", email: false);
        await notify.NotifyAsync(buyerId, "connection.accepted", "Connected", $"You are connected to {seller.AgencyName}: see their prices and book on Explore.",
            $"/app/marketplace?sellerId={seller.Id}", email: false);
        await db.SaveChangesAsync();
        return new JoinResultDto("Accepted", seller.AgencyName, $"You are connected to {seller.AgencyName}. Their products are on your Explore page.");
    }
}

[ApiController]
[Route("api/join")]
public class JoinController(JoinLinkService svc, IConfiguration config) : ControllerBase
{
    [HttpGet("{code}"), AllowAnonymous]
    public async Task<ActionResult<JoinPublicDto>> Public(string code) => await svc.PublicAsync(code) is { } d ? d : NotFound(new { message = "This join link is not valid." });

    [HttpPost("{code}"), Authorize]
    public Task<JoinResultDto> Connect(string code) => svc.ConnectAsync(User.UserId(), code);

    [HttpGet("mine"), Authorize]
    public Task<JoinInfoDto> Mine() => svc.InfoAsync(User.UserId(), BaseUrl());

    [HttpPut("mine"), Authorize]
    public async Task<JoinInfoDto> Save(JoinSettingsDto s) { await svc.SaveAsync(User.UserId(), s); return await svc.InfoAsync(User.UserId(), BaseUrl()); }

    private string BaseUrl() => Request.Headers.Origin.FirstOrDefault() is { Length: > 0 } o ? o : $"{Request.Scheme}://{Request.Host}";
}
