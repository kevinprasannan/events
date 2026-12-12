// Settings & integrations (owner's manager, 25 Nov 2026: "menu driven will be more complicated ... too many integrations: products, payment,
// AI tokens, WhatsApp, email settings, billing ... can't go here and there, especially on admin"; owner chose to move the setup screens out
// of the menu onto this page). One page per side (admin / agency) with every setup screen in groups, a search box and each one's state
// (On / Off / Not set up) read from GET /api/admin/settings-hub or /api/account/settings-hub. Each card opens the screen that changes it.
import { useMemo, useState } from 'react'
import { pageOn } from '../../lib/products'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import {
  ArrowLeftRight, BadgePercent, BellRing, Cable, CarTaxiFront, ChevronRight, Code2, Compass, CreditCard, Crown, Flame, Gauge, Globe, Handshake, History, IndianRupee, Inbox,
  KanbanSquare, KeyRound, Mail, MapPinned, Megaphone, MessageCircle, MessageSquarePlus, MessageSquareWarning, Palette, PlaneTakeoff, Plug, Receipt, ScanLine, Search, ShieldCheck,
  Sparkles, Tags, Ticket, Timer, ImageIcon, User as UserIcon, UserCog, UsersRound, Wallet, X, type LucideIcon,
  Coins, ConciergeBell, Trophy, FileUp, Crosshair,
  CalendarX, ClipboardCheck,
  PartyPopper,
  Puzzle, Languages, Bot,
  Gift,
} from 'lucide-react'
import { api } from '../../lib/api'
import { useAuth } from '../../auth/AuthContext'
import { planRank, type PlanTier } from '../../lib/types'
import { PageHeader, cx } from '../../components/ui'
import { levelOfRoute, useAccess } from '../../lib/access'
// Brand logos of the integrations (owner, 25 Nov 2026: "admin all settings need icon image"; chose brand logos where they exist), from the
// open-source Simple Icons set (CC0 drawings; each logo stays its owner's trademark, shown only to name the integration).
import { siAnthropic, siGooglegemini, siGooglemaps, siGoogle, siMailgun, siOpenai, siPaytm, siQuickbooks, siRazorpay, siSendgrid, siWhatsapp, siZoho, type SimpleIcon } from 'simple-icons'

type Status = { state: 'on' | 'off' | 'setup' | 'na'; note?: string | null }
type Item = { to: string; title: string; text: string; icon: LucideIcon; status?: string; minPlan?: PlanTier; words?: string; brands?: SimpleIcon[]; superOnly?: boolean }
type Group = { title: string; text: string; tone: string; items: Item[] }

