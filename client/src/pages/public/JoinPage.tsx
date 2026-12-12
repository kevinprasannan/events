// A seller's join link (owner, 25 Nov 2026: a hotel wants "his known agents created as buyers, create themselves, like handshake"):
// /join/CODE on the website, /app/join/CODE in the portal. New agents sign up from it and are connected to the seller at once (or after the
// seller approves); agents who already have an account log in and press Connect.
import { useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Link, useParams } from 'react-router-dom'
import { CheckCircle2, Handshake, LogIn, UserPlus } from 'lucide-react'
import { api } from '../../lib/api'
import { useAuth } from '../../auth/AuthContext'
import { Button, ButtonLink, ErrorNote, Notice, Spinner } from '../../components/ui'
import { useT } from '../../lib/i18n'
import { brandName } from '../../lib/brand'

type JoinPublic = { code: string; agencyName: string; city: string; country: string; open: boolean }
type JoinResult = { status: 'Accepted' | 'Pending'; seller: string; message: string }

export default function JoinPage({ portal }: { portal?: boolean }) {
  const { code = '' } = useParams()
  const { user, openLogin } = useAuth()
  const { t, tc } = useT()
  const q = useQuery({ queryKey: ['join', code], queryFn: () => api.get<JoinPublic>(`/join/${encodeURIComponent(code)}`), retry: false })
  const [done, setDone] = useState<JoinResult | null>(null)
  const m = useMutation({ mutationFn: () => api.post<JoinResult>(`/join/${encodeURIComponent(code)}`), onSuccess: setDone })
  const agent = user?.role === 'Agent'
  const login = () => { try { sessionStorage.setItem('m4t.afterLogin', `/app/join/${code}`) } catch { /* ignore */ } openLogin() }

  return (
    <div className={portal ? 'mx-auto max-w-xl' : 'mx-auto max-w-xl px-4 py-12'} data-join-page>
      {q.isLoading && <Spinner />}
      {q.isError && <Notice tone="amber">{t('This join link is not valid. Ask the agency for its link, or')} <Link className="underline" to="/become-an-agent">{t('sign up')}</Link> {t('as an agent.')}</Notice>}
      {q.data && (
        <div className="card space-y-4 p-6 text-center">
          <Handshake className="mx-auto size-12 text-brand" />
          <h1 className="text-2xl font-bold">{q.data.agencyName}</h1>
          <p className="text-muted">{[tc(q.data.city), tc(q.data.country)].filter(Boolean).join(', ')}</p>
          {!q.data.open ? (
            <Notice tone="amber">{t("{agency}'s join link is switched off right now. Ask them to invite you.", { agency: q.data.agencyName })}</Notice>
          ) : done ? (
            <div className="space-y-3" data-join-done={done.status}>
              <Notice tone="green"><CheckCircle2 className="mr-1 inline size-4" />{tc(done.message)}</Notice>
              {done.status === 'Accepted' && <ButtonLink to="/app/marketplace">{t('Open the network')}</ButtonLink>}
            </div>
          ) : (
            <>
              <p>{t('invites you to join as their agent: see their prices and book their products on {brand}.', { brand: brandName() })}</p>
              {agent ? (
                <>
                  <Button size="lg" className="w-full" loading={m.isPending} onClick={() => m.mutate()} data-join-connect>{t('Connect {agency} to {seller}', { agency: user?.agencyName ?? '', seller: q.data.agencyName })}</Button>
                  <ErrorNote error={m.error} />
                </>
              ) : (
                <div className="grid gap-2 sm:grid-cols-2">
                  <ButtonLink to={`/become-an-agent?join=${encodeURIComponent(q.data.code)}`} variant="accent" size="lg"><UserPlus className="size-4" /> {t("I'm new: sign up")}</ButtonLink>
                  <Button variant="outline" size="lg" onClick={login}><LogIn className="size-4" /> {t('I have an account')}</Button>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  )
}
