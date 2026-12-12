"""Supplier APIs: a seller connects their own supplier account (the simulated JCP-style supplier on test servers), handshake buyers see the
live fares at their price and book instantly on credit; open connections show to every agent as requests; admin switches, blocks, suspend,
look-to-book daily caps; fare seal can't be tampered with. Run on fresh demo data (bash tests/run-suites.sh supplierapicheck)."""
import json, sys, datetime, urllib.request as u, urllib.error
sys.stdout.reconfigure(encoding='utf-8')
B = 'http://127.0.0.1:5082/api'
fails = []
def call(m, p, t=None, b=None):
    h = {'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + t} if t else {})}
    r = u.Request(B + p, method=m, data=json.dumps(b).encode() if b is not None else None, headers=h)
    try:
        with u.urlopen(r, timeout=90) as res:
            body = res.read(); return res.status, (json.loads(body) if body else None)
    except urllib.error.HTTPError as e:
        body = e.read()
        try: return e.code, json.loads(body) if body else None
        except Exception: return e.code, body.decode()[:300]
def check(name, ok, info=None):
    print(('OK   ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {info}'))
    if not ok: fails.append(name)
def login(i, pw='Demo@1234'): return call('POST', '/auth/login', b={'identifier': i, 'password': pw})[1]['token']

skyline = login('skyline@demo.m4t'); buyer = login('buyer@demo.m4t'); globe = login('globe@demo.m4t'); admin = login('admin@marketplace4travel.com', 'Admin@1234')
citytours = login('citytours@demo.m4t')
date = (datetime.date.today() + datetime.timedelta(days=20)).isoformat()

def settings(**kw):
    s = call('GET', '/admin/supplier-apis/settings', admin)[1]
    s.update(kw)
    st, r = call('PUT', '/admin/supplier-apis/settings', admin, s)
    assert st == 200, (st, r)
    return r
def search(t, adults=1, children=0, infants=0, frm='DEL', to='BOM'):
    st, r = call('POST', '/flights/search', t, {'tripType': 'OneWay', 'legs': [{'from': frm, 'to': to, 'date': date}], 'adults': adults, 'children': children, 'infants': infants, 'cabin': 'Economy'})
    assert st == 200, (st, r)
    return [o for f in r['legs'][0]['flights'] for o in f['offers'] if o['offerId'].startswith('sapi:')], r

# ---- Seller side ----
av = call('GET', '/supplier-apis/availability', skyline)[1]
check('admin types: JCP and the simulated supplier are on for sellers', {'JCP', 'SIMULATED'} <= {t['code'] for t in av['types']} and av['allowed'], av)
cav = call('GET', '/supplier-apis/availability', citytours)[1]
check('Basic Plus seller may not connect (minimum plan Premium)', not cav['allowed'] and 'plan' in (cav['reason'] or ''), cav)
check('… and the server refuses it', call('POST', '/supplier-apis', citytours, {'type': 'SIMULATED', 'name': 'x'})[0] == 403)
st, e = call('POST', '/supplier-apis', skyline, {'type': 'JCP', 'name': 'JCP', 'login': 'someone'})
check('JCP needs a password and the registered IP', st == 400, (st, e))
st, j = call('POST', '/supplier-apis', skyline, {'type': 'JCP', 'name': 'JCP offline', 'login': 'agent', 'secret': 'x', 'ipAddress': '10.0.0.1', 'mode': 'Instant'})
check('JCP booking is not integrated: saved as offline (request) even when Instant is chosen', st == 200 and j['mode'] == 'Request', (st, j and j.get('mode')))
jt = next(t for t in av['types'] if t['code'] == 'JCP')
check('JCP type says it cannot book (the simulated supplier can)', jt['canBook'] is False and next(t for t in av['types'] if t['code'] == 'SIMULATED')['canBook'] is True, av['types'])
call('DELETE', f"/supplier-apis/{j['id']}", skyline)
st, c = call('POST', '/supplier-apis', skyline, {'type': 'SIMULATED', 'name': 'Series test', 'mode': 'Instant', 'audience': 'Handshake',
                                                  'handshakeMarkupType': 'Fixed', 'handshakeMarkup': 100, 'openMarkupType': 'Percent', 'openMarkup': 10})
check('seller connects the simulated supplier (instant, handshake buyers)', st == 200 and c['status'] == 'Live' and c['mode'] == 'Instant', (st, c))
cid = c['id']
st, tr = call('POST', f'/supplier-apis/{cid}/test', skyline, {'from': 'DEL', 'to': 'BOM', 'date': date})
check('"Test" searches with the account', st == 200 and tr['ok'] and tr['flights'] > 0 and tr['cheapest'] > 0, (st, tr))
mine = call('GET', '/inventory', skyline)[1]
check('the hidden listing is not in My Inventory', not any(i['title'].startswith('Live fares:') for i in mine), [i['title'] for i in mine if 'Live' in i['title']])

# ---- Handshake buyer sees live fares at the handshake price, instant on credit ----
offers, raw = search(buyer)
check('handshake buyer sees the live fares in flight search', len(offers) > 0, raw.get('message'))
o = offers[0] if offers else {}
check('offer: sold by Skyline, instant (online), live fare label, seats left', o.get('sellerName') == 'Skyline Air Consolidators' and o.get('instant') and o.get('how') == 'Online'
      and 'Live fare' in o.get('label', '') and o.get('seatsLeft') is not None, o)
st, tr1 = call('POST', f'/supplier-apis/{cid}/test', skyline, {'from': 'DEL', 'to': 'BOM', 'date': date})
# price: net + seller's handshake markup (100) + this handshake's own markup (read from the handshake itself)
hs = next(x for x in call('GET', '/connections', buyer)[1] if 'Skyline' in json.dumps(x))
extra = (tr1['cheapest'] + 100) * hs['markupValue'] / 100 if hs['markupType'] == 'Percent' else hs['markupValue']
check('price = supplier fare + seller handshake markup 100 + the handshake markup', o and abs(min(x['price'] for x in offers) - (tr1['cheapest'] + 100 + extra)) < 1,
      (min(x['price'] for x in offers) if offers else None, tr1['cheapest'], hs['markupType'], hs['markupValue']))
check('agency with only a pending handshake sees nothing (handshake-only connection)', search(globe)[0] == [])
check('the seller sees their own fares (own price)', len(search(skyline)[0]) > 0)

# ---- Booking on credit: confirmed at once, ticket to issue, fare details for the seller ----
cheap = min(offers, key=lambda x: x['price'])
book = {'legs': [{'offerId': cheap['offerId'], 'date': date}], 'adults': 1, 'children': 0, 'infants': 0, 'travellers': [{'name': 'Api Traveller'}],
        'customerName': 'Api Traveller', 'customerPhone': '9000000881', 'notes': None, 'payOnCredit': True}
st, res = call('POST', '/flights/book', buyer, book)
check('handshake buyer books on credit: confirmed at once', st == 200 and res[0]['kind'] == 'booking' and res[0]['status'] == 'Confirmed', (st, res))
ref = res[0]['reference'] if st == 200 else None
bks = call('GET', f'/bookings?scope=sales&q={ref}', skyline)[1] if ref else []
bk = bks[0] if bks else {}
check('seller sees the sale with the supplier fare details (flight, class, fare id)', bk and 'Supplier API: SIMULATED' in (bk.get('serviceDetails') or '') and 'fare id' in bk.get('serviceDetails', ''), bk.get('serviceDetails'))
check('booking total = the price shown', bk and abs(bk['totalAmount'] - cheap['price']) < 1, (bk.get('totalAmount'), cheap['price']))
todo = call('GET', '/todo', skyline)[1]
check('seller To-do: add the ticket / PNR', any(i['key'] == f"ticket:{bk.get('id')}" for i in todo['items']), [i['key'] for i in todo['items']][:8])
check('the same offer id can\'t be used by another agency', call('POST', '/flights/book', globe, book)[0] in (400, 403))
bad = dict(book, legs=[{'offerId': 'sapi:not-a-real-seal', 'date': date}])
check('a made-up offer id is refused', call('POST', '/flights/book', buyer, bad)[0] == 400)
st, e = call('POST', '/flights/book', buyer, dict(book, adults=2, travellers=[{'name': 'A'}, {'name': 'B'}]))
check('passenger count must match the search', st == 400 and 'passengers' in (e or {}).get('message', ''), (st, e))

# Party pricing: 2 adults + 1 child + 1 infant.
po, _ = search(buyer, 2, 1, 1)
p0 = min(po, key=lambda x: x['price']) if po else None
check('party search: total = unit × seats (infant included in the unit price)', p0 and abs(p0['total'] - p0['price'] * 3) < 1, p0)

# ---- Open to all agents: request at the Open price ----
st, c2 = call('PUT', f'/supplier-apis/{cid}', skyline, {'type': 'SIMULATED', 'name': 'Series test', 'mode': 'Instant', 'audience': 'Open',
                                                        'handshakeMarkupType': 'Fixed', 'handshakeMarkup': 100, 'openMarkupType': 'Percent', 'openMarkup': 10})
check('seller opens the fares to all agents', st == 200 and c2['audience'] == 'Open', (st, c2))
go, _ = search(globe)
check('agent without a handshake now sees them as a request (not instant)', len(go) > 0 and not go[0]['instant'] and go[0]['how'] == 'Request', go[:1])
gcheap = min(go, key=lambda x: x['price']) if go else None
st, tr2 = call('POST', f'/supplier-apis/{cid}/test', skyline, {'from': 'DEL', 'to': 'BOM', 'date': date})
check('open price = supplier fare + 10%', gcheap and abs(gcheap['price'] - round(tr2['cheapest'] * 1.10, 2)) < 1, (gcheap and gcheap['price'], tr2['cheapest']))
st, gres = call('POST', '/flights/book', globe, dict(book, legs=[{'offerId': gcheap['offerId'], 'date': date}], payOnCredit=False))
check('open agent\'s booking is a request to the seller', st == 200 and gres[0]['status'] == 'Pending', (st, gres))

# ---- Look-to-book: daily cap for agents without a handshake ----
settings(openDailySearches=1)
first, _ = search(getaways := login('getaways@demo.m4t'))
second, _ = search(getaways)
check('daily cap: an open agent\'s first search shows API fares, the next one doesn\'t', len(first) > 0 and second == [], (len(first), len(second)))
check('handshake buyer is not held by the open cap', len(search(buyer)[0]) > 0)
settings(openDailySearches=30)

# ---- Admin control ----
me_ids = {x['id']: x for x in call('GET', '/admin/users?pageSize=200', admin)[1]['items']}
buyer_id = next(i for i, x in me_ids.items() if x['email'] == 'buyer@demo.m4t'); sky_id = next(i for i, x in me_ids.items() if x['email'] == 'skyline@demo.m4t')
st, _ = call('POST', f'/admin/supplier-apis/connections/{cid}/suspend', admin, {'suspend': True, 'note': ''})
check('suspend needs a reason', st == 400)
call('POST', f'/admin/supplier-apis/connections/{cid}/suspend', admin, {'suspend': True, 'note': 'Fares misreported'})
check('suspended connection: no fares', search(buyer)[0] == [])
conn_now = call('GET', '/supplier-apis', skyline)[1][0]
nts = call('GET', '/notifications?take=5', skyline)[1]['items']
check('seller sees "Suspended" with the reason, and an alert', conn_now['adminSuspended'] and conn_now['adminNote'] == 'Fares misreported' and any(n['title'] == 'Supplier API suspended' for n in nts), conn_now['status'])
call('POST', f'/admin/supplier-apis/connections/{cid}/suspend', admin, {'suspend': False, 'note': None})
check('resumed: fares back', len(search(buyer)[0]) > 0)
s0 = settings(blockedAgencyIds=[buyer_id])
check('blocked buyer agency sees no API fares', search(buyer)[0] == [])
settings(blockedAgencyIds=[sky_id])
check('blocked seller: their connection stops', search(buyer)[0] == [] and call('GET', '/supplier-apis', skyline)[1][0]['status'].startswith('Agency blocked'))
settings(blockedAgencyIds=[])
types = [dict(t, enabled=False) if t['code'] == 'SIMULATED' else t for t in s0['types']]
settings(types=types)
check('API type switched off: no fares, seller sees why', search(buyer)[0] == [] and 'switched off' in call('GET', '/supplier-apis', skyline)[1][0]['status'])
settings(types=[dict(t, enabled=True) for t in types])
settings(enabled=False)
check('feature switched off: no fares', search(buyer)[0] == [])
settings(enabled=True)
ad = call('GET', '/admin/supplier-apis/connections', admin)[1]
check('admin sees every connection with seller, use and bookings', any(x['id'] == cid and x['seller'] == 'Skyline Air Consolidators' and x['bookings'] >= 2 and x['searches'] > 0 for x in ad), ad[:1])
check('agencies can\'t open the admin endpoints', call('GET', '/admin/supplier-apis/settings', skyline)[0] == 403)

# ---- Remove ----
check('seller removes the connection', call('DELETE', f'/supplier-apis/{cid}', skyline)[0] == 204 and search(buyer)[0] == [])
check('bookings stay after removing', len(call('GET', f'/bookings?scope=sales&q={ref}', skyline)[1]) == 1)

print('\n' + ('ALL OK' if not fails else f'{len(fails)} FAILED: {fails}'))
sys.exit(1 if fails else 0)
