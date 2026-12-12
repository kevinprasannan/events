using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>Payment = "credit" (the buyer's handshake credit), "separately" (Payments follow-up: online, link or proof) or "paid" (already paid outside).</summary>
public record IssueBookingRequest(int BuyerId, InventoryCategory Category, string Title, string? Origin, string? Destination, DateTime TravelDate, DateTime? EndDate,
    int Quantity, decimal Total, string Currency, string? Details, List<TravellerDto>? Travellers, string? CustomerName, string? CustomerPhone, string? CustomerEmail,
    string Payment, string? PaymentReference, string? Pnr, string? TicketDetails, string? Notes, decimal? Cost = null);
public record IssueAgencyDto(int Id, string AgencyName, string City, string MarketCode, bool Handshake, decimal? CreditAvailable, string? CreditCurrency);

/// <summary>
/// Manual booking for an agent (owner, 25 Nov 2026: "some time inventory is not our platform, still want to do manual booking and give it to them";
/// chose any agency, the seller chooses the payment, platform fee with an admin switch, confirmed at once). The seller types the product, travellers,
/// price, PNR / ticket; a one-off private listing (never shown anywhere, only this buyer can book it) carries a normal booking, confirmed at once:
/// on the buyer's handshake credit, paid separately (Payments follow-up) or already paid outside (recorded as a manual payment). From then on it is
/// an ordinary booking for both sides: ticket, invoice, chat, changes, corrections, cancellation.
/// </summary>
public class IssuedBookingService(AppDbContext db, MarketService market, ManualPayService manual, NotificationService notify)
{
    public const string Option = "issued";

    private static string? C(string? s, int max) => string.IsNullOrWhiteSpace(s) ? null : s.Trim().Length > max ? s.Trim()[..max] : s.Trim();

    /// <summary>Agencies the seller can issue to (any active agency; handshake buyers first, with their credit left).</summary>
    public async Task<List<IssueAgencyDto>> AgenciesAsync(int sellerId, string? q)
    {
        var conns = await db.Connections.AsNoTracking().Where(c => c.SellerId == sellerId && c.Status == ConnectionStatus.Accepted)
            .Select(c => new { c.BuyerId, c.CreditLimit, c.CreditUsed }).ToListAsync();
        var hs = conns.ToDictionary(c => c.BuyerId);
        var query = db.Users.AsNoTracking().Where(u => u.Role == UserRole.Agent && u.Status == AccountStatus.Active && u.Id != sellerId);
        var term = q?.Trim().ToLower();
        if (!string.IsNullOrEmpty(term))
            query = query.Where(u => u.AgencyName.ToLower().Contains(term) || u.City.ToLower().Contains(term) || u.Email.ToLower().Contains(term));
        else
        {
            var ids = hs.Keys.ToList();
            query = query.Where(u => ids.Contains(u.Id));
        }
        var rows = await query.OrderBy(u => u.AgencyName).Take(term == null ? 200 : 30).Select(u => new { u.Id, u.AgencyName, u.City, u.MarketCode }).ToListAsync();
        var seller = await db.Users.AsNoTracking().FirstAsync(u => u.Id == sellerId);
        var cur = Currencies(seller).First();
        return rows.Select(u => new IssueAgencyDto(u.Id, u.AgencyName, u.City, u.MarketCode, hs.ContainsKey(u.Id),
                hs.TryGetValue(u.Id, out var c) ? c.CreditLimit - c.CreditUsed : null, hs.ContainsKey(u.Id) ? cur : null))
            .OrderByDescending(x => x.Handshake).ThenBy(x => x.AgencyName).ToList();
    }

    public static List<string> Currencies(User seller) =>
        seller.TradeCurrencies.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).Select(x => x.ToUpperInvariant()).DefaultIfEmpty("INR").ToList();

    public async Task<Booking> IssueAsync(int sellerId, IssueBookingRequest r)
    {
        var seller = await db.Users.FirstAsync(u => u.Id == sellerId);
        if (!PlanRules.CanCreateInventory(seller.Plan)) throw new AppException($"Manual bookings need the {PlanRules.Name(PlanTier.BasicPlus)} plan or higher (selling).", 403);
        var buyer = await db.Users.AsNoTracking().FirstOrDefaultAsync(u => u.Id == r.BuyerId && u.Role == UserRole.Agent)
                    ?? throw new AppException("Choose the agency you are booking for.");
        if (buyer.Id == sellerId) throw new AppException("For your own customer, book your own stock from Buy, or add it as a listing.");
        if (buyer.Status != AccountStatus.Active) throw new AppException("That agency's account is not active.");
        if (!Enum.IsDefined(r.Category)) throw new AppException("Choose the product.");
        var title = C(r.Title, 180) ?? throw new AppException("Enter what you booked (e.g. the flight, hotel or tour).");
        if (r.Quantity is < 1 or > 500) throw new AppException("Enter how many (1 to 500).");
        if (r.Total <= 0 || r.Total > 100_000_000) throw new AppException("Enter the total price for the agency.");
        if (r.Cost is < 0 or > 100_000_000) throw new AppException("Check your buying cost.");
        var cur = (r.Currency ?? "").Trim().ToUpperInvariant();
        if (!Currencies(seller).Contains(cur)) throw new AppException($"Price it in one of your trade currencies ({string.Join(", ", Currencies(seller))}).");
        var day = r.TravelDate.Date;
        if (day < DateTime.UtcNow.Date.AddDays(-1)) throw new AppException("The travel date is in the past.");
        var end = r.EndDate?.Date is { } e && e >= day ? e : day;
        var pay = (r.Payment ?? "").Trim().ToLowerInvariant();
        if (pay is not ("credit" or "separately" or "paid")) throw new AppException("Choose how the agency pays.");
        var phone = Phones.RequiredOnBookings ? Phones.Require(r.CustomerPhone, buyer.MarketCode) : Phones.Normalise(r.CustomerPhone, buyer.MarketCode) ?? C(r.CustomerPhone, 30);
        var travellers = (r.Travellers ?? []).Where(t => !string.IsNullOrWhiteSpace(t.Name))
            .Select(t => new TravellerDto(C(t.Name, 100)!, t.Age, C(t.Gender, 20), C(t.DocumentNumber, 40))).Take(100).ToList();
        if (travellers.Count == 0) throw new AppException("Enter at least one traveller's name.");

        var total = Math.Round(r.Total, 2);
        var conn = await db.Connections.FirstOrDefaultAsync(c => c.SellerId == sellerId && c.BuyerId == buyer.Id);
        if (conn?.Status == ConnectionStatus.Blocked) throw new AppException("You have blocked this agency. Unblock it on Handshakes first.");
        if (pay == "credit")
        {
            if (conn?.Status != ConnectionStatus.Accepted) throw new AppException($"{buyer.AgencyName} has no handshake with you, so there is no credit. Choose \"Paid separately\" or \"Already paid\".");
            if (total > conn.CreditLeft)
                throw new AppException($"{buyer.AgencyName} has {cur} {conn.CreditLeft:N2} credit left with you, the booking is {cur} {total:N2}. Raise the limit on Handshakes, or choose \"Paid separately\".");
        }

        var details = C(r.Details, 900);
        var inv = new Inventory
        {
            SellerId = sellerId, IssuedForId = buyer.Id, Category = r.Category, Title = title, Description = C($"Manual booking for {buyer.AgencyName}.{(details != null ? " " + details : "")}", 2000),
            Origin = C(r.Origin, 150), Destination = C(r.Destination, 150), StartDate = day, EndDate = end, TotalQuantity = r.Quantity, AvailableQuantity = r.Quantity,
            Unit = CategoryFields.UnitFor(r.Category), Currency = cur, NetPrice = Math.Round(total / r.Quantity, 2),
            PurchaseCost = r.Cost is > 0 ? Math.Round(r.Cost.Value / r.Quantity, 2) : null,
            Visibility = Visibility.Private, BookingMode = BookingMode.Offline, Status = InventoryStatus.Active, AdvertiseDeal = false, AllowResale = false,
            AttributesJson = Json.Serialize(new Dictionary<string, string> { ["manualBooking"] = "1" }),
        };
        db.Inventories.Add(inv);
        await db.SaveChangesAsync();

        Booking b;
        try
        {
            b = await market.CreateBookingAsync(buyer.Id, new CreateBookingRequest(inv.Id, r.Quantity, day, travellers, C(r.CustomerName, 200) ?? travellers[0].Name, phone,
                C(r.Notes, 2000), null, pay != "credit", new RateSelection(Option), null, C(r.CustomerEmail, 200)));
        }
        catch
        {
            db.Inventories.Remove(inv);
            await db.SaveChangesAsync();
            throw;
        }
        // The one-off listing never sells again (a cancellation gives the stock back, but nobody can see or book it).
        inv.Status = InventoryStatus.Paused;
        b = await db.Bookings.Include(x => x.Inventory).Include(x => x.Seller).Include(x => x.Buyer).FirstAsync(x => x.Id == b.Id);
        b.ServiceDetails = C(details, 1000) ?? b.ServiceDetails;
        b.RespondedAt = DateTime.UtcNow;
        await db.SaveChangesAsync();
        // Confirmed at once (owner's choice), with the PNR / ticket when given.
        await market.ConfirmAsync(b.Id, sellerId, null, C(r.Pnr, 100), C(r.TicketDetails, 4000), null);
        b = await db.Bookings.Include(x => x.Inventory).Include(x => x.Seller).Include(x => x.Buyer).FirstAsync(x => x.Id == b.Id);
        if (pay == "paid")
            await manual.RecordBySellerAsync(sellerId, b, null, b.TotalAmount, PaymentMode.Offline, C(r.PaymentReference, 100), "Paid before the manual booking was entered.",
                "Paid outside the platform before the booking was entered (manual booking).");
        var money = $"{cur} {b.TotalAmount:N0}";
        await notify.NotifyAsync(buyer.Id, "booking.issued", "New booking from your supplier",
            $"{seller.AgencyName} booked {title} for you ({b.Reference}, {money}, {day:dd MMM yyyy})" +
            (pay == "credit" ? ", on your credit." : pay == "paid" ? ", already paid." : ". Pay it from Payments follow-up.") +
            (r.Pnr != null ? $" PNR / ref: {C(r.Pnr, 100)}." : ""), $"/app/trips?booking={b.Id}", sms: true, whatsapp: true);
        await db.SaveChangesAsync();
        return b;
    }
}

[ApiController]
[Authorize]
[Route("api/issued-bookings")]
public class IssuedBookingsController(IssuedBookingService svc, AppDbContext db) : ControllerBase
{
    [HttpGet("agencies")]
    public Task<List<IssueAgencyDto>> Agencies([FromQuery] string? q) => svc.AgenciesAsync(User.UserId(), q);

    [HttpGet("setup")]
    public async Task<object> Setup()
    {
        var me = await db.Users.AsNoTracking().FirstAsync(u => u.Id == User.UserId());
        return new { currencies = IssuedBookingService.Currencies(me), allowed = PlanRules.CanCreateInventory(me.Plan), market = me.MarketCode };
    }

    [HttpPost]
    public async Task<ActionResult<BookingDto>> Issue(IssueBookingRequest r)
    {
        var b = await svc.IssueAsync(User.UserId(), r);
        return BookingDto.From(b, User.UserId());
    }
}
