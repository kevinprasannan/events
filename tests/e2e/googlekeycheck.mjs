// Is the Google Maps browser key accepted on this site? Loads the Maps JavaScript API with the site's own browser key (from
// /api/maps/config) on the site's own address and prints Google's answer: OK, or its error name (RefererNotAllowedMapError,
// ApiNotActivatedMapError, BillingNotEnabledMapError, InvalidKeyMapError…). The key itself is never printed.
// Usage: node tests/e2e/googlekeycheck.mjs [https://your-domain.com]
import puppeteer from 'puppeteer-core'
const B = process.argv[2] || process.env.BASE || 'http://127.0.0.1:5082'
const br = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const p = await br.newPage()
const logs = []
p.on('console', (m) => { const t = m.text(); if (/google|maps/i.test(t)) logs.push(t.replace(/AIza[0-9A-Za-z_-]{20,}/g, 'AIza…')) })
await p.goto(B + '/', { waitUntil: 'domcontentloaded' })
const out = await p.evaluate(async () => {
  const cfg = await (await fetch('/api/maps/config')).json()
  if (!cfg.google || !cfg.browserKey) return { status: 'Google maps are off on this site, or no browser key is saved' }
  return await new Promise((resolve) => {
    window.gm_authFailure = () => resolve({ status: 'Google refused the key (gm_authFailure)' })
    const s = document.createElement('script')
    s.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(cfg.browserKey)}&v=weekly&callback=__gkOk`
    window.__gkOk = () => {
      const d = document.createElement('div'); d.style.cssText = 'width:300px;height:200px'; document.body.appendChild(d)
      new window.google.maps.Map(d, { center: { lat: 13.08, lng: 80.27 }, zoom: 10 })
      setTimeout(() => resolve({ status: 'Google Maps loaded and drew a map' }), 4000)
    }
    s.onerror = () => resolve({ status: 'The Google Maps script could not be downloaded (blocked by the page rules or the network)' })
    document.head.appendChild(s)
    setTimeout(() => resolve({ status: 'No answer from Google in 12 s' }), 12000)
  })
})
await new Promise((r) => setTimeout(r, 1500))
console.log('Site:', B)
console.log('Result:', out.status)
for (const l of logs.slice(0, 6)) console.log('Google says:', l.slice(0, 300))
await br.close()
