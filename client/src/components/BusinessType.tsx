// Business type (EventGaruda phase 4, owner 12 Dec 2026: "all tenant combinations"; chose "business type + same rights"): Organiser,
// Venue, Promoter or Agency / reseller. It sets menus, wording, the home screen and defaults; what an account may do still comes from its plan.
import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { Building2, Landmark, Megaphone, Ticket, type LucideIcon } from 'lucide-react'
import { useAuth } from '../auth/AuthContext'
import { api } from '../lib/api'
import { useT } from '../lib/i18n'
import type { BusinessType, User } from '../lib/types'
import { Button, Card, ErrorNote, cx } from './ui'

export const BUSINESS_TYPES: { key: BusinessType; label: string; text: string; icon: LucideIcon }[] = [
  { key: 'Organiser', label: 'Event organiser', text: 'You run concerts, festivals, shows or conferences and sell their tickets.', icon: Ticket },
  { key: 'Venue', label: 'Venue', text: 'You own or run a hall, arena or ground and sell the events held there.', icon: Landmark },
  { key: 'Promoter', label: 'Promoter', text: 'You promote events for organisers and sell their tickets.', icon: Megaphone },
  { key: 'Agency', label: 'Agency / reseller', text: 'You resell other organisers\' tickets to your own customers or agents.', icon: Building2 },
]
export const businessLabel = (b?: BusinessType | null) => BUSINESS_TYPES.find((x) => x.key === b)?.label ?? ''
/** Organisers, venues and promoters list their own events; agencies mostly resell. */
export const isOrganiserSide = (b?: BusinessType | null) => b === 'Organiser' || b === 'Venue' || b === 'Promoter'

/** Four tiles; used on sign-up, My Profile and the dashboard prompt. */
export function BusinessTypePicker({ value, onChange, compact }: { value: BusinessType | '' | null | undefined; onChange: (b: BusinessType) => void; compact?: boolean }) {
  const { t } = useT()
  return (
    <div className={cx('grid gap-2', compact ? 'grid-cols-2 sm:grid-cols-4' : 'sm:grid-cols-2')} role="radiogroup" aria-label={t('What kind of business are you?')} data-business-picker>
      {BUSINESS_TYPES.map((b) => {
        const on = value === b.key
        return (
          <button key={b.key} type="button" role="radio" aria-checked={on} onClick={() => onChange(b.key)} data-business-type={b.key}
            className={cx('flex items-start gap-3 rounded-xl border p-3 text-left transition', on ? 'border-brand bg-brand-light ring-2 ring-brand' : 'border-line bg-white hover:border-brand')}>
            <span className={cx('grid size-9 shrink-0 place-items-center rounded-lg', on ? 'bg-brand text-on-brand' : 'bg-paper text-brand')}><b.icon className="size-4" /></span>
            <span className="min-w-0">
              <span className="block text-sm font-semibold">{t(b.label)}</span>
              {!compact && <span className="block text-xs text-muted">{t(b.text)}</span>}
            </span>
          </button>
        )
      })}
    </div>
  )
}

/** Dashboard: older accounts without a business type are asked once (it only tailors the screens). */
export function BusinessTypePrompt() {
  const { user, setUser } = useAuth()
  const [pick, setPick] = useState<BusinessType | ''>('')
  const save = useMutation({
    mutationFn: (b: BusinessType) => api.put<User>('/account/profile', {
      title: user!.title, firstName: user!.firstName, lastName: user!.lastName, agencyName: user!.agencyName, phone: user!.phone, city: user!.city,
      country: user!.country, address: user!.address, gstNumber: user!.gstNumber, about: user!.about, businessType: b,
    }),
    onSuccess: (u) => setUser(u),
  })
  if (!user || user.role !== 'Agent' || user.businessType || user.staff || user.actingAdmin) return null
  return (
    <Card title="What kind of business are you?" tour="business-type">
      <div className="space-y-3" data-business-prompt>
        <p className="text-sm text-muted">We use it to set up your menus and home screen. You can change it any time on My Profile; what you can do still depends on your plan.</p>
        <BusinessTypePicker value={pick} onChange={setPick} />
        <ErrorNote error={save.error} />
        <Button disabled={!pick} loading={save.isPending} onClick={() => pick && save.mutate(pick)}>Save</Button>
      </div>
    </Card>
  )
}
