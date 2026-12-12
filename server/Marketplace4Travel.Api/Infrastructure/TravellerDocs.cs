using System.Text.RegularExpressions;
using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Controllers;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

public record TravellerDocDto(int Id, int TravellerIndex, string DocType, string? Part, string FileName, string UploadedBy, DateTime UploadedAt, bool Mine);
public record TravellerDocsTraveller(int Index, string Name, List<TravellerDocDto> Documents, bool Complete = true);
/// <summary>Rule: what the booking asks for (DocRules); DueBy: upload-later due date; Missing: travellers without the needed document; IsSeller: the viewer sells it.</summary>
public record TravellerDocsDto(int BookingId, List<TravellerDocsTraveller> Travellers, bool CanUpload, DocRuleDto? Rule = null, DateTime? DueBy = null, int Missing = 0,
    bool IsSeller = false, bool Overdue = false);

/// <summary>
/// Travellers' documents on any booking (owner decision): passports (front / back), PAN cards and other IDs per traveller, optional
/// for every product (mandatory for visas, which use the visa tracker). Private files; every agency in the booking's resale chain sees them.
/// </summary>
public class TravellerDocService(AppDbContext db, NotificationService notify, IConfiguration config, IWebHostEnvironment env, AuditService audit, DocsDueService due, UploadGuard guard)
{
    /// <summary>Passport / PanCard / Other (older rows) plus the ID types by market (26 Nov 2026): Aadhaar (masked only), driving licence, voter ID, Emirates ID, national ID.</summary>
    public static string[] Types => DocRules.AllTypes;
    private string Dir => Path.Combine(Path.GetFullPath(config["PrivateFiles:Path"] ?? Path.Combine(env.ContentRootPath, "private-files")), "travellers");
    private IQueryable<Booking> Full => db.Bookings.Include(b => b.Inventory).Include(b => b.Buyer).Include(b => b.Seller);

    /// <summary>The booking's chain: the root and every resale booking below it. The documents live on the root.</summary>
    private async Task<(Booking Root, List<Booking> Chain)> ChainAsync(int bookingId, int userId, bool isAdmin)
    {
        var b = await Full.FirstOrDefaultAsync(x => x.Id == bookingId) ?? throw new AppException("Not found", 404);
        var root = b;
        for (var k = 0; k < MarketService.MaxChainDepth && root.UpstreamBookingId != null; k++) root = await Full.FirstOrDefaultAsync(x => x.Id == root.UpstreamBookingId) ?? root;
        var chain = new List<Booking> { root }; var level = new List<int> { root.Id };
        for (var k = 0; k < MarketService.MaxChainDepth && level.Count > 0; k++)
        {
            var next = await Full.Where(x => x.UpstreamBookingId != null && level.Contains(x.UpstreamBookingId.Value)).ToListAsync();
            chain.AddRange(next); level = next.Select(x => x.Id).ToList();
        }
        if (!isAdmin && !chain.Any(x => x.BuyerId == userId || x.SellerId == userId)) throw new AppException("Not found", 404);
        return (root, chain);
    }

    private async Task LogAsync(int rootId, int userId, bool isAdmin, string action, string title)
    {
        var name = isAdmin ? $"{Brand.Name} admin" : await db.Users.AsNoTracking().Where(u => u.Id == userId).Select(u => u.AgencyName).FirstAsync();
        await audit.LogAsync(AuditCategory.Booking, action, title, isAdmin ? null : userId, actorName: name, actorRole: isAdmin ? "Admin" : "Agent", actorUserId: userId, entityType: "Booking", entityId: rootId.ToString());
    }

    public async Task<TravellerDocsDto> ListAsync(int bookingId, int userId, bool isAdmin)
    {
        var (root, chain) = await ChainAsync(bookingId, userId, isAdmin);
        var people = Json.Deserialize<List<TravellerDto>>(root.TravellersJson) ?? [];
        var docs = await db.TravellerDocuments.AsNoTracking().Where(d => d.BookingId == root.Id).OrderBy(d => d.Id).ToListAsync();
        var count = Math.Max(people.Count, docs.Select(d => d.TravellerIndex + 1).DefaultIfEmpty(0).Max());
        // The rule of the original listing, for the end buyer's market (the agency that has the travellers).
        var leaf = chain.FirstOrDefault(x => !chain.Any(y => y.UpstreamBookingId == x.Id)) ?? root;
        var rule = DocRules.For(root.Inventory, leaf.Buyer.MarketCode, leaf.Buyer.Country, await due.AadhaarAllowedAsync());
        var travellers = Enumerable.Range(0, Math.Max(1, count)).Select(k => new TravellerDocsTraveller(k, k < people.Count && !string.IsNullOrWhiteSpace(people[k].Name) ? people[k].Name : $"Traveller {k + 1}",
            docs.Where(d => d.TravellerIndex == k).Select(d => new TravellerDocDto(d.Id, d.TravellerIndex, d.DocType, d.Part, d.FileName, d.UploadedByName, d.UploadedAt, d.UploadedById == userId)).ToList(),
            DocRules.Satisfied(rule.Need, docs.Where(d => d.TravellerIndex == k)))).ToList();
        var missing = rule.Need == "none" || rule.Mode == "optional" ? 0 : travellers.Count(t => !t.Complete);
        DateTime? dueBy = rule.Mode == "later" && rule.Need != "none" ? DocRules.DueDate(leaf.TravelDate, leaf.CreatedAt, rule.DaysBefore) : null;
        var open = root.Status is not (BookingStatus.Cancelled or BookingStatus.Rejected);
        return new TravellerDocsDto(root.Id, travellers, open, rule, dueBy, missing, userId != leaf.BuyerId && chain.Any(x => x.SellerId == userId),
            open && dueBy != null && missing > 0 && DateTime.UtcNow.Date > dueBy.Value);
    }

