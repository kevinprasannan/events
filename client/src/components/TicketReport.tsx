import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { Flag, ShieldCheck } from 'lucide-react'
import { api } from '../lib/api'
import { Button, ErrorNote, Input, Modal, Notice, Select, Textarea, cx } from './ui'
import { PageHero } from './PageHero'

/**
 * "Report this listing" (owner, 24 Nov 2026: ticket resale legal safety): organisers, rights holders or anyone can report a resale ticket
 * (no login). Marketplace4Travel admin removes the listing (a held sale is refunded), blocks the event, or dismisses, and replies by email.
 */
export const REPORT_REASONS = ['I am the organiser / rights holder', "The organiser doesn't allow resale", 'Fake or already used ticket', 'Price above the printed price', 'Other']

export function TicketReportForm({ listingId, eventName, onDone }: { listingId?: number; eventName?: string; onDone?: (message: string) => void }) {
  const [f, setF] = useState({ eventName: eventName ?? '', reason: REPORT_REASONS[0], details: '', reporterName: '', reporterEmail: '', organisation: '' })
  const [done, setDone] = useState<string | null>(null)
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value })
  const send = useMutation({
    mutationFn: () => api.post<{ reference: string; message: string }>('/ticket-reports', { ...f, listingId: listingId ?? null }),
    onSuccess: (r) => { setDone(r.message); onDone?.(r.message) },
  })
  if (done) return <Notice tone="green"><span data-report-done>{done}</span></Notice>
  return (
    <form className="space-y-3" data-ticket-report onSubmit={(e) => { e.preventDefault(); send.mutate() }}>
      {listingId ? <p className="text-sm">Listing: <b>{eventName}</b></p> : <Input label="Event or movie name" value={f.eventName} onChange={set('eventName')} required />}
      <Select label="Reason" value={f.reason} onChange={set('reason')}>{REPORT_REASONS.map((r) => <option key={r}>{r}</option>)}</Select>
      <Textarea label="Details" rows={3} value={f.details} onChange={set('details')} required={f.reason === 'Other'} placeholder="e.g. tickets for this event are non-transferable and checked against ID at the gate" />
      <div className="grid gap-3 sm:grid-cols-2">
        <Input label="Your name" value={f.reporterName} onChange={set('reporterName')} required />
        <Input label="Your email" type="email" value={f.reporterEmail} onChange={set('reporterEmail')} required hint="We reply to this address" />
      </div>
      <Input label="Organisation (optional)" value={f.organisation} onChange={set('organisation')} placeholder="Organiser, venue or ticketing company" />
      <ErrorNote error={send.error} />
      <Button type="submit" variant="danger" className="w-full" loading={send.isPending}><Flag className="size-4" /> Send report</Button>
    </form>
  )
}

/** A small "Report" link that opens the form for one listing. */
export function ReportTicketButton({ listingId, eventName, className }: { listingId: number; eventName: string; className?: string }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={cx('inline-flex items-center gap-1 text-[11px] font-semibold text-muted hover:text-red-700', className)} data-report-ticket={listingId}>
        <Flag className="size-3" /> Report
      </button>
      {open && (
        <Modal open onClose={() => setOpen(false)} title="Report this listing" size="sm">
          <p className="mb-3 text-sm text-muted">Organisers and rights holders: tell us if this ticket may not be resold. We check every report and remove listings that break the rules.</p>
          <TicketReportForm listingId={listingId} eventName={eventName} />
        </Modal>
      )}
    </>
  )
}

/** Public page /report-ticket (linked from the Terms): for organisers who don't have a login. */
export function ReportTicketPage() {
  return (
    <>
      <PageHero eyebrow="Ticket resale" title="Report a resale ticket" text="Organisers, venues and rights holders: tell us about a ticket that may not be resold. We check every report, remove listings that break the rules and reply by email." icon={<ShieldCheck className="size-6" />} />
      <div className="relative z-10 mx-auto mt-6 max-w-xl px-4 pb-16">
        <div className="rounded-2xl border border-line-soft bg-white p-5 shadow-panel">
          <TicketReportForm />
        </div>
      </div>
    </>
  )
}
