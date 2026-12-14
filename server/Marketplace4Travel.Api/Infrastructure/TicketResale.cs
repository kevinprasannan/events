using System.Globalization;
using System.Security.Cryptography;
using System.Text.RegularExpressions;
using Marketplace4Travel.Api.Controllers;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>Admin rules for movie/event ticket resale.</summary>
/// <summary>Safety rules (owner, 24 Nov 2026: "ticket resale any legal issue", chose all six): blocked events (organisers that don't allow resale,
/// cricket / IPL by default), the seller's declaration, seller check (None / IdNumber / Verified), monthly value cap per seller (0 = none),
/// markets where resale is open ("IN" by default), ticket files deleted N days after the show.</summary>
public record TicketSettingsDto(bool Enabled, bool AutoPublish, decimal FeePercent, FeePayer FeePayer,
    int MaxPerShow, int MaxListingsPerMonth, int HoldHoursAfterShow, int StopSalesMinutesBeforeShow, bool AllowTravellers,
    string? BlockedEvents = null, bool RequireDeclaration = true, string SellerCheck = "IdNumber", decimal MaxValuePerMonth = 0,
    string Markets = "IN", int DeleteFilesAfterDays = 30);
public record TicketReportRequest(int? ListingId, string? EventName, string Reason, string? Details, string ReporterName, string ReporterEmail, string? Organisation);

public record TicketFees(decimal Price, decimal BuyerFee, decimal SellerFee, decimal Total, decimal SellerPayout);

/// <summary>
/// Resale of unused movie and event tickets between agents (and to travellers on agents' portals).
/// Anti-black-market: the buyer's total can never exceed the price printed on the original ticket,
/// the original ticket/invoice is required, the same ticket can't be listed twice, and quantities are limited.
/// </summary>
public class TicketResale(AppDbContext db, NotificationService notify, IWebHostEnvironment env, IConfiguration config, MessageQueue queue, UploadGuard guard)
{
    public static readonly TimeSpan ReserveFor = TimeSpan.FromMinutes(15);

    // ---------------- Settings & fees ----------------

    public async Task<TicketSettingsDto> GetSettingsAsync()
    {
        var all = await db.SiteSettings.AsNoTracking().Where(s => s.Key.StartsWith("tickets.")).ToDictionaryAsync(s => s.Key, s => s.Value);
        string S(string k, string d) => all.TryGetValue("tickets." + k, out var v) ? v : d;
        int I(string k, int d) => int.TryParse(S(k, d.ToString(CultureInfo.InvariantCulture)), out var v) ? v : d;
        return new TicketSettingsDto(S("enabled", "true") == "true", S("autoPublish", "true") == "true",
            decimal.TryParse(S("feePercent", "5"), NumberStyles.Number, CultureInfo.InvariantCulture, out var f) ? f : 5,
            Enum.TryParse<FeePayer>(S("feePayer", "Seller"), out var fp) ? fp : FeePayer.Seller,
            I("maxPerShow", 4), I("maxListingsPerMonth", 20), I("holdHours", 6), I("stopSalesMinutes", 30), S("travellers", "true") == "true",
            S("blocked", DefaultBlocked), S("declaration", "true") == "true", S("sellerCheck", "IdNumber"),
            decimal.TryParse(S("maxValueMonth", "0"), NumberStyles.Number, CultureInfo.InvariantCulture, out var mv) ? mv : 0,
            S("markets", "IN"), I("deleteDays", 30));
    }

