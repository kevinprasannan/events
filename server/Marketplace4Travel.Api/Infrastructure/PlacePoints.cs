namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>
/// Pickup / drop points with map positions: cities, airports, railway stations, bus stands and popular areas. Used by the place
/// drop-downs (transfers, packages) and the free distance estimate (straight line × road factor) when Google Maps is not switched on.
/// Coordinates are approximate (city / area centre), good enough for a price estimate.
/// </summary>
public static partial class Places
{
    public record PointDto(string Name, string Kind, string City, string? State, string Country, double Lat, double Lng, string? Code = null);

    // City centres (lat, lng). Cities without a position can still be chosen; they just get no km estimate.
    private static readonly Dictionary<string, (double, double)> CityAt = new(StringComparer.OrdinalIgnoreCase)
    {
        // India
        ["New Delhi"] = (28.61, 77.21), ["Delhi"] = (28.66, 77.23), ["Mumbai"] = (19.08, 72.88), ["Navi Mumbai"] = (19.03, 73.03), ["Thane"] = (19.22, 72.98), ["Bengaluru"] = (12.97, 77.59),
        ["Chennai"] = (13.08, 80.27), ["Kolkata"] = (22.57, 88.36), ["Hyderabad"] = (17.39, 78.49), ["Secunderabad"] = (17.44, 78.5), ["Pune"] = (18.52, 73.86), ["Ahmedabad"] = (23.02, 72.57),
        ["Jaipur"] = (26.91, 75.79), ["Lucknow"] = (26.85, 80.95), ["Kanpur"] = (26.45, 80.33), ["Nagpur"] = (21.15, 79.09), ["Indore"] = (22.72, 75.86), ["Bhopal"] = (23.26, 77.41),
        ["Patna"] = (25.59, 85.14), ["Surat"] = (21.17, 72.83), ["Vadodara"] = (22.31, 73.18), ["Rajkot"] = (22.3, 70.8), ["Gandhinagar"] = (23.22, 72.65), ["Goa"] = (15.5, 73.83),
        ["Panaji"] = (15.49, 73.83), ["Margao"] = (15.27, 73.96), ["Calangute"] = (15.54, 73.76), ["Vasco da Gama"] = (15.4, 73.81), ["Mapusa"] = (15.59, 73.81), ["Kochi"] = (9.93, 76.27),
        ["Thiruvananthapuram"] = (8.52, 76.94), ["Kozhikode"] = (11.26, 75.78), ["Thrissur"] = (10.53, 76.21), ["Munnar"] = (10.09, 77.06), ["Alleppey"] = (9.5, 76.34), ["Kumarakom"] = (9.62, 76.43),
        ["Wayanad"] = (11.69, 76.08), ["Varkala"] = (8.73, 76.71), ["Thekkady"] = (9.6, 77.16), ["Kovalam"] = (8.4, 76.98), ["Coimbatore"] = (11.02, 76.96), ["Madurai"] = (9.93, 78.12),
        ["Tiruchirappalli"] = (10.79, 78.7), ["Ooty"] = (11.41, 76.7), ["Kodaikanal"] = (10.24, 77.49), ["Mahabalipuram"] = (12.62, 80.19), ["Rameswaram"] = (9.29, 79.31), ["Kanyakumari"] = (8.08, 77.54),
        ["Salem"] = (11.66, 78.15), ["Pondicherry"] = (11.94, 79.81), ["Mysuru"] = (12.3, 76.64), ["Mangaluru"] = (12.91, 74.86), ["Coorg"] = (12.42, 75.74), ["Hampi"] = (15.34, 76.46),
        ["Hubballi"] = (15.36, 75.12), ["Chikmagalur"] = (13.32, 75.77), ["Gokarna"] = (14.55, 74.32), ["Visakhapatnam"] = (17.69, 83.22), ["Vijayawada"] = (16.51, 80.65), ["Tirupati"] = (13.63, 79.42),
        ["Guntur"] = (16.31, 80.44), ["Nellore"] = (14.44, 79.99), ["Warangal"] = (17.97, 79.59), ["Bhubaneswar"] = (20.3, 85.82), ["Puri"] = (19.81, 85.83), ["Cuttack"] = (20.46, 85.88),
        ["Konark"] = (19.89, 86.09), ["Guwahati"] = (26.14, 91.74), ["Dibrugarh"] = (27.47, 94.91), ["Jorhat"] = (26.75, 94.2), ["Silchar"] = (24.83, 92.78), ["Shillong"] = (25.58, 91.89),
        ["Cherrapunji"] = (25.27, 91.73), ["Gangtok"] = (27.33, 88.61), ["Pelling"] = (27.3, 88.24), ["Darjeeling"] = (27.04, 88.26), ["Siliguri"] = (26.73, 88.4), ["Digha"] = (21.63, 87.51),
        ["Chandigarh"] = (30.73, 76.78), ["Amritsar"] = (31.63, 74.87), ["Ludhiana"] = (30.9, 75.86), ["Jalandhar"] = (31.33, 75.58), ["Patiala"] = (30.34, 76.39), ["Dehradun"] = (30.32, 78.03),
        ["Rishikesh"] = (30.09, 78.27), ["Haridwar"] = (29.95, 78.16), ["Nainital"] = (29.38, 79.46), ["Mussoorie"] = (30.46, 78.07), ["Kedarnath"] = (30.74, 79.07), ["Badrinath"] = (30.74, 79.49),
        ["Phata"] = (30.58, 79.05), ["Jim Corbett"] = (29.53, 78.77), ["Shimla"] = (31.1, 77.17), ["Manali"] = (32.24, 77.19), ["Dharamshala"] = (32.22, 76.32), ["Dalhousie"] = (32.54, 75.97),
        ["Kullu"] = (31.96, 77.11), ["Kasauli"] = (30.9, 76.96), ["Srinagar"] = (34.08, 74.8), ["Jammu"] = (32.73, 74.86), ["Gulmarg"] = (34.05, 74.38), ["Pahalgam"] = (34.02, 75.32),
        ["Katra"] = (32.99, 74.93), ["Leh"] = (34.15, 77.58), ["Kargil"] = (34.56, 76.13), ["Varanasi"] = (25.32, 82.97), ["Agra"] = (27.18, 78.01), ["Noida"] = (28.54, 77.39),
        ["Ghaziabad"] = (28.67, 77.45), ["Prayagraj"] = (25.44, 81.85), ["Mathura"] = (27.49, 77.67), ["Ayodhya"] = (26.79, 82.2), ["Gurugram"] = (28.46, 77.03), ["Faridabad"] = (28.41, 77.32),
        ["Panipat"] = (29.39, 76.97), ["Ambala"] = (30.38, 76.78), ["Udaipur"] = (24.59, 73.71), ["Jodhpur"] = (26.24, 73.02), ["Jaisalmer"] = (26.92, 70.91), ["Pushkar"] = (26.49, 74.55),
        ["Ajmer"] = (26.45, 74.64), ["Mount Abu"] = (24.59, 72.71), ["Bikaner"] = (28.02, 73.31), ["Ranthambore"] = (26.02, 76.5), ["Raipur"] = (21.25, 81.63), ["Bilaspur"] = (22.08, 82.15),
        ["Ranchi"] = (23.34, 85.31), ["Jamshedpur"] = (22.8, 86.2), ["Dhanbad"] = (23.8, 86.43), ["Gaya"] = (24.8, 85.0), ["Bodh Gaya"] = (24.7, 84.99), ["Muzaffarpur"] = (26.12, 85.39),
        ["Gwalior"] = (26.22, 78.18), ["Jabalpur"] = (23.18, 79.99), ["Ujjain"] = (23.18, 75.78), ["Khajuraho"] = (24.85, 79.93), ["Pachmarhi"] = (22.47, 78.43), ["Nashik"] = (19.99, 73.79),
        ["Aurangabad"] = (19.88, 75.34), ["Lonavala"] = (18.75, 73.41), ["Mahabaleshwar"] = (17.92, 73.66), ["Shirdi"] = (19.77, 74.48), ["Dwarka"] = (22.24, 68.97), ["Somnath"] = (20.89, 70.4),
        ["Kutch"] = (23.25, 69.67), ["Port Blair"] = (11.62, 92.73), ["Havelock Island"] = (11.97, 92.99), ["Itanagar"] = (27.08, 93.61), ["Tawang"] = (27.59, 91.86), ["Imphal"] = (24.82, 93.94),
        ["Aizawl"] = (23.73, 92.72), ["Kohima"] = (25.67, 94.11), ["Dimapur"] = (25.91, 93.73), ["Agartala"] = (23.83, 91.29), ["Daman"] = (20.4, 72.83), ["Diu"] = (20.71, 70.98),
        ["Silvassa"] = (20.27, 73.01), ["Kavaratti"] = (10.57, 72.64), ["Agatti"] = (10.86, 72.19), ["Bagdogra"] = (26.68, 88.32),
        // UAE and the Gulf
        ["Dubai"] = (25.2, 55.27), ["Deira"] = (25.27, 55.31), ["Bur Dubai"] = (25.25, 55.29), ["Jebel Ali"] = (25.0, 55.06), ["Abu Dhabi"] = (24.45, 54.38), ["Al Ain"] = (24.21, 55.74),
        ["Sharjah"] = (25.35, 55.42), ["Ajman"] = (25.41, 55.51), ["Ras Al Khaimah"] = (25.79, 55.94), ["Fujairah"] = (25.13, 56.33), ["Umm Al Quwain"] = (25.56, 55.55),
        ["Muscat"] = (23.59, 58.41), ["Doha"] = (25.29, 51.53), ["Riyadh"] = (24.71, 46.68), ["Jeddah"] = (21.49, 39.19), ["Makkah"] = (21.42, 39.83), ["Madinah"] = (24.47, 39.61),
        ["Manama"] = (26.23, 50.59), ["Kuwait"] = (29.38, 47.99),
        // United States
        ["New York"] = (40.71, -74.01), ["Buffalo"] = (42.89, -78.88), ["Los Angeles"] = (34.05, -118.24), ["San Francisco"] = (37.77, -122.42), ["San Diego"] = (32.72, -117.16), ["San Jose"] = (37.34, -121.89),
        ["Sacramento"] = (38.58, -121.49), ["Chicago"] = (41.88, -87.63), ["Houston"] = (29.76, -95.37), ["Dallas"] = (32.78, -96.8), ["Austin"] = (30.27, -97.74), ["San Antonio"] = (29.42, -98.49),
        ["Miami"] = (25.76, -80.19), ["Orlando"] = (28.54, -81.38), ["Tampa"] = (27.95, -82.46), ["Jacksonville"] = (30.33, -81.66), ["Seattle"] = (47.61, -122.33), ["Boston"] = (42.36, -71.06),
        ["Washington"] = (38.91, -77.04), ["Atlanta"] = (33.75, -84.39), ["Las Vegas"] = (36.17, -115.14), ["Reno"] = (39.53, -119.81), ["Phoenix"] = (33.45, -112.07), ["Tucson"] = (32.22, -110.97),
        ["Denver"] = (39.74, -104.99), ["New Jersey"] = (40.06, -74.41), ["Edison"] = (40.52, -74.41), ["Jersey City"] = (40.73, -74.08), ["Newark"] = (40.74, -74.17), ["Philadelphia"] = (39.95, -75.17),
        ["Pittsburgh"] = (40.44, -80.0), ["Detroit"] = (42.33, -83.05), ["Honolulu"] = (21.31, -157.86), ["New Orleans"] = (29.95, -90.07), ["Nashville"] = (36.16, -86.78), ["Charlotte"] = (35.23, -80.84),
        ["Minneapolis"] = (44.98, -93.27), ["St. Louis"] = (38.63, -90.2), ["Salt Lake City"] = (40.76, -111.89), ["Portland"] = (45.52, -122.68), ["Baltimore"] = (39.29, -76.61), ["Indianapolis"] = (39.77, -86.16),
        // Elsewhere
        ["London"] = (51.51, -0.13), ["Manchester"] = (53.48, -2.24), ["Edinburgh"] = (55.95, -3.19), ["Singapore"] = (1.35, 103.82), ["Kuala Lumpur"] = (3.14, 101.69), ["Langkawi"] = (6.35, 99.8),
        ["Penang"] = (5.41, 100.33), ["Bangkok"] = (13.76, 100.5), ["Phuket"] = (7.88, 98.39), ["Pattaya"] = (12.93, 100.88), ["Krabi"] = (8.09, 98.91), ["Colombo"] = (6.93, 79.86), ["Kandy"] = (7.29, 80.63),
        ["Kathmandu"] = (27.72, 85.32), ["Pokhara"] = (28.21, 83.99), ["Thimphu"] = (27.47, 89.64), ["Paro"] = (27.43, 89.41), ["Dhaka"] = (23.81, 90.41), ["Chittagong"] = (22.36, 91.78), ["Male"] = (4.18, 73.51),
        ["Toronto"] = (43.65, -79.38), ["Vancouver"] = (49.28, -123.12), ["Montreal"] = (45.5, -73.57), ["Calgary"] = (51.05, -114.07), ["Sydney"] = (-33.87, 151.21), ["Melbourne"] = (-37.81, 144.96),
        ["Brisbane"] = (-27.47, 153.03), ["Perth"] = (-31.95, 115.86), ["Gold Coast"] = (-28.02, 153.4), ["Paris"] = (48.86, 2.35), ["Nice"] = (43.7, 7.27), ["Bali"] = (-8.4, 115.19), ["Jakarta"] = (-6.21, 106.85),
        ["Berlin"] = (52.52, 13.4), ["Frankfurt"] = (50.11, 8.68), ["Munich"] = (48.14, 11.58), ["Rome"] = (41.9, 12.5), ["Venice"] = (45.44, 12.32), ["Milan"] = (45.46, 9.19), ["Madrid"] = (40.42, -3.7),
        ["Barcelona"] = (41.39, 2.17), ["Zurich"] = (47.38, 8.54), ["Geneva"] = (46.2, 6.14), ["Interlaken"] = (46.69, 7.86), ["Tokyo"] = (35.68, 139.69), ["Osaka"] = (34.69, 135.5), ["Kyoto"] = (35.01, 135.77),
        ["Istanbul"] = (41.01, 28.98), ["Cappadocia"] = (38.64, 34.83), ["Cairo"] = (30.04, 31.24), ["Sharm El Sheikh"] = (27.92, 34.33), ["Hanoi"] = (21.03, 105.85), ["Ho Chi Minh City"] = (10.82, 106.63), ["Da Nang"] = (16.05, 108.2),
        ["Bahrain"] = (26.07, 50.56), ["Malé"] = (4.18, 73.51),
    };

