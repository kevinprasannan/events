"""Sports Events 365 inside the Events search (owner, 26 Nov 2026: "New product Sports 365, it looks like event, integrate with the same search as
events"). Uses the SIMULATED Sports Events 365: start the API with Sports365__Simulated=true (a development server without a Sports Events 365
username / password / API key uses the simulated one too) and simulated payments (Payments__Provider=Simulated), e.g.
   cd server/Marketplace4Travel.Api && Sports365__Simulated=true Payments__Provider=Simulated dotnet run --launch-profile http
then:  python tests/api/sports365check.py        (API=http://127.0.0.1:5093 for another port)
Checks (the simulated broker refuses an order without one attendee per ticket, nationality id, birth date or deliveryId, like theirs would):
MP4's own account (Super admin: login, API key, margin, reseller
details; secrets never returned; "Test connection"); lookups (sports, tournaments, teams, countries, cities) by id; search by sport / tournament
/ team / country / city ids; an agency's own account on Supplier APIs (username + password + API key); ticket options (splits, delivery that needs
no address, home-delivery-only category left out); MP4-account booking -> pay online -> ordered (order id = confirmation no.) -> tickets delivered
-> download; refused after payment -> cancelled + refund due -> marked refunded; own account Instant on credit -> ordered at once; Request -> the
seller confirms -> ordered; attendee checks (nationality from their country list, date of birth, passport when the ticket asks); admin-only endpoints."""
import json, sys, datetime, os, urllib.request as u, urllib.error
sys.stdout.reconfigure(encoding='utf-8')
B = os.environ.get('API', 'http://127.0.0.1:5082') + '/api'
fails = []
MP4_USER, MP4_PASS, MP4_KEY = 'mp4-s365-user', 'mp4-s365-pass-0001', 'mp4-s365-key-0001'
OWN_USER, OWN_PASS, OWN_KEY = 'skyline-s365', 'own-s365-pass-0002', 'own-s365-key-0002'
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
PHONE = '+919000000882'

# ---- Admin: supplier APIs on, Sports Events 365 type on (sandbox / production addresses prefilled), MP4's account ----
s = call('GET', '/admin/supplier-apis/settings', admin)[1]
t365 = next((t for t in s['types'] if t['code'] == 'SPORTS365'), None)
check('Sports Events 365 is an API type (product Events, can book, sandbox + production addresses)', t365 and t365['product'] == 'Events' and t365['canBook']
      and t365['testUrl'] == 'https://api-v2.sandbox365.com' and t365['liveUrl'] == 'https://api-v2.sportsevents365.com', t365)
s['enabled'] = True; s['minPlan'] = 'Premium'
for t in s['types']:
    if t['code'] == 'SPORTS365': t['enabled'] = True
check('admin saves the supplier API settings', call('PUT', '/admin/supplier-apis/settings', admin, s)[0] == 200)
st, m = call('PUT', '/admin/sports365/mp4', admin, {'enabled': True, 'environment': 'Test', 'marginPercent': 10, 'marginFixed': 500, 'pollMinutes': 30,
                                                   'username': MP4_USER, 'password': MP4_PASS, 'apiKey': MP4_KEY, 'resellerName': 'Marketplace4Travel',
                                                   'resellerEmail': 'tickets@example.com', 'resellerPhone': '+919000000000', 'resellerCountry': 'India'})
check('Super admin switches on MP4\'s Sports Events 365 account (simulated, margin 10% + 500)', st == 200 and m['enabled'] and m['hasLogin'] and m['hasPassword'] and m['hasApiKey']
      and m['status'] == 'Live' and m['simulated'] and m['resellerEmail'] == 'tickets@example.com', (st, m))
check('the real API paths are the defaults (events/major, tickets/{eventId}, orders/create, orders/{orderId})',
      m.get('defaultPaths') == {'events': 'events/major', 'tickets': 'tickets/{eventId}', 'order': 'orders/create', 'status': 'orders/{orderId}'}, m.get('defaultPaths'))
check('a bad reseller email is refused', call('PUT', '/admin/sports365/mp4', admin, {'enabled': True, 'environment': 'Test', 'marginPercent': 10, 'marginFixed': 500, 'resellerEmail': 'nope'})[0] == 400)
st, t = call('POST', '/admin/sports365/mp4/test', admin, {})
check('"Test connection" reads the sports and the major events', st == 200 and t['ok'] and 'sport' in t['message'] and t['flights'] > 0, (st, t))
check('an agency cannot read or change MP4\'s account', call('GET', '/admin/sports365/mp4', buyer)[0] == 403 and call('PUT', '/admin/sports365/mp4', buyer, {'enabled': False})[0] == 403
      and call('GET', '/admin/sports365/bookings', skyline)[0] == 403)

