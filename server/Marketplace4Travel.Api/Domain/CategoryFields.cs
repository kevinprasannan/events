namespace Marketplace4Travel.Api.Domain;

/// <summary>
/// The category-specific fields, used for Excel templates and imports.
/// Keep these in sync with client/src/lib/categories.ts, which defines the same keys for the form.
/// </summary>
public static class CategoryFields
{
    /// <summary>
    /// Products in the order the market needs them (owner, 25 Nov 2026: "rearrange product order, market needs, on all the areas"): flights,
    /// hotels, holidays first; helicopter last. Every list of products follows it (client: lib/categories.ts MARKET_ORDER).
    /// </summary>
    public static readonly InventoryCategory[] AllMarketOrder =
    [
        InventoryCategory.Airline, InventoryCategory.Hotel, InventoryCategory.Holidays, InventoryCategory.AirportService, InventoryCategory.Visa, InventoryCategory.Activity, InventoryCategory.Sightseeing,
        InventoryCategory.Insurance, InventoryCategory.Car, InventoryCategory.Bus, InventoryCategory.Rail, InventoryCategory.Cruise, InventoryCategory.Event,
        InventoryCategory.Mice, InventoryCategory.Charter, InventoryCategory.Helicopter,
    ];

    /// <summary>The products that are on (Domain/Products.cs), in market order: what every product list shows.</summary>
    public static readonly InventoryCategory[] MarketOrder = AllMarketOrder.Where(Products.IsOn).ToArray();

    public record Field(string Key, string Label, bool Required = false, string[]? Options = null);

    private static readonly string[] Refund = ["Refundable", "Partially refundable", "Non-refundable"];
    private static readonly string[] YesNo = ["Yes", "No"];

