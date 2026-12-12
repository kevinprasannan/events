using System.Globalization;
using System.Text;
using System.Text.Json.Nodes;
using ClosedXML.Excel;
using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Domain;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>Excel / CSV templates and parsing for bulk inventory upload.</summary>
public static class InventoryImport
{
    public const int MaxRows = 500;

    private static readonly (string Header, string Hint)[] Common =
    [
        ("Title*", "Short, clear product name"),
        ("Description", ""),
        ("Origin / City*", "From, city, country or location"),
        ("Destination", "To (where it applies)"),
        ("Start date", "yyyy-mm-dd"),
        ("End date", "yyyy-mm-dd"),
        ("Total quantity*", "Number of seats / rooms / pax"),
        ("Unit", "seat, room, pax… (optional)"),
        ("Currency", "INR (default)"),
        ("Net price*", "Your own (Mine) price per unit"),
        ("My agent price", "Price for agents you know. Empty = same as net"),
        ("Handshake price", "Price for platform-connected agents. Empty = same as net"),
        ("Open price", "Price for unknown agents on open stock. Empty = same as net"),
        ("GST %", "Included in price, e.g. 5"),
        ("Visibility", "Private / Marketplace"),
        ("Booking mode", "Online / Offline / Request only"),
        ("Inclusions", "Separate lines with |"),
        ("Exclusions", "Separate lines with |"),
        ("Cancellation policy", ""),
        ("Terms", ""),
    ];

    public static byte[] Template(InventoryCategory category)
    {
        using var wb = new XLWorkbook();
        var ws = wb.Worksheets.Add(category.ToString());
        var fields = CategoryFields.All[category];
        var headers = Common.Select(c => (c.Header, c.Hint))
            .Concat(fields.Select(f => (f.Label + (f.Required ? "*" : ""), f.Options != null ? string.Join(" / ", f.Options) : "")))
            .ToList();

        // Sheet 1 is what gets imported (headers only). Sheet 2 shows an example row.
        var exampleSheet = wb.Worksheets.Add("Example (not imported)");
        foreach (var sheet in new[] { ws, exampleSheet })
        {
            for (var i = 0; i < headers.Count; i++)
            {
                var cell = sheet.Cell(1, i + 1);
                cell.Value = headers[i].Item1;
                cell.Style.Font.Bold = true;
                cell.Style.Fill.BackgroundColor = XLColor.FromHtml("#124e78");
                cell.Style.Font.FontColor = XLColor.White;
                if (sheet == ws && !string.IsNullOrEmpty(headers[i].Item2)) cell.CreateComment().AddText(headers[i].Item2);
            }
        }
        ws = exampleSheet;

        // One example row
        var d = DateTime.UtcNow.Date.AddDays(30);
        var example = new List<string>
        {
            $"Sample {category} listing", "Describe the product", "New Delhi", category is InventoryCategory.Airline or InventoryCategory.Bus or InventoryCategory.Cruise ? "Goa" : "",
            d.ToString("yyyy-MM-dd"), d.AddDays(30).ToString("yyyy-MM-dd"), "10", "", "INR", "5000", "5200", "5400", "5600", "0", "Private", "Offline",
            "Item one|Item two", "", "", ""
        };
        example.AddRange(fields.Select(f => f.Options?.FirstOrDefault() ?? (f.Required ? "Required value" : "")));
        for (var i = 0; i < example.Count; i++)
        {
            ws.Cell(2, i + 1).Value = example[i];
            ws.Cell(2, i + 1).Style.Font.FontColor = XLColor.Gray;
        }
        ws.Columns().AdjustToContents(1, 2, 12, 40);
        var main = wb.Worksheet(1);
        main.Columns().AdjustToContents(1, 1, 14, 40);
        main.SheetView.FreezeRows(1);

        using var ms = new MemoryStream();
        wb.SaveAs(ms);
        return ms.ToArray();
    }

