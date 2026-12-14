using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>
/// CRM sample data (owner, 20 Nov 2026: "enquiry CRM needs some data to fill"): for every test agency (demo, showcase and the live
/// "Test Agency" accounts, never real agencies) a realistic set of enquiries over the last two months: website enquiries, walk-ins,
/// phone, WhatsApp, email, referrals and social media; every stage from New to Won / Lost with reasons; follow-ups overdue, due today
/// and upcoming; calls, WhatsApp, notes and stage history; staff, tags, priorities and values. Also pulls in the leads from existing
/// requests and website orders (CrmService.SyncAsync). Once per database (marker "demo.crm"); not part of the automatic seeding.
/// </summary>
public class CrmSampleData(AppDbContext db, CrmService crm)
{
    private const string Marker = "demo.crm";
    public async Task<bool> AlreadyAsync() => await db.SiteSettings.AnyAsync(s => s.Key == Marker);

    private static bool IsTest(string email) => DemoAccounts.Is(email) || email.EndsWith("@showcase.test");

    private static readonly string[] FirstNames = ["Rahul", "Priya", "Amit", "Neha", "Suresh", "Kavya", "Arjun", "Meera", "Vivek", "Anjali", "Karthik", "Divya", "Manoj", "Sana", "Rohan", "Isha", "Deepak", "Fatima", "Joseph", "Lakshmi", "Harish", "Pooja", "Imran", "Sneha"];
    private static readonly string[] LastNames = ["Sharma", "Iyer", "Patel", "Nair", "Reddy", "Gupta", "Menon", "Khan", "Das", "Joshi", "Pillai", "Verma", "Fernandes", "Rao", "Kapoor", "Thomas", "Singh", "Mehta"];
    private static readonly string[] Staff = ["Anita", "Ravi", "Sameer", "Deepa"];
    private static readonly string[] Companies = ["Infosys travel desk", "Sunrise School PTA", "Kumar Textiles", "Apex Pharma HR", "Rotary Club", "TechNova Pvt Ltd", "City Hospital staff club"];

    private record Trip(string Destination, string Title, int Pax, decimal ValueInr, string Tag);
    // EventGaruda phase 5: event enquiries (city, what they want, guests, value in INR, label) instead of holidays.
    private static readonly Trip[] IndiaTrips =
    [
        new("Mumbai", "6 tickets for the stand-up comedy night, front rows", 6, 9000, "Group"), new("Chennai", "Couple tickets for the live concert, table seats", 2, 7000, "Couple"),
        new("Goa", "Sunset Beats festival: 3-day passes for 8 friends", 8, 64000, "Group"), new("Bengaluru", "Corporate block of 40 seats for the tech summit", 40, 320000, "Corporate"),
        new("Chennai", "T20 final: 12 pavilion tickets for a company", 12, 19000, "Corporate"), new("Hyderabad", "Family of 4 for the music festival, standing", 4, 6000, "Family"),
        new("Delhi", "VIP passes for a wedding party at the concert", 10, 150000, "VIP"), new("Mumbai", "School group of 40 for the matinee show", 40, 60000, "Group"),
        new("Kochi", "Ticket block for a cultural festival, 20 guests", 20, 40000, "Group"), new("Pune", "2 tickets, wheelchair access, for the comedy night", 2, 3000, "Access"),
        new("Jaipur", "Literature festival day passes for 6", 6, 12000, "Family"), new("Chennai", "Music Academy December season: 4 concerts for 2", 2, 16000, "Couple"),
        new("Goa", "New Year's Eve party tickets for 6", 6, 36000, "Group"), new("Bengaluru", "Product launch at a venue: 150 guests", 150, 900000, "Corporate"),
        new("Mumbai", "Stand-up special: 2 premium seats", 2, 5000, "Couple"), new("Kolkata", "Durga Puja cultural night, 8 guests", 8, 8000, "Family"),
    ];
    private static readonly Trip[] GulfTrips =
    [
        new("Dubai", "Concert at the arena: 4 golden-circle tickets", 4, 160000, "Family"), new("Abu Dhabi", "F1 weekend grandstand for 2", 2, 190000, "Couple"),
        new("Dubai", "Comedy festival: 10 tickets for staff", 10, 70000, "Corporate"), new("Dubai", "New Year's Eve gala dinner for 6", 6, 220000, "Group"),
        new("Sharjah", "Book fair cultural evening, 20 guests", 20, 60000, "Group"), new("Dubai", "Tennis championships: 3 days for 2", 2, 120000, "VIP"),
    ];
    private static readonly Trip[] UsTrips =
    [
        new("New York", "Broadway show: 4 orchestra seats", 4, 120000, "Family"), new("Las Vegas", "Residency concert: 2 VIP tickets", 2, 180000, "Couple"),
        new("Chicago", "Music festival weekend passes for 6", 6, 150000, "Group"), new("New York", "Corporate block of 30 for a conference", 30, 600000, "Corporate"),
    ];
    private static readonly (string Source, CrmKind Kind)[] SourceMix =
    [
        ("Website enquiry", CrmKind.Website), ("Walk-in", CrmKind.Manual), ("Phone", CrmKind.Manual), ("WhatsApp", CrmKind.Manual), ("Website enquiry", CrmKind.Website),
        ("Referral", CrmKind.Manual), ("Social media", CrmKind.Manual), ("Email", CrmKind.Manual), ("Phone", CrmKind.Manual), ("WhatsApp", CrmKind.Manual),
    ];
    private static readonly string[] LostReasons = ["Price too high", "Booked with another agency", "Plans cancelled", "No reply after the quote", "Dates not available"];

