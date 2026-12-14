"""Exchange rates (ROE): daily rates (simulated in tests), margin, admin fixed rates, admin rate per agency, buyer's own view rate,
disclaimer, and payments noting their equivalent. Run on fresh demo data (bash tests/run-suites.sh roecheck; Roe__Provider=Simulated)."""
import json, sys, urllib.request as u, urllib.error
sys.stdout.reconfigure(encoding='utf-8')
B = 'http://localhost:5082/api'
fails = []
def call(m, p, t=None, b=None):
    h = {'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + t} if t else {})}
    r = u.Request(B + p, method=m, data=json.dumps(b).encode() if b is not None else None, headers=h)
    try:
        with u.urlopen(r, timeout=60) as res:
            body = res.read(); return res.status, (json.loads(body) if body else None)
    except urllib.error.HTTPError as e:
        body = e.read()
        try: return e.code, json.loads(body) if body else None
        except Exception: return e.code, body.decode()[:300]
def check(name, ok, info=None):
    print(('OK   ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {info}'))
    if not ok: fails.append(name)
def login(i, pw='Demo@1234'): return call('POST', '/auth/login', b={'identifier': i, 'password': pw})[1]['token']
def near(a, b, tol=0.0005): return a is not None and abs(a - b) <= tol * max(1, abs(b))

admin = login('admin@eventgaruda.com', 'Admin@1234'); desert = login('desert@eventgaruda.com'); buyer = login('buyer@eventgaruda.com'); coastal = login('coastal@eventgaruda.com')
AED_INR = 83.20 / 3.6725  # simulated market

st, f = call('POST', '/admin/roe/fetch', admin)
check('admin fetches today\'s rates (simulated)', st == 200 and f['saved'] >= 10, (st, f))
check('agents cannot open the ROE admin', call('GET', '/admin/roe', desert)[0] == 403)
st, a = call('GET', '/admin/roe', admin)
aed = next(r for r in a['market'] if r['currency'] == 'AED')
check('market table: 1 AED = 22.65 INR', st == 200 and near(aed['inrPer'], AED_INR, 0.001), aed)
s0 = a['settings']
check('defaults: automatic, no margin, disclaimer', s0['auto'] and s0['marginPercent'] == 0 and 'information' in s0['disclaimer'], s0)

# An AED agency sees INR prices in AED by default, with the platform rate.
st, cs = call('GET', '/account/currency', desert)
inr = next((r for r in cs['rates'] if r['currency'] == 'INR'), None)
check('UAE agency: prices shown in AED (market currency) by default', st == 200 and cs['effectiveDisplay'] == 'AED' and not cs['useOwnRoe'], cs and (cs['effectiveDisplay'], cs['useOwnRoe']))
check('platform rate INR -> AED from the market', inr and near(inr['rate'], 1 / AED_INR, 0.001) and inr['source'] == 'market', inr)
check('disclaimer and date sent with the rates', cs['disclaimer'] and cs['asOf'], (cs['disclaimer'], cs['asOf']))

# Margin, fixed rate, agency rate.
call('PUT', '/admin/roe', admin, dict(s0, marginPercent=2))
inr = next(r for r in call('GET', '/account/currency', desert)[1]['rates'] if r['currency'] == 'INR')
check('margin 2% added to the market rate', near(inr['rate'], 1 / AED_INR * 1.02, 0.001), inr)
call('PUT', '/admin/roe', admin, dict(s0, manual=[{'from': 'AED', 'to': 'INR', 'rate': 22.5}]))
inr = next(r for r in call('GET', '/account/currency', desert)[1]['rates'] if r['currency'] == 'INR')
check('admin fixed rate 1 AED = 22.50 INR wins over the market', near(inr['rate'], 1 / 22.5) and inr['source'] == 'admin', inr)
desert_id = call('GET', '/auth/me', desert)[1]['id']
st, _ = call('PUT', '/admin/roe', admin, dict(s0, manual=[{'from': 'AED', 'to': 'INR', 'rate': 22.5}], agency=[{'userId': desert_id, 'from': 'AED', 'to': 'INR', 'rate': 22.0, 'note': 'Big buyer'}]))
check('admin sets a rate for one agency', st == 200)
inr = next(r for r in call('GET', '/account/currency', desert)[1]['rates'] if r['currency'] == 'INR')
check('agency rate 1 AED = 22.00 INR wins for that agency', near(inr['rate'], 1 / 22.0) and inr['source'] == 'agency', inr)
st, q = call('GET', '/roe/quote?from=AED&to=INR', buyer)
check('another agency still gets the fixed rate', st == 200 and near(q['rate'], 22.5) and q['source'] == 'admin', q)
st, q = call('GET', '/roe/quote?from=INR&to=AED', desert)
check('quote for the agency (inverse of its rate)', near(q['rate'], 1 / 22.0), q)

# Validation.
check('same currency pair refused', call('PUT', '/admin/roe', admin, dict(s0, manual=[{'from': 'INR', 'to': 'INR', 'rate': 1}]))[0] == 400)
check('margin above 20% refused', call('PUT', '/admin/roe', admin, dict(s0, marginPercent=50))[0] == 400)
check('non-https rate source refused', call('PUT', '/admin/roe', admin, dict(s0, sourceUrl='http://example.com/rates'))[0] == 400)
check('agency rate without an agency refused', call('PUT', '/admin/roe', admin, dict(s0, agency=[{'userId': 999999, 'from': 'AED', 'to': 'INR', 'rate': 22}]))[0] == 400)

# Buyer's own view rate.
st, cs = call('PUT', '/account/currency', desert, {'tradeCurrencies': ['AED', 'USD'], 'displayCurrency': None, 'rates': [{'currency': 'INR', 'rate': 0.05}], 'useOwnRoe': True})
check('own ROE: prices use my own rate', st == 200 and cs['useOwnRoe'] and [(r['currency'], r['rate'], r['source']) for r in cs['rates']] == [('INR', 0.05, 'own')], cs and cs['rates'])
st, cs = call('PUT', '/account/currency', desert, {'tradeCurrencies': ['AED', 'USD'], 'displayCurrency': None, 'rates': [{'currency': 'INR', 'rate': 0.05}], 'useOwnRoe': False})
inr = next(r for r in cs['rates'] if r['currency'] == 'INR')
check('back to platform ROE: own rate kept but not used', not cs['useOwnRoe'] and cs['ownRates'][0]['rate'] == 0.05 and inr['source'] == 'agency', (cs['ownRates'], inr))

# History.
st, h = call('GET', '/roe/history?from=AED&to=INR&days=30', buyer)
check('history: today\'s market rate', st == 200 and len(h) == 1 and near(h[0]['rate'], AED_INR, 0.001), h)

# A payment notes its equivalent at the day's ROE (information only; paid in INR).
call('PUT', '/admin/roe', admin, s0)
call('PUT', '/account/currency', buyer, {'tradeCurrencies': ['INR'], 'displayCurrency': 'AED', 'rates': [], 'useOwnRoe': False})
items = call('GET', '/marketplace?q=Goa%20Beach&pageSize=50', buyer)[1]['items']
goa = next(i for i in items if i['title'].startswith('Goa Beach Escape'))
st, bk = call('POST', '/bookings', buyer, {'inventoryId': goa['id'], 'quantity': 1, 'customerName': 'Roe Test', 'customerPhone': '9000000911', 'payDirect': True, 'travellers': [{'name': 'Roe Test'}], 'rate': None})
check('booking made in the seller\'s INR', st == 200 and bk['currency'] == 'INR', (st, bk if st != 200 else bk['currency']))
# Equal amount at buying time (2 Dec 2026): the platform ROE into the buyer's AED is kept on the booking and doesn't follow later rate changes.
fx = bk.get('fxAtBooking') if st == 200 else None
check('booking keeps the AED equal amount at booking time', fx and fx['currency'] == 'AED' and near(1 / fx['rate'], AED_INR, 0.01) and near(fx['amount'], bk['totalAmount'] / AED_INR, 0.05), fx)
call('PUT', '/admin/roe', admin, dict(s0, manual=[{'from': 'AED', 'to': 'INR', 'rate': 30}]))
b1 = next(x for x in call('GET', '/bookings?page=1&pageSize=100&tab=all', buyer)[1]['items'] if x['id'] == bk['id'])
check('…unchanged after admin changes the rate', b1.get('fxAtBooking') and b1['fxAtBooking']['rate'] == fx['rate'], b1.get('fxAtBooking'))
sb = next(x for x in call('GET', '/bookings?scope=sales&page=1&pageSize=100&tab=all', coastal)[1]['items'] if x['id'] == bk['id'])
check('…the seller sees the buyer\'s equal amount too', sb.get('fxAtBooking') and sb['fxAtBooking']['currency'] == 'AED', sb.get('fxAtBooking'))
call('PUT', '/admin/roe', admin, s0)
call('POST', f"/bookings/{bk['id']}/confirm", coastal, {'note': None, 'supplierReference': 'ROE', 'ticketDetails': None, 'attachmentUrl': None})
st, b2 = call('POST', f"/bookings/{bk['id']}/payment/mark-paid", coastal, {'via': 'Offline', 'reference': 'NEFT-ROE-1', 'note': None, 'amount': 1000})
st, notes = call('GET', f"/payfollow/notes?key=b:{bk['id']}", coastal)
txt = ' '.join(n['text'] for n in notes) if st == 200 else ''
check('payment note shows the AED equivalent and ROE of the day', '≈ AED' in txt and 'ROE 1 AED' in txt and 'INR' in txt, txt)
check('AED equivalent is right (1000 INR / 22.65)', f"{1000 / AED_INR:,.2f}" in txt, txt)

print('\nFAILURES:', ', '.join(fails) if fails else 'none')
