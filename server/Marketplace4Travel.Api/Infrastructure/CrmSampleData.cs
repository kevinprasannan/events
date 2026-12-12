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

    private static bool IsTest(string email) => email.EndsWith("@demo.m4t") || email.EndsWith(ShowcaseData.Domain) || email.StartsWith("test.") && email.EndsWith("@test.m4t");

    private static readonly string[] FirstNames = ["Rahul", "Priya", "Amit", "Neha", "Suresh", "Kavya", "Arjun", "Meera", "Vivek", "Anjali", "Karthik", "Divya", "Manoj", "Sana", "Rohan", "Isha", "Deepak", "Fatima", "Joseph", "Lakshmi", "Harish", "Pooja", "Imran", "Sneha"];
    private static readonly string[] LastNames = ["Sharma", "Iyer", "Patel", "Nair", "Reddy", "Gupta", "Menon", "Khan", "Das", "Joshi", "Pillai", "Verma", "Fernandes", "Rao", "Kapoor", "Thomas", "Singh", "Mehta"];
    private static readonly string[] Staff = ["Anita", "Ravi", "Sameer", "Deepa"];
    private static readonly string[] Companies = ["Infosys travel desk", "Sunrise School PTA", "Kumar Textiles", "Apex Pharma HR", "Rotary Club", "TechNova Pvt Ltd", "City Hospital staff club"];

    private record Trip(string Destination, string Title, int Pax, decimal ValueInr, string Tag);
    private static readonly Trip[] IndiaTrips =
    [
        new("Goa", "Goa 4N beach holiday for a family", 4, 62000, "Family"), new("Kerala", "Kerala honeymoon: Munnar + houseboat", 2, 78000, "Honeymoon"),
        new("Kashmir", "Kashmir 6N with Gulmarg and Pahalgam", 4, 115000, "Family"), new("Andaman", "Andaman 5N Havelock and Neil", 2, 84000, "Honeymoon"),
        new("Dubai", "Dubai 5N with desert safari and Abu Dhabi", 3, 145000, "Family"), new("Singapore", "Singapore + Malaysia 7N", 4, 260000, "Family"),
        new("Thailand", "Phuket and Krabi 6N group of friends", 6, 210000, "Group"), new("Maldives", "Maldives water villa 4N", 2, 240000, "Honeymoon"),
        new("Manali", "Manali + Shimla 6N by Volvo", 5, 68000, "Budget"), new("Rajasthan", "Rajasthan heritage 8N Jaipur-Udaipur-Jodhpur", 2, 132000, "VIP"),
        new("Kedarnath", "Kedarnath helicopter yatra", 4, 96000, "Pilgrimage"), new("Bali", "Bali 6N villa with private pool", 2, 168000, "Honeymoon"),
        new("Ooty", "Ooty + Kodaikanal school trip, 40 students", 44, 352000, "Group"), new("Dubai", "Corporate offsite in Dubai, 3N", 18, 990000, "Corporate"),
        new("Schengen", "Schengen visa for a family of four", 4, 36000, "Visa"), new("Goa", "Goa New Year party package", 6, 120000, "Group"),
        new("Kerala", "Ayurveda retreat in Kovalam, 10N", 1, 95000, "Wellness"), new("Sri Lanka", "Sri Lanka 6N Kandy, Ella and Bentota", 2, 118000, "Couple"),
    ];
    private static readonly Trip[] GulfTrips =
    [
        new("Kerala", "Kerala family trip from Dubai, 8N", 4, 160000, "Family"), new("Goa", "Goa long weekend from Abu Dhabi", 2, 70000, "Couple"),
        new("Georgia", "Georgia 5N Tbilisi + Gudauri", 4, 190000, "Family"), new("Baku", "Baku 4N group of friends", 6, 220000, "Group"),
        new("Switzerland", "Switzerland 7N Lucerne-Interlaken", 2, 420000, "Honeymoon"), new("Maldives", "Maldives Eid break 4N", 2, 260000, "Couple"),
        new("Turkey", "Istanbul + Cappadocia 6N", 3, 240000, "Family"), new("Thailand", "Bangkok + Pattaya 5N staff trip", 12, 480000, "Corporate"),
    ];
    private static readonly Trip[] UsTrips =
    [
        new("India", "India trip: Delhi, Agra, Jaipur and Goa, 12N", 4, 620000, "Family"), new("Dubai", "Dubai stopover 3N on the way to India", 3, 150000, "Family"),
        new("Kerala", "Kerala wedding + backwaters, 10N", 6, 540000, "Group"), new("Cancun", "Cancun all-inclusive 5N", 2, 330000, "Couple"),
        new("Hawaii", "Hawaii 7N Maui + Oahu", 2, 520000, "Honeymoon"), new("Kashmir", "Kashmir 7N for parents visiting from Texas", 2, 180000, "Family"),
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
                    Notes = Pick(new[] { "Wants a hotel close to the beach.", "Vegetarian meals only.", "Prefers morning flights.", "Budget is flexible for the right hotel.", "Needs a child seat in transfers.", "Asked for EMI options.", null, null }),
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
                Act("System", kind == CrmKind.Website ? $"Website enquiry: {trip.Title.ToLowerInvariant()}, {trip.Pax} pax." : $"Lead added ({source}).", 0);
                if (stage >= CrmStage.Contacted)
                {
                    Act(Pick(new[] { "Call", "WhatsApp" }), Pick(new[] { $"Spoke to {name.Split(' ')[0]}: dates flexible by a week, wants {trip.Destination} options.", $"Sent {trip.Destination} itinerary ideas on WhatsApp.", "Called, asked for a call back in the evening.", "Understood the budget and hotel preference." }), rnd.Next(1, 6));
                    Act("Stage", $"New → Contacted", 0.1);
                }
                if (stage >= CrmStage.Quoted)
                {
                    Act("Email", $"Quote sent: {cur} {value:N0} for {trip.Pax} pax, hotels and transfers included.", rnd.Next(6, 30));
                    Act("Stage", "Contacted → Quoted", 0.1);
                }
                if (stage >= CrmStage.Negotiating && stage != CrmStage.Lost)
                {
                    Act("Call", Pick(new[] { "Customer asked for 5% off; offered a free airport transfer instead.", "Comparing with another agency; sent a better hotel at the same price.", "Wants to change one hotel to a 5 star; revised quote shared." }), rnd.Next(10, 40));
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
        using var all = Products.Everything(); // demo data of every product, until phase 2 removes the other products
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
        await Run("showcase data", async sp => await sp.GetRequiredService<ShowcaseData>().AlreadyAsync() || await sp.GetRequiredService<AppDbContext>().Users.AnyAsync(u => u.Email.EndsWith(ShowcaseData.Domain), ct),
            sp => sp.GetRequiredService<ShowcaseData>().RunAsync());
        await Run("sample activity", sp => sp.GetRequiredService<DemoActivity>().AlreadyAsync(), sp => sp.GetRequiredService<DemoActivity>().RunAsync());
        await Run("CRM enquiries", sp => sp.GetRequiredService<CrmSampleData>().AlreadyAsync(), sp => sp.GetRequiredService<CrmSampleData>().RunAsync());
        await Run("all-products test pair", sp => sp.GetRequiredService<AllProductsData>().AlreadyAsync(), sp => sp.GetRequiredService<AllProductsData>().RunAsync());
        await Run("insurance and rail test listings", sp => sp.GetRequiredService<AllProductsData>().InsRailAlreadyAsync(), sp => sp.GetRequiredService<AllProductsData>().RunInsuranceRailAsync());
        await Run("charter and MICE test listings", sp => sp.GetRequiredService<AllProductsData>().CharterMiceAlreadyAsync(), sp => sp.GetRequiredService<AllProductsData>().RunCharterMiceAsync());
        await Run("airport-service test listing", sp => sp.GetRequiredService<AllProductsData>().AirportAlreadyAsync(), sp => sp.GetRequiredService<AllProductsData>().RunAirportAsync());
        await Run("sports event test listing", sp => sp.GetRequiredService<AllProductsData>().SportsAlreadyAsync(), sp => sp.GetRequiredService<AllProductsData>().RunSportsAsync());
        await Run("connecting flight test listings", sp => sp.GetRequiredService<AllProductsData>().ConnectionsAlreadyAsync(), sp => sp.GetRequiredService<AllProductsData>().RunConnectionsAsync());
        await Run("staff logins", sp => StaffSampleData.AlreadyAsync(sp.GetRequiredService<AppDbContext>()), sp => StaffSampleData.RunAsync(sp.GetRequiredService<AppDbContext>()));
        await Run("staff SLA", sp => sp.GetRequiredService<StaffSlaService>().SampleAlreadyAsync(), sp => sp.GetRequiredService<StaffSlaService>().SampleAsync());
        await Run("product requests", sp => ProductRequestSampleData.AlreadyAsync(sp.GetRequiredService<AppDbContext>()), ProductRequestSampleData.RunAsync);
        await Run("AI trip planner trips", sp => sp.GetRequiredService<PlannerService>().SampleAlreadyAsync(), sp => sp.GetRequiredService<PlannerService>().SampleAsync());
        await Run("mini-sites", sp => MiniSiteSamples.AlreadyAsync(sp.GetRequiredService<AppDbContext>()), MiniSiteSamples.RunAsync);
        await Run("home page opt-in", sp => HomeShowcaseService.SampleOptInDoneAsync(sp.GetRequiredService<AppDbContext>()), sp => sp.GetRequiredService<HomeShowcaseService>().SampleOptInAsync());
        await Run("travel themes", sp => ThemeSamples.AlreadyAsync(sp.GetRequiredService<AppDbContext>()), ThemeSamples.RunAsync);
    }
}
