import { useEffect, useState, type ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, LayoutTemplate, Monitor, Moon, PanelLeft, PanelTop, RotateCcw, Save, Sun, Users } from 'lucide-react'
import { api } from '../../lib/api'
import { useAuth } from '../../auth/AuthContext'
import { Button, Card, PageHeader, cx } from '../../components/ui'
import { DENSITIES, FONTS, MODES, SIDE_COLORS, SIDE_ROLES, SIZES, THEMES, fontLink, useAppearance, type Appearance } from '../../components/MenuLayout'
import { SideChip } from '../../components/BookingSide'
import { brandName } from '../../lib/brand'

/** Settings → Appearance: each person's own look, and (admin) the default for everyone. */
export default function AppearancePage() {
  const { user } = useAuth()
  const isAdmin = user?.role === 'Admin'
  const { value, defaults, own, set, reset } = useAppearance()
  // Load every font once on this page so each choice shows in its own font.
  useEffect(() => {
    const href = fontLink(FONTS.map((f) => f.key))
    if (!href || document.getElementById('m4t-font-all')) return
    const l = document.createElement('link'); l.id = 'm4t-font-all'; l.rel = 'stylesheet'; l.href = href; document.head.appendChild(l)
  }, [])
  const changed = Object.keys(own).length > 0
  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader title="Appearance" subtitle="Menu layout, font, text size, spacing, colour, light or dark, and the Purchase / Sale and Paying / Receiving colours. Changes show at once." />
      <Card title="Just for me" className="mb-6"
        action={changed ? <Button size="sm" variant="ghost" onClick={reset}><RotateCcw className="size-4" /> Use the default</Button> : <span className="text-xs text-muted">Using the default</span>}>
        <div className="p-5">
          <Controls value={value} onChange={set} defaults={defaults} />
          <p className="mt-4 text-xs text-muted">Kept in this browser. {isAdmin ? 'The default for everyone is below.' : 'The platform admin sets the default for everyone.'}</p>
        </div>
      </Card>
      {isAdmin && <EveryoneCard defaults={defaults} />}
      {user?.role === 'Agent' && <SiteTemplateCard />}
      <Preview />
    </div>
  )
}

function EveryoneCard({ defaults }: { defaults: Appearance }) {
  const qc = useQueryClient()
  const [d, setD] = useState<Appearance>(defaults)
  useEffect(() => setD(defaults), [JSON.stringify(defaults)]) // eslint-disable-line react-hooks/exhaustive-deps
  const save = useMutation({ mutationFn: (v: Appearance) => api.put<Appearance>('/ui', v), onSuccess: (r) => qc.setQueryData(['ui'], r) })
  const dirty = JSON.stringify(d) !== JSON.stringify(defaults)
  return (
    <Card title={<span className="flex items-center gap-2"><Users className="size-4 text-brand" /> Default for everyone</span>} className="mb-6">
      <div className="p-5">
        <Controls value={d} onChange={(p) => setD({ ...d, ...p })} />
        <div className="mt-4 grid gap-2 border-t border-line/70 pt-4 md:grid-cols-[180px_minmax(0,1fr)]" data-public-model>
          <div><p className="text-sm font-semibold">Public website design</p><p className="text-xs text-muted">The {brandName()} website visitors see (home, search, about, contact…). Agency websites keep their own look.</p></div>
          <div className="flex flex-wrap gap-2">
            {(['1', '2'] as const).map((k) => (
              <button key={k} type="button" aria-pressed={(d.publicModel ?? '1') === k} onClick={() => setD({ ...d, publicModel: k })} data-public-model-option={k}
                className={cx('rounded-xl border-2 px-4 py-2 text-sm font-semibold transition', (d.publicModel ?? '1') === k ? 'border-brand bg-brand-light text-brand' : 'border-line hover:border-brand/40')}>
                {k === '1' ? 'Model 1 · Classic' : 'Model 2 · Studio'}
              </button>
            ))}
          </div>
        </div>
        <div className="mt-4 grid gap-2 border-t border-line/70 pt-4 md:grid-cols-[180px_minmax(0,1fr)]" data-site-model-default>
          <div><p className="text-sm font-semibold">Agency websites design</p><p className="text-xs text-muted">The default for agency websites; each agency can choose its own on its Appearance page.</p></div>
          <div className="flex flex-wrap gap-2">
            {(['1', '2'] as const).map((k) => (
              <button key={k} type="button" aria-pressed={(d.siteModel ?? '1') === k} onClick={() => setD({ ...d, siteModel: k })} data-site-model-option={k}
                className={cx('rounded-xl border-2 px-4 py-2 text-sm font-semibold transition', (d.siteModel ?? '1') === k ? 'border-brand bg-brand-light text-brand' : 'border-line hover:border-brand/40')}>
                {k === '1' ? 'Model 1 · Classic' : 'Model 2 · Studio'}
              </button>
            ))}
          </div>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <Button disabled={!dirty || save.isPending} onClick={() => save.mutate(d)}><Save className="size-4" /> Save for everyone</Button>
          {save.isSuccess && !dirty && <span className="flex items-center gap-1 text-sm text-emerald-700"><Check className="size-4" /> Saved</span>}
          <span className="text-xs text-muted">Agents and admins who haven't chosen their own get this look. The public website keeps the network4Travel colours.</span>
        </div>
      </div>
    </Card>
  )
}

