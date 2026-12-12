import { Flame } from 'lucide-react'
import { cx } from './ui'

/** "room" → "rooms" (pax stays pax). */
export const plural = (unit: string, n: number) => (!unit ? '' : n === 1 || unit === 'pax' ? unit : `${unit}s`)

/**
 * How much is left for the searched date: a bar (left of total), the count, and "Selling fast" when the listing is at or under its
 * low-stock level. Green = plenty, amber = low, red = 3 or fewer.
 */
export function StockMeter({ left, total, low, unit, compact, className }: { left?: number | null; total?: number | null; low?: boolean; unit: string; compact?: boolean; className?: string }) {
  if (left == null) return null
  const critical = left <= 3
  const tone = critical ? 'red' : low ? 'amber' : 'green'
  const bar = { red: 'bg-red-500', amber: 'bg-amber-500', green: 'bg-emerald-500' }[tone]
  const text = { red: 'text-red-700', amber: 'text-amber-700', green: 'text-emerald-700' }[tone]
  const pct = total && total > 0 ? Math.max(4, Math.min(100, Math.round((left / total) * 100))) : null
  const label = total && total > 0 ? `${left} of ${total} ${plural(unit, total)} left` : `${left} ${plural(unit, left)} left`
  return (
    <div className={cx('min-w-0', compact ? 'w-32' : 'w-40', className)} title={label}>
      <p className={cx('flex items-center justify-end gap-1 text-xs font-semibold whitespace-nowrap', text)}>
        {(critical || low) && <Flame className="size-3" />}
        {label}
      </p>
      {pct != null && <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-paper" aria-hidden><div className={cx('h-full rounded-full', bar)} style={{ width: `${pct}%` }} /></div>}
      {!compact && (critical || low) && <p className={cx('mt-0.5 text-right text-[11px]', text)}>{critical ? 'Almost sold out' : 'Selling fast'}</p>}
    </div>
  )
}
