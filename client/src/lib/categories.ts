import {
  Bus, Car, CarFront, ConciergeBell, FerrisWheel, Hotel, Landmark, Mountain, PartyPopper, Plane, Presentation, Sailboat, Ship, ShieldPlus, Stamp, TrainFront, TreePalm,
  type LucideIcon,
} from 'lucide-react'
import type { InventoryCategory } from './types'
import { productOn } from './products'

/** Sports for event listings and the Events search's Sports filter (same list as the server's CategoryFields). */
export const SPORTS = ['Football', 'Cricket', 'Tennis', 'Formula 1', 'Motorsport', 'Rugby', 'Basketball', 'Golf', 'Athletics', 'Boxing / MMA', 'Horse racing', 'Other']

export interface FieldDef {
  key: string
  label: string
  type?: 'text' | 'time' | 'number' | 'select' | 'textarea' | 'multiselect' | 'themes' | 'email' | 'tel' | 'country'
  options?: string[]
  placeholder?: string
  required?: boolean
  /** Shown on listing cards. */
  highlight?: boolean
  /** Type-ahead list (a <datalist> id), e.g. the airline master. */
  list?: string
  /** Display text for select options (value → label). */
  optionLabels?: Record<string, string>
}

export interface CategoryDef {
  key: InventoryCategory
  label: string
  icon: LucideIcon
  unit: string
  /** `place`: a place drop-down (components/PlaceInput.tsx); without it the field is free text (airports, helipads, venues). */
  origin: { label: string; placeholder: string; place?: 'city' | 'country' | 'airport' } | null
  destination: { label: string; placeholder: string; place?: 'city' | 'country' | 'airport' } | null
  startLabel: string
  endLabel: string | null
  fields: FieldDef[]
}

const yesNo = ['Yes', 'No']
const refund = ['Refundable', 'Partially refundable', 'Non-refundable']
export const HOTEL_AMENITIES = ['Private beach', 'Swimming pool', 'Indoor pool', 'Outdoor pool', 'Fitness room', 'Spa and wellness centre', 'Sauna', 'Hot tub', 'Restaurant', 'Bar', 'Room service', '24-hour front desk', 'Free Wi-Fi', 'Parking', 'Tennis court', 'Kids club', 'Babysitting', 'Concierge', 'Business center', 'Laundry', 'Airport shuttle', 'Water sports', 'Beach chairs', 'Non-smoking rooms', 'Family rooms']
export const CAR_AMENITIES = ['Wi-Fi', 'Bottled water', 'Leather seats', 'USB charging', 'English-speaking chauffeur', 'Flight monitoring', 'Child seat', 'Meet & greet sign', 'Phone charger', 'Newspapers']
const mealPlans = ['EP (Room only)', 'CP (Breakfast)', 'MAP (Breakfast + Dinner)', 'AP (All meals)', 'All inclusive']

