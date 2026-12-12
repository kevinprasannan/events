// Add-listing guide (owner, 26 Nov 2026: "most of them when add airline inventory, holiday package inventory they face difficulty; guide
// tour in a proper way for all inventory creation"; chose a step tour per product + tips and a checklist on the form). A tour is built for
// the product chosen on the form; steps whose part of the form isn't shown (e.g. fare buckets off) are skipped.
import type { InventoryCategory } from './types'
import type { Target, Tour, TourStep } from './tours'

const visible = (el: Element | null | undefined): el is Element => !!el && (el as HTMLElement).getClientRects().length > 0
/** A form section by its data-tour name. */
export const sec = (id: string): Target => `[data-tour="${id}"]`
/** A field box by its label text (the label's wrapper). */
export const field = (text: string): Target => () => {
  const l = [...document.querySelectorAll('main label, main .label')].find((e) => visible(e) && (e.textContent ?? '').trim().startsWith(text))
  return l?.parentElement ?? undefined
}
const pkg = (title: string): Target => `[data-pkg-sec="${title}"]`
const S = (target: Target[] | undefined, title: string, text: string, optional = true): TourStep & { optional?: boolean } => ({ target, title, text, optional })

/** Per product: the words for the shared steps, and its own extra steps. */
interface CatGuide {
  intro: string
  title: string
  places: string
  details: string
  stock: string
  policies?: string
  extra?: (TourStep & { optional?: boolean })[]
  /** Where the extra steps go: after the details (default) or after stock. */
  extraAfterStock?: (TourStep & { optional?: boolean })[]
}

const PACKAGE_STEPS = [
  S([sec('inv-package')], 'Package page', 'Tick "Build a full package page". It turns the listing into a full holiday page: quick facts, day-by-day plan, prices per room type, payment steps and cancellation. Buyers book much more from a full page.'),
  S([pkg('Quick facts')], 'Quick facts', 'Nights / days, destinations (each city adds its state and country), hotel stars, meals, transfers, tour manager, visa. These show as badges on top of the page.'),
  S([pkg('Overview and highlights')], 'Overview and highlights', 'A short story and 4–6 highlights (one per line). Agents copy these into their quotes to customers.'),
  S([pkg('Day-by-day itinerary')], 'Day-by-day itinerary', '"Create N empty days" makes one card per day. For each day: title, what happens, hotel, meals, transfers (km and time fill from the places), coach and guide, tours & services, a photo.'),
  S([field('Prices per person (occupancy)')], 'Prices per room type', 'Twin / double share is the listing price. Add single supplement, triple share, child with / without bed and infant. Buyers pick travellers by room type and each is priced at their level.'),
  S([pkg('Choices for buyers (optional)')], 'Choices (optional)', 'Hotel category, flights, car or SUV, meal plan: the first choice is in the price, others add (or take off) the difference you enter.'),
  S([pkg('Optional add-ons')], 'Add-ons', 'Extras the buyer can tick: a dinner cruise, a ski lesson, an upgrade. Your net price per person.'),
  S([pkg('FAQs, good to know and booking')], 'FAQs, payments and cancellation', 'Payment milestones (e.g. 25% on confirmation, the rest 30 days before; must add up to 100%) and the cancellation steps (e.g. 30+ days 90% refund). Buyers see the amounts per person.'),
]

