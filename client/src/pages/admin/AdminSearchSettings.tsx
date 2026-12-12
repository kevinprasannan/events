import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../../lib/api'
import type { SearchSettings } from '../../lib/types'
import { Button, Card, PageHeader, Select, Spinner } from '../../components/ui'

/** Who can search: agents, agency websites and the public (was part of the flight search settings). */
export default function AdminSearchSettings() {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['admin-search-settings'], queryFn: () => api.get<SearchSettings>('/admin/search-settings') })
  const [s, setS] = useState<SearchSettings | null>(null)
  useEffect(() => { if (q.data) setS(q.data) }, [q.data])
  const save = useMutation({
    mutationFn: () => api.put<SearchSettings>('/admin/search-settings', s),
    onSuccess: (d) => { setS(d); void qc.invalidateQueries({ queryKey: ['search-settings'] }) },
  })
  if (!s) return <Spinner />
  const box = (key: 'enabled' | 'portalSearch', label: string, hint: string) => (
    <label className="flex items-start gap-3 text-sm">
      <input type="checkbox" className="mt-0.5 size-4 accent-brand" checked={s[key]} onChange={(e) => setS({ ...s, [key]: e.target.checked })} />
      <span><span className="font-semibold">{label}</span><span className="block text-xs text-muted">{hint}</span></span>
    </label>
  )
  return (
    <>
      <PageHeader title="Search" subtitle="Who can search the events on the network." />
      <Card title="Who can search">
        <div className="space-y-4">
          {box('enabled', 'Search is on', 'Agents search every organiser’s events they may book.')}
          {box('portalSearch', 'Search on agency websites', 'Visitors of agency websites can search the website’s events.')}
          <Select label="The public website" value={s.publicMode} onChange={(e) => setS({ ...s, publicMode: e.target.value as SearchSettings['publicMode'] })}>
            <option value="Prices">Search with prices</option>
            <option value="LoginToSee">Search, log in to see prices</option>
            <option value="Off">No search</option>
          </Select>
          <Button onClick={() => save.mutate()} disabled={save.isPending}>Save</Button>
        </div>
      </Card>
    </>
  )
}
