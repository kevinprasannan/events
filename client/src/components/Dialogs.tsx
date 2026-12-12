import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { AlertTriangle, CheckCircle2, Info, KeyRound, X, XCircle } from 'lucide-react'
import { Button, cx } from './ui'

/**
 * Modern pop-ups and action notices (owner, 24 Nov 2026: "set password like thing showing javascript popup, need a modern one ... every
 * action some notification and alerts"): `confirmBox` / `promptBox` / `alertBox` replace the browser's confirm / prompt / alert with an
 * in-app dialog (same answers: true / false, the text or null), and `toast` shows a short notice; every saving API call shows one
 * (lib/api.ts). <DialogHost /> is mounted once in main.tsx.
 */

// ---------------- Dialogs ----------------
type Kind = 'confirm' | 'prompt' | 'alert'
interface PromptOptions { title?: string; placeholder?: string; defaultValue?: string; type?: 'text' | 'password' | 'number'; required?: boolean; minLength?: number; multiline?: boolean; okLabel?: string; hint?: string }
interface ConfirmOptions { title?: string; okLabel?: string; cancelLabel?: string; danger?: boolean }
interface Req { id: number; kind: Kind; message: string; opts: PromptOptions & ConfirmOptions; resolve: (v: unknown) => void }

let queue: Req[] = []
let nextId = 1
const subs = new Set<() => void>()
const emit = () => subs.forEach((f) => f())
const open = <T,>(kind: Kind, message: string, opts: PromptOptions & ConfirmOptions = {}) =>
  new Promise<T>((resolve) => { queue = [...queue, { id: nextId++, kind, message, opts, resolve: resolve as (v: unknown) => void }]; emit() })

/** "Are you sure?" → true / false. A message that sounds destructive (delete, remove, cancel, block…) gets a red button. */
export const confirmBox = (message: string, opts: ConfirmOptions = {}) => open<boolean>('confirm', message, opts)
/** Asks for a text → the text, or null when cancelled (like the browser's prompt). */
export const promptBox = (message: string, defaultOrOpts?: string | PromptOptions) =>
  open<string | null>('prompt', message, typeof defaultOrOpts === 'string' ? { defaultValue: defaultOrOpts } : defaultOrOpts ?? {})
/** A message with OK. */
export const alertBox = (message: string, opts: { title?: string } = {}) => open<void>('alert', message, opts)

const DANGER = /\b(delete|remove|revoke|cancel|block|suspend|reject|throw away|discard|turn off|clear)\b/i

