using System.Text.RegularExpressions;
using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Controllers;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>A document the applicant must provide. PerTraveller = one per person (passport); otherwise one per booking. FrontBack = two uploads (front and back / last page).</summary>
public record VisaDoc(string Name, string? Description, bool Mandatory, bool PerTraveller = true, bool FrontBack = false);
public record VisaFaq(string Question, string Answer);
/// <summary>
/// A visa product (owner decision: a rich visa listing). Prices are the seller's own (net) per person: embassy fee + service fee,
/// a child price, and an optional express service (extra fee, fewer days).
/// </summary>
public record VisaInfo(string Country, string VisaType, string Entry, int? ValidityDays, int? StayDays, int ProcessingDays,
    decimal EmbassyFee, decimal ServiceFee, decimal? ChildEmbassyFee, decimal? ChildServiceFee,
    bool Express, int? ExpressDays, decimal? ExpressFee, bool EVisa,
    List<VisaDoc> Documents, List<string>? Eligibility, string? RejectionPolicy, List<VisaFaq>? Faqs, List<string>? Notes);
/// <summary>What the buyer picked: adults, children and express service.</summary>
public record VisaPick(int Adults, int Children, bool Express);
public record VisaPriceView(decimal? Adult, decimal? Child, decimal? ExpressExtra);

/// <summary>Part: Front / Back for two-sided documents, the applicant's own label for "Other" documents, else null.</summary>
public record VisaDocDto(int Id, string DocName, string? Part, string FileName, string Status, string? Note, string UploadedBy, DateTime UploadedAt);
public record VisaEventDto(string Status, string? Note, string By, DateTime At, string? Stage = null);
/// <summary>A suggestion for a person to confirm (never blocks): Level = warning / info.</summary>
public record VisaCheckDto(string Level, string Text);
public record VisaPassportDto(string? Name, string? Number, DateTime? Expiry, string? Nationality);
public record VisaApplicationDto(int Id, int TravellerIndex, string TravellerName, string Status, DateTime? ExpectedBy, bool Delayed, string? VisaNumber, string? PortalRef, string? CourierRef,
    string? RejectionReason, bool HasVisaFile, List<VisaDocDto> Documents, List<VisaEventDto> Timeline, List<string> MissingDocs,
    string Stage = "Documents", string Official = "Not submitted", string? InfoRequest = null, DateTime? InfoDueAt = null, VisaPassportDto? Passport = null, List<VisaCheckDto>? Checks = null);
public record VisaStageRequest(VisaStage Stage, string? Note);
public record VisaPassportRequest(string? Name, string? Number, DateTime? Expiry, string? Nationality, bool FromScan = false);
public record VisaActivityDto(string Action, string Title, string By, string Role, DateTime At, string? Ip);
public record VisaTrackerDto(int BookingId, string Reference, string Country, string VisaType, bool EVisa, bool Express, int ProcessingDays, List<VisaDoc> Checklist,
    List<VisaApplicationDto> Applications, bool CanProcess, bool CanUpload, string Overall, string BookingStatus = "Confirmed",
    /// <summary>Who handles it and who asked, as the viewer may see them (each agency sees only its neighbours in a resale chain; admin sees both ends).</summary>
    string? Supplier = null, string? RequestedBy = null);
public record VisaStatusRequest(VisaStatus Status, string? Note, DateTime? ExpectedBy, string? VisaNumber, string? CourierRef, string? RejectionReason, string? PortalRef = null, DateTime? InfoDueAt = null);
public record VisaReviewRequest(bool Accept, string? Note);
public record VisaDeskRow(int BookingId, string Reference, int ApplicationId, string Traveller, string Country, string VisaType, string Status, DateTime? ExpectedBy,
    bool Delayed, int Docs, int MissingDocs, string Buyer, string Seller, bool Mine, DateTime CreatedAt, bool NewRequest = false);

public static class Visas
{
    public static readonly string[] Types = ["Tourist", "Business", "Transit", "Student", "Job Seeker", "Work", "Medical", "Visit family"];
    public static VisaInfo? Parse(string? json) => string.IsNullOrWhiteSpace(json) ? null : Json.Deserialize<VisaInfo>(json);
    public static string? Serialize(VisaInfo? v) => v == null ? null : Json.Serialize(v);
    private static string? C(string? s, int max) => string.IsNullOrWhiteSpace(s) ? null : s.Trim().Length > max ? s.Trim()[..max] : s.Trim();

    public static VisaInfo? Normalize(VisaInfo? v)
    {
        if (v == null) return null;
        if (string.IsNullOrWhiteSpace(v.Country)) throw new AppException("Enter the visa country.");
        if (v.ProcessingDays is < 1 or > 180) throw new AppException("Processing time must be 1 to 180 days.");
        if (v.EmbassyFee < 0 || v.ServiceFee < 0 || v.ChildEmbassyFee < 0 || v.ChildServiceFee < 0 || v.ExpressFee < 0) throw new AppException("Fees can't be negative.");
        if (v.EmbassyFee + v.ServiceFee <= 0) throw new AppException("Enter the embassy fee and / or the service fee.");
        if (v.Express && (v.ExpressDays is not (>= 1) || v.ExpressDays >= v.ProcessingDays)) throw new AppException("Express must be faster than the normal processing time.");
        var docs = (v.Documents ?? []).Where(d => !string.IsNullOrWhiteSpace(d.Name)).Take(25).Select(d => new VisaDoc(C(d.Name, 80)!, C(d.Description, 800), d.Mandatory, d.PerTraveller, d.FrontBack)).ToList();
        if (docs.Count == 0) throw new AppException("List at least one required document (e.g. passport).");
        if (docs.Select(d => d.Name.ToLowerInvariant()).Distinct().Count() != docs.Count) throw new AppException("Two documents have the same name.");
        return new VisaInfo(C(v.Country, 60)!, Types.Contains(v.VisaType) ? v.VisaType : "Tourist", v.Entry == "Multiple" ? "Multiple" : "Single",
            v.ValidityDays is > 0 and <= 3650 ? v.ValidityDays : null, v.StayDays is > 0 and <= 3650 ? v.StayDays : null, v.ProcessingDays,
            Math.Round(v.EmbassyFee, 2), Math.Round(v.ServiceFee, 2), v.ChildEmbassyFee is { } ce ? Math.Round(ce, 2) : null, v.ChildServiceFee is { } cs ? Math.Round(cs, 2) : null,
            v.Express, v.Express ? v.ExpressDays : null, v.Express ? Math.Round(v.ExpressFee ?? 0, 2) : null, v.EVisa, docs,
            (v.Eligibility ?? []).Select(x => C(x, 200)).Where(x => x != null).Take(15).Select(x => x!).ToList(), C(v.RejectionPolicy, 1000),
            (v.Faqs ?? []).Where(f => !string.IsNullOrWhiteSpace(f.Question) && !string.IsNullOrWhiteSpace(f.Answer)).Take(20).Select(f => new VisaFaq(C(f.Question, 200)!, C(f.Answer, 1000)!)).ToList(),
            (v.Notes ?? []).Select(x => C(x, 300)).Where(x => x != null).Take(15).Select(x => x!).ToList());
    }

