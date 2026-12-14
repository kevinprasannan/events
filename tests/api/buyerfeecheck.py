"""Platform fee collected from the buyer (supplier's choice: account default + per listing; admin can switch it off).
The fee is a separate line in the quote and the booking (part of the total, the credit and the ledger), stays on a counter offer,
and the supplier's bill shows it as paid by the buyer. Run on fresh demo data: python tests/api/buyerfeecheck.py
"""
import json, os, sqlite3, sys, urllib.request as u, urllib.error
sys.stdout.reconfigure(encoding='utf-8')
B = 'http://127.0.0.1:5082/api'
DB = os.path.join(os.path.dirname(__file__), '..', '..', 'server', 'Marketplace4Travel.Api', 'marketplace4travel.dev.db')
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
def sql(q, *a):
    c = sqlite3.connect(DB); cur = c.execute(q, a); rows = cur.fetchall(); c.commit(); c.close(); return rows


admin = login('admin@eventgaruda.com', 'Admin@1234'); buyer = login('buyer@eventgaruda.com'); sky = login('skyline@eventgaruda.com'); coastal = login('coastal@eventgaruda.com')
st, s = call('GET', '/admin/platform-fees/settings', admin)
rules = [{'plan': None, 'category': None, 'percent': 2, 'fixed': 0, 'min': 20, 'max': 2000}]
st, s = call('PUT', '/admin/platform-fees/settings', admin, {**s, 'enabled': True, 'rules': rules, 'allowFromBuyer': True})
check('admin: fees on (2%, min 20, max 2000), suppliers may collect from the buyer', st == 200 and s['allowFromBuyer'], (st, s))

items = call('GET', '/marketplace?pageSize=100', buyer)[1]['items']
dxb = next(i for i in items if i['title'].startswith('DEL → DXB Series Fare') and i['sellerName'] == 'Skyline Live Events') if any(i.get('sellerName') for i in items) else next(i for i in items if i['title'].startswith('DEL → DXB Series Fare'))
def quote(t, inv, qty=2): return call('POST', '/marketplace/quote', t, {'inventoryId': inv, 'quantity': qty, 'travelDate': None, 'nights': None, 'rate': None})

st, q0 = quote(buyer, dxb['id'])
check('supplier pays by default: no fee line in the quote', st == 200 and q0['platformFee'] == 0 and q0['total'] == q0['unitPrice'] * 2, q0)
st, r = call('PUT', '/platform-fees/collect-from-buyer', sky, {'fromBuyer': True})
check('Skyline chooses: collect the fee from the buyer', st == 200, (st, r))
check('their fee page shows the choice', call('GET', '/platform-fees', sky)[1]['feeFromBuyer'] is True)
st, q1 = quote(buyer, dxb['id'])
sale = q1['unitPrice'] * 2
exp = round(min(max(sale * 0.02, 20), 2000), 2)  # INR listing
check('quote: platform fee as its own line, total = price + fee', q1['platformFee'] == exp and abs(q1['total'] - (sale + exp)) < 0.01, (q1, exp))
check('the seller using their own listing pays no fee', quote(sky, dxb['id'])[1]['platformFee'] == 0)

before = sql("select CreditUsed from Connections c join Users b on b.Id = c.BuyerId join Users s on s.Id = c.SellerId where b.Email = 'buyer@eventgaruda.com' and s.Email = 'skyline@eventgaruda.com'")[0][0]
st, bk = call('POST', '/bookings', buyer, {'inventoryId': dxb['id'], 'quantity': 2, 'travelDate': None, 'customerName': 'Arun', 'customerPhone': '9000000050', 'notes': None, 'payDirect': False,
                                            'travellers': [{'name': 'Arun K', 'age': 30, 'gender': 'Male'}, {'name': 'Divya K', 'age': 29, 'gender': 'Female'}], 'rate': None})
check('booking: fee line kept and in the total', st == 200 and bk['platformFee'] == exp and abs(bk['totalAmount'] - (sale + exp)) < 0.01, (st, bk if st != 200 else (bk['platformFee'], bk['totalAmount'])))
after = sql("select CreditUsed from Connections c join Users b on b.Id = c.BuyerId join Users s on s.Id = c.SellerId where b.Email = 'buyer@eventgaruda.com' and s.Email = 'skyline@eventgaruda.com'")[0][0]
check('handshake credit used includes the fee', abs(float(after) - float(before) - (sale + exp)) < 0.01, (before, after))
check('the supplier sees the same fee line', call('GET', f"/bookings/{bk['id']}", sky)[1]['platformFee'] == exp)

