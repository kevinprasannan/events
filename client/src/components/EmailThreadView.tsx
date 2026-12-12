// A lead's emails, redesigned (owner, 27 Nov 2026: "email view very bad ... need reply mail box like rich text"). The conversation reads like a
// mail app (sender with initial, address, time, subject, the message laid out with its quoted part folded), and the reply box is a small
// rich-text editor (bold, italic, underline, lists, link, clear) whose HTML the server cuts down to a safe allow-list (SafeHtml) and sends
// with the plain text as the text part. Templates fill the editor.
import { IntentChip, PriorityBadge } from './CrmTriage'
import { useEffect, useRef, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { AtSign, Bold, ChevronDown, ChevronUp, Italic, Link2, List, ListOrdered, Paperclip, RemoveFormatting, Reply, Send, Underline, X } from 'lucide-react'
import { api } from '../lib/api'
import { fmtZoned } from '../lib/zone'
import { plural } from '../lib/format'
import { Button, ErrorNote, cx } from './ui'
import { brandName } from '../lib/brand'

export interface ThreadEmail { id: number; direction: 'In' | 'Out'; fromAddress?: string | null; fromName?: string | null; toAddress?: string | null; subject?: string | null; body: string; attachments: number; via: string; status: string; at: string; leadId?: number | null; intent?: string | null; priority?: number | null }
interface MailIn { allowed: boolean; enabled: boolean; replyFromCrm: boolean }
interface LeadLite { id: number; title: string; contactName?: string | null; contactEmail?: string | null }

const TEMPLATES: [string, string][] = [
  ['Thanks, checking', 'Dear {name},\n\nThank you for your enquiry. We are checking the best options for you and will send them shortly.\n\nRegards,'],
  ['Here is your quote', 'Dear {name},\n\nPlease find our quote below:\n\n\nThe price is valid until . Let us know and we will confirm it for you.\n\nRegards,'],
  ['Payment details', 'Dear {name},\n\nTo confirm your booking, please pay  to:\n\n\nOnce we receive it we will send your confirmation.\n\nRegards,'],
]
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const toHtml = (text: string) => text.split(/\n{2,}/).map((p) => `<p>${esc(p).replace(/\n/g, '<br>')}</p>`).join('')

/** Splits a received email into the new part and the quoted earlier conversation ("On … wrote:", "> …", "-----Original Message-----"). */
function splitQuote(raw: string) {
  // Tidy first: Windows line ends, spaces at line ends, never more than one blank line in a row.
  const body = raw.replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
  const lines = body.split('\n')
  const i = lines.findIndex((l, k) => /^On .{6,120} wrote:\s*$/i.test(l.trim()) || /^-{2,}\s*Original Message\s*-{2,}/i.test(l.trim()) || /^-{5,}\s*Forwarded message/i.test(l.trim())
    || (l.startsWith('>') && lines.slice(k).filter((x) => x.trim()).every((x) => x.startsWith('>'))))
  return i > 0 ? { main: lines.slice(0, i).join('\n').trimEnd(), quote: lines.slice(i).join('\n') } : { main: body.trimEnd(), quote: '' }
}

function Message({ e, onMove }: { e: ThreadEmail; onMove?: (e: ThreadEmail) => void }) {
  const out = e.direction === 'Out'
  const { main, quote } = splitQuote(e.body)
  const long = main.split('\n').length > 14 || main.length > 1200
  const [more, setMore] = useState(false)
  const [showQuote, setShowQuote] = useState(false)
  const name = out ? 'You' : e.fromName || e.fromAddress || 'Customer'
  return (
    <article className={cx('rounded-2xl border bg-white shadow-sm', out ? 'border-brand/25' : 'border-line')} data-thread-email={e.direction}>
      <header className={cx('flex items-start gap-3 rounded-t-2xl px-4 py-3', out ? 'bg-brand-light/50' : 'bg-paper/60')}>
        <span className={cx('grid size-9 shrink-0 place-items-center rounded-full text-sm font-bold', out ? 'bg-brand text-on-brand' : 'bg-white text-brand ring-1 ring-line')}>{name.trim().charAt(0).toUpperCase()}</span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline gap-x-2">
            <b className="text-sm">{name}</b>
            {!out && e.fromAddress && e.fromName && <span className="truncate text-xs text-muted">&lt;{e.fromAddress}&gt;</span>}
            <span className="ml-auto text-xs whitespace-nowrap text-muted">{fmtZoned(e.at)}</span>
          </div>
          <p className="truncate text-xs text-muted">{out ? <>to {e.toAddress}</> : <>to you</>}{e.attachments ? <span className="ml-2 inline-flex items-center gap-0.5"><Paperclip className="size-3" />{plural(e.attachments, 'attachment')} (not shown)</span> : null}</p>
        </div>
      </header>
      <div className="px-4 py-3">
        {(e.subject || e.intent) && <p className="mb-2 flex flex-wrap items-center gap-1.5 text-sm font-semibold">{e.subject}{e.direction === 'In' && <><IntentChip intent={e.intent} small /><PriorityBadge p={e.priority} small /></>}</p>}
        <div className={cx('relative text-sm leading-6 whitespace-pre-line text-ink/90', long && !more && 'max-h-64 overflow-hidden')}>
          {main}
          {long && !more && <div className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-white to-transparent" />}
        </div>
        <div className="mt-2 flex flex-wrap gap-3 text-xs font-semibold">
          {long && <button type="button" className="flex items-center gap-1 text-brand" onClick={() => setMore(!more)}>{more ? <><ChevronUp className="size-3.5" /> Show less</> : <><ChevronDown className="size-3.5" /> Show the whole email</>}</button>}
          {quote && <button type="button" className="text-muted hover:text-ink" onClick={() => setShowQuote(!showQuote)}>{showQuote ? 'Hide earlier messages' : '··· Show earlier messages'}</button>}
          {onMove && <button type="button" className="ml-auto text-muted hover:text-brand" onClick={() => onMove(e)} data-move-email>Move to another lead</button>}
        </div>
        {quote && showQuote && <div className="mt-2 border-l-2 border-line pl-3 text-xs leading-5 whitespace-pre-line text-muted">{quote}</div>}
      </div>
    </article>
  )
}

/** A small rich-text box: bold, italic, underline, bullet / numbered list, link, clear formatting. */
function RichEditor({ html, onChange, setRef }: { html: string; onChange: (html: string, text: string) => void; setRef: (el: HTMLDivElement | null) => void }) {
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => { if (box.current && box.current.innerHTML !== html) box.current.innerHTML = html }, [html])
  const emit = () => { const el = box.current; if (el) onChange(el.innerHTML, el.innerText) }
  const cmd = (c: string, v?: string) => { box.current?.focus(); document.execCommand(c, false, v); emit() }
  const tools: [typeof Bold, string, () => void][] = [
    [Bold, 'Bold', () => cmd('bold')], [Italic, 'Italic', () => cmd('italic')], [Underline, 'Underline', () => cmd('underline')],
    [List, 'Bullet list', () => cmd('insertUnorderedList')], [ListOrdered, 'Numbered list', () => cmd('insertOrderedList')],
    [Link2, 'Link', () => { const u = window.prompt('Link address (https://…)'); if (u && /^(https?:\/\/|mailto:)/i.test(u.trim())) cmd('createLink', u.trim()) }],
    [RemoveFormatting, 'Clear formatting', () => cmd('removeFormat')],
  ]
  return (
    <div className="overflow-hidden rounded-2xl border border-line bg-white focus-within:border-brand focus-within:ring-4 focus-within:ring-brand/15" data-rich-editor>
      <div className="flex flex-wrap gap-0.5 border-b border-line-soft bg-paper/60 px-2 py-1.5">
        {tools.map(([I, t, f]) => (
          <button key={t} type="button" title={t} aria-label={t} onMouseDown={(ev) => ev.preventDefault()} onClick={f} className="hx-tip grid size-8 place-items-center rounded-lg text-muted hover:bg-white hover:text-ink" data-tip={t}><I className="size-4" /></button>
        ))}
      </div>
      <div ref={(el) => { (box as { current: HTMLDivElement | null }).current = el; setRef(el) }} contentEditable suppressContentEditableWarning role="textbox" aria-multiline="true" aria-label="Your message"
        onInput={emit} onBlur={emit}
        className="min-h-44 px-4 py-3 text-sm leading-6 outline-none [&_p]:mb-3 [&_p:last-child]:mb-0 [&_a]:text-brand [&_a]:underline [&_ol]:list-decimal [&_ol]:pl-5 [&_ul]:list-disc [&_ul]:pl-5 empty:before:text-muted empty:before:content-['Write_your_reply…']" data-rich-body />
    </div>
  )
}

export function EmailThreadView({ lead, onSent, onMove }: { lead: LeadLite; onSent: () => void; onMove?: (e: ThreadEmail) => void }) {
  const mail = useQuery({ queryKey: ['crm', 'mail-in'], queryFn: () => api.get<MailIn>('/crm/mail-in'), staleTime: 60_000 })
  const q = useQuery({ queryKey: ['crm', 'lead-emails', lead.id], queryFn: () => api.get<ThreadEmail[]>(`/crm/leads/${lead.id}/emails`) })
  const [open, setOpen] = useState(false)
  const last = q.data?.length ? q.data[q.data.length - 1] : null
  const [f, setF] = useState({ to: '', subject: '', html: '', text: '' })
  const editor = useRef<HTMLDivElement | null>(null)
  const start = () => { setF({ to: lead.contactEmail ?? (last?.direction === 'In' ? last.fromAddress ?? '' : ''), subject: last?.subject ? (/^re:/i.test(last.subject) ? last.subject : `Re: ${last.subject}`) : lead.title, html: '', text: '' }); setOpen(true); setTimeout(() => editor.current?.focus(), 50) }
  const send = useMutation({ mutationFn: () => api.post(`/crm/leads/${lead.id}/email`, { to: f.to, subject: f.subject, body: f.text.trim(), html: f.html }), onSuccess: () => { setOpen(false); void q.refetch(); onSent() } })
  const canSend = mail.data?.allowed && mail.data.replyFromCrm
  if (!q.data?.length && !canSend) return null
  return (
    <section className="space-y-3 rounded-2xl border border-line bg-paper/40 p-3 sm:p-4" data-lead-emails>
      <div className="flex flex-wrap items-center gap-2">
        <AtSign className="size-4 text-brand" /><p className="text-sm font-semibold">Emails</p>
        {!!q.data?.length && <span className="rounded-full bg-white px-2 py-0.5 text-xs text-muted ring-1 ring-line">{q.data.length}</span>}
        {canSend && !open && <Button size="sm" className="ml-auto" onClick={start} data-lead-reply><Reply className="size-3.5" /> {q.data?.length ? 'Reply' : 'Send an email'}</Button>}
      </div>
      {!!q.data?.length && <div className="max-h-[32rem] space-y-3 overflow-y-auto pr-0.5">{q.data.map((e) => <Message key={e.id} e={e} onMove={onMove} />)}</div>}
      {open && (
        <form className="space-y-3 rounded-2xl border border-brand/25 bg-white p-3 shadow-sm sm:p-4" onSubmit={(e) => { e.preventDefault(); if (f.text.trim().length > 1) send.mutate() }} data-lead-reply-form>
          <div className="flex items-center justify-between"><p className="flex items-center gap-1.5 text-sm font-semibold"><Reply className="size-4 text-brand" /> Reply</p>
            <button type="button" className="grid size-8 place-items-center rounded-lg text-muted hover:bg-paper" aria-label="Close" onClick={() => setOpen(false)}><X className="size-4" /></button></div>
          <div className="grid gap-2 sm:grid-cols-[auto_1fr] sm:items-center">
            <label className="text-xs font-semibold text-muted sm:w-14">To</label>
            <input className="input" type="email" required value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} />
            <label className="text-xs font-semibold text-muted sm:w-14">Subject</label>
            <input className="input" required value={f.subject} onChange={(e) => setF({ ...f, subject: e.target.value })} />
          </div>
          <div className="flex flex-wrap items-center gap-1.5"><span className="text-xs text-muted">Start from:</span>
            {TEMPLATES.map(([l, t]) => <button key={l} type="button" className="rounded-full border border-line px-3 py-1 text-xs font-semibold hover:border-brand hover:text-brand"
              onClick={() => { const text = t.replace('{name}', lead.contactName ?? ''); setF((x) => ({ ...x, html: toHtml(text), text })) }}>{l}</button>)}
          </div>
          <RichEditor html={f.html} onChange={(html, text) => setF((x) => ({ ...x, html, text }))} setRef={(el) => { editor.current = el }} />
          <p className="text-xs text-muted">Sent from your own email when it is set up (Account → Email settings), else by {brandName()} on your behalf.{mail.data?.enabled ? ' The client\'s answer comes back to this lead.' : ''}</p>
          <ErrorNote error={send.error} />
          <div className="flex justify-end gap-2"><Button size="sm" variant="outline" type="button" onClick={() => setOpen(false)}>Cancel</Button>
            <Button size="sm" type="submit" loading={send.isPending} disabled={f.text.trim().length < 2 || !f.to}><Send className="size-3.5" /> Send email</Button></div>
        </form>
      )}
    </section>
  )
}
