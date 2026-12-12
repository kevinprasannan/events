using System.Globalization;
using System.Runtime.CompilerServices;
using System.Security.Claims;
using System.Text.Json;
using System.Text.RegularExpressions;
using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.ChangeTracking;
using Microsoft.EntityFrameworkCore.Diagnostics;

namespace Marketplace4Travel.Api.Infrastructure;

public record AuditChange(string Field, string? Old, string? New);

/// <summary>Who is acting. Set per request for portal sub-agents, travellers and API partners (they don't use the main login).</summary>
public record AuditActor(string Role, string Name, int? UserId = null, int? PortalCustomerId = null, int? PortalId = null, int? StaffId = null);

public static class AuditHttp
{
    private const string Key = "audit.actor";
    public static void SetAuditActor(this HttpContext ctx, AuditActor actor) => ctx.Items[Key] = actor;
    public static AuditActor? AuditActorOverride(this HttpContext ctx) => ctx.Items.TryGetValue(Key, out var v) ? v as AuditActor : null;
}

/// <summary>Turns auditing off for a block of code (demo seeding), so the log only shows real activity.</summary>
public static class AuditScope
{
    private static readonly AsyncLocal<bool> Off = new();
    public static bool Suppressed => Off.Value;
    public static IDisposable Suppress() { Off.Value = true; return new Restore(); }
    private sealed class Restore : IDisposable { public void Dispose() => Off.Value = false; }
}

/// <summary>
/// Records every create / update / delete across the platform, with old → new values, who did it and from where.
/// Each row is tagged with the accounts it belongs to (owner = seller/owner side, owner 2 = buyer side) and the portal,
/// so each authority level sees only its own rows. Alert rules run on the new rows.
/// </summary>
public class AuditInterceptor(IHttpContextAccessor http, IServiceScopeFactory scopes) : SaveChangesInterceptor
{
    private sealed record Pending(EntityEntry Entry, EntityState State, List<AuditChange> Changes);
    private static readonly ConditionalWeakTable<DbContext, List<Pending>> Waiting = new();
    private static readonly ConditionalWeakTable<DbContext, object> Inner = new();

    // Not logged at all (noise or the log itself).
    /// <summary>Settings rows that are machine state, not settings a person changes: never audited (so never a "settings changed" alert).</summary>
    public static bool IsStateKey(string key) => key != "crmbill.settings" && StatePrefixes.Any(key.StartsWith);
    private static readonly string[] StatePrefixes =
    [
        "mailin.imap.state", "google.calls", "pulse.sent", "pulse.reports", "expiry.sent.", "target.weekly.", "docs.sent.", "wa.cust.", "payattempt.last",
        "cluster.version", "crmbill.", "voucher.secret", "demo.", "mailin.token.", "crmbill.remind.", "acctterms.", "tripchk.sent.",
    ];
    private static readonly HashSet<string> SkipTypes = ["AuditLog", "OtpCode", "MarketPriceQuote", "ContactMessage", "LookStat", "ChatMessage", "ChatRead"];
    // Fields that change on their own or carry no meaning for people.
    private static readonly HashSet<string> SkipFields = ["UpdatedAt", "CreatedAt", "UnreadAt", "AvailableQuantity", "LowStockNotified", "MarketCheckAttemptAt", "MarketReferenceAt",
        "MarketCheckValidUntil", "CallsToday", "CallsMonth", "LastCallAt", "LastError", "LastSuccessAt", "CallsTotal", "CallsDay", "CounterDate", "ReservedUntil", "LastAutoPriceAt", "ComputedAt", "FollowUpNotifiedAt"];
    // Secrets: logged as "(changed)", never the value.
    private static readonly Regex Secret = new("(Password|Hash|Secret|Encrypted|Token)", RegexOptions.IgnoreCase);

