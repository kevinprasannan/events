import { WORLD_MAPS_ON } from './products'
import { Fragment, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import {
  Award, BadgePercent, Briefcase, Building2, Bus, Calendar, Camera, Car, Check, Clock, CreditCard, Cpu, Gift, Globe2, Handshake, Headphones, Heart, Hotel, Layers, Lock, Mail, MapPin, Network, Palmtree, Phone, Plane, Rocket, Search, ShieldCheck, Ship, ShoppingCart, Sparkles, Star, Store, Ticket, TrendingUp, UserPlus, Users, Wallet, Zap, type LucideIcon, Music, Mic2, Trophy, PartyPopper, ScanLine, Armchair, QrCode, Smartphone,
} from 'lucide-react'
import { brand } from './brand'

/**
 * Website CMS: pages are lists of blocks. This file holds the block catalogue (fields drive the editor), the original content of the
 * built-in pages (shown until something is published), the header / footer defaults and a small, safe text formatter.
 */
export type Block = { id: string; type: string; [k: string]: unknown }
export interface PageContent { title: string; seo?: { title?: string; description?: string; image?: string }; menu?: { show?: boolean; label?: string; order?: number }; blocks: Block[] }
export interface LinkItem { label: string; link: string }
export interface SiteContent {
  phone: string; email: string; whatsapp: string; whatsappMessage: string; address: string
  announcement: string; announcementLink: string; loginLabel: string
  headerLinks: LinkItem[]; ctaLabel: string; ctaLink: string
  footerAbout: string; footerColumns: { title: string; links: LinkItem[] }[]; social: { network: string; url: string }[]
  copyright: string; poweredByLabel: string; poweredByLink: string
}

// ---------------- Icons ----------------
export const ICONS: Record<string, LucideIcon> = {
  UserPlus, Store, Search, Layers, BadgePercent, ShoppingCart, Wallet, Headphones, Handshake, CreditCard, Zap, Cpu, ShieldCheck, Globe2, Rocket, Network,
  Plane, Hotel, Palmtree, Bus, Car, Ship, Ticket, Star, Heart, Check, Clock, MapPin, Phone, Mail, Award, Users, Sparkles, Gift, TrendingUp, Camera, Briefcase,
  Building2, Calendar, Lock, Music, Mic2, Trophy, PartyPopper, ScanLine, Armchair, QrCode, Smartphone,
}
export const Icon = ({ name, className }: { name?: unknown; className?: string }) => {
  const I = ICONS[String(name ?? '')]
  return I ? <I className={className} /> : null
}

// ---------------- Safe text formatting ----------------
/** A link the editor may use: http(s), mailto, tel, a page on this site (/…) or a section (#…). "#login" opens the login box. */
export const safeLink = (u: unknown) => {
  const s = String(u ?? '').trim()
  return /^(https?:\/\/|mailto:|tel:|\/|#)/i.test(s) ? s : ''
}

export function SmartLink({ to, className, children }: { to: string; className?: string; children: ReactNode }) {
  const href = safeLink(to)
  if (!href) return <span className={className}>{children}</span>
  if (href.startsWith('/') && !href.startsWith('//')) return <Link to={href} className={className}>{children}</Link>
  const external = /^https?:/i.test(href)
  return <a href={href} className={className} {...(external ? { target: '_blank', rel: 'noreferrer' } : {})}>{children}</a>
}

function inline(text: string, key: string): ReactNode[] {
  // **bold**, *italic*, [label](link). Everything else is plain text (no HTML).
  const out: ReactNode[] = []
  const rx = /(\*\*([^*]+)\*\*|\*([^*]+)\*|\[([^\]]+)\]\(([^)\s]+)\))/g
  let last = 0, m: RegExpExecArray | null, n = 0
  while ((m = rx.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index))
    if (m[2]) out.push(<strong key={`${key}b${n++}`} className="font-semibold text-ink">{m[2]}</strong>)
    else if (m[3]) out.push(<em key={`${key}i${n++}`}>{m[3]}</em>)
    else if (m[4]) out.push(<SmartLink key={`${key}a${n++}`} to={m[5]} className="font-semibold text-brand underline-offset-2 hover:underline">{m[4]}</SmartLink>)
    last = rx.lastIndex
  }
  if (last < text.length) out.push(text.slice(last))
  return out
}

