// Currency & exchange rates page (owner, 26 Nov 2026: "currency why it's in profile, it's not the correct place"): /app/currency under
// Settings (side menu + All settings card); My Profile only links to it. Run on a normally started API. Usage: node tests/e2e/currencypage.mjs [outDir]
import puppeteer from 'puppeteer-core'
const B='http://127.0.0.1:5082'
const tok=(await (await fetch(B+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({identifier:'desert@eventgaruda.com',password:'Demo@1234'})})).json()).token
const br=await puppeteer.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true}); const p=await br.newPage(); const errs=[]; p.on('pageerror',e=>errs.push(e.message))
const go=async(u,w=1366)=>{await p.setViewport({width:w,height:900,isMobile:w<500});await p.goto(B+'/about',{waitUntil:'networkidle2'});await p.evaluate(t=>{localStorage.setItem('m4t.token',t);localStorage.setItem('m4t.menuLayout','side')},tok);await p.goto(B+u,{waitUntil:'networkidle2'});await new Promise(r=>setTimeout(r,1200))}
const r={}
await go('/app/currency'); r.page=!!await p.$('[data-currency-page]'); r.save=await p.evaluate(()=>/Save currency settings/.test(document.body.textContent)); r.menu=!!await p.$('aside a[href="/app/currency"]'); await p.screenshot({path:(process.argv[2]||'.')+'/currency-page.png',fullPage:true})
await go('/app/profile'); r.profileLink=!!await p.$('[data-currency-moved]'); r.profileNoForm=!await p.evaluate(()=>/Save currency settings/.test(document.body.textContent))
await go('/app/settings'); r.hub=!!await p.$('a[href="/app/currency"]')
await go('/app/currency',390); r.phone=await p.evaluate(()=>document.documentElement.scrollWidth<=390)
r.noErrors=errs.length===0; let bad=0; for (const [k,v] of Object.entries(r)) { console.log((v?'OK   ':'FAIL ')+k); if(!v) bad++ } if(errs.length) console.log(errs); await br.close(); console.log(bad?bad+' FAILED':'ALL OK'); process.exit(bad?1:0)