    // Kind, name, city, lat, lng, code
    private static readonly (string Kind, string Name, string City, double Lat, double Lng, string? Code)[] Hubs =
    [
        // Airports
        ("Airport", "Delhi Airport T1/T3 (DEL)", "New Delhi", 28.556, 77.1, "DEL"), ("Airport", "Mumbai Airport T2 (BOM)", "Mumbai", 19.097, 72.874, "BOM"), ("Airport", "Navi Mumbai Airport (NMI)", "Navi Mumbai", 18.99, 73.07, "NMI"),
        ("Airport", "Bengaluru Airport (BLR)", "Bengaluru", 13.199, 77.706, "BLR"), ("Airport", "Chennai Airport (MAA)", "Chennai", 12.994, 80.171, "MAA"), ("Airport", "Hyderabad Airport (HYD)", "Hyderabad", 17.24, 78.43, "HYD"),
        ("Airport", "Kolkata Airport (CCU)", "Kolkata", 22.655, 88.447, "CCU"), ("Airport", "Kochi Airport (COK)", "Kochi", 10.152, 76.402, "COK"), ("Airport", "Goa Dabolim Airport (GOI)", "Goa", 15.381, 73.831, "GOI"),
        ("Airport", "Goa Mopa Airport (GOX)", "Goa", 15.744, 73.861, "GOX"), ("Airport", "Ahmedabad Airport (AMD)", "Ahmedabad", 23.077, 72.635, "AMD"), ("Airport", "Pune Airport (PNQ)", "Pune", 18.582, 73.92, "PNQ"),
        ("Airport", "Jaipur Airport (JAI)", "Jaipur", 26.824, 75.812, "JAI"), ("Airport", "Lucknow Airport (LKO)", "Lucknow", 26.761, 80.889, "LKO"), ("Airport", "Trivandrum Airport (TRV)", "Thiruvananthapuram", 8.482, 76.92, "TRV"),
        ("Airport", "Calicut Airport (CCJ)", "Kozhikode", 11.137, 75.955, "CCJ"), ("Airport", "Chandigarh Airport (IXC)", "Chandigarh", 30.673, 76.788, "IXC"), ("Airport", "Amritsar Airport (ATQ)", "Amritsar", 31.71, 74.797, "ATQ"),
        ("Airport", "Srinagar Airport (SXR)", "Srinagar", 33.987, 74.774, "SXR"), ("Airport", "Bagdogra Airport (IXB)", "Siliguri", 26.681, 88.328, "IXB"), ("Airport", "Guwahati Airport (GAU)", "Guwahati", 26.106, 91.586, "GAU"),
        ("Airport", "Varanasi Airport (VNS)", "Varanasi", 25.452, 82.859, "VNS"), ("Airport", "Port Blair Airport (IXZ)", "Port Blair", 11.641, 92.73, "IXZ"), ("Airport", "Leh Airport (IXL)", "Leh", 34.136, 77.546, "IXL"),
        ("Airport", "Coimbatore Airport (CJB)", "Coimbatore", 11.03, 77.043, "CJB"), ("Airport", "Madurai Airport (IXM)", "Madurai", 9.835, 78.093, "IXM"), ("Airport", "Trichy Airport (TRZ)", "Tiruchirappalli", 10.765, 78.71, "TRZ"),
        ("Airport", "Mangaluru Airport (IXE)", "Mangaluru", 12.961, 74.89, "IXE"), ("Airport", "Nagpur Airport (NAG)", "Nagpur", 21.092, 79.047, "NAG"), ("Airport", "Bhubaneswar Airport (BBI)", "Bhubaneswar", 20.244, 85.818, "BBI"),
        ("Airport", "Patna Airport (PAT)", "Patna", 25.591, 85.088, "PAT"), ("Airport", "Udaipur Airport (UDR)", "Udaipur", 24.618, 73.896, "UDR"), ("Airport", "Dehradun Airport (DED)", "Dehradun", 30.19, 78.18, "DED"),
        ("Airport", "Ranchi Airport (IXR)", "Ranchi", 23.314, 85.322, "IXR"), ("Airport", "Visakhapatnam Airport (VTZ)", "Visakhapatnam", 17.721, 83.225, "VTZ"), ("Airport", "Indore Airport (IDR)", "Indore", 22.722, 75.801, "IDR"),
        ("Airport", "Jodhpur Airport (JDH)", "Jodhpur", 26.251, 73.049, "JDH"), ("Airport", "Agra Airport (AGR)", "Agra", 27.157, 77.961, "AGR"), ("Airport", "Tirupati Airport (TIR)", "Tirupati", 13.632, 79.543, "TIR"),
        ("Airport", "Dubai Airport T1/T3 (DXB)", "Dubai", 25.253, 55.365, "DXB"), ("Airport", "Dubai Al Maktoum Airport (DWC)", "Dubai", 24.896, 55.161, "DWC"), ("Airport", "Abu Dhabi Airport (AUH)", "Abu Dhabi", 24.433, 54.651, "AUH"),
        ("Airport", "Sharjah Airport (SHJ)", "Sharjah", 25.329, 55.517, "SHJ"), ("Airport", "Ras Al Khaimah Airport (RKT)", "Ras Al Khaimah", 25.613, 55.939, "RKT"), ("Airport", "Doha Airport (DOH)", "Doha", 25.273, 51.608, "DOH"),
        ("Airport", "Muscat Airport (MCT)", "Muscat", 23.593, 58.284, "MCT"), ("Airport", "Singapore Changi (SIN)", "Singapore", 1.364, 103.991, "SIN"), ("Airport", "Bangkok Suvarnabhumi (BKK)", "Bangkok", 13.69, 100.75, "BKK"),
        ("Airport", "Bangkok Don Mueang (DMK)", "Bangkok", 13.913, 100.607, "DMK"), ("Airport", "Phuket Airport (HKT)", "Phuket", 8.113, 98.317, "HKT"), ("Airport", "Kuala Lumpur Airport (KUL)", "Kuala Lumpur", 2.746, 101.71, "KUL"),
        ("Airport", "Colombo Airport (CMB)", "Colombo", 7.18, 79.884, "CMB"), ("Airport", "Kathmandu Airport (KTM)", "Kathmandu", 27.697, 85.359, "KTM"), ("Airport", "Malé Velana Airport (MLE)", "Male", 4.192, 73.529, "MLE"),
        ("Airport", "Bali Airport (DPS)", "Bali", -8.748, 115.167, "DPS"), ("Airport", "London Heathrow (LHR)", "London", 51.47, -0.454, "LHR"), ("Airport", "London Gatwick (LGW)", "London", 51.153, -0.182, "LGW"),
        ("Airport", "New York JFK (JFK)", "New York", 40.641, -73.778, "JFK"), ("Airport", "New York LaGuardia (LGA)", "New York", 40.777, -73.874, "LGA"), ("Airport", "Newark Airport (EWR)", "Newark", 40.69, -74.174, "EWR"),
        ("Airport", "Los Angeles Airport (LAX)", "Los Angeles", 33.942, -118.408, "LAX"), ("Airport", "San Francisco Airport (SFO)", "San Francisco", 37.621, -122.379, "SFO"), ("Airport", "Chicago O'Hare (ORD)", "Chicago", 41.974, -87.907, "ORD"),
        ("Airport", "Houston Airport (IAH)", "Houston", 29.99, -95.336, "IAH"), ("Airport", "Dallas Fort Worth (DFW)", "Dallas", 32.899, -97.04, "DFW"), ("Airport", "Miami Airport (MIA)", "Miami", 25.795, -80.287, "MIA"),
        ("Airport", "Atlanta Airport (ATL)", "Atlanta", 33.641, -84.428, "ATL"), ("Airport", "Seattle Airport (SEA)", "Seattle", 47.45, -122.309, "SEA"), ("Airport", "Boston Logan (BOS)", "Boston", 42.366, -71.01, "BOS"),
        ("Airport", "Washington Dulles (IAD)", "Washington", 38.953, -77.456, "IAD"), ("Airport", "Las Vegas Airport (LAS)", "Las Vegas", 36.084, -115.154, "LAS"), ("Airport", "Orlando Airport (MCO)", "Orlando", 28.431, -81.308, "MCO"),
        // Railway stations
        ("Railway", "New Delhi Railway Station (NDLS)", "New Delhi", 28.643, 77.219, "NDLS"), ("Railway", "Hazrat Nizamuddin Station (NZM)", "New Delhi", 28.589, 77.253, "NZM"), ("Railway", "Old Delhi Station (DLI)", "Delhi", 28.661, 77.228, "DLI"),
        ("Railway", "Mumbai CSMT Station (CSMT)", "Mumbai", 18.94, 72.835, "CSMT"), ("Railway", "Mumbai Central Station (MMCT)", "Mumbai", 18.969, 72.819, "MMCT"), ("Railway", "Lokmanya Tilak Terminus (LTT)", "Mumbai", 19.069, 72.89, "LTT"),
        ("Railway", "Bandra Terminus (BDTS)", "Mumbai", 19.062, 72.84, "BDTS"), ("Railway", "Bengaluru City Station (SBC)", "Bengaluru", 12.978, 77.569, "SBC"), ("Railway", "Yesvantpur Station (YPR)", "Bengaluru", 13.023, 77.551, "YPR"),
        ("Railway", "Chennai Central Station (MAS)", "Chennai", 13.083, 80.275, "MAS"), ("Railway", "Chennai Egmore Station (MS)", "Chennai", 13.078, 80.261, "MS"), ("Railway", "Howrah Station (HWH)", "Kolkata", 22.583, 88.343, "HWH"),
        ("Railway", "Sealdah Station (SDAH)", "Kolkata", 22.567, 88.37, "SDAH"), ("Railway", "Secunderabad Station (SC)", "Hyderabad", 17.434, 78.501, "SC"), ("Railway", "Pune Station (PUNE)", "Pune", 18.529, 73.874, "PUNE"),
        ("Railway", "Ahmedabad Station (ADI)", "Ahmedabad", 23.026, 72.601, "ADI"), ("Railway", "Jaipur Station (JP)", "Jaipur", 26.92, 75.788, "JP"), ("Railway", "Ernakulam Junction (ERS)", "Kochi", 9.969, 76.29, "ERS"),
        ("Railway", "Trivandrum Central (TVC)", "Thiruvananthapuram", 8.487, 76.952, "TVC"), ("Railway", "Madgaon Station (MAO)", "Goa", 15.268, 73.972, "MAO"), ("Railway", "Thivim Station (THVM)", "Goa", 15.62, 73.87, "THVM"),
        ("Railway", "Lucknow Charbagh (LKO)", "Lucknow", 26.832, 80.922, "LKO-R"), ("Railway", "Varanasi Junction (BSB)", "Varanasi", 25.327, 82.987, "BSB"), ("Railway", "Agra Cantt (AGC)", "Agra", 27.158, 77.991, "AGC"),
        ("Railway", "Haridwar Station (HW)", "Haridwar", 29.947, 78.161, "HW"), ("Railway", "Dehradun Station (DDN)", "Dehradun", 30.315, 78.033, "DDN"), ("Railway", "Coimbatore Junction (CBE)", "Coimbatore", 10.996, 76.967, "CBE"),
        ("Railway", "Madurai Junction (MDU)", "Madurai", 9.919, 78.11, "MDU"), ("Railway", "Mysuru Station (MYS)", "Mysuru", 12.316, 76.645, "MYS"), ("Railway", "Mangaluru Central (MAQ)", "Mangaluru", 12.864, 74.843, "MAQ"),
        ("Railway", "Kozhikode Station (CLT)", "Kozhikode", 11.247, 75.781, "CLT"), ("Railway", "Thrissur Station (TCR)", "Thrissur", 10.515, 76.21, "TCR"), ("Railway", "Jammu Tawi (JAT)", "Jammu", 32.706, 74.88, "JAT"),
        ("Railway", "Katra Station (SVDK)", "Katra", 32.98, 74.94, "SVDK"), ("Railway", "Amritsar Junction (ASR)", "Amritsar", 31.633, 74.866, "ASR"), ("Railway", "Chandigarh Station (CDG)", "Chandigarh", 30.704, 76.82, "CDG"),
        ("Railway", "New Jalpaiguri (NJP)", "Siliguri", 26.683, 88.442, "NJP"), ("Railway", "Guwahati Station (GHY)", "Guwahati", 26.181, 91.751, "GHY"), ("Railway", "Bhubaneswar Station (BBS)", "Bhubaneswar", 20.268, 85.843, "BBS"),
        ("Railway", "Puri Station (PURI)", "Puri", 19.81, 85.838, "PURI"), ("Railway", "Patna Junction (PNBE)", "Patna", 25.603, 85.137, "PNBE"), ("Railway", "Udaipur City (UDZ)", "Udaipur", 24.57, 73.7, "UDZ"),
        ("Railway", "Jodhpur Junction (JU)", "Jodhpur", 26.284, 73.022, "JU"), ("Railway", "Tirupati Station (TPTY)", "Tirupati", 13.628, 79.419, "TPTY"), ("Railway", "Visakhapatnam Station (VSKP)", "Visakhapatnam", 17.722, 83.29, "VSKP"),
        ("Railway", "Vijayawada Junction (BZA)", "Vijayawada", 16.518, 80.618, "BZA"), ("Railway", "Nagpur Station (NGP)", "Nagpur", 21.152, 79.088, "NGP"), ("Railway", "Bhopal Junction (BPL)", "Bhopal", 23.267, 77.413, "BPL"),
        // Bus stands
        ("Bus", "Delhi ISBT Kashmere Gate", "Delhi", 28.668, 77.228, null), ("Bus", "Mumbai Central Bus Depot", "Mumbai", 18.97, 72.82, null), ("Bus", "Bengaluru Majestic (Kempegowda Bus Station)", "Bengaluru", 12.977, 77.572, null),
        ("Bus", "Chennai CMBT Koyambedu", "Chennai", 13.068, 80.205, null), ("Bus", "Hyderabad MGBS", "Hyderabad", 17.378, 78.484, null), ("Bus", "Panaji Kadamba Bus Stand", "Goa", 15.497, 73.832, null),
        ("Bus", "Kochi Vyttila Mobility Hub", "Kochi", 9.968, 76.32, null), ("Bus", "Pune Swargate Bus Stand", "Pune", 18.501, 73.858, null), ("Bus", "Jaipur Sindhi Camp", "Jaipur", 26.923, 75.8, null),
        ("Bus", "Dubai Al Ghubaiba Bus Station", "Dubai", 25.263, 55.288, null), ("Bus", "Abu Dhabi Central Bus Station", "Abu Dhabi", 24.47, 54.37, null),
        // Popular areas (hotels, beaches, business districts)
        ("Area", "Calangute", "Goa", 15.544, 73.755, null), ("Area", "Baga", "Goa", 15.556, 73.752, null), ("Area", "Candolim", "Goa", 15.518, 73.762, null), ("Area", "Anjuna", "Goa", 15.574, 73.741, null),
        ("Area", "Vagator", "Goa", 15.598, 73.744, null), ("Area", "Arambol", "Goa", 15.687, 73.704, null), ("Area", "Panaji city", "Goa", 15.496, 73.827, null), ("Area", "Colva", "Goa", 15.279, 73.922, null),
        ("Area", "Benaulim", "Goa", 15.252, 73.928, null), ("Area", "Palolem", "Goa", 15.01, 74.023, null), ("Area", "Morjim", "Goa", 15.63, 73.737, null), ("Area", "Dona Paula", "Goa", 15.454, 73.807, null),
        ("Area", "Colaba", "Mumbai", 18.907, 72.814, null), ("Area", "Nariman Point", "Mumbai", 18.926, 72.823, null), ("Area", "Lower Parel", "Mumbai", 18.996, 72.83, null), ("Area", "Bandra", "Mumbai", 19.059, 72.83, null),
        ("Area", "Juhu", "Mumbai", 19.107, 72.827, null), ("Area", "Andheri", "Mumbai", 19.119, 72.847, null), ("Area", "Powai", "Mumbai", 19.118, 72.906, null), ("Area", "Vashi", "Navi Mumbai", 19.077, 73.0, null),
        ("Area", "Connaught Place", "New Delhi", 28.632, 77.219, null), ("Area", "Paharganj", "New Delhi", 28.645, 77.212, null), ("Area", "Aerocity", "New Delhi", 28.549, 77.12, null), ("Area", "Karol Bagh", "New Delhi", 28.652, 77.19, null),
        ("Area", "Chanakyapuri", "New Delhi", 28.597, 77.188, null), ("Area", "Cyber City", "Gurugram", 28.495, 77.089, null), ("Area", "Noida Sector 18", "Noida", 28.57, 77.321, null),
        ("Area", "MG Road", "Bengaluru", 12.975, 77.606, null), ("Area", "Whitefield", "Bengaluru", 12.97, 77.75, null), ("Area", "Electronic City", "Bengaluru", 12.845, 77.66, null), ("Area", "Koramangala", "Bengaluru", 12.935, 77.624, null),
        ("Area", "Indiranagar", "Bengaluru", 12.978, 77.641, null), ("Area", "Hebbal", "Bengaluru", 13.035, 77.597, null), ("Area", "T Nagar", "Chennai", 13.042, 80.234, null), ("Area", "OMR IT Corridor", "Chennai", 12.9, 80.228, null),
        ("Area", "Mylapore", "Chennai", 13.034, 80.268, null), ("Area", "Guindy", "Chennai", 13.007, 80.22, null), ("Area", "Hitech City", "Hyderabad", 17.445, 78.377, null), ("Area", "Banjara Hills", "Hyderabad", 17.415, 78.437, null),
        ("Area", "Gachibowli", "Hyderabad", 17.44, 78.349, null), ("Area", "Park Street", "Kolkata", 22.553, 88.352, null), ("Area", "Salt Lake", "Kolkata", 22.58, 88.415, null), ("Area", "New Town", "Kolkata", 22.592, 88.484, null),
        ("Area", "Fort Kochi", "Kochi", 9.965, 76.242, null), ("Area", "Marine Drive Kochi", "Kochi", 9.977, 76.276, null), ("Area", "Kakkanad", "Kochi", 10.016, 76.341, null), ("Area", "Edappally", "Kochi", 10.025, 76.308, null),
        ("Area", "Kovalam Beach", "Thiruvananthapuram", 8.4, 76.978, null), ("Area", "Varkala Cliff", "Varkala", 8.735, 76.703, null), ("Area", "Munnar town", "Munnar", 10.089, 77.06, null), ("Area", "Alleppey houseboat point", "Alleppey", 9.497, 76.338, null),
        ("Area", "Koregaon Park", "Pune", 18.536, 73.894, null), ("Area", "Hinjewadi", "Pune", 18.59, 73.738, null), ("Area", "MI Road", "Jaipur", 26.916, 75.808, null), ("Area", "Amer Fort", "Jaipur", 26.985, 75.851, null),
        ("Area", "Lake Pichola", "Udaipur", 24.572, 73.679, null), ("Area", "Mall Road Shimla", "Shimla", 31.104, 77.173, null), ("Area", "Old Manali", "Manali", 32.257, 77.18, null), ("Area", "Dal Lake", "Srinagar", 34.112, 74.861, null),
        ("Area", "Laxman Jhula", "Rishikesh", 30.126, 78.33, null), ("Area", "Taj Mahal", "Agra", 27.175, 78.042, null), ("Area", "Dashashwamedh Ghat", "Varanasi", 25.307, 83.011, null), ("Area", "Mall Road Darjeeling", "Darjeeling", 27.042, 88.266, null),
        ("Area", "MG Marg Gangtok", "Gangtok", 27.329, 88.613, null), ("Area", "Havelock Radhanagar Beach", "Havelock Island", 11.984, 92.951, null), ("Area", "White Town", "Pondicherry", 11.934, 79.836, null),
        ("Area", "Downtown Dubai", "Dubai", 25.197, 55.274, null), ("Area", "Dubai Marina", "Dubai", 25.08, 55.14, null), ("Area", "JBR", "Dubai", 25.078, 55.133, null), ("Area", "Palm Jumeirah", "Dubai", 25.112, 55.139, null),
        ("Area", "Deira", "Dubai", 25.271, 55.307, null), ("Area", "Bur Dubai", "Dubai", 25.254, 55.296, null), ("Area", "Al Barsha", "Dubai", 25.112, 55.198, null), ("Area", "Business Bay", "Dubai", 25.186, 55.262, null),
        ("Area", "Jumeirah Beach", "Dubai", 25.205, 55.238, null), ("Area", "Dubai Creek Harbour", "Dubai", 25.205, 55.345, null), ("Area", "Corniche Abu Dhabi", "Abu Dhabi", 24.475, 54.33, null), ("Area", "Yas Island", "Abu Dhabi", 24.488, 54.608, null),
        ("Area", "Saadiyat Island", "Abu Dhabi", 24.545, 54.433, null), ("Area", "Al Majaz", "Sharjah", 25.326, 55.384, null), ("Area", "Times Square", "New York", 40.758, -73.985, null), ("Area", "Midtown Manhattan", "New York", 40.754, -73.984, null),
        ("Area", "Downtown Manhattan", "New York", 40.708, -74.011, null), ("Area", "Jackson Heights", "New York", 40.756, -73.886, null), ("Area", "Edison Oak Tree Road", "Edison", 40.566, -74.335, null),
        ("Area", "Hollywood", "Los Angeles", 34.098, -118.329, null), ("Area", "Union Square", "San Francisco", 37.788, -122.407, null), ("Area", "The Strip", "Las Vegas", 36.115, -115.173, null),
        ("Area", "Orchard Road", "Singapore", 1.304, 103.832, null), ("Area", "Marina Bay", "Singapore", 1.283, 103.86, null), ("Area", "Sentosa", "Singapore", 1.249, 103.83, null),
        ("Area", "Sukhumvit", "Bangkok", 13.737, 100.56, null), ("Area", "Patong Beach", "Phuket", 7.896, 98.296, null), ("Area", "Kuta", "Bali", -8.718, 115.169, null), ("Area", "Ubud", "Bali", -8.507, 115.263, null),
        ("Area", "Seminyak", "Bali", -8.69, 115.168, null), ("Area", "Bukit Bintang", "Kuala Lumpur", 3.146, 101.711, null), ("Area", "Thamel", "Kathmandu", 27.715, 85.312, null), ("Area", "Westminster", "London", 51.499, -0.125, null),
    ];

