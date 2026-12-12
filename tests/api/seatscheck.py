"""Seats button (owner, 26 Nov 2026: "after opening inventory I want to add or reduce or block seats possible?"; chose a quick Seats button,
per date too, per fare bucket, history log): add / reduce / block / release on an ordinary listing, a flight with fare buckets, a date-wise
listing and a series fare (buckets by date); booked seats are never touched; blocked seats can't be booked; edit keeps blocked seats;
who may use it. Run on a normally started API with sample data: python tests/api/seatscheck.py
"""
import json, sys, datetime as dt, urllib.request as u, urllib.error
sys.stdout.reconfigure(encoding='utf-8')
B = 'http://localhost:5082/api'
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
def login(i, pw='Demo@1234'): return call('POST', '/auth/login', b={'identifier': i, 'password': pw})[1]['token']
seller = login('test.premiumplusapi@test.m4t'); buyer = login('test.basic@test.m4t'); other = login('skyline@demo.m4t')
D = lambda d: d.isoformat()
today = dt.date.today()
def seats(i, t=seller, **b): return call('POST', f'/inventory/{i}/seats', t, b)
def view(i, t=seller): return call('GET', f'/inventory/{i}/seats', t)
mine = call('GET', '/inventory', seller)[1]
KEYS = ('category', 'title', 'description', 'origin', 'destination', 'startDate', 'endDate', 'totalQuantity', 'unit', 'currency', 'netPrice', 'visibility', 'bookingMode',
        'apiDistribution', 'status', 'attributes', 'images', 'inclusions', 'exclusions', 'cancellationPolicy', 'terms', 'gstPercent', 'agentMarkupType', 'agentMarkup',
        'handshakeMarkupType', 'handshakeMarkup', 'openMarkupType', 'openMarkup', 'allMarkets', 'markets', 'allowResale', 'advertiseDeal', 'allowPartnerChannels')

# ---- 1. an ordinary listing (no dates, no buckets): a new one so the numbers are exact ----
src = next(i for i in mine if i['category'] == 'Activity' and not i['useRateCalendar'] and i['status'] == 'Active')
full = call('GET', f"/inventory/{src['id']}", seller)[1]
body = {k: full[k] for k in KEYS}
body.update({'selectedAgentIds': [], 'title': 'TEST - Seats check activity', 'totalQuantity': 10, 'netPrice': 1000, 'bookingMode': 'Online', 'visibility': 'SelectedAgents',
             'startDate': D(today + dt.timedelta(days=2)), 'endDate': D(today + dt.timedelta(days=60)), 'useRateCalendar': False})
body['selectedAgentIds'] = [a['id'] for a in call('GET', '/inventory/selectable-agents', seller)[1]]
st, inv = call('POST', '/inventory', seller, body)
check('test listing: 10 for sale', st in (200, 201) and inv['totalQuantity'] == 10, (st, inv))
L = inv['id']
st, v = view(L)
check('Seats view: for sale 10, sold 0, blocked 0, left 10, supported', st == 200 and (v['forSale'], v['sold'], v['blocked'], v['available']) == (10, 0, 0, 10) and v['supported'], v)
st, r = seats(L, action='add', quantity=5, note='Extra allotment from the supplier')
check('add 5 -> 15 for sale', st == 200 and r['view']['forSale'] == 15 and r['view']['available'] == 15 and 'added' in r['message'], (st, r))
def book(i, qty, day, t=buyer):
    return call('POST', '/bookings', t, {'inventoryId': i, 'quantity': qty, 'travelDate': D(day), 'travellers': [{'name': f'Pax {k + 1}'} for k in range(qty)],
                                        'customerName': 'Pax 1', 'customerPhone': '+91 90000 00001', 'notes': None, 'payDirect': False})