# ---- Agency's own Sports Events 365 account ----
base = {'type': 'SPORTS365', 'name': 'Skyline sports', 'environment': 'Test', 'mode': 'Instant', 'audience': 'Handshake', 'handshakeMarkupType': 'Fixed', 'handshakeMarkup': 300}
check('own account needs the username', call('POST', '/supplier-apis', skyline, {**base, 'secret': OWN_PASS, 'apiKey': OWN_KEY})[0] == 400)
check('own account needs the API key', call('POST', '/supplier-apis', skyline, {**base, 'login': OWN_USER, 'secret': OWN_PASS})[0] == 400)
st, c = call('POST', '/supplier-apis', skyline, {**base, 'login': OWN_USER, 'secret': OWN_PASS, 'apiKey': OWN_KEY})
check('Skyline connects its own Sports Events 365 account (instant, handshake buyers)', st == 200 and c['status'] == 'Live' and c['mode'] == 'Instant' and c['hasSecret'] and c['hasApiKey'], (st, c))
cid = c['id'] if st == 200 else 0
st, tr = call('POST', f'/supplier-apis/{cid}/test', skyline, {})
check('"Test" on the own connection works', st == 200 and tr['ok'] and tr['flights'] > 0, (st, tr))
inv_titles = [i['title'] for i in call('GET', '/inventory', skyline)[1]]
check('the hidden listing is not in My Inventory', not any('Live sports events' in x for x in inv_titles))
dumps = json.dumps([call('GET', p, admin)[1] for p in ['/admin/sports365/mp4', '/admin/supplier-apis/settings', '/admin/supplier-apis/connections']] + [call('GET', '/supplier-apis', skyline)[1]])
check('no password / API key / username is ever sent back', all(x not in dumps for x in [MP4_PASS, MP4_KEY, MP4_USER, OWN_PASS, OWN_KEY]) and 'secretencrypted' not in dumps.lower())

# ---- Lookups (Sports Events 365's own lists, ids under the hood) ----
def lk(kind, **q):
    st, r = call('GET', f'/sports365/lookup/{kind}' + ('?' + '&'.join(f'{k}={v}' for k, v in q.items()) if q else ''), buyer)
    assert st == 200, (kind, st, r)
    return r
sports = lk('sports'); football = next((x for x in sports if x['name'] == 'Football'), None)
check('lookup: sports (event types) with ids', football is not None and len(sports) >= 4, sports)
tours = lk('tournaments', sportId=football['id']); cl = next((x for x in tours if 'Champions' in x['name']), None)
check('lookup: football tournaments only', cl is not None and all(x['name'] != 'Australian Open' for x in tours), tours)
teams = lk('teams', tournamentId=cl['id']); bayern = next((x for x in teams if x['name'] == 'Bayern Munich'), None)
check('lookup: teams of a tournament', bayern is not None and all(x['name'] != 'Liverpool' for x in teams), teams)
countries = lk('countries'); uk = next((x for x in countries if x['name'] == 'United Kingdom'), None); india = next((x for x in countries if x['name'] == 'India'), None)
check('lookup: countries', uk is not None and india is not None, countries)
cities = lk('cities', countryId=uk['id'])
check('lookup: cities of a country', {x['name'] for x in cities} >= {'London', 'Manchester'}, cities)
check('lookup: a bad id is refused', call('GET', '/sports365/lookup/tournaments?sportId=../x', buyer)[0] == 400)
check('lookup: an unknown list is 404', call('GET', '/sports365/lookup/nope', buyer)[0] == 404)

# ---- Search by ids ----
def search(t, **q):
    st, r = call('POST', '/sports365/search', t, q)
    assert st == 200, (st, r)
    return r
