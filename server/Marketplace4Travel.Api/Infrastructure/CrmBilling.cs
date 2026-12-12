using System.Globalization;
using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

// CRM usage pricing (owner, 28 Nov 2026: "CRM usage based amount + usage cost"; chose leads, emails, staff seats and automation as what is
// charged; a free amount per plan each month, then the Wallet & Services wallet; nothing is blocked when the wallet is empty (the amount shows
// as due and the agency is reminded); off until admin sets the real prices).
// Nothing new is stored about the usage itself: it is counted from the CRM's own records for the calendar month (UTC). What has been charged is
// kept per agency per month (SiteSettings crmbill.{agencyId}.{yyyyMM}: units charged per kind), so each unit is charged once.
//   leads      = new leads the agency adds, website / brochure enquiries and email enquiries (not spam, not the automatic leads of marketplace bookings)
//   emails     = emails received into a lead + replies sent from the CRM
//   seats      = staff logins that worked in the CRM that month (the owner is free)
//   automation = "Filled from your customer data" (AI reading is charged by AI credits and WhatsApp by its add-on, so neither is counted twice)

public record CrmPrice(decimal Price, Dictionary<string, int> Free);
public record CrmBillSettings
{
    public bool Enabled { get; init; }
    /// <summary>Placeholder prices (INR) and free units per plan per month until the owner sets the real ones.</summary>
    public CrmPrice Leads { get; init; } = new(2, new() { ["Basic"] = 20, ["BasicPlus"] = 50, ["Premium"] = 100, ["PremiumPlus"] = 200, ["PremiumPlusApi"] = 500 });
    public CrmPrice Emails { get; init; } = new(1, new() { ["Basic"] = 50, ["BasicPlus"] = 100, ["Premium"] = 200, ["PremiumPlus"] = 500, ["PremiumPlusApi"] = 1000 });
    public CrmPrice Seats { get; init; } = new(99, new() { ["Basic"] = 0, ["BasicPlus"] = 1, ["Premium"] = 2, ["PremiumPlus"] = 3, ["PremiumPlusApi"] = 5 });
    public CrmPrice Automation { get; init; } = new(0.5m, new() { ["Basic"] = 20, ["BasicPlus"] = 50, ["Premium"] = 100, ["PremiumPlus"] = 200, ["PremiumPlusApi"] = 500 });
    /// <summary>Remind an agency about an unpaid amount at most once a day.</summary>
    public bool Remind { get; init; } = true;
}
public record CrmCostLine(string Key, string Label, string Unit, int Used, int Free, int Billable, int Charged, int Due, decimal Price, decimal ChargedAmount, decimal DueAmount);
public record CrmCostDto(bool Enabled, string Month, string Plan, List<CrmCostLine> Lines, decimal Charged, decimal Due, decimal Wallet, string Currency = "INR");
public record CrmBillingRow(int AgencyId, string Agency, string Plan, int Leads, int Emails, int Seats, int Automation, decimal Charged, decimal Due);

public class CrmBillingService(AppDbContext db, NotificationService notify)
{
    public const string Key = "crmbill.settings";
    private static string StateKey(int agencyId, DateTime month) => $"crmbill.{agencyId}.{month:yyyyMM}";
    public static DateTime MonthOf(DateTime at) => new(at.Year, at.Month, 1, 0, 0, 0, DateTimeKind.Utc);
    private static readonly string[] Kinds = ["leads", "emails", "seats", "automation"];
    private static readonly string[] AuditCrm = ["CrmLead", "CrmActivity", "CrmEmail"];

    public async Task<CrmBillSettings> SettingsAsync()
    {
        var raw = await db.SiteSettings.AsNoTracking().Where(x => x.Key == Key).Select(x => x.Value).FirstOrDefaultAsync();
        try { return raw == null ? new() : Json.Deserialize<CrmBillSettings>(raw) ?? new(); } catch { return new(); }
    }

    public async Task<CrmBillSettings> SaveAsync(CrmBillSettings s)
    {
        foreach (var p in new[] { s.Leads, s.Emails, s.Seats, s.Automation })
        {
            if (p.Price < 0 || p.Price > 10000) throw new AppException("Prices must be between 0 and 10,000.");
            if (p.Free.Any(kv => kv.Value < 0)) throw new AppException("Free amounts can't be below 0.");
        }
        await PutAsync(Key, Json.Serialize(s));
        return s;
    }

