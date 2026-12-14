import { featureOn } from './products'
// Guided tours (24 Nov 2026, Driver.js; owner chose built-in tours over Appcues). Each step points at something on the screen; a step
// whose target is not on screen (another menu layout, a phone, a folded menu group, a plan without it) falls back to the next candidate
// and finally to a message in the middle of the screen. Runtime: components/Tours.tsx. Progress is kept per person on the server (/api/tours).
import { planRank, type PlanTier } from './types'
import { brandName } from './brand'

/** Where a step points: CSS selectors tried in order (the first one visible wins), or a function that finds the element. */
export type Target = string | (() => Element | null | undefined)
/** optional: skipped when its target isn't on screen (e.g. a section of the listing form that this product doesn't show). */
export interface TourStep { target?: Target[]; title: string; text: string; side?: 'top' | 'right' | 'bottom' | 'left'; optional?: boolean }
export interface Tour {
  id: string
  title: string
  summary: string
  /** Who gets it. */
  audience: 'agent' | 'admin'
  minPlan?: PlanTier
  maxPlan?: PlanTier
  /** The page it runs on (a page tour also opens from the "Guide" button there). */
  page: string
  welcome?: boolean
  steps: TourStep[]
}

const visible = (el: Element | null | undefined): el is Element => !!el && (el as HTMLElement).getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden'

/** The first element matching `sel` whose text contains `text`. */
export const byText = (sel: string, text: string): Target => () => [...document.querySelectorAll(sel)].find((e) => visible(e) && (e.textContent ?? '').includes(text))

/** A menu item, wherever the menu is: side menu, top bar (or its drop-down group), phone tab bar, else the phone "Menu" button. */
export const menu = (path: string, section?: string): Target[] => [
  `aside a[href="${path}"]`,
  `header a[href="${path}"]`,
  ...(section ? [`[data-tour-section="${section}"]`] : []),
  `.mobile-tabs a[href="${path}"]`,
  '[data-tour="menu"]',
]

export function findTarget(targets?: Target[]): Element | undefined {
  for (const t of targets ?? []) {
    const el = typeof t === 'string' ? [...document.querySelectorAll(t)].find(visible) : t()
    if (visible(el)) return el
  }
  return undefined
}

const TODO: TourStep = { target: ['[data-tour="todo"] > *'], title: 'Your to-do', text: 'Everything waiting for you, in one list: requests to answer, tickets to issue, payments to chase. It turns red when something is overdue.', side: 'bottom' }
const BELL: TourStep = { target: ['[data-tour="bell"] > *'], title: 'Notifications', text: 'New requests, messages and updates. Click one to open the booking or chat it is about.', side: 'bottom' }
const GUIDE: TourStep = { target: ['[data-tour="guide"]'], title: 'Help on any page', text: 'Press this on any screen for a short guide to that page. All the tours are also under Help → Guided tours.', side: 'bottom' }
const ROLE: TourStep = { title: `${brandName()} is the technical provider`, text: `Deals are between you and the other agency: price, payment, ticket, changes and booking problems. Use the booking chat and "Request to supplier". ${brandName()} helps with technical problems.` }
const MAIN_H1: Target[] = ['main h1']