const G: Record<InventoryCategory, CatGuide> = {
  Airline: {
    intro: 'A flight listing is one flight (or a series of dates) with seats you hold: group blocks, series fares, charter seats.',
    title: 'Route + airline + fare type, e.g. "DEL → DXB · IndiGo 6E 1461 · Series fare". Agents search by route, so keep it clear.',
    places: 'From and To are airports: type the city or code and pick "City (CODE)" from the list, so flight search finds it. Departure date = the flight date; for a return fare also the return date.',
    details: 'Airline (type to search), times, cabin class, baggage and refund policy. Arrival day (+1) and duration are worked out from the airports\' time zones. Connecting flight? Add each change of planes under Connections; Stops follow.',
    stock: 'Seats and your net price per seat. For many dates (series), tick "Date-wise rates" and set each date\'s fare and seats on the rate calendar after saving.',
    policies: 'Inclusions (e.g. 30 kg baggage, meal), exclusions (seat selection), name-change and cancellation rules of the airline / group.',
    extra: [
      S([['[data-flight-fill]'], ['[data-flight-no]']].flat(), 'Flight number → Fill', 'Type the flight number (e.g. 6E 1461) and press Fill: the airline, airports and times come from our database. Check them.'),
      S([sec('inv-connections')], 'Connections (connecting flights)', 'Non-stop? Leave it. A change of planes? "Add connection" for each one (up to 3): the via airport, landing time there, the next flight number (Fill works here too) and its take-off time. The layover, whole journey time, arrival day and Stops are worked out from the time zone of each airport; a layover must be 30 minutes to 24 hours.'),
    ],
    extraAfterStock: [
      S([sec('inv-buckets')], 'Fare buckets', 'Same flight, seats at different prices: e.g. 20 Saver, 20 Value, 10 Last seats. Buyers always get the cheapest open bucket; each bucket can have its own PNR and buying cost (private).'),
      S([sec('inv-calendar')], 'Date-wise rates (series fares)', 'For the same flight on many dates. After saving you open the rate calendar: price and seats per date (or a date range / weekdays). With fare buckets, each bucket becomes a step over the date\'s fare.'),
      S([field('Purchase cost')], 'Buying cost (private)', 'What one seat cost you. Only you see it; it gives profit and break-even on Performance.'),
    ],
  },
  Hotel: {
    intro: 'A hotel listing is a room type you sell (allotment or contracted rate).',
    title: 'Hotel + room type + plan, e.g. "Taj View Agra · Deluxe Room · Breakfast".',
    places: 'City of the hotel; the dates you sell the rooms (check-in from / until).',
    details: 'Hotel name, stars, room type, meal plan, check-in / out times, location, amenities. "Find on map" puts a pin from the address.',
    stock: 'Rooms and your net price per room per night. For night-by-night rates (weekends, seasons) tick "Date-wise rates".',
    policies: 'Inclusions (breakfast, Wi-Fi), exclusions (city tax), cancellation (e.g. free until 7 days before) and check-in rules (ID, couples).',
    extraAfterStock: [
      S([sec('inv-hotel')], 'Room prices by occupancy', 'Single, double (the price), extra adult, child with / without extra bed, max adults and children per room. Buyers book room by room.'),
      S([sec('inv-calendar')], 'Night rates', 'Different rate per night; buyers book a range of nights and pay each night\'s rate.'),
    ],
  },
  Holidays: {
    intro: 'A holiday package: destination, nights, hotels, transfers and sightseeing at a per-person price.',
    title: 'Destination + nights + theme, e.g. "Kerala Backwaters & Munnar | 5N/6D".',
    places: 'Main destination; Valid from / until = the travel dates you sell this package for.',
    details: 'Duration (e.g. 5 Nights / 6 Days), hotel category, minimum pax, themes. The detailed day plan goes in the package page below.',
    stock: 'How many people (pax) you can take and your net price per person (twin share).',
    policies: 'Inclusions (hotels, breakfast, transfers, sightseeing), exclusions (flights, GST, entry tickets), cancellation and terms.',
    extraAfterStock: PACKAGE_STEPS,
  },
  AirportService: {
    intro: 'An airport service: meet & greet, fast track or VIP / lounge for passengers arriving, departing or in transit at one airport.',
    title: 'Airport + service + direction, e.g. "Dubai Airport Meet & Greet | arrival, per person".',
    places: 'The airport: type the city or code and pick "City (CODE)" so Search → Airport services finds it. Available from / until = the dates you sell it.',
    details: 'Service for (arrival, departure, transit), the service (meet & greet, fast track, VIP), terminals, what is included, the meeting point, duration, bags and languages.',
    stock: 'How many passengers you can take and your net price per person. Live Airssist packages are separate: connect your Airssist key on Supplier APIs.',
    policies: 'Inclusions (greeter, porter), exclusions (lounge, transfers) and the cancellation rule (e.g. free up to 24 hours before the flight).',
  },
  Mice: {
    intro: 'MICE: a meeting, incentive trip, conference or event package for a group.',
    title: 'Type + place + group, e.g. "Goa Incentive · 3N · 50+ delegates".',
    places: 'Destination / venue city and the dates you offer it.',
    details: 'MICE type, venue, hall capacity and set-up, AV, rooms, and the minimum group (bookings below it are refused).',
    stock: 'Delegates you can take and your net price per delegate.',
    extraAfterStock: PACKAGE_STEPS,
  },
  Activity: {
    intro: 'An activity: a ticketed experience (paragliding, theme park, scuba, show).',
    title: 'Activity + place, e.g. "Paragliding in Bir Billing · 20 min tandem".',
    places: 'Location and the dates it runs.',
    details: 'Duration, meeting point, timings, age limit, difficulty.',
    stock: 'Places per day and your net price per person.',
    extraAfterStock: [
      S([sec('inv-package')], 'Tour page', 'Tick "Build a full package page" for photos of stops, badges, time slots and ticket types (adult / child). Buyers book a time slot.'),
      S([pkg('Tour details')], 'Time slots and tickets', 'Add time slots (with places per slot) and ticket types with prices; buyers pick a slot and tickets.'),
    ],
  },
  Sightseeing: {
    intro: 'Sightseeing: a city tour or day trip, private or shared.',
    title: 'Tour + city, e.g. "Manali Local Sightseeing · Full day · Private SUV".',
    places: 'City, places covered and the dates it runs.',
    details: 'Duration (half / full day), pickup point, vehicle, private or shared (SIC), guide language.',
    stock: 'Seats / vehicles per day and your net price per person.',
    extraAfterStock: [
      S([sec('inv-package')], 'Tour page', 'Tick "Build a full package page" for stops with photos, time slots and ticket types.'),
      S([pkg('Tour details')], 'Stops, slots and tickets', 'Stops on the route, time slots and ticket types (adult / child) make it bookable by time.'),
    ],
  },
  Bus: {
    intro: 'A bus listing: one route and departure, sold seat by seat.',
    title: 'Route + operator + type, e.g. "Bengaluru → Goa · VRL · AC Sleeper 21:30".',
    places: 'From and To cities and the travel dates.',
    details: 'Operator, bus type, departure / arrival time, boarding and dropping points.',
    stock: 'Seats and your net price per seat (the seat map below can price seat types).',
    extraAfterStock: [
      S([sec('inv-bus')], 'Seat map', 'Tick "Sell with a seat map": lower / upper deck, sleeper / seater, ladies-only and "Not for sale" seats, prices per seat type, boarding and dropping points. Buyers pick exact seats per date.'),
    ],
  },
  Car: {
    intro: 'A car listing: a vehicle with driver for transfers, hourly hire, tours or per km.',
    title: 'Vehicle + city + use, e.g. "Innova Crysta · Goa · Airport transfers & tours".',
    places: 'City you serve and the dates.',
    details: 'Vehicle type, model, seats, bags, driver, fuel, extra km rate, AC.',
    stock: 'Vehicles and your net price per day.',
    extraAfterStock: [
      S([sec('inv-ratecard-toggle')], 'Rate card', 'Tick "Rate card" to price each service: airport / station transfers by route (one-way and return), full / half day, tours, per km, extras like meet & greet; add other vehicles (SUV, van). Buyers pick and the price is worked out.'),
      S([sec('inv-ratecard')], 'Services and vehicles', 'Each line is a service with your price; the cheapest is the "from" price.'),
    ],
  },
  Visa: {
    intro: 'A visa product: you process the visa; the tracker follows each traveller\'s documents and embassy steps.',
    title: 'Country + type, e.g. "Dubai Tourist Visa · 30 days · Single entry".',
    places: 'Country; the dates the offer is valid.',
    details: 'Visa type, entry, validity, stay, processing time and the documents needed.',
    stock: 'Applications you can take and your net price (embassy fee + service).',
    extraAfterStock: [
      S([sec('inv-visa')], 'Visa product', 'Tick "Full visa product": fees per adult / child, express service, the documents checklist (passport front / back…) and policies. Each booking gets a tracker per traveller.'),
    ],
  },
  Helicopter: {
    intro: 'A helicopter listing: seats on a shuttle / joy ride, or the whole helicopter.',
    title: 'Route + operator, e.g. "Phata → Kedarnath · Pawan Hans · One way".',
    places: 'Helipad from / to and the dates it flies.',
    details: 'Operator, trip type, flight duration, weight limit. "Private flight price" + "up to persons" lets buyers book the whole helicopter.',
    stock: 'Seats per day and your net price per person.',
  },
  Cruise: {
    intro: 'A cruise: a ship and itinerary with several sail dates and cabin categories.',
    title: 'Ship + route + nights, e.g. "Cordelia · Mumbai – Goa – Mumbai · 3N".',
    places: 'Departure and arrival ports.',
    details: 'Tick "Full cruise page" for the ship, day-by-day ports, cabin categories with photos and several sail dates with per-person fares; cabins are held per sail date.',
    stock: 'With the full cruise page, sail dates, cabins and fares come from the cruise details.',
    extra: [S([sec('inv-cruise')], 'Full cruise page', 'Ship, ports, cabin categories, sail dates with 2-sharing, single, 3rd / 4th guest and child fares; port charges and gratuities at cost.')],
  },
  Event: {
    intro: 'An event: shows with seats, tables or standing zones and e-tickets with a QR code.',
    title: 'Event + city + date, e.g. "Sunburn Arena · Mumbai · 14 Dec".',
    places: 'City and venue.',
    details: 'Tick "Seating, shows and e-tickets" to design the venue (templates), add shows, prices per section, early-bird and group offers.',
    stock: 'With seating, tickets and prices come from the venue sections and shows.',
    extra: [S([sec('inv-event')], 'Seating and shows', 'Seated rows, banquet tables, standing zones; templates for auditorium, hall, ground; shows with their own prices; gate check-in by QR.')],
  },
  Insurance: {
    intro: 'Travel insurance plans: only agencies with a verified IRDAI licence / POSP number can list them (My Profile).',
    title: 'Insurer + plan, e.g. "Tata AIG · Travel Guard · Asia".',
    places: 'Region covered and the dates you sell it.',
    details: 'Insurer, plan type, region, sum insured, cover highlights, policy wording link, claim contact. The price table below: price per traveller by trip length × age (0 = not covered).',
    stock: 'Policies you can sell; the "from" price is the lowest in the table.',
  },
  Rail: {
    intro: 'Rail passes (Eurail and others).',
    title: 'Pass + class, e.g. "Eurail Global Pass · 7 days in 1 month · 2nd class".',
    places: 'Region and countries.',
    details: 'Operator, pass type, class, format, validity. Pass options: adult / youth / senior / child prices per option.',
    stock: 'Passes you can sell and your net price per pass.',
  },
  Charter: {
    intro: 'A charter: a private jet, helicopter, yacht or coach, priced per trip, hour or day.',
    title: 'Type + model + base, e.g. "Private jet · Citation XLS+ · Mumbai".',
    places: 'Base / departure and the area or route.',
    details: 'Charter type, model, guests. The charter terms: per trip / hour / day, minimum and maximum hours or days, most guests, extras.',
    stock: 'How many aircraft / boats / vehicles (the fleet per date).',
  },
} as Record<InventoryCategory, CatGuide>