    public static decimal Adult(VisaInfo v) => v.EmbassyFee + v.ServiceFee;
    public static decimal Child(VisaInfo v) => (v.ChildEmbassyFee ?? v.EmbassyFee) + (v.ChildServiceFee ?? v.ServiceFee);

    /// <summary>The seller's own price for each person on this pick, and the booking summary.</summary>
    public static (List<decimal> People, string Summary) Price(VisaInfo v, VisaPick? pick, int quantity, bool booking)
    {
        var adults = pick?.Adults ?? quantity; var children = pick?.Children ?? 0;
        if (adults < 0 || children < 0 || adults + children == 0) throw new AppException("Enter the number of applicants.");
        if (adults + children != quantity) throw new AppException($"{adults + children} applicant(s) for {quantity} traveller(s): they must match.");
        if (pick?.Express == true && !v.Express) throw new AppException("This visa has no express service.");
        var extra = pick?.Express == true ? v.ExpressFee ?? 0 : 0;
        var people = Enumerable.Repeat(Adult(v) + extra, adults).Concat(Enumerable.Repeat(Child(v) + extra, children)).ToList();
        var days = pick?.Express == true ? v.ExpressDays : v.ProcessingDays;
        var summary = $"{v.Country} {v.VisaType} visa ({v.Entry.ToLowerInvariant()} entry) · {adults} adult(s){(children > 0 ? $", {children} child(ren)" : "")} · {(pick?.Express == true ? "Express" : "Standard")}, about {days} working day(s)";
        return (people, summary);
    }

    public static object View(VisaInfo v, Func<decimal, decimal>? viewerPrice) => new
    {
        v.Country, v.VisaType, v.Entry, v.ValidityDays, v.StayDays, v.ProcessingDays, v.Express, v.ExpressDays, v.EVisa, v.Documents, v.Eligibility, v.RejectionPolicy, v.Faqs, v.Notes,
        Prices = new VisaPriceView(viewerPrice?.Invoke(Adult(v)), viewerPrice?.Invoke(Child(v)),
            v.Express && viewerPrice != null ? Math.Round(viewerPrice(Adult(v) + (v.ExpressFee ?? 0)) - viewerPrice(Adult(v)), 2) : null),
    };
}

/// <summary>
/// The visa application tracker: one application per traveller on the original (root) booking, visible to every agency in the chain.
/// Buyers upload documents; the processing seller reviews them and moves the status: documents received → submitted to the embassy →
/// in process → approved / rejected → delivered (e-visa file or courier). Each step alerts the agencies and the customers.
/// </summary>
public class VisaService(AppDbContext db, NotificationService notify, BookingChangeService changes, IConfiguration config, IWebHostEnvironment env, AuditService audit, UploadGuard guard)
{
    private string Dir => Path.Combine(Path.GetFullPath(config["PrivateFiles:Path"] ?? Path.Combine(env.ContentRootPath, "private-files")), "visa");
    private static readonly VisaStatus[] Done = [VisaStatus.Approved, VisaStatus.Rejected, VisaStatus.Delivered, VisaStatus.Cancelled];

    public static string Label(VisaStatus s) => s switch
    {
        VisaStatus.DocumentsPending => "Documents pending", VisaStatus.DocumentsReceived => "Documents received", VisaStatus.Submitted => "Submitted to the embassy",
        VisaStatus.InProcess => "In process", VisaStatus.Approved => "Approved", VisaStatus.Rejected => "Rejected", VisaStatus.Delivered => "Visa delivered",
        VisaStatus.InfoRequested => "Additional information required", _ => "Cancelled",
    };

    /// <summary>The official (embassy / immigration) status, never the agency's own work.</summary>
    public static string Official(VisaStatus s) => s switch
    {
        VisaStatus.DocumentsPending or VisaStatus.DocumentsReceived => "Not submitted", VisaStatus.Submitted => "Submitted", VisaStatus.InProcess => "Processing",
        VisaStatus.InfoRequested => "Additional information requested", VisaStatus.Approved or VisaStatus.Delivered => "Approved", VisaStatus.Rejected => "Refused", _ => "Cancelled",
    };

    public static string StageLabel(VisaStage s) => s switch
    {
        VisaStage.Documents => "Collecting documents", VisaStage.Verification => "Document verification", VisaStage.Preparation => "Application preparation",
        VisaStage.QualityCheck => "Quality check", VisaStage.ReadyToSubmit => "Ready to submit", VisaStage.WithAuthority => "With the embassy",
        VisaStage.Collection => "Visa / passport delivery", _ => "Completed",
    };

    // ---------------- Audit: every document view, download, upload, review and status change ----------------

    private async Task<(string Name, string Role)> ActorAsync(int userId, bool isAdmin) =>
        isAdmin ? ("MP4 admin", "Admin") : (await db.Users.AsNoTracking().Where(u => u.Id == userId).Select(u => u.AgencyName).FirstAsync(), "Agent");

    /// <summary>Saved at once (call after the change itself is saved).</summary>
    public async Task LogAsync(int appId, int userId, bool isAdmin, string action, string title, AuditSeverity severity = AuditSeverity.Info)
    {
        var (name, role) = await ActorAsync(userId, isAdmin);
        await audit.LogAsync(AuditCategory.Booking, action, title, isAdmin ? null : userId, severity, actorName: name, actorRole: role, actorUserId: userId,
            entityType: "VisaApplication", entityId: appId.ToString());
    }

    private static readonly Dictionary<string, string> ActionLabels = new()
    {
        ["visa.doc.upload"] = "Uploaded", ["visa.doc.view"] = "Viewed", ["visa.doc.download"] = "Downloaded", ["visa.doc.accept"] = "Accepted", ["visa.doc.reject"] = "Rejected",
        ["visa.file.upload"] = "Visa attached", ["visa.file.view"] = "Viewed the visa", ["visa.file.download"] = "Downloaded the visa", ["visa.status"] = "Official status",
        ["visa.stage"] = "Agency step", ["visa.info"] = "Information requested", ["visa.passport"] = "Passport details", ["visa.portalref"] = "Portal number",
    };

