"""Handshake buyer without enough credit (owner, 24 Nov 2026: "if no amount of handshake customer also request only, if it's online also"):
the booking is not refused; it goes as a request, paid separately once the seller accepts, even on an Online listing. Enough credit still
books instantly on credit. Run on a normally started API with sample data: python tests/api/overcreditcheck.py
"""
import json, sys, urllib.request as u, urllib.error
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

seller = login('test.premiumplusapi@test.m4t'); buyer = login('test.basic@test.m4t')
inv = call('GET', '/inventory', seller)[1]
heli = next(i for i in inv if i['category'] == 'Helicopter' and i['bookingMode'] == 'Online' and i['status'] == 'Active')
conns = call('GET', '/connections?role=buyers', seller)[1]
conns = conns if isinstance(conns, list) else conns.get('asSeller') or conns.get('items') or []
conn = next(c for c in conns if (c.get('buyer') or {}).get('agencyName', '').startswith('Test Agency - Basic') and c.get('status') == 'Accepted')

def book():
    return call('POST', '/bookings', buyer, {'inventoryId': heli['id'], 'quantity': 1, 'travelDate': heli['startDate'][:10] if heli.get('startDate') else None,
                                             'travellers': [{'name': 'Ravi Kumar', 'age': 30}], 'customerName': 'Ravi Kumar', 'customerPhone': '+91 90000 00001', 'notes': None})

st, ok = book()
check('enough credit: Online listing confirms at once on credit', st == 200 and ok['status'] == 'Confirmed' and ok['paymentMethod'] == 'Credit' and not ok.get('overCredit'), (st, ok if st != 200 else None))

used_before = next(c for c in call('GET', '/connections?role=buyers', seller)[1] if c['id'] == conn['id'])['creditUsed']
st, _ = call('PUT', f"/connections/{conn['id']}/terms", seller, {'markupType': conn['markupType'], 'markupValue': conn['markupValue'], 'creditLimit': 100})
check('seller lowers the credit limit to 100', st == 200, st)
st, b = book()
check('not enough credit: not refused, sent as a request', st == 200 and b['status'] == 'Pending' and b['paymentMethod'] == 'Direct' and b['overCredit'] is True, (st, b if st != 200 else None))
check('handshake price kept', b.get('customerTier') == 'Handshake', b.get('customerTier'))
st, r = call('POST', '/payments/booking-checkout', buyer, {'bookingId': b['id']})
check('buyer pays only after the seller accepts', st == 400 and 'seller accepts it first' in (r or {}).get('message', ''), (st, r))
st, r = call('POST', f"/bookings/{b['id']}/confirm", seller, {})
check('seller accepts the request', st == 200 and r['status'] == 'Confirmed' and r['overCredit'] is True, (st, r))
st, c = call('POST', '/payments/booking-checkout', buyer, {'bookingId': b['id']})
check('then the buyer can pay it', st == 200, (st, c))
used_after = next(c for c in call('GET', '/connections?role=buyers', seller)[1] if c['id'] == conn['id'])['creditUsed']
check('the credit account was not charged for the request', used_after == used_before, (used_before, used_after))

call('PUT', f"/connections/{conn['id']}/terms", seller, {'markupType': conn['markupType'], 'markupValue': conn['markupValue'], 'creditLimit': conn['creditLimit']})
print('\n' + (f'{len(fails)} FAILED: ' + ', '.join(fails) if fails else 'ALL OK'))
sys.exit(1 if fails else 0)
