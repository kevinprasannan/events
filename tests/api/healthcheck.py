"""Product health check (24 Nov 2026): agents' views and price checks are counted per listing (not the seller's own, not admins), requests and
bookings, a score and flags; view only for admin except the rare "take off sale" with a remark (the agency is told).
Run on fresh demo data: python tests/api/healthcheck.py
"""
import json, sys, time, urllib.request as u, urllib.error
sys.stdout.reconfigure(encoding='utf-8')
B = 'http://127.0.0.1:5082/api'
fails = []
def call(m, p, t=None, b=None):
    r = u.Request(B + p, method=m, data=json.dumps(b).encode() if b is not None else None, headers={'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + t} if t else {})})
    try:
        with u.urlopen(r, timeout=60) as res:
            body = res.read(); return res.status, json.loads(body) if body else None
    except urllib.error.HTTPError as e:
        body = e.read()
        try: return e.code, json.loads(body) if body else None
        except Exception: return e.code, body.decode()[:300]
def check(name, ok, info=None):
    print(('OK   ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {info}'))
    if not ok: fails.append(name)
def login(i, pw='Demo@1234'): return call('POST', '/auth/login', b={'identifier': i, 'password': pw})[1]['token']

admin, coastal, globe, buyer = login('admin@marketplace4travel.com', 'Admin@1234'), login('coastal@demo.m4t'), login('globe@demo.m4t'), login('buyer@demo.m4t')
goa = next(i for i in call('GET', '/inventory', coastal)[1] if i['title'].startswith('Goa Beach Escape'))
def row(id_):
    d = call('GET', '/admin/product-health?days=30', admin)[1]
    return d, next((r for r in d['rows'] if r['id'] == id_), None)

d0, r0 = row(goa['id'])
check('admin sees product health: score bands, flags, every listing', d0 and r0 and {'healthy', 'watch', 'poor', 'offSale'} <= set(d0['summary']) and len(d0['allFlags']) >= 10, d0 and d0['summary'])
check('agents cannot open it', call('GET', '/admin/product-health', globe)[0] == 403)

# Views and price checks by other agents are counted; the seller's own and admin's are not
for t in (globe, buyer, globe): call('GET', f"/marketplace/{goa['id']}", t)
call('GET', f"/marketplace/{goa['id']}", coastal)
call('GET', f"/marketplace/{goa['id']}", admin)
call('POST', '/marketplace/quote', globe, {'inventoryId': goa['id'], 'quantity': 2, 'travelDate': None, 'nights': None, 'rate': None})
time.sleep(35)  # counts are saved every 30 seconds
_, r1 = row(goa['id'])
check('3 views by other agents counted (not the seller, not admin)', r1['views'] - r0['views'] == 3, (r0['views'], r1['views']))
check('the price check counted', r1['quotes'] - r0['quotes'] == 1, (r0['quotes'], r1['quotes']))

# A request shows up
st, bk = call('POST', '/bookings', globe, {'inventoryId': goa['id'], 'quantity': 1, 'customerName': 'Health Check', 'customerPhone': '+91 98450 70707', 'payDirect': True,
                                            'travellers': [{'name': 'Health Check', 'age': 30, 'gender': 'Male'}], 'rate': None})
_, r2 = row(goa['id'])
check('the booking request counts, with look-to-book', st == 200 and r2['requests'] == r1['requests'] + 1 and r2['conversion'] is not None, (st, r2['requests'], r2['conversion']))
_, days = call('GET', f"/admin/product-health/{goa['id']}/days?days=7", admin)
check('day-by-day series for the chart', len(days) == 7 and days[-1]['views'] >= 3 and days[-1]['requests'] >= 1, days[-2:])

# Filters
d, _ = row(goa['id'])
flagged = [k for k, n in d['summary']['flags'].items() if n > 0]
if flagged:
    f = flagged[0]
    fd = call('GET', f'/admin/product-health?flag={f}', admin)[1]
    check(f'filter by flag ({f})', all(any(x['key'] == f for x in r['flags']) for r in fd['rows']) and len(fd['rows']) == d['summary']['flags'][f])
hd = call('GET', '/admin/product-health?band=Healthy&category=Holidays', admin)[1]
check('filter by band and product', all(r['band'] == 'Healthy' and r['category'] == 'Holidays' for r in hd['rows']))

# The rare action: take off sale with a remark; the agency is told
check('taking off sale needs a remark', call('PATCH', f"/admin/inventory/{goa['id']}/status", admin, {'status': 'Paused'})[0] == 400)
call('PATCH', f"/admin/inventory/{goa['id']}/status", admin, {'status': 'Paused', 'reason': 'Misleading photos'})
_, r3 = row(goa['id'])
n = call('GET', '/notifications', coastal)[1]; items = n.get('items', n) if isinstance(n, dict) else n
check('off sale: shown as "Off sale", the agency is told with the remark', r3['band'] == 'Off sale' and any('Misleading photos' in (x.get('message') or '') for x in items), r3['band'])
call('PATCH', f"/admin/inventory/{goa['id']}/status", admin, {'status': 'Active'})

print('\n' + ('ALL OK' if not fails else f'{len(fails)} FAILED: {fails}'))
sys.exit(1 if fails else 0)
