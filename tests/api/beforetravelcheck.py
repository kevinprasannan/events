"""Before-travel checklist (owner, 3 Dec 2026: hotel confirmation no. D-3, airline name list D-3, voucher copy, web check-in; duty of care).
Seller Test Agency - Premium Plus API, buyer Test Agency - Basic (handshake from the sample data). A hotel booking travelling in 2 days:
  - the checklist has the supplier's items (hotel confirmation number asks for the number) and the buyer's (voucher to the guest);
  - only the supplier ticks its items, only the buyer its own; a number is required where asked; the buyer is told the confirmation no.;
  - the agencies' "Before travel" list, the to-do, the timeline and Staff SLA show it; MP4 admin sees it read only and can't tick;
  - the job (run as of tomorrow) sends late alerts once (supplier: its items; buyer: "supplier hasn't done");
  - traveller messages on: the voucher link goes to the customer's email and the item ticks itself.
Run on a normally started API with sample data: python tests/api/beforetravelcheck.py   (cancels its booking and puts the settings back)
"""
import json, sys, datetime as dt, urllib.request as u, urllib.error
sys.stdout.reconfigure(encoding='utf-8')
B = 'http://localhost:5082/api'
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
def item(c, k): return next((i for i in c['items'] if i['key'] == k), None)
def notes(t, typ, ref): return [n for n in (call('GET', '/notifications?take=100', t)[1] or {}).get('items', []) if n['type'] == typ and ref in (n['title'] + n['message'])]

seller = login('test.premiumplusapi@test.m4t'); buyer = login('test.basic@test.m4t')
admin = login('admin@marketplace4travel.com', 'Admin@1234')
conn = next(c for c in call('GET', '/connections?role=buyers', seller)[1] if c['buyer']['agencyName'] == 'Test Agency - Basic' and c['status'] == 'Accepted')
cid = conn['id']
acct = call('GET', f'/agency-accounts/{cid}', seller)[1]
orig_settings = call('GET', '/trip-checks', buyer)[1]['settings']

st, d = call('GET', '/trip-checks/defaults?category=Hotel', seller)
check('product defaults: hotel confirmation number D-3 for the supplier, voucher for the buyer',
      st == 200 and any(i['key'] == 'confno' and i['days'] == 3 and i['value'] for i in d['seller']) and any(i['side'] == 'buyer' for i in d['buyer']), d)

inv = call('GET', '/inventory', seller)[1]
hotels = [i for i in inv if i['status'] == 'Active' and i['category'] == 'Hotel' and i['currency'] == 'INR' and not i['useRateCalendar'] and i['title'].startswith('ALL')]
check('a hotel listing to book', len(hotels) > 0, [i['title'] for i in inv if i['category'] == 'Hotel'])
L = sorted(hotels, key=lambda i: (i['bookingMode'] != 'Online', i['netPrice']))[0]
day = (dt.date.today() + dt.timedelta(days=2))
if L.get('startDate') and day.isoformat() < L['startDate'][:10]: day = dt.date.fromisoformat(L['startDate'][:10])
st, b = call('POST', '/bookings', buyer, {'inventoryId': L['id'], 'quantity': 1, 'travelDate': day.isoformat(), 'nights': 1, 'customerName': 'Checklist Guest',
                                         'customerPhone': '+919000000962', 'customerEmail': 'checklist.guest@example.com',
                                         'travellers': [{'name': 'Checklist Guest', 'age': 40, 'gender': 'Female'}], 'rate': None})
check('hotel booked by the handshake buyer', st == 200 and isinstance(b, dict) and b.get('id'), (st, b))
bid = b['id']; ref = b['reference']
if b['status'] == 'Pending':
    st, x = call('POST', f'/bookings/{bid}/confirm', seller, {})
check('booking confirmed', call('GET', f'/bookings/{bid}', seller)[1]['status'] == 'Confirmed')
travel = dt.date.fromisoformat(call('GET', f'/bookings/{bid}', seller)[1]['travelDate'][:10])

st, c = call('GET', f'/bookings/{bid}/checklist', seller)
conf = item(c, 'confno') if st == 200 else None
check('seller sees the checklist with the hotel confirmation number', st == 200 and c['active'] and conf and conf['canTick'] and conf['needsValue'], (st, c))
check("seller can't tick the buyer's item", st == 200 and item(c, 'voucher') and not item(c, 'voucher')['canTick'], c)
check('due soon (travel in 2 days, D-3 = soon after confirming)', conf and conf['state'] in ('soon', 'open', 'late'), conf)
st, x = call('POST', f'/bookings/{bid}/checklist', buyer, {'key': 'confno', 'done': True, 'value': 'X'})
check("buyer can't tick the supplier's item", st == 403, (st, x))
st, x = call('POST', f'/bookings/{bid}/checklist', seller, {'key': 'confno', 'done': True})
check('the number is required', st == 400 and 'hotel confirmation number' in (x or {}).get('message', '').lower(), (st, x))
st, x = call('POST', f'/bookings/{bid}/checklist', seller, {'key': 'confno', 'done': True, 'value': 'HCN-4471', 'note': 'confirmed by phone'})
check('seller ticks it with the number', st == 200 and item(x, 'confno')['state'] == 'done' and item(x, 'confno')['value'] == 'HCN-4471', (st, x))
st, c = call('GET', f'/bookings/{bid}/checklist', buyer)
check('buyer sees it done with the number', st == 200 and item(c, 'confno')['state'] == 'done' and item(c, 'confno')['value'] == 'HCN-4471' and item(c, 'confno')['by'] == 'Supplier', c)
check('buyer is told the confirmation number', len(notes(buyer, 'booking.checklist_done', ref)) >= 1)
st, x = call('POST', f'/bookings/{bid}/checklist', buyer, {'key': 'voucher', 'done': True})
check('buyer ticks its own item', st == 200 and item(x, 'voucher')['state'] == 'done', (st, x))
st, x = call('POST', f'/bookings/{bid}/checklist', admin, {'key': 'voucher', 'done': False})
check("MP4 admin can't tick", st == 403, (st, x))
st, c = call('GET', f'/bookings/{bid}/checklist', admin)
check('MP4 admin reads it', st == 200 and len(c['items']) >= 3 and not any(i['canTick'] for i in c['items']), (st, c))

