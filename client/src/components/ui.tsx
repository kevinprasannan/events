import { createContext, useContext, useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router-dom'
import { Inbox, Loader2, X } from 'lucide-react'
import { statusLabel, statusTone } from '../lib/format'

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ')
export { cx }

type Variant = 'primary' | 'accent' | 'outline' | 'ghost' | 'danger' | 'success'
const variants: Record<Variant, string> = {
  primary: 'bg-brand text-on-brand hover:bg-brand-dark shadow-[0_6px_16px_-10px_rgb(18_78_120/.9)]',
  // Gold with navy text (TripGaruda, 10 Dec 2026): navy on gold is 8:1, white on gold would be 2:1.
  accent: 'tg-accent bg-accent text-deep hover:bg-[#e39300] shadow-[0_8px_18px_-10px_rgb(242_159_5/.95)]',
  outline: 'border border-line bg-white text-ink hover:border-brand/50 hover:bg-brand-light/40 hover:text-brand',
  ghost: 'text-muted hover:bg-paper hover:text-ink',
  danger: 'bg-red-600 text-white hover:bg-red-700',
  success: 'bg-emerald-600 text-white hover:bg-emerald-700',
}

export function Button({
  variant = 'primary', size = 'md', loading, className, children, disabled, ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: 'sm' | 'md' | 'lg'; loading?: boolean }) {
  return (
    <button
      {...rest}
      data-loading={loading || undefined}
      disabled={disabled || loading}
      className={cx(
        'hx-btn inline-flex items-center justify-center gap-2 rounded-xl font-semibold transition-colors disabled:cursor-not-allowed',
        variant === 'ghost' && 'hx-ghost',
        size === 'sm' && 'px-3 py-1.5 text-xs',
        size === 'md' && 'px-4 py-2.5 text-sm',
        size === 'lg' && 'px-6 py-3 text-base',
        variants[variant],
        className,
      )}
    >
      {loading && <Loader2 className="size-4 animate-spin" />}
      {children}
    </button>
  )
}

export function ButtonLink({ to, variant = 'primary', size = 'md', className, children }: { to: string; variant?: Variant; size?: 'sm' | 'md' | 'lg'; className?: string; children: ReactNode }) {
  return (
    <Link
      to={to}
      className={cx(
        'hx-btn inline-flex items-center justify-center gap-2 rounded-xl font-semibold transition-colors',
        variant === 'ghost' && 'hx-ghost',
        size === 'sm' && 'px-3 py-1.5 text-xs',
        size === 'md' && 'px-4 py-2.5 text-sm',
        size === 'lg' && 'px-6 py-3 text-base',
        variants[variant],
        className,
      )}
    >
      {children}
    </Link>
  )
}

export function Field({ label, hint, error, children, className, required }: { label?: string; hint?: ReactNode; error?: string; children: ReactNode; className?: string; required?: boolean }) {
  return (
    <div className={className}>
      {label && <span className="label">{label}{required && <span className="text-accent"> *</span>}</span>}
      {children}
      {hint && !error && <p className="mt-1 text-xs text-muted">{hint}</p>}
      {error && <p className="mt-1 text-xs text-red-600">{error}</p>}
    </div>
  )
}

export function Input({ label, hint, className, required, ...rest }: InputHTMLAttributes<HTMLInputElement> & { label?: string; hint?: ReactNode }) {
  const id = useId()
  return (
    <div className={className}>
      {label && <label htmlFor={id} className="label">{label}{required && <span className="text-accent"> *</span>}</label>}
      <input id={id} required={required} {...rest} className="input" />
      {hint && <p className="mt-1 text-xs text-muted">{hint}</p>}
    </div>
  )
}

export function Textarea({ label, hint, className, required, ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement> & { label?: string; hint?: ReactNode }) {
  const id = useId()
  return (
    <div className={className}>
      {label && <label htmlFor={id} className="label">{label}{required && <span className="text-accent"> *</span>}</label>}
      <textarea id={id} rows={3} required={required} {...rest} className="input" />
      {hint && <p className="mt-1 text-xs text-muted">{hint}</p>}
    </div>
  )
}

export function Select({ label, hint, className, children, required, ...rest }: SelectHTMLAttributes<HTMLSelectElement> & { label?: string; hint?: ReactNode }) {
  const id = useId()
  return (
    <div className={className}>
      {label && <label htmlFor={id} className="label">{label}{required && <span className="text-accent"> *</span>}</label>}
      <select id={id} required={required} {...rest} className="input">{children}</select>
      {hint && <p className="mt-1 text-xs text-muted">{hint}</p>}
    </div>
  )
}

const tones = {
  green: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20',
  amber: 'bg-amber-50 text-amber-800 ring-amber-600/25',
  red: 'bg-red-50 text-red-700 ring-red-600/20',
  gray: 'bg-gray-100 text-gray-600 ring-gray-500/20',
  brand: 'bg-brand-light text-brand ring-brand/20',
  blue: 'bg-sky-50 text-sky-700 ring-sky-600/20',
  accent: 'bg-accent-light text-accent ring-accent/25',
}

export function Badge({ tone = 'gray', children, className }: { tone?: keyof typeof tones; children: ReactNode; className?: string }) {
  return <span className={cx('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold ring-1 ring-inset whitespace-nowrap', tones[tone], className)}>{children}</span>
}

export function StatusBadge({ status }: { status: string }) {
  return <Badge tone={statusTone[status as keyof typeof statusTone] ?? 'gray'}>{statusLabel(status)}</Badge>
}

export function Card({ children, className, title, action, tour }: { children: ReactNode; className?: string; title?: ReactNode; action?: ReactNode; tour?: string }) {
  return (
    <section className={cx('card', className)} data-tour={tour}>
      {(title || action) && (
        <header className="flex items-center justify-between gap-3 border-b border-line-soft px-5 py-3.5">
          <h2 className="flex items-center gap-2 font-bold text-deep"><span aria-hidden className="h-4 w-1 shrink-0 rounded-full bg-accent" />{title}</h2>
          {action}
        </header>
      )}
      <div className="p-5">{children}</div>
    </section>
  )
}

/** A tag shown next to every page title, set by the portal layout (the Buying / Selling theme). */
export const PageTag = createContext<ReactNode>(null)

/** compact: a slimmer header for work pages where the content should start high (Search). */
export function PageHeader({ title, subtitle, action, compact }: { title: string; subtitle?: ReactNode; action?: ReactNode; compact?: boolean }) {
  const tag = useContext(PageTag)
  const [more, setMore] = useState(false)
  // Phones: a long subtitle shows 2 lines with "more" (27 Nov 2026, design review); wider screens show it all.
  const long = typeof subtitle === 'string' && subtitle.length > 90
  return (
    <div className={cx('flex flex-wrap items-end justify-between gap-3', compact ? 'mb-4' : 'mb-6')} data-page-header data-compact={compact || undefined}>
      <div className="min-w-0">
        <h1 className="tg-title flex flex-wrap items-center gap-2 text-2xl font-extrabold tracking-tight text-deep sm:text-[1.75rem]" data-page-title>{title}{tag}</h1>
        {subtitle && <p className={cx('mt-1 text-sm text-muted', long && 'm4t-clamp2', more && 'is-open')} data-page-subtitle>{subtitle}</p>}
        {long && !more && <button type="button" className="m4t-more-btn mt-0.5 text-xs font-semibold text-brand" onClick={() => setMore(true)}>more</button>}
      </div>
      {action}
    </div>
  )
}

export function Stat({ label, value, hint, icon, to }: { label: string; value: ReactNode; hint?: ReactNode; icon?: ReactNode; to?: string }) {
  const body = (
    <div className="tg-stat card relative flex h-full items-start gap-3 overflow-hidden p-4 transition-colors hover:border-brand/40">
      {icon && <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-deep text-accent [&_svg]:size-5" data-stat-icon>{icon}</div>}
      <div className="min-w-0">
        <p className="text-[11px] font-bold tracking-[.12em] text-muted uppercase">{label}</p>
        <p className="mt-1 truncate text-2xl font-extrabold text-deep tabular-nums">{value}</p>
        {hint && <p className="mt-0.5 text-xs text-muted">{hint}</p>}
      </div>
    </div>
  )
  return to ? <Link to={to}>{body}</Link> : body
}

export function Spinner({ label = 'Loading…' }: { label?: string }) {
  return (
    <div className="flex items-center justify-center gap-2 py-16 text-sm text-muted">
      <Loader2 className="size-5 animate-spin text-brand" /> {label}
    </div>
  )
}

export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="card flex flex-col items-center px-6 py-14 text-center">
      <span className="flex size-16 items-center justify-center rounded-2xl bg-brand-light text-brand"><Inbox className="size-8" /></span>
      <h3 className="mt-4 text-lg font-bold text-deep">{title}</h3>
      {children && <p className="mt-1 max-w-md text-sm text-muted">{children}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  )
}

export function ErrorNote({ error }: { error: unknown }) {
  if (!error) return null
  const msg = error instanceof Error ? error.message : String(error)
  return <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{msg}</div>
}

export function Notice({ tone = 'brand', children }: { tone?: 'brand' | 'amber' | 'green'; children: ReactNode }) {
  const t = {
    brand: 'border-brand/20 bg-brand-light text-brand-dark',
    amber: 'border-amber-200 bg-amber-50 text-amber-900',
    green: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  }[tone]
  return <div className={cx('rounded-lg border px-4 py-3 text-sm', t)}>{children}</div>
}

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

/**
 * A window over the page. On phones it is a bottom sheet (max 92 % of the visible height). Optional sticky `footer` (e.g. total + main
 * button, 27 Nov 2026) stays visible while the body scrolls, clear of the phone's home bar. Keyboard: Escape closes, Tab stays inside,
 * focus returns to where it was.
 */
/**
 * Every window is a panel sliding in from the right (owner, 28 Nov 2026: "all the popups have the problem ... use right pane and replace all the
 * pop ups"); full screen on phones. Width by size: sm 30rem, md 38rem, lg up to 56rem, xl 75%; `side` = the booking windows' 75% (27 Nov 2026).
 * `center` keeps the old centred window for a caller that really needs it.
 */
/** Where windows are drawn: the portal's <main> (keeps the portal / Studio / page-colour styles), else the website root, else <body>. */
function modalRoot(): Element {
  return document.querySelector('.m4t-app main') ?? document.querySelector('.m4t-public, .m4t-site') ?? document.body
}

export function Modal({ open, onClose, title, children, size = 'md', className, footer, side: wide, center }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; size?: 'sm' | 'md' | 'lg' | 'xl'; className?: string; footer?: ReactNode; side?: boolean; center?: boolean }) {
  const side = !center
  const titleId = useId()
  const box = useRef<HTMLDivElement>(null)
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  useEffect(() => {
    if (!open) return
    const before = document.activeElement as HTMLElement | null
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { closeRef.current(); return }
      if (e.key !== 'Tab' || !box.current) return
      // Only the top-most window traps the focus (dialogs can open over a window).
      const all = document.querySelectorAll('[role="dialog"][aria-modal="true"]')
      if (all[all.length - 1] !== box.current) return
      const items = Array.from(box.current.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.offsetParent !== null)
      if (items.length === 0) return
      const first = items[0], last = items[items.length - 1]
      if (e.shiftKey && (document.activeElement === first || !box.current.contains(document.activeElement))) { e.preventDefault(); last.focus() }
      else if (!e.shiftKey && (document.activeElement === last || !box.current.contains(document.activeElement))) { e.preventDefault(); first.focus() }
    }
    document.addEventListener('keydown', onKey)
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    if (box.current && !box.current.contains(document.activeElement)) box.current.focus({ preventScroll: true })
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = prev; if (before && document.contains(before)) before.focus?.({ preventScroll: true }) }
  }, [open])

  if (!open) return null
  // Drawn into the page's own root (agent portal / admin: <main>, else the website root), not inside the card or row that opened it: a card that
  // lifts on hover (a transform) would make this fixed window follow the card instead of the screen (owner, 28 Nov 2026: Studio "show down the screen").
  return createPortal(
    <div className={cx('fixed inset-0 z-50 flex bg-ink/50', side ? 'm4t-sheet-fade items-stretch justify-end p-0' : 'items-end justify-center p-0 sm:items-center sm:p-4')} onMouseDown={(e) => e.target === e.currentTarget && onClose()} data-modal-side={side ? '1' : undefined}>
      <div
        ref={box}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={cx(
          side ? cx('m4t-sheet flex h-full max-h-none w-full flex-col overflow-hidden bg-white shadow-2xl outline-none md:rounded-l-2xl',
              wide || size === 'xl' ? 'md:w-[75vw]' : size === 'lg' ? 'md:w-[min(56rem,85vw)]' : size === 'sm' ? 'md:w-[30rem]' : 'md:w-[38rem]')
            : cx('flex max-h-[92vh] max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-2xl bg-white shadow-2xl outline-none sm:rounded-2xl',
              size === 'sm' && 'sm:max-w-md',
              size === 'md' && 'sm:max-w-lg',
              size === 'lg' && 'sm:max-w-3xl',
              size === 'xl' && 'sm:max-w-5xl'),
          className,
        )}
      >
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-line bg-white py-1.5 pr-2 pl-5">
          <h2 id={titleId} className="min-w-0 font-semibold">{title}</h2>
          <button type="button" onClick={onClose} className="grid size-11 shrink-0 place-items-center rounded-lg text-muted hover:bg-paper hover:text-ink" aria-label="Close"><X className="size-5" /></button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-5" data-modal-body>{children}</div>
        {footer && <div className="m4t-modal-foot shrink-0 border-t border-line bg-white px-5 pt-3 shadow-[0_-6px_16px_-10px_rgb(0_0_0_/_0.25)]" data-modal-footer>{footer}</div>}
      </div>
    </div>,
    modalRoot(),
  )
}

export function Tabs<T extends string>({ value, onChange, tabs }: { value: T; onChange: (v: T) => void; tabs: { value: T; label: ReactNode }[] }) {
  return (
    <div role="tablist" className="tg-tabs no-scrollbar mb-5 flex w-fit max-w-full gap-1 overflow-x-auto rounded-2xl border border-line-soft bg-white p-1 shadow-card">
      {tabs.map((t) => (
        <button
          key={t.value}
          type="button"
          role="tab"
          aria-selected={value === t.value}
          onClick={() => onChange(t.value)}
          className={cx(
            // The underline is .hx-tab::after (index.css): it grows on the active tab and shrinks on the old one.
            'hx-tab rounded-xl px-4 py-2 text-sm font-semibold whitespace-nowrap transition-colors',
            value === t.value ? 'bg-deep text-white shadow-[0_6px_14px_-8px_rgb(7_29_46/.8)]' : 'text-muted hover:bg-paper hover:text-ink',
          )}
        >
          {t.label}
        </button>
      ))}
    </div>
  )
}
