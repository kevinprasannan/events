using System.Globalization;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>
/// One place for CSV cells (every CSV export uses it). A cell that starts like a spreadsheet formula (= + - @ tab CR) gets a
/// leading ' so Excel / Sheets show it as text instead of running it (CSV formula injection). Plain numbers such as "-250.00"
/// are left alone so amounts stay numbers. The client has the same rule in <c>client/src/lib/csv.ts</c>.
/// </summary>
public static class CsvText
{
    /// <summary>The text made safe (formula prefix), without quoting.</summary>
    public static string Safe(object? v)
    {
        var s = v switch { null => "", IFormattable f => f.ToString(null, CultureInfo.InvariantCulture), _ => v.ToString() ?? "" };
        if (s.Length > 0 && "=+-@\t\r".Contains(s[0]) && !decimal.TryParse(s, NumberStyles.Number, CultureInfo.InvariantCulture, out _)) s = "'" + s;
        return s;
    }

    /// <summary>A safe cell, quoted only when it needs it (comma, quote, line break).</summary>
    public static string Cell(object? v)
    {
        var s = Safe(v);
        return s.Contains(',') || s.Contains('"') || s.Contains('\n') || s.Contains('\r') ? "\"" + s.Replace("\"", "\"\"") + "\"" : s;
    }

    /// <summary>A safe cell, always quoted.</summary>
    public static string Quoted(object? v) => "\"" + Safe(v).Replace("\"", "\"\"") + "\"";
}
