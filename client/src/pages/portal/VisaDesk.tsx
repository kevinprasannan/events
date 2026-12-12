import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { AlertTriangle, Plus } from 'lucide-react'
import { NewVisaRequest } from '../../components/NewVisaRequest'
import { api } from '../../lib/api'
import { date } from '../../lib/format'
import { VISA_LABEL, VISA_TONE, VisaTracker, type VisaStatus } from '../../components/Visa'
import { Badge, Button, Empty, Modal, PageHeader, Spinner, Tabs } from '../../components/ui'

export interface VisaDeskRow { bookingId: number; reference: string; applicationId: number; traveller: string; country: string; visaType: string; status: VisaStatus; expectedBy?: string | null; delayed: boolean; docs: number; missingDocs: number; buyer: string; seller: string; mine: boolean; createdAt: string; newRequest?: boolean }

/** Visa desk: applications the agency processes (its visa sales) and those it applied for (its purchases). */
export default function VisaDesk({ admin }: { admin?: boolean }) {
  const q = useQuery({ queryKey: ['visa-desk', admin], queryFn: () => api.get<VisaDeskRow[]>(admin ? '/admin/visa/applications' : '/visa/desk'), refetchInterval: 60_000 })
  const [tab, setTab] = useState<'process' | 'mine' | 'all'>(admin ? 'all' : 'process')
  // A notification link (?booking=ID) opens that visa tracker and its chat.
  const [sp] = useSearchParams()
  const [open, setOpen] = useState<number | null>(Number(sp.get('booking')) || null)
  const [creating, setCreating] = useState(false)
  const hasProcess = !!q.data?.some((r) => r.mine)
  const view = tab === 'process' && !hasProcess ? 'mine' : tab
  const rows = (q.data ?? []).filter((r) => admin || (view === 'process' ? r.mine : !r.mine))
  return (
    <>
      {!admin && <PageHeader title="Visa applications" subtitle="Every visa application with its documents and embassy status. Suppliers update the steps; buyers upload documents and follow the progress."
        action={<Button onClick={() => setCreating(true)}><Plus className="size-4" /> New visa request</Button>} />}
      {creating && <NewVisaRequest onClose={() => setCreating(false)} onCreated={(id) => { setCreating(false); setTab('mine'); void q.refetch(); setOpen(id) }} />}
      {!admin && <Tabs value={view} onChange={setTab} tabs={[...(hasProcess ? [{ value: 'process' as const, label: 'To process (my visa sales)' }] : []), { value: 'mine', label: 'My applications' }]} />}
      {q.isLoading ? <Spinner /> : !rows.length ? <Empty title="No visa applications">{view === 'process' ? 'Visa bookings of your listings appear here.' : 'Book a visa from the network; its tracker appears here.'}</Empty> : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Booking</th><th>Applicant</th><th>Visa</th>{admin ? <><th>Buyer</th><th>Supplier (received it)</th></> : <th>{view === 'process' ? 'Buyer' : 'Supplier'}</th>}<th>Documents</th><th>Status</th><th>Expected</th><th /></tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={r.applicationId} className={r.delayed ? 'bg-red-50/50' : undefined}>
                <td className="font-mono text-xs font-semibold">{r.reference}</td>
                <td className="font-semibold">{r.traveller}</td>
                <td className="text-sm">{r.country}<span className="block text-xs text-muted">{r.visaType}</span></td>
                {admin ? <><td className="text-sm">{r.buyer}</td><td className="text-sm font-semibold">{r.seller}</td></> : <td className="text-sm">{view === 'process' ? r.buyer : r.seller}</td>}
                <td className="text-xs">{r.docs} uploaded{r.missingDocs > 0 && <span className="block font-semibold text-amber-800">{r.missingDocs} missing</span>}</td>
                <td>{r.newRequest ? <Badge tone="brand">{r.mine ? 'New request: accept' : 'Waiting for the supplier'}</Badge> : <Badge tone={VISA_TONE[r.status]}>{VISA_LABEL[r.status]}</Badge>}</td>
                <td className="text-xs whitespace-nowrap">{r.expectedBy ? date(r.expectedBy) : '—'}{r.delayed && <span className="flex items-center gap-1 font-semibold text-red-700"><AlertTriangle className="size-3" /> Delayed</span>}</td>
                <td className="text-right"><Button size="sm" variant="outline" onClick={() => setOpen(r.bookingId)}>Open</Button></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
      {open && <Modal open onClose={() => setOpen(null)} title="Visa tracker" size="lg"><VisaTracker bookingId={open} /></Modal>}
    </>
  )
}
