// Renders the guide character (client/brand/guide-ticket.svg) to client/public/guide/mascot-ticket.png and mascot-ticket.webp (a spare; mascot.* is the hiker) (transparent, 600 px tall).
// Usage from the repository folder: node client/brand/render-guide.mjs     (needs puppeteer-core + Chrome, like render.mjs)
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
const here = path.dirname(fileURLToPath(import.meta.url))
const require = createRequire(path.join(here, '..', '..', 'tests', 'e2e', 'package.json'))
let puppeteer; try { puppeteer = require('puppeteer-core') } catch { puppeteer = (await import('puppeteer-core')).default }
const svg = fs.readFileSync(path.join(here, 'guide-ticket.svg'), 'utf8')
const out = path.join(here, '..', 'public', 'guide')
const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage()
await p.setViewport({ width: 300, height: 420, deviceScaleFactor: 600 / 420 })
await p.setContent(`<html><head><link href="https://fonts.googleapis.com/css2?family=Outfit:wght@700;800&display=swap" rel="stylesheet"><style>html,body{margin:0;background:transparent}</style></head><body>${svg}</body></html>`, { waitUntil: 'networkidle0' })
await p.evaluate(() => document.fonts.ready)
const el = await p.$('svg')
await el.screenshot({ path: path.join(out, 'mascot-ticket.png'), omitBackground: true })
await el.screenshot({ path: path.join(out, 'mascot-ticket.webp'), type: 'webp', quality: 92, omitBackground: true })
await br.close()
console.log('written', fs.statSync(path.join(out, 'mascot-ticket.png')).size, fs.statSync(path.join(out, 'mascot-ticket.webp')).size)
