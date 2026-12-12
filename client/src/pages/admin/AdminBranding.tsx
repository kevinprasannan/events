// Logo choices (owner, 25 Nov 2026: "add this logo in settings, we will put 5 logos when we demo, they will choose the good one; add the old
// logo also; I will upload three more"): up to 5 logos (the new MP4 orbit logo and the classic one built in, plus uploads). "Use this"
// switches every page at once; each logo is previewed on white, on the page colour and on the dark footer.
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, Trash2, Upload } from 'lucide-react'
import { api } from '../../lib/api'
import { useUploadMb } from '../../lib/uploadLimits'
import { confirmBox } from '../../components/Dialogs'
import { Badge, Button, Card, ErrorNote, Input, PageHeader, Spinner, cx } from '../../components/ui'

type Logo = { id: string; name: string; url: string; builtIn: boolean }
type View = { activeId: string; activeUrl: string; logos: Logo[]; max: number }

export default function AdminBranding() {
  const qc = useQueryClient()
  const picMb = useUploadMb('pictures')
  const q = useQuery({ queryKey: ['admin', 'brand'], queryFn: () => api.get<View>('/admin/brand') })
  const done = (v: View) => { qc.setQueryData(['admin', 'brand'], v); void qc.invalidateQueries({ queryKey: ['brand'] }) }
  const use = useMutation({ mutationFn: (id: string) => api.put<View>('/admin/brand/active', { id }), onSuccess: done })
  const remove = useMutation({ mutationFn: (id: string) => api.del<View>(`/admin/brand/logos/${id}`), onSuccess: done })
  const [name, setName] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const add = useMutation({
    mutationFn: async () => { const r = await api.upload(file!); return api.post<View>('/admin/brand/logos', { name, url: r.url }) },
    onSuccess: (v) => { done(v); setName(''); setFile(null) },
  })
  const v = q.data
  if (!v) return <Spinner />
  const room = v.logos.length < v.max
  return (
    <div className="space-y-4" data-admin-brand>
      <PageHeader title="Logo" subtitle={`Up to ${v.max} logos. Press "Use this" and every page shows it at once: website header and footer, agent portal, admin and the advertiser area.`} />
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {v.logos.map((l) => {
          const active = l.id === v.activeId
          return (
            <Card key={l.id} className={cx(active && 'ring-2 ring-brand')}>
              <div data-brand-logo={l.id} className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <b className="text-sm">{l.name}</b>
                  {active ? <Badge tone="green"><CheckCircle2 className="mr-1 inline size-3.5" />In use</Badge> : l.builtIn ? <Badge>Built in</Badge> : <Badge tone="gray">Uploaded</Badge>}
                </div>
                <div className="grid gap-2">
                  <div className="flex h-20 items-center justify-center rounded-lg border border-line bg-white p-2"><img src={l.url} alt={l.name} className="max-h-16 max-w-full object-contain" /></div>
                  <div className="grid grid-cols-2 gap-2">
                    <div className="flex h-14 items-center justify-center rounded-lg bg-paper p-2"><img src={l.url} alt="" className="max-h-10 max-w-full object-contain" /></div>
                    <div className="flex h-14 items-center justify-center rounded-lg bg-deep p-2"><span className="rounded bg-white p-1"><img src={l.url} alt="" className="max-h-8 max-w-full object-contain" /></span></div>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" disabled={active} loading={use.isPending && use.variables === l.id} onClick={() => use.mutate(l.id)} data-brand-use>{active ? 'In use' : 'Use this'}</Button>
                  {!l.builtIn && !active && (
                    <Button size="sm" variant="outline" loading={remove.isPending && remove.variables === l.id}
                      onClick={async () => { if (await confirmBox(`Remove "${l.name}"?`, { okLabel: 'Remove', danger: true })) remove.mutate(l.id) }}><Trash2 className="size-4" /> Remove</Button>
                  )}
                </div>
              </div>
            </Card>
          )
        })}
      </div>
      <Card title={`Add a logo (${v.logos.length} of ${v.max})`}>
        {room ? (
          <form className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end" onSubmit={(e) => { e.preventDefault(); if (file) add.mutate() }} data-brand-add>
            <Input label="Name" placeholder="e.g. Logo 3 (blue)" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
            <Input label="Picture (PNG with a transparent background is best; JPG / WEBP)" type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
            <Button type="submit" disabled={!file} loading={add.isPending}><Upload className="size-4" /> Add</Button>
          </form>
        ) : <p className="text-sm text-muted">{v.max} logos already: remove an uploaded one to add another.</p>}
        <p className="mt-2 text-xs text-muted">A wide logo (about 4–6 times as wide as tall) looks best in the header. Up to {picMb} MB.</p>
      </Card>
      <ErrorNote error={use.error || remove.error || add.error} />
    </div>
  )
}
