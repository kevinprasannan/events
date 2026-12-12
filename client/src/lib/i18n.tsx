// Multilingual (owner, 29 Nov 2026: "UAE requires Arabic, planning to expand Chinese"; chose public + agency websites first, AI draft + a
// reviewer, sellers' listings AI-translated, Arabic + Chinese (Simplified) + Hindi). English text is the key: t('Search flights') returns the
// translation for the visitor's language, or the English text when there is none yet. Translations come from the server (GET /api/i18n/{lang}),
// written on Admin → Translations. Only inside <I18nScope> (public website, agency websites, traveller pages) does t() translate; elsewhere
// (agent portal, admin) it returns the English text, so a visitor's language choice never half-translates the portal.
// Screen texts are found by client/scripts/i18n-extract.mjs: write t('literal text') (not a variable) so the build can list it.
import { createContext, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { useLocation } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Globe, X } from 'lucide-react'
import { api } from './api'
import { brandName } from './brand'
import { planName } from './format'

export type Lang = 'en' | 'ar' | 'zh' | 'hi'
export const LANGS: { code: Lang; name: string; native: string; rtl: boolean; font?: string }[] = [
  { code: 'en', name: 'English', native: 'English', rtl: false },
  { code: 'ar', name: 'Arabic', native: 'العربية', rtl: true, font: 'Noto Sans Arabic' },
  { code: 'zh', name: 'Chinese', native: '简体中文', rtl: false, font: 'Noto Sans SC' },
  { code: 'hi', name: 'Hindi', native: 'हिन्दी', rtl: false, font: 'Noto Sans Devanagari' },
]
const KEY = 'm4t.lang'

function initial(): Lang {
  try {
    const s = localStorage.getItem(KEY) as Lang | null
    if (s && LANGS.some((l) => l.code === s)) return s
  } catch { /* storage blocked */ }
  return 'en'
}
let current: Lang = typeof window !== 'undefined' ? initial() : 'en'
const subs = new Set<() => void>()
export function setLang(l: Lang) {
  current = l
  try { localStorage.setItem(KEY, l) } catch { /* storage blocked */ }
  subs.forEach((f) => f())
}
export function useLang(): Lang {
  return useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f) } }, () => current, () => 'en')
}

type Dict = Record<string, string>
/** What the server sends: t = translations, a = texts still a machine draft (not reviewed), n = show the "translated automatically" note. */
interface DictAnswer { t: Dict; a: string[]; n: boolean }
const Ctx = createContext<{ on: boolean; dict: Dict; extra: Dict; draft: Set<string>; notice: boolean }>({ on: false, dict: {}, extra: {}, draft: new Set(), notice: false })

// Disclaimer (owner, 29 Nov 2026: "need a disclaimer"): while a page renders, every text shown in English (no translation yet) or as a
// machine draft marks the page "not reviewed"; the note shows until all its texts are reviewed. Reset when the address changes.
let unreviewed = false
const noteSubs = new Set<() => void>()
let notifyQueued = false
function markUnreviewed() {
  if (unreviewed) return
  unreviewed = true
  if (!notifyQueued) { notifyQueued = true; setTimeout(() => { notifyQueued = false; noteSubs.forEach((f) => f()) }, 0) }
}
const useUnreviewed = () => useSyncExternalStore((f) => { noteSubs.add(f); return () => { noteSubs.delete(f) } }, () => unreviewed, () => false)
/** Pages whose English text is the legally binding one. */
const LEGAL = /^\/(terms|privacy|disclaimer|report-ticket)(\/|$)/

function fill(s: string, vars?: Record<string, string | number>) {
  return vars ? s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m)) : s
}

/**
 * Marks a translated area (public website, agency website, traveller pages): loads the language's texts, sets the page language, direction
 * (Arabic = right to left) and font, and puts it all back when the area is left.
 */
export function I18nScope({ children }: { children: ReactNode }) {
  const lang = useLang()
  const q = useQuery({ queryKey: ['i18n', lang], queryFn: () => api.get<DictAnswer>(`/i18n/${lang}`), enabled: lang !== 'en', staleTime: 5 * 60_000 })
  // A new address starts "reviewed" again; the texts it renders mark it (render order: this scope before its children).
  const path = useLocation().pathname
  const last = useRef('')
  if (last.current !== path) { last.current = path; unreviewed = false }
  useEffect(() => {
    const def = LANGS.find((l) => l.code === lang)!
    const html = document.documentElement
    html.lang = lang; html.dir = def.rtl ? 'rtl' : 'ltr'
    html.dataset.lang = lang
    if (def.font && !document.getElementById(`m4t-font-${lang}`)) {
      const link = document.createElement('link')
      link.id = `m4t-font-${lang}`; link.rel = 'stylesheet'
      link.href = `https://fonts.googleapis.com/css2?family=${encodeURIComponent(def.font)}:wght@400;500;600;700&display=swap`
      document.head.appendChild(link)
    }
    return () => { html.lang = 'en'; html.dir = 'ltr'; delete html.dataset.lang }
  }, [lang])
  const value = useMemo(() => ({ on: true, dict: lang === 'en' ? {} : q.data?.t ?? {}, extra: {}, draft: new Set(q.data?.a ?? []), notice: lang !== 'en' && (q.data?.n ?? true) }), [lang, q.data])
  return <Ctx.Provider value={value}><TranslationNote />{children}</Ctx.Provider>
}

