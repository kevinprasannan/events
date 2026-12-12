// Celebrations (owner, 27 Nov 2026: "any sales high some celebration .. new regional supplier / buyer came one celebration or indication .. if both
// means one celebration .. new supplier ruling kingdom idea animation"). Everything new since the person last looked is shown as ONE celebration:
// the main scene by importance (new supplier = the kingdom: a castle rises on the map, the flag goes up, the crown lands; new buyer = the gate opens
// for a traveller; sales = trophy with fireworks), and every reason listed under it. The 🎉 button in the header replays the last days.
// Original drawings; no motion for people who ask for less; automated browsers don't get the pop-up unless localStorage m4t.cele.force = 1.
import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { Castle, DoorOpen, PartyPopper, Trophy, X } from 'lucide-react'
import { api } from '../lib/api'
import { useAuth } from '../auth/AuthContext'
import { cx } from './ui'
import { useAppearance } from './MenuLayout'

export interface Celebration { id: string; kind: 'record' | 'peak' | 'big' | 'milestone' | 'newSupplier' | 'newBuyer'; title: string; text: string; at: string; region?: { level: string; name: string; city?: string | null; state?: string | null; country: string } | null; agency?: string | null; link?: string | null }
interface Resp { events: Celebration[]; enabled: boolean }

const OFF = 'm4t.cele.off'
const read = (k: string) => { try { return localStorage.getItem(k) } catch { return null } }
const write = (k: string, v: string | null) => { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v) } catch { /* private window */ } }
const stillMotion = () => typeof window !== 'undefined' && (document.documentElement.dataset.motion === 'off' || !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)

/** The kingdom: hills, a pin on the new region, a castle rising, the flag going up, a crown landing on top. */
export function KingdomScene({ name, place, play = 0, level = 'city' }: { name: string; place: string; play?: number; level?: string }) {
  return (
    <svg key={play} viewBox="0 0 320 200" className="m4t-kd w-full" role="img" aria-label={`New ${level} open: a castle rises at ${place}; ${name}'s flag goes up with a crown`}>
      <defs>
        <linearGradient id="kd-sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#e7f3fb" /><stop offset="1" stopColor="#fff8e8" /></linearGradient>
      </defs>
      <rect width="320" height="200" fill="url(#kd-sky)" />
      <Ribbon text={`NEW ${level.toUpperCase()} OPEN`} />
      <circle cx="262" cy="42" r="18" fill="#ffd57a" className="m4t-kd-sun" />
      {/* map grid + hills */}
      <g stroke="#124e78" strokeOpacity=".08">{[40, 80, 120, 160, 200, 240, 280].map((x) => <line key={x} x1={x} y1="0" x2={x} y2="200" />)}{[40, 80, 120].map((y) => <line key={y} x1="0" y1={y} x2="320" y2={y} />)}</g>
      <path d="M0 170 Q60 130 120 158 T240 150 T320 160 V200 H0Z" fill="#b6d3e8" />
      <path d="M0 182 Q80 160 160 176 T320 172 V200 H0Z" fill="#8bb6d6" />
      {/* castle */}
      <g className="m4t-kd-castle">
        <rect x="128" y="112" width="64" height="52" fill="#124e78" />
        <rect x="114" y="98" width="20" height="66" fill="#0f456c" />
        <rect x="186" y="98" width="20" height="66" fill="#0f456c" />
        {[114, 122, 130].map((x) => <rect key={x} x={x} y="92" width="5" height="7" fill="#0f456c" />)}
        {[186, 194, 202].map((x) => <rect key={x} x={x} y="92" width="5" height="7" fill="#0f456c" />)}
        {[128, 138, 148, 158, 168, 178, 188].map((x) => <rect key={x} x={x} y="106" width="5" height="7" fill="#124e78" />)}
        <path d="M150 164 V144 a10 10 0 0 1 20 0 V164Z" fill="#082a44" />
        <rect x="139" y="124" width="7" height="10" rx="3" fill="#ffd57a" /><rect x="174" y="124" width="7" height="10" rx="3" fill="#ffd57a" />
      </g>
      {/* flag pole + flag + crown */}
      <line x1="160" y1="106" x2="160" y2="50" stroke="#082a44" strokeWidth="2.5" className="m4t-kd-pole" />
      <g className="m4t-kd-flag"><path d="M161 52 L196 58 L161 66Z" fill="#f29f05" /></g>
      <g className="m4t-kd-crown">
        <path d="M146 44 L150 30 L156 38 L160 26 L164 38 L170 30 L174 44Z" fill="#f5b301" stroke="#b77d00" strokeWidth="1" />
        <circle cx="160" cy="26" r="2" fill="#f29f05" /><circle cx="150" cy="30" r="1.6" fill="#f29f05" /><circle cx="170" cy="30" r="1.6" fill="#f29f05" />
      </g>
      {/* pin with the region */}
      <g className="m4t-kd-pin">
        <path d="M60 104 a14 14 0 1 1 28 0 c0 10 -14 22 -14 22 s-14 -12 -14 -22Z" fill="#f29f05" />
        <circle cx="74" cy="104" r="5" fill="#fff" />
      </g>
      <g className="m4t-kd-spark" fill="#f5b301">{[[110, 60], [214, 70], [96, 84], [228, 96], [140, 20], [186, 18]].map(([x, y], i) => <path key={i} d={`M${x} ${y - 5} L${x + 1.5} ${y - 1.5} L${x + 5} ${y} L${x + 1.5} ${y + 1.5} L${x} ${y + 5} L${x - 1.5} ${y + 1.5} L${x - 5} ${y} L${x - 1.5} ${y - 1.5}Z`} style={{ animationDelay: `${1.6 + i * 0.18}s` }} />)}</g>
      <text x="74" y="142" textAnchor="middle" className="m4t-kd-place" fontSize="10" fontWeight="700" fill="#082a44">{place.length > 18 ? place.slice(0, 17) + '…' : place}</text>
    </svg>
  )
}

