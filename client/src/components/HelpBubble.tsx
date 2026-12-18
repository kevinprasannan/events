// Help bubble on the public website (owner, 30 Nov 2026: RAG for support free-text replies, incl. website visitors): a visitor types a
// question and gets an answer at once from MP4's public help (website pages, articles marked "Everyone"), with what it used and 👍 / 👎.
// Bottom-left (WhatsApp and back-to-top are bottom-right). In the visitor's language for the screen texts (t()).
import { useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { MessageCircleQuestion, Send, ThumbsDown, ThumbsUp, X } from 'lucide-react'
import { api } from '../lib/api'
import { useT } from '../lib/i18n'
import { brandName } from '../lib/brand'

export interface ChatProductCard { id: number; title: string; category: string; place?: string | null; price?: number | null; currency: string; unit: string; image?: string | null; seller?: string | null; link: string; instant: boolean }
interface Answer { answer: string; confident: boolean; sources: { title: string }[]; questionId: number; products?: ChatProductCard[] }

/** Listing cards under a chat answer (title, place, "from" price, open link). */
export function ChatProducts({ items, base = '', label }: { items?: ChatProductCard[]; base?: string; label: string }) {
  if (!items?.length) return null
  return (
    <div className="grid gap-1.5" data-chat-products>
      {items.map((p) => (
        <a key={p.id} href={base + p.link} className="flex items-center gap-2 rounded-xl border border-line bg-white p-1.5 text-start hover:border-brand/50 dark:bg-white/5" data-chat-product={p.id}>
          {p.image ? <img src={p.image} alt="" className="size-11 shrink-0 rounded-lg object-cover" /> : <span className="grid size-11 shrink-0 place-items-center rounded-lg bg-brand/10 text-xs font-bold text-brand">{p.category.slice(0, 3)}</span>}
          <span className="min-w-0 flex-1"><span className="line-clamp-1 text-xs font-semibold">{p.title}</span><span className="block text-[11px] text-muted">{[p.category, p.place, p.seller].filter(Boolean).join(' · ')}</span>
            {p.price != null && p.price > 0 && <span className="block text-[11px] font-semibold">{p.currency} {Math.round(p.price).toLocaleString()} / {p.unit}</span>}</span>
          <span className="shrink-0 text-[11px] font-semibold text-brand">{label}</span>
        </a>
      ))}
    </div>
  )
}

export function HelpBubble() {
  const { t } = useT()
  const on = useQuery({ queryKey: ['support-ai-on'], queryFn: () => api.get<{ on: boolean }>('/public/support-ai/on'), staleTime: 5 * 60_000, retry: false }).data?.on
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [log, setLog] = useState<{ q: string; a?: Answer; error?: string }[]>([])
  const [rated, setRated] = useState<Record<number, boolean>>({})
  const ask = useMutation({
    mutationFn: (q: string) => api.post<Answer>('/public/support-ai/ask', { question: q }),
    onSuccess: (a, q) => setLog((l) => l.map((x) => (x.q === q && !x.a ? { ...x, a } : x))),
    onError: (e: Error, q) => setLog((l) => l.map((x) => (x.q === q && !x.a ? { ...x, error: e.message } : x))),
  })
  const rate = (id: number, helpful: boolean) => { setRated({ ...rated, [id]: helpful }); void api.post(`/public/support-ai/rate/${id}?helpful=${helpful}`).catch(() => undefined) }
  const prof = useQuery({ queryKey: ['public-assistant-profile'], queryFn: () => api.get<{ name: string; subtitle: string; image?: string | null }>('/public/assistant-profile'), staleTime: 10 * 60_000 }).data
  if (!on) return null
  const send = () => { const q = text.trim(); if (!q || ask.isPending) return; setLog((l) => [...l, { q }]); setText(''); ask.mutate(q) }
  return (
    <>
      {!open && (
        <button type="button" onClick={() => setOpen(true)} data-help-bubble
          data-float className="fixed bottom-4 left-4 z-40 flex items-center gap-2 rounded-full bg-brand px-4 py-3 max-sm:p-2 text-sm font-semibold text-on-brand shadow-lg transition hover:scale-105 print:hidden">
          {prof?.image ? <img src={prof.image} alt="" className="size-7 max-sm:size-9 shrink-0 rounded-full bg-white object-cover object-top ring-2 ring-white/70" data-help-avatar /> : <MessageCircleQuestion className="size-5" />} <span className="max-sm:sr-only">{prof?.name ? `${t('Ask')} ${prof.name}` : t('Ask a question')}</span>
        </button>
      )}
      {open && (
        <div role="dialog" aria-label={t('Help')} data-help-panel
          className="fixed bottom-4 left-4 z-50 flex max-h-[75dvh] w-[min(24rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-2xl border border-line bg-white shadow-2xl print:hidden dark:bg-[#071d2e]">
          <div className="flex items-center justify-between bg-brand px-4 py-3 text-on-brand">
            <div className="flex min-w-0 items-center gap-2">
              {prof?.image && <img src={prof.image} alt="" className="size-9 shrink-0 rounded-full bg-white object-cover object-top ring-2 ring-white/70" />}
              <div className="min-w-0"><p className="font-semibold">{prof?.name ?? t('How can we help?')}</p>{prof?.name && <p className="text-[11px] opacity-80">{t('How can we help?')}</p>}</div>
            </div>
            <button type="button" aria-label={t('Close')} onClick={() => setOpen(false)} className="rounded p-1 hover:bg-white/15"><X className="size-4" /></button>
          </div>
          <div className="flex-1 space-y-3 overflow-y-auto p-3 text-sm">
            {log.length === 0 && <p className="text-muted">{t('Ask about {brand}: how it works, joining as an agent, products, plans, security. Answers come from our help pages.', { brand: brandName() })}</p>}
            {log.map((x, i) => (
              <div key={i} className="space-y-1.5">
                <p className="ms-8 rounded-2xl rounded-ee-sm bg-brand/10 px-3 py-2">{x.q}</p>
                {x.a ? (
                  <div className="me-6 space-y-1 rounded-2xl rounded-es-sm bg-paper px-3 py-2 dark:bg-white/5" data-help-answer={x.a.confident ? 'confident' : 'unsure'}>
                    <p className="whitespace-pre-line">{x.a.answer}</p>
                    <ChatProducts items={x.a.products} label={t('View')} />
                    {x.a.sources.length > 0 && <p className="text-xs text-muted">{t('From our help')}: {x.a.sources.map((s) => s.title).join(' · ')}</p>}
                    <div className="flex items-center gap-2 pt-1 text-xs text-muted">
                      {rated[x.a.questionId] === undefined ? <>
                        <span>{t('Helpful?')}</span>
                        <button type="button" aria-label={t('Yes')} onClick={() => rate(x.a!.questionId, true)} className="rounded p-1 hover:bg-black/5"><ThumbsUp className="size-3.5" /></button>
                        <button type="button" aria-label={t('No')} onClick={() => rate(x.a!.questionId, false)} className="rounded p-1 hover:bg-black/5"><ThumbsDown className="size-3.5" /></button>
                      </> : <span>{t('Thank you!')}</span>}
                    </div>
                  </div>
                ) : x.error ? <p className="me-6 rounded-2xl bg-amber-50 px-3 py-2 text-amber-900">{x.error}</p> : <p className="me-6 animate-pulse text-muted">{t('Looking in our help…')}</p>}
              </div>
            ))}
          </div>
          <form className="flex gap-2 border-t border-line p-2" onSubmit={(e) => { e.preventDefault(); send() }}>
            <input className="input min-w-0 flex-1" maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} placeholder={t('Type your question')} data-help-input />
            <button type="submit" aria-label={t('Send')} disabled={!text.trim() || ask.isPending} className="rounded-xl bg-brand px-3 text-on-brand disabled:opacity-40" data-help-send><Send className="size-4" /></button>
          </form>
          <p className="px-3 pb-2 text-[11px] text-muted">{t('Answers are written by AI from our help pages and may not cover everything. For anything else, use the contact form or WhatsApp.')}</p>
        </div>
      )}
    </>
  )
}
