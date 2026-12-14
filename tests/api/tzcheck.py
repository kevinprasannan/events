"""Time zones across India, UAE and USA (owner, 23 Nov 2026): each agency has a time zone (default by market, changeable in My Profile);
texts written for an agency show times on its own clock with the zone's name."""
import json, sys, datetime, urllib.request as u, urllib.error
sys.stdout.reconfigure(encoding='utf-8')
B = 'http://127.0.0.1:5082/api'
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

admin = login('admin@eventgaruda.com', 'Admin@1234'); desert = login('desert@eventgaruda.com'); liberty = login('liberty@eventgaruda.com'); coastal = login('coastal@eventgaruda.com'); buyer = login('globe@eventgaruda.com')
z = lambda t: call('GET', '/account/timezone', t)[1]
check('default by market: India agency = India time', z(coastal)['timeZone'] == 'Asia/Kolkata' and z(coastal)['isDefault'])
check('default by market: UAE agency = Dubai time', z(desert)['timeZone'] == 'Asia/Dubai')
check('default by market: US agency = New York time', z(liberty)['timeZone'] == 'America/New_York')
st, r = call('PUT', '/account/timezone', liberty, {'timeZone': 'America/Los_Angeles'})
check('a US agency in California picks Pacific time', st == 200 and r['timeZone'] == 'America/Los_Angeles' and not r['isDefault'], r)
check('only zones from the list', call('PUT', '/account/timezone', liberty, {'timeZone': 'Mars/Base'})[0] == 400)

# A product request alert to UAE and US suppliers states the deadline on each one's clock.
call('PUT', '/admin/product-requests/settings', admin, {'enabled': True, 'fee': 0, 'feeByCategory': {}, 'expiryHours': 48, 'maxExpiryHours': 168, 'maxInTalks': 3, 'dailyCap': 10,
     'maxOpenByPlan': {'Basic': 5, 'BasicPlus': 5, 'Premium': 10, 'PremiumPlus': 15, 'PremiumPlusApi': 20}, 'minSupplierPlan': 'BasicPlus', 'maxQuoteHours': 168, 'blockedAgencyIds': []})
for t in (desert, liberty):
    call('PUT', '/product-requests/prefs', t, {'enabled': True, 'categories': ['Event'], 'places': [], 'canReceive': True, 'why': None})
day = (datetime.date.today() + datetime.timedelta(days=30)).isoformat()
st, pr = call('POST', '/product-requests', buyer, {'category': 'Event', 'title': 'Dubai concert, 3 tickets', 'details': None, 'origin': 'Mumbai', 'destination': 'Dubai', 'travelDate': day, 'endDate': None,
     'quantity': 1, 'adults': 2, 'children': 1, 'budget': None, 'budgetCurrency': None, 'fromInventoryId': None, 'fields': [], 'expiryHours': 24})
check('request raised', st == 200, (st, pr))
msg = lambda t: next((n['message'] for n in call('GET', '/notifications?take=20', t)[1]['items'] if n['type'] == 'preq.new'), '')
check('UAE supplier: deadline in Dubai time', 'Dubai time' in msg(desert), msg(desert))
check('US supplier (Pacific): deadline in PT', msg(liberty).rstrip('.').endswith('PT') or ' PT.' in msg(liberty), msg(liberty))
call('PUT', '/account/timezone', liberty, {'timeZone': ''})
check('empty = back to the market default', z(liberty)['timeZone'] == 'America/New_York' and z(liberty)['isDefault'])

# Payment follow-up still lists on the agency's own day.
st, pf = call('GET', '/payfollow?role=collect', coastal)
check('payments follow-up works on the agency day', st == 200, (st, pf if st != 200 else 'ok'))

print('\n' + ('ALL OK' if not fails else f'{len(fails)} FAILED: {fails}'))
sys.exit(1 if fails else 0)
