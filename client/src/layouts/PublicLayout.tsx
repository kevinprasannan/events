import { Suspense, useEffect, useState } from 'react'
import { Link, NavLink, Outlet } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ArrowRight, ArrowUp, Mail, MapPin, Megaphone, Menu, MessageCircle, Phone, X } from 'lucide-react'
import { useAuth } from '../auth/AuthContext'
import { api } from '../lib/api'
import { DEFAULT_SITE, SmartLink } from '../lib/cms'
import { useSite } from '../components/CmsBlocks'
import { Spinner, cx } from '../components/ui'
import { HelpBubble } from '../components/HelpBubble'
import { InstallBar, InstallMenuButton, useMainApp } from '../components/InstallApp'
import { LangSwitch, useT } from '../lib/i18n'

/** The original contact details (the live ones come from Website (CMS) → Header & footer). */
export const CONTACT = { phone: DEFAULT_SITE.phone, email: DEFAULT_SITE.email, whatsapp: DEFAULT_SITE.whatsapp }

export function Logo({ className }: { className?: string }) {
  // The logo admin chose on Settings → Logo; default the TripGaruda logo (Garuda wing), the MP4 logos stay as choices.
  const brand = useQuery({ queryKey: ['brand'], queryFn: () => api.get<{ logoUrl: string }>('/public/brand'), staleTime: 5 * 60_000 })
  return <img src={brand.data?.logoUrl ?? '/logo.png?v=3'} alt="TripGaruda" className={cx('h-10 w-auto object-contain object-left', className)} />
}

const SOCIAL_LABEL: Record<string, string> = { facebook: 'Facebook', instagram: 'Instagram', linkedin: 'LinkedIn', youtube: 'YouTube', x: 'X (Twitter)', twitter: 'X (Twitter)' }

/**
 * Public website frame, TripGaruda design (9 Dec 2026, "front page and menu need to change, no one should catch both are same"):
 * one light header (no top contact bar) with the menu in a soft pill and Sign in / Join on the right; a light footer with a contact
 * column and a navy bottom strip.
 */
