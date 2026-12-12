"""Date-wise rates (rate calendar), owner's question 25 Nov 2026: "set a different price and count for each date, e.g. series fares on several
departure dates or hotel night rates with weekend pricing: is it working?". A seller sets weekday / weekend prices with 15 each, closes a
date; buyers get the date's price (a stay across weekday + weekend = each night's own price); a booking takes stock only from its dates;
more than the date's count, or a closed date, is refused; cancelling gives the stock back.
Run on a normally started API with demo data: python tests/api/ratecalcheck.py
"""
import json, sys, datetime as dt, urllib.request as u, urllib.error
sys.stdout.reconfigure(encoding='utf-8')
B = 'http://localhost:5082/api'
fails = []
def call(m, p, t=None, b=None):
    h = {'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + t} if t else {})}
    r = u.Request(B + p, method=m, data=json.dumps(b).encode() if b is not None else None, headers=h)
    try:
        with u.urlopen(r, timeout=40) as res:
            body = res.read(); return res.status, (json.loads(body) if body else None)
    except urllib.error.HTTPError as e:
        body = e.read()
        try: return e.code, json.loads(body) if body else None
        except Exception: return e.code, body.decode()[:300]
def check(name, ok, info=None):
    print(('OK   ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {info}'))
    if not ok: fails.append(name)
def login(i, pw='Demo@1234'): return call('POST', '/auth/login', b={'identifier': i, 'password': pw})[1]['token']

seller = login('coastal@demo.m4t'); buyer = login('globe@demo.m4t')
hotel = next(i for i in call('GET', '/inventory', seller)[1] if i.get('useRateCalendar') and i['category'] == 'Hotel')
# Next Mon..Sun two weeks out
today = dt.date.today()
mon = today + dt.timedelta(days=(7 - today.weekday()) % 7 + 14)
fri, sat, sun = mon + dt.timedelta(days=4), mon + dt.timedelta(days=5), mon + dt.timedelta(days=6)
D = lambda d: d.isoformat()

st, r = call('POST', f"/inventory/{hotel['id']}/rates/bulk", seller, {'from': D(mon), 'to': D(sun), 'weekdays': None, 'netPrice': 5000, 'quantity': 15, 'closed': False})
check('seller sets the week at 5,000 with 15 rooms a night', st == 200 and r['changed'] == 7, (st, r))
st, r = call('POST', f"/inventory/{hotel['id']}/rates/bulk", seller, {'from': D(mon), 'to': D(sun), 'weekdays': ['Friday', 'Saturday'], 'netPrice': 7000, 'quantity': None, 'closed': None})
check('weekend nights (Fri, Sat) at 7,000', st == 200 and r['changed'] == 2, (st, r))
wed = mon + dt.timedelta(days=2)
st, r = call('POST', f"/inventory/{hotel['id']}/rates/bulk", seller, {'from': D(wed), 'to': D(wed), 'weekdays': None, 'netPrice': None, 'quantity': None, 'closed': True})
check('one date closed', st == 200 and r['changed'] == 1, (st, r))
st, rates = call('GET', f"/inventory/{hotel['id']}/rates?from={D(mon)}&to={D(sun)}", seller)
by = {x['date'][:10]: x for x in rates}
check('calendar: weekday 5,000 · Fri/Sat 7,000 · 15 each · Wed closed',
      by[D(mon)]['netPrice'] == 5000 and by[D(fri)]['netPrice'] == 7000 and by[D(sat)]['netPrice'] == 7000 and by[D(sun)]['netPrice'] == 5000
      and all(x['totalQuantity'] == 15 and x['availableQuantity'] == 15 for x in rates) and by[D(wed)]['isClosed'], [(k, v['netPrice'], v['availableQuantity'], v['isClosed']) for k, v in by.items()])

def quote(day, nights, qty=1):
    return call('POST', '/marketplace/quote', buyer, {'inventoryId': hotel['id'], 'quantity': qty, 'travelDate': D(day), 'nights': nights})
st, qm = quote(mon, 1); st2, qf = quote(fri, 1)
check('buyer: weekday night cheaper than the weekend night (each with the buyer\'s markup)', st == 200 and st2 == 200 and qf['unitPrice'] > qm['unitPrice'], (qm, qf))
st, q3 = quote(thu := mon + dt.timedelta(days=3), 3)
check('a stay Thu-Fri-Sat = each night at its own price', st == 200 and abs(q3['total'] - (qm['unitPrice'] + 2 * qf['unitPrice'])) < 1, (q3, qm['unitPrice'], qf['unitPrice']))
st, r = quote(wed, 1)
check('closed date cannot be quoted', st == 400, (st, r))
st, r = quote(sat, 1, qty=16)
check('more than the 15 rooms left on a date is refused', st == 400, (st, r))

def book(day, nights, qty):
    return call('POST', '/bookings', buyer, {'inventoryId': hotel['id'], 'quantity': qty, 'travelDate': D(day), 'nights': nights, 'travellers': [{'name': 'Ravi Kumar'}],
                                            'customerName': 'Ravi Kumar', 'customerPhone': '+91 90000 00001', 'notes': None, 'payDirect': True})
st, b = book(fri, 2, 3)
check('booking 3 rooms for Fri + Sat', st == 200, (st, b))
st, rates = call('GET', f"/inventory/{hotel['id']}/rates?from={D(mon)}&to={D(sun)}", seller)
by = {x['date'][:10]: x for x in rates}
check('stock taken only from Fri and Sat (12 left), the other nights still 15', by[D(fri)]['availableQuantity'] == 12 and by[D(sat)]['availableQuantity'] == 12
      and by[D(thu)]['availableQuantity'] == 15 and by[D(sun)]['availableQuantity'] == 15, [(k, v['availableQuantity']) for k, v in by.items()])
st, r = call('POST', f"/bookings/{b['id']}/cancel", buyer, {'reason': 'test'})
if st >= 400: st, r = call('POST', f"/bookings/{b['id']}/reject", seller, {'reason': 'test'})
st, rates = call('GET', f"/inventory/{hotel['id']}/rates?from={D(mon)}&to={D(sun)}", seller)
by = {x['date'][:10]: x for x in rates}
check('cancelling gives the rooms back on those dates', by[D(fri)]['availableQuantity'] == 15 and by[D(sat)]['availableQuantity'] == 15, [(k, v['availableQuantity']) for k, v in by.items()])
st, r = book(wed, 1, 1)
check('booking a closed date is refused', st == 400, (st, r))

# ---- Flight series fares: the same flight on several departure dates, each with its own fare and seats ----
pa = login('test.premiumplusapi@test.m4t'); hs = login('test.basic@test.m4t')
sq = next(i for i in call('GET', '/inventory', pa)[1] if 'SQ 511' in i['title'])
st, full = call('GET', f"/inventory/{sq['id']}", pa)
KEYS = ('category', 'title', 'description', 'origin', 'destination', 'startDate', 'endDate', 'totalQuantity', 'unit', 'currency', 'netPrice', 'visibility', 'bookingMode',
        'apiDistribution', 'status', 'attributes', 'images', 'inclusions', 'exclusions', 'cancellationPolicy', 'terms', 'gstPercent', 'agentMarkupType', 'agentMarkup',
        'handshakeMarkupType', 'handshakeMarkup', 'openMarkupType', 'openMarkup', 'allMarkets', 'markets', 'allowResale', 'advertiseDeal', 'allowPartnerChannels')
body = {k: full[k] for k in KEYS}; body.update({'selectedAgentIds': [], 'useRateCalendar': True, 'bookingMode': 'Online', 'title': 'TEST - BLR → SIN series fare | Singapore Airlines SQ 511', 'totalQuantity': 0, 'netPrice': 0})
# (a listing with bookings can't switch to the calendar, so the series fare is a new listing, as a seller would add it)
st, r = call('POST', '/inventory', pa, body)
check('new flight listing with date-wise rates (series fare)', st in (200, 201) and r.get('useRateCalendar'), (st, r if st != 200 else None))
sq = r
d1, d2, d3 = mon, mon + dt.timedelta(days=7), mon + dt.timedelta(days=14)
for d, price in ((d1, 20000), (d2, 24000), (d3, 18000)):
    call('POST', f"/inventory/{sq['id']}/rates/bulk", pa, {'from': D(d), 'to': D(d), 'weekdays': None, 'netPrice': price, 'quantity': 15, 'closed': False})
def fsearch(d):
    st, r = call('POST', '/flights/search', hs, {'tripType': 'OneWay', 'legs': [{'from': 'BLR', 'to': 'SIN', 'date': D(d)}], 'adults': 1, 'children': 0, 'infants': 0, 'cabin': None})
    return next((o for f in r['legs'][0]['flights'] for o in f['offers'] if o['offerId'] == f"inv:{sq['id']}"), None)
o1, o2, o3 = fsearch(d1), fsearch(d2), fsearch(d3)
check('flight search: each departure date shows its own fare (24,000 > 20,000 > 18,000)', o1 and o2 and o3 and o2['price'] > o1['price'] > o3['price'], [x and x['price'] for x in (o1, o2, o3)])
check('a date without a fare shows no seats', fsearch(d1 + dt.timedelta(days=1)) is None)
st, fb = call('POST', '/flights/book', hs, {'legs': [{'offerId': o2['offerId'], 'date': D(d2)}], 'adults': 2, 'children': 0, 'infants': 0, 'payOnCredit': True,
                                            'travellers': [{'name': 'Ravi Kumar', 'age': 30}, {'name': 'Meera Kumar', 'age': 28}], 'customerName': 'Ravi Kumar', 'customerPhone': '+91 90000 00001', 'notes': None})
check("handshake buyer books 2 seats on the 2nd date: confirmed on credit at that date's fare", st == 200 and fb[0]['status'] == 'Confirmed' and abs(fb[0]['total'] - 2 * o2['price']) < 1, (st, fb))
st, rates = call('GET', f"/inventory/{sq['id']}/rates?from={D(d1)}&to={D(d3)}", pa)
left = {x['date'][:10]: x['availableQuantity'] for x in rates}
check('seats taken only on that date (13 left), the other dates still 15', left.get(D(d2)) == 13 and left.get(D(d1)) == 15 and left.get(D(d3)) == 15, left)

print('\n' + (f'{len(fails)} FAILED: ' + ', '.join(fails) if fails else 'ALL OK'))
sys.exit(1 if fails else 0)