    /// <summary>Reads rows from .xlsx or .csv into header → value dictionaries.</summary>
    public static List<Dictionary<string, string>> ReadRows(Stream stream, string fileName)
    {
        var rows = new List<Dictionary<string, string>>();
        if (fileName.EndsWith(".csv", StringComparison.OrdinalIgnoreCase))
        {
            using var reader = new StreamReader(stream, Encoding.UTF8, true);
            var lines = ParseCsv(reader.ReadToEnd());
            if (lines.Count == 0) return rows;
            var headers = lines[0].Select(Normalize).ToList();
            foreach (var line in lines.Skip(1))
            {
                if (line.All(string.IsNullOrWhiteSpace)) continue;
                rows.Add(headers.Select((h, i) => (h, v: i < line.Count ? line[i].Trim() : "")).Where(x => x.h.Length > 0)
                    .GroupBy(x => x.h).ToDictionary(g => g.Key, g => g.First().v));
            }
        }
        else if (fileName.EndsWith(".xlsx", StringComparison.OrdinalIgnoreCase))
        {
            // A small .xlsx can unpack to gigabytes: check the unpacked size before opening it.
            if (!stream.CanSeek) { var ms = new MemoryStream(); stream.CopyTo(ms); stream = ms; }
            stream.Position = 0;
            try
            {
                using var zip = new System.IO.Compression.ZipArchive(stream, System.IO.Compression.ZipArchiveMode.Read, leaveOpen: true);
                if (zip.Entries.Sum(e => e.Length) > 50L * 1024 * 1024) throw new AppException("This spreadsheet is too large. Keep it under 500 rows.");
            }
            catch (InvalidDataException) { throw new AppException("This file isn't a valid .xlsx spreadsheet."); }
            stream.Position = 0;
            using var wb = new XLWorkbook(stream);
            var ws = wb.Worksheets.First();
            var used = ws.RangeUsed();
            if (used == null) return rows;
            var lastCol = Math.Min(used.LastColumn().ColumnNumber(), 60); // the template has far fewer columns
            var headers = Enumerable.Range(1, lastCol).Select(c => Normalize(ws.Cell(1, c).GetString())).ToList();
            foreach (var row in ws.RowsUsed().Skip(1))
            {
                var dict = new Dictionary<string, string>();
                for (var c = 1; c <= lastCol; c++)
                {
                    var h = headers[c - 1];
                    if (h.Length == 0 || dict.ContainsKey(h)) continue;
                    var cell = row.Cell(c);
                    dict[h] = cell.DataType == XLDataType.DateTime ? cell.GetDateTime().ToString("yyyy-MM-dd") : cell.GetFormattedString().Trim();
                }
                if (dict.Values.All(string.IsNullOrWhiteSpace)) continue;
                rows.Add(dict);
                if (rows.Count > MaxRows) break; // reported below; no need to read the rest
            }
        }
        else throw new AppException("Upload an .xlsx or .csv file.");

        if (rows.Count > MaxRows) throw new AppException($"Upload at most {MaxRows} rows at a time.");
        return rows;
    }

    /// <summary>Turns one sheet row into an upsert request. Throws AppException with a readable message on bad data.</summary>
    public static InventoryUpsertRequest ToRequest(InventoryCategory category, Dictionary<string, string> row)
    {
        string Get(string header) => row.TryGetValue(Normalize(header), out var v) ? v : "";

        var attrs = new JsonObject();
        foreach (var f in CategoryFields.All[category])
        {
            var v = Get(f.Label);
            if (string.IsNullOrWhiteSpace(v)) continue;
            if (f.Options != null)
            {
                var match = f.Options.FirstOrDefault(o => o.Equals(v, StringComparison.OrdinalIgnoreCase));
                if (match == null) throw new AppException($"{f.Label}: '{v}' is not one of {string.Join(", ", f.Options)}.");
                v = match;
            }
            attrs[f.Key] = v;
        }

        var net = ParseDecimal(Get("Net price"), "Net price") ?? throw new AppException("Net price is required.");
        decimal Tier(string header) => (ParseDecimal(Get(header), header) ?? net) - net;

        var visibility = ParseEnum(Get("Visibility"), Visibility.Private, "Visibility");
        if (visibility == Visibility.SelectedAgents)
            throw new AppException("Visibility 'SelectedAgents' can't be imported. Import as Private, then pick agents on the edit screen.");

        return new InventoryUpsertRequest(
            category,
            Get("Title"),
            NullIfEmpty(Get("Description")),
            NullIfEmpty(Get("Origin / City")),
            NullIfEmpty(Get("Destination")),
            ParseDate(Get("Start date"), "Start date"),
            ParseDate(Get("End date"), "End date"),
            ParseInt(Get("Total quantity"), "Total quantity"),
            NullIfEmpty(Get("Unit")),
            NullIfEmpty(Get("Currency")),
            net,
            visibility,
            ParseEnum(Get("Booking mode"), BookingMode.Offline, "Booking mode"),
            false,
            InventoryStatus.Active,
            attrs,
            [],
            Lines(Get("Inclusions")),
            Lines(Get("Exclusions")),
            NullIfEmpty(Get("Cancellation policy")),
            NullIfEmpty(Get("Terms")),
            null,
            ParseDecimal(Get("GST %"), "GST %") ?? 0,
            false,
            MarkupType.Fixed, Tier("My agent price"),
            MarkupType.Fixed, Tier("Handshake price"),
            MarkupType.Fixed, Tier("Open price"));
    }

