import { useQuery } from '@tanstack/react-query'
import { api } from '../lib/api'
import { brandName } from '../lib/brand'

/** Listing expiry + stop sale before travel (owner, 27 Nov 2026). Server: Infrastructure/ListingExpiry.cs. */
export interface ExpiryDefaults { enabled: boolean; sellerMaySet: boolean; maxSellerHours: number; alertDays: number[]; cutoffs: Record<string, number> }
export interface StopSale { hours: number; source: 'listing' | 'product' | 'off'; firstOpenDate: string | null; lastClosesAt: string | null; zone: string }

export const CUTOFF_CHOICES = [0, 1, 2, 3, 4, 6, 12, 24, 48, 72, 96, 120, 168, 336, 720]

export function hoursLabel(h: number) {
  if (h <= 0) return 'No cut-off'
  if (h >= 24 && h % 24 === 0) return h === 24 ? '1 day' : `${h / 24} days`
  return h === 1 ? '1 hour' : `${h} hours`
}

const START_WORD: Record<string, string> = { Airline: 'the departure time', Bus: 'the departure time', Hotel: 'the check-in time' }

/** Listing form: "Stop sale before travel" (attribute stopSaleHours; empty = the product default set by MP4). */
export function StopSaleField({ category, value, onChange, status }: { category: string; value?: string | null; onChange: (v: string) => void; status?: string }) {
  const d = useQuery({ queryKey: ['expiry-defaults'], queryFn: () => api.get<ExpiryDefaults>('/listing-expiry/defaults'), staleTime: 60_000 })
  const def = d.data
  if (def && !def.enabled) return null
  const productHours = def?.cutoffs?.[category] ?? 0
  const max = def?.maxSellerHours || 2160
  const choices = CUTOFF_CHOICES.filter((h) => h <= max)
  const own = value != null && value !== '' ? Number(value) : null
  const effective = own ?? productHours
  return (
    <div className="space-y-2 sm:col-span-2" data-stop-sale>
      {status === 'Expired' && (
        <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900" data-expired-note>
          This listing has <b>expired</b> and is off sale. Extend the dates (or add new dates on the rate calendar) and save to put it back on sale.
        </p>
      )}
      <label className="block text-sm">
        <span className="label">Stop sale before the event</span>
        <select className="input" data-stop-sale-select value={own == null ? '' : String(own)} disabled={def ? !def.sellerMaySet : false}
          onChange={(e) => onChange(e.target.value)}>
          <option value="">Product default ({hoursLabel(productHours)})</option>
          {choices.map((h) => <option key={h} value={h}>{hoursLabel(h)}</option>)}
          {own != null && !choices.includes(own) && <option value={own}>{hoursLabel(own)}</option>}
        </select>
      </label>
      <p className="text-xs text-muted">
        {effective > 0
          ? <>Bookings for a date close <b>{hoursLabel(effective)}</b> before {START_WORD[category] ?? '00:00 of the event date'} (your clock). Date-wise listings close each date on its own.</>
          : <>Bookings stay open until the event date has passed.</>}
        {' '}You get an alert {def?.alertDays?.length ? def.alertDays.map((x) => `${x} day${x === 1 ? '' : 's'}`).join(' and ') : '7 days and 1 day'} before the last sale time; then the listing goes off sale (Expired) until you extend the dates.
        {def && !def.sellerMaySet && ` ${brandName()} sets this for every listing.`}
      </p>
    </div>
  )
}

/** Booking window: one line when sales close before travel. */
export function StopSaleNote({ inventoryId }: { inventoryId: number }) {
  const q = useQuery({ queryKey: ['stop-sale', inventoryId], queryFn: () => api.get<StopSale>(`/listing-expiry/listing/${inventoryId}`), staleTime: 60_000 })
  const s = q.data
  if (!s || s.hours <= 0) return null
  return (
    <p className="text-xs text-muted" data-stop-sale-note>
      Sales close {hoursLabel(s.hours)} before the event{s.firstOpenDate ? <>: the earliest date you can book is <b>{new Date(s.firstOpenDate.slice(0, 10) + 'T00:00:00').toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' })}</b></> : ''}.
    </p>
  )
}
