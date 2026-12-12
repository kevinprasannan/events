using System.Globalization;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>What the AI (or the simple rules) read from the traveller's words. Place names here are only proposals: the server
/// resolves every one against Places (or our own list) and drops what can't be found, so nothing invented reaches the screen.</summary>
public class PlanAiTrip
{
    public string? Title { get; set; }
    public string? Start { get; set; }
    public List<string> Destinations { get; set; } = [];
    public DateTime? StartDate { get; set; }
    public int? Days { get; set; }
    public int Adults { get; set; } = 2;
    public int Children { get; set; }
    public decimal? Budget { get; set; }
    public string? Currency { get; set; }
    public List<string> Interests { get; set; } = [];
    public double? MaxDriveHours { get; set; }
    public string? HotelLevel { get; set; }
    public bool ReturnToStart { get; set; } = true;
    public List<PlanAiDay> DayPlans { get; set; } = [];
    public List<string> Questions { get; set; } = [];
}
public class PlanAiDay
{
    public int Day { get; set; }
    public string? Title { get; set; }
    public string? Base { get; set; }
    public string? Notes { get; set; }
    public List<PlanAiStop> Stops { get; set; } = [];
}
public record PlanAiStop(string Name, string? Kind, string? Area, int? Minutes, string? Note);
/// <summary>One change the assistant proposes: add / remove / move / replace / hotel / hotelLevel / title / reduceDrive.</summary>
public record PlanAiOp(string Op, int? Day = null, string? Stop = null, string? Name = null, string? Kind = null, string? Area = null, int? Index = null, string? Level = null, string? Title = null);

/// <summary>Prompts for the "planner" AI feature and the rule-based answers used in tests (Ai:Simulated) and when AI is unavailable.</summary>
public static class PlannerAi
{
    public static readonly string[] StopKinds = ["attraction", "waterfall", "viewpoint", "beach", "temple", "museum", "park", "restaurant", "break", "activity", "shopping", "family"];

    public static string CreateSystem(DateTime today) => $$"""
        You plan trips for travellers and travel agents (India, UAE and USA) inside a travel marketplace. Today is {{today:yyyy-MM-dd}}.
        Reply with ONE JSON object only, no other text.
        If the start place, the destination or the number of days is missing or unclear, reply only {"questions": ["...", "..."]} with at most 3 short questions.
        Otherwise reply:
        {"title": "short trip title", "start": "town / city where the trip starts" or null, "destinations": ["main places in order"],
         "startDate": "yyyy-MM-dd" or null, "days": number, "adults": number, "children": number, "budget": number or null, "currency": "INR"|"AED"|"USD" or null,
         "interests": ["waterfalls", "sightseeing", ...], "maxDriveHours": number or null, "hotelLevel": "budget"|"mid"|"premium", "returnToStart": true|false,
         "dayPlans": [{"day": 1, "title": "short title", "base": "town where this night is spent (the last day: where it ends)", "notes": "one or two tips, suggested breaks",
                       "stops": [{"name": "the real name of a well-known place", "kind": one of [{{string.Join(", ", StopKinds)}}], "area": "its town", "minutes": time to spend, "note": "what to do there"}]}]}
        Rules: only real, well-known places that exist (they are checked against Google Maps; unknown ones are dropped); at most 5 stops a day;
        keep each day's driving within maxDriveHours (default 6); include a meal or rest break on long drives; children = family-friendly places.
        Never give prices, availability, opening hours or hotel names as booked: hotels are suggested separately.
        """;

    public static string DaySystem(int day, string? baseName, IEnumerable<string> avoid) => $$"""
        You re-plan ONE day of a trip. Day {{day}}, the night is spent in / the day ends at: {{baseName ?? "the same place"}}.
        Do not use these places again: {{string.Join("; ", avoid)}}.
        Reply with ONE JSON object only: {"title": "...", "notes": "...", "stops": [{"name": "real well-known place", "kind": one of [{{string.Join(", ", StopKinds)}}], "area": "town", "minutes": number, "note": "..."}]}
        At most 5 stops, real places only, no prices.
        """;

