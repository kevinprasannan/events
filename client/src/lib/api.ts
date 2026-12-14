import { reportLookWarning } from '../components/LookWarning'
import { toast, toastError } from '../components/Dialogs'

/**
 * A notice after every action (owner, 24 Nov 2026: "every action some notification and alerts"): each saving call (POST / PUT / PATCH /
 * DELETE) shows a short toast, the server's own message when it sends one; a failure shows the error. Searches, quotes, look-ups, logins and
 * background calls stay quiet.
 */
const QUIET = /\/(auth|search|quote|options|recheck|lookup|parse|locate|reverse|notifications|looks?|presence|heartbeat|maps|places|ai|seen|read|preview|track|todo\/count|flights\/routes|flight-master\/journey|customers\/lookup|payassist|fetch|checkout|buy|scan)(\/|\?|$)|\/events\/checkin|\/payments\/verify|\/transfer-limits\/(check|route)|\/mini-sites\/copy|\/sites\/[^/]+\/chat(\/(availability|booking))?(\?|$)|\/tours\/(?!reset)|\/chat\/[^/]+\/[^/]+\/read/i
const DONE: Record<string, string> = {
  confirm: 'Confirmed', cancel: 'Cancelled', approve: 'Approved', reject: 'Rejected', withdraw: 'Withdrawn', accept: 'Accepted', decline: 'Declined',
  messages: 'Message sent', message: 'Message sent', email: 'Email sent', archive: 'Saved', 'mail-in': 'Saved', send: 'Sent', reply: 'Reply sent', remind: 'Reminder sent', publish: 'Published', restore: 'Restored',
  pause: 'Paused', resume: 'Resumed', block: 'Blocked', unblock: 'Unblocked', password: 'Password changed', upload: 'File uploaded', uploads: 'File uploaded',
  review: 'Review saved', decide: 'Decision saved', status: 'Status updated', stage: 'Stage updated', activities: 'Activity logged', corrections: 'Correction request sent',
  respond: 'Answer sent', acknowledge: 'Acknowledged', checkin: 'Checked in', counter: 'Counter offer sent', 'mark-paid': 'Marked as paid', received: 'Payment recorded',
  invite: 'Invitation sent', subscribe: 'Subscribed', 'payment-link': 'Payment link sent', 'send-now': 'Sent', 'run-reviews': 'Review requests sent', redeem: 'Redeemed',
  refunded: 'Marked refunded', rate: 'Thank you for rating', rotate: 'New key created', resell: 'Listed for resale', apply: 'Applied', 'booked-elsewhere': 'Recorded',
  'offline-complete': 'Marked completed', done: 'Marked done', dispute: 'Reported', suspend: 'Suspended', enable: 'Switched on', disable: 'Switched off',
  book: 'Booking sent', bookings: 'Booking sent', orders: 'Order placed', complaints: 'Request sent', 'ticket-reports': 'Report sent', test: 'Test done',
}
function actionNotice(method: string, url: string, data: unknown) {
  if (method === 'GET' || QUIET.test(url)) return
  const msg = (data as { message?: unknown } | undefined)?.message
  if (typeof msg === 'string' && msg.trim()) { toast(msg, (data as { ok?: boolean }).ok === false ? 'error' : 'success'); return }
  const last = url.split('?')[0].split('/').filter((x) => x && !/^\d+$/.test(x)).pop() ?? ''
  toast(DONE[last] ?? (method === 'DELETE' ? 'Removed' : method === 'POST' ? 'Done' : 'Saved'))
}

const TOKEN_KEY = 'm4t.token'

export function getToken(): string | null {
  try { return localStorage.getItem(TOKEN_KEY) } catch { return null }
}

export function setToken(token: string | null) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token)
    else localStorage.removeItem(TOKEN_KEY)
  } catch { /* storage unavailable */ }
}

export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

// ---- More than one server, spread by code (docs/load-balancer-plan.md) ----
// After login the main address hands out a server (Admin → Settings → Servers); calls then go there. Logins, the hand-out itself and
// health checks always use the main address. If that server stops answering, the browser asks for another one (no logout).
const BASE_KEY = 'm4t.apiBase'
type ApiBase = { url: string; nodeId: string; name: string; at: number }
const ENTRY_ONLY = /^\/(auth|cluster|health)(\/|$|\?)/
export function getServer(): ApiBase | null { try { const r = localStorage.getItem(BASE_KEY); return r ? JSON.parse(r) as ApiBase : null } catch { return null } }
function setServer(b: ApiBase | null) { try { if (b) localStorage.setItem(BASE_KEY, JSON.stringify(b)); else localStorage.removeItem(BASE_KEY) } catch { /* storage unavailable */ } }
export const clearServer = () => setServer(null)
/** Asks the main address for a server for this agent (skipping one that failed). No server given = stay on the main address. */
export async function ensureServer(exclude?: string): Promise<void> {
  const token = getToken()
  if (!token) { setServer(null); return }
  try {
    const r = await fetch(`/api/cluster/assign${exclude ? `?exclude=${encodeURIComponent(exclude)}` : ''}`, { headers: { Authorization: `Bearer ${token}` } })
    if (!r.ok) return
    const a = await r.json() as { url: string | null; nodeId: string | null; name: string | null }
    const url = a.url?.replace(/\/$/, '') ?? null
    setServer(url && url !== window.location.origin ? { url, nodeId: a.nodeId ?? '', name: a.name ?? '', at: Date.now() } : null)
  } catch { /* keep what we have */ }
}

