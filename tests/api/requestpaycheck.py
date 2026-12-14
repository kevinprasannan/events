"""Request only takes no money until the seller answers (owner, 24 Nov 2026: "booked the ticket still asking payment"): the buyer can't pay
online or send proof, and it isn't on the buyer's "To pay" list, until the seller accepts, asks for payment or sends a link.
Run on a normally started API with demo data: python tests/api/requestpaycheck.py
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

coastal = login('coastal@eventgaruda.com'); buyer = login('buyer@eventgaruda.com')
st, mine = call('GET', '/inventory', coastal)
ek = next(i for i in mine if 'EK 511 (Coastal block)' in i['title'])
st, full = call('GET', f"/inventory/{ek['id']}", coastal)
KEYS = ('category', 'title', 'description', 'origin', 'destination', 'startDate', 'endDate', 'totalQuantity', 'unit', 'currency', 'netPrice', 'visibility', 'bookingMode',
        'apiDistribution', 'status', 'attributes', 'images', 'inclusions', 'exclusions', 'cancellationPolicy', 'terms', 'gstPercent', 'agentMarkupType', 'agentMarkup',
        'handshakeMarkupType', 'handshakeMarkup', 'openMarkupType', 'openMarkup', 'allMarkets', 'markets', 'allowResale', 'advertiseDeal', 'allowPartnerChannels')
base = {k: full[k] for k in KEYS}; base['selectedAgentIds'] = []
st, _ = call('PUT', f"/inventory/{ek['id']}", coastal, {**base, 'bookingMode': 'RequestOnly'})
check('seller sets the listing to Request only', st == 200, st)

def book():
    return call('POST', '/bookings', buyer, {'inventoryId': ek['id'], 'quantity': 1, 'travelDate': None, 'travellers': [{'name': 'Ravi Kumar'}],
                                             'customerName': 'Ravi Kumar', 'customerPhone': '+91 90000 00001', 'notes': None, 'payDirect': True})

st, b1 = book()
check('request sent: pending, paid separately, nothing paid', st == 200 and b1['status'] == 'Pending' and b1['paymentMethod'] == 'Direct' and b1['bookingMode'] == 'RequestOnly', (st, b1 if st != 200 else None))
st, r = call('POST', '/payments/booking-checkout', buyer, {'bookingId': b1['id']})
check('buyer cannot pay online before the seller answers', st == 400 and 'seller accepts it first' in (r or {}).get('message', ''), (st, r))
import urllib.parse
bnd = 'm4tboundary'
fields = {'bookingId': b1['id'], 'amount': b1['totalAmount'], 'method': 'UPI', 'reference': 'UTR123456', 'paidOn': '2026-11-24', 'reason': 'agreed'}
CRLF = chr(13) + chr(10)
form = ''.join(f'--{bnd}{CRLF}Content-Disposition: form-data; name="{k}"{CRLF}{CRLF}{v}{CRLF}' for k, v in fields.items())
png = bytes([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]) + b'0' * 64
form = (form + f'--{bnd}{CRLF}Content-Disposition: form-data; name="file"; filename="proof.png"{CRLF}Content-Type: image/png{CRLF}{CRLF}').encode() + png + f'{CRLF}--{bnd}--{CRLF}'.encode()
req = u.Request(B + '/payment-claims', method='POST', data=form, headers={'Content-Type': f'multipart/form-data; boundary={bnd}', 'Authorization': 'Bearer ' + buyer})
try:
    with u.urlopen(req, timeout=40) as res: st, r = res.status, json.loads(res.read() or b'null')
except urllib.error.HTTPError as e: st, r = e.code, json.loads(e.read() or b'null')
check('buyer cannot send proof before the seller answers', st == 400 and 'seller accepts it first' in (r or {}).get('message', ''), (st, r))
st, pay = call('GET', '/payfollow?role=pay', buyer)
refs = json.dumps(pay)
check("not on the buyer's To pay list yet", b1['reference'] not in refs, st)

# Seller asks for payment -> the buyer can pay
st, r = call('POST', f"/bookings/{b1['id']}/payment/request", coastal)
check('seller asks the buyer to pay', st == 200 and r['paymentStatus'] == 'Requested', (st, r))
st, c = call('POST', '/payments/booking-checkout', buyer, {'bookingId': b1['id']})
check('then the buyer can pay online', st == 200, (st, c))

# Seller accepts another request -> payable
st, b2 = book()
st, r = call('POST', f"/bookings/{b2['id']}/confirm", coastal, {})
if st >= 400: st, r = call('POST', f"/bookings/{b2['id']}/accept", coastal, {})
check('seller accepts a second request', st == 200 and r['status'] == 'Confirmed', (st, r))
st, c = call('POST', '/payments/booking-checkout', buyer, {'bookingId': b2['id']})
check('accepted request: the buyer can pay', st == 200, (st, c))

call('PUT', f"/inventory/{ek['id']}", coastal, base)  # put the mode back
print('\n' + (f'{len(fails)} FAILED: ' + ', '.join(fails) if fails else 'ALL OK'))
sys.exit(1 if fails else 0)