/** Paragraphs, "# / ## / ###" headings, "- " and "1. " lists, **bold**, *italic*, [links](…). */
export function Rich({ text, className }: { text?: unknown; className?: string }) {
  const lines = String(text ?? '').replace(/\r/g, '').split('\n')
  const blocks: ReactNode[] = []
  let para: string[] = [], list: { ordered: boolean; items: string[] } | null = null
  const flushPara = () => { if (para.length) { const k = `p${blocks.length}`; blocks.push(<p key={k}>{para.map((l, i) => <Fragment key={i}>{i > 0 && <br />}{inline(l, `${k}-${i}`)}</Fragment>)}</p>); para = [] } }
  const flushList = () => {
    if (!list) return
    const k = `l${blocks.length}`
    const items = list.items.map((t, i) => <li key={i}>{inline(t, `${k}-${i}`)}</li>)
    blocks.push(list.ordered ? <ol key={k} className="list-decimal space-y-1 pl-6">{items}</ol> : <ul key={k} className="list-disc space-y-1 pl-6">{items}</ul>)
    list = null
  }
  for (const raw of lines) {
    const line = raw.trimEnd()
    const h = line.match(/^(#{1,3})\s+(.*)$/)
    const ul = line.match(/^\s*[-*]\s+(.*)$/)
    const ol = line.match(/^\s*\d+[.)]\s+(.*)$/)
    if (!line.trim()) { flushPara(); flushList(); continue }
    if (h) {
      flushPara(); flushList()
      const k = `h${blocks.length}`, lvl = h[1].length
      blocks.push(lvl === 1 ? <h2 key={k} className="pt-2 text-2xl font-bold text-ink">{inline(h[2], k)}</h2>
        : lvl === 2 ? <h3 key={k} className="pt-2 text-xl font-bold text-ink">{inline(h[2], k)}</h3> : <h4 key={k} className="pt-1 font-semibold text-ink">{inline(h[2], k)}</h4>)
      continue
    }
    if (ul || ol) {
      flushPara()
      const ordered = !!ol
      if (list && list.ordered !== ordered) flushList()
      list ??= { ordered, items: [] }
      list.items.push((ul ?? ol)![1])
      continue
    }
    flushList(); para.push(line)
  }
  flushPara(); flushList()
  return <div className={className}>{blocks}</div>
}

// ---------------- Block catalogue ----------------
export type Field =
  | { key: string; label: string; kind: 'text' | 'textarea' | 'markdown' | 'image' | 'icon' | 'link'; hint?: string }
  | { key: string; label: string; kind: 'select'; options: [string, string][]; hint?: string }
  | { key: string; label: string; kind: 'toggle'; hint?: string }
  | { key: string; label: string; kind: 'list'; item: Field[]; itemLabel: string; hint?: string }

export interface BlockDef { type: string; label: string; group: 'Content' | 'Live' | 'Form'; description: string; fields: Field[]; make: () => Omit<Block, 'id'> }

const BG: Field = { key: 'background', label: 'Background', kind: 'select', options: [['none', 'Page (soft grey-blue)'], ['white', 'White'], ['tint', 'Light sky'], ['brand', 'Brand colour'], ['dark', 'Dark navy']] }
const ANCHOR: Field = { key: 'anchor', label: 'Section id (for links like /#how)', kind: 'text', hint: 'Optional: small letters, no spaces.' }
/** Fields every block has. */
export const COMMON: Field[] = [BG, ANCHOR, { key: 'hidden', label: 'Hide this block', kind: 'toggle' }]

const t = (key: string, label: string, hint?: string): Field => ({ key, label, kind: 'text', hint })
const ta = (key: string, label: string, hint?: string): Field => ({ key, label, kind: 'textarea', hint })
const md = (key: string, label: string): Field => ({ key, label, kind: 'markdown', hint: 'Blank line = new paragraph. # Heading, - list, **bold**, *italic*, [link](/contact). {brand} = the brand name.' })
const img = (key: string, label: string): Field => ({ key, label, kind: 'image' })
const icon = (key = 'icon'): Field => ({ key, label: 'Icon', kind: 'icon' })
const link = (key: string, label: string): Field => ({ key, label, kind: 'link', hint: 'A page (/about), a section (#how), "#login", or https://…' })
const intro = [t('eyebrow', 'Small line above the title'), t('title', 'Title'), ta('text', 'Text under the title')]

export const BLOCKS: BlockDef[] = [
  { type: 'hero', label: 'Hero banner', group: 'Content', description: 'Big title on the light sky band with buttons and a picture collage (the background picture becomes the large photo).',
    fields: [...intro, img('image', 'Background picture'), t('primaryLabel', 'Main button'), link('primaryLink', 'Main button goes to'), t('secondaryLabel', 'Second button (empty = none)'),
      link('secondaryLink', 'Second button goes to'), t('note', 'Small note under the buttons'), { key: 'searchBox', label: 'Show an event search box', kind: 'toggle' }, { key: 'showCategories', label: 'Show the products on the right', kind: 'toggle' }, { key: 'heroLook', label: 'Products on the right as', kind: 'select', options: [['wings', 'Garuda wings (16 products as feathers)'], ['pictures', 'Picture collage']] }],
    make: () => ({ eyebrow: '', title: 'A new section', text: '', image: '/hotel.jpg', primaryLabel: 'Become an Agent', primaryLink: '/become-an-agent', secondaryLabel: '', secondaryLink: '', note: '', showCategories: false, background: 'brand' }) },
  { type: 'text', label: 'Text', group: 'Content', description: 'A title and formatted text (paragraphs, headings, lists, links). For About, legal pages, announcements.',
    fields: [t('title', 'Title'), md('body', 'Text'), t('notice', 'Highlighted note (optional, yellow box)'), t('buttonLabel', 'Button (optional)'), link('buttonLink', 'Button goes to'),
      { key: 'width', label: 'Width', kind: 'select', options: [['narrow', 'Narrow (easy reading)'], ['wide', 'Wide']] }, { key: 'align', label: 'Align', kind: 'select', options: [['left', 'Left'], ['center', 'Centre']] },
      { key: 'heading', label: 'Title size', kind: 'select', options: [['page', 'Page title'], ['section', 'Section title']] }],
    make: () => ({ title: 'New section', body: 'Write here.', width: 'narrow', align: 'left', heading: 'section', background: 'none' }) },
  { type: 'cards', label: 'Cards', group: 'Content', description: 'Two to four cards in a row: a number or icon, a title and text.',
    fields: [...intro, { key: 'columns', label: 'Cards per row', kind: 'select', options: [['2', '2'], ['3', '3'], ['4', '4']] },
      { key: 'items', label: 'Cards', kind: 'list', itemLabel: 'Card', item: [t('badge', 'Number / label (e.g. 01)'), icon(), t('title', 'Title'), ta('text', 'Text'), t('linkLabel', 'Link text'), link('link', 'Link goes to')] }],
    make: () => ({ eyebrow: '', title: '', text: '', columns: '3', items: [{ badge: '01', title: 'First', text: 'Text' }, { badge: '02', title: 'Second', text: 'Text' }, { badge: '03', title: 'Third', text: 'Text' }], background: 'none' }) },
  { type: 'steps', label: 'Steps', group: 'Content', description: 'Numbered steps with icons, and an optional flow of coloured boxes with arrows.',
    fields: [...intro, { key: 'items', label: 'Steps', kind: 'list', itemLabel: 'Step', item: [icon(), t('title', 'Title'), ta('text', 'Text')] },
      { key: 'flow', label: 'Flow boxes (optional)', kind: 'list', itemLabel: 'Box', item: [icon(), t('title', 'Title'), t('text', 'Text')] }],
    make: () => ({ eyebrow: '', title: 'How it works', text: '', items: [{ icon: 'UserPlus', title: 'Sign up', text: '' }], flow: [], background: 'white' }) },
  { type: 'plans', label: 'Levels / plans', group: 'Content', description: 'A rising row of levels (like the five plans).',
    fields: [...intro, { key: 'items', label: 'Levels', kind: 'list', itemLabel: 'Level', item: [t('title', 'Name'), ta('text', 'Text')] }],
    make: () => ({ title: 'Plans', text: '', items: [{ title: 'Basic', text: '' }, { title: 'Premium', text: '' }], background: 'none' }) },
  { type: 'checklist', label: 'Checklist + tiles', group: 'Content', description: 'A list of points with ticks on the left and icon tiles on the right.',
    fields: [...intro, { key: 'items', label: 'Points', kind: 'list', itemLabel: 'Point', item: [t('title', 'Title'), ta('text', 'Text')] },
      { key: 'tiles', label: 'Tiles', kind: 'list', itemLabel: 'Tile', item: [icon(), t('title', 'Text')] }],
    make: () => ({ title: 'Why choose us', items: [{ title: 'Point', text: '' }], tiles: [], background: 'white' }) },
  { type: 'banner', label: 'Call-to-action banner', group: 'Content', description: 'A dark box with a title, text, points and a button.',
    fields: [icon(), t('title', 'Title'), ta('text', 'Text'), { key: 'points', label: 'Points', kind: 'list', itemLabel: 'Point', item: [icon(), t('title', 'Title'), t('text', 'Text')] },
      t('buttonLabel', 'Button'), link('buttonLink', 'Button goes to'), t('note', 'Small note under the button')],
    make: () => ({ icon: 'Globe2', title: 'Join us', text: '', points: [], buttonLabel: 'Register', buttonLink: '/become-an-agent', note: '', background: 'none' }) },
  { type: 'image', label: 'Picture', group: 'Content', description: 'One picture with an optional caption.',
    fields: [img('image', 'Picture'), t('alt', 'Describe the picture (for blind readers and Google)'), t('caption', 'Caption'),
      { key: 'width', label: 'Width', kind: 'select', options: [['narrow', 'Narrow'], ['wide', 'Wide'], ['full', 'Full width']] }, link('link', 'Click goes to (optional)')],
    make: () => ({ image: '', alt: '', caption: '', width: 'wide', background: 'none' }) },
  { type: 'imageText', label: 'Picture + text', group: 'Content', description: 'A picture beside a title, text and button.',
    fields: [img('image', 'Picture'), { key: 'imageSide', label: 'Picture on the', kind: 'select', options: [['left', 'Left'], ['right', 'Right']] }, t('eyebrow', 'Small line above the title'),
      t('title', 'Title'), md('body', 'Text'), t('buttonLabel', 'Button (optional)'), link('buttonLink', 'Button goes to')],
    make: () => ({ image: '', imageSide: 'left', eyebrow: '', title: 'Title', body: 'Text', buttonLabel: '', buttonLink: '', background: 'none' }) },
  { type: 'faq', label: 'Questions & answers', group: 'Content', description: 'Questions that open to show the answer.',
    fields: [...intro, { key: 'items', label: 'Questions', kind: 'list', itemLabel: 'Question', item: [t('q', 'Question'), md('a', 'Answer')] }],
    make: () => ({ title: 'Questions', items: [{ q: 'A question?', a: 'The answer.' }], background: 'none' }) },
  { type: 'spacer', label: 'Space', group: 'Content', description: 'Empty space between blocks.',
    fields: [{ key: 'size', label: 'Size', kind: 'select', options: [['small', 'Small'], ['medium', 'Medium'], ['large', 'Large']] }], make: () => ({ size: 'medium', background: 'none' }) },
  { type: 'flightSearch', label: 'Product tiles', group: 'Live', description: 'Tiles that open the search of each product.',
    fields: [t('chipsTitle', 'Text before the product links')], make: () => ({ chipsTitle: 'Search across the network:' }) },
  { type: 'ad', label: 'Advert space', group: 'Live', description: 'Adverts for the public website (Advertising → Public placement).', fields: [], make: () => ({}) },
  { type: 'deals', label: 'Best deals', group: 'Live', description: 'Lowest fares from suppliers (Home page showcase).', fields: intro, make: () => ({ eyebrow: 'Lowest fares', title: "Today's best deals from our suppliers", text: '' }) },
  { type: 'events', label: 'Events on sale', group: 'Live', description: 'Every event on sale, soonest first, with type and city filters and Buy tickets.',
    fields: [...intro, { key: 'limit', label: 'Events shown', kind: 'select', options: [['4', '4'], ['8', '8'], ['12', '12'], ['16', '16']] }],
    make: () => ({ eyebrow: 'On sale now', title: 'Upcoming events', text: '', limit: '8' }) },
  { type: 'packages', label: 'Premium packages', group: 'Live', description: 'Packages from premium suppliers (Home page showcase).', fields: intro, make: () => ({ eyebrow: 'Premium suppliers', title: 'Upcoming events', text: '' }) },
  { type: 'networkMap', label: 'Network map', group: 'Live', description: 'World map of the network\'s products (Home page showcase).', fields: intro, make: () => ({ eyebrow: 'Our network', title: '', text: '' }) },
  { type: 'contact', label: 'Contact details + form', group: 'Form', description: 'Phone, email, WhatsApp and address (from Header & footer) and the contact form.',
    fields: [t('title', 'Title'), ta('text', 'Text'), { key: 'showForm', label: 'Show the contact form', kind: 'toggle' }, t('formButton', 'Form button')],
    make: () => ({ title: 'Contact us', text: '', showForm: true, formButton: 'Send message' }) },
  { type: 'agentSignup', label: 'Agent sign-up', group: 'Form', description: 'The registration form with a title, text and points beside it.',
    fields: [t('eyebrow', 'Small line above the title'), t('title', 'Title'), ta('text', 'Text'), { key: 'points', label: 'Points', kind: 'list', itemLabel: 'Point', item: [t('text', 'Point')] }, t('formTitle', 'Form title')],
    make: () => ({ eyebrow: 'Become an Agent', title: 'Join the network', text: '', points: [], formTitle: 'Partner sign up' }) },
]
export const BLOCK_MAP = Object.fromEntries(BLOCKS.map((b) => [b.type, b]))
/** Blocks offered in the editor's "Add a block" list (the network map is off with the world maps). */
export const BLOCKS_OFFERED = BLOCKS.filter((b) => b.type !== 'networkMap' || WORLD_MAPS_ON)
export const newId = () => Math.random().toString(36).slice(2, 10)

// ---------------- Original content (shown until something is published) ----------------
const b = (type: string, rest: Record<string, unknown>): Block => ({ id: `${type}-${Math.random().toString(36).slice(2, 7)}`, type, ...rest })

export const DEFAULT_SITE: SiteContent = {
  phone: '9876543210', email: '', whatsapp: '919876543210', whatsappMessage: 'Hi, I would like to know more about {brand}.', address: 'India',
  announcement: '', announcementLink: '', loginLabel: 'Sign in',
  headerLinks: [{ label: 'Events', link: '/search' }, { label: 'For organisers', link: '/#organisers' }, { label: 'About', link: '/about' }, { label: 'Contact', link: '/contact' }],
  ctaLabel: 'List your event', ctaLink: '/become-an-agent',
  footerAbout: '{brand} is where people find live events and buy tickets straight from the organiser. Organisers, venues and promoters list their events, sell them here and on their own websites, and issue the tickets themselves; {brand} is the technology partner.',
  footerColumns: [
    { title: 'Explore', links: [{ label: 'All events', link: '/search' }, { label: 'Buying tickets', link: '/#tickets' }, { label: 'For organisers', link: '/#organisers' }] },
    { title: 'Company', links: [{ label: 'About', link: '/about' }, { label: 'Contact', link: '/contact' }, { label: 'List your event', link: '/become-an-agent' }, { label: 'Advertise with us', link: '/ads/register' }] },
    { title: 'Legal', links: [{ label: 'Terms & Conditions', link: '/terms' }, { label: 'Privacy Policy', link: '/privacy' }, { label: 'Disclaimer', link: '/disclaimer' }] },
  ],
  social: [], copyright: '{brand}', poweredByLabel: 'TeSePr', poweredByLink: 'https://tesepr.com',
}

/** The platform is the technology provider (23 Nov 2026), stated on Terms and Disclaimer until the final texts are published. {brand} = the brand name. */
const PLATFORM_ROLE = '**{brand} is a technology platform.** It gives event organisers, venues, promoters and agencies the tools to list events, sell tickets on {brand} and on their own websites, and take payments into their own payment gateway. ' +
  'The tickets are sold and issued by the organiser that lists them; {brand} is not the seller. Questions about an event, changes, cancellations, refunds and entry are handled between the buyer and the seller of the ticket. ' +
  'A problem with a booking can only be sent to the seller as a request; a reply or a solution is not guaranteed. Complaints to {brand} are only for technical problems with the platform. {brand} does not resolve service issues, but keeps the chats, alerts and SLA scores that help both sides, and gives technical support for using the platform.'
/** Ticket resale (24 Nov 2026, "ticket resale any legal issue"): stated on the Terms until the final text is published. */
const RESALE_TERMS = '**Ticket resale.** {brand} only provides the technology for agencies and ticket holders to resell tickets they cannot use. ' +
  'Tickets may be resold only at or below the printed price, with the original ticket or invoice, and only when the organiser allows the ticket to be transferred (no name or ID checked at entry). ' +
  'Events whose organisers do not allow resale (for example cricket and IPL matches) cannot be listed. The seller confirms this when listing and is responsible if the organiser refuses the ticket; ' +
  "the buyer's payment is held until the buyer confirms the ticket worked or the show has passed, and the buyer's only remedy is a refund from that held payment. " +
  'Ticket files are deleted after the show. Organisers, venues and rights holders can [report a resale ticket](/report-ticket); we check every report and remove listings that break these rules.'
const legal = (title: string, role = false): PageContent => ({
  title, seo: { title: `${title} | {brand}`, description: '' },
  blocks: [b('text', { title, heading: 'page', width: 'narrow', align: 'left', background: 'none', notice: `This page is a placeholder. The final ${title.toLowerCase()} will be published here.`,
    body: (role ? PLATFORM_ROLE + '\n\n' : '') + (title.startsWith('Terms') ? RESALE_TERMS + '\n\n' : '') + 'For any questions, write to us through the [contact page](/contact).' })],
})

export const DEFAULT_PAGES: Record<string, () => PageContent> = {
  home: () => ({
    title: 'Home', seo: { title: '{brand} | Live events, tickets straight from the organiser', description: 'Find concerts, comedy, sport, festivals and conferences near you. Pick your seats, pay the organiser securely and get your QR e-ticket on your phone.' },
    blocks: [
      b('hero', { eyebrow: 'Concerts · Comedy · Sport · Festivals', title: 'Find live events and book your seats',
        text: 'Events from organisers across the country. Pick your seats, pay the organiser securely and get your e-ticket on your phone.',
        image: '', searchBox: true, primaryLabel: 'Browse all events', primaryLink: '/search', secondaryLabel: 'List your event', secondaryLink: '/become-an-agent', note: '',
        showCategories: true, heroLook: 'pictures', background: 'none' }),
      b('events', { eyebrow: 'On sale now', title: 'Upcoming events', text: 'Pick a type or a city. Every ticket is sold and issued by the organiser of the event.', limit: '8' }),
      b('ad', {}),
      b('checklist', { anchor: 'tickets', background: 'white', eyebrow: 'Buying tickets', title: 'Tickets straight from the organiser', items: [
        { title: 'Sold by the organiser', text: 'Every event page names who sells and issues the tickets. No middlemen, no resellers.' },
        { title: 'Pick your own seats', text: 'See the venue, the stage and every row. Choose your seats on the map, in 3D on most phones.' },
        { title: 'Pay securely', text: "Your payment goes straight to the organiser's own payment gateway: cards, UPI and net banking." },
        { title: 'Your e-ticket on your phone', text: 'A QR ticket for every guest, by email at once. Show it at the gate; children get their own.' },
        { title: 'One booking, the whole group', text: 'Book for friends and family together; the gate can let in the ones who came and keep the rest valid.' }],
        tiles: [{ icon: 'Armchair', title: 'Choose seats' }, { icon: 'ShieldCheck', title: 'Secure payment' }, { icon: 'QrCode', title: 'QR e-tickets' },
          { icon: 'Smartphone', title: 'On your phone' }, { icon: 'Users', title: 'Group bookings' }, { icon: 'Headphones', title: 'Help when needed' }] }),
      b('cards', { anchor: 'organisers', columns: '3', background: 'none', eyebrow: 'For organisers, venues and promoters', title: 'Sell your event where people look for one', items: [
        { badge: '01', title: 'Listed on {brand}', text: 'Your event shows in the search people use to find something to do this weekend. They buy without leaving.' },
        { badge: '02', title: 'Paid into your own gateway', text: 'Connect your Razorpay or Paytm. Every ticket is paid to you directly; nothing is held by us.' },
        { badge: '03', title: 'Your website and your gate', text: 'Your own event website with your brand, QR e-tickets in your name, and a check-in screen on any phone.' }] }),
      b('steps', { anchor: 'how', background: 'tint', eyebrow: 'How it works', title: 'From sign-up to a full house', text: 'Everything an organiser needs, on one screen. The sale and the ticket stay yours; {brand} is the technology partner.',
        items: [
          { icon: 'UserPlus', title: 'Create your account', text: 'A short sign-up as an organiser, venue or promoter.' },
          { icon: 'Store', title: 'List your event', text: 'Shows, sections, seats, tables or standing, with your prices and child prices.' },
          { icon: 'CreditCard', title: 'Connect your gateway', text: 'Razorpay or Paytm: customers pay you directly.' },
          { icon: 'Globe2', title: 'Get your website', text: 'Your own event website, or a small site just for one event.' },
          { icon: 'BadgePercent', title: 'Offers and limits', text: 'Early-bird and group prices, coupons and a limit per order.' },
          { icon: 'Ticket', title: 'Tickets in your name', text: 'QR e-tickets go to the buyer the moment they pay.' },
          { icon: 'ScanLine', title: 'Scan at the gate', text: 'Any phone or a USB scanner; adults, children and groups.' },
          { icon: 'TrendingUp', title: 'See every sale', text: 'Sales, guests and check-ins as they happen.' }],
        flow: [
          { icon: 'Store', title: 'The organiser lists', text: 'On {brand} and its own website' },
          { icon: 'ShoppingCart', title: 'A customer buys', text: "Paid into the organiser's gateway" },
          { icon: 'Ticket', title: 'The organiser issues', text: 'A QR e-ticket, checked in at the gate' }] }),
      b('faq', { anchor: 'questions', background: 'none', eyebrow: 'Questions', title: 'Good to know', items: [
        { q: 'Who sells the tickets?', a: 'The organiser of the event. Its name is on the event page and on your ticket. {brand} provides the technology that lists the event and takes the booking.' },
        { q: 'How do I get my tickets?', a: 'Right after you pay, your QR e-tickets open on screen and are sent to your email. Show them on your phone at the gate; printing is not needed.' },
        { q: 'Can I choose my seats?', a: 'Yes, for seated events. Open the event, press **Choose your seats** and pick them on the venue map. Standing and table events let you choose the area and the number of tickets.' },
        { q: 'Cancellations, changes and refunds?', a: "These follow the organiser's terms shown on the event page, and are handled by the organiser. Write to them using the contact details on the event page or your ticket email." },
        { q: 'I run events. How do I sell on {brand}?', a: 'Press **List your event**, sign up as an organiser, venue or promoter, add your event and connect your payment gateway. Your event can then be bought here and on your own website.' }] }),
      b('banner', { background: 'none', icon: 'Rocket', title: 'Selling an event? Put it in front of every ticket buyer',
        text: 'List it, connect your own payment gateway and sell on {brand} and your own website. The sale, the money and the ticket are yours.',
        points: [{ icon: 'Globe2', title: 'Your own website', text: 'A premium event website with your brand.' }, { icon: 'Wallet', title: 'Paid to you', text: 'Straight into your Razorpay or Paytm.' }],
        buttonLabel: 'List your event', buttonLink: '/become-an-agent', note: 'Organisers, venues and promoters' }),
    ],
  }),
  about: () => ({
    title: 'About us', seo: { title: 'About us | {brand}', description: '{brand} is where people find live events and buy tickets straight from the organiser.' },
    blocks: [b('text', { title: 'About us', heading: 'page', width: 'narrow', align: 'left', background: 'none',
      body: "{brand} is where people find live events and buy their tickets straight from the organiser: concerts, comedy, sport, festivals, theatre and conferences.\n\nOrganisers, venues and promoters list their events with their own seat maps, shows and prices. Customers pick their seats and pay into the organiser's own payment gateway, and the organiser issues the QR e-tickets in its own name and checks them in at the gate.\n\nEvery organiser also gets its own event website. {brand} is the technology partner: each sale is between the organiser and its customer." })],
  }),
  contact: () => ({
    title: 'Contact us', seo: { title: 'Contact us | {brand}', description: 'Reach the {brand} team by phone, email or WhatsApp.' },
    blocks: [b('contact', { title: 'Contact us', text: 'Our support desk is here for you. Reach us by phone, email or WhatsApp.', showForm: true, formButton: 'Send message' })],
  }),
  'become-an-agent': () => ({
    title: 'List your event', seo: { title: 'List your event | {brand}', description: 'Organisers, venues and promoters: list your events on {brand}, sell them here and on your own website, paid into your own payment gateway.' },
    blocks: [b('agentSignup', { eyebrow: 'List your event', title: 'Sell your tickets on {brand} and your own website', formTitle: 'Organiser sign up',
      text: 'Sign up, add your event and connect your payment gateway. Customers find it here, pick their seats and pay you directly; you issue the tickets.',
      points: [{ text: 'Your event in the {brand} search' }, { text: 'Payments straight into your Razorpay or Paytm' }, { text: 'Seat maps, shows, offers and child prices' }, { text: 'Your own event website' }, { text: 'QR e-tickets in your name and gate check-in' }] })],
  }),
  terms: () => legal('Terms & Conditions', true),
  privacy: () => legal('Privacy Policy'),
  disclaimer: () => legal('Disclaimer', true),
}

/** Normalises stored site content (missing fields take the defaults). */
export const siteOf = (c: unknown): SiteContent => {
  const site = { ...DEFAULT_SITE, ...(c && typeof c === 'object' ? (c as Partial<SiteContent>) : {}) }
  // No email typed on the website = the support email from the brand setting (Admin → Brand & logo).
  return site.email ? site : { ...site, email: brand().supportEmail }
}
