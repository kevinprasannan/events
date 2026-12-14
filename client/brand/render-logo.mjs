// Renders only the wide logo (#logo in brand-source.html) to client/public/logo.png. The app icons stay as they are.
// Usage from the repository folder: node client/brand/render-logo.mjs
import path from 'node:path'; import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
const here = path.dirname(fileURLToPath(import.meta.url))
const puppeteer = createRequire(path.join(here, '..', '..', 'tests', 'e2e', 'package.json'))('puppeteer-core')
const b = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--allow-file-access-from-files'] })
const p = await b.newPage()
await p.setViewport({ width: 800, height: 1400, deviceScaleFactor: 1 })
await p.goto('file:///' + path.join(here, 'brand-source.html').replace(/\\/g, '/'), { waitUntil: 'networkidle0' })
await p.evaluate(() => document.fonts.ready)
await (await p.$('#logo')).screenshot({ path: path.join(here, '..', 'public', 'logo.png'), omitBackground: true })
await b.close(); console.log('logo.png written')