    private async Task PutAsync(string key, string value)
    {
        var row = await db.SiteSettings.FirstOrDefaultAsync(x => x.Key == key);
        if (row == null) db.SiteSettings.Add(row = new SiteSetting { Key = key });
        row.Value = value;
        await db.SaveChangesAsync();
    }

    private static CrmPrice PriceOf(CrmBillSettings s, string kind) => kind switch { "leads" => s.Leads, "emails" => s.Emails, "seats" => s.Seats, _ => s.Automation };

    /// <summary>Units used this month per kind, for one agency or (agencyId null) for every agency with CRM work.</summary>
    public async Task<Dictionary<int, Dictionary<string, int>>> UsedAsync(DateTime month, int? agencyId = null)
    {
        var end = month.AddMonths(1);
        var leads = await db.CrmLeads.AsNoTracking()
            .Where(l => (agencyId == null || l.OwnerId == agencyId) && l.CreatedAt >= month && l.CreatedAt < end && l.SpamAt == null
                && (l.Kind == CrmKind.Manual || l.Kind == CrmKind.Website || l.Kind == CrmKind.Email))
            .GroupBy(l => l.OwnerId).Select(g => new { Id = g.Key, N = g.Count() }).ToListAsync();
        var emails = await db.CrmEmails.AsNoTracking()
            .Where(e => (agencyId == null || e.OwnerId == agencyId) && e.At >= month && e.At < end && e.LeadId != null
                && (e.Direction == "Out" || db.CrmLeads.Any(l => l.Id == e.LeadId && l.SpamAt == null)))
            .GroupBy(e => e.OwnerId).Select(g => new { Id = g.Key, N = g.Count() }).ToListAsync();
        var seats = await db.AuditLogs.AsNoTracking()
            .Where(a => a.ActorStaffId != null && a.ActorUserId != null && (agencyId == null || a.ActorUserId == agencyId) && a.At >= month && a.At < end
                && a.EntityType != null && AuditCrm.Contains(a.EntityType))
            .Select(a => new { Id = a.ActorUserId!.Value, S = a.ActorStaffId!.Value }).Distinct()
            .GroupBy(x => x.Id).Select(g => new { Id = g.Key, N = g.Count() }).ToListAsync();
        var auto = await db.CrmActivities.AsNoTracking()
            .Where(a => a.At >= month && a.At < end && a.Type == "System" && a.Text.StartsWith("Filled from your customer data"))
            .Join(db.CrmLeads.Where(l => agencyId == null || l.OwnerId == agencyId), a => a.LeadId, l => l.Id, (a, l) => l.OwnerId)
            .GroupBy(x => x).Select(g => new { Id = g.Key, N = g.Count() }).ToListAsync();
        var all = new Dictionary<int, Dictionary<string, int>>();
        void Add(int id, string k, int n) { if (!all.TryGetValue(id, out var d)) all[id] = d = Kinds.ToDictionary(x => x, _ => 0); d[k] = n; }
        foreach (var x in leads) Add(x.Id, "leads", x.N);
        foreach (var x in emails) Add(x.Id, "emails", x.N);
        foreach (var x in seats) Add(x.Id, "seats", x.N);
        foreach (var x in auto) Add(x.Id, "automation", x.N);
        if (agencyId != null && !all.ContainsKey(agencyId.Value)) all[agencyId.Value] = Kinds.ToDictionary(x => x, _ => 0);
        return all;
    }

    private async Task<Dictionary<string, int>> ChargedAsync(int agencyId, DateTime month)
    {
        var raw = await db.SiteSettings.AsNoTracking().Where(x => x.Key == StateKey(agencyId, month)).Select(x => x.Value).FirstOrDefaultAsync();
        Dictionary<string, int>? d = null;
        try { if (raw != null) d = Json.Deserialize<Dictionary<string, int>>(raw); } catch { }
        d ??= [];
        foreach (var k in Kinds) d.TryAdd(k, 0);
        return d;
    }

