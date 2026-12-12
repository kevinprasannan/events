// The chat on an agency's website (owner, 30 Nov 2026: "customer portal chat: all the packages, activities, offline content, need to get
// buy"): a traveller asks; the answer comes from the agency's own FAQ, about / contact and its matching listings, shown as cards that open
// the website's own booking page; "Send an enquiry" opens the enquiry form. In the agency's colour; screen texts translated (t()).
// Add-on (same day: "setting or add-on cost ... check availability, enquire through chat, some booking check"): shown only while the
// agency's chat add-on is on (GET /sites/{slug}/chat/on); each card can check a date; an enquiry form and "Check my booking" inside the chat;
// mode "enquiry" (the agency's free conversations used and its wallet empty) = only the enquiry form.
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery } from '@tanstack/react-query'
import { CalendarCheck, MessageCircleQuestion, Search, Send, X } from 'lucide-react'
import { api } from '../lib/api'
import { useT } from '../lib/i18n'
import type { ChatProductCard } from './HelpBubble'

interface Answer { answer: string; confident: boolean; products?: ChatProductCard[] }
interface ChatOn { on: boolean; mode: 'full' | 'enquiry' | 'off'; availability: boolean; enquiry: boolean; bookingCheck: boolean }
interface Avail { available: boolean; message: string; total?: number | null; unitPrice?: number | null; currency?: string | null }
interface BookingInfo { reference: string; product: string; travelDate?: string | null; quantity: number; status: string; paid: boolean; voucherLink?: string | null; total: number; currency: string }

const field = 'w-full min-w-0 rounded-lg border border-gray-200 px-2.5 py-1.5 text-sm'
const today = () => new Date().toISOString().slice(0, 10)

