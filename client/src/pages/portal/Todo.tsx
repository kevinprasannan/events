import { useMemo, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  AlertTriangle, ArrowRight, BadgeCheck, CalendarClock, Car, CheckCircle2, Circle, ClipboardList, Crown, FileCheck2, Globe, Handshake, HandCoins, Headphones, KanbanSquare,
  Megaphone, MessageSquareWarning, Pencil, PlaneTakeoff, Plus, Receipt, RefreshCw, Scale, Search, Stamp, Star, Ticket, Timer, Trash2, Undo2, UserPlus, Wallet, XCircle, type LucideIcon,
} from 'lucide-react'
import { useAuth } from '../../auth/AuthContext'
import { api } from '../../lib/api'
import { dateTime } from '../../lib/format'
import { fmtZoned, fromZoned, toZoned, todayIn, useWorkZone, workShort, workZone } from '../../lib/zone'
import { Badge, Button, Card, Empty, ErrorNote, Input, Modal, PageHeader, Select, Spinner, Textarea, cx } from '../../components/ui'
import { confirmBox } from '../../components/Dialogs'
import { brandName } from '../../lib/brand'

export interface TodoItem {
  key: string; kind: string; side: string; action: string; title: string; detail?: string | null; reference?: string | null
  counterparty?: string | null; dueAt?: string | null; overdue: boolean; urgent: boolean; createdAt: string; link: string
}
export interface TodoTask {
  id: number; title: string; notes?: string | null; dueAt?: string | null; priority: number; assignedTo?: string | null; reference?: string | null
  done: boolean; doneAt?: string | null; overdue: boolean; createdAt: string
  /** Admin tasks: who does it (userId / doneBy) and who gave it (givenBy); mine = the viewer does it. */
  userId?: number | null; doneBy?: string | null; givenBy?: string | null; mine?: boolean
}
export interface TodoPerson { id: number; name: string; role: string }

/** Sections: agencies sell / buy / account; the admin team works in support / finance / platform. */
export const sidesFor = (admin: boolean) => (admin ? ['Support', 'Finance', 'Platform'] : ['Selling', 'Buying', 'Account'])

/** "Given to Priya" / "From Anil" on admin tasks. */
export const taskWho = (t: TodoTask) => (t.doneBy && !t.mine ? `Given to ${t.doneBy}` : t.givenBy && t.mine ? `From ${t.givenBy}` : null)
export interface TodoCount { total: number; overdue: number; auto: number; tasks: number }
export interface TodoList { items: TodoItem[]; tasks: TodoTask[]; count: TodoCount }


export const KIND_ICON: Record<string, LucideIcon> = {
  'Booking request': ClipboardList, 'Ticket to issue': Ticket, 'Cancellation request': XCircle, 'Handshake request': Handshake,
  'Payment to confirm': BadgeCheck, 'Payment overdue': HandCoins, 'Payment due': HandCoins, 'Counter offer': RefreshCw, 'Booking change': CalendarClock,
  'Visa documents': FileCheck2, 'Visa application': Stamp, 'Visa: information requested': Stamp, 'Transfer request': Car, 'Transfer prices': Car,
  'Rate your suppliers': Star, 'CRM follow-up': KanbanSquare, 'Website enquiry': KanbanSquare, Complaint: MessageSquareWarning,
  'Platform-fee bill': Receipt, 'Plan renewal': Crown,
  // Admin team
  'Request past the SLA': Timer, 'Ticket delayed': Timer, 'Visa overdue': Stamp, 'Airline fare request': PlaneTakeoff, 'Support ticket': Headphones,
  'New agency': UserPlus, 'Ticket resale dispute': Scale, 'Manual payment disputed': Scale, 'Plan request': Crown, 'Resale payout': Wallet,
  'Refund dispute': Scale, 'Platform-fee bills': Receipt, 'Ad to approve': Megaphone, 'Own domain': Globe,
}

export const utc = (v: string) => new Date(/[zZ]|[+-]\d\d:\d\d$/.test(v) ? v : v + 'Z')

/** "3 h late", "due in 40 min", "due today 18:30", "due 24 Nov". */
export function dueText(v?: string | null) {
  if (!v) return null
  const d = utc(v), now = new Date(), ms = d.getTime() - now.getTime(), mins = Math.round(Math.abs(ms) / 60000)
  const span = mins < 60 ? `${mins} min` : mins < 48 * 60 ? `${Math.round(mins / 60)} h` : `${Math.round(mins / 1440)} days`
  if (ms < 0) return `${span} late`
  if (mins < 120) return `due in ${span}`
  // Today / tomorrow and the time on the work clock (staff zone or agency zone), not the device's (23 Nov 2026).
  const z = workZone(), day = toZoned(v, z).slice(0, 10), time = fmtZoned(v, z, false)
  if (day === todayIn(z)) return `due today ${time}`
  if (day === todayIn(z, 1)) return `due tomorrow ${time}`
  return `due ${d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: z })}`
}