st, l = call('GET', '/trip-checks?days=7', seller)
row = next((r for r in l['rows'] if r['bookingId'] == bid), None) if st == 200 else None
check("seller's Before travel list has it (Selling, items for it)", row and row['side'] == 'Selling' and row['myOpen'] >= 1 and row['done'] >= 2, row)
st, l = call('GET', '/trip-checks?days=7', buyer)
row = next((r for r in l['rows'] if r['bookingId'] == bid), None) if st == 200 else None
check("buyer's list has it (Buying)", row and row['side'] == 'Buying', row)
st, a = call('GET', '/admin/trip-checks?days=7', admin)
check('admin watch list has it', st == 200 and any(r['bookingId'] == bid for r in a['rows']), st)
st, t = call('GET', '/todo', seller)
check("seller's to-do has the open before-travel items", st == 200 and any(i['key'] == f'trip:{bid}' for i in t['items']), [i['key'] for i in (t or {}).get('items', [])][:20])
st, tl = call('GET', f'/bookings/{bid}/timeline', buyer)
check('timeline shows the step', st == 200 and any('Hotel confirmation number' in e['title'] for e in tl['events']), [e['title'] for e in (tl or {}).get('events', [])])
st, sla = call('GET', '/staff-sla/settings', seller)
if st == 200 and sla['settings']['enabled']:
    st, items = call('GET', '/staff-sla/items', seller)
    check('Staff SLA counts the items', st == 200 and any(i['key'].startswith(f'trip-check:{bid}:') for i in items), [i['key'] for i in items][:10])

# ---- The job as of tomorrow evening: late alerts once ----
at = (dt.datetime.combine(travel, dt.time(0, 0)) - dt.timedelta(hours=2)).isoformat() + 'Z'
st, r1 = call('POST', f'/admin/trip-checks/run?at={at}', admin)
check('job runs', st == 200, (st, r1))
late_seller = notes(seller, 'booking.checklist_late', ref)
check('supplier gets the late alert for its open items', len(late_seller) == 1 and 'Rooming list' in late_seller[0]['message'], late_seller)
check('buyer is told the supplier is late', len(notes(buyer, 'booking.checklist_supplier', ref)) == 1)
call('POST', f'/admin/trip-checks/run?at={at}', admin)
check('a second run sends nothing again', len(notes(seller, 'booking.checklist_late', ref)) == 1 and len(notes(buyer, 'booking.checklist_supplier', ref)) == 1)

# ---- Traveller messages: the voucher goes to the customer by email and ticks itself ----
st, x = call('PUT', '/trip-checks/settings', buyer, {'traveller': True, 'webCheckinHours': 48, 'email': True, 'whatsApp': False})
check('buyer switches traveller messages on', st == 200 and x['settings']['traveller'], (st, x))
call('POST', f'/bookings/{bid}/checklist', buyer, {'key': 'voucher', 'done': False})
at2 = (dt.datetime.combine(travel - dt.timedelta(days=1), dt.time(6, 0))).isoformat() + 'Z'  # 11:30 India time, D-1
st, r2 = call('POST', f'/admin/trip-checks/run?at={at2}', admin)
st, c = call('GET', f'/bookings/{bid}/checklist', buyer)
v = item(c, 'voucher')
check('voucher sent to the traveller and ticked by itself', v and v['state'] == 'done' and v['by'] == 'Sent automatically' and 'email' in (v['value'] or ''), v)
st, x = call('POST', f'/bookings/{bid}/checklist', buyer, {'key': 'voucher', 'done': False})
check("an automatic tick can't be undone by hand", st == 200 and item(x, 'voucher')['state'] == 'done', item(x, 'voucher') if isinstance(x, dict) and 'items' in x else x)

# ---- Put back ----
call('PUT', '/trip-checks/settings', buyer, orig_settings)
call('POST', f'/bookings/{bid}/cancel', seller, {'reason': 'before-travel test done'})
print('\n' + ('FAILURES: ' + ', '.join(fails) if fails else 'FAILURES none'))
sys.exit(1 if fails else 0)
