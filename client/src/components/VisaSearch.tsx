import { useMemo, useState, type FormEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { SupplierTag } from './Handshake'
import { CalendarClock, Eye, FileCheck2, Globe2, Info, Lock, Scale, ShieldCheck, Stamp, Star, Timer, Zap } from 'lucide-react'
import { money } from '../lib/format'
import { Fx, useFxValue } from '../lib/fx'
import { Button, Empty, ErrorNote, Modal, Spinner, cx } from './ui'
import type { ProductOffer, ProductQuery, ProductResult, ProductResults, SearchOptions } from './ProductSearch'
import { SlaLine } from './TrustBadges'
import { useT } from '../lib/i18n'

type TFn = ReturnType<typeof useT>['t']
const daysText = (n: number | null | undefined, t: TFn) => ((n ?? 0) === 1 ? t('{n} day', { n: n ?? 0 }) : t('{n} days', { n: n ?? 0 }))

export interface VisaCard {
  country: string; visaType: string; entry: string; stayDays?: number | null; validityDays?: number | null; processingDays: number; eVisa: boolean; express: boolean; expressDays?: number | null
  documents: { name: string; description?: string | null; mandatory: boolean; perTraveller: boolean; frontBack?: boolean }[]; notes: string[]; eligibility: string[]; rejectionPolicy?: string | null
  faqs: { question: string; answer: string }[]
}
type VisaResult = ProductResult & { visa?: VisaCard | null }

const ORDER = ['Tourist', 'Business', 'Student', 'Transit', 'Job Seeker', 'Work', 'Medical', 'Visit family']
const tomorrow = () => { const t = new Date(); t.setDate(t.getDate() + 1); return t.toISOString().slice(0, 10) }
/** Seller instructions as bullet lines: one per line, or one per sentence. */
const bullets = (s?: string | null) => (s ?? '').split(/\n+/).flatMap((l) => (l.length > 140 ? l.split(/(?<=\.)\s+/) : [l])).map((x) => x.trim()).filter(Boolean)

interface Props { cacheKey: string; loadOptions: () => Promise<SearchOptions>; search: (q: ProductQuery) => Promise<ProductResults>; onBook: (o: ProductOffer, r: ProductResult, q: ProductQuery) => void; onView?: (o: ProductOffer, r: ProductResult, q: ProductQuery) => void; bookLabel?: string; hiddenPriceText?: string }

/**
 * Visa search as a country page (owner's reference): every visa product for the country with a visa-type filter,
 * mandatory documents per visa type, important info and FAQs.
 */
export default function VisaSearch({ cacheKey, loadOptions, search, onBook, onView, bookLabel: bookLabelIn, hiddenPriceText: hiddenIn }: Props) {
  const { t } = useT()
  const bookLabel = bookLabelIn ?? t('Apply')
  const hiddenPriceText = hiddenIn ?? t('Log in to see price')
  const opts = useQuery({ queryKey: ['visa-options', cacheKey], queryFn: loadOptions, staleTime: 60_000 })
  const [q, setQ] = useState<ProductQuery | null>(null)
  const res = useQuery({ queryKey: ['visas', cacheKey, q], queryFn: () => search(q!), enabled: !!q, retry: false })
  const [country, setCountry] = useState('')
  const [people, setPeople] = useState(1)
  const places = opts.data?.places ?? []
  const submit = (e: FormEvent) => { e.preventDefault(); setQ({ category: 'Visa', place: country, date: tomorrow(), quantity: people }) }
  return (
    <div className="space-y-4">
      {opts.data && places.length === 0 ? <Empty title={t('No visas on sale yet')}>{t('Visa agencies add their products as Visa listings.')}</Empty> : (
        <form onSubmit={submit} className="rounded-2xl border border-line bg-white p-4 sm:p-5">
          <div className="grid gap-3 sm:grid-cols-[1fr_140px_auto]">
            <label className="text-sm"><span className="label">{t('Country')}</span>
              <select className="input" required value={country} onChange={(e) => setCountry(e.target.value)}><option value="">{t('Where are you travelling?')}</option>{places.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}</select></label>
            <label className="text-sm"><span className="label">{t('Applicants')}</span><input className="input" type="number" min={1} max={30} value={people} onChange={(e) => setPeople(Math.max(1, Number(e.target.value) || 1))} /></label>
            <div className="flex items-end"><Button type="submit" className="w-full" loading={res.isFetching}>{t('Show visas')}</Button></div>
          </div>
        </form>
      )}
      {res.error && <ErrorNote error={res.error} />}
      {res.isFetching && !res.data ? <Spinner label={t('Loading visas…')} /> : res.data && q && <CountryPage data={res.data} query={q} onBook={onBook} onView={onView} bookLabel={bookLabel} hiddenPriceText={hiddenPriceText} />}
    </div>
  )
}

function CountryPage({ data, query, onBook, onView, bookLabel, hiddenPriceText }: { data: ProductResults; query: ProductQuery; onBook: Props['onBook']; onView?: Props['onView']; bookLabel: string; hiddenPriceText: string }) {
  const { t, tc } = useT()
  const [compare, setCompare] = useState<VisaResult | null>(null)
  const fxv = useFxValue()
  const results = data.results as VisaResult[]
  const types = useMemo(() => [...new Set(results.map((r) => r.visa?.visaType).filter(Boolean) as string[])].sort((a, b) => (ORDER.indexOf(a) + 99 * +(ORDER.indexOf(a) < 0)) - (ORDER.indexOf(b) + 99 * +(ORDER.indexOf(b) < 0))), [results])
  const [type, setType] = useState('All')
  const [eOnly, setEOnly] = useState(false)
  if (!results.length) return <Empty title={t('No visas found')}>{data.message}</Empty>
  const shown = results.filter((r) => (type === 'All' || r.visa?.visaType === type) && (!eOnly || r.visa?.eVisa)).sort((a, b) => (a.offers[0]?.price ?? 1e12) - (b.offers[0]?.price ?? 1e12))
  const country = results[0].visa?.country ?? query.place ?? ''
  // Documents per visa type (the first product of each type with a checklist), important info and FAQs from every product.
  const docTypes = (type === 'All' ? types : [type]).map((vt) => ({ vt, docs: results.find((r) => r.visa?.visaType === vt)?.visa?.documents ?? [] })).filter((x) => x.docs.length)
  const info = [...new Set(results.flatMap((r) => [...(r.visa?.notes ?? []), ...(r.visa?.eligibility ?? [])]))]
  const faqs = results.flatMap((r) => r.visa?.faqs ?? []).filter((f, k, all) => all.findIndex((x) => x.question.toLowerCase() === f.question.toLowerCase()) === k)
  const policies = [...new Set(results.map((r) => r.visa?.rejectionPolicy).filter(Boolean) as string[])]
  return (
    <div className="space-y-6">
      <div className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-brand to-accent p-6 text-white">
        <Globe2 className="absolute -right-6 -bottom-8 size-44 opacity-15" />
        <p className="text-xs font-semibold tracking-wide uppercase opacity-80">{t('Visa')}</p>
        <h2 className="text-3xl font-bold">{country}</h2>
        <p className="mt-1 text-sm opacity-90">{results.length === 1 ? t('{n} visa option from {a} agency', { n: results.length, a: new Set(results.flatMap((r) => r.offers.map((o) => o.sellerName ?? ''))).size }) : t('{n} visa options from {a} agencies', { n: results.length, a: new Set(results.flatMap((r) => r.offers.map((o) => o.sellerName ?? ''))).size })}</p>
      </div>

      <div>
        <p className="mb-2 text-sm font-semibold">{t('Filter by visa type')}</p>
        <div className="flex flex-wrap gap-2">
          {['All', ...types].map((x) => <button key={x} type="button" onClick={() => setType(x)} className={cx('rounded-full border px-4 py-1.5 text-sm font-semibold', type === x ? 'border-brand bg-brand text-on-brand' : 'border-line bg-white hover:border-brand/50')}>{x === 'All' ? t('All') : x}</button>)}
          <button type="button" onClick={() => setEOnly((x) => !x)} className={cx('rounded-full border px-4 py-1.5 text-sm font-semibold', eOnly ? 'border-accent bg-accent text-deep' : 'border-line bg-white')}>{t('E-visa only')}</button>
        </div>
      </div>

      {!shown.length ? <Empty title={t('No visa of this type')} /> : (
        <div className="grid gap-4 md:grid-cols-2">
          {shown.map((r) => {
            const v = r.visa!, one = new Set(r.offers.map((o) => o.currency)).size === 1
            const best = one ? r.offers[0] : [...r.offers].sort((x, y) => (fxv(x.price, x.currency) ?? 1e15) - (fxv(y.price, y.currency) ?? 1e15))[0]
            const hidden = data.pricesHidden || best.price == null
            return (
              <div key={r.key} className="flex flex-col rounded-2xl border border-line bg-white p-5 shadow-sm">
                <div className="flex items-start justify-between gap-2">
                  <div><p className="text-xs font-semibold text-accent uppercase">{t('{type} visa', { type: v.visaType })}</p><p className="text-lg font-bold leading-snug">{tc(r.title)}</p></div>
                  {v.eVisa && <span className="rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-800">{t('E-visa')}</span>}
                </div>
                <div className="mt-3 grid grid-cols-2 gap-2 text-sm">
                  <span className="flex items-center gap-2"><Stamp className="size-4 text-brand" />{t('{entry} entry', { entry: v.entry })}</span>
                  {v.stayDays && <span className="flex items-center gap-2"><CalendarClock className="size-4 text-brand" />{t('{n} days stay', { n: v.stayDays })}</span>}
                  <span className="flex items-center gap-2"><Timer className="size-4 text-brand" />{t('{n} working days', { n: v.processingDays })}</span>
                  {v.validityDays && <span className="flex items-center gap-2"><CalendarClock className="size-4 text-brand" />{t('Valid {n} days', { n: v.validityDays })}</span>}
                  {v.express && <span className="col-span-2 flex items-center gap-2 font-semibold text-accent"><Zap className="size-4" />{t('Express in {days}', { days: daysText(v.expressDays, t) })}</span>}
                </div>
                <div className="mt-auto flex items-end justify-between gap-2 pt-4">
                  <div>{hidden ? <span className="flex items-center gap-1 text-sm text-muted"><Lock className="size-3.5" /> {hiddenPriceText}</span> : <>
                    <b className="text-2xl">{money(best.price, best.currency)}</b><span className="text-xs text-muted"> {t('/ adult')}</span>
                    <Fx amount={best.price} currency={best.currency} className="block text-xs sm:text-[11px] text-muted" />
                  </>}
                    {best.sellerName && <span className="flex flex-wrap items-center gap-1 text-xs text-muted"><SupplierTag sellerId={best.sellerId} tier={best.tier} name={best.sellerName} credit={best.creditAvailable} currency={best.currency} price={best.total ?? best.price} instant={best.instant} label={best.label} compact />{!best.instant && <SlaLine trust={best.trust} />}</span>}
                    {r.offers.length > 1 && <button type="button" className="mt-0.5 flex items-center gap-1 text-xs font-semibold text-brand hover:underline" onClick={() => setCompare(r)}><Scale className="size-3.5" /> {t('Compare {n} agencies', { n: r.offers.length })}</button>}
                  </div>
                  {onView ? <span className="flex flex-col items-end gap-1">
                    <Button className="rounded-full px-5" onClick={() => onView(best, r, query)} data-view-trip><Eye className="size-4" /> {t('View details')}</Button>
                    <button type="button" className="text-xs font-semibold text-brand hover:underline" onClick={() => onBook(best, r, query)} data-book-shortcut>{t('{action} now', { action: bookLabel })}</button>
                  </span> : <Button className="rounded-full px-5" onClick={() => onBook(best, r, query)}>{bookLabel}</Button>}
                </div>
              </div>
            )
          })}
        </div>
      )}

      {compare && <CompareAgencies r={compare} hidden={data.pricesHidden} hiddenText={hiddenPriceText} bookLabel={bookLabel} onClose={() => setCompare(null)} onBook={(o) => { setCompare(null); onBook(o, compare, query) }} />}

      {docTypes.length > 0 && (
        <div className="rounded-2xl border border-line bg-white p-5">
          <p className="mb-4 text-lg font-bold">{t('Documents required for {country} visa application', { country })}</p>
          <div className="space-y-5">
            {docTypes.map(({ vt, docs }) => (
              <div key={vt}>
                <p className="mb-2 font-semibold text-brand">{t('Mandatory documents · {type} visa', { type: vt })}</p>
                <div className="grid gap-3 sm:grid-cols-2">
                  {docs.filter((d) => d.mandatory).map((d) => (
                    <div key={d.name} className="rounded-xl bg-paper p-3 text-sm">
                      <p className="flex items-center gap-2 font-semibold"><FileCheck2 className="size-4 text-brand" />{d.name}{d.frontBack && <span className="text-xs font-normal text-muted">· {t('front and back')}</span>}{!d.perTraveller && <span className="text-xs font-normal text-muted">· {t('one per booking')}</span>}</p>
                      {bullets(d.description).length > 0 && <ul className="mt-1 list-disc space-y-0.5 pl-6 text-muted">{bullets(d.description).map((b) => <li key={b}>{b}</li>)}</ul>}
                    </div>
                  ))}
                </div>
                {docs.some((d) => !d.mandatory) && <p className="mt-2 text-xs text-muted">{t('Optional:')} {docs.filter((d) => !d.mandatory).map((d) => d.name).join(', ')}</p>}
              </div>
            ))}
          </div>
        </div>
      )}

      {(info.length > 0 || policies.length > 0) && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50/60 p-5">
          <p className="mb-2 flex items-center gap-2 text-lg font-bold"><Info className="size-5 text-amber-700" /> {t('Important info')}</p>
          <ul className="list-disc space-y-1 pl-6 text-sm">{info.map((x) => <li key={x}>{x}</li>)}{policies.map((x) => <li key={x}>{x}</li>)}</ul>
        </div>
      )}

      {faqs.length > 0 && (
        <div className="rounded-2xl border border-line bg-white p-5">
          <p className="mb-2 text-lg font-bold">{t('Frequently asked questions')}</p>
          {faqs.map((f) => <details key={f.question} className="border-b border-line py-3 text-sm last:border-0"><summary className="cursor-pointer font-semibold">{f.question}</summary><p className="mt-1 whitespace-pre-line text-muted">{f.answer}</p></details>)}
        </div>
      )}
    </div>
  )
}

