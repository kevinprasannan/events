// Trip & payment tracker placeholder (29 Nov 2026): agency page + switch, admin page, All settings cards, 390 px. Normal API with sample data.
// Usage: node tests/e2e/triptracker.mjs <outDir>
import puppeteer from 'puppeteer-core'
const B='http://127.0.0.1:5082', out=process.argv[2]
const post=async(m,p,t,b)=>{const r=await fetch(B+'/api'+p,{method:m,headers:{'Content-Type':'application/json',...(t?{Authorization:'Bearer '+t}:{})},body:b?JSON.stringify(b):undefined});return r.json()}
const admin=(await post('POST','/auth/login',null,{identifier:'admin@marketplace4travel.com',password:'Admin@1234'})).token
const ag=(await post('POST','/auth/login',null,{identifier:'test.premiumplusapi@test.m4t',password:'Demo@1234'})).token
await post('PUT','/admin/trip-tracker',admin,{enabled:true,plans:['Basic','BasicPlus','Premium','PremiumPlus','PremiumPlusApi']})
const br=await puppeteer.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true}); const p=await br.newPage(); const errs=[]; p.on('pageerror',e=>errs.push(e.message))
await p.setViewport({width:1440,height:900})
await p.goto(B+'/about'); await p.evaluate(x=>localStorage.setItem('m4t.token',x),ag)
await p.goto(B+'/app/trip-tracker',{waitUntil:'networkidle2'}); await new Promise(r=>setTimeout(r,1200))
await p.click('[data-trip-tracker-switch]'); await new Promise(r=>setTimeout(r,1500))
console.log('switch on:', await p.$eval('[data-trip-tracker-switch]',x=>x.getAttribute('aria-checked')), 'soon:', !!(await p.$('[data-trip-tracker-soon]')))
await p.screenshot({path:out+'/tt-agency.png'})
await p.goto(B+'/app/settings',{waitUntil:'networkidle2'}); console.log('agency hub card:', !!(await p.$('a[href="/app/trip-tracker"]')))
await p.evaluate(x=>localStorage.setItem('m4t.token',x),admin)
await p.goto(B+'/admin/trip-tracker',{waitUntil:'networkidle2'}); await new Promise(r=>setTimeout(r,1000)); console.log('admin page:', !!(await p.$('[data-tt-enabled]')))
await p.screenshot({path:out+'/tt-admin.png'})
await p.goto(B+'/admin/settings',{waitUntil:'networkidle2'}); console.log('admin hub card:', !!(await p.$('a[href="/admin/trip-tracker"]')))
await p.setViewport({width:390,height:844,isMobile:true}); await p.evaluate(x=>localStorage.setItem('m4t.token',x),ag)
await p.goto(B+'/app/trip-tracker',{waitUntil:'networkidle2'}); await new Promise(r=>setTimeout(r,1000)); console.log('390 width:', await p.evaluate(()=>document.documentElement.scrollWidth))
await post('PUT','/trip-tracker',ag,{on:false}); await post('PUT','/admin/trip-tracker',admin,{enabled:false,plans:['Basic','BasicPlus','Premium','PremiumPlus','PremiumPlusApi']})
console.log('errors:', errs); await br.close()
