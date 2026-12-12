import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Building2, Handshake, MapPin, Search } from 'lucide-react'
import { api, qs } from '../../lib/api'
import { CATEGORY_MAP } from '../../lib/categories'
import type { Supplier } from '../../lib/types'
import { Badge, Button, Empty, ErrorNote, PageHeader, Spinner } from '../../components/ui'
import { flag } from '../../lib/fx'

export default function Suppliers() {
  const [q, setQ] = useState('')
  const qc = useQueryClient()
  const { data, isLoading, error } = useQuery({ queryKey: ['suppliers', q], queryFn: () => api.get<Supplier[]>(`/marketplace/suppliers${qs({ q })}`) })
  const request = useMutation({
    mutationFn: (sellerId: number) => api.post('/connections/request', { sellerId }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['suppliers'] }); void qc.invalidateQueries({ queryKey: ['connections'] }) },
  })

  return (
    <>
      <PageHeader title="Suppliers" subtitle="Discover suppliers sharing inventory on the network, including the ones you won't find anywhere else." />
      <div className="relative mb-5 max-w-sm">
        <Search className="absolute top-2.5 left-3 size-4 text-muted" />
        <input type="search" enterKeyHint="search" className="input pl-9" placeholder="Search agency or city" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <ErrorNote error={error || request.error} />
      {isLoading ? <Spinner /> : !data?.length ? <Empty title="No suppliers found" /> : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {data.map((s) => (
            <div key={s.seller.id} className="card flex flex-col p-5">
              <div className="flex items-start gap-3">
                <Building2 className="size-10 shrink-0 rounded-lg bg-brand-light p-2 text-brand" />
                <div className="min-w-0">
                  <h3 className="truncate font-semibold">{s.seller.agencyName}</h3>
                  <p className="flex items-center gap-1 text-xs text-muted"><MapPin className="size-3" /> {flag(s.seller.marketCode)} {s.seller.city}, {s.seller.country}</p>
                </div>
              </div>
              {s.about && <p className="mt-3 line-clamp-2 text-sm text-muted">{s.about}</p>}
              <div className="mt-3 flex flex-wrap gap-1">
                {s.categories.map((c) => <Badge key={c} tone="brand">{CATEGORY_MAP[c]?.label ?? c}</Badge>)}
              </div>
              <div className="mt-auto flex items-center justify-between gap-2 pt-4">
                <Link to={`/app/marketplace?sellerId=${s.seller.id}`} className="text-sm font-semibold text-brand hover:underline">{s.listings} listing{s.listings === 1 ? '' : 's'}</Link>
                {s.connection === 'Accepted' ? <Badge tone="green">Connected</Badge>
                  : s.connection === 'Pending' ? <Badge tone="amber">Pending</Badge>
                  : s.connection === 'Rejected' || s.connection === 'Blocked' ? <Badge tone="gray">Unavailable</Badge>
                  : <Button size="sm" onClick={() => request.mutate(s.seller.id)} loading={request.isPending && request.variables === s.seller.id}><Handshake className="size-3.5" /> Request access</Button>}
              </div>
            </div>
          ))}
        </div>
      )}
    </>
  )
}