# the supplier's bill: what the buyer paid, marked as paid by the buyer, worked out on the sale without the fee
call('POST', '/admin/platform-fees/run', admin)
fee = next((f for f in call('GET', '/platform-fees', sky)[1]['recent'] if f['bookingId'] == bk['id']), None)
check("supplier's fee: paid by the buyer, the same amount, on the sale without the fee line", fee and fee['fromBuyer'] and abs(fee['amount'] - exp) < 0.01 and abs(fee['saleAmount'] - sale) < 0.01 and fee['basis'].startswith('Collected from the buyer'), fee)

# per listing: always the supplier
sql('update Inventories set FeeFromBuyer = 0 where Id = ?', dxb['id'])
check('a listing set to "I pay it" has no fee line even with the buyer default', quote(buyer, dxb['id'])[1]['platformFee'] == 0)
check('the listing shows its own choice', call('GET', f"/inventory/{dxb['id']}", sky)[1]['feeFromBuyer'] is False)
sql('update Inventories set FeeFromBuyer = NULL where Id = ?', dxb['id'])
call('PUT', '/platform-fees/collect-from-buyer', sky, {'fromBuyer': False})
sql('update Inventories set FeeFromBuyer = 1 where Id = ?', dxb['id'])
check('a listing set to "buyer pays" has the fee line even when the default is "I pay"', quote(buyer, dxb['id'])[1]['platformFee'] == exp)

# counter offer keeps the fee line
call('PUT', '/platform-fees/collect-from-buyer', coastal, {'fromBuyer': True})
rows = sql("select i.Id from Inventories i join Users u on u.Id = i.SellerId where u.Email = 'coastal@eventgaruda.com' and i.BookingMode = 2 and i.Category = 3 and i.Status = 2 order by i.Id limit 1")
off = {'id': rows[0][0]} if rows else None  # Coastal's Goa package: an offline (request) booking
if off:
    st, b2 = call('POST', '/bookings', buyer, {'inventoryId': off['id'], 'quantity': 1, 'travelDate': None, 'customerName': 'Arun', 'customerPhone': '9000000051', 'notes': None, 'payDirect': True,
                                                'travellers': [{'name': 'Arun K', 'age': 30, 'gender': 'Male'}], 'rate': None})
    f2 = b2.get('platformFee', 0) if st == 200 else None
    check('request booking with the buyer paying the fee', st == 200 and f2 > 0, (st, b2))
    if st == 200:
        new_unit = round(b2['unitPrice'] * 0.9, 2)
        call('POST', f"/bookings/{b2['id']}/counter", coastal, {'unitPrice': new_unit, 'note': 'Best I can do'})
        st, acc = call('POST', f"/bookings/{b2['id']}/counter/accept", buyer)
        b3 = call('GET', f"/bookings/{b2['id']}", buyer)[1]
        check('accepting a new price keeps the fee line on top', b3['platformFee'] == f2 and abs(b3['totalAmount'] - (new_unit * b3['quantity'] * max(1, b3['nights']) + f2)) < 0.02, (b3['unitPrice'], b3['totalAmount'], f2))
else:
    check('a Coastal request listing to test the counter offer', False, [i['title'] for i in items][:5])

# admin switches it off
st, s = call('PUT', '/admin/platform-fees/settings', admin, {**s, 'allowFromBuyer': False})
check('admin off: no fee line for buyers any more', quote(buyer, dxb['id'])[1]['platformFee'] == 0)
check('admin off: suppliers cannot choose "collect from the buyer"', call('PUT', '/platform-fees/collect-from-buyer', sky, {'fromBuyer': True})[0] == 400)
call('PUT', '/admin/platform-fees/settings', admin, {**s, 'allowFromBuyer': True, 'enabled': False})
check('fees switched off: no fee line', quote(buyer, dxb['id'])[1]['platformFee'] == 0)

print('\nFAILURES:', ', '.join(fails) if fails else 'none')
sys.exit(1 if fails else 0)
