// A shared brochure (27 Nov 2026): /b/{token}, no login, the agency's branding only. Print / save as PDF, share on WhatsApp, and an
// enquiry form that becomes a CRM lead for the agency. ?print=1 opens the print window at once ("PDF" button in the editor).
import { useEffect, useState } from 'react'
import { useParams, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery } from '@tanstack/react-query'
import { MessageCircle, Printer, Send, Share2 } from 'lucide-react'
import { api } from '../../lib/api'
import { ErrorNote, Spinner } from '../../components/ui'
import { BrochureDoc, type BrochureView } from '../../components/BrochureDoc'
import { useT } from '../../lib/i18n'

export default function PublicBrochure() {
  const { token = '' } = useParams()
  const [sp] = useSearchParams()
  const { t } = useT()
  const q = useQuery({ queryKey: ['public-brochure', token], queryFn: () => api.get<BrochureView>(`/public/brochures/${encodeURIComponent(token)}`), retry: false, staleTime: Infinity })
  const v = q.data
  useEffect(() => { if (v) document.title = `${v.title} | ${v.brand.name}` }, [v])
  useEffect(() => {
    if (!v || sp.get('print') !== '1') return
    // Let the pictures load before the print window opens.
    const timer = setTimeout(() => window.print(), 1200)
    return () => clearTimeout(timer)
  }, [v, sp])
  const [open, setOpen] = useState(false)
  if (q.isLoading) return <Spinner />
  if (!v) return <div className="mx-auto max-w-md p-6"><ErrorNote error={q.error} /></div>
  const link = window.location.href.split('?')[0]
  const tel = v.brand.phone?.replace(/[^\d+]/g, '')
  return (
    <div className="min-h-screen bg-paper px-3 py-6 print:bg-white print:p-0" data-public-brochure>
      <div className="bro-noprint sticky top-2 z-20 mx-auto mb-4 flex max-w-[820px] flex-wrap items-center gap-2 rounded-2xl bg-white/95 p-2 shadow-card backdrop-blur">
        <span className="min-w-0 flex-1 truncate px-2 text-sm font-semibold">{v.brand.name}</span>
        <button type="button" onClick={() => setOpen(true)} className="flex items-center gap-1.5 rounded-xl px-3 py-2 text-sm font-semibold text-white" style={{ background: v.theme }} data-bro-enquire><Send className="size-4" /> {t('Enquire')}</button>
        {tel && <a href={`https://wa.me/${tel.replace('+', '')}?text=${encodeURIComponent(`Hello, I'm interested in "${v.title}" (${link})`)}`} target="_blank" rel="noreferrer" className="flex items-center gap-1.5 rounded-xl border border-line px-3 py-2 text-sm font-semibold"><MessageCircle className="size-4" /> WhatsApp</a>}
        <a href={`https://wa.me/?text=${encodeURIComponent(`${v.title}\n${link}`)}`} target="_blank" rel="noreferrer" className="flex items-center gap-1.5 rounded-xl border border-line px-3 py-2 text-sm font-semibold" aria-label={t('Share')}><Share2 className="size-4" /></a>
        <button type="button" onClick={() => window.print()} className="flex items-center gap-1.5 rounded-xl border border-line px-3 py-2 text-sm font-semibold"><Printer className="size-4" /> PDF</button>
      </div>
      <BrochureDoc v={{ ...v, link }} />
      {open && <EnquiryForm token={token} v={v} onClose={() => setOpen(false)} />}
    </div>
  )
}

function EnquiryForm({ token, v, onClose }: { token: string; v: BrochureView; onClose: () => void }) {
  const { t, tc } = useT()
  const [f, setF] = useState({ name: '', phone: '', email: '', inventoryId: v.items[0]?.id ?? null as number | null, travelDate: '', pax: '', message: '' })
  const send = useMutation({ mutationFn: () => api.post<{ message: string }>(`/public/brochures/${encodeURIComponent(token)}/enquiry`, {
    name: f.name, phone: f.phone || null, email: f.email || null, inventoryId: f.inventoryId, travelDate: f.travelDate || null, pax: Number(f.pax) || null, message: f.message || null,
  }) })
  return (
    <div className="bro-noprint fixed inset-0 z-50 grid place-items-center bg-black/50 p-3" role="dialog" aria-modal="true" aria-label={t('Send an enquiry')} onClick={onClose}>
      <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-float" onClick={(e) => e.stopPropagation()} data-bro-enquiry-form>
        {send.isSuccess ? (
          <div className="space-y-3 text-center"><p className="text-lg font-bold">{t('Thank you!')}</p><p className="text-sm text-muted">{send.data?.message ? tc(send.data.message) : t('{name} will contact you soon.', { name: v.brand.name })}</p>
            <button type="button" onClick={onClose} className="rounded-xl border border-line px-4 py-2 text-sm font-semibold">{t('Close')}</button></div>
        ) : (
          <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); send.mutate() }}>
            <p className="text-lg font-bold">{t('Ask {name}', { name: v.brand.name })}</p>
            {v.items.length > 1 && (
              <label className="block text-sm"><span className="label">{t('Trip')}</span>
                <select className="input" value={f.inventoryId ?? ''} onChange={(e) => setF({ ...f, inventoryId: Number(e.target.value) })}>{v.items.map((x) => <option key={x.id} value={x.id}>{tc(x.title)}</option>)}</select></label>
            )}
            <label className="block text-sm"><span className="label">{t('Your name')}</span><input className="input" required maxLength={120} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
            <div className="grid grid-cols-2 gap-2">
              <label className="block text-sm"><span className="label">{t('Mobile')}</span><input className="input" type="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></label>
              <label className="block text-sm"><span className="label">{t('Email')}</span><input className="input" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></label>
              <label className="block text-sm"><span className="label">{t('Travel date')}</span><input className="input" type="date" value={f.travelDate} onChange={(e) => setF({ ...f, travelDate: e.target.value })} /></label>
              <label className="block text-sm"><span className="label">{t('Travellers')}</span><input className="input" type="number" min={1} value={f.pax} onChange={(e) => setF({ ...f, pax: e.target.value })} /></label>
            </div>
            <label className="block text-sm"><span className="label">{t('Message')}</span><textarea className="input" rows={3} maxLength={1500} value={f.message} onChange={(e) => setF({ ...f, message: e.target.value })} /></label>
            <ErrorNote error={send.error} />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={onClose} className="rounded-xl border border-line px-4 py-2 text-sm font-semibold">{t('Cancel')}</button>
              <button type="submit" disabled={send.isPending} className="rounded-xl px-4 py-2 text-sm font-semibold text-white" style={{ background: v.theme }}>{send.isPending ? t('Sending…') : t('Send enquiry')}</button>
            </div>
          </form>
        )}
      </div>
    </div>
  )
}
