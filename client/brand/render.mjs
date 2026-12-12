import puppeteer from 'puppeteer-core'
const [, , html, out] = process.argv
const b = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--no-sandbox', '--allow-file-access-from-files'] })
const p = await b.newPage()
await p.setViewport({ width: 800, height: 1400, deviceScaleFactor: 1 })
await p.goto('file:///' + html.replace(/\\/g, '/'), { waitUntil: 'networkidle0' })
await p.evaluate(() => document.fonts.ready)
const grab = async (sel, file, scale = 1, size) => {
  if (size) await p.setViewport({ width: 800, height: 1400, deviceScaleFactor: scale })
  const el = await p.$(sel)
  await el.screenshot({ path: `${out}/${file}`, omitBackground: true })
}
await grab('#logo', 'logo.png')
await grab('#icon', 'icon-512.png')
await grab('#mask', 'icon-maskable-512.png')
for (const [s, f] of [[192, 'icon-192.png'], [180, 'apple-touch-icon.png'], [64, 'favicon.png']]) {
  await p.setViewport({ width: 800, height: 1400, deviceScaleFactor: s / 512 })
  await (await p.$('#icon')).screenshot({ path: `${out}/${f}`, omitBackground: true })
}
await b.close()
