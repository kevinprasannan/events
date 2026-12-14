"""Payments with proof: a buyer who paid outside the gateway sends the proof (amount, method, reference, date, file); the supplier approves it before
the credit is freed or the booking is marked paid; reject with a reason; buyer withdraws; private proof file; booking payments.
Run on fresh demo data: python tests/api/paymentproofcheck.py
"""
import json, sys, struct, zlib, uuid, urllib.request as u, urllib.error
from datetime import date, timedelta
sys.stdout.reconfigure(encoding='utf-8')
B = 'http://127.0.0.1:5082/api'
fails = []


def call(m, p, t=None, b=None, raw=False):
    r = u.Request(B + p, method=m, data=json.dumps(b).encode() if b is not None else None, headers={'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + t} if t else {})})
    try:
        with u.urlopen(r, timeout=60) as res:
            body = res.read(); return res.status, (body if raw else json.loads(body) if body else None)
    except urllib.error.HTTPError as e:
        body = e.read()
        try: return e.code, json.loads(body) if body else None
        except Exception: return e.code, body.decode()[:300]


def check(name, ok, info=None):
    print(('OK   ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {info}'))
    if not ok: fails.append(name)


def png():
    raw = b'\x00\xff\x00\x00'
    def chunk(t, d): return struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
    return b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', 1, 1, 8, 2, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(raw)) + chunk(b'IEND', b'')


def claim(t, fields, file=None, ctype='image/png', name='proof.png'):
    bnd = uuid.uuid4().hex
    body = b''.join(f'--{bnd}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode() for k, v in fields.items())
    if file is not None:
        body += f'--{bnd}\r\nContent-Disposition: form-data; name="file"; filename="{name}"\r\nContent-Type: {ctype}\r\n\r\n'.encode() + file + b'\r\n'
    body += f'--{bnd}--\r\n'.encode()
    r = u.Request(B + '/payment-claims', method='POST', data=body, headers={'Content-Type': f'multipart/form-data; boundary={bnd}', 'Authorization': 'Bearer ' + t})
    try:
        with u.urlopen(r, timeout=60) as res: return res.status, json.loads(res.read())
    except urllib.error.HTTPError as e:
        b = e.read()
        try: return e.code, json.loads(b)
        except Exception: return e.code, b.decode()[:300]


def login(e, p='Demo@1234'): return call('POST', '/auth/login', b={'identifier': e, 'password': p})[1]['token']


buyer, skyline, coastal = login('buyer@eventgaruda.com'), login('skyline@eventgaruda.com'), login('coastal@eventgaruda.com')
conn = next(c for c in call('GET', '/connections?role=suppliers', buyer)[1] if c['seller']['agencyName'].startswith('Skyline'))
owed = conn['creditUsed']
today = date.today().isoformat()
base = {'connectionId': conn['id'], 'amount': '10000', 'method': 'Bank transfer', 'reference': 'UTR998877', 'paidOn': today, 'note': 'NEFT from HDFC'}

st, r = claim(buyer, base)
check('the proof file is required', st == 400 and 'proof' in r['message'], (st, r))
st, r = claim(buyer, base, b'just text, not an image')
check('a fake file is refused', st == 400 and "doesn't look like" in r['message'], (st, r))
st, r = claim(buyer, {**base, 'reference': ''}, png())
check('a bank transfer needs the reference', st == 400 and 'reference' in r['message'], (st, r))
st, r = claim(buyer, {**base, 'amount': str(owed + 1)}, png())
check('more than owed is refused', st == 400 and 'owe' in r['message'], (st, r))
st, r = claim(buyer, {**base, 'paidOn': (date.today() + timedelta(days=5)).isoformat()}, png())
check('a future payment date is refused', st == 400 and 'date' in r['message'], (st, r))
st, c1 = claim(buyer, base, png())
check('payment with proof sent: waiting for approval', st == 200 and c1['status'] == 'Pending' and c1['hasFile'] and not c1['isSeller'], (st, c1))
after = next(c for c in call('GET', '/connections?role=suppliers', buyer)[1] if c['id'] == conn['id'])
check('nothing changes before the supplier approves', after['creditUsed'] == owed, after['creditUsed'])
st, r = claim(buyer, {**base, 'amount': str(owed - 5000)}, png())
check('amount waiting for approval counts against what is owed', st == 400 and 'already waiting' in r['message'], (st, r))

st, q = call('GET', '/payment-claims?role=seller&status=Pending', skyline)
check('supplier sees the payment to approve', st == 200 and any(x['id'] == c1['id'] and x['isSeller'] for x in q), q)
st, r = call('POST', f"/payment-claims/{c1['id']}/approve", buyer, {'note': None})
check('the buyer cannot approve their own payment', st == 404, (st, r))
st, f = call('GET', f"/payment-claims/{c1['id']}/file", skyline, raw=True)
check('supplier opens the proof file', st == 200 and f[:4] == b'\x89PNG', st)
st, _ = call('GET', f"/payment-claims/{c1['id']}/file", coastal, raw=True)
check('another agency cannot open it', st == 404, st)
st, r = call('POST', f"/payment-claims/{c1['id']}/approve", skyline, {'note': 'Received in HDFC'})
check('supplier approves', st == 200 and r['status'] == 'Approved', (st, r))
after = next(c for c in call('GET', '/connections?role=suppliers', buyer)[1] if c['id'] == conn['id'])
check('approval frees the credit', abs(after['creditUsed'] - (owed - 10000)) < 0.01, (owed, after['creditUsed']))
led = call('GET', f"/connections/{conn['id']}/ledger", buyer)[1]
check('ledger shows the approved payment with the reference', led[0]['type'] == 'Payment' and led[0]['amount'] == -10000 and 'UTR998877' in led[0]['note'], led[0])
st, r = call('POST', f"/payment-claims/{c1['id']}/approve", skyline, {'note': None})
check('a payment is approved only once', st == 400, (st, r))

st, c2 = claim(buyer, {**base, 'amount': '2500', 'method': 'UPI', 'reference': 'UPI12345'}, png())
st, r = call('POST', f"/payment-claims/{c2['id']}/reject", skyline, {'note': ' '})
check('rejecting needs a reason', st == 400, (st, r))
st, r = call('POST', f"/payment-claims/{c2['id']}/reject", skyline, {'note': 'Not received in our account'})
check('supplier rejects with a reason', st == 200 and r['status'] == 'Rejected' and r['reviewNote'] == 'Not received in our account', (st, r))
after2 = next(c for c in call('GET', '/connections?role=suppliers', buyer)[1] if c['id'] == conn['id'])
check('a rejected payment frees nothing', after2['creditUsed'] == after['creditUsed'], after2['creditUsed'])
st, c3 = claim(buyer, {**base, 'amount': '1000', 'method': 'Cash', 'reference': ''}, png())
check('cash needs no reference', st == 200, (st, c3))
st, r = call('POST', f"/payment-claims/{c3['id']}/withdraw", buyer)
check('buyer withdraws a payment still waiting', st == 200 and r['status'] == 'Withdrawn', (st, r))
st, r = call('POST', f"/payment-claims/{c3['id']}/approve", skyline, {'note': None})
check('a withdrawn payment cannot be approved', st == 400, (st, r))
notes = call('GET', '/notifications', buyer)[1]
items = notes.get('items', notes) if isinstance(notes, dict) else notes
check('buyer is told about approval and rejection', any('approved your payment' in (n.get('message') or n.get('body') or '') for n in items) and any('did not approve' in (n.get('message') or n.get('body') or '') for n in items), [n.get('title') for n in items][:8])

# A booking paid separately
items_ = call('GET', '/marketplace?pageSize=200', buyer)[1]['items']
pkg = next(i for i in items_ if i['title'].startswith('Goa Beach Escape'))
st, bk = call('POST', '/bookings', buyer, {'inventoryId': pkg['id'], 'quantity': 1, 'customerName': 'Test', 'customerPhone': '9000000091', 'payDirect': True, 'travellers': [{'name': 'Test Person'}], 'rate': None})
check('a booking paid separately', st == 200 and bk['paymentMethod'] == 'Direct', (st, bk))
bf = {'bookingId': bk['id'], 'amount': str(bk['totalAmount'] + 5), 'method': 'UPI', 'reference': 'UPI777', 'paidOn': today}
st, r = claim(buyer, bf, png())
check('booking payment can not be more than still to pay (part payments allowed)', st == 400 and 'still to pay' in r['message'], (st, r))
st, cb = claim(buyer, {**bf, 'amount': str(bk['totalAmount'])}, png(), 'application/pdf', 'x.pdf')
check('content type must match the file', st == 400, (st, cb))
st, cb = claim(buyer, {**bf, 'amount': str(bk['totalAmount'])}, png())
check('booking payment with proof sent', st == 200 and cb['bookingId'] == bk['id'] and cb['status'] == 'Pending', (st, cb))
st, r = claim(buyer, {**bf, 'amount': str(bk['totalAmount'])}, png())
check('one payment waiting per booking', st == 400 and 'already waiting' in r['message'], (st, r))
b2 = call('GET', f"/bookings/{bk['id']}", buyer)[1]
check('booking stays unpaid until approved, with the buyer note', b2['paymentStatus'] != 'Paid' and 'proof sent' in (b2.get('buyerPaymentNote') or ''), (b2['paymentStatus'], b2.get('buyerPaymentNote')))
st, r = call('POST', f"/payment-claims/{cb['id']}/approve", coastal, {'note': None})
b3 = call('GET', f"/bookings/{bk['id']}", buyer)[1]
check('supplier approves: booking paid with the reference', st == 200 and b3['paymentStatus'] == 'Paid' and b3['paymentReference'] == 'UPI777', (st, b3['paymentStatus'], b3.get('paymentReference')))
st, r = claim(buyer, {**bf, 'amount': str(bk['totalAmount'])}, png())
check('nothing more to pay on a paid booking', st == 400, (st, r))

print('\nFAILURES:', ', '.join(fails) if fails else 'none')
sys.exit(1 if fails else 0)
