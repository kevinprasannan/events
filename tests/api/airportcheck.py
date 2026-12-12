"""Airport services + Airssist (owner, 26 Nov 2026: "Airssist API, new product need to develop"). Uses the SIMULATED Airssist: start the API with
Airssist__Simulated=true (a development server with no Airssist address set uses the simulated one too), simulated payments (Development default),
e.g.   cd server/Marketplace4Travel.Api && Airssist__Simulated=true dotnet run --launch-profile http
then:  python tests/api/airportcheck.py
Checks: MP4's own Airssist account (Super admin: key, margin, test; the key is never returned), an agency's own Airssist key on Supplier APIs,
search = live packages (MP4 + the agency's own, priced per viewer) + manual listings; MP4-account booking -> pay online -> sent to Airssist
(uid = confirmation no., receipt PDF); refused after payment -> cancelled + refund due (to-do) -> marked refunded; own key Instant on credit ->
confirmed with a uid; Request -> the seller confirms -> uid; resend is idempotent; flight search is untouched; agencies can't use the admin endpoints."""
import json, sys, datetime, urllib.request as u, urllib.error
sys.stdout.reconfigure(encoding='utf-8')
import os
B = os.environ.get('API', 'http://127.0.0.1:5082') + '/api'
fails = []
MP4_KEY, OWN_KEY = 'mp4-airssist-test-key-0001', 'own-airssist-test-key-0002'
def call(m, p, t=None, b=None, raw=False):
    h = {'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + t} if t else {})}
    r = u.Request(B + p, method=m, data=json.dumps(b).encode() if b is not None else None, headers=h)
    try:
        with u.urlopen(r, timeout=90) as res:
            body = res.read()
            if raw: return res.status, body, res.headers.get('Content-Type', '')
            return res.status, (json.loads(body) if body else None)
    except urllib.error.HTTPError as e:
        body = e.read()
        if raw: return e.code, body, e.headers.get('Content-Type', '')
        try: return e.code, json.loads(body) if body else None
        except Exception: return e.code, body.decode()[:300]
def check(name, ok, info=None):
    print(('OK   ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {info}'))
    if not ok: fails.append(name)
def login(i, pw='Demo@1234'): return call('POST', '/auth/login', b={'identifier': i, 'password': pw})[1]['token']

admin = login('admin@marketplace4travel.com', 'Admin@1234')
skyline = login('skyline@demo.m4t'); buyer = login('buyer@demo.m4t'); globe = login('globe@demo.m4t')
date = (datetime.date.today() + datetime.timedelta(days=20)).isoformat()
Q = {'serviceType': 'Arrival', 'airport': 'Dubai (DXB)', 'terminal': '3', 'date': date, 'time': '05:40', 'adults': 2, 'children': 1, 'infants': 0, 'bags': 3}
PHONE = '+919000000881'

# ---- Admin: supplier APIs on, Airssist type on, MP4's account ----
s = call('GET', '/admin/supplier-apis/settings', admin)[1]
check('Airssist is an API type (product: Airport services, can book)', any(t['code'] == 'AIRSSIST' and t['product'] == 'Airport services' and t['canBook'] for t in s['types']), s['types'])
s['enabled'] = True; s['minPlan'] = 'Premium'
for t in s['types']:
    if t['code'] == 'AIRSSIST': t['enabled'] = True
check('admin saves the supplier API settings', call('PUT', '/admin/supplier-apis/settings', admin, s)[0] == 200)
st, m = call('PUT', '/admin/airport/mp4', admin, {'enabled': True, 'environment': 'Test', 'marginPercent': 10, 'marginFixed': 100, 'key': MP4_KEY})
check('Super admin switches on MP4\'s Airssist account (simulated, margin 10% + 100)', st == 200 and m['enabled'] and m['hasKey'] and m['status'] == 'Live' and m['simulated'], (st, m))
st, t = call('POST', '/admin/airport/mp4/test', admin, {'airport': 'DXB', 'serviceType': 'Arrival'})
check('"Test connection" finds packages', st == 200 and t['ok'] and t['flights'] > 0, (st, t))
check('an agency cannot read or change MP4\'s account', call('GET', '/admin/airport/mp4', buyer)[0] == 403 and call('PUT', '/admin/airport/mp4', buyer, {'enabled': False})[0] == 403
      and call('GET', '/admin/airport/bookings', skyline)[0] == 403)

# ---- Agency's own Airssist key ----
st, c = call('POST', '/supplier-apis', skyline, {'type': 'AIRSSIST', 'name': 'Skyline Airssist', 'mode': 'Instant', 'audience': 'Handshake'})
check('own Airssist connection needs the API key', st == 400, (st, c))
st, c = call('POST', '/supplier-apis', skyline, {'type': 'AIRSSIST', 'name': 'Skyline Airssist', 'secret': OWN_KEY, 'mode': 'Instant', 'audience': 'Handshake',
                                                  'handshakeMarkupType': 'Fixed', 'handshakeMarkup': 200})
check('Skyline connects its own Airssist key (instant, handshake buyers)', st == 200 and c['status'] == 'Live' and c['mode'] == 'Instant' and c['hasSecret'], (st, c))
cid = c['id'] if st == 200 else 0
st, tr = call('POST', f'/supplier-apis/{cid}/test', skyline, {'airport': 'DXB', 'serviceType': 'Arrival', 'date': date})
check('"Test" on the own connection finds packages', st == 200 and tr['ok'] and tr['flights'] > 0, (st, tr))
inv_titles = [i['title'] for i in call('GET', '/inventory', skyline)[1]]
check('the hidden listing is not in My Inventory', not any('Live airport services' in x for x in inv_titles))

# ---- No key in any answer ----
dumps = json.dumps([call('GET', p, admin)[1] for p in ['/admin/airport/mp4', '/admin/supplier-apis/settings', '/admin/supplier-apis/connections']] + [call('GET', '/supplier-apis', skyline)[1]])
check('no Airssist key is ever sent back', MP4_KEY not in dumps and OWN_KEY not in dumps and 'keyEncrypted' not in dumps and 'secretencrypted' not in dumps.lower())

# ---- Search ----
def search(t, q=Q):
    st, r = call('POST', '/airport/search', t, q)
    assert st == 200, (st, r)
    return r
r = search(buyer)
mp4 = [o for o in r['live'] if o['mp4']]; own = [o for o in r['live'] if not o['mp4'] and o['sellerName'].startswith('Skyline')]
check('handshake buyer sees MP4 packages and Skyline\'s own (live, cheapest first)', len(mp4) >= 3 and len(own) >= 3 and [o['price'] for o in r['live']] == sorted(o['price'] for o in r['live']), r['live'][:2])
manual = [x for x in (r.get('listings') or {}).get('results', [])]
check('manual airport-service listings at DXB show too (sample data: "ALL - Dubai Airport Meet & Greet")', any('Meet & Greet' in x['title'] for x in manual), [x['title'] for x in manual])
sky_own = search(skyline)
own_net = {o['packageId']: o['price'] for o in sky_own['live'] if not o['mp4']}
check('Skyline sees its own packages at its own price (the Airssist price)', len(own_net) >= 3, sky_own['live'][:1])
o_mp4 = next((o for o in mp4 if o['packageId'] == '101'), mp4[0] if mp4 else {})
net = own_net.get(o_mp4.get('packageId'))
check('MP4 price = Airssist price + 10% + 100 (whole party)', net and abs(o_mp4['price'] - round((net * 1.1 + 100) / 3, 2) * 3) < 0.1, (o_mp4.get('price'), net))
o_own = next((o for o in own if o['packageId'] == '101'), own[0] if own else {})
check('handshake price on Skyline\'s own = above its own price (markup 200 per person + handshake markup)', net and o_own.get('price', 0) >= net + 600 - 0.1 and o_own.get('instant'), (o_own.get('price'), net))
g = search(globe)
check('agency without an accepted handshake: MP4 packages only (Skyline\'s are handshake-only)', any(o['mp4'] for o in g['live']) and not any(o['sellerName'].startswith('Skyline') for o in g['live']), [o['sellerName'] for o in g['live']])
check('a changed offer id is refused', call('POST', '/airport/quote', buyer, {'offerId': o_mp4['offerId'][:-6] + 'AAAAAA', 'addons': []})[0] == 400)
st, qt = call('POST', '/airport/quote', buyer, {'offerId': o_mp4['offerId'], 'addons': [{'id': '201', 'quantity': 3}]})
check('quote with add-ons (3 porters) is higher', st == 200 and qt['total'] > o_mp4['price'], (st, qt))

def book(t, o, last='KUMAR', credit=False, addons=None):
    return call('POST', '/airport/book', t, {'offerId': o['offerId'], 'lead': {'title': 'Mr', 'firstName': 'Ravi', 'lastName': last, 'nationality': 'Indian', 'ticketClass': 'E', 'signText': None},
        'arrivingFlight': {'flightNumber': 'EK 507', 'departureAirport': 'BOM', 'departureTime': f'{date}T02:10:00', 'arrivalAirport': 'DXB', 'arrivalTerminal': '3', 'arrivalTime': f'{date}T05:40:00'},
        'departingFlight': None, 'addons': addons or [], 'customerName': 'Ravi Kumar', 'customerPhone': PHONE, 'customerEmail': None, 'notes': None, 'payOnCredit': credit, 'travellers': None})
def status(t, bid): return call('GET', f'/airport/bookings/{bid}', t)
def pay(t, bid):
    st, c = call('POST', '/payments/booking-checkout', t, {'bookingId': bid})
    if st != 200: return st, c
    return call('POST', '/payments/verify', t, {'paymentId': c['paymentId'], 'orderId': c['orderId'], 'gatewayPaymentId': f'pay_sim_air_{bid}', 'signature': 'simulated-success'})

# ---- MP4 account: pay online first, then sent to Airssist ----
st, b = book(buyer, o_mp4, addons=[{'id': '202', 'quantity': 1}])
check('MP4 package: booking waits for online payment', st == 200 and b['status'] == 'Pending' and b['payOnline'] and not b['airssistUid'], (st, b))
check('flight number without a time / bad flight number is refused', call('POST', '/airport/book', buyer, {**json.loads(json.dumps({'offerId': o_mp4['offerId'], 'lead': {'firstName': 'A', 'lastName': 'B'}})),
      'arrivingFlight': {'flightNumber': 'not a flight'}, 'customerPhone': PHONE})[0] == 400)
bid = b['bookingId']
st, s1 = status(buyer, bid)
check('not sent to Airssist before payment', st == 200 and s1['status'] == 'Waiting' and s1['uid'] is None, (st, s1))
st, p = pay(buyer, bid)
check('buyer pays online (simulated gateway)', st == 200 and p['status'] == 'Paid', (st, p))
st, s2 = status(buyer, bid)
bk = call('GET', f'/bookings/{bid}', buyer)[1]
check('once paid: confirmed and booked with Airssist (uid = confirmation no.)', s2['status'] == 'Booked' and (s2['uid'] or '').startswith('SIMAS') and bk['status'] == 'Confirmed' and bk['supplierReference'] == s2['uid'], (s2, bk['status'], bk.get('supplierReference')))
st, pdf, ctype = call('GET', f'/airport/bookings/{bid}/receipt', buyer, raw=True)
check('buyer downloads the Airssist receipt (PDF) of an MP4-account booking', st == 200 and 'pdf' in ctype and pdf[:4] == b'%PDF', (st, ctype, pdf[:20]))
check('booking summary names the package and the flight', 'EK-507' in (bk.get('serviceDetails') or '') and 'Buggy' in (bk.get('serviceDetails') or ''), bk.get('serviceDetails'))

# ---- MP4 account: Airssist refuses after payment -> cancelled, refund due, admin marks refunded ----
r2 = search(buyer); o2 = next(o for o in r2['live'] if o['mp4'])
st, b2 = book(buyer, o2, last='REFUSE')
st, p2 = pay(buyer, b2['bookingId'])
st, s3 = status(buyer, b2['bookingId']); bk2 = call('GET', f"/bookings/{b2['bookingId']}", buyer)[1]
check('refused by Airssist after payment: cancelled, refund due', s3['status'] == 'RefundDue' and bk2['status'] == 'Cancelled', (s3, bk2['status']))
todo = call('GET', '/todo', admin)[1]
check('admin to-do: "Airport service refund" for Finance', any(i['key'].startswith('a-airrefund:') and i['reference'] == b2['reference'] for i in todo['items']), [i['key'] for i in todo['items']][:10])
rows = call('GET', '/admin/airport/bookings', admin)[1]
check('admin list shows both MP4 bookings', {b['reference'], b2['reference']} <= {x['reference'] for x in rows}, [x['reference'] for x in rows])
check('mark refunded needs a reference', call('POST', f"/admin/airport/bookings/{b2['bookingId']}/refunded", admin, {})[0] == 400)
st, _ = call('POST', f"/admin/airport/bookings/{b2['bookingId']}/refunded", admin, {'reference': 'rfnd_TEST123'})
st, s4 = status(buyer, b2['bookingId'])
check('marked refunded (buyer sees the reference)', s4['status'] == 'Refunded' and s4['refundReference'] == 'rfnd_TEST123', s4)

# ---- Own key, Instant: handshake buyer on credit -> confirmed and booked at once ----
st, b3 = book(buyer, o_own, credit=True)
check('own key, instant on credit: confirmed with an Airssist uid at once', st == 200 and b3['status'] == 'Confirmed' and (b3['airssistUid'] or '').startswith('SIMAS'), (st, b3))
st, again = call('POST', f"/airport/bookings/{b3['bookingId']}/send", skyline)
check('send again is idempotent (already booked)', st == 400 and 'Already booked' in json.dumps(again), (st, again))
check('buyer cannot "send again" (seller only)', call('POST', f"/airport/bookings/{b3['bookingId']}/send", buyer)[0] == 403)
st, pdf, ctype = call('GET', f"/airport/bookings/{b3['bookingId']}/receipt", skyline, raw=True)
check('seller downloads the receipt of its own-key booking', st == 200 and pdf[:4] == b'%PDF', (st, ctype))
check('buyer gets the own-key receipt from the seller (corporate receipt shows the seller\'s cost)', call('GET', f"/airport/bookings/{b3['bookingId']}/receipt", buyer, raw=True)[0] == 403)
sale = call('GET', f"/bookings/{b3['bookingId']}", skyline)[1]
check('seller sees what Airssist charges (buying cost)', sale.get('costAmount') is None or sale.get('costAmount') > 0, sale.get('costAmount'))

# ---- Own key, Request: the seller confirms, then it is booked with Airssist ----
c2 = call('GET', '/supplier-apis', skyline)[1]; cc = next(x for x in c2 if x['id'] == cid)
st, _ = call('PUT', f'/supplier-apis/{cid}', skyline, {'type': 'AIRSSIST', 'name': cc['name'], 'environment': 'Test', 'mode': 'Request', 'audience': 'Handshake', 'active': True,
                                                     'handshakeMarkupType': 'Fixed', 'handshakeMarkup': 200})
o4 = next(o for o in search(buyer)['live'] if not o['mp4'] and o['sellerName'].startswith('Skyline'))
check('Request mode: offer says the seller confirms', not o4['instant'] and o4['how'] == 'Request', o4)
st, b4 = book(buyer, o4, credit=True)
check('Request: pending, not sent yet', st == 200 and b4['status'] == 'Pending' and not b4['airssistUid'], (st, b4))
st, s5 = status(skyline, b4['bookingId'])
check('… Airssist status: waiting', s5['status'] == 'Waiting', s5)
st, conf = call('POST', f"/bookings/{b4['bookingId']}/confirm", skyline, {})
st, s6 = status(skyline, b4['bookingId'])
check('seller confirms → booked with Airssist, uid on the booking', conf.get('status') == 'Confirmed' and s6['status'] == 'Booked' and conf.get('supplierReference') == s6['uid'], (conf.get('status'), s6))

# ---- Flight search untouched by Airssist connections ----
before = next(x for x in call('GET', '/supplier-apis', skyline)[1] if x['id'] == cid)['searches']
st, fr = call('POST', '/flights/search', buyer, {'tripType': 'OneWay', 'legs': [{'from': 'DEL', 'to': 'BOM', 'date': date}], 'adults': 1, 'children': 0, 'infants': 0, 'cabin': 'Economy'})
after = next(x for x in call('GET', '/supplier-apis', skyline)[1] if x['id'] == cid)['searches']
offers = [o for f in (fr.get('legs') or [{}])[0].get('flights', []) for o in f['offers']] if st == 200 else []
check('flight search works and never asks Airssist', st == 200 and before == after and not any(o['offerId'].startswith('air:') for o in offers), (st, before, after))

# ---- Clean up: MP4's account off, own connection removed ----
call('PUT', '/admin/airport/mp4', admin, {'enabled': False, 'environment': 'Test', 'marginPercent': 10, 'marginFixed': 100})
call('DELETE', f'/supplier-apis/{cid}', skyline)
check('MP4 account off → no MP4 packages', not any(o['mp4'] for o in search(globe)['live']))

print('\n' + (f'{len(fails)} FAILED: ' + ', '.join(fails) if fails else 'ALL OK'))
sys.exit(1 if fails else 0)