/** The agency's own website: which template its trip pages use (empty = the platform default). */
function SiteTemplateCard() {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['site-tpl-mine'], queryFn: () => api.get<{ template: string | null; default: string }>('/ui/trip-template/mine') })
  const save = useMutation({ mutationFn: (t: string | null) => api.put<{ template: string | null; default: string }>('/ui/trip-template/mine', { template: t, default: '1' }), onSuccess: (r) => qc.setQueryData(['site-tpl-mine'], r) })
  if (!q.data) return null
  const cur = q.data.template
  const name = (k: string) => (k === '2' ? 'Template 2 · Showcase' : 'Template 1 · Classic')
  return (
    <Card title={<span className="flex items-center gap-2"><LayoutTemplate className="size-4 text-brand" /> Event pages on my website</span>} className="mb-6">
      <div className="flex flex-wrap items-center gap-2 p-5" data-site-template>
        <Opt on={cur == null} onClick={() => save.mutate(null)}>Platform default ({name(q.data.default)})</Opt>
        {(['1', '2'] as const).map((k) => <Opt key={k} on={cur === k} onClick={() => save.mutate(k)}>{name(k)}</Opt>)}
        <p className="w-full text-xs text-muted">How holidays, sightseeing and activities look to visitors of your own website.</p>
      </div>
      <SiteModelRow />
    </Card>
  )
}

/** The agency website's design: Classic / Studio, or the platform default. */
function SiteModelRow() {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['site-model-mine'], queryFn: () => api.get<{ model: string | null; default: string }>('/ui/site-model/mine') })
  const save = useMutation({ mutationFn: (m: string | null) => api.put<{ model: string | null; default: string }>('/ui/site-model/mine', { model: m, default: '1' }), onSuccess: (r) => qc.setQueryData(['site-model-mine'], r) })
  if (!q.data) return null
  const name = (k: string) => (k === '2' ? 'Model 2 · Studio' : 'Model 1 · Classic')
  return (
    <div className="flex flex-wrap items-center gap-2 border-t border-line/70 px-5 py-4" data-site-model>
      <p className="w-full text-sm font-semibold">Website design</p>
      <Opt on={q.data.model == null} onClick={() => save.mutate(null)}>Platform default ({name(q.data.default)})</Opt>
      {(['1', '2'] as const).map((k) => <Opt key={k} on={q.data.model === k} onClick={() => save.mutate(k)}>{name(k)}</Opt>)}
      <p className="w-full text-xs text-muted">The whole look of your own website: Studio has a floating header, rounded banner and cards and pill buttons, in your website colours.</p>
    </div>
  )
}

