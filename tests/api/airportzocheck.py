"""Airportzo, the second live airport-services supplier (owner, 27 Nov 2026: "it's another airport services"; "Don't book the ticket").
Uses the SIMULATED Airportzo (never the real server): start the API with Airportzo__Simulated=true, Airssist__Simulated=true and
Payments__Provider=Simulated, e.g.
   cd server/Marketplace4Travel.Api && Airportzo__Simulated=true Airssist__Simulated=true Payments__Provider=Simulated dotnet run --launch-profile http
then:  python tests/api/airportzocheck.py          (API=http://127.0.0.1:5106 for another copy)
Checks: the AIRPORTZO type (off by default, address from their documents); MP4's Airportzo account (off by default; Super admin: login, margin,
test; never sent back); an agency's own Airportzo login; search mixes Airportzo + Airssist packages (cheapest first, labelled) and needs the flight
details for Airportzo; prices at the buyer's level and MP4's margin; the e-ticket upload (required) and the public link (unknown token = 404);
MP4 account: paid online first, then sent (booking number = confirmation no.); REFUSE after payment -> cancelled + refund due -> marked refunded;
own login Instant on credit -> booked at once; Request -> booked when the seller confirms; sent once only; Check status (policy); the seller's
cancellation cancels it with Airportzo (fee / refund recorded); admin Cancel & refund on a booked MP4 booking; agencies can't use admin endpoints."""
import json, sys, os, datetime, urllib.request as u, urllib.error, uuid
sys.stdout.reconfigure(encoding='utf-8')
B = os.environ.get('API', 'http://127.0.0.1:5082') + '/api'
fails = []
MP4_USER, MP4_PASS, OWN_USER, OWN_PASS = 'mp4-azo-user', 'mp4-azo-pass-SECRET-1', 'sky-azo-user', 'sky-azo-pass-SECRET-2'

def call(m, p, t=None, b=None, raw=False, files=None):
    h = {**({'Authorization': 'Bearer ' + t} if t else {})}
    data = None
    if files:
        bd = uuid.uuid4().hex
        name, content, ctype = files
        data = (f'--{bd}\r\nContent-Disposition: form-data; name="file"; filename="{name}"\r\nContent-Type: {ctype}\r\n\r\n').encode() + content + f'\r\n--{bd}--\r\n'.encode()
        h['Content-Type'] = f'multipart/form-data; boundary={bd}'
    elif b is not None:
        data = json.dumps(b).encode(); h['Content-Type'] = 'application/json'
    r = u.Request(B + p, method=m, data=data, headers=h)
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

PDF = b'%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Kids [] /Count 0 >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n'
admin = login('admin@marketplace4travel.com', 'Admin@1234')
skyline = login('skyline@demo.m4t'); buyer = login('buyer@demo.m4t'); globe = login('globe@demo.m4t')
date = (datetime.date.today() + datetime.timedelta(days=20)).isoformat()
Q = {'serviceType': 'Arrival', 'airport': 'Delhi (DEL)', 'terminal': '1', 'date': date, 'time': '12:10', 'adults': 2, 'children': 1, 'infants': 1, 'bags': 2,
     'flightNumber': '6E 368', 'otherAirport': 'BOM'}
PHONE = '+919000000882'

# ---- Admin: the type and MP4's account start OFF ----
s = call('GET', '/admin/supplier-apis/settings', admin)[1]
t0 = next((t for t in s['types'] if t['code'] == 'AIRPORTZO'), None)
check('AIRPORTZO is an API type (Airport services, can book), off by default, address from their documents, no live address',
      t0 and t0['product'] == 'Airport services' and t0['canBook'] and not t0['enabled'] and 'airportzo' in (t0['testUrl'] or '') and not t0['liveUrl'], t0)
