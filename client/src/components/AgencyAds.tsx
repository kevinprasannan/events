import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Gift } from 'lucide-react'
import { api } from '../lib/api'
import { money } from '../lib/format'
import { Button, Card, ErrorNote, Input } from './ui'

interface RewardRow { at: string; points: number; kind: 'Earn' | 'Wallet' | 'Plan' | 'Adjust'; note?: string | null; value: number; bookingRef?: string | null }
interface AgencyAds {
  optedOut: boolean; enabled: boolean; pointsPerTicket: number; pointValue: number; minRedeemPoints: number; pointsForPlans: boolean; pointsForServices: boolean
  tickets: number; earned: number; spent: number; balance: number; balanceValue: number; history: RewardRow[]
}
const KIND: Record<RewardRow['kind'], string> = { Earn: 'Ticket copy', Wallet: 'Services', Plan: 'Plan', Adjust: 'Adjustment' }

/** Agency: reward points for ticket copies issued with an ad, spent only on plans or platform services, and the switch to show no ads. */
export function AgencyAdsCard() {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['agency-ads'], queryFn: () => api.get<AgencyAds>('/ads/agency') })
  const set = useMutation({ mutationFn: (optedOut: boolean) => api.put<AgencyAds>('/ads/agency', { optedOut }), onSuccess: (d) => qc.setQueryData(['agency-ads'], d) })
  const [pts, setPts] = useState('')
  const [showAll, setShowAll] = useState(false)
  const redeem = useMutation({
    mutationFn: () => api.post<{ message: string }>('/ads/agency/redeem', { points: Number(pts) }),
    onSuccess: () => { setPts(''); void qc.invalidateQueries({ queryKey: ['agency-ads'] }); void qc.invalidateQueries({ queryKey: ['price-service'] }); void qc.invalidateQueries() },
  })
  const a = q.data
  if (!a || !a.enabled) return null
  const rows = showAll ? a.history : a.history.slice(0, 5)
  return (
    <Card className="mb-4" title={<span className="flex items-center gap-2"><Gift className="size-4 text-accent" /> Reward points</span>}>
      <div className="flex flex-wrap items-start gap-x-8 gap-y-3 text-sm">
        <div>
          <p className="text-3xl font-bold tabular-nums text-brand">{a.balance.toLocaleString('en-IN')} <span className="text-base font-semibold text-muted">points</span></p>
          <p className="text-xs text-muted">worth {money(a.balanceValue)} · {a.earned.toLocaleString('en-IN')} earned on {a.tickets} booking{a.tickets === 1 ? '' : 's'} · {a.spent.toLocaleString('en-IN')} used</p>
        </div>
        <div className="max-w-md text-muted">
          <p>You get <b className="text-ink">{a.pointsPerTicket} points per ticket</b> when a ticket or voucher you issue carries an ad (1 point = {money(a.pointValue)}). Points are not cash: use them for
            {a.pointsForPlans && <b className="text-ink"> plan upgrades and renewals</b>}{a.pointsForPlans && a.pointsForServices && ' and'}{a.pointsForServices && <b className="text-ink"> platform services</b>}.</p>
          {a.pointsForPlans && <p className="mt-1 text-xs">Your points are taken off the plan price automatically (Account → Plan).</p>}
        </div>
        <label className="ml-auto flex items-center gap-2"><input type="checkbox" className="size-4 accent-brand" checked={!a.optedOut} onChange={(e) => set.mutate(!e.target.checked)} /> Show ads on my tickets and website</label>
      </div>
      {a.pointsForServices && (
        <div className="mt-4 flex flex-wrap items-end gap-2 rounded-lg bg-paper p-3">
          <Input label={`Use points for services (min ${a.minRedeemPoints})`} type="number" min={a.minRedeemPoints} max={a.balance} value={pts} onChange={(e) => setPts(e.target.value)} className="w-56" />
          <Button variant="outline" onClick={() => setPts(String(a.balance))} disabled={a.balance < a.minRedeemPoints}>All</Button>
          <Button onClick={() => redeem.mutate()} loading={redeem.isPending} disabled={!Number(pts) || Number(pts) < a.minRedeemPoints || Number(pts) > a.balance}>
            Add {money((Number(pts) || 0) * a.pointValue)} to Wallet & Services
          </Button>
          <p className="w-full text-xs text-muted">Wallet & Services pays for price checks, the document scanner and featured placement. It can't be withdrawn.</p>
          {redeem.data && <p className="w-full text-xs text-emerald-700">{redeem.data.message}</p>}
          <ErrorNote error={redeem.error} />
        </div>
      )}
      {a.history.length > 0 && (
        <div className="table-wrap mt-4">
          <table className="table text-sm">
            <thead><tr><th>Date</th><th>For</th><th>Details</th><th className="text-right">Points</th></tr></thead>
            <tbody>{rows.map((r, i) => (
              <tr key={i}><td className="whitespace-nowrap text-xs text-muted">{new Date(r.at).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}</td><td>{KIND[r.kind]}</td>
                <td className="text-xs">{r.note}{r.value > 0 && <span className="text-muted"> · {money(r.value)}</span>}</td>
                <td className={`text-right font-semibold tabular-nums ${r.points > 0 ? 'text-emerald-700' : 'text-rose-700'}`}>{r.points > 0 ? '+' : ''}{r.points.toLocaleString('en-IN')}</td></tr>
            ))}</tbody>
          </table>
          {a.history.length > 5 && <button className="mt-2 text-xs font-semibold text-brand" onClick={() => setShowAll(!showAll)}>{showAll ? 'Show less' : `Show all ${a.history.length}`}</button>}
        </div>
      )}
    </Card>
  )
}