    /// <summary>Who did what with this applicant's documents and status (IP addresses for MP4 admin only).</summary>
    public async Task<List<VisaActivityDto>> ActivityAsync(int appId, int userId, bool isAdmin)
    {
        await AppAsync(appId, userId, isAdmin);
        var id = appId.ToString();
        var rows = await db.AuditLogs.AsNoTracking().Where(x => x.EntityType == "VisaApplication" && x.EntityId == id && x.Action.StartsWith("visa."))
            .OrderByDescending(x => x.Id).Take(200).ToListAsync();
        return rows.Select(x => new VisaActivityDto(ActionLabels.GetValueOrDefault(x.Action, x.Action), x.Title, x.ActorName, x.ActorRole, x.At, isAdmin ? x.Ip : null)).ToList();
    }

    // ---------------- Document checks (suggestions for a person) ----------------

    private static string Norm(string? s) => Regex.Replace((s ?? "").ToLowerInvariant(), @"[^a-z]+", " ").Trim();

    private static List<VisaCheckDto> Checks(VisaApplication a, VisaInfo v, DateTime? travel, bool processor)
    {
        var list = new List<VisaCheckDto>();
        var today = DateTime.UtcNow.Date;
        if (a.PassportExpiry is { } exp)
        {
            var from = travel ?? today;
            if (exp.Date < today) list.Add(new("warning", $"The passport expired on {exp:dd MMM yyyy}."));
            else if (exp.Date < from.AddMonths(6)) list.Add(new("warning", $"The passport expires on {exp:dd MMM yyyy}: less than 6 months after {(travel != null ? $"travel ({travel:dd MMM yyyy})" : "today")}. Most embassies refuse it."));
        }
        if (!string.IsNullOrWhiteSpace(a.PassportName))
        {
            var p = Norm(a.PassportName).Split(' ', StringSplitOptions.RemoveEmptyEntries).ToHashSet();
            var b = Norm(a.TravellerName).Split(' ', StringSplitOptions.RemoveEmptyEntries).ToList();
            if (b.Count > 0 && b.Count(p.Contains) < Math.Min(2, b.Count))
                list.Add(new("warning", $"The name on the passport ({a.PassportName}) differs from the booking ({a.TravellerName}). Correct the booking before submitting."));
        }
        if (a.PassportExpiry == null && string.IsNullOrWhiteSpace(a.PassportName) && a.Status is not (VisaStatus.Approved or VisaStatus.Delivered or VisaStatus.Rejected or VisaStatus.Cancelled))
            list.Add(new("info", "Enter or scan the passport details to check the expiry date and the name."));
        foreach (var d in v.Documents.Where(d => d.FrontBack && d.PerTraveller))
        {
            var docs = a.Documents.Where(x => x.DocName == d.Name && x.Status != VisaDocStatus.Rejected).ToList();
            var front = docs.LastOrDefault(x => x.Part == "Front"); var back = docs.LastOrDefault(x => x.Part == "Back");
            if (front != null && back == null) list.Add(new("warning", $"{d.Name}: the back page is missing."));
        }
        foreach (var r in a.Documents.GroupBy(x => (x.DocName, x.Part)).Select(g => g.OrderBy(x => x.Id).Last()).Where(x => x.Status == VisaDocStatus.Rejected))
            list.Add(new("info", $"{r.DocName}{(r.Part != null ? $" ({r.Part})" : "")} was rejected ({r.Note}): waiting for a new copy."));
        var waiting = a.Documents.GroupBy(x => (x.DocName, x.Part)).Select(g => g.OrderBy(x => x.Id).Last()).Count(x => x.Status == VisaDocStatus.Uploaded);
        if (processor && waiting > 0) list.Add(new("info", $"{waiting} document{(waiting == 1 ? "" : "s")} waiting for your review."));
        return list;
    }

    private IQueryable<Booking> Full => db.Bookings.Include(b => b.Inventory).Include(b => b.Buyer).Include(b => b.Seller);

    private async Task<Booking> RootAsync(Booking b)
    {
        var cur = b;
        for (var k = 0; k < MarketService.MaxChainDepth && cur.UpstreamBookingId != null; k++)
            cur = await Full.FirstOrDefaultAsync(x => x.Id == cur.UpstreamBookingId) ?? cur;
        return cur;
    }

    /// <summary>Every booking in the chain below the root (the root first): who may see and upload.</summary>
    private async Task<List<Booking>> ChainAsync(Booking root)
    {
        var all = new List<Booking> { root }; var level = new List<int> { root.Id };
        for (var k = 0; k < MarketService.MaxChainDepth && level.Count > 0; k++)
        {
            var next = await Full.Where(x => x.UpstreamBookingId != null && level.Contains(x.UpstreamBookingId.Value)).ToListAsync();
            all.AddRange(next); level = next.Select(x => x.Id).ToList();
        }
        return all;
    }

    private async Task<(Booking Root, VisaInfo Visa, List<Booking> Chain)> ContextAsync(int bookingId, int userId, bool isAdmin)
    {
        var b = await Full.FirstOrDefaultAsync(x => x.Id == bookingId) ?? throw new AppException("Not found", 404);
        var root = await RootAsync(b);
        var chain = await ChainAsync(root);
        if (!isAdmin && !chain.Any(x => x.BuyerId == userId || x.SellerId == userId)) throw new AppException("Not found", 404);
        var visa = Visas.Parse(root.Inventory.VisaJson) ?? throw new AppException("This booking is not a visa.", 404);
        return (root, visa, chain);
    }

    /// <summary>Applications are created the first time the tracker is opened (one per traveller on the root booking).</summary>
    private async Task<List<VisaApplication>> EnsureAsync(Booking root, VisaInfo visa)
    {
        var apps = await db.VisaApplications.Where(a => a.BookingId == root.Id).OrderBy(a => a.TravellerIndex).ToListAsync();
        if (apps.Count > 0 || root.Status is BookingStatus.Cancelled or BookingStatus.Rejected) return apps;
        var people = Json.Deserialize<List<TravellerDto>>(root.TravellersJson) ?? [];
        var express = root.ServiceDetails?.Contains("Express") == true;
        for (var k = 0; k < Math.Max(root.Quantity, people.Count); k++)
        {
            var a = new VisaApplication
            {
                BookingId = root.Id, TravellerIndex = k, TravellerName = k < people.Count && !string.IsNullOrWhiteSpace(people[k].Name) ? people[k].Name.Trim() : $"Applicant {k + 1}",
                Status = VisaStatus.DocumentsPending, ExpectedBy = DateTime.UtcNow.Date.AddDays(((express ? visa.ExpressDays : null) ?? visa.ProcessingDays) * 7 / 5 + 1),
            };
            a.Events.Add(new VisaEvent { Status = VisaStatus.DocumentsPending, Note = "Application opened", ByName = "System" });
            db.VisaApplications.Add(a); apps.Add(a);
        }
        await db.SaveChangesAsync();
        return apps;
    }

