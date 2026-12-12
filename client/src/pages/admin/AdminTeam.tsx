import { PhoneInput } from '../../components/PhoneInput'
import { useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus, ShieldCheck } from 'lucide-react'
import { api } from '../../lib/api'
import { date } from '../../lib/format'
import { AuditLogView } from '../../components/AuditLog'
import { Badge, Button, Card, ErrorNote, Input, PageHeader, Select, Spinner, Tabs } from '../../components/ui'
import { Link, useSearchParams } from 'react-router-dom'
import { alertBox, promptBox } from '../../components/Dialogs'

type Role = 'SuperAdmin' | 'Finance' | 'Support' | 'ReadOnly'
interface Member { id: number; name: string; email: string; phone: string; role: Role; roleName: string; status: 'Active' | 'Suspended' | 'Pending'; createdAt: string; isYou: boolean; customRole?: string | null }
export const ROLE_TEXT: Record<Role, string> = {
  SuperAdmin: 'Everything, including settings, the admin team and alert rules.',
  Finance: 'Payments, payouts, plan requests and seller billing. Sees the money and booking log.',
  Support: 'Agents, bookings, support tickets, ticket reviews and fare requests. Sees bookings, changes, security and alerts.',
  ReadOnly: 'Can see every admin page and the full log, but change nothing.',
}

/** Admin: the audit log for every authority level (rows are limited to this admin's role on the server). */
export function AdminAudit() {
  return (
    <>
      <PageHeader title="Audit log" subtitle="Every change with old → new values, bookings and money, logins (with IP) and every alert and email sent. What you see depends on your admin role." />
      <AuditLogView endpoint="/admin/audit" admin />
    </>
  )
}

