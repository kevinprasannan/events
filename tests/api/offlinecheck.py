"""Deals outside the platform: buyer books elsewhere when a request is stuck (breach only if the supplier was silent), either side marks a request
completed offline (confirmed, paid offline, other side told), the platform fee on offline deals (admin switch), and the agent's own outside bookings.
Run on fresh demo data with simulated payments: python tests/api/offlinecheck.py
"""
import evkit as ev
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
def notes(t): return [n['title'] for n in call('GET', '/notifications?take=50', t)[1]['items']]
def breaches(): return [b for b in call('GET', '/admin/penalties?days=30', admin)[1]['breaches'] if b['kind'] == 'BookedElsewhere']


admin = login('admin@eventgaruda.com', 'Admin@1234')
buyer = login('buyer@eventgaruda.com'); coastal = login('coastal@eventgaruda.com'); globe = login('globe@eventgaruda.com')
st, inv = call('GET', '/inventory', coastal)
ek = next(i for i in inv if i['title'].startswith(ev.FEST))   # Coastal's festival: the buyer's handshake is pending, so each booking is a request
REQ = ev.booking(buyer, ek['id'], 1, ['Ravi'], phone='9000000001', customer='Ravi')   # a standing ticket: the same body books again and again
def request(): st, b = call('POST', '/bookings', buyer, REQ); assert st == 200, b; return b
ELSE = {'category': 'Event', 'title': 'Sunset Beats passes x1', 'supplierName': 'Goa Tickets Hub', 'supplierContact': '022 1234 5678', 'reference': 'XK7PQ2',
        'travelDate': None, 'amount': 19200, 'currency': 'INR', 'paidVia': 'UPI', 'customerName': 'Ravi', 'travellers': 'Ravi', 'notes': 'Coastal did not answer'}
avail0 = call('GET', f"/inventory/{ek['id']}", coastal)[1]['availableQuantity']

# ---------- Booked elsewhere: silent supplier ----------
b1 = request()
sql("UPDATE Bookings SET CreatedAt = datetime('now', '-45 minutes') WHERE Id = ?", b1['id'])
st, r = call('POST', f"/bookings/{b1['id']}/booked-elsewhere", coastal, ELSE)
check('seller cannot use "booked elsewhere"', st == 404, st)
st, m1 = call('POST', f"/bookings/{b1['id']}/booked-elsewhere", buyer, {**ELSE, 'supplierName': ''})
check('supplier name required', st == 400, m1)
st, m1 = call('POST', f"/bookings/{b1['id']}/booked-elsewhere", buyer, ELSE)
check('buyer records the booking made elsewhere', st == 200 and m1['replacesReference'] == b1['reference'] and m1['ourReference'].startswith('MAN') and m1['amount'] == 19200, m1)
x1 = call('GET', f"/bookings/{b1['id']}", buyer)[1]
check('stuck request withdrawn with the reason', x1['status'] == 'Cancelled' and 'booked elsewhere' in (x1['cancelReason'] or '').lower() and 'no answer' in x1['cancelReason'], x1['cancelReason'])
check('stock released', call('GET', f"/inventory/{ek['id']}", coastal)[1]['availableQuantity'] == avail0, None)
check('silent supplier: "booked elsewhere" breach recorded', len(breaches()) == 1 and breaches()[0]['bookingReference'] == b1['reference'], breaches())
check('supplier told the booking was lost', 'Booking lost: buyer booked elsewhere' in notes(coastal), notes(coastal)[:5])
check('admin told', 'Booking lost to a silent supplier' in notes(admin), notes(admin)[:5])
st, again = call('POST', f"/bookings/{b1['id']}/booked-elsewhere", buyer, ELSE)
check('cannot replace a closed request twice', st == 400, again)

# ---------- Booked elsewhere: supplier still inside the window -> no breach ----------
b2 = request()
st, m2 = call('POST', f"/bookings/{b2['id']}/booked-elsewhere", buyer, {**ELSE, 'reference': 'ZZ1'})
check('fresh request replaced, no breach (supplier still had time)', st == 200 and len(breaches()) == 1, breaches())
st, lst = call('GET', '/manual-bookings', buyer)
check('both outside bookings listed on My Trips', st == 200 and {m['id'] for m in lst} >= {m1['id'], m2['id']}, lst)

