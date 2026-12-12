using System.Security.Claims;
using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;

namespace Marketplace4Travel.Api.Infrastructure;

// Roles & screen access (owner, 28 Nov 2026: "User screen access on off or Read only ... if want to stop for some role and create some role"; chose
// both the MP4 admin team and agencies' staff logins, today's roles kept as built-in templates). A custom role = a name, the built-in role it is
// based on (that decides the special rights elsewhere: to-do lists, approvals, audit categories) and a level per screen area: Off (hidden, every
// call refused), View (open, changes refused) or Full. Built-in roles keep working exactly as before (AuditService.CanWrite / StaffGate); only
// people given a custom role are checked here. Stored in SiteSettings ("roles.admin", "roles.agency.{agencyId}"), no schema change.

public enum AccessLevel { Off = 0, View = 1, Full = 2 }

/// <summary>A screen area: the portal pages it covers and the API addresses behind them. Locked = never Full for a custom role.</summary>
public record AccessArea(string Key, string Label, string Group, string[] Routes, string[] Api, bool Locked = false, string? Note = null);

public record CustomRole(string Id, string Name, string Base, Dictionary<string, AccessLevel> Levels, string? Note = null);
public class RoleBook
{
    public List<CustomRole> Roles { get; set; } = [];
    /// <summary>person id (admin user id / staff id) → custom role id.</summary>
    public Dictionary<int, string> Assign { get; set; } = [];
    public int Next { get; set; } = 1;
}

public record AccessAreaDto(string Key, string Label, string Group, string[] Routes, bool Locked, string? Note);
public record AccessRoleDto(string Id, string Name, string Base, bool BuiltIn, Dictionary<string, AccessLevel> Levels, List<int> People, string? Note);
public record AccessPersonDto(int Id, string Name, string Email, string BaseRole, string? CustomRoleId, bool Active, bool Locked, string? Why);
public record AccessBookDto(List<AccessAreaDto> Areas, List<AccessRoleDto> Roles, List<AccessPersonDto> People, string[] Bases, bool CanEdit);
public record AccessRoleSave(string? Id, string Name, string Base, Dictionary<string, AccessLevel> Levels, string? Note);
public record AccessAssign(int PersonId, string? RoleId);
public record AccessMeDto(bool Custom, string? RoleName, Dictionary<string, AccessLevel> Levels, List<AccessAreaDto> Areas, string[] Always);

public static class RoleAccess
{
    public const string AdminKey = "roles.admin";
    public static string AgencyKey(int agencyId) => $"roles.agency.{agencyId}";

    // ---------------- Screen areas ----------------

