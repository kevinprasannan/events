// The admin's own chat (owner, 30 Nov 2026: "admin level small chat support"): a small button on admin screens; ask how-to questions (MP4's
// help incl. admin articles), live figures ("bookings today", "new agencies this week", "open tickets", "failed payments") and find agencies
// or listings. Figures and finding come straight from the database; the rest from the help.
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation } from '@tanstack/react-query'
import { Bot, Send, X } from 'lucide-react'
import { api } from '../lib/api'
import type { ChatProductCard } from './HelpBubble'

interface Reply { text: string; links: { label: string; url: string }[]; products: ChatProductCard[]; ai: boolean }
const SUGGEST = ['Bookings today', 'New agencies this week', 'Open support tickets', 'Failed payments today', 'Find agency Skyline', 'Show Dubai listings', 'How do I switch the firewall to Block?']

export function AdminAssistant() {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [log, setLog] = useState<{ q: string; r?: Reply; error?: string }[]>([])
  const ask = useMutation({
    mutationFn: (q: string) => api.post<Reply>('/admin/assistant', { question: q }),
    onSuccess: (r, q) => setLog((l) => l.map((x) => (x.q === q && !x.r ? { ...x, r } : x))),
    onError: (e: Error, q) => setLog((l) => l.map((x) => (x.q === q && !x.r ? { ...x, error: e.message } : x))),
  })
  const send = (q: string) => { q = q.trim(); if (!q || ask.isPending) return; setLog((l) => [...l, { q }]); setText(''); ask.mutate(q) }
  return (
    <>
      {!open && (
        <button type="button" onClick={() => setOpen(true)} data-admin-assistant aria-label="Admin assistant"
          className="fixed right-4 bottom-20 z-40 flex items-center gap-2 rounded-full bg-brand px-4 py-3 text-sm font-semibold text-on-brand shadow-lg transition hover:scale-105 md:bottom-4 print:hidden">
          <Bot className="size-5" /> <span className="max-sm:hidden">Ask</span>
        </button>
      )}
      {open && (
        <div role="dialog" aria-label="Admin assistant" data-admin-assistant-panel
          className="fixed right-4 bottom-20 z-50 flex max-h-[75dvh] w-[min(25rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-2xl border border-line bg-white shadow-2xl md:bottom-4 print:hidden dark:bg-[#071d2e]">
          <div className="flex items-center justify-between bg-brand px-4 py-3 text-on-brand">
            <p className="flex items-center gap-2 font-semibold"><Bot className="size-4" /> Admin assistant</p>
            <button type="button" aria-label="Close" onClick={() => setOpen(false)} className="rounded p-1 hover:bg-white/15"><X className="size-4" /></button>
          </div>
          <div className="flex-1 space-y-3 overflow-y-auto p-3 text-sm">
            {log.length === 0 && (
              <div className="space-y-2">
                <p className="text-muted">Ask about live figures, find an agency or listings, or how to do something in admin.</p>
                <div className="flex flex-wrap gap-1.5">{SUGGEST.map((s) => <button key={s} type="button" onClick={() => send(s)} className="rounded-full border border-line px-2.5 py-1 text-xs hover:border-brand/50">{s}</button>)}</div>
              </div>
            )}
            {log.map((x, i) => (
              <div key={i} className="space-y-1.5">
                <p className="ms-8 rounded-2xl rounded-ee-sm bg-brand/10 px-3 py-2">{x.q}</p>
                {x.r ? (
                  <div className="me-4 space-y-2 rounded-2xl rounded-es-sm bg-paper px-3 py-2 dark:bg-white/5" data-admin-assistant-answer>
                    <p className="whitespace-pre-line">{x.r.text}</p>
                    {x.r.products.length > 0 && <div className="grid gap-1">{x.r.products.map((p) => (
                      <Link key={p.id} to={p.link} className="rounded-lg border border-line px-2 py-1 text-xs hover:border-brand/50" onClick={() => setOpen(false)}>
                        <b>{p.title}</b> <span className="text-muted">· {[p.category, p.place, p.seller].filter(Boolean).join(' · ')}{p.price ? ` · ${p.currency} ${Math.round(p.price).toLocaleString()}` : ''}</span>
                      </Link>
                    ))}</div>}
                    {x.r.links.length > 0 && <div className="flex flex-wrap gap-1.5">{x.r.links.map((l) => <Link key={l.url + l.label} to={l.url} onClick={() => setOpen(false)} className="rounded-full bg-brand/10 px-2.5 py-0.5 text-xs font-semibold text-brand">{l.label} →</Link>)}</div>}
                  </div>
                ) : x.error ? <p className="rounded-2xl bg-amber-50 px-3 py-2 text-amber-900">{x.error}</p> : <p className="animate-pulse text-muted">Looking…</p>}
              </div>
            ))}
          </div>
          <form className="flex gap-2 border-t border-line p-2" onSubmit={(e) => { e.preventDefault(); send(text) }}>
            <input className="input min-w-0 flex-1" maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} placeholder="Ask anything" data-admin-assistant-input />
            <button type="submit" aria-label="Send" disabled={!text.trim() || ask.isPending} className="rounded-xl bg-brand px-3 text-on-brand disabled:opacity-40"><Send className="size-4" /></button>
          </form>
        </div>
      )}
    </>
  )
}