# ---------- Completed offline ----------
b3 = request()
st, r = call('POST', f"/bookings/{b3['id']}/offline-complete", buyer, {'reference': '', 'amount': 15000, 'paymentMode': 'Bank transfer', 'note': None})
check('reference required', st == 400, r)
st, r = call('POST', f"/bookings/{b3['id']}/offline-complete", globe, {'reference': 'X', 'amount': None, 'paymentMode': None, 'note': None})
check('outsider cannot complete it', st == 404, st)
st, x3 = call('POST', f"/bookings/{b3['id']}/offline-complete", buyer, {'reference': 'PNR-AB12', 'amount': 15000, 'paymentMode': 'Bank transfer', 'note': 'Paid by NEFT'})
check('buyer marks it completed offline: confirmed', st == 200 and x3['status'] == 'Confirmed' and x3['offlineCompletedBy'] == 'Buyer' and x3['offlineAmount'] == 15000, x3)
check('paid offline with the reference', x3['paymentStatus'] == 'Paid' and x3['paidVia'] == 'Offline' and x3['supplierReference'] == 'PNR-AB12', (x3['paymentStatus'], x3.get('paidVia'), x3.get('supplierReference')))
check('supplier told', 'Buyer marked a request completed offline' in notes(coastal), notes(coastal)[:5])
sql("UPDATE Bookings SET CreatedAt = datetime('now', '-45 minutes') WHERE Id = ?", b3['id'])
call('POST', '/admin/escalation/run', admin)
check('completed offline: never escalated', not call('GET', f"/bookings/{b3['id']}", buyer)[1]['escalatedAt'], None)
st, r = call('POST', f"/bookings/{b3['id']}/booked-elsewhere", buyer, ELSE)
check('a confirmed booking cannot be "booked elsewhere"', st == 400, r)

b4 = request()
st, x4 = call('POST', f"/bookings/{b4['id']}/offline-complete", coastal, {'reference': 'INV-778', 'amount': None, 'paymentMode': 'UPI', 'note': None})
check('seller marks it completed offline', st == 200 and x4['status'] == 'Confirmed' and x4['offlineCompletedBy'] == 'Seller' and x4['offlineAmount'] is None, x4)
check('buyer told', 'Booking completed offline' in notes(buyer), notes(buyer)[:5])

# ---------- Platform fee on offline deals ----------
st, run = call('POST', '/admin/platform-fees/run', admin)
st, fs = call('GET', '/platform-fees', coastal)
f3 = next((f for f in fs['recent'] if f['bookingReference'] == b3['reference']), None)
f4 = next((f for f in fs['recent'] if f['bookingReference'] == b4['reference']), None)
check('fee charged on the amount agreed offline (15000)', f3 and f3['saleAmount'] == 15000 and 'completed offline' in f3['basis'], f3)
check('fee on a seller-marked deal uses the booking total', f4 and f4['saleAmount'] == x4['totalAmount'], f4)
st, s = call('GET', '/admin/platform-fees/settings', admin)
check('admin switch: charge offline deals, on by default', st == 200 and s['chargeOffline'] is True, s.get('chargeOffline'))
st, s2 = call('PUT', '/admin/platform-fees/settings', admin, {**s, 'chargeOffline': False})
check('admin switches offline fees off', st == 200 and s2['chargeOffline'] is False, s2)
b5 = request()
call('POST', f"/bookings/{b5['id']}/offline-complete", coastal, {'reference': 'INV-779', 'amount': 9000, 'paymentMode': 'Cash', 'note': None})
call('POST', '/admin/platform-fees/run', admin)
fs = call('GET', '/platform-fees', coastal)[1]
check('switched off: no fee on the next offline deal', not any(f['bookingReference'] == b5['reference'] for f in fs['recent']), [f['bookingReference'] for f in fs['recent']][:6])

# ---------- Outside bookings on their own ----------
st, m6 = call('POST', '/manual-bookings', globe, {**ELSE, 'title': 'Comedy club tickets, 2 seats', 'supplierName': 'Box office direct', 'currency': 'inr'})
check('agent records an outside booking', st == 200 and m6['currency'] == 'INR' and m6['replacesBookingId'] is None, m6)
st, r = call('POST', '/manual-bookings', globe, {**ELSE, 'currency': 'RUPEES'})
check('bad currency refused', st == 400, r)
check('others do not see it', not any(m['id'] == m6['id'] for m in call('GET', '/manual-bookings', buyer)[1]), None)
st, r = call('DELETE', f"/manual-bookings/{m6['id']}", buyer)
check('others cannot delete it', st == 404, st)
st, r = call('DELETE', f"/manual-bookings/{m6['id']}", globe)
check('owner deletes it', st == 204 and not call('GET', '/manual-bookings', globe)[1], st)

print('\nFAILURES:', ', '.join(fails) if fails else 'none')
sys.exit(1 if fails else 0)
