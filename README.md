# Marketplace4Travel

A B2B marketplace where travel agents buy and sell travel products with each other: airline, hotel, holidays, bus, car, visa, activity, sightseeing, helicopter, cruise and events.

**Core flow:** sellers create inventory and buyers send requests. A **handshake** (the seller accepts the buyer) builds access and trust. Bookings, markups and credit are all handled in the system.

## Stack

| Part | Tech |
|---|---|
| API | ASP.NET Core (.NET 10), EF Core, JWT auth |
| Database | SQLite for now (one file, no server needed). Switch to SQL Server later with one setting |
| Web | React 19, Vite, TypeScript, Tailwind CSS v4, TanStack Query |

```
server/Marketplace4Travel.Api   ASP.NET Core API (also serves the built web app from wwwroot)
client/                          React app (Vite)
```

## Run locally

Requirements: .NET 10 SDK and Node 20 or later.

```bash
# 1. API on http://localhost:5082 (creates a SQLite DB with demo data on first run)
cd server/Marketplace4Travel.Api
dotnet run

# 2. Web app on http://localhost:5174 (proxies /api to the API)
cd client
npm install
npm run dev
```

Or build the web app into the API and use a single URL:

```bash
cd client && npm run build        # outputs to server/Marketplace4Travel.Api/wwwroot
cd ../server/Marketplace4Travel.Api && dotnet run   # open http://localhost:5082
```

### Demo accounts (development only)

| Login | Password | Plan / role |
|---|---|---|
| admin@eventgaruda.com | `Admin@1234` | Admin |
| skyline@eventgaruda.com | `Demo@1234` | Premium Plus API (airline, helicopter) |
| coastal@eventgaruda.com | `Demo@1234` | Premium Plus (hotel, holidays, cruise) |
| himalaya@eventgaruda.com | `Demo@1234` | Premium (shares with selected agents) |
| cityshows@eventgaruda.com | `Demo@1234` | Basic Plus (private inventory only) |
| buyer@eventgaruda.com | `Demo@1234` | Basic (buyer, connected to Skyline and Himalaya) |
| globe@eventgaruda.com | `Demo@1234` | Basic (pending request to Skyline) |

**OTP in development:** the OTP is shown on screen and written to the API log. The code `123456` is also always accepted. Both are switched off in production by default (`Otp:ExposeInResponse`, `Otp:MasterCode`).

To reset the demo data, stop the API and delete `marketplace4travel.dev.db`.

## Business rules

### Plans (cumulative)

| # | Plan | Unlocks |
|---|---|---|
| 1 | Basic | Register and buy from all marketplace content |
| 2 | Basic Plus | Own inventory, in-house use (private) |
| 3 | Premium | Share inventory with selected agents |
| 4 | Premium Plus | Share inventory to the marketplace |
| 5 | Premium Plus API | Own API key to distribute inventory to other portals |

Agents request an upgrade (online or offline payment with a reference). An admin approves it, and the plan is then valid for 1 year. The rules live in `Domain/PlanRules.cs`.

### Visibility and the handshake

- **Private:** only the seller sees it and can book it in-house.
- **Selected agents:** only connected buyers the seller ticks.
- **Marketplace (open stock):** every logged-in agent sees the listing *and the price*, and can send a **booking request** without a handshake.
- **API distribution:** a flag on a listing (plan 5). The listing appears in `GET /api/v1/distribution/inventory` with header `X-Api-Key`.

**Booking request flow (no handshake needed):**
1. The buyer opens the listing and clicks **Send booking request**. Stock is held, and the seller gets an in-app alert, an email and an SMS with the buyer's phone and email.
2. The seller contacts the buyer (call, WhatsApp or email buttons on the booking) and they agree terms.
3. Payment is settled one of three ways: the seller clicks **Payment received** (offline, or their own link, with a reference); or the seller clicks **Ask buyer to pay online**, and the buyer pays on the platform (Razorpay) and admin pays the seller out; or the buyer reports "I've paid offline" with a reference for the seller to check.
4. The seller clicks **Confirm & issue ticket** with the PNR or e-ticket. The voucher and invoice are available from then on.

**The handshake is a credit account** for trusted buyers. A buyer requests it, or a seller invites them. Connected buyers get their own markup, can book **on credit** (instant confirmation when the listing is Online), and can still choose **Request & pay separately** for a booking. A seller can block a buyer, which stops them seeing prices or sending requests. *Selected agents* sharing works only with connected buyers.

### Pricing, booking and credit

**Four prices per listing, one for each customer type:**

| Customer type | Who | Price |
|---|---|---|
| **Mine** | The seller, for in-house bookings | The net (base) price |
| **My agent** | Connected buyers the seller marks as *My agent* (known before) | My-agent price |
| **Handshake** | Connected buyers who came through the platform | Handshake price |
| **Open** | Any other agent requesting open stock | Open price |

- On ordinary listings the seller types the four prices. Leaving one empty means the same as Mine. On date-wise listings each date's rate is the base price, and each customer type adds a fixed amount or a percentage.
- A buyer who requests a handshake starts as **Handshake**. A buyer the seller **invites** starts as **My agent**. The seller can switch a buyer under *Handshakes → My buyers → Markup & credit*.
- An optional **extra markup** per connected buyer is added on top of their tier price.
- Every booking records the customer type, the seller's own price and the margin. The distribution API publishes the **Open** price.
- **Online** booking mode is confirmed instantly *for credit bookings*. Booking requests and **Offline** listings wait for the seller to confirm or reject.
- Stock and credit are held as soon as a booking is made. They are released if the booking is rejected or cancelled.
- A buyer can cancel a pending booking. For a confirmed booking the buyer *requests* cancellation and the seller approves or declines it.
- The seller **records payments** received, which frees up the buyer's credit. Every movement is written to a ledger for each handshake.

### Markets, currencies and the resale chain

**One platform, several markets.** India (INR), UAE (AED) and US (USD) to start; markets are rows in the `Markets` table, so more can be added.
- Each agent has a **home market**, chosen at sign-up, and **trade currencies**, the currencies they sell in (for example a UAE agent with AED and USD). A listing's currency must be one of them.
- Open stock is shown in the **markets the seller ticks** (default: their own), or **all markets**. Buyers can filter the marketplace by seller market.
- **Display currency + own ROE** (*My Profile → Market & currency*): each agent sets the currency they want prices converted into and their own exchange rates. This is **display only**; payment is always in the seller's currency.
- Cross-border payment is agreed directly between agents and recorded with *Payment received*.

**Resale chain, with no depth limit** (A → B → C → D …):
- A seller ticks **Allow resale** on a listing. A connected agent on **Premium or higher** clicks **Resell this**, picks their currency and exchange rate (1 supplier currency = ? mine) and their own prices for each customer type. They can also allow their own buyers to resell further.
- **Stock and dates live only on the original listing**, so nothing is oversold. Each reseller's cost = what their supplier charges them (customer-type price + extra markup) × their exchange rate, worked out live up the chain.
- When C books B's resale listing, **every purchase up the chain is created automatically on credit** (B → A, and A → its supplier if A is also reselling). Each step has its own price, currency, credit ledger and invoice.
- **Privacy:** each party sees only its neighbours. The end buyer sees their seller, a supplier sees its buyer, and the end customer's phone is not passed up. Traveller names are passed up so the ticket can be issued.
- **Moving along the chain:** when the original seller confirms or adds the PNR, it flows down, and downstream credit sales confirm automatically. When a supplier cancels or rejects, every sale below it is cancelled and credit returned. When a buyer cancels, the reseller's own purchase is withdrawn (if pending) or a cancellation is requested (if confirmed).
- If a handshake in the chain is removed, or a seller turns resale off, the listings below it disappear from the marketplace until it's fixed.

### Notifications

- The bell in the portal header shows in-app alerts. Each alert also goes out by email, and urgent ones by SMS: booking requests, cancellation requests and OTPs.
- Alerts are sent for handshake requests, invites and decisions; new, confirmed, rejected and cancelled bookings; ticket details added; credit limit changes; payments; plan approvals; support replies. Admins are alerted for plan requests, payouts due, tickets and website enquiries.
- Emails and SMS go through a background queue (`Infrastructure/Messaging.cs`), so a slow mail server never slows down the app. Until SMTP is configured, emails are written to the log. SMS is written to the log until a provider is plugged into `ISmsSender` (for example MSG91 or Twilio).

### Vouchers and invoices

- When confirming (or any time after), the seller adds the **PNR / confirmation number**, ticket details and an **e-ticket file** (PDF or image).
- **Voucher:** branded with the *buyer's* agency, so the buyer can hand it to their customer. The price is hidden unless ticked. Open it from the booking, under *Voucher*.
- **Tax invoice:** from seller to buyer, with both GSTINs and addresses, GST included in the price (set per listing), and the amount in words. Invoice numbers run per seller per Indian financial year (`INV/2627/00001`) and are assigned when a booking is confirmed.
- Both are print pages (`/print/voucher/{id}`, `/print/invoice/{id}`). Use **Print → Save as PDF**.

### Rate calendar and bulk upload

- Turn on **Date-wise rates** on a listing to set a different price and stock for each date: series fares on several dates, hotel night rates with weekend pricing. Manage it on **My Inventory → calendar icon**. You can set a range for selected weekdays, close or reopen dates, and remove unsold dates. Stock already sold is never reduced.
- **Hotels and cars** are booked for a number of nights or days. The price adds up each night's rate plus the buyer's markup for each night, and stock is held on every night of the stay.
- **Bulk upload** (*My Inventory → Bulk upload*): download the Excel template for a category, fill it in, then upload the .xlsx or .csv. Every row is checked first, and nothing is imported until all rows are valid. Up to 500 rows per file.

### Online payments

- **Plan upgrade:** the agent pays the admin-set price (*Admin → Plan pricing*) online, and the plan activates instantly.
- **MP4 collects through its gateway** (owner decision; *Admin → Payments & payouts → How MP4 collects its money*):
  - **Plans: online only.** Upgrades and renewals are paid through the gateway; offline plan requests are refused.
  - **Platform fees: online only.** Sellers pay bills online; admin can't mark a bill paid offline (waive it instead if needed).
  - Service bills and wallet top-ups were already online only.
  - Both switches are on by default but apply only while the gateway is set up; until then, offline stays possible.
- **Auto-renew** (Razorpay subscriptions):
  - on the Plans page an agency turns on auto-renew for its current plan and cycle and authorises a card / UPI AutoPay mandate in Razorpay Checkout;
  - the first charge falls on the plan's expiry, and each charge extends the plan by one cycle (webhook `subscription.charged`);
  - failed renewals (`subscription.halted`) alert the agency and admin; the agency can turn it off any time;
  - admin sees every plan on auto-renew (with "Simulate renewal" on the test gateway);
  - Paytm has no auto-renew yet: Paytm agencies renew from the Plans page.
  - Code: `Infrastructure/AutoRenew.cs`.
- **Credit settlement:** a buyer pays what they owe a seller from *Handshakes → My suppliers → Pay*. The credit is freed at once. The money reaches the platform's account and shows under *Admin → Payments & payouts* as a payout due. Admin transfers it to the seller and records the bank reference, and the seller is notified.
- **Development** uses a *simulated* gateway: a test window with "Pay successfully" or "Fail", and no money moves. **Razorpay** is used once keys are set (see below). The server always verifies the payment signature before granting anything, and a webhook covers payments where the browser closed early.

### Stock alerts & break-even

- Each own listing can store a **purchase cost per unit** (private to the seller) and a **low-stock alert level** (blank = 20% of stock, 0 = off; per date on calendar listings).
- When a booking takes stock to the level, the seller gets an in-app + email alert ("only 5 of 30 seats left"); selling out also sends an SMS. Alerts re-arm when stock goes back above the level. Resellers of the listing get an in-app note too.
- Dashboard → **Stock alerts** lists listings that are low or sold out. My Inventory shows a Low stock / Sold out badge.
- `/app/inventory/:id/performance` (`GET /api/inventory/{id}/performance`): stock bar, sold/held/available, revenue, profit so far, a **break-even chart** (revenue vs. block cost by units sold) and a **sales-pace chart** (cumulative sales vs. break-even, projected to departure). The outlook is: reached, on track, at risk, can't recover at this price, or no sales yet.
- Revenue = confirmed booking totals; the average selling price comes from actual sales (or the Open price before the first sale). Resale listings have no upfront cost and show margin instead.

