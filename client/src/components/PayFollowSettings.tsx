import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { BellRing } from 'lucide-react'
import { api } from '../lib/api'
import { Button, Card, ErrorNote, Input } from './ui'

interface S { auto: boolean; daysBefore: number; overdueEvery: number; overdueMax: number; whatsApp: boolean; creditDays: number; notifySeller: boolean }

/** Admin → Payments & payouts: automatic payment reminders for buyers (Payments follow-up). */
export function PayFollowSettings() {
  const qc = useQueryClient()
  const { data } = useQuery({ queryKey: ['payfollow', 'settings'], queryFn: () => api.get<S>('/admin/payfollow/settings') })
  const [s, setS] = useState<S | null>(null)
  useEffect(() => { if (data) setS(data) }, [data])
  const save = useMutation({ mutationFn: (v: S) => api.put<S>('/admin/payfollow/settings', v), onSuccess: (d) => { qc.setQueryData(['payfollow', 'settings'], d); setS(d) } })
  if (!s) return null
  const set = (p: Partial<S>) => setS({ ...s, ...p })
  const n = (v: string) => Math.max(0, Number(v) || 0)
  const dirty = JSON.stringify(s) !== JSON.stringify(data)
  return (
    <Card title={<span className="flex items-center gap-2"><BellRing className="size-4" /> Automatic payment reminders</span>} className="mb-6">
      <div className="space-y-4 p-5">
        <label className="flex items-start gap-3"><input type="checkbox" className="mt-1 accent-brand" checked={s.auto} onChange={(e) => set({ auto: e.target.checked })} />
          <span className="text-sm"><b>Send reminders automatically</b><span className="block text-xs text-muted">Buyers are reminded of unpaid bookings and holiday instalments (alert + email{s.whatsApp ? ' + WhatsApp' : ''}). Suppliers can always remind by hand on Payments follow-up.</span></span></label>
        <div className="grid gap-3 sm:grid-cols-4">
          <Input label="Days before the due date" type="number" min={0} max={30} value={s.daysBefore} onChange={(e) => set({ daysBefore: n(e.target.value) })} hint="0 = no early reminder; always on the day" disabled={!s.auto} />
          <Input label="Overdue: remind every (days)" type="number" min={1} max={30} value={s.overdueEvery} onChange={(e) => set({ overdueEvery: Math.max(1, n(e.target.value)) })} disabled={!s.auto} />
          <Input label="Overdue: at most (times)" type="number" min={0} max={20} value={s.overdueMax} onChange={(e) => set({ overdueMax: n(e.target.value) })} disabled={!s.auto} />
          <Input label="Credit accounts: nothing paid for (days)" type="number" min={0} max={180} value={s.creditDays} onChange={(e) => set({ creditDays: n(e.target.value) })} hint="0 = off" disabled={!s.auto} />
        </div>
        <div className="flex flex-wrap gap-5 text-sm">
          <label className="flex items-center gap-2"><input type="checkbox" className="accent-brand" checked={s.whatsApp} onChange={(e) => set({ whatsApp: e.target.checked })} disabled={!s.auto} /> Also by WhatsApp</label>
          <label className="flex items-center gap-2"><input type="checkbox" className="accent-brand" checked={s.notifySeller} onChange={(e) => set({ notifySeller: e.target.checked })} disabled={!s.auto} /> Tell the supplier when a payment becomes overdue</label>
        </div>
        <ErrorNote error={save.error} />
        <div className="flex justify-end"><Button onClick={() => save.mutate(s)} loading={save.isPending} disabled={!dirty}>Save</Button></div>
      </div>
    </Card>
  )
}
