import { useQuery } from '@tanstack/react-query'
import { useAuth } from '../auth/AuthContext'
import { api } from './api'
import { money } from './format'

export interface Market { code: string; name: string; currency: string }
export interface FxRate { currency: string; rate: number; source?: string | null }
/** Match AccountController.Currency: rates = what prices are converted with (own when useOwnRoe, else the platform's daily ROE incl. an admin rate for this agency). */
export interface CurrencySettings {
  marketCode: string; tradeCurrencies: string[]; displayCurrency?: string | null; rates: FxRate[]
  effectiveDisplay?: string | null; useOwnRoe?: boolean; ownRates?: FxRate[]; platformRates?: FxRate[]; disclaimer?: string | null; asOf?: string | null
}
export const ROE_SOURCE: Record<string, string> = { own: 'your own rate', agency: 'rate set for your agency', admin: 'platform rate', market: 'platform daily rate' }

export const ALL_CURRENCIES = ['INR', 'AED', 'USD', 'EUR', 'GBP', 'SAR', 'QAR', 'OMR', 'SGD', 'THB', 'MYR', 'LKR', 'NPR', 'AUD', 'CAD']

/** 🇮🇳 from "IN" */
export const flag = (code?: string | null) =>
  code && code.length === 2 ? String.fromCodePoint(...[...code.toUpperCase()].map((c) => 127397 + c.charCodeAt(0))) : ''

export function useMarkets() {
  return useQuery({ queryKey: ['markets'], queryFn: () => api.get<Market[]>('/markets'), staleTime: 3_600_000 })
}

export function useCurrencySettings() {
  const { user } = useAuth()
  return useQuery({ queryKey: ['currency'], queryFn: () => api.get<CurrencySettings>('/account/currency'), enabled: !!user, staleTime: 300_000 })
}

/**
 * Converts another seller's price into the viewer's display currency using the viewer's own ROE.
 * Display only: payment always happens in the seller's currency.
 */
export function useFx() {
  const { data } = useCurrencySettings()
  const display = data?.effectiveDisplay ?? data?.displayCurrency
  const rates = new Map((data?.rates ?? []).map((r) => [r.currency, r.rate]))
  return (amount?: number | null, currency?: string | null): string | null => {
    if (amount == null || !display || !currency || currency === display) return null
    const r = rates.get(currency)
    if (!r) return null
    return `≈ ${money(amount * r, display)}`
  }
}

/** The amount in the viewer's display currency (their own exchange rates), to compare prices in different currencies; null when there is no rate. */
export function useFxValue() {
  const { data } = useCurrencySettings()
  const display = data?.effectiveDisplay ?? data?.displayCurrency ?? null
  const rates = new Map((data?.rates ?? []).map((r) => [r.currency, r.rate]))
  return (amount?: number | null, currency?: string | null): number | null => {
    if (amount == null || !currency) return null
    if (!display || currency === display) return amount
    const r = rates.get(currency)
    return r ? amount * r : null
  }
}

export function Fx({ amount, currency, className }: { amount?: number | null; currency?: string | null; className?: string }) {
  const fx = useFx()
  const { data } = useCurrencySettings()
  const text = fx(amount, currency)
  const src = data?.rates.find((r) => r.currency === currency)?.source
  return text ? <span className={className ?? 'block text-[11px] text-muted'} title={`Converted with the ${ROE_SOURCE[src ?? 'market'] ?? 'exchange rate'}, for information. ${data?.disclaimer ?? ''}`}>{text}</span> : null
}

/**
 * Equal amount at buying time (owner, 2 Dec 2026: "equal amount need to show somewhere, actual buying time"): on a booking, the total in the
 * buyer's currency at the platform ROE kept when it was booked, plus the same total at today's rate for the viewer when it differs. Information only.
 */
export function BookingFx({ total, currency, fx, isSeller, bookedAt }: { total: number; currency: string; fx?: { currency: string; rate: number; amount: number; at: string } | null; isSeller?: boolean; bookedAt?: string }) {
  const { data } = useCurrencySettings()
  const today = useFx()(total, currency)
  if (!fx && !today) return null
  const at = fx ? new Date(fx.at) : null
  // Bookings made before rates were kept got the first daily rate after their day: say whose day it is, not "at booking".
  const later = !!at && !!bookedAt && at.getTime() - new Date(bookedAt).getTime() > 36 * 3600_000
  return (
    <div className="col-span-2" data-booking-fx><dt className="label">Equal amount</dt><dd className="mt-0.5 space-y-0.5 text-xs text-muted">
      {fx && at && (
        <p title={`Platform ROE kept when the booking was made: 1 ${fx.currency} = ${(1 / fx.rate).toLocaleString('en-IN', { maximumFractionDigits: 4 })} ${currency}`}>
          <b className="text-ink">≈ {money(fx.amount, fx.currency)}</b> {isSeller ? 'for the buyer ' : ''}{later ? 'at the first rate kept after booking' : 'at booking'} · ROE 1 {fx.currency} = {(1 / fx.rate).toLocaleString('en-IN', { maximumFractionDigits: 4 })} {currency} · {at.toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' })}
        </p>
      )}
      {today && <p>{today} today ({ROE_SOURCE[data?.rates.find((r) => r.currency === currency)?.source ?? 'market'] ?? 'rate'})</p>}
      <p className="text-[11px]">{data?.disclaimer || `Priced and paid in ${currency}; the converted amount is for information only.`}</p>
    </dd></div>
  )
}

/** The rate used and the disclaimer, under a converted total (booking forms, payments). */
export function RoeNote({ currency, className }: { currency?: string | null; className?: string }) {
  const { data } = useCurrencySettings()
  const display = data?.effectiveDisplay ?? data?.displayCurrency
  if (!data || !currency || !display || currency === display) return null
  const r = data.rates.find((x) => x.currency === currency)
  if (!r) return null
  return (
    <p className={className ?? 'text-[11px] leading-4 text-muted'}>
      ROE 1 {display} = {(1 / r.rate).toLocaleString('en-IN', { maximumFractionDigits: 4 })} {currency} ({ROE_SOURCE[r.source ?? 'market'] ?? 'rate'}{r.source === 'market' && data.asOf ? `, ${new Date(data.asOf).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })}` : ''}).
      {' '}You pay in {currency}. {data.disclaimer}
    </p>
  )
}
