// Roles & screen access (owner, 28 Nov 2026: "User screen access on off or Read only ... if want to stop for some role and create some role").
// One editor for the MP4 admin team (/admin/roles, Super admin edits) and for an agency's staff logins (/app/staff-roles, the owner edits).
// Built-in roles are shown as templates with what they really allow today (read only; copy one to start a new role); custom roles get a level
// per screen area (Off / View / Full) and are given to people here. The server enforces it (RoleAccessGate); the menu hides Off screens.
import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Ban, Copy, Eye, Lock, Pencil, Plus, ShieldCheck, Trash2, UserRound, Users } from 'lucide-react'
import { api } from '../lib/api'
import type { AccessLevel } from '../lib/access'
import { confirmBox } from './Dialogs'
import { Badge, Button, Card, ErrorNote, Input, Select, Spinner, cx } from './ui'

interface Area { key: string; label: string; group: string; routes: string[]; locked: boolean; note?: string | null }
interface Role { id: string; name: string; base: string; builtIn: boolean; levels: Record<string, AccessLevel>; people: number[]; note?: string | null }
interface Person { id: number; name: string; email: string; baseRole: string; customRoleId?: string | null; active: boolean; locked: boolean; why?: string | null }
interface Book { areas: Area[]; roles: Role[]; people: Person[]; bases: string[]; canEdit: boolean }

const LEVELS: { v: AccessLevel; label: string; icon: typeof Ban; on: string }[] = [
  { v: 'Off', label: 'Off', icon: Ban, on: 'bg-slate-600 text-white' },
  { v: 'View', label: 'View only', icon: Eye, on: 'bg-amber-500 text-white' },
  { v: 'Full', label: 'Full', icon: Pencil, on: 'bg-emerald-600 text-white' },
]
const baseName = (b: string) => ({ ReadOnly: 'Read-only', SuperAdmin: 'Super admin', Owner: 'Agency owner' } as Record<string, string>)[b] ?? b

function LevelPick({ value, onChange, locked, disabled }: { value: AccessLevel; onChange: (v: AccessLevel) => void; locked?: boolean; disabled?: boolean }) {
  return (
    <div className="inline-flex shrink-0 overflow-hidden rounded-lg border border-line bg-white" role="radiogroup">
      {LEVELS.map((l) => {
        const no = disabled || (locked && l.v === 'Full')
        const I = l.icon
        return (
          <button key={l.v} type="button" role="radio" aria-checked={value === l.v} disabled={no} data-level={l.v} data-tap
            title={locked && l.v === 'Full' ? 'Only a Super admin / the owner changes these' : l.label}
            onClick={() => onChange(l.v)}
            className={cx('flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold transition-colors sm:px-3', value === l.v ? l.on : 'text-muted hover:bg-paper', no && value !== l.v && 'cursor-not-allowed opacity-40')}>
            <I className="size-3.5" /><span className="max-sm:hidden">{l.label}</span>
          </button>
        )
      })}
    </div>
  )
}

