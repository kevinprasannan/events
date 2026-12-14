namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>
/// One password rule for every place a password is set (sign-up, change / reset, staff logins, admin team, portal agents, advertisers;
/// 27 Nov 2026, security review): at least 8 characters, not one of the most common passwords, and not the account's own email, email name
/// or mobile number. No symbol / upper-case rules (they push people to weaker patterns). Existing passwords keep working: only checked when set.
/// </summary>
public static class PasswordRules
{
    private static readonly HashSet<string> Common = new(StringComparer.OrdinalIgnoreCase)
    {
        "password", "password1", "password12", "password123", "password@123", "password#123", "passw0rd", "p@ssw0rd", "p@ssword", "p@ssword1", "p@ssword123",
        "12345678", "123456789", "1234567890", "0123456789", "87654321", "11111111", "00000000", "12341234", "11223344", "12121212", "123123123", "99999999", "88888888",
        "qwerty12", "qwerty123", "qwertyui", "qwertyuiop", "qwerty@123", "asdfghjk", "asdf1234", "zxcvbnm1", "1q2w3e4r", "1qaz2wsx", "zaq12wsx", "q1w2e3r4", "abcd1234", "abc12345", "abcdefgh",
        "iloveyou", "iloveyou1", "sunshine", "princess", "football", "baseball", "superman", "trustno1", "letmein1", "welcome1", "welcome123", "welcome@123",
        "admin123", "admin@123", "admin1234", "administrator", "test1234", "test@123", "test@1234", "changeme", "default1", "secret123", "master123",
        "india123", "india@123", "travel123", "travel@123", "marketplace", "marketplace4travel", "mp4travel", "eventgaruda", "eventgaruda123", "events123", "booking123", "agent123", "agent@123",
    };

    /// <summary>Throws an <see cref="AppException"/> with a plain message when the password is too weak.</summary>
    public static void Check(string? password, string? email = null, string? phone = null)
    {
        var p = password ?? "";
        if (p.Length < 8) throw new AppException("Password must be at least 8 characters.");
        if (p.Length > 200) throw new AppException("That password is too long (200 characters at most).");
        if (Common.Contains(p.Trim())) throw new AppException("This password is too common and easy to guess. Choose another one.");
        if (p.Distinct().Count() <= 2) throw new AppException("This password is too easy to guess. Choose another one.");
        var e = (email ?? "").Trim();
        if (e.Length > 0 && (p.Equals(e, StringComparison.OrdinalIgnoreCase) || (e.Contains('@') && e[..e.IndexOf('@')].Length >= 4 && p.Equals(e[..e.IndexOf('@')], StringComparison.OrdinalIgnoreCase))))
            throw new AppException("The password can't be your email address. Choose another one.");
        var digits = new string((phone ?? "").Where(char.IsDigit).ToArray());
        var pd = new string(p.Where(char.IsDigit).ToArray());
        if (digits.Length >= 7 && pd.Length == p.Length && (digits.EndsWith(pd) || pd.EndsWith(digits[^Math.Min(10, digits.Length)..])))
            throw new AppException("The password can't be your mobile number. Choose another one.");
    }
}