type Filter = string // 'all' | 'tasks' | a side

export default function Todo() {
  useWorkZone()
  const qc = useQueryClient()
  const { user } = useAuth()
  const admin = user?.role === 'Admin'
  const { data, isLoading, error } = useQuery({ queryKey: ['todo'], queryFn: () => api.get<TodoList>('/todo'), refetchInterval: 60_000 })
  const [filter, setFilter] = useState<Filter>('all')
  const [q, setQ] = useState('')
  const [editing, setEditing] = useState<Partial<TodoTask> | null>(null)
  const [showDone, setShowDone] = useState(false)
  const refresh = () => { qc.invalidateQueries({ queryKey: ['todo'] }) }

  const done = useMutation({
    mutationFn: ({ id, value }: { id: number; value: boolean }) => api.post(`/todo/tasks/${id}/done?done=${value}`),
    onSuccess: refresh,
  })
  const remove = useMutation({ mutationFn: (id: number) => api.del(`/todo/tasks/${id}`), onSuccess: refresh })

  const match = (...s: (string | null | undefined)[]) => !q.trim() || s.some((x) => x?.toLowerCase().includes(q.trim().toLowerCase()))
  const items = useMemo(() => (data?.items ?? []).filter((i) => (filter === 'all' || filter === i.side) && match(i.title, i.action, i.kind, i.reference, i.counterparty, i.detail)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data, filter, q])
  const open = (data?.tasks ?? []).filter((t) => !t.done && (filter === 'all' || filter === 'tasks') && match(t.title, t.notes, t.reference, t.assignedTo))
  const closed = (data?.tasks ?? []).filter((t) => t.done && (filter === 'all' || filter === 'tasks') && match(t.title, t.notes, t.reference, t.assignedTo))
  const side = (s: string) => data?.items.filter((i) => i.side === s).length ?? 0
  const openTasks = data?.tasks.filter((t) => !t.done).length ?? 0

  // One list: overdue first (work and own tasks together), then the rest by due date.
  type Row = { at: number; overdue: boolean; el: React.ReactNode }
  const rows: Row[] = [
    ...items.map((i) => ({ at: i.dueAt ? utc(i.dueAt).getTime() : Infinity, overdue: i.overdue, el: <ItemRow key={i.key} i={i} /> })),
    ...open.map((t) => ({ at: t.dueAt ? utc(t.dueAt).getTime() : Infinity, overdue: t.overdue,
      el: <TaskRow key={`t${t.id}`} t={t} onDone={(v) => done.mutate({ id: t.id, value: v })} onEdit={() => setEditing(t)} onDelete={() => remove.mutate(t.id)} /> })),
  ]
  const overdueRows = rows.filter((r) => r.overdue).sort((a, b) => a.at - b.at)
  const restRows = filter === 'tasks' ? rows.filter((r) => !r.overdue).sort((a, b) => a.at - b.at) : rows.filter((r) => !r.overdue) // auto items keep the server order

  // Agencies always see their three sections; admins only the sections their role has work in.
  const chips: { value: Filter; label: string; n: number }[] = [
    { value: 'all', label: 'All', n: (data?.items.length ?? 0) + openTasks },
    ...sidesFor(admin).map((s) => ({ value: s, label: ({ Selling: 'Sales', Buying: 'Purchases' } as Record<string, string>)[s] ?? s, n: side(s) })).filter((c) => !admin || c.n > 0),
    { value: 'tasks', label: admin ? 'Tasks' : 'My tasks', n: openTasks },
  ]

  return (
    <>
      <PageHeader title="To-do" subtitle={admin
        ? `Everything waiting on the ${brandName()} team for your role, and tasks for you or that you gave. Items clear themselves once handled on their own screen.`
        : 'Everything waiting on your agency, and your own tasks. Items from bookings, payments, visas and the CRM clear themselves once done.'}
        action={<Button variant="accent" onClick={() => setEditing({ priority: 2 })}><Plus className="size-4" /> Add a task</Button>} />
      <ErrorNote error={error} />
      {isLoading || !data ? <Spinner /> : (
        <div className="space-y-4">
          {data.count.overdue > 0 && (
            <div className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-800">
              <AlertTriangle className="size-4 shrink-0" /> <span><b>{data.count.overdue}</b> overdue: {admin ? 'agencies are waiting on these.' : 'these affect your SLA score and the other agency is waiting.'}</span>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2">
            {chips.map((c) => (
              <button key={c.value} type="button" onClick={() => setFilter(c.value)}
                className={cx('rounded-full border px-3 py-1 text-sm font-semibold', filter === c.value ? 'border-brand bg-brand text-white' : 'border-line bg-white text-ink hover:border-brand')}>
                {c.label} <span className={cx('ml-1 text-xs', filter === c.value ? 'text-white/80' : 'text-muted')}>{c.n}</span>
              </button>
            ))}
            <div className="relative ml-auto w-full sm:w-64">
              <Search className="absolute top-2.5 left-3 size-4 text-muted" />
              <input type="search" enterKeyHint="search" className="input pl-9" placeholder="Search reference, agency, task" value={q} onChange={(e) => setQ(e.target.value)} />
            </div>
          </div>

          {rows.length === 0 ? (
            <Empty title={q ? 'Nothing matches.' : 'All clear.'}>
              {q ? 'Try another word.' : 'Nothing is waiting on you right now. New requests, payments and follow-ups will show up here.'}
            </Empty>
          ) : (
            <>
              {overdueRows.length > 0 && <Section title="Overdue" tone="red" n={overdueRows.length}>{overdueRows.map((r) => r.el)}</Section>}
              {restRows.length > 0 && <Section title="To do" n={restRows.length}>{restRows.map((r) => r.el)}</Section>}
            </>
          )}

          {closed.length > 0 && (
            <div>
              <button type="button" onClick={() => setShowDone((s) => !s)} className="text-sm font-semibold text-muted hover:text-ink">
                {showDone ? 'Hide' : 'Show'} done tasks ({closed.length}, last 30 days)
              </button>
              {showDone && (
                <ul className="mt-2 divide-y divide-line rounded-xl border border-line bg-white">
                  {closed.map((t) => <TaskRow key={t.id} t={t} onDone={(v) => done.mutate({ id: t.id, value: v })} onEdit={() => setEditing(t)} onDelete={() => remove.mutate(t.id)} />)}
                </ul>
              )}
            </div>
          )}
        </div>
      )}
      {editing && <TaskForm task={editing} admin={admin} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); refresh() }} />}
    </>
  )
}

