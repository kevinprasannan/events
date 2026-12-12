using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>On / off / not set up for one card on the Settings &amp; integrations page.</summary>
public record HubStatus(string State, string? Note = null);

/// <summary>
/// Settings &amp; integrations (owner's manager, 25 Nov 2026: "menu driven will be more complicated ... too many integrations: products, payment,
/// AI tokens, WhatsApp, email settings, billing ... can't go here and there, especially on admin"): one page that lists every setup screen in
/// groups, each with its state. Only reads the existing settings; every card opens the screen that already changes it.
/// A card whose state can't be read just shows no state.
/// </summary>
[ApiController]
[Authorize]
public class SettingsHubController(IServiceProvider sp, AppDbContext db) : ControllerBase
{
    private static async Task Try(Dictionary<string, HubStatus> d, string key, Func<Task<HubStatus>> f)
    {
        try { d[key] = await f(); } catch { /* no state for this card */ }
    }
    private static HubStatus OnOff(bool on, string? note = null) => new(on ? "on" : "off", note);
    private T S<T>() where T : notnull => sp.GetRequiredService<T>();

    // The page reads ~30 settings one after another; kept 60 s per person (30 Nov 2026: "why login slow").
    private Task<Dictionary<string, HubStatus>> Cached(string kind, Func<Task<Dictionary<string, HubStatus>>> make) =>
        Microsoft.Extensions.Caching.Memory.CacheExtensions.GetOrCreateAsync(S<Microsoft.Extensions.Caching.Memory.IMemoryCache>(), $"hub:{kind}:{User.UserId()}:{User.StaffId()}", e => { e.AbsoluteExpirationRelativeToNow = TimeSpan.FromSeconds(60); return make(); })!;

    [HttpGet("/api/admin/settings-hub"), Authorize(Roles = nameof(UserRole.Admin))]
    public Task<Dictionary<string, HubStatus>> Admin() => Cached("admin", AdminNow);
    private async Task<Dictionary<string, HubStatus>> AdminNow()
    {
        var d = new Dictionary<string, HubStatus>();
        await Try(d, "whatsapp", async () => { var v = await S<WhatsAppService>().AdminViewAsync(); return v.Enabled ? new("on", v.Provider) : new(v.KeySet ? "off" : "setup", v.KeySet ? null : "Key not entered"); });
        await Try(d, "email", async () => { var v = await S<MailService>().ViewAsync(); return v.Source == "Not set up" ? new("setup", "SMTP not set") : OnOff(v.Enabled, v.Host); });
        await Try(d, "mail-in", async () => OnOff((await S<EmailEnquiryService>().SettingsAsync()).Enabled));
        await Try(d, "ai", async () =>
        {
            var v = await S<AiService>().SettingsAsync();
            var on = v.Features.Count(f => f.Enabled);
            return on == 0 ? new("off") : new("on", $"{on} of {v.Features.Count} features");
        });
        await Try(d, "keys", () =>
        {
            var p = S<PaymentGateway>().Provider;
            return Task.FromResult(p is "Razorpay" or "Paytm" ? new HubStatus("on", p) : new HubStatus("setup", p == "Simulated" ? "Test gateway" : "No gateway"));
        });
        await Try(d, "waf", async () => { var v = await db.SiteSettings.AsNoTracking().Where(x => x.Key == Waf.Key).Select(x => x.Value).FirstOrDefaultAsync(); var s = (v != null ? Marketplace4Travel.Api.Contracts.Json.Deserialize<WafSettings>(v) : null) ?? new WafSettings(); var modes = new[] { s.Patterns, s.Probes, s.Bots, s.Rate }; return !s.Enabled ? new HubStatus("off") : new HubStatus("on", modes.Count(m => m == "Block") + " of 4 rules blocking, " + modes.Count(m => m == "Monitor") + " monitoring"); });
        await Try(d, "badges", async () => { var v = await S<CustomerBadgeService>().AdminAsync(); return OnOff(v.Settings.Enabled, v.Settings.Enabled ? $"{v.Counts["any"]} agencies with a badge, {v.Counts["vip"]} VIP" : null); });
        await Try(d, "trip-tracker", async () => { var v = await S<TripTrackerService>().AdminAsync(); return v.Settings.Enabled ? new HubStatus("on", $"{v.AgenciesOn} agencies on") : new HubStatus("off"); });
        await Try(d, "planner", async () => { var v = await S<PlannerService>().SettingsAsync(); return v.Enabled ? new("on", v.Pricing == "paid" ? "Paid mode" : "Free within limits") : new("off"); });
        await Try(d, "google", async () => { var v = await S<GoogleMapsService>().SettingsAsync(); return v.ServerKeySet || v.UsingTransfersKey ? new("on", $"{v.UsedToday} / {v.DailyLimit} calls today") : new("setup", "No key"); });
        await Try(d, "fees", async () => OnOff((await S<PlatformFees>().GetSettingsAsync()).Enabled));
        await Try(d, "trust", async () => OnOff((await S<TrustService>().GetSettingsAsync()).Enabled));
        await Try(d, "escalation", async () => OnOff((await S<EscalationService>().GetSettingsAsync()).Enabled));
        await Try(d, "l2b", async () => OnOff((await S<LookToBook>().GetSettingsAsync()).Enabled));
        await Try(d, "ocr", async () => OnOff((await S<OcrService>().GetSettingsAsync()).Enabled));
        await Try(d, "supplier-apis", async () => OnOff((await S<SupplierApiService>().SettingsAsync()).Enabled));
        await Try(d, "airport", async () => { var m = await S<AirportService>().Mp4Async(); return !m.Enabled ? new HubStatus("off") : m.Status == "Live" ? new HubStatus("on", m.Simulated ? "Simulated Airssist" : $"Margin {m.MarginPercent}%") : new HubStatus("setup", m.Status); });
        await Try(d, "airportzo", async () => { var m = await S<AirportzoService>().Mp4Async(); return !m.Enabled ? new HubStatus("off") : m.Status == "Live" ? new HubStatus("on", m.Simulated ? "Simulated Airportzo" : $"Margin {m.MarginPercent}%") : new HubStatus("setup", m.Status); });
        await Try(d, "sports365", async () => { var m = await S<Sports365Service>().Mp4Async(); return !m.Enabled ? new HubStatus("off") : m.Status == "Live" ? new HubStatus("on", m.Simulated ? "Simulated Sports Events 365" : $"Margin {m.MarginPercent}%") : new HubStatus("setup", m.Status); });
        await Try(d, "offers", async () => OnOff((await S<PromotionService>().SettingsAsync()).Enabled));
        await Try(d, "product-requests", async () => OnOff((await S<ProductRequestService>().SettingsAsync()).Enabled));
        await Try(d, "tours", async () => OnOff((await S<TourService>().SettingsAsync()).Enabled));
        await Try(d, "roe", async () => OnOff((await S<RoeService>().SettingsAsync()).Auto, "Daily market rates"));
        await Try(d, "security", async () => OnOff(await S<AdminTwoFactor>().IsOnAsync(), "Two-step login"));
        await Try(d, "uploads", async () => { var u = await S<UploadGuard>().SettingsAsync(); return OnOff(u.CheckPdf && u.CleanPhotos, u.CheckPdf && u.CleanPhotos ? $"{u.PerHour}/hour, {(u.StorageMb > 0 ? $"{u.StorageMb:N0} MB" : "no cap")}" : "PDF check or photo cleaning off"); });
        await Try(d, "manual-pay", async () => OnOff((await S<ManualPayService>().GetAsync()).TwoLevel, "Two-level check"));
        return d;
    }

