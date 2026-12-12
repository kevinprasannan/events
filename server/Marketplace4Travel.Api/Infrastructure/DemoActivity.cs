using System.Text;
using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

public record DemoActivityResult(List<string> Done, List<string> Skipped);

/// <summary>
/// "Fill sample activity" (owner: fill every screen so each one can be checked): realistic activity between the demo agencies,
/// made through the platform's own services where possible: bookings, visa applications at different steps, ratings, a traveller
/// review, a complaint with chat, a schedule change, an outside booking, platform-fee bills, review requests, a plan request and a
/// support ticket. Needs the demo agencies (*@demo.m4t); runs once (admin can run it again after deleting the marker).
/// Not part of the automatic demo seeding, so the automated tests keep their exact numbers.
/// </summary>
public class DemoActivity(AppDbContext db, MarketService market, VisaService visas, BookingChangeService changes, EscalationService escalation,
    TrustService trust, PlatformFees fees, SlaReviewService sla)
{
    private const string Marker = "demo.activity";
    private static readonly byte[] Pdf = Encoding.ASCII.GetBytes("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF");

    public async Task<bool> AlreadyAsync() => await db.SiteSettings.AnyAsync(s => s.Key == Marker);

    private static IFormFile File(string name)
    {
        var ms = new MemoryStream(Pdf);
        return new FormFile(ms, 0, ms.Length, "file", name) { Headers = new HeaderDictionary(), ContentType = "application/pdf" };
    }

    public async Task<DemoActivityResult> RunAsync()
    {
        if (await AlreadyAsync()) throw new AppException("Sample activity was already added.");
        var u = await db.Users.Where(x => x.Email.EndsWith("@demo.m4t")).ToDictionaryAsync(x => x.Email.Split('@')[0]);
        if (!u.ContainsKey("skyline") || !u.ContainsKey("buyer") || !u.ContainsKey("desert") || !u.ContainsKey("coastal"))
            throw new AppException("The demo agencies are not on this server. Load the demo data first.");
        var done = new List<string>(); var skipped = new List<string>();
        async Task Step(string name, Func<Task> run)
        {
            try { await run(); done.Add(name); }
            catch (Exception ex) { db.ChangeTracker.Clear(); skipped.Add($"{name}: {ex.Message}"); }
        }
        var buyer = u["buyer"]; var skyline = u["skyline"]; var desert = u["desert"]; var coastal = u["coastal"]; var globe = u.GetValueOrDefault("globe");
        var today = DateTime.UtcNow.Date;
        Inventory? Listing(int seller, Func<Inventory, bool> pick) => db.Inventories.AsNoTracking().Where(i => i.SellerId == seller && i.Status == InventoryStatus.Active && i.SourceInventoryId == null).AsEnumerable().FirstOrDefault(pick);

        // 1. Visa applications at different steps (Desert Rose's UAE 30-day visa, bought by Wanderlust).
        var uae = Listing(desert.Id, i => i.VisaJson != null && i.Title.StartsWith("UAE Tourist e-Visa | 30"));
        if (uae != null)
        {
            await Step("Visa application in progress (documents, agency steps, submitted, more information asked)", async () =>
            {
                var b = await market.CreateBookingAsync(buyer.Id, new CreateBookingRequest(uae.Id, 2, today.AddDays(30), [new("Arjun Mehta", 34, "Male", null), new("Kavya Mehta", 31, "Female", null)],
                    "Arjun Mehta", "9000000071", "Family trip to Dubai", PayDirect: true, Rate: new RateSelection("visa", false, [], Visa: new VisaPick(2, 0, false))));
                var t = await visas.TrackerAsync(b.Id, desert.Id, false);
                await market.ConfirmAsync(b.Id, desert.Id, "Visa request accepted.", "UAE-DEMO-1", null, null);
                var a1 = t.Applications[0].Id;
                foreach (var (doc, part) in new[] { ("Photograph", (string?)null), ("Passport", "Front"), ("Passport", "Back"), ("Pan card", "Front"), ("Pan card", "Back") })
                    await visas.UploadAsync(a1, buyer.Id, false, doc, part, File($"{doc.ToLower().Replace(' ', '-')}{(part != null ? "-" + part.ToLower() : "")}.pdf"));
                foreach (var d in await db.VisaDocuments.Where(x => x.ApplicationId == a1).Select(x => x.Id).ToListAsync())
                    await visas.ReviewAsync(d, desert.Id, false, new VisaReviewRequest(true, null));
                await visas.PassportAsync(a1, buyer.Id, false, new VisaPassportRequest("Arjun Mehta", "Z4455667", today.AddYears(6), "Indian"));
                foreach (var st in new[] { VisaStage.Preparation, VisaStage.QualityCheck, VisaStage.ReadyToSubmit })
                    await visas.StageAsync(a1, desert.Id, false, new VisaStageRequest(st, st == VisaStage.QualityCheck ? "Checked by the visa desk" : null));
                await visas.PortalRefAsync(a1, desert.Id, false, "ICP-DEMO-552301");
                await visas.StatusAsync(a1, desert.Id, false, new VisaStatusRequest(VisaStatus.Submitted, "Applied on the ICP portal", null, null, null, null));
                await visas.StatusAsync(a1, desert.Id, false, new VisaStatusRequest(VisaStatus.InfoRequested, "Embassy wants the last 3 months bank statement", null, null, null, null, InfoDueAt: today.AddDays(2)));
                // second traveller: passport expiring soon (shows the checks)
                await visas.PassportAsync(t.Applications[1].Id, buyer.Id, false, new VisaPassportRequest("Kavya R Mehta", "Z9988776", today.AddDays(120), "Indian"));
                await visas.UploadAsync(t.Applications[1].Id, buyer.Id, false, "Passport", "Front", File("passport-front.pdf"));
            });
            await Step("Visa approved and delivered", async () =>
            {
                var b = await market.CreateBookingAsync(buyer.Id, new CreateBookingRequest(uae.Id, 1, today.AddDays(12), [new("Nisha Rao", 28, "Female", null)], "Nisha Rao", "9000000072", null,
                    PayDirect: true, Rate: new RateSelection("visa", false, [], Visa: new VisaPick(1, 0, true))));
                var t = await visas.TrackerAsync(b.Id, desert.Id, false);
                await market.ConfirmAsync(b.Id, desert.Id, "Express visa accepted.", "UAE-DEMO-2", null, null);
                var a = t.Applications[0].Id;
                foreach (var (doc, part) in new[] { ("Photograph", (string?)null), ("Passport", "Front"), ("Passport", "Back"), ("Pan card", "Front"), ("Pan card", "Back") })
                    await visas.UploadAsync(a, buyer.Id, false, doc, part, File("doc.pdf"));
                await visas.StatusAsync(a, desert.Id, false, new VisaStatusRequest(VisaStatus.Submitted, null, null, null, null, null, "ICP-DEMO-552302"));
                await visas.StatusAsync(a, desert.Id, false, new VisaStatusRequest(VisaStatus.Approved, "E-visa issued", null, "784-2026-DEMO", null, null));
                await visas.UploadVisaAsync(a, desert.Id, false, File("e-visa.pdf"));
                await visas.StatusAsync(a, desert.Id, false, new VisaStatusRequest(VisaStatus.Delivered, "E-visa sent", null, null, null, null));
            });
            await Step("New visa request waiting for the supplier", async () =>
                await market.CreateBookingAsync(buyer.Id, new CreateBookingRequest(uae.Id, 1, today.AddDays(45), [new("Rahul Verma", 40, "Male", null)], "Rahul Verma", "9000000073", null,
                    PayDirect: true, Rate: new RateSelection("visa", false, [], Visa: new VisaPick(1, 0, false)))));
        }
        else skipped.Add("Visa: Desert Rose's UAE visa not found");

        // 2. Finished trips with ratings (and one waiting to be rated).
        var flight = Listing(skyline.Id, i => i.Category == InventoryCategory.Airline);
        if (flight != null)
            await Step("Finished trips: ratings and a trip waiting to be rated", async () =>
            {
                var stars = new[] { 5, 4, 0 };
                for (var k = 0; k < stars.Length; k++)
                {
                    var b = await market.CreateBookingAsync(buyer.Id, new CreateBookingRequest(flight.Id, 1, null, [new($"Traveller {k + 1}", 30 + k, "Male", null)], $"Customer {k + 1}", null, null));
                    var row = await db.Bookings.FirstAsync(x => x.Id == b.Id);
                    if (row.Status == BookingStatus.Pending) { await market.ConfirmAsync(b.Id, skyline.Id, null, $"PNR{k}DEMO", null, null); row = await db.Bookings.FirstAsync(x => x.Id == b.Id); }
                    row.TravelDate = today.AddDays(-(10 + k * 5)); row.FulfilledAt ??= row.ConfirmedAt; row.SupplierReference ??= $"PNR{k}DEMO";
                    await db.SaveChangesAsync();
                    if (stars[k] > 0) await trust.RateAsync(await db.Bookings.FirstAsync(x => x.Id == b.Id), buyer.Id, stars[k], stars[k] == 5 ? "Smooth booking, ticket on time." : "Good fare, ticket came a bit late.");
                }
            });

        // 3. Complaint with a booking chat.
        var anyConfirmed = await db.Bookings.Where(b => b.BuyerId == buyer.Id && b.Status == BookingStatus.Confirmed && b.Source == BookingSource.Network).OrderBy(b => b.Id).FirstOrDefaultAsync();
        if (anyConfirmed != null)
        {
            await Step("Complaint and booking chat", async () =>
            {
                await escalation.RaiseAsync(buyer.Id, new ComplaintRequest(anyConfirmed.Id, "Service", "Seat numbers not shared", "The ticket was issued but the seat numbers are missing. Please share them before travel."));
                db.ChatMessages.AddRange(
                    new ChatMessage { ThreadKind = ChatThreadKind.Booking, ThreadId = anyConfirmed.Id, SenderUserId = buyer.Id, SenderName = buyer.AgencyName, SenderRole = "Agent", Body = "Hi, can you share the seat numbers for this booking?" },
                    new ChatMessage { ThreadKind = ChatThreadKind.Booking, ThreadId = anyConfirmed.Id, SenderUserId = anyConfirmed.SellerId, SenderName = "Supplier", SenderRole = "Supplier", Body = "Sure, we'll update them in the ticket details today." });
                await db.SaveChangesAsync();
            });
            // 4. A schedule change waiting for the buyer.
            await Step("Schedule change waiting for the buyer", async () =>
            {
                var b = await db.Bookings.Include(x => x.Inventory).Include(x => x.Buyer).Include(x => x.Seller).FirstAsync(x => x.Id == anyConfirmed.Id);
                await changes.PostAsync(b, b.SellerId, new BookingChangeRequest(BookingChangeKind.Schedule, "04:15", "06:40", "Airline retimed the flight.", true));
            });
        }

        // 5. An outside (offline) booking on My Trips.
        await Step("Outside booking recorded on My Trips", async () =>
        {
            db.ManualBookings.Add(new ManualBooking { BuyerId = buyer.Id, OurReference = $"MAN{DateTime.UtcNow:yyMMdd}{Crypto.RandomCode(5)}", Category = InventoryCategory.Hotel, Title = "Ooty Fern Hill | 2 nights",
                SupplierName = "Fern Hill Resorts (direct)", Reference = "FH-88231", TravelDate = today.AddDays(18), Amount = 14800, Currency = "INR", PaidVia = "Bank transfer", CustomerName = "Deepa S", Travellers = "Deepa S, Kiran S" });
            await db.SaveChangesAsync();
        });

        // 6. A portal (B2C) order with a traveller review.
        var portal = await db.Portals.FirstOrDefaultAsync(p => p.OwnerId == buyer.Id);
        var sold = await db.Bookings.Where(b => b.BuyerId == buyer.Id && b.SellerId == skyline.Id && b.Status == BookingStatus.Confirmed).OrderByDescending(b => b.Id).FirstOrDefaultAsync();
        if (portal != null && sold != null)
            await Step("Portal order with a traveller review", async () =>
            {
                var o = new ChannelOrder
                {
                    Reference = $"ORD{Crypto.RandomCode(6)}", Channel = ChannelKind.PortalB2C, OwnerId = buyer.Id, PortalId = portal.Id, InventoryId = sold.InventoryId, BookingId = sold.Id, Quantity = 1,
                    TravelDate = today.AddDays(-6), CustomerName = "Meera Iyer", CustomerEmail = "meera@example.com", CustomerPhone = "9876500000", Currency = sold.Currency,
                    UnitPrice = sold.TotalAmount, TotalAmount = Math.Round(sold.TotalAmount * 1.08m, 2), CostAmount = sold.TotalAmount, Payment = OrderPayment.Online, Paid = true, PaidAt = DateTime.UtcNow.AddDays(-20),
                    ReviewToken = Convert.ToHexString(System.Security.Cryptography.RandomNumberGenerator.GetBytes(16)).ToLowerInvariant(), ReviewRequestedAt = DateTime.UtcNow.AddDays(-4),
                };
                db.ChannelOrders.Add(o); await db.SaveChangesAsync();
                db.TravellerReviews.Add(new TravellerReview { ChannelOrderId = o.Id, OwnerId = buyer.Id, SupplierId = skyline.Id, PortalId = portal.Id, InventoryId = sold.InventoryId, Name = "Meera", Stars = 5, Comment = "Easy booking and quick confirmation. Will book again!" });
                await db.SaveChangesAsync();
            });

        // 7. Platform fees: charge the sales and make this month's bills.
        await Step("Platform fees and monthly bills", async () => { await fees.SyncAsync(); await fees.RunBillingAsync(includeCurrentMonth: true); });
        // 8. Review requests after travel; trust scores.
        await Step("Review requests and trust scores", async () => { await sla.RunAsync(); await trust.RecomputeAllAsync(); });

        // 9. A plan upgrade request and a support ticket.
        if (globe != null)
            await Step("Plan upgrade request", async () =>
            {
                if (!await db.PlanRequests.AnyAsync(r => r.UserId == globe.Id && r.Status == RequestStatus.Pending))
                { db.PlanRequests.Add(new PlanRequest { UserId = globe.Id, CurrentPlan = globe.Plan, RequestedPlan = PlanTier.Premium, Cycle = BillingCycle.Yearly, PaymentMode = PaymentMode.Offline, PaymentReference = "NEFT-DEMO-1188", Note = "We want to start selling Goa packages." }); await db.SaveChangesAsync(); }
            });
        await Step("Support ticket", async () =>
        {
            db.SupportTickets.Add(new SupportTicket { UserId = coastal.Id, Subject = "How do I add date-wise hotel rates?", Message = "We have different rates for weekends. Where do we set them?" });
            await db.SaveChangesAsync();
        });

        db.SiteSettings.Add(new SiteSetting { Key = Marker, Value = DateTime.UtcNow.ToString("O") });
        await db.SaveChangesAsync();
        return new DemoActivityResult(done, skipped);
    }
}
