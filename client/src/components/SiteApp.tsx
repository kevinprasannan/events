import { useEffect, useState } from 'react'
import { Download, Share, X } from 'lucide-react'

interface InstallEvent extends Event { prompt: () => Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> }

function setHead(selector: string, make: () => HTMLElement, attrs: Record<string, string>) {
  let el = document.head.querySelector(selector) as HTMLElement | null
  if (!el) { el = make(); document.head.appendChild(el) }
  Object.entries(attrs).forEach(([k, v]) => el!.setAttribute(k, v))
}

/**
 * Makes an agency's website installable as its own app (name, icon, colours): the web app manifest, theme colour, iPhone icon
 * and the service worker; plus an "Install the app" bar (Android / desktop button, iPhone instructions). <paramref name="root"/> = on
 * the agency's own domain or subdomain.
 */
export function SiteApp({ slug, brand, color, icon, root, enabled }: { slug: string; brand: string; color: string; icon?: string | null; root: boolean; enabled: boolean }) {
  const [prompt, setPrompt] = useState<InstallEvent | null>(null)
  const key = `m4t.app.hide.${slug}`
  const [hidden, setHidden] = useState(() => { try { return localStorage.getItem(key) === '1' } catch { return false } })
  const standalone = typeof window !== 'undefined' && (window.matchMedia?.('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true)
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent)

  useEffect(() => {
    // App switched off for this agency: no install at all here (not even MP4's own app, left from the main site).
    if (!enabled) { document.head.querySelector('link[rel="manifest"][href="/manifest.webmanifest"]')?.remove(); return }
    setHead('link[rel="manifest"]', () => document.createElement('link'), { rel: 'manifest', href: `/api/sites/${slug}/manifest.webmanifest${root ? '?root=true' : ''}` })
    setHead('meta[name="theme-color"]', () => document.createElement('meta'), { name: 'theme-color', content: color })
    setHead('link[rel="apple-touch-icon"]', () => document.createElement('link'), { rel: 'apple-touch-icon', href: icon || `/api/sites/${slug}/app-icon.svg` })
    setHead('meta[name="apple-mobile-web-app-title"]', () => document.createElement('meta'), { name: 'apple-mobile-web-app-title', content: brand })
    setHead('meta[name="apple-mobile-web-app-capable"]', () => document.createElement('meta'), { name: 'apple-mobile-web-app-capable', content: 'yes' })
    if ('serviceWorker' in navigator) void navigator.serviceWorker.register('/sw.js', { scope: root ? '/' : `/p/${slug}/` }).catch(() => undefined)
    const onPrompt = (e: Event) => { e.preventDefault(); setPrompt(e as InstallEvent) }
    window.addEventListener('beforeinstallprompt', onPrompt)
    return () => window.removeEventListener('beforeinstallprompt', onPrompt)
  }, [enabled, slug, root, color, icon, brand])

  if (!enabled || standalone || hidden || (!prompt && !ios)) return null
  const hide = () => { setHidden(true); try { localStorage.setItem(key, '1') } catch { /* ignore */ } }
  return (
    <div className="fixed inset-x-3 bottom-3 z-40 mx-auto flex max-w-md items-center gap-3 rounded-2xl border border-line bg-white p-3 shadow-lg">
      <img src={icon || `/api/sites/${slug}/app-icon.svg`} alt="" className="size-11 shrink-0 rounded-xl" />
      <div className="min-w-0 flex-1 text-sm">
        <p className="font-semibold text-ink">Get the {brand} app</p>
        {prompt ? <p className="text-xs text-muted">Book faster from your home screen.</p>
          : <p className="flex flex-wrap items-center gap-1 text-xs text-muted">Tap <Share className="inline size-3.5" /> Share, then "Add to Home Screen".</p>}
      </div>
      {prompt && <button type="button" className="inline-flex items-center gap-1 rounded-lg px-3 py-2 text-sm font-semibold text-white" style={{ background: color }}
        onClick={async () => { await prompt.prompt(); const r = await prompt.userChoice; if (r.outcome === 'accepted') hide(); setPrompt(null) }}><Download className="size-4" /> Install</button>}
      <button type="button" className="text-muted hover:text-ink" onClick={hide} aria-label="Not now"><X className="size-4" /></button>
    </div>
  )
}
