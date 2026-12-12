// Admin → Settings & system → Email enquiries (owner, 25 Nov 2026: agencies forward client emails to their own enquiry address and they
// become CRM leads; reply from the CRM). Add-on: switch + plans; the way in: MP4's own mailbox (IMAP), Mailgun or SendGrid.
import { useEffect, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Copy, Inbox, MailCheck, Send } from 'lucide-react'
import { api } from '../../lib/api'
import { date } from '../../lib/format'
import { Badge, Button, Card, ErrorNote, Input, Notice, PageHeader, Spinner, Textarea, cx } from '../../components/ui'

type View = {
  enabled: boolean; mode: 'Imap' | 'Mailgun' | 'SendGrid'; plans: string[]; mailbox: string; imapHost: string; imapPort: number; imapSsl: boolean; imapUser: string; imapPasswordSet: boolean
  imapFolder: string; inboundDomain: string; localPart: string; webhookUrl: string; useAi: boolean; replyFromCrm: boolean; exampleAddress: string; lastPoll: string | null; agenciesOn: number
}
type Row = { id: number; at: string; agency: string | null; ownerId: number; fromAddress: string | null; fromName: string | null; subject: string | null; via: string; status: string; leadId: number | null }
const PLANS: [string, string][] = [['Basic', 'Basic'], ['BasicPlus', 'Basic Plus'], ['Premium', 'Premium'], ['PremiumPlus', 'Premium Plus'], ['PremiumPlusApi', 'Premium Plus API']]