const ADMIN: Group[] = [
  { title: 'Messages & alerts', text: 'How MP4 reaches agencies: WhatsApp, email and which events alert whom.', tone: 'emerald', items: [
    { to: '/admin/sales-pulse?settings=1', title: 'Sales pulse alerts', text: 'Sudden peak / drop / gone quiet / sudden hour: the limits, smallest day to judge, alerts to admins and agencies.', icon: Gauge, words: 'sales report peak drop spike alert analytics' },
    { to: '/admin/whatsapp', title: 'WhatsApp', text: 'NEXA supplier, key, templates, login codes, agency WhatsApp add-on, test, message log.', icon: MessageCircle, status: 'whatsapp', words: 'nexa otp login code template', brands: [siWhatsapp] },
    { to: '/admin/email', title: 'Email & alerts', text: 'MP4 SMTP, email on / off per alert type, extra admin recipients, delivery log, agencies\' own email.', icon: Mail, status: 'email', words: 'smtp mail delivery' },
    { to: '/admin/mail-in', title: 'Email enquiries', text: 'Forwarding address per agency into the CRM: mailbox / Mailgun / SendGrid, plans, AI reading.', icon: Inbox, status: 'mail-in', words: 'imap mailgun sendgrid crm', brands: [siMailgun, siSendgrid] },
    { to: '/admin/alerts', title: 'Alert rules', text: 'Which events raise an alert and who gets it.', icon: BellRing, words: 'notification events' },
    { to: '/admin/escalation', title: 'Complaints & SLA rules', text: 'Escalation program, penalty rules, alert channels, missed calls (MSG91).', icon: MessageSquareWarning, status: 'escalation', words: 'msg91 penalty breach' },
    { to: '/admin/assistant', title: 'Assistant (name & picture)', text: 'The name, subtitle and picture of MP4\'s assistant everywhere it answers: the agent portal button, the support-chat bot, ticket answers and the website help bubble.', icon: Bot, words: 'assistant vimal name picture avatar bot chat helper', },
    { to: '/admin/knowledge', title: 'Support help (AI answers)', text: 'The assistant that answers agencies and website visitors at once from MP4’s help (support chat, tickets, Payment help, website bubble): help articles, your FAQ, website pages, questions it couldn’t answer.', icon: Sparkles, words: 'rag ai support answer help faq knowledge base chatbot assistant bot article', },
  ] },
  { title: 'Payments, plans & billing', text: 'What MP4 charges and how money moves.', tone: 'amber', items: [
    { to: '/admin/keys', title: 'Keys & gateways', text: 'MP4\'s Razorpay / Paytm, Gemini scanner key, Google Maps keys.', icon: KeyRound, status: 'keys', words: 'razorpay paytm gateway api key secret', brands: [siRazorpay, siPaytm, siGooglegemini] },
    { to: '/admin/plan-pricing', title: 'Plan pricing', text: 'Monthly and yearly prices of the 5 plans, add-ons.', icon: Tags, words: 'subscription price' },
    { to: '/admin/platform-fees', title: 'Platform fees', text: 'Fee rules per plan and product, monthly bills, buyer-paid fee, manual bookings.', icon: Receipt, status: 'fees', words: 'commission bill' },
    { to: '/admin/billing', title: 'Service billing', text: 'Price service: free checks, wallet, pay later, subscription, featured placement.', icon: Wallet, words: 'wallet price check featured' },
    { to: '/admin/payments?tab=settings', title: 'Payments & payouts', text: 'Payments not completed or failed (who is told), manual payments two-level check, payment follow-up reminders, grace days, auto-renew, document scanner.', icon: IndianRupee, status: 'manual-pay', words: 'payout manual proof scanner ocr renew grace' },
    { to: '/admin/seller-gateways', title: 'Seller gateways', text: 'Agencies\' own Razorpay / Paytm: switch any off.', icon: CreditCard, words: 'razorpay paytm', brands: [siRazorpay, siPaytm] },
    { to: '/admin/roe', title: 'Exchange rates (ROE)', text: 'Daily market rates, margin, fixed rates, rate per agency, disclaimer.', icon: ArrowLeftRight, status: 'roe', words: 'currency aed usd inr' },
  ] },
  { title: 'AI, maps & data APIs', text: 'Outside services MP4 pays for: tokens, calls and daily limits.', tone: 'violet', items: [
    { to: '/admin/ai', title: 'AI', text: 'Features on / off, Gemini / ChatGPT / Claude, keys, models, daily limits per agency, usage.', icon: Sparkles, status: 'ai', words: 'tokens gemini openai chatgpt claude', brands: [siGooglegemini, siOpenai, siAnthropic] },
    { to: '/admin/planner', title: 'AI Travel Planner', text: 'Trips from plain words for agents, the public and agency websites: switches, daily limits, pricing, budget rates, listing links.', icon: Sparkles, status: 'planner', words: 'planner itinerary trip route google places routes ai' },
    { to: '/admin/trip-tracker', title: 'Trip & payment tracker', text: 'Holidays after booking: payment collection, traveller details before the trip, vouchers, live tracking, guidance and support. On / off, plans, app address.', icon: MapPinned, status: 'trip-tracker', words: 'trip tracker payment collection voucher live tracking guidance support holiday after booking instalment' },
    { to: '/admin/keys', title: 'Google Maps', text: 'Place search, maps on screens, find on map, daily call limit.', icon: MapPinned, status: 'google', words: 'map places geocode', brands: [siGooglemaps] },
    { to: '/admin/price-apis', title: 'Price APIs', text: 'SerpApi, STSNP flights / hotels, custom JSON APIs for market fares.', icon: Plug, words: 'serpapi stsnp google flights', brands: [siGoogle] },
    { to: '/admin/supplier-apis', title: 'Supplier APIs', text: 'JCP and other supplier connections, minimum plan, blocked agencies, search caps.', icon: Cable, status: 'supplier-apis', words: 'jcp justclicknpay airssist' },
    { to: '/admin/supplier-apis?tab=airport', title: 'Airport services (Airssist)', text: "MP4's own Airssist account: API key, margin, test, bookings and refunds.", icon: ConciergeBell, status: 'airport', words: 'airssist meet greet fast track vip lounge airport' },
    { to: '/admin/supplier-apis?tab=airportzo', title: 'Airport services (Airportzo)', text: "MP4's own Airportzo account: username / password, margin, test, bookings, cancellations and refunds.", icon: ConciergeBell, status: 'airportzo', words: 'airportzo meet greet porter lounge airport e-ticket' },
    { to: '/admin/supplier-apis?tab=sports365', title: 'Sports tickets (Sports Events 365)', text: "MP4's own Sports Events 365 account: login, API key, margin, test, orders and refunds.", icon: Trophy, status: 'sports365', words: 'sports events 365 football cricket f1 tennis tickets hospitality broker' },
    { to: '/admin/deals', title: 'Deals & comparison', text: 'Lowest-fare deals, public mode, market fare watch.', icon: BadgePercent, words: 'serp watch' },
  ] },
  { title: 'Products & booking rules', text: 'Rules for each product and how agents book.', tone: 'sky', items: [
    { to: '/admin/before-travel', title: 'Before-travel checklist', text: 'Confirmations before each trip per product (hotel confirmation no. D-3, airline name list D-3, vouchers, web check-in), reminders and late alerts.', icon: ClipboardCheck, words: 'before travel checklist duty of care confirmation number hotel conf name list group upload web check-in voucher d-3 reconfirm' },
    { to: '/admin/themes', title: 'Travel themes', text: 'One theme list (Honeymoon, Culture & Historical, Medical Tourism …) for holidays, tours and activities; “Travel by theme” tiles with counts on the home page and Search.', icon: Sparkles, words: 'theme themes honeymoon luxury culture historical eco medical tourism culinary wine all inclusive category tiles travel by theme' },
    { to: '/admin/listing-expiry', title: 'Listing expiry & stop sale', text: 'How long before travel bookings close per product, alerts before the last sale time, expired listings off sale.', icon: CalendarX, words: 'expiry expire cut-off cutoff stop sale release near expiry alert remove' },
    { to: '/admin/search-settings', title: 'Search', text: 'Who can search: agents, agency websites and the public.', icon: PlaneTakeoff, words: 'search public website agency' },
    { to: '/admin/transfers', title: 'Transfers', text: 'Distance source, suggested km rates, approximate fares, transfer requests.', icon: CarTaxiFront, words: 'car taxi km' },
    { to: '/admin/offers', title: 'Offers & vouchers', text: 'Seller offer rules, MP4 offers.', icon: BadgePercent, status: 'offers', words: 'voucher discount promo' },
    { to: '/admin/gift-cards', title: 'Coupons & vouchers', text: 'Agencies\' food coupons, service vouchers and gift cards; MP4\'s cards for agencies (Wallet & Services); fee per card (free now).', icon: Gift, words: 'gift card coupon food meal voucher prepaid' },
    { to: '/admin/product-requests', title: 'Product requests', text: 'Fee, expiry, offers, limits per plan.', icon: MessageSquarePlus, status: 'product-requests' },
    { to: '/admin/tickets', title: 'Ticket resale', text: 'Blocked events, seller checks, markets, file clean-up.', icon: Ticket, words: 'movie event cricket' },
    { to: '/admin/insurance', title: 'Insurance licences', text: 'Verify agencies\' IRDAI licences.', icon: ShieldCheck, words: 'irdai posp' },
    { to: '/admin/stock-risk', title: 'Stock risk', text: 'Perishable stock pricing rules.', icon: Flame },
    { to: '/admin/look-to-book', title: 'Look-to-book', text: 'Search limits per plan, websites and public visitors.', icon: Gauge, status: 'l2b', words: 'limit search abuse' },
  ] },
  { title: 'Quality & trust', text: 'What keeps a supplier on the open network.', tone: 'rose', items: [
    { to: '/admin/trust', title: 'Supplier trust', text: 'KYC, agility, content, SLA and refund gates.', icon: ShieldCheck, status: 'trust', words: 'kyc verification gate' },
    { to: '/admin/sla', title: 'SLA & reviews', text: 'SLA scores per supplier, reviews, instant ticket deadline.', icon: Timer },
  ] },
  { title: 'Website, apps & channels', text: 'What the public and agency websites show.', tone: 'indigo', items: [
    { to: '/admin/branding', title: 'Logo', text: 'Up to 5 logos to choose from (new, classic and your uploads): "Use this" changes every page.', icon: ImageIcon, words: 'brand logo demo picture' },
    { to: '/admin/website', title: 'Website (CMS)', text: 'Pages, header / footer, what the public sees, home showcase.', icon: Globe, words: 'cms seo home page' },
    { to: '/admin/translations', title: 'Translations', text: 'Public website, agency websites and traveller pages in Arabic, Chinese and Hindi: AI drafts, your reviewer corrects and marks them reviewed.', icon: Languages, words: 'translation language arabic chinese hindi multilingual i18n rtl review' },
    { to: '/admin/portals', title: 'Portals & API', text: 'Agency websites, domains, apps, partner API, add-on prices.', icon: Code2, words: 'domain subdomain app' },
    { to: '/admin/mini-sites', title: 'Mini-sites', text: 'Event & product websites of one seller: on / off, plans, price (free now), limits, take down, own domains.', icon: Globe, words: 'mini site event website kumbh concert bus car fleet landing page' },
    { to: '/admin/ads', title: 'Advertising', text: 'Rate card, placements, campaigns, reward points.', icon: Megaphone, words: 'ads banner' },
    { to: '/admin/tours', title: 'Guided tours', text: 'Tours on / off, welcome tour, checklist.', icon: Compass, status: 'tours' },
    { to: '/admin/appearance', title: 'Appearance', text: 'Menu layout, font, colours, buying / selling colours.', icon: Palette, words: 'theme dark font colour' },
  ] },
  { title: 'Team, security & data', text: 'Who can do what, and what is kept.', tone: 'slate', items: [
    { to: '/admin/targets', title: 'Sales targets', text: 'Monthly targets per product, per account manager and overall (sales value and / or bookings), pace, alerts when behind or achieved.', icon: Crosshair, words: 'target goal quota monthly account manager product pace' },
    { to: '/admin/signup-interest?tab=settings', title: 'Sign-up interest & free trial', text: 'Ask new agencies buy / sell / both, products, plan, size and needs; free trial of the plan they pick, manager alerts, dashboard nudge.', icon: UserCog, words: 'signup registration interest trial upgrade promote lead plan sell', },
    { to: '/admin/onboarding', title: 'Account managers & sign-up sources', text: '"How did you come to know about us?" options, auto-assign new sign-ups to managers, manager alerts, show the manager to agencies.', icon: UserCog, words: 'onboarding account manager relationship heard source referral sales team', },
    { to: '/admin/badges', title: 'Premium customer badges', text: 'VIP, plan and top buyer / seller badges next to agency names everywhere; premium agencies served first in support; alert their account manager.', icon: Crown, status: 'badges', words: 'badge vip premium customer priority top buyer seller serve first support' },
    { to: '/admin/addons', title: 'Add-ons', text: "Every add-on together: on / off for the platform, plans, price, agencies using it, revenue this month; links to each add-on's settings.", icon: Puzzle, words: 'addon add-ons extras whatsapp scanner ai planner crm website api announcements tracker price revenue' },
    { to: '/admin/agency-usage', title: 'Agency usage', text: 'Which agency uses what: plan, own WhatsApp, own email, gateway, supplier APIs, website, API, staff, suppliers, listings, activity. Counts for the whole platform, click one to see the agencies.', icon: UsersRound, words: 'agency usage adoption features who is using whatsapp own mail gateway suppliers dimensions report', },
    { to: '/admin/roles', title: 'Roles & screen access', text: 'Make your own admin roles: each screen Off, View only or Full, and give them to team members.', icon: UserCog, words: 'role permission access screen read only view hide restrict custom', superOnly: true },
    { to: '/admin/team', title: 'Admin team & login security', text: 'Admin roles, two-step login for admins.', icon: UserCog, status: 'security', words: '2fa two-step role' },
    { to: '/admin/servers', title: 'Servers & load', text: 'More than one server: how agents are spread (round robin, weighted, least busy, region), weights, drain, pins, where the jobs run.', icon: UserCog, words: 'load balancer cluster node round robin weight', superOnly: true },
    { to: '/admin/access-security', title: 'Access & IP security', text: 'Logins by country and IP, suspicious activity, IP / country blocks, sign out an account. Super admin.', icon: ShieldCheck, words: 'ip country suspicious block vpn login security', superOnly: true },
    { to: '/admin/waf', title: 'Web application firewall (WAF)', text: 'Security filter on every page and API call: attack patterns, scanner probes, bad bots, rate limit per IP. Each rule Off, Monitor or Block; what it caught and the time a check takes.', icon: ShieldCheck, status: 'waf', words: 'waf firewall security attack sql injection xss bot scanner rate limit ddos block monitor', superOnly: true },
    { to: '/admin/health', title: 'Health monitor', text: 'Server CPU, memory, disk, request speed and errors, services, alert limits. Super admin.', icon: Gauge, words: 'server load cpu memory performance', superOnly: true },
    { to: '/admin/uploads', title: 'File uploads', text: 'Largest file per upload area, uploads per hour / day and storage per agency, risky PDFs refused, photos cleaned; who uses most, refused uploads.', icon: FileUp, status: 'uploads', words: 'upload file size pdf malware virus photo exif storage limit' },
    { to: '/admin/audit', title: 'Audit log', text: 'Every change, login and message.', icon: History },
    { to: '/admin/accounts?tab=settings', title: 'Accounts & tax', text: "MP4's books, agencies' Accounts on / off and plans, MP4 tax per country, TCS. Exports to Tally, Zoho Books, QuickBooks.", icon: KanbanSquare, words: 'gst vat tally zoho quickbooks books ledger', brands: [siZoho, siQuickbooks] },
    { to: '/admin/announcements', title: 'Deal announcements', text: 'Sellers announce a better deal to their agents, handshake agents or every agency: prices, free per plan, daily limits, take down.', icon: Megaphone, words: 'announce deal broadcast promote advert message seller' },
    { to: '/admin/celebrations', title: 'Celebrations', text: 'Sales highs and new suppliers / buyers from new regions: the kingdom animation, big-booking amounts.', icon: PartyPopper, words: 'celebrate record milestone kingdom crown animation' },
    { to: '/admin/crm?tab=pricing', title: 'CRM usage pricing', text: 'Free CRM use per plan each month, then leads, emails, staff seats and auto-fills charged from the wallet.', icon: KanbanSquare, words: 'crm billing price cost charge wallet seats leads emails' },
    { to: '/admin/crm', title: 'CRM usage & data', text: 'How much each agency uses its CRM, its CRM SLA level, and how long closed leads are kept.', icon: KanbanSquare, words: 'purge archive cleanup crm usage sla report dashboard' },
  ] },
]