    private static string Normalize(string h) => new string((h ?? "").ToLowerInvariant().Where(char.IsLetterOrDigit).ToArray());
    private static string? NullIfEmpty(string s) => string.IsNullOrWhiteSpace(s) ? null : s.Trim();
    private static string? Lines(string s) => string.IsNullOrWhiteSpace(s) ? null : string.Join("\n", s.Split('|', StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries));

    private static readonly string[] DateFormats = ["yyyy-MM-dd", "dd-MM-yyyy", "dd/MM/yyyy", "d/M/yyyy", "d-M-yyyy", "yyyy/MM/dd"];

    private static DateTime? ParseDate(string s, string label)
    {
        if (string.IsNullOrWhiteSpace(s)) return null;
        if (DateTime.TryParseExact(s.Trim(), DateFormats, CultureInfo.InvariantCulture, DateTimeStyles.None, out var d)) return d.Date;
        if (double.TryParse(s, NumberStyles.Float, CultureInfo.InvariantCulture, out var serial) && serial is > 30000 and < 80000)
            return DateTime.FromOADate(serial).Date; // Excel date stored as a number
        throw new AppException($"{label}: '{s}' is not a valid date. Use yyyy-mm-dd.");
    }

    private static int ParseInt(string s, string label) =>
        int.TryParse(s.Replace(",", "").Trim(), NumberStyles.Integer, CultureInfo.InvariantCulture, out var v) ? v
            : throw new AppException($"{label}: '{s}' is not a whole number.");

    private static decimal? ParseDecimal(string s, string label)
    {
        if (string.IsNullOrWhiteSpace(s)) return null;
        var clean = s.Replace(",", "").Replace("₹", "").Replace("%", "").Trim();
        return decimal.TryParse(clean, NumberStyles.Number, CultureInfo.InvariantCulture, out var v) ? v
            : throw new AppException($"{label}: '{s}' is not a number.");
    }

    private static T ParseEnum<T>(string s, T fallback, string label) where T : struct, Enum
    {
        if (string.IsNullOrWhiteSpace(s)) return fallback;
        var key = s.Replace(" ", "");
        return Enum.TryParse<T>(key, true, out var v) && Enum.IsDefined(v) ? v
            : throw new AppException($"{label}: '{s}' should be one of {string.Join(", ", Enum.GetNames<T>())}.");
    }

    /// <summary>A small CSV parser that handles quoted fields, commas inside quotes and doubled quotes.</summary>
    private static List<List<string>> ParseCsv(string text)
    {
        var result = new List<List<string>>();
        var row = new List<string>();
        var field = new StringBuilder();
        var inQuotes = false;
        for (var i = 0; i < text.Length; i++)
        {
            var ch = text[i];
            if (inQuotes)
            {
                if (ch == '"' && i + 1 < text.Length && text[i + 1] == '"') { field.Append('"'); i++; }
                else if (ch == '"') inQuotes = false;
                else field.Append(ch);
            }
            else if (ch == '"') inQuotes = true;
            else if (ch == ',') { row.Add(field.ToString()); field.Clear(); }
            else if (ch == '\n' || ch == '\r')
            {
                if (ch == '\r' && i + 1 < text.Length && text[i + 1] == '\n') i++;
                row.Add(field.ToString()); field.Clear();
                result.Add(row); row = new List<string>();
            }
            else field.Append(ch);
        }
        if (field.Length > 0 || row.Count > 0) { row.Add(field.ToString()); result.Add(row); }
        return result;
    }
}