    private static CrmCostDto Build(CrmBillSettings s, DateTime month, string plan, Dictionary<string, int> used, Dictionary<string, int> charged, decimal wallet)
    {
        var lines = new List<CrmCostLine>();
        foreach (var (k, label, unit) in new[] { ("leads", "Leads", "lead"), ("emails", "Emails", "email"), ("seats", "Staff seats", "seat this month"), ("automation", "Automation", "auto-fill") })
        {
            var p = PriceOf(s, k); var free = p.Free.GetValueOrDefault(plan);
            var u = used.GetValueOrDefault(k); var billable = Math.Max(0, u - free); var ch = Math.Min(charged.GetValueOrDefault(k), billable); var due = billable - ch;
            lines.Add(new(k, label, unit, u, free, billable, ch, due, p.Price, ch * p.Price, due * p.Price));
        }
        return new(s.Enabled, month.ToString("yyyy-MM"), plan, lines, lines.Sum(l => l.ChargedAmount), lines.Sum(l => l.DueAmount), wallet);
    }

    /// <summary>An agency's usage and cost this month (what the CRM and Wallet & Services screens show).</summary>
    public async Task<CrmCostDto> UsageAsync(int agencyId, DateTime? at = null)
    {
        var s = await SettingsAsync(); var month = MonthOf(at ?? DateTime.UtcNow);
        var plan = (await db.Users.AsNoTracking().Where(u => u.Id == agencyId).Select(u => (PlanTier?)u.Plan).FirstOrDefaultAsync())?.ToString() ?? "Basic";
        var used = (await UsedAsync(month, agencyId))[agencyId];
        var wallet = await db.SellerAccounts.AsNoTracking().Where(a => a.UserId == agencyId).Select(a => (decimal?)a.WalletBalance).FirstOrDefaultAsync() ?? 0;
        return Build(s, month, plan, used, await ChargedAsync(agencyId, month), wallet);
    }