st, bk = book(L, 4, today + dt.timedelta(days=5))
check('a handshake buyer books 4', st == 200, (st, bk))
st, v = view(L)
check('after the booking: 15 for sale, 4 sold, 11 left', (v['forSale'], v['sold'], v['available']) == (15, 4, 11), v)
st, r = seats(L, action='reduce', quantity=12)
check('reduce more than the unsold is refused (booked seats never touched)', st == 400 and '11' in json.dumps(r), (st, r))
st, r = seats(L, action='reduce', quantity=1)
check('reduce 1 -> 14 for sale, 10 left', st == 200 and (r['view']['forSale'], r['view']['available']) == (14, 10), r)
st, r = seats(L, action='block', quantity=3, note='Kept for walk-in customers')
check('block 3 -> 11 for sale, 3 blocked, 7 left', st == 200 and (r['view']['forSale'], r['view']['blocked'], r['view']['available'], r['view']['sold']) == (11, 3, 7, 4), r)
inv2 = call('GET', f'/inventory/{L}', seller)[1]
check('listing shows 3 blocked', inv2['blockedQuantity'] == 3 and inv2['availableQuantity'] == 7, (inv2['blockedQuantity'], inv2['availableQuantity']))
st, r = seats(L, action='release', quantity=4)
check('release more than blocked refused', st == 400, (st, r))
st, r = seats(L, action='block', quantity=7)
check('block all the rest -> sold out', st == 200 and r['view']['available'] == 0 and call('GET', f'/inventory/{L}', seller)[1]['status'] == 'SoldOut', r)
st, bk = book(L, 1, today + dt.timedelta(days=5))
check('blocked seats can\'t be booked', st == 400, (st, bk))
st, r = seats(L, action='release', quantity=10)
check('release 10 -> back on sale, active again', st == 200 and r['view']['available'] == 10 and r['view']['blocked'] == 0 and call('GET', f'/inventory/{L}', seller)[1]['status'] == 'Active', r)
st, v = view(L)
h = v['history']
check('history: 5 changes, newest first, with who / note / after', len(h) == 5 and h[0]['action'] == 'release' and any(x['note'] == 'Kept for walk-in customers' for x in h) and h[0]['byName'] and 'For sale' in h[0]['after'], h[:2])
check('bad action / quantity refused', seats(L, action='steal', quantity=1)[0] == 400 and seats(L, action='add', quantity=0)[0] == 400)
check('another agency can\'t see or change it', view(L, other)[0] == 404 and seats(L, other, action='add', quantity=1)[0] == 404)
check('the buyer can\'t either', seats(L, buyer, action='block', quantity=1)[0] == 404)
check('read-only staff can\'t change seats', seats(L, login('neha@staff.m4t'), action='add', quantity=1)[0] == 403)

# ---- 2. a flight with fare buckets (no dates) ----
fsrc = next((i for i in mine if i['category'] == 'Airline' and i.get('fareBuckets') and not i['useRateCalendar']), None)
if fsrc:
    F = fsrc['id']
    st, v = view(F)
    bk_ = v['buckets']
    check('flight: buckets listed with sold / left / blocked', st == 200 and len(bk_) >= 2 and all('left' in b for b in bk_), v)
    last = bk_[-1]
    st, r = seats(F, action='block', quantity=2, bucketId=last['id'], note='Group hold')
    nb = next(b for b in r['view']['buckets'] if b['id'] == last['id']) if st == 200 else {}
    check(f"block 2 in {last['name']}: its seats -2, blocked +2", st == 200 and nb['seats'] == last['seats'] - 2 and nb['blocked'] == last['blocked'] + 2, (st, r))
    check('a bucket must be picked when there are several', seats(F, action='add', quantity=1)[0] == 400)
    full = call('GET', f'/inventory/{F}', seller)[1]
    check('the listing carries the blocked seats on the bucket', any(b['id'] == last['id'] and b['blocked'] >= 2 for b in full['fareBuckets']), full['fareBuckets'])
    ebody = {k: full[k] for k in KEYS}; ebody.update({'selectedAgentIds': [a['id'] for a in full['selectedAgents']], 'useRateCalendar': False, 'fareBuckets': full['fareBuckets']})
    st, e = call('PUT', f'/inventory/{F}', seller, ebody)
    check('editing the listing keeps the blocked seats', st == 200 and any(b['id'] == last['id'] and b['blocked'] == nb['blocked'] for b in e['fareBuckets']), (st, e if st != 200 else e['fareBuckets']))
    first = bk_[0]
    st, r = seats(F, action='reduce', quantity=first['left'] + 1, bucketId=first['id'])
    check('reduce more than a bucket\'s unsold refused', st == 400, (st, r))
    st, r = seats(F, action='release', quantity=2, bucketId=last['id'])
    check('release them again', st == 200 and next(b for b in r['view']['buckets'] if b['id'] == last['id'])['blocked'] == last['blocked'], r)
