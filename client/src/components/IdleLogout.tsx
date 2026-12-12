// Idle logout for MP4 admins (VAPT, 25 Nov 2026): after 30 minutes without a click, key press, scroll or touch the admin is logged out.
// Activity in any tab counts (shared through localStorage), so working in a second tab does not log the first one out.
import { useEffect } from 'react'

const KEY = 'm4t.lastActive'
export function useIdleLogout(on: boolean, minutes: number, logout: () => void) {
  useEffect(() => {
    if (!on) return
    const mark = () => { try { localStorage.setItem(KEY, String(Date.now())) } catch { /* private window */ } }
    const last = () => { try { return Number(localStorage.getItem(KEY)) || Date.now() } catch { return Date.now() } }
    mark()
    let t = 0
    const onAct = () => { const n = Date.now(); if (n - t > 15_000) { t = n; mark() } } // write at most every 15 s
    const events = ['mousedown', 'keydown', 'scroll', 'touchstart', 'wheel'] as const
    events.forEach((e) => window.addEventListener(e, onAct, { passive: true }))
    const timer = window.setInterval(() => { if (Date.now() - last() > minutes * 60_000) logout() }, 30_000)
    return () => { events.forEach((e) => window.removeEventListener(e, onAct)); window.clearInterval(timer) }
  }, [on, minutes, logout])
}