    public static readonly Dictionary<string, AuditCategory> Categories = new()
    {
        ["User"] = AuditCategory.Security, ["ApiPartner"] = AuditCategory.Security, ["ApiCallback"] = AuditCategory.Security, ["PortalCustomer"] = AuditCategory.Change,
        ["Inventory"] = AuditCategory.Change, ["InventoryRate"] = AuditCategory.Change, ["InventorySelectedAgent"] = AuditCategory.Change,
        ["Connection"] = AuditCategory.Change, ["Portal"] = AuditCategory.Change, ["TicketListing"] = AuditCategory.Change, ["UserFxRate"] = AuditCategory.Change,
        ["SupportTicket"] = AuditCategory.Change, ["PlanRequest"] = AuditCategory.Money,
        ["Booking"] = AuditCategory.Booking, ["ChannelOrder"] = AuditCategory.Booking, ["FlightEnquiry"] = AuditCategory.Booking,
        ["Payment"] = AuditCategory.Money, ["LedgerEntry"] = AuditCategory.Money, ["SellerAccount"] = AuditCategory.Money, ["ServiceUsage"] = AuditCategory.Money,
        ["TicketSale"] = AuditCategory.Money, ["Notification"] = AuditCategory.Notification,
        ["SiteSetting"] = AuditCategory.Settings, ["PlanPrice"] = AuditCategory.Settings, ["Market"] = AuditCategory.Settings, ["PriceProvider"] = AuditCategory.Settings,
        ["AlertRule"] = AuditCategory.Settings, ["SellerGateway"] = AuditCategory.Security, ["SupplierConnection"] = AuditCategory.Security, ["CmsPage"] = AuditCategory.Settings, ["SubscriptionPeriod"] = AuditCategory.Money, ["PlatformFee"] = AuditCategory.Money, ["PlatformBill"] = AuditCategory.Money, ["PortalBalanceEntry"] = AuditCategory.Money, ["SupplierTrust"] = AuditCategory.Security, ["SupplierDocument"] = AuditCategory.Security, ["SupplierRating"] = AuditCategory.Change, ["SlaBreach"] = AuditCategory.Change, ["Penalty"] = AuditCategory.Money, ["Complaint"] = AuditCategory.Change, ["ManualBooking"] = AuditCategory.Change, ["BookingChange"] = AuditCategory.Change, ["AutoRenewal"] = AuditCategory.Money, ["VisaApplication"] = AuditCategory.Change, ["VisaDocument"] = AuditCategory.Security, ["VisaEvent"] = AuditCategory.Change, ["OcrScan"] = AuditCategory.Money, ["TravellerDocument"] = AuditCategory.Security,
        // Productivity report (22 Nov 2026): who finished to-dos, who followed up CRM leads, who manages staff logins.
        ["ProductRequest"] = AuditCategory.Booking, ["ProductRequestOffer"] = AuditCategory.Booking, ["ProductRequestPref"] = AuditCategory.Change,
        ["TodoTask"] = AuditCategory.Change, ["StaffAssignment"] = AuditCategory.Change, ["CrmLead"] = AuditCategory.Change, ["CrmActivity"] = AuditCategory.Change, ["StaffMember"] = AuditCategory.Security,
        ["AgencyMailAccount"] = AuditCategory.Security,
    };

    /// <summary>Where money or messages go (own gateways, own SMTP, supplier logins): every change is a Critical entry (27 Nov 2026).</summary>
    public static readonly HashSet<string> CriticalTypes = ["SellerGateway", "SupplierConnection", "AgencyMailAccount"];

    public override ValueTask<InterceptionResult<int>> SavingChangesAsync(DbContextEventData e, InterceptionResult<int> result, CancellationToken ct = default)
    {
        Capture(e.Context);
        return base.SavingChangesAsync(e, result, ct);
    }

    public override InterceptionResult<int> SavingChanges(DbContextEventData e, InterceptionResult<int> result)
    {
        Capture(e.Context);
        return base.SavingChanges(e, result);
    }

    public override async ValueTask<int> SavedChangesAsync(SaveChangesCompletedEventData e, int result, CancellationToken ct = default)
    {
        await FlushAsync(e.Context, alerts: true, ct);
        return await base.SavedChangesAsync(e, result, ct);
    }

    public override int SavedChanges(SaveChangesCompletedEventData e, int result)
    {
        FlushAsync(e.Context, alerts: false, default).GetAwaiter().GetResult();
        return base.SavedChanges(e, result);
    }

    private void Capture(DbContext? ctx)
    {
        if (ctx == null || AuditScope.Suppressed) return;
        var inner = Inner.TryGetValue(ctx, out _);
        var list = new List<Pending>();
        foreach (var en in ctx.ChangeTracker.Entries().Where(x => x.State is EntityState.Added or EntityState.Modified or EntityState.Deleted))
        {
            var type = en.Metadata.ClrType.Name;
            if (SkipTypes.Contains(type) || !Categories.ContainsKey(type)) continue;
            // Machine state kept in settings (counters, "already sent" markers, mailbox positions) is not a settings change (30 Nov 2026:
            // mailin.imap.state every minute and google.calls on every map made ~1,100 audit rows and ~2,300 admin alerts a day).
            if (type == "SiteSetting" && en.Property("Key").CurrentValue is string sk && IsStateKey(sk)) continue;
            if (inner && type != "Notification") continue; // second save only adds the alerts' own notifications
            var changes = new List<AuditChange>();
            foreach (var p in en.Properties)
            {
                var name = p.Metadata.Name;
                if (SkipFields.Contains(name) || p.Metadata.IsKey() && en.State != EntityState.Deleted) continue;
                if (en.State == EntityState.Modified && !p.IsModified) continue;
                var oldV = en.State == EntityState.Added ? null : Show(p.OriginalValue);
                var newV = en.State == EntityState.Deleted ? null : Show(p.CurrentValue);
                if (en.State == EntityState.Modified && oldV == newV) continue;
                if (en.State == EntityState.Added && newV == null) continue;
                if (Secret.IsMatch(name)) { oldV = oldV == null ? null : "•••"; newV = newV == null ? null : "(changed)"; }
                changes.Add(new AuditChange(name, Cut(oldV), Cut(newV)));
            }
            if (en.State == EntityState.Modified && changes.Count == 0) continue;
            list.Add(new Pending(en, en.State, changes));
        }
        if (list.Count == 0) return;
        if (Waiting.TryGetValue(ctx, out var existing)) existing.AddRange(list); else Waiting.Add(ctx, list);
    }

