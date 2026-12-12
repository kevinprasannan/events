"""Cruises: sail dates, cabin categories, per-person fares (2 sharing, single, 3rd / 4th adult, child), port charges and gratuities per guest,
cabins held per sail date, booking rules, cruise search (agent, public), seller listing with a cruise.
Run on fresh demo data: python tests/api/cruisecheck.py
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


buyer, coastal = login('buyer@demo.m4t'), login('coastal@demo.m4t')
items = call('GET', '/marketplace?pageSize=200', buyer)[1]['items']
cr = next(i for i in items if i['title'] == '4-Night Penang & Phuket Cruise from Singapore')
full = call('GET', f"/marketplace/{cr['id']}", buyer)[1]
c = full.get('cruise')
check('the listing carries the cruise (ship, days, cabins, sail dates)', c and c['ship'] == 'Azure Navigator' and len(c['days']) == 5 and len(c['cabins']) == 4 and len(c['sailings']) == 5, c and (c['ship'], len(c['days'])))
check('itinerary: ports with times and a sea day', c['days'][1]['port'] == 'Penang' and c['days'][1]['arrive'] == '13:00' and c['days'][3]['atSea'], c['days'][1])
s1 = c['sailings'][0]
fare = {f['cabinId']: f for f in s1['fares']}
check('fares shown per person at the buyer level (above the seller price)', fare['I1']['perPerson'] > 32500, fare['I1'])
check('port charges and gratuities per guest', c['portCharges'] == 6200 and c['gratuities'] == 2900)

left = call('GET', f"/marketplace/{cr['id']}/cruise-cabins", buyer)[1]
l1 = next(x for x in left if x['sailingId'] == s1['id'])
check('cabins left per sail date and category', l1['left'] == {'I1': 12, 'O1': 8, 'B1': 6, 'S1': 2}, l1)

def quote(rooms, sid=s1['id'], d=None, qty=None):
    return call('POST', '/marketplace/quote', buyer, {'inventoryId': cr['id'], 'quantity': qty or max(1, len(rooms or [])), 'travelDate': d or s1['date'][:10], 'nights': None,
                                                       'rate': {'optionId': 'cruise', 'guided': False, 'extras': [], 'cruise': {'sailingId': sid, 'rooms': rooms}} if rooms is not None else None})
ch = 6200 + 2900
fee = lambda q: q.get('platformFee') or 0
st, q = quote([{'cabinId': 'I1', 'adults': 2, 'children': 0}])
check('quote: interior for 2 = 2 x per person + charges x 2', st == 200 and abs(q['total'] - fee(q) - (2 * fare['I1']['perPerson'] + 2 * ch)) < 1, (st, q))
check('quote explains the sailing, cabins and charges', 'Sailing' in (q.get('details') or '') and 'Interior' in q['details'], q)
st, q = quote([{'cabinId': 'I1', 'adults': 1, 'children': 0}])
check('quote: one guest pays the single fare', st == 200 and abs(q['total'] - fee(q) - (fare['I1']['single'] + ch)) < 1, (st, q))
st, q = quote([{'cabinId': 'I1', 'adults': 3, 'children': 0}])
check('quote: 3rd adult at the 3rd-guest fare', st == 200 and abs(q['total'] - fee(q) - (2 * fare['I1']['perPerson'] + fare['I1']['third'] + 3 * ch)) < 1, (st, q))
st, q = quote([{'cabinId': 'I1', 'adults': 2, 'children': 2}])
check('quote: children 3 and 4 at the child fare', st == 200 and abs(q['total'] - fee(q) - (2 * fare['I1']['perPerson'] + 2 * fare['I1']['child'] + 4 * ch)) < 1, (st, q))
st, q = quote([{'cabinId': 'S1', 'adults': 1, 'children': 0}])
check('quote: suite alone without a single fare = 2 x per person', st == 200 and abs(q['total'] - fee(q) - (2 * fare['S1']['perPerson'] + ch)) < 1, (st, q))
st, q = quote([{'cabinId': 'I1', 'adults': 2, 'children': 0}, {'cabinId': 'B1', 'adults': 2, 'children': 1}])
check('quote: two cabins of different categories', st == 200 and abs(q['total'] - fee(q) - (2 * fare['I1']['perPerson'] + 2 * fare['B1']['perPerson'] + fare['B1']['child'] + 5 * ch)) < 2, (st, q))
st, q = quote(None)
check("quote without cabins = cheapest cabin for 2 (search 'from')", st == 200 and abs(q['total'] - fee(q) - (2 * fare['I1']['perPerson'] + 2 * ch)) < 1, (st, q))
st, q = quote([{'cabinId': 'I1', 'adults': 5, 'children': 0}])
check('more guests than the cabin takes is refused', st == 400 and 'up to 4' in q['message'], (st, q))
st, q = quote([{'cabinId': 'I1', 'adults': 0, 'children': 2}])
check('a cabin without an adult is refused', st == 400 and 'adult' in q['message'], (st, q))
st, q = quote([{'cabinId': 'I1', 'adults': 2, 'children': 0}], sid='nope', d=(date.today() + timedelta(days=15)).isoformat())
check('a date with no sailing is refused', st == 400 and 'No sailing' in q['message'], (st, q))
st, q = quote([{'cabinId': 'S1', 'adults': 2, 'children': 0}] * 3)
check('more cabins than left is refused', st == 400 and 'Only 2' in q['message'], (st, q))
st, q = quote([{'cabinId': 'I1', 'adults': 2, 'children': 0}], qty=2)
check('cabins must match the booking quantity', st == 400, (st, q))

def book(rooms, names, sid=s1['id']):
    return call('POST', '/bookings', buyer, {'inventoryId': cr['id'], 'quantity': len(rooms), 'travelDate': s1['date'][:10], 'customerName': 'Cruise Lead', 'customerPhone': '9000000071', 'notes': None,
                                              'payDirect': True, 'travellers': [{'name': n, 'age': 30, 'gender': 'Male'} for n in names],
                                              'rate': {'optionId': 'cruise', 'guided': False, 'extras': [], 'cruise': {'sailingId': sid, 'rooms': rooms}}})
st, r = book([{'cabinId': 'S1', 'adults': 2, 'children': 0}], ['Asha Rao'])
check('every guest needs a name', st == 400 and 'each guest' in r['message'], (st, r))
st, r = call('POST', '/bookings', buyer, {'inventoryId': cr['id'], 'quantity': 1, 'travelDate': s1['date'][:10], 'customerName': 'X', 'customerPhone': '9000000071', 'payDirect': True, 'travellers': [{'name': 'A'}], 'rate': None})
check('booking without choosing cabins is refused', st == 400 and 'cabin' in r['message'].lower(), (st, r))
st, b = book([{'cabinId': 'S1', 'adults': 2, 'children': 0}, {'cabinId': 'I1', 'adults': 2, 'children': 1}], ['Asha Rao', 'Vikram Rao', 'Ravi Kumar', 'Meena Kumar', 'Kid Kumar'])
check('booking two cabins with five guests', st == 200 and b['quantity'] == 2, (st, b))
if st == 200:
    check('booking date = the sail date, details on the booking', b['travelDate'][:10] == s1['date'][:10] and 'Junior Suite' in (b.get('serviceDetails') or ''), (b['travelDate'], b.get('serviceDetails')))
    l1 = next(x for x in call('GET', f"/marketplace/{cr['id']}/cruise-cabins", buyer)[1] if x['sailingId'] == s1['id'])
    check('cabins are held on that sail date', l1['left']['S1'] == 1 and l1['left']['I1'] == 11, l1)
    l2 = next(x for x in call('GET', f"/marketplace/{cr['id']}/cruise-cabins", buyer)[1] if x['sailingId'] == c['sailings'][1]['id'])
    check('other sail dates are not touched', l2['left']['S1'] == 2, l2)
    st2, b2 = book([{'cabinId': 'S1', 'adults': 2, 'children': 0}, {'cabinId': 'S1', 'adults': 2, 'children': 0}], ['A B', 'C D', 'E F', 'G H'])
    check('the last suite cannot be sold twice', st2 == 400 and 'Only 1' in b2['message'], (st2, b2))
    st3, _ = call('POST', f"/bookings/{b['id']}/cancel", buyer, {'reason': 'Plans changed'})
    l1 = next(x for x in call('GET', f"/marketplace/{cr['id']}/cruise-cabins", buyer)[1] if x['sailingId'] == s1['id'])
    check('cancelling frees the cabins', st3 == 200 and l1['left']['S1'] == 2 and l1['left']['I1'] == 12, (st3, l1))

# Search
st, res = call('POST', '/search/cruises', buyer, {'guests': 2})
names = [x['title'] for x in res['cruises']] if st == 200 else []
check('cruise search lists the demo cruises', st == 200 and '4-Night Penang & Phuket Cruise from Singapore' in names and '3-Night Arabian Gulf Cruise from Dubai' in names, (st, names))
o = next(x for x in res['cruises'] if x['title'].startswith('4-Night'))
check('search result: route, sea days, dates and cabin-type fares', o['ports'][:3] == ['Singapore', 'Penang', 'Phuket'] and o['seaDays'] == 1 and len(o['dates']) == 5 and [k['kind'] for k in o['dates'][0]['kinds']] == ['Interior', 'Ocean View', 'Balcony', 'Suite'], o)
check('search fare per person = the listing fare', abs(o['dates'][0]['kinds'][0]['perPerson'] - fare['I1']['perPerson']) < 1, (o['dates'][0]['kinds'][0], fare['I1']))
st, res = call('POST', '/search/cruises', buyer, {'guests': 2, 'destination': 'Phuket'})
check('filter by destination', st == 200 and [x['title'] for x in res['cruises']] == ['4-Night Penang & Phuket Cruise from Singapore'], res)
first = date.fromisoformat(s1['date'][:10])
st, res = call('POST', '/search/cruises', buyer, {'guests': 2, 'month': first.strftime('%Y-%m')})
check('filter by month keeps only that month', st == 200 and all(d['date'][:7] == first.strftime('%Y-%m') for x in res['cruises'] for d in x['dates']), res)
st, res = call('POST', '/search/cruises', buyer, {'guests': 4, 'port': 'Dubai'})
kinds = [k['kind'] for k in res['cruises'][0]['dates'][0]['kinds']] if st == 200 and res['cruises'] else []
check('4 guests: only cabins that take 4 (Dubai interior / ocean view take 3)', kinds == ['Balcony', 'Suite'], kinds)
st, res = call('POST', '/search/cruises', buyer, {'guests': 2, 'nightsMin': 8})
check('filter by length', st == 200 and not any(x['title'].startswith('4-Night') for x in res['cruises']), res)
st, res = call('POST', '/public/search/cruises', None, {'guests': 2})
check('public cruise search answers (Open price or log in, as admin set)', st in (200, 401), st)

# Seller: a new listing with a cruise
d1, d2 = (date.today() + timedelta(days=40)).isoformat(), (date.today() + timedelta(days=47)).isoformat()
cruise = {'line': 'Test Line', 'ship': 'Test Star', 'nights': 2, 'region': 'Test Sea', 'embarkPort': 'Chennai',
          'days': [{'day': 1, 'port': 'Chennai', 'country': 'India', 'depart': '18:00', 'atSea': False}, {'day': 2, 'port': 'At sea', 'atSea': True}, {'day': 3, 'port': 'Chennai', 'arrive': '07:00', 'atSea': False}],
          'cabins': [{'id': 'I1', 'name': 'Inside', 'kind': 'Interior', 'maxGuests': 3}, {'id': 'B1', 'name': 'Balcony', 'kind': 'Balcony', 'maxGuests': 4}],
          'sailings': [{'id': '', 'date': d1, 'fares': [{'cabinId': 'I1', 'perPerson': 9000, 'cabins': 5}, {'cabinId': 'B1', 'perPerson': 14000, 'cabins': 3}]},
                       {'id': '', 'date': d2, 'fares': [{'cabinId': 'I1', 'perPerson': 8500, 'cabins': 4}]}],
          'portCharges': 1500, 'gratuities': 0, 'passportRequired': False, 'childMaxAge': 11}
body = {'category': 'Cruise', 'title': 'Test weekend cruise', 'description': 'Test', 'origin': '', 'destination': '', 'startDate': None, 'endDate': None,
        'totalQuantity': 1, 'unit': 'cabin', 'currency': 'INR', 'netPrice': 0, 'visibility': 'Private', 'bookingMode': 'Offline', 'apiDistribution': False,
        'attributes': {}, 'images': [], 'gstPercent': 0, 'useRateCalendar': False, 'cruise': cruise}
st, inv = call('POST', '/inventory', coastal, body)
check('seller creates a cruise listing', st in (200, 201), (st, inv))
if st in (200, 201):
    check('stock = cabins for sale, from price = cheapest cabin for 2', inv['totalQuantity'] == 12 and inv['netPrice'] == 17000, (inv['totalQuantity'], inv['netPrice']))
    check('dates from the sail dates, details filled from the cruise', inv['startDate'][:10] == d1 and inv['endDate'][:10] == d2 and inv['attributes']['shipName'] == 'Test Star' and inv['origin'] == 'Chennai', (inv['startDate'], inv['attributes']))
    st, r = call('PUT', f"/inventory/{inv['id']}", coastal, {**body, 'cruise': {**cruise, 'ship': ''}})
    check('a cruise needs the ship name', st == 400 and 'ship' in r['message'], (st, r))
    st, r = call('PUT', f"/inventory/{inv['id']}", coastal, {**body, 'cruise': {**cruise, 'sailings': [{'id': '', 'date': d1, 'fares': [{'cabinId': 'I1', 'perPerson': -5, 'cabins': 5}]}]}})
    check('negative fares are refused', st == 400, (st, r))
    st, r = call('PUT', f"/inventory/{inv['id']}", coastal, {**body, 'cruise': {**cruise, 'sailings': [cruise['sailings'][0], {**cruise['sailings'][0]}]}})
    check('the same sail date twice is refused', st == 400 and 'twice' in r['message'], (st, r))
st, r = call('POST', '/inventory', coastal, {**body, 'category': 'Holidays', 'title': 'Not a cruise'})
check('cruise details only on cruise listings', st == 400 and 'cruise' in r['message'].lower(), (st, r))

print('\nFAILURES:', ', '.join(fails) if fails else 'none')
sys.exit(1 if fails else 0)
