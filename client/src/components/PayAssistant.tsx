import { useEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { Bot, Send, Sparkles, X } from 'lucide-react'
import { api } from '../lib/api'
import { cx } from './ui'
import { brandName } from '../lib/brand'

/** Match Infrastructure/PaymentAssistant.cs */
interface Reply { text: string; quick: string[]; links: { label: string; to: string }[]; ai: boolean }
interface Msg { me: boolean; text: string; links?: Reply['links']; ai?: boolean }
/** The assistant's name, subtitle and picture, set by MP4 admin (default "Vimal" with the guide character). */
export interface AssistantProfile { name: string; subtitle: string; image?: string | null }
export const useAssistantProfile = () => useQuery({ queryKey: ['assistant-profile'], queryFn: () => api.get<AssistantProfile>('/payassist/profile'), staleTime: 10 * 60_000 })

/** Round picture of the assistant (or the bot icon when there is none). */
export function AssistantAvatar({ p, className }: { p?: AssistantProfile; className?: string }) {
  const [broken, setBroken] = useState(false)
  return p?.image && !broken
    ? <img src={p.image} alt="" onError={() => setBroken(true)} className={cx('shrink-0 rounded-full bg-white object-cover object-top ring-2 ring-white/70', className)} data-assistant-avatar />
    : <Bot className="size-5" />
}

/**
 * Small payment chat bot (owner, 21 Nov 2026): a round button bottom-right in the agent portal. It answers from the agency's own payments
 * (what to pay / collect, where a manual payment stands, how to pay online, the manual rules) with quick questions; AI answers when admin turns them on.
 */
export function PayAssistant() {
  const [open, setOpen] = useState(false)
  const [off, setOff] = useState(false)
  const prof = useAssistantProfile().data
  const name = prof?.name ?? 'Vimal'
  const [msgs, setMsgs] = useState<Msg[]>([])
  const [quick, setQuick] = useState<string[]>([])
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }) }, [msgs, busy])

  const take = (r: Reply) => { setMsgs((m) => [...m, { me: false, text: r.text, links: r.links, ai: r.ai }]); setQuick(r.quick) }
  const start = async () => {
    setOpen(true)
    if (msgs.length) return
    setBusy(true)
    try { take(await api.get<Reply>('/payassist/hello')) } catch { setOff(true); setOpen(false) } finally { setBusy(false) }
  }
  const ask = async (q: string) => {
    const t = q.trim(); if (!t || busy) return
    setMsgs((m) => [...m, { me: true, text: t }]); setText(''); setBusy(true)
    try { take(await api.post<Reply>('/payassist', { message: t })) }
    catch { setMsgs((m) => [...m, { me: false, text: 'Sorry, I could not answer just now. Try again or open Support.', links: [{ label: 'Open support', to: '/app/support' }] }]) }
    finally { setBusy(false) }
  }
  if (off) return null
  return (
    <>
      {!open && (
        <button type="button" onClick={() => void start()} aria-label={`Ask ${name}, ${prof?.subtitle ?? `your ${brandName()} assistant`}`}
          className="pay-fab fixed right-4 bottom-20 z-40 flex items-center gap-2 rounded-full bg-brand px-4 py-3 text-sm font-semibold text-on-brand shadow-lg hover:bg-brand-dark lg:bottom-6">
          <AssistantAvatar p={prof} className="size-7" /> <span className="max-sm:hidden" data-assistant-name>Ask {name}</span>
        </button>
      )}
      {open && (
        <div role="dialog" aria-label={`Ask ${name}`}
          className="fixed right-4 bottom-20 z-50 flex h-[min(34rem,calc(100dvh-7rem))] w-[min(24rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-2xl border border-line bg-white shadow-2xl lg:bottom-6">
          <div className="flex items-center gap-2 bg-brand px-4 py-3 text-on-brand">
            <AssistantAvatar p={prof} className="size-10" />
            <div className="flex-1"><p className="text-sm font-semibold">{name}</p><p className="text-[11px] opacity-80">{prof?.subtitle ?? `Your ${brandName()} assistant`} · payments, bookings, products and help</p></div>
            <button type="button" onClick={() => setOpen(false)} aria-label="Close" className="rounded p-1 hover:bg-white/15"><X className="size-4" /></button>
          </div>
          <div className="flex-1 space-y-2 overflow-y-auto bg-paper/50 p-3">
            {msgs.map((m, k) => (
              <div key={k} className={cx('flex', m.me ? 'justify-end' : 'justify-start')}>
                <div className={cx('max-w-[85%] rounded-2xl px-3 py-2 text-sm whitespace-pre-line', m.me ? 'rounded-br-sm bg-brand text-on-brand' : 'rounded-bl-sm border border-line bg-white')}>
                  {m.ai && <span className="mb-0.5 flex items-center gap-1 text-[10px] font-semibold text-accent"><Sparkles className="size-3" /> AI</span>}
                  {m.text}
                  {!!m.links?.length && <div className="mt-2 flex flex-wrap gap-1.5">{m.links.map((l) => (
                    <Link key={l.to + l.label} to={l.to} onClick={() => setOpen(false)} className="rounded-full bg-brand-light px-2.5 py-0.5 text-xs font-semibold text-brand hover:underline">{l.label}</Link>
                  ))}</div>}
                </div>
              </div>
            ))}
            {busy && <div className="flex gap-1 px-2 py-1">{[0, 1, 2].map((i) => <span key={i} className="size-2 animate-bounce rounded-full bg-muted/60" style={{ animationDelay: `${i * 120}ms` }} />)}</div>}
            <div ref={end} />
          </div>
          {quick.length > 0 && (
            <div className="flex gap-1.5 overflow-x-auto border-t border-line px-3 py-2 [scrollbar-width:none]">
              {quick.map((q) => <button key={q} type="button" disabled={busy} onClick={() => void ask(q)} className="shrink-0 rounded-full border border-brand/30 px-2.5 py-1 text-xs font-semibold text-brand hover:bg-brand-light disabled:opacity-50">{q}</button>)}
            </div>
          )}
          <form className="flex gap-2 border-t border-line p-2" onSubmit={(e) => { e.preventDefault(); void ask(text) }}>
            <input className="input flex-1" value={text} onChange={(e) => setText(e.target.value)} placeholder="Ask about a payment or booking ref…" maxLength={500} aria-label="Your question" />
            <button type="submit" disabled={busy || !text.trim()} aria-label="Send" className="grid size-10 place-items-center rounded-lg bg-brand text-on-brand disabled:opacity-50"><Send className="size-4" /></button>
          </form>
        </div>
      )}
    </>
  )
}