const DEFAULT: CatGuide = { intro: 'Fill the form top to bottom; the checklist on the right ticks as you go.', title: 'A clear title buyers understand at a glance.', places: 'Where and when.', details: 'The product details.', stock: 'How many and your net price.' }

/** The guide tour for the product chosen on the Add / Edit listing form. */
export function listingTour(cat: InventoryCategory, label: string, edit: boolean): Tour {
  const g = G[cat] ?? DEFAULT
  const steps: (TourStep & { optional?: boolean })[] = [
    S(undefined, `${edit ? 'Edit' : 'Add'} ${/^[AEIOU]/.test(label) ? 'an' : 'a'} ${label} listing`, `${g.intro} We go section by section; press Next. The checklist on the right shows what is still missing.`, false),
    S([sec('inv-category')], 'Product type', edit ? 'The product can\'t change after saving; make a new listing for another product.' : `${label} is chosen. Each product has its own form, so pick the right one first.`),
    S([field('Title'), sec('inv-basic')], 'Title', g.title),
    S([sec('inv-basic')], 'Places and dates', g.places),
    S([sec('inv-details')], `${label} details`, g.details),
    ...(g.extra ?? []),
    S([sec('inv-stock')], 'Stock and your price', `${g.stock} Net price = your own (Mine) price.`),
    ...(g.extraAfterStock ?? []),
    S([sec('inv-prices')], 'Price for each customer type', 'Mine (your own use), My agent (agents you know), Handshake (connected through MP4) and Open (unknown agents). Leave one empty to use your own price.'),
    S([sec('inv-photos')], 'Photos', 'At least 3 good photos. Listings with photos get many more requests; the first photo is the cover.'),
    S([sec('inv-policies')], 'Inclusions and policies', g.policies ?? 'One item per line for inclusions and exclusions; the cancellation policy and terms protect you in a dispute.'),
    S([sec('inv-sharing')], 'Who can see it', 'Private (in-house), Selected agents, or the whole network (by plan). "Allow resale" lets connected agents resell it.'),
    S([sec('inv-mode')], 'Booking mode', 'Online = buyers book at once; Request only = you accept, counter or decline; Offline = handshake request, you send a payment link.'),
    S([sec('inv-checklist')], 'Checklist', 'Red items are required, amber ones make the listing better. Click an item to jump to it.'),
    S([sec('inv-submit')], edit ? 'Save' : 'Publish', `${edit ? 'Save your changes.' : 'Publish.'} Later, the Seats button on My Inventory adds, reduces or blocks seats without editing the whole listing.`),
  ]
  return { id: `listing-${cat}`, title: `Add ${label} listing`, summary: `Step by step for ${label}`, audience: 'agent', page: '/app/inventory/new', steps }
}

/** Only the package page steps (button inside the Package page card). */
export function packageTour(): Tour {
  return { id: 'listing-package', title: 'Package page', summary: 'Itinerary, prices, payments', audience: 'agent', page: '/app/inventory/new', steps: PACKAGE_STEPS.slice(1) }
}

/** One-line tips under each section, per product (shown on the form). */
export const TIPS: Partial<Record<InventoryCategory, Partial<Record<'basic' | 'details' | 'stock', string>>>> = Object.fromEntries(
  Object.entries(G).map(([k, g]) => [k, { basic: `${g.title} ${g.places}`, details: g.details, stock: g.stock }]),
)
