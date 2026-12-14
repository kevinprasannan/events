using System.Security.Cryptography;
using System.Text;
using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>
/// WhatsApp to the end customer (owner, 27 Nov 2026: "different ticket copy ..."; chose agency + end customer, a link now and a PDF later):
/// the buying agency switches on "ticket / voucher copy" and / or "travel reminder" on its WhatsApp alerts page; the customer on the booking
/// (customer mobile) then gets MP4's customer template with a secure voucher link: once when the booking is confirmed (again when the ticket /
/// PNR is added later), and the day before travel from 09:00 on the agency's clock. Sent on MP4's number, counted and charged like the agency's alerts.
/// The voucher page (/voucher/{token}) shows no prices, only what the traveller needs and the agency's contact.
/// </summary>
public static class VoucherLinks
{
    private const string SecretKey = "voucher.secret";
    private static byte[]? _secret;

    /// <summary>The signing secret (also used for event group codes).</summary>
    public static Task<byte[]> SecretBytesAsync(AppDbContext db) => SecretAsync(db);

    private static async Task<byte[]> SecretAsync(AppDbContext db)
    {
        if (_secret != null) return _secret;
        var row = await db.SiteSettings.FirstOrDefaultAsync(s => s.Key == SecretKey);
        if (row == null)
        {
            row = new SiteSetting { Key = SecretKey, Value = Convert.ToBase64String(RandomNumberGenerator.GetBytes(32)) };
            db.SiteSettings.Add(row);
            await db.SaveChangesAsync();
        }
        return _secret = Convert.FromBase64String(row.Value);
    }

    private static string Sig(byte[] key, int id) =>
        Convert.ToBase64String(HMACSHA256.HashData(key, Encoding.UTF8.GetBytes($"voucher:{id}")))[..14].Replace('+', '-').Replace('/', '_');

    /// <summary>A short link token: the booking id in base 36 + a signature (can't be guessed or changed).</summary>
    public static async Task<string> TokenAsync(AppDbContext db, int bookingId) => $"{ToBase36(bookingId)}-{Sig(await SecretAsync(db), bookingId)}";

    public static async Task<int?> ReadAsync(AppDbContext db, string token)
    {
        var dash = (token ?? "").IndexOf('-');
        if (dash < 1 || token!.Length > 60) return null;
        var id = FromBase36(token[..dash]);
        if (id is not > 0) return null;
        var expect = Sig(await SecretAsync(db), id.Value);
        return CryptographicOperations.FixedTimeEquals(Encoding.ASCII.GetBytes(expect), Encoding.ASCII.GetBytes(token[(dash + 1)..])) ? id : null;
    }

    private static string ToBase36(int n) { const string c = "0123456789abcdefghijklmnopqrstuvwxyz"; var s = ""; do { s = c[n % 36] + s; n /= 36; } while (n > 0); return s; }
    private static int? FromBase36(string s)
    {
        long n = 0;
        foreach (var ch in s.ToLowerInvariant()) { var v = ch is >= '0' and <= '9' ? ch - '0' : ch is >= 'a' and <= 'z' ? ch - 'a' + 10 : -1; if (v < 0) return null; n = n * 36 + v; if (n > int.MaxValue) return null; }
        return (int)n;
    }
}

public record VoucherDto(string Reference, string Status, string Title, string Category, string? From, string? To, DateTime? TravelDate, int Nights, int Quantity, string Unit,
    string? TimeSlot, string? LeadName, List<string> Travellers, string? Pnr, string? TicketDetails, string? Details, string? Inclusions, string? Journey,
    List<string> EventTickets, string Agency, string? AgencyPhone, string? AgencyEmail, string? AgencyCity, DateTime? ConfirmedAt, string? Image);

