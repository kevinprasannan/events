// Brochure flyer → PNG for social media (27 Nov 2026). html-to-image (MIT) draws the flyer as it is on screen at 2× size; a picture that
// can't be read (another site without CORS) is left out rather than failing the whole picture.
import { toPng } from 'html-to-image'

export async function downloadImage(root: HTMLElement, name: string) {
  const node = (root.querySelector('[data-bro-flyer]') as HTMLElement | null) ?? root
  const url = await toPng(node, {
    pixelRatio: 2, cacheBust: true, backgroundColor: '#ffffff',
    imagePlaceholder: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7',
  })
  const a = document.createElement('a')
  a.href = url
  a.download = `${name.replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-').toLowerCase() || 'flyer'}.png`
  a.click()
}