### Lowest-fare deals & Google price comparison

- **Lowest fare:** on each route (category + from + to + currency), the cheapest offer gets a "Lowest fare" badge (shown when there are 2+ offers).
- **Market comparison:** flights are compared with **Google Flights** and hotels with **Google Hotels**, through SerpApi (Google has no official price API). Other products are compared with a market price the seller enters on the listing (e.g. "₹27,500 on MakeMyTrip"). Results read like "15% below Google Flights".
- **Where it shows:** on the public homepage ("Today's best deals"), in the marketplace (deals strip and card badges), on the product page (full comparison), on the dashboard, and in the seller's listing form (Market price check).
- **Admin → Deals & Comparison** controls:
  - **Public mode:** show fares / savings only (no prices) / logged-in only.
  - Deals in the portal on or off.
  - Only advertise when cheaper than the market.
  - How often prices are refreshed and the daily lookup limit (SerpApi cost).
  - Google, seller price or off for each category.
  - A cache of fetched prices.
- **Sellers** can opt a listing out ("Advertise in lowest-fare deals"). Public deals use the Open price only; agent and handshake prices are never shown publicly.
- A background job refreshes stale Google prices every 20 minutes, within the daily limit. Pages only read the cache, so they never wait on Google.
- **Setup:** set `PriceCompare:Provider` to `SerpApi` and `PriceCompare:SerpApiKey` to your key (serpapi.com; paid plans start at about $75/month for 5,000 searches). Development uses `Simulated` prices.
- Flight lookups need airport codes in From/To, e.g. "New Delhi (DEL)". Hotel lookups use the hotel name and city, and only accept a name match.

### Price APIs (plug-in) & seller billing for the price service

**Price APIs** (Admin → Price APIs). These are providers the admin adds without code:
- **SerpApi:** Google Flights and Google Hotels. The free plan gives about 250 searches a month; paid plans start at about $25/month for 1,000.
- **Custom JSON API:** any future provider, e.g. Skyscanner, Kiwi, Duffel or a GDS feed. You enter:
  - a URL with placeholders: `{from} {to} {date} {return} {currency} {gl} {hotel} {city} {destination} {checkin} {checkout} {title} {airline} {key}`;
  - where the price sits in the response, e.g. `data[].price` (`[]` means every item, and the lowest is used);
  - optionally, where the airline/hotel name and the link sit.

  The key can go in a header instead of the URL. **Test** runs the API against a real listing and shows the request, the parsed price and the raw response.