    private async Task FlushAsync(DbContext? ctx, bool alerts, CancellationToken ct)
    {
        if (ctx is not AppDbContext db || !Waiting.TryGetValue(ctx, out var pending)) return;
        Waiting.Remove(ctx);
        if (Inner.TryGetValue(ctx, out _)) return; // rows for the second save were added before it ran
        var actor = Actor();
        var ip = Ip(); var agent = UserAgent();
        var rows = new List<AuditLog>();
        foreach (var p in pending)
        {
            var row = await BuildAsync(db, p, actor, ip, agent);
            if (row != null) rows.Add(row);
        }
        if (rows.Count == 0) return;

        Inner.Add(ctx, new object());
        try
        {
            db.AuditLogs.AddRange(rows);
            if (alerts)
            {
                // Alerts must be added to this same context so they are saved with the log rows.
                using var scope = scopes.CreateScope();
                var notify = new NotificationService(db, scope.ServiceProvider.GetRequiredService<MessageQueue>(), scope.ServiceProvider.GetRequiredService<IConfiguration>(), scope.ServiceProvider.GetService<IHttpContextAccessor>());
                var service = new AuditService(db, notify, http);
                await service.RunAlertsAsync(rows);
            }
            // Notifications added by alerts are logged too (category Notification), in the same save.
            AddNotificationRows(db, actor, ip, agent);
            await db.SaveChangesAsync(ct);
        }
        finally { Inner.Remove(ctx); Waiting.Remove(ctx); }
    }

    private static void AddNotificationRows(AppDbContext db, AuditActor actor, string? ip, string? agent)
    {
        foreach (var n in db.ChangeTracker.Entries<Notification>().Where(x => x.State == EntityState.Added).Select(x => x.Entity).ToList())
            db.AuditLogs.Add(new AuditLog
            {
                Category = AuditCategory.Notification, Action = "notification.sent", EntityType = "Notification", Title = $"Alert sent: {n.Title}",
                ChangesJson = Json.Serialize(new List<AuditChange> { new("Message", null, Cut(n.Message)), new("Type", null, n.Type) }),
                OwnerUserId = n.UserId, ActorRole = actor.Role, ActorName = actor.Name, ActorUserId = actor.UserId, Ip = ip, UserAgent = agent,
            });
    }

