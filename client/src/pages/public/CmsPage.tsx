import { useEffect } from 'react'
import { Link, useLocation, useParams, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Eye } from 'lucide-react'
import { api, ApiError } from '../../lib/api'
import { DEFAULT_PAGES, type PageContent } from '../../lib/cms'
import { BlockView } from '../../components/CmsBlocks'
import { useAuth } from '../../auth/AuthContext'
import { Spinner } from '../../components/ui'
import { NotFound } from './StaticPages'
import { useT } from '../../lib/i18n'
import { brandName } from '../../lib/brand'

/**
 * A public page built in Website (CMS). Built-in pages show their original content until something is published.
 * "?preview=1" (admins) shows the saved draft instead, with a banner.
 */
export default function CmsPage({ slug: fixed }: { slug?: string }) {
  const { slug: param } = useParams()
  const slug = fixed ?? param ?? 'home'
  const [sp] = useSearchParams()
  const { user } = useAuth()
  const { hash } = useLocation()
  const { t, tc } = useT()
  const preview = sp.get('preview') === '1' && user?.role === 'Admin'
  const q = useQuery({
    queryKey: ['cms', 'page', slug, preview],
    queryFn: () => api.get<{ content: PageContent | null; preview: boolean }>(`/cms/page/${slug}${preview ? '?preview=1' : ''}`),
    staleTime: preview ? 0 : 60_000, retry: false,
  })
  const content: PageContent | null = q.data?.content?.blocks ? q.data.content : DEFAULT_PAGES[slug]?.() ?? null

  useEffect(() => {
    const title = content?.seo?.title || content?.title
    if (title) document.title = slug === 'home' && !content?.seo?.title ? `${brandName()}` : tc(title)
    return () => { document.title = `${brandName()}` }
  }, [content, slug, tc])
  useEffect(() => {
    if (hash && content) setTimeout(() => document.getElementById(hash.slice(1))?.scrollIntoView({ behavior: 'smooth' }), 50)
  }, [hash, content])

  if (q.isLoading && !DEFAULT_PAGES[slug]) return <Spinner />
  if (!content || (q.error instanceof ApiError && q.error.status === 404 && !DEFAULT_PAGES[slug])) return <NotFound />
  return (
    <>
      {preview && (
        <div className="sticky top-[57px] z-30 flex flex-wrap items-center justify-center gap-2 bg-amber-100 px-4 py-2 text-sm text-amber-900">
          <Eye className="size-4" /> {t("Preview of the draft: visitors don't see these changes until they are published.")}
          <Link to={`/admin/website?page=${slug}`} className="font-semibold underline">{t('Back to the editor')}</Link>
        </div>
      )}
      {content.blocks.map((b) => <BlockView key={b.id} block={b} />)}
    </>
  )
}