    public const string AssistantSystem = """
        You are the assistant inside a trip planner. You get the current trip (days, stops with ids, hotels, driving times, budget) and an instruction.
        Reply with ONE JSON object only: {"reply": "one short sentence for the traveller", "ops": [ ... ]} where each op is one of
        {"op":"add","day":n or null,"name":"real place or a kind of place","kind":"...","area":"town or null"},
        {"op":"remove","stop":"stop id"}, {"op":"move","stop":"stop id","day":n,"index":n},
        {"op":"replace","stop":"stop id","name":"real place or a kind of place","kind":"...","area":"..."},
        {"op":"hotel","day":n,"level":"budget|mid|premium"}, {"op":"hotelLevel","level":"budget|mid|premium"},
        {"op":"title","day":n,"title":"..."}, {"op":"reduceDrive","day":n}.
        Use only stop ids that exist. Real places only (they are checked against Google Maps). Never promise prices or availability.
        If the instruction is unclear, reply {"reply": "a short question", "ops": []}.
        """;

    // ---------------- Reading AI answers ----------------
    private static string? S(JsonNode? n) => n is JsonValue v && v.TryGetValue<string>(out var s) && !string.IsNullOrWhiteSpace(s) && s != "null" ? s.Trim() : null;
    private static decimal? N(JsonNode? n) => n is JsonValue v && decimal.TryParse(v.ToString().Trim('"'), NumberStyles.Number, CultureInfo.InvariantCulture, out var d) ? d : null;
    private static string Cut(string s, int n) => s.Length <= n ? s : s[..n];

    public static PlanAiTrip ReadTrip(JsonObject j)
    {
        var t = new PlanAiTrip();
        t.Questions = (j["questions"] as JsonArray ?? []).Select(S).OfType<string>().Take(3).Select(q => Cut(q, 200)).ToList();
        t.Title = S(j["title"]) is { } ti ? Cut(ti, 120) : null;
        t.Start = S(j["start"]) is { } st ? Cut(st, 120) : null;
        t.Destinations = (j["destinations"] as JsonArray ?? []).Select(S).OfType<string>().Take(8).Select(x => Cut(x, 120)).ToList();
        t.StartDate = DateTime.TryParse(S(j["startDate"]), CultureInfo.InvariantCulture, DateTimeStyles.None, out var d) && d.Date >= DateTime.UtcNow.Date.AddDays(-1) ? d.Date : null;
        t.Days = (int?)N(j["days"]);
        t.Adults = Math.Clamp((int?)N(j["adults"]) ?? 2, 1, 50);
        t.Children = Math.Clamp((int?)N(j["children"]) ?? 0, 0, 50);
        t.Budget = N(j["budget"]) is > 0 and var b ? b : null;
        t.Currency = S(j["currency"])?.ToUpperInvariant() is var c && c is "INR" or "AED" or "USD" ? c : null;
        t.Interests = (j["interests"] as JsonArray ?? []).Select(S).OfType<string>().Take(10).Select(x => Cut(x, 40)).ToList();
        t.MaxDriveHours = (double?)N(j["maxDriveHours"]) is > 0 and < 24 and var h ? h : null;
        t.HotelLevel = Level(S(j["hotelLevel"]));
        t.ReturnToStart = j["returnToStart"] is JsonValue r && r.TryGetValue<bool>(out var rb) ? rb : true;
        t.DayPlans = (j["dayPlans"] as JsonArray ?? []).OfType<JsonObject>().Take(30).Select(ReadDay).ToList();
        return t;
    }

    public static PlanAiDay ReadDay(JsonObject o) => new()
    {
        Day = (int?)N(o["day"]) ?? 0, Title = S(o["title"]) is { } t ? Cut(t, 120) : null, Base = S(o["base"]) is { } b ? Cut(b, 120) : null,
        Notes = S(o["notes"]) is { } n ? Cut(n, 600) : null,
        Stops = (o["stops"] as JsonArray ?? []).OfType<JsonObject>().Take(8).Select(s => S(s["name"]) is { } name
            ? new PlanAiStop(Cut(name, 120), Kind(S(s["kind"])), S(s["area"]) is { } a ? Cut(a, 80) : null, (int?)N(s["minutes"]) is > 0 and < 720 and var m ? m : null, S(s["note"]) is { } nt ? Cut(nt, 300) : null)
            : null).OfType<PlanAiStop>().ToList(),
    };

