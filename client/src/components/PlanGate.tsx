import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Lock } from 'lucide-react'
import { useAuth } from '../auth/AuthContext'
import { planRank, type PlanTier } from '../lib/types'
import { PLAN_NAMES } from '../lib/format'

/** Shows an upgrade message instead of the page when the agent's plan is too low (e.g. a Basic buyer opening /app/inventory directly). */
export function PlanGate({ min, children }: { min: PlanTier; children: ReactNode }) {
  const { user } = useAuth()
  if (!user || user.role === 'Admin' || planRank(user.plan) >= planRank(min)) return <>{children}</>
  return (
    <div className="mx-auto mt-10 max-w-lg rounded-xl border border-line bg-white p-8 text-center">
      <Lock className="mx-auto size-8 text-ink/40" />
      <h1 className="mt-3 text-xl font-bold">Needs the {PLAN_NAMES[min]} plan</h1>
      <p className="mt-2 text-sm text-ink/70">
        You're on the {PLAN_NAMES[user.plan]} plan, which lets you browse and buy from the network.
        Upgrade to add your own inventory and sell to other agents.
      </p>
      <Link to="/app/plans" className="mt-5 inline-block rounded-lg bg-accent px-5 py-2.5 text-sm font-semibold text-deep">View plans</Link>
    </div>
  )
}