m0 = call('GET', '/admin/airportzo/mp4', admin)[1]
check("MP4's Airportzo account is off by default", not m0['enabled'] and m0['status'] == 'Off', m0)
s['enabled'] = True; s['minPlan'] = 'Premium'
for t in s['types']:
    if t['code'] in ('AIRPORTZO', 'AIRSSIST'): t['enabled'] = True
check('admin switches the Airportzo (and Airssist) types on', call('PUT', '/admin/supplier-apis/settings', admin, s)[0] == 200)
st, m = call('PUT', '/admin/airportzo/mp4', admin, {'enabled': True, 'environment': 'Test', 'marginPercent': 10, 'marginFixed': 100, 'username': MP4_USER, 'password': MP4_PASS})
check("Super admin switches on MP4's Airportzo account (simulated, margin 10% + 100)", st == 200 and m['enabled'] and m['hasLogin'] and m['status'] == 'Live' and m['simulated'], (st, m))
st, tr = call('POST', '/admin/airportzo/mp4/test', admin, {'airport': 'DEL', 'serviceType': 'Arrival'})
check('"Test connection" (service types + pull services) finds services', st == 200 and tr['ok'] and tr['flights'] > 0, (st, tr))
call('PUT', '/admin/airport/mp4', admin, {'enabled': True, 'environment': 'Test', 'marginPercent': 10, 'marginFixed': 0, 'key': 'azo-test-airssist-key'})
check("an agency cannot read or change MP4's Airportzo account", call('GET', '/admin/airportzo/mp4', buyer)[0] == 403 and call('PUT', '/admin/airportzo/mp4', buyer, {'enabled': False})[0] == 403
      and call('GET', '/admin/airportzo/bookings', skyline)[0] == 403)

# ---- An agency's own Airportzo login ----
st, c = call('POST', '/supplier-apis', skyline, {'type': 'AIRPORTZO', 'name': 'Skyline Airportzo', 'login': OWN_USER, 'mode': 'Instant', 'audience': 'Handshake'})
check('own Airportzo connection needs the password', st == 400, (st, c))
st, c = call('POST', '/supplier-apis', skyline, {'type': 'AIRPORTZO', 'name': 'Skyline Airportzo', 'login': OWN_USER, 'secret': OWN_PASS, 'mode': 'Instant', 'audience': 'Handshake',
                                                  'handshakeMarkupType': 'Fixed', 'handshakeMarkup': 200})
check('Skyline connects its own Airportzo login (instant, handshake buyers)', st == 200 and c['status'] == 'Live' and c['mode'] == 'Instant' and c['hasSecret'] and c['login'] == OWN_USER, (st, c))
cid = c['id'] if st == 200 else 0
st, tr = call('POST', f'/supplier-apis/{cid}/test', skyline, {'airport': 'DEL', 'serviceType': 'Arrival', 'date': date})
check('"Test" on the own connection finds services', st == 200 and tr['ok'] and tr['flights'] > 0, (st, tr))
dumps = json.dumps([call('GET', p, admin)[1] for p in ['/admin/airportzo/mp4', '/admin/supplier-apis/settings', '/admin/supplier-apis/connections']] + [call('GET', '/supplier-apis', skyline)[1]])
check('no Airportzo password is ever sent back', MP4_PASS not in dumps and OWN_PASS not in dumps and MP4_USER not in dumps)

# ---- Search ----
def search(t, q=Q):
    st, r = call('POST', '/airport/search', t, q); assert st == 200, (st, r); return r
nq = dict(Q); nq.pop('flightNumber'); nq.pop('otherAirport')
r0 = search(buyer, nq)
check('without the flight details: no Airportzo packages, a note says what to add', not any(o.get('supplier') == 'Airportzo' for o in r0['live']) and any('Airportzo' in n for n in r0['notes']), r0['notes'])
r = search(buyer)
azo = [o for o in r['live'] if o.get('supplier') == 'Airportzo']; air = [o for o in r['live'] if o.get('supplier') != 'Airportzo']
azo_mp4 = [o for o in azo if o['mp4']]; azo_own = [o for o in azo if not o['mp4'] and o['sellerName'].startswith('Skyline')]
check('buyer sees Airportzo (MP4 + Skyline own) and Airssist packages together, cheapest first',
      len(azo_mp4) >= 4 and len(azo_own) >= 4 and len(air) >= 3 and [o['price'] for o in r['live']] == sorted(o['price'] for o in r['live']), [(o['supplier'], o['price']) for o in r['live']][:6])