[ApiController]
public class VoucherController(AppDbContext db) : ControllerBase
{
    /// <summary>The traveller's voucher (no login; the token is the key). Shown until 60 days after travel.</summary>
    [HttpGet("/api/public/voucher/{token}"), AllowAnonymous, EnableRateLimiting("places")]
    public async Task<IActionResult> Get(string token)
    {
        var id = await VoucherLinks.ReadAsync(db, token);
        var b = id == null ? null : await db.Bookings.AsNoTracking().Include(x => x.Inventory).Include(x => x.Buyer).FirstOrDefaultAsync(x => x.Id == id);
        if (b == null || (b.TravelDate is { } t && t.Date < DateTime.UtcNow.Date.AddDays(-60)))
            return NotFound(new { message = "This voucher link is not valid any more. Ask whoever sold you the ticket for a new copy." });
        // The organiser's booking (top of a resale chain) holds event e-tickets.
        var root = b;
        for (var k = 0; k < MarketService.MaxChainDepth && root.UpstreamBookingId != null; k++)
            root = await db.Bookings.AsNoTracking().FirstOrDefaultAsync(x => x.Id == root.UpstreamBookingId) ?? root;
        var tickets = await db.EventTickets.AsNoTracking().Where(e => e.BookingId == root.Id).OrderBy(e => e.Number).Select(e => e.Code).Take(50).ToListAsync();
        var people = (Json.Deserialize<List<TravellerDto>>(b.TravellersJson) ?? []).Select(p => p.Name).Where(n => !string.IsNullOrWhiteSpace(n)).Select(n => n!).ToList();
        // Booking details without supplier-internal lines (API fare ids).
        var details = b.ServiceDetails == null ? null : string.Join("\n", b.ServiceDetails.Split('\n').Where(l => !l.Contains("fare id", StringComparison.OrdinalIgnoreCase) && !l.Contains("FareId", StringComparison.OrdinalIgnoreCase)));
        var img = Json.ParseList(b.Inventory.ImagesJson).FirstOrDefault();
        var status = b.Status switch { BookingStatus.Confirmed => "Confirmed", BookingStatus.Cancelled => "Cancelled", BookingStatus.Rejected => "Not confirmed", _ => "Waiting for confirmation" };
        return Ok(new VoucherDto(b.Reference, status, b.Inventory.Title, b.Inventory.Category.ToString(), b.Inventory.Origin, b.Inventory.Destination, b.TravelDate, b.Nights, b.Quantity, b.Inventory.Unit,
            b.TimeSlot is { Length: < 12 } ts && ts.Contains(':') ? ts : null, b.CustomerName, people, b.Status == BookingStatus.Confirmed ? b.SupplierReference : null,
            b.Status == BookingStatus.Confirmed ? b.TicketDetails : null, details, b.Inventory.Inclusions, null,
            b.Status == BookingStatus.Confirmed ? tickets : [], b.Buyer.AgencyName, Phones.Normalise(b.Buyer.Phone, b.Buyer.MarketCode) ?? b.Buyer.Phone, b.Buyer.Email, b.Buyer.City, b.ConfirmedAt,
            img != null && img.StartsWith('/') ? img : null));
    }
}

/// <summary>Sends the customer messages (every 5 minutes; once-only job in cluster mode). Returns how many went.</summary>
public class CustomerMessageService(AppDbContext db, WhatsAppService wa, IConfiguration config)
{
    private string BaseUrl => (config["App:BaseUrl"] ?? "").TrimEnd('/');

    private static string Line(Booking b)
    {
        var parts = new List<string> { b.Inventory.Title };
        if (b.TravelDate is { } t) parts[0] += $" on {t:ddd, dd MMM yyyy}" + (b.TimeSlot is { Length: < 12 } ts && ts.Contains(':') ? $" {ts}" : "");
        var refs = $"Ref {b.Reference}" + (b.SupplierReference is { Length: > 0 } p ? $", PNR / confirmation {p}" : "");
        parts.Add(refs);
        return string.Join(". ", parts) + ".";
    }