export function DialogHost() {
  const list = useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f) } }, () => queue)
  const cur = list[0]
  const [value, setValue] = useState('')
  const input = useRef<HTMLInputElement & HTMLTextAreaElement>(null)
  useEffect(() => {
    if (!cur) return
    setValue(cur.opts.defaultValue ?? '')
    const t = setTimeout(() => (cur.kind === 'prompt' ? input.current?.focus() : document.querySelector<HTMLButtonElement>('[data-dialog-ok]')?.focus()), 30)
    return () => clearTimeout(t)
  }, [cur])
  if (!cur) return null
  const close = (v: unknown) => { queue = queue.slice(1); emit(); cur.resolve(v) }
  const cancel = () => close(cur.kind === 'confirm' ? false : cur.kind === 'prompt' ? null : undefined)
  const tooShort = cur.kind === 'prompt' && ((cur.opts.required && !value.trim()) || (cur.opts.minLength != null && value.length < cur.opts.minLength))
  const ok = () => { if (tooShort) return; close(cur.kind === 'confirm' ? true : cur.kind === 'prompt' ? value : undefined) }
  const danger = cur.kind === 'confirm' && (cur.opts.danger ?? DANGER.test(cur.message))
  const password = cur.kind === 'prompt' && (cur.opts.type === 'password' || /\bpassword\b/i.test(cur.message))
  const Icon = cur.kind === 'alert' ? Info : password ? KeyRound : danger ? AlertTriangle : cur.kind === 'prompt' ? Info : CheckCircle2
  const title = cur.opts.title ?? (cur.kind === 'alert' ? 'Please note' : password ? 'Set a password' : cur.kind === 'prompt' ? 'Please tell us' : danger ? 'Are you sure?' : 'Please confirm')
  return (
    <div className="fixed inset-0 z-[100] flex items-end justify-center bg-black/40 p-4 backdrop-blur-[2px] sm:items-center" role="dialog" aria-modal="true" aria-label={title} data-dialog={cur.kind}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); cancel() } }}
      onMouseDown={(e) => { if (e.target === e.currentTarget) cancel() }}>
      <form className="m4t-pop w-full max-w-md rounded-2xl border border-line-soft bg-white p-5 shadow-panel" onSubmit={(e) => { e.preventDefault(); ok() }}>
        <div className="flex items-start gap-3">
          <span className={cx('flex size-10 shrink-0 items-center justify-center rounded-full', danger ? 'bg-red-50 text-red-600' : 'bg-brand-light text-brand')}><Icon className="size-5" /></span>
          <div className="min-w-0 flex-1">
            <h2 className="text-base font-bold">{title}</h2>
            <p className="mt-1 text-sm whitespace-pre-line text-muted">{cur.message}</p>
          </div>
          <button type="button" onClick={cancel} className="-mt-1 -mr-1 rounded-lg p-1.5 text-muted hover:bg-paper" aria-label="Close"><X className="size-4" /></button>
        </div>
        {cur.kind === 'prompt' && (
          <div className="mt-4">
            {cur.opts.multiline
              ? <textarea ref={input} className="input min-h-24" value={value} placeholder={cur.opts.placeholder} onChange={(e) => setValue(e.target.value)} data-dialog-input />
              : <input ref={input} className="input" type={password ? 'password' : cur.opts.type ?? 'text'} value={value} placeholder={cur.opts.placeholder} autoComplete={password ? 'new-password' : 'off'} onChange={(e) => setValue(e.target.value)} data-dialog-input />}
            {(cur.opts.hint || cur.opts.minLength) && <p className={cx('mt-1 text-xs', tooShort && value ? 'text-red-700' : 'text-muted')}>{cur.opts.hint ?? `At least ${cur.opts.minLength} characters.`}</p>}
          </div>
        )}
        <div className="mt-5 flex justify-end gap-2">
          {cur.kind !== 'alert' && <Button type="button" variant="ghost" onClick={cancel}>{cur.opts.cancelLabel ?? 'Cancel'}</Button>}
          <Button type="submit" variant={danger ? 'danger' : 'primary'} disabled={tooShort} data-dialog-ok>{cur.opts.okLabel ?? (cur.kind === 'alert' ? 'OK' : cur.kind === 'prompt' ? 'Continue' : danger ? 'Yes, go ahead' : 'Confirm')}</Button>
        </div>
      </form>
    </div>
  )
}

// ---------------- Toasts ----------------
export type ToastTone = 'success' | 'error' | 'info'
interface Toast { id: number; tone: ToastTone; text: string }
let toasts: Toast[] = []
const tsubs = new Set<() => void>()
const temit = () => tsubs.forEach((f) => f())

/** A short notice at the corner (success / error / info), gone after a few seconds; the same text twice in a row is shown once. */
export function toast(text: string, tone: ToastTone = 'success') {
  if (!text) return
  if (toasts.some((t) => t.text === text && t.tone === tone)) return
  const id = nextId++
  toasts = [...toasts.slice(-2), { id, tone, text }]
  temit()
  setTimeout(() => { toasts = toasts.filter((t) => t.id !== id); temit() }, tone === 'error' ? 6000 : 3500)
}
export const toastError = (text: string) => toast(text, 'error')

export function ToastHost() {
  const list = useSyncExternalStore((f) => { tsubs.add(f); return () => { tsubs.delete(f) } }, () => toasts)
  return (
    <div className="pointer-events-none fixed right-4 bottom-20 z-[110] flex w-[min(92vw,380px)] flex-col gap-2 sm:bottom-6" role="status" aria-live="polite" data-toasts>
      {list.map((t) => {
        const Icon = t.tone === 'success' ? CheckCircle2 : t.tone === 'error' ? XCircle : Info
        return (
          <div key={t.id} data-toast={t.tone} className={cx('m4t-pop pointer-events-auto flex items-start gap-2.5 rounded-xl border bg-white px-4 py-3 text-sm shadow-float',
            t.tone === 'success' ? 'border-emerald-200' : t.tone === 'error' ? 'border-red-200' : 'border-line')}>
            <Icon className={cx('mt-0.5 size-4 shrink-0', t.tone === 'success' ? 'text-emerald-600' : t.tone === 'error' ? 'text-red-600' : 'text-brand')} />
            <span className="min-w-0 flex-1">{t.text}</span>
            <button type="button" className="-mr-1 rounded p-0.5 text-muted hover:text-ink" aria-label="Close" onClick={() => { toasts = toasts.filter((x) => x.id !== t.id); temit() }}><X className="size-3.5" /></button>
          </div>
        )
      })}
    </div>
  )
}