export default function AdminMailIn() {
  const q = useQuery({ queryKey: ['admin', 'mail-in'], queryFn: () => api.get<View>('/admin/mail-in') })
  const logs = useQuery({ queryKey: ['admin', 'mail-in', 'log'], queryFn: () => api.get<Row[]>('/admin/mail-in/log') })
  const [f, setF] = useState<View | null>(null)
  const [pass, setPass] = useState('')
  useEffect(() => { if (q.data && !f) setF(q.data) }, [q.data, f])
  const save = useMutation({
    mutationFn: () => api.put<View>('/admin/mail-in', { ...f, imapPassword: pass || null }),
    onSuccess: (v) => { setF(v); setPass(''); void q.refetch() },
  })
  const check = useMutation({ mutationFn: () => api.post<{ ok: boolean; message: string }>('/admin/mail-in/check'), onSuccess: () => { void q.refetch(); void logs.refetch() } })
  const [t, setT] = useState({ agencyId: '', fromAddress: 'priya.sharma@example.com', fromName: 'Priya Sharma', subject: 'Goa trip in December', body: 'Hi, we are 2 adults and 1 child looking for a 4 night Goa holiday from 20 Dec, budget around 60,000. Please call me on 98450 11223.' })
  const test = useMutation({ mutationFn: () => api.post<{ status: string }>('/admin/mail-in/test', { ...t, agencyId: Number(t.agencyId) }), onSuccess: () => void logs.refetch() })
  if (!f) return <Spinner />
  const set = (p: Partial<View>) => setF({ ...f, ...p })
  return (
    <div className="space-y-4">
      <PageHeader title="Email enquiries" subtitle="Agencies forward their clients' emails to their own enquiry address: each one becomes a CRM lead, read by the AI, and they reply from the CRM." />
      <Card title="Add-on">
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate() }} data-admin-mailin>
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1 accent-brand" checked={f.enabled} onChange={(e) => set({ enabled: e.target.checked })} />
            <span><b>Email enquiries on</b><span className="block text-xs text-muted">{f.agenciesOn} agenc{f.agenciesOn === 1 ? 'y has' : 'ies have'} switched their address on.</span></span></label>
          <div>
            <p className="label">Plans that include it</p>
            <div className="flex flex-wrap gap-2">{PLANS.map(([k, l]) => (
              <label key={k} className="flex items-center gap-1.5 rounded-lg border border-line px-2.5 py-1.5 text-sm"><input type="checkbox" className="accent-brand" checked={f.plans.includes(k)} onChange={(e) => set({ plans: e.target.checked ? [...f.plans, k] : f.plans.filter((x) => x !== k) })} />{l}</label>
            ))}</div>
          </div>
          <div className="flex flex-wrap gap-4 text-sm">
            <label className="flex items-center gap-2"><input type="checkbox" className="accent-brand" checked={f.useAi} onChange={(e) => set({ useAi: e.target.checked })} /> Read new enquiries with the AI (destination, dates, travellers, budget)</label>
            <label className="flex items-center gap-2"><input type="checkbox" className="accent-brand" checked={f.replyFromCrm} onChange={(e) => set({ replyFromCrm: e.target.checked })} /> Agencies can reply by email from the CRM</label>
          </div>
          <div>
            <p className="label">How emails come in</p>
            <div className="grid gap-2 sm:grid-cols-3">
              {([['Imap', 'Our own mailbox', 'A mailbox on your domain (Hostinger, Zoho, Google…), read every minute.'], ['Mailgun', 'Mailgun', 'Mailgun posts each email here at once.'], ['SendGrid', 'SendGrid', 'SendGrid Inbound Parse posts each email here.']] as const).map(([k, l, h]) => (
                <label key={k} className={cx('flex cursor-pointer items-start gap-2 rounded-lg border p-3 text-sm', f.mode === k ? 'border-brand bg-brand-light' : 'border-line')}>
                  <input type="radio" name="mode" className="mt-1 accent-brand" checked={f.mode === k} onChange={() => set({ mode: k })} /><span><b>{l}</b><span className="block text-xs text-muted">{h}</span></span>
                </label>
              ))}
            </div>
          </div>
          {f.mode === 'Imap' ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <Input label="Mailbox address" placeholder="enquiry@marketplace4travel.com" value={f.mailbox} onChange={(e) => set({ mailbox: e.target.value })} hint="Agencies get enquiry+their-code@ this domain; the mailbox must accept + addresses (most do)." />
              <Input label="IMAP server" placeholder="imap.hostinger.com" value={f.imapHost} onChange={(e) => set({ imapHost: e.target.value })} />
              <Input label="Port" type="number" value={f.imapPort} onChange={(e) => set({ imapPort: Number(e.target.value) })} />
              <label className="flex items-center gap-2 pt-6 text-sm"><input type="checkbox" className="accent-brand" checked={f.imapSsl} onChange={(e) => set({ imapSsl: e.target.checked })} /> SSL (port 993)</label>
              <Input label="User" value={f.imapUser} onChange={(e) => set({ imapUser: e.target.value })} />
              <Input label={f.imapPasswordSet ? 'Password (saved; type to change)' : 'Password'} type="password" value={pass} onChange={(e) => setPass(e.target.value)} />
              <Input label="Folder" value={f.imapFolder} onChange={(e) => set({ imapFolder: e.target.value })} hint="INBOX, or a folder your mail rules fill." />
              <div className="text-sm"><p className="label">Last check</p><p className="text-muted">{f.lastPoll ?? 'Not yet'}</p></div>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <Input label="Inbound domain" placeholder="in.marketplace4travel.com" value={f.inboundDomain} onChange={(e) => set({ inboundDomain: e.target.value })} hint={`Point its MX records to ${f.mode}.`} />
                <Input label="Address name" value={f.localPart} onChange={(e) => set({ localPart: e.target.value })} hint="Agencies get name+their-code@ the inbound domain." />
              </div>
              <div className="rounded-lg bg-paper p-3 text-sm">
                <p className="label">Webhook address to give {f.mode}</p>
                <div className="flex flex-wrap items-center gap-2"><code className="break-all" data-mailin-webhook>{f.webhookUrl}</code><Button type="button" size="sm" variant="outline" onClick={() => void navigator.clipboard?.writeText(f.webhookUrl)}><Copy className="size-3.5" /> Copy</Button></div>
                <p className="mt-1 text-xs text-muted">{f.mode === 'Mailgun' ? 'Mailgun → Receiving → Create route: match recipient ".*@your-inbound-domain", action forward() to this address.' : 'SendGrid → Settings → Inbound Parse → Add host & URL: your inbound domain and this address (either "raw" or parsed works).'} Keep it secret: it is the password for posting emails.</p>
              </div>
            </div>
          )}
          <p className="text-sm">An agency's address looks like <code data-mailin-example>{f.exampleAddress}</code></p>
          <ErrorNote error={save.error} />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" loading={save.isPending}>Save</Button>
            {f.mode === 'Imap' && <Button type="button" variant="outline" loading={check.isPending} onClick={() => check.mutate()}><MailCheck className="size-4" /> Check the mailbox now</Button>}
          </div>
          {check.data && <Notice tone={check.data.ok ? 'green' : 'amber'}>{check.data.message}</Notice>}
        </form>
      </Card>

      <Card title="Try it: an email as if it arrived">
        <form className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); test.mutate() }} data-mailin-test>
          <Input label="Agency ID" value={t.agencyId} onChange={(e) => setT({ ...t, agencyId: e.target.value })} hint="Admin → Agents shows the ID; the agency must have switched its address on." required />
          <Input label="From (customer email)" value={t.fromAddress} onChange={(e) => setT({ ...t, fromAddress: e.target.value })} />
          <Input label="Name" value={t.fromName} onChange={(e) => setT({ ...t, fromName: e.target.value })} />
          <Input label="Subject" value={t.subject} onChange={(e) => setT({ ...t, subject: e.target.value })} />
          <Textarea className="sm:col-span-2" label="Email" rows={3} value={t.body} onChange={(e) => setT({ ...t, body: e.target.value })} />
          <div className="sm:col-span-2 flex items-center gap-3"><Button type="submit" variant="outline" loading={test.isPending}><Send className="size-4" /> Process it</Button>{test.data && <span className="text-sm" data-mailin-test-result>{test.data.status}</span>}</div>
          <div className="sm:col-span-2"><ErrorNote error={test.error} /></div>
        </form>
      </Card>

      <Card title={<span className="flex items-center gap-2"><Inbox className="size-4" /> Emails received (last 100)</span>}>
        {!logs.data?.length ? <p className="text-sm text-muted">Nothing yet.</p> : (
          <div className="table-wrap"><table className="table">
            <thead><tr><th>When</th><th>Agency</th><th>From</th><th>Subject</th><th>Via</th><th>What happened</th></tr></thead>
            <tbody>{logs.data.map((r) => (
              <tr key={r.id}><td className="text-xs whitespace-nowrap">{date(r.at)}</td><td className="text-sm">{r.agency}</td><td className="text-sm">{r.fromName ?? ''}<span className="block text-xs text-muted">{r.fromAddress}</span></td>
                <td className="max-w-64 truncate text-sm">{r.subject}</td><td className="text-xs">{r.via}</td>
                <td><Badge tone={r.status.startsWith('Ignored') ? 'gray' : r.status === 'New lead' ? 'green' : 'blue'}>{r.status}</Badge></td></tr>
            ))}</tbody>
          </table></div>
        )}
      </Card>
    </div>
  )
}