export function SiteChat({ slug, base, brand, color }: { slug: string; base: string; brand: string; color?: string }) {
  const { t } = useT()
  const status = useQuery({ queryKey: ['site-chat-on', slug], queryFn: () => api.get<ChatOn>(`/sites/${slug}/chat/on`), staleTime: 60_000, retry: false })
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [panel, setPanel] = useState<'chat' | 'enquiry' | 'booking'>('chat')
  const [enquiryFor, setEnquiryFor] = useState<ChatProductCard | null>(null)
  const [log, setLog] = useState<{ q: string; a?: Answer; error?: string }[]>([])
  const [forcedEnquiry, setForcedEnquiry] = useState(false)
  const ask = useMutation({
    mutationFn: (q: string) => api.post<Answer>(`/sites/${slug}/chat`, { question: q }),
    onSuccess: (a, q) => setLog((l) => l.map((x) => (x.q === q && !x.a ? { ...x, a } : x))),
    onError: (e: Error & { status?: number }, q) => {
      if (e.status === 402) { setForcedEnquiry(true); setPanel('enquiry') }
      setLog((l) => l.map((x) => (x.q === q && !x.a ? { ...x, error: e.message } : x)))
    },
  })
  const on = status.data
  if (!on?.on) return null
  const enquiryOnly = on.mode === 'enquiry' || forcedEnquiry
  const send = (q: string) => { q = q.trim(); if (!q || ask.isPending) return; setLog((l) => [...l, { q }]); setText(''); ask.mutate(q) }
  const bg = { backgroundColor: color ?? 'var(--pc, #124e78)' }
  const suggestions = [t('Show me your holiday packages'), t('What activities do you have?'), t('How do I pay?'), t('How can I contact you?')]
  const view = enquiryOnly ? 'enquiry' : panel
  const startEnquiry = (p?: ChatProductCard) => { setEnquiryFor(p ?? null); setPanel('enquiry') }
  return (
    <>
      {!open && (
        <button type="button" onClick={() => setOpen(true)} data-site-chat style={bg}
          className="fixed bottom-4 left-4 z-40 flex items-center gap-2 rounded-full px-4 py-3 text-sm font-semibold text-white shadow-lg transition hover:scale-105 print:hidden">
          <MessageCircleQuestion className="size-5" /> {t('Chat with us')}
        </button>
      )}
      {open && (
        <div role="dialog" aria-label={t('Chat with us')} data-site-chat-panel data-site-chat-mode={enquiryOnly ? 'enquiry' : 'full'}
          className="fixed bottom-4 left-4 z-50 flex max-h-[80dvh] w-[min(24rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-2xl border border-black/10 bg-white text-gray-900 shadow-2xl print:hidden">
          <div className="flex items-center justify-between px-4 py-3 text-white" style={bg}>
            <p className="font-semibold">{brand}</p>
            <button type="button" aria-label={t('Close')} onClick={() => setOpen(false)} className="rounded p-1 hover:bg-white/15"><X className="size-4" /></button>
          </div>
          {!enquiryOnly && (on.enquiry || on.bookingCheck) && (
            <div className="flex gap-1 border-b border-gray-100 px-2 py-1.5 text-xs">
              {(['chat', ...(on.enquiry ? ['enquiry'] : []), ...(on.bookingCheck ? ['booking'] : [])] as const).map((k) => (
                <button key={k} type="button" onClick={() => { setPanel(k as typeof panel); if (k === 'enquiry') setEnquiryFor(null) }} data-site-chat-tab={k}
                  className={`rounded-full px-2.5 py-1 font-semibold ${view === k ? 'text-white' : 'text-gray-600 hover:bg-gray-100'}`} style={view === k ? bg : undefined}>
                  {k === 'chat' ? t('Ask') : k === 'enquiry' ? t('Send an enquiry') : t('Check my booking')}
                </button>
              ))}
            </div>
          )}
          {view === 'chat' && (
            <>
              <div className="flex-1 space-y-3 overflow-y-auto p-3 text-sm">
                {log.length === 0 && (
                  <div className="space-y-2">
                    <p className="text-gray-600">{t('Hello! Ask about our packages, activities, prices or how to book.')}</p>
                    <div className="flex flex-wrap gap-1.5">{suggestions.map((s) => <button key={s} type="button" onClick={() => send(s)} className="rounded-full border border-gray-200 px-2.5 py-1 text-xs hover:border-gray-400">{s}</button>)}</div>
                  </div>
                )}
                {log.map((x, i) => (
                  <div key={i} className="space-y-1.5">
                    <p className="ms-8 rounded-2xl rounded-ee-sm bg-gray-100 px-3 py-2">{x.q}</p>
                    {x.a ? (
                      <div className="me-4 space-y-2 rounded-2xl rounded-es-sm border border-gray-100 px-3 py-2" data-site-chat-answer>
                        <p className="whitespace-pre-line">{x.a.answer}</p>
                        {!!x.a.products?.length && (
                          <div className="grid gap-1.5" data-site-chat-products>
                            {x.a.products.map((p) => <ProductCard key={p.id} p={p} slug={slug} base={base} bg={bg} availability={on.availability} enquiry={on.enquiry}
                              onOpen={() => setOpen(false)} onEnquire={() => startEnquiry(p)} />)}
                          </div>
                        )}
                        {!x.a.confident && on.enquiry && <button type="button" onClick={() => startEnquiry()} className="text-xs font-semibold underline">{t('Send an enquiry')}</button>}
                      </div>
                    ) : x.error ? <p className="rounded-2xl bg-amber-50 px-3 py-2 text-amber-900">{x.error}</p> : <p className="animate-pulse text-gray-500">{t('Typing…')}</p>}
                  </div>
                ))}
              </div>
              <form className="flex gap-2 border-t border-gray-100 p-2" onSubmit={(e) => { e.preventDefault(); send(text) }}>
                <input className="min-w-0 flex-1 rounded-xl border border-gray-200 px-3 py-2 text-sm" maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} placeholder={t('Type your question')} data-site-chat-input />
                <button type="submit" aria-label={t('Send')} disabled={!text.trim() || ask.isPending} style={bg} className="rounded-xl px-3 text-white disabled:opacity-40"><Send className="size-4" /></button>
              </form>
              <p className="px-3 pb-2 text-[11px] text-gray-500">{t('Answers are written by AI from our own information. For anything else, send us an enquiry.')}</p>
            </>
          )}
          {view === 'enquiry' && <EnquiryForm slug={slug} bg={bg} product={enquiryFor} note={enquiryOnly ? t('Leave your details and we will get back to you shortly.') : null} onDone={() => { if (!enquiryOnly) setPanel('chat') }} />}
          {view === 'booking' && <BookingCheck slug={slug} bg={bg} />}
        </div>
      )}
    </>
  )
}