    [HttpGet("/api/account/settings-hub")]
    public Task<Dictionary<string, HubStatus>> Agency() => Cached("agency", AgencyNow);
    private async Task<Dictionary<string, HubStatus>> AgencyNow()
    {
        var id = User.UserId();
        var d = new Dictionary<string, HubStatus>();
        await Try(d, "whatsapp", async () => { var v = await S<WhatsAppService>().AgencyViewAsync(id); return !v.Allowed ? new("na", v.WhyNot) : OnOff(v.On, v.On ? (v.Mode == "Own" ? "Own account" : "MP4's number") : null); });
        await Try(d, "email", async () => { var v = await S<MailService>().AgencyViewAsync(id); return !v.Allowed ? new("na", v.WhyNot) : v.Set ? OnOff(v.Enabled, v.FromAddress) : new("setup", "MP4 sends for you"); });
        await Try(d, "mail-in", async () => { var v = await S<EmailEnquiryService>().AgencyViewAsync(id); return !v.Allowed ? new("na", v.WhyNot) : OnOff(v.Enabled, v.Enabled ? v.Address : null); });
        await Try(d, "trip-tracker", async () => { var v = await S<TripTrackerService>().AgencyAsync(id); return !v.Available ? new HubStatus("na", v.WhyNot) : OnOff(v.On); });
        await Try(d, "staff-sla", async () => { var on = (await db.SiteSettings.AsNoTracking().Where(x => x.Key == StaffSlaService.Key(id)).Select(x => x.Value).FirstOrDefaultAsync())?.Contains("\"enabled\":true") == true; return new(on ? "on" : "off", on ? "Time limits on" : null); });
        await Try(d, "staff", async () => { var n = await db.Set<StaffMember>().CountAsync(s => s.AgencyId == id && s.Active); return new(n > 0 ? "on" : "off", n > 0 ? $"{n} active" : "None yet"); });
        return d;
    }
}