const DEFS: CategoryDef[] = [
  {
    key: 'Airline', label: 'Airline', icon: Plane, unit: 'seat',
    origin: { label: 'From', placeholder: 'New Delhi (DEL)', place: 'airport' },
    destination: { label: 'To', placeholder: 'Dubai (DXB)', place: 'airport' },
    startLabel: 'Departure date', endLabel: 'Return date',
    fields: [
      { key: 'airline', label: 'Airline', required: true, highlight: true, placeholder: 'Type to search, e.g. IndiGo', list: 'm4t-airlines' },
      { key: 'flightNumber', label: 'Flight number', highlight: true, placeholder: 'EK 511' },
      { key: 'departureTime', label: 'Departure time', type: 'time', highlight: true },
      { key: 'arrivalTime', label: 'Arrival time', type: 'time' },
      { key: 'arrivalDayOffset', label: 'Arrival day', type: 'select', options: ['0', '+1', '+2', '-1'], optionLabels: { '0': 'Same day', '+1': 'Next day (+1)', '+2': '2 days later (+2)', '-1': 'Day before (-1)' } },
      { key: 'duration', label: 'Flight duration', placeholder: 'Worked out from the airports' },
      { key: 'aircraft', label: 'Aircraft', placeholder: 'Boeing 777-300ER' },
      { key: 'tripType', label: 'Trip type', type: 'select', options: ['One way', 'Round trip', 'Multi-city'] },
      { key: 'returnFlightNumber', label: 'Return flight number', placeholder: 'For round trips' },
      { key: 'returnDepartureTime', label: 'Return departure time', type: 'time' },
      { key: 'returnArrivalTime', label: 'Return arrival time', type: 'time' },
      { key: 'cabinClass', label: 'Cabin class', type: 'select', options: ['Economy', 'Premium Economy', 'Business', 'First'], highlight: true },
      { key: 'fareType', label: 'Fare type', type: 'select', options: ['Series fare', 'Special fare', 'Group block', 'Charter', 'Published fare'] },
      { key: 'baggage', label: 'Baggage', placeholder: '30 kg + 7 kg cabin', highlight: true },
      { key: 'stops', label: 'Stops', type: 'select', options: ['Non-stop', '1 stop', '2 stops', '3 stops', '2+ stops'] },
      { key: 'pnr', label: 'PNR / Group ref', placeholder: 'Shown only to the seller' },
      { key: 'refundable', label: 'Refund policy', type: 'select', options: refund },
    ],
  },
  {
    key: 'Hotel', label: 'Hotel', icon: Hotel, unit: 'room',
    origin: { label: 'City', placeholder: 'Goa', place: 'city' }, destination: null,
    startLabel: 'Available from', endLabel: 'Available until',
    fields: [
      { key: 'hotelName', label: 'Hotel name', required: true, highlight: true },
      { key: 'starRating', label: 'Star rating', type: 'select', options: ['1', '2', '3', '4', '5'], highlight: true },
      { key: 'roomType', label: 'Room type', placeholder: 'Deluxe Sea View', highlight: true },
      { key: 'mealPlan', label: 'Meal plan', type: 'select', options: mealPlans, highlight: true },
      { key: 'maxOccupancy', label: 'Max occupancy', type: 'number' },
      { key: 'checkInTime', label: 'Check-in time', type: 'time' },
      { key: 'checkOutTime', label: 'Check-out time', type: 'time' },
      { key: 'location', label: 'Location / area', placeholder: 'Jumeirah Beach' },
      { key: 'pincode', label: 'Pincode / PO Box' },
      { key: 'hotelPhone', label: 'Hotel phone', type: 'tel', placeholder: '+971 4 270 7777' },
      { key: 'hotelEmail', label: 'Hotel email', type: 'email' },
      { key: 'hotelPnr', label: 'Hotel PNR / confirmation', placeholder: 'Shown only to the seller' },
      { key: 'latitude', label: 'Latitude', type: 'number', placeholder: '25.2048' },
      { key: 'longitude', label: 'Longitude', type: 'number', placeholder: '55.2362' },
      { key: 'address', label: 'Address', type: 'textarea' },
      { key: 'amenities', label: 'Hotel amenities', type: 'multiselect', options: HOTEL_AMENITIES },
    ],
  },
  {
    key: 'Holidays', label: 'Holidays', icon: TreePalm, unit: 'pax',
    origin: { label: 'Destination', placeholder: 'Goa', place: 'city' }, destination: null,
    startLabel: 'Valid from', endLabel: 'Valid until',
    fields: [
      { key: 'duration', label: 'Duration', required: true, placeholder: '3 Nights / 4 Days', highlight: true },
      { key: 'hotelCategory', label: 'Hotel category', type: 'select', options: ['Budget', '3 star', '4 star', '5 star', 'Luxury'], highlight: true },
      { key: 'minPax', label: 'Minimum pax', type: 'number' },
      { key: 'themes', label: 'Themes', type: 'themes' },
      { key: 'itinerary', label: 'Day-wise itinerary', type: 'textarea', placeholder: 'Day 1: …\nDay 2: …' },
      { key: 'departureType', label: 'Departure type', type: 'select', options: ['Guaranteed', 'On request', 'Minimum group needed'], highlight: true },
      { key: 'guidingMethod', label: 'Guiding method', type: 'select', options: ['Fully guided', 'Partially guided', 'Driver-guide', 'Audio guide', 'Self-guided'], highlight: true },
      { key: 'physicalLevel', label: 'Physical level', type: 'select', options: ['Relaxed', 'Easy', 'Moderate', 'Challenging', 'Strenuous'], highlight: true },
      { key: 'ageLimit', label: 'Age requirement', placeholder: '11 - 99', highlight: true },
    ],
  },
  {
    key: 'Bus', label: 'Bus', icon: Bus, unit: 'seat',
    origin: { label: 'From', placeholder: 'Bengaluru', place: 'city' },
    destination: { label: 'To', placeholder: 'Goa', place: 'city' },
    startLabel: 'Journey date', endLabel: null,
    fields: [
      { key: 'operator', label: 'Operator', required: true, highlight: true },
      { key: 'busType', label: 'Bus type', type: 'select', options: ['AC Sleeper', 'Non-AC Sleeper', 'AC Seater', 'Non-AC Seater', 'Volvo Multi-Axle Sleeper', 'Volvo Multi-Axle Seater'], highlight: true },
      { key: 'departureTime', label: 'Departure time', type: 'time', highlight: true },
      { key: 'arrivalTime', label: 'Arrival time', type: 'time' },
      { key: 'boardingPoint', label: 'Boarding point' },
      { key: 'droppingPoint', label: 'Dropping point' },
    ],
  },
  {
    key: 'Car', label: 'Car', icon: Car, unit: 'vehicle',
    origin: { label: 'City', placeholder: 'Manali', place: 'city' }, destination: null,
    startLabel: 'Available from', endLabel: 'Available until',
    fields: [
      { key: 'vehicleType', label: 'Vehicle type', type: 'select', options: ['Hatchback', 'Sedan', 'SUV', 'MUV', 'Tempo Traveller', 'Luxury', 'Coach'], required: true, highlight: true },
      { key: 'model', label: 'Model', placeholder: 'Toyota Innova Crysta', highlight: true },
      { key: 'seats', label: 'Seats', type: 'number' },
      { key: 'rateType', label: 'Rate basis', placeholder: 'Per day (250 km)', highlight: true },
      { key: 'driverIncluded', label: 'Driver included', type: 'select', options: yesNo },
      { key: 'fuelPolicy', label: 'Fuel', type: 'select', options: ['Included', 'Excluded'] },
      { key: 'extraKmRate', label: 'Extra km rate' },
      { key: 'year', label: 'Year', type: 'number', placeholder: '2023' },
      { key: 'vehicleClass', label: 'Vehicle class', type: 'select', options: ['Economy', 'Standard', 'Premium', 'Luxury'], highlight: true },
      { key: 'ac', label: 'AC', type: 'select', options: yesNo },
      { key: 'bags', label: 'Bags', type: 'number' },
      { key: 'chauffeurLanguage', label: 'Chauffeur language', placeholder: 'English' },
      { key: 'contactPhone', label: 'Contact phone', type: 'tel' },
      { key: 'contactEmail', label: 'Contact email', type: 'email' },
      { key: 'carAmenities', label: 'In-vehicle amenities', type: 'multiselect', options: CAR_AMENITIES },
    ],
  },
  {
    key: 'Visa', label: 'Visa', icon: Stamp, unit: 'application',
    origin: { label: 'Country', placeholder: 'United Arab Emirates', place: 'country' }, destination: null,
    startLabel: 'Offer valid from', endLabel: 'Offer valid until',
    fields: [
      { key: 'country', label: 'Country', required: true, highlight: true, type: 'country' },
      { key: 'visaType', label: 'Visa type', type: 'select', options: ['Tourist', 'Business', 'Transit', 'Student', 'Work'], highlight: true },
      { key: 'entry', label: 'Entry', type: 'select', options: ['Single', 'Double', 'Multiple'] },
      { key: 'validity', label: 'Validity', placeholder: '60 days' },
      { key: 'stayDuration', label: 'Stay duration', placeholder: '30 days', highlight: true },
      { key: 'processingTime', label: 'Processing time', placeholder: '3-4 working days', highlight: true },
      { key: 'documentsRequired', label: 'Documents required', type: 'textarea' },
    ],
  },
  {
    key: 'Activity', label: 'Activity', icon: FerrisWheel, unit: 'pax',
    origin: { label: 'Location', placeholder: 'Manali', place: 'city' }, destination: null,
    startLabel: 'Available from', endLabel: 'Available until',
    fields: [
      { key: 'duration', label: 'Duration', highlight: true, placeholder: '2 hours' },
      { key: 'meetingPoint', label: 'Meeting point' },
      { key: 'timings', label: 'Timings', placeholder: '09:00, 12:00, 15:00' },
      { key: 'ageLimit', label: 'Age limit', placeholder: '12+', highlight: true },
      { key: 'difficulty', label: 'Difficulty', type: 'select', options: ['Easy', 'Moderate', 'Challenging'] },
      { key: 'themes', label: 'Themes', type: 'themes' },
      { key: 'departureType', label: 'Departure type', type: 'select', options: ['Guaranteed', 'On request', 'Minimum group needed'], highlight: true },
      { key: 'guidingMethod', label: 'Guiding method', type: 'select', options: ['Fully guided', 'Partially guided', 'Driver-guide', 'Audio guide', 'Self-guided'], highlight: true },
    ],
  },
  {
    key: 'Sightseeing', label: 'Sightseeing', icon: Landmark, unit: 'pax',
    origin: { label: 'City', placeholder: 'Manali', place: 'city' },
    destination: { label: 'Places covered', placeholder: 'Rohtang Pass' },
    startLabel: 'Available from', endLabel: 'Available until',
    fields: [
      { key: 'duration', label: 'Duration', type: 'select', options: ['Half day', 'Full day', 'Multi-day'], highlight: true },
      { key: 'pickupPoint', label: 'Pickup point' },
      { key: 'vehicleType', label: 'Vehicle', placeholder: 'SUV / Coach', highlight: true },
      { key: 'tourType', label: 'Tour type', type: 'select', options: ['Private', 'Shared (SIC)'] },
      { key: 'guideLanguage', label: 'Guide language' },
      { key: 'themes', label: 'Themes', type: 'themes' },
      { key: 'departureType', label: 'Departure type', type: 'select', options: ['Guaranteed', 'On request', 'Minimum group needed'], highlight: true },
      { key: 'guidingMethod', label: 'Guiding method', type: 'select', options: ['Fully guided', 'Partially guided', 'Driver-guide', 'Audio guide', 'Self-guided'], highlight: true },
      { key: 'physicalLevel', label: 'Physical level', type: 'select', options: ['Relaxed', 'Easy', 'Moderate', 'Challenging', 'Strenuous'], highlight: true },
      { key: 'ageLimit', label: 'Age requirement', placeholder: '11 - 99', highlight: true },
    ],
  },
  {
    key: 'Helicopter', label: 'Helicopter', icon: Mountain, unit: 'seat',
    origin: { label: 'From (helipad)', placeholder: 'Phata' },
    destination: { label: 'To', placeholder: 'Kedarnath' },
    startLabel: 'Available from', endLabel: 'Available until',
    fields: [
      { key: 'operator', label: 'Operator', required: true, highlight: true },
      { key: 'helipad', label: 'Helipad' },
      { key: 'tripType', label: 'Trip type', type: 'select', options: ['One way', 'Round trip', 'Joy ride', 'Charter'], highlight: true },
      { key: 'flightDuration', label: 'Flight duration', placeholder: '8 min', highlight: true },
      { key: 'weightLimit', label: 'Weight limit', placeholder: '80 kg per pax' },
      // Optional: the whole helicopter for one price (the listing price is per person).
      { key: 'privatePrice', label: 'Private flight price (whole helicopter, optional)', type: 'number', placeholder: '3575' },
      { key: 'privateSeats', label: 'Private flight: up to persons', type: 'number', placeholder: '5' },
    ],
  },
  {
    key: 'Cruise', label: 'Cruise', icon: Ship, unit: 'cabin',
    origin: { label: 'Departure port', placeholder: 'Mumbai', place: 'city' },
    destination: { label: 'Arrival port', placeholder: 'Goa', place: 'city' },
    startLabel: 'Sailing date', endLabel: 'Return date',
    fields: [
      { key: 'cruiseLine', label: 'Cruise line', required: true, highlight: true },
      { key: 'shipName', label: 'Ship name', highlight: true },
      { key: 'cabinType', label: 'Cabin type', type: 'select', options: ['Interior', 'Ocean View', 'Balcony', 'Suite'], highlight: true },
      { key: 'nights', label: 'Nights', type: 'number' },
      { key: 'ports', label: 'Ports of call' },
    ],
  },
  {
    key: 'Event', label: 'Events', icon: PartyPopper, unit: 'ticket',
    origin: { label: 'City', placeholder: 'Mumbai', place: 'city' },
    destination: { label: 'Venue', placeholder: 'Rangmanch Auditorium' },
    startLabel: 'Event date', endLabel: 'Last show',
    fields: [
      { key: 'eventType', label: 'Event type', type: 'select', options: ['Concert', 'Comedy', 'Theatre', 'Conference', 'Sports', 'Festival', 'Workshop', 'Exhibition', 'Party', 'Other'], highlight: true },
      { key: 'venue', label: 'Venue', highlight: true },
      { key: 'language', label: 'Language' },
      { key: 'ageLimit', label: 'Age limit' },
      { key: 'duration', label: 'Duration', highlight: true },
      // Sports events (26 Nov 2026, Sports Events 365): optional; own sports events then filter like the live ones in Search → Events.
      { key: 'sport', label: 'Sport', type: 'select', options: SPORTS },
      { key: 'tournament', label: 'Tournament / competition', placeholder: 'Premier League' },
      { key: 'homeTeam', label: 'Home team / player', placeholder: 'Chennai Kings XI' },
      { key: 'awayTeam', label: 'Away team / player', placeholder: 'Mumbai Mariners XI' },
    ],
  },
  {
    // Travel / holiday insurance (25 Nov 2026): licensed agencies only; priced per traveller by trip length × age (components/InsuranceRail.tsx).
    key: 'Insurance', label: 'Insurance', icon: ShieldPlus, unit: 'traveller',
    origin: null,
    destination: { label: 'Region covered', placeholder: 'Worldwide excl. USA / Canada' },
    startLabel: 'Sold from', endLabel: 'Sold until',
    fields: [
      { key: 'insurer', label: 'Insurer', required: true, highlight: true },
      { key: 'planType', label: 'Plan type', type: 'select', options: ['Single trip', 'Annual multi-trip', 'Student', 'Senior citizen', 'Domestic'], highlight: true },
      { key: 'region', label: 'Region', type: 'select', options: ['Asia (excl. Japan)', 'Worldwide excl. USA / Canada', 'Worldwide incl. USA / Canada', 'Schengen', 'Domestic (India)', 'UAE / GCC'], highlight: true },
      { key: 'sumInsured', label: 'Sum insured', placeholder: 'USD 50,000', highlight: true },
      { key: 'coverHighlights', label: 'Cover highlights', type: 'textarea' },
      { key: 'policyWording', label: 'Policy wording link', placeholder: 'https://…' },
      { key: 'claimContact', label: 'Claim contact' },
    ],
  },
  {
    // Rail passes (Eurail …), 25 Nov 2026; not IRCTC.
    key: 'Rail', label: 'Rail', icon: TrainFront, unit: 'pass',
    origin: { label: 'Region', placeholder: 'Europe' },
    destination: { label: 'Countries', placeholder: '33 countries' },
    startLabel: 'Sold from', endLabel: 'Sold until',
    fields: [
      { key: 'operator', label: 'Rail pass / operator', required: true, placeholder: 'Eurail', highlight: true },
      { key: 'passType', label: 'Pass type', type: 'select', options: ['Global pass', 'One country pass', 'Regional pass', 'Point-to-point ticket', 'Seat reservation', 'Scenic train'], highlight: true },
      { key: 'countries', label: 'Countries' },
      { key: 'travelClass', label: 'Class', type: 'select', options: ['1st class', '2nd class', 'Both'], highlight: true },
      { key: 'passFormat', label: 'Pass format', type: 'select', options: ['Mobile pass', 'Paper pass', 'E-ticket'] },
      { key: 'validity', label: 'Validity' },
    ],
  },
  {
    // Charter (25 Nov 2026): private jet, helicopter, yacht / boat, coach / bus / car with driver; per trip / hour / day (components/Charter.tsx).
    key: 'Charter', label: 'Charter', icon: Sailboat, unit: 'charter',
    origin: { label: 'Base / departure', placeholder: 'Mumbai, Dubai Marina', place: 'city' },
    destination: { label: 'Route / area (optional)', placeholder: 'Anywhere in India, Palm Jumeirah', place: 'city' },
    startLabel: 'Available from', endLabel: 'Available until',
    fields: [
      { key: 'charterType', label: 'Charter type', type: 'select', required: true, highlight: true, options: ['Private jet', 'Turboprop', 'Group charter flight', 'Helicopter', 'Yacht', 'Catamaran', 'Boat / dhow', 'Speedboat', 'Coach / bus', 'Mini coach / tempo traveller', 'Car with driver'] },
      { key: 'model', label: 'Aircraft / vessel / vehicle', placeholder: 'Citation XLS+, 75 ft motor yacht, Volvo 45 seater', highlight: true },
      { key: 'capacity', label: 'Seats / guests', placeholder: '8 guests', highlight: true },
      { key: 'operator', label: 'Operator' },
      { key: 'crew', label: 'Crew / driver', placeholder: '2 pilots + cabin crew' },
    ],
  },
  {
    // MICE (25 Nov 2026): meetings, incentives, conferences, exhibitions; per delegate with a minimum group, built with the package builder.
    key: 'Mice', label: 'MICE', icon: Presentation, unit: 'delegate',
    origin: { label: 'City', placeholder: 'Goa', place: 'city' },
    destination: { label: 'Destination', placeholder: 'Goa', place: 'city' },
    startLabel: 'Available from', endLabel: 'Available until',
    fields: [
      { key: 'miceType', label: 'MICE type', type: 'select', required: true, highlight: true, options: ['Conference', 'Meeting / offsite', 'Incentive trip', 'Exhibition / trade show', 'Product launch', 'Gala dinner / awards', 'Team building', 'Dealer meet'] },
      { key: 'minGroup', label: 'Minimum group (delegates)', type: 'number', placeholder: '50', highlight: true },
      { key: 'venue', label: 'Venue / hotel', highlight: true },
      { key: 'hallCapacity', label: 'Hall capacity', placeholder: '300 theatre / 180 banquet' },
      { key: 'hallSetup', label: 'Hall set-up', type: 'select', options: ['Theatre', 'Classroom', 'Cluster', 'U-shape', 'Boardroom', 'Banquet', 'Cocktail'] },
      { key: 'av', label: 'AV / stage', type: 'select', options: ['Included', 'On request', 'Not included'] },
      { key: 'rooms', label: 'Rooms included', placeholder: '2 nights, twin sharing' },
      { key: 'duration', label: 'Duration', placeholder: '2 Nights / 3 Days', highlight: true },
    ],
  },
  {
    // Airport services (26 Nov 2026): meet & greet, fast track, VIP / lounge for arrival, departure and transit. Own listings here; live
    // Airssist packages (MP4's account and agencies' own keys) come in Search → Airport services (components/AirportServices.tsx).
    key: 'AirportService', label: 'Airport services', icon: ConciergeBell, unit: 'pax',
    origin: { label: 'Airport', placeholder: 'Dubai (DXB)', place: 'airport' },
    destination: null,
    startLabel: 'Available from', endLabel: 'Available until',
    fields: [
      { key: 'serviceType', label: 'Service for', type: 'select', required: true, highlight: true, options: ['Arrival', 'Departure', 'Transit', 'Arrival & Departure'] },
      { key: 'serviceLevel', label: 'Service', type: 'select', highlight: true, options: ['Meet & greet', 'Fast track', 'VIP / lounge', 'Porter only'] },
      { key: 'terminal', label: 'Terminal', placeholder: '1, 2, 3', highlight: true },
      { key: 'includes', label: "What's included", type: 'textarea', placeholder: 'Greeter with a name board, fast-track immigration, porter' },
      { key: 'meetingPoint', label: 'Meeting point', placeholder: 'Aircraft door / arrivals hall, pillar 5' },
      { key: 'duration', label: 'Duration', placeholder: 'Up to 90 minutes' },
      { key: 'maxLuggage', label: 'Bags included', placeholder: '2 bags per person' },
      { key: 'languages', label: 'Languages', placeholder: 'English, Hindi, Arabic' },
    ],
  },
]

