import { PhoneInput } from '../../components/PhoneInput'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Activity, KeyRound, Pencil, Plus, ShieldCheck, UsersRound } from 'lucide-react'
import { api } from '../../lib/api'
import { dateTime } from '../../lib/format'
import { useAuth } from '../../auth/AuthContext'
import { useWorkZone } from '../../lib/zone'
import { Badge, Button, Card, Empty, ErrorNote, Input, Modal, Notice, PageHeader, Select, Spinner, Textarea } from '../../components/ui'
import { brandName } from '../../lib/brand'

type StaffRole = 'Manager' | 'Staff' | 'ReadOnly'
interface Staff { id: number; name: string; email: string; phone: string; role: StaffRole; active: boolean; note?: string | null; createdAt: string; lastLoginAt?: string | null; lastSeenAt?: string | null; timeZone?: string | null }
interface StaffList { staff: Staff[]; max: number; enabled: boolean; me?: { id: number; name: string; role: StaffRole } | null }

export const STAFF_ROLES: Record<StaffRole, { label: string; text: string }> = {
  Manager: { label: 'Manager', text: 'Everything the agency does, and manages staff. Not the owner password, API keys, own gateway or buying plans.' },
  Staff: { label: 'Staff', text: 'Day-to-day work: search, book, sell, answer requests, visas, payments follow-up, CRM. No account, staff or API settings.' },
  ReadOnly: { label: 'Read-only', text: 'Sees and searches everything, changes nothing.' },
}

/**
 * Agency staff logins (owner, 22 Nov 2026: productivity "every level", chose staff with their own login).
 * Each staff member logs in with their own email / mobile and works as the agency; the activity log and the
 * Productivity report show who did what.
 */