const AGENCY: Group[] = [
  { title: 'My account', text: 'Your agency, plan and team.', tone: 'slate', items: [
    { to: '/app/profile', title: 'My profile', text: 'Agency details, contact, time zone, licences, password.', icon: UserIcon, words: 'password address time zone irdai' },
    { to: '/app/plans', title: 'Plans & status', text: 'Your plan, renewal, add-ons.', icon: Crown, words: 'upgrade subscription' },
    { to: '/app/targets', title: 'Sales targets', text: 'Monthly targets per product, per staff login and overall, with the pace to stay in control.', icon: Crosshair, minPlan: 'BasicPlus', words: 'target goal quota monthly staff pace' },
    { to: '/app/staff', title: 'Staff logins', text: 'Logins for your team with Manager / Staff / Read-only roles.', icon: UsersRound, status: 'staff', words: 'team user role' },
    { to: '/app/staff-roles', title: 'Staff roles & screen access', text: 'Make roles for your team (Ticketing, Accounts, Sales…): each screen Off, View only or Full.', icon: UsersRound, words: 'role permission access screen read only view hide restrict custom staff' },
    { to: '/app/staff-sla', title: 'Staff SLA', text: 'Time limits for your team: CRM leads, to-dos, booking requests, supplier requests and visas. On time / late per staff login, alerts, hand-overs.', icon: Timer, status: 'staff-sla', words: 'sla staff time limit late overdue hand over handover deadline team performance' },
    { to: '/app/trust', title: 'Trust & verification', text: 'KYC documents, your SLA score.', icon: ShieldCheck, words: 'kyc sla' },
    { to: '/app/appearance', title: 'Appearance', text: 'Menu layout, font, text size, colours.', icon: Palette, words: 'theme dark font colour' },
    { to: '/app/currency', title: 'Currency & exchange rates', text: 'Currencies you sell in, the currency prices are shown in, platform or your own ROE.', icon: Coins, words: 'currency roe exchange rate aed usd inr display' },
    { to: '/app/activity', title: 'Activity log', text: 'Every change made in your account.', icon: History, words: 'audit' },
  ] },
  { title: 'Messages & alerts', text: 'How you and your customers are told.', tone: 'emerald', items: [
    { to: '/app/whatsapp', title: 'WhatsApp alerts', text: 'Alerts you choose on WhatsApp: MP4\'s number or your own account.', icon: MessageCircle, status: 'whatsapp', words: 'nexa', brands: [siWhatsapp] },
    { to: '/app/email-settings', title: 'Email settings', text: 'Send your customers\' emails from your own email address.', icon: Mail, status: 'email', words: 'smtp' },
    { to: '/app/crm?mail=1', title: 'Email enquiries', text: 'Your forwarding address: enquiry emails become CRM leads.', icon: Inbox, status: 'mail-in', words: 'crm forward gmail outlook' },
  ] },
  { title: 'Payments & billing', text: 'How you get paid and what you pay MP4.', tone: 'amber', items: [
    { to: '/app/receive-payments', title: 'Receive payments', text: 'Your own Razorpay / Paytm for online payments.', icon: CreditCard, words: 'razorpay paytm gateway', brands: [siRazorpay, siPaytm] },
    { to: '/app/price-service', title: 'Wallet & Services', text: 'Wallet top-up, market price checks, document scanner, own scanner key.', icon: Wallet, words: 'ocr scanner top up' },
    { to: '/app/addons', title: 'My add-ons', text: "Every add-on in one place: in your plan or not, on / off, price, this month's use and cost.", icon: Puzzle, words: 'addon add-ons extras whatsapp scanner ai planner crm website api announcements tracker cost' },
    { to: '/app/before-travel?tab=traveller', title: 'Before travel: traveller messages', text: 'Web check-in reminder and voucher link sent to your travellers before each trip; the checklist of every trip coming up.', icon: ClipboardCheck, words: 'before travel checklist web check-in voucher traveller reminder duty of care confirmation' },
    { to: '/app/trip-tracker', title: 'Trip & payment tracker', text: 'For holidays after booking: collect payments, get traveller details, share vouchers, guide and support travellers through the whole trip.', icon: MapPinned, status: 'trip-tracker', words: 'trip tracker payment collection voucher live tracking guidance support holiday after booking instalment' },
    { to: '/app/accounts?tab=settings', title: 'Accounts settings', text: 'Financial year, tax number, opening balances, lock the books, account names, what posts automatically.', icon: KanbanSquare, words: 'accounting books gst ledger tally opening' },
    { to: '/app/platform-fees', title: 'Platform fees', text: 'Your fee bills, who pays the fee.', icon: Receipt, minPlan: 'BasicPlus' },
  ] },
  { title: 'Selling setup', text: 'How you sell to other agents.', tone: 'sky', items: [
    { to: '/app/network', title: 'Handshakes & join link', text: 'Agents with credit and markup, your join link.', icon: Handshake, words: 'credit markup join' },
    { to: '/app/offers', title: 'Offers & vouchers', text: 'Voucher codes and automatic offers on your listings.', icon: BadgePercent, minPlan: 'BasicPlus' },
    { to: '/app/gift-cards', title: 'Coupons & vouchers', text: 'Sell food / meal coupons, service vouchers and gift cards; redeem them; cards you hold.', icon: Gift, words: 'gift card coupon food meal voucher prepaid' },
    { to: '/app/stock-risk', title: 'Stock risk', text: 'Price suggestions for unsold stock.', icon: Flame, minPlan: 'BasicPlus' },
    { to: '/app/events/checkin', title: 'Event check-in', text: 'Scan e-tickets at the gate.', icon: ScanLine, minPlan: 'BasicPlus' },
  ] },
  { title: 'Website & APIs', text: 'Your own channels and connections.', tone: 'indigo', items: [
    { to: '/app/websites', title: 'My websites', text: 'Your main website (domain, app, products, agents, chat) and your mini-sites for one event or one product line, with all their orders.', icon: Globe, words: 'website portal domain mini site event bus car fleet landing page' },
    { to: '/app/network/api?tab=partners', title: 'Partner API', text: 'Keys for partners who book through your API, their callbacks.', icon: Plug, words: 'api partner key callback webhook' },
    { to: '/app/supplier-apis', title: 'Supplier APIs', text: 'Connect your supplier accounts (e.g. JCP, Airssist or Airportzo airport services, Sports Events 365).', icon: Cable, minPlan: 'Premium', words: 'jcp airssist meet greet fast track airport sports events 365 tickets' },
    { to: '/app/network/api?tab=key', title: 'API Access', text: 'Your own API key: availability, price, book, my bookings and callbacks.', icon: Code2, minPlan: 'PremiumPlusApi', words: 'api key callback webhook booking' },
  ] },
  { title: 'Help', text: '', tone: 'violet', items: [
    { to: '/app/tours', title: 'Guided tours', text: 'Step-by-step tours of the screens.', icon: Compass, words: 'help training' },
  ] },
]