    // Built on first use: static fields of a partial class across files have no guaranteed order (Tree lives in Places.cs).
    private static Dictionary<string, (string? State, string Country)>? _home;
    private static Dictionary<string, (string? State, string Country)> CityHome => _home ??= BuildHome();
    private static Dictionary<string, (string?, string)> BuildHome()
    {
        var d = new Dictionary<string, (string?, string)>(StringComparer.OrdinalIgnoreCase);
        foreach (var c in Tree)
        {
            foreach (var s in c.States) foreach (var city in s.Cities) d.TryAdd(city, (s.Name, c.Name));
            foreach (var city in c.Cities) d.TryAdd(city, (null, c.Name));
        }
        d.TryAdd("Navi Mumbai", ("Maharashtra", "India")); d.TryAdd("Bagdogra", ("West Bengal", "India")); d.TryAdd("Malé", (null, "Maldives"));
        return d;
    }

    /// <summary>Every point for the pickup / drop drop-downs: known cities first, then airports, stations, bus stands and areas.</summary>
    private static List<PointDto>? _points;
    public static List<PointDto> Points => _points ??= BuildPoints();
    private static List<PointDto> BuildPoints()
    {
        var list = new List<PointDto>();
        foreach (var (city, (lat, lng)) in CityAt)
            if (CityHome.TryGetValue(city, out var h)) list.Add(new PointDto(city, "City", city, h.State, h.Country, lat, lng));
        foreach (var x in Hubs)
        {
            var h = CityHome.TryGetValue(x.City, out var hh) ? hh : (null, "");
            list.Add(new PointDto(x.Name, x.Kind, x.City, h.Item1, h.Item2, x.Lat, x.Lng, x.Code));
        }
        return list;
    }
    private static Dictionary<string, PointDto>? _byName;
    private static Dictionary<string, PointDto> PointByName => _byName ??= Points.GroupBy(p => p.Name, StringComparer.OrdinalIgnoreCase).ToDictionary(g => g.Key, g => g.First(), StringComparer.OrdinalIgnoreCase);