o1 = azo_mp4[0]
check('Airportzo offer: journey, cancellation policy, per adult / child, infants free',
      o1['journey'] and o1['journey'][0]['from'] == 'BOM' and o1['journey'][0]['to'] == 'DEL' and o1['policy'] and o1['adultPrice'] and 'Infants go free' in (o1['description'] or ''), o1)
sky = search(skyline)
own_net = {o['packageId']: o['price'] for o in sky['live'] if o.get('supplier') == 'Airportzo' and not o['mp4']}
net = own_net.get(o1['packageId'])
check('MP4 price = Airportzo price + 10% + 100 (whole party)', net and abs(o1['price'] - round((net * 1.1 + 100) / 3, 2) * 3) < 0.1, (o1['price'], net))
oo = next((o for o in azo_own if o['packageId'] == o1['packageId']), {})
check("handshake price on Skyline's own login = its price + markups, instant", net and oo.get('price', 0) >= net + 600 - 0.1 and oo.get('instant'), (oo.get('price'), net))
g = search(globe)
check("agency without a handshake: MP4's Airportzo only", any(o.get('supplier') == 'Airportzo' and o['mp4'] for o in g['live']) and not any(o.get('supplier') == 'Airportzo' and o['sellerName'].startswith('Skyline') for o in g['live']))

# ---- E-ticket upload + link ----
check('e-ticket: a text file is refused', call('POST', '/airportzo/eticket', buyer, files=('t.txt', b'hello', 'text/plain'))[0] == 400)
st, up = call('POST', '/airportzo/eticket', buyer, files=('ticket.pdf', PDF, 'application/pdf'))
check('e-ticket: a PDF is accepted (sealed reference, not a path)', st == 200 and up['ref'] and '/' not in up['name'] and 'private' not in up['ref'], (st, up))
REF = up['ref'] if st == 200 else None
check('e-ticket link: unknown / short token = 404 (no login needed, nothing leaks)',
      call('GET', '/airport/eticket/' + 'x' * 43, raw=True)[0] == 404 and call('GET', '/airport/eticket/abc', raw=True)[0] == 404)

def book(t, o, last='KUMAR', credit=False, ref='same', dob='1985-11-13', journey=None):
    return call('POST', '/airportzo/book', t, {'offerId': o['offerId'], 'lead': {'title': 'Mr', 'firstName': 'Ravi', 'lastName': last, 'dateOfBirth': dob, 'email': 'ravi@example.com', 'mobile': PHONE},
        'passengers': [{'name': 'Asha Kumar', 'dateOfBirth': '1988-02-01'}], 'journey': journey, 'eTicketRef': REF if ref == 'same' else ref,
        'customerName': 'Ravi Kumar', 'customerPhone': PHONE, 'customerEmail': None, 'notes': 'Wheelchair at gate', 'payOnCredit': credit})
def upload(t):
    return call('POST', '/airportzo/eticket', t, files=('ticket.pdf', PDF, 'application/pdf'))[1]['ref']
def status(t, bid): return call('GET', f'/airportzo/bookings/{bid}', t)
def pay(t, bid):
    st, c = call('POST', '/payments/booking-checkout', t, {'bookingId': bid})
    if st != 200: return st, c
    return call('POST', '/payments/verify', t, {'paymentId': c['paymentId'], 'orderId': c['orderId'], 'gatewayPaymentId': f'pay_sim_azo_{bid}', 'signature': 'simulated-success'})