export function RolesEditor({ admin }: { admin: boolean }) {
  const base = admin ? '/admin/roles' : '/access/agency'
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['access', 'book', admin], queryFn: () => api.get<Book>(base) })
  const [sel, setSel] = useState<string | null>(null)
  const [draft, setDraft] = useState<{ id: string | null; name: string; base: string; note: string; levels: Record<string, AccessLevel> } | null>(null)
  const book = q.data
  const role = book?.roles.find((r) => r.id === sel) ?? null
  useEffect(() => { if (book && !sel && !draft) setSel(book.roles.find((r) => !r.builtIn)?.id ?? book.roles[1]?.id ?? book.roles[0]?.id ?? null) }, [book, sel, draft])

  const groups = useMemo(() => {
    const m = new Map<string, Area[]>()
    for (const a of book?.areas ?? []) m.set(a.group, [...(m.get(a.group) ?? []), a])
    return [...m.entries()]
  }, [book])

  const refresh = () => { void qc.invalidateQueries({ queryKey: ['access'] }); void qc.invalidateQueries({ queryKey: ['team'] }) }
  const save = useMutation({
    mutationFn: (d: NonNullable<typeof draft>) => api.put<{ id: string }>(base, { id: d.id, name: d.name, base: d.base, note: d.note, levels: d.levels }),
    onSuccess: (r) => { setDraft(null); setSel(r.id); refresh() },
  })
  const del = useMutation({ mutationFn: (id: string) => api.del(`${base}/${id}`), onSuccess: () => { setSel(null); refresh() } })
  const assign = useMutation({ mutationFn: (p: { personId: number; roleId: string | null }) => api.post(`${base}/assign`, p), onSuccess: refresh })

  if (q.isLoading) return <Spinner />
  if (!book) return <ErrorNote error={q.error} />
  const canEdit = book.canEdit

  const startNew = (from?: Role) => {
    const levels: Record<string, AccessLevel> = {}
    for (const a of book.areas) levels[a.key] = from?.levels[a.key] ?? 'View'
    const b = from && book.bases.includes(from.base) ? from.base : book.bases[book.bases.length - 2] ?? book.bases[0]
    setDraft({ id: null, name: from ? `${from.name} (copy)` : '', base: b, note: '', levels })
    setSel(null)
  }
  const startEdit = (r: Role) => setDraft({ id: r.id, name: r.name, base: r.base, note: r.note ?? '', levels: { ...r.levels } })

  const shown = draft ? draft.levels : role?.levels ?? {}
  const editing = !!draft
  const setLevel = (k: string, v: AccessLevel) => setDraft((d) => (d ? { ...d, levels: { ...d.levels, [k]: v } } : d))
  const counts = (lv: Record<string, AccessLevel>) => ({ off: Object.values(lv).filter((x) => x === 'Off').length, view: Object.values(lv).filter((x) => x === 'View').length, full: Object.values(lv).filter((x) => x === 'Full').length })

  return (
    <div className="grid gap-4 lg:grid-cols-[17rem_1fr]" data-roles-editor>
      {/* Roles */}
      <div className="space-y-3">
        {canEdit && <Button className="w-full" onClick={() => startNew()} data-role-new><Plus className="size-4" /> New role</Button>}
        <Card title="Your roles">
          {book.roles.filter((r) => !r.builtIn).length === 0 && <p className="text-sm text-muted">No roles yet. Start with <b>New role</b>, or copy a built-in role below.</p>}
          <div className="space-y-1.5">
            {book.roles.filter((r) => !r.builtIn).map((r) => { const c = counts(r.levels); return (
              <button key={r.id} type="button" onClick={() => { setDraft(null); setSel(r.id) }} data-role-item={r.name}
                className={cx('w-full rounded-lg border px-3 py-2 text-left transition-colors', sel === r.id && !draft ? 'border-brand bg-brand-light' : 'border-line hover:border-brand')}>
                <span className="flex items-center justify-between gap-2"><b className="truncate text-sm">{r.name}</b><span className="flex items-center gap-1 text-xs text-muted"><Users className="size-3.5" />{r.people.length}</span></span>
                <span className="mt-0.5 block text-xs text-muted">Based on {baseName(r.base)} · {c.full} full · {c.view} view · {c.off} off</span>
              </button>
            ) })}
          </div>
        </Card>
        <Card title="Built-in roles">
          <p className="mb-2 text-xs text-muted">They work exactly as before. Open one to see what it allows, or copy it to make your own.</p>
          <div className="space-y-1.5">
            {book.roles.filter((r) => r.builtIn).map((r) => (
              <button key={r.id} type="button" onClick={() => { setDraft(null); setSel(r.id) }} data-role-item={r.name}
                className={cx('flex w-full items-center gap-2 rounded-lg border px-3 py-2 text-left text-sm transition-colors', sel === r.id && !draft ? 'border-brand bg-brand-light' : 'border-line hover:border-brand')}>
                <Lock className="size-3.5 shrink-0 text-muted" /><span className="truncate">{r.name}</span>
              </button>
            ))}
          </div>
        </Card>
      </div>

      {/* The chosen role */}
      <div className="min-w-0 space-y-4">
        {!draft && !role && <Card><p className="text-sm text-muted">Choose a role on the left.</p></Card>}
        {(draft || role) && (
          <Card>
            {draft ? (
              <div className="grid gap-3 sm:grid-cols-[1fr_14rem]" data-role-form>
                <Input label="Role name" value={draft.name} maxLength={40} placeholder={admin ? 'e.g. Bookings desk' : 'e.g. Ticketing, Accounts, Sales'} onChange={(e) => setDraft({ ...draft, name: e.target.value })} required data-role-name />
                <Select label="Based on" value={draft.base} onChange={(e) => setDraft({ ...draft, base: e.target.value })} data-role-base
                  hint={admin ? 'Decides the to-do list and which audit entries they see.' : 'Decides special rights such as managing staff logins and approving payments (Manager).'}>
                  {book.bases.map((b) => <option key={b} value={b}>{baseName(b)}</option>)}
                </Select>
                <div className="sm:col-span-2"><Input label="Note (optional)" value={draft.note} maxLength={200} placeholder="What this role is for" onChange={(e) => setDraft({ ...draft, note: e.target.value })} /></div>
              </div>
            ) : role && (
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="flex items-center gap-2 text-lg font-bold">{role.builtIn ? <Lock className="size-4 text-muted" /> : <ShieldCheck className="size-5 text-brand" />}{role.name}</h2>
                  <p className="text-sm text-muted">{role.builtIn ? role.note : <>Based on {baseName(role.base)}{role.note ? ` · ${role.note}` : ''}</>}</p>
                </div>
                {canEdit && (
                  <div className="flex flex-wrap gap-2">
                    {!role.builtIn && <Button size="sm" onClick={() => startEdit(role)} data-role-edit><Pencil className="size-3.5" /> Edit</Button>}
                    {!(role.base === 'SuperAdmin' || role.base === 'Owner') && <Button size="sm" variant="outline" onClick={() => startNew(role)} data-role-copy><Copy className="size-3.5" /> Copy</Button>}
                    {!role.builtIn && <Button size="sm" variant="outline" className="text-red-700" loading={del.isPending} data-role-delete
                      onClick={async () => { if (await confirmBox(`Delete the role "${role.name}"? ${role.people.length ? `Its ${role.people.length} people go back to ${baseName(role.base)}.` : ''}`, { title: 'Delete role', okLabel: 'Delete', danger: true })) del.mutate(role.id) }}><Trash2 className="size-3.5" /></Button>}
                  </div>
                )}
              </div>
            )}
          </Card>
        )}

        {(draft || role) && (
          <Card title="Screens" action={<span className="flex flex-wrap gap-1.5 text-xs">{LEVELS.map((l) => <span key={l.v} className={cx('rounded-full px-2 py-0.5 font-semibold', l.on)}>{l.label}</span>)}</span>}>
            <p className="mb-3 text-xs text-muted"><b>Off</b>: hidden from the menu and every action refused. <b>View only</b>: can open and read, can't change anything. <b>Full</b>: can work there.
              Dashboard, profile, appearance, the to-do and the bell are always open.</p>
            <div className="space-y-4">
              {groups.map(([g, areas]) => (
                <div key={g} data-role-group={g}>
                  <div className="mb-1.5 flex items-center justify-between gap-2 border-b border-line pb-1">
                    <h3 className="text-xs font-bold uppercase tracking-wide text-muted">{g}</h3>
                    {editing && (
                      <span className="flex gap-1 text-[11px]">
                        {LEVELS.map((l) => <button key={l.v} type="button" className="rounded px-1.5 py-0.5 text-brand hover:bg-brand-light" data-group-all={l.v}
                          onClick={() => setDraft((d) => d && ({ ...d, levels: { ...d.levels, ...Object.fromEntries(areas.map((a) => [a.key, a.locked && l.v === 'Full' ? 'View' : l.v])) } }))}>All {l.label.toLowerCase()}</button>)}
                      </span>
                    )}
                  </div>
                  <div className="divide-y divide-line-soft">
                    {areas.map((a) => (
                      <div key={a.key} className="flex items-center justify-between gap-3 py-2" data-area={a.key}>
                        <div className="min-w-0">
                          <p className="flex items-center gap-1.5 text-sm font-medium">{a.locked && <Lock className="size-3 text-muted" />}{a.label}</p>
                          {a.note && <p className="text-xs text-muted">{a.note}</p>}
                        </div>
                        <LevelPick value={shown[a.key] ?? 'Off'} locked={a.locked} disabled={!editing} onChange={(v) => setLevel(a.key, v)} />
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
            {draft && (
              <div className="m4t-sticky-save sticky bottom-0 -mx-4 mt-4 flex flex-wrap items-center justify-end gap-2 border-t border-line bg-white/95 px-4 py-3 backdrop-blur">
                <ErrorNote error={save.error} />
                <Button variant="outline" onClick={() => { setDraft(null); if (!sel) setSel(book.roles[0]?.id ?? null) }}>Cancel</Button>
                <Button loading={save.isPending} disabled={draft.name.trim().length < 2} onClick={() => save.mutate(draft)} data-role-save>Save role</Button>
              </div>
            )}
          </Card>
        )}

        {role && !role.builtIn && !draft && (
          <Card title={admin ? 'Admins with this role' : 'Staff logins with this role'}>
            <ErrorNote error={assign.error} />
            {book.people.length === 0 && <p className="text-sm text-muted">{admin ? 'No other admins yet: add them on Admin Team.' : 'No staff logins yet: add them on Staff logins.'}</p>}
            <div className="divide-y divide-line-soft">
              {book.people.map((p) => {
                const has = p.customRoleId === role.id
                const other = p.customRoleId && !has ? book.roles.find((r) => r.id === p.customRoleId)?.name : null
                return (
                  <div key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2" data-person={p.email}>
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="grid size-8 shrink-0 place-items-center rounded-full bg-paper text-muted"><UserRound className="size-4" /></span>
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium">{p.name} {!p.active && <Badge tone="gray">Off</Badge>}</p>
                        <p className="truncate text-xs text-muted">{p.email} · now: {p.customRoleId ? (has ? role.name : other) : baseName(p.baseRole)}</p>
                      </div>
                    </div>
                    {canEdit && (has
                      ? <Button size="sm" variant="outline" loading={assign.isPending} onClick={() => assign.mutate({ personId: p.id, roleId: null })} data-person-remove>Remove</Button>
                      : <Button size="sm" disabled={p.locked} title={p.why ?? undefined} loading={assign.isPending} data-person-give
                          onClick={async () => { if (await confirmBox(`Give ${p.name} the role "${role.name}"? Their built-in role becomes ${baseName(role.base)}${admin ? '' : ' and they log in again'}.`, { title: 'Give role', okLabel: 'Give role' })) assign.mutate({ personId: p.id, roleId: role.id }) }}>Give this role</Button>)}
                    {p.locked && p.why && <p className="w-full text-xs text-muted">{p.why}</p>}
                  </div>
                )
              })}
            </div>
          </Card>
        )}
      </div>
    </div>
  )
}
