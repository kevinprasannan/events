using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>
/// Time zones across India, UAE and USA (owner, 23 Nov 2026: "date & time how it's working because we're working multi-region"; chose a time
/// zone per agency, default by market, changeable in My Profile). Moments are stored in UTC and screens show the viewer's own clock; this helper
/// is for what the server writes for a person (alert / email / WhatsApp texts: "18:30 Dubai time") and for an agency's "today" (payment reminders,
/// due today / overdue). Travel dates stay plain dates; flight and pickup times stay local to the airport / place.
/// </summary>
public static class AgencyTime
{
    public record ZoneOption(string Id, string Label, string Short);
    public static readonly ZoneOption[] Zones =
    [
        new("Asia/Kolkata", "India (IST, UTC+5:30)", "IST"),
        new("Asia/Dubai", "UAE (Gulf time, UTC+4)", "Dubai time"),
        new("America/New_York", "USA Eastern (New York)", "ET"),
        new("America/Chicago", "USA Central (Chicago)", "CT"),
        new("America/Denver", "USA Mountain (Denver)", "MT"),
        new("America/Phoenix", "USA Arizona (Phoenix)", "MST"),
        new("America/Los_Angeles", "USA Pacific (Los Angeles)", "PT"),
        new("America/Anchorage", "USA Alaska", "AKT"),
        new("Pacific/Honolulu", "USA Hawaii", "HST"),
        new("Asia/Kathmandu", "Nepal", "NPT"),
        new("Asia/Colombo", "Sri Lanka", "SLT"),
        new("Asia/Singapore", "Singapore", "SGT"),
        new("Asia/Riyadh", "Saudi Arabia", "Saudi time"),
        new("Asia/Qatar", "Qatar", "Qatar time"),
        new("Asia/Muscat", "Oman", "Oman time"),
        new("Asia/Bahrain", "Bahrain", "Bahrain time"),
        new("Asia/Kuwait", "Kuwait", "Kuwait time"),
        new("Asia/Kuala_Lumpur", "Malaysia", "MYT"),
        new("Asia/Bangkok", "Thailand", "Thai time"),
        new("Australia/Sydney", "Australia (Sydney)", "Sydney time"),
        new("Europe/Paris", "Europe (Central)", "CET"),
        new("Europe/London", "United Kingdom", "UK time"),
        new("UTC", "UTC", "UTC"),
    ];

    public static string DefaultFor(string? market) => (market ?? "").ToUpperInvariant() switch { "AE" => "Asia/Dubai", "US" => "America/New_York", _ => "Asia/Kolkata" };
    public static string ZoneOf(User u) => u.TimeZone is { Length: > 0 } z && Zones.Any(x => x.Id == z) ? z : DefaultFor(u.MarketCode);

    private static readonly Dictionary<string, TimeZoneInfo> Cache = [];
    public static TimeZoneInfo Info(string id)
    {
        lock (Cache)
        {
            if (Cache.TryGetValue(id, out var tz)) return tz;
            try { tz = TimeZoneInfo.FindSystemTimeZoneById(id); }
            catch
            {
                // Older Windows without IANA ids: the fixed offsets of the main zones.
                tz = id switch
                {
                    "Asia/Kolkata" => TimeZoneInfo.CreateCustomTimeZone(id, TimeSpan.FromMinutes(330), id, id),
                    "Asia/Dubai" => TimeZoneInfo.CreateCustomTimeZone(id, TimeSpan.FromHours(4), id, id),
                    _ => TimeZoneInfo.Utc,
                };
            }
            return Cache[id] = tz;
        }
    }

