// CRM → Email enquiries, redesigned (owner, 27 Nov 2026: "this screen need to be very good design"). The agency's own enquiry address with an
// on / off switch, copy and "send a test", Gmail's forwarding confirmation turned into a Confirm button (Gmail now sends a link, not a code),
// step-by-step guides for one email / Gmail / Outlook / Zoho, and the emails received as a clean list (status, open the lead).
import { useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { ArrowRight, Check, CheckCircle2, Copy, ExternalLink, Forward, Inbox, Mail, MailCheck, MousePointerClick, ShieldCheck, Sparkles, UserPlus } from 'lucide-react'
import { api } from '../lib/api'
import { fmtZoned } from '../lib/zone'
import { ErrorNote, Spinner, cx } from './ui'
import { brandName } from '../lib/brand'

interface MailEmail { id: number; direction: string; fromAddress?: string | null; fromName?: string | null; subject?: string | null; body: string; via: string; status: string; at: string; leadId?: number | null }
interface MailIn { allowed: boolean; whyNot?: string | null; enabled: boolean; address?: string | null; replyFromCrm: boolean; recent: MailEmail[] }

/** Gmail's forwarding confirmation: who asked, the confirm link (only Google's own addresses), the code when Gmail still sends one. */
export function gmailConfirm(e: MailEmail) {
  if (e.status !== 'Gmail forwarding confirmation') return null
  const link = /https:\/\/(?:mail|mail-settings)\.google\.com\/mail\/vf-[^\s)<>"']+/.exec(e.body)?.[0] ?? null
  const from = /Receive Mail from\s+([^\s)]+@[^\s)]+)/i.exec(e.body)?.[1] ?? /([\w.+-]+@gmail\.com) has requested/i.exec(e.body)?.[1] ?? null
  const code = /Confirmation code:\s*(\d{6,})/i.exec(e.body)?.[1] ?? null
  return { link, from, code }
}

const GUIDES = {
  one: { label: 'One email', icon: Forward, steps: ['Open the client\'s email in your mailbox.', 'Press Forward and paste your enquiry address as the recipient.', 'Send. In about a minute it is a lead here, with the client (not you) as the contact.'] },
  gmail: { label: 'Gmail', icon: Mail, steps: ['On a computer: Gmail ⚙ → See all settings → Forwarding and POP/IMAP → Add a forwarding address → paste your enquiry address.', 'Gmail sends a confirmation here: press "Confirm Gmail forwarding" (it appears on this screen and in your bell).', 'Gmail search box → filter icon → e.g. Subject: enquiry (or Has the words: enquiry OR quote) → Create filter → Forward it to → your enquiry address.'] },
  outlook: { label: 'Outlook', icon: Mail, steps: [`Outlook ⚙ → Mail → Rules → + Add new rule, name it "${brandName()} enquiries".`, 'Condition: Subject includes "enquiry" (or choose the senders).', 'Action: Forward to → your enquiry address → Save. On company Microsoft 365 your IT admin may need to allow forwarding outside.'] },
  zoho: { label: 'Zoho Mail', icon: Mail, steps: ['Zoho Mail ⚙ → Settings → Filters → New filter.', 'Condition: Subject contains "enquiry".', 'Action: Forward to → your enquiry address → Save (Zoho may ask you to verify the address first, like Gmail).'] },
} as const

