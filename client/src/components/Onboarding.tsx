// Agency onboarding (owner, 26 Nov 2026): "How did you know about us?" on sign-up and the agency's MP4 account manager.
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Mail, MessageCircle, Phone, UserRoundCheck } from 'lucide-react'
import { api } from '../lib/api'
import { date } from '../lib/format'
import type { User } from '../lib/types'
import { Button, Card, ErrorNote, Input, Modal, Select } from './ui'
import { brandName } from '../lib/brand'

export const OTHER = 'Other'
export interface ManagerOption { id: number; name: string; email: string; role: string; active: boolean; agencies: number }

export function useHeardFromOptions() {
  return useQuery({ queryKey: ['heard-from'], queryFn: () => api.get<{ sources: string[]; required: boolean }>('/public/heard-from'), staleTime: 300_000 })
}
export function useManagers() {
  return useQuery({ queryKey: ['admin', 'onboard-managers'], queryFn: () => api.get<ManagerOption[]>('/admin/onboarding/managers'), staleTime: 60_000 })
}

/** Sign-up: the drop-down + the "Other" text box. */
export function HeardFromField({ value, text, onChange, joined }: { value: string; text: string; onChange: (v: string, t: string) => void; joined?: boolean }) {
  const { data } = useHeardFromOptions()
  if (!data) return null
  const required = data.required && !joined
  return (
    <div className="grid gap-4 sm:grid-cols-2" data-heard-from>
      <Select label="How did you come to know about us?" value={value} onChange={(e) => onChange(e.target.value, e.target.value === OTHER ? text : '')} required={required}
        hint={joined ? 'Optional: you are joining through an agency\'s link' : undefined}>
        <option value="">Choose…</option>
        {data.sources.map((s) => <option key={s}>{s}</option>)}
      </Select>
      {value === OTHER && <Input label="Please tell us where" value={text} onChange={(e) => onChange(value, e.target.value)} required={required} maxLength={200} />}
    </div>
  )
}

/** Agency: "Your account manager" (Dashboard + My Profile). Hidden when none or admin switched it off. */
export function AccountManagerCard({ compact }: { compact?: boolean }) {
  const { data } = useQuery({ queryKey: ['account-manager'], queryFn: () => api.get<{ id: number; name: string; email: string; phone: string; whatsApp?: string | null; since?: string | null } | null>('/account/manager'), staleTime: 300_000 })
  if (!data) return null
  const initials = data.name.split(' ').map((w) => w[0]).join('').slice(0, 2).toUpperCase()
  return (
    <Card className={compact ? 'mb-6' : undefined} title={<span className="flex items-center gap-2"><UserRoundCheck className="size-4" /> Your account manager</span>}>
      <div className="flex flex-wrap items-center gap-4" data-account-manager>
        <span className="flex size-12 shrink-0 items-center justify-center rounded-full bg-brand text-lg font-bold text-on-brand">{initials}</span>
        <div className="min-w-0 flex-1">
          <p className="font-semibold">{data.name}</p>
          <p className="text-xs text-muted">{brandName()}{data.since ? ` · looking after you since ${date(data.since)}` : ''}. Ask them about plans, selling, payments or anything on the platform.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {data.phone && <a className="inline-flex items-center gap-1 rounded-lg border border-line px-3 py-1.5 text-sm font-semibold" href={`tel:${data.phone}`}><Phone className="size-4" /> Call</a>}
          {data.whatsApp && <a className="inline-flex items-center gap-1 rounded-lg border border-line px-3 py-1.5 text-sm font-semibold text-emerald-700" href={data.whatsApp} target="_blank" rel="noreferrer"><MessageCircle className="size-4" /> WhatsApp</a>}
          <a className="inline-flex items-center gap-1 rounded-lg border border-line px-3 py-1.5 text-sm font-semibold" href={`mailto:${data.email}`}><Mail className="size-4" /> Email</a>
        </div>
      </div>
    </Card>
  )
}

/** Admin → Agents: set the agency's account manager and how it came to know us. */
export function ManagerModal({ user, onClose, onDone }: { user: User; onClose: () => void; onDone: (u: User) => void }) {
  const qc = useQueryClient()
  const managers = useManagers()
  const opts = useHeardFromOptions()
  const [manager, setManager] = useState(String(user.accountManagerId ?? ''))
  const [source, setSource] = useState(user.heardFrom ?? '')
  const [text, setText] = useState(user.heardFromText ?? '')
  const save = useMutation({
    mutationFn: () => api.put<User>(`/admin/users/${user.id}/manager`, { managerId: manager ? Number(manager) : null, heardFrom: source || null, heardFromText: source === OTHER ? text : null }),
    onSuccess: (u) => { void qc.invalidateQueries({ queryKey: ['admin'] }); onDone(u) },
  })
  return (
    <Modal open onClose={onClose} title={`Account manager · ${user.agencyName}`} size="sm">
      <div className="space-y-4" data-manager-modal>
        <Select label="Account manager" value={manager} onChange={(e) => setManager(e.target.value)} data-manager-select
          hint="The manager gets this agency's plan, account and fee alerts; the agency sees the manager's name, phone and email.">
          <option value="">No manager</option>
          {(managers.data ?? []).filter((m) => m.active || String(m.id) === manager).map((m) => <option key={m.id} value={m.id}>{m.name} · {m.role} · {m.agencies} agencies</option>)}
        </Select>
        <Select label="How they came to know about us" value={source} onChange={(e) => setSource(e.target.value)}>
          <option value="">Not asked</option>
          {(opts.data?.sources ?? []).map((s) => <option key={s}>{s}</option>)}
          {source && !(opts.data?.sources ?? []).includes(source) && <option>{source}</option>}
        </Select>
        {source === OTHER && <Input label="Where" value={text} onChange={(e) => setText(e.target.value)} maxLength={200} />}
        <ErrorNote error={save.error} />
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={() => save.mutate()} loading={save.isPending}>Save</Button>
        </div>
      </div>
    </Modal>
  )
}
