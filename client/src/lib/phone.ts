/**
 * Customer mobile numbers (24 Nov 2026: compulsory on CRM leads and bookings, always with the country code). Same rule as the server
 * (Infrastructure/Phones.cs): a local number gets the agency's market code (India 98450 11000 → +91 98450 11000, UAE 050 123 4567 →
 * +971 50 123 4567, US 212 555 0101 → +1 212 555 0101). Returns null when it can't be a phone number.
 */
const CODES = ['971', '966', '974', '968', '973', '965', '977', '94', '65', '60', '66', '61', '44', '33', '49', '39', '34', '31', '41', '91', '1']
export const PHONE_HINT = 'With the country code, e.g. +91 98450 11000'

export function normalisePhone(phone: string | null | undefined, market = 'IN'): string | null {
  const raw = (phone ?? '').trim()
  if (!raw || /[A-Za-z]/.test(raw)) return null
  let digits = raw.replace(/\D/g, '')
  if (raw.startsWith('+')) { /* has the code */ } else if (raw.startsWith('00')) digits = digits.slice(2)
  else {
    const local = digits.replace(/^0+/, '')
    const m = market.toUpperCase()
    digits = m === 'AE' && local.length === 9 ? '971' + local
      : m === 'US' && local.length === 10 ? '1' + local
      : m === 'US' && local.length === 11 && local.startsWith('1') ? local
      : m === 'IN' && local.length === 10 ? '91' + local
      : local.length >= 11 && local.length <= 15 ? local : ''
  }
  if (digits.length < 8 || digits.length > 15) return null
  const code = CODES.find((c) => digits.startsWith(c))
  if (!code) return '+' + digits
  const rest = digits.slice(code.length)
  if (code === '91' && rest.length === 10) return `+91 ${rest.slice(0, 5)} ${rest.slice(5)}`
  if (code === '1' && rest.length === 10) return `+1 ${rest.slice(0, 3)} ${rest.slice(3, 6)} ${rest.slice(6)}`
  if (code === '971' && rest.length === 9) return `+971 ${rest.slice(0, 2)} ${rest.slice(2, 5)} ${rest.slice(5)}`
  return `+${code} ${rest}`
}