    public static readonly AccessArea[] Admin =
    [
        new("pulse", "Sales pulse & targets", "Overview", ["/admin/sales-pulse", "/admin/targets"], ["/api/admin/sales-pulse", "/api/admin/targets"]),
        new("crm", "CRM usage & pricing", "Overview", ["/admin/crm"], ["/api/admin/crm-usage", "/api/admin/crm-cleanup", "/api/admin/crm-billing", "/api/admin/crm-sample"]),
        new("monitor", "Live Monitor", "Overview", ["/admin/live-monitor", "/admin/eagle"], ["/api/admin/eagle"]),
        new("network", "Network & inventory map", "Overview", ["/admin/network", "/admin/inventory-map"], ["/api/admin/network", "/api/admin/inventory-map"]),
        new("audit", "Audit log", "Overview", ["/admin/audit"], ["/api/admin/audit"]),
        new("agents", "Agents & account managers", "Agents & plans", ["/admin/agents", "/admin/onboarding", "/admin/agency-usage", "/admin/badges", "/admin/signup-interest"], ["/api/admin/users", "/api/admin/signup-interest", "/api/admin/onboarding", "/api/admin/agency-usage", "/api/admin/badges", "/api/admin/switch", "/api/admin/signup-settings"], Note: "Includes \"Switch to agency\"."),
        new("plans", "Plans, prices & plan requests", "Agents & plans", ["/admin/plan-requests", "/admin/plan-pricing", "/admin/addons"], ["/api/admin/addons", "/api/admin/plan-requests", "/api/admin/plan-prices", "/api/admin/subscriptions"]),
        new("productivity", "User productivity & staff SLA", "Agents & plans", ["/admin/productivity"], ["/api/admin/productivity", "/api/admin/staff-sla", "/api/admin/staff"]),
        new("inventory", "Inventory, content health & listing expiry", "Listings & rules", ["/admin/inventory", "/admin/product-health", "/admin/content-health", "/admin/insurance", "/admin/listing-expiry", "/admin/themes"], ["/api/admin/inventory", "/api/admin/product-health", "/api/admin/insurance", "/api/admin/insurance-licences", "/api/admin/listing-expiry", "/api/admin/themes"]),
        new("bookings", "Bookings & booking corrections", "Listings & rules", ["/admin/bookings", "/admin/corrections", "/admin/before-travel"], ["/api/admin/bookings", "/api/admin/trip-checks", "/api/admin/booking-data", "/api/admin/corrections", "/api/admin/booking-changes", "/api/admin/docs-due"]),
        new("preq", "Product requests", "Listings & rules", ["/admin/product-requests"], ["/api/admin/product-requests"]),
        new("visas", "Visa applications", "Listings & rules", ["/admin/visas"], ["/api/admin/visa"]),
        new("tickets", "Ticket resale", "Listings & rules", ["/admin/tickets"], ["/api/admin/tickets"]),
        new("offers", "Offers, vouchers & ads", "Listings & rules", ["/admin/offers", "/admin/ads"], ["/api/admin/promotions", "/api/admin/ads"]),
        new("support", "Complaints, SLA & support", "Quality & support", ["/admin/escalation", "/admin/sla", "/admin/support", "/admin/knowledge", "/admin/assistant"], ["/api/admin/knowledge", "/api/admin/assistant-profile", "/api/admin/complaints", "/api/admin/escalation", "/api/admin/sla", "/api/admin/chats", "/api/admin/contacts", "/api/admin/support", "/api/admin/breaches", "/api/admin/penalties"]),
        new("trust", "Supplier trust", "Quality & support", ["/admin/trust"], ["/api/admin/trust"]),
        new("payments", "Payments, payouts & exchange rates", "Money", ["/admin/payments", "/admin/seller-gateways", "/admin/roe"], ["/api/admin/payments", "/api/admin/manual-payments", "/api/admin/payfollow", "/api/admin/seller-gateways", "/api/admin/roe"]),
        new("fees", "Platform fees", "Money", ["/admin/platform-fees"], ["/api/admin/platform-fees"]),
        new("accounts", "Accounts (MP4's books)", "Money", ["/admin/accounts"], ["/api/admin/accounts"]),
        new("products", "Product settings & supplier APIs", "Settings", ["/admin/flights", "/admin/transfers", "/admin/deals", "/admin/price-apis", "/admin/supplier-apis", "/admin/planner", "/admin/trip-tracker", "/admin/stock-risk", "/admin/look-to-book", "/admin/billing"],
            ["/api/admin/flights", "/api/admin/transfers", "/api/admin/deals", "/api/admin/supplier-apis", "/api/admin/airport", "/api/admin/airportzo", "/api/admin/sports365", "/api/admin/events", "/api/admin/planner", "/api/admin/trip-tracker", "/api/admin/stock-risk", "/api/admin/look-to-book"]),
        new("website", "Website, logo, portals & tours", "Settings", ["/admin/website", "/admin/branding", "/admin/portals", "/admin/mini-sites", "/admin/celebrations", "/admin/tours", "/admin/translations"], ["/api/admin/mini-sites", "/api/admin/i18n", "/api/admin/cms", "/api/admin/public-view", "/api/admin/brand", "/api/admin/home-showcase", "/api/admin/channels", "/api/admin/portals", "/api/admin/celebrations", "/api/admin/tours"]),
        new("messaging", "Email, WhatsApp & alerts", "Settings", ["/admin/email", "/admin/whatsapp", "/admin/alerts", "/admin/mail-in"], ["/api/admin/mail", "/api/admin/whatsapp", "/api/admin/alerts", "/api/admin/mail-in", "/api/admin/customer-messages"]),
        new("integrations", "AI, maps, scanner & file uploads", "Settings", ["/admin/ai", "/admin/uploads"], ["/api/admin/ai", "/api/admin/ocr", "/api/admin/google-maps", "/api/admin/uploads"]),
        new("system", "Admin team, roles, keys & servers", "Settings", ["/admin/team", "/admin/roles", "/admin/keys", "/admin/health", "/admin/servers", "/admin/access-security", "/admin/waf"],
            ["/api/admin/team", "/api/admin/roles", "/api/admin/keys", "/api/admin/security", "/api/admin/cluster", "/api/admin/health", "/api/admin/access-security", "/api/admin/waf"], Locked: true,
            Note: "Only a Super admin changes these. Health monitor, Servers and Access & IP security stay Super admin only."),
    ];

