import { useEffect, useRef, useState } from 'react'
import { ArrowLeftRight, ChevronDown, UserCheck } from 'lucide-react'
import { useAuth } from '../auth/AuthContext'
import { getToken, setToken } from '../lib/api'
import { PLAN_NAMES } from '../lib/format'
import type { PlanTier } from '../lib/types'
import { cx } from './ui'

/** The Super admin's own token, kept while they act as an agency, so they can switch again or go back. */
const ADMIN_TOKEN_KEY = 'm4t.adminToken'
const adminToken = () => { try { return localStorage.getItem(ADMIN_TOKEN_KEY) } catch { return null } }
interface Agency { id: number; agencyName: string; contactName: string; plan: PlanTier; planName: string; city: string; status: string }

async function adminFetch<T>(method: string, url: string, token: string): Promise<T> {
  const res = await fetch(`/api${url}`, { method, headers: { Authorization: `Bearer ${token}` } })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error((data as { message?: string }).message ?? `Request failed (${res.status})`)
  return data as T
}

/** Top-bar dropdown for Super admins: open the app as any agency (one per plan for testing, or a real agency to help them). */
export function SwitchAgencyMenu() {
  const { user } = useAuth()
  const [open, setOpen] = useState(false)
  const [list, setList] = useState<Agency[] | null>(null)
  const [q, setQ] = useState('')
  const [error, setError] = useState<string | null>(null)
  const ref = useRef<HTMLDivElement>(null)
  const isSuper = user?.role === 'Admin' && (user.adminRole ?? 'SuperAdmin') === 'SuperAdmin'
  const token = isSuper ? getToken() : adminToken()
  useEffect(() => {
    if (!open) return
    const h = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', h)
    return () => document.removeEventListener('mousedown', h)
  }, [open])
  useEffect(() => {
    if (!open || !token) return
    setError(null)
    adminFetch<Agency[]>('GET', `/admin/switch/agencies${q ? `?q=${encodeURIComponent(q)}` : ''}`, token).then(setList).catch((e: Error) => setError(e.message))
  }, [open, q, token])
  if (!token || (!isSuper && !user?.actingAdmin)) return null

  const pick = async (a: Agency) => {
    try {
      const r = await adminFetch<{ token: string }>('POST', `/admin/switch/${a.id}`, token)
      try { if (isSuper) localStorage.setItem(ADMIN_TOKEN_KEY, getToken()!) } catch { /* ignore */ }
      setToken(r.token)
      window.location.href = '/app'
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not switch.') }
  }
  return (
    <div className="relative" ref={ref}>
      <button onClick={() => setOpen((o) => !o)} className="flex items-center gap-1.5 rounded-lg border border-line px-2.5 py-1.5 text-sm font-semibold whitespace-nowrap hover:border-brand" aria-expanded={open} title="Switch to agency">
        <ArrowLeftRight className="size-4" /> <span className="max-sm:hidden">Switch</span> <ChevronDown className="size-3.5" />
      </button>
      {open && (
        <div className="hx-pop absolute right-0 z-40 mt-1 w-80 rounded-xl border border-line bg-white p-2 shadow-xl">
          <input type="search" enterKeyHint="search" autoFocus className="input mb-2" placeholder="Search agency or email" value={q} onChange={(e) => setQ(e.target.value)} />
          {error && <p className="px-2 py-1 text-xs text-red-700">{error}</p>}
          <div className="max-h-80 overflow-auto">
            {!list ? <p className="px-2 py-2 text-sm text-muted">Loading…</p> : !list.length ? <p className="px-2 py-2 text-sm text-muted">No agencies yet.</p> : list.map((a) => (
              <button key={a.id} onClick={() => void pick(a)} className={cx('flex w-full items-center justify-between gap-2 rounded-lg px-2 py-2 text-left text-sm hover:bg-paper', user?.id === a.id && 'bg-brand-light')}>
                <span className="min-w-0"><span className="block truncate font-semibold">{a.agencyName}</span><span className="block truncate text-xs text-muted">{a.contactName} · {a.city}</span></span>
                <span className="shrink-0 rounded-full bg-brand-light px-2 py-0.5 text-[11px] font-semibold text-brand">{PLAN_NAMES[a.plan]}</span>
              </button>
            ))}
          </div>
          <p className="mt-1 px-2 text-[11px] text-muted">Everything you do as an agency is recorded in the audit log under your name.</p>
        </div>
      )}
    </div>
  )
}

/** Shown while a Super admin is acting as an agency. */
export function ActingBanner() {
  const { user } = useAuth()
  if (!user?.actingAdmin) return null
  const back = () => {
    const t = adminToken()
    setToken(t)
    try { localStorage.removeItem(ADMIN_TOKEN_KEY) } catch { /* ignore */ }
    window.location.href = t ? '/admin' : '/'
  }
  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-brand px-4 py-2 text-sm text-on-brand">
      <span className="flex items-center gap-2"><UserCheck className="size-4" /> You're acting as <b>{user.agencyName}</b> ({PLAN_NAMES[user.plan]}), signed in as {user.actingAdmin}.</span>
      <button onClick={back} className="rounded-md bg-white/15 px-3 py-1 font-semibold hover:bg-white/25">Switch back to admin</button>
    </div>
  )
}