/** A ribbon across the top-left of a scene ("NEW CITY OPEN", "NEW TRAVEL ARRIVAL"). */
function Ribbon({ text }: { text: string }) {
  const w = Math.max(96, text.length * 6.6 + 22)
  return (
    <g className="m4t-cele-ribbon">
      <path d={`M8 10 H${8 + w} l-8 9 l8 9 H8Z`} fill="#f29f05" />
      <text x="16" y="23.5" fontSize="10" fontWeight="800" letterSpacing=".6" fill="#fff">{text}</text>
    </g>
  )
}

/** The gate: two doors open and a traveller with a suitcase walks in. */
export function GateScene({ place, play = 0, label = 'NEW TRAVEL ARRIVAL' }: { place: string; play?: number; label?: string }) {
  return (
    <svg key={play} viewBox="0 0 320 200" className="m4t-gt w-full" role="img" aria-label={`New travel arrival: the gate opens for a new traveller from ${place}`}>
      <rect width="320" height="200" fill="#eef6ff" />
      <Ribbon text={label} />
      <path d="M0 176 H320 V200 H0Z" fill="#cfe3f7" />
      <path d="M100 176 V80 a60 60 0 0 1 120 0 V176Z" fill="#124e78" />
      <path d="M112 176 V84 a48 48 0 0 1 96 0 V176Z" fill="#fff8e8" />
      <g className="m4t-gt-left"><path d="M112 176 V84 a48 48 0 0 1 48 -48 V176Z" fill="#f29f05" /><circle cx="150" cy="120" r="3" fill="#fff" /></g>
      <g className="m4t-gt-right"><path d="M208 176 V84 a48 48 0 0 0 -48 -48 V176Z" fill="#f29f05" /><circle cx="170" cy="120" r="3" fill="#fff" /></g>
      <g className="m4t-gt-walker">
        <circle cx="160" cy="122" r="8" fill="#082a44" />
        <path d="M152 134 h16 l3 26 h-22Z" fill="#082a44" />
        <rect x="172" y="146" width="12" height="15" rx="2" fill="#0ea5e9" /><line x1="178" y1="146" x2="178" y2="140" stroke="#0ea5e9" strokeWidth="2" />
      </g>
      <text x="160" y="194" textAnchor="middle" fontSize="10" fontWeight="700" fill="#082a44">{place.length > 30 ? place.slice(0, 29) + '…' : place}</text>
    </svg>
  )
}

