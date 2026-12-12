import { useAuth } from '../auth/AuthContext'
import { PHONE_HINT, normalisePhone } from '../lib/phone'
import { useEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { UserRound } from 'lucide-react'
import { api } from '../lib/api'
import { date, plural } from '../lib/format'
import { Input, cx } from './ui'

export interface CustomerTraveller { name: string; age?: number | null; gender?: string | null }
export interface CustomerMatch { customerId?: number | null; name: string; phone?: string | null; email?: string | null; travellers: CustomerTraveller[]; source: string; lastAt?: string | null }

/**
 * Customer look-up (owner, 23 Nov 2026): type a phone number, email or name and pick from your own agency's customers
 * (saved list, past bookings, CRM enquiries, website orders); picking fills the contact and offers the travellers of the last booking.
 */
export function CustomerInput({ label, value, onChange, onPick, type = 'text', placeholder, phone, required }: {
  label: string; value: string; onChange: (v: string) => void; onPick: (c: CustomerMatch) => void; type?: string; placeholder?: string
  /** A customer mobile (24 Nov 2026): required, the country code is added on leaving the box (local number → the agency's market code). */
  phone?: boolean; required?: boolean
}) {
  const market = useAuth().user?.marketCode ?? 'IN'
  const bad = !!phone && value.trim().length > 0 && normalisePhone(value, market) == null
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => { const t = setTimeout(() => setQ(value.trim()), 300); return () => clearTimeout(t) }, [value])
  const res = useQuery({ queryKey: ['customer-lookup', q], queryFn: () => api.get<CustomerMatch[]>(`/customers/lookup?q=${encodeURIComponent(q)}`), enabled: q.length >= 3, staleTime: 30_000 })
  useEffect(() => {
    const onDoc = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', onDoc)
    return () => document.removeEventListener('mousedown', onDoc)
  }, [])
  const list = res.data ?? []
  return (
    <div ref={box} className="relative">
      <Input label={label} type={phone ? 'tel' : type} value={value} placeholder={placeholder} autoComplete="off" required={required ?? phone} data-phone={phone ? '' : undefined}
        onFocus={() => setOpen(true)} onChange={(e) => { onChange(e.target.value); setOpen(true) }}
        onBlur={() => { if (phone) { const n = normalisePhone(value, market); if (n && n !== value) onChange(n) } }}
        hint={phone ? <span className={bad ? 'text-red-700' : ''}>{bad ? "That doesn't look like a mobile number. " : ''}{PHONE_HINT}</span> : undefined} />
      {open && q.length >= 3 && list.length > 0 && (
        <ul role="listbox" className="hx-pop absolute z-40 mt-1 max-h-72 w-full min-w-72 overflow-auto rounded-lg border border-line bg-white py-1 shadow-lg">
          <li className="px-3 py-1 text-[11px] font-semibold tracking-wide text-muted uppercase">Your customers</li>
          {list.map((c, i) => (
            <li key={i}>
              <button type="button" className="flex w-full items-start gap-2 px-3 py-2 text-left text-sm hover:bg-paper" onMouseDown={(e) => e.preventDefault()} onClick={() => { onPick(c); setOpen(false) }}>
                <UserRound className="mt-0.5 size-4 shrink-0 text-brand" />
                <span className="min-w-0 flex-1">
                  <b>{c.name || 'Customer'}</b>
                  <span className="block truncate text-xs text-muted">{[c.phone, c.email].filter(Boolean).join(' · ')}</span>
                  <span className="block text-xs text-muted">{c.source}{c.lastAt ? ` · ${date(c.lastAt)}` : ''}{c.travellers.length ? ` · ${plural(c.travellers.length, 'traveller')}` : ''}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** "Use the travellers from the last booking": fills the traveller rows the form already shows (names, ages, gender; never passport details). */
export function fillTravellers<T extends { name: string; age?: number | null; gender?: string | null }>(rows: T[], from: CustomerTraveller[]): T[] {
  return rows.map((r, k) => (from[k] ? { ...r, name: from[k].name, age: from[k].age ?? r.age ?? null, gender: from[k].gender ?? r.gender ?? '' } : r))
}

export function SourceBadge({ source }: { source: string }) {
  return <span className={cx('rounded-full px-2 py-0.5 text-[11px] font-semibold', source === 'Manual' ? 'bg-brand-light text-brand' : 'bg-paper text-muted')}>{source === 'Manual' ? 'Added by you' : `From ${source.toLowerCase()}`}</span>
}
