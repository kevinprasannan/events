import { useMemo, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { ArrowLeft, Lock, Send, ShieldCheck, Star, Zap } from 'lucide-react'
import { api } from '../lib/api'
import { money, todayIso, plural } from '../lib/format'
import { Fx, useFxValue } from '../lib/fx'
import { Button, ErrorNote, Input, Modal, cx } from './ui'
import { CustomerInput, type CustomerMatch } from './CustomerLookup'
import type { ProductOffer, ProductResult, ProductResults, SearchOptions } from './ProductSearch'
import type { VisaCard } from './VisaSearch'

type VisaResult = ProductResult & { visa?: VisaCard | null }
const TYPES = ['Tourist', 'Business', 'Transit', 'Student', 'Job Seeker', 'Work', 'Medical', 'Visit family']

/**
 * Raise a visa request directly (owner): choose the country, visa type and travellers, then the agency that should handle it
 * (all agencies selling that visa side by side). It is sent like any booking request; the tracker opens for the documents.
 */
export function NewVisaRequest({ onClose, onCreated }: { onClose: () => void; onCreated: (bookingId: number) => void }) {
  const opts = useQuery({ queryKey: ['visa-options', 'agent'], queryFn: () => api.get<SearchOptions>('/search/options?category=Visa'), staleTime: 60_000 })
  const [f, setF] = useState({ country: '', type: '', adults: 1, children: 0, express: false, date: '', customer: '', phone: '', notes: '' })
  const [names, setNames] = useState<string[]>([''])
  const [step, setStep] = useState<1 | 2>(1)
  const set = (p: Partial<typeof f>) => setF((s) => ({ ...s, ...p }))
  const people = f.adults + f.children
  const setPeople = (adults: number, children: number) => {
    const n = Math.max(1, adults + children)
    setNames((x) => Array.from({ length: n }, (_, i) => x[i] ?? ''))
    set({ adults, children })
  }
  const res = useMutation({ mutationFn: () => api.post<ProductResults>('/search', { category: 'Visa', place: f.country, date: f.date || todayIso(), nights: null, quantity: people }) })
  const fxv = useFxValue()
  const matches = useMemo(() => (res.data?.results ?? []).filter((r: VisaResult) => r.visa && (!f.type || r.visa.visaType === f.type)) as VisaResult[], [res.data, f.type])
  const send = useMutation({
    mutationFn: (o: ProductOffer) => api.post<{ id: number }>('/bookings', {
      inventoryId: o.inventoryId, quantity: people, travelDate: f.date || null, customerName: f.customer || null, customerPhone: f.phone || null, notes: f.notes || null,
      payDirect: true, travellers: names.map((n) => ({ name: n.trim() })),
      rate: { optionId: 'visa', guided: false, extras: [], visa: { adults: f.adults, children: f.children, express: f.express } },
    }),
    onSuccess: (b) => onCreated(b.id),
  })
  const ready = f.country && names.every((n) => n.trim().length > 1)

  return (
    <Modal open side onClose={onClose} title="New visa request" size="xl">
      {step === 1 ? (
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); setStep(2); res.mutate() }}>
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="block sm:col-span-2"><span className="label">Country *</span>
              <select className="input" required value={f.country} onChange={(e) => set({ country: e.target.value })}>
                <option value="">Where is the traveller going?</option>{(opts.data?.places ?? []).map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
              </select></label>
            <Input label="Travel date" type="date" min={todayIso()} value={f.date} onChange={(e) => set({ date: e.target.value })} hint="Helps the agency plan" />
          </div>
          <div>
            <span className="label">Visa type</span>
            <div className="flex flex-wrap gap-1.5">
              {['', ...TYPES].map((t) => <button key={t || 'any'} type="button" onClick={() => set({ type: t })} className={cx('rounded-full border px-3 py-1 text-xs font-semibold', f.type === t ? 'border-brand bg-brand text-on-brand' : 'border-line text-muted hover:border-brand')}>{t || 'Any'}</button>)}
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-4">
            <Input label="Adults" type="number" min={1} max={20} value={f.adults} onChange={(e) => setPeople(Math.max(1, Number(e.target.value) || 1), f.children)} />
            <Input label="Children" type="number" min={0} max={20} value={f.children} onChange={(e) => setPeople(f.adults, Math.max(0, Number(e.target.value) || 0))} />
            <label className="mt-6 flex items-center gap-2 text-sm font-semibold sm:col-span-2"><input type="checkbox" className="accent-brand" checked={f.express} onChange={(e) => set({ express: e.target.checked })} /><Zap className="size-4 text-accent" /> Express service (when the agency offers it)</label>
          </div>
          <div>
            <span className="label">Traveller names (as on the passport) *</span>
            <div className="grid gap-2 sm:grid-cols-2">
              {names.map((n, i) => <input key={i} className="input" required placeholder={`${i < f.adults ? 'Adult' : 'Child'} ${i < f.adults ? i + 1 : i - f.adults + 1}: full name`} value={n} onChange={(e) => setNames((x) => x.map((v, j) => (j === i ? e.target.value : v)))} />)}
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <CustomerInput label="Your customer" value={f.customer} onChange={(v) => set({ customer: v })} placeholder="Name (optional)" onPick={(c: CustomerMatch) => set({ customer: c.name || f.customer, phone: c.phone ?? f.phone })} />
            <CustomerInput label="Customer mobile" phone value={f.phone} onChange={(v) => set({ phone: v })} placeholder="For status alerts" onPick={(c: CustomerMatch) => set({ customer: c.name || f.customer, phone: c.phone ?? f.phone })} />
            <Input label="Note for the agency" value={f.notes} onChange={(e) => set({ notes: e.target.value })} placeholder="Optional" />
          </div>
          <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={onClose}>Cancel</Button><Button type="submit" disabled={!ready}>Choose the agency</Button></div>
        </form>
      ) : (
        <div className="space-y-3">
          <button type="button" className="flex items-center gap-1 text-sm font-semibold text-brand" onClick={() => setStep(1)}><ArrowLeft className="size-4" /> Change the request</button>
          <p className="text-sm text-muted">{f.country}{f.type ? ` · ${f.type}` : ''} · {people} traveller{people === 1 ? '' : 's'}{f.express ? ' · express' : ''}. Pick the agency that should handle it.</p>
          {res.isPending ? <p className="text-sm text-muted">Finding agencies…</p> : <ErrorNote error={res.error} />}
          {res.data && !matches.length && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">No agency sells {f.type ? `a ${f.type.toLowerCase()} ` : 'a '}visa for {f.country} yet. Try another visa type, or ask MP4 support to find one.</p>}
          {matches.map((r) => {
            const one = new Set(r.offers.map((o) => o.currency)).size === 1
            const offers = [...r.offers].sort((x, y) => ((one ? x.price : fxv(x.price, x.currency)) ?? 1e15) - ((one ? y.price : fxv(y.price, y.currency)) ?? 1e15))
            return (
              <div key={r.key} className="rounded-xl border border-line">
                <p className="border-b border-line bg-paper/60 px-3 py-2 text-sm font-semibold">{r.visa?.visaType} visa · {r.visa?.entry} entry{r.visa?.stayDays ? ` · ${r.visa.stayDays} days` : ''}{r.visa?.eVisa ? ' · e-visa' : ''}</p>
                <div className="overflow-x-auto">
                  <table className="table">
                    <thead><tr><th>Agency</th><th className="text-right">Price / adult</th><th>Processing</th><th>Documents</th><th>Service record</th><th /></tr></thead>
                    <tbody>{offers.map((o) => (
                      <tr key={o.inventoryId}>
                        <td><p className="flex items-center gap-1 font-semibold">{o.sellerName ?? 'Agency'}{o.trust?.verified && <ShieldCheck className="size-3.5 text-emerald-600" aria-label="Verified" />}</p><p className="text-[11px] text-muted">{o.label}</p></td>
                        <td className="text-right whitespace-nowrap">{o.price == null ? <span className="inline-flex items-center gap-1 text-xs text-muted"><Lock className="size-3" />Hidden</span> : <><b>{money(o.price, o.currency)}</b><Fx amount={o.price} currency={o.currency} className="block text-[11px] text-muted" /></>}</td>
                        <td className="whitespace-nowrap text-sm">{o.visa ? `${o.visa.processingDays} working days` : '—'}{o.visa?.express && <span className="block text-[11px] text-accent">Express {plural(o.visa.expressDays, 'day')}</span>}{f.express && o.visa && !o.visa.express && <span className="block text-[11px] text-amber-700">No express</span>}</td>
                        <td className="text-xs">{o.visa ? `${o.visa.mandatoryDocs} required` : '—'}<span className="block max-w-56 truncate text-muted">{o.visa?.documents.filter((d) => !d.endsWith('(optional)')).join(', ')}</span></td>
                        <td className="text-xs whitespace-nowrap">SLA {o.trust?.slaScore ?? 'new'}<span className="block">{o.trust?.rating != null ? <span className="inline-flex items-center gap-0.5"><Star className="size-3 fill-amber-400 text-amber-400" />{o.trust.rating.toFixed(1)} ({o.trust.ratingCount})</span> : 'No reviews yet'}</span></td>
                        <td><Button size="sm" loading={send.isPending && send.variables?.inventoryId === o.inventoryId} disabled={send.isPending} onClick={() => send.mutate(o)}><Send className="size-3.5" /> Send request</Button></td>
                      </tr>
                    ))}</tbody>
                  </table>
                </div>
              </div>
            )
          })}
          <ErrorNote error={send.error} />
          <p className="text-[11px] text-muted">The request goes to the agency you pick, like a booking request: they accept it and you upload the documents in the visa tracker. The embassy decides the visa, not the agency.</p>
        </div>
      )}
    </Modal>
  )
}