    public async Task UploadAsync(int bookingId, int userId, bool isAdmin, int travellerIndex, string docType, string? part, IFormFile file, bool masked = false)
    {
        var (root, chain) = await ChainAsync(bookingId, userId, isAdmin);
        if (root.Status is BookingStatus.Cancelled or BookingStatus.Rejected) throw new AppException("This booking is closed.");
        if (!Types.Contains(docType)) throw new AppException("Choose the document: Passport, Aadhaar, PAN card, driving licence, voter ID, Emirates ID, national ID or Other.");
        part = string.IsNullOrWhiteSpace(part) ? null : part.Trim();
        if (docType != "Other" && part is not ("Front" or "Back")) throw new AppException("Say which side this is: front or back.");
        // Aadhaar: masked copies only (last 4 digits visible), never the full number; admin can switch Aadhaar uploads off.
        if (docType == "Aadhaar" && !await due.AadhaarAllowedAsync()) throw new AppException("Aadhaar uploads are switched off. Upload another ID.");
        if (docType == "Aadhaar" && !masked) throw new AppException("Only a masked Aadhaar can be uploaded (last 4 digits visible). Tick \"This is a masked Aadhaar\".");
        if (docType == "Other" && part == null) throw new AppException("Name the document, e.g. Aadhaar card.");
        if (part != null && part.Length > 60) part = part[..60];
        var people = Json.Deserialize<List<TravellerDto>>(root.TravellersJson) ?? [];
        if (travellerIndex < 0 || travellerIndex >= Math.Max(1, Math.Max(people.Count, root.Quantity))) throw new AppException("Choose a traveller on the booking.");
        if (await db.TravellerDocuments.CountAsync(d => d.BookingId == root.Id) >= 120) throw new AppException("Too many documents on this booking.");
        // Size (admin), limits, type + content, risky PDFs, clean photos: UploadGuard.
        var u = await guard.CheckAsync(file, UploadAreas.Travellers, UploadGuard.PdfJpgPng, "Upload a PDF, JPG or PNG.");
        Directory.CreateDirectory(Dir);
        var id = Guid.NewGuid().ToString("N") + u.Ext;
        await File.WriteAllBytesAsync(Path.Combine(Dir, id), u.Bytes);
        await guard.AcceptedAsync(u, id);
        var me = await db.Users.AsNoTracking().Where(u => u.Id == userId).Select(u => u.AgencyName).FirstAsync();
        var name = Path.GetFileName(file.FileName ?? "document");
        db.TravellerDocuments.Add(new TravellerDocument { BookingId = root.Id, TravellerIndex = travellerIndex, DocType = docType, Part = part, FileId = id, FileName = name.Length > 120 ? name[..120] : name, UploadedById = userId, UploadedByName = me });
        var who = travellerIndex < people.Count ? people[travellerIndex].Name : $"traveller {travellerIndex + 1}";
        if (root.SellerId != userId)
            await notify.NotifyAsync(root.SellerId, "booking.traveller-doc", $"Traveller document: {root.Reference}", $"{me} uploaded {DocRules.Label(docType)}{(part != null ? $" ({part})" : "")} for {who}.", "/app/sales", email: false);
        await db.SaveChangesAsync();
        await LogAsync(root.Id, userId, isAdmin, "traveller-doc.upload", $"{who}: uploaded {DocRules.Label(docType)}{(part != null ? $" ({part})" : "")} ({root.Reference})");
    }

    public async Task<(string Path, string Type, string Name)> FileAsync(int docId, int userId, bool isAdmin, bool download = false)
    {
        var d = await db.TravellerDocuments.AsNoTracking().FirstOrDefaultAsync(x => x.Id == docId) ?? throw new AppException("Not found", 404);
        var (root, _) = await ChainAsync(d.BookingId, userId, isAdmin);
        await LogAsync(root.Id, userId, isAdmin, download ? "traveller-doc.download" : "traveller-doc.view", $"{(download ? "Downloaded" : "Viewed")} {DocRules.Label(d.DocType)}{(d.Part != null ? $" ({d.Part})" : "")} of traveller {d.TravellerIndex + 1} ({root.Reference})");
        if (!Regex.IsMatch(d.FileId, @"^[a-f0-9]{32}\.(pdf|jpg|png)$")) throw new AppException("File not found.", 404);
        var p = Path.Combine(Dir, d.FileId);
        if (!File.Exists(p)) throw new AppException("File not found.", 404);
        return (p, Path.GetExtension(d.FileId) switch { ".pdf" => "application/pdf", ".png" => "image/png", _ => "image/jpeg" }, d.FileName);
    }

    /// <summary>The agency that uploaded a document can remove it.</summary>
    public async Task DeleteAsync(int docId, int userId)
    {
        var d = await db.TravellerDocuments.FirstOrDefaultAsync(x => x.Id == docId && x.UploadedById == userId) ?? throw new AppException("Not found", 404);
        db.TravellerDocuments.Remove(d);
        await db.SaveChangesAsync();
        await LogAsync(d.BookingId, userId, false, "traveller-doc.delete", $"Removed {DocRules.Label(d.DocType)}{(d.Part != null ? $" ({d.Part})" : "")} of traveller {d.TravellerIndex + 1}");
        try { File.Delete(Path.Combine(Dir, d.FileId)); } catch { /* kept on disk if locked */ }
        Cluster.FileDeleted("private", Path.Combine(Dir, d.FileId), Path.GetFullPath(config["PrivateFiles:Path"] ?? Path.Combine(env.ContentRootPath, "private-files")));
        await guard.DeletedAsync(UploadAreas.Travellers, d.FileId);
    }
}