    public static readonly AccessArea[] Agency =
    [
        new("pulse", "Sales pulse & targets", "Overview", ["/app/sales-pulse", "/app/targets"], ["/api/sales-pulse", "/api/targets"]),
        new("crm", "CRM", "Overview", ["/app/crm"], ["/api/crm"]),
        new("search", "Search & Explore", "Buy", ["/app/search", "/app/marketplace", "/app/suppliers", "/app/flights"], ["/api/search", "/api/marketplace", "/api/flights", "/api/deals", "/api/airport", "/api/airportzo", "/api/sports365", "/api/insurance", "/api/purchase-history"], Note: "Booking from a search also needs My Trips on Full."),
        new("transferreq", "Transfer requests", "Buy", ["/app/transfer-requests"], ["/api/transfer-requests"]),
        new("preq", "Product requests", "Buy", ["/app/product-requests"], ["/api/product-requests"]),
        new("planner", "AI Trip Planner", "Buy", ["/app/planner"], ["/api/planner"]),
        new("tickets", "Movie & event tickets", "Buy", ["/app/tickets"], ["/api/tickets"]),
        new("trips", "My Trips, upcoming & cancellations", "My bookings", ["/app/trips", "/app/upcoming", "/app/cancellations", "/app/before-travel"], ["/api/bookings", "/api/trip-checks", "/api/booking-changes", "/api/booking-corrections", "/api/traveller-docs", "/api/chat"], Note: "Booking actions are shared with Sales: the higher of the two applies."),
        new("visas", "Visa applications", "My bookings", ["/app/visas"], ["/api/visa"]),
        new("customers", "Customers", "My bookings", ["/app/customers"], ["/api/customers"]),
        new("requests", "Requests to suppliers & complaints", "My bookings", ["/app/supplier-requests", "/app/complaints"], ["/api/complaints"]),
        new("inventory", "My Inventory, stock risk & event check-in", "Sell", ["/app/inventory", "/app/stock-risk", "/app/events", "/app/announcements"], ["/api/inventory", "/api/announcements", "/api/stock-risk", "/api/listing-expiry", "/api/events", "/api/doc-rules"]),
        new("sales", "Sales & manual booking", "Sell", ["/app/sales", "/app/manual-booking", "/app/duty-of-care"], ["/api/bookings", "/api/issued-bookings", "/api/manual-bookings", "/api/trip-checks"], Note: "Booking actions are shared with My Trips: the higher of the two applies."),
        new("offers", "Offers & vouchers", "Sell", ["/app/offers"], ["/api/promotions"]),
        new("giftcards", "Coupons & vouchers", "Sell", ["/app/gift-cards"], ["/api/gift-cards", "/api/rewards"]),
        new("network", "Handshakes & join link", "Network & channels", ["/app/network", "/app/join"], ["/api/connections", "/api/join", "/api/agency-accounts"]),
        new("portal", "My Portal (website)", "Network & channels", ["/app/my-portal", "/app/websites"], ["/api/my-portal", "/api/site-faq", "/api/site-chat"]),
        new("brochures", "Brochures", "Network & channels", ["/app/brochures"], ["/api/brochures"]),
        new("minisites", "Mini-sites", "Network & channels", ["/app/mini-sites"], ["/api/mini-sites"]),
        new("api", "API, partners & supplier APIs", "Network & channels", ["/app/network/api", "/app/api", "/app/partner-api", "/app/supplier-apis"], ["/api/my-api", "/api/my-api-partners", "/api/supplier-apis"]),
        new("payments", "Payments follow-up & receive payments", "Money", ["/app/payments", "/app/receive-payments", "/app/trip-tracker"], ["/api/payfollow", "/api/trip-tracker", "/api/payment-claims", "/api/manual-payments", "/api/payments", "/api/payassist"]),
        new("fees", "Platform fees", "Money", ["/app/platform-fees"], ["/api/platform-fees"]),
        new("wallet", "Wallet & Services", "Money", ["/app/price-service", "/app/addons"], ["/api/price-service", "/api/addons"]),
        new("accounts", "Accounts", "Money", ["/app/accounts"], ["/api/accounts"]),
        new("staff", "Staff logins, staff SLA & productivity", "Team & settings", ["/app/staff", "/app/staff-sla", "/app/productivity"], ["/api/staff", "/api/staff-sla", "/api/productivity"]),
        new("account", "Agency settings, WhatsApp, trust & activity log", "Team & settings", ["/app/email-settings", "/app/whatsapp", "/app/trust", "/app/activity"], ["/api/account", "/api/trust", "/api/activity"]),
        new("support", "Support (MP4 technical support)", "Team & settings", ["/app/support"], ["/api/support"]),
        new("owner", "Plans, staff roles, own gateway & passwords", "Team & settings", ["/app/plans", "/app/staff-roles"], ["/api/subscriptions", "/api/account/password", "/api/account/api-key", "/api/account/payments", "/api/account/plan-requests", "/api/account/email", "/api/access/agency"], Locked: true,
            Note: "Only the agency owner changes these."),
    ];

