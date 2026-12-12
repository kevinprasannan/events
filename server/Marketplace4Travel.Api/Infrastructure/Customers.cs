using System.Text.Json;
using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>
/// Customer look-up (owner, 23 Nov 2026: "contact no based auto fetch customer ... if I put email and phone no we can fetch"; chose every source:
/// past bookings, CRM enquiries, website orders and a saved customer list; fill contact + travellers). Always only the agency's own customers.
/// Typing a phone number, email or name finds them; picking one fills name, phone, email and the travellers of the last booking (name, age,
/// gender: never passport numbers or scans). Every booking an agency makes with a customer name / phone / email is remembered in its list.
/// </summary>
public class AgencyCustomer
{
    public int Id { get; set; }
    public int AgencyId { get; set; }
    public string Name { get; set; } = "";
    /// <summary>Digits only (Indian +91 / 0 prefix dropped), for matching.</summary>
    public string? Phone { get; set; }
    public string? Email { get; set; }
    public string TravellersJson { get; set; } = "[]";
    public string? Notes { get; set; }
    public string Source { get; set; } = "Manual";
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
    public DateTime? LastBookingAt { get; set; }
    public int Bookings { get; set; }
}

public record CustomerTraveller(string Name, int? Age, string? Gender);
public record CustomerMatch(int? CustomerId, string Name, string? Phone, string? Email, List<CustomerTraveller> Travellers, string Source, DateTime? LastAt);
public record CustomerDto(int Id, string Name, string? Phone, string? Email, List<CustomerTraveller> Travellers, string? Notes, string Source, DateTime CreatedAt, DateTime? LastBookingAt, int Bookings);
public record CustomerUpsert(string Name, string? Phone, string? Email, List<CustomerTraveller>? Travellers, string? Notes);

public class CustomerService(AppDbContext db)
{
    public static string? Digits(string? phone) => string.IsNullOrWhiteSpace(phone) ? null : Controllers.AuthController.NormalizePhone(phone) is { Length: >= 6 } d ? d : null;
    private static string? Mail(string? e) => string.IsNullOrWhiteSpace(e) ? null : e.Trim().ToLowerInvariant();
    private static List<CustomerTraveller> FromTravellers(string? json) =>
        (Json.Deserialize<List<TravellerDto>>(json) ?? []).Where(t => !string.IsNullOrWhiteSpace(t.Name)).Take(20)
            .Select(t => new CustomerTraveller(t.Name.Trim(), t.Age, string.IsNullOrWhiteSpace(t.Gender) ? null : t.Gender)).ToList();