    public async Task<List<string>> RunAsync()
    {
        if (await AlreadyAsync()) throw new AppException("CRM sample data was already added.");
        var agencies = (await db.Users.Where(u => u.Role == UserRole.Agent).ToListAsync()).Where(u => IsTest(u.Email)).OrderBy(u => u.Id).ToList();
        if (agencies.Count == 0) throw new AppException("No test agencies on this server (demo, showcase or Test Agency accounts).");
        var now = DateTime.UtcNow;
        int leads = 0, acts = 0;
        await using var tx = await db.Database.BeginTransactionAsync();
        foreach (var a in agencies)
        {
            var rnd = new Random(a.Id * 7919);
            T Pick<T>(IReadOnlyList<T> xs) => xs[rnd.Next(xs.Count)];
            var (trips, cur, rate) = a.MarketCode switch { "AE" => (GulfTrips, "AED", 22.7m), "US" => (UsTrips, "USD", 83m), _ => (IndiaTrips, "INR", 1m) };
            var seller = a.Plan >= PlanTier.BasicPlus;
            var count = seller ? 16 : 9;
            // Stage plan: plenty open for the board, some won and lost for the reports.
            CrmStage[] stages = seller
                ? [CrmStage.New, CrmStage.New, CrmStage.New, CrmStage.Contacted, CrmStage.Contacted, CrmStage.Contacted, CrmStage.Quoted, CrmStage.Quoted, CrmStage.Quoted,
                   CrmStage.Negotiating, CrmStage.Negotiating, CrmStage.Won, CrmStage.Won, CrmStage.Won, CrmStage.Lost, CrmStage.Lost]
                : [CrmStage.New, CrmStage.New, CrmStage.Contacted, CrmStage.Contacted, CrmStage.Quoted, CrmStage.Negotiating, CrmStage.Won, CrmStage.Won, CrmStage.Lost];
            var staff = Staff.Take(seller ? 4 : 2).Select(s => $"{s}").ToArray();
            for (var k = 0; k < count; k++)
            {
                var trip = trips[(k + a.Id) % trips.Length];
                var stage = stages[k];
                var (source, kind) = SourceMix[(k + a.Id) % SourceMix.Length];
                var name = $"{Pick(FirstNames)} {Pick(LastNames)}";
                var corporate = trip.Tag is "Corporate" or "Group" && rnd.Next(2) == 0;
                var created = now.AddDays(-(stage is CrmStage.Won or CrmStage.Lost ? rnd.Next(12, 58) : rnd.Next(0, 14))).AddHours(-rnd.Next(1, 10)).AddMinutes(-rnd.Next(60));
                var value = Math.Round(trip.ValueInr / rate * (0.85m + (decimal)rnd.NextDouble() * 0.3m) / 100m) * 100m;
                var tags = new List<string> { trip.Tag };
                if (rnd.Next(4) == 0) tags.Add("Repeat customer");
                if (value * rate > 200000) tags.Add("High value");
                var l = new CrmLead
                {
                    OwnerId = a.Id, Kind = kind, Source = source, Title = trip.Title, ContactName = name,
                    ContactPhone = a.MarketCode switch { "AE" => $"+97150{rnd.Next(1000000, 9999999)}", "US" => $"+1713{rnd.Next(1000000, 9999999)}", _ => $"+91 9{rnd.Next(100000000, 999999999)}" },
                    ContactEmail = rnd.Next(3) > 0 ? $"{name.Split(' ')[0].ToLowerInvariant()}.{name.Split(' ')[1].ToLowerInvariant()}@example.com" : null,
                    Company = corporate ? Pick(Companies) : null, Destination = trip.Destination,
                    TravelDate = now.Date.AddDays(rnd.Next(10, 120)), Pax = trip.Pax, Value = value, Currency = cur, Stage = stage,
                    Priority = trip.Tag is "VIP" or "Corporate" || value * rate > 300000 ? 3 : rnd.Next(5) == 0 ? 1 : 2,
                    Tags = string.Join(",", tags.Distinct()), AssignedTo = Pick(staff), CreatedAt = created, LastActivityAt = created,
                    Notes = Pick(new[] { "Wants seats together, close to the stage.", "One guest needs wheelchair access.", "Prefers the evening show.", "Budget is flexible for better seats.", "Needs a GST invoice for the company.", "Asked for EMI options.", null, null }),
                    LostReason = stage == CrmStage.Lost ? LostReasons[(k + a.Id) % LostReasons.Length] : null,
                };
                if (stage != CrmStage.New) l.FirstResponseAt = created.AddMinutes(rnd.Next(8, 300));
                if (stage is CrmStage.Won or CrmStage.Lost) l.ClosedAt = created.AddDays(rnd.Next(2, 10));
                // Follow-ups for open leads: two overdue, one or two due today, the rest coming up.
                if (stage is not (CrmStage.Won or CrmStage.Lost))
                    l.NextFollowUpAt = (k % 6) switch
                    {
                        0 => now.AddDays(-rnd.Next(1, 3)).AddHours(-2),
                        1 => now.Date.AddHours(rnd.Next(4, 12)).AddMinutes(30) < now ? now.AddHours(3) : now.Date.AddHours(rnd.Next(4, 12)).AddMinutes(30),
                        _ => now.Date.AddDays(rnd.Next(1, 7)).AddHours(rnd.Next(4, 12)),
                    };
                db.CrmLeads.Add(l);
                await db.SaveChangesAsync();
                leads++;

                // History: how the lead got here.
                var t = created;
                var by = $"{l.AssignedTo} ({a.AgencyName})";
                void Act(string type, string text, double afterHours)
                {
                    t = t.AddHours(afterHours);
                    if (t > now) t = now.AddMinutes(-rnd.Next(5, 60));
                    db.CrmActivities.Add(new CrmActivity { LeadId = l.Id, Type = type, Text = text, ByName = type == "System" ? "System" : by, At = t });
                    l.LastActivityAt = t; acts++;
                }
                Act("System", kind == CrmKind.Website ? $"Website enquiry: {trip.Title.ToLowerInvariant()}, {trip.Pax} guests." : $"Lead added ({source}).", 0);
                if (stage >= CrmStage.Contacted)
                {
                    Act(Pick(new[] { "Call", "WhatsApp" }), Pick(new[] { $"Spoke to {name.Split(' ')[0]}: any show that week works, wants {trip.Destination} options.", $"Sent the {trip.Destination} seat map and show times on WhatsApp.", "Called, asked for a call back in the evening.", "Understood the budget and seating preference." }), rnd.Next(1, 6));
                    Act("Stage", $"New → Contacted", 0.1);
                }
                if (stage >= CrmStage.Quoted)
                {
                    Act("Email", $"Quote sent: {cur} {value:N0} for {trip.Pax} tickets, booking fee included.", rnd.Next(6, 30));
                    Act("Stage", "Contacted → Quoted", 0.1);
                }
                if (stage >= CrmStage.Negotiating && stage != CrmStage.Lost)
                {
                    Act("Call", Pick(new[] { "Customer asked for 5% off; offered the group price instead.", "Comparing with another agency; offered better seats at the same price.", "Wants to move up to the premium section; revised quote shared." }), rnd.Next(10, 40));
                    Act("Stage", "Quoted → Negotiating", 0.1);
                }
                if (stage == CrmStage.Won)
                {
                    Act("Note", Pick(new[] { "Advance received by UPI. Booking confirmed.", "Customer confirmed, invoice sent.", "Paid in full by card. Vouchers to follow." }), rnd.Next(5, 30));
                    Act("Stage", "Negotiating → Won", 0.1);
                }
                if (stage == CrmStage.Lost)
                {
                    Act("Note", $"Closed: {l.LostReason}.", rnd.Next(24, 96));
                    Act("Stage", $"Quoted → Lost ({l.LostReason})", 0.1);
                }
                if (l.NextFollowUpAt != null) Act("Note", $"Follow-up set for {l.NextFollowUpAt.Value.AddHours(5.5):dd MMM yyyy, HH:mm}.", 0.2);
                if (l.ClosedAt != null && l.ClosedAt < l.LastActivityAt) l.ClosedAt = l.LastActivityAt;
            }
            await db.SaveChangesAsync();
        }
        db.SiteSettings.Add(new SiteSetting { Key = Marker, Value = now.ToString("O") });
        await db.SaveChangesAsync();
        await tx.CommitAsync();
        // Leads from existing offline / request bookings and website orders.
        foreach (var a in agencies) { try { await crm.SyncAsync(a.Id); } catch (Exception) { /* a sync problem must not undo the sample data */ } }
        var linked = await db.CrmLeads.CountAsync(l => l.BookingId != null || l.ChannelOrderId != null);
        return [$"{leads} enquiries for {agencies.Count} test agencies", $"{acts} calls, messages, notes and stage changes", $"{linked} leads linked to bookings and website orders"];
    }
}

