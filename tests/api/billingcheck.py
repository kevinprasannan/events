import json, time, urllib.request as u, urllib.error
B = 'http://localhost:5082/api'
fails = []
def call(m, p, t=None, b=None):
    r = u.Request(B + p, method=m, data=json.dumps(b).encode() if b is not None else None,
                  headers={'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + t} if t else {})})
    try:
        with u.urlopen(r) as res:
            body = res.read()
            return res.status, (json.loads(body) if body else None)
    except urllib.error.HTTPError as e:
        body = e.read()
        try: return e.code, json.loads(body) if body else None
        except Exception: return e.code, body.decode()[:300]
def check(name, ok, info=None):
    print(('OK   ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {info}'))
    if not ok: fails.append(name)
def login(i, pw='Demo@1234'):
    return call('POST', '/auth/login', b={'identifier': i, 'password': pw})[1]['token']
def pay(t, endpoint, body):
    st, c = call('POST', endpoint, t, body)
    assert st == 200, (st, c)
    st, p = call('POST', '/payments/verify', t, {'paymentId': c['paymentId'], 'orderId': c['orderId'], 'gatewayPaymentId': 'pay_sim_' + str(c['paymentId']), 'signature': 'simulated-success'})
    return st, p

admin = login('admin@marketplace4travel.com', 'Admin@1234')
sky = login('skyline@demo.m4t'); coastal = login('coastal@demo.m4t')

# refresher runs ~10s after boot
for _ in range(40):
    st, q = call('GET', '/admin/deals/quotes', admin)
    if q: break
    time.sleep(1)

st, provs = call('GET', '/admin/deals/providers', admin)
check('providers: SerpApi (needs key) + Simulated (active)', any(p['kind'] == 'SerpApi' and not p['usable'] for p in provs) and any(p['kind'] == 'Simulated' and p['usable'] for p in provs), provs)
st, q = call('GET', '/admin/deals/quotes', admin)
check('auto checks cached prices (simulated)', st == 200 and any(':flight:DEL-DXB' in x['key'] for x in q), [x['key'] for x in q])
st, ps = call('GET', '/price-service', sky)
check('skyline auto checks used plan free checks', st == 200 and ps['planChecksUsed'] > 0 and ps['spentThisMonth'] == 0, ps and {k: ps[k] for k in ('planChecksUsed', 'planFreeChecks', 'spentThisMonth')})

# make coastal pay: no free checks for Premium Plus
st, bs = call('GET', '/admin/deals/billing', admin)
bs['planFreeChecks']['PremiumPlus'] = 0
st, r = call('PUT', '/admin/deals/billing', admin, bs)
check('billing settings saved', st == 200, r)
inv = call('GET', '/inventory', coastal)[1]
taj = next(i for i in inv if i['category'] == 'Hotel' and not i['useRateCalendar'])
st, mc = call('GET', f"/inventory/{taj['id']}/market-check", coastal)
check('preview: not allowed (wallet empty)', st == 200 and mc['nextCheck'] and mc['nextCheck']['allowed'] is False, mc.get('nextCheck') if isinstance(mc, dict) else mc)
st, r = call('POST', f"/inventory/{taj['id']}/market-check", coastal, {})
check('check now refused with 402', st == 402, (st, r))

coastal_id = call('GET', '/auth/me', coastal)[1]['id'] if call('GET', '/auth/me', coastal)[0] == 200 else None
st, accts = call('GET', '/admin/deals/accounts', admin)
cid = next(a['userId'] for a in accts if a['agencyName'] == 'Coastal Holidays')
st, r = call('POST', f'/admin/deals/accounts/{cid}/adjust', admin, {'amount': 100, 'note': 'Welcome credit'})
check('admin credits ₹100', st == 200, r)
st, mc = call('POST', f"/inventory/{taj['id']}/market-check", coastal, {})
st2, ps = call('GET', '/price-service', coastal)
check('check now charged ₹3 from wallet', st == 200 and abs(ps['walletBalance'] - 97) < 0.01 and mc['quote'], (st, ps['walletBalance'], mc))

st, r = call('PUT', '/price-service/method', coastal, {'method': 'PayLater'})
st, mc = call('POST', f"/inventory/{taj['id']}/market-check", coastal, {})
ps = call('GET', '/price-service', coastal)[1]
check('pay later: ₹5 added to bill', st == 200 and abs(ps['outstanding'] - 5) < 0.01 and abs(ps['walletBalance'] - 97) < 0.01, ps and (ps['outstanding'], ps['walletBalance']))

st, r = call('POST', f"/inventory/{taj['id']}/feature", coastal, {'payWith': 'PayLater'})
ps = call('GET', '/price-service', coastal)[1]
check('featured on bill (₹699)', st == 200 and abs(ps['outstanding'] - 704) < 0.01, (st, r, ps['outstanding']))
st, pub = call('GET', '/deals/public?market=IN')
check('featured listing first in public deals', pub['deals'] and pub['deals'][0]['id'] == taj['id'] and pub['deals'][0]['isFeatured'], pub['deals'][:1])

st, p = pay(coastal, '/payments/bill-checkout', {'amount': 0})
ps = call('GET', '/price-service', coastal)[1]
check('bill paid online -> outstanding 0', st == 200 and ps['outstanding'] == 0, (st, p, ps['outstanding']))

st, p = pay(coastal, '/payments/wallet-checkout', {'amount': 500})
ps = call('GET', '/price-service', coastal)[1]
check('wallet top-up ₹500', st == 200 and abs(ps['walletBalance'] - 597) < 0.01, ps['walletBalance'])
st, r = call('POST', '/price-service/subscribe', coastal, {'payWith': 'Prepaid'})
ps = call('GET', '/price-service', coastal)[1]
check('subscription from wallet (₹499)', st == 200 and ps['method'] == 'Subscription' and abs(ps['walletBalance'] - 98) < 0.01, (r, ps['method'], ps['walletBalance']))
st, mc = call('POST', f"/inventory/{taj['id']}/market-check", coastal, {})
ps = call('GET', '/price-service', coastal)[1]
check('check covered by subscription', st == 200 and ps['subscriptionChecksUsed'] == 1 and abs(ps['walletBalance'] - 98) < 0.01, (mc.get('chargeMessage') if isinstance(mc, dict) else mc, ps['subscriptionChecksUsed']))

# pay-later limit
st, r = call('POST', f'/admin/deals/accounts/{cid}/adjust', admin, {'amount': 0, 'payLaterLimit': 4})
call('PUT', '/price-service/method', coastal, {'method': 'PayLater'})
st, r = call('POST', f"/inventory/{taj['id']}/feature", coastal, {'payWith': 'PayLater'})
check('pay-later limit enforced', st == 400 and 'limit' in r['message'], (st, r))

# billing off -> free
bs['enabled'] = False
call('PUT', '/admin/deals/billing', admin, bs)
st, mc = call('GET', f"/inventory/{taj['id']}/market-check", coastal)
check('billing off: next check free', mc['nextCheck']['amount'] == 0 and mc['nextCheck']['allowed'], mc['nextCheck'])
bs['enabled'] = True; bs['planFreeChecks']['PremiumPlus'] = 50
call('PUT', '/admin/deals/billing', admin, bs)

# custom provider via a public JSON API (FX rates) to prove the plug-in path
st, prov = call('POST', '/admin/deals/providers', admin, {'name': 'FX test API', 'kind': 'Custom', 'isActive': False, 'apiKey': None, 'clearKey': False,
    'costPerCall': 0, 'freeCallsPerMonth': 0, 'label': 'FX', 'categories': ['Hotel'], 'urlTemplate': 'https://api.frankfurter.app/latest?from={currency}&to=USD',
    'pricePath': 'rates.USD', 'carrierPath': 'base', 'linkPath': None, 'authHeader': None})
check('custom provider saved', st == 200 and prov['kind'] == 'Custom', prov)
st, t = call('POST', f"/admin/deals/providers/{prov['id']}/test", admin, {'inventoryId': taj['id']})
check('custom provider test parses JSON path', st == 200 and (t['price'] is not None or 'reach' in (t['error'] or '')), t)
print('   custom test ->', t and {k: t.get(k) for k in ('url', 'price', 'carrier', 'error')})
call('DELETE', f"/admin/deals/providers/{prov['id']}", admin)

st, r = call('POST', '/admin/deals/providers', admin, {'name': 'bad', 'kind': 'Custom', 'isActive': True, 'clearKey': False, 'costPerCall': 0, 'freeCallsPerMonth': 0,
    'categories': ['Hotel'], 'urlTemplate': 'http://insecure', 'pricePath': 'x'})
check('custom provider must be https', st == 400, r)
print('\nFAILURES:', ', '.join(fails) if fails else 'none')