export default function AdminTeam() {
  const qc = useQueryClient()
  const [params, setParams] = useSearchParams()
  const tab = params.get('tab') === 'roles' ? 'roles' : 'team'
  const q = useQuery({ queryKey: ['admin-team'], queryFn: () => api.get<Member[]>('/admin/team') })
  const [f, setF] = useState<{ firstName: string; lastName: string; email: string; phone: string; password: string; role: Role } | null>(null)
  const add = useMutation({ mutationFn: () => api.post('/admin/team', f), onSuccess: () => { setF(null); void qc.invalidateQueries({ queryKey: ['admin-team'] }) } })
  const setPassword = useMutation({ mutationFn: (m: { id: number; password: string }) => api.post(`/admin/team/${m.id}/password`, { password: m.password }), onSuccess: async () => await alertBox('Password changed. Give the new password to the team member.') })
  const update = useMutation({ mutationFn: (m: { id: number; role: Role; status: string }) => api.put(`/admin/team/${m.id}`, m), onSuccess: () => void qc.invalidateQueries({ queryKey: ['admin-team'] }) })
  const submit = (e: FormEvent) => { e.preventDefault(); add.mutate() }
  return (
    <>
      <PageHeader title="Admin team" subtitle="Give each team member only the access they need. Every action they take is in the audit log."
        action={<Link to="/admin/roles" className="rounded-lg border border-line bg-white px-3 py-2 text-sm font-semibold text-brand hover:border-brand" data-roles-link>Roles & screen access</Link>} />
      <div className="mb-5"><Tabs value={tab} onChange={(v) => setParams(v === 'roles' ? { tab: 'roles' } : {})} tabs={[{ value: 'team', label: 'Team' }, { value: 'roles', label: 'What each role can do' }]} /></div>
      {tab === 'roles' ? (
        <div className="grid gap-3 sm:grid-cols-2">
          {(Object.keys(ROLE_TEXT) as Role[]).map((r) => <Card key={r} title={r === 'ReadOnly' ? 'Read-only' : r === 'SuperAdmin' ? 'Super admin' : r}><p className="text-sm text-muted">{ROLE_TEXT[r]}</p></Card>)}
          <Card title="Agents, portal owners and sub-agents"><p className="text-sm text-muted">Agents see their own account's activity log (both sides of their bookings, without the other side's private figures). Portal owners see their portal's sub-agents and orders. Sub-agents see their own logins and orders on the portal.</p></Card>
        </div>
      ) : (
        <>
        <LoginSecurity />
        <Card title="Team" action={!f && <Button size="sm" onClick={() => setF({ firstName: '', lastName: '', email: '', phone: '', password: '', role: 'Support' })}><Plus className="size-4" /> Add member</Button>}>
          {f && (
            <form onSubmit={submit} className="mb-4 grid gap-3 rounded-lg bg-paper p-4 sm:grid-cols-3">
              <Input label="First name" value={f.firstName} onChange={(e) => setF({ ...f, firstName: e.target.value })} required />
              <Input label="Last name" value={f.lastName} onChange={(e) => setF({ ...f, lastName: e.target.value })} />
              <Select label="Role" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value as Role })}>
                <option value="Support">Support</option><option value="Finance">Finance</option><option value="ReadOnly">Read-only</option><option value="SuperAdmin">Super admin</option>
              </Select>
              <Input label="Email" type="email" autoComplete="off" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} required />
              <PhoneInput label="Mobile" value={f.phone} onChange={(v) => setF((s) => (s ? { ...s, phone: v } : s))} required />
              <Input label="Temporary password" type="text" autoComplete="off" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} required minLength={8} hint="Shown so you can pass it on. They can change it after logging in." />
              <p className="text-xs text-muted sm:col-span-2">{ROLE_TEXT[f.role]}</p>
              <div className="flex justify-end gap-2"><Button type="button" variant="outline" size="sm" onClick={() => setF(null)}>Cancel</Button><Button type="submit" size="sm" loading={add.isPending}>Add</Button></div>
              <div className="sm:col-span-3"><ErrorNote error={add.error} /></div>
            </form>
          )}
          <ErrorNote error={update.error || setPassword.error} />
          {q.isLoading ? <Spinner /> : (
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Name</th><th>Role</th><th>Status</th><th>Added</th><th></th></tr></thead>
                <tbody>
                  {q.data?.map((m) => (
                    <tr key={m.id}>
                      <td><b>{m.name}</b>{m.isYou && <Badge tone="brand" className="ml-1">You</Badge>}<span className="block text-xs text-muted">{m.email} · {m.phone}</span></td>
                      <td>
                        <select className="input w-40" value={m.role} disabled={m.isYou} onChange={(e) => update.mutate({ id: m.id, role: e.target.value as Role, status: m.status })}>
                          <option value="SuperAdmin">Super admin</option><option value="Finance">Finance</option><option value="Support">Support</option><option value="ReadOnly">Read-only</option>
                        </select>
                        {m.customRole && <Link to="/admin/roles" className="mt-1 block text-xs font-semibold text-brand underline" data-custom-role>Custom role: {m.customRole}</Link>}
                      </td>
                      <td>
                        <select className="input w-32" value={m.status} disabled={m.isYou} onChange={(e) => update.mutate({ id: m.id, role: m.role, status: e.target.value })}>
                          <option value="Active">Active</option><option value="Suspended">Suspended</option>
                        </select>
                      </td>
                      <td className="text-xs">{date(m.createdAt)}</td>
                      <td className="text-right">{!m.isYou && <Button size="sm" variant="outline" onClick={async () => { const p = await promptBox(`New password for ${m.name}. Give it to them yourself; they can change it after logging in.`, { type: 'password', minLength: 8, title: 'Set a new password', okLabel: 'Set password' }); if (p) setPassword.mutate({ id: m.id, password: p }) }}>Set password</Button>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
        </>
      )}
    </>
  )
}

/** Login security (VAPT, 25 Nov 2026): two-step login for admins (Super admin switch, proven with a code first), session limits. */
function LoginSecurity() {
  const q = useQuery({ queryKey: ['admin', 'security'], queryFn: () => api.get<{ twoFactor: boolean; forcedByConfig: boolean; adminSessionHours: number; idleMinutes: number; canChange: boolean }>('/admin/security') })
  const [sent, setSent] = useState<{ message: string; devCode?: string | null } | null>(null)
  const [code, setCode] = useState('')
  const send = useMutation({ mutationFn: () => api.post<{ message: string; devCode?: string | null }>('/admin/security/2fa/code'), onSuccess: (r) => { setSent(r); setCode('') } })
  const set = useMutation({ mutationFn: (enable: boolean) => api.post('/admin/security/2fa', { enable, code }), onSuccess: () => { setSent(null); setCode(''); void q.refetch() } })
  const d = q.data
  if (!d) return null
  return (
    <Card title={<span className="flex items-center gap-2"><ShieldCheck className="size-4 text-brand" /> Login security</span>} className="mb-4">
      <div className="space-y-3 text-sm" data-login-security>
        <p><b>Two-step login for admins:</b> {d.twoFactor ? <Badge tone="green">On</Badge> : <Badge tone="gray">Off</Badge>} <span className="text-muted">After the password, a one-time code is sent to the admin's mobile and email. An OTP alone is not enough for admins while this is on.</span></p>
        <p className="text-muted">Admin sessions end after {d.adminSessionHours} hours, and after {d.idleMinutes} minutes without activity.</p>
        {d.forcedByConfig ? <p className="text-xs text-muted">Fixed in the server settings (Security:AdminTwoFactor).</p> : d.canChange && (
          !sent ? <Button size="sm" variant="outline" loading={send.isPending} onClick={() => send.mutate()} data-2fa-send>{d.twoFactor ? 'Switch off (send me a code)' : 'Switch on (send me a code)'}</Button> : (
            <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); set.mutate(!d.twoFactor) }} data-2fa-form>
              <div><p className="mb-1 text-xs text-muted">{sent.message} {sent.devCode && <b>Development code: {sent.devCode}</b>} Type it to confirm the codes reach you.</p>
                <Input label="Code" inputMode="numeric" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/[^0-9]/g, ''))} required autoFocus /></div>
              <Button type="submit" size="sm" loading={set.isPending}>{d.twoFactor ? 'Switch off' : 'Switch on'}</Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => setSent(null)}>Cancel</Button>
            </form>
          )
        )}
        <ErrorNote error={send.error || set.error} />
      </div>
    </Card>
  )
}
