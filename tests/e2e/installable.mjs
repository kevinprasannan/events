// Why Chrome will / won't offer "Install" on a site: asks Chrome itself (DevTools Page.getInstallabilityErrors + the manifest it found + the
// service worker). Usage: node tests/e2e/installable.mjs [url ...]   e.g. https://your-domain.com/  http://127.0.0.1:5082/
import puppeteer from 'puppeteer-core'
const urls = process.argv.slice(2).length ? process.argv.slice(2) : ['http://127.0.0.1:5082/']
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
for (const url of urls) {
  const p = await br.newPage()
  const cdp = await p.target().createCDPSession()
  const errors = []
  p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
  await p.goto(url, { waitUntil: 'networkidle2' }); await wait(4000)
  const inst = await cdp.send('Page.getInstallabilityErrors').catch((e) => ({ error: e.message }))
  const man = await cdp.send('Page.getAppManifest').catch((e) => ({ error: e.message }))
  const sw = await p.evaluate(async () => {
    if (!('serviceWorker' in navigator)) return 'no service worker support'
    const r = await navigator.serviceWorker.getRegistration()
    return r ? `registered (scope ${r.scope}, ${r.active ? 'active' : 'not active yet'}, controlling: ${!!navigator.serviceWorker.controller})` : 'NOT registered'
  })
  const link = await p.evaluate(() => document.querySelector('link[rel="manifest"]')?.getAttribute('href') ?? null)
  console.log(`\n=== ${url}`)
  console.log('manifest link:', link, '| manifest found by Chrome:', man.url || '(none)', man.errors?.length ? `errors: ${JSON.stringify(man.errors)}` : '')
  console.log('service worker:', sw)
  console.log('installability:', JSON.stringify(inst.installabilityErrors ?? inst))
  if (errors.length) console.log('console errors:', errors.slice(0, 5))
  await p.close()
}
await br.close()