export function EmailEnquiriesPanel({ onOpenLead }: { onOpenLead: (id: number) => void }) {
  const q = useQuery({ queryKey: ['crm', 'mail-in'], queryFn: () => api.get<MailIn>('/crm/mail-in'), refetchInterval: 30_000 })
  const save = useMutation({ mutationFn: (enabled: boolean) => api.put<MailIn>('/crm/mail-in', { enabled }), onSuccess: () => void q.refetch() })
  const [copied, setCopied] = useState(false)
  const [guide, setGuide] = useState<keyof typeof GUIDES>('gmail')
  const [open, setOpen] = useState<number | null>(null)
  const d = q.data
  if (!d) return <Spinner />
  if (!d.allowed) return <p className="rounded-2xl bg-paper p-5 text-sm text-muted" data-mailin-why>{d.whyNot}</p>
  const confirm = d.recent.map((e) => ({ e, g: gmailConfirm(e) })).find((x) => x.g?.link || x.g?.code)
  const leads = d.recent.filter((e) => e.leadId).length
  const copy = () => { void navigator.clipboard?.writeText(d.address!); setCopied(true); setTimeout(() => setCopied(false), 2000) }
  const G = GUIDES[guide]
  return (
    <div className="space-y-5" data-mailin-agency>
      {/* hero: what it does + the switch */}
      <section className="relative isolate overflow-hidden rounded-3xl p-5 text-white sm:p-6" style={{ background: 'linear-gradient(135deg, var(--color-brand), color-mix(in srgb, var(--color-brand) 62%, #000))' }}>
        <div className="absolute -top-20 -right-16 -z-10 size-64 rounded-full bg-white/10 blur-2xl" />
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 max-w-xl">
            <p className="flex items-center gap-2 text-xs font-semibold tracking-wide text-white/75 uppercase"><Sparkles className="size-3.5" /> Email to lead, automatically</p>
            <h3 className="mt-1 text-xl font-extrabold">Every client email becomes a lead</h3>
            <p className="mt-1 text-sm text-white/85">Forward to your address below. The AI reads the destination, dates, travellers and budget; replies join the same lead, and you answer right from the CRM.</p>
          </div>
          <button type="button" role="switch" aria-checked={d.enabled} disabled={save.isPending} onClick={() => save.mutate(!d.enabled)} data-mailin-on
            className={cx('flex items-center gap-3 rounded-2xl px-3 py-2 text-sm font-semibold backdrop-blur transition', d.enabled ? 'bg-white text-brand' : 'bg-white/15 text-white')}>
            <span className={cx('relative h-6 w-11 rounded-full transition', d.enabled ? 'bg-emerald-500' : 'bg-white/35')}>
              <span className={cx('absolute top-0.5 size-5 rounded-full bg-white shadow transition-all', d.enabled ? 'left-[22px]' : 'left-0.5')} />
            </span>
            {d.enabled ? 'On' : 'Off'}
          </button>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-2 text-xs font-semibold">
          {[[Forward, 'You forward'], [Sparkles, 'AI reads it'], [UserPlus, 'Lead in your CRM']].map(([I, t], k) => {
            const Icon = I as typeof Forward
            return <span key={t as string} className="flex items-center gap-2">{k > 0 && <ArrowRight className="size-3.5 text-white/60" />}<span className="flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1.5"><Icon className="size-3.5" />{t as string}</span></span>
          })}
        </div>
      </section>
      <ErrorNote error={save.error} />

      {/* the address */}
      {d.address && (
        <section className={cx('rounded-3xl border p-5 transition', d.enabled ? 'border-line bg-white shadow-card' : 'border-line bg-paper')}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-semibold">Your enquiry address</p>
            <span className={cx('flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold', d.enabled ? 'bg-emerald-50 text-emerald-700' : 'bg-line/50 text-muted')}>
              <span className={cx('size-2 rounded-full', d.enabled ? 'animate-pulse bg-emerald-500' : 'bg-muted')} />{d.enabled ? 'Receiving' : 'Paused: emails are not turned into leads'}
            </span>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <code className="min-w-0 flex-1 rounded-2xl border-2 border-dashed border-brand/30 bg-brand-light/40 px-4 py-3 font-mono text-sm font-semibold break-all text-brand sm:text-base" data-mailin-address>{d.address}</code>
            <button type="button" onClick={copy} className={cx('flex items-center gap-1.5 rounded-xl px-4 py-3 text-sm font-semibold text-white transition', copied ? 'bg-emerald-600' : 'bg-brand hover:bg-brand-dark')}>
              {copied ? <><Check className="size-4" /> Copied</> : <><Copy className="size-4" /> Copy</>}
            </button>
            <a href={`mailto:${d.address}?subject=${encodeURIComponent('Test enquiry: Kerala trip for 4 in January')}&body=${encodeURIComponent('Hi, we are 2 adults and 2 kids looking for 5 nights in Kerala from 10 January, budget about 1.2 lakh.')}`}
              className="flex items-center gap-1.5 rounded-xl border border-line px-4 py-3 text-sm font-semibold hover:border-brand hover:text-brand" data-mailin-test><MousePointerClick className="size-4" /> Send a test</a>
          </div>
          <p className="mt-2 flex items-start gap-1.5 text-xs text-muted" data-mailin-private><ShieldCheck className="mt-0.5 size-3.5 shrink-0 text-emerald-600" />Your address has its own private code (not your join link), so it's safe for clients to see in replies. An older address with your referral code still works; please switch your forwarding to this one.</p>
        </section>
      )}

      {/* Gmail confirmation, as a button */}
      {confirm && (
        <section className="flex flex-wrap items-center gap-4 rounded-3xl border border-amber-200 bg-amber-50 p-5" data-mailin-gmail>
          <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-amber-100 text-amber-700"><MailCheck className="size-5" /></span>
          <div className="min-w-0 flex-1 text-sm">
            <p className="font-semibold text-amber-900">Gmail is asking you to confirm forwarding{confirm.g!.from ? <> from <b>{confirm.g!.from}</b></> : ''}</p>
            <p className="text-amber-900/80">Press the button only if you set this up yourself. Already confirmed? You can ignore this. ({fmtZoned(confirm.e.at)})</p>
            {confirm.g!.code && <p className="mt-1 text-amber-900">Confirmation code: <b className="font-mono text-base tracking-widest">{confirm.g!.code}</b></p>}
          </div>
          {confirm.g!.link && <a href={confirm.g!.link} target="_blank" rel="noreferrer noopener" className="flex items-center gap-1.5 rounded-xl bg-amber-600 px-4 py-2.5 text-sm font-semibold text-white shadow hover:bg-amber-700" data-mailin-confirm>Confirm Gmail forwarding <ExternalLink className="size-4" /></a>}
        </section>
      )}

      {/* how to connect */}
      <section className="rounded-3xl border border-line bg-white p-5">
        <p className="text-sm font-semibold">Connect your mailbox</p>
        <div className="mt-3 flex flex-wrap gap-1.5 rounded-2xl bg-paper p-1.5" role="tablist">
          {(Object.keys(GUIDES) as (keyof typeof GUIDES)[]).map((k) => {
            const Icon = GUIDES[k].icon
            return (
              <button key={k} type="button" role="tab" aria-selected={guide === k} onClick={() => setGuide(k)}
                className={cx('flex flex-1 items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-sm font-semibold whitespace-nowrap transition', guide === k ? 'bg-white text-brand shadow-sm' : 'text-muted hover:text-ink')}>
                <Icon className="size-4" />{GUIDES[k].label}
              </button>
            )
          })}
        </div>
        <ol className="mt-4 space-y-3" data-mailin-guide={guide}>
          {G.steps.map((s, i) => (
            <li key={s} className="flex gap-3 text-sm">
              <span className="grid size-7 shrink-0 place-items-center rounded-full bg-brand text-xs font-bold text-on-brand">{i + 1}</span>
              <span className="pt-0.5">{s}</span>
            </li>
          ))}
        </ol>
      </section>

      {/* emails received */}
      <section className="rounded-3xl border border-line bg-white">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line-soft px-5 py-3">
          <p className="flex items-center gap-2 text-sm font-semibold"><Inbox className="size-4 text-brand" /> Emails received</p>
          {d.recent.length > 0 && <span className="text-xs text-muted">{d.recent.length} recent · {leads} made into leads</span>}
        </div>
        {!d.recent.length ? (
          <div className="px-5 py-10 text-center text-sm text-muted"><Mail className="mx-auto mb-2 size-8 text-line" />Nothing yet. Forward one email or press "Send a test".</div>
        ) : (
          <ul className="divide-y divide-line-soft" data-mailin-recent>
            {d.recent.map((e) => {
              const g = gmailConfirm(e)
              const name = g ? 'Gmail' : e.fromName || e.fromAddress || 'Unknown sender'
              const tone = e.status === 'New lead' ? 'bg-emerald-50 text-emerald-700' : e.status.startsWith('Ignored') ? 'bg-paper text-muted' : g ? 'bg-amber-50 text-amber-800' : 'bg-sky-50 text-sky-700'
              return (
                <li key={e.id} className="px-5 py-3">
                  <div className="flex items-start gap-3">
                    <span className={cx('grid size-9 shrink-0 place-items-center rounded-full text-sm font-bold', g ? 'bg-amber-100 text-amber-700' : 'bg-brand-light text-brand')}>{name.trim().charAt(0).toUpperCase()}</span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <b className="truncate text-sm">{name}</b>
                        <span className={cx('rounded-full px-2 py-0.5 text-[11px] font-semibold', tone)}>{e.status}</span>
                        <span className="ml-auto text-xs text-muted">{fmtZoned(e.at)}</span>
                      </div>
                      <p className="truncate text-sm text-muted">{g ? `Forwarding request${g.from ? ` from ${g.from}` : ''}` : e.subject || '(no subject)'}</p>
                      {!g && open === e.id && <p className="mt-2 max-h-48 overflow-auto rounded-xl bg-paper p-3 text-xs whitespace-pre-wrap">{e.body}</p>}
                      <div className="mt-1.5 flex flex-wrap items-center gap-3 text-xs font-semibold">
                        {e.leadId && <button type="button" className="flex items-center gap-1 text-brand hover:underline" onClick={() => onOpenLead(e.leadId!)}><CheckCircle2 className="size-3.5" /> Open the lead</button>}
                        {!g && e.body && <button type="button" className="text-muted hover:text-ink" onClick={() => setOpen(open === e.id ? null : e.id)}>{open === e.id ? 'Hide email' : 'Show email'}</button>}
                        {g?.link && <a href={g.link} target="_blank" rel="noreferrer noopener" className="flex items-center gap-1 text-amber-700 hover:underline">Confirm <ExternalLink className="size-3" /></a>}
                      </div>
                    </div>
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </section>
    </div>
  )
}