/** Sales: a trophy with fireworks and confetti. */
export function FireworksScene({ play = 0 }: { play?: number }) {
  const bursts = [[70, 60, '#f29f05'], [250, 50, '#124e78'], [160, 34, '#f5b301'], [100, 110, '#0ea5e9'], [226, 112, '#10b981']] as const
  return (
    <svg key={play} viewBox="0 0 320 200" className="m4t-fw w-full" role="img" aria-label="A trophy with fireworks">
      <rect width="320" height="200" fill="#071d2e" />
      {bursts.map(([x, y, c], i) => (
        <g key={i} className="m4t-fw-burst" style={{ transformOrigin: `${x}px ${y}px`, animationDelay: `${0.3 + i * 0.35}s` }}>
          {Array.from({ length: 12 }, (_, k) => { const a = (k / 12) * Math.PI * 2; return <line key={k} x1={x + Math.cos(a) * 6} y1={y + Math.sin(a) * 6} x2={x + Math.cos(a) * 24} y2={y + Math.sin(a) * 24} stroke={c} strokeWidth="2.5" strokeLinecap="round" /> })}
        </g>
      ))}
      <g className="m4t-fw-trophy">
        <path d="M136 112 h48 v14 a24 24 0 0 1 -48 0Z" fill="#f5b301" />
        <path d="M136 116 h-10 a10 10 0 0 0 12 16 M184 116 h10 a10 10 0 0 1 -12 16" fill="none" stroke="#f5b301" strokeWidth="4" />
        <rect x="154" y="148" width="12" height="14" fill="#d99a00" /><rect x="142" y="162" width="36" height="8" rx="2" fill="#f5b301" />
      </g>
      {Array.from({ length: 18 }, (_, i) => <rect key={i} className="m4t-fw-conf" x={18 + i * 16} y="-10" width="5" height="9" rx="1" fill={['#f29f05', '#f5b301', '#0ea5e9', '#10b981', '#91c8ef'][i % 5]} style={{ animationDelay: `${(i % 6) * 0.25}s` }} />)}
    </svg>
  )
}

const ICON = { newSupplier: Castle, newBuyer: DoorOpen, record: Trophy, peak: Trophy, big: Trophy, milestone: Trophy } as const

/** One celebration for a list of events. */
export function CelebrationOverlay({ events, onClose }: { events: Celebration[]; onClose: (dontAuto?: boolean) => void }) {
  const [play, setPlay] = useState(0)
  const [dontAuto, setDontAuto] = useState(read(OFF) === '1')
  const still = stillMotion()
  const main = events.find((e) => e.kind === 'newSupplier') ?? events.find((e) => e.kind === 'newBuyer') ?? events[0]
  useEffect(() => {
    const t = window.setTimeout(() => onClose(dontAuto), still ? 12000 : 10000)
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(dontAuto) }
    window.addEventListener('keydown', esc)
    return () => { window.clearTimeout(t); window.removeEventListener('keydown', esc) }
  }, [play, still, onClose, dontAuto])
  if (!main) return null
  const place = main.region ? [main.region.city, main.region.level !== 'city' ? main.region.name : null].filter((x, i, a) => x && a.indexOf(x) === i).join(', ') || main.region.country : ''
  const title = events.length > 1 && new Set(events.map((e) => e.kind)).size > 1 ? 'Time to celebrate!' : main.title
  return (
    <div className="fixed inset-0 z-[120] flex items-center justify-center overflow-y-auto bg-[#071d2e]/55 p-4 backdrop-blur-[2px]" role="dialog" aria-modal="true" aria-label={title}
      onClick={() => onClose(dontAuto)} data-celebration={main.kind} data-still={still ? '1' : '0'}>
      <div className="m4t-cele-card relative my-auto max-h-[94dvh] w-full max-w-md overflow-y-auto rounded-2xl bg-white shadow-float" onClick={(e) => e.stopPropagation()}>
        <button type="button" onClick={() => onClose(dontAuto)} className="absolute top-2 right-2 z-10 rounded-full bg-white/80 p-1 text-muted hover:text-ink" aria-label="Close" data-celebration-close><X className="size-5" /></button>
        <div className="mx-auto max-h-[40dvh] overflow-hidden [&_svg]:mx-auto [&_svg]:max-h-[40dvh] [&_svg]:w-auto [&_svg]:max-w-full">{main.kind === 'newSupplier' ? <KingdomScene name={main.agency ?? 'A new supplier'} place={place} play={play} level={main.region?.level} />
          : main.kind === 'newBuyer' ? <GateScene place={place} play={play} label={main.id.startsWith('mybuyer:') ? `NEW ${(main.region?.level ?? 'city').toUpperCase()} OPEN` : 'NEW TRAVEL ARRIVAL'} /> : <FireworksScene play={play} />}</div>
        <div className="p-4 text-center">
          <p className="text-xl font-bold text-brand" data-celebration-title>{title}</p>
          {main.kind === 'newSupplier' && main.agency && <p className="mt-0.5 text-sm font-semibold">{main.agency} rules {place || 'a new region'}!</p>}
          {main.kind === 'newBuyer' && main.agency && <p className="mt-0.5 text-sm font-semibold">{main.agency} arrives from {place || 'a new region'}</p>}
          <ul className="mt-3 space-y-1.5 text-left text-sm" data-celebration-list>
            {events.slice(0, 4).map((e) => { const I = ICON[e.kind] ?? Trophy; return (
              <li key={e.id} className="flex gap-2"><I className={cx('mt-0.5 size-4 shrink-0', e.kind === 'newSupplier' ? 'text-brand' : e.kind === 'newBuyer' ? 'text-sky-600' : 'text-amber-500')} />
                <span><b>{e.title}</b> {e.text}{e.link && <> <Link to={e.link} onClick={() => onClose(dontAuto)} className="font-semibold text-brand underline">Open</Link></>}</span></li>
            ) })}
            {events.length > 4 && <li className="text-xs text-muted">… and {events.length - 4} more (the 🎉 button at the top shows them again).</li>}
          </ul>
          <div className="mt-3 flex items-center justify-between gap-2 text-xs">
            <label className="flex items-center gap-1.5 text-muted"><input type="checkbox" checked={dontAuto} onChange={(e) => setDontAuto(e.target.checked)} data-celebration-off /> Don't pop up on this device</label>
            {!still && <button type="button" className="font-semibold text-brand underline" onClick={() => setPlay((p) => p + 1)}>Play again</button>}
          </div>
        </div>
      </div>
    </div>
  )
}

