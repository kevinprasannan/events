// My Portal → Website chat (owner, 30 Nov 2026: the chat on the agency's website answers travellers from the agency's listings, its about /
// contact text and its own FAQ). The agency writes its own questions and answers here (visa help, payment, office hours, cancellation…);
// they are used only on its own website. Try the chat on the website itself.
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus } from 'lucide-react'
import { api } from '../lib/api'
import { Button, Card, ErrorNote, Input, Modal, Spinner, Textarea } from './ui'
import { confirmBox } from './Dialogs'
import { brandName } from '../lib/brand'

interface ChatStatus { available: boolean; whyNot?: string | null; on: boolean; mode: string; freePerMonth: number; usedThisMonth: number; freeLeft: number; pricePerChat: number; wallet: number; chargedThisMonth: number; chargedChats: number; availability: boolean; enquiry: boolean; bookingCheck: boolean }
interface Row { id: number; title: string; body: string; active: boolean; updatedAt: string }

export function SiteFaqTab({ url }: { url: string | null }) {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['site-faq'], queryFn: () => api.get<Row[]>('/site-faq') })
  const [edit, setEdit] = useState<Partial<Row> | null>(null)
  const refresh = () => void qc.invalidateQueries({ queryKey: ['site-faq'] })
  const toggle = useMutation({ mutationFn: (r: Row) => api.put(`/site-faq/${r.id}`, { title: r.title, body: r.body, audience: 'public', keywords: null, active: !r.active }), onSuccess: refresh })
  const del = useMutation({ mutationFn: (id: number) => api.del(`/site-faq/${id}`), onSuccess: refresh })
  return (
    <div className="space-y-4" data-site-faq>
      <ChatAddonCard />
      <Card title="Chat on your website">
        <p className="text-sm text-muted">Travellers on your website can chat and get answers at once: your packages, activities and other listings (with their details and your website prices, as cards to open and book), your About and contact details, and the questions you add below. It never names your suppliers or {brandName()}.{url && <> Try it on <a href={url} target="_blank" rel="noreferrer" className="font-semibold text-brand">your website</a> (bottom-left).</>}</p>
      </Card>
      <Card title={`Your questions and answers · ${q.data?.length ?? 0}`} action={<Button size="sm" onClick={() => setEdit({ active: true })} data-site-faq-add><Plus className="h-4 w-4" /> Add a question</Button>}>
        {!q.data ? <Spinner /> : q.data.length === 0 ? <p className="py-4 text-sm text-muted">No questions yet. Add the ones travellers ask you most: visa help, how to pay, cancellation, office hours, pick-up…</p> : (
          <ul className="divide-y divide-line-soft">
            {q.data.map((r) => (
              <li key={r.id} className={`flex flex-wrap items-start justify-between gap-2 py-2 ${r.active ? '' : 'opacity-50'}`}>
                <div className="min-w-0 flex-1"><p className="font-semibold">{r.title}</p><p className="line-clamp-2 text-sm text-muted">{r.body}</p></div>
                <div className="flex shrink-0 gap-1.5">
                  <Button size="sm" variant="outline" onClick={() => setEdit(r)}>Edit</Button>
                  <Button size="sm" variant="outline" onClick={() => toggle.mutate(r)}>{r.active ? 'Switch off' : 'Switch on'}</Button>
                  <Button size="sm" variant="outline" onClick={async () => { if (await confirmBox(`Delete “${r.title}”?`, { okLabel: 'Delete' })) del.mutate(r.id) }}>Delete</Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
      {edit && <EditFaq r={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); refresh() }} />}
    </div>
  )
}

function EditFaq({ r, onClose, onSaved }: { r: Partial<Row>; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ title: r.title ?? '', body: r.body ?? '', active: r.active ?? true })
  const save = useMutation({ mutationFn: () => { const b = { ...f, audience: 'public', keywords: null }; return r.id ? api.put(`/site-faq/${r.id}`, b) : api.post('/site-faq', b) }, onSuccess: onSaved })
  return (
    <Modal open onClose={onClose} title={r.id ? 'Edit question' : 'Add a question'} size="lg">
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); save.mutate() }} data-site-faq-edit>
        <Input label="Question a traveller asks" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="Do you help with the visa?" required />
        <Textarea label="Your answer" rows={6} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} required />
        <ErrorNote error={save.error} />
        <Button type="submit" loading={save.isPending}>Save</Button>
      </form>
    </Modal>
  )
}

/** The website chat add-on: on / off, free conversations this month, then the price per conversation from Wallet & Services. */
function ChatAddonCard() {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['site-chat'], queryFn: () => api.get<ChatStatus>('/site-chat') })
  const toggle = useMutation({ mutationFn: (on: boolean) => api.put('/site-chat', { on }), onSuccess: () => void qc.invalidateQueries({ queryKey: ['site-chat'] }) })
  const s = q.data
  if (!s) return <Card title="Website chat add-on"><Spinner /></Card>
  const inr = (n: number) => `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`
  return (
    <Card title="Website chat add-on" action={s.available && (
      <button type="button" role="switch" aria-checked={s.on} onClick={() => toggle.mutate(!s.on)} disabled={toggle.isPending} data-site-chat-switch
        className={`relative h-6 w-11 rounded-full transition ${s.on ? 'bg-green-600' : 'bg-gray-300'}`}>
        <span className={`absolute top-0.5 size-5 rounded-full bg-white shadow transition-all ${s.on ? 'left-[1.375rem]' : 'left-0.5'}`} />
      </button>
    )}>
      <div data-site-chat-addon={s.on ? 'on' : 'off'}>
        {!s.available ? <p className="text-sm text-muted">{s.whyNot}</p> : (
          <div className="space-y-2 text-sm">
            <p>{s.on ? 'On: the “Chat with us” button shows on your website.' : 'Off: your website has no chat button.'}</p>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <Stat label="Conversations this month" value={String(s.usedThisMonth)} />
              <Stat label="Free left" value={`${s.freeLeft} of ${s.freePerMonth}`} />
              <Stat label="Then per conversation" value={inr(s.pricePerChat)} />
              <Stat label="Charged this month" value={inr(s.chargedThisMonth)} />
            </div>
            <p className="text-xs text-muted">A conversation = one visitor chatting on one day. Over the free amount each new conversation is taken from your Wallet & Services wallet (now {inr(s.wallet)}). When the wallet is empty the chat only takes enquiries.</p>
            {s.on && s.mode === 'enquiry' && <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">Free conversations used and the wallet is empty: visitors can only send an enquiry. Add money on Wallet & Services.</p>}
            <p className="text-xs text-muted">In the chat visitors can: ask about your listings{s.availability ? ', check a date' : ''}{s.enquiry ? ', send an enquiry' : ''}{s.bookingCheck ? ', check their booking (reference + mobile / email)' : ''}.</p>
          </div>
        )}
      </div>
    </Card>
  )
}
function Stat({ label, value }: { label: string; value: string }) {
  return <div className="rounded-lg border border-line-soft px-3 py-2"><p className="text-xs text-muted">{label}</p><p className="font-semibold">{value}</p></div>
}
