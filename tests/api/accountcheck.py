"""Credit or top-up + payment terms for My agent / Handshake buyers (owner, 3 Dec 2026).
Seller Test Agency - Premium Plus API, buyer Test Agency - Basic (handshake from the sample data; its Manager login asha@staff.m4t approves
manual payments at level 2):
  - Top-up only: an instant booking without balance goes as a request; the seller adds a top-up by hand (two people check it); the next
    instant booking is paid from the balance and confirmed at once; cancelled = the money goes back to the balance;
  - Credit + "pay N days before travel": a booking whose due date has passed makes the account overdue; the next credit booking goes as a
    request ("Payment overdue"); the seller allows bookings for 2 days and it goes on credit again;
  - the buyer pays two picked bookings with a proof (Both: anything more becomes top-up balance), the picked ones are paid, not the others;
  - statements (weekly) list the period; the reminder job sends once.
Run on a normally started API with sample data: python tests/api/accountcheck.py
(the online-payment step completes only with Payments__Provider=Simulated)   (puts the account back as it was at the end)
"""
import json, sys, uuid, struct, zlib, datetime as dt, urllib.request as u, urllib.error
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
def proof(t, fields):
    bnd = uuid.uuid4().hex
    body = b''.join(f'--{bnd}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode() for k, v in fields.items())
    body += f'--{bnd}\r\nContent-Disposition: form-data; name="file"; filename="p.png"\r\nContent-Type: image/png\r\n\r\n'.encode() + png() + b'\r\n' + f'--{bnd}--\r\n'.encode()
    r = u.Request(B + '/payment-claims', method='POST', data=body, headers={'Content-Type': f'multipart/form-data; boundary={bnd}', 'Authorization': 'Bearer ' + t})
    try:
        with u.urlopen(r, timeout=60) as res: return res.status, json.loads(res.read())
    except urllib.error.HTTPError as e: return e.code, json.loads(e.read() or b'{}')

seller = login('test.premiumplusapi@test.m4t'); manager = login('asha@staff.m4t'); buyer = login('test.basic@test.m4t')
admin = login('admin@marketplace4travel.com', 'Admin@1234')
stamp = dt.datetime.now().strftime('%H%M%S')
conn = next(c for c in call('GET', '/connections?role=buyers', seller)[1] if c['buyer']['agencyName'] == 'Test Agency - Basic' and c['status'] == 'Accepted')
cid = conn['id']; sid = conn['seller']['id']
st, orig = call('GET', f'/agency-accounts/{cid}', seller)
check('seller opens the account', st == 200 and orig['iAmSeller'], (st, orig))
st, x = call('GET', f'/agency-accounts/{cid}', login('test.premium@test.m4t'))
check("another agency can't open it", st == 404, (st, x))

inv = call('GET', '/inventory', seller)[1]
online = sorted([i for i in inv if i['status'] == 'Active' and i['title'].startswith('ALL') and i['bookingMode'] == 'Online' and not i['useRateCalendar'] and i['currency'] == 'INR'
                 and i['category'] in ('Hotel', 'Visa', 'Airline') and not i.get('rateCard')], key=lambda i: (['Visa', 'Hotel', 'Airline'].index(i['category']), i['netPrice']))
check('an instant (Online) listing to book', len(online) > 0, [i['title'] for i in inv if i['bookingMode'] == 'Online'][:5])
L = online[0]
def book(day_offset=10, pay_direct=False):
    day = max((L.get('startDate') or '')[:10], (dt.date.today() + dt.timedelta(days=day_offset)).isoformat())
    if L.get('endDate') and day > L['endDate'][:10]: day = L['endDate'][:10]
    return call('POST', '/bookings', buyer, {'inventoryId': L['id'], 'quantity': 1, 'travelDate': day, 'customerName': 'Account Traveller', 'customerPhone': '+919000000961',
                                            'payDirect': pay_direct, 'travellers': [{'name': 'Account Traveller', 'age': 35, 'gender': 'Male'}], 'rate': None})
def save(mode, terms, limit=None):
    base = {'kind': 'Booking', 'days': 0, 'from': 'Booked', 'cycle': 'Monthly', 'stopWhenOverdue': True, 'remind': True, 'remindBefore': 2, 'remindEvery': 3}
    return call('PUT', f'/agency-accounts/{cid}/settings', seller, {'payMode': mode, 'terms': {**base, **terms}, 'creditLimit': limit})
def two_people(claim_id, amount):
    st1, r1 = call('POST', f'/payment-claims/{claim_id}/approve', seller, {'note': None, 'amount': amount})
    st2, r2 = call('POST', f'/payment-claims/{claim_id}/approve', manager, {'note': None, 'amount': amount})
    return (st1, st2, msg(r1), msg(r2))
def msg(r): return (r or {}).get('message', '') if isinstance(r, dict) else str(r)
made = []

# ---------- Top-up only ----------
st, a = save('Topup', {})
check('seller switches the agency to Top-up only', st == 200 and a['payMode'] == 'Topup', (st, a))
st, w = call('GET', f'/agency-accounts/with/{sid}', buyer)
check("the buyer's booking window knows it", st == 200 and w['connected'] and w['payMode'] == 'Topup', w)
st, b1 = book()
made.append(b1.get('id') if isinstance(b1, dict) else None)
check('no balance: an instant booking goes as a request', st == 200 and b1['status'] == 'Pending' and b1['overCredit'] and 'top-up' in (b1.get('heldReason') or ''), (st, b1))
owed = call('GET', f'/agency-accounts/{cid}', seller)[1]['creditUsed']  # money pays what is owed first, the rest is top-up
st, x = call('POST', f'/connections/{cid}/payments', seller, {'amount': round(owed + 50000, 2), 'reference': f'TOPUP{stamp}', 'note': 'advance', 'reason': 'bank transfer agreed'})
check('seller records a top-up received (more than owed is allowed on a top-up account)', st == 200, (st, x))
claim = next((c for c in call('GET', f'/payment-claims?connectionId={cid}', seller)[1] if c.get('reference') == f'TOPUP{stamp}'), None)
check('…waiting for the second person', claim and claim['status'] in ('PendingApproval', 'Approved'), claim)
if claim and claim['status'] != 'Approved':
    r = call('POST', f"/payment-claims/{claim['id']}/approve", manager, {'note': None, 'amount': round(owed + 50000, 2)})
    check('the Manager approves it (level 2)', r[0] == 200, r)
st, a = call('GET', f'/agency-accounts/{cid}', buyer)
before = a['advance']
check('it paid what was owed first, the rest is top-up balance', st == 200 and a['advance'] >= 50000 - 0.01 and a['creditUsed'] < 0.01, a and (a['advance'], a['creditUsed']))
st, b2 = book()
made.append(b2.get('id'))
check('instant booking paid from the balance: confirmed at once and paid', st == 200 and b2['status'] == 'Confirmed' and b2['paymentStatus'] == 'Paid' and abs(b2['advanceUsed'] - b2['totalAmount']) < 0.01, (st, b2))
st, a = call('GET', f'/agency-accounts/{cid}', buyer)
check('…the balance went down by the total', abs(a['advance'] - (before - b2['totalAmount'])) < 0.01, (before, a['advance'], b2.get('totalAmount')))
st, x = call('POST', f"/bookings/{b2['id']}/cancel", seller, {'reason': 'account test'})
st, a = call('GET', f'/agency-accounts/{cid}', buyer)
check('cancelled: the money is back in the balance', abs(a['advance'] - before) < 0.01, (before, a['advance'], x))

# ---------- Credit + pay before travel: overdue stops credit ----------
st, a = save('Credit', {'kind': 'Booking', 'from': 'BeforeTravel', 'days': 5})
check('seller sets Credit, pay 5 days before travel', st == 200 and a['termsText'] == 'Pay 5 days before travel', (st, a and a['termsText']))
st, x = call('POST', f'/connections/{cid}/payments', seller, {'amount': 10_000_000, 'reference': f'BIG{stamp}', 'reason': 'x'})
check('a credit-only account refuses more than is owed', st == 400, (st, x))
st, b3 = book(day_offset=2)
made.append(b3.get('id'))
st, a = call('GET', f'/agency-accounts/{cid}', buyer)
check('travel in 2 days: already past "5 days before travel", so overdue', b3.get('status') == 'Confirmed' and a['overdue'] > 0 and a['held'], (b3.get('status'), a['overdue'], a['held']))
st, b4 = book()
made.append(b4.get('id'))
check('overdue: the next credit booking goes as a request ("Payment overdue")', st == 200 and b4['status'] == 'Pending' and b4['overCredit'] and 'overdue' in (b4.get('heldReason') or '').lower(), (st, b4))
st, x = call('POST', f'/agency-accounts/{cid}/allow', buyer, {'days': 2})
check("the buyer can't allow itself", st in (403, 404), (st, x))
st, a = call('POST', f'/agency-accounts/{cid}/allow', seller, {'days': 2})
check('seller allows bookings for 2 days', st == 200 and not a['held'] and a['terms']['allowUntil'], (st, a and a['held']))
st, b5 = book()
made.append(b5.get('id'))
check('…the next one goes on credit again (confirmed at once)', st == 200 and b5['status'] == 'Confirmed' and b5['paymentMethod'] == 'Credit', (st, b5))
call('POST', f'/agency-accounts/{cid}/allow', seller, {'days': 0})

# ---------- The buyer pays picked bookings (Both: the rest = top-up) ----------
st, a = save('Both', {'kind': 'Booking', 'from': 'BeforeTravel', 'days': 5})
pick = [b3['id'], b5['id']]
want = sum(o['outstanding'] for o in a['open'] if o['bookingId'] in pick)
others = {o['bookingId']: o['outstanding'] for o in a['open'] if o['bookingId'] not in pick}
adv0 = a['advance']
st, c = proof(buyer, {'connectionId': cid, 'amount': want + 1000, 'method': 'Bank transfer', 'reference': f'PICK{stamp}', 'paidOn': dt.date.today().isoformat(),
                      'note': 'two bookings', 'reason': 'bank transfer agreed', 'bookingIds': ','.join(map(str, pick))})
check('buyer sends a proof for 2 picked bookings + 1,000 extra', st == 200, (st, c))
if st == 200: check('both people at the seller approve it', two_people(c['id'], want + 1000)[:2] == (200, 200), two_people)
st, a = call('GET', f'/agency-accounts/{cid}', buyer)
open_ids = {o['bookingId']: o['outstanding'] for o in a['open']}
check('the picked bookings are paid', all(i not in open_ids for i in pick), [o for o in a['open'] if o['bookingId'] in pick])
check('the others are untouched', all(abs(open_ids.get(i, 0) - v) < 0.01 for i, v in others.items()), (others, open_ids))
check('the extra 1,000 is top-up balance', abs(a['advance'] - (adv0 + 1000)) < 0.01, (adv0, a['advance']))

# ---------- Online: pay one picked booking through the gateway (credit account: exactly what is owed) ----------
save('Credit', {'kind': 'Booking', 'from': 'Booked', 'days': 15})
st, b7 = book()
made.append(b7.get('id'))
st, a = call('GET', f'/agency-accounts/{cid}', buyer)
if a['payOnline'] and b7.get('paymentMethod') == 'Credit':
    o7 = next(o for o in a['open'] if o['bookingId'] == b7['id'])
    adv1 = a['advance']
    st, x = call('POST', '/payments/settlement-checkout', buyer, {'connectionId': cid, 'amount': a['creditUsed'] + 500, 'bookingIds': [b7['id']]})
    check('credit account: online payment above what is owed refused', st == 400, (st, x))
    st, co = call('POST', '/payments/settlement-checkout', buyer, {'connectionId': cid, 'amount': o7['outstanding'], 'bookingIds': [b7['id']]})
    check('online checkout for one picked booking', st == 200 and co.get('paymentId'), (st, co))
    sim = co.get('provider') == 'Simulated'
    if not sim: print(f"INFO the checkout went to {co.get('provider')} ({a['payOnlineVia']}); run the API with Payments__Provider=Simulated to complete it here")
    st, v = (0, None) if not sim else call('POST', '/payments/verify', buyer, {'paymentId': co['paymentId'], 'orderId': co['orderId'], 'gatewayPaymentId': f'pay_sim_acct_{stamp}', 'signature': 'simulated-success'})
    st, a = call('GET', f'/agency-accounts/{cid}', buyer)
    if sim: check('paid online: that booking is paid, nothing else changed', st == 200 and all(o['bookingId'] != b7['id'] for o in a['open']) and abs(a['advance'] - adv1) < 0.01, (v, a['advance'], adv1))
else:
    print('SKIP online payment (gateway off or the booking was not on credit)', a['payOnline'], b7.get('paymentMethod'))

# ---------- Statements + reminders ----------
st, a = save('Credit', {'kind': 'Statement', 'cycle': 'Weekly', 'days': 3})
check('weekly statement terms', st == 200 and a['termsText'] == 'Weekly statement, pay within 3 days' and len(a['statements']) >= 1, (st, a and a['termsText'], a and len(a['statements'])))
s0 = a['statements'][0]
st, d = call('GET', f"/agency-accounts/{cid}/statements/{s0['start'][:10]}", buyer)
check('a statement opens with its lines and bookings', st == 200 and d['statement']['start'][:10] == s0['start'][:10] and isinstance(d['lines'], list), (st, d if st != 200 else d['statement']))
save('Credit', {'kind': 'Booking', 'from': 'BeforeTravel', 'days': 5})
import random
st, b6 = book(day_offset=random.randint(40, 160))  # its own due date (travel - 5 days); the job runs as of the day after it
made.append(b6.get('id'))
due6 = dt.date.fromisoformat(b6['travelDate'][:10]) - dt.timedelta(days=5)
at = f"{(due6 + dt.timedelta(days=1)).isoformat()}T10:00:00Z"
st, r1 = call('POST', f'/admin/agency-accounts/run?at={at}', admin)
st2, r2 = call('POST', f'/admin/agency-accounts/run?at={at}', admin)
note = [n for n in (call('GET', '/notifications?take=100', buyer)[1] or {}).get('items', []) if isinstance(n, dict) and n.get('type') == 'account.due']
# Each reminder goes once per due date and step: a second run of this test on the same day finds it already sent.
check('reminder job: the overdue reminder reached the buyer, and not twice', st == 200 and r1['sent'] >= 1 and r2['sent'] == 0 and len(note) > 0, (r1, r2, note[:1]))

# ---------- Put it back ----------
for i in [x for x in made if x]:
    call('POST', f'/bookings/{i}/cancel', seller, {'reason': 'account test done'})
    call('POST', f'/bookings/{i}/reject', seller, {'reason': 'account test done'})
st, a = call('GET', f'/agency-accounts/{cid}', seller)
if a['advance'] > 0: call('POST', f'/agency-accounts/{cid}/return', seller, {'amount': a['advance'], 'note': f'test refund {stamp}'})
call('PUT', f'/agency-accounts/{cid}/settings', seller, {'payMode': orig['payMode'], 'terms': {**orig['terms'], 'kind': 'Booking', 'days': 0, 'from': 'Booked'}, 'creditLimit': orig['creditLimit']})
st, a = call('GET', f'/agency-accounts/{cid}', seller)
check('account back to credit with no balance left', a['payMode'] == orig['payMode'] and a['advance'] < 0.01 and a['creditLimit'] == orig['creditLimit'], (a['payMode'], a['advance'], a['creditLimit']))
print('\nFAILURES:', ', '.join(fails) if fails else 'none')
sys.exit(1 if fails else 0)