function Section({ title, n, tone, children }: { title: string; n: number; tone?: 'red'; children: React.ReactNode }) {
  return (
    <div>
      <h2 className={cx('mb-2 text-sm font-semibold tracking-wide uppercase', tone === 'red' ? 'text-red-700' : 'text-muted')}>{title} <span className="font-normal">({n})</span></h2>
      <ul className={cx('divide-y divide-line rounded-xl border bg-white', tone === 'red' ? 'border-red-200' : 'border-line')}>{children}</ul>
    </div>
  )
}

const SIDE_TONE: Record<string, 'brand' | 'blue' | 'gray' | 'amber'> = { Selling: 'brand', Buying: 'blue', Account: 'gray', Support: 'brand', Finance: 'amber', Platform: 'gray' }

function ItemRow({ i }: { i: TodoItem }) {
  const Icon = KIND_ICON[i.kind] ?? ClipboardList
  const due = dueText(i.dueAt)
  return (
    <li className="flex items-start gap-3 p-3 sm:p-4">
      <Icon className={cx('mt-0.5 size-9 shrink-0 rounded-lg p-2', i.overdue ? 'bg-red-50 text-red-600' : 'bg-brand-light text-brand')} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-semibold">{i.action}</span>
          <Badge tone={SIDE_TONE[i.side] ?? 'gray'}>{i.side}</Badge>
          {i.urgent && !i.overdue && <Badge tone="amber">Urgent</Badge>}
        </div>
        <p className="truncate text-sm">{i.kind} · {i.title}</p>
        <p className="text-xs break-words text-muted">
          {[i.reference, i.counterparty, i.detail].filter(Boolean).join(' · ')}
        </p>
        {due && <p className={cx('mt-0.5 text-xs font-semibold', i.overdue ? 'text-red-700' : 'text-amber-700')} title={dateTime(i.dueAt)}>{due}</p>}
      </div>
      <Link to={i.link} className="inline-flex shrink-0 items-center gap-1 self-center rounded-lg border border-line px-2.5 py-1.5 text-sm font-semibold text-brand hover:border-brand">
        Open <ArrowRight className="size-3.5" />
      </Link>
    </li>
  )
}

