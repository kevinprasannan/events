namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>
/// Countries → states → cities: the place drop-downs everywhere (listings, packages, sign-up, ad targeting) and matching (a page about Panaji also matches
/// "Goa" (state) and "India"). Free text still works for places not in the list.
/// </summary>
public static partial class Places
{
    public record StateDto(string Name, List<string> Cities);
    public record CountryDto(string Name, List<StateDto> States, List<string> Cities);

    private static StateDto S(string name, params string[] cities) => new(name, cities.ToList());

    public static readonly List<CountryDto> Tree =
    [
        new("India", [
            S("Andaman and Nicobar Islands", "Port Blair", "Havelock Island"), S("Andhra Pradesh", "Visakhapatnam", "Vijayawada", "Tirupati", "Guntur", "Nellore"),
            S("Arunachal Pradesh", "Itanagar", "Tawang"), S("Assam", "Guwahati", "Dibrugarh", "Jorhat", "Silchar"), S("Bihar", "Patna", "Gaya", "Bodh Gaya", "Muzaffarpur"),
            S("Chandigarh", "Chandigarh"), S("Chhattisgarh", "Raipur", "Bilaspur"), S("Dadra and Nagar Haveli and Daman and Diu", "Daman", "Diu", "Silvassa"),
            S("Delhi", "New Delhi", "Delhi"), S("Goa", "Goa", "Panaji", "Margao", "Calangute", "Vasco da Gama", "Mapusa"),
            S("Gujarat", "Ahmedabad", "Surat", "Vadodara", "Rajkot", "Gandhinagar", "Dwarka", "Somnath", "Kutch"), S("Haryana", "Gurugram", "Faridabad", "Panipat", "Ambala"),
            S("Himachal Pradesh", "Shimla", "Manali", "Dharamshala", "Dalhousie", "Kullu", "Kasauli"), S("Jammu and Kashmir", "Srinagar", "Jammu", "Gulmarg", "Pahalgam", "Katra"),
            S("Jharkhand", "Ranchi", "Jamshedpur", "Dhanbad"), S("Karnataka", "Bengaluru", "Mysuru", "Mangaluru", "Coorg", "Hampi", "Hubballi", "Chikmagalur", "Gokarna"),
            S("Kerala", "Kochi", "Thiruvananthapuram", "Kozhikode", "Thrissur", "Munnar", "Alleppey", "Kumarakom", "Wayanad", "Varkala", "Thekkady", "Kovalam"),
            S("Ladakh", "Leh", "Kargil"), S("Lakshadweep", "Kavaratti", "Agatti"), S("Madhya Pradesh", "Indore", "Bhopal", "Gwalior", "Jabalpur", "Ujjain", "Khajuraho", "Pachmarhi"),
            S("Maharashtra", "Mumbai", "Pune", "Nagpur", "Nashik", "Aurangabad", "Navi Mumbai", "Thane", "Lonavala", "Mahabaleshwar", "Shirdi"),
            S("Manipur", "Imphal"), S("Meghalaya", "Shillong", "Cherrapunji"), S("Mizoram", "Aizawl"), S("Nagaland", "Kohima", "Dimapur"),
            S("Odisha", "Bhubaneswar", "Puri", "Cuttack", "Konark"), S("Puducherry", "Pondicherry"), S("Punjab", "Amritsar", "Ludhiana", "Jalandhar", "Patiala"),
            S("Rajasthan", "Jaipur", "Udaipur", "Jodhpur", "Jaisalmer", "Pushkar", "Ajmer", "Mount Abu", "Bikaner", "Ranthambore"), S("Sikkim", "Gangtok", "Pelling"),
            S("Tamil Nadu", "Chennai", "Coimbatore", "Madurai", "Tiruchirappalli", "Ooty", "Kodaikanal", "Mahabalipuram", "Rameswaram", "Kanyakumari", "Salem"),
            S("Telangana", "Hyderabad", "Secunderabad", "Warangal"), S("Tripura", "Agartala"),
            S("Uttar Pradesh", "Lucknow", "Kanpur", "Varanasi", "Agra", "Noida", "Ghaziabad", "Prayagraj", "Mathura", "Ayodhya"),
            S("Uttarakhand", "Dehradun", "Rishikesh", "Haridwar", "Nainital", "Mussoorie", "Kedarnath", "Badrinath", "Phata", "Jim Corbett"),
            S("West Bengal", "Kolkata", "Siliguri", "Darjeeling", "Digha"),
        ], []),
        new("United Arab Emirates", [
            S("Abu Dhabi", "Abu Dhabi", "Al Ain"), S("Ajman", "Ajman"), S("Dubai", "Dubai", "Deira", "Bur Dubai", "Jebel Ali"), S("Fujairah", "Fujairah"),
            S("Ras Al Khaimah", "Ras Al Khaimah"), S("Sharjah", "Sharjah"), S("Umm Al Quwain", "Umm Al Quwain"),
        ], []),
        new("United States", [
            S("Alabama", "Birmingham"), S("Alaska", "Anchorage"), S("Arizona", "Phoenix", "Tucson"), S("Arkansas", "Little Rock"), S("California", "Los Angeles", "San Francisco", "San Diego", "San Jose", "Sacramento"),
            S("Colorado", "Denver"), S("Connecticut", "Hartford"), S("Delaware", "Wilmington"), S("District of Columbia", "Washington"), S("Florida", "Miami", "Orlando", "Tampa", "Jacksonville"),
            S("Georgia", "Atlanta"), S("Hawaii", "Honolulu"), S("Idaho", "Boise"), S("Illinois", "Chicago"), S("Indiana", "Indianapolis"), S("Iowa", "Des Moines"), S("Kansas", "Wichita"),
            S("Kentucky", "Louisville"), S("Louisiana", "New Orleans"), S("Maine", "Portland"), S("Maryland", "Baltimore"), S("Massachusetts", "Boston"), S("Michigan", "Detroit"),
            S("Minnesota", "Minneapolis"), S("Mississippi", "Jackson"), S("Missouri", "St. Louis", "Kansas City"), S("Montana", "Billings"), S("Nebraska", "Omaha"), S("Nevada", "Las Vegas", "Reno"),
            S("New Hampshire", "Manchester"), S("New Jersey", "New Jersey", "Edison", "Jersey City", "Newark"), S("New Mexico", "Albuquerque"), S("New York", "New York", "Buffalo"),
            S("North Carolina", "Charlotte", "Raleigh"), S("North Dakota", "Fargo"), S("Ohio", "Columbus", "Cleveland"), S("Oklahoma", "Oklahoma City"), S("Oregon", "Portland"),
            S("Pennsylvania", "Philadelphia", "Pittsburgh"), S("Rhode Island", "Providence"), S("South Carolina", "Charleston"), S("South Dakota", "Sioux Falls"), S("Tennessee", "Nashville", "Memphis"),
            S("Texas", "Houston", "Dallas", "Austin", "San Antonio"), S("Utah", "Salt Lake City"), S("Vermont", "Burlington"), S("Virginia", "Virginia Beach", "Richmond"),
            S("Washington State", "Seattle"), S("West Virginia", "Charleston WV"), S("Wisconsin", "Milwaukee"), S("Wyoming", "Cheyenne"),
        ], []),
        new("Australia", [], ["Sydney", "Melbourne", "Brisbane", "Perth", "Gold Coast"]),
        new("Bahrain", [], ["Manama"]),
        new("Bangladesh", [], ["Dhaka", "Chittagong"]),
        new("Bhutan", [], ["Thimphu", "Paro"]),
        new("Canada", [], ["Toronto", "Vancouver", "Montreal", "Calgary"]),
        new("Egypt", [], ["Cairo", "Sharm El Sheikh"]),
        new("France", [], ["Paris", "Nice"]),
        new("Germany", [], ["Berlin", "Frankfurt", "Munich"]),
        new("Indonesia", [], ["Bali", "Jakarta"]),
        new("Italy", [], ["Rome", "Venice", "Milan"]),
        new("Japan", [], ["Tokyo", "Osaka", "Kyoto"]),
        new("Kuwait", [], ["Kuwait"]),
        new("Malaysia", [], ["Kuala Lumpur", "Langkawi", "Penang"]),
        new("Maldives", [], ["Male"]),
        new("Nepal", [], ["Kathmandu", "Pokhara"]),
        new("Oman", [], ["Muscat"]),
        new("Qatar", [], ["Doha"]),
        new("Saudi Arabia", [], ["Riyadh", "Jeddah", "Makkah", "Madinah"]),
        new("Singapore", [], ["Singapore"]),
        new("Spain", [], ["Madrid", "Barcelona"]),
        new("Sri Lanka", [], ["Colombo", "Kandy"]),
        new("Switzerland", [], ["Zurich", "Geneva", "Interlaken"]),
        new("Thailand", [], ["Bangkok", "Phuket", "Pattaya", "Krabi"]),
        new("Turkey", [], ["Istanbul", "Cappadocia"]),
        new("United Kingdom", [], ["London", "Manchester", "Edinburgh"]),
        new("Vietnam", [], ["Hanoi", "Ho Chi Minh City", "Da Nang"]),
    ];