export const TOURS: Tour[] = [
  // ---------- Welcome tours (start on first login) ----------
  {
    id: 'welcome-buyer', title: 'Welcome tour', summary: 'Find events, book tickets and follow your bookings.', audience: 'agent', maxPlan: 'Basic', page: '/app', welcome: true,
    steps: [
      { title: `Welcome to ${brandName()}`, text: 'A 1-minute tour of the main places. Use the arrow keys or the buttons, and close it any time.' },
      { target: menu('/app/search', 'Search & book'), title: 'Search', text: 'Every event on the network in one place: concerts, festivals, comedy, sport and conferences, filtered by city, type and month.' },
      { target: menu('/app/marketplace', 'Search & book'), title: 'Explore', text: 'Browse every listing with filters, or type what your client wants in "Ask AI".' },
      { target: menu('/app/product-requests', 'Search & book'), title: 'Product requests', text: "Can't find it? Describe what you need and suppliers send you offers. Pick one and it becomes a booking." },
      { target: menu('/app/trips', 'My bookings'), title: 'My Tickets', text: 'Every booking you make, with its status, payment, documents and a chat with the supplier.' },
      { target: menu('/app/payments', 'Money'), title: 'Payments follow-up', text: 'What you owe and when. Pay online or send the payment proof.' },
      ROLE, TODO, BELL, GUIDE,
    ],
  },
  {
    id: 'welcome-seller', title: 'Welcome tour', summary: 'Buy and sell: search, your listings, sales and payments.', audience: 'agent', minPlan: 'BasicPlus', page: '/app', welcome: true,
    steps: [
      { title: `Welcome to ${brandName()}`, text: 'A 1-minute tour of the main places. Use the arrow keys or the buttons, and close it any time.' },
      { target: menu('/app/search', 'Search & book'), title: 'Search and buy', text: 'Every event on the network. Book other organisers\' tickets for your customers here (blue screens = purchases).' },
      { target: menu('/app/inventory', 'My inventory'), title: 'My events', text: 'Your own events: add one, upload many from Excel, set the four prices and who sees them (green screens = sales).' },
      { target: menu('/app/sales', 'My inventory'), title: 'Sales', text: 'Requests and bookings from buyers. Answer quickly: your answer time and SLA score are shown to every buyer.' },
      { target: menu('/app/network', 'Network & channels'), title: 'Handshakes', text: 'Your trusted buyers and suppliers: markup and credit limit, instant bookings on credit.' },
      { target: menu('/app/payments', 'Money'), title: 'Payments follow-up', text: 'To collect and To pay: overdue first, reminders, part payments and proofs.' },
      { target: menu('/app/crm', 'Overview'), title: 'CRM', text: 'Every enquiry that needs a person: follow-ups, quotes, won and lost, assigned to your staff.' },
      ROLE, TODO, BELL, GUIDE,
    ],
  },
  {
    id: 'welcome-admin', title: 'Admin welcome tour', summary: `${brandName()}'s role and the screens you use every day.`, audience: 'admin', page: '/admin', welcome: true,
    steps: [
      { title: `Welcome, ${brandName()} team`, text: `Admin sets ${brandName()}'s own prices (plans, platform fees, services), watches quality and blocks only in rare cases, always with a reason. Deals, corrections and booking problems stay between the agencies.` },
      { target: menu('/admin/live-monitor', 'Overview'), title: 'Live Monitor', text: 'Every open request across the platform with its SLA, and who is looking at what against what gets booked.' },
      { target: menu('/admin/product-health', 'Listings & rules'), title: 'Content health', text: 'How every listing is doing: views, price checks, requests, bookings, rating and a score. The only action is "Take off sale", with a remark.' },
      { target: menu('/admin/agents', 'Agents & plans'), title: 'Agents', text: 'Approve agencies, change a plan (reason + confirmation), suspend only with a reason. The agency is always told.' },
      { target: menu('/admin/settings', 'Settings'), title: `${brandName()}'s prices`, text: 'Plan prices, platform fees and service prices are on All settings → Payments, plans & billing.' },
      { target: menu('/admin/corrections', 'Listings & rules'), title: 'Booking corrections', text: 'View only: the supplier (seller) corrects the booking and decides the buyer\'s requests.' },
      { target: menu('/admin/settings', 'Settings'), title: 'All settings', text: 'Every setup screen in one place (WhatsApp, email, keys & gateways, AI, fees, product rules, website), each with On / Off / Not set up. Start with Email & alerts: set the email login and press "Send test" first. Then choose which alerts go by email and see what was sent.' },
      TODO, BELL, GUIDE,
    ],
  },

  // ---------- Page guides (agents) ----------
  {
    id: 'page-dashboard', title: 'Dashboard', summary: 'Your day at a glance.', audience: 'agent', page: '/app',
    steps: [
      { target: MAIN_H1, title: 'Dashboard', text: 'Your numbers, stock alerts and what is waiting, every time you log in.' },
      { target: ['[data-tour="getting-started"]'], title: 'Getting started', text: 'New here? These steps tick themselves as you go. Hide it once you are done.' },
      { target: [byText('main a', 'Explore')], title: 'Quick actions', text: 'Jump straight to the network, or add a listing if you sell.' },
      TODO,
    ],
  },
  {
    id: 'page-search', title: 'Search', summary: 'One search for every event.', audience: 'agent', page: '/app/search',
    steps: [
      { target: ['[data-search-tabs]'], title: 'All events or sports', text: 'Switch between all events and sports, then filter by city, type and month.', side: 'bottom' },
      { target: ['main form', 'main .card'], title: 'Search', text: 'Fill in the places and dates. Dates in the past are not offered.' },
      { title: 'Results and booking', text: 'Results show the price for your level and the supplier\'s answer time and rating. Open one to book: customer mobile with the country code is needed, and your saved customers are suggested as you type.' },
    ],
  },
  {
    id: 'page-marketplace', title: 'Explore', summary: 'Browse every listing, or ask AI.', audience: 'agent', page: '/app/marketplace',
    steps: [
      { target: ['main textarea[aria-label="Ask AI"]'], title: 'Ask AI', text: 'Type what the client wants, or paste their email / WhatsApp. AI fills the filters; it never invents prices or suppliers.' },
      { target: ['main input[placeholder^="Search an event"]'], title: 'Search', text: 'Search by event, artist, venue, city or organiser.' },
      { title: 'Prices in your currency', text: 'Prices are shown converted to your currency (≈) for information; you pay in the supplier\'s currency.' },
    ],
  },
  {
    id: 'page-trips', title: 'My Tickets', summary: 'Follow what you bought.', audience: 'agent', page: '/app/trips',
    steps: [
      { target: MAIN_H1, title: 'My Tickets (buying)', text: 'Every booking you made, newest first. Blue = you are buying.' },
      { target: ['main input[placeholder^="Search reference"]'], title: 'Find a booking', text: 'Search by reference, product or customer.' },
      { title: 'Inside a booking', text: 'Open a booking for status, payment, guests, documents and the chat with the supplier. Something wrong? "Request a correction" or "Request to supplier": the supplier decides.' },
    ],
  },
  {
    id: 'page-sales', title: 'Sales', summary: 'Answer and confirm requests.', audience: 'agent', minPlan: 'BasicPlus', page: '/app/sales',
    steps: [
      { target: MAIN_H1, title: 'Sales (selling)', text: 'Requests and bookings from buyers. Green = you are selling.' },
      { title: 'Answer fast', text: 'Acknowledge a request, then confirm and issue the ticket within the ticket hours. Your answer time and SLA score are shown to buyers.' },
      { title: 'Corrections and changes', text: 'A buyer\'s correction request comes to you: approve (adjust if needed) or reject with a reason. You can also "Correct booking details" yourself, or send a booking change.' },
    ],
  },
  {
    id: 'page-inventory', title: 'My Inventory', summary: 'Add and manage your listings.', audience: 'agent', minPlan: 'BasicPlus', page: '/app/inventory',
    steps: [
      { target: ['main a[href="/app/inventory/new"]'], title: 'Add an event', text: 'Venue, shows, seated / table / standing sections with prices, offers and photos, step by step.' },
      { target: ['main a[href="/app/inventory/import"]'], title: 'Bulk upload', text: 'Many listings at once from Excel or CSV.' },
      { title: 'Prices and visibility', text: 'Every listing has four prices (Mine, My agent, Handshake, Open), a booking mode (Online, Request only, Offline) and who can see it.' },
    ],
  },
  {
    id: 'page-crm', title: 'CRM', summary: 'Enquiries, follow-ups and staff.', audience: 'agent', page: '/app/crm',
    steps: [
      { target: [byText('main button', 'New lead')], title: 'New lead', text: 'Add an enquiry by hand. Requests, website orders and enquiries come in by themselves.' },
      { target: ['[data-crm-assigned-filter]'], title: 'Everyone or My leads', text: 'Staff see their own leads; the owner sees everyone.' },
      { target: [byText('main button', 'Board')], title: 'Board, list, follow-ups, reports', text: 'Drag cards between stages on the board; Follow-ups shows what is due today.' },
      { title: 'Customer time', text: 'Each lead shows the customer\'s local time, red when it is night there.' },
    ],
  },
  {
    id: 'page-payments', title: 'Payments follow-up', summary: 'Collect and pay on time.', audience: 'agent', page: '/app/payments',
    steps: [
      { target: ['main [role="tablist"]'], title: 'To collect / To pay', text: 'Money owed to you (teal) and money you owe (orange), overdue first.' },
      { title: 'Collect', text: '"Remind" sends bell, email and WhatsApp. "Received" records part or all of a payment.' },
      { title: 'Manual payments', text: 'Outside the gateway, a payment is checked twice: the supplier confirms the money arrived, then the buyer confirms the amount.' },
    ],
  },

  // ---------- Page guides (admin) ----------
  {
    id: 'page-health', title: 'Content health', summary: 'Watch how every listing is doing.', audience: 'admin', page: '/admin/product-health',
    steps: [
      { target: ['[data-health-tiles]'], title: 'Score bands', text: 'Healthy, Watch, Poor and Off sale. Click one to filter.' },
      { target: ['[data-health-table]'], title: 'Every listing', text: 'Views and price checks by agents, requests, bookings, look-to-book, rating and flags. Click a row for the day-by-day chart.' },
      { title: 'View only', text: 'The only action is "Take off sale", rarely, with a remark the agency receives.' },
    ],
  },
  {
    id: 'page-live', title: 'Live Monitor', summary: 'Open requests and looks.', audience: 'admin', page: '/admin/live-monitor',
    steps: [
      { target: MAIN_H1, title: 'Live Monitor', text: 'Refreshes every 30 seconds. Overdue first.' },
      { target: ['main input[placeholder^="Search reference"]'], title: 'Find', text: 'Search by reference, agency or place.' },
      { title: 'Watch, not handle', text: 'Requests and complaints are between the agencies; this screen is for watching the platform.' },
    ],
  },
]

/** A step that points at a menu item of a feature switched off (lib/products.ts FEATURES_OFF). */
const offStep = (st: { target?: Target[] }) => typeof st.target?.[0] === 'string' && /href="([^"]+)"/.test(st.target[0]) && !featureOn(/href="([^"]+)"/.exec(st.target[0])![1])

export function toursFor(admin: boolean, plan: PlanTier) {
  return TOURS.filter((t) => (t.audience === 'admin') === admin && featureOn(t.page)
    && (!t.minPlan || planRank(plan) >= planRank(t.minPlan)) && (!t.maxPlan || planRank(plan) <= planRank(t.maxPlan)))
    .map((t) => ({ ...t, steps: t.steps.filter((st) => !offStep(st)) }))
}

/** The page guide for a path (exact page first). */
export function tourForPath(admin: boolean, plan: PlanTier, path: string) {
  const list = toursFor(admin, plan).filter((t) => !t.welcome)
  return list.find((t) => t.page === path) ?? list.find((t) => t.page !== '/app' && t.page !== '/admin' && path.startsWith(t.page + '/'))
}