    public async Task SaveSettingsAsync(TicketSettingsDto s)
    {
        if (s.FeePercent is < 0 or > 50) throw new AppException("Fee must be between 0% and 50%.");
        if (s.MaxPerShow is < 1 or > 50 || s.MaxListingsPerMonth is < 1 or > 1000) throw new AppException("Limits are out of range.");
        if (s.HoldHoursAfterShow is < 0 or > 168 || s.StopSalesMinutesBeforeShow is < 0 or > 1440) throw new AppException("Times are out of range.");
        if (s.SellerCheck is not ("None" or "IdNumber" or "Verified")) throw new AppException("Choose how sellers are checked.");
        if (s.MaxValuePerMonth < 0 || s.DeleteFilesAfterDays is < 1 or > 365) throw new AppException("Limits are out of range.");
        var markets = string.Join(",", (s.Markets ?? "").Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).Select(m => m.ToUpperInvariant()).Where(m => m is "IN" or "AE" or "US").Distinct());
        var blocked = string.Join("\n", Words(s.BlockedEvents));
        if (blocked.Length > 3900) throw new AppException("The blocked events list is too long.");
        var values = new Dictionary<string, string>
        {
            ["tickets.enabled"] = s.Enabled ? "true" : "false", ["tickets.autoPublish"] = s.AutoPublish ? "true" : "false",
            ["tickets.feePercent"] = s.FeePercent.ToString(CultureInfo.InvariantCulture), ["tickets.feePayer"] = s.FeePayer.ToString(),
            ["tickets.maxPerShow"] = s.MaxPerShow.ToString(CultureInfo.InvariantCulture), ["tickets.maxListingsPerMonth"] = s.MaxListingsPerMonth.ToString(CultureInfo.InvariantCulture),
            ["tickets.holdHours"] = s.HoldHoursAfterShow.ToString(CultureInfo.InvariantCulture), ["tickets.stopSalesMinutes"] = s.StopSalesMinutesBeforeShow.ToString(CultureInfo.InvariantCulture),
            ["tickets.travellers"] = s.AllowTravellers ? "true" : "false",
            ["tickets.blocked"] = blocked, ["tickets.declaration"] = s.RequireDeclaration ? "true" : "false", ["tickets.sellerCheck"] = s.SellerCheck,
            ["tickets.maxValueMonth"] = s.MaxValuePerMonth.ToString(CultureInfo.InvariantCulture), ["tickets.markets"] = markets,
            ["tickets.deleteDays"] = s.DeleteFilesAfterDays.ToString(CultureInfo.InvariantCulture),
        };
        var existing = await db.SiteSettings.Where(x => values.Keys.Contains(x.Key)).ToDictionaryAsync(x => x.Key);
        foreach (var (k, v) in values)
            if (existing.TryGetValue(k, out var row)) row.Value = v;
            else db.SiteSettings.Add(new SiteSetting { Key = k, Value = v });
        await db.SaveChangesAsync();
        await RemoveBlockedAsync(await GetSettingsAsync());
    }

    // ---------------- Safety: blocked events, markets ----------------

    /// <summary>Cricket and IPL: organisers (BCCI / franchises) don't allow resale and check names at the gate.</summary>
    public const string DefaultBlocked = "IPL\nIndian Premier League\ncricket\nT20\nODI\nTest match\nWorld Cup\nBCCI\nWPL";
    public static List<string> Words(string? list) => (list ?? "").Split(['\n', ',', ';'], StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
        .Where(w => w.Length >= 2).Select(w => w.Length > 80 ? w[..80] : w).Distinct(StringComparer.OrdinalIgnoreCase).ToList();
    /// <summary>The blocked word or phrase found in the ticket's text (whole words, any case), or null.</summary>
    public static string? BlockedWord(string? list, params string?[] texts)
    {
        var text = string.Join(" ", texts.Where(t => !string.IsNullOrWhiteSpace(t)));
        return Words(list).FirstOrDefault(w => Regex.IsMatch(text, $@"(?<![A-Za-z0-9]){Regex.Escape(w)}(?![A-Za-z0-9])", RegexOptions.IgnoreCase));
    }
    public static List<string> MarketList(TicketSettingsDto s) => s.Markets.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).ToList();

    /// <summary>Unsold listings of a newly blocked event are taken down (the seller is told).</summary>
    public async Task RemoveBlockedAsync(TicketSettingsDto s, CancellationToken ct = default)
    {
        if (Words(s.BlockedEvents).Count == 0) return;
        var open = await db.TicketListings.Where(l => l.Status == TicketListingStatus.Live || l.Status == TicketListingStatus.PendingReview).ToListAsync(ct);
        foreach (var l in open)
        {
            if (BlockedWord(s.BlockedEvents, l.Title, l.Venue, l.Notes, l.SeatInfo) is not { } w) continue;
            l.Status = TicketListingStatus.Removed; l.ReviewNote = $"Resale of \"{w}\" events is not allowed (the organiser doesn't allow it).";
            await notify.NotifyAsync(l.SellerId, "ticket.review", "Ticket listing removed", $"{l.Title}: {l.ReviewNote}", "/app/tickets?tab=selling");
        }
        await db.SaveChangesAsync(ct);
    }

    public static TicketFees Fees(decimal price, TicketSettingsDto s)
    {
        var fee = Math.Round(price * s.FeePercent / 100m, 2);
        var buyerFee = s.FeePayer switch { FeePayer.Buyer => fee, FeePayer.Split => Math.Round(fee / 2, 2), _ => 0 };
        var sellerFee = fee - buyerFee;
        return new TicketFees(price, buyerFee, sellerFee, price + buyerFee, price - sellerFee);
    }

    /// <summary>Highest asking price allowed so that the buyer's total stays at or below the printed price.</summary>
    public static decimal MaxPrice(decimal facePrice, TicketSettingsDto s)
    {
        var buyerShare = s.FeePayer switch { FeePayer.Buyer => s.FeePercent / 100m, FeePayer.Split => s.FeePercent / 200m, _ => 0 };
        var max = Math.Floor(facePrice / (1 + buyerShare) * 100) / 100;
        while (Fees(max, s).Total > facePrice) max -= 0.01m;
        return max;
    }

    // ---------------- Private ticket files ----------------

    private string Root => Path.GetFullPath(config["PrivateFiles:Path"] ?? Path.Combine(env.ContentRootPath, "private-files"));

    /// <summary>Saves an uploaded ticket/invoice outside any public folder. Returns a file id and its SHA-256.</summary>
    public async Task<(string FileId, string Hash)> SaveFileAsync(IFormFile file)
    {
        // Size (admin), limits, type + content, risky PDFs, clean photos: UploadGuard. The duplicate-check fingerprint is the SHA-256 of the
        // ORIGINAL file (before a photo is cleaned), so the same ticket uploaded twice is still caught.
        var up = await guard.CheckAsync(file, UploadAreas.Tickets, TicketTypes, "Upload the ticket as a PDF, JPG, PNG or WEBP.", "Attach the ticket or invoice.");
        var dir = Path.Combine(Root, "tickets");
        Directory.CreateDirectory(dir);
        var id = Guid.NewGuid().ToString("N") + up.Ext;
        await File.WriteAllBytesAsync(Path.Combine(dir, id), up.Bytes);
        await guard.AcceptedAsync(up, id);
        return (id, up.OriginalHash);
    }

    private static readonly Dictionary<string, string> TicketTypes = new(StringComparer.OrdinalIgnoreCase)
        { ["application/pdf"] = ".pdf", ["image/jpeg"] = ".jpg", ["image/png"] = ".png", ["image/webp"] = ".webp" };

    public (string Path, string ContentType) FilePath(string fileId)
    {
        if (!Regex.IsMatch(fileId, @"^[a-f0-9]{32}\.(pdf|jpg|png|webp)$")) throw new AppException("File not found.", 404);
        var path = Path.Combine(Root, "tickets", fileId);
        if (!File.Exists(path)) throw new AppException("File not found.", 404);
        var type = Path.GetExtension(fileId) switch { ".pdf" => "application/pdf", ".png" => "image/png", ".webp" => "image/webp", _ => "image/jpeg" };
        return (path, type);
    }

    private static string NormRef(string r) => Regex.Replace(r.ToUpperInvariant(), @"[^A-Z0-9]", "");

    // ---------------- Listings ----------------

    private static readonly TicketListingStatus[] Active = [TicketListingStatus.PendingReview, TicketListingStatus.Live, TicketListingStatus.Sold];

    public async Task<TicketListing> CreateAsync(int sellerId, TicketListingRequest r)
    {
        var s = await GetSettingsAsync();
        if (!s.Enabled) throw new AppException("Ticket resale is switched off.");
        var seller = await db.Users.FirstAsync(u => u.Id == sellerId);
        if (seller.Status != AccountStatus.Active) throw new AppException("Your account must be active to sell tickets.", 403);
        if (!MarketList(s).Contains(seller.MarketCode)) throw new AppException("Ticket resale isn't open in your market yet.", 403);
        if (BlockedWord(s.BlockedEvents, r.Title, r.Venue, r.Notes, r.SeatInfo) is { } blockedWord)
            throw new AppException($"Tickets for \"{blockedWord}\" events can't be resold on {Brand.Name}: the organiser doesn't allow resale.");
        if (s.RequireDeclaration && !r.DeclaredTransferable)
            throw new AppException("Confirm that the organiser allows this ticket to be transferred and that no name or ID is checked at entry.");
        string? idType = null, idNumber = null;
        if (s.SellerCheck == "Verified")
        {
            if (!await db.SupplierTrusts.AnyAsync(t => t.UserId == sellerId && t.Status == VerificationStatus.Verified))
                throw new AppException("Only verified agencies can resell tickets. Send your company documents on Trust & verification first.", 403);
        }
        else if (s.SellerCheck == "IdNumber")
        {
            idNumber = Regex.Replace((r.SellerIdNumber ?? "").ToUpperInvariant(), @"[\s-]", "");
            idType = seller.MarketCode == "IN" ? "PAN" : seller.MarketCode == "AE" ? "Emirates ID / trade licence" : "ID / EIN";
            if (seller.MarketCode == "IN" ? !Regex.IsMatch(idNumber, "^[A-Z]{5}[0-9]{4}[A-Z]$") : !Regex.IsMatch(idNumber, "^[A-Z0-9]{5,30}$"))
                throw new AppException(seller.MarketCode == "IN" ? "Enter a valid PAN (like ABCDE1234F) to resell tickets." : "Enter your ID or trade licence number to resell tickets.");
        }
        if (string.IsNullOrWhiteSpace(r.Title) || string.IsNullOrWhiteSpace(r.Venue) || string.IsNullOrWhiteSpace(r.City)) throw new AppException("Enter the movie/event name, venue and city.");
        if (string.IsNullOrWhiteSpace(r.BookingRef)) throw new AppException("Enter the booking ID printed on the ticket.");
        if (r.Quantity is < 1 or > 20) throw new AppException("Number of tickets must be between 1 and 20.");
        if (r.FacePrice <= 0) throw new AppException("Enter the price printed on the ticket.");
        if (r.Price <= 0) throw new AppException("Enter your selling price.");
        var showAt = DateTime.SpecifyKind(r.ShowAt, DateTimeKind.Utc);
        if (showAt < DateTime.UtcNow.AddMinutes(s.StopSalesMinutesBeforeShow + 30)) throw new AppException("This show is too soon to resell. Listings close shortly before the show.");
        if (showAt > DateTime.UtcNow.AddMonths(12)) throw new AppException("The show date looks wrong.");

        // Anti-black-market: never above the printed price (including any fee the buyer pays).
        var max = MaxPrice(r.FacePrice, s);
        if (r.Price > max)
            throw new AppException(max < r.FacePrice
                ? $"The most you can ask is {r.Currency} {max:N2}, so that the buyer's total (with the {s.FeePercent:0.##}% fee) stays at or below the printed {r.Currency} {r.FacePrice:N2}."
                : $"Resale price can't be more than the printed ticket price ({r.Currency} {r.FacePrice:N2}).");

        // The original ticket/invoice is required.
        if (string.IsNullOrWhiteSpace(r.FileId)) throw new AppException("Attach the original ticket or invoice.");
        // Fingerprint computed here from the stored file (never trusted from the browser).
        var fileHash = Convert.ToHexString(SHA256.HashData(await File.ReadAllBytesAsync(FilePath(r.FileId).Path))).ToLowerInvariant();
        if (await db.TicketListings.AnyAsync(l => l.TicketFile == r.FileId)) throw new AppException("Upload the ticket again.");

        // Same ticket can't be listed twice (by anyone).
        var bookingRef = NormRef(r.BookingRef);
        if (bookingRef.Length < 4) throw new AppException("The booking ID looks too short.");
        var dup = await db.TicketListings.AnyAsync(l => (l.BookingRef == bookingRef || l.TicketFileHash == fileHash) &&
                                                        (Active.Contains(l.Status) || l.SellerId != sellerId));
        if (dup) throw new AppException("This ticket has already been listed for resale.");

        // Quantity limits.
        var title = r.Title.Trim();
        var sameShow = await db.TicketListings.Where(l => l.SellerId == sellerId && Active.Contains(l.Status) && l.ShowAt == showAt && l.Title.ToLower() == title.ToLower())
            .SumAsync(l => (int?)l.Quantity) ?? 0;
        if (sameShow + r.Quantity > s.MaxPerShow) throw new AppException($"You can resell at most {s.MaxPerShow} tickets for one show.");
        var monthStart = new DateTime(DateTime.UtcNow.Year, DateTime.UtcNow.Month, 1, 0, 0, 0, DateTimeKind.Utc);
        if (await db.TicketListings.CountAsync(l => l.SellerId == sellerId && l.CreatedAt >= monthStart) >= s.MaxListingsPerMonth)
            throw new AppException($"You can create up to {s.MaxListingsPerMonth} resale listings a month.");
        if (s.MaxValuePerMonth > 0)
        {
            var value = await db.TicketListings.Where(l => l.SellerId == sellerId && l.CreatedAt >= monthStart && l.Status != TicketListingStatus.Rejected && l.Status != TicketListingStatus.Withdrawn)
                .SumAsync(l => (decimal?)l.FacePrice) ?? 0;
            if (value + r.FacePrice > s.MaxValuePerMonth) throw new AppException($"You can resell tickets worth up to {s.MaxValuePerMonth:N0} (printed price) a month.");
        }

        var currency = string.IsNullOrWhiteSpace(r.Currency) ? Contracts.Currencies.Split(seller.TradeCurrencies).FirstOrDefault() ?? "INR" : r.Currency.Trim().ToUpperInvariant();
        var l = new TicketListing
        {
            SellerId = sellerId, Kind = r.Kind, Title = title, Venue = r.Venue.Trim(), City = r.City.Trim(), ShowAt = showAt,
            SeatInfo = string.IsNullOrWhiteSpace(r.SeatInfo) ? null : r.SeatInfo.Trim(), Quantity = r.Quantity, Currency = currency,
            FacePrice = Math.Round(r.FacePrice, 2), Price = Math.Round(r.Price, 2), BookingRef = bookingRef, TicketFile = r.FileId, TicketFileHash = fileHash,
            Notes = string.IsNullOrWhiteSpace(r.Notes) ? null : r.Notes.Trim(), MarketCode = seller.MarketCode,
            DeclaredTransferable = r.DeclaredTransferable, SellerIdType = idType, SellerIdNumber = idNumber,
            Status = s.AutoPublish ? TicketListingStatus.Live : TicketListingStatus.PendingReview,
        };
        db.TicketListings.Add(l);
        if (!s.AutoPublish)
            await notify.NotifyAdminsAsync("ticket.review", "Ticket to review", $"{seller.AgencyName} listed {l.Quantity} × {l.Title} ({l.City}) for resale.", "/admin/tickets");
        await db.SaveChangesAsync();
        return l;
    }

    /// <summary>Tickets a buyer can buy now: live, not reserved, not too close to the show.</summary>
    public async Task<IQueryable<TicketListing>> BuyableAsync(string? market)
    {
        var s = await GetSettingsAsync();
        var cutoff = DateTime.UtcNow.AddMinutes(s.StopSalesMinutesBeforeShow);
        var now = DateTime.UtcNow;
        var q = db.TicketListings.Include(l => l.Seller).Where(l => s.Enabled && l.Status == TicketListingStatus.Live && l.ShowAt > cutoff && (l.ReservedUntil == null || l.ReservedUntil < now));
        if (!string.IsNullOrWhiteSpace(market)) q = q.Where(l => l.MarketCode == market);
        var markets = MarketList(s);
        return q.Where(l => markets.Contains(l.MarketCode));
    }

    // ---------------- Buying ----------------

    /// <summary>Reserves the ticket for the buyer and creates the sale awaiting payment.</summary>
    public async Task<TicketSale> StartPurchaseAsync(int listingId, int? buyerUserId, int? portalId, string name, string? email, string? phone, string? market)
    {
        var s = await GetSettingsAsync();
        var l = await (await BuyableAsync(market)).FirstOrDefaultAsync(x => x.Id == listingId)
                ?? throw new AppException("Sorry, this ticket is no longer available.", 404);
        if (buyerUserId == l.SellerId) throw new AppException("You can't buy your own ticket.");
        if (string.IsNullOrWhiteSpace(name)) throw new AppException("Enter your name.");
        if (portalId != null && (string.IsNullOrWhiteSpace(email) || string.IsNullOrWhiteSpace(phone))) throw new AppException("Enter your email and mobile number.");
        var fees = Fees(l.Price, s);
        if (fees.Total > l.FacePrice) throw new AppException("This ticket's price is above the printed price and can't be sold.");
        l.ReservedUntil = DateTime.UtcNow.Add(ReserveFor);
        var sale = new TicketSale
        {
            Reference = $"TKT{DateTime.UtcNow:yyMMdd}{Crypto.RandomCode(5)}", ListingId = l.Id, BuyerUserId = buyerUserId, PortalId = portalId,
            BuyerName = name.Trim(), BuyerEmail = email?.Trim(), BuyerPhone = phone?.Trim(), Currency = l.Currency,
            Price = fees.Price, BuyerFee = fees.BuyerFee, SellerFee = fees.SellerFee, Total = fees.Total, SellerPayout = fees.SellerPayout,
        };
        db.TicketSales.Add(sale);
        await db.SaveChangesAsync();
        return sale;
    }

    /// <summary>Payment confirmed by the gateway: the ticket is sold and the money is held.</summary>
    public async Task MarkPaidAsync(int saleId, string gatewayPaymentId)
    {
        var sale = await db.TicketSales.Include(x => x.Listing).ThenInclude(l => l.Seller).FirstAsync(x => x.Id == saleId);
        if (sale.Status != TicketSaleStatus.AwaitingPayment) return;
        sale.Status = TicketSaleStatus.Paid; sale.PaidAt = DateTime.UtcNow; sale.PaymentReference = gatewayPaymentId;
        var l = sale.Listing;
        l.Status = TicketListingStatus.Sold; l.SoldAt = DateTime.UtcNow; l.ReservedUntil = null;
        // Any other unpaid attempt on the same ticket is cancelled.
        foreach (var other in await db.TicketSales.Where(x => x.ListingId == l.Id && x.Id != sale.Id && x.Status == TicketSaleStatus.AwaitingPayment).ToListAsync())
            other.Status = TicketSaleStatus.Cancelled;
        await notify.NotifyAsync(l.SellerId, "ticket.sold", "Your ticket sold",
            $"{l.Quantity} × {l.Title} ({l.ShowAt:dd MMM yyyy, HH:mm}) sold for {l.Currency} {sale.Price:N0}. You'll receive {l.Currency} {sale.SellerPayout:N0} after the buyer confirms or the show starts.", "/app/tickets?tab=selling");
        if (sale.BuyerUserId is { } b)
            await notify.NotifyAsync(b, "ticket.bought", "Ticket purchased", $"{sale.Reference}: your ticket for {l.Title} is ready to download.", "/app/tickets?tab=purchases");
    }

    public async Task ConfirmAsync(TicketSale sale)
    {
        if (sale.Status != TicketSaleStatus.Paid) throw new AppException("This purchase can't be confirmed now.");
        await CompleteAsync(sale, "Confirmed by the buyer");
        await db.SaveChangesAsync();
    }

    private async Task CompleteAsync(TicketSale sale, string note)
    {
        sale.Status = TicketSaleStatus.Completed; sale.CompletedAt = DateTime.UtcNow; sale.ResolutionNote ??= note;
        sale.PayoutStatus = PayoutStatus.Pending;
        var l = sale.Listing;
        await notify.NotifyAsync(l.SellerId, "ticket.released", "Ticket sale completed",
            $"{sale.Reference}: {l.Currency} {sale.SellerPayout:N0} for {l.Title} is released to you. {Brand.Name} will transfer it.", "/app/tickets?tab=selling", email: false);
        await notify.NotifyAdminsAsync("ticket.payout", "Ticket payout due", $"{sale.Reference}: pay {l.Currency} {sale.SellerPayout:N0} to {l.Seller.AgencyName}.", "/admin/tickets");
    }

    public async Task DisputeAsync(TicketSale sale, string? reason)
    {
        var s = await GetSettingsAsync();
        if (sale.Status != TicketSaleStatus.Paid) throw new AppException("Problems can only be reported before the purchase is completed.");
        if (DateTime.UtcNow > sale.Listing.ShowAt.AddHours(s.HoldHoursAfterShow)) throw new AppException("The time to report a problem has passed.");
        if (string.IsNullOrWhiteSpace(reason)) throw new AppException("Tell us what went wrong.");
        sale.Status = TicketSaleStatus.Disputed; sale.DisputedAt = DateTime.UtcNow; sale.DisputeReason = reason.Trim();
        await notify.NotifyAdminsAsync("ticket.dispute", "Ticket problem reported", $"{sale.Reference} ({sale.Listing.Title}): {sale.DisputeReason}", "/admin/tickets");
        await notify.NotifyAsync(sale.Listing.SellerId, "ticket.dispute", "Buyer reported a problem",
            $"{sale.Reference} ({sale.Listing.Title}): \"{sale.DisputeReason}\". Payment is on hold while {Brand.Name} reviews it.", "/app/tickets?tab=selling");
        await db.SaveChangesAsync();
    }

    /// <summary>Admin decision on a held or disputed sale.</summary>
    public async Task ResolveAsync(TicketSale sale, bool refund, string? note)
    {
        if (sale.Status is not (TicketSaleStatus.Paid or TicketSaleStatus.Disputed)) throw new AppException("Only held or disputed sales can be resolved.");
        sale.ResolutionNote = string.IsNullOrWhiteSpace(note) ? null : note.Trim();
        if (refund)
        {
            sale.Status = TicketSaleStatus.Refunded; sale.CompletedAt = DateTime.UtcNow;
            sale.Listing.Status = TicketListingStatus.Removed;
            sale.Listing.ReviewNote = "Removed after a refund: " + (sale.ResolutionNote ?? "ticket did not work");
            await notify.NotifyAsync(sale.Listing.SellerId, "ticket.refunded", "Ticket sale refunded",
                $"{sale.Reference} ({sale.Listing.Title}) was refunded to the buyer.{(sale.ResolutionNote != null ? $" Note: {sale.ResolutionNote}" : "")}", "/app/tickets?tab=selling");
            if (sale.BuyerUserId is { } b) await notify.NotifyAsync(b, "ticket.refunded", "Refund approved", $"{sale.Reference}: your refund of {sale.Currency} {sale.Total:N0} is being processed.", "/app/tickets?tab=purchases");
        }
        else await CompleteAsync(sale, "Released by admin");
        await db.SaveChangesAsync();
    }

    /// <summary>Development demo: a few resale tickets with small PDF "tickets".</summary>
    public async Task SeedDemoAsync()
    {
        if (await db.TicketListings.AnyAsync()) return;
        var users = await db.Users.Where(u => u.Email == "buyer@eventgaruda.com" || u.Email == "himalaya@eventgaruda.com" || u.Email == "coastal@eventgaruda.com").ToDictionaryAsync(u => u.Email);
        if (users.Count < 3) return;
        var dir = Path.Combine(Root, "tickets");
        Directory.CreateDirectory(dir);
        var today = DateTime.UtcNow.Date;
        var demo = new (string Email, TicketKind Kind, string Title, string Venue, string City, DateTime At, string Seats, int Qty, decimal Face, decimal Price, string Ref)[]
        {
            ("buyer@eventgaruda.com", TicketKind.Movie, "Kaavalan Returns (Tamil, 2D)", "PVR Grand Galada", "Chennai", today.AddDays(3).AddHours(13).AddMinutes(30), "Gold, row H 11-12", 2, 900, 750, "BMS8812345"),
            ("himalaya@eventgaruda.com", TicketKind.Event, "Indie Folk Night - Live Concert", "Phoenix Marketcity Arena", "Chennai", today.AddDays(10).AddHours(13), "Fan pit", 2, 4000, 3600, "INS-55821"),
            ("coastal@eventgaruda.com", TicketKind.Movie, "Goa Beach Story (Hindi, IMAX)", "INOX Panjim", "Goa", today.AddDays(2).AddHours(15), "Recliner R4 7-8", 2, 1200, 1000, "PTM7741902"),
        };
        foreach (var d in demo)
        {
            var id = Guid.NewGuid().ToString("N") + ".pdf";
            var text = $"DEMO TICKET  {d.Title}  {d.Venue}  {d.At:dd MMM yyyy HH:mm}  {d.Seats}  Booking {d.Ref}";
            var pdf = System.Text.Encoding.ASCII.GetBytes("%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj " +
                "3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 200]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj " +
                $"4 0 obj<</Length {44 + text.Length}>>stream\nBT /F1 12 Tf 30 100 Td ({text}) Tj ET\nendstream endobj " +
                "5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj trailer<</Root 1 0 R>>\n%%EOF");
            await File.WriteAllBytesAsync(Path.Combine(dir, id), pdf);
            var u = users[d.Email];
            db.TicketListings.Add(new TicketListing
            {
                SellerId = u.Id, Kind = d.Kind, Title = d.Title, Venue = d.Venue, City = d.City, ShowAt = d.At, SeatInfo = d.Seats, Quantity = d.Qty,
                Currency = "INR", FacePrice = d.Face, Price = d.Price, BookingRef = NormRef(d.Ref), TicketFile = id,
                TicketFileHash = Convert.ToHexString(SHA256.HashData(pdf)).ToLowerInvariant(), MarketCode = u.MarketCode, Status = TicketListingStatus.Live,
                Notes = "Can't make it - selling below what I paid.",
            });
        }
        await db.SaveChangesAsync();
    }

    /// <summary>Background: expire old listings, free stale reservations, release held money after the show.</summary>
    public async Task RunJobsAsync(CancellationToken ct)
    {
        var s = await GetSettingsAsync();
        var now = DateTime.UtcNow;
        var cutoff = now.AddMinutes(s.StopSalesMinutesBeforeShow);
        foreach (var l in await db.TicketListings.Where(l => (l.Status == TicketListingStatus.Live || l.Status == TicketListingStatus.PendingReview) && l.ShowAt <= cutoff).ToListAsync(ct))
            l.Status = TicketListingStatus.Expired;
        foreach (var x in await db.TicketSales.Include(x => x.Listing).Where(x => x.Status == TicketSaleStatus.AwaitingPayment && x.CreatedAt < now.AddMinutes(-30)).ToListAsync(ct))
            x.Status = TicketSaleStatus.Cancelled;
        var due = now.AddHours(-s.HoldHoursAfterShow);
        foreach (var x in await db.TicketSales.Include(x => x.Listing).ThenInclude(l => l.Seller).Where(x => x.Status == TicketSaleStatus.Paid && x.Listing.ShowAt <= due).ToListAsync(ct))
            await CompleteAsync(x, "Released automatically after the show");
        await db.SaveChangesAsync(ct);
        await RemoveBlockedAsync(s, ct);
        await DeleteOldFilesAsync(s, ct);
    }

    /// <summary>Ticket files hold names and phone numbers: deleted N days after the show, unless a sale on it is still held or disputed.</summary>
    public async Task<int> DeleteOldFilesAsync(TicketSettingsDto s, CancellationToken ct = default)
    {
        var before = DateTime.UtcNow.AddDays(-s.DeleteFilesAfterDays);
        var old = await db.TicketListings.Where(l => l.FileDeletedAt == null && l.ShowAt < before && l.TicketFile != ""
            && !db.TicketSales.Any(x => x.ListingId == l.Id && (x.Status == TicketSaleStatus.Paid || x.Status == TicketSaleStatus.Disputed))).Take(500).ToListAsync(ct);
        foreach (var l in old)
        {
            try { var (path, _) = FilePath(l.TicketFile); File.Delete(path); Cluster.FileDeleted("private", path, Root); } catch (AppException) { } catch (IOException) { continue; }
            await guard.DeletedAsync(UploadAreas.Tickets, l.TicketFile);
            l.TicketFile = ""; l.FileDeletedAt = DateTime.UtcNow;
        }
        await db.SaveChangesAsync(ct);
        return old.Count;
    }

    // ---------------- Reports (takedown) ----------------

    public static readonly string[] ReportReasons = ["I am the organiser / rights holder", "The organiser doesn't allow resale", "Fake or already used ticket", "Price above the printed price", "Other"];

    public async Task<TicketReport> ReportAsync(TicketReportRequest r, string? ip)
    {
        if (string.IsNullOrWhiteSpace(r.ReporterName) || string.IsNullOrWhiteSpace(r.ReporterEmail) || !Regex.IsMatch(r.ReporterEmail.Trim(), @"^[^@\s]+@[^@\s]+\.[^@\s]+$"))
            throw new AppException("Enter your name and a valid email so we can reply.");
        if (!ReportReasons.Contains(r.Reason)) throw new AppException("Choose a reason.");
        TicketListing? l = r.ListingId is { } id ? await db.TicketListings.FirstOrDefaultAsync(x => x.Id == id) : null;
        var eventName = (l?.Title ?? r.EventName ?? "").Trim();
        if (eventName.Length < 2) throw new AppException("Enter the event or movie name.");
        if (string.IsNullOrWhiteSpace(r.Details) && r.Reason == "Other") throw new AppException("Tell us what is wrong.");
        static string Cut(string? v, int n) { var t = (v ?? "").Trim(); return t.Length > n ? t[..n] : t; }
        var rep = new TicketReport
        {
            Reference = $"TRP{DateTime.UtcNow:yyMMdd}{Crypto.RandomCode(4)}", ListingId = l?.Id, EventName = Cut(eventName, 300), Reason = r.Reason,
            Details = string.IsNullOrWhiteSpace(r.Details) ? null : Cut(r.Details, 3000), ReporterName = Cut(r.ReporterName, 120), ReporterEmail = Cut(r.ReporterEmail, 200),
            Organisation = string.IsNullOrWhiteSpace(r.Organisation) ? null : Cut(r.Organisation, 200), Ip = ip,
        };
        db.TicketReports.Add(rep);
        await db.SaveChangesAsync();
        await notify.NotifyAdminsAsync("ticket.report", "Resale ticket reported", $"{rep.Reference}: {rep.EventName} · {rep.Reason}{(rep.Organisation != null ? $" ({rep.Organisation})" : "")}", "/admin/tickets?tab=reports");
        return rep;
    }

    /// <summary>Admin: "remove" (the listing comes down; a held sale is refunded), "block" (also blocks the event for everyone) or "dismiss".</summary>
    public async Task<TicketReport> DecideReportAsync(int id, string action, string? note, string? blockWord, string admin)
    {
        var rep = await db.TicketReports.Include(x => x.Listing).FirstOrDefaultAsync(x => x.Id == id) ?? throw new AppException("Not found", 404);
        if (rep.Status != "Open") throw new AppException("This report is already decided.");
        if (action is not ("remove" or "block" or "dismiss")) throw new AppException("Choose what to do.");
        if (action == "dismiss" && string.IsNullOrWhiteSpace(note)) throw new AppException("Give a reason for dismissing the report.");
        var l = rep.Listing;
        if (action != "dismiss" && l != null)
        {
            var why = $"Removed after a report ({rep.Reason}){(string.IsNullOrWhiteSpace(note) ? "" : $": {note.Trim()}")}";
            if (l.Status is TicketListingStatus.Live or TicketListingStatus.PendingReview)
            {
                l.Status = TicketListingStatus.Removed; l.ReviewNote = why;
                await notify.NotifyAsync(l.SellerId, "ticket.review", "Ticket listing removed", $"{l.Title}: {why}.", "/app/tickets?tab=selling");
            }
            else if (await db.TicketSales.Include(x => x.Listing).ThenInclude(x => x.Seller)
                         .FirstOrDefaultAsync(x => x.ListingId == l.Id && (x.Status == TicketSaleStatus.Paid || x.Status == TicketSaleStatus.Disputed)) is { } held)
                await ResolveAsync(held, true, why);
        }
        if (action == "block")
        {
            var word = (string.IsNullOrWhiteSpace(blockWord) ? rep.EventName : blockWord).Trim();
            if (word.Length < 2) throw new AppException("Enter the event name to block.");
            var s = await GetSettingsAsync();
            if (!Words(s.BlockedEvents).Contains(word, StringComparer.OrdinalIgnoreCase)) await SaveSettingsAsync(s with { BlockedEvents = (s.BlockedEvents ?? "") + "\n" + word });
        }
        rep.Status = action == "dismiss" ? "Dismissed" : "Removed"; rep.AdminNote = string.IsNullOrWhiteSpace(note) ? null : note.Trim(); rep.DecidedBy = admin; rep.DecidedAt = DateTime.UtcNow;
        queue.Enqueue(new OutgoingMessage("email", rep.ReporterEmail, $"Your report {rep.Reference} | {Brand.Name}",
            $"Hello {rep.ReporterName},\n\nThank you for your report about \"{rep.EventName}\".\n\n" +
            (action == "dismiss" ? $"We checked it and kept the listing. Reason: {rep.AdminNote}" : action == "block" ? $"We removed the listing and blocked resale of this event on {Brand.Name}." : "We removed the listing.") +
            $"\n\n{Brand.Name}"));
        await db.SaveChangesAsync();
        return rep;
    }
}

public class TicketJobs(IServiceScopeFactory scopes, ILogger<TicketJobs> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        try { await Task.Delay(TimeSpan.FromSeconds(15), ct); } catch (OperationCanceledException) { return; }
        while (!ct.IsCancellationRequested)
        {
            try { using var scope = scopes.CreateScope(); await scope.ServiceProvider.GetRequiredService<TicketResale>().RunJobsAsync(ct); }
            catch (OperationCanceledException) { return; }
            catch (Exception ex) { log.LogWarning(ex, "Ticket resale jobs failed"); }
            try { await Task.Delay(TimeSpan.FromMinutes(10), ct); } catch (OperationCanceledException) { return; }
        }
    }
}
