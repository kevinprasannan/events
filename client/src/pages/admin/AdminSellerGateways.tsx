import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../../lib/api'
import { date } from '../../lib/format'
import { Badge, Button, Card, Empty, ErrorNote, PageHeader, Spinner } from '../../components/ui'
import { promptBox } from '../../components/Dialogs'

interface Row { id: number; seller: { agencyName: string; city: string; marketCode: string }; provider: string; keyId: string; live: boolean; status: 'Active' | 'Failed' | 'DisabledByAdmin'; lastError?: string | null; verifiedAt?: string | null; createdAt: string }

export default function AdminSellerGateways() {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['admin-seller-gateways'], queryFn: () => api.get<{ allowed: boolean; gateways: Row[] }>('/admin/seller-gateways') })
  const refresh = () => void qc.invalidateQueries({ queryKey: ['admin-seller-gateways'] })
  const setAllowed = useMutation({ mutationFn: (allowed: boolean) => api.put('/admin/seller-gateways/settings', { allowed }), onSuccess: refresh })
  const toggle = useMutation({
    mutationFn: async (r: Row) => r.status === 'DisabledByAdmin' ? api.post(`/admin/seller-gateways/${r.id}/enable`) : api.post(`/admin/seller-gateways/${r.id}/disable`, { note: await promptBox('Reason shown to the seller (optional)') || null }),
    onSuccess: refresh,
  })
  if (q.isLoading) return <Spinner />
  if (!q.data) return <ErrorNote error={q.error} />
  const { allowed, gateways } = q.data
  return (
    <>
      <PageHeader title="Seller payment gateways" subtitle="Sellers who connected their own Razorpay or Paytm. They go live as soon as their keys pass the check; you can switch any of them off." />
      <Card>
        <label className="flex items-start gap-3 text-sm">
          <input type="checkbox" className="mt-0.5 size-4 accent-brand" checked={allowed} onChange={(e) => setAllowed.mutate(e.target.checked)} />
          <span><b>Sellers may connect their own gateway</b><span className="block text-xs text-muted">Off: buyers pay through the platform's gateway (or offline), and sellers can't add new gateways.</span></span>
        </label>
      </Card>
      <ErrorNote error={setAllowed.error || toggle.error} />
      <div className="mt-5">
        {gateways.length === 0 ? <Empty title="No seller gateways yet">Sellers connect them under Receive payments.</Empty> : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Seller</th><th>Gateway</th><th>Status</th><th>Checked</th><th></th></tr></thead>
              <tbody>
                {gateways.map((r) => (
                  <tr key={r.id}>
                    <td><b>{r.seller.agencyName}</b><span className="block text-xs text-muted">{r.seller.city} · {r.seller.marketCode}</span></td>
                    <td>{r.provider} <span className="font-mono text-xs text-muted">{r.keyId}</span><span className="block text-xs text-muted">{r.live ? 'Live keys' : 'Test keys'}</span></td>
                    <td>{r.status === 'Active' ? <Badge tone="green">Live</Badge> : r.status === 'DisabledByAdmin' ? <Badge tone="red">Switched off</Badge> : <Badge tone="amber">Keys failed</Badge>}
                      {r.lastError && <span className="mt-1 block max-w-60 text-xs text-muted">{r.lastError}</span>}</td>
                    <td className="text-xs">{r.verifiedAt ? date(r.verifiedAt, true) : '—'}</td>
                    <td className="text-right">
                      {r.status !== 'Failed' && <Button size="sm" variant={r.status === 'DisabledByAdmin' ? 'outline' : 'danger'} onClick={() => toggle.mutate(r)} loading={toggle.isPending && toggle.variables?.id === r.id}>{r.status === 'DisabledByAdmin' ? 'Switch on' : 'Switch off'}</Button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  )
}
