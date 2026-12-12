// "Last login" (owner, 30 Nov 2026: "in any login small text" → your last login, like a bank): right after every login (MP4 admin, agency
// owner, staff login) a small line at the top of the first page: when and where the previous login was, and failed attempts since, with
// "Not you? Change your password". Once per login (per token, in this browser), closes itself after 20 s or with ×.
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ShieldAlert, ShieldCheck, X } from 'lucide-react'
import { api, getToken } from '../lib/api'

interface LastLogin { at?: string | null; ip?: string | null; city?: string | null; country?: string | null; failedSince: number; firstLogin: boolean }

const seenKey = () => { const t = getToken() ?? ''; return `m4t.lastlogin.${t.slice(-24)}` }

export function LastLoginNote({ admin }: { admin?: boolean }) {
  const [open, setOpen] = useState(() => { try { return !!getToken() && sessionStorage.getItem(seenKey()) !== '1' && localStorage.getItem(seenKey()) !== '1' } catch { return false } })
  const q = useQuery({ queryKey: ['last-login'], queryFn: () => api.get<LastLogin>('/account/last-login'), enabled: open, staleTime: Infinity, retry: false })
  const close = () => { setOpen(false); try { localStorage.setItem(seenKey(), '1') } catch { /* storage blocked */ } }
  useEffect(() => {
    if (!open || !q.data) return
    try { localStorage.setItem(seenKey(), '1') } catch { /* storage blocked */ }
    // Failed attempts stay until closed; a plain line goes by itself.
    if (q.data.failedSince > 0) return
    const id = setTimeout(() => setOpen(false), 20_000)
    return () => clearTimeout(id)
  }, [open, q.data])
  const d = q.data
  if (!open || !d || d.firstLogin || !d.at) return null
  const where = [d.city, d.country].filter(Boolean).join(', ')
  const warn = d.failedSince > 0
  return (
    <div role="status" data-last-login={warn ? 'warn' : 'ok'}
      className={`mb-3 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border px-3 py-1.5 text-xs ${warn ? 'border-amber-300 bg-amber-50 text-amber-900 dark:bg-amber-950 dark:text-amber-100' : 'border-line bg-white/70 text-muted dark:bg-white/5'}`}>
      {warn ? <ShieldAlert className="h-3.5 w-3.5 shrink-0" aria-hidden /> : <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-emerald-600" aria-hidden />}
      <span>
        Last login: <b className="text-ink">{new Date(d.at).toLocaleString()}</b>
        {where ? <> · {where}</> : null}
        {d.ip ? <span className="opacity-75"> ({d.ip})</span> : null}
        {warn && <> · <b>{d.failedSince} failed login attempt{d.failedSince === 1 ? '' : 's'} since</b></>}
      </span>
      <Link to={admin ? '/admin/profile' : '/app/profile'} className="font-semibold text-brand underline-offset-2 hover:underline" onClick={close}>Not you? Change your password</Link>
      <button type="button" onClick={close} aria-label="Close" className="ms-auto rounded p-0.5 hover:bg-black/5"><X className="h-3.5 w-3.5" /></button>
    </div>
  )
}
