import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Camera, CameraOff, CheckCircle2, ScanLine, XCircle } from 'lucide-react'
import { api } from '../../lib/api'
import { date } from '../../lib/format'
import { Button, Card, Empty, PageHeader, Select, Spinner } from '../../components/ui'
import type { EventTicket } from '../../components/Event'

interface Mine { id: number; title: string; startDate?: string | null; endDate?: string | null }
interface Summary { inventoryId: number; title: string; shows: { showId: string; start: string; tickets: number; checkedIn: number }[]; recent: EventTicket[] }
interface Result { ok: boolean; message: string; ticket?: EventTicket | null }

// The browser's own QR reader (Chrome / Edge / Android); other browsers type the code.
type Detector = { detect: (src: CanvasImageSource) => Promise<{ rawValue: string }[]> }
const hasDetector = typeof window !== 'undefined' && 'BarcodeDetector' in window

/** Organiser's gate check-in: pick the event, scan each ticket's QR (or type the code); a ticket is admitted once. */
export default function EventCheckIn() {
  const qc = useQueryClient()
  const mine = useQuery({ queryKey: ['events-mine'], queryFn: () => api.get<Mine[]>('/events/mine') })
  const [eventId, setEventId] = useState<number | null>(null)
  const id = eventId ?? mine.data?.[0]?.id ?? null
  const summary = useQuery({ queryKey: ['event-checkins', id], queryFn: () => api.get<Summary>(`/events/${id}/checkins`), enabled: !!id, refetchInterval: 15_000 })
  const [code, setCode] = useState('')
  const [result, setResult] = useState<Result | null>(null)
  const [busy, setBusy] = useState(false)
  const [camera, setCamera] = useState(false)
  const video = useRef<HTMLVideoElement>(null)
  const last = useRef<{ v: string; at: number }>({ v: '', at: 0 })

  const scan = async (value: string) => {
    if (!value.trim() || busy) return
    setBusy(true)
    try {
      const r = await api.post<Result>('/events/checkin', { code: value.trim(), inventoryId: id })
      setResult(r)
      try { navigator.vibrate?.(r.ok ? 80 : [60, 60, 60]) } catch { /* not supported */ }
      void qc.invalidateQueries({ queryKey: ['event-checkins', id] })
    } catch (e) { setResult({ ok: false, message: e instanceof Error ? e.message : 'Could not check the ticket.' }) } finally { setBusy(false); setCode('') }
  }

  // Camera loop: read a QR every 400 ms; the same code is ignored for 4 seconds.
  useEffect(() => {
    if (!camera || !hasDetector) return
    let stream: MediaStream | null = null, timer = 0, stopped = false
    const Ctor = (window as unknown as { BarcodeDetector: new (o: { formats: string[] }) => Detector }).BarcodeDetector
    const detector = new Ctor({ formats: ['qr_code'] })
    void navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } }).then((s) => {
      if (stopped) { s.getTracks().forEach((t) => t.stop()); return }
      stream = s
      if (video.current) { video.current.srcObject = s; void video.current.play() }
      timer = window.setInterval(async () => {
        if (!video.current || video.current.readyState < 2) return
        const codes = await detector.detect(video.current).catch(() => [])
        const v = codes[0]?.rawValue
        if (v && (v !== last.current.v || Date.now() - last.current.at > 4000)) { last.current = { v, at: Date.now() }; void scan(v) }
      }, 400)
    }).catch(() => { setCamera(false); setResult({ ok: false, message: 'The camera is not available. Type the ticket code instead.' }) })
    return () => { stopped = true; window.clearInterval(timer); stream?.getTracks().forEach((t) => t.stop()) }
  }, [camera]) // eslint-disable-line react-hooks/exhaustive-deps

  const submit = (e: FormEvent) => { e.preventDefault(); void scan(code) }

  if (mine.isLoading) return <Spinner />
  if (!mine.data?.length) return <><PageHeader title="Event check-in" subtitle="Scan e-tickets at the gate." /><Empty title="No events yet">Create an Events listing with seating and shows to sell e-tickets.</Empty></>
  return (
    <>
      <PageHeader title="Event check-in" subtitle="Scan each ticket's QR code at the gate. A ticket is admitted once; cancelled bookings are refused." />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="space-y-4">
          <Card>
            <Select label="Event" value={id ?? ''} onChange={(e) => { setEventId(Number(e.target.value)); setResult(null) }}>
              {mine.data.map((m) => <option key={m.id} value={m.id}>{m.title}{m.startDate ? ` · ${date(m.startDate)}` : ''}</option>)}
            </Select>
            <form onSubmit={submit} className="mt-4 flex gap-2">
              <input className="input flex-1 font-mono uppercase" placeholder="Ticket code or scanned link" value={code} onChange={(e) => setCode(e.target.value)} aria-label="Ticket code" autoFocus />
              <Button type="submit" loading={busy}><ScanLine className="size-4" /> Check</Button>
            </form>
            {hasDetector ? (
              <div className="mt-3">
                <Button variant="outline" size="sm" onClick={() => setCamera((c) => !c)}>{camera ? <><CameraOff className="size-4" /> Stop camera</> : <><Camera className="size-4" /> Scan with camera</>}</Button>
                {camera && <video ref={video} muted playsInline className="mt-3 aspect-video w-full rounded-xl bg-black object-cover" />}
              </div>
            ) : <p className="mt-3 text-xs text-muted">Camera scanning works in Chrome and Edge (also on Android). A handheld QR scanner that types the code works everywhere.</p>}
          </Card>
          {result && (
            <div className={`flex items-start gap-3 rounded-2xl p-5 text-white ${result.ok ? 'bg-emerald-600' : 'bg-red-600'}`}>
              {result.ok ? <CheckCircle2 className="size-10 shrink-0" /> : <XCircle className="size-10 shrink-0" />}
              <div>
                <p className="text-2xl font-bold">{result.ok ? 'ADMIT' : 'STOP'}</p>
                <p className="font-semibold">{result.message}</p>
                {result.ticket && <p className="mt-1 text-sm opacity-90">{result.ticket.seatLabel} · {result.ticket.holder} · {result.ticket.reference} · ticket {result.ticket.number}</p>}
              </div>
            </div>
          )}
        </div>
        <div className="space-y-4">
          <Card title="Shows">
            {summary.data ? (
              <ul className="space-y-3">
                {summary.data.shows.map((s) => (
                  <li key={s.showId}>
                    <div className="flex justify-between text-sm"><span className="font-semibold">{new Date(s.start).toLocaleString('en-IN', { weekday: 'short', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}</span><span className="tabular-nums">{s.checkedIn} / {s.tickets}</span></div>
                    <div className="mt-1 h-2 overflow-hidden rounded-full bg-paper"><div className="h-full rounded-full bg-emerald-600" style={{ width: `${s.tickets ? (s.checkedIn / s.tickets) * 100 : 0}%` }} /></div>
                  </li>
                ))}
              </ul>
            ) : <Spinner />}
          </Card>
          <Card title="Latest check-ins">
            {summary.data?.recent.length ? (
              <ul className="divide-y divide-line text-sm">{summary.data.recent.map((t) => <li key={t.code} className="flex justify-between gap-2 py-2"><span><b>{t.seatLabel}</b><br /><span className="text-xs text-muted">{t.holder} · {t.reference}</span></span><span className="text-xs text-muted">{t.checkedInAt ? new Date(t.checkedInAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }) : ''}</span></li>)}</ul>
            ) : <p className="text-sm text-muted">No one checked in yet.</p>}
          </Card>
        </div>
      </div>
    </>
  )
}
