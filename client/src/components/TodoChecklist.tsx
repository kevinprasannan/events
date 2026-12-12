import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { fromZoned, todayIn, useWorkZone, workZone } from '../lib/zone'
import { CheckCircle2, Circle, ClipboardList, ListChecks, Plus } from 'lucide-react'
import { useAuth } from '../auth/AuthContext'
import { api } from '../lib/api'
import { KIND_ICON, dueText, sidesFor, taskWho, utc, type TodoItem, type TodoList, type TodoTask } from '../pages/portal/Todo'
import { cx } from './ui'

type Filter = string // 'all' | 'mine' | a side

/**
 * The To-do checklist in the header, next to the bell (owner, 21 Nov 2026: "not a menu, like notification, check list, all in one place"):
 * everything waiting on the agency plus its own tasks, tick / add / open without leaving the page.
 */
export function TodoChecklist() {
  useWorkZone()
  const [open, setOpen] = useState(false)
  const [filter, setFilter] = useState<Filter>('all')
  const [title, setTitle] = useState('')
  const [when, setWhen] = useState<'' | 'today' | 'tomorrow'>('')
  const ref = useRef<HTMLDivElement>(null)
  const nav = useNavigate()
  const { user } = useAuth()
  const admin = user?.role === 'Admin'
  const page = admin ? '/admin/todo' : '/app/todo'
  const qc = useQueryClient()

  const { data } = useQuery({ queryKey: ['todo'], queryFn: () => api.get<TodoList>('/todo'), refetchInterval: 60_000, refetchOnWindowFocus: true })
  const refresh = () => { void qc.invalidateQueries({ queryKey: ['todo'] }) }
  const tick = useMutation({ mutationFn: ({ id, done }: { id: number; done: boolean }) => api.post(`/todo/tasks/${id}/done?done=${done}`), onSuccess: refresh })
  const add = useMutation({
    mutationFn: () => {
      let dueAt: string | null = null
      if (when) dueAt = fromZoned(`${todayIn(workZone(), when === 'tomorrow' ? 1 : 0)}T23:59`) // end of the day on the work clock
      return api.post('/todo/tasks', { title, dueAt, priority: 2 })
    },
    onSuccess: () => { setTitle(''); setWhen(''); refresh() },
  })

  useEffect(() => {
    if (!open) return
    const onDoc = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false) }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', onDoc); document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('mousedown', onDoc); document.removeEventListener('keydown', onKey) }
  }, [open])

  const count = data?.count.total ?? 0
  const overdue = data?.count.overdue ?? 0
  // Agencies: Account items sit under Selling in the short list. Admins: one chip per section with work.
  const items = (data?.items ?? []).filter((i) => filter === 'all' || filter === i.side || (!admin && filter === 'Selling' && i.side === 'Account'))
  const tasks = (data?.tasks ?? []).filter((t) => !t.done && (filter === 'all' || filter === 'mine'))
  const doneToday = (data?.tasks ?? []).filter((t) => t.done && t.doneAt && utc(t.doneAt).toDateString() === new Date().toDateString() && (filter === 'all' || filter === 'mine'))
  // Overdue first (work and own tasks together), then the rest by due date.
  const rows = [
    ...items.map((i) => ({ k: i.key, overdue: i.overdue, at: i.dueAt ? utc(i.dueAt).getTime() : Infinity, el: <WorkRow key={i.key} i={i} onOpen={() => { setOpen(false); nav(i.link) }} /> })),
    ...tasks.map((t) => ({ k: `t${t.id}`, overdue: t.overdue, at: t.dueAt ? utc(t.dueAt).getTime() : Infinity, el: <TaskRow key={`t${t.id}`} t={t} onTick={() => tick.mutate({ id: t.id, done: true })} /> })),
  ].sort((a, b) => Number(b.overdue) - Number(a.overdue) || a.at - b.at)
  const n = (f: Filter) => f === 'all' ? (data?.items.length ?? 0) + (data?.tasks.filter((t) => !t.done).length ?? 0)
    : f === 'mine' ? data?.tasks.filter((t) => !t.done).length ?? 0
    : data?.items.filter((i) => i.side === f || (!admin && f === 'Selling' && i.side === 'Account')).length ?? 0
  const chips: [string, string][] = [['all', 'All'],
    ...(admin ? sidesFor(true).filter((s) => n(s) > 0).map((s) => [s, s] as [string, string]) : [['Selling', 'Sales'], ['Buying', 'Purchases']] as [string, string][]),
    ['mine', admin ? 'Tasks' : 'My tasks']]

  const submit = (e: FormEvent) => { e.preventDefault(); if (title.trim()) add.mutate() }

  return (
    <div ref={ref} className="relative">
      <button onClick={() => { setOpen((v) => !v); if (!open) refresh() }}
        className={cx('hx-tip relative rounded-full p-2 transition-colors hover:bg-paper hover:text-ink', open ? 'bg-paper text-ink' : 'text-muted')}
        aria-label={`To-do${count ? `, ${count} waiting${overdue ? `, ${overdue} overdue` : ''}` : ''}`} data-tip="To-do">
        <ListChecks className="size-5" />
        {count > 0 && (
          <span className={cx('absolute -top-0.5 -right-0.5 flex min-w-5 items-center justify-center rounded-full px-1 text-[11px] font-bold text-white', overdue ? 'bg-red-600' : 'bg-accent')}>
            {count > 99 ? '99+' : count}
          </span>
        )}
      </button>

      {open && (
        <div role="dialog" aria-label="To-do" className="hx-pop fixed inset-x-2 top-14 z-50 overflow-hidden rounded-xl border border-line bg-white shadow-2xl sm:absolute sm:inset-x-auto sm:top-auto sm:right-0 sm:mt-2 sm:w-[420px]">
          <div className="flex items-center justify-between border-b border-line px-4 py-3">
            <p className="font-semibold">To-do {count > 0 && <span className="text-sm font-normal text-muted">· {count}{overdue ? <span className="text-red-700"> · {overdue} overdue</span> : null}</span>}</p>
            <Link to={page} onClick={() => setOpen(false)} className="text-xs font-semibold text-brand hover:underline">See all</Link>
          </div>

          <form onSubmit={submit} className="border-b border-line px-3 py-2">
            <div className="flex items-center gap-2">
              <Plus className="size-4 shrink-0 text-muted" />
              <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} placeholder="Add a task and press Enter"
                className="min-w-0 flex-1 bg-transparent py-1 text-sm outline-none" aria-label="New task" />
              {title.trim() && <button type="submit" disabled={add.isPending} className="rounded-lg bg-brand px-2.5 py-1 text-xs font-semibold text-white disabled:opacity-60">Add</button>}
            </div>
            {title.trim() && (
              <div className="mt-1.5 flex gap-1.5 pl-6 text-[11px]">
                {([['', 'No date'], ['today', 'Today'], ['tomorrow', 'Tomorrow']] as const).map(([v, l]) => (
                  <button key={v} type="button" onClick={() => setWhen(v)} className={cx('rounded-full border px-2 py-0.5 font-semibold', when === v ? 'border-brand bg-brand-light text-brand' : 'border-line text-muted')}>{l}</button>
                ))}
              </div>
            )}
          </form>

          <div className="flex gap-1 border-b border-line px-3 py-2">
            {chips.map(([v, l]) => (
              <button key={v} type="button" onClick={() => setFilter(v)}
                className={cx('rounded-full px-2.5 py-0.5 text-xs font-semibold', filter === v ? 'bg-brand text-white' : 'text-muted hover:bg-paper hover:text-ink')}>
                {l} <span className={filter === v ? 'text-white/75' : 'text-muted/70'}>{n(v)}</span>
              </button>
            ))}
          </div>

          <div className="max-h-[min(60vh,520px)] overflow-y-auto">
            {!data ? <p className="px-4 py-10 text-center text-sm text-muted">Loading…</p>
              : rows.length === 0 && doneToday.length === 0 ? (
                <div className="px-4 py-10 text-center text-sm text-muted"><ClipboardList className="mx-auto mb-2 size-8 text-muted/50" />All clear: nothing is waiting on you.</div>
              ) : (
                <ul>
                  {rows.map((r) => r.el)}
                  {doneToday.map((t) => <TaskRow key={`d${t.id}`} t={t} onTick={() => tick.mutate({ id: t.id, done: false })} />)}
                </ul>
              )}
          </div>
        </div>
      )}
    </div>
  )
}

