import { featureOn } from '../lib/products'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { MessageSquarePlus, Search, Sparkles } from 'lucide-react'
import { api } from '../lib/api'
import { date, money } from '../lib/format'
import type { InventoryCategory } from '../lib/types'
import { Badge, Button, Card, ErrorNote, cx } from './ui'

export interface AiParsed {
  category?: InventoryCategory | null; title?: string | null; origin?: string | null; destination?: string | null; travelDate?: string | null; endDate?: string | null
  nights?: number | null; adults: number; children: number; quantity: number; budget?: number | null; currency?: string | null; details?: string | null
  fields: { label: string; value: string }[]; keywords?: string | null; summary: string; provider: string
}

/** Which AI features this user can use now: null = available, else why not. */
export function useAiStatus() {
  return useQuery({ queryKey: ['ai-status'], queryFn: () => api.get<Record<string, string | null>>('/ai/status'), staleTime: 120_000 })
}

/** The agency's AI balance while "bookings earn free AI" is on (owner, 26 Nov 2026). */
export interface AiBalance {
  enabled: boolean; freePerDay: number; freeUsedToday: number; freeLeft: number; credits: number; creditsPerBooking: number; expiryDays: number
  nextExpiring?: number | null; nextExpiryAt?: string | null; pricePerRequest: number; walletBalance: number; blocked?: string | null
}
export function useAiBalance(enabled = true) {
  return useQuery({ queryKey: ['ai-balance'], queryFn: () => api.get<AiBalance>('/ai/balance'), staleTime: 30_000, enabled })
}

/** One line under the AI box: "AI today: 3 of 5 free · 40 earned credits (from bookings)". Nothing while the feature is off. */
export function AiBalanceLine({ className }: { className?: string }) {
  const b = useAiBalance().data
  if (!b?.enabled) return null
  return (
    <p className={cx('text-[11px] text-muted', className)} data-ai-balance>
      AI today: <b>{b.freeLeft} of {b.freePerDay} free</b> left · <b>{b.credits}</b> earned credit{b.credits === 1 ? '' : 's'} (from bookings)
      {b.freeLeft === 0 && b.credits === 0 && b.pricePerRequest > 0 && <> · then {money(b.pricePerRequest)} per request from <Link className="underline" to="/app/price-service">Wallet & Services</Link></>}
    </p>
  )
}

/** Wallet & Services: how AI is paid for (free each day, credits from bookings, then the wallet). */
export function AiBalanceCard() {
  const b = useAiBalance().data
  if (!b?.enabled) return null
  return (
    <Card title={<span className="flex items-center gap-2"><Sparkles className="size-4 text-brand" /> AI requests</span>} className="my-4"
      action={<Badge tone={b.blocked ? 'amber' : 'green'}>{b.blocked ? 'Top up or book' : 'Ready'}</Badge>}>
      <div className="grid gap-3 text-sm sm:grid-cols-3">
        <div><p className="text-xs text-muted">Free today</p><p className="text-lg font-semibold tabular-nums">{b.freeLeft} of {b.freePerDay}</p></div>
        <div><p className="text-xs text-muted">Earned credits (from bookings)</p><p className="text-lg font-semibold tabular-nums">{b.credits}</p>
          {b.nextExpiring && b.nextExpiryAt && <p className="text-xs text-muted">{b.nextExpiring} expire on {date(b.nextExpiryAt)}</p>}</div>
        <div><p className="text-xs text-muted">After that</p><p className="text-lg font-semibold tabular-nums">{b.pricePerRequest > 0 ? `${money(b.pricePerRequest)} / request` : 'Free'}</p></div>
      </div>
      <p className="mt-2 text-xs text-muted">
        Every confirmed booking you make or sell earns <b>{b.creditsPerBooking}</b> free AI request{b.creditsPerBooking === 1 ? '' : 's'}{b.expiryDays > 0 ? `, valid for ${b.expiryDays} days` : ''}.
        Used in this order: today's free requests, then your credits (oldest first), then the wallet. Only answers that work are counted.
      </p>
      {b.blocked && <p className="mt-1 text-sm font-semibold text-amber-800">{b.blocked}</p>}
    </Card>
  )
}

export const AI_REQUEST_KEY = 'm4t.aiRequest'

/**
 * AI search & requests (owner, 23 Nov 2026): type what you need in plain words, or paste a client's email / WhatsApp message;
 * the AI reads it into search filters or a product request. Shown only when admin has the feature on and a provider set up.
 */
export function AiAskBox({ onSearch, onFill, className }: { onSearch?: (p: AiParsed) => void; onFill?: (p: AiParsed) => void; className?: string }) {
  const status = useAiStatus()
  const nav = useNavigate()
  const qc = useQueryClient()
  const [text, setText] = useState('')
  const parse = useMutation({
    mutationFn: () => api.post<AiParsed>('/ai/parse', { text }),
    onSuccess: (p) => { if (onFill) onFill(p); else if (onSearch) onSearch(p) }, // Ask = search at once (owner, 27 Nov 2026: "nothing working")
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['ai-balance'] }) },
  })
  if (!status.data || status.data.search !== null) return null
  const p = parse.data
  const toRequest = (x: AiParsed) => { try { sessionStorage.setItem(AI_REQUEST_KEY, JSON.stringify(x)) } catch { /* private window */ } nav('/app/product-requests?ai=1') }
  return (
    <div className={cx('rounded-xl border border-brand/25 bg-brand-light/40 p-3', className)}>
      <form className="flex flex-col gap-2 sm:flex-row" onSubmit={(e) => { e.preventDefault(); if (text.trim().length >= 3) parse.mutate() }}>
        <div className="relative flex-1">
          <Sparkles className="pointer-events-none absolute top-3 left-3 size-4 text-brand" />
          <textarea className="input min-h-11 resize-y pl-9" rows={text.length > 90 ? 3 : 1} value={text} onChange={(e) => setText(e.target.value)} aria-label="Ask AI"
            placeholder={onFill ? 'Describe it in your words, or paste the client\'s message: the form is filled for you' : 'Ask AI: "4 tickets for a comedy show in Mumbai this weekend under 2,000 each", or paste a client\'s message'} />
        </div>
        <Button type="submit" loading={parse.isPending} disabled={text.trim().length < 3}><Sparkles className="size-4" /> {onFill ? 'Fill with AI' : 'Ask AI'}</Button>
      </form>
      <ErrorNote error={parse.error} />
      {p && !onFill && (
        <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
          <span className="text-muted">Understood:</span> <b>{p.summary || p.title}</b>
          {onSearch && <Button size="sm" variant="outline" onClick={() => onSearch(p)}><Search className="size-3.5" /> Search again</Button>}
          {featureOn('/app/product-requests') && <Button size="sm" variant="outline" onClick={() => toRequest(p)}><MessageSquarePlus className="size-3.5" /> Send as a product request</Button>}
        </div>
      )}
      {p && onFill && <p className="mt-2 text-xs text-muted">Filled from your text: <b>{p.summary || p.title}</b>. Check every field before sending.</p>}
      <AiBalanceLine className="mt-1" />
      <p className="mt-1 text-[11px] text-muted">AI can misread. It never invents prices or suppliers; check the result.</p>
    </div>
  )
}