    /// <summary>Finds a point for a typed or chosen place: exact name, airport / station code, "Area, City", an alias, or a known area / city named inside the text.</summary>
    public static PointDto? Find(string? text)
    {
        if (string.IsNullOrWhiteSpace(text)) return null;
        var pin = Pin(text);
        var found = FindText(pin != null ? StripPin(text) : text.Trim());
        // A dropped pin with no known name in its label: the nearest known place (for its city).
        return found ?? (pin is { } q ? Nearest(q.Lat, q.Lng) : null);
    }

    private static readonly System.Text.RegularExpressions.Regex PinRx = new(@"@\s*(-?\d{1,2}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)\s*$");
    /// <summary>A point dropped on the map: "Pinned near MG Road, Bengaluru @12.9716,77.5946" → its latitude and longitude.</summary>
    public static (double Lat, double Lng)? Pin(string? text)
    {
        if (string.IsNullOrWhiteSpace(text) || PinRx.Match(text) is not { Success: true } m) return null;
        var lat = double.Parse(m.Groups[1].Value, System.Globalization.CultureInfo.InvariantCulture);
        var lng = double.Parse(m.Groups[2].Value, System.Globalization.CultureInfo.InvariantCulture);
        return lat is >= -90 and <= 90 && lng is >= -180 and <= 180 ? (lat, lng) : null;
    }
    public static string StripPin(string text) => PinRx.Replace(text, "").Trim().TrimEnd(',').Trim();