    /// <summary>Always open, whatever the role: login, the bell, the to-do, appearance, dashboard, profile, look-ups.</summary>
    public static readonly string[] AlwaysApi = ["/api/auth", "/api/notifications", "/api/staff/me", "/api/ui", "/api/account/timezone", "/api/account/last-login", "/api/support-ai", "/api/tours", "/api/todo", "/api/access/me",
        "/api/dashboard", "/api/places", "/api/flight-master", "/api/markets", "/api/plans", "/api/maps", "/api/celebrations", "/api/uploads/limits", "/api/ai/balance", "/api/cluster", "/api/health",
        "/api/account/settings-hub", "/api/admin/settings-hub", "/api/admin/todo", "/api/admin/stats"];
    public static readonly string[] AlwaysRoutes = ["/app/profile", "/app/appearance", "/app/currency", "/app/todo", "/app/tours", "/app/settings", "/admin/profile", "/admin/appearance", "/admin/todo", "/admin/settings"];

    public static AccessArea[] Areas(bool admin) => admin ? Admin : Agency;
    public static string[] Bases(bool admin) => admin ? ["Finance", "Support", "ReadOnly"] : ["Manager", "Staff", "ReadOnly"];

    private static bool Under(string path, string prefix) =>
        path.StartsWith(prefix, StringComparison.OrdinalIgnoreCase) && (path.Length == prefix.Length || path[prefix.Length] == '/' || path[prefix.Length] == '?');

    /// <summary>The areas an API address belongs to (longest prefix; several when areas share it, e.g. bookings).</summary>
    public static List<AccessArea> AreasOfApi(bool admin, string path)
    {
        var best = 0; var hits = new List<AccessArea>();
        foreach (var a in Areas(admin))
            foreach (var p in a.Api)
                if (Under(path, p))
                {
                    if (p.Length > best) { best = p.Length; hits.Clear(); hits.Add(a); }
                    else if (p.Length == best && !hits.Contains(a)) hits.Add(a);
                }
        return hits;
    }

    public static bool LookOnly(string p) => p.Contains("/search", StringComparison.OrdinalIgnoreCase) || p.Contains("/quote", StringComparison.OrdinalIgnoreCase)
        || p.EndsWith("/options", StringComparison.OrdinalIgnoreCase) || p.Contains("/recheck", StringComparison.OrdinalIgnoreCase) || p.Contains("/preview", StringComparison.OrdinalIgnoreCase);

    // ---------------- Built-in roles as templates (worked out from today's rules, so the grid shows what they really do) ----------------

    public static Dictionary<string, AccessLevel> BuiltIn(bool admin, string role)
    {
        var d = new Dictionary<string, AccessLevel>();
        foreach (var a in Areas(admin))
        {
            AccessLevel l;
            if (admin)
            {
                var r = Enum.TryParse<AdminRole>(role, out var x) ? x : AdminRole.ReadOnly;
                l = r == AdminRole.SuperAdmin ? AccessLevel.Full : a.Locked ? AccessLevel.View : a.Api.Any(p => AuditService.CanWrite(r, p + "/1/x")) ? AccessLevel.Full : AccessLevel.View;
            }
            else
            {
                var r = Enum.TryParse<StaffRole>(role, out var x) ? x : StaffRole.ReadOnly;
                l = role == "Owner" ? AccessLevel.Full : r == StaffRole.ReadOnly || a.Locked ? AccessLevel.View
                    : r == StaffRole.Staff && a.Api.All(p => StaffGate.ManagerOnlyPaths.Any(m => Under(p, m))) ? AccessLevel.View : AccessLevel.Full;
            }
            d[a.Key] = l;
        }
        return d;
    }

    public static string BaseName(string b) => b switch { "ReadOnly" => "Read-only", "SuperAdmin" => "Super admin", _ => b };
}

/// <summary>Reads / saves the role books (30 s memory cache, cleared on save and on a cluster reload) and decides a custom-role person's calls.</summary>
public class RoleAccessService(AppDbContext db, IMemoryCache cache, AuditService audit)
{
    public async Task<RoleBook> BookAsync(string key)
    {
        if (cache.TryGetValue("rb:" + key, out RoleBook? c) && c != null) return c;
        var raw = await db.SiteSettings.AsNoTracking().Where(s => s.Key == key).Select(s => s.Value).FirstOrDefaultAsync();
        RoleBook b;
        try { b = raw == null ? new RoleBook() : Json.Deserialize<RoleBook>(raw) ?? new RoleBook(); } catch { b = new RoleBook(); }
        cache.Set("rb:" + key, b, TimeSpan.FromSeconds(30));
        return b;
    }