    /// <summary>Required documents not yet uploaded (rejected ones count as missing). Two-sided documents need both sides: "Passport (back)".</summary>
    private static List<string> Missing(VisaInfo v, VisaApplication a, IEnumerable<VisaDocument> bookingDocs)
    {
        var list = new List<string>();
        foreach (var d in v.Documents.Where(d => d.Mandatory))
        {
            var have = (d.PerTraveller ? a.Documents : bookingDocs).Where(x => x.DocName == d.Name && x.Status != VisaDocStatus.Rejected).ToList();
            if (!d.FrontBack) { if (have.Count == 0) list.Add(d.Name); continue; }
            var front = have.Any(x => x.Part == "Front"); var back = have.Any(x => x.Part == "Back");
            if (!front && !back) list.Add(d.Name);
            else if (!front) list.Add($"{d.Name} (front)");
            else if (!back) list.Add($"{d.Name} (back)");
        }
        return list;
    }

    public async Task<VisaTrackerDto> TrackerAsync(int bookingId, int userId, bool isAdmin)
    {
        var (root, visa, chain) = await ContextAsync(bookingId, userId, isAdmin);
        await EnsureAsync(root, visa);
        var apps = await db.VisaApplications.AsNoTracking().Include(a => a.Documents).Include(a => a.Events).Where(a => a.BookingId == root.Id).OrderBy(a => a.TravellerIndex).ToListAsync();
        var shared = apps.SelectMany(a => a.Documents).Where(d => !visa.Documents.FirstOrDefault(x => x.Name == d.DocName)?.PerTraveller ?? false).ToList();
        var now = DateTime.UtcNow;
        var dtos = apps.Select(a => new VisaApplicationDto(a.Id, a.TravellerIndex, a.TravellerName, a.Status.ToString(), a.ExpectedBy,
            !Done.Contains(a.Status) && a.ExpectedBy < now, a.VisaNumber, a.PortalRef, a.CourierRef, a.RejectionReason, a.VisaFileId != null,
            a.Documents.OrderBy(d => d.Id).Select(d => new VisaDocDto(d.Id, d.DocName, d.Part, d.FileName, d.Status.ToString(), d.Note, d.UploadedByName, d.UploadedAt)).ToList(),
            a.Events.OrderBy(e => e.Id).Select(e => new VisaEventDto(e.Status.ToString(), e.Note, e.ByName, e.CreatedAt, e.Stage?.ToString())).ToList(),
            Missing(visa, a, shared), a.Stage.ToString(), Official(a.Status), a.Status == VisaStatus.InfoRequested ? a.InfoRequest : null, a.Status == VisaStatus.InfoRequested ? a.InfoDueAt : null,
            new VisaPassportDto(a.PassportName, a.PassportNumber, a.PassportExpiry, a.PassportNationality), Checks(a, visa, root.TravelDate, isAdmin || root.SellerId == userId))).ToList();
        var overall = dtos.Count == 0 ? "Not started" : dtos.All(d => d.Status == dtos[0].Status) ? Label(Enum.Parse<VisaStatus>(dtos[0].Status)) : "In progress";
        return new VisaTrackerDto(root.Id, root.Reference, visa.Country, visa.VisaType, visa.EVisa, root.ServiceDetails?.Contains("Express") == true, visa.ProcessingDays,
            visa.Documents, dtos, isAdmin || root.SellerId == userId, isAdmin || chain.Any(x => x.BuyerId == userId), overall, root.Status.ToString(),
            isAdmin ? root.Seller.AgencyName : chain.FirstOrDefault(x => x.BuyerId == userId)?.Seller.AgencyName,
            isAdmin || root.SellerId == userId ? root.Buyer.AgencyName : null);
    }

    private async Task<(VisaApplication App, Booking Root, VisaInfo Visa, List<Booking> Chain)> AppAsync(int appId, int userId, bool isAdmin)
    {
        var a = await db.VisaApplications.Include(x => x.Documents).FirstOrDefaultAsync(x => x.Id == appId) ?? throw new AppException("Not found", 404);
        var (root, visa, chain) = await ContextAsync(a.BookingId, userId, isAdmin);
        return (a, root, visa, chain);
    }

    /// <summary>Size (admin), limits, type + content, risky PDFs, clean photos: UploadGuard.</summary>
    private Task<CheckedUpload> ReadAsync(IFormFile file) => guard.CheckAsync(file, UploadAreas.Visa, UploadGuard.PdfJpgPng, "Upload a PDF, JPG or PNG.");

    private async Task<string> SaveAsync(CheckedUpload u)
    {
        Directory.CreateDirectory(Dir);
        var id = Guid.NewGuid().ToString("N") + u.Ext;
        await File.WriteAllBytesAsync(Path.Combine(Dir, id), u.Bytes);
        await guard.AcceptedAsync(u, id);
        return id;
    }

    public (string Path, string Type) FilePath(string fileId)
    {
        if (!Regex.IsMatch(fileId, @"^[a-f0-9]{32}\.(pdf|jpg|png)$")) throw new AppException("File not found.", 404);
        var p = Path.Combine(Dir, fileId);
        if (!File.Exists(p)) throw new AppException("File not found.", 404);
        return (p, Path.GetExtension(fileId) switch { ".pdf" => "application/pdf", ".png" => "image/png", _ => "image/jpeg" });
    }

    /// <summary>A buyer (any agency in the chain) or the processing seller uploads a document for one applicant.</summary>
    public async Task UploadAsync(int appId, int userId, bool isAdmin, string docName, string? part, IFormFile file)
    {
        var (a, root, visa, chain) = await AppAsync(appId, userId, isAdmin);
        if (Done.Contains(a.Status)) throw new AppException("This application is closed.");
        var item = visa.Documents.FirstOrDefault(d => d.Name == docName);
        if (item == null && docName != "Other") throw new AppException("Choose a document from the checklist.");
        part = string.IsNullOrWhiteSpace(part) ? null : part.Trim();
        if (item?.FrontBack == true && part is not ("Front" or "Back")) throw new AppException($"Say which side of the {docName} this is: front or back.");
        if (item is { FrontBack: false }) part = null;
        if (docName == "Other" && part == null) throw new AppException("Name the document, e.g. Bank statement.");
        if (part != null && part.Length > 60) part = part[..60];
        if (a.Documents.Count >= 40) throw new AppException("Too many documents on this application.");
        var up = await ReadAsync(file);
        var me = await db.Users.AsNoTracking().Where(u => u.Id == userId).Select(u => u.AgencyName).FirstAsync();
        var name = Path.GetFileName(file.FileName ?? "document");
        a.Documents.Add(new VisaDocument { DocName = docName, Part = part, FileId = await SaveAsync(up), FileName = name.Length > 120 ? name[..120] : name, UploadedById = userId, UploadedByName = me });
        a.UpdatedAt = DateTime.UtcNow;
        if (root.SellerId != userId)
            await notify.NotifyAsync(root.SellerId, "visa.document", $"Visa document uploaded: {root.Reference}", $"{me} uploaded \"{docName}{(part != null ? $" ({part})" : "")}\" for {a.TravellerName} ({visa.Country} visa){(a.Status == VisaStatus.InfoRequested ? " in reply to your request for more information" : "")}.", "/app/visas");
        await db.SaveChangesAsync();
        await LogAsync(a.Id, userId, isAdmin, "visa.doc.upload", $"{a.TravellerName}: uploaded {docName}{(part != null ? $" ({part})" : "")} \"{name}\" ({root.Reference})");
    }