else:
    print('(no non-calendar bucket flight in the sample data: skipped)')

# ---- 3. a date-wise listing (no buckets) ----
cb = {k: full0[k] for k in KEYS} if (full0 := call('GET', f"/inventory/{src['id']}", seller)[1]) else None
cb.update({'selectedAgentIds': [], 'title': 'TEST - Seats check date-wise', 'useRateCalendar': True, 'totalQuantity': 0, 'netPrice': 0, 'visibility': 'Private', 'startDate': None, 'endDate': None})
st, cal = call('POST', '/inventory', seller, cb)
call('POST', f"/inventory/{cal['id']}/rates/bulk", seller, {'from': D(today + dt.timedelta(days=10)), 'to': D(today + dt.timedelta(days=12)), 'weekdays': None, 'netPrice': 1500, 'quantity': 8, 'closed': False})
if cal:
    C = cal['id']
    st, v = view(C)
    day = next((d for d in v['dates'] if d['available'] >= 3 and not d['closed']), None)
    check('date-wise listing: dates listed', st == 200 and v['calendar'] and day is not None, v.get('dates', [])[:3])
    if day:
        d0 = day['date'][:10]
        check('a date is needed', seats(C, action='block', quantity=1)[0] == 400)
        st, r = seats(C, action='block', quantity=2, **{'from': d0, 'to': d0}, note='Hold for a client')
        row = next(x for x in r['view']['dates'] if x['date'][:10] == d0) if st == 200 else {}
        check('block 2 on one date: that date blocked 2, left -2', st == 200 and row['blocked'] == day['blocked'] + 2 and row['available'] == day['available'] - 2, (st, r))
        rates = call('GET', f'/inventory/{C}/rates?from={d0}&to={d0}', seller)[1]
        check('rate calendar shows the blocked seats', rates and rates[0]['blockedQuantity'] == day['blocked'] + 2, rates)
        other_day = next((x for x in r['view']['dates'] if x['date'][:10] != d0), None)
        check('other dates untouched', other_day is None or other_day['blocked'] == next(x for x in v['dates'] if x['date'] == other_day['date'])['blocked'])
        st, r = seats(C, action='reduce', quantity=row['available'] + 1, **{'from': d0, 'to': d0})
        check('reduce more than left on that date refused', st == 400, (st, r))
        st, r = seats(C, action='release', quantity=2, **{'from': d0, 'to': d0})
        check('release on that date', st == 200 and next(x for x in r['view']['dates'] if x['date'][:10] == d0)['blocked'] == day['blocked'], r)
else:
    print('(no date-wise listing: skipped)')

# ---- 4. a series fare: fare buckets by date ----
src = next(i for i in mine if i['category'] == 'Airline')
full = call('GET', f"/inventory/{src['id']}", seller)[1]
body = {k: full[k] for k in KEYS}
body.update({'selectedAgentIds': [], 'useRateCalendar': True, 'bookingMode': 'Online', 'visibility': 'Private', 'title': 'TEST - Seats check series | buckets by date', 'totalQuantity': 0, 'netPrice': 0,
             'fareBuckets': [{'id': '', 'name': 'Saver', 'seats': 4, 'price': 0}, {'id': '', 'name': 'Value', 'seats': 6, 'price': 1500}]})