/** Every page on the Settings page, for the menu: "Find a page" finds them and "All settings" stays marked while one is open. */
export const hubLinks = (admin: boolean) => (admin ? ADMIN : AGENCY).flatMap((g) => g.items.filter((it) => pageOn(it.to)).map((it) => ({ to: it.to, path: it.to.split('?')[0], label: it.title, icon: it.icon, words: it.words ?? '', minPlan: it.minPlan })))

const TONE: Record<string, string> = {
  emerald: 'bg-emerald-50 text-emerald-700', amber: 'bg-amber-50 text-amber-700', violet: 'bg-violet-50 text-violet-700', sky: 'bg-sky-50 text-sky-700',
  rose: 'bg-rose-50 text-rose-700', indigo: 'bg-indigo-50 text-indigo-700', slate: 'bg-slate-100 text-slate-700',
}
const STATE: Record<Status['state'], [string, string]> = {
  on: ['On', 'bg-emerald-100 text-emerald-800'], off: ['Off', 'bg-slate-100 text-slate-600'], setup: ['Not set up', 'bg-amber-100 text-amber-800'], na: ['Not on your plan', 'bg-slate-100 text-slate-500'],
}

export default function SettingsHub({ admin = false }: { admin?: boolean }) {
  const { user } = useAuth()
  const status = useQuery({ queryKey: ['settings-hub', admin], queryFn: () => api.get<Record<string, Status>>(admin ? '/admin/settings-hub' : '/account/settings-hub') })
  const [find, setFind] = useState('')
  const q = find.trim().toLowerCase()
  const isSuper = !!user && user.role === 'Admin' && (!user.adminRole || user.adminRole === 'SuperAdmin')
  const access = useAccess(!!user).data // custom roles: screens set to Off are left out
  const groups = useMemo(() => (admin ? ADMIN : AGENCY)
    .map((g) => ({ ...g, items: g.items.filter((it) => pageOn(it.to) && (!it.superOnly || (isSuper && !access?.custom)) && levelOfRoute(access, it.to) !== 'Off') }))
    .map((g) => ({ ...g, items: g.items.filter((it) => !q || `${g.title} ${it.title} ${it.text} ${it.words ?? ''}`.toLowerCase().includes(q)) }))
    .filter((g) => g.items.length > 0), [admin, q, isSuper, access])
  const needs = admin ? Object.values(status.data ?? {}).filter((s) => s.state === 'setup').length : 0
  return (
    <div data-settings-hub>
      <PageHeader title="Settings & integrations" subtitle={admin ? 'Every setup screen in one place: messages, payments, AI, products, quality, website and team.' : 'Everything you set up for your agency, in one place.'} />
      <div className="mb-5 flex flex-wrap items-center gap-3">
        <div className="relative w-full max-w-md">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" />
          <input autoFocus value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find a setting" aria-label="Find a setting"
            className="input w-full pl-9" data-hub-find />
          {find && <button onClick={() => setFind('')} className="absolute top-1/2 right-3 -translate-y-1/2 text-muted hover:text-ink" aria-label="Clear"><X className="size-4" /></button>}
        </div>
        {needs > 0 && <span className="rounded-full bg-amber-100 px-3 py-1 text-xs font-semibold text-amber-800">{needs} not set up yet</span>}
      </div>
      {groups.length === 0 && <p className="text-sm text-muted">Nothing matches "{find}".</p>}
      <div className="space-y-7">
        {groups.map((g) => (
          <section key={g.title} data-hub-group={g.title}>
            <div className="mb-2.5">
              <h2 className="text-base font-semibold text-ink">{g.title}</h2>
              {g.text && <p className="text-xs text-muted">{g.text}</p>}
            </div>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {g.items.map((it) => {
                const locked = !admin && it.minPlan && user && planRank(user.plan) < planRank(it.minPlan)
                const st = it.status ? status.data?.[it.status] : undefined
                return (
                  <Link key={it.title} to={locked ? '/app/plans' : it.to} data-hub-item={it.title}
                    className={cx('card hx-lift group flex items-start gap-3 p-4', locked && 'opacity-60')}>
                    {it.brands?.length ? (
                      <span className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-line-soft bg-white" data-hub-logo={it.brands[0].slug}><BrandLogo b={it.brands[0]} size={22} /></span>
                    ) : <span className={cx('flex size-10 shrink-0 items-center justify-center rounded-xl', TONE[g.tone])}><it.icon className="size-5" /></span>}
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-2">
                        <b className="text-sm text-ink">{it.title}</b>
                        {st && <span className={cx('rounded-full px-2 py-0.5 text-[11px] font-semibold', STATE[st.state][1])} data-hub-state={st.state}>{STATE[st.state][0]}</span>}
                        {locked && <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-500">Upgrade</span>}
                      </span>
                      <span className="mt-0.5 block text-xs leading-relaxed text-muted">{it.text}</span>
                      {(it.brands?.length ?? 0) > 1 && <span className="mt-1.5 flex flex-wrap items-center gap-2">{it.brands!.map((b) => <span key={b.slug} className="inline-flex items-center gap-1 rounded-full border border-line-soft bg-white px-1.5 py-0.5 text-[10px] text-muted"><BrandLogo b={b} size={11} />{b.title}</span>)}</span>}
                      {st?.note && st.state !== 'na' && <span className="mt-1 block truncate text-[11px] text-ink/70">{st.note}</span>}
                    </span>
                    <ChevronRight className="mt-2.5 size-4 shrink-0 text-muted transition-transform group-hover:translate-x-0.5" />
                  </Link>
                )
              })}
            </div>
          </section>
        ))}
      </div>
    </div>
  )
}

/** A brand logo in its own colour (Simple Icons path, 24 × 24). */
function BrandLogo({ b, size }: { b: SimpleIcon; size: number }) {
  return <svg role="img" aria-label={b.title} viewBox="0 0 24 24" width={size} height={size} fill={`#${b.hex}`}><path d={b.path} /></svg>
}