/** A tiny drawing of each design model for the Appearance choice. */
function ModelPreview({ model }: { model: '1' | '2' }) {
  const two = model === '2'
  return (
    <div className={cx('h-24 overflow-hidden rounded-xl border border-line', two ? 'bg-gradient-to-br from-brand-light via-white to-accent-light' : 'bg-paper')} aria-hidden>
      <div className={cx('flex h-5 items-center gap-1 px-2', two ? 'bg-white/70 backdrop-blur' : 'border-b border-line bg-white')}>
        <span className="size-2 rounded-full bg-brand" /><span className={cx('h-2 w-8', two ? 'rounded-full bg-brand' : 'rounded bg-brand-light')} /><span className="h-2 w-6 rounded bg-line" />
      </div>
      <div className="grid grid-cols-3 gap-1.5 p-2">
        {[0, 1, 2].map((i) => <div key={i} className={cx('h-9 bg-white', two ? 'rounded-xl shadow-md' : 'rounded border border-line')} />)}
      </div>
      <div className="flex gap-1.5 px-2"><span className={cx('h-3 w-12 bg-brand', two ? 'rounded-full shadow' : 'rounded')} /><span className={cx('h-3 w-10 border border-line bg-white', two ? 'rounded-full' : 'rounded')} /></div>
    </div>
  )
}

function Row({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <div className="grid gap-2 border-b border-line/70 py-4 first:pt-0 last:border-0 last:pb-0 md:grid-cols-[180px_minmax(0,1fr)]">
      <div><p className="text-sm font-semibold">{title}</p>{hint && <p className="text-xs text-muted">{hint}</p>}</div>
      <div className="flex flex-wrap gap-2">{children}</div>
    </div>
  )
}
function Opt({ on, onClick, children, className, style, label }: { on: boolean; onClick: () => void; children: ReactNode; className?: string; style?: React.CSSProperties; label?: string }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={on} aria-label={label} style={style}
      className={cx('relative flex items-center gap-2 rounded-lg border px-3 py-2 text-sm', on ? 'border-brand bg-brand-light/60 font-semibold text-brand ring-1 ring-brand' : 'border-line bg-white hover:border-brand/50', className)}>
      {children}
    </button>
  )
}