    private async Task<AuditLog?> BuildAsync(AppDbContext db, Pending p, AuditActor actor, string? ip, string? agent)
    {
        var en = p.Entry;
        var type = en.Metadata.ClrType.Name;
        var id = en.Metadata.FindPrimaryKey()?.Properties.Count == 1 ? Show(en.Property(en.Metadata.FindPrimaryKey()!.Properties[0].Name).CurrentValue) : null;
        int? Int(string prop) => en.Metadata.FindProperty(prop) == null ? null : en.Property(prop).CurrentValue switch { int i => i, _ => null };

        int? owner = null, owner2 = null, portal = Int("PortalId"), customer = null;
        switch (type)
        {
            case "User": owner = Int("Id"); break;
            case "Booking": owner = Int("SellerId"); owner2 = Int("BuyerId"); break;
            case "Connection": owner = Int("SellerId"); owner2 = Int("BuyerId"); break;
            case "Inventory": case "TicketListing": owner = Int("SellerId"); break;
            case "StaffMember": case "StaffAssignment": owner = Int("AgencyId"); break;
            case "ProductRequest": owner = Int("BuyerId"); break;
            case "ProductRequestOffer":
            {
                owner = Int("SupplierId");
                var rid = Int("RequestId");
                owner2 = await db.ProductRequests.AsNoTracking().Where(x => x.Id == rid).Select(x => (int?)x.BuyerId).FirstOrDefaultAsync();
                break;
            }
            case "Portal": case "ApiPartner": owner = Int("OwnerId"); portal = type == "Portal" ? Int("Id") : null; break;
            case "ChannelOrder": owner = Int("OwnerId"); customer = Int("PortalCustomerId"); break;
            case "PortalBalanceEntry":
            {
                var pcid = Int("PortalCustomerId");
                owner = await db.PortalCustomers.AsNoTracking().Where(x => x.Id == pcid).Select(x => (int?)x.Portal.OwnerId).FirstOrDefaultAsync();
                customer = pcid; break;
            }
            case "PortalCustomer":
                owner = await db.Portals.AsNoTracking().Where(x => x.Id == portal).Select(x => (int?)x.OwnerId).FirstOrDefaultAsync();
                customer = Int("Id"); break;
            case "LedgerEntry":
            {
                var cid = Int("ConnectionId");
                var c = await db.Connections.AsNoTracking().Where(x => x.Id == cid).Select(x => new { x.SellerId, x.BuyerId }).FirstOrDefaultAsync();
                owner = c?.SellerId; owner2 = c?.BuyerId; break;
            }
            case "InventoryRate": case "InventorySelectedAgent":
            {
                var iid = Int("InventoryId");
                owner = await db.Inventories.AsNoTracking().Where(x => x.Id == iid).Select(x => (int?)x.SellerId).FirstOrDefaultAsync();
                if (type == "InventorySelectedAgent") owner2 = Int("AgentId");
                break;
            }
            case "TicketSale":
            {
                var lid = Int("ListingId");
                owner = await db.TicketListings.AsNoTracking().Where(x => x.Id == lid).Select(x => (int?)x.SellerId).FirstOrDefaultAsync();
                owner2 = Int("BuyerUserId"); break;
            }
            default: owner = Int("UserId") ?? Int("SellerId") ?? Int("OwnerId"); break;
        }

        var verb = p.State switch { EntityState.Added => "created", EntityState.Deleted => "deleted", _ => "updated" };
        var label = Label(en);
        var category = Categories[type];
        if (type == "User" && p.State == EntityState.Modified && !p.Changes.Any(c => c.Field is "PasswordHash" or "Status" or "Role" or "AdminRole" or "ApiKeyHash"))
            category = AuditCategory.Change; // profile edits
        if (type == "Notification" && p.State == EntityState.Modified && p.Changes.All(c => c.Field == "IsRead"))
            return Row(AuditCategory.Notification, "notification.read", $"Notification read: {label}");
        if (type == "InventoryRate") return Row(category, "rates.changed", $"Date-wise rate {verb} for listing #{Int("InventoryId")} ({label})");
        // Plan changes are critical: their own entry, always Critical, with the reason (admin note / payment) when one was given.
        if (type == "User" && p.State == EntityState.Modified && p.Changes.Any(c => c.Field is "Plan" or "PlanExpiresAt"))
        {
            if (http.HttpContext?.Items[PlanReasonKey] is string reason) p.Changes.Add(new AuditChange("Reason", null, Cut(reason)));
            var planNow = Enum.TryParse<PlanTier>(Show(en.Property("Plan").CurrentValue), out var t) ? PlanRules.Name(t) : "?";
            var plan = p.Changes.FirstOrDefault(c => c.Field == "Plan");
            var title = plan != null ? $"Plan changed: {label}: {PlanName(plan.Old)} → {PlanName(plan.New)}" : $"Plan dates changed: {label} ({planNow})";
            var r = Row(AuditCategory.Money, plan != null ? "plan.changed" : "plan.renewed", title);
            r.Severity = plan != null ? AuditSeverity.Critical : AuditSeverity.Warning;
            return r;
        }

        var plain = Row(category, $"{Lower(type)}.{verb}", $"{Pretty(type)} {verb}{(label != null ? $": {label}" : "")}");
        if (CriticalTypes.Contains(type) || (type == "User" && p.Changes.Any(c => c.Field == "PaymentLink")) || (type == "SiteSetting" && id?.StartsWith("wa.agency.") == true)) plain.Severity = AuditSeverity.Critical;
        return plain;

        AuditLog Row(AuditCategory cat, string action, string title) => new()
        {
            Category = cat, Action = action, EntityType = type, EntityId = id, Title = Cut(title, 300)!,
            ChangesJson = Json.Serialize(p.Changes), OwnerUserId = owner, Owner2UserId = owner2 == owner ? null : owner2, PortalId = portal, PortalCustomerId = customer,
            ActorRole = actor.Role, ActorName = actor.Name, ActorUserId = actor.UserId, ActorPortalCustomerId = actor.PortalCustomerId, ActorStaffId = actor.StaffId, Ip = ip, UserAgent = agent,
            Severity = p.State == EntityState.Deleted || cat == AuditCategory.Security ? AuditSeverity.Warning : AuditSeverity.Info,
        };
    }

    /// <summary>HttpContext item: why a plan was changed (added to the plan entry in the log).</summary>
    public const string PlanReasonKey = "audit.plan_reason";
    private static string PlanName(string? v) => v != null && Enum.TryParse<PlanTier>(v, out var t) ? PlanRules.Name(t) : v ?? "none";

    private AuditActor Actor()
    {
        var ctx = http.HttpContext;
        if (ctx == null) return new AuditActor("System", "System");
        if (ctx.AuditActorOverride() is { } o) return o;
        var u = ctx.User;
        if (u.Identity?.IsAuthenticated == true && int.TryParse(u.FindFirstValue(ClaimTypes.NameIdentifier), out var uid))
        {
            if (int.TryParse(u.FindFirstValue("imp_by"), out var adminId))
                return new AuditActor("Admin", u.FindFirstValue(ClaimTypes.Name) ?? $"Admin #{adminId}", adminId);
            if (u.StaffId() is { } sid) return new AuditActor("Staff", u.FindFirstValue(ClaimTypes.Name) ?? $"Staff #{sid}", uid, StaffId: sid);
            return new AuditActor(u.IsInRole(nameof(UserRole.Admin)) ? "Admin" : "Agent", u.FindFirstValue(ClaimTypes.Name) ?? $"User #{uid}", uid);
        }
        return new AuditActor("Visitor", "Visitor");
    }

    private string? Ip() => http.HttpContext?.Connection.RemoteIpAddress?.ToString();
    private string? UserAgent() => Cut(http.HttpContext?.Request.Headers.UserAgent.ToString(), 200);