    /// <summary>May this user scan / upload for this application (a party in the chain, open application)?</summary>
    public async Task<bool> CanUploadAsync(int appId, int userId)
    {
        try { var (a, _, _, chain) = await AppAsync(appId, userId, false); return !Done.Contains(a.Status) && chain.Any(x => x.BuyerId == userId || x.SellerId == userId); }
        catch (AppException) { return false; }
    }

    public async Task<(string Path, string Type, string Name)> DocumentFileAsync(int docId, int userId, bool isAdmin, bool download = false)
    {
        var d = await db.VisaDocuments.AsNoTracking().FirstOrDefaultAsync(x => x.Id == docId) ?? throw new AppException("Not found", 404);
        var (a, root, _, _) = await AppAsync(d.ApplicationId, userId, isAdmin);
        var (p, t) = FilePath(d.FileId);
        await LogAsync(a.Id, userId, isAdmin, download ? "visa.doc.download" : "visa.doc.view", $"{a.TravellerName}: {(download ? "downloaded" : "viewed")} {d.DocName}{(d.Part != null ? $" ({d.Part})" : "")} ({root.Reference})");
        return (p, t, d.FileName);
    }

    public async Task<(string Path, string Type, string Name)> VisaFileAsync(int appId, int userId, bool isAdmin, bool download = false)
    {
        var (a, root, visa, _) = await AppAsync(appId, userId, isAdmin);
        if (a.VisaFileId == null) throw new AppException("No visa file yet.", 404);
        var (p, t) = FilePath(a.VisaFileId);
        await LogAsync(a.Id, userId, isAdmin, download ? "visa.file.download" : "visa.file.view", $"{a.TravellerName}: {(download ? "downloaded" : "viewed")} the visa ({root.Reference})");
        return (p, t, $"{visa.Country}-visa-{a.TravellerName}{Path.GetExtension(a.VisaFileId)}");
    }

    /// <summary>Seller: accept a document, or reject it with the reason (the buyer is asked for a new one).</summary>
    public async Task ReviewAsync(int docId, int userId, bool isAdmin, VisaReviewRequest r)
    {
        var d = await db.VisaDocuments.FirstOrDefaultAsync(x => x.Id == docId) ?? throw new AppException("Not found", 404);
        var (a, root, visa, chain) = await AppAsync(d.ApplicationId, userId, isAdmin);
        if (!isAdmin && root.SellerId != userId) throw new AppException("Only the visa supplier reviews documents.", 403);
        if (!r.Accept && string.IsNullOrWhiteSpace(r.Note)) throw new AppException("Say what is wrong with the document.");
        d.Status = r.Accept ? VisaDocStatus.Accepted : VisaDocStatus.Rejected;
        d.Note = string.IsNullOrWhiteSpace(r.Note) ? null : r.Note.Trim()[..Math.Min(300, r.Note.Trim().Length)];
        if (!r.Accept)
            foreach (var x in chain.Select(x => x.BuyerId).Distinct())
                await notify.NotifyAsync(x, "visa.document.rejected", $"Visa document needs a new copy", $"\"{d.DocName}\" for {a.TravellerName} ({visa.Country} visa): {d.Note}. Please upload a new one.", "/app/visas", sms: true);
        if (r.Accept && a.Stage == VisaStage.Documents) a.Stage = VisaStage.Verification; // reviewing documents is verification work
        await db.SaveChangesAsync();
        await LogAsync(a.Id, userId, isAdmin, r.Accept ? "visa.doc.accept" : "visa.doc.reject", $"{a.TravellerName}: {(r.Accept ? "accepted" : "rejected")} {d.DocName}{(d.Part != null ? $" ({d.Part})" : "")}{(d.Note != null ? $": {d.Note}" : "")} ({root.Reference})");
    }