    /// <summary>The agency's customers matching a phone (digits), an email or a name: saved list first, then bookings, CRM and website orders.</summary>
    public async Task<List<CustomerMatch>> LookupAsync(int agencyId, string q)
    {
        q = (q ?? "").Trim();
        if (q.Length < 3) return [];
        var digits = new string(q.Where(char.IsDigit).ToArray());
        var byPhone = digits.Length >= 3 && digits.Length >= q.Count(char.IsLetterOrDigit) - 1;
        var lower = q.ToLowerInvariant();
        bool Match(string? name, string? phone, string? email) =>
            byPhone ? (Digits(phone) ?? new string((phone ?? "").Where(char.IsDigit).ToArray())).Contains(digits)
                    : (email ?? "").ToLowerInvariant().Contains(lower) || (name ?? "").ToLowerInvariant().Contains(lower);

        var found = new List<CustomerMatch>();
        var saved = await db.AgencyCustomers.AsNoTracking().Where(c => c.AgencyId == agencyId).OrderByDescending(c => c.LastBookingAt ?? c.UpdatedAt).Take(3000).ToListAsync();
        found.AddRange(saved.Where(c => Match(c.Name, c.Phone, c.Email)).Select(c => new CustomerMatch(c.Id, c.Name, c.Phone, c.Email, Json.Deserialize<List<CustomerTraveller>>(c.TravellersJson) ?? [], "Customers", c.LastBookingAt ?? c.UpdatedAt)));
        var bookings = await db.Bookings.AsNoTracking().Where(b => b.BuyerId == agencyId && (b.CustomerName != null || b.CustomerPhone != null || b.CustomerEmail != null))
            .OrderByDescending(b => b.Id).Take(2000).Select(b => new { b.CustomerName, b.CustomerPhone, b.CustomerEmail, b.TravellersJson, b.CreatedAt }).ToListAsync();
        found.AddRange(bookings.Where(b => Match(b.CustomerName, b.CustomerPhone, b.CustomerEmail))
            .Select(b => new CustomerMatch(null, b.CustomerName ?? "", Digits(b.CustomerPhone) ?? b.CustomerPhone, Mail(b.CustomerEmail), FromTravellers(b.TravellersJson), "Booking", b.CreatedAt)));
        var leads = await db.CrmLeads.AsNoTracking().Where(l => l.OwnerId == agencyId && l.SpamAt == null && (l.ContactPhone != null || l.ContactEmail != null))
            .OrderByDescending(l => l.Id).Take(2000).Select(l => new { l.ContactName, l.ContactPhone, l.ContactEmail, l.LastActivityAt }).ToListAsync();
        found.AddRange(leads.Where(l => Match(l.ContactName, l.ContactPhone, l.ContactEmail))
            .Select(l => new CustomerMatch(null, l.ContactName ?? "", Digits(l.ContactPhone) ?? l.ContactPhone, Mail(l.ContactEmail), [], "CRM", l.LastActivityAt)));
        var orders = await db.ChannelOrders.AsNoTracking().Where(o => o.OwnerId == agencyId).OrderByDescending(o => o.Id).Take(2000)
            .Select(o => new { o.CustomerName, o.CustomerPhone, o.CustomerEmail, o.TravellersJson, o.CreatedAt }).ToListAsync();
        found.AddRange(orders.Where(o => Match(o.CustomerName, o.CustomerPhone, o.CustomerEmail))
            .Select(o => new CustomerMatch(null, o.CustomerName, Digits(o.CustomerPhone) ?? o.CustomerPhone, Mail(o.CustomerEmail), FromTravellers(o.TravellersJson), "Website order", o.CreatedAt)));

        // One entry per person (same phone, else same email, else same name): the saved / newest one, with the most recent travellers and any missing contact.
        var people = new List<CustomerMatch>();
        foreach (var m in found)
        {
            var key = Digits(m.Phone) ?? Mail(m.Email) ?? m.Name.Trim().ToLowerInvariant();
            var i = people.FindIndex(p => (Digits(p.Phone) ?? Mail(p.Email) ?? p.Name.Trim().ToLowerInvariant()) == key);
            if (i < 0) { people.Add(m); continue; }
            var p = people[i];
            people[i] = p with
            {
                Name = string.IsNullOrWhiteSpace(p.Name) ? m.Name : p.Name, Phone = p.Phone ?? m.Phone, Email = p.Email ?? m.Email,
                Travellers = p.Travellers.Count > 0 && (p.CustomerId != null || (p.LastAt ?? DateTime.MinValue) >= (m.LastAt ?? DateTime.MinValue)) ? p.Travellers : m.Travellers.Count > 0 ? m.Travellers : p.Travellers,
                LastAt = p.LastAt > m.LastAt ? p.LastAt : m.LastAt ?? p.LastAt,
            };
        }
        return people.OrderBy(p => p.CustomerId == null).ThenByDescending(p => p.LastAt).Take(8).ToList();
    }

    /// <summary>A booking made for a customer adds / updates them in the agency's list (contact and the travellers of this booking).</summary>
    public async Task RememberAsync(int agencyId, string? name, string? phone, string? email, string? travellersJson)
    {
        var d = Digits(phone); var m = Mail(email);
        if (d == null && m == null) return;
        var c = await db.AgencyCustomers.FirstOrDefaultAsync(x => x.AgencyId == agencyId && ((d != null && x.Phone == d) || (d == null && m != null && x.Email == m)));
        if (c == null)
        {
            c = new AgencyCustomer { AgencyId = agencyId, Source = "Booking" };
            db.AgencyCustomers.Add(c);
        }
        if (!string.IsNullOrWhiteSpace(name)) c.Name = Cut(name.Trim(), 120)!;
        else if (string.IsNullOrWhiteSpace(c.Name)) c.Name = d ?? m ?? "Customer";
        c.Phone = d ?? c.Phone; c.Email = m ?? c.Email;
        var t = FromTravellers(travellersJson);
        if (t.Count > 0) c.TravellersJson = JsonSerializer.Serialize(t, Json.Options);
        c.LastBookingAt = DateTime.UtcNow; c.Bookings++; c.UpdatedAt = DateTime.UtcNow;
        await db.SaveChangesAsync();
    }