    private async Task SaveAsync(string key, RoleBook b)
    {
        var row = await db.SiteSettings.FirstOrDefaultAsync(s => s.Key == key);
        if (row == null) db.SiteSettings.Add(new SiteSetting { Key = key, Value = Json.Serialize(b) }); else row.Value = Json.Serialize(b);
        await db.SaveChangesAsync();
        cache.Remove("rb:" + key);
    }

    /// <summary>The custom role of the caller, or null (built-in role, owner, Super admin, switched-in Super admin: nothing changes for them).</summary>
    public async Task<(bool Admin, CustomRole Role)?> RoleOfAsync(ClaimsPrincipal u)
    {
        if (u.Identity?.IsAuthenticated != true || u.IsSwitched()) return null;
        int id; try { id = u.UserId(); } catch { return null; }
        if (u.IsInRole(nameof(UserRole.Admin)))
        {
            var b = await BookAsync(RoleAccess.AdminKey);
            return b.Assign.TryGetValue(id, out var rid) && b.Roles.FirstOrDefault(r => r.Id == rid) is { } r ? (true, r) : null;
        }
        if (u.StaffId() is { } sid && u.IsInRole(nameof(UserRole.Agent)))
        {
            var b = await BookAsync(RoleAccess.AgencyKey(id));
            return b.Assign.TryGetValue(sid, out var rid) && b.Roles.FirstOrDefault(r => r.Id == rid) is { } r ? (false, r) : null;
        }
        return null;
    }

    public static AccessLevel LevelFor(CustomRole r, AccessArea a) => r.Levels.TryGetValue(a.Key, out var l) ? (a.Locked && l == AccessLevel.Full ? AccessLevel.View : l) : AccessLevel.Off;

    /// <summary>Null = not decided here (no custom role, or an address outside the areas: the built-in rules of the role it is based on apply).</summary>
    public async Task<(bool Ok, string? Why, bool Handled)> CheckAsync(HttpContext ctx)
    {
        var path = ctx.Request.Path.Value ?? "";
        if (!path.StartsWith("/api/", StringComparison.OrdinalIgnoreCase) || RoleAccess.AlwaysApi.Any(a => path.StartsWith(a, StringComparison.OrdinalIgnoreCase))) return (true, null, false);
        var who = await RoleOfAsync(ctx.User);
        if (who is not { } w) return (true, null, false);
        var areas = RoleAccess.AreasOfApi(w.Admin, path);
        if (areas.Count == 0) return (true, null, false);
        var level = areas.Max(a => LevelFor(w.Role, a));
        var label = string.Join(" / ", areas.Select(a => a.Label));
        var read = HttpMethods.IsGet(ctx.Request.Method) || HttpMethods.IsHead(ctx.Request.Method);
        if (level == AccessLevel.Off) return (false, $"Your role ({w.Role.Name}) has no access to {label}.", true);
        if (level == AccessLevel.View && !read && !RoleAccess.LookOnly(path)) return (false, $"Your role ({w.Role.Name}) can only view {label}.", true);
        return (true, null, true);
    }

    // ---------------- Editor ----------------

    public async Task<AccessBookDto> ViewAsync(bool admin, int agencyId, bool canEdit)
    {
        var key = admin ? RoleAccess.AdminKey : RoleAccess.AgencyKey(agencyId);
        var b = await BookAsync(key);
        var areas = RoleAccess.Areas(admin).Select(a => new AccessAreaDto(a.Key, a.Label, a.Group, a.Routes, a.Locked, a.Note)).ToList();
        var roles = new List<AccessRoleDto>();
        foreach (var bi in admin ? new[] { "SuperAdmin", "Finance", "Support", "ReadOnly" } : ["Owner", "Manager", "Staff", "ReadOnly"])
            roles.Add(new AccessRoleDto("builtin:" + bi, RoleAccess.BaseName(bi) == "Owner" ? "Agency owner" : RoleAccess.BaseName(bi), bi, true, RoleAccess.BuiltIn(admin, bi), [], bi is "SuperAdmin" or "Owner" ? "Always everything." : "Built-in: works exactly as before. Copy it to make your own."));
        roles.AddRange(b.Roles.Select(r => new AccessRoleDto(r.Id, r.Name, r.Base, false, r.Levels, b.Assign.Where(x => x.Value == r.Id).Select(x => x.Key).ToList(), r.Note)));
        List<AccessPersonDto> people;
        if (admin)
        {
            var list = await db.Users.AsNoTracking().Where(u => u.Role == UserRole.Admin).OrderBy(u => u.Id).Select(u => new { u.Id, u.FirstName, u.LastName, u.Email, u.AdminRole, u.Status }).ToListAsync();
            people = list.Select(u =>
            {
                var sup = (u.AdminRole ?? AdminRole.SuperAdmin) == AdminRole.SuperAdmin;
                return new AccessPersonDto(u.Id, $"{u.FirstName} {u.LastName}".Trim(), u.Email, (u.AdminRole ?? AdminRole.SuperAdmin).ToString(), b.Assign.GetValueOrDefault(u.Id), u.Status == AccountStatus.Active,
                    sup && !b.Assign.ContainsKey(u.Id), sup && !b.Assign.ContainsKey(u.Id) ? "Super admins always have everything. Change their role on Admin Team first." : null);
            }).ToList();
        }
        else
        {
            var list = await db.StaffMembers.AsNoTracking().Where(s => s.AgencyId == agencyId).OrderBy(s => s.Name).ToListAsync();
            people = list.Select(s => new AccessPersonDto(s.Id, s.Name, s.Email, s.Role.ToString(), b.Assign.GetValueOrDefault(s.Id), s.Active, false, null)).ToList();
        }
        return new AccessBookDto(areas, roles, people, RoleAccess.Bases(admin), canEdit);
    }