    /// <summary>The nearest known place (airport, station, area or city) within maxKm (60 km by default).</summary>
    public static PointDto? Nearest(double lat, double lng, double maxKm = 60)
    {
        var best = Points.Select(p => (p, km: Km(lat, lng, p.Lat, p.Lng))).OrderBy(x => x.km).FirstOrDefault();
        return best.p != null && best.km <= maxKm ? best.p : null;
    }

    private static PointDto? FindText(string t)
    {
        if (string.IsNullOrWhiteSpace(t)) return null;
        if (PointByName.TryGetValue(t, out var p)) return p;
        if (Aliases.TryGetValue(t, out var a) && PointByName.TryGetValue(a, out p)) return p;
        var code = Points.FirstOrDefault(x => x.Code != null && x.Code.Equals(t, StringComparison.OrdinalIgnoreCase));
        if (code != null) return code;
        // "Goa Airport (GOI)", "New Delhi (DEL)": the code in brackets wins.
        if (System.Text.RegularExpressions.Regex.Match(t, @"\(([A-Za-z]{3,4})\)") is { Success: true } m
            && Points.FirstOrDefault(x => x.Code != null && x.Code.Equals(m.Groups[1].Value, StringComparison.OrdinalIgnoreCase)) is { } byCode) return byCode;
        var first = t.Split(',')[0].Trim();
        if (first != t && PointByName.TryGetValue(first, out p)) return p;
        // Longest known name contained in the text ("Hotel Sea View, Calangute, Goa" → Calangute).
        var low = t.ToLowerInvariant();
        return Points.Where(x => x.Name.Length >= 3 && System.Text.RegularExpressions.Regex.IsMatch(low, $@"\b{System.Text.RegularExpressions.Regex.Escape(x.Name.ToLowerInvariant())}\b"))
            .OrderBy(x => x.Kind == "City" ? 1 : 0).ThenByDescending(x => x.Name.Length).FirstOrDefault();
    }