    /// <summary>Seller: move the application on. Each step is on the timeline and alerts the agencies and the customers.</summary>
    public async Task StatusAsync(int appId, int userId, bool isAdmin, VisaStatusRequest r)
    {
        var (a, root, visa, chain) = await AppAsync(appId, userId, isAdmin);
        if (!isAdmin && root.SellerId != userId) throw new AppException("Only the visa supplier updates the status.", 403);
        if (Done.Contains(a.Status) && r.Status != VisaStatus.Delivered) throw new AppException("This application is closed.");
        if (a.Status == VisaStatus.Delivered) throw new AppException("The visa is already delivered.");
        if (r.Status == VisaStatus.Rejected && string.IsNullOrWhiteSpace(r.RejectionReason)) throw new AppException("Give the embassy's reason for the rejection.");
        if (r.Status == VisaStatus.Delivered && a.VisaFileId == null && string.IsNullOrWhiteSpace(r.CourierRef) && a.Status != VisaStatus.Approved)
            throw new AppException("Approve it first, then deliver it with the e-visa file or a courier number.");
        if (r.Status is VisaStatus.Submitted or VisaStatus.InProcess or VisaStatus.Approved or VisaStatus.InfoRequested && root.Status != BookingStatus.Confirmed)
            throw new AppException("Accept the visa request first (Accept & confirm at the top of the tracker).");
        if (r.Status == VisaStatus.InfoRequested && string.IsNullOrWhiteSpace(r.Note)) throw new AppException("Say what additional information is needed.");
        if (r.Status == VisaStatus.InfoRequested && r.InfoDueAt != null && r.InfoDueAt.Value.Date < DateTime.UtcNow.Date) throw new AppException("The reply-by date must be today or later.");
        var me = isAdmin ? "MP4 admin" : await db.Users.AsNoTracking().Where(u => u.Id == userId).Select(u => u.AgencyName).FirstAsync();
        a.Status = r.Status; a.UpdatedAt = DateTime.UtcNow;
        if (r.ExpectedBy != null) a.ExpectedBy = r.ExpectedBy.Value.Date;
        if (r.Status == VisaStatus.Submitted) a.SubmittedAt = DateTime.UtcNow;
        if (r.Status is VisaStatus.Approved or VisaStatus.Rejected) a.DecisionAt = DateTime.UtcNow;
        if (r.Status == VisaStatus.Delivered) a.DeliveredAt = DateTime.UtcNow;
        if (!string.IsNullOrWhiteSpace(r.VisaNumber)) a.VisaNumber = r.VisaNumber.Trim()[..Math.Min(60, r.VisaNumber.Trim().Length)];
        if (!string.IsNullOrWhiteSpace(r.PortalRef)) a.PortalRef = r.PortalRef.Trim()[..Math.Min(60, r.PortalRef.Trim().Length)];
        if (!string.IsNullOrWhiteSpace(r.CourierRef)) a.CourierRef = r.CourierRef.Trim()[..Math.Min(100, r.CourierRef.Trim().Length)];
        if (r.Status == VisaStatus.Rejected) a.RejectionReason = r.RejectionReason!.Trim()[..Math.Min(500, r.RejectionReason.Trim().Length)];
        var note = string.IsNullOrWhiteSpace(r.Note) ? null : r.Note.Trim()[..Math.Min(500, r.Note.Trim().Length)];
        if (r.Status == VisaStatus.InfoRequested) { a.InfoRequest = note; a.InfoRequestedAt = DateTime.UtcNow; a.InfoDueAt = r.InfoDueAt?.Date; a.InfoAlertAt = null; }
        else { a.InfoRequest = null; a.InfoDueAt = null; }
        // The agency's own stage follows the official steps.
        a.Stage = r.Status switch
        {
            VisaStatus.DocumentsReceived when a.Stage < VisaStage.Verification => VisaStage.Verification,
            VisaStatus.Submitted or VisaStatus.InProcess => VisaStage.WithAuthority,
            VisaStatus.InfoRequested when a.SubmittedAt != null => VisaStage.WithAuthority,
            VisaStatus.Approved => visa.EVisa && a.VisaFileId != null ? VisaStage.Completed : VisaStage.Collection,
            VisaStatus.Delivered or VisaStatus.Rejected or VisaStatus.Cancelled => VisaStage.Completed,
            _ => a.Stage,
        };
        a.Events.Add(new VisaEvent { Status = r.Status, Note = note ?? (r.Status == VisaStatus.Rejected ? a.RejectionReason : null), ById = userId, ByName = me });
        var line = $"{a.TravellerName}: {Label(r.Status)}{(r.Status == VisaStatus.Rejected ? $" ({a.RejectionReason})" : "")}{(r.Status == VisaStatus.Delivered && a.CourierRef != null ? $", courier {a.CourierRef}" : "")}{(note != null ? $". {note}" : "")}"
            + (r.Status == VisaStatus.InfoRequested && a.InfoDueAt != null ? $" Reply by {a.InfoDueAt:dd MMM yyyy}." : "");
        if (a.PortalRef != null && r.Status == VisaStatus.Submitted) line += $" (embassy ref {a.PortalRef})";
        foreach (var x in chain.Select(x => x.BuyerId).Distinct())
            await notify.NotifyAsync(x, "visa.status", $"{visa.Country} visa: {Label(r.Status)}", $"{root.Reference}: {line}.", "/app/visas",
                sms: r.Status is VisaStatus.Approved or VisaStatus.Rejected or VisaStatus.Delivered or VisaStatus.InfoRequested, whatsapp: true);
        db.ChatMessages.Add(new ChatMessage { ThreadKind = ChatThreadKind.Visa, ThreadId = root.Id, SenderUserId = userId, SenderName = me, SenderRole = "Status", Body = line });
        if (r.Status is VisaStatus.DocumentsReceived or VisaStatus.Submitted or VisaStatus.Approved or VisaStatus.Rejected or VisaStatus.Delivered or VisaStatus.InfoRequested)
            await changes.NotifyCustomersAsync(root, $"{visa.Country} visa update", $"{a.TravellerName}: {Label(r.Status)}{(r.Status == VisaStatus.Rejected ? $" ({a.RejectionReason})" : "")}{(r.Status == VisaStatus.InfoRequested ? $": {note}" : "")}.");
        await db.SaveChangesAsync();
        await LogAsync(a.Id, userId, isAdmin, r.Status == VisaStatus.InfoRequested ? "visa.info" : "visa.status", $"{a.TravellerName}: official status {Official(r.Status)} ({Label(r.Status)}){(note != null ? $": {note}" : "")} ({root.Reference})",
            r.Status is VisaStatus.Rejected or VisaStatus.Cancelled ? AuditSeverity.Warning : AuditSeverity.Info);
    }

    /// <summary>Supplier: the agency's own work stage (verification, preparation, quality check, ready to submit…), apart from the official status.</summary>
    public async Task StageAsync(int appId, int userId, bool isAdmin, VisaStageRequest r)
    {
        var (a, root, visa, chain) = await AppAsync(appId, userId, isAdmin);
        if (!isAdmin && root.SellerId != userId) throw new AppException("Only the visa supplier updates the agency work.", 403);
        if (!Enum.IsDefined(r.Stage) || r.Stage == VisaStage.WithAuthority) throw new AppException("Choose a step. \"With the embassy\" is set by the official status Submitted.");
        if (a.Status is VisaStatus.Cancelled or VisaStatus.Delivered) throw new AppException("This application is closed.");
        if (r.Stage is VisaStage.Preparation or VisaStage.QualityCheck or VisaStage.ReadyToSubmit && root.Status != BookingStatus.Confirmed)
            throw new AppException("Accept the visa request first (Accept & confirm at the top of the tracker).");
        var shared = await db.VisaDocuments.AsNoTracking().Where(d => db.VisaApplications.Any(x => x.Id == d.ApplicationId && x.BookingId == root.Id)).ToListAsync();
        var bookingDocs = shared.Where(d => !visa.Documents.FirstOrDefault(x => x.Name == d.DocName)?.PerTraveller ?? false);
        if (r.Stage == VisaStage.ReadyToSubmit && Missing(visa, a, bookingDocs) is { Count: > 0 } miss)
            throw new AppException($"Not ready: still missing {string.Join(", ", miss)}.");
        if (r.Stage is VisaStage.Collection or VisaStage.Completed && a.Status is not (VisaStatus.Approved or VisaStatus.Rejected or VisaStatus.Delivered))
            throw new AppException("Record the embassy's decision first (official status Approved or Refused).");
        var (me, _) = await ActorAsync(userId, isAdmin);
        var note = string.IsNullOrWhiteSpace(r.Note) ? null : r.Note.Trim()[..Math.Min(300, r.Note.Trim().Length)];
        a.Stage = r.Stage; a.UpdatedAt = DateTime.UtcNow;
        a.Events.Add(new VisaEvent { Status = a.Status, Stage = r.Stage, Note = note, ById = userId, ByName = me });
        var line = $"{a.TravellerName}: agency step: {StageLabel(r.Stage)}{(note != null ? $". {note}" : "")} (official status still: {Official(a.Status)})";
        foreach (var x in chain.Select(x => x.BuyerId).Distinct())
            await notify.NotifyAsync(x, "visa.stage", $"{visa.Country} visa: {StageLabel(r.Stage)}", $"{root.Reference}: {line}.", "/app/visas", email: false);
        db.ChatMessages.Add(new ChatMessage { ThreadKind = ChatThreadKind.Visa, ThreadId = root.Id, SenderUserId = userId, SenderName = me, SenderRole = "Status", Body = line });
        await db.SaveChangesAsync();
        await LogAsync(a.Id, userId, isAdmin, "visa.stage", $"{a.TravellerName}: agency step {StageLabel(r.Stage)}{(note != null ? $": {note}" : "")} ({root.Reference})");
    }