function Controls({ value, onChange, defaults }: { value: Appearance; onChange: (p: Partial<Appearance>) => void; defaults?: Appearance }) {
  const tag = (k: keyof Appearance, v: string) => (defaults && defaults[k] === v ? <span className="ml-1 rounded bg-paper px-1 text-[10px] font-normal text-muted">default</span> : null)
  return (
    <div>
      <Row title="Design model" hint="The look of every screen. Model 1 is the current design; Model 2 (Studio) has softer glass menus, rounder cards, pill buttons, segmented tabs and light motion when pages open.">
        <div className="grid w-full gap-3 sm:grid-cols-2" data-design-model>
          {(['1', '2'] as const).map((k) => (
            <button key={k} type="button" aria-pressed={(value.model ?? '1') === k} onClick={() => onChange({ model: k })} data-model-option={k}
              className={cx('rounded-2xl border-2 p-3 text-left transition', (value.model ?? '1') === k ? 'border-brand bg-brand-light/50' : 'border-line hover:border-brand/40')}>
              <ModelPreview model={k} />
              <span className="mt-2 flex items-center gap-2 text-sm font-semibold">{k === '1' ? 'Model 1 · Classic' : 'Model 2 · Studio'}{tag('model', k)}</span>
            </button>
          ))}
        </div>
      </Row>
      <Row title="Menu" hint="On computers. Phones use the bottom tab bar.">
        <Opt on={value.menuLayout === 'top'} onClick={() => onChange({ menuLayout: 'top' })}><PanelTop className="size-4" /> On top{tag('menuLayout', 'top')}</Opt>
        <Opt on={value.menuLayout === 'side'} onClick={() => onChange({ menuLayout: 'side' })}><PanelLeft className="size-4" /> On the left{tag('menuLayout', 'side')}</Opt>
      </Row>
      <Row title="Font">
        {FONTS.map((f) => (
          <Opt key={f.key} on={value.font === f.key} onClick={() => onChange({ font: f.key })} style={{ fontFamily: `${f.family}, system-ui, sans-serif` }} className="min-w-[8.5rem]">
            <span className="text-lg leading-none">Aa</span> {f.label}{tag('font', f.key)}
          </Opt>
        ))}
      </Row>
      <Row title="Text size">
        {SIZES.map((s, i) => (
          <Opt key={s.key} on={value.size === s.key} onClick={() => onChange({ size: s.key })}>
            <span style={{ fontSize: `${0.8 + i * 0.15}rem` }} className="leading-none font-semibold">A</span> {s.label}{tag('size', s.key)}
          </Opt>
        ))}
      </Row>
      <Row title="Spacing" hint="Compact fits more on the screen.">
        {DENSITIES.map((s) => <Opt key={s.key} on={value.density === s.key} onClick={() => onChange({ density: s.key })}>{s.label}{tag('density', s.key)}</Opt>)}
      </Row>
      <Row title="Colour">
        {THEMES.map((t) => (
          <Opt key={t.key} on={value.theme === t.key} onClick={() => onChange({ theme: t.key })}>
            <span className="size-4 rounded-full ring-2 ring-white" style={{ background: t.color }} /> {t.label}{tag('theme', t.key)}
          </Opt>
        ))}
      </Row>
      {(['Purchase / Sale', 'Paying / Receiving'] as const).map((pair) => (
        <Row key={pair} title={pair} hint={pair === 'Purchase / Sale' ? 'Your tickets and search & book screens / your sales and inventory screens.' : 'Money you pay (bills, plans, to pay) / money you collect.'}>
          <div className="w-full space-y-2">
            {SIDE_ROLES.filter((r) => r.pair === pair).map((r) => (
              <div key={r.key} className="flex flex-wrap items-center gap-2" data-side-role={r.key}>
                <span className="w-28"><SideChip side={r.key} /></span>
                {SIDE_COLORS.map((c) => (
                  <button key={c.key} type="button" aria-pressed={value[r.key] === c.key} aria-label={`${r.label}: ${c.label}`} data-tip={c.label} onClick={() => onChange({ [r.key]: c.key })}
                    className={cx('hx-tip size-7 rounded-full border-2', value[r.key] === c.key ? 'border-ink ring-2 ring-offset-2 ring-ink/40' : 'border-white shadow-sm')} style={{ background: c.color }} />
                ))}
                {defaults && defaults[r.key] === value[r.key] && <span className="rounded bg-paper px-1 text-[10px] text-muted">default</span>}
              </div>
            ))}
          </div>
        </Row>
      ))}
      {([
        ['motion', 'Animations', 'Everything that moves on these screens: pages rising in, cards, charts, the bell, celebrations. Off: every screen stays still (like "reduce motion" on the device).', 'data-motion-switch'],
        ['arrow', "Arjuna's arrow", 'Model 2 · Studio: an arrow flies in under each page title and along the selected menu item when a page opens. Off: the title keeps its line, nothing flies.', 'data-arrow-switch'],
        ['celeSales', 'Sales celebrations', 'Pops up for a record day, a sudden peak, a big booking or a milestone (fireworks and trophy).', 'data-cele-sales-switch'],
        ['celeRegion', 'New customer / new region celebrations', 'Pops up when a new supplier or buyer joins from a new city, state or country (the castle and the gate).', 'data-cele-region-switch'],
        ['celeTarget', 'Target achieved celebration', 'Pops up when a sales target is reached (the Matsya-yantra arrow and fish).', 'data-cele-target-switch'],
      ] as const).map(([k, title, hint, attr]) => (
        <Row key={k} title={title} hint={hint}>
          <div className="flex flex-wrap items-start gap-2 self-start" {...{ [attr]: "" }}>{(['on', 'off'] as const).map((v) => <Opt key={v} on={(value[k] ?? 'on') === v} onClick={() => onChange({ [k]: v })}>{v === 'on' ? 'On' : 'Off'}{tag(k, v)}</Opt>)}</div>
        </Row>
      ))}
      <Row title="Buttons in these colours" hint="On search & book screens the main buttons and the selected tab are in the Purchase colour, on inventory screens in the Sale colour. Off: buttons keep the main colour.">
        {(['on', 'off'] as const).map((k) => <Opt key={k} on={(value.sideButtons ?? 'on') === k} onClick={() => onChange({ sideButtons: k })}>{k === 'on' ? 'On' : 'Off'}{tag('sideButtons', k)}</Opt>)}
      </Row>
      <Row title="Event pages" hint="Holidays, sightseeing and activities. Template 1 is the classic page; Template 2 (Showcase) has a big photo hero, section tabs and light animation.">
        {(['1', '2'] as const).map((k) => <Opt key={k} on={(value.tripTemplate ?? '1') === k} onClick={() => onChange({ tripTemplate: k })}>{k === '1' ? 'Template 1 · Classic' : 'Template 2 · Showcase'}{tag('tripTemplate', k)}</Opt>)}
      </Row>
      <Row title="Search results" hint="Every product on Search. Classic is the list as it was; Showcase shows photo cards and results that rise in and lift on hover.">
        {(['1', '2'] as const).map((k) => <Opt key={k} on={(value.searchLook ?? '1') === k} onClick={() => onChange({ searchLook: k })}>{k === '1' ? 'Classic' : 'Showcase'}{tag('searchLook', k)}</Opt>)}
      </Row>
      <Row title="Light or dark">
        {MODES.map((m) => {
          const Icon = m.key === 'light' ? Sun : m.key === 'dark' ? Moon : Monitor
          return <Opt key={m.key} on={value.mode === m.key} onClick={() => onChange({ mode: m.key })}><Icon className="size-4" /> {m.label}{tag('mode', m.key)}</Opt>
        })}
      </Row>
    </div>
  )
}