    public async Task<CustomRole> SaveRoleAsync(bool admin, int agencyId, AccessRoleSave r, int actorId)
    {
        var key = admin ? RoleAccess.AdminKey : RoleAccess.AgencyKey(agencyId);
        var b = Clone(await BookAsync(key));
        var name = (r.Name ?? "").Trim();
        if (name.Length < 2 || name.Length > 40) throw new AppException("Give the role a name (2–40 characters).");
        if (!RoleAccess.Bases(admin).Contains(r.Base)) throw new AppException("Choose the built-in role it is based on.");
        if (b.Roles.Any(x => x.Id != r.Id && string.Equals(x.Name, name, StringComparison.OrdinalIgnoreCase))) throw new AppException("A role with this name already exists.");
        var levels = new Dictionary<string, AccessLevel>();
        foreach (var a in RoleAccess.Areas(admin))
        {
            var l = r.Levels != null && r.Levels.TryGetValue(a.Key, out var v) && Enum.IsDefined(v) ? v : AccessLevel.Off;
            if (a.Locked && l == AccessLevel.Full) l = AccessLevel.View;
            levels[a.Key] = l;
        }
        var note = string.IsNullOrWhiteSpace(r.Note) ? null : r.Note.Trim()[..Math.Min(200, r.Note.Trim().Length)];
        CustomRole saved;
        var old = r.Id == null ? null : b.Roles.FirstOrDefault(x => x.Id == r.Id);
        if (r.Id != null && old == null) throw new AppException("Role not found.", 404);
        if (old == null) { if (b.Roles.Count >= 30) throw new AppException("Up to 30 roles."); saved = new CustomRole("c" + b.Next++, name, r.Base, levels, note); b.Roles.Add(saved); }
        else { saved = old with { Name = name, Base = r.Base, Levels = levels, Note = note }; b.Roles[b.Roles.IndexOf(old)] = saved; }
        if (old != null && old.Base != r.Base) await ApplyBaseAsync(admin, agencyId, b.Assign.Where(x => x.Value == saved.Id).Select(x => x.Key).ToList(), r.Base);
        await SaveAsync(key, b);
        var changes = RoleAccess.Areas(admin).Select(a => new AuditChange(a.Label, old == null ? null : old.Levels.GetValueOrDefault(a.Key).ToString(), levels[a.Key].ToString()))
            .Where(c => c.Old != c.New).ToList();
        await audit.LogAsync(AuditCategory.Security, "roles.saved", $"Role \"{name}\" {(old == null ? "created" : "changed")} (based on {RoleAccess.BaseName(r.Base)})", admin ? null : agencyId, AuditSeverity.Critical, changes,
            actorRole: admin ? "Admin" : "Agent", actorUserId: actorId);
        return saved;
    }

    public async Task DeleteRoleAsync(bool admin, int agencyId, string id, int actorId)
    {
        var key = admin ? RoleAccess.AdminKey : RoleAccess.AgencyKey(agencyId);
        var b = Clone(await BookAsync(key));
        var r = b.Roles.FirstOrDefault(x => x.Id == id) ?? throw new AppException("Role not found.", 404);
        b.Roles.Remove(r);
        foreach (var k in b.Assign.Where(x => x.Value == id).Select(x => x.Key).ToList()) b.Assign.Remove(k);
        await SaveAsync(key, b);
        await audit.LogAsync(AuditCategory.Security, "roles.deleted", $"Role \"{r.Name}\" deleted: its people are back on {RoleAccess.BaseName(r.Base)}", admin ? null : agencyId, AuditSeverity.Critical,
            actorRole: admin ? "Admin" : "Agent", actorUserId: actorId);
    }

