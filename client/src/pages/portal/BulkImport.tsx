import { brandName } from '../../lib/brand'
import { useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, Download, FileSpreadsheet, Upload, XCircle } from 'lucide-react'
import { ApiError, getToken } from '../../lib/api'
import { CATEGORIES } from '../../lib/categories'
import type { InventoryCategory } from '../../lib/types'
import { Badge, Button, Card, ErrorNote, Notice, cx } from '../../components/ui'
import { InvHero, InvTabs } from '../../components/InventoryChrome'

import { plural } from '../../lib/format'

interface ImportResult {
  total: number
  valid: number
  errors: number
  imported: number
  rows: { row: number; title: string; ok: boolean; error?: string | null }[]
}

async function send(category: InventoryCategory, file: File, dryRun: boolean): Promise<ImportResult> {
  const fd = new FormData()
  fd.append('file', file)
  const res = await fetch(`/api/inventory/import?category=${category}&dryRun=${dryRun}`, {
    method: 'POST', body: fd, headers: { Authorization: `Bearer ${getToken()}` },
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new ApiError(res.status, data.message ?? `Upload failed (${res.status})`)
  return data
}

export default function BulkImport() {
  const [category, setCategory] = useState<InventoryCategory>(CATEGORIES[0]?.key ?? 'Event')
  const [file, setFile] = useState<File | null>(null)
  const [result, setResult] = useState<ImportResult | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const ref = useRef<HTMLInputElement>(null)
  const qc = useQueryClient()
  const nav = useNavigate()

  const downloadTemplate = async () => {
    setError(null)
    try {
      const res = await fetch(`/api/inventory/import/template?category=${category}`, { headers: { Authorization: `Bearer ${getToken()}` } })
      if (!res.ok) throw new ApiError(res.status, (await res.json().catch(() => ({}))).message ?? 'Could not download the template.')
      const url = URL.createObjectURL(await res.blob())
      const a = document.createElement('a')
      a.href = url
      a.download = `${brandName().toLowerCase().replace(/[^a-z0-9]+/g, '')}-${category.toLowerCase()}-template.xlsx`
      a.click()
      URL.revokeObjectURL(url)
    } catch (e) { setError(e) }
  }

  const run = async (dryRun: boolean) => {
    if (!file) return
    setBusy(true); setError(null)
    try {
      const r = await send(category, file, dryRun)
      setResult(r)
      if (!dryRun && r.imported > 0) void qc.invalidateQueries({ queryKey: ['inventory'] })
    } catch (e) { setError(e) } finally { setBusy(false) }
  }

  const reset = () => { setFile(null); setResult(null); if (ref.current) ref.current.value = '' }

  return (
    <>
      <InvHero eyebrow="Sell · your stock" title="Bulk upload" subtitle="Add many listings at once from an Excel or CSV file. One category per file." Icon={FileSpreadsheet} />
      <InvTabs />

      <div className="grid gap-6 lg:grid-cols-[1fr_1.4fr]">
        <div className="space-y-4">
          <Card title="1. Choose the category">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-5 lg:grid-cols-3 xl:grid-cols-5">
              {CATEGORIES.map((c) => (
                <button key={c.key} onClick={() => { setCategory(c.key); reset() }}
                  className={cx('flex flex-col items-center gap-1 rounded-lg border p-2.5 text-xs font-semibold', category === c.key ? 'border-brand bg-brand-light text-brand' : 'border-line hover:border-brand/50')}>
                  <c.icon className="size-5" /> {c.label}
                </button>
              ))}
            </div>
          </Card>

          <Card title="2. Download the template">
            <p className="text-sm text-muted">Fill one row per listing on the first sheet. Columns marked * are required. The second sheet shows an example and is not imported.</p>
            <Button variant="outline" className="mt-3" onClick={() => void downloadTemplate()}><Download className="size-4" /> {category} template (.xlsx)</Button>
            <ul className="mt-3 list-disc space-y-1 pl-5 text-xs text-muted">
              <li>Dates as yyyy-mm-dd (dd/mm/yyyy also works).</li>
              <li>Visibility: Private or All agents (selected agents are picked after import).</li>
              <li>Separate inclusion/exclusion lines with |.</li>
              <li>Up to 500 rows per file. Photos and date-wise rates are added afterwards on each listing.</li>
            </ul>
          </Card>

          <Card title="3. Upload & check">
            <input ref={ref} type="file" accept=".xlsx,.csv" hidden onChange={(e) => { setFile(e.target.files?.[0] ?? null); setResult(null) }} />
            <button onClick={() => ref.current?.click()} className="flex w-full flex-col items-center gap-2 rounded-lg border-2 border-dashed border-line p-6 text-sm text-muted hover:border-brand hover:text-brand">
              <FileSpreadsheet className="size-8" />
              {file ? <span className="font-semibold text-ink">{file.name}</span> : 'Choose .xlsx or .csv file'}
            </button>
            <ErrorNote error={error} />
            <div className="mt-3 flex gap-2">
              <Button className="flex-1" variant="outline" disabled={!file} loading={busy && !result} onClick={() => void run(true)}>Check file</Button>
              <Button className="flex-1" variant="accent" disabled={!file || !result || result.errors > 0 || result.imported > 0} loading={busy && !!result} onClick={() => void run(false)}>
                <Upload className="size-4" /> Import {result && result.errors === 0 ? plural(result.valid, 'listing') : 'listings'}
              </Button>
            </div>
          </Card>
        </div>

        <Card title="Results">
          {!result ? (
            <p className="py-10 text-center text-sm text-muted">Check a file to see each row here before importing.</p>
          ) : (
            <div className="space-y-4">
              {result.imported > 0 ? (
                <Notice tone="green">
                  <b>{plural(result.imported, 'listing')} imported.</b> Add photos or date-wise rates from My Inventory.
                  <div className="mt-2 flex gap-2">
                    <Button size="sm" onClick={() => nav('/app/inventory')}>Go to My Inventory</Button>
                    <Button size="sm" variant="outline" onClick={reset}>Upload another file</Button>
                  </div>
                </Notice>
              ) : result.errors > 0 ? (
                <Notice tone="amber"><b>{result.errors} of {plural(result.total, 'row')} need fixing.</b> Correct them in the file and check again. Nothing is imported until every row is valid.</Notice>
              ) : (
                <Notice tone="green"><b>All {plural(result.total, 'row')} look good.</b> Click Import to add them.</Notice>
              )}
              <div className="table-wrap max-h-[60vh] overflow-y-auto">
                <table className="table">
                  <thead><tr><th>Row</th><th>Title</th><th>Result</th></tr></thead>
                  <tbody>
                    {result.rows.map((r) => (
                      <tr key={r.row}>
                        <td className="tabular-nums">{r.row}</td>
                        <td>{r.title || <span className="text-muted">(no title)</span>}</td>
                        <td>{r.ok ? <Badge tone="green"><CheckCircle2 className="size-3" /> OK</Badge> : <span className="flex items-start gap-1 text-xs text-red-700"><XCircle className="mt-0.5 size-3.5 shrink-0" /> {r.error}</span>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </Card>
      </div>
    </>
  )
}