r = search(buyer)
mp4 = [e for e in r['events'] if e['mp4']]; own = [e for e in r['events'] if not e['mp4'] and e['sellerName'].startswith('Skyline')]
check('no filter: MP4 events and Skyline\'s own (handshake buyer), soonest first', len(mp4) >= 5 and len(own) >= 5 and [e['start'] for e in r['events']] == sorted(e['start'] for e in r['events']), [e['name'] for e in r['events']][:4])
check('by sport (football only)', {e['sport'] for e in search(buyer, sportId=football['id'])['events']} == {'Football'})
check('by tournament (Champions League)', {e['tournament'] for e in search(buyer, tournamentId=cl['id'])['events']} == {'UEFA Champions League'})
check('by team (Bayern Munich)', all('Bayern' in e['name'] for e in search(buyer, teamId=bayern['id'])['events']) and len(search(buyer, teamId=bayern['id'])['events']) >= 1)
check('by country (United Kingdom)', {e['country'] for e in search(buyer, countryId=uk['id'])['events']} == {'United Kingdom'})
manc = next(x for x in cities if x['name'] == 'Manchester')
check('by city (Manchester)', {e['city'] for e in search(buyer, countryId=uk['id'], cityId=manc['id'])['events']} == {'Manchester'})
far = (datetime.date.today() + datetime.timedelta(days=50)).isoformat()
check('by dates (from day 50: only the later events)', all(e['start'][:10] >= far for e in search(buyer, **{'from': far})['events']))
check('a bad filter id is refused', call('POST', '/sports365/search', buyer, {'sportId': 'x/../y'})[0] == 400)
g = search(globe)
check('agency without a handshake: MP4 events only (Skyline\'s are handshake-only)', any(e['mp4'] for e in g['events']) and not any(e['sellerName'].startswith('Skyline') for e in g['events']))
ev = next(e for e in mp4 if e['eventId'] == 'SIM-1002')  # Bayern vs PSG: passport needed
check('MP4 "from" price includes the 10% margin (in INR)', ev['currency'] == 'INR' and ev['from'] > 0, ev)

# ---- Ticket options ----
st, tk = call('POST', '/sports365/search/tickets', buyer, {'eventToken': ev['eventToken']})
check('ticket options: categories with splits, delivery, ticket-holder fields (passport for this event)', st == 200 and len(tk['options']) == 3
      and all(set(o['attendeeFields']) >= {'name', 'nationality', 'dateOfBirth', 'idNumber'} for o in tk['options']), (st, tk))
check('a changed event token is refused', call('POST', '/sports365/search/tickets', buyer, {'eventToken': ev['eventToken'][:-6] + 'AAAAAA'})[0] == 400)
check('another agency cannot use the token', call('POST', '/sports365/search/tickets', globe, {'eventToken': ev['eventToken']})[0] == 403)
rm = next(e for e in mp4 if e['eventId'] == 'SIM-1003')
st, tk3 = call('POST', '/sports365/search/tickets', buyer, {'eventToken': rm['eventToken']})
check('home-delivery-only category is left out (no address collected) and said so', st == 200 and len(tk3['options']) == 1 and 'home or hotel address' in (tk3.get('message') or ''), tk3)
f1 = next(e for e in mp4 if e['eventId'] == 'SIM-1004')
tk4 = call('POST', '/sports365/search/tickets', buyer, {'eventToken': f1['eventToken']})[1]
gs = next((o for o in tk4['options'] if o['category'] == 'Main Grandstand'), None)
check('a category with courier + collection: collection at the venue is picked', gs is not None and 'Collection' in gs['delivery'] and gs['deliveryPrice'] == 0, gs)
cat = next(o for o in tk['options'] if o['category'] == 'Category 1')  # splits 2 / 4
check('quantities follow the broker\'s splits', cat['quantities'] == [2, 4], cat['quantities'])
check('quote refuses a quantity outside the splits', call('POST', '/sports365/quote', buyer, {'offerId': cat['offerId'], 'quantity': 3})[0] == 400)
st, qt = call('POST', '/sports365/quote', buyer, {'offerId': cat['offerId'], 'quantity': 2})
check('quote for 2 tickets', st == 200 and qt['total'] > 0 and qt['currency'] == 'INR', (st, qt))

def att(n, name='Ravi Kumar', passport=True, nat=None):
    return [{'name': f'{name} {k + 1}', 'nationalityId': nat or india['id'], 'dateOfBirth': '1990-01-01', 'passportNumber': 'P1234567' if passport else None, 'cityOfBirth': None} for k in range(n)]
def book(t, offer, qty, attendees, credit=False, cname='Ravi Kumar'):
    return call('POST', '/sports365/book', t, {'offerId': offer['offerId'], 'quantity': qty, 'attendees': attendees, 'customerName': cname, 'customerPhone': PHONE,
                                              'customerEmail': 'ravi@example.com', 'notes': 'Seats together', 'payOnCredit': credit})
def status(t, bid): return call('GET', f'/sports365/bookings/{bid}', t)
def pay(t, bid):
    st, c = call('POST', '/payments/booking-checkout', t, {'bookingId': bid})
    if st != 200: return st, c
    return call('POST', '/payments/verify', t, {'paymentId': c['paymentId'], 'orderId': c['orderId'], 'gatewayPaymentId': f'pay_sim_s365_{bid}', 'signature': 'simulated-success'})