    public static DateTime Local(DateTime utc, string zone) => TimeZoneInfo.ConvertTimeFromUtc(DateTime.SpecifyKind(utc, DateTimeKind.Utc), Info(zone));
    /// <summary>"24 Nov, 18:30 Dubai time" (the reader's own clock, with its name).</summary>
    public static string Format(DateTime utc, string zone, string format = "dd MMM yyyy, HH:mm") =>
        $"{Local(utc, zone).ToString(format, System.Globalization.CultureInfo.InvariantCulture)} {Zones.FirstOrDefault(z => z.Id == zone)?.Short ?? zone}";
    /// <summary>The agency's calendar day now (or at <paramref name="utcNow"/>).</summary>
    public static DateTime Today(string zone, DateTime? utcNow = null) => Local(utcNow ?? DateTime.UtcNow, zone).Date;

    /// <summary>Past dates are refused only once the date has passed everywhere (UTC-12), so an agency in the USA can still pick today in its evening.</summary>
    public static DateTime EarliestToday => DateTime.UtcNow.AddHours(-12).Date;

    public static async Task<string> ZoneAsync(AppDbContext db, int userId) =>
        await db.Users.AsNoTracking().Where(u => u.Id == userId).Select(u => new { u.TimeZone, u.MarketCode }).FirstOrDefaultAsync() is { } x
            ? (x.TimeZone is { Length: > 0 } z && Zones.Any(o => o.Id == z) ? z : DefaultFor(x.MarketCode)) : "Asia/Kolkata";
    public static async Task<string> FormatForAsync(AppDbContext db, int userId, DateTime utc, string format = "dd MMM yyyy, HH:mm") => Format(utc, await ZoneAsync(db, userId), format);

    public static bool Valid(string? zone) => zone is { Length: > 0 } && Zones.Any(z => z.Id == zone);
    public static string Short(string zone) => Zones.FirstOrDefault(z => z.Id == zone)?.Short ?? zone;

    /// <summary>The clock a person works on (CRM follow-ups, to-do): a staff login's own zone, else the agency's.</summary>
    public static async Task<string> WorkZoneAsync(AppDbContext db, int agencyId, int? staffId)
    {
        if (staffId != null && await db.StaffMembers.AsNoTracking().Where(s => s.Id == staffId && s.AgencyId == agencyId).Select(s => s.TimeZone).FirstOrDefaultAsync() is { } z && Valid(z)) return z;
        return await ZoneAsync(db, agencyId);
    }

    /// <summary>The UTC moment the person's day ends (for "due today").</summary>
    public static DateTime EndOfTodayUtc(string zone, DateTime? utcNow = null) =>
        TimeZoneInfo.ConvertTimeToUtc(DateTime.SpecifyKind(Today(zone, utcNow).AddDays(1), DateTimeKind.Unspecified), Info(zone));