/**
 * Products in the order the market needs them (owner, 25 Nov 2026: "rearrange product order, market needs, on all the areas"): every product
 * list (search tabs, drop-downs, filters, admin screens) follows it. The server has the same order (CategoryFields.MarketOrder).
 */
export const MARKET_ORDER: InventoryCategory[] = ['Airline', 'Hotel', 'Holidays', 'AirportService', 'Visa', 'Activity', 'Sightseeing', 'Insurance', 'Car', 'Bus', 'Rail', 'Cruise', 'Event', 'Mice', 'Charter', 'Helicopter']
/** Every product's definition (old bookings and listings still read their labels / icons). */
export const ALL_CATEGORIES: CategoryDef[] = [...DEFS].sort((a, b) => MARKET_ORDER.indexOf(a.key) - MARKET_ORDER.indexOf(b.key))
/** The products that are on (lib/products.ts): what every product list, filter and form offers. */
export const CATEGORIES: CategoryDef[] = ALL_CATEGORIES.filter((c) => productOn(c.key))

export const CATEGORY_MAP = Object.fromEntries(ALL_CATEGORIES.map((c) => [c.key, c])) as Record<InventoryCategory, CategoryDef>

export const categoryIcon = (c: InventoryCategory): LucideIcon => CATEGORY_MAP[c]?.icon ?? CarFront

/** Attribute keys that only the seller should see (hidden from buyers on listings). */
export const PRIVATE_ATTRIBUTES = new Set(['pnr', 'hotelPnr'])