    private static string? Label(EntityEntry en)
    {
        // Accounts: the agency name (a user's "Title" is the salutation, Mr./Mrs.).
        var names = en.Entity is User ? new[] { "AgencyName", "Email" } : new[] { "Reference", "Title", "Name", "BrandName", "Key", "AgencyName", "Label", "Email", "Code" };
        foreach (var name in names)
            if (en.Metadata.FindProperty(name) != null && en.Property(name).CurrentValue is string s && s.Length > 0) return Cut(s, 120);
        return null;
    }

    private static string? Show(object? v) => v switch
    {
        null => null,
        DateTime d => d.TimeOfDay == TimeSpan.Zero ? d.ToString("yyyy-MM-dd") : d.ToString("yyyy-MM-dd HH:mm"),
        decimal m => m.ToString("0.##", CultureInfo.InvariantCulture),
        bool b => b ? "Yes" : "No",
        _ => Convert.ToString(v, CultureInfo.InvariantCulture),
    };

    public static string? Cut(string? s, int max = 300) => s == null ? null : s.Length <= max ? s : s[..max] + "…";
    private static string Lower(string t) => char.ToLowerInvariant(t[0]) + t[1..];
    public static string Pretty(string t) => t switch
    {
        "Inventory" => "Listing", "Connection" => "Handshake", "LedgerEntry" => "Credit ledger entry", "ChannelOrder" => "Portal/API order",
        "FlightEnquiry" => "Airline fare request", "SiteSetting" => "Setting", "User" => "Account", "SellerAccount" => "Service account",
        "ServiceUsage" => "Service charge", "PriceProvider" => "Price API", "UserFxRate" => "Exchange rate", "PortalCustomer" => "Portal sub-agent",
        "ApiPartner" => "API partner", "InventorySelectedAgent" => "Shared agent", _ => Regex.Replace(t, "(?<=[a-z])([A-Z])", " $1"),
    };
}

// ---------------- Explicit events, alerts, permissions ----------------

public record AlertRuleDto(int Id, string EventKey, string Title, string Description, bool Enabled, bool NotifyAdmins, bool NotifyOwner, bool Email, bool Sms, decimal? Threshold, string? ThresholdLabel);

/// <summary>Logs events that are not database changes (logins, failed logins, OTPs, messages sent), runs alert rules, and holds admin permissions.</summary>
public class AuditService(AppDbContext db, NotificationService notify, IHttpContextAccessor http)
{
    /// <summary>The alerts admin can switch on: key, title, description, default on, default recipients, threshold label.</summary>
    public static readonly (string Key, string Title, string Description, bool On, bool Admins, bool Owner, string? Threshold, decimal? Default)[] Catalog =
    [
        ("security.login_failed_many", "Repeated failed logins", "Several wrong passwords for one account within 15 minutes.", true, true, true, "Failed attempts", 5),
        ("security.new_ip", "Login from a new IP address", "An account logs in from an IP address it hasn't used before.", true, false, true, null, null),
        ("security.password_changed", "Password changed", "An account's password was changed or reset.", true, false, true, null, null),
        ("security.api_key", "API key created or rotated", "A partner API key or distribution API key was created or changed.", true, true, true, null, null),
        ("security.account_status", "Account suspended / role changed", "An account's status, role or admin role changed.", true, true, true, null, null),
        ("money.credit_limit_changed", "Credit limit changed", "A seller changed a handshake buyer's credit limit.", true, false, true, null, null),
        ("money.markup_changed", "Handshake markup changed", "A seller changed the markup for a handshake buyer.", false, false, true, null, null),
        ("money.big_booking", "Big booking", "A booking at or above the amount (in the listing's currency).", true, true, false, "Amount", 200000),
        ("money.payment_failed", "Payment failed", "An online payment failed.", true, true, true, null, null),
        ("money.refund", "Refund", "A payment, ticket sale or booking was refunded.", true, true, true, null, null),
        ("money.payout", "Payout recorded", "Admin recorded a payout to a seller.", true, false, true, null, null),
        ("change.price_below_cost", "Price below purchase cost", "A listing's own price was set below its purchase cost.", true, false, true, null, null),
        ("change.listing_deleted", "Listing deleted", "A listing was deleted.", false, true, false, null, null),
        ("booking.cancelled", "Booking cancelled", "A booking was cancelled.", false, true, false, null, null),
        ("settings.changed", "Platform settings changed", "Any admin setting, price, provider or alert rule changed.", true, true, false, null, null),
        ("admin.team_changed", "Admin team changed", "An admin was added, removed or given another role.", true, true, false, null, null),
        ("account.plan_changed", "Plan changed", "An agency's plan changed: online upgrade, admin change, approved request or expiry to Basic.", true, true, false, null, null),
    ];

    public async Task EnsureRulesAsync()
    {
        var have = await db.AlertRules.Select(r => r.EventKey).ToListAsync();
        foreach (var c in Catalog.Where(c => !have.Contains(c.Key)))
            db.AlertRules.Add(new AlertRule { EventKey = c.Key, Enabled = c.On, NotifyAdmins = c.Admins, NotifyOwner = c.Owner, Email = true, Threshold = c.Default });
        if (db.ChangeTracker.HasChanges()) { using (AuditScope.Suppress()) await db.SaveChangesAsync(); }
    }