function ProductCard({ p, slug, base, bg, availability, enquiry, onOpen, onEnquire }: {
  p: ChatProductCard; slug: string; base: string; bg: React.CSSProperties; availability: boolean; enquiry: boolean; onOpen: () => void; onEnquire: () => void
}) {
  const { t } = useT()
  const [check, setCheck] = useState(false)
  const [date, setDate] = useState(today())
  const [qty, setQty] = useState(2)
  const avail = useMutation({ mutationFn: () => api.post<Avail>(`/sites/${slug}/chat/availability`, { itemId: p.id, date, quantity: qty }) })
  return (
    <div className="rounded-xl border border-gray-200 p-1.5" data-site-chat-product={p.id}>
      <Link to={`${base}/${p.link}`} onClick={onOpen} className="flex items-center gap-2" data-site-chat-product-link>
        {p.image ? <img src={p.image} alt="" className="size-12 shrink-0 rounded-lg object-cover" /> : <span className="grid size-12 shrink-0 place-items-center rounded-lg bg-gray-100 text-xs font-bold">{p.category.slice(0, 3)}</span>}
        <span className="min-w-0 flex-1"><span className="line-clamp-2 text-xs font-semibold">{p.title}</span>
          <span className="block text-[11px] text-gray-500">{[p.category, p.place].filter(Boolean).join(' · ')}</span>
          {p.price != null && p.price > 0 && <span className="block text-[11px] font-semibold">{t('from')} {p.currency} {Math.round(p.price).toLocaleString()}</span>}</span>
        <span className="shrink-0 rounded-full px-2 py-1 text-[11px] font-semibold text-white" style={bg}>{t('View & book')}</span>
      </Link>
      {(availability || enquiry) && (
        <div className="mt-1 flex gap-3 ps-14 text-[11px] font-semibold">
          {availability && <button type="button" onClick={() => setCheck((c) => !c)} className="inline-flex items-center gap-1 underline" data-site-chat-check><CalendarCheck className="size-3" /> {t('Check availability')}</button>}
          {enquiry && <button type="button" onClick={onEnquire} className="underline">{t('Enquire')}</button>}
        </div>
      )}
      {check && (
        <form className="mt-1.5 space-y-1.5 ps-14" onSubmit={(e) => { e.preventDefault(); avail.mutate() }}>
          <div className="flex gap-1.5">
            <input type="date" min={today()} value={date} onChange={(e) => setDate(e.target.value)} className={field} aria-label={t('Date')} data-site-chat-date />
            <input type="number" min={1} max={50} value={qty} onChange={(e) => setQty(Math.max(1, Number(e.target.value) || 1))} className={`${field} w-16`} aria-label={t('Travellers')} />
          </div>
          <button type="submit" disabled={avail.isPending} className="rounded-lg px-2.5 py-1 text-xs font-semibold text-white disabled:opacity-50" style={bg}>{avail.isPending ? t('Checking…') : t('Check')}</button>
          {avail.data && (
            <p className={`rounded-lg px-2 py-1.5 text-xs ${avail.data.available ? 'bg-green-50 text-green-900' : 'bg-amber-50 text-amber-900'}`} data-site-chat-avail={avail.data.available ? 'yes' : 'no'}>
              {avail.data.available ? '✓ ' : ''}{avail.data.message}
              {avail.data.total != null && <> {t('Total')}: <b>{avail.data.currency} {Math.round(avail.data.total).toLocaleString()}</b></>}
            </p>
          )}
          {avail.error && <p className="text-xs text-amber-900">{(avail.error as Error).message}</p>}
        </form>
      )}
    </div>
  )
}

