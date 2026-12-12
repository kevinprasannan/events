// Brand + logo (EventGaruda phase 3: the name "will change any time", so name, short name, company, tax number, support contact,
// domain and colours are one setting here, read by every screen through lib/brand.tsx and by the server through Brand.Current).
// Logo choices (owner, 25 Nov 2026: "add this logo in settings, we will put 5 logos when we demo, they will choose the good one; add the old
// logo also; I will upload three more"): up to 5 logos (the new MP4 orbit logo and the classic one built in, plus uploads). "Use this"
// switches every page at once; each logo is previewed on white, on the page colour and on the dark footer.
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, Trash2, Upload } from 'lucide-react'
import { api } from '../../lib/api'
import { useUploadMb } from '../../lib/uploadLimits'
import { confirmBox } from '../../components/Dialogs'
import { Badge, Button, Card, ErrorNote, Input, PageHeader, Spinner, Textarea, cx } from '../../components/ui'
import type { Brand } from '../../lib/brand'

type Logo = { id: string; name: string; url: string; builtIn: boolean }
type View = { activeId: string; activeUrl: string; logos: Logo[]; max: number }
type Settings = Omit<Brand, 'logoUrl' | 'planNames'>
type SettingsView = { settings: Settings; defaults: Settings }

const FIELDS: { key: keyof Settings; label: string; hint?: string; max: number; type?: string }[] = [
  { key: 'name', label: 'Brand name', hint: 'Shown on every page, email, invoice and alert.', max: 40 },
  { key: 'shortName', label: 'Short name', hint: 'Where the full name is too long (badges, the phone app).', max: 8 },
  { key: 'tagline', label: 'Tagline', max: 80 },
  { key: 'company', label: 'Company name', hint: 'On invoices and the Terms. Empty = the brand name.', max: 120 },
  { key: 'taxNumber', label: 'Tax number (GST / VAT)', max: 40 },
  { key: 'supportEmail', label: 'Support email', max: 120, type: 'email' },
  { key: 'supportPhone', label: 'Support phone', max: 30 },
  { key: 'domain', label: 'Website domain', hint: 'Just the address, e.g. eventgaruda.com.', max: 100 },
]

function BrandForm() {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['admin', 'brand', 'settings'], queryFn: () => api.get<SettingsView>('/admin/brand/settings') })
  const [f, setF] = useState<Settings | null>(null)
  const save = useMutation({
    mutationFn: (s: Settings) => api.put<SettingsView>('/admin/brand/settings', s),
    onSuccess: (v) => { qc.setQueryData(['admin', 'brand', 'settings'], v); setF(null); void qc.invalidateQueries({ queryKey: ['brand'] }) },
  })
  if (!q.data) return <Spinner />
  const v = f ?? q.data.settings
  const set = (k: keyof Settings, val: string) => setF({ ...v, [k]: val })
  return (
    <Card title="Brand" tour="brand-settings">
      <form className="space-y-3" data-brand-settings onSubmit={(e) => { e.preventDefault(); save.mutate(v) }}>
        <div className="grid gap-3 sm:grid-cols-2">
          {FIELDS.map((x) => (
            <Input key={x.key} label={x.label} hint={x.hint} maxLength={x.max} type={x.type ?? 'text'} value={v[x.key]} onChange={(e) => set(x.key, e.target.value)} data-brand-field={x.key} />
          ))}
        </div>
        <Textarea label="Company address" hint="On invoices." maxLength={300} rows={2} value={v.address} onChange={(e) => set('address', e.target.value)} />
        <div className="grid gap-3 sm:grid-cols-2">
          {(['primary', 'accent'] as const).map((k) => (
            <label key={k} className="block">
              <span className="label">{k === 'primary' ? 'Main colour (menus, buttons, banners)' : 'Accent colour (highlights, badges)'}</span>
              <span className="flex items-center gap-2">
                <input type="color" className="h-10 w-14 cursor-pointer rounded-lg border border-line bg-white p-1" value={v[k]} onChange={(e) => set(k, e.target.value)} data-brand-color={k} />
                <input className="input w-32" maxLength={7} value={v[k]} onChange={(e) => set(k, e.target.value)} />
                {v[k].toLowerCase() !== q.data.defaults[k].toLowerCase() && <button type="button" className="text-xs text-brand underline" onClick={() => set(k, q.data.defaults[k])}>Back to default</button>}
              </span>
            </label>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" loading={save.isPending} disabled={!f}>Save brand</Button>
          {f && <Button type="button" variant="outline" onClick={() => setF(null)}>Undo changes</Button>}
          <span className="text-xs text-muted">Only the Super admin can save. Colours change for everyone using the "Brand colour" theme (the default).</span>
        </div>
        <ErrorNote error={save.error} />
      </form>
    </Card>
  )
}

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
      <PageHeader title="Brand & logo" subtitle={`The brand's name, company, contact and colours, and up to ${v.max} logos. Press "Use this" and every page shows that logo at once.`} />
      <BrandForm />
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