/** The same visa from several agencies, side by side: price at your level, processing, express, documents, answer time, SLA and rating. */
function CompareAgencies({ r, hidden, hiddenText, bookLabel, onClose, onBook }: { r: VisaResult; hidden: boolean; hiddenText: string; bookLabel: string; onClose: () => void; onBook: (o: ProductOffer) => void }) {
  const { t, tc } = useT()
  const fxv = useFxValue()
  const oneCurrency = new Set(r.offers.map((o) => o.currency)).size === 1
  const cmp = (o: ProductOffer) => (oneCurrency ? o.price ?? null : fxv(o.price, o.currency))
  const offers = [...r.offers].sort((x, y) => (cmp(x) ?? 1e15) - (cmp(y) ?? 1e15))
  const best = <T,>(pick: (o: ProductOffer) => T | null | undefined, lowest = true) => {
    const vals = offers.map(pick).filter((x): x is T => x != null)
    if (vals.length < 2) return null
    return vals.reduce((a, b) => ((lowest ? b < a : b > a) ? b : a))
  }
  const cheapest = best((o) => cmp(o)), fastest = best((o) => o.visa?.processingDays), fewest = best((o) => o.visa?.mandatoryDocs), topSla = best((o) => o.trust?.slaScore, false), quickest = best((o) => o.trust?.medianResponseMinutes)
  const chip = (on: boolean, text: string) => on ? <span className="ml-1 rounded-full bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold whitespace-nowrap text-emerald-800">{text}</span> : null
  const mins = (m?: number | null) => m == null ? '—' : m < 60 ? t('{n} min', { n: m }) : m < 1440 ? t('{n} h', { n: Math.round(m / 60) }) : t('{n} d', { n: Math.round(m / 1440) })
  return (
    <Modal open onClose={onClose} title={`${t('Compare agencies')} · ${tc(r.title)}`} size="xl">
      <p className="-mt-1 mb-3 text-xs text-muted">{t('Same visa ({details}) from {n} agencies.', { details: `${r.visa?.visaType ?? ''}, ${t('{entry} entry', { entry: r.visa?.entry ?? '' })}${r.visa?.stayDays ? `, ${t('{n} days', { n: r.visa.stayDays })}` : ''}`, n: offers.length })} {t("Prices are per adult at your level, in each agency's currency; \"Lowest\" uses your own exchange rates.")}</p>
      <div className="overflow-x-auto">
        <table className="table">
          <thead><tr><th>{t('Agency')}</th><th className="text-right">{t('Price / adult')}</th><th>{t('Processing')}</th><th>{t('Documents')}</th><th>{t('Service record')}</th></tr></thead>
          <tbody>
            {offers.map((o) => (
              <tr key={o.inventoryId}>
                <td><p className="flex items-center gap-1 font-semibold text-ink">{o.sellerName ?? t('Agency')}{o.trust?.verified && <ShieldCheck className="size-3.5 text-emerald-600" aria-label={t('Verified')} />}</p>
                  {!!o.trust?.badges.length && <p className="text-xs sm:text-[11px] text-muted">{o.trust.badges.join(' · ')}</p>}</td>
                <td className="text-right whitespace-nowrap">{hidden || o.price == null ? <span className="inline-flex items-center gap-1 text-xs text-muted"><Lock className="size-3" />{hiddenText}</span> : <><b>{money(o.price, o.currency)}</b>{chip(cmp(o) != null && cmp(o) === cheapest, t('Lowest'))}<Fx amount={o.price} currency={o.currency} className="block text-[11px] text-muted" /></>}
                  <div className="mt-1.5"><Button size="sm" onClick={() => onBook(o)}>{bookLabel}</Button><span className="mt-0.5 block text-xs sm:text-[10px] text-muted">{o.label}</span></div></td>
                <td className="whitespace-nowrap">{o.visa ? <>{t('{n} working days', { n: o.visa.processingDays })}{chip(o.visa.processingDays === fastest, t('Fastest'))}{o.visa.express && <span className="block text-xs sm:text-[11px] text-accent"><Zap className="inline size-3" /> {t('Express {days}', { days: daysText(o.visa.expressDays, t) })}</span>}</> : '—'}</td>
                <td title={o.visa?.documents.join('\n')}>{o.visa ? <>{t('{n} required', { n: o.visa.mandatoryDocs })}{chip(o.visa.mandatoryDocs === fewest, t('Fewest'))}<span className="block max-w-48 truncate text-xs sm:text-[11px] text-muted">{o.visa.documents.filter((d) => !d.endsWith('(optional)')).join(', ')}</span></> : '—'}</td>
                <td className="text-xs whitespace-nowrap">
                  <span className="block">{t('Answers:')} {o.instant ? t('instant') : mins(o.trust?.medianResponseMinutes)}{!o.instant && chip(o.trust?.medianResponseMinutes != null && o.trust.medianResponseMinutes === quickest, t('Quickest'))}</span>
                  <span className="block">{t('SLA:')} {o.trust?.slaScore ?? t('new')}{chip(o.trust?.slaScore != null && o.trust.slaScore === topSla, t('Best'))}</span>
                  <span className="block">{o.trust?.rating != null ? <span className="inline-flex items-center gap-0.5"><Star className="size-3 fill-amber-400 text-amber-400" />{o.trust.rating.toFixed(1)} <span className="text-muted">({o.trust.ratingCount})</span></span> : <span className="text-muted">{t('No reviews yet')}</span>}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-xs sm:text-[11px] text-muted">{t("Answer time and SLA come from each agency's record on MP4 (how fast they answer requests and issue on time). The embassy decides the visa, not the agency.")}</p>
    </Modal>
  )
}
