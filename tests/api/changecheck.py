"""Changes after booking: schedule / terminal / cancellation by the airline, sent down the resale chain and to customers, accept / reject,
reminder and "no answer", one change for all bookings on a listing, customer alert when a supplier cancels, admin list and settings.
Run on fresh demo data with simulated payments: python tests/api/changecheck.py
"""
import json, os, sqlite3, sys, urllib.request as u, urllib.error
sys.stdout.reconfigure(encoding='utf-8')
B = 'http://127.0.0.1:5082/api'
DB = os.path.join(os.path.dirname(__file__), '..', '..', 'server', 'Marketplace4Travel.Api', 'marketplace4travel.dev.db')
fails = []


def call(m, p, t=None, b=None):
    hd = {'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + t} if t else {})}
    r = u.Request(B + p, method=m, data=json.dumps(b).encode() if b is not None else None, headers=hd)
    try:
        with u.urlopen(r, timeout=40) as res:
            body = res.read()
            return res.status, (json.loads(body) if body and 'json' in res.headers.get('Content-Type', '') else body)
    except urllib.error.HTTPError as e:
        body = e.read()
        try: return e.code, json.loads(body) if body else None
        except Exception: return e.code, body.decode()[:300]


def check(name, ok, info=None):
    print(('OK   ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {info}'))
    if not ok: fails.append(name)


def login(i, pw='Demo@1234'): return call('POST', '/auth/login', b={'identifier': i, 'password': pw})[1]['token']
def sql(q, *a): con = sqlite3.connect(DB); con.execute(q, a); con.commit(); con.close()
def notes(t): return [n['title'] for n in call('GET', '/notifications?take=60', t)[1]['items']]


admin = login('admin@eventgaruda.com', 'Admin@1234')
buyer = login('buyer@eventgaruda.com'); coastal = login('coastal@eventgaruda.com'); globe = login('globe@eventgaruda.com')
sky = login('skyline@eventgaruda.com'); desert = login('desert@eventgaruda.com'); liberty = login('liberty@eventgaruda.com'); getaways = login('tickethub@eventgaruda.com')

# ---------- Settings ----------
st, s = call('GET', '/admin/booking-changes/settings', admin)
check('change alerts on by default, 24 h to answer, customers by SMS / WhatsApp / email', st == 200 and s['enabled'] and s['respondHours'] == 24 and s['customerSms'] and s['customerWhatsApp'] and s['customerEmail'], s)
st, r = call('PUT', '/admin/booking-changes/settings', admin, {**s, 'respondHours': 0})
check('answer time 0 refused', st == 400, r)

# ---------- One booking ----------
st, inv = call('GET', '/inventory', coastal)
ek = next(i for i in inv if 'EK 511 (Coastal block)' in i['title'])
REQ = {'inventoryId': ek['id'], 'quantity': 1, 'travelDate': None, 'travellers': [{'name': 'Ravi'}], 'customerName': 'Ravi', 'customerPhone': '9000000001', 'notes': None}
def confirmed():
    st, b = call('POST', '/bookings', buyer, REQ); assert st == 200, b
    st, c = call('POST', f"/bookings/{b['id']}/confirm", coastal, {'note': None, 'supplierReference': 'PNR1', 'ticketDetails': None, 'attachmentUrl': None}); assert st == 200, c
    return c
b1 = confirmed()
CH = {'kind': 'Schedule', 'oldValue': 'Dep 04:15', 'newValue': 'Dep 06:40, arr 09:00', 'note': 'Airline retimed the flight', 'actionRequired': True}
st, r = call('POST', f"/bookings/{b1['id']}/changes", buyer, CH)
check('buyer cannot send a change', st == 404, st)
st, r = call('POST', f"/bookings/{b1['id']}/changes", coastal, {**CH, 'newValue': None, 'note': None})
check('a change needs the new details or a note', st == 400, r)
st, r = call('POST', f"/bookings/{b1['id']}/changes", coastal, CH)
check('seller sends a schedule change', st == 200 and r['bookings'] == 1, r)
check('buyer alerted', any(n.startswith('Schedule change: ' + b1['reference']) for n in notes(buyer)), notes(buyer)[:5])
st, pend = call('GET', '/booking-changes/pending', buyer)
c1 = next((c for c in pend if c['bookingId'] == b1['id']), None)
check('waiting for the buyer, with old -> new, deadline, customer informed', c1 and c1['status'] == 'Pending' and c1['oldValue'] == 'Dep 04:15' and c1['respondBy'] and c1['customerNotified'] and c1['canRespond'], c1)
st, r = call('GET', f"/bookings/{b1['id']}/changes", globe)
check('outsider cannot see the changes', st == 404, st)
st, sc = call('GET', f"/bookings/{b1['id']}/changes", coastal)
check('seller sees the change (cannot answer it)', st == 200 and len(sc) == 1 and not sc[0]['canRespond'], sc)
st, r = call('POST', f"/booking-changes/{c1['id']}/respond", coastal, {'accept': True, 'choice': None, 'note': None})
check('seller cannot answer for the buyer', st == 404, r)
st, r = call('POST', f"/booking-changes/{c1['id']}/respond", buyer, {'accept': False, 'choice': None, 'note': None})
check('rejecting needs refund or alternative', st == 400, r)
st, r = call('POST', f"/booking-changes/{c1['id']}/respond", buyer, {'accept': False, 'choice': 'Refund', 'note': 'Customer cannot travel later'})
check('buyer rejects asking for a refund', st == 200, r)
check('seller told', any(n.startswith('Change rejected: ' + b1['reference']) for n in notes(coastal)), notes(coastal)[:5])
st, r = call('POST', f"/booking-changes/{c1['id']}/respond", buyer, {'accept': True, 'choice': None, 'note': None})
check('cannot answer twice', st == 400, r)
st, r = call('POST', f"/bookings/{b1['id']}/changes", coastal, {**CH, 'kind': 'Terminal', 'oldValue': 'T3', 'newValue': 'T2', 'actionRequired': False})
info = [c for c in call('GET', f"/bookings/{b1['id']}/changes", buyer)[1] if c['kind'] == 'Terminal']
check('terminal change for information only (no answer needed)', st == 200 and info and info[0]['status'] == 'Info' and not info[0]['canRespond'], info)

# ---------- Reminder and no answer ----------
b2 = confirmed()
call('POST', f"/bookings/{b2['id']}/changes", coastal, {**CH, 'kind': 'FlightNumber', 'oldValue': 'EK 511', 'newValue': 'EK 513'})
c2 = next(c for c in call('GET', '/booking-changes/pending', buyer)[1] if c['bookingId'] == b2['id'])
sql("UPDATE BookingChanges SET CreatedAt = datetime('now', '-13 hours'), RespondBy = datetime('now', '+11 hours') WHERE Id = ?", c2['id'])
st, run = call('POST', '/admin/escalation/run', admin)
check('half time: buyer reminded', st == 200 and run['changes'] >= 1 and any(n.startswith('Reminder: answer the change on ' + b2['reference']) for n in notes(buyer)), (run, notes(buyer)[:4]))
sql("UPDATE BookingChanges SET RespondBy = datetime('now', '-1 minutes') WHERE Id = ?", c2['id'])
call('POST', '/admin/escalation/run', admin)
c2b = next(c for c in call('GET', f"/bookings/{b2['id']}/changes", buyer)[1] if c['id'] == c2['id'])
check('deadline passed: "no answer", seller and admin alerted', c2b['status'] == 'NoAnswer' and any(n.startswith('No answer to the change on ' + b2['reference']) for n in notes(coastal))
      and 'Booking change not answered' in notes(admin), c2b['status'])
st, r = call('POST', f"/booking-changes/{c2['id']}/respond", buyer, {'accept': True, 'choice': None, 'note': None})
check('buyer can still answer after "no answer"', st == 200, r)

# ---------- One change for every booking on a listing ----------
st, r = call('POST', f"/inventory/{ek['id']}/changes", coastal, {'kind': 'Date', 'oldValue': None, 'newValue': 'Next day', 'note': None, 'actionRequired': True, 'travelDate': '2030-01-01'})
check('listing change for a date with no bookings refused', st == 400, r)
st, r = call('POST', f"/inventory/{ek['id']}/changes", globe, {'kind': 'Date', 'oldValue': None, 'newValue': 'Next day', 'note': None, 'actionRequired': True, 'travelDate': None})
check('only the listing owner can notify its bookings', st == 404, st)
st, r = call('POST', f"/inventory/{ek['id']}/changes", coastal, {'kind': 'Cancellation', 'oldValue': 'EK 511', 'newValue': 'EK 513 same day', 'note': 'Airline cancelled the flight', 'actionRequired': True, 'travelDate': None})
check('listing change reaches every live booking (both)', st == 200 and r['bookings'] >= 2, r)
pend = call('GET', '/booking-changes/pending', buyer)[1]
check('buyer has the cancellation on both bookings', {b1['id'], b2['id']} <= {c['bookingId'] for c in pend if c['kind'] == 'Cancellation'}, [(c['bookingId'], c['kind']) for c in pend])

# ---------- Resale chain: Getaways -> Liberty -> Desert Rose -> Skyline ----------
ssales = call('GET', '/bookings?scope=sales', sky)[1]
root = next(x for x in ssales if x['buyer']['agencyName'] == 'Desert Rose Events' and x['status'] == 'Confirmed')
st, r = call('POST', f"/bookings/{root['id']}/changes", sky, {**CH, 'kind': 'Terminal', 'oldValue': 'T3', 'newValue': 'T1'})
check('change at the root goes down the chain (3 bookings)', st == 200 and r['bookings'] == 3, r)
gp = [c for c in call('GET', '/booking-changes/pending', getaways)[1] if c['kind'] == 'Terminal']
check('end buyer (Getaways) gets it on their own booking, from their seller', gp and 'via Liberty Ticket Desk' in gp[0]['postedBy'], gp)
check('middle agencies get it too', any(c['kind'] == 'Terminal' for c in call('GET', '/booking-changes/pending', liberty)[1]) and any(c['kind'] == 'Terminal' for c in call('GET', '/booking-changes/pending', desert)[1]), None)
st, r = call('POST', f"/booking-changes/{gp[0]['id']}/respond", getaways, {'accept': False, 'choice': 'Alternative', 'note': None})
check('end buyer asks for an alternative', st == 200, r)
check('the sellers up the chain hear it', any('Change rejected' in n for n in notes(liberty)) and any('down the chain' in n for n in notes(desert)) and any('down the chain' in n for n in notes(sky)),
      (notes(liberty)[:3], notes(desert)[:3], notes(sky)[:3]))

# ---------- Supplier cancels: customers told ----------
b3 = confirmed()
st, r = call('POST', f"/bookings/{b3['id']}/cancel", coastal, {'note': 'Flight cancelled by the airline'})
check('supplier cancels a confirmed booking (customer alert queued)', st == 200 and r['status'] == 'Cancelled', r)
st, r = call('POST', f"/bookings/{b3['id']}/changes", coastal, CH)
check('no changes on a cancelled booking', st == 400, r)

# ---------- Admin ----------
st, all_ = call('GET', '/admin/booking-changes', admin)
check('admin sees every change with seller and buyer', st == 200 and len(all_) >= 6 and all(c['seller'] and c['buyer'] for c in all_), len(all_) if st == 200 else all_)
st, rej = call('GET', '/admin/booking-changes?status=Rejected', admin)
check('admin filters rejected', st == 200 and rej and all(c['status'] == 'Rejected' for c in rej), rej)
st, s2 = call('PUT', '/admin/booking-changes/settings', admin, {**s, 'enabled': False})
st, r = call('POST', f"/bookings/{b1['id']}/changes", coastal, CH)
check('switched off: sellers cannot send changes', st == 400 and 'switched off' in r['message'], r)

print('\nFAILURES:', ', '.join(fails) if fails else 'none')
sys.exit(1 if fails else 0)