/** Fetches what to celebrate, pops up what's new once, and gives the header a 🎉 button to replay. */
export function CelebrationButton() {
  const { user } = useAuth()
  const q = useQuery({ queryKey: ['celebrations'], queryFn: () => api.get<Resp>('/celebrations'), enabled: !!user, staleTime: 240_000, refetchInterval: 300_000 })
  const key = `m4t.cele.seen.${user?.id ?? 0}.${user?.staff?.id ?? 0}`
  const events = useMemo(() => q.data?.events ?? [], [q.data])
  const [show, setShow] = useState<Celebration[] | null>(null)
  // Settings → Appearance: sales / new customer & region pop-ups on or off (the 🎉 button still replays everything).
  const { value: look } = useAppearance()
  const salesOn = look.celeSales !== 'off', regionOn = look.celeRegion !== 'off'
  useEffect(() => {
    if (!events.length) return
    const seen = new Set<string>(JSON.parse(read(key) ?? '[]') as string[])
    const fresh = events.filter((e) => !seen.has(e.id) && (e.kind === 'newSupplier' || e.kind === 'newBuyer' ? regionOn : salesOn))
    const auto = read(OFF) !== '1' && (!navigator.webdriver || read('m4t.cele.force') === '1')
    if (fresh.length && auto) setShow(fresh)
  }, [events, key, salesOn, regionOn])
  const close = (dontAuto?: boolean) => {
    const seen = new Set<string>(JSON.parse(read(key) ?? '[]') as string[])
    for (const e of show ?? []) seen.add(e.id)
    write(key, JSON.stringify([...seen].slice(-300)))
    write(OFF, dontAuto ? '1' : null)
    setShow(null)
  }
  if (!events.length) return null
  return (
    <>
      <button type="button" onClick={() => setShow(events)} className="hx-tip relative rounded-full p-2 text-amber-500 hover:bg-paper max-sm:hidden" data-tip="Celebrations" aria-label={`Celebrations (${events.length})`} data-celebrations-button>
        <PartyPopper className="m4t-cele-pop size-5" />
        <span className="absolute -top-0.5 -right-0.5 min-w-4 rounded-full bg-amber-500 px-1 text-[10px] font-bold text-white">{events.length}</span>
      </button>
      {/* On the page body: the header's backdrop blur would otherwise trap a fixed overlay inside the header. */}
      {show && show.length > 0 && createPortal(<CelebrationOverlay events={show} onClose={close} />, document.body)}
    </>
  )
}