    public async Task AssignAsync(bool admin, int agencyId, AccessAssign a, int actorId, int? actorStaffId)
    {
        var key = admin ? RoleAccess.AdminKey : RoleAccess.AgencyKey(agencyId);
        var b = Clone(await BookAsync(key));
        CustomRole? role = a.RoleId == null ? null : b.Roles.FirstOrDefault(x => x.Id == a.RoleId) ?? throw new AppException("Role not found.", 404);
        string who;
        if (admin)
        {
            if (a.PersonId == actorId) throw new AppException("You can't change your own role.");
            var u = await db.Users.FirstOrDefaultAsync(x => x.Id == a.PersonId && x.Role == UserRole.Admin) ?? throw new AppException("Admin not found.", 404);
            if (role != null && (u.AdminRole ?? AdminRole.SuperAdmin) == AdminRole.SuperAdmin)
            {
                var supers = await db.Users.CountAsync(x => x.Role == UserRole.Admin && x.Status == AccountStatus.Active && (x.AdminRole == null || x.AdminRole == AdminRole.SuperAdmin));
                if (supers <= 1) throw new AppException("Keep at least one active Super admin.");
            }
            who = u.FullName;
        }
        else
        {
            if (actorStaffId == a.PersonId) throw new AppException("You can't change your own role.");
            var s = await db.StaffMembers.FirstOrDefaultAsync(x => x.Id == a.PersonId && x.AgencyId == agencyId) ?? throw new AppException("Staff login not found.", 404);
            who = s.Name;
        }
        if (role == null) b.Assign.Remove(a.PersonId); else b.Assign[a.PersonId] = role.Id;
        if (role != null) await ApplyBaseAsync(admin, agencyId, [a.PersonId], role.Base);
        await SaveAsync(key, b);
        await audit.LogAsync(AuditCategory.Security, "roles.assigned", role == null ? $"{who}: custom role removed (back to the built-in role)" : $"{who} now has the role \"{role.Name}\"", admin ? null : agencyId, AuditSeverity.Critical,
            actorRole: admin ? "Admin" : "Agent", actorUserId: actorId);
    }

    /// <summary>The person's built-in role follows the custom role's base (that decides the special rights elsewhere). Staff sessions end on a role change.</summary>
    private async Task ApplyBaseAsync(bool admin, int agencyId, List<int> ids, string bas)
    {
        if (ids.Count == 0) return;
        if (admin)
        {
            var r = Enum.Parse<AdminRole>(bas);
            foreach (var u in await db.Users.Where(x => ids.Contains(x.Id) && x.Role == UserRole.Admin).ToListAsync()) u.AdminRole = r;
        }
        else
        {
            var r = Enum.Parse<StaffRole>(bas);
            foreach (var s in await db.StaffMembers.Where(x => ids.Contains(x.Id) && x.AgencyId == agencyId).ToListAsync()) { s.Role = r; cache.Remove($"staff:{s.Id}"); }
        }
        await db.SaveChangesAsync();
    }

    /// <summary>When Admin Team / Staff logins change someone's built-in role, their custom role goes (the new built-in role applies).</summary>
    public async Task ClearAsync(bool admin, int agencyId, int personId)
    {
        var key = admin ? RoleAccess.AdminKey : RoleAccess.AgencyKey(agencyId);
        var b = await BookAsync(key);
        if (!b.Assign.ContainsKey(personId)) return;
        b = Clone(b); b.Assign.Remove(personId);
        await SaveAsync(key, b);
    }

    public async Task<string?> CustomNameAsync(bool admin, int agencyId, int personId)
    {
        var b = await BookAsync(admin ? RoleAccess.AdminKey : RoleAccess.AgencyKey(agencyId));
        return b.Assign.TryGetValue(personId, out var rid) ? b.Roles.FirstOrDefault(r => r.Id == rid)?.Name : null;
    }

    private static RoleBook Clone(RoleBook b) => Json.Deserialize<RoleBook>(Json.Serialize(b)) ?? new RoleBook();

    public async Task<AccessMeDto> MeAsync(ClaimsPrincipal u)
    {
        var w = await RoleOfAsync(u);
        if (w is not { } x) return new AccessMeDto(false, null, [], [], RoleAccess.AlwaysRoutes);
        var areas = RoleAccess.Areas(x.Admin);
        return new AccessMeDto(true, x.Role.Name, areas.ToDictionary(a => a.Key, a => LevelFor(x.Role, a)),
            areas.Select(a => new AccessAreaDto(a.Key, a.Label, a.Group, a.Routes, a.Locked, a.Note)).ToList(), RoleAccess.AlwaysRoutes);
    }
}