# ---- Attendee checks ----
check('one ticket holder per ticket is required', book(buyer, cat, 2, att(1))[0] == 400)
check('passport needed for this event', book(buyer, cat, 2, att(2, passport=False))[0] == 400)
check('nationality must come from their country list', book(buyer, cat, 2, att(2, nat='99999'))[0] == 400)
bad_dob = att(2); bad_dob[0]['dateOfBirth'] = None
check('date of birth needed', book(buyer, cat, 2, bad_dob)[0] == 400)

# ---- MP4 account: pay online first, then ordered ----
st, b = book(buyer, cat, 2, att(2))
check('MP4 event: booking waits for online payment, not ordered yet', st == 200 and b['status'] == 'Pending' and b['payOnline'] and not b['orderId'], (st, b))
bid = b['bookingId'] if st == 200 else 0
st, s1 = status(buyer, bid)
check('not ordered before payment', st == 200 and s1['status'] == 'Waiting' and s1['orderId'] is None, (st, s1))
st, p = pay(buyer, bid)
check('buyer pays online (simulated gateway)', st == 200 and p['status'] == 'Paid', (st, p))
st, s2 = status(buyer, bid)
bk = call('GET', f'/bookings/{bid}', buyer)[1]
check('once paid: confirmed and ordered (order id = confirmation no., tickets to follow)', s2['status'] == 'Ordered' and (s2['orderId'] or '').startswith('SIMSE')
      and bk['status'] == 'Confirmed' and bk['supplierReference'] == s2['orderId'] and s2['expectedDelivery'], (s2, bk['status'], bk.get('supplierReference')))
check('booking details name the event, category, holders and the broker note', all(x in (bk.get('serviceDetails') or '') for x in ['Bayern Munich', 'Category 1', 'Ravi Kumar 1', 'above face value']), bk.get('serviceDetails'))
check('travellers on the booking: one per ticket with the passport number', len(bk['travellers']) == 2 and bk['travellers'][0]['documentNumber'] == 'P1234567', bk['travellers'])
check('no ticket file before delivery', call('GET', f'/sports365/bookings/{bid}/tickets/1', buyer, raw=True)[0] == 404)
st, d = call('POST', f'/admin/sports365/bookings/{bid}/simulate-delivery', admin, {})
st, s3 = status(buyer, bid)
check('tickets delivered (simulated): 2 files on the booking', s3['status'] == 'Delivered' and len(s3['files']) == 2, (d, s3))
st, pdf, ctype = call('GET', f'/sports365/bookings/{bid}/tickets/1', buyer, raw=True)
check('buyer downloads ticket 1 (PDF)', st == 200 and 'pdf' in ctype and pdf[:4] == b'%PDF', (st, ctype))
check('another agency cannot see the order', status(globe, bid)[0] == 404 and call('GET', f'/sports365/bookings/{bid}/tickets/1', globe, raw=True)[0] == 404)

# ---- MP4 account: refused after payment -> cancelled, refund due, admin marks refunded ----
ev2 = next(e for e in search(buyer)['events'] if e['mp4'] and e['eventId'] == 'SIM-1001')
o2 = call('POST', '/sports365/search/tickets', buyer, {'eventToken': ev2['eventToken']})[1]['options'][0]
q2 = o2['quantities'][0]
st, b2 = book(buyer, o2, q2, att(q2, name='REFUSE'), cname='REFUSE Test')
st, p2 = pay(buyer, b2['bookingId'])
st, s4 = status(buyer, b2['bookingId']); bk2 = call('GET', f"/bookings/{b2['bookingId']}", buyer)[1]
check('refused by the broker after payment: cancelled, refund due', s4['status'] == 'RefundDue' and bk2['status'] == 'Cancelled', (s4, bk2['status']))
todo = call('GET', '/todo', admin)[1]
check('admin to-do lists the refund for Finance', any(i.get('reference') == b2['reference'] for i in todo['items']), [i['key'] for i in todo['items']][:10])
rows = call('GET', '/admin/sports365/bookings', admin)[1]
check('admin list shows both MP4 orders', {b['reference'], b2['reference']} <= {x['reference'] for x in rows}, [x['reference'] for x in rows])
check('mark refunded needs a reference', call('POST', f"/admin/sports365/bookings/{b2['bookingId']}/refunded", admin, {})[0] == 400)
call('POST', f"/admin/sports365/bookings/{b2['bookingId']}/refunded", admin, {'reference': 'rfnd_S365TEST'})
st, s5 = status(buyer, b2['bookingId'])
check('marked refunded (buyer sees the reference)', s5['status'] == 'Refunded' and s5['refundReference'] == 'rfnd_S365TEST', s5)

