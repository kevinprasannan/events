import { Fragment, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import {
  Award, BadgePercent, Briefcase, Building2, Bus, Calendar, Camera, Car, Check, Clock, CreditCard, Cpu, Gift, Globe2, Handshake, Headphones, Heart, Hotel,
  Layers, Lock, Mail, MapPin, Network, Palmtree, Phone, Plane, Rocket, Search, ShieldCheck, Ship, ShoppingCart, Sparkles, Star, Store, Ticket, TrendingUp,
  UserPlus, Users, Wallet, Zap, type LucideIcon,
} from 'lucide-react'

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
  Building2, Calendar, Lock,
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
const md = (key: string, label: string): Field => ({ key, label, kind: 'markdown', hint: 'Blank line = new paragraph. # Heading, - list, **bold**, *italic*, [link](/contact).' })
const img = (key: string, label: string): Field => ({ key, label, kind: 'image' })
const icon = (key = 'icon'): Field => ({ key, label: 'Icon', kind: 'icon' })
const link = (key: string, label: string): Field => ({ key, label, kind: 'link', hint: 'A page (/about), a section (#how), "#login", or https://…' })
const intro = [t('eyebrow', 'Small line above the title'), t('title', 'Title'), ta('text', 'Text under the title')]

export const BLOCKS: BlockDef[] = [
  { type: 'hero', label: 'Hero banner', group: 'Content', description: 'Big title on the light sky band with buttons and a picture collage (the background picture becomes the large photo).',
    fields: [...intro, img('image', 'Background picture'), t('primaryLabel', 'Main button'), link('primaryLink', 'Main button goes to'), t('secondaryLabel', 'Second button (empty = none)'),
      link('secondaryLink', 'Second button goes to'), t('note', 'Small note under the buttons'), { key: 'showCategories', label: 'Show the products on the right', kind: 'toggle' }, { key: 'heroLook', label: 'Products on the right as', kind: 'select', options: [['wings', 'Garuda wings (16 products as feathers)'], ['pictures', 'Picture collage']] }],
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
  { type: 'flightSearch', label: 'Flight search box', group: 'Live', description: 'The flight search with links to the other product searches (shown when flight search is on).',
    fields: [t('chipsTitle', 'Text before the product links')], make: () => ({ chipsTitle: 'Search across the network:' }) },
  { type: 'fareStrip', label: 'Fare strip', group: 'Live', description: 'The thin strip of lowest fares (Home page showcase), best at the very top.', fields: [], make: () => ({}) },
  { type: 'ad', label: 'Advert space', group: 'Live', description: 'Adverts for the public website (Advertising → Public placement).', fields: [], make: () => ({}) },
  { type: 'deals', label: 'Best deals', group: 'Live', description: 'Lowest fares from suppliers (Home page showcase).', fields: intro, make: () => ({ eyebrow: 'Lowest fares', title: "Today's best deals from our suppliers", text: '' }) },
  { type: 'packages', label: 'Premium packages', group: 'Live', description: 'Packages from premium suppliers (Home page showcase).', fields: intro, make: () => ({ eyebrow: 'Premium suppliers', title: 'Holiday packages and experiences', text: '' }) },
  { type: 'networkMap', label: 'Network map', group: 'Live', description: 'World map of the network\'s products (Home page showcase).', fields: intro, make: () => ({ eyebrow: 'Our network', title: '', text: '' }) },
  { type: 'contact', label: 'Contact details + form', group: 'Form', description: 'Phone, email, WhatsApp and address (from Header & footer) and the contact form.',
    fields: [t('title', 'Title'), ta('text', 'Text'), { key: 'showForm', label: 'Show the contact form', kind: 'toggle' }, t('formButton', 'Form button')],
    make: () => ({ title: 'Contact us', text: '', showForm: true, formButton: 'Send message' }) },
  { type: 'agentSignup', label: 'Agent sign-up', group: 'Form', description: 'The registration form with a title, text and points beside it.',
    fields: [t('eyebrow', 'Small line above the title'), t('title', 'Title'), ta('text', 'Text'), { key: 'points', label: 'Points', kind: 'list', itemLabel: 'Point', item: [t('text', 'Point')] }, t('formTitle', 'Form title')],
    make: () => ({ eyebrow: 'Become an Agent', title: 'Join the network', text: '', points: [], formTitle: 'Partner sign up' }) },
]
export const BLOCK_MAP = Object.fromEntries(BLOCKS.map((b) => [b.type, b]))
export const newId = () => Math.random().toString(36).slice(2, 10)

// ---------------- Original content (shown until something is published) ----------------
const b = (type: string, rest: Record<string, unknown>): Block => ({ id: `${type}-${Math.random().toString(36).slice(2, 7)}`, type, ...rest })

export const DEFAULT_SITE: SiteContent = {
  phone: '9047177477', email: 'operations@marketplace4travel.com', whatsapp: '919047177477', whatsappMessage: 'Hi, I would like to know more about Marketplace4Travel.', address: 'India',
  announcement: '', announcementLink: '', loginLabel: 'Sign in',
  headerLinks: [{ label: 'Search', link: '/search' }, { label: 'Trip planner', link: '/planner' }, { label: 'How it works', link: '/#how' }, { label: 'Plans', link: '/#plans' }, { label: 'About', link: '/about' }, { label: 'Contact', link: '/contact' }],
  ctaLabel: 'Join free', ctaLink: '/become-an-agent',
  footerAbout: 'TripGaruda is the B2B travel exchange where agencies find hidden suppliers, sell their own stock and book every travel product with partners they trust.',
  footerColumns: [
    { title: 'Explore', links: [{ label: 'Search', link: '/search' }, { label: 'Trip planner', link: '/planner' }, { label: 'How it works', link: '/#how' }, { label: 'Plans', link: '/#plans' }] },
    { title: 'Company', links: [{ label: 'About', link: '/about' }, { label: 'Contact', link: '/contact' }, { label: 'Join free', link: '/become-an-agent' }, { label: 'Advertise with us', link: '/ads/register' }] },
    { title: 'Legal', links: [{ label: 'Terms & Conditions', link: '/terms' }, { label: 'Privacy Policy', link: '/privacy' }, { label: 'Disclaimer', link: '/disclaimer' }] },
  ],
  social: [], copyright: 'TripGaruda', poweredByLabel: 'TeSePr', poweredByLink: 'https://tesepr.com',
}

/** MP4 is the technology provider (23 Nov 2026), stated on Terms and Disclaimer until the final texts are published. */
const PLATFORM_ROLE = '**Marketplace4Travel is a technology platform.** It connects travel agencies and gives them the tools to list, find, book and pay. ' +
  'The products are sold by the supplier agencies. Complaints, PNR / ticket problems, schedule changes, refunds and delays are handled between the buyer agency and the supplier; ' +
  'A problem with a booking can only be sent to the supplier as a request; a reply or a solution is not guaranteed. Complaints to Marketplace4Travel are only for technical problems with the platform. Marketplace4Travel does not resolve service issues, but keeps the chats, alerts and SLA scores that help both sides. Marketplace4Travel gives technical support for using the platform.'
/** Ticket resale (24 Nov 2026, "ticket resale any legal issue"): stated on the Terms until the final text is published. */
const RESALE_TERMS = '**Movie & event ticket resale.** Marketplace4Travel only provides the technology for agencies and travellers to resell tickets they cannot use. ' +
  'Tickets may be resold only at or below the printed price, with the original ticket or invoice, and only when the organiser allows the ticket to be transferred (no name or ID checked at entry). ' +
  'Events whose organisers do not allow resale (for example cricket and IPL matches) cannot be listed. The seller confirms this when listing and is responsible if the organiser refuses the ticket; ' +
  "the buyer's payment is held until the buyer confirms the ticket worked or the show has passed, and the buyer's only remedy is a refund from that held payment. " +
  'Ticket files are deleted after the show. Organisers, venues and rights holders can [report a resale ticket](/report-ticket); we check every report and remove listings that break these rules.'
const legal = (title: string, role = false): PageContent => ({
  title, seo: { title: `${title} | Marketplace4Travel`, description: '' },
  blocks: [b('text', { title, heading: 'page', width: 'narrow', align: 'left', background: 'none', notice: `This page is a placeholder. The final ${title.toLowerCase()} will be published here.`,
    body: (role ? PLATFORM_ROLE + '\n\n' : '') + (title.startsWith('Terms') ? RESALE_TERMS + '\n\n' : '') + 'For any questions, contact us at [operations@marketplace4travel.com](mailto:operations@marketplace4travel.com).' })],
})

export const DEFAULT_PAGES: Record<string, () => PageContent> = {
  home: () => ({
    title: 'Home', seo: { title: 'TripGaruda | The B2B travel exchange', description: 'The B2B travel exchange: agencies find hidden suppliers, sell their own stock and book flights, hotels, holidays and every travel product with partners they trust.' },
    blocks: [
      b('hero', { eyebrow: 'The B2B travel exchange', title: 'Where travel agencies trade every trip',
        text: 'Find suppliers the market never shows you, sell your own seats and rooms, and book flights, hotels, holidays and 13 more products with agencies you trust.',
        image: '', primaryLabel: 'Start selling free', primaryLink: '/become-an-agent', secondaryLabel: 'Sign in', secondaryLink: '#login', note: 'Agencies across India, UAE and USA', showCategories: true, background: 'none' }),
      b('flightSearch', { chipsTitle: 'Pick a product' }),
      b('fareStrip', {}),
      b('ad', {}),
      b('deals', { eyebrow: 'Fresh fares', title: 'Lowest fares on the exchange today', text: 'The cheapest offer on every route, straight from supplier agencies. Sign in to book at your own price.' }),
      b('cards', { columns: '3', background: 'white', eyebrow: 'Why agencies join', title: 'One exchange, three ways to grow', items: [
        { badge: '01', title: 'Discover', text: 'Reach suppliers who never advertise: consolidators, local DMCs and group-block owners across the network, all in one search.' },
        { badge: '02', title: 'Sell', text: 'Publish your own fares, rooms and packages: keep them private, offer them to chosen partners, or open them to the whole exchange.' },
        { badge: '03', title: 'Scale', text: 'From one seat to a full group block, with your own branded website and distribution API when you are ready.' }] }),
      b('packages', { eyebrow: 'Curated by top suppliers', title: 'Holidays, tours and cruises', text: 'Ready packages from our premium supplier agencies. Sign in to see the full day-by-day plan and book.' }),
      b('steps', { anchor: 'how', background: 'none', eyebrow: 'How it works', title: 'From sign-up to a confirmed booking', text: 'List, find, agree and settle on one screen. Trusted partners book on credit; everyone else sends a request.',
        items: [
          { icon: 'UserPlus', title: 'Create your account', text: 'A short sign-up and you can search the whole exchange.' },
          { icon: 'Search', title: 'Search everything', text: 'Flights, stays, holidays, visas, transfers and more in one place.' },
          { icon: 'BadgePercent', title: 'Compare suppliers', text: 'Prices, answer times and ratings side by side.' },
          { icon: 'ShoppingCart', title: 'Book or request', text: 'Instant on credit with partners, or a request the supplier answers.' },
          { icon: 'Store', title: 'List your own stock', text: 'Seats, rooms and packages with four price levels.' },
          { icon: 'Layers', title: 'Choose who sees it', text: 'Private, chosen partners, the whole exchange or your API.' },
          { icon: 'Wallet', title: 'Get paid and track', text: 'Payments, credit and statements kept for you.' },
          { icon: 'Headphones', title: 'Help when you need it', text: 'Technical support by chat, email or WhatsApp.' }],
        flow: [
          { icon: 'Store', title: 'A supplier lists', text: 'Private, partners, open exchange or API' },
          { icon: 'Handshake', title: 'Partners connect', text: 'A handshake gives credit and instant booking' },
          { icon: 'CreditCard', title: 'The trip is confirmed', text: 'Instant, or confirmed by the supplier' }] }),
      b('checklist', { anchor: 'why', background: 'none', eyebrow: 'Why TripGaruda', title: 'Built for the way agencies really work', items: [
        { title: 'Hidden supply, in the open', text: 'Inventory from agencies you would never find on public portals.' },
        { title: 'Your stock, your rules', text: 'Four price levels and full control over who can see and book.' },
        { title: 'Credit between partners', text: 'Trusted buyers book instantly and pay on their account terms.' },
        { title: 'Your own brand', text: 'A website, mini-sites and an API for your sub-agents and customers.' },
        { title: 'Answer times you can see', text: 'Every supplier carries an SLA score and ratings from real buyers.' }],
        tiles: [{ icon: 'Zap', title: 'Fast booking' }, { icon: 'BadgePercent', title: 'Net rates' }, { icon: 'ShieldCheck', title: 'Trusted partners' },
          { icon: 'Cpu', title: 'Smart tools' }, { icon: 'CreditCard', title: 'Online payments' }, { icon: 'Headphones', title: 'Real support' }] }),
      b('plans', { anchor: 'plans', background: 'white', eyebrow: 'Plans', title: 'Start free, climb when you are ready', text: 'Every level includes everything below it.', items: [
        { title: 'Basic', text: 'Search and book everything on the exchange' }, { title: 'Basic Plus', text: 'Add your own stock for in-house use' },
        { title: 'Premium', text: 'Offer your stock to chosen partners' }, { title: 'Premium Plus', text: 'Open your stock to the whole exchange' },
        { title: 'Premium Plus API', text: 'Distribute through your own API' }] }),
      b('networkMap', { eyebrow: 'Live network', title: '', text: 'Where the stock on the open exchange is right now. Click a country for its cities.' }),
      b('banner', { background: 'none', icon: 'Rocket', title: 'Spread your wings',
        text: 'Join the exchange in minutes. Sell what would go unused, find what your customers ask for, and keep every file between the two agencies who agreed it.',
        points: [{ icon: 'Network', title: 'More partners', text: 'Connect with agencies in India, UAE and USA.' }, { icon: 'Globe2', title: 'More products', text: '16 travel products on one login.' }],
        buttonLabel: 'Create my free account', buttonLink: '/become-an-agent', note: 'Free to start. Upgrade any time.' }),
    ],
  }),
  about: () => ({
    title: 'About us', seo: { title: 'About us | Marketplace4Travel', description: "India's first professional travel network for the global travel industry: travel agents buy and sell travel products with other travel agents." },
    blocks: [b('text', { title: 'About us', heading: 'page', width: 'narrow', align: 'left', background: 'none',
      body: "Marketplace4travel.com is India's first professional travel network for the global travel industry: an online platform where travel agents buy and sell travel products with other travel agents.\n\nThat covers not only flight inventory but every travel product: hotels, holidays, bus, car, visa, activities, sightseeing, helicopter and cruise.\n\nParticipating agents present clear, compelling and informative inventory. The platform acts as a bridge between sellers and suppliers, many of whom are hidden and unknown in the market. Sellers create inventory, buyers send requests, and a handshake builds access and trust. Bookings and payments are all managed through the system." })],
  }),
  contact: () => ({
    title: 'Contact us', seo: { title: 'Contact us | Marketplace4Travel', description: 'Reach the network4Travel desk by phone, email or WhatsApp.' },
    blocks: [b('contact', { title: 'Contact us', text: 'Our customer service desk is here for you. Reach a travel consultant by phone, email or WhatsApp.', showForm: true, formButton: 'Send message' })],
  }),
  'become-an-agent': () => ({
    title: 'Become an Agent', seo: { title: 'Become an Agent | Marketplace4Travel', description: 'Register as a travel agent: buy from verified suppliers, sell your inventory, get your own website and API.' },
    blocks: [b('agentSignup', { eyebrow: 'Become an Agent', title: 'Join the worldwide network of travel agents', formTitle: 'Partner sign up',
      text: 'Register as an agent and access all content in the network right away. Upgrade to add your own inventory, share it with selected agents or the whole network, or get your own distribution API.',
      points: [{ text: 'Buy from verified suppliers across India and abroad' }, { text: 'Sell unused inventory to other agents' }, { text: 'Your own branded website and distribution API' }, { text: 'Track bookings and payments in one place' }] })],
  }),
  terms: () => legal('Terms & Conditions', true),
  privacy: () => legal('Privacy Policy'),
  disclaimer: () => legal('Disclaimer', true),
}

/** Normalises stored site content (missing fields take the defaults). */
export const siteOf = (c: unknown): SiteContent => ({ ...DEFAULT_SITE, ...(c && typeof c === 'object' ? (c as Partial<SiteContent>) : {}) })