function WorkRow({ i, onOpen }: { i: TodoItem; onOpen: () => void }) {
  const Icon = KIND_ICON[i.kind] ?? ClipboardList
  const due = dueText(i.dueAt)
  return (
    <li className="border-b border-line/60 last:border-0">
      <button type="button" onClick={onOpen} className={cx('flex w-full gap-3 px-4 py-2.5 text-left hover:bg-paper', i.overdue && 'bg-red-50/50')}>
        <Icon className={cx('mt-0.5 size-7 shrink-0 rounded-md p-1.5', i.overdue ? 'bg-red-100 text-red-600' : 'bg-brand-light text-brand')} />
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold">{i.action}</span>
          <span className="block truncate text-xs text-muted">{[i.reference, i.counterparty, i.title].filter(Boolean).join(' · ')}</span>
          {due && <span className={cx('block text-[11px] font-semibold', i.overdue ? 'text-red-700' : 'text-amber-700')}>{due}</span>}
        </span>
      </button>
    </li>
  )
}

function TaskRow({ t, onTick }: { t: TodoTask; onTick: () => void }) {
  const due = t.done ? null : dueText(t.dueAt)
  return (
    <li className={cx('flex gap-3 border-b border-line/60 px-4 py-2.5 last:border-0', t.overdue && 'bg-red-50/50')}>
      <button type="button" onClick={onTick} aria-label={t.done ? 'Mark as not done' : 'Mark as done'} className="shrink-0 text-brand">
        {t.done ? <CheckCircle2 className="size-7 text-green-600" /> : <Circle className="size-7" />}
      </button>
      <span className="min-w-0 flex-1">
        <span className={cx('block text-sm font-semibold break-words', t.done && 'text-muted line-through')}>{t.title}</span>
        <span className="block truncate text-xs text-muted">{[taskWho(t) ?? 'My task', t.reference, t.assignedTo && `for ${t.assignedTo}`].filter(Boolean).join(' · ')}</span>
        {due && <span className={cx('block text-[11px] font-semibold', t.overdue ? 'text-red-700' : 'text-amber-700')}>{due}</span>}
      </span>
    </li>
  )
}