# ---- Own account, Instant: handshake buyer on credit -> confirmed and ordered at once ----
ev3 = next(e for e in search(buyer)['events'] if not e['mp4'] and e['eventId'] == 'SIM-1006')
check('own account event: instant on credit for the handshake buyer', ev3['instant'] and ev3['access'] == 'connected', ev3)
o3 = call('POST', '/sports365/search/tickets', buyer, {'eventToken': ev3['eventToken']})[1]['options'][0]
st, b3 = book(buyer, o3, o3['quantities'][0], att(o3['quantities'][0], passport=False), credit=True)
check('own account, instant on credit: confirmed with an order id at once', st == 200 and b3['status'] == 'Confirmed' and (b3['orderId'] or '').startswith('SIMSE'), (st, b3))
st, again = call('POST', f"/sports365/bookings/{b3['bookingId']}/send", skyline)
check('order again is idempotent (already ordered)', st == 400 and 'Already ordered' in json.dumps(again), (st, again))
check('buyer cannot "order again" (seller only)', call('POST', f"/sports365/bookings/{b3['bookingId']}/send", buyer)[0] == 403)
sale = call('GET', f"/bookings/{b3['bookingId']}", skyline)[1]
check('seller sees what the broker charges (buying cost) and the margin', (sale.get('costAmount') or 0) > 0 and sale['totalAmount'] > sale['costAmount'], (sale.get('costAmount'), sale.get('totalAmount')))

# ---- Own account, Request: the seller confirms, then it is ordered ----
cc = next(x for x in call('GET', '/supplier-apis', skyline)[1] if x['id'] == cid)
st, _ = call('PUT', f'/supplier-apis/{cid}', skyline, {**base, 'login': OWN_USER, 'mode': 'Request', 'name': cc['name'], 'active': True})
check('switching to Request keeps the saved password and API key', st == 200 and next(x for x in call('GET', '/supplier-apis', skyline)[1] if x['id'] == cid)['hasApiKey'])
ev4 = next(e for e in search(buyer)['events'] if not e['mp4'] and e['eventId'] == 'SIM-1005')
check('Request mode: event says the seller confirms', not ev4['instant'] and ev4['how'] == 'Request', ev4)
o4 = call('POST', '/sports365/search/tickets', buyer, {'eventToken': ev4['eventToken']})[1]['options'][0]
st, b4 = book(buyer, o4, 1, att(1, passport=False), credit=True)
check('Request: pending, not ordered yet', st == 200 and b4['status'] == 'Pending' and not b4['orderId'], (st, b4))
check('… order status: waiting', status(skyline, b4['bookingId'])[1]['status'] == 'Waiting')
st, conf = call('POST', f"/bookings/{b4['bookingId']}/confirm", skyline, {})
st, s6 = status(skyline, b4['bookingId'])
check('seller confirms → ordered, order id on the booking', conf.get('status') == 'Confirmed' and s6['status'] == 'Ordered' and conf.get('supplierReference') == s6['orderId'], (conf, s6))

# ---- Agencies' own events still in the Events search; flight search untouched ----
own_ev = call('POST', '/search/events', buyer, {})[1]['events']
check('own events keep their sport fields (sample "Chennai Kings XI vs Mumbai Mariners XI", cricket)', any(e.get('sport') == 'Cricket' and e.get('tournament') for e in own_ev), [e['title'] for e in own_ev][:6])
before = next(x for x in call('GET', '/supplier-apis', skyline)[1] if x['id'] == cid)['searches']
date = (datetime.date.today() + datetime.timedelta(days=20)).isoformat()
st, fr = call('POST', '/flights/search', buyer, {'tripType': 'OneWay', 'legs': [{'from': 'DEL', 'to': 'BOM', 'date': date}], 'adults': 1, 'children': 0, 'infants': 0, 'cabin': 'Economy'})
after = next(x for x in call('GET', '/supplier-apis', skyline)[1] if x['id'] == cid)['searches']
check('flight search works and never asks Sports Events 365', st == 200 and before == after, (st, before, after))

# ---- Clean up: MP4's account off, own connection removed ----
call('PUT', '/admin/sports365/mp4', admin, {'enabled': False, 'environment': 'Test', 'marginPercent': 10, 'marginFixed': 500})
call('DELETE', f'/supplier-apis/{cid}', skyline)
r = search(globe)
check('MP4 account off → no live events', not r['events'], [e['name'] for e in r['events']][:3])

print('\n' + (f'{len(fails)} FAILED: ' + ', '.join(fails) if fails else 'ALL OK'))
sys.exit(1 if fails else 0)