    /// <summary>Straight-line distance in km.</summary>
    public static double Km(double lat1, double lng1, double lat2, double lng2)
    {
        const double R = 6371;
        double rad(double d) => d * Math.PI / 180;
        var dLat = rad(lat2 - lat1); var dLng = rad(lng2 - lng1);
        var h = Math.Sin(dLat / 2) * Math.Sin(dLat / 2) + Math.Cos(rad(lat1)) * Math.Cos(rad(lat2)) * Math.Sin(dLng / 2) * Math.Sin(dLng / 2);
        return 2 * R * Math.Asin(Math.Min(1, Math.Sqrt(h)));
    }

    /// <summary>Names a place answers to for city matching: itself, its city and its state (Calangute → Calangute, Goa). Never the country.</summary>
    public static HashSet<string> CityKeys(string? text)
    {
        var set = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        if (string.IsNullOrWhiteSpace(text)) return set;
        set.Add(text.Trim());
        if (Find(text) is { } p) { set.Add(p.City); if (p.State != null) set.Add(p.State); if (HomeOf(p.City).State is { } st) set.Add(st); }
        return set;
    }

    private static readonly Dictionary<string, double> UtcOffset = new(StringComparer.OrdinalIgnoreCase)
    {
        ["India"] = 5.5, ["United Arab Emirates"] = 4, ["Oman"] = 4, ["Qatar"] = 3, ["Saudi Arabia"] = 3, ["Bahrain"] = 3, ["Kuwait"] = 3, ["United States"] = -5, ["Canada"] = -5,
        ["United Kingdom"] = 0, ["France"] = 1, ["Germany"] = 1, ["Italy"] = 1, ["Spain"] = 1, ["Switzerland"] = 1, ["Turkey"] = 3, ["Egypt"] = 2, ["Singapore"] = 8, ["Malaysia"] = 8,
        ["Thailand"] = 7, ["Vietnam"] = 7, ["Indonesia"] = 8, ["Sri Lanka"] = 5.5, ["Nepal"] = 5.75, ["Bhutan"] = 6, ["Bangladesh"] = 6, ["Maldives"] = 5, ["Japan"] = 9, ["Australia"] = 10,
    };
    /// <summary>The local time now at a place (pickup times are local). Unknown places: India time, the platform's home market.</summary>
    public static DateTime LocalNow(string? place)
    {
        var country = Find(place)?.Country;
        return DateTime.UtcNow.AddHours(country != null && UtcOffset.TryGetValue(country, out var h) ? h : 5.5);
    }

