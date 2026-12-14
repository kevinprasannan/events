"""Child tickets + group entry at the gate (13 Dec 2026, owner: "one bar code 5 person, 3 came, 2 late" / "child might not have a phone,
child amount?"; chose: entry per event (a QR per person / one per booking / both), a child price per section with an age limit, CHILD shown
at the gate). Test Agency - Premium Plus API makes its own events; Test Agency - Basic (its handshake buyer, on credit) books them.
Run on a normally started API with sample data (Development): python tests/api/childgroupcheck.py
"""
import sys, time
sys.stdout.reconfigure(encoding='utf-8')
import evkit as ev

fails = []
def check(name, ok, info=None):
    print(('OK   ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {info}'))
    if not ok: fails.append(name)

call = ev._call
def login(i):
    for _ in range(60):
        st, r = call('POST', '/auth/login', None, {'identifier': i, 'password': 'Demo@1234'})
        if st == 200: return r['token']
        time.sleep(2)
    raise SystemExit(f'login {i} failed: {st} {r}')

seller = login('test.premiumplusapi@test.m4t')
buyer = login('test.basic@test.m4t')
stamp = str(int(time.time()))[-6:]

def info(child_seat=800, child_floor=500, entry='Both', child_age=12):
    e = ev.event_info(price=1000, seats=(4, 10))
    e['sections'][0]['childPrice'] = child_seat
    e['sections'][1]['childPrice'] = child_floor
    e['entry'] = entry
    e['childAge'] = child_age
    return e

# ---- organiser's checks ----
st, r = call('POST', '/inventory', seller, ev.listing_body(f'TEST - child too dear {stamp}', event=info(child_seat=2000)))
check('a child price above the ticket price is refused', st == 400 and 'child price' in str(r).lower(), (st, r))
st, r = call('POST', '/inventory', seller, ev.listing_body(f'TEST - child age {stamp}', event=info(child_age=30)))
check('a child age over 17 is refused', st == 400 and 'age' in str(r).lower(), (st, r))

inv = ev.create(seller, f'TEST - Family show {stamp}', event=info())
st, item = call('GET', f"/marketplace/{inv['id']}", buyer)
e = item['event']
check('buyers see the child price per section and the age', [s.get('childPrice') for s in e['sections']] == [816.0, 510.0] and e.get('childAge') == 12 and e.get('entry') == 'Both',
      ([(s['price'], s.get('childPrice')) for s in e['sections']], e.get('childAge'), e.get('entry')))
check('each show has its child prices', e['shows'][0].get('childPrices') == {'A': 816.0, 'F': 510.0}, e['shows'][0].get('childPrices'))

def book(kids_seats, kids_floor, seats_n=3, floor_n=2):
    r, day = ev.rate(buyer, inv['id'], 1)
    show = r['event']['showId']
    st, taken = call('GET', f"/marketplace/{inv['id']}/event-seats?show={show}", buyer)
    free = [f'A-{row}{n}' for row in 'ABCD' for n in range(1, 11) if f'A-{row}{n}' not in (taken or {}).get('taken', [])]
    seats = free[:seats_n]
    pick = {'showId': show, 'seats': seats, 'standing': {'F': floor_n}, 'childSeats': seats[:kids_seats], 'childStanding': {'F': kids_floor}}
    body = {'inventoryId': inv['id'], 'quantity': seats_n + floor_n, 'travelDate': day, 'customerName': 'Ravi Family', 'customerPhone': '9000000082',
            'notes': None, 'payDirect': False, 'travellers': [{'name': f'Guest {k + 1}'} for k in range(seats_n + floor_n)],
            'rate': {'optionId': 'event', 'guided': False, 'extras': [], 'event': pick}}
    return call('POST', '/bookings', buyer, body)

st, adults = book(0, 0)
st2, fam = book(1, 1)
check('both bookings placed and confirmed at once (Online, on credit)', st in (200, 201) and st2 in (200, 201) and fam.get('status') == 'Confirmed', (st, st2, fam if st2 >= 300 else fam.get('status')))
ratio = fam['totalAmount'] / adults['totalAmount'] if adults.get('totalAmount') else 0
check('child seat + child standing ticket priced at the child prices (5,300 vs 6,500 net)', abs(ratio - 5300 / 6500) < 0.002, (fam.get('totalAmount'), adults.get('totalAmount')))
check('the booking says which tickets are for children', '(child)' in (fam.get('serviceDetails') or '') and '1 child' in (fam.get('serviceDetails') or ''), fam.get('serviceDetails'))

st, tix = call('GET', f"/events/bookings/{fam['id']}/tickets", buyer)
kids = [t for t in tix or [] if t.get('child')]
check('5 tickets, 2 of them CHILD (under 12)', st == 200 and len(tix) == 5 and len(kids) == 2 and all(t.get('childAge') == 12 for t in kids), (st, [(t['seatLabel'], t.get('child')) for t in tix or []]))
code = (tix or [{}])[0].get('groupCode')
check('entry "Both": every ticket carries the booking\'s group code', bool(code) and code.startswith('G-') and all(t.get('groupCode') == code for t in tix), code)