/**
 * The disclaimer bar (in the visitor's language): "translated automatically, the English version applies" while any text on the page is a
 * machine draft or still English; on legal pages always "the English version is the legally binding one". Admin turns it off per language
 * (Admin → Translations). Close = hidden for this visit; "Show English" switches the language.
 */
function TranslationNote() {
  const { notice } = useContext(Ctx)
  const lang = useLang()
  const { t } = useT()
  const draft = useUnreviewed()
  const legal = LEGAL.test(useLocation().pathname)
  const [closed, setClosed] = useState(() => { try { return sessionStorage.getItem(`m4t.i18n.note.${lang}`) === '1' } catch { return false } })
  useEffect(() => { try { setClosed(sessionStorage.getItem(`m4t.i18n.note.${lang}`) === '1') } catch { /* storage blocked */ } }, [lang])
  if (lang === 'en' || (!legal && (!notice || !draft || closed))) return null
  return (
    <div role="note" data-translation-note={legal ? 'legal' : 'auto'} className="relative z-40 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 bg-amber-50 px-10 py-1.5 text-center text-xs text-amber-900 print:hidden dark:bg-amber-950 dark:text-amber-100">
      <span>{legal ? t('This page was translated for your convenience. The English version of this page is the legally binding one.') : t('This page was translated automatically. If anything differs, the English version applies.')}</span>
      <button type="button" className="font-semibold underline" onClick={() => setLang('en')} data-translation-english>{t('Show English')}</button>
      {!legal && (
        <button type="button" aria-label={t('Close')} className="absolute end-2 top-1/2 -translate-y-1/2 rounded p-1 hover:bg-amber-100 dark:hover:bg-amber-900"
          onClick={() => { setClosed(true); try { sessionStorage.setItem(`m4t.i18n.note.${lang}`, '1') } catch { /* storage blocked */ } }}><X className="h-3.5 w-3.5" /></button>
      )}
    </div>
  )
}

/** Extra translations for a part of the page (a listing's own texts). */
export function I18nExtra({ dict, children }: { dict?: Dict; children: ReactNode }) {
  const parent = useContext(Ctx)
  const value = useMemo(() => ({ ...parent, extra: { ...parent.extra, ...(dict ?? {}) } }), [parent, dict])
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

/**
 * t('Book now') / t('{n} nights', { n: 3 }): screen text (listed by the build). tc(text): content that isn't in the code (CMS page text,
 * a listing's title): looked up the same way, never listed by the build. Both return the English text when there is no translation.
 */
export function useT() {
  const { on, dict, extra, draft } = useContext(Ctx)
  const lang = useLang()
  return useMemo(() => {
    const look = (s: string) => {
      if (!on || lang === 'en') return s
      // A listing's texts are always machine translations; a screen / page text not reviewed (or not translated yet) too.
      const x = extra[s]
      if (x !== undefined) { markUnreviewed(); return x }
      const d = dict[s]
      if (d === undefined || draft.has(s)) markUnreviewed()
      return d ?? s
    }
    // {brand} in any text = the brand name from the brand setting (Admin → Brand & logo), so website copy follows a rename.
    const t = (s: string, vars?: Record<string, string | number>) => fill(look(s), { brand: brandName(), ...vars })
    const tc = (s?: string | null) => (s ? look(s).replace(/\{brand\}/g, brandName()).replace(/\{plan:(\w+)\}/g, (_m, p: string) => planName(p)) : s ?? '')
    return { t, tc, lang: on ? lang : 'en', rtl: on && LANGS.find((l) => l.code === lang)!.rtl }
  }, [on, dict, extra, draft, lang])
}

/** A listing's own texts in the visitor's language (translated on first view by the server, then kept). */
export function useListingTexts(id?: number | null) {
  const lang = useLang()
  const { on } = useContext(Ctx)
  return useQuery({ queryKey: ['i18n-listing', id, lang], queryFn: () => api.get<Dict>(`/i18n/listing/${id}?lang=${lang}`), enabled: on && lang !== 'en' && !!id, staleTime: 30 * 60_000, retry: false }).data
}

/** Language picker (globe + native names). */
export function LangSwitch({ className = '', onDark }: { className?: string; onDark?: boolean }) {
  const lang = useLang()
  return (
    <label className={`inline-flex items-center gap-1 text-sm ${onDark ? 'text-white' : ''} ${className}`} title="Language">
      <Globe className="h-4 w-4 opacity-70" aria-hidden />
      <select value={lang} onChange={(e) => setLang(e.target.value as Lang)} aria-label="Language" data-lang-switch
        className={`cursor-pointer rounded-md border-0 bg-transparent py-1 pe-1 text-sm font-semibold focus:ring-2 focus:ring-brand/40 ${onDark ? 'text-white [&>option]:text-ink' : ''}`}>
        {LANGS.map((l) => <option key={l.code} value={l.code}>{l.native}</option>)}
      </select>
    </label>
  )
}