    public async Task<List<CustomerDto>> ListAsync(int agencyId, string? q)
    {
        var list = await db.AgencyCustomers.AsNoTracking().Where(c => c.AgencyId == agencyId).OrderByDescending(c => c.LastBookingAt ?? c.UpdatedAt).Take(2000).ToListAsync();
        if (!string.IsNullOrWhiteSpace(q))
        {
            var l = q.Trim().ToLowerInvariant(); var dg = new string(q.Where(char.IsDigit).ToArray());
            list = list.Where(c => c.Name.ToLowerInvariant().Contains(l) || (c.Email ?? "").Contains(l) || (dg.Length >= 3 && (c.Phone ?? "").Contains(dg))).ToList();
        }
        return list.Take(500).Select(Dto).ToList();
    }

    public async Task<CustomerDto> SaveAsync(int agencyId, int? id, CustomerUpsert u)
    {
        var name = (u.Name ?? "").Trim();
        if (name.Length < 2) throw new AppException("Enter the customer's name.");
        var d = Digits(u.Phone); var m = Mail(u.Email);
        if (!string.IsNullOrWhiteSpace(u.Phone) && d == null) throw new AppException("Enter a valid phone number.");
        if (m != null && !System.Net.Mail.MailAddress.TryCreate(m, out _)) throw new AppException("Enter a valid email.");
        if (d != null && await db.AgencyCustomers.AnyAsync(c => c.AgencyId == agencyId && c.Phone == d && c.Id != id)) throw new AppException("A customer with this phone number is already in your list.");
        var c = id == null ? new AgencyCustomer { AgencyId = agencyId } : await db.AgencyCustomers.FirstOrDefaultAsync(x => x.Id == id && x.AgencyId == agencyId) ?? throw new AppException("Customer not found.", 404);
        if (id == null) db.AgencyCustomers.Add(c);
        c.Name = Cut(name, 120)!; c.Phone = d; c.Email = m; c.Notes = Cut(u.Notes?.Trim(), 1000); c.UpdatedAt = DateTime.UtcNow;
        c.TravellersJson = JsonSerializer.Serialize((u.Travellers ?? []).Where(t => !string.IsNullOrWhiteSpace(t.Name)).Take(20)
            .Select(t => new CustomerTraveller(Cut(t.Name.Trim(), 120)!, t.Age is >= 0 and <= 120 ? t.Age : null, Cut(t.Gender, 20))).ToList(), Json.Options);
        await db.SaveChangesAsync();
        return Dto(c);
    }

    public async Task DeleteAsync(int agencyId, int id)
    {
        var c = await db.AgencyCustomers.FirstOrDefaultAsync(x => x.Id == id && x.AgencyId == agencyId) ?? throw new AppException("Customer not found.", 404);
        db.AgencyCustomers.Remove(c);
        await db.SaveChangesAsync();
    }

    private static CustomerDto Dto(AgencyCustomer c) => new(c.Id, c.Name, c.Phone, c.Email, Json.Deserialize<List<CustomerTraveller>>(c.TravellersJson) ?? [], c.Notes, c.Source, c.CreatedAt, c.LastBookingAt, c.Bookings);
    private static string? Cut(string? s, int n) => s == null ? null : s.Length <= n ? s : s[..n];
}

[ApiController]
[Authorize(Roles = nameof(UserRole.Agent))]
[Route("api/customers")]
public class CustomersController(CustomerService svc) : ControllerBase
{
    [HttpGet("lookup")] public Task<List<CustomerMatch>> Lookup([FromQuery] string q) => svc.LookupAsync(User.UserId(), q);
    [HttpGet] public Task<List<CustomerDto>> List([FromQuery] string? q) => svc.ListAsync(User.UserId(), q);
    [HttpPost] public Task<CustomerDto> Create(CustomerUpsert u) => svc.SaveAsync(User.UserId(), null, u);
    [HttpPut("{id:int}")] public Task<CustomerDto> Update(int id, CustomerUpsert u) => svc.SaveAsync(User.UserId(), id, u);
    [HttpDelete("{id:int}")] public async Task<IActionResult> Delete(int id) { await svc.DeleteAsync(User.UserId(), id); return NoContent(); }
}
