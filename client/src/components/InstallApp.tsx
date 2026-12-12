import { useEffect, useState, useSyncExternalStore } from 'react'
import { Download, Share, SquarePlus, X } from 'lucide-react'
import { Button, Modal } from './ui'
import { brandName } from '../lib/brand'

/**
 * Marketplace4Travel itself as an installable app (phone home screen / desktop): the manifest, iPhone icon, theme colour and the
 * service worker (online first, simple offline page), plus the install prompt. Agency websites have their own app (SiteApp.tsx).
 */
interface InstallEvent extends Event { prompt: () => Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> }

// Chrome / Edge / Samsung fire this once, early: keep it for whichever screen offers the button.
let deferred: InstallEvent | null = null
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferred = e as InstallEvent; emit() })
  window.addEventListener('appinstalled', () => { deferred = null; emit() })
}

function setHead(selector: string, make: () => HTMLElement, attrs: Record<string, string>) {
  let el = document.head.querySelector(selector) as HTMLElement | null
  if (!el) { el = make(); document.head.appendChild(el) }
  Object.entries(attrs).forEach(([k, v]) => el!.setAttribute(k, v))
  return el
}

/** Marks the page as the Marketplace4Travel app (public site and the agent / admin portal only, never agency websites). */
export function useMainApp() {
  useEffect(() => {
    const manifest = setHead('link[rel="manifest"]', () => document.createElement('link'), { rel: 'manifest', href: '/manifest.webmanifest' })
    setHead('meta[name="theme-color"]', () => document.createElement('meta'), { name: 'theme-color', content: '#124e78' })
    setHead('link[rel="apple-touch-icon"]', () => document.createElement('link'), { rel: 'apple-touch-icon', href: '/apple-touch-icon.png' })
    setHead('meta[name="apple-mobile-web-app-title"]', () => document.createElement('meta'), { name: 'apple-mobile-web-app-title', content: `${brandName()} Travel` })
    setHead('meta[name="apple-mobile-web-app-capable"]', () => document.createElement('meta'), { name: 'apple-mobile-web-app-capable', content: 'yes' })
    setHead('meta[name="mobile-web-app-capable"]', () => document.createElement('meta'), { name: 'mobile-web-app-capable', content: 'yes' })
    if ('serviceWorker' in navigator && location.protocol !== 'file:') void navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => undefined)
    // Kept when moving between the public site and the portal (removing and adding it again made Chrome lose the install offer); an agency
    // website puts its own manifest in its place, or removes it when its app is switched off (SiteApp).
    void manifest
  }, [])
}

export function useInstall() {
  const prompt = useSyncExternalStore((cb) => { listeners.add(cb); return () => listeners.delete(cb) }, () => deferred, () => null)
  const standalone = typeof window !== 'undefined' && (window.matchMedia?.('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true)
  const ios = typeof navigator !== 'undefined' && (/iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1))
  const install = async () => {
    if (!deferred) return false
    const d = deferred
    await d.prompt()
    const r = await d.userChoice
    deferred = null; emit()
    return r.outcome === 'accepted'
  }
  return { canPrompt: !!prompt, ios, standalone, available: !standalone && (!!prompt || ios), install }
}

const HIDE_KEY = 'm4t.app.hide.main'
const hiddenNow = () => { try { return Number(localStorage.getItem(HIDE_KEY) ?? 0) > Date.now() } catch { return false } }

/** iPhone / iPad: Safari has no install button, so show the two taps. */
export function IosSteps({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Modal open={open} onClose={onClose} title="Install the app on iPhone" size="sm">
      <ol className="space-y-3 text-sm">
        <li className="flex items-start gap-3"><span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-brand text-xs font-bold text-white">1</span><span>Tap <Share className="mx-0.5 inline size-4 text-brand" /> <b>Share</b> at the bottom of Safari.</span></li>
        <li className="flex items-start gap-3"><span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-brand text-xs font-bold text-white">2</span><span>Choose <SquarePlus className="mx-0.5 inline size-4 text-brand" /> <b>Add to Home Screen</b>, then <b>Add</b>.</span></li>
      </ol>
      <p className="mt-4 text-xs text-muted">The {brandName()} icon appears on your home screen and opens full screen, like any app.</p>
      <div className="mt-4 flex justify-end"><Button onClick={onClose}>Got it</Button></div>
    </Modal>
  )
}

/** A slim "Get the app" bar for phones (hidden once installed, or for 30 days after "Not now"). */
export function InstallBar({ className = '' }: { className?: string }) {
  const app = useInstall()
  const [hidden, setHidden] = useState(hiddenNow)
  const [steps, setSteps] = useState(false)
  if (!app.available || hidden) return null
  const hide = () => { setHidden(true); try { localStorage.setItem(HIDE_KEY, String(Date.now() + 30 * 86400_000)) } catch { /* private window */ } }
  return (
    // Slim one-line bar (27 Nov 2026, design review: the 3-line card pushed the page down on phones).
    <div data-install-bar className={`flex min-h-12 items-center gap-2 rounded-xl border border-brand/20 bg-white py-0.5 pr-0.5 pl-2 shadow-sm lg:hidden ${className}`}>
      <img src="/icon-192.png" alt="" className="size-7 shrink-0 rounded-lg" />
      <p className="min-w-0 flex-1 truncate text-sm font-semibold" title="Search, book and answer requests from your home screen.">Get the {brandName()} app</p>
      <Button size="sm" variant="accent" onClick={async () => { if (app.canPrompt) { if (await app.install()) hide() } else setSteps(true) }}><Download className="size-4" /> Install</Button>
      <button type="button" className="grid size-11 shrink-0 place-items-center rounded-lg text-muted hover:text-ink" onClick={hide} aria-label="Not now"><X className="size-4" /></button>
      <IosSteps open={steps} onClose={() => setSteps(false)} />
    </div>
  )
}

/** "Install the app" entry for menus (desktop Chrome / Edge too). */
export function InstallMenuButton({ className = '' }: { className?: string }) {
  const app = useInstall()
  const [steps, setSteps] = useState(false)
  if (!app.available) return null
  return (
    <>
      <button type="button" className={className} onClick={() => { if (app.canPrompt) void app.install(); else setSteps(true) }}>
        <Download className="size-4" /> Install the app
      </button>
      <IosSteps open={steps} onClose={() => setSteps(false)} />
    </>
  )
}