    public async Task<int> RunAsync(DateTime? at = null, CancellationToken ct = default)
    {
        if (!WaRules.Ready) return 0;
        var now = at ?? DateTime.UtcNow;
        var agencies = WaRules.Agencies.Where(a => a.Value.On && (a.Value.CustomerTicket || a.Value.CustomerReminder)).ToDictionary(a => a.Key, a => a.Value);
        if (agencies.Count == 0) return 0;
        var ids = agencies.Keys.ToList();
        var from = now.AddDays(-2);
        var soon = now.Date.AddDays(3);
        // The end buyer's bookings (nothing bought on from them) with a customer mobile: confirmed recently, ticketed recently, or travelling soon.
        var rows = await db.Bookings.Include(b => b.Inventory).Include(b => b.Buyer)
            .Where(b => ids.Contains(b.BuyerId) && b.Status == BookingStatus.Confirmed && b.CustomerPhone != null && b.CustomerPhone != ""
                        && !db.Bookings.Any(x => x.UpstreamBookingId == b.Id)
                        && (b.ConfirmedAt >= from || b.FulfilledAt >= from || (b.TravelDate != null && b.TravelDate >= now.Date && b.TravelDate <= soon)))
            .OrderBy(b => b.Id).Take(500).ToListAsync(ct);
        var sent = 0;
        foreach (var b in rows)
        {
            var a = agencies[b.BuyerId];
            if (a.CustomerSince is { } since && (b.ConfirmedAt ?? b.CreatedAt) < since && !(a.CustomerReminder && b.TravelDate != null)) continue;
            var key = $"wa.cust.{b.Id}";
            var row = await db.SiteSettings.FirstOrDefaultAsync(x => x.Key == key, ct);
            var done = (row?.Value ?? "").Split(',', StringSplitOptions.RemoveEmptyEntries).ToHashSet();
            var name = string.IsNullOrWhiteSpace(b.CustomerName) ? "traveller" : b.CustomerName!.Trim();
            var contact = $"{b.Buyer.AgencyName}{(b.Buyer.Phone is { Length: > 0 } ph ? ", " + (Phones.Normalise(ph, b.Buyer.MarketCode) ?? ph) : "")}";
            var url = $"{(BaseUrl.Length > 0 ? BaseUrl : Brand.SiteUrl)}/voucher/{await VoucherLinks.TokenAsync(db, b.Id)}";
            string? step = null, purpose = null, text = null;
            var hasTicket = b.SupplierReference is { Length: > 0 } || b.TicketDetails is { Length: > 0 } || b.FulfilledAt != null;
            var fresh = a.CustomerSince == null || (b.ConfirmedAt ?? b.CreatedAt) >= a.CustomerSince;
            if (a.CustomerTicket && fresh && !done.Contains("c") && b.ConfirmedAt >= from)
            { step = hasTicket ? "c,t" : "c"; purpose = WaTemplates.Ticket; text = $"{Line(b)} Booked by {contact}"; }
            else if (a.CustomerTicket && fresh && done.Contains("c") && !done.Contains("t") && hasTicket)
            { step = "t"; purpose = WaTemplates.Ticket; text = $"Your ticket is ready: {Line(b)} Booked by {contact}"; }
            else if (a.CustomerReminder && !done.Contains("r") && b.TravelDate is { } td)
            {
                var zone = AgencyTime.ZoneOf(b.Buyer);
                var local = AgencyTime.Local(now, zone);
                if (td.Date == local.Date.AddDays(1) && local.Hour >= 9 && local.Hour < 21)
                { step = "r"; purpose = WaTemplates.Travel; text = $"{Line(b)} Questions: {contact}"; }
            }
            if (step == null || purpose == null) continue;
            var m = await wa.SendCustomerAsync(b.BuyerId, b.CustomerPhone!, purpose, name, text!, url, ct);
            if (m == null) continue; // template not ready / plan not included: try again later
            foreach (var s in step.Split(',')) done.Add(s);
            var v = string.Join(',', done);
            if (row == null) db.SiteSettings.Add(new SiteSetting { Key = key, Value = v }); else row.Value = v;
            await db.SaveChangesAsync(ct);
            if (m.Status == "Sent") sent++;
        }
        return sent;
    }
}

public class CustomerMessageJob(IServiceScopeFactory scopes, ILogger<CustomerMessageJob> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        try { await Task.Delay(TimeSpan.FromSeconds(100), ct); } catch (OperationCanceledException) { return; }
        while (!ct.IsCancellationRequested)
        {
            try { using var scope = scopes.CreateScope(); var n = await scope.ServiceProvider.GetRequiredService<CustomerMessageService>().RunAsync(ct: ct); if (n > 0) log.LogInformation("Customer WhatsApp: {Count} sent", n); }
            catch (OperationCanceledException) { return; }
            catch (Exception ex) { log.LogWarning(ex, "Customer WhatsApp failed"); }
            try { await Task.Delay(TimeSpan.FromMinutes(5), ct); } catch (OperationCanceledException) { return; }
        }
    }
}

[ApiController]
[Authorize]
public class CustomerMessageController(CustomerMessageService svc, AppDbContext db) : ControllerBase
{
    /// <summary>Runs the customer messages now (admin; tests pass a time).</summary>
    [HttpPost("/api/admin/customer-messages/run"), Authorize(Roles = nameof(UserRole.Admin))]
    public async Task<IActionResult> Run([FromQuery] DateTime? at) => Ok(new { sent = await svc.RunAsync(at), message = "Checked." });

    /// <summary>The voucher link of a booking the agency bought (to copy and send by hand).</summary>
    [HttpGet("/api/bookings/{id:int}/voucher-link")]
    public async Task<IActionResult> Link(int id)
    {
        var me = User.UserId();
        if (!await db.Bookings.AnyAsync(b => b.Id == id && (b.BuyerId == me || b.SellerId == me))) return NotFound();
        return Ok(new { path = $"/voucher/{await VoucherLinks.TokenAsync(db, id)}" });
    }
}
