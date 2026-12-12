using System.Text.RegularExpressions;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>
/// Customer mobile numbers (owner, 24 Nov 2026: "need phone no for CRM and booking, auto fetch"): compulsory on CRM leads and on agents'
/// bookings, always with the country code. A local number is completed with the agency's market code (India 98450 11000 → +91 98450 11000,
/// UAE 050 123 4567 → +971 50 123 4567, US 212 555 0101 → +1 212 555 0101). `Bookings:RequirePhone=false` (tests/run-suites.sh) keeps
/// older suites booking without a phone.
/// </summary>
public static class Phones
{
    public static bool RequiredOnBookings { get; set; } = true;

    private static readonly string[] Codes = ["971", "966", "974", "968", "973", "965", "977", "94", "65", "60", "66", "61", "44", "33", "49", "39", "34", "31", "41", "91", "1"];
    public const string Hint = "Enter the customer's mobile number with the country code, e.g. +91 98450 11000.";

    /// <summary>"+91 98450 11000" from any way of typing it; null when it can't be a phone number.</summary>
    public static string? Normalise(string? phone, string? market)
    {
        var raw = (phone ?? "").Trim();
        if (raw.Length == 0) return null;
        if (Regex.IsMatch(raw, "[A-Za-z]")) return null;
        var digits = new string(raw.Where(char.IsDigit).ToArray());
        if (raw.StartsWith('+')) { }
        else if (raw.StartsWith("00")) digits = digits[2..];
        else
        {
            var local = digits.TrimStart('0');
            digits = (market ?? "IN").ToUpperInvariant() switch
            {
                "AE" when local.Length == 9 => "971" + local,
                "US" when local.Length == 10 => "1" + local,
                "US" when local.Length == 11 && local.StartsWith('1') => local,
                "IN" when local.Length == 10 => "91" + local,
                _ when local.Length is >= 11 and <= 15 => local, // already has a country code, typed without "+"
                _ => "",
            };
        }
        if (digits.Length is < 8 or > 15) return null;
        var code = Codes.FirstOrDefault(c => digits.StartsWith(c));
        if (code == null) return "+" + digits;
        var rest = digits[code.Length..];
        return code switch
        {
            "91" when rest.Length == 10 => $"+91 {rest[..5]} {rest[5..]}",
            "1" when rest.Length == 10 => $"+1 {rest[..3]} {rest[3..6]} {rest[6..]}",
            "971" when rest.Length == 9 => $"+971 {rest[..2]} {rest[2..5]} {rest[5..]}",
            _ => $"+{code} {rest}",
        };
    }

    /// <summary>The number to save, or an error when it's missing or not a phone number.</summary>
    public static string Require(string? phone, string? market)
    {
        if (string.IsNullOrWhiteSpace(phone)) throw new AppException("The customer's mobile number is required. " + Hint);
        return Normalise(phone, market) ?? throw new AppException("That doesn't look like a mobile number. " + Hint);
    }
}
