using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>
/// Trip & payment tracker (owner, 29 Nov 2026: "track payments tool we are building separately: holiday after booking collection, before
/// the travel data, voucher information, live tracking, guidance and support for the whole trip; now just put it as one of the tools with a
/// description and an enable option"). A placeholder for the separate app: admin switches it on, picks the plans and (later) its address;
/// each agency switches it on for itself. No tracking is done here yet.
/// SiteSettings: triptrack.settings (admin), triptrack.on.{agencyId} = "true" / "false".
/// </summary>
/// <param name="Products">Product categories it works for (default: the products that are on, i.e. Events; owner, 29 Nov 2026: "trip tracker product, payment setting need").</param>
/// <param name="Pricing">free | per_booking | per_traveller | per_month — from Wallet &amp; Services once the tracker app is connected (nothing is charged before).</param>
/// <param name="FreePerPlan">Free bookings (or free months for per_month) per plan each month.</param>
public record TripTrackSettings(bool Enabled = false, List<string>? Plans = null, string? AppUrl = null, string? Note = null,
    List<string>? Products = null, string Pricing = "free", decimal Price = 0, Dictionary<string, int>? FreePerPlan = null);
public record TripTrackAgencyView(bool Available, string? WhyNot, bool On, string? AppUrl, string? Note, bool Ready, List<string>? Products = null, string? PriceText = null, int FreeThisMonth = 0);
public record TripTrackAdminView(TripTrackSettings Settings, int AgenciesOn, List<string> AllPlans, List<string> AllProducts);
public record TripTrackToggle(bool On);

public class TripTrackerService(AppDbContext db)
{
    public const string Key = "triptrack.settings";
    public static string AgencyKey(int id) => $"triptrack.on.{id}";
    public static readonly string[] Features =
        ["Payment collection after booking (instalments, reminders, paid / due)", "Guest details before the trip (passports, rooming, preferences)",
         "Vouchers and trip documents in one place", "Live trip tracking and day-by-day guidance", "Support for the guest during the whole trip"];

    public async Task<TripTrackSettings> SettingsAsync()
    {
        var v = await db.SiteSettings.AsNoTracking().Where(x => x.Key == Key).Select(x => x.Value).FirstOrDefaultAsync();
        var s = (v != null ? Json.Deserialize<TripTrackSettings>(v) : null) ?? new TripTrackSettings();
        return s with { Plans = s.Plans ?? [.. Enum.GetNames<PlanTier>()], Products = s.Products ?? [.. Domain.Products.On.Select(c => c.ToString())], FreePerPlan = s.FreePerPlan ?? [] };
    }

    public static string PriceText(TripTrackSettings s, int free)
    {
        if (s.Pricing == "free" || s.Price <= 0) return "Free";
        var unit = s.Pricing switch { "per_traveller" => "per guest", "per_month" => "a month", _ => "per booking" };
        var f = free > 0 ? (s.Pricing == "per_month" ? "Included in your plan, then " : $"{free} free bookings a month, then ") : "";
        return free > 0 && s.Pricing == "per_month" ? "Included in your plan" : $"{f}₹{s.Price:0.##} {unit}";
    }

    private async Task PutAsync(string key, string value)
    {
        var row = await db.SiteSettings.FirstOrDefaultAsync(x => x.Key == key);
        if (row == null) db.SiteSettings.Add(row = new SiteSetting { Key = key });
        row.Value = value;
        await db.SaveChangesAsync();
    }

    public async Task<TripTrackAdminView> AdminAsync()
    {
        var on = await db.SiteSettings.AsNoTracking().CountAsync(x => x.Key.StartsWith("triptrack.on.") && x.Value == "true");
        return new TripTrackAdminView(await SettingsAsync(), on, [.. Enum.GetNames<PlanTier>()], [.. Domain.Products.On.Select(c => c.ToString())]);
    }