    public static AlertRuleDto ToDto(AlertRule r)
    {
        var c = Catalog.FirstOrDefault(x => x.Key == r.EventKey);
        return new AlertRuleDto(r.Id, r.EventKey, c.Title ?? r.EventKey, c.Description ?? "", r.Enabled, r.NotifyAdmins, r.NotifyOwner, r.Email, r.Sms, r.Threshold, c.Threshold);
    }

    /// <summary>An event that isn't a database change. Saved right away.</summary>
    public async Task LogAsync(AuditCategory category, string action, string title, int? ownerUserId, AuditSeverity severity = AuditSeverity.Info,
        List<AuditChange>? details = null, string? actorName = null, string actorRole = "Visitor", int? actorUserId = null, int? portalId = null, int? portalCustomerId = null,
        string? entityType = null, string? entityId = null)
    {
        var ctx = http.HttpContext;
        var row = new AuditLog
        {
            Category = category, Action = action, Title = AuditInterceptor.Cut(title, 300)!, ChangesJson = Json.Serialize(details ?? []), OwnerUserId = ownerUserId,
            PortalId = portalId, PortalCustomerId = portalCustomerId, ActorPortalCustomerId = actorRole == "Sub-agent" ? portalCustomerId : null, EntityType = entityType, EntityId = entityId,
            ActorName = actorName ?? "Visitor", ActorRole = actorRole, ActorUserId = actorUserId, Severity = severity,
            Ip = ctx?.Connection.RemoteIpAddress?.ToString(), UserAgent = AuditInterceptor.Cut(ctx?.Request.Headers.UserAgent.ToString(), 200),
        };
        if (ctx?.User.StaffId() is { } staffId && actorRole is "Agent" or "Visitor" && (actorUserId == null || actorUserId == ctx.User.UserId()))
        {
            row.ActorStaffId = staffId; row.ActorRole = "Staff"; row.ActorUserId = ctx.User.UserId();
            row.ActorName = ctx.User.FindFirstValue(System.Security.Claims.ClaimTypes.Name) ?? row.ActorName;
        }
        // Logins etc.: the device (browser, OS, device, screen, time zone) next to the IP (27 Nov 2026).
        if (action.StartsWith("auth.") && DeviceInfo.Summary(ctx) is { } device)
            row.ChangesJson = Json.Serialize((details ?? []).Append(new AuditChange("Device", null, device)).ToList());
        db.AuditLogs.Add(row);
        await RunAlertsAsync([row]);
        using (AuditScope.Suppress()) await db.SaveChangesAsync(); // the log row itself isn't audited again
        await LogNotificationsAsync();
    }

    private async Task LogNotificationsAsync()
    {
        // Alerts raised by explicit events: their notifications were saved above with auditing off, so log them here.
        var sent = db.ChangeTracker.Entries<Notification>().Where(e => e.State == EntityState.Unchanged && _raised.Contains(e.Entity)).Select(e => e.Entity).ToList();
        if (sent.Count == 0) return;
        foreach (var n in sent)
            db.AuditLogs.Add(new AuditLog { Category = AuditCategory.Notification, Action = "notification.sent", EntityType = "Notification", EntityId = n.Id.ToString(), Title = $"Alert sent: {n.Title}", ChangesJson = Json.Serialize(new List<AuditChange> { new("Message", null, AuditInterceptor.Cut(n.Message)) }), OwnerUserId = n.UserId, ActorName = "System", ActorRole = "System" });
        _raised.Clear();
        using (AuditScope.Suppress()) await db.SaveChangesAsync();
    }

    private readonly List<Notification> _raised = [];