    /// <summary>State and country of a city name, if known.</summary>
    public static (string? State, string? Country) HomeOf(string? city) => city != null && CityHome.TryGetValue(city.Trim(), out var h) ? (h.State, h.Country) : (null, null);
}

/// <summary>
/// Trip maps (owner, 24 Nov 2026: "when we see any transfer what was the tour plan in map.. cruise or holiday hub based map view"):
/// place names of a package's days, a cruise's ports or transfer legs → map positions, from the built-in place list (cities, airports,
/// stations, areas, pins) and then the world airport list's cities (cruise ports and cities abroad). No outside calls, so no cost.
/// </summary>
[Microsoft.AspNetCore.Mvc.ApiController]
[Microsoft.AspNetCore.Mvc.Route("api/places/locate")]
public class PlaceLocateController : Microsoft.AspNetCore.Mvc.ControllerBase
{
    /// <summary>Hints: per name, a place it is near (a transfer's pickup hub): "City centre" near "Chennai Airport (MAA)" → Chennai's centre.</summary>
    public record LocateRequest(List<string?>? Names, List<string?>? Hints = null);
    public record LocatedDto(string Name, double? Lat, double? Lng, string? City, string? Country);

    private static ILookup<string, AirportInfo>? _byCity;
    private static ILookup<string, AirportInfo> ByCity => _byCity ??= FlightMaster.Airports.Values
        .Where(a => a.Lat != null && a.Lng != null).ToLookup(a => a.City.Trim().ToLowerInvariant());

