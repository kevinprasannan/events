// One-off: render the app icons (PNG) from the favicon mark.
import puppeteer from 'puppeteer-core'
const dir = process.argv[2]
const mark = (pad) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="100%" height="100%"><rect width="64" height="64" rx="${pad ? 0 : 14}" fill="#5c2d91"/><g transform="translate(32 32) scale(${pad ? 0.62 : 0.8}) translate(-32 -32)"><path d="M14 44 L30 30 L36 36 L50 18" stroke="#e85d04" stroke-width="6" fill="none" stroke-linecap="round" stroke-linejoin="round"/><path d="M42 18 H50 V26" stroke="#e85d04" stroke-width="6" fill="none" stroke-linecap="round" stroke-linejoin="round"/></g></svg>`
const b = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--no-sandbox'] })
const p = await b.newPage()
for (const [name, size, full, transparent] of [['icon-192.png', 192, false, true], ['icon-512.png', 512, false, true], ['icon-maskable-512.png', 512, true, false], ['apple-touch-icon.png', 180, true, false]]) {
  await p.setViewport({ width: size, height: size })
  await p.setContent(`<html><body style="margin:0;background:transparent">${mark(full)}</body></html>`)
  await p.screenshot({ path: `${dir}/${name}`, omitBackground: transparent })
}
await b.close()