    /// <summary>Works out which alert events new rows trigger and sends the alerts (added to the context; the caller saves).</summary>
    public async Task RunAlertsAsync(List<AuditLog> rows)
    {
        var rules = await db.AlertRules.AsNoTracking().Where(r => r.Enabled).ToDictionaryAsync(r => r.EventKey);
        if (rules.Count == 0) return;
        foreach (var row in rows)
        {
            var changes = Json.Deserialize<List<AuditChange>>(row.ChangesJson) ?? [];
            AuditChange? Ch(string f) => changes.FirstOrDefault(c => c.Field == f);
            var events = new List<(string Key, string Message)>();
            switch (row.EntityType)
            {
                case "User":
                    if (Ch("PasswordHash") != null && row.Action != "user.created") events.Add(("security.password_changed", "The password was changed."));
                    if (Ch("ApiKeyHash") != null) events.Add(("security.api_key", "The distribution API key was created or changed."));
                    if (row.Action != "user.created" && (Ch("Status") ?? Ch("Role") ?? Ch("AdminRole")) is { } s) events.Add(("security.account_status", $"{s.Field}: {s.Old} → {s.New}."));
                    if (row.Action == "plan.changed") events.Add(("account.plan_changed", row.Title + (Ch("Reason") is { New: { } why } ? $". {why}" : ".")));
                    if (Ch("AdminRole") is { } ar && (ar.New != null || ar.Old != null)) events.Add(("admin.team_changed", $"{row.Title}: admin role {ar.Old ?? "none"} → {ar.New ?? "none"}."));
                    break;
                case "ApiPartner":
                    if (row.Action == "apiPartner.created" || Ch("KeyHash") != null) events.Add(("security.api_key", $"{row.Title}."));
                    break;
                case "Connection":
                    if (Ch("CreditLimit") is { } cl && row.Action != "connection.created") events.Add(("money.credit_limit_changed", $"Credit limit {cl.Old} → {cl.New}."));
                    if ((Ch("MarkupValue") ?? Ch("MarkupType")) is { } mk && row.Action != "connection.created") events.Add(("money.markup_changed", $"Markup {mk.Old} → {mk.New}."));
                    break;
                case "Booking":
                    if (row.Action == "booking.created" && decimal.TryParse(Ch("TotalAmount")?.New, NumberStyles.Number, CultureInfo.InvariantCulture, out var total) &&
                        rules.TryGetValue("money.big_booking", out var big) && total >= (big.Threshold ?? decimal.MaxValue))
                        events.Add(("money.big_booking", $"{row.Title}: {Ch("Currency")?.New} {total:N0}."));
                    if (Ch("Status")?.New == "Cancelled") events.Add(("booking.cancelled", $"{row.Title} was cancelled."));
                    if (Ch("PaymentStatus")?.New == "Refunded") events.Add(("money.refund", $"{row.Title} was refunded."));
                    break;
                case "Payment":
                    if (Ch("Status")?.New == "Failed") events.Add(("money.payment_failed", $"{row.Title} failed."));
                    if (Ch("Status")?.New == "Refunded") events.Add(("money.refund", $"{row.Title} was refunded."));
                    if (Ch("PayoutStatus")?.New is "Paid" or "Settled") events.Add(("money.payout", $"Payout recorded for {row.Title}."));
                    break;
                case "TicketSale":
                    if (Ch("Status")?.New == "Refunded") events.Add(("money.refund", $"Ticket sale {row.Title} was refunded."));
                    if (Ch("PayoutStatus")?.New == "Settled") events.Add(("money.payout", $"Payout recorded for ticket sale {row.Title}."));
                    break;
                case "Inventory":
                    if (row.Action == "inventory.deleted") events.Add(("change.listing_deleted", $"{row.Title}."));
                    if (Ch("NetPrice") != null || Ch("PurchaseCost") != null)
                    {
                        var inv = await db.Inventories.AsNoTracking().Where(i => i.Id.ToString() == row.EntityId).Select(i => new { i.NetPrice, i.PurchaseCost, i.Currency }).FirstOrDefaultAsync();
                        if (inv?.PurchaseCost is > 0 && inv.NetPrice > 0 && inv.NetPrice < inv.PurchaseCost)
                            events.Add(("change.price_below_cost", $"{row.Title}: own price {inv.Currency} {inv.NetPrice:N0} is below the purchase cost {inv.PurchaseCost:N0}."));
                    }
                    break;
                case "SiteSetting": case "PlanPrice": case "PriceProvider": case "Market": case "AlertRule":
                    // Only a person's change is an alert; background jobs and visitors' page loads are not (30 Nov 2026).
                    if (row.ActorRole is "System" or "Visitor") break;
                    events.Add(("settings.changed", $"{row.Title}{(row.ActorName != null ? $" by {row.ActorName}" : "")}."));
                    break;
            }
            if (row.Action == "auth.login_failed" && row.OwnerUserId != null && rules.TryGetValue("security.login_failed_many", out var lf))
            {
                var since = DateTime.UtcNow.AddMinutes(-15);
                var n = await db.AuditLogs.CountAsync(a => a.Action == "auth.login_failed" && a.OwnerUserId == row.OwnerUserId && a.At >= since) + 1;
                if (n == (int)(lf.Threshold ?? 5)) events.Add(("security.login_failed_many", $"{n} failed login attempts in 15 minutes{(row.Ip != null ? $" (last from {row.Ip})" : "")}."));
            }
            if (row.Action == "auth.login" && row.OwnerUserId != null && row.Ip != null)
            {
                var known = await db.AuditLogs.AnyAsync(a => a.Action == "auth.login" && a.OwnerUserId == row.OwnerUserId && a.Ip == row.Ip);
                var any = await db.AuditLogs.AnyAsync(a => a.Action == "auth.login" && a.OwnerUserId == row.OwnerUserId);
                if (!known && any) events.Add(("security.new_ip", $"New login from {row.Ip}."));
            }

            foreach (var (key, message) in events.DistinctBy(x => x.Key))
            {
                if (!rules.TryGetValue(key, out var rule)) continue;
                row.Severity = AuditSeverity.Critical;
                var title = Catalog.First(c => c.Key == key).Title;
                var link = "/app/activity";
                if (rule.NotifyOwner && row.OwnerUserId != null) await Raise(row.OwnerUserId.Value, key, title, message, link, rule);
                if (rule.NotifyOwner && row.Owner2UserId != null && key is "booking.cancelled" or "money.refund" or "money.credit_limit_changed" or "money.markup_changed") await Raise(row.Owner2UserId.Value, key, title, message, link, rule);
                if (rule.NotifyAdmins)
                {
                    var admins = await db.Users.AsNoTracking().Where(u => u.Role == UserRole.Admin && u.Status == AccountStatus.Active).Select(u => new { u.Id, u.AdminRole }).ToListAsync();
                    foreach (var a in admins.Where(a => SeesCategory(a.AdminRole, row.Category) && a.Id != row.OwnerUserId))
                        await Raise(a.Id, key, $"[Alert] {title}", $"{message} ({row.ActorName ?? "System"})", "/admin/audit", rule);
                }
            }
        }
    }

