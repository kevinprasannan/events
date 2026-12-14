import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Camera, CameraOff, CheckCircle2, ScanLine, Users, XCircle } from 'lucide-react'
import { api } from '../../lib/api'
import { date } from '../../lib/format'
import { Button, Card, Empty, PageHeader, Select, Spinner } from '../../components/ui'
import { childLabel, type EventGroup, type EventTicket } from '../../components/Event'

interface Mine { id: number; title: string; startDate?: string | null; endDate?: string | null }
interface Summary { inventoryId: number; title: string; shows: { showId: string; start: string; tickets: number; checkedIn: number; children?: number; childrenIn?: number }[]; recent: EventTicket[] }
/** choose = a group QR was scanned (tick who is here); group = the booking's tickets (13 Dec 2026). */
interface Result { ok: boolean; message: string; ticket?: EventTicket | null; group?: EventGroup | null; choose?: boolean; admitted?: number }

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
  const box = useRef<HTMLInputElement>(null)
  const [ticks, setTicks] = useState<string[]>([])
  const last = useRef<{ v: string; at: number }>({ v: '', at: 0 })

  const scan = async (value: string, admit?: string[]) => {
    if (!value.trim() || busy) return
    setBusy(true)
    try {
      const r = await api.post<Result>('/events/checkin', { code: value.trim(), inventoryId: id, admit: admit ?? null })
      setResult(r)
      // A group scan ticks everyone not in yet (untick the late ones); after a single scan the others start unticked.
      setTicks(r.choose && r.group ? r.group.tickets.filter((t) => t.status === 'Valid').map((t) => t.code) : [])
      try { navigator.vibrate?.(r.ok ? 80 : [60, 60, 60]) } catch { /* not supported */ }
      void qc.invalidateQueries({ queryKey: ['event-checkins', id] })
    } catch (e) { setResult({ ok: false, message: e instanceof Error ? e.message : 'Could not check the ticket.' }) } finally { setBusy(false); setCode(''); setTimeout(() => box.current?.focus(), 50) }
  }
  const waiting = result?.group?.tickets.filter((t) => t.status === 'Valid') ?? []
  const tick = (c: string) => setTicks((l) => (l.includes(c) ? l.filter((x) => x !== c) : [...l, c]))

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
              <input ref={box} className="input flex-1 font-mono uppercase" placeholder="Ticket code or scanned link" value={code} onChange={(e) => setCode(e.target.value)} aria-label="Ticket code" autoFocus />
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
            <div className={`flex items-start gap-3 rounded-2xl p-5 text-white ${result.choose ? 'bg-brand' : result.ok ? 'bg-emerald-600' : 'bg-red-600'}`} data-checkin-result={result.choose ? 'choose' : result.ok ? 'admit' : 'stop'}>
              {result.choose ? <Users className="size-10 shrink-0" /> : result.ok ? <CheckCircle2 className="size-10 shrink-0" /> : <XCircle className="size-10 shrink-0" />}
              <div>
                <p className="text-2xl font-bold">{result.choose ? 'GROUP' : result.ok ? (result.admitted && result.admitted > 1 ? `ADMIT ${result.admitted}` : 'ADMIT') : 'STOP'}</p>
                {result.ok && result.ticket?.child && <p className="my-1 inline-block rounded-lg bg-white px-2 py-0.5 text-lg font-extrabold text-sky-800 uppercase" data-checkin-child>{childLabel(result.ticket.childAge)}</p>}
                <p className="font-semibold">{result.message}</p>
                {result.ticket && <p className="mt-1 text-sm opacity-90">{result.ticket.seatLabel} · {result.ticket.holder} · {result.ticket.reference} · ticket {result.ticket.number}</p>}
                {!result.ticket && result.group && <p className="mt-1 text-sm opacity-90">{result.group.reference} · {result.group.holder} · {result.group.used} of {result.group.total} in</p>}
              </div>
            </div>
          )}
          {result?.group && waiting.length > 0 && result.group.status !== 'Cancelled' && (
            <div data-checkin-group><Card title={result.choose ? 'Who is here? Tick them and admit' : `${waiting.length} more on this booking`}>
              <p className="mb-2 text-xs text-muted">{result.choose ? 'Untick anyone who has not arrived: their tickets stay valid and they can come in later with the same QR.' : 'Arriving together? Tick them and admit them too. Anyone left out comes in later.'}</p>
              <ul className="divide-y divide-line">
                {waiting.map((t) => (
                  <li key={t.code}>
                    <label className="flex cursor-pointer items-center gap-3 py-2 text-sm">
                      <input type="checkbox" className="size-5" checked={ticks.includes(t.code)} onChange={() => tick(t.code)} data-checkin-tick={t.code} />
                      <span className="flex-1"><b>{t.seatLabel}</b>{t.holder ? <span className="text-muted"> · {t.holder}</span> : null}</span>
                      {t.child && <span className="rounded-full bg-sky-100 px-2 py-0.5 text-xs font-bold text-sky-800 uppercase">{childLabel(t.childAge)}</span>}
                    </label>
                  </li>
                ))}
              </ul>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button onClick={() => void scan(result.group!.code, ticks)} disabled={!ticks.length} loading={busy} data-checkin-admit>
                  <CheckCircle2 className="size-4" /> Admit {ticks.length}{ticks.some((c) => waiting.find((t) => t.code === c)?.child) ? ` (${ticks.filter((c) => waiting.find((t) => t.code === c)?.child).length} child)` : ''}
                </Button>
                <Button variant="outline" onClick={() => setTicks(ticks.length === waiting.length ? [] : waiting.map((t) => t.code))}>{ticks.length === waiting.length ? 'Untick all' : 'Tick all'}</Button>
              </div>
            </Card></div>
          )}
        </div>
        <div className="space-y-4">
          <Card title="Shows">
            {summary.data ? (
              <ul className="space-y-3">
                {summary.data.shows.map((s) => (
                  <li key={s.showId}>
                    <div className="flex justify-between text-sm"><span className="font-semibold">{new Date(s.start).toLocaleString('en-IN', { weekday: 'short', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}</span><span className="tabular-nums">{s.checkedIn} / {s.tickets}</span></div>
                    {!!s.children && <p className="text-xs text-muted" data-show-children>Adults {s.checkedIn - (s.childrenIn ?? 0)} / {s.tickets - s.children} · children {s.childrenIn ?? 0} / {s.children}</p>}
                    <div className="mt-1 h-2 overflow-hidden rounded-full bg-paper"><div className="h-full rounded-full bg-emerald-600" style={{ width: `${s.tickets ? (s.checkedIn / s.tickets) * 100 : 0}%` }} /></div>
                  </li>
                ))}
              </ul>
            ) : <Spinner />}
          </Card>
          <Card title="Latest check-ins">
            {summary.data?.recent.length ? (
              <ul className="divide-y divide-line text-sm">{summary.data.recent.map((t) => <li key={t.code} className="flex justify-between gap-2 py-2"><span><b>{t.seatLabel}</b>{t.child && <span className="ml-1.5 rounded-full bg-sky-100 px-1.5 text-[11px] font-bold text-sky-800 uppercase">Child</span>}<br /><span className="text-xs text-muted">{t.holder} · {t.reference}</span></span><span className="text-xs text-muted">{t.checkedInAt ? new Date(t.checkedInAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }) : ''}</span></li>)}</ul>
            ) : <p className="text-sm text-muted">No one checked in yet.</p>}
          </Card>
        </div>
      </div>
    </>
  )
}