    public static (string Reply, List<PlanAiOp> Ops) ReadOps(JsonObject j)
    {
        var ops = (j["ops"] as JsonArray ?? []).OfType<JsonObject>().Take(12).Select(o => S(o["op"]) is { } op
            ? new PlanAiOp(op, (int?)N(o["day"]), S(o["stop"]), S(o["name"]) is { } n ? Cut(n, 120) : null, Kind(S(o["kind"])), S(o["area"]) is { } a ? Cut(a, 80) : null,
                (int?)N(o["index"]), Level(S(o["level"])), S(o["title"]) is { } t ? Cut(t, 120) : null)
            : null).OfType<PlanAiOp>().ToList();
        return (S(j["reply"]) is { } r ? Cut(r, 300) : "", ops);
    }

    public static string? Level(string? s) => s?.ToLowerInvariant() switch
    {
        "budget" or "cheap" or "affordable" or "economy" => "budget", "premium" or "luxury" or "5 star" or "high" => "premium", "mid" or "standard" or "medium" or "3 star" or "4 star" => "mid", _ => null,
    };
    public static string Kind(string? s) => s != null && StopKinds.Contains(s.ToLowerInvariant()) ? s.ToLowerInvariant() : s?.ToLowerInvariant() switch
    {
        "waterfalls" or "falls" => "waterfall", "sightseeing" or "landmark" => "attraction", "food" or "lunch" or "dinner" => "restaurant", "rest" or "cafe" => "break",
        _ => "attraction",
    };

    // ---------------- Simulated rules (tests, and when the AI is not available) ----------------
    private static readonly Dictionary<string, string[]> Regions = new(StringComparer.OrdinalIgnoreCase)
    {
        ["Kerala"] = ["Kochi", "Munnar", "Alleppey"], ["Goa"] = ["Panaji", "Calangute"], ["Rajasthan"] = ["Jaipur", "Jodhpur", "Udaipur"],
        ["Himachal"] = ["Shimla", "Manali"], ["Himachal Pradesh"] = ["Shimla", "Manali"], ["Karnataka"] = ["Mysuru", "Coorg"], ["Coorg"] = ["Coorg"],
        ["Tamil Nadu"] = ["Ooty", "Kodaikanal"], ["Kashmir"] = ["Srinagar", "Gulmarg"], ["Dubai"] = ["Dubai"], ["UAE"] = ["Dubai", "Abu Dhabi"],
        ["Uttarakhand"] = ["Rishikesh", "Mussoorie"], ["Sikkim"] = ["Gangtok", "Pelling"],
    };
    private static readonly (string Word, string Kind)[] InterestWords =
    [
        ("waterfall", "waterfall"), ("sightseeing", "attraction"), ("beach", "beach"), ("temple", "temple"), ("museum", "museum"), ("park", "park"),
        ("wildlife", "park"), ("shopping", "shopping"), ("viewpoint", "viewpoint"), ("tea", "attraction"), ("boat", "activity"), ("trek", "activity"), ("food", "restaurant"),
    ];
    private static readonly string[] Months = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

    public static List<string> RegionBases(string dest) => Regions.TryGetValue(dest.Trim(), out var b) ? b.ToList() : [dest.Trim()];