/** A small sample of the portal in the current look. */
function Preview() {
  return (
    <Card title="Preview">
      <div className="grid gap-4 p-5 md:grid-cols-2">
        <div className="rounded-xl border border-line bg-paper p-4">
          <p className="text-xs font-semibold text-accent uppercase">Explore</p>
          <p className="mt-1 text-lg font-bold">Goa Beach Escape · 4N/5D</p>
          <p className="text-sm text-muted">Coastal Beach Festivals · Departs 12 Dec</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-700">Instant</span>
            <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-800">8 left</span>
            <span className="rounded-full bg-brand-light px-2 py-0.5 text-xs font-semibold text-brand">Handshake price</span>
          </div>
          <div className="mt-4 flex items-center justify-between">
            <p className="text-xl font-bold">₹18,500 <span className="text-sm font-normal text-muted">/ person</span></p>
            <Button size="sm">Book</Button>
          </div>
        </div>
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Booking</th><th>Status</th><th className="text-right">Amount</th></tr></thead>
            <tbody>
              <tr><td>M4T-10231</td><td className="text-emerald-700">Confirmed</td><td className="text-right">₹37,000</td></tr>
              <tr><td>M4T-10232</td><td className="text-amber-700">Waiting</td><td className="text-right">₹12,400</td></tr>
              <tr><td>M4T-10233</td><td className="text-red-700">Overdue</td><td className="text-right">₹8,900</td></tr>
            </tbody>
          </table>
        </div>
        <div className="flex flex-wrap gap-2 md:col-span-2">
          <input className="input max-w-xs" placeholder="Search a page…" />
          <Button variant="outline">Outline</Button><Button variant="accent">Accent</Button><Button variant="ghost">Ghost</Button>
        </div>
      </div>
    </Card>
  )
}
