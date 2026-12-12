import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { api, ApiError, clearServer, ensureServer, getServer, getToken, setToken, setUnauthorizedHandler } from '../lib/api'
import type { User } from '../lib/types'

interface AuthState {
  user: User | null
  loading: boolean
  signIn: (token: string, user: User) => void
  /** reason 'user' (Logout button) / 'idle' (30 min idle) also writes "Logged out" in the audit log, with the IP (28 Nov 2026). */
  signOut: (reason?: 'user' | 'idle') => void
  refresh: () => Promise<void>
  setUser: (u: User) => void
  /** Controls the shared Login / Partner Signup modal. */
  loginOpen: boolean
  /** The email / mobile to fill in (approval email's Log in button, 28 Nov 2026). */
  loginPrefill: string
  openLogin: (prefill?: unknown) => void
  closeLogin: () => void
}

const AuthContext = createContext<AuthState | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null)
  const [loading, setLoading] = useState(!!getToken())
  const [loginOpen, setLoginOpen] = useState(false)
  const [loginPrefill, setLoginPrefill] = useState('')
  const qc = useQueryClient()

  const signOut = useCallback((reason?: 'user' | 'idle') => {
    const tok = getToken()
    if (reason && tok) {
      try { void fetch('/api/auth/logout', { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok}` }, body: JSON.stringify({ reason }) }).catch(() => {}) } catch { /* the log entry is extra */ }
    }
    setToken(null)
    clearServer()
    setUser(null)
    qc.clear()
  }, [qc])

  const refresh = useCallback(async () => {
    if (!getToken()) { setLoading(false); return }
    try {
      setUser(await api.get<User>('/auth/me'))
    } catch (e) {
      // Only an invalid or expired token signs the user out. Network blips and rate limits keep the session.
      if (e instanceof ApiError && (e.status === 401 || e.status === 403 || e.status === 404)) signOut()
    } finally {
      setLoading(false)
    }
  }, [signOut])

  useEffect(() => {
    setUnauthorizedHandler(signOut)
    // Cluster mode: a server for this agent (again after 6 hours, so new servers get users too).
    const s = getServer()
    if (getToken() && (!s || Date.now() - s.at > 6 * 3600_000)) void ensureServer().then(() => refresh()); else void refresh()
  }, [refresh, signOut])

  const value = useMemo<AuthState>(() => ({
    user,
    loading,
    signIn: (token, u) => { setToken(token); setUser(u); setLoginOpen(false); void ensureServer() },
    signOut,
    refresh,
    setUser,
    loginOpen,
    loginPrefill,
    openLogin: (prefill?: unknown) => { if (typeof prefill === 'string' && prefill) setLoginPrefill(prefill); setLoginOpen(true) },
    closeLogin: () => setLoginOpen(false),
  }), [user, loading, signOut, refresh, loginOpen, loginPrefill])

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider')
  return ctx
}