- **STSNP (owner's OTA search, otasearch.mywebcheck.in):** flights only. Admin enters the login URL, user name and password (stored encrypted, never shown again), agent / tenant / module and cabin. MP4 logs in, keeps the token until it expires and logs in again on a 401, posts the availability search (`/api/avail/stream`, server-sent events) and takes the lowest fare and its airline across the stream. The card is there from the start (off), with the login URL `https://otaappservice.mywebcheck.in/api/user/auth/login`; the login sends the tenant code, user name and password. MP4 reads STSNP's own format (each `supplier-result` event's `Combinations`: `SellFare` / `TotalFare`, round trips included; the airline from the leg's `PlatingCarrier`, shown as e.g. "Air India (AI2928)"). **Like for like:** each listing is compared with the **same flight** (its flight number, e.g. `EK 511` = STSNP's `EK0511`) on the same day; if that flight isn't offered, the **same airline's lowest fare that day**; never another airline (then no comparison, and the route's lowest is shown for information). A listing without an airline gets the route's lowest. Each airline / flight has its own saved price. STSNP's own error is shown when a search fails (e.g. "Unknown airport code: SIN"). On a fresh database the login can be pre-filled from `PriceCompare:StsnpUsername` / `StsnpPassword` / `StsnpTenant` (user-secrets or the env file); the card still starts off. Other formats: fares are found automatically (`totalFare`, `totalPrice`, `grandTotal`…); under **Advanced** the admin can set the login body, where the token is, and where the fare / airline sit. **Test** shows the first stream events it read.
- **STSNP Hotels (owner's OTA hotel search):** hotels only, same login style (tenant code, user name, password; the login body also sends device / platform fields). Like for like: the listing's own hotel is looked up by name (`/api/v1/hotels/autocomplete`), same-named hotels elsewhere are dropped (address has the listing's city, or within 60 km of the city), then that hotel is priced (`/api/v1/hotels/search`, `searchType` 2 + `masterHotelID`) for one room, 2 adults, one night from the listing's date, in the listing's currency; the lowest room wins. The supplier behind the price is never shown, and MP4 never calls `book`. **For now the API is on the office network (`http://192.168.0.24`)**: it works from the office PC but not from the live server until STSNP makes it public. The card is there from the start (off); the login can be pre-filled from `PriceCompare:StsnpHotelUsername` / `StsnpHotelPassword` (falls back to the flights login).
- **Test mode:** simulated prices, development only.
- **Keys** are stored encrypted with ASP.NET Data Protection, in the `keys/` folder. Back that folder up in production, or keys must be re-entered.
- **Per category**, the admin picks Price API / Seller price / Off, and which API to use when several cover it. The daily lookup limit caps total API calls.
- Amadeus Self-Service (free) closed in July 2026, and Kiwi, Travelpayouts and Skyscanner are partner-only. That's why the Custom option exists.

**Seller billing** (Admin → Service Billing; sellers use Account → Price Service):
- **Charged items** (each can be switched on or off): automatic checks, "Check now", and featured placement in the lowest-fare deals.
- **Order for each check:**
  1. the plan's free checks per month (set per plan);
  2. an active **subscription** (fee per 30 days, with N checks included);
  3. the **prepaid wallet** (cheapest rate per check) or the **pay-later bill** (higher rate, up to a limit per seller), whichever the seller chose.
- **Featured placement** costs a prepaid or pay-later price per period. Featured listings go to the top of the public and portal deals with a "Featured" badge.
- **Payments:** wallet top-ups and pay-later bills are paid online through the existing gateway (new payment purposes: WalletTopUp, ServiceBill).
- **Admin tools:** credit or debit a wallet, set one seller's pay-later limit, and view each seller's statement.
- **When a seller can't pay:** the check is skipped, the seller is notified (at most once a day), and the listing falls back to the seller-entered market price. The API price is shown only while the seller's own check is current (`MarketCheckValidUntil`).
- **Billing off:** everything is free and the platform pays.

### Own portals (white label) & partner API

**Own portal** (`/app/my-portal`): an agent's branded booking website at `/p/{slug}`. Subdomains (`{name}.marketplace4travel.com`) and the agent's own domain can be used once the admin enables them and approves each domain.
- **B2B:** the owner's sub-agents register on the site. The owner approves them and sets credit and an optional markup per agent. They book on credit, or pay offline when credit is 0.
- **B2C:** travellers book as guests and pay online. The platform collects the money and pays the owner out (payment purpose `PortalOrder`, payout pending). If online payment is off, the owner collects it.
- **Content:** the owner's own listings, plus listings from **accepted-handshake suppliers that ticked "Allow in partner portals & API"** (`Inventory.AllowPartnerChannels`). Supplier names are never shown, and sentences that name the supplier are removed from descriptions and policies.
- **Price:** the owner's cost (their Mine price for own stock, or their handshake price for supplier stock), plus the portal's B2B or B2C markup (or the sub-agent's own markup).
- **Orders** (`ChannelOrder`) sit on top of a normal `Booking` made by the owner:
  - in-house for own stock;
  - or a purchase from the supplier on handshake credit.

  Confirmation, PNR and cancellation flow back from that booking automatically. A customer can cancel a pending order straight away; for a confirmed order they request cancellation, and the owner decides (which then requests it from the supplier).
- **Sign-in:** sub-agents get a JWT with a separate audience (scheme "Portal"). Portal tokens can't call agent endpoints, and agent tokens can't call portal-customer endpoints.

**Partner API** (`/app/partner-api`, API v2 at `/api/v2/partner`, header `X-Api-Key: m4tp_...`):
- A seller creates a key for each partner, with its own markup, credit, and permission to book or read only.
- Endpoints: catalog, item, rates, quote, bookings (create, list, get, cancel).
- The content rules are the same as the portal's. The old v1 feed (`/api/v1/distribution`, one key, own listings only) still works.

**Admin** (`/admin/portals`):
- which plans include the portal or partner API (defaults: portal from Premium Plus, API on Premium Plus API);
- 30-day add-on prices (wallet or pay-later bill) for everyone else;
- max partners per agent;
- whether subdomains and own domains are allowed, and the base domain;
- whether B2C online payment is allowed;
- the list of portals, with approving own domains and suspending portals.

**Hosting own domains / subdomains:**
- Point a wildcard DNS record (`*.marketplace4travel.com`) and each approved custom domain at the server, and provide SSL certificates for them (e.g. a reverse proxy with automatic certificates).
- The website looks up the portal by host name through `GET /api/sites/resolve?host=`.

**Demo:**
- http://192.168.29.222:5082/p/wanderlust (B2C + B2B). Sub-agent login: `subagent@eventgaruda.com` / `Demo@1234`.
- Wanderlust is a Basic-plan buyer on the add-on, selling Skyline's and Himalaya's content through its handshakes.
- `/p/skyline` is agents only.
- Skyline's demo partner key: `m4tp_demo_skyline_partner_key_0001`.

### Movie & event ticket resale

Agents resell movie and event tickets they can't use, so they recover money instead of losing it to non-refundable or penalty rules. Agent pages: `/app/tickets`; admin: `/admin/tickets`. Travellers can also buy on agents' portals at `/p/{slug}/tickets`.
- **Only movie and event tickets.** Bus, flight and train tickets are excluded, because those usually check names or ID.
- **Anti-black-market rules:**
  - The buyer's total (including any buyer-side fee) can **never exceed the price printed on the original ticket**. This is enforced on the server.
  - The **original ticket or invoice is required**. It's checked as a real PDF or image and stored **privately** under `private-files/` (never served publicly), and only the paying buyer can download it.
  - The same booking ID or the same file can't be listed twice, even by another agent.
  - Limits on tickets per show per agent and listings per month.
  - Only registered agents can sell.
- **Buying:**
  - The ticket is held for 15 minutes while the buyer pays online (payment purpose `TicketResale`).
  - The money is held by the platform, and the buyer downloads the ticket.
  - The buyer confirms "it worked", or after the show plus N hours it's released automatically. The seller's payout is then due, and admin records the transfer.
  - The buyer can report a problem before release. Admin then releases the money or refunds the buyer; a refund removes the listing, and the money is sent back through the gateway dashboard.
- **Admin rules:**
  - on or off, auto-publish or review every ticket;
  - fee % and who pays it (seller, buyer or split);
  - limits;
  - when sales stop before the show;
  - how long money is held after the show;
  - whether travellers on portals can buy.
- **Invoice:** every sale has a printable resale invoice showing the printed price, resale price, fees and seller/buyer details (`/print/ticket/{ref}`, and on the portal purchase page).
- **Times:** show times are stored in UTC; the browser sends ISO time and shows local time.
- **Payments are INR only**, because that's what the gateway supports.
- **Background job** (`TicketJobs`, every 10 minutes): expires listings, cancels unpaid attempts, auto-releases held money.

### Booking modes & sellers' own payment gateways (Razorpay, Paytm)

Each listing has one of three booking modes (in the listing form, "Booking confirmation"):
| Mode | What happens |
|---|---|
| **Online** | Goes live at once. Handshake buyers book on credit (instant). Any other buyer pays the **seller's own gateway** straight away and the booking is confirmed when paid (unpaid bookings are cancelled after 30 minutes and the stock released, by `BookingPayJobs`). If the seller has only a **payment link**, the booking is confirmed at once and the buyer sees the link. Otherwise it falls back to a request. |
| **Request only** | No money taken. The seller accepts, **counters with a new price per unit**, or declines. The buyer accepts the counter (booking confirmed at the new price, credit ledger adjusted) or declines (request closed, stock released). |
| **Offline** | As before: the seller confirms. They can counter too, and attach their own payment link to the booking. |

- **Receive payments** (`/app/receive-payments`): sellers connect their **Razorpay** (Key ID/Secret, optional webhook secret) or **Paytm** (MID, Merchant Key, website name), live or test keys. The keys are checked immediately (Razorpay: an API call; Paytm: a ₹1 transaction is started but never paid) and the seller is **live at once** (owner decision). They can also save a plain payment link (razorpay.me, Paytm link, UPI).
- Keys are encrypted with Data Protection. Booking payments to a seller's gateway need no platform payout. Razorpay webhooks per seller: `/api/payments/webhook/razorpay/seller/{id}`.
- **Admin → Seller Gateways**: all connected gateways, switch any off (or back on after a re-check), and a platform-wide switch.
- **Platform gateway:** `Payments__Provider` can now be `Razorpay` or `Paytm` (or `Simulated` in development). It's used for plans, wallet, bills, portal orders, ticket resale, and bookings of sellers without their own gateway.
- **Paytm:** the server starts the transaction (txnToken), the browser opens Paytm JS Checkout, and the server asks Paytm for the order status (amount checked) before marking anything paid. Signatures use Paytm's checksum algorithm (`PaytmChecksum` in `Infrastructure/Gateways.cs`). **Paytm hasn't been tested with real keys yet**: do a first test with Paytm staging keys.
- Code: `Infrastructure/Gateways.cs` (gateway client, Paytm checksum, sellers' gateways), `Controllers/SellerPaymentsController.cs`, `components/Checkout.tsx` (`openGateway`), `pages/portal/ReceivePayments.tsx`, `pages/admin/AdminSellerGateways.tsx`.

### Switch to agency (Super admins)

A **"Switch to agency"** dropdown in the top bar lets a Super admin open the app as any agency. Use it to test each plan level from one login, or to see what an agent sees.
- A banner shows "You're acting as X" with **Switch back to admin**.
- Every action taken while switched is in the audit log as "Admin name (as Agency)", and so is each switch.
- Support, Finance and Read-only admins can't switch, and nobody can switch to an admin account.
- Code: `Controllers/SwitchAgencyController.cs`, `components/SwitchAgency.tsx`; the token carries `imp_by`.

### Subscriptions: plans & add-ons, day-based upgrades, expiry

**Plans & Status** shows the plan (start, end, days left, status), every add-on (own portal, partner API, Price Insights subscription) with its expiry, upgrade/renew prices and the subscription history.
- **Upgrade mid-term:** the new plan runs **one year from the upgrade day**. The **unused days** of the old plan are worked out per day and **deducted** from the new price (owner decision). Example: Basic Plus ₹4,999 with 200 days left = ₹2,739 credit, so Premium ₹9,999 costs ₹7,260. Unused days of an add-on the new plan includes (e.g. the portal add-on when moving to Premium Plus) are credited too, and that add-on ends. If the credit covers the whole price, "Upgrade with credit" applies it without a payment.
- **Renewal** (same plan): full price; the new year starts when the current one ends.
- **Reminders:** 30, 7 and 1 day(s) before a plan ends; 3 and 1 day(s) before an add-on ends; and when they end. There is also a banner across the app in the last 7 days and during grace.
- **Expiry:** after the **grace period** (admin setting, default 7 days, on Admin → Plan Pricing) an unpaid account drops to **Basic** and its listings are **paused, not deleted** (`Inventory.PausedForPlan`). They come back automatically when the agent renews.
- Offline plan requests approved by admin follow the same rules. Every paid period is stored in `SubscriptionPeriods`.
- **Monthly or yearly:** admin sets both prices per plan on Admin → Plan Pricing (monthly 0 = yearly only). Agents pick Monthly / Yearly on Plans & Status, online or by offline request. A monthly plan runs one month from the day (renewals from the current end); upgrades credit unused days the same way. Monthly plans skip the 30-day reminder.
- **Admin changes a plan directly:** Admin → Agents → **Change plan**: any plan, valid-until date (1/3/6/12/24 months or a date), payment received and reference, and a **required reason**. A confirmation step marks it as a critical change. The agency is always alerted (in-app, email, SMS), admins get the "Plan changed" alert, and the audit log gets a **Critical** "Plan changed" entry with the reason. This applies to every plan change (online, approved request, expiry). The form shows the agency's plan history from the audit log. Moving to Basic pauses the agency's listings; a selling plan restores them.
- **Code:** `Infrastructure/Subscriptions.cs` (quote, apply, daily job `SubscriptionJobs`), `Controllers/SubscriptionsController.cs`, `components/Subscriptions.tsx`, `pages/admin/AdminAgents.tsx`.

### Platform fee on every sale

The platform charges the **seller** a fee on each confirmed sale (owner decision), collected on a **monthly bill**. **Paid fees count toward the next plan payment.**
- **Rules (Admin → Platform Fees → Settings):** % of the sale and/or a fixed ₹ amount, kept within a min / max, for any plan or product, or for one plan, one product (category) or both. The most specific rule wins (product beats plan). AED / USD sales are converted to ₹ at the admin's rates. All amounts are placeholders until the owner sets real ones.
- **Charging:** a sync (every 15 minutes, and whenever the fee pages open) creates a fee for each confirmed sale since fees were switched on (no back-charging). The seller's own purchases are not charged. A resale chain charges every seller on their own sale (admin can switch to the final sale only). A cancelled booking reverses its fee: dropped if not billed yet, taken off an open bill, or credited on the next bill if the bill was already paid.
- **Monthly bill:** on the 1st, last month's fees become a bill (`PF-yyyyMM-seller`), due after N days (admin setting). The seller pays online (Platform fees page) or admin marks it paid with a reference, or waives it with a reason. Overdue: a notice, and after the plan grace days the seller's listings are paused until the bill is paid (admin can switch this off). Admin can run billing now, including the current month.
- **Fees count toward the plan:** fees on paid bills, from the last N months (admin setting), are deducted from the next **monthly** plan payment (and yearly, if admin switches it on), shown as a credit line on the quote. If they cover the price, "Upgrade with credit" applies it without a payment.
- **Seller:** Platform fees page (this month, to be billed, due, credit for the plan, bills, fee per sale). **Admin:** totals, unpaid bills, sellers, settings.
- **Live:** fees start **off**. Switch them on and set the real rules in Admin → Platform Fees.
- **Code:** `Infrastructure/PlatformFees.cs` (rules, sync, billing, overdue, redeem, `PlatformFeeJobs`), `Controllers/PlatformFeesController.cs`, `pages/portal/PlatformFees.tsx`, `pages/admin/AdminPlatformFees.tsx`. Live schema: `deploy/sql/2026-11-18-monthly-plans-platform-fees.sql`.

### Supplier trust gate

Five checks decide whether a supplier's listings may sit on the **open Marketplace** (owner decision: all four gates block; handshake buyers always still see a held listing). Each gate is switchable in **Admin → Supplier trust**.

| Check | Measured how | Gate |
|---|---|---|
| **Background** | Seller enters the legal name, registration (GST / PAN / trade licence / TRN / EIN) and memberships, uploads the documents admin requires per market (stored privately in `private-files/kyc`), and sends them. Admin approves, or rejects with a reason. Changing the company identity later needs a new check. | Not verified → held |
| **Agility** | Seller promises an answer time (default 4 h, at most the admin maximum, 24 h). The platform measures request → confirm / reject / counter. A reminder goes at 50%; at 100% the request **expires** automatically (stock and credit released, buyer told). | Part of SLA |
| **Content** | Completeness 0-100 per listing: title, description, cancellation policy, inclusions, place, dates, price, the category's key details (e.g. hotel name, room, meal plan; flight number, baggage), and a photo for hotels / holidays / cruises / activities. The form shows what's missing. | Below the level (70%) → that listing held |
| **SLA** | Requests answered within the promised time, and tickets / PNRs given within the promised hours after confirming (90-day window; counted once there are 5+ events). | Below the level (60%) → held |
| **Refunds** | Seller promises a refund time (default 7 days). For a cancelled booking the buyer paid the seller directly, the refund is due by then. The seller marks it refunded with a reference; the buyer can raise a dispute; the platform never holds the money. | Any refund overdue → held |

- **Ratings:** after the travel date, the buyer rates the supplier 1-5 with an optional comment (one per booking).
- **Trust score:** verified 20, content 20, SLA 30, refunds 15, rating 15.
- **Badges:** Verified, Fast responder, Reliable, Refunds on time, Top rated. They show on marketplace cards and the listing page, and there's a "Verified suppliers only" filter.
- **Seller:** Trust & verification page (checks, documents, promises, listings on hold with what to fix, refunds due, ratings).
- **Admin:**
  - verification queue with the documents;
  - every supplier's scores and holds;
  - refund disputes;
  - settings (gates, levels, times, required documents per market).
- **Jobs:** requests are checked every 5 minutes; sellers are re-measured hourly and on every change.
- **Live:** the gate starts **off**. Verify the suppliers first, then switch it on.
- **Code:** `Infrastructure/SupplierTrust.cs` (`TrustService`, `TrustJobs`), `Controllers/TrustController.cs`, `pages/portal/Trust.tsx`, `pages/admin/AdminTrust.tsx`, `components/TrustBadges.tsx`. Live schema: `deploy/sql/2026-11-19-supplier-trust.sql`.

- **SLA and reviews for offline / request listings:** wherever a listing isn't instant (Marketplace cards, listing page, product and flight search), buyers see the supplier's usual answer time, SLA score and star rating with the number of reviews. The listing page lists the latest reviews.

### Holiday package page (package builder)

For **holidays, sightseeing, activities and cruises** the listing form has a **Package page** card, like a tour operator's package detail page. The seller fills it in once; buyers see it on the listing page and on the seller's own portal.

- **Overview:** duration (days / nights), destinations with nights per place, theme, highlights, photo gallery.
- **Day-by-day itinerary:** title, description, meals, overnight place and a photo per day (up to 60 days).
- **Hotels** per place with category and room, **flights** included, **transport** (vehicle, transfers, sightseeing) and **meals** (plan, counts).
- **Prices:** per person on twin sharing (the listing's four prices); child price and single supplement are shown to buyers as notes only.
- **Optional add-ons** (per person or per booking) that buyers tick when booking. Their price follows the buyer's level, like the base price, and goes on the booking.
- **Inclusions, exclusions, terms, cancellation**, and **FAQs**.
- Completeness counts the itinerary, duration and hotel category.
- **Code:** `Infrastructure/Packages.cs`, `pages/portal/PackageBuilder.tsx`, `components/PackageView.tsx`. Live schema: `deploy/sql/2026-11-19-package-builder.sql`. Demo: "Goa Beach Escape" (Coastal).

### Escalation, penalties, complaints and support chat

Owner decision: every request alerts the supplier. If it isn't acknowledged in time, the agency that owns the customer and MP4 admin are alerted and the booking is marked **SLA delayed**. Breaches lead to penalties by rule; admin can undo any of them.

- **Alerts:** a new request goes to the supplier in-app, by email, SMS and WhatsApp. The supplier presses **Acknowledge** in Sales ("seen, working on it"), or answers it.
- **Escalation** (default 30 minutes, admin setting): an urgent alert to the supplier (with a missed-call alert), and alerts to the buyer agency and MP4 admins (optionally by WhatsApp). The booking shows "SLA delayed" to both sides.
- **Breaches**, recorded once each: not acknowledged, request expired (trust gate), ticket late (after the promised hours), refund overdue, upheld complaint. Admin can **excuse** a breach.
- **Penalty program** (runs hourly; **starts off**, admin switches it on): rules like "3 breaches in 30 days: warning", "5: 10 trust points off for 30 days", "8: fine", "12: 7 days off the Marketplace". Each rule applies once per window.
  - **Warning:** an alert only.
  - **Score deduction:** points off the trust score until the end date.
  - **Fine:** added to the supplier's next monthly platform-fee bill. A billed fine can only be waived on the bill.
  - **Suspension:** listings leave the open Marketplace until the end date, even with the trust gate off (handshake buyers still see them).
  - Admin can add a penalty by hand and **cancel** any active one, with a reason. The supplier is alerted each time and sees breaches and penalties on Trust & verification.
- **Complaints:** agents raise one from the booking or the Complaints page (category, subject, what happened). A complaint about a booking is filed against its supplier, who sees it and can reply. Admin sets status, priority, assignee and resolution, and can mark it **upheld** (a breach).
- **Chat:** one thread per booking (PNR) for buyer, seller and MP4 support; one per complaint; and each agent's own **support chat** with MP4 (Support page). Attachments are allowed. The others are alerted in-app, and by email / WhatsApp at most once every 10 minutes per thread. Admin → Complaints & SLA → Support chats lists every conversation and marks those waiting for support.
- **Deals outside the platform** (owner: a stuck buyer may book manually or on a direct account):
  - **Booked elsewhere:** on a pending request the buyer records the booking they made instead: supplier, contact, PNR, amount, currency, how paid, travellers. The request is withdrawn, and stock and credit are released. If the supplier never answered within the escalation window, it is a **"Lost: booked elsewhere"** breach, and the supplier and MP4 admin are told.
  - **Completed offline:** either side marks a pending request finished outside the platform (phone, direct account, bank transfer), with the reference, the amount agreed and how it was paid. It is confirmed and, if paid directly, marked paid offline. It is never escalated or expired, and the other side is told and can complain.
  - **Platform fee on offline deals:** charged on the amount agreed (or the booking total). Admin switch in Platform fees: "Charge requests completed offline" (on by default).
  - **Outside bookings on My Trips:** agents can also record any booking made outside MP4, to keep all trips in one place.
  - Code: `Infrastructure/OfflineDeals.cs`, `components/OfflineDeals.tsx`.
- **Changes after booking** (owner: schedule change, terminal change or cancellation must reach agents and customers):
  - **Seller sends a change** on a booking (Sales → booking → "Send a change"), or once on a listing for **all its live bookings**, optionally only one travel date (listing page → "Notify bookings of a change"). Kinds: schedule, terminal, flight number, date, cancelled by the airline / supplier, hotel, other. Each carries old → new and a note.
  - **Down the resale chain:** every agency in the chain gets the change on its own booking, shown as coming from its own seller.
  - **Alerts:** agencies always get in-app and email, plus SMS and WhatsApp (admin). End customers get SMS / WhatsApp, and email for portal orders. The text never names the supplier, only the customer's own travel agent.
  - **Answer:** the buyer accepts, or rejects asking for a **refund** or an **alternative**; the sellers up the chain are told. "For information only" changes need no answer. A reminder goes at half the answer time (default 24 h). At the deadline it is marked **No answer**, and the seller and admin are alerted (the buyer can still answer).
  - **Supplier cancels a confirmed booking:** the end customers are told too.
  - **Where:** My Trips shows "Changes waiting for your answer"; every booking shows its changes. Admin → Complaints & SLA → Booking changes lists all of them and holds the settings (on / off, answer time, channels).
  - Code: `Infrastructure/BookingChanges.cs`, `components/BookingChanges.tsx`.
- **MSG91** sends SMS, WhatsApp and missed-call alerts once its keys are set (see Production configuration). Until then those channels are only logged.
- **Code:** `Infrastructure/Escalation.cs` (`EscalationService`, `EscalationJobs`), `Infrastructure/Msg91.cs`, `Controllers/SupportController.cs`, `components/ChatPanel.tsx`, `pages/portal/Complaints.tsx`, `pages/admin/AdminEscalation.tsx`. Live schema: `deploy/sql/2026-11-19-escalation.sql`.

### Look-to-book limits (two levels, B2B2B) and prepaid sub-agent balances

Stops unwanted access, such as scraping or endless searching without booking, at every level.
- **What counts as a "look":**
  - agent searches (flights, all products), marketplace listing pages, listing views and price quotes;
  - on portals: catalog, search, item and quote;
  - partner API: catalog, item and quote;
  - public searches.
- **Allowed today** = the smaller of the **daily limit** and **free looks + looks per booking × bookings today** (0 = no limit).
- **Level 1, admin (Admin → Look-to-book, per plan):**
  - the agency's **own** searches, with an action when over: warn only (banner), block for the day, or block until a booking;
  - a **website + API cap** for everything on the agency's portal and partner API together;
  - public visitors per IP;
  - defaults for agencies' websites;
  - an alert level (the agency and admins are alerted when near or over).
  - Switch-to-agency sessions and admins are not limited.
  - The report lists who searched how much, with bookings and status; admin can clear today's count.
- **Level 2, the agency (My Portal → Search limits; Agents (B2B); Partner API):**
  - limits for its sub-agents (per day and per booking, with a default and per-agent overrides);
  - website visitors per device;
  - each API partner.
  - These are never above the admin's website + API cap; agency limits block, with "please contact the agency".
  - The agency sees its own usage and everyone on its website.
- **Counting:** in memory, saved every 30 s (`LookStats`, one row per actor per day). Bookings come from bookings / portal orders today, refreshed every 15 s.
- **Prepaid balance:** the agency chooses per sub-agent, credit (as before) or **prepaid**.
  - The agency tops up (or takes back), with a reference.
  - A portal order is deducted when placed (refused if the balance is short or in another currency) and marked paid.
  - It goes back automatically if the order is cancelled or rejected (checked every 5 minutes and when the balance opens).
  - The sub-agent sees the balance and statement on the portal (My bookings); the agency sees it in Agents (B2B).
- **Live:** limits start **off**. Switch them on and set limits in Admin → Look-to-book.
- **Code:** `Infrastructure/LookToBook.cs` (`LookJobs`), `Infrastructure/PortalBalances.cs`, `Controllers/LookToBookController.cs`, `pages/admin/AdminLookToBook.tsx`, `pages/portal/LookLimits.tsx`, `components/LookWarning.tsx`. Live schema: `deploy/sql/2026-11-19-look-to-book-prepaid.sql`.

### Stock risk & price adjustment

Travel stock is worth nothing after its date. **Stock risk** (`/app/stock-risk`, sellers on Basic Plus and above) compares, for every dated listing (and every date on date-wise listings):
- what's left;
- the days to go;
- the recent selling speed (last 14 days, set by admin).

From that it predicts how many units will be left on the date and the **money at risk** (unsold × purchase cost, or × own price when there's no purchase cost). Each listing gets a level:
| Level | Meaning |
|---|---|
| High | 7 days or less with unsold stock, or half or more unsold within 30 days |
| Medium | 20% or more likely unsold |
| Selling fast | Would sell out well before the date |
| On track | Will sell out in time |
| Date passed | The date has gone and stock is left |

- **Price suggestion:** a cut sized to reach the selling speed needed (using the admin's price sensitivity: 2 means a 10% cut sells about 20% more). With no sales at all, it steps down as the date nears. It never goes below the **floor** (the seller's floor price, else the purchase cost) or past the maximum discount. When selling fast and the seller allows it, it suggests a rise.
- **Three ways to adjust the price (per listing):**
  - **suggestion only**;
  - **one-click Apply** (date-wise listings: all future open dates change);
  - **auto-pricing:** at most one step a day by `AutoPricingJob`, within the floor, the max discount and the max raise from the price when auto-pricing was switched on. The seller is notified each time, and every change is in the activity log.
- Rate-card listings show the risk, but their prices are changed on the rate card.
- **Admin → Stock Risk:**
  - platform total money at risk and the riskiest listings by seller;
  - settings: auto-pricing on/off, price sensitivity, default max discount, selling-speed window;
  - "run now" (`POST /api/admin/stock-risk/run`).
- **Code:** `Infrastructure/StockRisk.cs`, `Controllers/StockRiskController.cs`, `pages/portal/StockRisk.tsx`.

### Audit log & alerts

Every create/update/delete is recorded automatically by an EF Core interceptor (`Infrastructure/Audit.cs`), with old → new values (secrets shown as "(changed)"), who did it (agent, admin, sub-agent, traveller, API partner, System) and the IP.
- **Also logged:** logins and failed logins, OTPs, portal sub-agent logins, and every email/SMS sent (with delivery result).
- Demo seeding isn't logged.
- **Who sees what:**
  - **Admins:** **Admin → Audit Log**, with filters and CSV export. What they see depends on their role, set in **Admin → Admin Team**: Super admin and Read-only see everything; Finance sees money and bookings; Support sees bookings, changes, security and alerts.
  - **Agents:** **Activity log** (`/app/activity`) shows their own account, including both sides of their bookings, but never the other party's private figures (the seller's own price/margin, handshake markup, portal cost).
  - **Portal owners:** see their sub-agents' logins and orders.
  - **Sub-agents:** see their own activity on the portal (My bookings).
- **Admin team roles also limit changes:**
  - Read-only can change nothing.
  - Finance only payments, payouts, plan requests and billing.
  - Support only agents, bookings, support, ticket reviews and fare requests.
  - Settings, the team and alert rules are for Super admins only, and the last Super admin can't be demoted.
- **Alert rules** (**Admin → Alert Rules**): 16 events, each switchable, choosing admins and/or the account, plus email/SMS. The events include:
  - repeated failed logins, login from a new IP, password changed;
  - API key created, account suspended or role changed;
  - credit limit or markup changed (the buyer is told too);
  - big booking (amount threshold), payment failed, refund, payout;
  - price below purchase cost, listing deleted, booking cancelled;
  - platform settings changed, admin team changed.
- **Retention:** entries are kept for a set number of days (default 365) and cleaned daily by `AuditJobs`.

### Security (review of Nov 2026)
- **Sessions:**
  - every signed-in request is checked against the account as it is now (`SessionCheck` in `Infrastructure/Services.cs`, cached 30 s and cleared on change);
  - suspending an account, changing or resetting a password, or changing a role or admin role ends its existing sessions at once;
  - the token carries a password/role fingerprint (`sv`);
  - switch-to-agency sessions last 1 hour and end if the admin is disabled;
  - Change password returns a fresh sign-in for that browser.
- **Login and OTP:**
  - the OTP send answer is the same whether the account exists or not;
  - at most 3 codes per account per 15 minutes;
  - 10 wrong passwords in 15 minutes lock that account for 15 minutes (OTP login still works);
  - the OTP master code and "code in the response" work only in Development;
  - OTP texts are never written to the log or the audit log outside Development (`OutgoingMessage.Sensitive`).
- **Money:**
  - a payment's status is a concurrency token, so a payment can't be fulfilled twice (parallel verifies, verify + webhook);
  - seller "Simulated" gateways never work outside Development.
- **Authority:**
  - only Super admins and Finance change plans (Support can approve/suspend);
  - a plan-paused listing can't be switched back on, and a lower plan pauses listings it doesn't allow;
  - a switched-in admin can't change the agency's mobile or create API / partner keys;
  - a connection request can only name the seller's own listing.
- **Input and outbound calls:**
  - admin-entered API addresses (Custom price API, Custom airline API) go through `SafeHttp`: public internet only (no localhost, private network or metadata, re-checked on redirects), https, at most 3 redirects, 2 MB cap;
  - audit CSV export neutralises formulas;
  - .xlsx import checks the unpacked size and caps columns/rows;
  - e-ticket links and listing photos must be uploads or http(s);
  - portal colours must be #RRGGBB;
  - admin agent list page size is capped.
- **Headers:** `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`, `Referrer-Policy`, HSTS outside Development; `/uploads` is served with a sandbox CSP.
- **Still to do:**
  - e-ticket attachments live under public `/uploads` (random names); move them to private files with an owner check;
  - add an SMS provider; until then, OTPs on live can't be delivered by SMS;
  - per-user upload quota;
  - optional complexity rules for passwords.

### Car rate card

A car listing can carry a rate card instead of one price: the seller ticks "Rate card" in Stock & net price.
- **Services:**
  - airport, train and bus station transfers (pickup point → zone, e.g. Heathrow (LHR) → Central London);
  - hourly hire (full/half day with hours and km);
  - tours and day trips (non-guided and guided prices, with description, inclusions and exclusions);
  - other services.
- **Extras the buyer can add:** meet & assist, driver allowance, tips, meals, driver accommodation, empty run, and so on.
- **Prices:** rate-card prices are the seller's own (Mine) prices. Each buyer's level is added on top, the same amount or % for every service: My agent / Handshake / Open, portal markup, the resale chain. The cheapest service becomes the listing's "from" price.
- **Booking:** the buyer picks one service (guided or not) plus extras, and the quote follows it. The booking saves a readable `ServiceDetails` ("Heathrow (LHR) → Central London + Meet & assist"), shown on the booking, voucher, portal booking page and orders.
- **Where it works:** marketplace, own portals, partner API v2 (send `rate: { optionId, guided, extras: [], trip }` with quote/order) and resale. The card is always read from the original listing.

#### Transfers like Ola / Uber (owner, 20 Nov 2026)

- **Any pickup and drop:** the Transfers search takes any place from the shared list (cities, airports, railway stations, bus stands and popular areas such as Calangute, Colaba, Dubai Marina), with the distance and drive time shown.
- **Price by km:** a seller ticks "Price by km" on a car's rate card: base fare (with the km it covers), price per km, minimum fare, longest trip, cities served, free waiting, meet & greet. The night surcharge and notice rules of the card apply. Return = twice the one-way fare. Such cars show up for any trip in their cities, next to zone prices, at each buyer's own price level.
- **Distance:** a free estimate (straight line between the places × a road factor, admin setting, 1.3 by default) or Google Maps (exact road distance and address suggestions) once the admin enters a Google Maps key (Admin → Transfers). The server always works out the km; buyers can't change them.
- **Transfer requests:** when nobody has a price (or the agent wants more choice), the agent sends a request:
  - **Get quotes:** every supplier with cars in the pickup or drop city gets an alert (app, SMS, WhatsApp) and sends a price with one of its cars; the agent compares (with SLA and rating) and books one;
  - **First to accept:** a suggested price from the admin km rates per vehicle type; the first supplier who accepts gets the booking at once.
  The booking is a normal booking on the supplier's car at the agreed price (confirm, ticket, chat, SLA as usual). Requests expire after the admin time limits; the agent can cancel an open one. Pages: Transfer requests (My requests / To answer), Admin → Transfers (settings, suggested rates, all requests).

#### Transfers (owner: "transfers need to be a good one")

Airport, train station and bus station services on a rate card are full transfers:

- **Seller, per route:**
  - pickup point → zone, with a one-way price and a **return price** (empty = twice one way);
  - **private** (per vehicle) or **shared** (per person, e.g. a shuttle);
  - journey time, free waiting time, and meet & greet with a name board.
- **Seller, transfer rules for the card:**
  - **night surcharge** % and hours (e.g. +20% from 22:00 to 06:00), applied to each journey that starts at night;
  - minimum notice (book at least N hours ahead);
  - free-cancellation hours.
- **Capacity:** the vehicle's **seats** and **bags** (listing details) decide how many passengers and bags one vehicle takes. A bigger group books more vehicles; a booking that doesn't fit is refused with "Book N vehicles".
- **Transfers search** (a tab on every Search page: agents, the public site and own portals):
  - pickup (airports, stations, or a city zone for the way back), drop, date and time, adults / children / infants, bags, one way or return;
  - lists every vehicle that serves the route and fits the group, with the price for the **whole journey**: return, night surcharge, per person for shared, and several vehicles when needed;
  - filters private / shared and vehicle type; sorts cheapest or fastest.
- **Booking:**
  - the journey is required for a transfer: pickup date and time, flight / train number, passengers, bags, pickup and drop addresses, and the return date, time and flight;
  - it goes into the booking details the seller sees, and the travel date is the pickup date;
  - the search fills it in for the buyer.
- **Demo:**
  - London (GBP): Mercedes E-Class (3 seats), V-Class MPV (7 seats), and a shared Heathrow Shuttle (16 seats);
  - Goa (INR): Swift Dzire sedan (4 seats / 2 bags) and a 12-seat Tempo Traveller.
- **Package page:** each itinerary day has a list of transfers (Arrival, Departure, Inter-city, Sightseeing, Local): from → to, time, vehicle, private or shared, minutes, km and notes. The buyer sees a transfers table and the details in each day. An arrival or departure transfer switches on the "Airport transfers" fact.
- **Limits:**
  - car listings only (owner decision);
  - a listing can't use a rate card and date-wise rates together;
  - bulk upload doesn't import rate cards yet.
- **Code:** `Infrastructure/RateCards.cs`, `client/src/components/RateCard.tsx`. Demo: Desert Rose's London Mercedes E-Class (GBP).

Car listings also take year, vehicle class, AC, bags, chauffeur language, contact phone/email and an in-vehicle amenities checklist.

### Travellers' documents (passports on any booking)

Owner: passport upload in the booking form and on every booking; mandatory for visas, optional for the rest.

- **Booking form:** each traveller has **Passport front** / **Passport back** pickers (and "Scan passport" when the scanner is on).
  - **Visa:** both sides are required for every traveller, and they go straight into the visa tracker.
  - **Everything else:** optional; uploaded to the booking once it is placed.
- **Every booking (non-visa):** a **Travellers' documents** section per traveller, with Passport front / back, PAN card front / back, and other IDs with a name (Aadhaar...). Private files (`private-files/travellers`) seen by every agency on the booking's resale chain; whoever uploaded a file can remove it.
- **Holiday packages:** a **Visa** fact (Included / Not included / On arrival / Not required, plus a note) on the package page.
- **Code:** `Infrastructure/TravellerDocs.cs`, `components/TravellerDocs.tsx`.

### Keys & Gateways (admin screen)

Owner: "Gemini key and Razorpay on screen to edit; if a user comes with a key they can do it themselves".

- **Admin → Keys & Gateways** (Super admin only):
  - **MP4's payment gateway:** Off / Razorpay / Paytm; Razorpay Key ID, Key Secret, webhook secret (with the webhook URL to paste in Razorpay); Paytm MID, merchant key, website and live / staging.
  - **Document scanner:** engine (Gemini / Off), Gemini key and model.
  - Secrets are stored encrypted (Data Protection, back up `server/.../keys/`) and never shown again, only their last 4 characters. **Test** buttons check the keys with Razorpay / Google.
  - A value saved on screen wins over the server settings (`/etc/marketplace4travel.env`); "Remove from screen" falls back to them.
- **Agencies bring their own keys:**
  - payment gateway: Receive payments (their Razorpay / Paytm for their own sales), as before;
  - document scanner: Wallet & Services → their own Gemini key (checked with Google, stored encrypted). Their scans then run on it and MP4 doesn't charge them (limits still apply). Admin can switch own keys off.
- **Code:** `Infrastructure/PlatformKeys.cs`, `Controllers/KeysController.cs`, `pages/admin/AdminKeys.tsx`.

### Document scanner (OCR) add-on

Owner: "OCR as an add-on with cost, one scanner, not open to misuse, with control".

- **Engine:** Google **Gemini** (`gemini-2.5-flash`). It reads passports, using the machine-readable lines, and Indian PAN cards: name, document number, nationality, date of birth, sex, issue and expiry dates, place of birth, father's name. The image goes to Google and is **never stored by MP4**; only the scan record is kept.
- **Where agents use it:**
  - **Booking travellers:** "Scan passport" fills the name, passport number, gender and age.
  - **Visa tracker:** "Scan passport to check" shows what was read, warns when the passport expires within 6 months or the name differs from the booking, and can save the image as Passport (front).
- **Controls** (Admin → Payments & payouts → Document scanner):
  - on / off (off by default); price per successful scan (default ₹5, from the agency's **prepaid wallet**, shown in its statement as "Document scan");
  - which plans may use it, and free scans a month per plan;
  - scans per day and per month per agency; block an agency;
  - only for a visa application the agency is part of, or the travellers of a booking (no free-for-all scanner); 6 MB maximum; fake files refused; failed or unreadable scans are not charged;
  - every scan is logged (agency, document, for what, result, charge), and admin sees the list.
- **Settings:** `Ocr__Provider=Gemini`, `Ocr__Gemini__ApiKey`, optional `Ocr__Gemini__Model`. Use a **paid-tier** Gemini key on live: on the free tier Google may use what you send.
- **Code:** `Infrastructure/Ocr.cs`, `Controllers/OcrController.cs`, `components/Ocr.tsx`. Tests use `Ocr__Provider=Simulated`.

### Visas: rich visa product and application tracking

Owner: "visa need create inventory ... it's going offline, need a good track".

- **Seller** (Visa listing → **Full visa product with application tracking**):
  - country, visa type, entry, validity, stay, processing days, e-visa or sticker;
  - fees per applicant: embassy fee + service fee for adults and children, and an optional **express** service (fewer days, extra fee per person); the listing price follows the adult fee;
  - **documents checklist**: each document required or optional, per person or one per booking, with details;
  - eligibility, good to know, rejection / refund policy, FAQs.
- **Visa search = a country page** (owner's reference, the Dubai visa page): pick the country and see every agency's visa products with **Filter by visa type** (All, Tourist, Business, Student, Transit, Job Seeker, plus E-visa only). Below them: **Mandatory documents** per visa type with each document's instructions as bullets, **Important info** (sellers' notes and policies), and **Frequently asked questions** (all sellers', without duplicates).
  - Demo: Dubai / UAE with Tourist 30 and 60 days, Business, Transit (flight tickets required) and Job Seeker.
- **Buyer:** an attractive visa page (country banner, quick facts, adult / child / express prices, documents needed, who can apply, policy, questions). Booking takes adults, children and standard / express.
- **Tracker** (booking detail, and the **Visa applications** page): one application per traveller.
  - **Document slots:** each checklist document has its own slot, and two-sided documents (passport, PAN card) have **Front** and **Back** slots; an **Other documents** box takes anything else, with its name (bank statement, ITR...). Sellers tick "Front & back" per document.
  - **Documents:** buyers upload each document (PDF / JPG / PNG, checked, stored privately in `private-files/visa`). The supplier accepts it, or rejects it with a reason, and the buyer is asked for a new copy. Missing required documents are listed.
  - **Steps:** documents pending → documents received → submitted to the embassy → in process → approved / rejected (with the embassy's reason) → visa delivered (e-visa file to download, or a courier number), plus an expected date.
  - **Alerts:** each step goes to every agency in the chain (approved / rejected / delivered also by SMS and WhatsApp) and to the customers. Everything is kept on a timeline.
  - **Overdue:** past the expected date, the application shows **Delayed** and the supplier and MP4 admin are alerted once.
  - Resale: the applications sit on the original booking; every agency in the chain sees them and can upload.
- **Embassy portal and alerts:** the supplier applies on the embassy / government visa portal and records its **application number** per traveller. Every status change alerts the buyer agencies (in-app, email, WhatsApp; SMS for approved / rejected / delivered) and is posted in the visa chat; customers hear about the key steps.
- **Visa chat with an assistant:** each visa booking has a chat for every agency in the chain, the supplier and MP4 support. A rule-based **visa assistant** answers at once, from the tracker (no per-message cost):
  - **status / expected date** (with the portal number, visa number and courier);
  - **missing documents** per traveller;
  - **refunds** if rejected;
  - **express**.

  Quick-question chips ("Visa status?", "Missing documents?"…) send them in one tap. Other questions go to the supplier, who gets an alert.
- **Visa applications page:** "To process (my visa sales)" and "My applications" with documents, status and the expected date. Admin → Complaints & SLA → **Visa tracker** lists all of them.
- **Demo:**
  - Desert Rose's UAE e-visa (AED, express in 1 day);
  - Skyline's Singapore e-visa;
  - Coastal's France Schengen sticker visa.
- **Code:** `Infrastructure/Visas.cs` (`VisaService`), `Controllers/VisaController.cs`, `components/Visa.tsx`, `pages/portal/VisaDesk.tsx`. Live schema: in the 2026-11-19 scripts.

### Sightseeing and activities: attractive tours, time slots and ticket types

Owner: "sight seeing need to look attractive".

- **Seller** (package page → **Tour details**, for sightseeing and activities):
  - category, duration, languages, meeting point or hotel pickup (area), free-cancellation hours;
  - badges: skip the line, mobile ticket, wheelchair accessible;
  - **stops** on the route with time, photo, description and admission included / not;
  - **ticket types** priced separately (e.g. Adult 12+, Child 3-11, Senior 60+, the seller's net price);
  - **time slots** (e.g. 08:30 / 13:30) with places each, counted per date;
  - highlights, add-ons, good to know and FAQs come from the package page.
- **Search:** sightseeing and activities show as **photo cards**: photo, category, free-cancellation tag, duration, languages, two highlights, badges, departure times, and the from-price per person. Filters for category, time of day (morning / afternoon / evening) and duration.
- **Listing page:** a photo mosaic (listing photos and stop photos) with the label (e.g. Bestseller); badges; quick facts (duration, languages, group size, pickup or meeting point); highlights; a numbered route of stops with photos; ticket prices; departure times; add-ons ("Make it better"); good to know; questions.
- **Booking:**
  - the buyer picks the date, a **time slot** (places left shown, full ones disabled) and **how many of each ticket**;
  - add-ons are priced per person; the price follows each ticket at the buyer's level;
  - the slot's places are held per date and freed on cancel;
  - the booking shows the time, the tickets and the add-ons.
- **Where:** marketplace, own portals (B2B / B2C), public search; resale reads the original listing.
- **Demo:**
  - Coastal's "North Goa Heritage Tour" (Old Goa, Fort Aguada, sunset cruise; Adult / Child / Senior; 08:30 and 13:30);
  - Coastal's "Spice Plantation Tour";
  - Desert Rose's "Dubai City Tour & Burj Khalifa" (AED, skip the line).
  - The demo photos are simple illustrations in `client/public/demo/`.
- **Code:** `Infrastructure/Packages.cs` (tour fields, `TourPick`), `MarketService.QuoteAsync` / `TourSlotsAsync`, `components/TourView.tsx`, `pages/portal/PackageBuilder.tsx` (`TourSection`). Live schema: `Bookings.TimeSlot` in `deploy/sql/2026-11-19-package-builder.sql`.

### Buses: seat map and rich search

Owner: "bus also need rich interface".

- **Seller** (Bus listing → "Sell with a seat map"):
  - **Layout:** 2+2 seater, 2+1 seater, 2+1 sleeper (lower + upper), seater below / sleeper above, or 1+1 sleeper, with the number of rows.
  - **Seats:** click a seat to make it ladies only, click again for not for sale. The seats for sale are the stock per date.
  - **Prices:** seater, lower sleeper and upper sleeper (the seller's own net prices; empty uses the listing price).
  - **Route:** boarding and dropping points with time, next day and landmark; journey time.
  - **Extras:** amenities and cancellation slabs (e.g. 90% refund 48 h before).
  - Daily buses use date-wise stock (calendar).
- **Search** (Bus tab for agents, public and portals):
  - every bus on the route and date, with operator, AC / non-AC, sleeper / seater, departure → arrival with journey time, boarding and dropping points, amenities, **seats left on that date**, the cheapest seat and each seat type's price at the viewer's level;
  - filters: bus type, departure time slots, boarding point, dropping point, operator; sorts by departure, price or most seats; "Points & policy" opens the points and cancellation slabs.
- **Booking:**
  - the buyer picks exact seats on the map for the date: booked seats are greyed, seats booked by women are shown in pink, and **ladies seats can only be booked for a woman**;
  - the buyer picks a boarding and a dropping point and enters one traveller (name, age, gender) per seat;
  - seats are held per date at the original listing (also through resale) and freed on cancel or reject; a seat already taken is refused;
  - the booking shows the seats, types, boarding and dropping.
- **Partner API:**
  - `GET catalog/{id}/bus-seats?date=` lists the seats already held;
  - send `rate: { optionId: "bus", bus: { seats, boardingId, droppingId } }` with the order.
- **Demo:** Bengaluru → Goa daily for 30 days:
  - Coastal's Volvo 9600 sleeper (2+1, 36 berths, ladies L1 / L4);
  - SkyBus seater + sleeper (Skyline);
  - Coastal's non-AC 2+2 seater.
- **Code:** `Infrastructure/Buses.cs`, `ProductSearch.BusesAsync`, `components/Bus.tsx`, `components/BusSearch.tsx`. Live schema: in `deploy/sql/2026-11-19-package-builder.sql`.

### Cruises: itinerary page, cabins and sail dates

Owner: "need a good one" (reference: a cruise line's itinerary page). Priced **per person, 2 sharing, with 3rd / 4th guest prices** (owner's choice).

- **Seller** (Cruise listing → "Full cruise page with sail dates and cabins"):
  - **Ship and voyage:** cruise line, ship, nights, region, departure port, ship photo and facts (built, refurbished, tonnage, decks, guests, crew).
  - **Day-by-day itinerary:** port days (country, arrive / depart, description, local tips, photo) and sea days.
  - **Cabin categories:** Interior / Ocean View / Balcony / Suite with size, decks, guests per cabin, photo and features.
  - **Sail dates:** each date has, per cabin category, the per-person fare (2 sharing), single fare (blank = 2 ×), 3rd / 4th adult fare, child fare (blank = per-person fare) and the number of cabins for sale. "Stop sales" closes a date. A new date copies the last one's fares.
  - **Charges and rules:** port charges and gratuities per guest (at cost, no markup), deposit %, balance due days, cancellation slabs, child age, passport, visa note, dress code; highlights, dining, on-board activities, included / not included.
  - The cruise fills the listing: dates (first to last sail date), stock (cabins for sale), the "from" price (cheapest cabin for 2) and the line / ship / nights / ports details. The customer-type prices are a markup (amount or %) on every fare.
- **Cruise page** (marketplace, portals): facts, a route strip (ports and sea days), highlights, a sail dates × cabin type fare table with "Book", the day-by-day timeline with times and tips, stateroom cards, the ship, included / not included, payment and cancellation.
- **Booking:** the buyer picks a sail date and one or more cabins (category, adults, children, up to the cabin's guests; at least one adult). Price per cabin: guests 1-2 at the per-person fare, one guest alone at the single fare, guests 3-4 at the 3rd-adult or child fare, plus charges per guest. One name per guest. Cabins are held per sail date and category at the original listing (also through resale and portals) and freed on cancel. The booking date is the sail date and the booking shows the cabins and guests.
- **Search** (Cruise tab for agents, public and portals): every cruise with its sail dates, route, sea days, cabins left and the cheapest per-person fare of each cabin type at the viewer's level; filters for destination, departure port, month, length, cruise line and guests per cabin; sort by soonest or lowest fare. Cruise listings without sail dates still show as one departure.
- **Partner API:** `GET catalog/{id}/cruise-cabins` lists cabins left per sail date; send `rate: { optionId: "cruise", cruise: { sailingId, rooms: [{ cabinId, adults, children }] } }` with the order (quantity = number of cabins).
- **Demo:** Coastal's 4-night Penang & Phuket cruise from Singapore (INR, 5 sail dates) and Desert Rose's 3-night Arabian Gulf cruise from Dubai (AED, 4 sail dates).
- **Code:** `Infrastructure/Cruises.cs`, `MarketService` (quote, `CruiseLeftAsync`), `ProductSearch.CruisesAsync`, `components/Cruise.tsx`, `components/CruiseSearch.tsx`. Live schema: `deploy/sql/2026-11-20-cruises.sql`.

### Advertising (tickets, messages, websites, agent screens)

Owner: outside advertisers (hotels, restaurants, SIM cards, forex, attractions) on the ticket banner and more, by country / state / city, with revenue sharing.

- **Placements:** e-tickets and vouchers (the e-ticket page, the printable voucher / invoice and the website order page), booking confirmation messages (a "Sponsored:" line in the confirmation the traveller now gets when the supplier confirms, by WhatsApp / SMS / email as admin set for customer alerts), agency websites (home and product pages), **Marketplace4Travel's own website** (home page, public search and flights) and agent screens (marketplace).
- **Targeting:** cities, states and countries; the best match wins (city, then state, then country, then all-locations ads), from the booked or viewed product (its places, package destinations, event city, visa country, cruise ports) or the website owner's city. Travellers to Goa see Goa ads.
- **Pricing (admin rate card, placeholder amounts):** per 1,000 views, per click, or flat per week (per city / state / country / all). One view and one click per person a day; views / clicks budgets are paid up front and the ad stops when the budget is used up.
- **Reward points for agencies (not money):** agencies are not paid per view or click. When a confirmed booking's e-ticket or voucher carries an ad, the agency that issued it (the booking's seller) earns points per ticket (placeholder 5 points per ticket, up to 10 tickets per booking), once per booking. Points are not cash: 1 point = ₹0.50 (placeholder), and they can only be used
  - toward a **plan upgrade or renewal**: taken off the plan price automatically, shown as "Reward points" in the plan price;
  - for **platform services**: moved to Wallet & Services (price checks, document scanner, featured placement), minimum 100 points.

  Admin sets the points, the value, the minimum and both switches (Admin → Advertising → Rates & settings), sees every agency's points and can add or deduct points with a note (Reward points tab). Agencies see their balance and history on Wallet & Services ("Reward points") and can switch ads off. Marketplace4Travel's own website and agent screens earn no points.
- **Who creates ads:** admin (Admin → Advertising → New campaign: existing or new advertiser, goes live at once, rate / price can be overridden), or advertisers themselves: **Advertise with us** (footer) → `/ads/register` → create a campaign with a live preview and price → pay by Razorpay → admin approves (or rejects with a reason) → live; pause / resume; report with views, clicks, click rate, spend, by placement and location. Advertiser logins can only use the advertising pages.
- **Code:** `Infrastructure/Ads.cs`, `components/Ads.tsx`, `components/AgencyAds.tsx`, `pages/ads/AdvertiserApp.tsx`, `pages/admin/AdminAds.tsx`. Live schema: `deploy/sql/2026-11-20-ads.sql`.

### Live Monitor (admin)

One screen to watch the whole marketplace (Admin → **Live Monitor**, `/admin/live-monitor`; called "Eagle view" before 23 Nov 2026, refreshes every 30 seconds, last 24 h / 7 / 30 days):
- **All open requests:** booking requests waiting for the supplier (with the acknowledge deadline), visa applications (agency step and official status, expected date or "additional information" reply-by date), transfer requests (quotes so far, time left), website enquiries nobody answered yet (2 hours), and open complaints (24 hours). Late ones come first and are marked red; filter by type, "past the SLA only", or search by reference, agency or place. Each row links to the screen where it is handled.
- **Looks:** every search, listing view, quote and partner API call is counted (even when look-to-book limits are off; admins are not counted), per hour, by who (agents, agency websites, partner API, public visitors), by product and by place, next to the bookings they turned into (look : book).
- **Agencies:** looks against bookings per agency, flagged "spike today" (three times their usual day) or "looks, never books".
- **Alerts:** requests past the SLA, look spikes, agencies that only look, and a public-traffic warning (possible scraping).

Visa requests: buyers see theirs on **Visa applications → My applications**, sellers on **Visa applications → To process**, and admin on **Admin → Visa applications** (all of them) and in the Live Monitor.

### CRM: leads and follow-ups

Owner: "small CRM for offline requests". Left menu → **CRM** (badge = follow-ups due today or overdue).

- **Leads come in by themselves:** every offline / request-only booking a supplier receives (Incoming), the agency's own requests to suppliers (Outgoing), orders on its website or through its partner API, and enquiries from the new **Enquire** form on agency websites (`/p/{slug}/enquiry`, also "Have a question? Ask the agency" on each product). Agencies add their own leads too (walk-in, phone, WhatsApp, referral…).
- **Leads follow their booking:** a counter offer moves it to Quoted, confirmation to Won, a cancellation or rejection to Lost (with the reason). Logging a call, WhatsApp, email or meeting moves New → Contacted and records the first reply.
- **Board, list, follow-ups, reports:** drag cards between New / Contacted / Quoted / Negotiating / Won / Lost (lost asks why); filter by type, staff and search; the lead panel has click-to-call, WhatsApp and email, the activity log, quick follow-ups (+1 h, +4 h, tomorrow 10:00, +3 days) and editable details (value, priority, tags, staff name, source, notes). Due follow-ups send one alert (bell, plus SMS / WhatsApp when MSG91 is set up). Reports: leads, open, won, conversion, average first reply, pipeline, lost reasons, by source / type / staff, and a CSV export.
- **Sample data for test servers:** test servers fill this by themselves once (setting `SampleData:Auto`): enquiries to every test agency (demo, showcase and "Test Agency" accounts, never real ones): website enquiries, walk-ins, phone, WhatsApp, email, referrals and social media at every stage, follow-ups overdue / due today / coming up, calls, quotes and notes in the history, won and lost deals with reasons, four staff names, tags and priorities. Once per database.
- **Code:** `Infrastructure/Crm.cs`, `pages/portal/Crm.tsx`, enquiry form in `pages/site/PortalSite.tsx`. Live schema: `deploy/sql/2026-11-20-crm.sql`.

### Payments with proof (supplier approval)

Owner: a payment through a gateway needs no proof; any other payment is sent with the transaction proof and the supplier approves it.

- **Where:** Handshakes → My suppliers → **Pay** (the credit account with a supplier) and a booking paid separately → **Paid already? Send proof**. Pay online stays first when a gateway is set up; it is confirmed by the gateway and counts at once.
- **The buyer sends:** amount (a booking: its full total; a credit account: up to what is owed, minus payments still waiting), how they paid (bank transfer, UPI, cash, cheque, card, other), the reference / UTR (not needed for cash), the date, an optional note and the **proof file** (PDF, JPG or PNG up to 8 MB, checked by content, stored privately).
- **Nothing changes until the supplier approves:** the supplier is alerted (in-app, SMS), sees "N payments to approve" on the buyer's row in My buyers and in the ledger / on the booking, opens the proof and **approves** (credit freed with a ledger line naming the method and reference, or the booking marked paid with the reference) or **rejects with a reason**. The buyer is told either way and can withdraw a payment still waiting. Every step (sent, proof opened, approved, rejected, withdrawn) is in the audit log.
- **Code:** `Infrastructure/PaymentClaims.cs` (entity, service, `api/payment-claims`), `components/PaymentProof.tsx`. Live schema: `deploy/sql/2026-11-20-payment-claims.sql`.

### Showcase data (test servers)

Filled automatically on test servers (setting `SampleData:Auto`, once per database): 19 more agencies in India, the UAE and the US (13 suppliers, 6 buyers; logins `<key>@showcase.test`, password `Demo@1234`, e.g. `kerala@`, `rajasthan@`, `triangle@`, `arabian@`, `bigapple@`, `chennaihub@`), 46 illustrated listings across every product (packages with full itineraries, hotels, flights, tours with tickets and time slots, visas, buses with seat maps, helicopter seats, a car, a Lakshadweep cruise, a New Year party and a jazz night), 51 handshakes (including with the demo agencies), Golden Triangle reselling Rajasthan and Kerala packages, and 18 bookings. Code: `Infrastructure/ShowcaseData.cs`.

### Events: seat allotment, shows and e-tickets

Owner: event tickets "like an inventory", for halls, auditoriums and open grounds, with dynamic layouts and rich content. An **11th category, Events** (owner's choice), separate from the movie / event Ticket Resale.

- **Seller** (Events listing → "Seating, shows and e-tickets"), the **section designer**:
  - **Venue:** type, organiser, venue name / type (auditorium, hall, open ground, stadium, theatre, club), address, city, map position, stage label, language, age limit, duration, banner.
  - **Layout:** sections on a venue canvas (stage at the top), dragged into place by their name. Each section is **Seated** (rows × seats, first row letter, curved rows, aisles after seat numbers, seats clicked as "not for sale" or "wheelchair"), **Tables** (tables × seats per table, e.g. a banquet hall) or **Standing** (a capacity, e.g. fan pit or lawn). Colour, width, note and a price per ticket. **Shapes:** a section can be turned (side wings, angled arms), seated rows can run on concentric arcs (0-300°, up to a wrap-around bowl) and widen or narrow row by row (seats added per row; negative = reverse fan); standing zones can be rectangular, rounded, oval or kidney-shaped; the stage can be moved, resized or made round (e.g. in the middle for an arena). **Layout templates:** the 18 auditorium shapes (fan, reverse fan, horseshoe, U, L, T, Y, V, wedge, bowl, amphitheatre, arena, courtyard, butterfly, dumbbell, crescent, kidney, freeform / organic) plus classic auditorium, banquet hall, open ground and stadium. Straight blocks never overlap on screen (a lower one is pushed down); turned and wrap-around sections stay where the seller puts them.
  - **Shows:** date and start time, gates open, ends, stop sales, and a per-section price override for one show. Seats are held per show.
  - **Offers and limits:** early bird % off until a date, group % off from N tickets, maximum tickets per booking, seat hold time while paying (5-60 minutes).
  - **Where to sell:** websites for travellers (B2C), websites for sub-agents (B2B), partner API (the Marketplace follows the visibility; websites and the API also need "Allow in partner portals & API"). Admin can switch any channel off for all events (Admin → Portals & API → "Event tickets").
  - **Content:** line-up (name, role, photo), schedule, highlights, good to know, FAQs.
  - The event fills the listing: dates (first to last show), stock (tickets per show × shows), "from" price (cheapest section) and the type / venue / language / age / duration details.
- **Event page:** banner, facts, offers, shows with "Book", line-up, schedule, the venue map with every section's price (full price struck through during early bird), map link, good to know, FAQs.
- **Booking:** pick a show, then exact seats on the venue map (taken seats grey, refreshed every 20 s, seats taken meanwhile are dropped) and standing tickets per zone. The price per ticket is the section price (show override, early bird, group offer) at the buyer's level. Online bookings paid on a gateway hold the seats for the event's hold time; unpaid online website orders are released after it.
- **E-tickets:** once the organiser's booking is confirmed (website orders paid online: once paid), one e-ticket per seat / standing place with a 12-character code and a QR (`/ticket/{code}`, printable, shows Valid / Used / Cancelled, no contact details). Shown on the booking (agents, resale chain) and on the website order page.
- **Gate check-in** (Sell → Event check-in, organiser only): pick the event, scan the QR with the camera (Chrome / Edge / Android) or a handheld scanner, or type the code. Admits a valid ticket once; refuses used, cancelled, unknown or other-event tickets. Shows per show: tickets / checked in, and the latest scans.
- **Search** (Events tab for agents, public and websites): events with banner, type, venue, line-up, early-bird badge, shows with tickets left and the cheapest ticket; filters for city, type and month.
- **Partner API:** `GET catalog/{id}/event-seats?show=` lists taken seats and standing tickets left; send `rate: { optionId: "event", event: { showId, seats: [...], standing: { sectionId: n } } }` with the order (quantity = tickets).
- **Demo:** Skyline's stand-up comedy in a curved auditorium (Mumbai, 3 shows, early bird + group offer, one show with a higher premium price), Coastal's beach festival on an open ground (Goa, fan pit and lawn standing, VIP tables, 2 days), Desert Rose's travel tech summit in a hall (Dubai, AED: banquet tables, theatre rows, expo passes).
- **Code:** `Infrastructure/Events.cs`, `Infrastructure/EventTickets.cs`, `Controllers/EventsController.cs`, `MarketService` (quote, `EventTakenAsync`), `ProductSearch.EventsAsync`, `components/Event.tsx`, `components/EventSearch.tsx`, `pages/portal/EventCheckIn.tsx`, `pages/public/PublicTicket.tsx`. Live schema: `deploy/sql/2026-11-20-events.sql`.

### Hotel listing details

Hotel listings also take location/area, pincode, latitude and longitude, hotel phone and email, a hotel PNR, and an amenities checklist (25 options; older free-text values are kept).
- The listing page shows the amenities as chips and a map (OpenStreetMap, with a Google Maps link) when coordinates are set.
- The **hotel PNR is seller-only**, like the airline PNR. It's removed for buyers, portals, partner APIs and resale copies (`MarketService.PrivateAttributes`).

### Flight search

A search screen for airline fares (From/To, dates, passengers, cabin), at `/app/flights` for agents, `/flights` and the home page for the public, and `/p/{slug}/flights` on agents' portals. Admin: `/admin/flights`.
- **Content:** every seller's airline listings that the searcher may see, plus an optional **live airline API** that admin plugs in (Simulated for testing, or a Custom JSON API with URL placeholders and field paths, no code). The API key is encrypted with Data Protection.
- **Same flight, many sellers:** fares are grouped by flight number and date, with the cheapest first and "Compare N sellers" to see the rest.
- **Stock on every search (flights and all products):** each offer shows how many are left of the seller's total for the searched date ("5 of 30 seats left") with a bar. It is green for plenty, amber with "Selling fast" at or under the listing's low-stock level (default 20%), and red with "Almost sold out" at 3 or fewer.
  - Each result also shows the total across sellers ("17 seats from 2 sellers").
  - The place / route dropdowns show units on sale ("Goa · 2 listings · 23 rooms").
  - Product search adds a "Most available" sort.
  - Code: `components/StockMeter.tsx`; `ProductOfferDto.Left/Capacity/Low`, `FlightOfferDto.SeatsLeft/SeatsTotal/Low`.
- **Prices are always the searcher's own:**
  - agents get their customer-type price (Handshake / My agent / Open), and handshake suppliers' Online fares are instant on credit;
  - portals show the owner's own and suppliers' fares (only where the supplier allowed partner channels) at the portal markup, with supplier names hidden and no API fares;
  - the public sees Open prices, or no prices (admin choice), with sellers hidden. Booking needs an agent login, and the search carries through the login.
- **Trip types (each switchable by admin):** one way; return as "pick onward + return" (they can come from different sellers) and/or round-trip fares (listings with Trip type = Round trip and return flight fields); multi-city up to 6 flights.
- **Filters and sorting:** max fare, stops, how it books (Online / Request / Seller confirms), airline, departure time. Sort by cheapest, fastest, earliest or latest.
- **Booking (agents):** one form for every chosen flight, with names for each passenger (infants travel on a lap and don't take a seat). Every fare is checked before anything is created. Seller fares become normal marketplace bookings (on handshake credit, or as a request). Airline-API fares become a **fare request** (`FLQ…`) that admin handles in Airline fare requests, and the agent sees the status and note.
- **Listing fields used:** airline, flight number, departure/arrival time, duration, aircraft, stops, cabin, baggage, refund policy; for round trips, return flight number and times. Origin/destination need the airport code in brackets, e.g. "New Delhi (DEL)".
- Lowest-fare deals now treat round-trip fares as their own route.

### To-do (agents)
Every agency gets a **To-do checklist** in the header next to the bell (owner: "not a menu, like notification, check list, all in one place"): a checklist icon with the count (red when something is overdue) opens a panel with everything in one place: tick own tasks, add a task (Enter; no date / today / tomorrow), filter All / Selling / Buying / My tasks, click a work item to go to it. "See all" opens the full page (`/app/todo`, not in the menu); the Dashboard has a "Your to-do" card. It shows only that agency's own work:
- **Automatic items**, read live from the other modules and gone once the work is done there:
  - selling: booking requests to acknowledge / answer (with the acknowledge SLA), tickets / PNR to issue (ticket hours, shorter for instant bookings), cancellation requests, payments to confirm (level 1), overdue payments to collect, visa documents to review / applications to submit / past the expected date, transfer requests to price, CRM follow-ups due and website enquiries not answered, complaints against the agency;
  - buying: counter offers, changes after booking to accept or reject, payments due (overdue or this week) and manual payments to confirm (level 2), visa documents to upload and "additional information" requests, transfer prices to choose, suppliers to rate;
  - account: platform-fee bills and the plan ending within 15 days;
  - handshake requests (either side).
- **Own tasks**: title, notes, due date and time (a date alone = end of that day), priority, staff name, reference; tick done (kept 30 days), undo, edit, delete. Private to the agency.
- Overdue first; filters All / Selling / Buying / Account / My tasks and search. "Open" goes to the item's own screen (Sales / My Trips open with the booking searched, CRM opens the lead).
- The count = automatic items + own tasks due by today.
- **Admin team** (`/admin/todo`, same checklist icon): work by role. Super admin: everything below. Support: complaints, booking requests past the acknowledge SLA and SLA-delayed tickets, overdue visas, airline fare requests, support tickets, new agencies to approve, ticket-resale disputes. Finance: disputed manual payments, plan requests, resale payouts, refund disputes, overdue platform-fee bills (one line). Platform (Super admin): ads and own domains to approve. Read-only admins: tasks only. Admins can give a task to another admin ("Assign to"): the doer gets a bell alert and sees "From …", the giver sees "Given to …" and gets "Task done" when it is ticked; both can edit, hand it to someone else or delete it. Agencies can't give tasks to admins and admins can't give tasks to agencies.
- Code: `Infrastructure/Todos.cs` (`TodoService`, `GET /api/todo`, `/api/todo/count`, `/api/todo/tasks`), `components/TodoChecklist.tsx` (header panel), `pages/portal/Todo.tsx` (full page, dashboard card). Tests: `tests/api/todocheck.py`, `tests/e2e/todo.mjs`. Live schema: `deploy/sql/2026-11-21-todo.sql`, then `deploy/sql/2026-11-21-todo-admin.sql`.

### Google Maps
Admin → Keys & Gateways → **Google Maps** (Super admin): paste the Google key(s) and choose what uses Google.
- **Keys:** a *server key* (used by the server for place search, finding addresses and transfer distances; restrict it to the server's IP address in Google Cloud) and an optional *browser key* (for maps shown in the browser, which Google requires to be visible in the page; restrict it to the website address). One key can do both. Keys are stored encrypted; only the last 4 characters are shown. The key saved earlier in Admin → Transfers keeps working until one is saved here.
- **Google APIs to enable:** Maps JavaScript API, Maps Embed API, Places API, Geocoding API, Distance Matrix API (with billing on).
- **What it powers (each switchable):**
  - *Place search everywhere:* every place box (listing origin / destination, hotel city, packages, sign-up, searches) also suggests Google places when our own list has few matches.
  - *Google maps on screens:* the admin inventory map and the home page network map use Google Maps; listing location pins use Google's embed map.
  - *Find on map:* on listings with a map position (hotels), "Find on map" turns the typed address into latitude / longitude and shows the pin.
  - *Transfer road distances:* switched in Admin → Transfers (Google Maps or the free estimate).
- **Cost control:** a daily limit of Google calls (each map page counts once); the card shows today's use. With no key, a feature switched off, or the limit reached, the site quietly uses the free place list, the distance estimate and OpenStreetMap. "Test the key" makes one Geocoding call and shows Google's answer.
- Code: `Infrastructure/GoogleMaps.cs`, `components/BubbleMap.tsx`, `components/GoogleMapsAdmin.tsx`, `components/PlaceInput.tsx`. Test: `tests/api/googlemapscheck.py`.

### Helicopter: per person or private flight
A helicopter listing is priced per person and can also offer the **whole helicopter privately** for one price, up to N persons (listing form: "Private flight price (whole helicopter)" and "Private flight: up to persons"). The listing page shows both; in the booking form buyers choose **Per person** (price × persons) or **Private flight** (one price; it holds all N seats on that date, and cancelling gives them back). Each buyer sees both prices at their own level (handshake / open markups); the seller's own private price is never shown to buyers. Demo: "Dubai Helicopter Tour | Palm Jumeirah & Burj Al Arab, 12 min" by Desert Rose Events: AED 715 per person, AED 3,575 private for up to 5. Code: `Infrastructure/Helicopters.cs`, `MarketService.QuoteAsync`, `pages/portal/MarketItemPage.tsx`. Test: `tests/api/helicheck.py`.

### Website CMS (edit the public website without a developer)
Admin → System → **Website (CMS)**:
- **Pages:** every public page (Home, About us, Contact us, Become an Agent, Terms, Privacy, Disclaimer) and new pages you create (at `/page/<name>`, optionally in the website menu). A page is a list of **blocks** you add, move, copy, hide and delete:
  - content: hero banner, text (headings, lists, **bold**, *italic*, links), cards, steps, levels / plans, checklist + tiles, call-to-action banner, picture, picture + text, questions & answers, space;
  - live data: fare strip, flight search box, adverts, best deals, premium packages, network map;
  - forms: contact details + form, agent sign-up.
  Built-in pages start with exactly today's content and keep it until something is published.
- **Header, footer & contact:** phone, email, WhatsApp (and its first message), address, an announcement bar, the menu links, the orange button, footer text, columns and links, social media, © name, "Powered by".
- **Draft → Preview → Publish:** Save draft keeps changes private; Preview shows the draft on the real page with a banner; only a **Super admin publishes** (Support can save drafts). Discard draft goes back to the published page.
- **History:** every publish is kept with who and when; Restore puts an old version into the draft to publish again.
- **Pictures:** upload from the editor (resized in the browser).
- **SEO:** title, description and a picture per page for Google and WhatsApp / Facebook previews; the server also puts them into the page it sends.
- **Safety:** no HTML or scripts can be added; links can only be web addresses, email, phone or pages of this site.
- Code: `Infrastructure/Cms.cs`, `client/src/lib/cms.tsx` (blocks + original content), `components/CmsBlocks.tsx`, `pages/public/CmsPage.tsx`, `pages/admin/AdminCms.tsx`. Tests: `tests/api/cmscheck.py`, `tests/e2e/cms.mjs`. Live schema: `deploy/sql/2026-11-22-cms.sql`.

### Home page showcase (real fares, packages, network map)
The public home page no longer shows sample fares. A server job builds a snapshot every few hours (admin, default 6) and every visitor sees that snapshot:
- **Fare strip** (top of the page): the lowest open fare per flight route, lowest first, with "Lowest fares · updated N h ago".
- **Today's best deals from our suppliers:** the lowest offer per route (flights, hotels, buses, cars, visas, events…), each product's cheapest first, with the market comparison when known.
- **Holiday packages and experiences (premium suppliers):** holidays, cruises, sightseeing and activities from sellers on the plans admin picks (default Premium Plus and Premium Plus API), mixed by type, featured first then cheapest, with photo, place and duration.
- **Our network:** a world map of the open marketplace's products per country, click for cities. Counts only.
- **Who appears:** only sellers who tick **"Show my fares on the Marketplace4Travel home page"** on My Inventory (off by default). No agency names are shown. What visitors see also follows "What the public sees" (a closed category disappears) and the public deals mode (Savings = no prices, Off = no deals).
- **Admin → System → Website (CMS) → Home page showcase:** on/off, refresh every N hours, fares in the strip, deals, packages, package plans, map on/off, "Refresh now", and the time of the last update.
- Code: `Infrastructure/HomeShowcase.cs` (`HomeShowcaseService`, `HomeShowcaseJob`, `GET /api/public/home`), `components/HomeShowcase.tsx`. Test: `tests/api/homecheck.py`. Live schema: `deploy/sql/2026-11-21-home-showcase.sql`.

### Guided tours (in-app training)
- **Welcome tour** on the first visit to the dashboard, once per person (agency owner, each staff login, each admin): buyer, seller or admin version, pointing at the menu wherever it is (side menu, top bar, phone tab bar).
- **Compass button** in the header: the guide for the current page (Dashboard, Search, Marketplace, My Trips, Sales, My Inventory, CRM, Payments follow-up; admin Product health, Live Monitor), else the Guided tours page.
- **Help → Guided tours** (`/app/tours`): every tour with Start / Play again, and "Show the tours again".
- **Getting started** card on the agent dashboard: welcome tour, agency profile, a search, a first booking, a first listing (Basic Plus and above), a handshake (Premium and above); each step ticks itself, × hides it.
- **Admin → System → Guided tours** (`/admin/tours`): tours on / off, start the welcome tour automatically, the getting started list; who finished or closed each tour.
- Built with Driver.js (MIT). Tours: `client/src/lib/tours.ts`; runtime: `components/Tours.tsx`; server: `Infrastructure/Tours.cs`. The written guide for Notion and Slack posts are in `docs/training/`.

### Supplier APIs (sellers' own supplier accounts, e.g. JCP)
Separate from Price APIs. A seller connects their **own** account on a supplier API that MP4 has switched on, and its live fares show in flight search.
- **Seller (Network & channels → Supplier APIs, `/app/supplier-apis`):** API type, name, Test (UAT) or Live account, user ID, password (stored encrypted, never shown again), registered IP, inventory type (0 = all; the supplier's code for series fares), airline filter; booking **Instant** (handshake buyers are confirmed at once on credit; add the PNR within the ticket hours) or **Request** (book it in your own account, then confirm); who sees it: **handshake buyers only** or **all agents** (Premium Plus; Open price, booking request); markups for My agent / Handshake / Open (₹ per seat or %), plus each handshake's own markup. "Test" runs a search with the account.
- **Buyers:** fares appear in flight search next to sellers' listings ("Live fare", fare class, baggage, refundable, seats left), grouped by flight with "Compare sellers". Before booking, the fare is checked live with the supplier: a rise above the admin tolerance asks the buyer to search again. Bookings are normal marketplace bookings (credit, ledger, invoice, SLA, To-do "Add the ticket / PNR", platform fee) on the connection's hidden listing; the booking's details carry the flight, terminal, fare class and the supplier's fare id.
- **Admin (`/admin/supplier-apis`):** feature on/off, each API type on/off (switched on one by one) with its Test and Live addresses, lowest plan allowed to connect, blocked agencies (a blocked seller's connections stop; a blocked buyer sees no API fares), daily search caps (agents without a handshake, handshake buyers) against look-to-book abuse, result cache, allowed price rise at booking; every connection with its use and errors, suspend (reason required, the agency is alerted) and resume.
- **JCP (JustClickNPay):** booking through JCP is not integrated, so **every JCP fare is an offline booking**: sellers can't choose Instant for JCP, buyers see "Seller confirms", and the seller books it in their JCP account, then confirms with the PNR. `Air_Search` (one way, economy). Date `MM/dd/yyyy`, `Travel_Type` 0 domestic / 1 international (from the airports' countries), prices per passenger type (adult / child / infant). Booking through JCP itself (reprice, book, ticket) is not built yet: it needs JCP's booking documentation; until then the seller tickets in their own JCP account and adds the PNR.
- Code: `Infrastructure/SupplierApis.cs` (`SupplierApiService`, `Jcp`), hooks in `MarketService` (`QuoteAsync`, `CreateLegAsync`) and `Flights.cs`; `pages/portal/SupplierApis.tsx`, `pages/admin/AdminSupplierApis.tsx`. Tests: `tests/api/supplierapicheck.py` (simulated supplier), `tests/e2e/supplierapi.mjs`. Live schema: `deploy/sql/2026-11-21-supplier-apis.sql`.

## Production configuration

By default the app uses SQLite (`marketplace4travel.db` next to the app). Back up that file regularly.
Set these in environment variables or `appsettings.Production.json`:

```
# Only when moving to SQL Server:
# Database__Provider=SqlServer
# ConnectionStrings__Default=Server=...;Database=Marketplace4Travel;...
Jwt__Key=<random secret, at least 32 characters>
Seed__AdminPassword=<initial admin password>
Cors__Origins__0=https://eventgaruda.com
App__BaseUrl=https://eventgaruda.com          # used for links in emails

# Email (any SMTP provider: Gmail/Workspace, Zoho, Amazon SES, SendGrid…)
Smtp__Enabled=true
Smtp__Host=smtp.example.com
Smtp__Port=587
Smtp__Username=...
Smtp__Password=...
Smtp__From=no-reply@eventgaruda.com

# MSG91: SMS, WhatsApp and missed-call alerts (a channel without its settings is skipped)
Msg91__AuthKey=...
Msg91__SenderId=...
Msg91__SmsTemplateId=...                            # DLT-approved flow with a ##message## variable
Msg91__WhatsAppNumber=91...                         # integrated WhatsApp number
Msg91__WhatsAppTemplate=...                         # approved template with body variables (title, text)
Msg91__WhatsAppNamespace=...
Msg91__VoiceTemplate=...                            # missed-call / voice alert
Msg91__VoiceCallerId=...

# Razorpay (Dashboard → Settings → API Keys / Webhooks)
Payments__Provider=Razorpay
Payments__Razorpay__KeyId=rzp_live_...
Payments__Razorpay__KeySecret=...
Payments__Razorpay__WebhookSecret=...              # webhook URL: https://<your-domain>/api/payments/webhook/razorpay  (events: payment.captured, order.paid)
```

Leave `Payments__Provider` empty to turn online payment off. Agents then use offline payment with admin approval.

The database schema is created automatically on first start (`EnsureCreated`). Before the schema starts changing in production, switch to EF Core migrations. In development, a schema change means deleting `marketplace4travel.dev.db` so it is recreated.

## Not built yet (next phase)

- A first test of MSG91 with a real account (SMS, WhatsApp, missed call). The code is in `Infrastructure/Msg91.cs`.
- Razorpay Route (automatic split payouts to sellers). Payouts are currently recorded by admin after a manual bank transfer.
- Booking through the distribution API, and pulling marketplace inventory into an agent's own site
- Supplier API connections (GDS or hotel channel managers)
- EF Core migrations, automated test project, final legal page text
