"""Status tabs + paging on My Trips / Sales / Cancellations (27 Nov 2026, phone design, phase 3).
GET /api/bookings keeps its old answer (a plain list, up to 500) when called without page / tab; with page (1-based), pageSize
(default 25, max 100) and tab (action / pending / confirmed / closed / all) it answers {items, total, page, pageSize, counts}.
Makes sure there are 30+ sales between Test Agency - Premium Plus API (seller) and Test Agency - Basic (handshake buyer) by booking the
"ALL - ... e-Visa" listings (Online = confirmed on credit, Offline = pending), so it changes the data a little; safe to run twice.
Run on a normally started API with sample data (Development): python tests/api/pagingcheck.py   (M4T_BASE=http://127.0.0.1:5111 for another copy)
"""
import json, os, sys, datetime as dt, urllib.request as u, urllib.error
sys.stdout.reconfigure(encoding='utf-8')
B = os.environ.get('M4T_BASE', 'http://127.0.0.1:5082').rstrip('/') + '/api'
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

seller = login('test.premiumplusapi@test.m4t'); buyer = login('test.basic@test.m4t'); other = login('test.premiumplus@test.m4t')

# ---- enough sales to page ----
st, old = call('GET', '/bookings?scope=sales', seller)
check('old call: a plain list as before', st == 200 and isinstance(old, list), st)
need = max(0, 32 - len(old))
if need:
    visas = [i for i in call('GET', '/marketplace?category=Visa&pageSize=50', buyer)[1]['items'] if i['title'].startswith('ALL') and i['seller']['agencyName'].startswith('Test Agency - Premium Plus API')]
    online = next(v for v in visas if v['bookingMode'] == 'Online'); offline = next((v for v in visas if v['bookingMode'] == 'Offline'), online)
    day = (dt.date.today() + dt.timedelta(days=20)).isoformat()
    made = 0
    for k in range(need):
        l = offline if k % 4 == 0 else online
        s, b = call('POST', '/bookings', buyer, {'inventoryId': l['id'], 'quantity': 1, 'travelDate': day, 'travellers': [{'name': f'Paging Test {k}', 'age': 30, 'gender': 'Male'}],
                                                  'customerName': f'Paging Test {k}', 'customerPhone': '+919876500000', 'rate': {'optionId': ''}})
        made += s == 200
        if s != 200 and k == 0: print('  booking refused:', b)
    check(f'made {need} bookings for paging', made == need, made)
    st, old = call('GET', '/bookings?scope=sales', seller)

# ---- paged ----
st, p1 = call('GET', '/bookings?scope=sales&page=1&pageSize=25', seller)
check('paged: 200 with items / total / page / pageSize / counts', st == 200 and isinstance(p1, dict) and {'items', 'total', 'page', 'pageSize', 'counts'} <= set(p1), p1 if st != 200 else list(p1))
check('paged: 25 items on page 1', len(p1['items']) == 25, len(p1['items']))
check('paged: total = the old list length', p1['total'] == len(old), (p1['total'], len(old)))
check('paged: same order as the old list', [b['id'] for b in p1['items']] == [b['id'] for b in old[:25]])
c = p1['counts']
check('counts: the five tabs', set(c) == {'action', 'pending', 'confirmed', 'closed', 'all'}, c)
check('counts: all = total, pending + confirmed + closed = all', c['all'] == p1['total'] and c['pending'] + c['confirmed'] + c['closed'] == c['all'], c)
st, p2 = call('GET', '/bookings?scope=sales&page=2&pageSize=25', seller)
check('page 2: the rest, no overlap', st == 200 and p2['page'] == 2 and len(p2['items']) == min(25, p1['total'] - 25) and not ({b['id'] for b in p1['items']} & {b['id'] for b in p2['items']}), (len(p2['items']), p1['total']))
st, big = call('GET', '/bookings?scope=sales&page=1&pageSize=5000', seller)
check('pageSize capped at 100', big['pageSize'] == 100 and len(big['items']) <= 100, big['pageSize'])

for tab, ok in [('pending', lambda b: b['status'] == 'Pending'), ('confirmed', lambda b: b['status'] == 'Confirmed'), ('closed', lambda b: b['status'] in ('Cancelled', 'Rejected'))]:
    st, r = call('GET', f'/bookings?scope=sales&tab={tab}&page=1&pageSize=100', seller)
    check(f'tab {tab}: only those bookings, total = its count', st == 200 and all(ok(b) for b in r['items']) and r['total'] == c[tab], (r['total'], c[tab]))
st, act = call('GET', '/bookings?scope=sales&tab=action&page=1&pageSize=100', seller)
check('tab action (seller): open requests, cancellation requests or confirmed without a ticket',
      st == 200 and act['total'] == c['action'] and all(b['status'] == 'Pending' or b['cancellationRequested'] or (b['status'] == 'Confirmed' and not b.get('fulfilledAt')) for b in act['items']), act['total'])
check('tab action (seller): has the new pending requests', any(b['status'] == 'Pending' for b in act['items']))
st, tabonly = call('GET', '/bookings?scope=sales&tab=pending', seller)
check('tab without page = page 1 of 25', st == 200 and tabonly['page'] == 1 and tabonly['pageSize'] == 25, tabonly if st != 200 else tabonly['page'])
st, stp = call('GET', '/bookings?scope=sales&status=Confirmed&page=1', seller)
check('status filter still works with paging', st == 200 and all(b['status'] == 'Confirmed' for b in stp['items']) and stp['counts']['pending'] == 0, stp['counts'])
q = old[0]['reference']
st, qp = call('GET', f'/bookings?scope=sales&q={q}&page=1', seller)
check('search with paging', st == 200 and qp['total'] == 1 and qp['items'][0]['reference'] == q, qp['total'])
st, qo = call('GET', f'/bookings?scope=sales&q={q}', seller)
check('search without paging: the old list', isinstance(qo, list) and len(qo) == 1)

# ---- buyer side ----
st, bt = call('GET', '/bookings?scope=trips&page=1&pageSize=10', buyer)
check('buyer trips paged: own purchases only', st == 200 and len(bt['items']) == 10 and all(not b['isSeller'] for b in bt['items']), bt['total'])
st, bold = call('GET', '/bookings?scope=trips', buyer)
check('buyer trips: total = the old list', bt['total'] == len(bold), (bt['total'], len(bold)))
st, bact = call('GET', '/bookings?scope=trips&tab=action&page=1&pageSize=100', buyer)
check('tab action (buyer): counter offers or payment asked for', st == 200 and all((b['status'] == 'Pending' and b.get('counterUnitPrice') is not None) or b.get('paymentStatus') == 'Requested' for b in bact['items']), [b['reference'] for b in bact['items']][:5])
for sc in ('upcoming', 'cancellations'):
    st, r = call('GET', f'/bookings?scope={sc}&page=1', buyer); st2, o = call('GET', f'/bookings?scope={sc}', buyer)
    check(f'{sc}: paged total = old list', st == 200 and r['total'] == len(o), (r.get('total') if isinstance(r, dict) else r, len(o)))

# ---- access ----
mine = {b['reference'] for b in old}
st, ot = call('GET', '/bookings?scope=sales&page=1&pageSize=100', other)
check("another agency's pages never show these sales", st == 200 and not (mine & {b['reference'] for b in ot['items']}), ot.get('total'))
st, _ = call('GET', '/bookings?scope=sales&page=1')
check('no login: 401', st == 401, st)

print('\nFAILURES: ' + (', '.join(fails) if fails else 'none'))
sys.exit(1 if fails else 0)
