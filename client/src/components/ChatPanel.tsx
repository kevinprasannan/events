import { useEffect, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Paperclip, Send } from 'lucide-react'
import { api } from '../lib/api'
import { date } from '../lib/format'
import { ErrorNote, cx } from './ui'
import { Link } from 'react-router-dom'
import { brandName } from '../lib/brand'

/** Site paths (/app/…) and web links in a message become links (the assistant's product suggestions, 30 Nov 2026). */
function Linked({ text, mine }: { text: string; mine: boolean }) {
  const parts = text.split(/(\/app\/[\w\-/?=&.%]+|https?:\/\/[^\s)]+)/g)
  return <>{parts.map((p, i) => /^\/app\//.test(p) ? <Link key={i} to={p} className={cx('underline', mine ? 'text-on-brand' : 'text-brand')}>{p.startsWith('/app/marketplace/') ? 'Open' : p}</Link>
    : /^https?:\/\//.test(p) ? <a key={i} href={p} target="_blank" rel="noreferrer" className={cx('underline break-all', mine ? 'text-on-brand' : 'text-brand')}>{p}</a> : p)}</>
}

export interface ChatMessage { id: number; senderName: string; senderRole: string; mine: boolean; body: string; attachmentUrl?: string | null; createdAt: string }
export interface ChatThread { kind: string; id: number; title: string; messages: ChatMessage[]; canPost: boolean }

const ROLE_TONE: Record<string, string> = { Bot: 'bg-emerald-50 text-emerald-700', Status: 'bg-violet-50 text-violet-700', Support: 'bg-accent-light text-accent', Seller: 'bg-brand-light text-brand', Supplier: 'bg-brand-light text-brand', Buyer: 'bg-sky-50 text-sky-700', Complainant: 'bg-sky-50 text-sky-700', Agent: 'bg-sky-50 text-sky-700' }

/**
 * A chat thread: per booking (PNR: buyer, seller, MP4 support), per complaint, or the agent's support chat with MP4.
 * Refreshes every 15 seconds; the others are alerted in-app (and by email / WhatsApp at most every 10 minutes).
 */
/** MP4 is the technical provider (23 Nov 2026): service issues stay between the buyer agency and the supplier. */
export const PLATFORM_NOTICE = `${brandName()} is the technology platform. Complaints, PNR / ticket problems and delays are handled between the buyer agency and the supplier.`

export function ChatPanel({ kind, id, className, height = 'h-72', quick, empty, readOnly }: { kind: 'Booking' | 'Complaint' | 'Support' | 'Visa'; id: number; className?: string; height?: string; quick?: string[]; empty?: string; readOnly?: string }) {
  const qc = useQueryClient()
  const key = ['chat', kind, id]
  const q = useQuery({ queryKey: key, queryFn: () => api.get<ChatThread>(`/chat/${kind}/${id}`), refetchInterval: 15_000 })
  const [text, setText] = useState('')
  const [file, setFile] = useState<string | null>(null)
  const [uploading, setUploading] = useState(false)
  const end = useRef<HTMLDivElement>(null)
  const send = useMutation({
    mutationFn: (body?: string) => api.post<ChatThread>(`/chat/${kind}/${id}`, { body: body ?? text, attachmentUrl: body ? null : file }),
    onSuccess: (t) => { qc.setQueryData(key, t); setText(''); setFile(null) },
  })
  // Scroll only the message list (scrollIntoView also scrolled the booking window down, hiding its top).
  useEffect(() => { const box = end.current?.parentElement; if (box) box.scrollTop = box.scrollHeight }, [q.data?.messages.length])
  const upload = async (f: File) => { setUploading(true); try { const r = await api.upload(f); setFile(r.url) } finally { setUploading(false) } }
  return (
    <div className={cx('flex flex-col rounded-xl border border-line bg-white', className)}>
      <div className={cx('space-y-2 overflow-y-auto p-3', height)}>
        {q.isLoading ? <p className="text-sm text-muted">Loading…</p> : !q.data?.messages.length ? <p className="text-sm text-muted">{empty ?? (kind === 'Support' ? `No messages yet. Ask ${brandName()} technical support about using the platform.` : 'No messages yet. Write to the other agency.')}</p> : q.data.messages.map((m) => (
          <div key={m.id} className={cx('flex', m.mine ? 'justify-end' : 'justify-start')}>
            <div className={cx('max-w-[80%] rounded-2xl px-3 py-2 text-sm', m.mine ? 'bg-brand text-on-brand' : 'bg-paper')}>
              {!m.mine && <p className="mb-0.5 flex items-center gap-1 text-[11px] font-semibold">{m.senderName}<span className={cx('rounded px-1', ROLE_TONE[m.senderRole] ?? 'bg-gray-100')}>{m.senderRole}</span></p>}
              {m.body && <p className="whitespace-pre-line"><Linked text={m.body} mine={m.mine} /></p>}
              {m.attachmentUrl && <a href={m.attachmentUrl} target="_blank" rel="noreferrer" className={cx('mt-1 inline-flex items-center gap-1 text-xs underline', m.mine ? 'text-on-brand' : 'text-brand')}><Paperclip className="size-3" /> Attachment</a>}
              <p className={cx('mt-0.5 text-[10px]', m.mine ? 'text-on-brand/70' : 'text-muted')}>{date(m.createdAt, true)}</p>
            </div>
          </div>
        ))}
        <div ref={end} />
      </div>
      {readOnly ? <p className="border-t border-line px-3 py-2 text-xs text-muted">{readOnly}</p> : <>
      {!!quick?.length && (
        <div className="flex flex-wrap gap-1.5 border-t border-line px-2 pt-2">
          {quick.map((qq) => <button key={qq} type="button" disabled={send.isPending} onClick={() => send.mutate(qq)} className="rounded-full border border-brand/30 bg-brand-light px-2.5 py-1 text-xs font-semibold text-brand hover:bg-brand hover:text-on-brand">{qq}</button>)}
        </div>
      )}
      <form className="flex items-end gap-2 border-t border-line p-2" onSubmit={(e) => { e.preventDefault(); if (text.trim() || file) send.mutate(undefined) }}>
        <label className="cursor-pointer rounded-lg p-2 text-muted hover:text-brand" title="Attach a file"><Paperclip className="size-4" />
          <input type="file" className="hidden" accept="image/*,.pdf" onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f); e.target.value = '' }} /></label>
        <textarea className="input min-h-[40px] flex-1 resize-none py-2" rows={1} placeholder={uploading ? 'Uploading…' : file ? 'File attached. Add a message (optional)' : 'Write a message'} value={text}
          onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); if (text.trim() || file) send.mutate(undefined) } }} />
        <button type="submit" disabled={send.isPending || (!text.trim() && !file)} className="rounded-lg bg-brand p-2.5 text-on-brand disabled:opacity-40" aria-label="Send"><Send className="size-4" /></button>
      </form>
      </>}
      <ErrorNote error={send.error || q.error} />
    </div>
  )
}