const PRIORITY = { 1: { label: 'Low', tone: 'gray' }, 2: { label: 'Normal', tone: 'blue' }, 3: { label: 'High', tone: 'red' } } as const

function TaskRow({ t, onDone, onEdit, onDelete }: { t: TodoTask; onDone: (v: boolean) => void; onEdit: () => void; onDelete: () => void }) {
  const due = t.done ? null : dueText(t.dueAt)
  const p = PRIORITY[t.priority as 1 | 2 | 3] ?? PRIORITY[2]
  return (
    <li className="flex items-start gap-3 p-3 sm:p-4">
      <button type="button" onClick={() => onDone(!t.done)} aria-label={t.done ? 'Mark as not done' : 'Mark as done'} className="mt-0.5 shrink-0 text-brand hover:text-brand-dark">
        {t.done ? <CheckCircle2 className="size-7 text-green-600" /> : <Circle className="size-7" />}
      </button>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className={cx('font-semibold break-words', t.done && 'text-muted line-through')}>{t.title}</span>
          <Badge tone="accent">{taskWho(t) ?? 'My task'}</Badge>
          {t.priority !== 2 && !t.done && <Badge tone={p.tone}>{p.label}</Badge>}
        </div>
        {t.notes && <p className="text-sm break-words whitespace-pre-line text-muted">{t.notes}</p>}
        <p className="text-xs text-muted">{[t.reference, t.assignedTo && `for ${t.assignedTo}`, t.done && t.doneAt && `done ${dateTime(t.doneAt)}`].filter(Boolean).join(' · ')}</p>
        {due && <p className={cx('mt-0.5 text-xs font-semibold', t.overdue ? 'text-red-700' : 'text-amber-700')} title={dateTime(t.dueAt)}>{due}</p>}
      </div>
      <div className="flex shrink-0 gap-1 self-center">
        {t.done ? (
          <button type="button" onClick={() => onDone(false)} className="rounded-lg p-2 text-muted hover:bg-paper hover:text-ink" aria-label="Undo"><Undo2 className="size-4" /></button>
        ) : (
          <button type="button" onClick={onEdit} className="rounded-lg p-2 text-muted hover:bg-paper hover:text-ink" aria-label="Edit task"><Pencil className="size-4" /></button>
        )}
        <button type="button" onClick={async () => { if (await confirmBox('Delete this task?')) onDelete() }} className="rounded-lg p-2 text-muted hover:bg-red-50 hover:text-red-600" aria-label="Delete task">
          <Trash2 className="size-4" />
        </button>
      </div>
    </li>
  )
}


