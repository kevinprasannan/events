# Marketplace4Travel (MP4) External API

Reference for developers who connect another system to Marketplace4Travel.

Version: Partner API **v2** and Distribution API **v1** (both with booking and callbacks). Last updated: 26 Nov 2026.

Machine-readable files in this folder:

- `mp4-external-api.openapi.json`: OpenAPI 3.0.3 description of both APIs.
- `mp4-external-api.postman_collection.json`: Postman v2.1 collection (set `baseUrl` and `apiKey`).

---

## Contents

1. [Overview: which API to use](#1-overview-which-api-to-use)
2. [Getting a key (for the business contact)](#2-getting-a-key-for-the-business-contact)
3. [Base URLs and environments](#3-base-urls-and-environments)
4. [Authentication](#4-authentication)
5. [Conventions](#5-conventions)
6. [Errors](#6-errors)
7. [Rate limits and look-to-book](#7-rate-limits-and-look-to-book)
8. [Pagination, versioning, webhooks](#8-pagination-versioning-webhooks)
9. [Partner API v2: endpoints](#9-partner-api-v2-endpoints)
10. [Product-specific booking options (`rate`)](#10-product-specific-booking-options-rate)
11. [Your first booking, step by step](#11-your-first-booking-step-by-step)
12. [Booking statuses and payment](#12-booking-statuses-and-payment)
13. [Distribution API v1: endpoints](#13-distribution-api-v1-endpoints)
14. [FAQ](#14-faq)
15. [Callbacks (webhooks)](#15-callbacks-webhooks)
16. [Changelog](#16-changelog)

---

## 1. Overview: which API to use

Marketplace4Travel (MP4) is a B2B marketplace where travel agencies buy and sell travel products with each other: flights (group blocks, series fares), hotels, holidays, transfers and cars, visas, activities, sightseeing, insurance, rail passes, buses, cruises, events, MICE, charters, helicopters and airport services. Each agency on MP4 has its own stock and its own connected suppliers ("handshakes").

MP4 offers two external APIs. Both belong to **one MP4 agency** (the "seller" or "agency" below). You never get a key from MP4 itself; you get it from the agency you work with.

Since 26 Nov 2026 **both keys have the same booking calls** (availability, select / quote, book, my bookings, cancel) with the same request and response shapes, the same errors and the same **callbacks** (section 15), so a portal can switch from one key to the other by changing only the base path and the key. Only what you see and the prices differ.

| | Partner API v2 | Distribution API v1 |
|---|---|---|
| Path | `/api/v2/partner` | `/api/v1/distribution` |
| Key prefix | `m4tp_` | `m4t_` |
| Who issues the key | The agency, one key per partner | The agency, one key for the whole agency |
| What you get | The agency's own stock **plus** listings of its suppliers that allow resale through partner channels, at **your** price (the agency's price + your markup) | Only the agency's **own** listings marked "API distribution", at the agency's **Open** price |
| Can you book? | Yes: quote, book, list, fetch, cancel | Yes, the same calls (section 9 paths under `/api/v1/distribution`); plus the original read-only feed `/inventory` |
| Prices on the booking calls | The agency's price + your markup | The agency's **own net price** (it is the agency's own key) |
| Payment of bookings | On your credit with the agency, or offline | `Offline`: the agency's own sale, collected by the agency |
| Callbacks | Yes, per partner key | Yes, for the agency's key |
| Product details | Full: seat maps, rate cards, packages, cruise sailings, event shows | The same on `/catalog`; basic listing fields on the old `/inventory` feed |
| Agency plan needed | Premium Plus (as an add-on) or Premium Plus API (included) | Premium Plus API |
| Use it when | You sell the agency's products in your own system and want bookings to flow back automatically | You are the agency: your own website / app sells and books your own stock (or you only need a content / price feed) |

If you are a partner of an agency, use **Partner API v2**. If you are the agency itself connecting your own website or app to your own stock, use your own key on **v1**: same calls, your own prices.

---

## 2. Getting a key (for the business contact)

### Partner API v2 key

1. The agency must be on the **Premium Plus API** plan (the partner API is included), or on **Premium Plus** with the **Partner API add-on** (bought for 30 days at a time from its wallet or its monthly bill). Below Premium Plus there is no partner API.
2. In the MP4 agent portal the agency opens **Network → API & partners → Partner keys** (address `/app/network/api?tab=partners`; also from Settings → All settings → Website & APIs → Partner API; the old address `/app/partner-api` opens it).
3. It presses **Add partner** and fills in:
   - **Partner name** and **contact email** (yours);
   - **Markup for this partner**: a percentage or a fixed amount added to the agency's own price. Every price you see in the API already includes it;
   - **Credit limit**: how much you may owe the agency on unpaid bookings. With credit above 0, bookings are made on credit. With credit 0, bookings are made and you pay the agency offline (bank transfer, link, etc., as agreed between you);
   - **API calls a day** and **Calls per booking** (look-to-book limits, optional; see section 7);
   - **Can make bookings** (untick for a read-only key) and **Active**.
4. MP4 shows the key **once** (`m4tp_` followed by 32 characters). The agency sends it to you securely. MP4 stores only a hash of it; a lost key cannot be shown again.
5. The agency can later edit the markup, credit, limits and on/off switch, or press **New key** (rotate). Rotating stops the old key at once.
6. The **callback** button (hook icon) on each partner sets that partner's callback address, events and signing secret (section 15).
7. An agency can have up to 10 partners by default (MP4 admin setting).

There is no prepaid balance for API partners. Prepaid balances exist only for sub-agents on agency websites.

### What a partner sees

- The agency's own active listings where the agency ticked **"Allow in partner portals & API"** on the listing.
- Listings of the agency's handshake suppliers that the supplier marked **"Allow in partner portals & API"**. These are sold under the agency's brand: sentences naming the supplier are removed from descriptions and cancellation policies.
- Listings must be active, not past their end date, and (for listings without date-wise rates) have stock left.
- Events appear only when the organiser allows the API channel for that event.

### Distribution API v1 key

1. The agency must be on the **Premium Plus API** plan.
2. In the agent portal: **Network → API & partners → Your API key** (address `/app/network/api?tab=key`; the old `/app/api` opens it), then **Generate key**.
3. The key (`m4t_` followed by random characters) is shown once. **Regenerate key** replaces it at once; **Revoke** removes it.
4. Only listings where the agency ticked **"Also publish to other portals through your API"** (API distribution) are in the feed and the booking calls. The same page lists the agency's listings with an **In API** switch for each.
5. The same tab sets the key's **callback** (section 15). The **Callbacks log** tab shows every callback sent for both key types; **Docs** has the base URLs and examples.

---

## 3. Base URLs and environments

| Environment | Base URL |
|---|---|
| Production (your live server) | `https://your-domain.com` |
| Production (later) | The final Marketplace4Travel domain. MP4 will announce it; keep the host configurable. |
| Test | The same server. Ask MP4 or your agency for a **test key** issued by one of the test agencies ("Test Agency - …"). Test agencies' listings are sample data. |

Full endpoint addresses are the base URL plus the path, for example `https://your-domain.com/api/v2/partner/catalog`.

Only HTTPS is supported on the live server.

---

## 4. Authentication

Send the key in a header on every request:

```
X-Api-Key: m4tp_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx   (Partner API v2)
X-Api-Key: m4t_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx    (Distribution API v1)
```

- There is no OAuth, token exchange or IP allow-list. Keep the key on your server, never in a browser or mobile app.
- A v1 key does not work on v2 and a v2 key does not work on v1 (both return `401 Invalid API key.`).

| Situation | Status | Body |
|---|---|---|
| Header missing or empty | 401 | `{"message":"Missing X-Api-Key header."}` |
| Unknown key, rotated key, partner switched off, agency account not active | 401 | `{"message":"Invalid API key."}` |
| v2: the agency's partner API is no longer included in its plan / add-on expired | 403 | `{"message":"This seller's partner API is not active. Ask them to renew it."}` |
| v2: key is read-only and you call `POST /bookings` | 403 | `{"message":"This API key can read content but not book."}` |
| v1: the agency is no longer on Premium Plus API | 403 | `{"message":"API access needs the Premium Plus API plan."}` |

The booking calls are the same on both keys; a v1 key sees the agency's own bookings made with that key, a v2 key only its partner's bookings (another key's reference returns 404).

---

## 5. Conventions

- **Format:** JSON in and out, UTF-8. Send `Content-Type: application/json` on POST.
- **Field names:** camelCase (`inventoryId`, `travelDate`). Request field names are not case-sensitive, but use camelCase.
- **Enums are strings:** `"category": "Bus"`, `"payment": "Credit"`, `"channel": "Api"`. In query strings the category may also be its number (`?category=4`), but use the name.
- **Dates you send:** `yyyy-MM-dd` (e.g. `"2026-12-15"`). A full ISO date-time is also accepted. Other formats (`15/12/2026`) are refused with 400.
- **Dates you receive:** ISO 8601. Calendar dates come as midnight without a zone (`"2026-12-15T00:00:00"`); read only the date part. A few nested product fields (cruise sail dates) carry a `Z`; also read only the date part.
- **Timestamps** (`createdAt`, `updatedAt`) are UTC. Some responses include the trailing `Z` and some do not; always treat them as UTC.
- **Local times:** flight, bus, event show and transfer pickup times are local to the place (airport, boarding point, venue, pickup point). Event show `start` is the local start time.
- **Money:** a decimal number plus a 3-letter `currency` (`INR`, `AED`, `USD`). Each product is priced in its seller's currency; there is no conversion. Amounts are rounded to 2 decimals.
- **Your price:** every price in Partner API v2 is **your** price: the agency's price plus the markup the agency set for you. You never see the agency's cost or its supplier's price. Distribution API v1: the booking calls (`/catalog`, `/quote`, `/bookings`) show the agency's own net price; the old `/inventory` feed shows its **Open** price (its price for unknown agents).
- **Images:** listing `images` are paths on the MP4 server (e.g. `/uploads/202611/abc.jpg` or `/demo/showcase/bus.svg`). Prefix them with the base URL.
- **Nulls:** optional fields may be `null` or missing; treat both the same.
- **IDs:** listing ids (`id`, `inventoryId`) are integers. Booking references are strings like `API261126Y5W23`.

---

## 6. Errors

Every business-rule error is JSON with one field:

```json
{ "message": "Only 37 seat(s) available." }
```

Show `message` to your staff; it is written for people. Do not parse it.

Request-format errors (wrong JSON, wrong type, missing required field, bad enum in the query) use **the same shape**, with `message` first and the fields in `errors` (since 26 Nov 2026; before they came as ASP.NET "problem details"):

```json
{
  "message": "Invalid request. CustomerName: The CustomerName field is required.",
  "errors": { "CustomerName": ["The CustomerName field is required."] }
}
```

So every 4xx / 5xx answer, including 429, has a `message`.

| Status | Meaning | Typical messages |
|---|---|---|
| 400 | The request can't be done as sent | `Only 37 seat(s) available.` · `You chose 1 seat(s) for 2 traveller(s).` · `A private flight books all 5 seats of the helicopter.` · `This plan does not cover a traveller aged 85.` · `Cancellation already requested.` · `This order (INR 5,460.00) is more than your available credit (…). Please contact the agency.` · problem-details for malformed JSON |
| 401 | Key missing or not valid | see section 4 |
| 403 | Key valid but not allowed | see section 4 |
| 404 | Listing or booking not found, or not available to this key | `This product is not available.` · `Not found` |
| 409 | The record changed at the same moment | `The record was changed by someone else. Please refresh and try again.` |
| 429 | Too many requests, or look-to-book limit reached | `{"message": …}`; the rate limit also sends `Retry-After`. See section 7 |
| 500 | Unexpected server error | `Something went wrong. Please try again.` |

A product the agency's supplier can't sell at the moment returns 400 `This product is temporarily unavailable. Please try again later or contact the agency.` (the agency is alerted with the real reason).

---

## 7. Rate limits and look-to-book

### Rate limit (both keys)

- **120 requests per minute per key** (fixed one-minute window), counted on every v1 and v2 endpoint (v1: per agency key, including the old `/inventory` feed).
- The allowance belongs to a key that authenticated. Requests without a key, or with an unknown or made-up key, share one allowance per IP address (so random keys can't be used to get around the limit).
- Over the limit: **HTTP 429** with a `Retry-After` header (seconds until the window opens) and a JSON body:
  ```json
  { "message": "Too many requests. Please wait 42 second(s) and try again." }
  ```

### Look-to-book (Partner API v2 only; the agency's own v1 key is not counted)

MP4 counts "looks" to stop systems that search a lot and never book. On the Partner API these calls count as one look each:

- `GET /catalog`
- `GET /catalog/{id}`
- `POST /quote`

`/rates`, `/bus-seats`, `/event-seats`, `/cruise-cabins` and the booking endpoints are not counted.

Limits are per UTC day. Two levels apply:

1. **Your key:** a daily maximum (default 2,000) and a ratio: after the first free looks (default 50), you may make up to N looks per booking made today (default 300). Example with the defaults: 0 bookings → 50 looks; 1 booking → 350; 2 bookings → 650; never more than 2,000. The agency can set lower limits for your key.
2. **The agency's whole channel** (its website and all its API partners together), set by MP4 per plan.

When MP4 has the look-to-book control switched on and you go over:

- Your key's limit **blocks**: HTTP 429 with a message, for example:
  ```json
  { "message": "Your API key has made 50 searches for 0 booking(s) today, the most allowed without booking more. Searching opens again tomorrow. Contact the agency for a higher limit." }
  ```
  When the ratio is the reason, a booking also raises the allowance at once (the message says "tomorrow", but a new booking unblocks it the same day).
- A "warn only" limit (agency channel limits on some plans) lets the call through and adds a response header `X-Look-Warning` (URL-encoded text). Log it and slow down.

Cache catalog and item responses (for example 5 to 15 minutes) and quote only when a user is really pricing a booking.

---

## 8. Pagination, versioning, webhooks

- **Pagination:** none. `GET /catalog` returns every product available to your key. `GET /bookings` returns your **latest 200** bookings, newest first. Keep your own booking references; fetch older bookings one by one with `GET /bookings/{reference}`.
- **Versioning:** the version is in the path (`/v1/`, `/v2/`). New optional response fields may be added at any time without a new version; ignore fields you don't know. Removing or renaming fields would come with a new version.
- **Callbacks (webhooks):** yes, since 26 Nov 2026. Set a callback address per key and MP4 POSTs every status change of the bookings made with that key (section 15). Keep a slow poll of `GET /bookings/{reference}` (for example hourly for open bookings) as a safety net.
- **Idempotency:** there is no idempotency key. A `POST /bookings` that times out may or may not have created a booking. Always send your own `externalReference`, and before retrying check `GET /bookings` for a booking with that `externalReference`.

---

## 9. Booking API endpoints (both keys)

Base path: `{baseUrl}/api/v2/partner` with a partner key (`X-Api-Key: m4tp_…`), or `{baseUrl}/api/v1/distribution` with the agency's own key (`X-Api-Key: m4t_…`). **The paths, bodies and answers below are the same on both.** The examples use v2; for v1 change the base path and the key. "Counts as a look" applies to v2 only.

| # | Method | Path | Purpose | Counts as a look |
|---|---|---|---|---|
| 1 | GET | `/catalog` | All products with your prices | yes |
| 2 | GET | `/catalog/{id}` | One product with full details | yes |
| 3 | GET | `/catalog/{id}/rates` | Prices and stock by date (date-wise products) | no |
| 4 | GET | `/catalog/{id}/bus-seats?date=` | Bus seats already taken on a date | no |
| 5 | GET | `/catalog/{id}/event-seats?show=` | Event seats taken and standing tickets left for a show | no |
| 6 | GET | `/catalog/{id}/cruise-cabins` | Cabins left per sail date and cabin category | no |
| 6a | GET | `/catalog/{id}/tour-slots?date=` | Sightseeing / activities: places left per time slot on a date | no |
| 7 | POST | `/quote` | Exact price for a booking | yes |
| 8 | POST | `/bookings` | Book | no |
| 9 | GET | `/bookings` | Your latest 200 bookings | no |
| 10 | GET | `/bookings/{reference}` | One booking | no |
| 11 | POST | `/bookings/{reference}/cancel` | Cancel, or ask to cancel | no |

### 9.1 GET /catalog

Lists every product available to your key, with full details, sorted by start date then title.

**Query parameters**

| Name | Type | Required | Meaning |
|---|---|---|---|
| `category` | string | no | One category: `Airline`, `Hotel`, `Holidays`, `Bus`, `Car`, `Visa`, `Activity`, `Sightseeing`, `Helicopter`, `Cruise`, `Event`, `Insurance`, `Rail`, `Charter`, `Mice`, `AirportService`. An unknown value returns 400. |

**Response 200**

| Field | Type | Meaning |
|---|---|---|
| `supplier` | string | The agency's name (the brand you are buying from) |
| `count` | integer | Number of items |
| `items` | array of [Product](#product-object) | The products |

```bash
curl -H "X-Api-Key: $MP4_KEY" "https://your-domain.com/api/v2/partner/catalog?category=Airline"
```

```json
{
  "supplier": "Example Travels",
  "count": 1,
  "items": [
    {
      "id": 3,
      "category": "Airline",
      "title": "DEL → GOI Group Block | IndiGo",
      "description": "DEL → GOI Group Block | IndiGo. Contact the seller for group requirements.",
      "origin": "New Delhi (DEL)",
      "destination": "Goa (GOI)",
      "startDate": "2026-12-08T00:00:00",
      "endDate": "2026-12-08T00:00:00",
      "available": 40,
      "unit": "seat",
      "currency": "INR",
      "price": 4264.0,
      "isPerNight": false,
      "useRateCalendar": false,
      "attributes": {
        "airline": "IndiGo", "flightNumber": "6E 2134", "departureTime": "06:00", "arrivalTime": "08:35",
        "duration": "2h 35m", "aircraft": "Airbus A320neo", "stops": "Non-stop", "cabinClass": "Economy",
        "baggage": "15 kg", "fareType": "Group block", "tripType": "One way", "refundable": "Partially refundable"
      },
      "images": [],
      "inclusions": "15 kg check-in",
      "exclusions": "Seat selection, meals",
      "cancellationPolicy": "Cancellation up to 7 days before: 50% refund.",
      "instant": true,
      "rateCard": null, "package": null, "bus": null, "visa": null, "cruise": null, "event": null
    }
  ]
}
```

Errors: 400 (bad category), 401, 403, 429.

#### Product object

| Field | Type | Meaning |
|---|---|---|
| `id` | integer | Listing id. Use it as `inventoryId` |
| `category` | string | Product category (see above) |
| `title` | string | Title |
| `description` | string \| null | Description |
| `origin`, `destination` | string \| null | Places. Flights: `"City (IATA)"` |
| `startDate`, `endDate` | date \| null | First and last date the product can be used / booked |
| `available` | integer | Units left (listing level). For date-wise products see `/rates` |
| `unit` | string | What one unit is: `seat`, `room`, `person`, `vehicle`, `pass`, `traveller`, `charter`, `delegate`, `ticket`, … |
| `currency` | string | 3-letter currency of every price of this product |
| `price` | number | Your "from" price per unit (for hotels: per room per night) |
| `isPerNight` | boolean | Price is per night: send `nights` when quoting / booking |
| `useRateCalendar` | boolean | Prices and stock are date-wise: call `/rates` and send `travelDate` |
| `attributes` | object | Category facts as text (airline, flight number, times, hotel name, star rating, meal plan, …). Seller-only fields (PNRs, cost tables) are removed |
| `images` | string[] | Picture paths on the MP4 server |
| `inclusions`, `exclusions`, `cancellationPolicy` | string \| null | Terms |
| `instant` | boolean | `true`: the booking is normally confirmed at once. `false`: the agency's supplier confirms it (`Pending` first) |
| `rateCard` | object \| null | Car / transfer rate card at your prices (section 10.1) |
| `package` | object \| null | Holidays, tours, activities, sightseeing, MICE: itinerary, add-ons, occupancy fares, choices, time slots, ticket types |
| `bus` | object \| null | Bus seat map, boarding / dropping points, cancellation slabs |
| `visa` | object \| null | Visa facts, documents and per-applicant prices |
| `cruise` | object \| null | Ship, itinerary, cabins, sail dates and fares |
| `event` | object \| null | Venue, sections, shows and section prices |

### 9.2 GET /catalog/{id}

One product, same shape as a catalog item.

| Path parameter | Type | Meaning |
|---|---|---|
| `id` | integer | Listing id |

```bash
curl -H "X-Api-Key: $MP4_KEY" "https://your-domain.com/api/v2/partner/catalog/111"
```

Response 200 (bus listing, seat list trimmed):

```json
{
  "id": 111,
  "category": "Bus",
  "title": "Chennai → Bengaluru | AC Seater + Sleeper",
  "description": "Pick exact seats: ladies' seats, a blocked seat, seater below and sleepers above.",
  "origin": "Chennai",
  "destination": "Bengaluru",
  "startDate": "2026-11-27T00:00:00",
  "endDate": "2026-12-26T00:00:00",
  "available": 1410,
  "unit": "seat",
  "currency": "INR",
  "price": 945.0,
  "isPerNight": false,
  "useRateCalendar": true,
  "attributes": { "operator": "Example Bus Co", "busType": "AC Seater / Sleeper", "departureTime": "21:00", "arrivalTime": "05:15",
                  "boardingPoint": "Chennai Koyambedu", "droppingPoint": "Bengaluru Majestic" },
  "images": ["/demo/showcase/bus.svg"],
  "inclusions": "Seat, water, blanket",
  "exclusions": "Meals",
  "cancellationPolicy": "90% refund 48 h before, 75% 24 h, 50% 12 h, none after.",
  "instant": true,
  "rateCard": null,
  "package": null,
  "bus": {
    "layout": "Seater + Sleeper", "decks": 2, "rows": 10, "cols": 4,
    "seats": [
      { "id": "1", "deck": 0, "row": 0, "col": 0, "kind": "Seater", "ladies": true,  "blocked": false, "price": 945.0 },
      { "id": "2", "deck": 0, "row": 0, "col": 2, "kind": "Seater", "ladies": false, "blocked": false, "price": 945.0 }
    ],
    "boarding": [
      { "id": "b1", "name": "Chennai Koyambedu", "time": "21:00", "dayOffset": 0, "landmark": "Platform 4", "phone": "044 0000 0000" },
      { "id": "b2", "name": "Guindy", "time": "21:30", "dayOffset": 0, "landmark": "Near the flyover", "phone": null }
    ],
    "dropping": [
      { "id": "d1", "name": "Bengaluru Hebbal", "time": "04:30", "dayOffset": 1, "landmark": null, "phone": null },
      { "id": "d2", "name": "Bengaluru Majestic", "time": "05:15", "dayOffset": 1, "landmark": "Platform 12", "phone": null }
    ],
    "amenities": ["Water bottle", "Blanket", "Charging point", "CCTV", "GPS live tracking"],
    "cancellation": [ { "hoursBefore": 48, "refundPercent": 90 }, { "hoursBefore": 24, "refundPercent": 75 },
                      { "hoursBefore": 12, "refundPercent": 50 }, { "hoursBefore": 0, "refundPercent": 0 } ],
    "duration": "8h 15m",
    "fromPrice": 945.0
  },
  "visa": null, "cruise": null, "event": null
}
```

Errors: 401, 403, 404 `This product is not available.`, 429.

### 9.3 GET /catalog/{id}/rates

Prices and stock per date for products with `useRateCalendar: true`. Returns open dates from today with stock, up to 120 dates. For other products it returns `[]`.

```bash
curl -H "X-Api-Key: $MP4_KEY" "https://your-domain.com/api/v2/partner/catalog/111/rates"
```

```json
[
  { "date": "2026-11-27T00:00:00", "price": 945.00, "available": 47 },
  { "date": "2026-11-28T00:00:00", "price": 945.00, "available": 47 }
]
```

| Field | Type | Meaning |
|---|---|---|
| `date` | date | The date |
| `price` | number | Your price per unit on that date (per night for hotels). For flights with fare buckets this is the date's base fare; the quote adds the open bucket's step, so always quote |
| `available` | integer | Units left on that date |

Errors: 401, 403, 404.

### 9.4 GET /catalog/{id}/bus-seats

Seats already held on a travel date. Pick free seats from the `bus.seats` map (not `blocked`, not in `taken`) and send them in `rate.bus.seats`.

| Query | Type | Required | Meaning |
|---|---|---|---|
| `date` | date | yes | Travel date (`yyyy-MM-dd`). Missing → 400 `Send the travel date: ?date=yyyy-MM-dd.`; a listing that is not a bus → 400 `This product is not a bus with a seat map.` |

```bash
curl -H "X-Api-Key: $MP4_KEY" "https://your-domain.com/api/v2/partner/catalog/111/bus-seats?date=2026-12-05"
```

```json
{ "date": "2026-12-05T00:00:00", "taken": ["2", "3"], "female": ["3"], "free": 45 }
```

| Field | Type | Meaning |
|---|---|---|
| `taken` | string[] | Seat ids already held |
| `female` | string[] | Taken seats held by a female traveller (to respect ladies-next-to-ladies rules) |
| `free` | integer | Seats left |

### 9.5 GET /catalog/{id}/event-seats

Seats taken on one show and tickets left in each standing section.

| Query | Type | Required | Meaning |
|---|---|---|---|
| `show` | string | yes | Show id from `event.shows[].id`. Missing → 400 problem-details |

```bash
curl -H "X-Api-Key: $MP4_KEY" "https://your-domain.com/api/v2/partner/catalog/120/event-seats?show=p1"
```

```json
{ "showId": "p1", "taken": [], "standingLeft": { "GA": 300 }, "left": 423 }
```

| Field | Type | Meaning |
|---|---|---|
| `taken` | string[] | Seat ids taken (`"{sectionId}-{row}{number}"`, e.g. `PS-A12`; table seats per the section) |
| `standingLeft` | object | Standing section id → tickets left |
| `left` | integer | All places left on the show |

### 9.6 GET /catalog/{id}/cruise-cabins

Cabins left per sail date and cabin category.

```bash
curl -H "X-Api-Key: $MP4_KEY" "https://your-domain.com/api/v2/partner/catalog/119/cruise-cabins"
```

```json
[
  { "sailingId": "s1", "date": "2026-12-10T00:00:00Z", "left": { "I1": 10, "O1": 8, "B1": 6, "S1": 2 } },
  { "sailingId": "s2", "date": "2026-12-24T00:00:00Z", "left": { "I1": 10, "O1": 8, "B1": 6, "S1": 2 } }
]
```

`left` maps a cabin category id (`cruise.cabins[].id`) to the cabins left.

### 9.7 POST /quote

Exact price for what you are about to book. Use the same body you will book with (minus customer fields). A quote does not hold stock.

**Body**

| Field | Type | Required | Meaning |
|---|---|---|---|
| `inventoryId` | integer | yes | Listing id |
| `quantity` | integer | yes | Units (seats, rooms, persons, vehicles, cabins, charters…). At least 1: 0 or less → 400 `Quantity must be at least 1.` |
| `travelDate` | date | depends | Required for date-wise products and for buses, tours, charters. Defaults to the listing's start date otherwise |
| `nights` | integer | for per-night products | 1 to 60; default 1 |
| `rate` | object | depends | Product-specific choices (section 10). `rate.optionId` may be left out when no option applies (`{}` is fine) |

**Response 200**

| Field | Type | Meaning |
|---|---|---|
| `unitPrice` | number | Your price per unit, for the whole stay (per-night products: already × nights) |
| `total` | number | `unitPrice × quantity`: what the booking will cost you |
| `nights` | integer | Nights priced (1 for non-hotel products) |
| `currency` | string | Currency |
| `details` | string \| null | What was priced, as text (seats, rooms, choices, journey, show…). It is saved on the booking as `serviceDetails` |

```bash
curl -X POST "https://your-domain.com/api/v2/partner/quote" \
  -H "X-Api-Key: $MP4_KEY" -H "Content-Type: application/json" \
  -d '{"inventoryId":111,"quantity":2,"travelDate":"2026-12-05","rate":{"optionId":"","bus":{"seats":["2","3"],"boardingId":"b1","droppingId":"d2"}}}'
```

```json
{
  "unitPrice": 945.0,
  "total": 1890.0,
  "nights": 1,
  "currency": "INR",
  "details": "Seats 2 (seater), 3 (seater) · Boarding: Chennai Koyambedu 21:00 (Platform 4) · Dropping: Bengaluru Majestic 05:15 (+1 day)"
}
```

Errors: 400 (stock, date, product rules, malformed body), 401, 403, 404, 429 (rate limit or look-to-book).

Since 26 Nov 2026 a quote **refuses whatever the booking would refuse**: a travel date in the past or outside the listing's dates, the MICE minimum group, "choose your seats" on buses / events / cruises, tickets / time slot on tours, insurance without `rate.insurance` (trip days and each traveller's age), rail passes with options without `rate.rail`. Send the same body you will book with. Stock can still change between the quote and the booking.

### 9.8 POST /bookings

Books. Behind your booking MP4 makes the agency's own booking: from its own stock (normally confirmed at once) or from its supplier on the agency's credit (the supplier confirms it).

**Body**

| Field | Type | Required | Meaning |
|---|---|---|---|
| `inventoryId` | integer | yes | Listing id |
| `quantity` | integer | yes | Units (min 1) |
| `travelDate` | date | depends | As for `/quote` |
| `nights` | integer | per-night products | As for `/quote` |
| `rate` | object | depends | As for `/quote` (section 10) |
| `customerName` | string | **yes** | Lead traveller's name |
| `customerEmail` | string | no | Lead traveller's email (MP4 does not email API customers) |
| `customerPhone` | string | recommended | Mobile with country code, e.g. `+919800000000` |
| `travellers` | array of Traveller | recommended | One per traveller. Visas and flights need names (and passport numbers where the product needs them) |
| `notes` | string | no | Notes for the agency |
| `externalReference` | string | recommended | Your own booking reference. Returned on every read; use it to find a booking after a timeout |

**Traveller**

| Field | Type | Required | Meaning |
|---|---|---|---|
| `name` | string | yes | Full name as on the ID |
| `age` | integer | no | Age in years |
| `gender` | string | no | `Male`, `Female` or `Other` |
| `documentNumber` | string | no | Passport / ID number |

**Response 200:** a [Booking](#booking-object).

```bash
curl -X POST "https://your-domain.com/api/v2/partner/bookings" \
  -H "X-Api-Key: $MP4_KEY" -H "Content-Type: application/json" \
  -d '{
    "inventoryId": 111, "quantity": 2, "travelDate": "2026-12-05",
    "customerName": "Asha Kumar", "customerEmail": "asha@example.com", "customerPhone": "+919800000000",
    "travellers": [ { "name": "Asha Kumar", "age": 34, "gender": "Female" }, { "name": "Ravi Kumar", "age": 36, "gender": "Male" } ],
    "notes": "Window seats if possible",
    "externalReference": "PARTNER-REF-1001",
    "rate": { "optionId": "", "bus": { "seats": ["2", "3"], "boardingId": "b1", "droppingId": "d2" } }
  }'
```

```json
{
  "id": 2,
  "reference": "API261126Y5W23",
  "channel": "Api",
  "status": "Confirmed",
  "externalReference": "PARTNER-REF-1001",
  "inventoryId": 111,
  "title": "Chennai → Bengaluru | AC Seater + Sleeper",
  "category": "Bus",
  "origin": "Chennai",
  "destination": "Bengaluru",
  "travelDate": "2026-12-05T00:00:00",
  "nights": 1,
  "quantity": 2,
  "travellers": [
    { "name": "Asha Kumar", "age": 34, "gender": "Female", "documentNumber": null },
    { "name": "Ravi Kumar", "age": 36, "gender": "Male", "documentNumber": null }
  ],
  "customerName": "Asha Kumar",
  "customerEmail": "asha@example.com",
  "customerPhone": "+919800000000",
  "currency": "INR",
  "unitPrice": 945.0,
  "totalAmount": 1890.0,
  "payment": "Credit",
  "paid": false,
  "supplierReference": null,
  "ticketDetails": null,
  "attachmentUrl": null,
  "cancelRequested": false,
  "createdAt": "2026-11-26T13:22:54.5732355Z",
  "costAmount": null,
  "bookingReference": null,
  "customerLabel": null,
  "fromSupplier": false,
  "serviceDetails": "Seats 2 (seater), 3 (seater) · Boarding: Chennai Koyambedu 21:00 (Platform 4) · Dropping: Bengaluru Majestic 05:15 (+1 day)"
}
```

**Errors**

| Status | Example |
|---|---|
| 400 | `{"message":"Invalid request. CustomerName: The CustomerName field is required.","errors":{…}}` |
| 400 | `{"message":"This order (INR 5,460.00) is more than your available credit (1,000.00). Please contact the agency."}` |
| 400 | `{"message":"Only 37 seat(s) available."}` · `{"message":"Choose your seats on the seat map."}` · `{"message":"Quantity must be at least 1."}` |
| 400 | `{"message":"This product is temporarily unavailable. Please try again later or contact the agency."}` (supplier side failed) |
| 401 / 403 | Key problems; `This API key can read content but not book.` |
| 404 | `This product is not available.` |
| 429 | Rate limit |

#### Booking object

| Field | Type | Meaning |
|---|---|---|
| `id` | integer | Internal id |
| `reference` | string | MP4 booking reference (`API` + `yyMMdd` + 5 characters). Use it on the other booking endpoints |
| `channel` | string | Always `Api` here |
| `status` | string | `Pending`, `Confirmed`, `CancellationRequested`, `Cancelled`, `Rejected`, `Failed` (section 12) |
| `externalReference` | string \| null | Your reference |
| `inventoryId`, `title`, `category`, `origin`, `destination` | | The product booked |
| `travelDate` | date \| null | Travel / service / show / sail date |
| `nights` | integer | Nights |
| `quantity` | integer | Units |
| `travellers` | Traveller[] | As sent |
| `customerName`, `customerEmail`, `customerPhone` | | As sent |
| `currency`, `unitPrice`, `totalAmount` | | Your price, fixed at booking time |
| `payment` | string | `Credit` (on your credit with the agency) or `Offline` (pay the agency outside MP4) |
| `paid` | boolean | The agency has marked it paid |
| `supplierReference` | string \| null | PNR / confirmation number. **Only when `Confirmed`** and the agency has entered it |
| `ticketDetails` | string \| null | Ticket / voucher details. Only when `Confirmed` |
| `attachmentUrl` | string \| null | Path of the ticket / voucher file on the MP4 server. Only when `Confirmed` |
| `cancelRequested` | boolean | You asked to cancel a confirmed booking |
| `createdAt` | date-time (UTC) | When booked |
| `serviceDetails` | string \| null | What was booked (seats, rooms, journey, choices…) |
| `costAmount`, `bookingReference`, `customerLabel` | null | Always `null` for partners (agency-only fields) |
| `fromSupplier` | boolean | Always `false` for partners (agency-only field) |

### 9.9 GET /bookings

Your latest 200 bookings, newest first. No query parameters.

```bash
curl -H "X-Api-Key: $MP4_KEY" "https://your-domain.com/api/v2/partner/bookings"
```

Response 200: an array of [Booking](#booking-object).

### 9.10 GET /bookings/{reference}

One of your bookings. A reference of another partner returns 404.

```bash
curl -H "X-Api-Key: $MP4_KEY" "https://your-domain.com/api/v2/partner/bookings/API261126Y5W23"
```

Response 200: a [Booking](#booking-object). Errors: 401, 403, 404 `Not found`.

### 9.11 POST /bookings/{reference}/cancel

- **Pending** booking: cancelled at once (`status: "Cancelled"`). Stock is released; the agency's purchase from its supplier is withdrawn.
- **Confirmed** booking: becomes a **cancellation request** (`status: "CancellationRequested"`, `cancelRequested: true`). The agency decides and handles any refund under the product's cancellation policy; the status turns `Cancelled` when it does.
- Already `Cancelled`, `Rejected` or `Failed`: 400 `This order is already closed.`
- Asked twice on a confirmed booking: 400 `Cancellation already requested.`

**Body** (required; send `{}` when you have no reason)

| Field | Type | Required | Meaning |
|---|---|---|---|
| `reason` | string | no | Why, shown to the agency |
| `email` | string | no | Not used by the Partner API |

```bash
curl -X POST "https://your-domain.com/api/v2/partner/bookings/API261126Y5W23/cancel" \
  -H "X-Api-Key: $MP4_KEY" -H "Content-Type: application/json" \
  -d '{"reason":"Customer changed plans"}'
```

Response 200: the [Booking](#booking-object), e.g. `"status": "CancellationRequested", "cancelRequested": true`.

---

## 10. Product-specific booking options (`rate`)

Send these in `rate` on both `/quote` and `/bookings`. Read the ids (service ids, seat ids, show ids, cabin ids, …) from `GET /catalog/{id}`.

`rate` object:

| Field | Type | Used for |
|---|---|---|
| `optionId` | string, optional | Car service id, `"km"` (price by km) or `"private"` (helicopter). Leave out (or `""`) for everything else |
| `guided` | boolean | Car: the guided price of a service (`guidedPrice`) |
| `extras` | string[] | Car: rate-card extra ids. Holidays / tours / activities: package add-on ids (`package.addons[].id`) |
| `vehicleId` | string | Car: another vehicle on the rate card (`rateCard.vehicles[].id`) |
| `trip` | object | Car transfers and price by km: the journey |
| `bus` | object | Bus: seats, boarding, dropping |
| `tour` | object | Sightseeing / activities: time slot and ticket types |
| `visa` | object | Visa: adults, children, express |
| `cruise` | object | Cruise: sail date and cabins |
| `event` | object | Event: show, seats, standing tickets |
| `package` | object | Holidays priced by occupancy |
| `choices` | object | Holidays with choices (hotel, flight, transport, meal) |
| `hotel` | object | Hotel rooms by occupancy |
| `insurance` | object | Insurance: trip days and ages |
| `rail` | object | Rail pass option and travellers |
| `charter` | object | Charter: hours / days, guests, extras |

Products not listed below (simple flights, airport services, plain hotels, plain holidays, MICE) need no `rate`; send `quantity`, `travelDate` and `nights` as relevant. All examples below are real quotes from the test server.

### 10.1 Car rate card: services, extras, vehicles

`product.rateCard`:

```json
{
  "options": [
    { "id": "maa-city", "group": "Airport transfer", "place": "Chennai Airport (MAA)", "title": "City centre", "price": 1575.0,
      "guidedPrice": null, "hours": null, "km": 20, "returnPrice": 2940.0, "shared": false, "minutes": 45, "freeWaitMinutes": 60, "meetGreet": true },
    { "id": "full", "group": "Hourly hire", "place": null, "title": "Full day (8 hrs / 80 km)", "price": 3360.0, "hours": 8, "km": 80 }
  ],
  "extras": [ { "id": "seat", "label": "Child seat", "price": 262.5 }, { "id": "assist", "label": "Meet & assist", "price": 525.0 } ],
  "transfer": { "nightPercent": 25, "nightFrom": "22:00", "nightTo": "06:00", "freeCancelHours": 24, "minNoticeHours": 3 },
  "km": { "cities": ["Chennai"], "maxKm": 400, "freeWaitMinutes": 45, "meetGreet": true },
  "vehicles": [
    { "id": "suv", "name": "SUV (Toyota Innova Crysta)", "seats": 6, "bags": 4, "prices": { "maa-city": 2415.0, "maa-omr": 2940.0, "full": 4725.0 }, "km": true }
  ]
}
```

- `group`: `Airport transfer`, `Train station`, `Bus station` (transfers, need `trip`), `Hourly hire`, `Tour`, `Day trip`, `Other`.
- `shared: true` = priced per person (quantity = persons); otherwise per vehicle.
- A vehicle's `prices` lists only the services it offers; `km: true` means it can be booked by km.
- `quantity` = vehicles (or persons on a shared service). Passengers and bags in `trip` decide how many vehicles are needed; too few → 400.

**Hourly hire / tour / day trip**

```json
{ "inventoryId": 112, "quantity": 1, "travelDate": "2026-12-21", "rate": { "optionId": "full", "guided": false } }
```
→ `{"unitPrice":3360.0,"total":3360.0,"details":"Hourly hire: Full day (8 hrs / 80 km) · 8 hrs / 80 km", …}`

**Transfer** (`trip` required)

| `trip` field | Type | Meaning |
|---|---|---|
| `return` | boolean | Return journey too (uses `returnPrice`) |
| `pickupAt` | date-time | Pickup, local time at the pickup point (`2026-12-20T23:30:00`) |
| `flightNumber` | string | Arriving flight / train number |
| `adults`, `children`, `infants` | integer | Passengers |
| `bags` | integer | Bags |
| `pickupAddress`, `dropAddress` | string | Exact addresses |
| `returnAt`, `returnFlightNumber` | | Return pickup and flight |
| `reverse` | boolean | `true` = from the zone to the airport / station (departure transfer) |

```json
{
  "inventoryId": 112, "quantity": 1,
  "rate": {
    "optionId": "maa-city", "vehicleId": "suv", "extras": ["seat"],
    "trip": { "return": true, "pickupAt": "2026-12-20T23:30:00", "flightNumber": "6E 123", "adults": 3, "children": 1, "bags": 3,
              "pickupAddress": "Terminal 1", "dropAddress": "Hotel X, Egmore", "returnAt": "2026-12-23T10:00:00", "returnFlightNumber": "6E 456" }
  }
}
```
→ `{"unitPrice":5334.00,"total":5334.00,"details":"SUV (Toyota Innova Crysta) · Chennai Airport (MAA) → City centre · Private · Return · Pickup 20 Dec 2026 23:30 (6E 123) · 3 adult(s), 1 child(ren), 3 bag(s) · … · Night surcharge 25% · Meet & greet · 60 min free waiting · Free cancellation up to 24 h …", …}`

The night surcharge (`transfer.nightPercent` between `nightFrom` and `nightTo`, local time) and the minimum notice (`minNoticeHours`) apply automatically.

**Price by km** (`optionId: "km"`, when `rateCard.km` is present or a vehicle has `km: true`). Send `trip.from` and `trip.to` as place names (city, airport, area). MP4 works out the distance itself; a `km` you send is ignored.

```json
{ "inventoryId": 112, "quantity": 1,
  "rate": { "optionId": "km", "trip": { "return": false, "pickupAt": "2026-12-20T10:00:00", "adults": 2, "children": 0, "bags": 2,
                                        "from": "Chennai Airport (MAA)", "to": "Mahabalipuram" } } }
```
→ `{"unitPrice":1155.0,"total":1155.0,"details":"Chennai Airport (MAA) → Mahabalipuram · about 54 km · Private · One way · …", …}`

### 10.2 Bus: seats, boarding, dropping

1. `GET /catalog/{id}` → `bus.seats`, `bus.boarding`, `bus.dropping`.
2. `GET /catalog/{id}/bus-seats?date=` → taken seats.
3. Quote / book with one seat per traveller (`quantity` = number of seats).

```json
{ "inventoryId": 111, "quantity": 2, "travelDate": "2026-12-05",
  "rate": { "optionId": "", "bus": { "seats": ["2", "3"], "boardingId": "b1", "droppingId": "d2" } } }
```
→ `"details": "Seats 2 (seater), 3 (seater) · Boarding: Chennai Koyambedu 21:00 (Platform 4) · Dropping: Bengaluru Majestic 05:15 (+1 day)"`

Each seat is priced by its own `price` (seat types may differ). Booking without `rate.bus` is refused (`Choose your seats on the seat map.`); a quote without it returns the "from" price. Seats count ≠ quantity → 400 `You chose 1 seat(s) for 2 traveller(s).`

### 10.3 Event: show, seats, standing tickets

`product.event` has `sections` (each with `id`, `name`, `kind` = `Seated` / `Tables` / `Standing`, layout, `price` at your level) and `shows` (`id`, local `start`, `prices` per section id), plus `earlyBird`, `groupMin`, `groupPercent`, `maxPerOrder`.

```json
{ "inventoryId": 120, "quantity": 3,
  "rate": { "optionId": "", "event": { "showId": "p1", "seats": ["PS-A5", "PS-A6"], "standing": { "GA": 1 } } } }
```
→ `{"unitPrice":1755.25,"total":5265.75,"details":"Show Fri 11 Dec 2026 19:00 · Music Academy Hall · Premium seats: A5, A6 · Standing × 1 · early bird 15% off", …}`

Standing only:

```json
{ "inventoryId": 126, "quantity": 2, "rate": { "optionId": "", "event": { "showId": "p1", "standing": { "GA": 2 } } } }
```

Seats plus standing tickets must equal `quantity`. Check `/event-seats?show=` first. Early-bird and group offers are applied automatically.

### 10.4 Cruise: sail date and cabins

`product.cruise` has `cabins` (`id`, `name`, `maxGuests`, …) and `sailings` (`id`, `date`, `fares[]` with `cabinId`, `perPerson` (2 sharing), `single`, `third` (3rd / 4th guest), `child`, `cabins` for sale). Port charges and gratuities per guest are added at cost.

`quantity` = cabins; one room per cabin:

```json
{ "inventoryId": 119, "quantity": 1,
  "rate": { "optionId": "", "cruise": { "sailingId": "s1", "rooms": [ { "cabinId": "B1", "adults": 2, "children": 1 } ] } } }
```
→ `{"unitPrice":90615.0,"total":90615.0,"details":"Sailing 10 Dec 2026 · Test Explorer · 3 nights · 1 cabin(s), 3 guest(s) · Balcony: 2 adult(s) + 1 child(ren) · Port charges & gratuities 5000 per guest included", …}`

Check `/cruise-cabins` for cabins left. Booking without rooms is refused (`Choose your cabin(s).`).

### 10.5 Hotel rooms by occupancy

`quantity` = rooms; `nights` = nights. Without `rate.hotel` every room is priced at the double-room rate. With it, each room's single / extra adult / child rate is applied:

```json
{ "inventoryId": 107, "quantity": 2, "travelDate": "2026-12-20", "nights": 2,
  "rate": { "optionId": "", "hotel": { "rooms": [ { "adults": 1, "childBed": 0, "childNoBed": 0 }, { "adults": 3, "childBed": 1, "childNoBed": 0 } ] } } }
```
→ `{"unitPrice":21000.00,"total":42000.00,"nights":2,"details":"Room 1: 1 adult (single) · Room 2: 3 adults + 1 child (extra bed)", …}`

The number of rooms must equal `quantity`. The Partner API does not show the hotel's occupancy limits; an impossible room is refused with 400 (`Up to 3 adults per room.`, `This hotel has no extra bed for children.`).

### 10.6 Holiday packages: occupancy, choices, add-ons

`product.package.fares` (when present) lists occupancy prices at your level: `twin` (= listing price, per person), `singleSupplement`, `triple`, `childWithBed`, `childNoBed`, `infant`, with `hasSingle` / `hasTriple` / … flags. `product.package.options` lists choice groups (`key`: `hotel`, `flight`, `transport`, `meal`; `choices[]` with `id`, `name`, `adult` / `child` / `infant` difference). The first choice of each group is included in the base price. `product.package.addons` lists add-ons per person.

```json
{ "inventoryId": 109, "quantity": 3, "travelDate": "2026-12-15",
  "rate": { "optionId": "",
            "package": { "twin": 2, "single": 0, "triple": 0, "childBed": 1, "childNoBed": 0, "infant": 1 },
            "choices": { "hotel": "h4", "flight": "f1" },
            "extras": ["a1"] } }
```
→ `{"unitPrice":38640.00,"total":115920.00,"details":"2 adult(s) twin share · 1 child(ren) with bed · 1 infant(s) · Hotels: Deluxe 4★ · Flights: IndiGo from Bengaluru · Transport: Sharing coach (SIC) · Meals: CP (breakfast) · Add-ons: Candlelight dinner · GST as applicable", …}`

Rules: `twin` even, `triple` a multiple of 3, at least one adult, `twin + single + triple + childBed + childNoBed` = `quantity` (infants are charged but take no place). A choice group you leave out = its first choice. Without `package`, every traveller pays the listing price (choices and add-ons still apply per person).

MICE packages work the same way; they also have a minimum group (`attributes.minGroup`): a booking below it is refused.

### 10.7 Sightseeing / activities: time slot and tickets

`product.package.slots` (`id`, `time`, `capacity`, `label`) and `product.package.tickets` (`id`, `name`, `ageRange`, `price`).

```json
{ "inventoryId": 116, "quantity": 3, "travelDate": "2026-12-10",
  "rate": { "optionId": "", "tour": { "slotId": "s1", "tickets": { "t1": 2, "t2": 1 } }, "extras": ["t1"] } }
```
→ `{"unitPrice":1680.0,"total":5040.0,"details":"09:00 (Morning) · 2 × Adult · 1 × Child · Add-ons: Hotel pickup and drop", …}`

Tickets must add up to `quantity`. When the tour has slots or ticket types, both are required to book. `extras` are `package.addons[].id`.

### 10.8 Visa: applicants and express

```json
{ "inventoryId": 114, "quantity": 3, "rate": { "optionId": "", "visa": { "adults": 2, "children": 1, "express": true } } }
```
→ `{"unitPrice":9590.00,"total":28770.00,"details":"United Arab Emirates Tourist visa (single entry) · 2 adult(s), 1 child(ren) · Express, about 1 working day(s)", …}`

`adults + children` = `quantity`. `product.visa.prices` shows `adult`, `child`, `expressExtra` at your level; `product.visa.documents` lists what each traveller needs. Send each applicant in `travellers` with the passport number in `documentNumber`. The agency collects documents with you outside the API.

### 10.9 Helicopter: per seat or private flight

Per seat: no `rate`, `quantity` = seats. Private flight (whole helicopter): `optionId: "private"` and `quantity` = all seats of the helicopter (`attributes.privateSeats`):

```json
{ "inventoryId": 117, "quantity": 5, "travelDate": "2026-12-12", "rate": { "optionId": "private" } }
```
→ `{"unitPrice":6300.0,"total":31500.0,"details":"Private flight: the whole helicopter for up to 5 persons", …}`

Another quantity → 400 `A private flight books all 5 seats of the helicopter.` The Partner API does not show the private price in the product; quote it.

### 10.10 Insurance: trip length and ages

`quantity` = travellers; one age per traveller.

```json
{ "inventoryId": 127, "quantity": 2, "travelDate": "2026-12-20", "rate": { "optionId": "", "insurance": { "days": 10, "ages": [35, 65] } } }
```
→ `{"unitPrice":1501.5,"total":3003.0,"details":"Insurance: 10 day(s), 2 traveller(s), ages 35, 65", …}`

Errors: `This plan does not cover a traveller aged 85.`, `This plan covers trips up to 90 days.` Always send `rate.insurance`: without it the quote returns only the plan's lowest ("from") price.

### 10.11 Rail passes: option and travellers

```json
{ "inventoryId": 129, "quantity": 3,
  "rate": { "optionId": "", "rail": { "optionId": "g4-2", "adults": 2, "youths": 0, "seniors": 0, "children": 1 } } }
```
→ `{"unitPrice":16100.00,"total":48300.00,"details":"4 travel days in 1 month · 2nd class: 2 adult, 1 child", …}`

Travellers must add up to `quantity`. **Note:** the Partner API v2 product does not yet list the pass options and their ids; ask the agency for them (see section 14). Without `rate.rail` the pass is priced at the listing price.

### 10.12 Charter: hours / days, guests, extras

`quantity` = aircraft / boats / vehicles. `units` = hours or days (or 1 for a per-trip price).

```json
{ "inventoryId": 131, "quantity": 1, "travelDate": "2026-12-18",
  "rate": { "optionId": "", "charter": { "units": 3, "guests": 6, "time": "10:00", "route": "BOM-GOI-BOM", "extras": ["cat", "lounge"] } } }
```
→ `{"unitPrice":709800.00,"total":709800.00,"details":"Charter: 3 hours · 6 guest(s) · start 10:00 · extras: Premium catering, Private lounge + fast track · route: BOM-GOI-BOM", …}`

Errors: `Choose 2 to 12 hours.`, `One charter takes up to 8 guests: …`. **Note:** the Partner API v2 product does not yet show the charter terms (basis, minimum / maximum hours, capacity, extra ids); ask the agency (section 14). Without `rate.charter` the minimum hours and 1 guest are priced.

### 10.13 Flights with fare buckets

No `rate` needed. Seats are sold cheapest bucket first; a booking across two buckets is priced seat by seat (`details: "Fare: 18 × Saver + 1 × Value"`). On date-wise flights send `travelDate` from `/rates` and always quote: the date's bucket step is added to the rate shown.

```json
{ "inventoryId": 152, "quantity": 2, "travelDate": "2026-12-16" }
```
→ `{"unitPrice":22575.00,"total":45150.00,"nights":1,"currency":"INR","details":"Fare: 2 × Value"}`

### 10.14 Not available through the Partner API

- Live supplier-API flights, live airport-service packages and live sports tickets (they need a search session in the agent portal).
- Product requests, transfer requests and agreed deals.
- Voucher codes and offers (partners always pay the price shown).
- Travellers' document uploads and the visa tracker.

---

## 11. Your first booking, step by step

The examples use `$BASE = https://your-domain.com/api/v2/partner` and `$MP4_KEY = m4tp_xxxxxxxx`.

1. **List products**
   ```bash
   curl -H "X-Api-Key: $MP4_KEY" "$BASE/catalog?category=Bus"
   ```
   Pick an item, note `id`, `useRateCalendar`, `isPerNight`, `instant`.

2. **Read the product**
   ```bash
   curl -H "X-Api-Key: $MP4_KEY" "$BASE/catalog/111"
   ```
   Read the seat map, boarding and dropping points.

3. **Find a date** (date-wise products)
   ```bash
   curl -H "X-Api-Key: $MP4_KEY" "$BASE/catalog/111/rates"
   curl -H "X-Api-Key: $MP4_KEY" "$BASE/catalog/111/bus-seats?date=2026-12-05"
   ```

4. **Quote**
   ```bash
   curl -X POST "$BASE/quote" -H "X-Api-Key: $MP4_KEY" -H "Content-Type: application/json" \
     -d '{"inventoryId":111,"quantity":2,"travelDate":"2026-12-05","rate":{"optionId":"","bus":{"seats":["2","3"],"boardingId":"b1","droppingId":"d2"}}}'
   ```
   Show `total` and `currency` to your user.

5. **Book** with the same choices plus the customer and travellers, and your own `externalReference` (section 9.8). Save `reference`.

6. **Follow the status**
   ```bash
   curl -H "X-Api-Key: $MP4_KEY" "$BASE/bookings/API261126Y5W23"
   ```
   `Confirmed` → read `supplierReference`, `ticketDetails`, `attachmentUrl`. `Pending` → poll again later.

7. **Cancel** (if needed)
   ```bash
   curl -X POST "$BASE/bookings/API261126Y5W23/cancel" -H "X-Api-Key: $MP4_KEY" -H "Content-Type: application/json" -d '{"reason":"Customer changed plans"}'
   ```
   A pending booking is cancelled at once; a confirmed one becomes `CancellationRequested` until the agency decides.

---

## 12. Booking statuses and payment

| Status | Meaning | What you do |
|---|---|---|
| `Pending` | Waiting for the agency or its supplier to confirm. Stock is held | Poll. You may cancel at once |
| `Confirmed` | Confirmed. PNR / voucher appear in `supplierReference`, `ticketDetails`, `attachmentUrl` once the agency enters them | Deliver to your customer |
| `CancellationRequested` | You asked to cancel a confirmed booking; the agency decides | Poll; refunds follow the product's cancellation policy and are settled with the agency |
| `Cancelled` | Closed: cancelled by you before confirmation, or by the agency | Nothing |
| `Rejected` | The agency or its supplier declined | Offer something else |
| `Failed` | Rare: the order has no booking behind it | Contact the agency |

**Instant or not:** bookings from the agency's own stock are normally confirmed at once (`instant: true`). Products from the agency's suppliers on "request" or "offline" terms start as `Pending` (`instant: false`).

**Payment:** MP4 does not take payment from API partners.

- With the agency's own key (v1) every booking is `payment: "Offline"`: it is the agency's own sale and the agency collects from its customer. Bookings from its own stock are confirmed at once.

- `payment: "Credit"`: the booking uses your credit with the agency. Credit in use = unpaid credit bookings not cancelled or rejected (including ones with a cancellation request). The agency marks bookings paid (`paid: true`) when you settle.
- `payment: "Offline"`: your credit limit is 0; pay the agency as agreed between you.

Disputes, PNR problems and changes are between you and the agency. MP4 is the technical platform.

---

## 13. Distribution API v1: endpoints

Base path: `{baseUrl}/api/v1/distribution`. Header `X-Api-Key: m4t_…`. Not counted for look-to-book; rate limited like v2 (section 7).

**Booking calls:** every path of section 9 (`/catalog`, `/catalog/{id}`, `/catalog/{id}/rates`, `/bus-seats`, `/event-seats`, `/cruise-cabins`, `/tour-slots`, `/quote`, `/bookings`, `/bookings/{reference}`, `/bookings/{reference}/cancel`) works here with the same bodies and answers. What differs:

- products = the agency's own active listings with "API distribution" on (no supplier content);
- prices = the agency's own net price (no markup);
- bookings are the agency's own API orders (`channel: "Api"`, reference `API…`, `payment: "Offline"`), in its My Portal → Orders, Sales pulse, CRM and Accounts like other API orders; own stock is confirmed at once;
- `GET /bookings` returns only bookings made with the agency's own key.

The original read-only feed stays exactly as it was:

| # | Method | Path | Purpose |
|---|---|---|---|
| 1 | GET | `/inventory` | All active listings the agency publishes through its API |
| 2 | GET | `/inventory/{id}` | Current price, stock and status of one listing |

### 13.1 GET /inventory

| Query | Type | Required | Meaning |
|---|---|---|---|
| `category` | string | no | One category (as in section 9.1) |
| `updatedSince` | date or date-time (UTC) | no | Only listings changed at or after this moment. Use the largest `updatedAt` you received last time |

Response 200:

| Field | Type | Meaning |
|---|---|---|
| `seller` | string | The agency's name |
| `count` | integer | Number of items |
| `items[]` | object | `id`, `category`, `title`, `description`, `origin`, `destination`, `startDate`, `endDate`, `available`, `unit`, `currency`, `price` (the agency's Open price, listing level), `attributes` (seller-only fields removed), `images`, `inclusions`, `exclusions`, `cancellationPolicy`, `updatedAt` (UTC) |

```bash
curl -H "X-Api-Key: $MP4_V1_KEY" "https://your-domain.com/api/v1/distribution/inventory?category=Airline&updatedSince=2026-11-01"
```

```json
{
  "seller": "Example Air Consolidators",
  "count": 1,
  "items": [
    {
      "id": 1,
      "category": "Airline",
      "title": "DEL → DXB Series Fare | Emirates",
      "description": "DEL → DXB Series Fare | Emirates. Contact the seller for group requirements.",
      "origin": "New Delhi (DEL)",
      "destination": "Dubai (DXB)",
      "startDate": "2026-12-16T00:00:00",
      "endDate": "2026-12-16T00:00:00",
      "available": 2,
      "unit": "seat",
      "currency": "INR",
      "price": 20223.0,
      "attributes": { "airline": "Emirates", "flightNumber": "EK 511", "departureTime": "04:15", "arrivalTime": "06:35", "duration": "3h 50m",
                      "aircraft": "Boeing 777-300ER", "stops": "Non-stop", "cabinClass": "Economy", "baggage": "30 kg + 7 kg cabin",
                      "fareType": "Series fare", "tripType": "One way", "refundable": "Non-refundable" },
      "images": [],
      "inclusions": "Taxes included\nCheck-in baggage 30 kg",
      "exclusions": "Seat selection\nExtra baggage",
      "cancellationPolicy": "Non-refundable. Name change allowed up to 72 hours before departure at INR 2,500.",
      "updatedAt": "2026-11-26T13:04:06.5220788"
    }
  ]
}
```

Notes:

- Only listings with status Active are listed. A listing that is paused, sold out or no longer published simply stops appearing; with `updatedSince` you will not see it leave. Re-read the full list (without `updatedSince`) regularly, for example daily, and drop ids that are gone, or check them with `GET /inventory/{id}`.
- `price` is the listing-level price. Date-wise prices, seat maps, rate cards and packages are not in v1; use Partner API v2 for them.
- Errors: 400 (bad `category` / date), 401, 403.

### 13.2 GET /inventory/{id}

A quick price / stock check of one listing published through the API (whatever its status).

```bash
curl -H "X-Api-Key: $MP4_V1_KEY" "https://your-domain.com/api/v1/distribution/inventory/1"
```

```json
{ "id": 1, "available": 2, "price": 20223.00, "currency": "INR", "status": "Active" }
```

`status`: `Draft`, `Active`, `Paused`, `SoldOut`, `Expired`. Errors: 401, 403, 404 `Not found` (unknown id, another agency's listing, or not published through the API).

---

## 14. FAQ

**Which currency will I be charged in?** The product's `currency`, which is the seller's currency. MP4 does not convert. Agree any exchange with the agency.

**Do prices include tax?** Prices are what you pay the agency. Taxes are as the agency sets them (for example "GST as applicable" in `details`). Ask the agency for its invoice terms.

**Can I hold seats without booking?** No. A quote does not hold stock. A `Pending` booking holds stock until it is confirmed, rejected or cancelled.

**A booking call timed out. Did it go through?** Check `GET /bookings` for your `externalReference` before retrying (section 8).

**How do I know when a booking is confirmed or the PNR is added?** Set a callback (section 15): you get `booking.confirmed` and `booking.ticketed`. You can also read `GET /bookings/{reference}`.

**Why do I get 429 with a message?** You reached your look-to-book limit (section 7). Cache catalog data, quote less, or ask the agency for a higher limit.

**Why do I get 429 "Too many requests"?** More than 120 requests in a minute on your key. Wait the `Retry-After` seconds.

**Why can't I see a product the agency sells on MP4?** It must be marked "Allow in partner portals & API" by the agency (and by its supplier, for supplier products), be active, within its dates and in stock.

**Rail pass options and charter terms are not in the product. How do I book them?** The Partner API v2 product does not yet carry the rail pass option list (`rail.optionId`) or the charter terms (hours range, capacity, extra ids). Ask the agency for them until they are added to the API.

**Can I get the agency's supplier name or cost?** No. You only see the agency as your supplier and your own price.

**Who handles complaints, PNR problems, changes and refunds?** The agency you book with. MP4 provides the technology and technical support only.

**Is there a sandbox?** Use a test key from a test agency on the live server (section 3). Test listings are named "ALL - …" or "TEST - …" and are not real offers.

---

## 15. Callbacks (webhooks)

When a booking made with a key changes, MP4 sends a `POST` with JSON to that key's callback address. Both key types work the same way.

### Setting it up (the agency)

- Own key: **Network → API & partners → Your API key → Callbacks for your key**. Partner key: **Partner keys** tab → the hook button on the partner.
- **Callback address**: `https://…` only (on a test server `http://localhost` is also allowed). Addresses on private or local networks are refused.
- **Events to send** (default all), **Send callbacks** on / off.
- On the first save MP4 makes a **signing secret** (`whsec_…`) and shows it **once**; give it to the developer. **New secret** replaces it at once. MP4 keeps it encrypted and never shows it again (only its first characters).
- **Send test callback** sends a `ping` now and shows your server's answer. The **Callbacks log** tab lists the last 100 callbacks (time, key, event, reference, state, HTTP status, attempts, next retry, error) with **Resend**.

### Events

| Type | When |
|---|---|
| `booking.created` | A booking was made with this key |
| `booking.confirmed` | Confirmed (also right after `booking.created` when confirmed at once) |
| `booking.rejected` | The agency or its supplier declined |
| `booking.cancelled` | Cancelled (by you before confirmation, or by the agency, including an approved cancellation request) |
| `booking.cancellation_requested` | A cancellation of a confirmed booking was asked |
| `booking.cancellation_declined` | The cancellation request was turned down; the booking stays confirmed |
| `booking.ticketed` | PNR / ticket / voucher added or changed (`supplierReference`, `ticketDetails`, `attachmentUrl`) |
| `booking.changed` | A schedule / terminal / flight / date / cancellation change was sent on the booking; `data.changes` lists it |
| `booking.payment` | The agency marked the booking paid |
| `ping` | Test button only |

### Request

```http
POST /your/callback HTTP/1.1
Content-Type: application/json; charset=utf-8
User-Agent: MP4-Callbacks/1.0
X-M4T-Event: booking.confirmed
X-M4T-Delivery: evt_3f2c0d8e9b1a4c7d8e2f00112233aabb
X-M4T-Timestamp: 1795700000
X-M4T-Signature: sha256=5d41402abc4b2a76b9719d911017c592...

{
  "id": "evt_3f2c0d8e9b1a4c7d8e2f00112233aabb",
  "type": "booking.confirmed",
  "createdAt": "2026-11-26T13:22:55.120Z",
  "apiVersion": "v2",
  "data": { "reference": "API261126Y5W23", "status": "Confirmed", "externalReference": "PARTNER-REF-1001", "inventoryId": 111, "...": "the Booking object" }
}
```

- `id` = `X-M4T-Delivery`: unique per event and **the same on every retry**. Store it and ignore repeats.
- `apiVersion`: `v1` (agency's own key) or `v2` (partner key).
- `data` is exactly the [Booking object](#booking-object) as `GET /bookings/{reference}` returns it at that moment; `booking.changed` adds `data.changes`: `[{ "kind", "oldValue", "newValue", "note", "actionRequired", "respondBy" }]`.
- Events can arrive out of order after retries; use `data.status` and `createdAt`, or re-read `GET /bookings/{reference}`.

### Verify the signature

`X-M4T-Signature` = `sha256=` + lower-case hex of **HMAC-SHA256(secret, timestamp + "." + raw body)**. Use the raw body bytes as received, compare in constant time, and refuse timestamps older than 5 minutes.

C#:

```csharp
using System.Security.Cryptography; using System.Text;
static bool Verify(string secret, string timestamp, string rawBody, string header)
{
    var hash = HMACSHA256.HashData(Encoding.UTF8.GetBytes(secret), Encoding.UTF8.GetBytes(timestamp + "." + rawBody));
    var expected = "sha256=" + Convert.ToHexString(hash).ToLowerInvariant();
    return CryptographicOperations.FixedTimeEquals(Encoding.UTF8.GetBytes(expected), Encoding.UTF8.GetBytes(header ?? ""));
}
```

Node.js (Express with `express.raw({ type: 'application/json' })`):

```js
const crypto = require('crypto')
function verify(secret, req) {
  const expected = 'sha256=' + crypto.createHmac('sha256', secret).update(req.headers['x-m4t-timestamp'] + '.' + req.body.toString('utf8')).digest('hex')
  const got = req.headers['x-m4t-signature'] || ''
  return got.length === expected.length && crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(got))
}
```

Python:

```python
import hmac, hashlib
def verify(secret: str, timestamp: str, raw_body: bytes, header: str) -> bool:
    expected = 'sha256=' + hmac.new(secret.encode(), timestamp.encode() + b'.' + raw_body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, header or '')
```

### Answer and retries

- Answer any **2xx within 10 seconds** (do the work afterwards). Redirects are not followed.
- Anything else (no answer, 3xx, 4xx, 5xx) is retried after **1 minute, 5 minutes, 30 minutes, 2 hours and 6 hours** (6 attempts in all), then marked failed in the log, where the agency can **Resend** it.
- Callbacks switched off or removed: queued callbacks are marked failed.
- Callbacks never slow down or block a booking.

## 16. Changelog

| Date | Version | Change |
|---|---|---|
| 26 Nov 2026 | v1 + v2 | The agency's own key (v1) gets the same booking calls as v2 (catalog, rates, seats / cabins / slots, quote, bookings, cancel); callbacks for both key types (signed, retried, test button, delivery log); quantity below 1 refused; quotes refuse what bookings refuse; `rate.optionId` optional; request-format errors as `{message}`; rate limit on the authenticated key with JSON 429 + `Retry-After`; `bus-seats` needs a date and a bus; new page Network → API & partners |
| 26 Nov 2026 | Docs | First complete external reference for Partner API v2 and Distribution API v1, with OpenAPI and Postman files |
| 2026 | Partner API v2 | Catalog, item, date-wise rates, bus seats, event seats, cruise cabins, quote, book, list, fetch and cancel bookings; product options for cars and transfers (incl. price by km and vehicles), buses, events, cruises, hotel rooms, holiday occupancy and choices, tours, visas, helicopters, insurance, rail, charters; per-partner markup, credit and look-to-book limits |
| 2026 | Distribution API v1 | Read-only inventory feed (`/inventory`, `/inventory/{id}`) of listings marked "API distribution" |