/** Called when the API returns 401 for a signed-in user (the token expired). */
let onUnauthorized: (() => void) | null = null
export const setUnauthorizedHandler = (fn: () => void) => { onUnauthorized = fn }

let clientInfoCache: string | null = null
function clientInfo(): string {
  if (clientInfoCache) return clientInfoCache
  const parts: string[] = []
  const put = (k: string, v: unknown) => { if (v !== undefined && v !== null && v !== '') parts.push(`${k}=${encodeURIComponent(String(v))}`) }
  try {
    put('tz', Intl.DateTimeFormat().resolvedOptions().timeZone)
    put('lang', navigator.language)
    put('scr', `${screen.width}x${screen.height}${window.devicePixelRatio && window.devicePixelRatio !== 1 ? ` @${window.devicePixelRatio}x` : ''}`)
    put('cores', navigator.hardwareConcurrency)
    put('mem', (navigator as Navigator & { deviceMemory?: number }).deviceMemory)
    put('touch', navigator.maxTouchPoints > 0 ? 1 : 0)
  } catch { /* nothing */ }
  clientInfoCache = parts.join(';')
  return clientInfoCache
}

async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = {}
  const token = getToken()
  if (token) headers.Authorization = `Bearer ${token}`
  // Buy screens also list the agency's own stock (in-house booking for itself or a walk-in customer; owner, 24 Nov 2026).
  if (token) headers['X-M4T-Own'] = '1'
  // Device details for critical alert emails (time zone, language, screen, cores, memory, touch); never a name or anything personal.
  headers['X-M4T-Client'] = clientInfo()
  const isForm = body instanceof FormData
  if (body !== undefined && !isForm) headers['Content-Type'] = 'application/json'

  let res: Response | null = null
  for (let attempt = 0; attempt < 2; attempt++) {
    const server = token && !ENTRY_ONLY.test(url) ? getServer() : null
    try {
      res = await fetch(`${server?.url ?? ''}/api${url}`, {
        method,
        headers,
        body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
      })
      if (server && [502, 503, 504].includes(res.status) && attempt === 0) { await ensureServer(server.nodeId); if (method === 'GET') continue }
      break
    } catch {
      // That server stopped answering: get another one; repeat a read at once, ask to repeat a change (it may have gone through).
      if (server && attempt === 0) {
        await ensureServer(server.nodeId)
        if (method === 'GET') continue
        throw new ApiError(0, 'Switched to another server. Please try again.')
      }
      throw new ApiError(0, 'Cannot reach the server. Check your connection and try again.')
    }
  }
  if (!res) throw new ApiError(0, 'Cannot reach the server. Check your connection and try again.')

  reportLookWarning(res)
  if (res.status === 204) { actionNotice(method, url, undefined); return undefined as T }
  const text = await res.text()
  let data: unknown = undefined
  try { data = text ? JSON.parse(text) : undefined } catch { data = text }

  if (!res.ok || res.status === 202) {
    if (res.status === 401 && token) onUnauthorized?.()
    // ASP.NET model validation returns { errors: { field: [messages] } }. Show the first few in plain words.
    const fieldErrors = (data as { errors?: Record<string, string[]> })?.errors
    if (fieldErrors && typeof fieldErrors === 'object') {
      const fields = Object.keys(fieldErrors).map((k) => k.replace(/^\$\.?/, '').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase()).filter(Boolean)
      const m = fields.length ? `Please check these fields: ${fields.slice(0, 4).join(', ')}.` : 'Some fields are invalid. Please check the form.'
      if (method !== 'GET') toastError(m)
      throw new ApiError(res.status, m)
    }
    const msg = (data as { message?: string; title?: string })?.message
      ?? (data as { title?: string })?.title
      ?? (res.status === 429 ? 'Too many attempts. Please wait a minute and try again.' : `Request failed (${res.status})`)
    if (method !== 'GET' && res.status !== 401 && res.status !== 428 && !QUIET.test(url)) toastError(msg)
    throw new ApiError(res.status, msg)
  }
  actionNotice(method, url, data)
  return data as T
}

export const api = {
  get: <T>(url: string) => request<T>('GET', url),
  post: <T>(url: string, body?: unknown) => request<T>('POST', url, body ?? {}),
  put: <T>(url: string, body?: unknown) => request<T>('PUT', url, body ?? {}),
  patch: <T>(url: string, body?: unknown) => request<T>('PATCH', url, body ?? {}),
  del: <T>(url: string) => request<T>('DELETE', url),
  upload: (file: File) => {
    const fd = new FormData()
    fd.append('file', file)
    return request<{ url: string }>('POST', '/uploads', fd)
  },
}

/** Builds a query string, skipping empty values. */
export function qs(params: Record<string, string | number | boolean | null | undefined>) {
  const p = new URLSearchParams()
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== '' && v !== false) p.set(k, String(v))
  })
  const s = p.toString()
  return s ? `?${s}` : ''
}