function TaskForm({ task, admin, onClose, onSaved }: { task: Partial<TodoTask>; admin: boolean; onClose: () => void; onSaved: () => void }) {
  const people = useQuery({ queryKey: ['todo', 'people'], queryFn: () => api.get<TodoPerson[]>('/todo/people'), enabled: admin })
  const [assign, setAssign] = useState(task.userId ? String(task.userId) : '')
  const atZ = task.dueAt ? toZoned(task.dueAt) : '' // "YYYY-MM-DDTHH:mm" on the work clock
  const [title, setTitle] = useState(task.title ?? '')
  const [notes, setNotes] = useState(task.notes ?? '')
  const [day, setDay] = useState(atZ.slice(0, 10))
  const [time, setTime] = useState(atZ && atZ.slice(11) !== '23:59' ? atZ.slice(11) : '')
  const [priority, setPriority] = useState(String(task.priority ?? 2))
  const [assignedTo, setAssignedTo] = useState(task.assignedTo ?? '')
  const [reference, setReference] = useState(task.reference ?? '')
  const save = useMutation({
    mutationFn: () => {
      // A date without a time is due at the end of that day, on the work clock (staff zone or agency zone).
      const dueAt = day ? fromZoned(`${day}T${time || '23:59'}`) : null
      const body = { title, notes, dueAt, priority: Number(priority), assignedTo, reference, assignToUserId: assign ? Number(assign) : null }
      return task.id ? api.put(`/todo/tasks/${task.id}`, body) : api.post('/todo/tasks', body)
    },
    onSuccess: onSaved,
  })
  const submit = (e: FormEvent) => { e.preventDefault(); save.mutate() }
  const quick = (days: number) => setDay(todayIn(workZone(), days))
  return (
    <Modal open onClose={onClose} title={task.id ? 'Edit task' : 'Add a task'}>
      <form onSubmit={submit} className="space-y-3">
        <Input label="What needs doing" required autoFocus maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Call Sharma family about the Kerala quote" />
        <Textarea label="Notes" rows={3} maxLength={2000} value={notes} onChange={(e) => setNotes(e.target.value)} />
        <div>
          <div className="grid grid-cols-2 gap-3">
            <Input label="Due date" type="date" value={day} onChange={(e) => setDay(e.target.value)} />
            <Input label={`Time (optional, ${workShort()})`} type="time" value={time} onChange={(e) => setTime(e.target.value)} disabled={!day} />
          </div>
          <div className="mt-1.5 flex flex-wrap gap-1.5 text-xs">
            {[['Today', 0], ['Tomorrow', 1], ['In 3 days', 3], ['Next week', 7]].map(([l, n]) => (
              <button key={l} type="button" onClick={() => quick(n as number)} className="rounded-full border border-line px-2 py-0.5 font-semibold hover:border-brand">{l}</button>
            ))}
            {day && <button type="button" onClick={() => { setDay(''); setTime('') }} className="rounded-full px-2 py-0.5 font-semibold text-muted hover:text-ink">No date</button>}
          </div>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Select label="Priority" value={priority} onChange={(e) => setPriority(e.target.value)}>
            <option value="3">High</option><option value="2">Normal</option><option value="1">Low</option>
          </Select>
          {admin ? (
            <Select label="Assign to" value={assign} onChange={(e) => setAssign(e.target.value)}>
              <option value="">Me</option>
              {(people.data ?? []).filter((p) => !p.name.endsWith('(me)')).map((p) => <option key={p.id} value={p.id}>{p.name} · {p.role}</option>)}
            </Select>
          ) : <Input label="For (staff)" maxLength={80} value={assignedTo} onChange={(e) => setAssignedTo(e.target.value)} placeholder="optional" />}
          <Input label="Reference" maxLength={60} value={reference} onChange={(e) => setReference(e.target.value)} placeholder="booking / lead" />
        </div>
        <ErrorNote error={save.error} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={save.isPending}>{task.id ? 'Save' : 'Add task'}</Button>
        </div>
      </form>
    </Modal>
  )
}

/** Dashboard card: the first few to-dos and a link to the page. */
export function TodoCard() {
  const { data } = useQuery({ queryKey: ['todo'], queryFn: () => api.get<TodoList>('/todo'), refetchInterval: 60_000 })
  if (!data) return null
  const tasks = data.tasks.filter((t) => !t.done && (t.overdue || (t.dueAt && utc(t.dueAt).getTime() < Date.now() + 86400000)))
  const total = data.items.length + tasks.length
  const first = [...data.items.slice(0, 5)]
  return (
    <Card title={<span className="flex items-center gap-2"><ClipboardList className="size-4" /> Your to-do {total > 0 && <Badge tone={data.count.overdue ? 'red' : 'accent'}>{total}</Badge>}</span>}
      action={<Link to="/app/todo" className="text-sm font-semibold text-brand hover:underline">See all</Link>}>
      {total === 0 ? <p className="text-sm text-muted">All clear: nothing is waiting on you.</p> : (
        <ul className="-my-2 divide-y divide-line">
          {first.map((i) => (
            <li key={i.key} className="flex items-center justify-between gap-3 py-2">
              <Link to={i.link} className="min-w-0 hover:text-brand">
                <p className="truncate text-sm font-semibold">{i.action}</p>
                <p className="truncate text-xs text-muted">{[i.reference, i.counterparty, i.title].filter(Boolean).join(' · ')}</p>
              </Link>
              {i.dueAt && <span className={cx('shrink-0 text-xs font-semibold', i.overdue ? 'text-red-700' : 'text-amber-700')}>{dueText(i.dueAt)}</span>}
            </li>
          ))}
          {first.length < 5 && tasks.slice(0, 5 - first.length).map((t) => (
            <li key={`t${t.id}`} className="flex items-center justify-between gap-3 py-2">
              <Link to="/app/todo" className="min-w-0 hover:text-brand"><p className="truncate text-sm font-semibold">{t.title}</p><p className="text-xs text-muted">My task</p></Link>
              <span className={cx('shrink-0 text-xs font-semibold', t.overdue ? 'text-red-700' : 'text-amber-700')}>{dueText(t.dueAt)}</span>
            </li>
          ))}
          {total > 5 && <li className="py-2 text-sm"><Link to="/app/todo" className="font-semibold text-brand hover:underline">{total - 5} more…</Link></li>}
        </ul>
      )}
    </Card>
  )
}