st, sf = call('POST', '/inventory', seller, body)
S_ = sf['id']; A = today + dt.timedelta(days=20); A2 = today + dt.timedelta(days=21)
call('POST', f'/inventory/{S_}/rates/bulk', seller, {'from': D(A), 'to': D(A2), 'weekdays': None, 'netPrice': 20000, 'quantity': None, 'closed': False})
st, v = view(S_)
saver = next(b for b in v['buckets'] if b['name'] == 'Saver'); value = next(b for b in v['buckets'] if b['name'] == 'Value')
check('series fare: 2 dates of 10 seats, buckets per date', st == 200 and len(v['dates']) == 2 and all(d['forSale'] == 10 and d['buckets'] for d in v['dates']), v.get('dates'))
def quote(day, q=1):
    st, r = call('POST', '/marketplace/quote', seller, {'inventoryId': S_, 'quantity': q, 'travelDate': D(day), 'nights': 1})
    return r if st == 200 else (st, r)
check('before: date A sells at the Saver fare 20,000', quote(A)['unitPrice'] == 20000)
st, r = seats(S_, action='block', quantity=4, bucketId=saver['id'], **{'from': D(A), 'to': D(A)}, note='Saver held for a group')
rowA = next(x for x in r['view']['dates'] if x['date'][:10] == D(A)) if st == 200 else {}
check('block all 4 Saver seats on date A only', st == 200 and rowA['forSale'] == 6 and rowA['blocked'] == 4 and next(b for b in rowA['buckets'] if b['id'] == saver['id'])['left'] == 0, (st, r))
check('date A now sells at the Value fare (21,500)', quote(A)['unitPrice'] == 21500, quote(A))
check('date B still at the Saver fare', quote(A2)['unitPrice'] == 20000, quote(A2))
check('blocking more Saver seats on A refused', seats(S_, action='block', quantity=1, bucketId=saver['id'], **{'from': D(A), 'to': D(A)})[0] == 400)
call('POST', f'/inventory/{S_}/rates/bulk', seller, {'from': D(A), 'to': D(A), 'weekdays': None, 'netPrice': 21000, 'quantity': None, 'closed': False})
st, v = view(S_)
rowA = next(x for x in v['dates'] if x['date'][:10] == D(A))
check('changing the date\'s fare keeps the blocked seats', rowA['blocked'] == 4 and rowA['forSale'] == 6, rowA)
st, r = seats(S_, action='add', quantity=2, bucketId=value['id'])
check('add 2 Value seats on every upcoming date', st == 200 and all(d['forSale'] == (8 if d['date'][:10] == D(A) else 12) for d in r['view']['dates']), (st, r))
st, r = seats(S_, action='release', quantity=4, bucketId=saver['id'], **{'from': D(A), 'to': D(A)})
check('release the Saver seats on A -> Saver fare again', st == 200 and quote(A)['unitPrice'] == 21000, (st, quote(A)))

# ---- 5. seat maps keep their own way ----
bus = next((i for i in mine if i['category'] == 'Bus' and i.get('bus')), None)
if bus:
    st, v = view(bus['id'])
    check('bus with a seat map: not here, told to use the seat map', st == 200 and not v['supported'] and 'seat map' in v['notSupported'], v.get('notSupported'))
    check('... and changes refused', seats(bus['id'], action='add', quantity=1, **{'from': D(today + dt.timedelta(days=3))})[0] == 400)

for i in (L, S_):
    call('PATCH', f'/inventory/{i}/status', seller, {'status': 'Paused'})
print('\n' + (f'{len(fails)} FAILED: ' + ', '.join(fails) if fails else 'ALL OK'))
sys.exit(1 if fails else 0)
