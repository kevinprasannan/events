"""Events with seat allotment: venue sections (seated rows, tables, standing), shows, section prices with early-bird / group offers and show overrides,
seats held per show, booking rules, e-tickets with QR codes, gate check-in, event search, channels (seller choice + admin switches), seller listing with seating.
Run on fresh demo data: python tests/api/eventcheck.py
"""
import json, sys, urllib.request as u, urllib.error
from datetime import date, timedelta
sys.stdout.reconfigure(encoding='utf-8')
B = 'http://127.0.0.1:5082/api'
fails = []


def call(m, p, t=None, b=None):
    r = u.Request(B + p, method=m, data=json.dumps(b).encode() if b is not None else None, headers={'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + t} if t else {})})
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


def login(e, p='Demo@1234'): return call('POST', '/auth/login', b={'identifier': e, 'password': p})[1]['token']


buyer, skyline, coastal, admin = login('buyer@eventgaruda.com'), login('skyline@eventgaruda.com'), login('coastal@eventgaruda.com'), login('admin@eventgaruda.com', 'Admin@1234')
items = call('GET', '/marketplace?pageSize=200', buyer)[1]['items']
ev_items = [i for i in items if i['category'] == 'Event']
check('the three demo events are on the marketplace', len(ev_items) == 3, [i['title'] for i in ev_items])
comedy = next(i for i in ev_items if i['title'].startswith('The Big Laugh'))
fest = next(i for i in ev_items if i['title'].startswith('Sunset Beats'))
full = call('GET', f"/marketplace/{comedy['id']}", buyer)[1]
e = full.get('event')
check('the listing carries the event (venue sections, shows, content)', e and e['venueName'] == 'Rangmanch Auditorium' and len(e['sections']) == 3 and len(e['shows']) == 3 and len(e['lineUp']) == 3, e and e['venueName'])
sec = {s['id']: s for s in e['sections']}
check('sections: curved seated rows with aisles, blocked and wheelchair seats', sec['PS']['curved'] and sec['PS']['aisleAfter'] == [6, 16] and 'ST-M12' in sec['ST']['blocked'] and 'PS-A1' in sec['PS']['wheelchair'], sec['PS'])
check('early bird shown: offer price below the full price', e['earlyBird'] and sec['PS']['fullPrice'] > sec['PS']['price'], (sec['PS']['price'], sec['PS']['fullPrice']))
p1, p3 = e['shows'][0], e['shows'][2]
check('a show can override a section price', p3['prices']['PS'] > p1['prices']['PS'], (p1['prices'], p3['prices']))

st, t = call('GET', f"/marketplace/{comedy['id']}/event-seats?show={p1['id']}", buyer)
check('seats per show: nothing taken, tickets left = seats for sale', st == 200 and t['taken'] == [] and t['left'] == 132 + 256 + 240, t)

def rate(show, seats=None, standing=None): return {'optionId': 'event', 'guided': False, 'extras': [], 'event': {'showId': show, 'seats': seats or [], 'standing': standing or {}}}
def quote(inv, qty, r, d=None): return call('POST', '/marketplace/quote', buyer, {'inventoryId': inv, 'quantity': qty, 'travelDate': d, 'nights': None, 'rate': r})
fee = lambda q: q.get('platformFee') or 0
st, q = quote(comedy['id'], 2, rate(p1['id'], ['PS-A5', 'PS-A6']))
check('quote: two premium seats = 2 x section price', st == 200 and abs(q['total'] - fee(q) - 2 * p1['prices']['PS']) < 1, (st, q, p1['prices']['PS']))
check('quote explains the show and seats', 'A5' in (q.get('details') or '') and 'Premium' in q['details'], q)
st, q = quote(comedy['id'], 4, rate(p1['id'], ['ST-H1', 'ST-H2', 'ST-H3', 'ST-H4']))
check('quote: group offer from 4 tickets (10% off)', st == 200 and abs(q['total'] - fee(q) - 4 * p1['prices']['ST'] * 0.9) < 2 and 'group' in q['details'], (st, q))
st, q = quote(comedy['id'], 1, rate(p1['id'], ['ST-M12']))
check('a blocked seat is refused', st == 400 and 'not for sale' in q['message'], (st, q))
st, q = quote(comedy['id'], 1, rate(p1['id'], ['PS-Z99']))
check('a seat not in the venue is refused', st == 400 and 'not in this venue' in q['message'], (st, q))
st, q = quote(comedy['id'], 11, rate(p1['id'], [f'BA-C{n}' for n in range(1, 12)]))
check('more than the maximum per booking is refused', st == 400 and 'Up to 10' in q['message'], (st, q))
st, q = quote(comedy['id'], 3, rate(p1['id'], ['PS-A5', 'PS-A6']))
check('tickets must match the booking quantity', st == 400, (st, q))
st, q = quote(comedy['id'], 1, rate('nope', ['PS-A5']), (date.today() + timedelta(days=2)).isoformat())
check('a date with no show is refused', st == 400 and 'No show' in q['message'], (st, q))
st, q = quote(comedy['id'], 1, None, p1['start'][:10])
check("quote without seats = cheapest ticket ('from')", st == 200 and abs(q['total'] - fee(q) - min(v for v in p1['prices'].values())) < 1, (st, q))

def book(inv, r, qty, names=('Asha Rao',)):
    return call('POST', '/bookings', buyer, {'inventoryId': inv, 'quantity': qty, 'travelDate': None, 'customerName': 'Asha Rao', 'customerPhone': '9000000081', 'notes': None,
                                              'payDirect': True, 'travellers': [{'name': n} for n in names], 'rate': r})
st, r = call('POST', '/bookings', buyer, {'inventoryId': comedy['id'], 'quantity': 1, 'customerName': 'X', 'customerPhone': '9000000081', 'payDirect': True, 'travellers': [{'name': 'X'}], 'rate': None})
check('booking without seats is refused', st == 400 and 'seats' in r['message'].lower(), (st, r))
st, b = book(comedy['id'], rate(p1['id'], ['PS-A5', 'PS-A6']), 2, ('Asha Rao', 'Vikram Rao'))
check('booking two seats', st == 200 and b['quantity'] == 2, (st, b))
bid = b['id'] if st == 200 else None
if bid:
    check('booking date = the show date, seats on the booking', b['travelDate'][:10] == p1['start'][:10] and 'A5' in (b.get('serviceDetails') or ''), (b['travelDate'], b.get('serviceDetails')))
    t = call('GET', f"/marketplace/{comedy['id']}/event-seats?show={p1['id']}", buyer)[1]
    check('the seats are held on that show', set(t['taken']) == {'PS-A5', 'PS-A6'} and t['left'] == 626, t)
    t2 = call('GET', f"/marketplace/{comedy['id']}/event-seats?show={p3['id']}", buyer)[1]
    check('other shows are not touched', t2['taken'] == [], t2)
    st2, r2 = book(comedy['id'], rate(p1['id'], ['PS-A6']), 1)
    check('a taken seat cannot be sold twice', st2 == 400 and 'just booked' in r2['message'], (st2, r2))
    st3, tk = call('GET', f'/events/bookings/{bid}/tickets', buyer)
    check('no e-tickets before the organiser confirms', st3 == 200 and tk == [], (st3, tk))
    st4, _ = call('POST', f'/bookings/{bid}/confirm', skyline, {'note': None, 'supplierReference': None, 'ticketDetails': None, 'attachmentUrl': None})
    st5, tk = call('GET', f'/events/bookings/{bid}/tickets', buyer)
    check('after confirmation: one e-ticket per seat with a code', st4 == 200 and st5 == 200 and len(tk) == 2 and all(x['status'] == 'Valid' and len(x['code']) == 12 for x in tk), (st4, st5, tk))
    if len(tk) == 2:
        check('e-ticket shows seat and holder', tk[0]['seatLabel'] == 'Premium stalls A5' and tk[0]['holder'] == 'Asha Rao' and tk[1]['holder'] == 'Vikram Rao', tk[0])
        same = call('GET', f'/events/bookings/{bid}/tickets', skyline)[1]
        check('tickets are issued once (same codes for the organiser)', [x['code'] for x in same] == [x['code'] for x in tk], same)
        st, pub = call('GET', f"/public/tickets/{tk[0]['code']}")
        check('public ticket page (QR link) shows a valid ticket, no phone', st == 200 and pub['status'] == 'Valid' and '9000000081' not in json.dumps(pub), (st, pub))
        st, r = call('POST', '/events/checkin', buyer, {'code': tk[0]['code'], 'inventoryId': None})
        check('only the organiser can check tickets in', st == 403, (st, r))
        st, r = call('POST', '/events/checkin', skyline, {'code': f"http://x/ticket/{tk[0]['code']}", 'inventoryId': comedy['id']})
        check('organiser scans the QR link: admitted', st == 200 and r['ok'], (st, r))
        st, r = call('POST', '/events/checkin', skyline, {'code': tk[0]['code'], 'inventoryId': comedy['id']})
        check('the same ticket a second time: already used', st == 200 and not r['ok'] and 'Already used' in r['message'], (st, r))
        st, r = call('POST', '/events/checkin', skyline, {'code': 'NOTAREALCODE', 'inventoryId': comedy['id']})
        check('an unknown code is not valid', st == 200 and not r['ok'] and 'Not a valid' in r['message'], (st, r))
        st, s = call('GET', f"/events/{comedy['id']}/checkins", skyline)
        row = next(x for x in s['shows'] if x['showId'] == p1['id']) if st == 200 else {}
        check('check-in summary per show', st == 200 and row.get('tickets') == 2 and row.get('checkedIn') == 1 and len(s['recent']) == 1, (st, s))
        call('POST', f'/bookings/{bid}/cancel', skyline, {'reason': 'Show moved'})
        st, r = call('POST', '/events/checkin', skyline, {'code': tk[1]['code'], 'inventoryId': comedy['id']})
        check('after cancellation the ticket is refused', st == 200 and not r['ok'] and 'cancelled' in r['message'].lower(), (st, r))
        t = call('GET', f"/marketplace/{comedy['id']}/event-seats?show={p1['id']}", buyer)[1]
        check('cancelling frees the seats', t['taken'] == [], t)
        s = call('GET', f"/events/{comedy['id']}/checkins", skyline)[1]
        row = next(x for x in s['shows'] if x['showId'] == p1['id'])
        check('a cancelled booking no longer counts in the check-in summary', row['tickets'] == 0 and row['checkedIn'] == 0 and s['recent'] == [], s)

# Standing and tables
ff = call('GET', f"/marketplace/{fest['id']}", buyer)[1]['event']
f1 = ff['shows'][0]
st, b = book(fest['id'], rate(f1['id'], ['VT-T2-1', 'VT-T2-2'], {'FP': 3}), 5)
check('festival: 3 standing fan-pit tickets and 2 VIP table seats in one booking', st == 200 and b['quantity'] == 5, (st, b))
t = call('GET', f"/marketplace/{fest['id']}/event-seats?show={f1['id']}", buyer)[1]
check('standing tickets left go down, table seats are held', t['standingLeft']['FP'] == 397 and set(t['taken']) == {'VT-T2-1', 'VT-T2-2'}, t)
st, q = quote(fest['id'], 12, rate(f1['id'], None, {'FP': 12}))
check('standing within the order limit is fine', st == 200, (st, q))

# Search
st, res = call('POST', '/search/events', buyer, {})
names = [x['title'] for x in res['events']] if st == 200 else []
check('event search lists the events with shows and prices', st == 200 and len(names) == 3 and all(x['shows'] and x['from'] for x in res['events']), (st, names))
o = next(x for x in res['events'] if x['title'].startswith('The Big Laugh'))
check('search: venue, city, line-up, early bird', o['venue'] == 'Rangmanch Auditorium' and o['city'] == 'Mumbai' and 'Rohan Kapoor' in o['lineUp'] and o['earlyBird'], o)
st, res = call('POST', '/public/search/events', None, {})
check('public event search answers (Open price or log in)', st in (200, 401), st)

# Channels: admin switch for the Marketplace, seller choice for websites
st, cur = call('GET', '/admin/events/settings', admin)
check('admin event channel settings', st == 200 and cur['marketplace'] and cur['portalB2C'], (st, cur))
call('PUT', '/admin/events/settings', admin, {**cur, 'marketplace': False})
items2 = call('GET', '/marketplace?pageSize=200', buyer)[1]['items']
check('admin switches events off the Marketplace', not any(i['category'] == 'Event' for i in items2))
st, r = call('GET', f"/marketplace/{comedy['id']}", buyer)
check('and the event page is not open to agents then', st == 404, st)
call('PUT', '/admin/events/settings', admin, {**cur, 'portalB2C': False})
cat = call('GET', '/sites/wanderlust/catalog?category=Event')[1]
check('admin switches events off traveller websites (B2C)', isinstance(cat, list) and len(cat) == 0, cat)
call('PUT', '/admin/events/settings', admin, cur)
cat = call('GET', '/sites/wanderlust/catalog?category=Event')[1]
check('switched back on: the supplier event is on the partner website again', isinstance(cat, list) and any(c['title'].startswith('The Big Laugh') for c in cat), cat)
st, it = call('GET', f"/sites/wanderlust/catalog/{comedy['id']}")
check('website item carries the event with prices', st == 200 and it.get('event') and len(it['event']['sections']) == 3, (st, it and it.get('event') and 'ok'))

# Seller: a new event listing with seating
d1 = (date.today() + timedelta(days=50)).isoformat()
event = {'eventType': 'Concert', 'organiser': 'Test Org', 'venueName': 'Test Hall', 'city': 'Goa', 'venueKind': 'Hall',
         'sections': [{'id': 'A', 'name': 'Front', 'kind': 'Seated', 'x': 10, 'y': 10, 'w': 80, 'h': 20, 'price': 1000, 'rows': 2, 'seatsPerRow': 10, 'blocked': ['A-A1']},
                      {'id': 'B', 'name': 'Tables', 'kind': 'Tables', 'x': 10, 'y': 40, 'w': 80, 'h': 20, 'price': 1500, 'tables': 2, 'seatsPerTable': 4},
                      {'id': 'C', 'name': 'Floor', 'kind': 'Standing', 'x': 10, 'y': 70, 'w': 80, 'h': 20, 'price': 500, 'capacity': 50}],
         'shows': [{'id': '', 'start': f'{d1}T19:00'}, {'id': '', 'start': f'{d1}T22:00'}], 'maxPerOrder': 8, 'holdMinutes': 10}
body = {'category': 'Event', 'title': 'Test concert', 'description': 'Test', 'origin': '', 'destination': '', 'startDate': None, 'endDate': None,
        'totalQuantity': 1, 'unit': 'ticket', 'currency': 'INR', 'netPrice': 0, 'visibility': 'Private', 'bookingMode': 'Offline', 'apiDistribution': False,
        'attributes': {}, 'images': [], 'gstPercent': 0, 'useRateCalendar': False, 'event': event}
st, inv = call('POST', '/inventory', coastal, body)
check('seller creates an event listing with seating', st in (200, 201), (st, inv))
if st in (200, 201):
    check('stock = tickets per show x shows, price = cheapest section', inv['totalQuantity'] == (19 + 8 + 50) * 2 and inv['netPrice'] == 500, (inv['totalQuantity'], inv['netPrice']))
    check('details filled from the event (venue, city, date)', inv['attributes']['venue'] == 'Test Hall' and inv['origin'] == 'Goa' and inv['startDate'][:10] == d1, (inv['attributes'], inv['origin']))
    st, r = call('PUT', f"/inventory/{inv['id']}", coastal, {**body, 'event': {**event, 'venueName': ''}})
    check('an event needs the venue name', st == 400 and 'venue' in r['message'].lower(), (st, r))
    st, r = call('PUT', f"/inventory/{inv['id']}", coastal, {**body, 'event': {**event, 'sections': [{**event['sections'][0], 'price': 0}]}})
    check('a section needs a price', st == 400 and 'price' in r['message'], (st, r))
    st, r = call('PUT', f"/inventory/{inv['id']}", coastal, {**body, 'event': {**event, 'shows': [event['shows'][0], event['shows'][0]]}})
    check('the same show twice is refused', st == 400 and 'twice' in r['message'], (st, r))
    st, r = call('PUT', f"/inventory/{inv['id']}", coastal, {**body, 'event': {**event, 'earlyBirdPercent': 10}})
    check('early bird needs its last day', st == 400 and 'Early bird' in r['message'], (st, r))
    shaped = {**event, 'layout': 'fan', 'stageX': 40, 'stageY': 30, 'stageW': 20, 'stageRound': True,
              'sections': [{**event['sections'][0], 'blocked': [], 'arc': 60, 'taper': 2, 'rotate': 15}, {**event['sections'][2], 'shape': 'Kidney'}]}
    st, r = call('PUT', f"/inventory/{inv['id']}", coastal, {**body, 'event': shaped})
    ev2 = r.get('event') if st == 200 else None
    check('layout shapes saved: arc, rows widening, turn, kidney zone, round centre stage', ev2 and ev2['sections'][0]['arc'] == 60 and ev2['sections'][0]['taper'] == 2 and ev2['sections'][0]['rotate'] == 15
          and ev2['sections'][1]['shape'] == 'Kidney' and ev2['stageRound'] and ev2['stageY'] == 30 and ev2['layout'] == 'fan', (st, r if st != 200 else ev2 and ev2['sections']))
    check('rows widening: 10 + 12 seats, plus the zone, per show', st == 200 and r['totalQuantity'] == (10 + 12 + 50) * 2, st == 200 and r['totalQuantity'])
    st, r = call('PUT', f"/inventory/{inv['id']}", coastal, {**body, 'event': {**event, 'sections': [{**event['sections'][0], 'blocked': [], 'rows': 6, 'seatsPerRow': 4, 'taper': -1}]}})
    check('narrowing rows that would end empty are refused', st == 400 and 'empty' in r['message'], (st, r))
st, r = call('POST', '/inventory', coastal, {**body, 'category': 'Holidays', 'title': 'Not an event'})
check('seating only on event listings', st == 400 and 'event' in r['message'].lower(), (st, r))

print('\nFAILURES:', ', '.join(fails) if fails else 'none')
sys.exit(1 if fails else 0)