    private async Task Raise(int userId, string key, string title, string message, string link, AlertRule rule)
    {
        await notify.NotifyAsync(userId, "alert." + key, title, message, link, email: rule.Email, sms: rule.Sms);
        var n = db.ChangeTracker.Entries<Notification>().LastOrDefault(e => e.State == EntityState.Added && e.Entity.UserId == userId && e.Entity.Type == "alert." + key)?.Entity;
        if (n != null) _raised.Add(n);
    }

    // ---------------- Admin team permissions ----------------

    /// <summary>Which log categories each admin role can see.</summary>
    public static bool SeesCategory(AdminRole? role, AuditCategory c) => (role ?? AdminRole.SuperAdmin) switch
    {
        AdminRole.Finance => c is AuditCategory.Money or AuditCategory.Booking,
        AdminRole.Support => c is AuditCategory.Booking or AuditCategory.Change or AuditCategory.Notification or AuditCategory.Security,
        _ => true, // Super admin and Read-only see everything
    };

    public static AuditCategory[] Visible(AdminRole? role) => Enum.GetValues<AuditCategory>().Where(c => SeesCategory(role, c)).ToArray();

    /// <summary>Admin areas each role may change (POST/PUT/DELETE). Read-only can change nothing; Super admin everything.</summary>
    public static bool CanWrite(AdminRole? role, string path)
    {
        path = path.ToLowerInvariant();
        return (role ?? AdminRole.SuperAdmin) switch
        {
            AdminRole.SuperAdmin => true,
            AdminRole.ReadOnly => false,
            AdminRole.Finance => path.StartsWith("/api/admin/payments") || path.StartsWith("/api/admin/accounts") || path.StartsWith("/api/admin/targets") || path.StartsWith("/api/admin/plan-requests") || path.StartsWith("/api/admin/deals/accounts") || path.StartsWith("/api/admin/platform-fees") || path.StartsWith("/api/admin/penalties") || path.StartsWith("/api/admin/breaches") || Regex.IsMatch(path, @"^/api/admin/users/\d+/plan")
                                 || Regex.IsMatch(path, @"^/api/admin/tickets/sales/\d+/(payout|resolve)"),
            AdminRole.Support => path.StartsWith("/api/admin/cms/pages") || path.StartsWith("/api/admin/complaints") || path.StartsWith("/api/admin/booking-data") || path.StartsWith("/api/admin/corrections") || (path.StartsWith("/api/admin/users") && !Regex.IsMatch(path, @"^/api/admin/users/\d+/plan")) || Regex.IsMatch(path, @"^/api/admin/tickets/\d+/reply") || path.StartsWith("/api/admin/tickets/listings") || path.StartsWith("/api/admin/tickets/reports")
                                 || path.StartsWith("/api/admin/flights/requests") || Regex.IsMatch(path, @"^/api/admin/tickets/sales/\d+/resolve"),
            _ => false,
        };
    }

    public static string RoleName(AdminRole? r) => (r ?? AdminRole.SuperAdmin) switch
    {
        AdminRole.Finance => "Finance", AdminRole.Support => "Support", AdminRole.ReadOnly => "Read-only", _ => "Super admin",
    };
}

/// <summary>Deletes log rows older than the retention period (admin setting), once a day.</summary>
public class AuditJobs(IServiceScopeFactory scopes, ILogger<AuditJobs> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        try { await Task.Delay(TimeSpan.FromMinutes(2), ct); } catch (OperationCanceledException) { return; }
        while (!ct.IsCancellationRequested)
        {
            try
            {
                using var scope = scopes.CreateScope();
                var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
                var days = int.TryParse(await db.SiteSettings.Where(s => s.Key == "audit.retentionDays").Select(s => s.Value).FirstOrDefaultAsync(), out var d) ? d : 365;
                var cutoff = DateTime.UtcNow.AddDays(-Math.Max(30, days));
                var n = await db.AuditLogs.Where(a => a.At < cutoff).ExecuteDeleteAsync(ct);
                if (n > 0) log.LogInformation("Removed {Count} audit rows older than {Days} days", n, days);
            }
            catch (OperationCanceledException) { return; }
            catch (Exception ex) { log.LogWarning(ex, "Audit cleanup failed"); }
            try { await Task.Delay(TimeSpan.FromHours(24), ct); } catch (OperationCanceledException) { return; }
        }
    }
}
