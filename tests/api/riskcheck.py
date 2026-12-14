"""Stock risk report and price adjustment (suggest / apply / auto-pricing). Run on fresh demo data."""
import json, sys, urllib.request as u, urllib.error
sys.stdout.reconfigure(encoding='utf-8')
B = 'http://localhost:5082/api'
fails = []
def call(m, p, t=None, b=None):
    h = {'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + t} if t else {})}
    r = u.Request(B + p, method=m, data=json.dumps(b).encode() if b is not None else None, headers=h)
    try:
        with u.urlopen(r, timeout=30) as res:
            body = res.read(); return res.status, (json.loads(body) if body else None)
    except urllib.error.HTTPError as e:
        body = e.read()
        try: return e.code, json.loads(body) if body else None
        except Exception: return e.code, body.decode()[:300]
def check(name, ok, info=None):
    print(('OK   ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {info}'))
    if not ok: fails.append(name)
def login(i, pw='Demo@1234'): return call('POST', '/auth/login', b={'identifier': i, 'password': pw})[1]['token']
sky = login('skyline@eventgaruda.com'); coastal = login('coastal@eventgaruda.com'); desert = login('desert@eventgaruda.com'); admin = login('admin@eventgaruda.com', 'Admin@1234')

st, rep = call('GET', '/stock-risk', sky)
row = lambda rep, t: next((r for r in rep['rows'] if r['title'].startswith(t)), None)
goi = row(rep, 'DEL → GOI'); dxb = row(rep, 'DEL → DXB Series'); sin = row(rep, 'BOM → SIN')
check('report lists the seller\'s dated stock', st == 200 and goi and dxb and sin, [r['title'] for r in rep.get('rows', [])])
check('no sales, 12 days to go: high risk, all 40 seats at risk', goi['level'] == 'High' and goi['projectedUnsold'] == 40 and goi['valueAtRisk'] == 144000 and goi['costBasis'] == 'purchase cost', goi)
check('suggested cut stops at the floor (purchase cost)', goi['suggestedPrice'] == 3600 and goi['suggestedPercent'] < 0 and goi['canApply'], (goi['suggestedPrice'], goi['suggestedPercent']))
check('selling fast is flagged', dxb['level'] == 'Fast' and dxb['pacePerDay'] > 0, (dxb['level'], dxb['pacePerDay']))
check('summary: money at risk and counts', rep['summary']['high'] >= 1 and any(v['currency'] == 'INR' and v['amount'] >= 144000 for v in rep['summary']['valueAtRisk']), rep['summary'])
st, r = call('POST', f"/stock-risk/{goi['id']}/apply", sky, {'percent': None})
check('one-click apply: price moved to the suggestion', st == 200 and r['currentPrice'] == 3600 and r['suggestedPrice'] is None, r)
st, inv = call('GET', f"/inventory/{goi['id']}", sky)
check('listing price really changed', inv['netPrice'] == 3600, inv['netPrice'])
check('another seller cannot change it', call('POST', f"/stock-risk/{goi['id']}/apply", coastal, {'percent': -5})[0] == 404)

# ---- auto-pricing ----
st, r = call('PUT', f"/stock-risk/{sin['id']}/auto", sky, {'enabled': True, 'floorPrice': 14000, 'maxDiscountPercent': 20, 'allowRaise': False, 'maxRaisePercent': 0})
check('seller turns on auto-pricing with a floor', st == 200 and r['autoPricing'] and r['floorPrice'] == 14000, r)
before = r['currentPrice']
st, run = call('POST', '/admin/stock-risk/run', admin)
st, r2 = call('GET', '/stock-risk', sky); s2 = row(r2, 'BOM → SIN')
check('auto-pricing lowers the price (within floor and max discount)', run['changed'] >= 1 and 14000 <= s2['currentPrice'] < before and s2['currentPrice'] >= before * 0.8 and s2['lastAutoPriceAt'], (run, before, s2['currentPrice']))
st, run2 = call('POST', '/admin/stock-risk/run', admin)
st, r3 = call('GET', '/stock-risk', sky)
check('at most one automatic change a day', row(r3, 'BOM → SIN')['currentPrice'] == s2['currentPrice'], (s2['currentPrice'], row(r3, 'BOM → SIN')['currentPrice']))
st, notes = call('GET', '/notifications?take=50', sky)
check('seller told about the automatic change', any('Auto-pricing' in n['title'] for n in notes['items']), [n['title'] for n in notes['items'][:5]])

# ---- other listing types ----
st, dr = call('GET', '/stock-risk', desert)
car = row(dr, 'Mercedes-Benz E-Class')
check('rate-card listing: risk shown, prices changed on the rate card', car and car['rateCard'] and not car['canApply'], car)
st, cr = call('GET', '/stock-risk', coastal)
cal = next((r for r in cr['rows'] if r['calendar']), None)
check('date-wise listing: each date expires on its own day', cal is not None and cal['riskyDates'], cal and cal['riskyDates'][:2])

# ---- admin overview & switch ----
st, ar = call('GET', '/admin/stock-risk', admin)
check('admin sees all sellers', st == 200 and len({r['seller']['agencyName'] for r in ar['rows'] if r.get('seller')}) >= 3, st)
st, sv = call('PUT', '/admin/stock-risk/settings', admin, {**ar['settings'], 'autoPricingEnabled': False})
check('admin switches auto-pricing off', st == 200 and not sv['autoPricingEnabled'])
check('seller cannot turn it on while off', call('PUT', f"/stock-risk/{dxb['id']}/auto", sky, {'enabled': True, 'floorPrice': None, 'maxDiscountPercent': 10, 'allowRaise': True, 'maxRaisePercent': 5})[0] == 400)
call('PUT', '/admin/stock-risk/settings', admin, {**ar['settings'], 'autoPricingEnabled': True})
st, ch = call('GET', '/activity?category=Change', sky)
check('price changes are in the activity log', any(c['field'] == 'NetPrice' for r in ch['items'] for c in r['changes']))
print('\nFAILURES:', ', '.join(fails) if fails else 'none')