    /// <summary>Passport details for the checks (typed, or from the scanner after a person confirmed them). Any party on the booking.</summary>
    public async Task PassportAsync(int appId, int userId, bool isAdmin, VisaPassportRequest r)
    {
        var (a, root, _, _) = await AppAsync(appId, userId, isAdmin);
        string? Cut(string? s, int n) => string.IsNullOrWhiteSpace(s) ? null : s.Trim()[..Math.Min(n, s.Trim().Length)];
        a.PassportName = Cut(r.Name, 120); a.PassportNumber = Cut(r.Number?.ToUpperInvariant(), 30); a.PassportNationality = Cut(r.Nationality, 60);
        a.PassportExpiry = r.Expiry?.Date; a.UpdatedAt = DateTime.UtcNow;
        await db.SaveChangesAsync();
        var masked = a.PassportNumber is { Length: > 3 } n ? new string('•', n.Length - 3) + n[^3..] : a.PassportNumber;
        await LogAsync(a.Id, userId, isAdmin, "visa.passport", $"{a.TravellerName}: passport details {(r.FromScan ? "saved from the scanner" : "saved")} (no. {masked ?? "-"}, expires {a.PassportExpiry:dd MMM yyyy}) ({root.Reference})");
    }

    /// <summary>Seller: attach the e-visa (or a scan) to an approved application.</summary>
    public async Task UploadVisaAsync(int appId, int userId, bool isAdmin, IFormFile file)
    {
        var (a, root, _, _) = await AppAsync(appId, userId, isAdmin);
        if (!isAdmin && root.SellerId != userId) throw new AppException("Only the visa supplier attaches the visa.", 403);
        if (a.Status is not (VisaStatus.Approved or VisaStatus.Delivered)) throw new AppException("Approve the application first.");
        a.VisaFileId = await SaveAsync(await ReadAsync(file));
        a.UpdatedAt = DateTime.UtcNow;
        await db.SaveChangesAsync();
        await LogAsync(a.Id, userId, isAdmin, "visa.file.upload", $"{a.TravellerName}: attached the visa \"{Path.GetFileName(file.FileName)}\" ({root.Reference})");
    }

    /// <summary>Supplier: record the embassy / government portal application number for a traveller.</summary>
    public async Task PortalRefAsync(int appId, int userId, bool isAdmin, string? portalRef)
    {
        var (a, root, _, _) = await AppAsync(appId, userId, isAdmin);
        if (!isAdmin && root.SellerId != userId) throw new AppException("Only the visa supplier records the portal number.", 403);
        a.PortalRef = string.IsNullOrWhiteSpace(portalRef) ? null : portalRef.Trim()[..Math.Min(60, portalRef.Trim().Length)];
        a.UpdatedAt = DateTime.UtcNow;
        await db.SaveChangesAsync();
        await LogAsync(a.Id, userId, isAdmin, "visa.portalref", $"{a.TravellerName}: embassy / portal number {a.PortalRef ?? "removed"} ({root.Reference})");
    }

    /// <summary>
    /// The visa assistant in the visa chat: answers common questions at once from the tracker (status, expected date, missing documents,
    /// refunds, express). Returns null when it can't help: the supplier answers.
    /// </summary>
    public async Task<string?> AssistantReplyAsync(int rootBookingId, string question)
    {
        var root = await Full.AsNoTracking().FirstOrDefaultAsync(x => x.Id == rootBookingId);
        if (root == null || Visas.Parse(root.Inventory.VisaJson) is not { } visa) return null;
        var apps = await db.VisaApplications.AsNoTracking().Include(a => a.Documents).Where(a => a.BookingId == root.Id).OrderBy(a => a.TravellerIndex).ToListAsync();
        var q = question.ToLowerInvariant();
        bool Has(params string[] w) => w.Any(q.Contains);
        var now = DateTime.UtcNow;
        var shared = apps.SelectMany(a => a.Documents).Where(d => !visa.Documents.FirstOrDefault(x => x.Name == d.DocName)?.PerTraveller ?? false).ToList();
        if (Has("document", "missing", "upload", "papers", "pending doc", "what do i need", "required"))
        {
            var lines = apps.Select(a => (a, m: Missing(visa, a, shared))).Select(x => x.m.Count == 0 ? $"{x.a.TravellerName}: all required documents are in." : $"{x.a.TravellerName}: still needed: {string.Join(", ", x.m)}.");
            return string.Join("\n", lines) + (apps.Count == 0 ? "The applications open once the booking is placed." : "\nUpload them in the tracker above.");
        }
        if (Has("refund", "reject", "cancel"))
            return (visa.RejectionPolicy ?? "Ask the supplier about refunds.") + (apps.Any(a => a.RejectionReason != null) ? "\n" + string.Join("\n", apps.Where(a => a.RejectionReason != null).Select(a => $"{a.TravellerName}: rejected ({a.RejectionReason}).")) : "");
        if (Has("express", "urgent", "fast", "quick"))
            return visa.Express ? $"Express service: about {visa.ExpressDays} working day(s), extra fee per person. Ask the supplier to switch if the application isn't submitted yet." : "This visa has no express service. Standard processing is about " + visa.ProcessingDays + " working days.";
        if (Has("status", "where", "update", "when", "ready", "approved", "progress", "expected", "eta", "date", "kab", "kitna", "how long", "track"))
        {
            if (apps.Count == 0) return "The applications open once the booking is placed. Then you'll see each traveller's status here.";
            return string.Join("\n", apps.Select(a => $"{a.TravellerName}: {Label(a.Status)} (official: {Official(a.Status)}; agency step: {StageLabel(a.Stage)})"
                + (a.Status == VisaStatus.InfoRequested && a.InfoRequest != null ? $", needed: {a.InfoRequest}{(a.InfoDueAt != null ? $" by {a.InfoDueAt:dd MMM yyyy}" : "")}" : "")
                + (a.Status is not (VisaStatus.Approved or VisaStatus.Rejected or VisaStatus.Delivered or VisaStatus.Cancelled) && a.ExpectedBy != null ? $", expected by {a.ExpectedBy:dd MMM yyyy}{(a.ExpectedBy < now ? " (delayed: the supplier has been alerted)" : "")}" : "")
                + (a.PortalRef != null ? $", embassy ref {a.PortalRef}" : "") + (a.VisaNumber != null ? $", visa no. {a.VisaNumber}" : "") + (a.CourierRef != null ? $", courier {a.CourierRef}" : "") + "."));
        }
        return q.TrimEnd().EndsWith('?') ? $"I've passed your question to {root.Seller.AgencyName}. They'll answer here; you'll get an alert." : null;
    }