# ---- the gate ----
st, r = call('POST', '/events/checkin', seller, {'code': f'https://x.example/ticket/{code.lower()}', 'inventoryId': inv['id']})
g = r.get('group') or {}
check('scanning the group QR admits nobody yet: it lists the 5 to tick', st == 200 and r.get('choose') and not r.get('ok') and g.get('total') == 5 and g.get('used') == 0 and g.get('children') == 2, r)
adult = [t for t in g.get('tickets', []) if not t.get('child')]
child = [t for t in g.get('tickets', []) if t.get('child')]
first = [adult[0]['code'], adult[1]['code'], child[0]['code']]
st, r = call('POST', '/events/checkin', seller, {'code': code, 'inventoryId': inv['id'], 'admit': first})
check('3 arrive: admit 3 of 5 (1 child), the 2 late ones stay valid', st == 200 and r.get('ok') and r.get('admitted') == 3 and '2 still to come' in r.get('message', '') and '1 child' in r.get('message', ''), r)
st, r = call('POST', '/events/checkin', seller, {'code': code, 'inventoryId': inv['id'], 'admit': first})
check('the same 3 again: refused (already used)', st == 200 and not r.get('ok') and 'already used' in r.get('message', ''), r)
st, r = call('POST', '/events/checkin', seller, {'code': code, 'inventoryId': inv['id']})
check('group QR again later: 2 of 5 still to come', r.get('choose') and r['group']['used'] == 3 and '2 of 5' in r.get('message', ''), r)
st, r = call('POST', '/events/checkin', seller, {'code': child[1]['code'], 'inventoryId': inv['id']})
check('a late child scans their own ticket: ADMIT · CHILD (under 12), 1 more on the booking', r.get('ok') and 'CHILD (under 12)' in r.get('message', '') and r['ticket'].get('child') and '1 more ticket' in r.get('message', ''), r)
st, r = call('POST', '/events/checkin', seller, {'code': child[1]['code'], 'inventoryId': inv['id'], 'admit': [adult[2]['code']]})
check('the last one admitted from that scan: everyone is in', r.get('ok') and 'Everyone' in r.get('message', ''), r)
st, r = call('POST', '/events/checkin', seller, {'code': code, 'inventoryId': inv['id']})
check('group QR after everyone: all 5 already used', not r.get('ok') and not r.get('choose') and 'All 5' in r.get('message', ''), r)
bad = code[:-1] + ('0' if code[-1] != '0' else '1')
st, r = call('POST', '/events/checkin', seller, {'code': bad, 'inventoryId': inv['id']})
check('a changed group code is not valid', not r.get('ok') and 'Not a valid' in r.get('message', ''), r)
st, r = call('POST', '/events/checkin', buyer, {'code': code})
check("another agency can't use the gate for this event", st == 403, (st, r))
st, r = call('POST', '/events/checkin', seller, {'code': code, 'admit': [tix[0]['code'], 'NOTONTHISBOOKING']})
check('admitting a ticket of another booking is refused', not r.get('ok') and 'not on this booking' in r.get('message', ''), r)

st, s = call('GET', f"/events/{inv['id']}/checkins", seller)
sh = (s or {}).get('shows', [{}])[0]
check('attendance counts children apart: 10 tickets, 2 children, both in', sh.get('tickets') == 10 and sh.get('children') == 2 and sh.get('childrenIn') == 2 and sh.get('checkedIn') == 5, sh)
st, pg = call('GET', f'/public/ticket-groups/{code}')
check('public group ticket page: 5 people, all in, no contact details', st == 200 and pg['total'] == 5 and pg['used'] == 5 and pg['status'] == 'Used' and 'customerPhone' not in str(pg), (st, pg if st != 200 else (pg['total'], pg['used'], pg['status'])))
st, pg = call('GET', f'/public/ticket-groups/{bad}')
check('public page refuses a changed group code', st == 404, st)

# ---- a section without a child price, and entry "Each" ----
e2 = info(entry='Each'); e2['sections'][0]['childPrice'] = None
inv2 = ev.create(seller, f'TEST - Adults seated {stamp}', event=e2)
r2, day2 = ev.rate(buyer, inv2['id'], 1)
show2 = r2['event']['showId']
body = {'inventoryId': inv2['id'], 'quantity': 2, 'travelDate': day2, 'customerName': 'Asha', 'customerPhone': '9000000083', 'notes': None, 'payDirect': False,
        'travellers': [{'name': 'A'}, {'name': 'B'}], 'rate': {'optionId': 'event', 'guided': False, 'extras': [], 'event': {'showId': show2, 'seats': ['A-A1', 'A-A2'], 'standing': {}, 'childSeats': ['A-A1']}}}
st, r = call('POST', '/bookings', buyer, body)
check('a child ticket in a section without a child price is refused', st == 400 and 'no child price' in str(r), (st, r))
body['rate']['event']['childSeats'] = ['A-B5']
st, r = call('POST', '/bookings', buyer, body)
check('a child seat that is not one of the chosen seats is refused', st == 400 and 'one of the seats' in str(r), (st, r))
body['rate']['event']['childSeats'] = []
st, r = call('POST', '/bookings', buyer, body)
st, t2 = call('GET', f"/events/bookings/{r['id']}/tickets", buyer)
check('entry "A QR per person": no group code on the tickets', st == 200 and len(t2) == 2 and not any(t.get('groupCode') for t in t2) and all(t.get('entry') == 'Each' for t in t2), t2)
st, r = call('POST', '/events/checkin', seller, {'code': t2[0]['code'], 'inventoryId': inv2['id']})
check('single scan on a 2-ticket booking: admitted, offers the other one', r.get('ok') and len([t for t in r['group']['tickets'] if t['status'] == 'Valid']) == 1, r)

print('\n' + (f'{len(fails)} FAILED: ' + ', '.join(fails) if fails else 'ALL OK'))
sys.exit(1 if fails else 0)
