// Alert email templates (owner, 28 Nov 2026: "edit the row templates"): per alert on the Alert list, the subject, heading, badge, colour,
// text before / after the alert's details or the whole email, the button text and the WhatsApp message, with placeholders and a live preview.
import { useEffect, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { MessageCircle, RotateCcw } from 'lucide-react'
import { api } from '../lib/api'
import { Badge, Button, ErrorNote, Modal, Spinner } from './ui'
import { confirmBox } from './Dialogs'
import { brandName } from '../lib/brand'

export interface AlertTemplate {
  subject?: string | null; heading?: string | null; badge?: string | null; intro?: string | null; outro?: string | null; body?: string | null
  buttonText?: string | null; tone?: string | null; waText?: string | null
}
type Field = keyof AlertTemplate
const VARS: [string, string][] = [
  ['{name}', 'First name'], ['{agency}', 'Agency name'], ['{title}', "The alert's title"], ['{message}', "The alert's text"],
  ['{details}', 'Detail lines (booking no., amount…)'], ['{link}', 'Button address'], ['{date}', "Today's date"],
]
const TONES: [string, string, string][] = [['', 'Normal', 'bg-white'], ['brand', 'Brand blue', 'bg-[#124e78]'], ['good', 'Green', 'bg-[#15803d]'], ['warn', 'Amber', 'bg-[#b45309]'], ['bad', 'Red', 'bg-[#b91c1c]']]

export function AlertTemplateEditor({ type, label, onClose }: { type: string; label: string; onClose: () => void }) {
  const qc = useQueryClient()
  const enc = encodeURIComponent(type)
  const q = useQuery({ queryKey: ['admin', 'mail', 'alert-template', type], queryFn: () => api.get<AlertTemplate>(`/admin/mail/alerts/${enc}/template`) })
  const [t, setT] = useState<AlertTemplate | null>(null)
  const [whole, setWhole] = useState(false)
  const focus = useRef<{ field: Field; el: HTMLInputElement | HTMLTextAreaElement } | null>(null)
  useEffect(() => { if (q.data && !t) { setT(q.data); setWhole(!!q.data.body) } }, [q.data, t])
  // Live preview (a little after typing stops).
  const [draft, setDraft] = useState<AlertTemplate | null>(null)
  useEffect(() => { if (!t) return; const id = window.setTimeout(() => setDraft(whole ? { ...t, intro: null, outro: null } : { ...t, body: null }), 400); return () => window.clearTimeout(id) }, [t, whole])
  const pv = useQuery({
    queryKey: ['admin', 'mail', 'alert-template-preview', type, draft], enabled: !!draft, placeholderData: (p) => p,
    queryFn: () => api.post<{ subject: string; html: string; whatsApp: string; real: boolean }>(`/admin/mail/alerts/${enc}/preview`, { template: draft }),
  })
  const done = () => { void qc.invalidateQueries({ queryKey: ['admin', 'mail'] }); onClose() }
  const save = useMutation({ mutationFn: () => api.put(`/admin/mail/alerts/${enc}/template`, whole ? { ...t, intro: null, outro: null } : { ...t, body: null }), onSuccess: done })
  const reset = useMutation({ mutationFn: () => api.del(`/admin/mail/alerts/${enc}/template`), onSuccess: done })
  if (!t) return <Modal open onClose={onClose} title={`Edit email: ${label}`} size="xl"><Spinner /></Modal>

  const set = (f: Field, v: string) => setT({ ...t, [f]: v })
  const insert = (v: string) => {
    const cur = focus.current
    if (!cur) { set(whole ? 'body' : 'intro', `${(whole ? t.body : t.intro) ?? ''}${v}`); return }
    const el = cur.el, val = (t[cur.field] as string | null | undefined) ?? ''
    const a = el.selectionStart ?? val.length, b = el.selectionEnd ?? val.length
    set(cur.field, val.slice(0, a) + v + val.slice(b))
    window.setTimeout(() => { el.focus(); el.setSelectionRange(a + v.length, a + v.length) }, 0)
  }
  const box = (f: Field, label: string, hint: string, rows = 0, ph = '') => {
    const common = {
      value: (t[f] as string | null | undefined) ?? '', placeholder: ph, 'data-tpl-field': f,
      onFocus: (e: React.FocusEvent<HTMLInputElement | HTMLTextAreaElement>) => { focus.current = { field: f, el: e.currentTarget } },
      onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => set(f, e.target.value), className: 'input',
    }
    return (
      <label className="block text-sm">
        <span className="label">{label}</span>
        {rows ? <textarea rows={rows} {...common} /> : <input {...common} />}
        <span className="mt-0.5 block text-xs text-muted">{hint}</span>
      </label>
    )
  }
  return (
    <Modal open onClose={onClose} title={`Edit email: ${label}`} size="xl"
      footer={<div className="flex flex-wrap items-center justify-between gap-2">
        <Button variant="outline" onClick={async () => { if (await confirmBox('Put this alert back to the normal email and WhatsApp text?')) reset.mutate() }} loading={reset.isPending} data-tpl-reset><RotateCcw className="size-4" /> Back to normal</Button>
        <div className="flex gap-2"><Button variant="outline" onClick={onClose}>Cancel</Button><Button onClick={() => save.mutate()} loading={save.isPending} data-tpl-save>Save template</Button></div>
      </div>}>
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]" data-tpl-editor>
        <div className="space-y-3">
          <p className="font-mono text-xs text-muted">{type}</p>
          <div>
            <p className="label">Placeholders <span className="font-normal normal-case text-muted">(click to put one where the cursor is)</span></p>
            <div className="flex flex-wrap gap-1.5">{VARS.map(([v, d]) => <button key={v} type="button" title={d} className="rounded-full border border-line bg-paper px-2 py-0.5 font-mono text-xs hover:border-brand" onClick={() => insert(v)} data-tpl-var={v}>{v}</button>)}</div>
          </div>
          {box('subject', 'Subject', `Empty = the alert's own title. " | ${brandName()}" is added.`, 0, '{title}')}
          <div className="grid gap-3 sm:grid-cols-2">
            {box('heading', 'Heading in the email', 'Empty = the subject')}
            {box('badge', 'Badge (small label)', 'e.g. "Booking confirmed"')}
          </div>
          <div>
            <p className="label">Colour of the badge, line and button</p>
            <div className="flex flex-wrap gap-2" data-tpl-tones>
              {TONES.map(([v, name, bg]) => (
                <button key={v} type="button" onClick={() => setT({ ...t, tone: v || null })} data-tpl-tone={v || 'normal'}
                  className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs ${(t.tone ?? '') === v ? 'border-brand ring-2 ring-brand/30' : 'border-line'}`}>
                  <span className={`size-3 rounded-full border border-line ${bg}`} />{name}</button>
              ))}
            </div>
          </div>
          {box('buttonText', 'Button text', 'Empty = the normal words (e.g. "View the booking")')}
          <div className="rounded-xl border border-line p-3">
            <div className="mb-2 flex gap-1 rounded-lg bg-paper p-1 text-sm" role="tablist">
              <button type="button" role="tab" aria-selected={!whole} className={`flex-1 rounded-md py-1 ${!whole ? 'bg-white font-semibold shadow-sm' : 'text-muted'}`} onClick={() => setWhole(false)} data-tpl-mode="around">Add text around the alert</button>
              <button type="button" role="tab" aria-selected={whole} className={`flex-1 rounded-md py-1 ${whole ? 'bg-white font-semibold shadow-sm' : 'text-muted'}`} onClick={() => setWhole(true)} data-tpl-mode="whole">Write the whole email</button>
            </div>
            {!whole ? (<div className="space-y-3">
              {box('intro', 'Text before the alert', 'Shown after "Hello {name},"', 3, `e.g. Good news from ${brandName()}!`)}
              {box('outro', 'Text after the details', 'e.g. a support line or a tip', 3, 'e.g. Questions? Reply to this email or call +91 …')}
            </div>) : (<div className="space-y-2">
              {box('body', 'The whole email (plain text)', 'Lines like "Booking: {title}" become the details card. Keep {message} so the real information (links, amounts) stays in.', 10,
                `Hello {name},

{message}

{details}

Team ${brandName()}`)}
              {!(t.body ?? '').includes('{message}') && <p className="text-xs text-amber-800" data-tpl-warn>Without {'{message}'} the email loses the alert's own text (amounts, references, links).</p>}
            </div>)}
          </div>
          <div className="rounded-xl border border-line p-3">
            <p className="mb-1 flex items-center gap-1.5 text-sm font-semibold"><MessageCircle className="size-4 text-emerald-600" /> WhatsApp text</p>
            {box('waText', 'Message', 'Sent inside the approved NEXA template as its message part (one line). Empty = the alert\'s own text.', 3, '{message}')}
          </div>
          <ErrorNote error={save.error ?? reset.error} />
        </div>
        <div className="min-w-0">
          <p className="label">Preview {pv.data && <Badge tone="gray" className="ml-1 normal-case">{pv.data.real ? 'with the latest real alert' : 'with sample text'}</Badge>}</p>
          {!pv.data ? <Spinner /> : (<>
            <p className="mb-2 text-sm"><span className="text-muted">Subject:</span> <b data-tpl-subject>{pv.data.subject}</b></p>
            <iframe title="Email preview" srcDoc={pv.data.html} sandbox="" className="h-[480px] w-full rounded-xl border border-line bg-white" data-tpl-preview />
            <div className="mt-3 rounded-xl bg-[#e7f6e7] p-3 text-sm" data-tpl-wa><p className="mb-1 text-xs font-semibold text-emerald-800">WhatsApp</p>{pv.data.whatsApp}</div>
          </>)}
        </div>
      </div>
    </Modal>
  )
}