    private static readonly (string Code, string Zone)[] Dial =
    [
        ("971", "Asia/Dubai"), ("966", "Asia/Riyadh"), ("974", "Asia/Qatar"), ("968", "Asia/Muscat"), ("973", "Asia/Bahrain"), ("965", "Asia/Kuwait"),
        ("977", "Asia/Kathmandu"), ("94", "Asia/Colombo"), ("65", "Asia/Singapore"), ("60", "Asia/Kuala_Lumpur"), ("66", "Asia/Bangkok"), ("61", "Australia/Sydney"),
        ("44", "Europe/London"), ("33", "Europe/Paris"), ("49", "Europe/Paris"), ("39", "Europe/Paris"), ("34", "Europe/Paris"), ("31", "Europe/Paris"), ("41", "Europe/Paris"),
        ("91", "Asia/Kolkata"), ("1", "America/New_York"),
    ];
    /// <summary>US / Canada area codes outside Eastern time (+1 212 → New York, 312 → Chicago, 415 → California, 808 → Hawaii); other +1 numbers = Eastern.</summary>
    private static readonly Dictionary<string, string> UsArea = new[]
    {
        ("America/Chicago", "205 251 256 334 659 938 479 501 870 217 224 309 312 331 447 464 618 630 708 773 779 815 847 872 219 319 515 563 641 712 316 620 785 913 270 364 225 318 337 504 985 218 320 507 612 651 763 952 228 601 662 769 314 417 557 573 636 660 816 308 402 531 405 539 572 580 918 210 214 254 281 325 346 361 409 430 432 469 512 682 713 726 737 806 817 830 832 903 936 940 945 956 972 979 262 274 414 534 608 715 920 615 629 731 901 931 701 605 204 306 431 639"),
        ("America/Denver", "303 719 720 970 983 208 986 406 505 575 385 435 801 307 915 403 587 780 825 368"),
        ("America/Phoenix", "480 520 602 623 928"),
        ("America/Los_Angeles", "209 213 279 310 323 341 350 369 408 415 424 442 510 530 559 562 619 626 628 650 657 661 669 707 714 747 760 805 818 820 831 840 858 909 916 925 949 951 206 253 360 425 509 564 458 503 541 971 702 725 775 236 250 604 672 778"),
        ("America/Anchorage", "907"),
        ("Pacific/Honolulu", "808")
    }.SelectMany(g => g.Item2.Split(' ').Select(c => (c, g.Item1))).ToDictionary(x => x.c, x => x.Item2);
    /// <summary>A customer's likely zone from the phone's country code (+971 → Dubai); a number without one is taken as the agency's country.</summary>
    public static string? FromPhone(string? phone)
    {
        var raw = (phone ?? "").Trim();
        var digits = new string(raw.Where(char.IsDigit).ToArray());
        if (raw.StartsWith("00")) digits = digits[2..];
        else if (!raw.StartsWith('+')) return null;
        foreach (var (code, zone) in Dial.OrderByDescending(d => d.Code.Length))
            if (digits.StartsWith(code)) return code == "1" && digits.Length >= 4 && UsArea.TryGetValue(digits[1..4], out var us) ? us : zone;
        return null;
    }
}

public record TimeZoneDto(string TimeZone, bool IsDefault, List<AgencyTime.ZoneOption> Options, string? WorkZone = null, string? WorkShort = null, bool Staff = false, string? StaffZone = null);
public record TimeZoneUpdate(string? TimeZone);

[ApiController]
[Authorize]
[Route("api/account/timezone")]
public class TimeZoneController(AppDbContext db) : ControllerBase
{
    [HttpGet]
    public async Task<TimeZoneDto> Get()
    {
        var u = await db.Users.AsNoTracking().FirstAsync(x => x.Id == User.UserId());
        var staffId = User.StaffId();
        var staffZone = staffId == null ? null : await db.StaffMembers.AsNoTracking().Where(s => s.Id == staffId).Select(s => s.TimeZone).FirstOrDefaultAsync();
        var work = await AgencyTime.WorkZoneAsync(db, u.Id, staffId);
        return new TimeZoneDto(AgencyTime.ZoneOf(u), string.IsNullOrEmpty(u.TimeZone), [.. AgencyTime.Zones], work, AgencyTime.Short(work), staffId != null, staffZone);
    }

    /// <summary>Empty = back to the market's default.</summary>
    [HttpPut]
    public async Task<TimeZoneDto> Put(TimeZoneUpdate r)
    {
        var z = (r.TimeZone ?? "").Trim();
        if (z.Length > 0 && !AgencyTime.Zones.Any(x => x.Id == z)) throw new AppException("Choose a time zone from the list.");
        // A staff login sets its own zone (e.g. an India staff member of a Dubai agency); the owner sets the agency's.
        if (User.StaffId() is { } sid)
        {
            var s = await db.StaffMembers.FirstAsync(x => x.Id == sid && x.AgencyId == User.UserId());
            s.TimeZone = z.Length == 0 ? null : z;
            await db.SaveChangesAsync();
            return await Get();
        }
        var u = await db.Users.FirstAsync(x => x.Id == User.UserId());
        u.TimeZone = z.Length == 0 ? null : z;
        await db.SaveChangesAsync();
        return await Get();
    }
}