    public static readonly Dictionary<InventoryCategory, Field[]> All = new()
    {
        [InventoryCategory.Airline] =
        [
            new("airline", "Airline", true), new("flightNumber", "Flight number"), new("departureTime", "Departure time"),
            new("arrivalTime", "Arrival time"), new("arrivalDayOffset", "Arrival day", Options: ["0", "+1", "+2", "-1"]), new("duration", "Flight duration"), new("aircraft", "Aircraft"),
            new("tripType", "Trip type", Options: ["One way", "Round trip", "Multi-city"]),
            new("returnFlightNumber", "Return flight number"), new("returnDepartureTime", "Return departure time"), new("returnArrivalTime", "Return arrival time"),
            new("cabinClass", "Cabin class", Options: ["Economy", "Premium Economy", "Business", "First"]),
            new("fareType", "Fare type", Options: ["Series fare", "Special fare", "Group block", "Charter", "Published fare"]),
            new("baggage", "Baggage"), new("stops", "Stops", Options: ["Non-stop", "1 stop", "2 stops", "3 stops", "2+ stops"]),
            new("pnr", "PNR / Group ref"), new("refundable", "Refund policy", Options: Refund),
        ],
        [InventoryCategory.Hotel] =
        [
            new("hotelName", "Hotel name", true), new("starRating", "Star rating", Options: ["1", "2", "3", "4", "5"]),
            new("roomType", "Room type"),
            new("mealPlan", "Meal plan", Options: ["EP (Room only)", "CP (Breakfast)", "MAP (Breakfast + Dinner)", "AP (All meals)", "All inclusive"]),
            new("maxOccupancy", "Max occupancy"), new("checkInTime", "Check-in time"), new("checkOutTime", "Check-out time"),
            new("address", "Address"), new("location", "Location / area"), new("pincode", "Pincode / PO Box"),
            new("latitude", "Latitude"), new("longitude", "Longitude"), new("hotelPhone", "Hotel phone"), new("hotelEmail", "Hotel email"),
            new("hotelPnr", "Hotel PNR / confirmation"), new("amenities", "Amenities"),
        ],
        [InventoryCategory.Holidays] =
        [
            new("duration", "Duration", true), new("hotelCategory", "Hotel category", Options: ["Budget", "3 star", "4 star", "5 star", "Luxury"]),
            new("minPax", "Minimum pax"), new("themes", "Themes"), new("itinerary", "Day-wise itinerary"),
            new("departureType", "Departure type", Options: ["Guaranteed", "On request", "Minimum group needed"]), new("guidingMethod", "Guiding method", Options: ["Fully guided", "Partially guided", "Driver-guide", "Audio guide", "Self-guided"]),
            new("physicalLevel", "Physical level", Options: ["Relaxed", "Easy", "Moderate", "Challenging", "Strenuous"]), new("ageLimit", "Age requirement"),
        ],
        [InventoryCategory.Bus] =
        [
            new("operator", "Operator", true),
            new("busType", "Bus type", Options: ["AC Sleeper", "Non-AC Sleeper", "AC Seater", "Non-AC Seater", "Volvo Multi-Axle Sleeper", "Volvo Multi-Axle Seater"]),
            new("departureTime", "Departure time"), new("arrivalTime", "Arrival time"), new("boardingPoint", "Boarding point"), new("droppingPoint", "Dropping point"),
        ],
        [InventoryCategory.Car] =
        [
            new("vehicleType", "Vehicle type", true, ["Hatchback", "Sedan", "SUV", "MUV", "Tempo Traveller", "Luxury", "Coach"]),
            new("model", "Model"), new("seats", "Seats"), new("rateType", "Rate basis"),
            new("driverIncluded", "Driver included", Options: YesNo), new("fuelPolicy", "Fuel", Options: ["Included", "Excluded"]), new("extraKmRate", "Extra km rate"),
            new("year", "Year"), new("vehicleClass", "Vehicle class", Options: ["Economy", "Standard", "Premium", "Luxury"]), new("ac", "AC", Options: YesNo), new("bags", "Bags"),
            new("chauffeurLanguage", "Chauffeur language"), new("contactPhone", "Contact phone"), new("contactEmail", "Contact email"), new("carAmenities", "In-vehicle amenities"),
        ],
        [InventoryCategory.Visa] =
        [
            new("country", "Country", true), new("visaType", "Visa type", Options: ["Tourist", "Business", "Transit", "Student", "Work"]),
            new("entry", "Entry", Options: ["Single", "Double", "Multiple"]), new("validity", "Validity"), new("stayDuration", "Stay duration"),
            new("processingTime", "Processing time"), new("documentsRequired", "Documents required"),
        ],
        [InventoryCategory.Activity] =
        [
            new("duration", "Duration"), new("meetingPoint", "Meeting point"), new("timings", "Timings"), new("ageLimit", "Age limit"),
            new("difficulty", "Difficulty", Options: ["Easy", "Moderate", "Challenging"]),
            new("themes", "Themes"), new("departureType", "Departure type", Options: ["Guaranteed", "On request", "Minimum group needed"]), new("guidingMethod", "Guiding method", Options: ["Fully guided", "Partially guided", "Driver-guide", "Audio guide", "Self-guided"]),
        ],
        [InventoryCategory.Sightseeing] =
        [
            new("duration", "Duration", Options: ["Half day", "Full day", "Multi-day"]), new("pickupPoint", "Pickup point"),
            new("vehicleType", "Vehicle"), new("tourType", "Tour type", Options: ["Private", "Shared (SIC)"]), new("guideLanguage", "Guide language"),
            new("themes", "Themes"), new("departureType", "Departure type", Options: ["Guaranteed", "On request", "Minimum group needed"]), new("guidingMethod", "Guiding method", Options: ["Fully guided", "Partially guided", "Driver-guide", "Audio guide", "Self-guided"]),
            new("physicalLevel", "Physical level", Options: ["Relaxed", "Easy", "Moderate", "Challenging", "Strenuous"]), new("ageLimit", "Age requirement"),
        ],
        [InventoryCategory.Helicopter] =
        [
            new("operator", "Operator", true), new("helipad", "Helipad"),
            new("tripType", "Trip type", Options: ["One way", "Round trip", "Joy ride", "Charter"]), new("flightDuration", "Flight duration"), new("weightLimit", "Weight limit"),
            new("privatePrice", "Private flight price (whole helicopter)"), new("privateSeats", "Private flight: up to persons"),
        ],
        [InventoryCategory.Cruise] =
        [
            new("cruiseLine", "Cruise line", true), new("shipName", "Ship name"),
            new("cabinType", "Cabin type", Options: ["Interior", "Ocean View", "Balcony", "Suite"]), new("nights", "Nights"), new("ports", "Ports of call"),
        ],
        [InventoryCategory.Event] =
        [
            new("eventType", "Event type", Options: ["Concert", "Comedy", "Theatre", "Conference", "Sports", "Festival", "Workshop", "Exhibition", "Party", "Other"]),
            new("venue", "Venue"), new("language", "Language"), new("ageLimit", "Age limit"), new("duration", "Duration"),
            // Sports events (26 Nov 2026, Sports Events 365): optional, so agencies' own sports events filter like the live ones in Search → Events.
            new("sport", "Sport", Options: ["Football", "Cricket", "Tennis", "Formula 1", "Motorsport", "Rugby", "Basketball", "Golf", "Athletics", "Boxing / MMA", "Horse racing", "Other"]),
            new("tournament", "Tournament / competition"), new("homeTeam", "Home team / player"), new("awayTeam", "Away team / player"),
        ],
        [InventoryCategory.Insurance] =
        [
            new("insurer", "Insurer", true), new("planType", "Plan type", Options: ["Single trip", "Annual multi-trip", "Student", "Senior citizen", "Domestic"]),
            new("region", "Region", Options: ["Asia (excl. Japan)", "Worldwide excl. USA / Canada", "Worldwide incl. USA / Canada", "Schengen", "Domestic (India)", "UAE / GCC"]),
            new("sumInsured", "Sum insured"), new("coverHighlights", "Cover highlights"), new("policyWording", "Policy wording link"), new("claimContact", "Claim contact"),
        ],
        [InventoryCategory.Rail] =
        [
            new("operator", "Rail pass / operator", true), new("passType", "Pass type", Options: ["Global pass", "One country pass", "Regional pass", "Point-to-point ticket", "Seat reservation", "Scenic train"]),
            new("countries", "Countries"), new("travelClass", "Class", Options: ["1st class", "2nd class", "Both"]), new("passFormat", "Pass format", Options: ["Mobile pass", "Paper pass", "E-ticket"]),
            new("validity", "Validity"),
        ],
        [InventoryCategory.Charter] =
        [
            new("charterType", "Charter type", true, Options: ["Private jet", "Turboprop", "Group charter flight", "Helicopter", "Yacht", "Catamaran", "Boat / dhow", "Speedboat", "Coach / bus", "Mini coach / tempo traveller", "Car with driver"]),
            new("operator", "Operator"), new("model", "Aircraft / vessel / vehicle"), new("capacity", "Seats / guests"), new("crew", "Crew / driver"),
            new("inclusions", "Included"), new("cancellation", "Cancellation"),
        ],
        // Airport services (26 Nov 2026): meet & greet / fast track / VIP; the listing's origin is the airport ("Dubai (DXB)").
        [InventoryCategory.AirportService] =
        [
            new("serviceType", "Service for", true, Options: ["Arrival", "Departure", "Transit", "Arrival & Departure"]),
            new("serviceLevel", "Service", Options: ["Meet & greet", "Fast track", "VIP / lounge", "Porter only"]),
            new("terminal", "Terminal"), new("includes", "What's included"), new("meetingPoint", "Meeting point"), new("duration", "Duration"),
            new("maxLuggage", "Bags included"), new("languages", "Languages"),
        ],
        [InventoryCategory.Mice] =
        [
            new("miceType", "MICE type", true, Options: ["Conference", "Meeting / offsite", "Incentive trip", "Exhibition / trade show", "Product launch", "Gala dinner / awards", "Team building", "Dealer meet"]),
            new("venue", "Venue / hotel"), new("hallCapacity", "Hall capacity"), new("hallSetup", "Hall set-up", Options: ["Theatre", "Classroom", "Cluster", "U-shape", "Boardroom", "Banquet", "Cocktail"]),
            new("av", "AV / stage", Options: ["Included", "On request", "Not included"]), new("rooms", "Rooms included"), new("duration", "Duration"),
        ],
    };

    public static readonly Dictionary<InventoryCategory, string> DefaultUnits = new()
    {
        [InventoryCategory.Airline] = "seat",
        [InventoryCategory.Hotel] = "room",
        [InventoryCategory.Holidays] = "pax",
        [InventoryCategory.Bus] = "seat",
        [InventoryCategory.Car] = "vehicle",
        [InventoryCategory.Visa] = "application",
        [InventoryCategory.Activity] = "pax",
        [InventoryCategory.Sightseeing] = "pax",
        [InventoryCategory.Helicopter] = "seat",
        [InventoryCategory.Cruise] = "cabin",
        [InventoryCategory.Event] = "ticket",
        [InventoryCategory.Insurance] = "traveller",
        [InventoryCategory.Rail] = "pass",
        [InventoryCategory.Charter] = "charter",
        [InventoryCategory.Mice] = "delegate",
        [InventoryCategory.AirportService] = "pax",
    };
}