    /// <summary>
    /// Charge what is over the free amount and not charged yet, from the wallet, a whole unit at a time while the wallet covers it; the rest stays
    /// due (nothing is blocked) and the agency is reminded once a day. Runs hourly (and on admin's "Charge now").
    /// </summary>
    public async Task<(int Agencies, decimal Charged, decimal Due)> RunAsync(DateTime? at = null)
    {
        var s = await SettingsAsync();
        if (!s.Enabled) return (0, 0, 0);
        var now = at ?? DateTime.UtcNow; var month = MonthOf(now);
        var used = await UsedAsync(month);
        var ids = used.Keys.ToList();
        var plans = await db.Users.AsNoTracking().Where(u => ids.Contains(u.Id) && u.Role == UserRole.Agent).ToDictionaryAsync(u => u.Id, u => u.Plan.ToString());
        decimal totalCharged = 0, totalDue = 0; var n = 0;
        foreach (var id in ids.Where(plans.ContainsKey))
        {
            var charged = await ChargedAsync(id, month);
            var acc = await db.SellerAccounts.FirstOrDefaultAsync(a => a.UserId == id);
            var before = Build(s, month, plans[id], used[id], charged, acc?.WalletBalance ?? 0);
            if (before.Lines.All(l => l.Due == 0)) continue;
            n++;
            var changed = false;
            foreach (var l in before.Lines.Where(l => l.Due > 0))
            {
                var units = l.Price <= 0 ? l.Due : acc == null ? 0 : (int)Math.Min(l.Due, Math.Floor(acc.WalletBalance / l.Price));
                if (units <= 0) continue;
                var amount = units * l.Price;
                if (amount > 0)
                {
                    acc!.WalletBalance -= amount;
                    db.ServiceUsages.Add(new ServiceUsage { UserId = id, Kind = UsageKind.Crm, Amount = amount, Method = BillingMethod.Prepaid,
                        Description = $"CRM {l.Label.ToLowerInvariant()}: {units} × ₹{l.Price.ToString("0.##", CultureInfo.InvariantCulture)} over the free {l.Free} ({month:MMM yyyy})" });
                    totalCharged += amount;
                }
                charged[l.Key] = charged.GetValueOrDefault(l.Key) + units; changed = true;
            }
            if (changed) { await db.SaveChangesAsync(); await PutAsync(StateKey(id, month), Json.Serialize(charged)); }
            var after = Build(s, month, plans[id], used[id], charged, acc?.WalletBalance ?? 0);
            totalDue += after.Due;
            if (after.Due > 0 && s.Remind)
            {
                var key = $"crmbill.remind.{id}"; var today = now.ToString("yyyy-MM-dd");
                if (await db.SiteSettings.AsNoTracking().Where(x => x.Key == key).Select(x => x.Value).FirstOrDefaultAsync() != today)
                {
                    await PutAsync(key, today);
                    await notify.NotifyAsync(id, "crm.usage_due", "CRM usage: please top up your wallet",
                        $"Your CRM use this month is over the free amount: ₹{after.Due.ToString("#,##0.##", CultureInfo.GetCultureInfo("en-IN"))} is due. Nothing is stopped; add money to Wallet & Services and it is charged automatically.",
                        "/app/price-service");
                }
            }
        }
        return (n, totalCharged, totalDue);
    }

    /// <summary>Every agency with CRM use this month: usage, charged and due (admin).</summary>
    public async Task<List<CrmBillingRow>> AgenciesAsync(DateTime? at = null)
    {
        var s = await SettingsAsync(); var month = MonthOf(at ?? DateTime.UtcNow);
        var used = await UsedAsync(month);
        var ids = used.Keys.ToList();
        var users = await db.Users.AsNoTracking().Where(u => ids.Contains(u.Id) && u.Role == UserRole.Agent).Select(u => new { u.Id, u.AgencyName, u.Plan }).ToListAsync();
        var rows = new List<CrmBillingRow>();
        foreach (var u in users)
        {
            var d = Build(s, month, u.Plan.ToString(), used[u.Id], await ChargedAsync(u.Id, month), 0);
            var g = used[u.Id];
            rows.Add(new(u.Id, u.AgencyName, u.Plan.ToString(), g["leads"], g["emails"], g["seats"], g["automation"], d.Charged, d.Due));
        }
        return rows.OrderByDescending(r => r.Due + r.Charged).ThenByDescending(r => r.Leads + r.Emails).Take(200).ToList();
    }
}

/// <summary>Hourly: charges CRM usage over the free amounts from the wallets (once-only job in cluster mode).</summary>
public class CrmBillingJob(IServiceScopeFactory scopes, ILogger<CrmBillingJob> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        try { await Task.Delay(TimeSpan.FromMinutes(4), ct); } catch { return; }
        while (!ct.IsCancellationRequested)
        {
            try
            {
                using var scope = scopes.CreateScope();
                var r = await scope.ServiceProvider.GetRequiredService<CrmBillingService>().RunAsync();
                if (r.Agencies > 0) log.LogInformation("CRM usage: {N} agencies, charged {C}, due {D}", r.Agencies, r.Charged, r.Due);
            }
            catch (Exception ex) { log.LogWarning(ex, "CRM usage billing failed"); }
            try { await Task.Delay(TimeSpan.FromHours(1), ct); } catch { return; }
        }
    }
}

[ApiController]
[Authorize]
public class CrmBillingController(CrmBillingService svc) : ControllerBase
{
    /// <summary>The agency's own CRM usage and cost this month (staff logins see the agency's).</summary>
    [HttpGet("api/crm/usage"), Authorize(Roles = nameof(UserRole.Agent))]
    public Task<CrmCostDto> Mine() => svc.UsageAsync(User.UserId());

    [HttpGet("api/admin/crm-billing"), Authorize(Roles = nameof(UserRole.Admin))]
    public async Task<object> Admin([FromQuery] DateTime? at) => new { settings = await svc.SettingsAsync(), agencies = await svc.AgenciesAsync(at) };

    [HttpGet("api/admin/crm-billing/{agencyId:int}"), Authorize(Roles = nameof(UserRole.Admin))]
    public Task<CrmCostDto> One(int agencyId, [FromQuery] DateTime? at) => svc.UsageAsync(agencyId, at);

    /// <summary>Saving: the admin role gate lets only a Super admin change settings like these.</summary>
    [HttpPut("api/admin/crm-billing"), Authorize(Roles = nameof(UserRole.Admin))]
    public Task<CrmBillSettings> Save(CrmBillSettings s) => svc.SaveAsync(s);

    /// <summary>Charge now (also as of a time, for tests).</summary>
    [HttpPost("api/admin/crm-billing/run"), Authorize(Roles = nameof(UserRole.Admin))]
    public async Task<object> Run([FromQuery] DateTime? at)
    {
        var r = await svc.RunAsync(at);
        return new { agencies = r.Agencies, charged = r.Charged, due = r.Due, message = r.Agencies == 0 ? "Nothing to charge." : $"Charged ₹{r.Charged:0.##}; ₹{r.Due:0.##} still due." };
    }
}