/// <summary>Custom roles: refuses what the person's role doesn't allow; marks the request so StaffGate / the admin role check leave it to this.</summary>
public class RoleAccessGate(RequestDelegate next)
{
    public const string Handled = "m4t.roleAccess";
    public async Task InvokeAsync(HttpContext ctx, RoleAccessService access)
    {
        var (ok, why, handled) = await access.CheckAsync(ctx);
        if (!ok)
        {
            ctx.Response.StatusCode = 403;
            await ctx.Response.WriteAsJsonAsync(new { message = why });
            return;
        }
        if (handled) ctx.Items[Handled] = true;
        await next(ctx);
    }
}

[ApiController]
[Authorize]
public class RoleAccessController(RoleAccessService access, AppDbContext db) : ControllerBase
{
    [HttpGet("/api/access/me")]
    public Task<AccessMeDto> Me() => access.MeAsync(User);

    // MP4 admin team (Super admin edits; other admins look; the admin role check refuses their changes).
    private async Task<bool> IsSuperAsync() => User.IsInRole(nameof(UserRole.Admin)) && ((await db.Users.Where(u => u.Id == User.UserId()).Select(u => u.AdminRole).FirstOrDefaultAsync()) ?? AdminRole.SuperAdmin) == AdminRole.SuperAdmin
        && await access.RoleOfAsync(User) == null;

    [HttpGet("/api/admin/roles"), Authorize(Roles = nameof(UserRole.Admin))]
    public async Task<AccessBookDto> AdminBook() => await access.ViewAsync(true, 0, await IsSuperAsync());
    [HttpPut("/api/admin/roles"), Authorize(Roles = nameof(UserRole.Admin))]
    public async Task<CustomRole> AdminSave(AccessRoleSave r) { await SuperAsync(); return await access.SaveRoleAsync(true, 0, r, User.UserId()); }
    [HttpDelete("/api/admin/roles/{id}"), Authorize(Roles = nameof(UserRole.Admin))]
    public async Task<IActionResult> AdminDelete(string id) { await SuperAsync(); await access.DeleteRoleAsync(true, 0, id, User.UserId()); return Ok(new { message = "Role deleted" }); }
    [HttpPost("/api/admin/roles/assign"), Authorize(Roles = nameof(UserRole.Admin))]
    public async Task<IActionResult> AdminAssign(AccessAssign a) { await SuperAsync(); await access.AssignAsync(true, 0, a, User.UserId(), null); return Ok(new { message = a.RoleId == null ? "Back to the built-in role" : "Role given" }); }
    private async Task SuperAsync() { if (!await IsSuperAsync()) throw new AppException("Only a Super admin can change roles.", 403); }

    // Agency staff roles (the owner edits; Managers look; staff logins can't change roles: /api/access/agency is owner-only in StaffGate).
    private bool IsOwner => User.StaffId() == null;

    [HttpGet("/api/access/agency"), Authorize(Roles = nameof(UserRole.Agent))]
    public async Task<AccessBookDto> AgencyBook()
    {
        if (!IsOwner && User.StaffRoleOf() != StaffRole.Manager) throw new AppException("Only the agency owner or a Manager can see staff roles.", 403);
        return await access.ViewAsync(false, User.UserId(), IsOwner && !User.IsSwitched());
    }
    [HttpPut("/api/access/agency"), Authorize(Roles = nameof(UserRole.Agent))]
    public async Task<CustomRole> AgencySave(AccessRoleSave r) { Owner(); return await access.SaveRoleAsync(false, User.UserId(), r, User.UserId()); }
    [HttpDelete("/api/access/agency/{id}"), Authorize(Roles = nameof(UserRole.Agent))]
    public async Task<IActionResult> AgencyDelete(string id) { Owner(); await access.DeleteRoleAsync(false, User.UserId(), id, User.UserId()); return Ok(new { message = "Role deleted" }); }
    [HttpPost("/api/access/agency/assign"), Authorize(Roles = nameof(UserRole.Agent))]
    public async Task<IActionResult> AgencyAssign(AccessAssign a) { Owner(); await access.AssignAsync(false, User.UserId(), a, User.UserId(), User.StaffId()); return Ok(new { message = a.RoleId == null ? "Back to the built-in role" : "Role given" }); }
    private void Owner()
    {
        if (!IsOwner) throw new AppException("Only the agency owner can change staff roles.", 403);
        if (User.IsSwitched()) throw new AppException("A Super admin switched into the agency can't change its staff roles.", 403);
    }
}