check('booking without the e-ticket is refused', book(buyer, o1, ref=None)[0] == 400)
check('booking without a date of birth is refused', book(buyer, o1, dob=None)[0] == 400)
check("another agency's e-ticket reference is refused", book(buyer, o1, ref=upload(globe))[0] == 400)
bad = [dict(o1['journey'][0], to='BLR')]
check('a journey that no longer lands at the airport is refused', book(buyer, o1, journey=bad)[0] == 400)

# ---- MP4 account: pay online first, then sent ----
st, b = book(buyer, o1)
check('MP4 Airportzo service: waits for online payment, not sent yet', st == 200 and b['status'] == 'Pending' and b['payOnline'] and not b['airssistUid'], (st, b))
bid = b['bookingId'] if st == 200 else 0
check('… Airportzo status: waiting', status(buyer, bid)[1]['status'] == 'Waiting')
st, p = pay(buyer, bid)
st, s2 = status(buyer, bid); bk = call('GET', f'/bookings/{bid}', buyer)[1]
check('once paid: confirmed and booked with Airportzo (number = confirmation no.)',
      s2['status'] == 'Booked' and (s2['bookingNumber'] or '').startswith('SIMAZ') and bk['status'] == 'Confirmed' and bk['supplierReference'] == s2['bookingNumber'], (s2, bk['status']))
check('booking summary: service, flight, cancellation policy', '6E 368' in (bk.get('serviceDetails') or '') and 'Cancellation' in (bk.get('serviceDetails') or ''), bk.get('serviceDetails'))
check('the buyer sees the policy on the booking', len(s2['policy']) >= 2 and s2['hasETicket'], s2)
st, s3 = call('POST', f'/airportzo/bookings/{bid}/check', buyer)
check('"Check status" (get-detail): Airportzo says Confirmed', st == 200 and s3['remoteStatus'] == 'Confirmed' and s3['lastCheckedAt'], (st, s3))
check('send again on MP4\'s account is admin only (buyer refused)', call('POST', f'/airportzo/bookings/{bid}/send', buyer)[0] == 403)
st, again = call('POST', f'/admin/airportzo/bookings/{bid}/send', admin)
check('sent once only: "Already booked"', st == 400 and 'Already booked' in json.dumps(again), (st, again))

# ---- MP4 account: refused after payment -> cancelled, refund due, refunded ----
o2 = next(o for o in search(buyer)['live'] if o.get('supplier') == 'Airportzo' and o['mp4'])
REF = upload(buyer)
st, b2 = book(buyer, o2, last='REFUSE')
st, _ = pay(buyer, b2['bookingId'])
st, s4 = status(buyer, b2['bookingId']); bk2 = call('GET', f"/bookings/{b2['bookingId']}", buyer)[1]
check('refused by Airportzo ("Order creation error !") after payment: cancelled, refund due', s4['status'] == 'RefundDue' and bk2['status'] == 'Cancelled', (s4, bk2['status']))
todo = call('GET', '/todo', admin)[1]
check('admin to-do: "Airport service refund" for Finance', any(i['key'].startswith('a-azorefund:') and i['reference'] == b2['reference'] for i in todo['items']))
st, _ = call('POST', f"/admin/airportzo/bookings/{b2['bookingId']}/refunded", admin, {'reference': 'rfnd_AZO1'})
check('marked refunded (buyer sees the reference)', status(buyer, b2['bookingId'])[1]['refundReference'] == 'rfnd_AZO1')

# ---- Admin: Cancel & refund on a booked MP4 booking (cancels with Airportzo first) ----
st, _ = call('POST', f'/admin/airportzo/bookings/{bid}/cancel', admin, {'note': 'Customer changed plans'})
st, s5 = status(admin, bid)
check('admin Cancel & refund: cancelled with Airportzo (fee / refund recorded), refund due',
      s5['status'] == 'RefundDue' and s5['remoteCancelledAt'] and s5['refundedAmount'] is not None and s5['cancellationFee'] is not None, s5)
