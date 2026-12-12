import { useEffect, useState } from 'react'
import { AlertTriangle, X } from 'lucide-react'

const EVENT = 'm4t-look-warning'

/** Called by the request helpers when the API sends X-Look-Warning (over a "warn only" look-to-book limit). */
export function reportLookWarning(res: Response) {
  const w = res.headers.get('X-Look-Warning')
  if (w) window.dispatchEvent(new CustomEvent(EVENT, { detail: decodeURIComponent(w) }))
}

/** Amber banner shown while searching is over the look-to-book limit (warning only). */
export function LookWarningBanner() {
  const [text, setText] = useState<string | null>(null)
  useEffect(() => {
    const on = (e: Event) => setText((e as CustomEvent<string>).detail)
    window.addEventListener(EVENT, on)
    return () => window.removeEventListener(EVENT, on)
  }, [])
  if (!text) return null
  return (
    <div role="status" className="mb-4 flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-4 py-2 text-sm text-amber-900">
      <AlertTriangle className="mt-0.5 size-4 shrink-0" />
      <span className="flex-1">{text}</span>
      <button type="button" onClick={() => setText(null)} aria-label="Dismiss" className="opacity-60 hover:opacity-100"><X className="size-4" /></button>
    </div>
  )
}