    private static Dictionary<string, string[]>? _parents;
    private static Dictionary<string, string[]> Parents => _parents ??= Build();
    private static readonly Dictionary<string, string> Aliases = new(StringComparer.OrdinalIgnoreCase)
    {
        ["Bangalore"] = "Bengaluru", ["Bombay"] = "Mumbai", ["Calcutta"] = "Kolkata", ["Madras"] = "Chennai", ["Gurgaon"] = "Gurugram", ["Cochin"] = "Kochi", ["Ernakulam"] = "Kochi",
        ["Trivandrum"] = "Thiruvananthapuram", ["Calicut"] = "Kozhikode", ["Mysore"] = "Mysuru", ["Mangalore"] = "Mangaluru", ["Vizag"] = "Visakhapatnam", ["Trichy"] = "Tiruchirappalli",
        ["Puducherry"] = "Pondicherry", ["Panjim"] = "Panaji", ["North Goa"] = "Goa", ["South Goa"] = "Goa", ["Alappuzha"] = "Alleppey", ["Allahabad"] = "Prayagraj",
        ["UAE"] = "United Arab Emirates", ["USA"] = "United States", ["UK"] = "United Kingdom", ["NYC"] = "New York", ["Washington DC"] = "Washington",
    };

    private static Dictionary<string, string[]> Build()
    {
        var d = new Dictionary<string, string[]>(StringComparer.OrdinalIgnoreCase);
        void Put(string k, params string[] parents) { if (!d.ContainsKey(k)) d[k] = parents; }
        foreach (var c in Tree)
        {
            foreach (var s in c.States)
            {
                foreach (var city in s.Cities) Put(city, s.Name, c.Name);
                Put(s.Name, c.Name);
            }
            foreach (var city in c.Cities) Put(city, c.Name);
        }
        return d;
    }

    /// <summary>Adds the state and country of every known city (and the country of every known state) to the page's places.</summary>
    public static void Expand(HashSet<string> places)
    {
        foreach (var p in places.ToList())
        {
            var name = Aliases.TryGetValue(p, out var a) ? a : p;
            if (name != p) places.Add(name);
            if (Parents.TryGetValue(name, out var up)) foreach (var x in up) places.Add(x);
        }
    }
}

/// <summary>The shared place list for every place drop-down (public: also used on the sign-up page and public search).</summary>
[Microsoft.AspNetCore.Mvc.ApiController]
[Microsoft.AspNetCore.Mvc.Route("api/places")]
public class PlacesController : Microsoft.AspNetCore.Mvc.ControllerBase
{
    public record PlacesDto(List<Places.CountryDto> Countries, List<Places.PointDto> Points);
    private static readonly PlacesDto All = new(Places.Tree, Places.Points);

    [Microsoft.AspNetCore.Mvc.HttpGet, Microsoft.AspNetCore.Authorization.AllowAnonymous]
    public Microsoft.AspNetCore.Mvc.IActionResult Get()
    {
        Response.Headers.CacheControl = "public, max-age=3600";
        return Ok(All);
    }
}
