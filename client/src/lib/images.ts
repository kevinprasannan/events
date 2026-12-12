/**
 * Makes a picture fit the upload rules (JPG / PNG / WEBP, 5 MB): small files of an allowed type go as they are; anything larger
 * (phone photos) or of another browser-readable type is scaled down to `maxSide` pixels and saved as a JPEG.
 */
export async function shrinkImage(file: File, maxSide = 1600, keepBelow = 1_500_000): Promise<File> {
  const ok = ['image/jpeg', 'image/png', 'image/webp'].includes(file.type)
  if (ok && file.size <= keepBelow) return file
  let bmp: ImageBitmap
  try { bmp = await createImageBitmap(file) } catch { throw new Error('This picture format cannot be read. Use a JPG, PNG or WEBP image.') }
  const scale = Math.min(1, maxSide / Math.max(bmp.width, bmp.height))
  const w = Math.round(bmp.width * scale), h = Math.round(bmp.height * scale)
  const canvas = document.createElement('canvas')
  canvas.width = w; canvas.height = h
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h)
  ctx.drawImage(bmp, 0, 0, w, h)
  bmp.close()
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.85))
  if (!blob) throw new Error('Could not prepare the picture. Try another image.')
  return new File([blob], file.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' })
}