    public async Task<TripTrackAdminView> SaveAsync(TripTrackSettings s)
    {
        var url = string.IsNullOrWhiteSpace(s.AppUrl) ? null : s.AppUrl.Trim();
        if (url != null && !(Uri.TryCreate(url, UriKind.Absolute, out var u) && (u.Scheme == "https" || u.Scheme == "http")))
            throw new AppException("The app address must start with https://");
        var plans = (s.Plans ?? []).Where(p => Enum.TryParse<PlanTier>(p, out _)).Distinct().ToList();
        var note = string.IsNullOrWhiteSpace(s.Note) ? null : s.Note.Trim()[..Math.Min(500, s.Note.Trim().Length)];
        // Not sent (older callers) = keep the current products; an empty list is refused while the tracker is on.
        var products = (s.Products ?? (await SettingsAsync()).Products ?? []).Where(p => Enum.TryParse<InventoryCategory>(p, out var c) && Domain.Products.IsOn(c)).Distinct().ToList();
        if (s.Enabled && products.Count == 0) throw new AppException("Pick at least one product the tracker works for.");
        var pricing = s.Pricing is "per_booking" or "per_traveller" or "per_month" ? s.Pricing : "free";
        if (pricing != "free" && s.Price <= 0) throw new AppException("Enter the price, or choose Free.");
        var free = (s.FreePerPlan ?? []).Where(kv => Enum.TryParse<PlanTier>(kv.Key, out _)).ToDictionary(kv => kv.Key, kv => Math.Clamp(kv.Value, 0, 100000));
        await PutAsync(Key, Json.Serialize(new TripTrackSettings(s.Enabled, plans, url, note, products, pricing, pricing == "free" ? 0 : Math.Round(s.Price, 2), free)));
        return await AdminAsync();
    }

    public async Task<TripTrackAgencyView> AgencyAsync(int id)
    {
        var s = await SettingsAsync();
        var plan = await db.Users.AsNoTracking().Where(u => u.Id == id).Select(u => u.Plan).FirstOrDefaultAsync();
        string? why = !s.Enabled ? $"{Brand.Name} hasn't switched the trip & payment tracker on yet." : !s.Plans!.Contains(plan.ToString()) ? "Not included in your plan." : null;
        var on = await db.SiteSettings.AsNoTracking().AnyAsync(x => x.Key == AgencyKey(id) && x.Value == "true");
        var freeN = s.FreePerPlan!.GetValueOrDefault(plan.ToString());
        return new TripTrackAgencyView(why == null, why, on && why == null, why == null ? s.AppUrl : null, s.Note, s.AppUrl != null, s.Products, PriceText(s, freeN), freeN);
    }

    public async Task<TripTrackAgencyView> ToggleAsync(int id, bool on)
    {
        var v = await AgencyAsync(id);
        if (on && !v.Available) throw new AppException(v.WhyNot ?? "Not available.");
        await PutAsync(AgencyKey(id), on ? "true" : "false");
        return await AgencyAsync(id);
    }
}

[ApiController]
[Route("api")]
public class TripTrackerController(TripTrackerService svc, AppDbContext db) : ControllerBase
{
    [Authorize(Roles = nameof(UserRole.Agent)), HttpGet("trip-tracker")]
    public Task<TripTrackAgencyView> Mine() => svc.AgencyAsync(User.UserId());

    [Authorize(Roles = nameof(UserRole.Agent)), HttpPut("trip-tracker")]
    public async Task<IActionResult> Toggle(TripTrackToggle req)
    {
        var v = await svc.ToggleAsync(User.UserId(), req.On);
        return Ok(new { message = req.On ? "Trip & payment tracker switched on" : "Trip & payment tracker switched off", view = v });
    }

    [Authorize(Roles = nameof(UserRole.Admin)), HttpGet("admin/trip-tracker")]
    public Task<TripTrackAdminView> Admin() => svc.AdminAsync();

    [Authorize(Roles = nameof(UserRole.Admin)), HttpPut("admin/trip-tracker")]
    public async Task<IActionResult> Save(TripTrackSettings s)
    {
        if (await db.Users.Where(u => u.Id == User.UserId()).Select(u => u.AdminRole).FirstOrDefaultAsync() is not (null or AdminRole.SuperAdmin)) return StatusCode(403, new { message = "Only a Super admin can change this." });
        return Ok(await svc.SaveAsync(s));
    }
}