export default function StaffPage() {
  const { user } = useAuth()
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['staff'], queryFn: () => api.get<StaffList>('/staff') })
  const [edit, setEdit] = useState<Staff | 'new' | null>(null)
  const [pw, setPw] = useState(false)
  const d = q.data
  const manage = !user?.staff || user.staff.role === 'Manager'
  const activeCount = d?.staff.filter((s) => s.active).length ?? 0

  if (q.isLoading) return <Spinner />
  return (
    <div>
      <PageHeader title={manage ? 'Staff logins' : 'My staff login'}
        subtitle={manage ? 'Give each member of your team their own login. Everything they do is recorded under their name, and the Productivity report shows their work.' : `You are signed in as ${user?.staff?.name} for ${user?.agencyName}.`}
        action={manage && d?.enabled ? <Button onClick={() => setEdit('new')} disabled={activeCount >= (d?.max ?? 0)}><Plus className="size-4" /> Add staff</Button> : undefined} />
      <ErrorNote error={q.error} />
      {d && !d.enabled && <Notice tone="amber">Staff logins are switched off by {brandName()}.</Notice>}
      {d && manage && d.enabled && (
        <div className="mb-4 flex flex-wrap items-center gap-2 text-sm">
          <Badge tone={activeCount >= d.max ? 'amber' : 'brand'}>{activeCount} of {d.max} active logins on your plan</Badge>
          <Link to="/app/productivity" className="inline-flex items-center gap-1 font-semibold text-brand"><Activity className="size-4" /> See their productivity</Link>
          <Link to="/app/staff-roles" className="inline-flex items-center gap-1 font-semibold text-brand" data-roles-link>Roles & screen access (your own roles)</Link>
        </div>
      )}
      {user?.staff && (
        <Card className="mb-4" title={<span className="flex items-center gap-2"><ShieldCheck className="size-4 text-brand" /> Your login</span>}
          action={<Button size="sm" variant="outline" onClick={() => setPw(true)}><KeyRound className="size-4" /> Change my password</Button>}>
          <p className="text-sm"><b>{user.staff.name}</b> · {STAFF_ROLES[user.staff.role].label}: <span className="text-muted">{STAFF_ROLES[user.staff.role].text}</span></p>
        </Card>
      )}
      {manage && d && (d.staff.length === 0 ? (
        <Empty title="No staff logins yet" action={d.enabled && d.max > 0 ? <Button onClick={() => setEdit('new')}><Plus className="size-4" /> Add the first one</Button> : undefined}>
          {d.max > 0 ? 'Add your team so each person logs in with their own name.' : 'Your plan has no staff logins. Upgrade your plan to add staff.'}
        </Empty>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Name</th><th>Login</th><th>Role</th><th>Last login</th><th>Last seen</th><th>Status</th><th /></tr></thead>
            <tbody>
              {d.staff.map((s) => (
                <tr key={s.id}>
                  <td><p className="font-semibold">{s.name}</p>{s.note && <p className="text-xs text-muted">{s.note}</p>}</td>
                  <td className="text-sm">{s.email}<br /><span className="text-muted">{s.phone}</span></td>
                  <td><Badge tone={s.role === 'Manager' ? 'brand' : s.role === 'ReadOnly' ? 'gray' : 'green'}>{STAFF_ROLES[s.role].label}</Badge></td>
                  <td className="text-sm">{s.lastLoginAt ? dateTime(s.lastLoginAt) : <span className="text-muted">Never</span>}</td>
                  <td className="text-sm">{s.lastSeenAt ? dateTime(s.lastSeenAt) : <span className="text-muted">-</span>}</td>
                  <td>{s.active ? <Badge tone="green">Active</Badge> : <Badge tone="gray">Off</Badge>}</td>
                  <td className="text-right">{s.id !== user?.staff?.id && <Button size="sm" variant="outline" onClick={() => setEdit(s)}><Pencil className="size-3.5" /> Edit</Button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
      {manage && (
        <div className="mt-6 grid gap-3 sm:grid-cols-3">
          {(Object.keys(STAFF_ROLES) as StaffRole[]).map((r) => (
            <div key={r} className="card p-4 text-sm"><p className="flex items-center gap-1.5 font-semibold"><UsersRound className="size-4 text-brand" /> {STAFF_ROLES[r].label}</p><p className="mt-1 text-muted">{STAFF_ROLES[r].text}</p></div>
          ))}
        </div>
      )}
      {edit && <StaffForm staff={edit === 'new' ? null : edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); void qc.invalidateQueries({ queryKey: ['staff'] }) }} />}
      {pw && <MyPassword onClose={() => setPw(false)} />}
    </div>
  )
}

function StaffForm({ staff, onClose, onSaved }: { staff: Staff | null; onClose: () => void; onSaved: () => void }) {
  const zones = { data: useWorkZone().info }
  const [f, setF] = useState({ name: staff?.name ?? '', email: staff?.email ?? '', phone: staff?.phone ?? '', role: staff?.role ?? ('Staff' as StaffRole), active: staff?.active ?? true, note: staff?.note ?? '', password: '', timeZone: staff?.timeZone ?? '' })
  const save = useMutation({
    mutationFn: () => (staff ? api.put(`/staff/${staff.id}`, { ...f, password: f.password || null, timeZone: f.timeZone || null }) : api.post('/staff', { ...f, timeZone: f.timeZone || null })),
    onSuccess: onSaved,
  })
  return (
    <Modal open onClose={onClose} title={staff ? `Edit ${staff.name}` : 'Add a staff login'}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); save.mutate() }}>
        <Input label="Name" required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        <div className="grid gap-3 sm:grid-cols-2">
          <Input label="Email (login)" type="email" required value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
          <PhoneInput label="Mobile (login)" value={f.phone} onChange={(v) => setF((s) => ({ ...s, phone: v }))} />
        </div>
        <Select label="Role" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value as StaffRole })} hint={STAFF_ROLES[f.role].text}>
          {(Object.keys(STAFF_ROLES) as StaffRole[]).map((r) => <option key={r} value={r}>{STAFF_ROLES[r].label}</option>)}
        </Select>
        <Input label={staff ? 'New password (leave empty to keep)' : 'Password'} type="password" autoComplete="new-password" required={!staff} minLength={8} value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} hint="At least 8 characters. Tell it to the staff member yourself." />
        <Select label="Time zone" value={f.timeZone} onChange={(e) => setF({ ...f, timeZone: e.target.value })} hint="For staff working from another country: their CRM follow-ups and to-do use this clock.">
          <option value="">Same as the agency ({zones.data?.options.find((o) => o.id === zones.data?.timeZone)?.short ?? '…'})</option>
          {(zones.data?.options ?? []).map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
        </Select>
        <Textarea label="Note (optional)" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} />
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-brand" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> Login active (switch off to stop this person logging in; their history stays)</label>
        <ErrorNote error={save.error} />
        <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={onClose}>Cancel</Button><Button type="submit" loading={save.isPending}>{staff ? 'Save' : 'Add staff login'}</Button></div>
      </form>
    </Modal>
  )
}

function MyPassword({ onClose }: { onClose: () => void }) {
  const { signOut } = useAuth()
  const [p, setP] = useState('')
  const save = useMutation({ mutationFn: () => api.put('/staff/me/password', { password: p }), onSuccess: () => signOut() })
  return (
    <Modal open onClose={onClose} title="Change my password" size="sm">
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); save.mutate() }}>
        <Input label="New password" type="password" autoComplete="new-password" minLength={8} required value={p} onChange={(e) => setP(e.target.value)} hint="At least 8 characters. You'll log in again afterwards." />
        <ErrorNote error={save.error} />
        <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={onClose}>Cancel</Button><Button type="submit" loading={save.isPending}>Change password</Button></div>
      </form>
    </Modal>
  )
}
