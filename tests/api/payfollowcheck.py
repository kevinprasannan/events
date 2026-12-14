"""Payments follow-up: instalments from holiday milestones, part payments, reminders (manual + automatic), notes / promises, proofs, credit accounts.
Run on fresh demo data (bash tests/run-suites.sh payfollowcheck)."""
import json, struct, sys, uuid, zlib, datetime, urllib.request as u, urllib.error
sys.stdout.reconfigure(encoding='utf-8')
B = 'http://localhost:5082/api'
fails = []
def call(m, p, t=None, b=None):
    h = {'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + t} if t else {})}
    r = u.Request(B + p, method=m, data=json.dumps(b).encode() if b is not None else None, headers=h)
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
def png():
    def chunk(t, d): return struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
    return b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', 1, 1, 8, 2, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(b'\x00\xff\x00\x00')) + chunk(b'IEND', b'')
def claim(t, fields):
    bnd = uuid.uuid4().hex
    body = b''.join(f'--{bnd}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode() for k, v in fields.items())
    body += f'--{bnd}\r\nContent-Disposition: form-data; name="file"; filename="p.png"\r\nContent-Type: image/png\r\n\r\n'.encode() + png() + b'\r\n' + f'--{bnd}--\r\n'.encode()
    r = u.Request(B + '/payment-claims', method='POST', data=body, headers={'Content-Type': f'multipart/form-data; boundary={bnd}', 'Authorization': 'Bearer ' + t})
    try:
        with u.urlopen(r, timeout=60) as res: return res.status, json.loads(res.read())
    except urllib.error.HTTPError as e: return e.code, json.loads(e.read() or b'{}')

coastal = login('coastal@eventgaruda.com'); globe = login('globe@eventgaruda.com'); admin = login('admin@eventgaruda.com', 'Admin@1234')
today = datetime.datetime.now(datetime.UTC).date()
items = call('GET', '/marketplace?pageSize=200', globe)[1]['items']
goa = next(i for i in items if i['title'].startswith('Goa Beach Escape'))
pk = call('GET', f"/marketplace/{goa['id']}", globe)[1]['package']
check('demo Goa holiday has 30% / 70% milestones', [(m['percent'], m['daysBefore']) for m in pk['payments']] == [(30, None), (70, 21)], pk.get('payments'))

def book(name, phone):
    st, bk = call('POST', '/bookings', globe, {'inventoryId': goa['id'], 'quantity': 1, 'customerName': name, 'customerPhone': phone, 'payDirect': True, 'travellers': [{'name': name}], 'rate': None})
    assert st == 200, (st, bk)
    st, c = call('POST', f"/bookings/{bk['id']}/confirm", coastal, {'note': None, 'supplierReference': 'GOA-PF', 'ticketDetails': None, 'attachmentUrl': None})
    assert st == 200, (st, c)
    return c

bk = book('Pay Follow', '9000000881')
total = bk['totalAmount']; key = f"b:{bk['id']}"
st, col = call('GET', '/payfollow?role=collect', coastal)
it = next((i for i in col['items'] if i['key'] == key), None)
check('seller sees the booking under To collect', st == 200 and it is not None, st)
check('two instalments: 30% then 70%, amounts add up', it and len(it['instalments']) == 2 and abs(sum(s['amount'] for s in it['instalments']) - total) < 0.01
      and abs(it['instalments'][0]['amount'] - round(total * 0.3, 2)) < 0.01, it and it['instalments'])
check('first instalment due on confirmation (today)', it and it['instalments'][0]['due'][:10] == str(today) and it['nextAmount'] == it['instalments'][0]['amount'], it and (it['instalments'], it['nextAmount']))
check('outstanding = total, nothing paid', it and it['outstanding'] == total and it['paid'] == 0, it and (it['outstanding'], it['paid']))
check('totals per currency and counts', col['totals'] and col['counts']['week'] + col['counts']['overdue'] + col['counts']['later'] + col['counts']['noDate'] >= 1, (col['totals'], col['counts']))
st, pay = call('GET', '/payfollow?role=pay', globe)
check('buyer sees it under To pay (no phone shown)', any(i['key'] == key and i['phone'] is None for i in pay['items']), [i['key'] for i in pay['items']])
check('the buyer does not see it under To collect', all(i['key'] != key for i in call('GET', '/payfollow?role=collect', globe)[1]['items']))

# Part payment: the first instalment
first = it['instalments'][0]['amount']
st, r = call('POST', '/payfollow/received', coastal, {'key': key, 'amount': total + 10, 'via': 'Offline', 'reference': 'X', 'note': None})
check('more than outstanding is refused', st == 400 and 'outstanding' in r['message'], (st, r))
st, r = call('POST', '/payfollow/received', globe, {'key': key, 'amount': 10, 'via': 'Offline', 'reference': 'X', 'note': None})
check('the buyer can not record a receipt', st == 404, st)
st, r = call('POST', '/payfollow/received', coastal, {'key': key, 'amount': first, 'via': 'Offline', 'reference': 'UTR111', 'note': None})
check('seller records the 30% instalment', st == 200, (st, r))
it = next(i for i in call('GET', '/payfollow?role=collect', coastal)[1]['items'] if i['key'] == key)
check('first instalment paid, 70% next, outstanding reduced', it['instalments'][0]['isPaid'] and not it['instalments'][1]['isPaid'] and abs(it['outstanding'] - (total - first)) < 0.01
      and abs(it['nextAmount'] - (total - first)) < 0.01, (it['instalments'], it['outstanding']))
st, b2 = call('GET', f"/bookings/{bk['id']}", globe)
check('booking shows paid so far and is not marked paid', b2['paidAmount'] == first and b2['paymentStatus'] != 'Paid', (b2.get('paidAmount'), b2.get('paymentStatus')))

# Reminders
st, r = call('POST', '/payfollow/remind', coastal, {'key': key, 'message': 'Please pay the balance'})
check('seller sends a reminder', st == 200, (st, r))
st, r = call('POST', '/payfollow/remind', coastal, {'key': key, 'message': None})
check('a second reminder within 6 hours is refused', st == 400 and '6 hours' in r['message'], (st, r))
st, r = call('POST', '/payfollow/remind', globe, {'key': key, 'message': None})
check('the buyer can not send a reminder', st == 404, st)
notes = call('GET', '/notifications?take=50', globe)[1]
ni = notes.get('items', notes) if isinstance(notes, dict) else notes
check('buyer gets the reminder with the amount', any('reminds you to pay' in (n.get('message') or '') and 'Please pay the balance' in (n.get('message') or '') for n in ni), [n.get('title') for n in ni][:6])

# Notes / promise date
promise = str(today + datetime.timedelta(days=5))
st, r = call('POST', '/payfollow/notes', coastal, {'key': key, 'text': 'Ravi will pay Friday', 'promiseDate': promise})
check('seller saves a note with a promised date', st == 200, (st, r))
st, r = call('POST', '/payfollow/notes', coastal, {'key': key, 'text': None, 'promiseDate': str(today - datetime.timedelta(days=5))})
check('a promised date in the past is refused', st == 400, st)
it = next(i for i in call('GET', '/payfollow?role=collect', coastal)[1]['items'] if i['key'] == key)
check('promise, last note and reminder count on the item', it['promiseDate'][:10] == promise and it['lastNote'] == 'Ravi will pay Friday' and it['reminders'] >= 1, (it['promiseDate'], it['lastNote'], it['reminders']))
sn = call('GET', f'/payfollow/notes?key={key}', coastal)[1]
bn = call('GET', f'/payfollow/notes?key={key}', globe)[1]
check('seller history: note, reminder, received', {n['kind'] for n in sn} >= {'Note', 'Reminder', 'Received'}, [n['kind'] for n in sn])
check('buyer history: reminder and received, never the seller\'s private note', {'Reminder', 'Received'} <= {n['kind'] for n in bn} and 'Note' not in {n['kind'] for n in bn}, [n['kind'] for n in bn])
bi = next(i for i in call('GET', '/payfollow?role=pay', globe)[1]['items'] if i['key'] == key)
check('buyer does not see the seller\'s note or promise', bi['lastNote'] is None and bi['promiseDate'] is None, (bi['lastNote'], bi['promiseDate']))

# Proof for the balance: shown to both sides, approved = fully paid and gone from the list
rest = round(total - first, 2)
st, c = claim(globe, {'bookingId': bk['id'], 'amount': str(rest + 1), 'method': 'UPI', 'reference': 'UPI9', 'paidOn': str(today)})
check('proof above what is still to pay is refused', st == 400, (st, c))
st, c = claim(globe, {'bookingId': bk['id'], 'amount': str(rest), 'method': 'UPI', 'reference': 'UPI9', 'paidOn': str(today)})
check('buyer sends proof for the balance', st == 200, (st, c))
it = next(i for i in call('GET', '/payfollow?role=collect', coastal)[1]['items'] if i['key'] == key)
check('proof waiting shows on the seller item', it['proofId'] == c['id'] and it['proofAmount'] == rest, (it['proofId'], it['proofAmount']))
check('proof counted', call('GET', '/payfollow?role=collect', coastal)[1]['counts']['proofs'] >= 1)
st, r = call('POST', f"/payment-claims/{c['id']}/approve", coastal, {'note': None})
check('seller approves the proof', st == 200, (st, r))
b3 = call('GET', f"/bookings/{bk['id']}", globe)[1]
check('booking now fully paid', b3['paymentStatus'] == 'Paid' and b3['paidAmount'] == total, (b3['paymentStatus'], b3['paidAmount']))
check('paid booking leaves the follow-up list', all(i['key'] != key for i in call('GET', '/payfollow?role=collect', coastal)[1]['items']))

# Mark-paid on the booking screen also takes part payments
bk2 = book('Part Pay', '9000000882')
st, r = call('POST', f"/bookings/{bk2['id']}/payment/mark-paid", coastal, {'via': 'Offline', 'reference': 'R1', 'note': None, 'amount': 1000})
check('booking screen: part payment recorded', st == 200 and r['paidAmount'] == 1000 and r['paymentStatus'] != 'Paid', (st, r.get('paidAmount') if isinstance(r, dict) else r))
st, r = call('POST', f"/bookings/{bk2['id']}/payment/mark-paid", coastal, {'via': 'Offline', 'reference': 'R2', 'note': None})
check('booking screen: no amount = the rest, fully paid', st == 200 and r['paymentStatus'] == 'Paid' and r['paidAmount'] == r['totalAmount'], (st, r.get('paymentStatus') if isinstance(r, dict) else r))

# Automatic reminders
bk3 = book('Auto Remind', '9000000883')
st, s = call('GET', '/admin/payfollow/settings', admin)
check('admin settings: on, 3 days before, every 3 days overdue', st == 200 and s['auto'] and s['daysBefore'] == 3 and s['overdueEvery'] == 3, s)
check('agents can not read the admin settings', call('GET', '/admin/payfollow/settings', coastal)[0] == 403)
od = str(today + datetime.timedelta(days=3))
st, r = call('POST', f'/admin/payfollow/run?date={od}', admin)
check('run 3 days after the due date sends overdue reminders', st == 200 and r['sent'] >= 1, (st, r))
st, r2 = call('POST', f'/admin/payfollow/run?date={od}', admin)
check('the same step is never sent twice', r2['sent'] == 0, r2)
ni = call('GET', '/notifications?take=50', globe)[1]; ni = ni.get('items', ni) if isinstance(ni, dict) else ni
check('buyer gets "Payment overdue" for the booking', any(n.get('title') == 'Payment overdue' and bk3['reference'] in (n.get('message') or '') for n in ni), [n.get('title') for n in ni][:6])
si = call('GET', '/notifications?take=50', coastal)[1]; si = si.get('items', si) if isinstance(si, dict) else si
check('seller is told the payment became overdue', any(n.get('title') == 'Payment overdue' and bk3['reference'] in (n.get('message') or '') for n in si), [n.get('title') for n in si][:6])
hist = call('GET', f"/payfollow/notes?key=b:{bk3['id']}", coastal)[1]
check('automatic reminder in the history', any(n['kind'] == 'AutoReminder' for n in hist), [n['kind'] for n in hist])
st, s2 = call('PUT', '/admin/payfollow/settings', admin, {**s, 'auto': False})
check('admin switches automatic reminders off', st == 200 and not s2['auto'], s2)
st, r = call('POST', f"/admin/payfollow/run?date={today + datetime.timedelta(days=6)}", admin)
check('nothing is sent while off', r['sent'] == 0, r)
st, r = call('PUT', '/admin/payfollow/settings', admin, {**s, 'overdueEvery': 0})
check('invalid settings refused', st == 400, st)
call('PUT', '/admin/payfollow/settings', admin, s)

# Credit accounts
seller = next((t for t in [coastal, login('skyline@eventgaruda.com')] if any(i['kind'] == 'credit' for i in call('GET', '/payfollow?role=collect', t)[1]['items'])), None)
cr = [i for i in call('GET', '/payfollow?role=collect', seller)[1]['items'] if i['kind'] == 'credit'] if seller else []
if cr:
    c0 = cr[0]
    st, r = call('POST', '/payfollow/received', seller, {'key': c0['key'], 'amount': 100, 'via': 'Offline', 'reference': 'CR1', 'note': None})
    c1 = next(i for i in call('GET', '/payfollow?role=collect', seller)[1]['items'] if i['key'] == c0['key'])
    check('credit account: payment received reduces the outstanding', st == 200 and abs(c1['outstanding'] - (c0['outstanding'] - 100)) < 0.01 and c1['lastPaymentAt'], (st, c0['outstanding'], c1['outstanding']))
else:
    print('note: no credit balance owed in the demo data')
st, sm = call('GET', '/payfollow/summary', coastal)
check('summary for the menu badge', st == 200 and 'collectOverdue' in sm and 'payOverdue' in sm, sm)

print('\nFAILURES:', ', '.join(fails) if fails else 'none')
