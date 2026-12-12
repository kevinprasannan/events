// Phone boxes everywhere (owner, 24 Nov 2026: "phone no code not there ... where even default agency country code .. if no idea take IN"):
// a local number gets the country code of the agency's market (India +91, UAE +971, US +1) when leaving the box, and a saved number
// without a code is shown with it. Market: the `market` prop, else the logged-in agency's, else India.
import { useEffect, useRef, type InputHTMLAttributes, type ReactNode } from 'react'
import { useAuth } from '../auth/AuthContext'
import { PHONE_HINT, normalisePhone } from '../lib/phone'
import { Input } from './ui'

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> & {
  label?: string; hint?: ReactNode; value: string | null | undefined; onChange: (v: string) => void; market?: string | null
}

export function useMarket(market?: string | null) {
  const { user } = useAuth()
  return (market || user?.marketCode || 'IN').toUpperCase()
}

const CODE: Record<string, string> = { IN: '+91', AE: '+971', US: '+1' }

export function PhoneInput({ label = 'Mobile', hint, value, onChange, market, ...rest }: Props) {
  const m = useMarket(market)
  const v = value ?? ''
  const bad = v.trim().length > 0 && normalisePhone(v, m) == null
  // A number saved without the code (older data, login numbers kept as digits) is shown with it once loaded.
  const shown = useRef(false)
  useEffect(() => {
    if (shown.current || !v.trim()) return
    shown.current = true
    if (!v.trim().startsWith('+')) { const n = normalisePhone(v, m); if (n && n !== v) onChange(n) }
  }, [v, m, onChange])
  return (
    <Input
      label={label}
      type="tel"
      inputMode="tel"
      autoComplete="tel"
      placeholder={`${CODE[m] ?? '+91'} …`}
      {...rest}
      value={v}
      data-phone
      onChange={(e) => { shown.current = true; onChange(e.target.value) }}
      onBlur={(e) => { const n = normalisePhone(v, m); if (n && n !== v) onChange(n); rest.onBlur?.(e) }}
      hint={hint ?? <span className={bad ? 'text-red-700' : ''}>{bad ? "That doesn't look like a mobile number. " : ''}{PHONE_HINT.replace('+91 98450 11000', m === 'AE' ? '+971 50 123 4567' : m === 'US' ? '+1 212 555 0101' : '+91 98450 11000')}</span>}
    />
  )
}