/// <summary>
/// Test servers fill themselves (owner, 20 Nov 2026: "no need to fill it"): with <c>SampleData:Auto</c> on, the showcase agencies, the sample
/// activity and the CRM enquiries are added once, shortly after start (each has its own once-per-database marker). On for the dev PC and the
/// live test server; off in the API test runs (exact numbers) and must be off for the real launch (clean database).
/// </summary>
public class SampleDataJob(IServiceScopeFactory scopes, IConfiguration config, ILogger<SampleDataJob> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        if (!config.GetValue("SampleData:Auto", false)) return;
        try { await Task.Delay(TimeSpan.FromSeconds(5), ct); } catch (OperationCanceledException) { return; }
        async Task Run(string name, Func<IServiceProvider, Task<bool>> already, Func<IServiceProvider, Task> run)
        {
            try
            {
                using var scope = scopes.CreateScope();
                if (await already(scope.ServiceProvider)) return;
                await run(scope.ServiceProvider);
                log.LogInformation("Sample data: {Name} added", name);
            }
            catch (Exception e) { log.LogWarning("Sample data: {Name} skipped ({Message})", name, e.Message); }
        }
        if (Features.Crm) await Run("CRM enquiries", sp => sp.GetRequiredService<CrmSampleData>().AlreadyAsync(), sp => sp.GetRequiredService<CrmSampleData>().RunAsync());
        await Run("all-products test pair", sp => sp.GetRequiredService<AllProductsData>().AlreadyAsync(), sp => sp.GetRequiredService<AllProductsData>().RunAsync());
        await Run("staff logins", sp => StaffSampleData.AlreadyAsync(sp.GetRequiredService<AppDbContext>()), sp => StaffSampleData.RunAsync(sp.GetRequiredService<AppDbContext>()));
        await Run("staff SLA", sp => sp.GetRequiredService<StaffSlaService>().SampleAlreadyAsync(), sp => sp.GetRequiredService<StaffSlaService>().SampleAsync());
        await Run("mini-sites", sp => MiniSiteSamples.AlreadyAsync(sp.GetRequiredService<AppDbContext>()), MiniSiteSamples.RunAsync);
        await Run("home page opt-in", sp => HomeShowcaseService.SampleOptInDoneAsync(sp.GetRequiredService<AppDbContext>()), sp => sp.GetRequiredService<HomeShowcaseService>().SampleOptInAsync());
        await Run("business types", sp => Seeder.BusinessTypesSetAsync(sp.GetRequiredService<AppDbContext>()), sp => Seeder.SetBusinessTypesAsync(sp.GetRequiredService<AppDbContext>()));
        await Run("test payment gateways", sp => Seeder.DemoGatewaysSetAsync(sp.GetRequiredService<AppDbContext>()), sp => Seeder.SetDemoGatewaysAsync(sp.GetRequiredService<AppDbContext>()));
    }
}