export default function PublicLayout() {
  const { user, openLogin } = useAuth()
  const { t, tc } = useT()
  const [menu, setMenu] = useState(false)
  const [scrolled, setScrolled] = useState(false)
  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 12)
    on(); window.addEventListener('scroll', on, { passive: true })
    return () => window.removeEventListener('scroll', on)
  }, [])
  useMainApp()
  const site = useSite().data ?? DEFAULT_SITE
  const look = useQuery({ queryKey: ['ui-public'], queryFn: () => api.get<{ model: string }>('/ui/public'), staleTime: 5 * 60_000, retry: false }).data?.model === '2' ? 'studio' : 'classic'
  // Pages created in Website (CMS) with "show in the menu".
  const custom = useQuery({ queryKey: ['cms', 'menu'], queryFn: () => api.get<{ slug: string; label: string }[]>('/cms/menu'), staleTime: 300_000 }).data ?? []
  const portal = user?.role === 'Admin' ? '/admin' : user?.role === 'Advertiser' ? '/ads' : '/app'
  const links = [...site.headerLinks, ...custom.map((c) => ({ label: c.label, link: `/page/${c.slug}` }))]
  const loginLabel = site.loginLabel ? tc(site.loginLabel) : t('Sign in')

  return (
    <div className="m4t-public tg-public flex min-h-screen flex-col" data-look={look}>
      {site.announcement && (
        <div className="bg-brand px-4 py-2 text-center text-sm font-semibold text-on-brand">
          <Megaphone className="mr-1.5 inline size-4 text-accent" />
          {site.announcementLink ? <SmartLink to={site.announcementLink} className="underline-offset-2 hover:underline">{tc(site.announcement)}</SmartLink> : tc(site.announcement)}
        </div>
      )}

      {/* Header */}
      <header className={cx('sticky top-0 z-40 bg-white/90 backdrop-blur-xl transition-shadow duration-300', scrolled ? 'shadow-card' : 'shadow-[inset_0_-1px_0_var(--color-line-soft)]')}>
        <div className={cx('mx-auto flex max-w-7xl items-center gap-4 px-4 transition-[padding] duration-300', scrolled ? 'py-2' : 'py-3.5')}>
          <Link to="/" className="shrink-0 transition hover:opacity-85"><Logo className="h-9 max-w-[200px] lg:h-11 lg:max-w-[260px]" /></Link>
          <nav className="mx-auto hidden items-center gap-0.5 rounded-full bg-paper p-1 ring-1 ring-line-soft xl:flex" aria-label={t('Menu')}>
            {links.map((l) => (
              <SmartLink key={l.label + l.link} to={l.link} className="rounded-full px-3.5 py-1.5 text-sm font-medium whitespace-nowrap text-muted transition hover:bg-white hover:text-brand hover:shadow-sm">{tc(l.label)}</SmartLink>
            ))}
          </nav>
          <div className="ml-auto hidden items-center gap-2 xl:ml-0 xl:flex">
            <LangSwitch className="rounded-full px-2 text-muted hover:text-brand" />
            {user ? (
              <Link to={portal} className="inline-flex items-center gap-1.5 rounded-full bg-brand px-4 py-2 text-sm font-semibold text-on-brand transition hover:bg-brand-dark">{t('Go to dashboard')}<ArrowRight className="size-4" /></Link>
            ) : (
              <>
                <button onClick={openLogin} className="rounded-full px-4 py-2 text-sm font-semibold text-brand transition hover:bg-brand-light">{loginLabel}</button>
                {site.ctaLabel && <NavLink to={site.ctaLink || '/become-an-agent'} className="group inline-flex items-center gap-1.5 rounded-full bg-brand px-4 py-2 text-sm font-semibold text-on-brand transition hover:bg-brand-dark">{tc(site.ctaLabel)}<ArrowRight className="size-4 text-accent transition group-hover:translate-x-0.5" /></NavLink>}
              </>
            )}
          </div>
          <div className="ml-auto flex items-center gap-1 xl:hidden">
            {!user && <button onClick={openLogin} className="rounded-full px-3 py-2 text-sm font-semibold text-brand hover:bg-brand-light">{t('Sign in')}</button>}
            {user && <Link to={portal} className="rounded-full bg-brand px-3 py-2 text-sm font-semibold text-on-brand">{t('Dashboard')}</Link>}
            <button className="rounded-full p-2 transition hover:bg-paper" onClick={() => setMenu((v) => !v)} aria-label={t('Menu')} aria-expanded={menu}>
              {menu ? <X className="size-5" /> : <Menu className="size-5" />}
            </button>
          </div>
        </div>
        <div className={cx('grid transition-[grid-template-rows] duration-300 xl:hidden', menu ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]')}>
          <div className="overflow-hidden">
            <nav className="flex flex-col gap-1 border-t border-line-soft px-4 py-3" onClick={() => setMenu(false)}>
              {links.map((l) => <SmartLink key={l.label + l.link} to={l.link} className="rounded-xl px-3 py-2.5 text-sm font-medium hover:bg-paper">{tc(l.label)}</SmartLink>)}
              <div className="px-3 py-1.5" onClick={(e) => e.stopPropagation()}><LangSwitch /></div>
              <InstallMenuButton className="flex items-center gap-2 rounded-xl px-3 py-2.5 text-sm font-semibold text-brand hover:bg-paper" />
              {site.phone && <a href={`tel:${site.phone}`} className="flex items-center gap-2 rounded-xl px-3 py-2.5 text-sm text-muted hover:bg-paper"><Phone className="size-4" /> {site.phone}</a>}
              {site.ctaLabel && !user && <Link to={site.ctaLink || '/become-an-agent'} className="mt-1 rounded-full bg-brand px-3 py-2.5 text-center text-sm font-semibold text-on-brand">{tc(site.ctaLabel)}</Link>}
            </nav>
          </div>
        </div>
      </header>

      <InstallBar className="mx-3 mt-3" />
      <main className="flex-1"><Suspense fallback={<div className="grid min-h-[50vh] place-items-center" data-route-loading><Spinner /></div>}><Outlet /></Suspense></main>

      {/* Footer: light, contact first, navy strip at the bottom. */}
      <footer className="border-t border-line-soft bg-white text-sm text-muted">
        <div className="mx-auto grid max-w-7xl gap-10 px-4 py-14 sm:grid-cols-2 lg:grid-cols-[1.4fr_repeat(3,1fr)]">
          <div>
            <Logo className="h-11" />
            {site.footerAbout && <p className="mt-4 max-w-sm leading-6">{tc(site.footerAbout)}</p>}
            <ul className="mt-5 space-y-2 text-ink">
              {site.phone && <li><a href={`tel:${site.phone}`} className="inline-flex items-center gap-2 hover:text-brand"><span className="grid size-8 place-items-center rounded-full bg-brand-light text-brand"><Phone className="size-4" /></span>{site.phone}</a></li>}
              {site.email && <li><a href={`mailto:${site.email}`} className="inline-flex items-center gap-2 break-all hover:text-brand"><span className="grid size-8 shrink-0 place-items-center rounded-full bg-brand-light text-brand"><Mail className="size-4" /></span>{site.email}</a></li>}
              {site.address && <li className="inline-flex items-center gap-2"><span className="grid size-8 shrink-0 place-items-center rounded-full bg-brand-light text-brand"><MapPin className="size-4" /></span>{site.address}</li>}
            </ul>
            {site.social.length > 0 && (
              <div className="mt-5 flex flex-wrap gap-2">
                {site.social.filter((x) => x.url).map((x) => (
                  <SmartLink key={x.network + x.url} to={x.url} className="rounded-full bg-paper px-3 py-1 text-xs font-semibold text-ink ring-1 ring-line-soft transition hover:bg-brand hover:text-on-brand">{SOCIAL_LABEL[x.network?.toLowerCase()] ?? x.network}</SmartLink>
                ))}
              </div>
            )}
          </div>
          {site.footerColumns.map((col, i) => (
            <div key={col.title + i}>
              <h3 className="text-xs font-bold tracking-[0.18em] text-ink uppercase">{tc(col.title)}</h3>
              <ul className="mt-4 space-y-2.5">
                {col.links.map((l) => <li key={l.label + l.link}><SmartLink to={l.link} className="transition hover:text-brand">{tc(l.label)}</SmartLink></li>)}
                {i === 0 && custom.map((c) => <li key={c.slug}><Link to={`/page/${c.slug}`} className="hover:text-brand">{tc(c.label)}</Link></li>)}
              </ul>
            </div>
          ))}
        </div>
        <div className="bg-deep text-white/70">
          <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2 px-4 py-4 text-xs">
            <span>© {new Date().getFullYear()} {site.copyright || 'TripGaruda'}</span>
            {site.poweredByLabel && <span>{t('Powered by')} <SmartLink to={site.poweredByLink} className="font-semibold text-accent hover:underline">{site.poweredByLabel}</SmartLink></span>}
          </div>
        </div>
      </footer>

      {site.whatsapp && (
        <a
          href={`https://wa.me/${site.whatsapp}?text=${encodeURIComponent(site.whatsappMessage || '')}`}
          target="_blank"
          rel="noreferrer"
          className="group fixed right-4 bottom-4 z-40 rounded-full bg-[#25D366] p-3.5 text-white shadow-[0_12px_30px_-8px_rgb(37_211_102/0.8)] transition hover:scale-110"
          aria-label={t('Chat on WhatsApp')}
        >
          <MessageCircle className="size-6 transition group-hover:rotate-12" />
        </a>
      )}
      <HelpBubble />
      <button type="button" aria-label={t('Back to top')} onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
        className={cx('fixed right-5 z-40 grid size-10 place-items-center rounded-full bg-brand text-on-brand shadow-lg transition duration-300 hover:-translate-y-0.5 hover:bg-brand-dark',
          site.whatsapp ? 'bottom-20' : 'bottom-4', scrolled ? 'opacity-100' : 'pointer-events-none translate-y-3 opacity-0')}>
        <ArrowUp className="size-4" />
      </button>
    </div>
  )
}