function EnquiryForm({ slug, bg, product, note, onDone }: { slug: string; bg: React.CSSProperties; product: ChatProductCard | null; note: string | null; onDone: () => void }) {
  const { t } = useT()
  const [f, setF] = useState({ name: '', phone: '', email: '', travelDate: '', pax: '', message: '' })
  const save = useMutation({
    mutationFn: () => api.post<{ message: string }>(`/sites/${slug}/enquiry`, {
      name: f.name, phone: f.phone || null, email: f.email || null, destination: product?.place ?? null, travelDate: f.travelDate || null,
      pax: f.pax ? Number(f.pax) : null, message: [product ? `${t('About')}: ${product.title}` : null, f.message].filter(Boolean).join('\n') || null, inventoryId: product?.id ?? null,
    }),
  })
  if (save.isSuccess) return (
    <div className="space-y-2 p-4 text-sm" data-site-chat-enquiry-sent>
      <p className="rounded-xl bg-green-50 px-3 py-2 text-green-900">{save.data?.message ?? t('Thank you! We will contact you shortly.')}</p>
      <button type="button" onClick={onDone} className="text-xs font-semibold underline">{t('Back to the chat')}</button>
    </div>
  )
  return (
    <form className="flex-1 space-y-2 overflow-y-auto p-3 text-sm" onSubmit={(e) => { e.preventDefault(); save.mutate() }} data-site-chat-enquiry>
      {note && <p className="rounded-lg bg-gray-50 px-2.5 py-2 text-xs text-gray-600">{note}</p>}
      {product && <p className="text-xs text-gray-600">{t('About')}: <b>{product.title}</b></p>}
      <input className={field} required maxLength={120} placeholder={t('Your name')} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} data-site-chat-enq-name />
      <div className="flex gap-1.5">
        <input className={field} type="tel" maxLength={20} placeholder={t('Mobile')} value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} dir="ltr" data-site-chat-enq-phone />
        <input className={field} type="email" maxLength={150} placeholder={t('Email')} value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} dir="ltr" />
      </div>
      <div className="flex gap-1.5">
        <input className={field} type="date" min={today()} value={f.travelDate} onChange={(e) => setF({ ...f, travelDate: e.target.value })} aria-label={t('Travel date')} />
        <input className={`${field} w-24`} type="number" min={1} max={500} placeholder={t('Travellers')} value={f.pax} onChange={(e) => setF({ ...f, pax: e.target.value })} />
      </div>
      <textarea className={field} rows={3} maxLength={2000} placeholder={t('What would you like?')} value={f.message} onChange={(e) => setF({ ...f, message: e.target.value })} />
      {save.error && <p className="text-xs text-amber-900">{(save.error as Error).message}</p>}
      <button type="submit" disabled={save.isPending || (!f.phone.trim() && !f.email.trim())} className="w-full rounded-xl px-3 py-2 text-sm font-semibold text-white disabled:opacity-40" style={bg} data-site-chat-enq-send>
        {t('Send enquiry')}
      </button>
      {!f.phone.trim() && !f.email.trim() && <p className="text-[11px] text-gray-500">{t('Give a mobile or an email so we can reply.')}</p>}
    </form>
  )
}

function BookingCheck({ slug, bg }: { slug: string; bg: React.CSSProperties }) {
  const { t } = useT()
  const [ref, setRef] = useState('')
  const [contact, setContact] = useState('')
  const look = useMutation({ mutationFn: () => api.post<BookingInfo>(`/sites/${slug}/chat/booking`, { reference: ref, contact }) })
  const b = look.data
  const statusText = (x: string) => ({ Confirmed: t('Confirmed'), Cancelled: t('Cancelled'), 'Cancellation requested': t('Cancellation requested'), 'Not confirmed': t('Not confirmed'), 'Waiting for confirmation': t('Waiting for confirmation') } as Record<string, string>)[x] ?? x
  return (
    <form className="flex-1 space-y-2 overflow-y-auto p-3 text-sm" onSubmit={(e) => { e.preventDefault(); look.mutate() }} data-site-chat-booking>
      <p className="text-xs text-gray-600">{t('Enter your booking reference and the mobile or email you booked with.')}</p>
      <input className={field} required maxLength={40} placeholder={t('Booking reference')} value={ref} onChange={(e) => setRef(e.target.value)} dir="ltr" data-site-chat-ref />
      <input className={field} required maxLength={150} placeholder={t('Mobile or email')} value={contact} onChange={(e) => setContact(e.target.value)} dir="ltr" data-site-chat-contact />
      <button type="submit" disabled={look.isPending} className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-sm font-semibold text-white disabled:opacity-40" style={bg}>
        <Search className="size-4" /> {t('Check my booking')}
      </button>
      {look.error && <p className="rounded-lg bg-amber-50 px-2.5 py-2 text-xs text-amber-900">{(look.error as Error).message}</p>}
      {b && (
        <div className="space-y-1 rounded-xl border border-gray-200 p-2.5 text-xs" data-site-chat-booking-result>
          <p className="text-sm font-semibold">{b.product}</p>
          <p>{t('Reference')}: <b dir="ltr">{b.reference}</b></p>
          <p>{t('Status')}: <b data-site-chat-booking-status>{statusText(b.status)}</b>{b.paid ? ` · ${t('Paid')}` : ''}</p>
          {b.travelDate && <p>{t('Travel date')}: {new Date(b.travelDate).toLocaleDateString()}</p>}
          <p>{t('Travellers')}: {b.quantity} · {t('Total')}: {b.currency} {Math.round(b.total).toLocaleString()}</p>
          {b.voucherLink && <a href={b.voucherLink} target="_blank" rel="noreferrer" className="inline-block pt-1 font-semibold underline">{t('Open your voucher')}</a>}
        </div>
      )}
    </form>
  )
}
