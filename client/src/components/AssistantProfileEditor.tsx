// Admin → All settings → Assistant: the name, subtitle and picture of MP4's assistant everywhere it talks.
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Bot, CheckCircle2 } from 'lucide-react'
import { api } from '../lib/api'
import { Button, ErrorNote, Input } from './ui'
import type { AssistantProfile } from './PayAssistant'
import { brandName } from '../lib/brand'
/**
 * The assistant's name, subtitle and picture (owner, 1 Dec 2026: "editable name in admin and one image like the guide tour image"; then "it's
 * for all"): used by the agent portal's assistant button, the support-chat bot, automatic ticket answers and the website help bubble.
 */
export function AssistantProfileEditor() {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['admin-assistant-profile'], queryFn: () => api.get<AssistantProfile>('/admin/assistant-profile') })
  const [f, setF] = useState<AssistantProfile | null>(null)
  const [uploading, setUploading] = useState(false)
  const [err, setErr] = useState<unknown>(null)
  const save = useMutation({ mutationFn: (p: AssistantProfile) => api.put('/admin/assistant-profile', p), onSuccess: () => { void qc.invalidateQueries({ queryKey: ['admin-assistant-profile'] }); void qc.invalidateQueries({ queryKey: ['assistant-profile'] }); setF(null) } })
  if (!q.data) return null
  const v = f ?? q.data
  const upload = async (file: File) => {
    setUploading(true); setErr(null)
    try { const r = await api.upload(file); setF({ ...v, image: r.url }) } catch (e) { setErr(e) } finally { setUploading(false) }
  }
  return (
    <div className="rounded-xl border border-line-soft bg-white p-4" data-assistant-profile>
      <div className="flex flex-wrap items-start gap-4">
        <div className="flex flex-col items-center gap-2">
          <div className="grid size-24 place-items-center overflow-hidden rounded-full bg-brand ring-4 ring-brand-light">
            {v.image ? <img src={v.image} alt="" className="size-full bg-white object-cover object-top" /> : <Bot className="size-10 text-on-brand" />}
          </div>
          <span className="rounded-full bg-brand px-3 py-1 text-xs font-semibold text-on-brand">Ask {v.name || '…'}</span>
        </div>
        <div className="grid min-w-0 flex-1 gap-3 sm:grid-cols-2">
          <Input label="Name" maxLength={30} value={v.name} onChange={(e) => setF({ ...v, name: e.target.value })} hint='The button reads "Ask {name}"' data-assistant-name-input />
          <Input label="Subtitle" maxLength={60} value={v.subtitle} onChange={(e) => setF({ ...v, subtitle: e.target.value })} placeholder={`Your ${brandName()} assistant`} />
          <div className="sm:col-span-2 flex flex-wrap items-center gap-2">
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-sm font-semibold hover:border-brand">
              {uploading ? 'Uploading…' : 'Upload a picture'}
              <input type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => { const x = e.target.files?.[0]; if (x) void upload(x); e.target.value = '' }} data-assistant-image-input />
            </label>
            <Button size="sm" variant="outline" onClick={() => setF({ ...v, image: '/guide/mascot.webp' })}>Use the guide character</Button>
            <Button size="sm" variant="outline" onClick={() => setF({ ...v, image: null })}>No picture (robot icon)</Button>
            <span className="text-xs text-muted">A square picture works best (PNG / JPG / WEBP); it shows in a circle.</span>
          </div>
        </div>
      </div>
      <ErrorNote error={err ?? save.error} />
      <div className="mt-3 flex items-center gap-3">
        <Button size="sm" loading={save.isPending} disabled={!f} onClick={() => save.mutate(v)} data-assistant-profile-save>Save name and picture</Button>
        {save.isSuccess && !f && <span className="flex items-center gap-1 text-sm text-emerald-700"><CheckCircle2 className="size-4" /> Saved: agencies see it at once</span>}
      </div>
    </div>
  )
}
