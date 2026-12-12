import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, MapPinned, Save, XCircle } from 'lucide-react'
import { api } from '../lib/api'
import { Badge, Button, Card, ErrorNote, Input, Notice } from './ui'
import { confirmBox } from './Dialogs'

interface Settings {
  serverKeySet: boolean; serverKeyLast4?: string | null; browserKeySet: boolean; browserKeyLast4?: string | null; usingTransfersKey: boolean
  distance: boolean; placeSearch: boolean; maps: boolean; geocode: boolean; dailyLimit: number; usedToday: number
}

/** Admin → Keys & Gateways → Google Maps: the keys, each feature on / off, the daily limit and today's use. */
export function GoogleMapsCard() {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['admin', 'google-maps'], queryFn: () => api.get<Settings>('/admin/google-maps'), retry: false })
  const [s, setS] = useState<Settings | null>(null)
  const [serverKey, setServerKey] = useState('')
  const [browserKey, setBrowserKey] = useState('')
  useEffect(() => { if (q.data) setS(q.data) }, [q.data])
  const save = useMutation({
    mutationFn: (remove?: 'server' | 'browser') => api.put<Settings>('/admin/google-maps', {
      serverKey: remove === 'server' ? '' : serverKey || null, browserKey: remove === 'browser' ? '' : browserKey || null,
      placeSearch: s!.placeSearch, maps: s!.maps, geocode: s!.geocode, dailyLimit: s!.dailyLimit,
    }),
    onSuccess: (x) => { setS(x); setServerKey(''); setBrowserKey(''); qc.setQueryData(['admin', 'google-maps'], x); void qc.invalidateQueries({ queryKey: ['maps-config'] }) },
  })
  const test = useMutation({ mutationFn: () => api.post<{ ok: boolean; message: string }>('/admin/google-maps/test') })
  if (q.error) return null // not a Super admin
  if (!s) return null
  const pct = s.dailyLimit > 0 ? Math.min(100, Math.round((s.usedToday / s.dailyLimit) * 100)) : 0
  return (
    <Card className="mt-5" title={<span className="flex items-center gap-2"><MapPinned className="size-4 text-brand" /> Google Maps</span>}
      action={<Button size="sm" loading={save.isPending} onClick={() => save.mutate(undefined)}><Save className="size-4" /> Save</Button>}>
      <p className="mb-3 text-sm text-muted">
        Google charges per use. Each feature can be switched off, and over the daily limit the site quietly uses the free place list and OpenStreetMap.
        In Google Cloud, enable <b>Maps JavaScript API, Maps Embed API, Places API, Geocoding API and Distance Matrix API</b> for the key and turn billing on.
      </p>
      <div className="grid gap-4 md:grid-cols-2">
        <div className="space-y-1">
          <Input label={`Server key${s.serverKeySet ? ` (saved${s.serverKeyLast4 ? `, ends ${s.serverKeyLast4}` : ''})` : ''}`} type="password" autoComplete="off" value={serverKey} onChange={(e) => setServerKey(e.target.value)}
            placeholder={s.serverKeySet ? 'Leave empty to keep' : 'AIza…'} hint="Used by the server for place search, addresses and distances. In Google Cloud, restrict it to the server's IP address." />
          {s.usingTransfersKey && <p className="text-xs text-amber-700">Using the key saved in Admin → Transfers until one is saved here.</p>}
          {s.serverKeySet && !s.usingTransfersKey && <button type="button" className="text-xs font-semibold text-muted hover:text-red-600" onClick={async () => { if (await confirmBox('Remove the server key?')) save.mutate('server') }}>Remove</button>}
        </div>
        <div className="space-y-1">
          <Input label={`Browser key${s.browserKeySet ? ` (saved${s.browserKeyLast4 ? `, ends ${s.browserKeyLast4}` : ''})` : ''}`} type="password" autoComplete="off" value={browserKey} onChange={(e) => setBrowserKey(e.target.value)}
            placeholder={s.browserKeySet ? 'Leave empty to keep' : 'Optional: same as the server key if empty'}
            hint="Used for maps shown in the browser (Google requires it to be visible in the page). Restrict it to your website address (HTTP referrers)." />
          {s.browserKeySet && <button type="button" className="text-xs font-semibold text-muted hover:text-red-600" onClick={async () => { if (await confirmBox('Remove the browser key?')) save.mutate('browser') }}>Remove</button>}
        </div>
      </div>

      <div className="mt-4 grid gap-2 sm:grid-cols-2">
        {([['placeSearch', 'Place search everywhere', 'Place boxes (listings, hotels, packages, sign-up, searches) also suggest Google places.'],
          ['maps', 'Google maps on screens', 'Inventory map, home page network map and listing location pins.'],
          ['geocode', 'Find on map (location pin)', 'Sellers type an address and the map position is filled in.']] as const).map(([k, l, t]) => (
          <label key={k} className="flex items-start gap-2 rounded-lg border border-line p-3 text-sm">
            <input type="checkbox" className="mt-0.5 accent-brand" checked={s[k]} onChange={(e) => setS({ ...s, [k]: e.target.checked })} />
            <span><b>{l}</b><span className="block text-xs text-muted">{t}</span></span>
          </label>
        ))}
        <div className="flex items-start gap-2 rounded-lg border border-line p-3 text-sm">
          <Badge tone={s.distance ? 'green' : 'gray'}>{s.distance ? 'On' : 'Off'}</Badge>
          <span><b>Road distances for transfers</b><span className="block text-xs text-muted">Switched in <Link to="/admin/transfers" className="font-semibold text-brand underline">Admin → Transfers</Link> (Google Maps or the free estimate).</span></span>
        </div>
      </div>

      <div className="mt-4 grid items-end gap-4 sm:grid-cols-[200px_1fr]">
        <Input label="Daily limit (calls)" type="number" min={0} value={s.dailyLimit} onChange={(e) => setS({ ...s, dailyLimit: Number(e.target.value) })} hint="0 = no limit." />
        <div>
          <p className="text-sm"><b>{s.usedToday.toLocaleString('en-IN')}</b> call(s) today{s.dailyLimit > 0 && ` of ${s.dailyLimit.toLocaleString('en-IN')}`}</p>
          {s.dailyLimit > 0 && <div className="mt-1 h-2 rounded-full bg-paper"><div className={pct >= 90 ? 'h-full rounded-full bg-red-500' : 'h-full rounded-full bg-brand'} style={{ width: `${pct}%` }} /></div>}
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Button size="sm" variant="outline" loading={test.isPending} disabled={!s.serverKeySet} onClick={() => test.mutate()}>Test the key</Button>
        {test.data && <span className={test.data.ok ? 'flex items-center gap-1 text-sm text-emerald-700' : 'flex items-center gap-1 text-sm text-red-700'}>{test.data.ok ? <CheckCircle2 className="size-4" /> : <XCircle className="size-4" />}{test.data.message}</span>}
      </div>
      <ErrorNote error={save.error || test.error} />
      {!s.serverKeySet && <div className="mt-3"><Notice tone="amber">No key yet: everything uses the free place list and OpenStreetMap.</Notice></div>}
    </Card>
  )
}