    /// <summary>Simple reading of a trip request: from / to, days, travellers, budget, interests, hotel level, driving limit, month.</summary>
    public static JsonObject Simulate(string text, DateTime today)
    {
        var t = text;
        var low = t.ToLowerInvariant();
        string? start = Regex.Match(t, @"\bfrom\s+([A-Za-z][A-Za-z .]{1,40}?)(?=\s+(?:to|for|in|on|with|,)\b|[.,]|$)", RegexOptions.IgnoreCase) is { Success: true } f ? f.Groups[1].Value.Trim() : null;
        string? dest = Regex.Match(t, @"\bto\s+([A-Z][A-Za-z .]{1,40}?)(?=\s+(?:for|in|on|with|from|budget|under)\b|[.,]|$)") is { Success: true } d ? d.Groups[1].Value.Trim() : null;
        if (dest == null)
        {
            var known = Regions.Keys.Concat(Places.Points.Where(p => p.Kind == "City").Select(p => p.Name)).Where(k => k.Length >= 3 && Regex.IsMatch(low, $@"\b{Regex.Escape(k.ToLowerInvariant())}\b"))
                .Where(k => start == null || !k.Equals(start, StringComparison.OrdinalIgnoreCase)).ToList();
            dest = known.FirstOrDefault();
        }
        int? days = Regex.Match(low, @"(\d{1,2})\s*-?\s*(?:day|days)\b") is { Success: true } dm ? int.Parse(dm.Groups[1].Value)
            : Regex.Match(low, @"(\d{1,2})\s*(?:n|nights?)\b") is { Success: true } nm ? int.Parse(nm.Groups[1].Value) + 1 : null;
        var adults = Regex.Match(low, @"(\d+)\s*adults?") is { Success: true } a ? int.Parse(a.Groups[1].Value) : low.Contains("family") || low.Contains("couple") ? 2 : low.Contains("solo") ? 1 : 2;
        var children = Regex.Match(low, @"(\d+)\s*(?:kids|children|child)") is { Success: true } c ? int.Parse(c.Groups[1].Value) : low.Contains("family") ? 2 : 0;
        decimal? budget = null;
        if (Regex.Match(low, @"(?:₹|rs\.?|inr|budget\D{0,10})\s*([\d,]+(?:\.\d+)?)\s*(k|l|lakh)?") is { Success: true } bm
            && decimal.TryParse(bm.Groups[1].Value.Replace(",", ""), NumberStyles.Number, CultureInfo.InvariantCulture, out var bv))
            budget = bv * (bm.Groups[2].Value switch { "k" => 1000, "l" or "lakh" => 100000, _ => 1 });
        var currency = Regex.IsMatch(low, @"\baed\b|dirham") ? "AED" : Regex.IsMatch(low, @"\$|\busd\b|dollar") ? "USD" : budget != null ? "INR" : null;
        var interests = InterestWords.Where(w => low.Contains(w.Word)).Select(w => w.Word).Distinct().ToList();
        var level = Regex.IsMatch(low, @"afford|budget hotel|cheap|economy") ? "budget" : Regex.IsMatch(low, @"luxury|premium|5[- ]?star") ? "premium" : "mid";
        double? drive = Regex.Match(low, @"(\d+(?:\.\d)?)\s*(?:hours?|hrs?)\s*(?:of\s*)?(?:driving|drive)") is { Success: true } dr ? double.Parse(dr.Groups[1].Value, CultureInfo.InvariantCulture) : null;
        DateTime? date = null;
        if (Regex.Match(low, @"\b(\d{4}-\d{2}-\d{2})\b") is { Success: true } iso && DateTime.TryParse(iso.Groups[1].Value, CultureInfo.InvariantCulture, DateTimeStyles.None, out var di) && di >= today) date = di;
        else for (var i = 0; i < 12; i++)
            if (Regex.IsMatch(low, $@"\b(in|on|during|this|next)\s+(\d{{1,2}}\s+)?{Months[i]}"))
            {
                var y = today.Month > i + 1 || (today.Month == i + 1 && today.Day > 15) ? today.Year + 1 : today.Year;
                date = new DateTime(y, i + 1, Regex.Match(low, $@"(\d{{1,2}})\s+{Months[i]}") is { Success: true } dd ? Math.Clamp(int.Parse(dd.Groups[1].Value), 1, 28) : 15);
                break;
            }
        var questions = new JsonArray();
        if (dest == null) questions.Add("Where would you like to go?");
        if (days == null) questions.Add("How many days is the trip?");
        if (start == null && !low.Contains("start")) questions.Add("Where does the trip start (your town or city)?");
        if (questions.Count > 0 && (dest == null || days == null)) return new JsonObject { ["questions"] = questions };
        var n = Math.Clamp(days ?? 3, 1, 30);
        var bases = RegionBases(dest!);
        var roundTrip = start != null;
        var plans = new JsonArray();
        var kinds = interests.Count > 0 ? interests.Select(w => InterestWords.First(x => x.Word == w)).ToList() : [("sightseeing", "attraction"), ("viewpoint", "viewpoint")];
        for (var day = 1; day <= n; day++)
        {
            var last = day == n && n > 1 && roundTrip;
            var b = last ? start! : bases[Math.Min((day - 1) * bases.Count / Math.Max(1, roundTrip ? n - 1 : n), bases.Count - 1)];
            var stops = new JsonArray();
            if (last) stops.Add(Stop("lunch break", "break", null, 45, "Rest and lunch on the way back."));
            else
            {
                if (day == 1 && start != null) stops.Add(Stop("lunch break", "break", null, 45, "Break on the drive."));
                var k1 = kinds[(day - 1) % kinds.Count]; var k2 = kinds[day % kinds.Count];
                stops.Add(Stop($"{k1.Word} near {b}", k1.Kind, b, 90, $"Enjoy the {k1.Word}."));
                if (day > 1 || start == null) stops.Add(Stop($"{(k2.Word == k1.Word ? "viewpoint" : k2.Word)} near {b}", k2.Word == k1.Word ? "viewpoint" : k2.Kind, b, 60, null));
                stops.Add(Stop($"family restaurant near {b}", "restaurant", b, 60, "Local food."));
            }
            plans.Add(new JsonObject { ["day"] = day, ["title"] = last ? $"Back to {start}" : day == 1 && start != null ? $"{start} to {b}" : $"Explore {b}", ["base"] = b, ["notes"] = last ? "Start early to avoid traffic." : null, ["stops"] = stops });
        }
        return new JsonObject
        {
            ["title"] = $"{n}-day {(low.Contains("family") ? "family " : "")}trip to {dest}", ["start"] = start, ["destinations"] = new JsonArray(bases.Select(x => (JsonNode)x).ToArray()),
            ["startDate"] = date?.ToString("yyyy-MM-dd"), ["days"] = n, ["adults"] = adults, ["children"] = children, ["budget"] = budget, ["currency"] = currency,
            ["interests"] = new JsonArray(interests.Select(x => (JsonNode)x).ToArray()), ["maxDriveHours"] = drive, ["hotelLevel"] = level, ["returnToStart"] = roundTrip, ["dayPlans"] = plans,
        };
    }