rows = call('GET', '/admin/airportzo/bookings', admin)[1]
check('admin list shows the Airportzo bookings', {b['reference'], b2['reference']} <= {x['reference'] for x in rows})

# ---- Own login, Instant on credit: booked at once; the seller cancels -> cancelled with Airportzo ----
REF = upload(buyer)
st, b3 = book(buyer, oo, credit=True)
check('own login, instant on credit: confirmed with an Airportzo number at once', st == 200 and b3['status'] == 'Confirmed' and (b3['airssistUid'] or '').startswith('SIMAZ'), (st, b3))
st, s6 = status(skyline, b3['bookingId'])
st, sb = status(buyer, b3['bookingId'])
check('cancellation fee amounts hidden from the buyer on an own-login booking (supplier cost); policy shown', sb['currency'] is None and len(sb['policy']) >= 2, sb)
st, cx = call('POST', f"/bookings/{b3['bookingId']}/cancel", skyline, {'note': 'Flight cancelled'})
st, s7 = status(skyline, b3['bookingId'])
check('seller cancels: cancelled with Airportzo first (status, fee, refund recorded) and in MP4',
      cx.get('status') == 'Cancelled' and s7['status'] == 'Cancelled' and s7['remoteStatus'] == 'Cancelled' and s7['refundedAmount'] and s7['refundedAmount'] > 0, (cx.get('status') if isinstance(cx, dict) else cx, s7))

# ---- Own login, Request: the seller confirms, then it is booked ----
cc = next(x for x in call('GET', '/supplier-apis', skyline)[1] if x['id'] == cid)
call('PUT', f'/supplier-apis/{cid}', skyline, {'type': 'AIRPORTZO', 'name': cc['name'], 'login': OWN_USER, 'environment': 'Test', 'mode': 'Request', 'audience': 'Handshake', 'active': True,
                                              'handshakeMarkupType': 'Fixed', 'handshakeMarkup': 200})
o4 = next(o for o in search(buyer)['live'] if o.get('supplier') == 'Airportzo' and not o['mp4'] and o['sellerName'].startswith('Skyline'))
check('Request mode: the offer says the seller confirms', not o4['instant'] and o4['how'] == 'Request', o4)
REF = upload(buyer)
st, b4 = book(buyer, o4, credit=True)
check('Request: pending, not sent', st == 200 and b4['status'] == 'Pending' and status(skyline, b4['bookingId'])[1]['status'] == 'Waiting', (st, b4))
st, conf = call('POST', f"/bookings/{b4['bookingId']}/confirm", skyline, {})
st, s8 = status(skyline, b4['bookingId'])
check('seller confirms → booked with Airportzo, number on the booking', conf.get('status') == 'Confirmed' and s8['status'] == 'Booked' and conf.get('supplierReference') == s8['bookingNumber'], (conf.get('status'), s8))

# ---- Clean up: everything off again ----
call('PUT', '/admin/airportzo/mp4', admin, {'enabled': False, 'environment': 'Test', 'marginPercent': 10, 'marginFixed': 100})
call('PUT', '/admin/airport/mp4', admin, {'enabled': False, 'environment': 'Test', 'marginPercent': 10, 'marginFixed': 0})
call('DELETE', f'/supplier-apis/{cid}', skyline)
s = call('GET', '/admin/supplier-apis/settings', admin)[1]
for t in s['types']:
    if t['code'] == 'AIRPORTZO': t['enabled'] = False
call('PUT', '/admin/supplier-apis/settings', admin, s)
check('MP4 account off → no Airportzo packages', not any(o.get('supplier') == 'Airportzo' for o in search(globe)['live']))

print('\n' + (f'{len(fails)} FAILED: ' + ', '.join(fails) if fails else 'ALL OK'))
sys.exit(1 if fails else 0)