    /// <summary>Cruise ports and island stops that are not in the place or airport lists (or are spelt differently there).</summary>
    private static readonly Dictionary<string, (double Lat, double Lng, string Country)> Ports = new(StringComparer.OrdinalIgnoreCase)
    {
        ["Trincomalee"] = (8.57, 81.23, "Sri Lanka"), ["Galle"] = (6.03, 80.22, "Sri Lanka"), ["Hambantota"] = (6.12, 81.11, "Sri Lanka"), ["Jaffna"] = (9.66, 80.01, "Sri Lanka"),
        ["Lakshadweep"] = (10.57, 72.64, "India"), ["Kavaratti"] = (10.57, 72.64, "India"), ["Agatti"] = (10.86, 72.19, "India"), ["Mormugao"] = (15.41, 73.8, "India"),
        ["Port Klang"] = (3.0, 101.39, "Malaysia"), ["Langkawi"] = (6.35, 99.8, "Malaysia"), ["Penang"] = (5.41, 100.33, "Malaysia"), ["Kota Kinabalu"] = (5.98, 116.07, "Malaysia"),
        ["Sir Bani Yas"] = (24.32, 52.6, "United Arab Emirates"), ["Khasab"] = (26.18, 56.25, "Oman"), ["Salalah"] = (17.02, 54.09, "Oman"),
        ["Ha Long Bay"] = (20.91, 107.18, "Vietnam"), ["Phu My"] = (10.58, 107.03, "Vietnam"), ["Laem Chabang"] = (13.08, 100.88, "Thailand"), ["Koh Samui"] = (9.51, 100.01, "Thailand"),
        ["Piraeus"] = (37.94, 23.65, "Greece"), ["Santorini"] = (36.42, 25.43, "Greece"), ["Mykonos"] = (37.45, 25.33, "Greece"), ["Civitavecchia"] = (42.09, 11.79, "Italy"),
        ["Genoa"] = (44.41, 8.93, "Italy"), ["Venice"] = (45.44, 12.33, "Italy"), ["Naples"] = (40.84, 14.25, "Italy"), ["Dubrovnik"] = (42.65, 18.09, "Croatia"),
        ["Barcelona"] = (41.38, 2.18, "Spain"), ["Marseille"] = (43.3, 5.37, "France"), ["Southampton"] = (50.9, -1.4, "United Kingdom"), ["Bergen"] = (60.39, 5.32, "Norway"),
        ["Geiranger"] = (62.1, 7.21, "Norway"), ["Copenhagen"] = (55.68, 12.57, "Denmark"), ["Stockholm"] = (59.33, 18.07, "Sweden"), ["Tallinn"] = (59.44, 24.75, "Estonia"),
        ["Helsinki"] = (60.17, 24.94, "Finland"), ["Nassau"] = (25.05, -77.35, "Bahamas"), ["Cozumel"] = (20.42, -86.92, "Mexico"), ["Port Canaveral"] = (28.41, -80.6, "United States"),
        ["Fort Lauderdale"] = (26.09, -80.12, "United States"), ["Galveston"] = (29.3, -94.8, "United States"), ["Juneau"] = (58.3, -134.42, "United States"),
        ["Ketchikan"] = (55.34, -131.64, "United States"), ["Skagway"] = (59.46, -135.31, "United States"), ["Vancouver"] = (49.29, -123.11, "Canada"),
        ["Yokohama"] = (35.45, 139.64, "Japan"), ["Kobe"] = (34.69, 135.2, "Japan"), ["Hong Kong"] = (22.29, 114.17, "Hong Kong"), ["Auckland"] = (-36.85, 174.76, "New Zealand"),
        ["Benoa"] = (-8.75, 115.21, "Indonesia"), ["Male"] = (4.18, 73.51, "Maldives"), ["Malé"] = (4.18, 73.51, "Maldives"),
    };

    public static LocatedDto Locate(string? name)
    {
        var text = (name ?? "").Trim();
        if (text.Length == 0) return new(text, null, null, null, null);
        if (Places.Pin(text) is { } pin) { var near = Places.Nearest(pin.Lat, pin.Lng); return new(text, pin.Lat, pin.Lng, near?.City, near?.Country); }
        if (Places.Find(text) is { } p) return new(text, p.Lat, p.Lng, p.City, p.Country);
        foreach (var part in text.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
            if (Ports.TryGetValue(part, out var port)) return new(text, port.Lat, port.Lng, part, port.Country);
        if (FlightMaster.Airport(FlightMaster.CodeOf(text)) is { Lat: not null, Lng: not null } ap) return new(text, ap.Lat, ap.Lng, ap.City, ap.Country);
        // "Penang, Malaysia", "Zurich" → a world city from the airport list.
        foreach (var part in text.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
        {
            var hit = ByCity[part.ToLowerInvariant()].FirstOrDefault();
            if (hit != null) return new(text, hit.Lat, hit.Lng, hit.City, hit.Country);
        }
        return new(text, null, null, null, null);
    }

    [Microsoft.AspNetCore.Mvc.HttpPost, Microsoft.AspNetCore.Authorization.AllowAnonymous]
    public List<LocatedDto> Post(LocateRequest r) =>
        (r.Names ?? []).Take(60).Select((n, i) =>
        {
            var name = (n ?? "").Length > 200 ? n![..200] : n;
            var hit = Locate(name);
            if (hit.Lat != null || r.Hints == null || i >= r.Hints.Count || string.IsNullOrWhiteSpace(r.Hints[i])) return hit;
            var near = Locate(r.Hints[i]);
            if (near.City == null) return hit;
            var inCity = Locate($"{name}, {near.City}");
            return inCity.Lat != null ? inCity with { Name = hit.Name } : hit;
        }).ToList();
}