    private static JsonObject Stop(string name, string kind, string? area, int minutes, string? note) =>
        new() { ["name"] = name, ["kind"] = kind, ["area"] = area, ["minutes"] = minutes, ["note"] = note };

    private static readonly string[] Fresh = ["hidden gem", "local market", "lake", "garden", "heritage walk", "sunset point", "art gallery", "boat ride"];
    public static JsonObject SimulateDay(int day, string? baseName, int seed)
    {
        var a = Fresh[seed % Fresh.Length]; var b = Fresh[(seed + 3) % Fresh.Length];
        return new JsonObject
        {
            ["title"] = $"A new day in {baseName ?? "town"}", ["notes"] = "Regenerated: new ideas for this day.",
            ["stops"] = new JsonArray(Stop($"{a} near {baseName}", "attraction", baseName, 75, null), Stop($"{b} near {baseName}", "attraction", baseName, 60, null), Stop($"cafe near {baseName}", "break", baseName, 30, null)),
        };
    }

    /// <summary>The assistant's rules: understands the owner's examples (add a waterfall, reduce driving on day N, affordable stay, replace a place, cut the budget, remove / move a named stop).</summary>
    public static JsonObject SimulateAssistant(string instruction, List<(int Day, string Id, string Name, string Kind)> stops)
    {
        var low = instruction.ToLowerInvariant();
        int? day = Regex.Match(low, @"day\s*(\d{1,2})") is { Success: true } m ? int.Parse(m.Groups[1].Value) : null;
        var ops = new JsonArray();
        string reply;
        JsonObject Op(string op) => new() { ["op"] = op };
        if (Regex.IsMatch(low, @"reduce|cut|lower|less") && low.Contains("budget"))
        {
            ops.Add(new JsonObject { ["op"] = "hotelLevel", ["level"] = "budget" });
            var drop = stops.Where(s => s.Kind is "activity" or "attraction" or "museum" or "shopping" or "viewpoint").GroupBy(s => s.Day).OrderByDescending(g => g.Count()).FirstOrDefault()?.Last();
            if (drop is { } dd) ops.Add(new JsonObject { ["op"] = "remove", ["stop"] = dd.Id });
            reply = "Budget hotels everywhere and one paid stop less.";
        }
        else if (Regex.IsMatch(low, @"(reduce|less|shorter|cut).*(driv|travel)|(driv|travel).*(less|shorter|reduce)"))
        {
            ops.Add(new JsonObject { ["op"] = "reduceDrive", ["day"] = day ?? 1 });
            reply = $"Dropping the stop that adds the most driving on day {day ?? 1}.";
        }
        else if (Regex.IsMatch(low, @"afford|cheap|budget (hotel|stay)|accommodation|hotel"))
        {
            ops.Add(new JsonObject { ["op"] = "hotelLevel", ["level"] = low.Contains("luxury") || low.Contains("premium") ? "premium" : "budget" });
            reply = "Looking for more affordable stays for every night.";
        }
        else if (low.Contains("replace"))
        {
            var target = stops.FirstOrDefault(s => low.Contains(s.Name.ToLowerInvariant())) is { Id.Length: > 0 } named ? named
                : stops.FirstOrDefault(s => (day == null || s.Day == day) && s.Kind is not ("break" or "restaurant"));
            if (target.Id != null) ops.Add(new JsonObject { ["op"] = "replace", ["stop"] = target.Id, ["name"] = target.Kind == "waterfall" ? "waterfall" : "tourist attraction", ["kind"] = target.Kind });
            reply = target.Id != null ? $"Replacing {target.Name} with another place nearby." : "There is nothing to replace yet.";
        }
        else if (Regex.IsMatch(low, @"\b(remove|delete|drop|skip)\b"))
        {
            var target = stops.FirstOrDefault(s => low.Contains(s.Name.ToLowerInvariant()));
            if (target.Id == null && day != null) target = stops.LastOrDefault(s => s.Day == day);
            if (target.Id != null) ops.Add(new JsonObject { ["op"] = "remove", ["stop"] = target.Id });
            reply = target.Id != null ? $"Removing {target.Name}." : "Which stop should I remove?";
        }
        else if (Regex.IsMatch(low, @"\bmove\b") && day != null && stops.FirstOrDefault(s => low.Contains(s.Name.ToLowerInvariant())) is { Id.Length: > 0 } mv)
        {
            ops.Add(new JsonObject { ["op"] = "move", ["stop"] = mv.Id, ["day"] = day, ["index"] = 0 });
            reply = $"Moving {mv.Name} to day {day}.";
        }
        else if (Regex.IsMatch(low, @"\b(add|include|find|suggest)\b"))
        {
            var hit = InterestWords.FirstOrDefault(w => low.Contains(w.Word));
            (string Word, string Kind) kind = hit.Word != null ? hit : low.Contains("restaurant") || low.Contains("lunch") ? ("restaurant", "restaurant") : ("tourist attraction", "attraction");
            var o = Op("add"); o["day"] = day; o["name"] = kind.Word; o["kind"] = kind.Kind;
            ops.Add(o);
            reply = $"Adding a {kind.Word} near your route{(day != null ? $" on day {day}" : "")}.";
        }
        else reply = "Tell me what to change, e.g. \"Add a waterfall on day 2\" or \"Reduce driving time on Day 2\".";
        return new JsonObject { ["reply"] = reply, ["ops"] = ops };
    }
}