    /// <summary>Visa desk: applications I process (my sales) and those I applied for (my purchases), newest first.</summary>
    public async Task<List<VisaDeskRow>> DeskAsync(int userId, bool admin)
    {
        // Open the applications of new visa bookings (original bookings only) so they show before anyone opens the tracker.
        var fresh = await Full.Where(b => b.UpstreamBookingId == null && b.Inventory.VisaJson != null && (b.Status == BookingStatus.Pending || b.Status == BookingStatus.Confirmed)
                                          && (admin || b.SellerId == userId || b.BuyerId == userId) && !db.VisaApplications.Any(a => a.BookingId == b.Id)).Take(100).ToListAsync();
        foreach (var b in fresh) if (Visas.Parse(b.Inventory.VisaJson) is { } v) await EnsureAsync(b, v);
        var q = db.VisaApplications.AsNoTracking().Include(a => a.Documents).Include(a => a.Booking).ThenInclude(b => b.Inventory)
            .Include(a => a.Booking).ThenInclude(b => b.Buyer).Include(a => a.Booking).ThenInclude(b => b.Seller).AsQueryable();
        if (!admin)
        {
            var mine = db.Bookings.Where(b => b.BuyerId == userId || b.SellerId == userId).Select(b => b.Id);
            var downstreamRoots = db.Bookings.Where(b => b.BuyerId == userId && b.UpstreamBookingId != null).Select(b => b.UpstreamBookingId!.Value);
            q = q.Where(a => mine.Contains(a.BookingId) || downstreamRoots.Contains(a.BookingId));
        }
        var rows = await q.OrderByDescending(a => a.Id).Take(500).ToListAsync();
        var now = DateTime.UtcNow;
        var myLegSeller = admin ? new Dictionary<int, string>() : (await db.Bookings.AsNoTracking().Where(b => b.BuyerId == userId && b.UpstreamBookingId != null)
            .Select(b => new { Root = b.UpstreamBookingId!.Value, b.Seller.AgencyName }).ToListAsync()).GroupBy(x => x.Root).ToDictionary(g => g.Key, g => g.First().AgencyName);
        return rows.Select(a =>
        {
            var v = Visas.Parse(a.Booking.Inventory.VisaJson);
            var missing = v == null ? 0 : v.Documents.Count(d => d.Mandatory && !a.Documents.Any(x => x.DocName == d.Name && x.Status != VisaDocStatus.Rejected));
            return new VisaDeskRow(a.BookingId, a.Booking.Reference, a.Id, a.TravellerName, v?.Country ?? "", v?.VisaType ?? "", a.Status.ToString(), a.ExpectedBy,
                !Done.Contains(a.Status) && a.ExpectedBy < now, a.Documents.Count, missing, a.Booking.Buyer.AgencyName,
                myLegSeller.GetValueOrDefault(a.BookingId) ?? a.Booking.Seller.AgencyName, a.Booking.SellerId == userId, a.CreatedAt, a.Booking.Status == BookingStatus.Pending);
        }).ToList();
    }

    /// <summary>Overdue applications: one alert to the supplier and MP4 admin (runs with the escalation job).</summary>
    public async Task<int> RunAsync(CancellationToken ct = default)
    {
        var now = DateTime.UtcNow;
        var late = await db.VisaApplications.Include(a => a.Booking).ThenInclude(b => b.Seller)
            .Where(a => a.ExpectedBy < now && a.DelayAlertAt == null && a.Status != VisaStatus.Approved && a.Status != VisaStatus.Rejected
                        && a.Status != VisaStatus.Delivered && a.Status != VisaStatus.Cancelled).Take(200).ToListAsync(ct);
        foreach (var a in late)
        {
            a.DelayAlertAt = now;
            await notify.NotifyAsync(a.Booking.SellerId, "visa.delayed", $"Visa overdue: {a.Booking.Reference}", $"{a.TravellerName}'s visa was expected by {a.ExpectedBy:dd MMM yyyy} and is still \"{Label(a.Status)}\". Update the buyer with a new expected date.", "/app/visas", sms: true);
            if (PlatformRole.HandlesServiceIssues) await notify.NotifyAdminsAsync("visa.delayed", "Visa application overdue", $"{a.Booking.Reference} ({a.Booking.Seller.AgencyName}): {a.TravellerName} still {Label(a.Status)}.", "/admin/escalation");
        }
        // Additional information not given by the reply-by date: the buyers and the supplier hear it once.
        var info = await db.VisaApplications.Include(a => a.Booking).ThenInclude(b => b.Seller)
            .Where(a => a.Status == VisaStatus.InfoRequested && a.InfoDueAt != null && a.InfoDueAt < now.Date && a.InfoAlertAt == null).Take(200).ToListAsync(ct);
        foreach (var a in info)
        {
            a.InfoAlertAt = now;
            var root = await Full.FirstAsync(b => b.Id == a.BookingId, ct);
            foreach (var x in (await ChainAsync(root)).Select(x => x.BuyerId).Distinct())
                await notify.NotifyAsync(x, "visa.info.overdue", $"Visa: information overdue for {a.TravellerName}", $"{root.Reference}: the supplier asked for \"{a.InfoRequest}\" by {a.InfoDueAt:dd MMM yyyy}. Please send it now or the visa may be delayed or refused.", "/app/visas", sms: true, whatsapp: true);
            await notify.NotifyAsync(a.Booking.SellerId, "visa.info.overdue", $"No reply yet: {a.Booking.Reference}", $"{a.TravellerName}: the information you asked for (\"{a.InfoRequest}\") was due {a.InfoDueAt:dd MMM yyyy}. Call the buyer.", "/app/visas");
        }
        if (late.Count + info.Count > 0) await db.SaveChangesAsync(ct);
        return late.Count + info.Count;
    }
}
