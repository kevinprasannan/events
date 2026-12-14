"""Manual payments (owner, 21 Nov 2026): online first, two-level verification (supplier, then buyer agency), restrictions, time limits,
MP4 decides disputes, and the payment assistant. Run on fresh demo data (bash tests/run-suites.sh manualpaycheck; the runner starts with the
old single-level behaviour, so this suite switches the rules on itself)."""
import datetime, json, os, random, struct, sys, time, uuid, zlib, urllib.request as u, urllib.error
sys.stdout.reconfigure(encoding='utf-8')
B = os.environ.get('M4T_BASE', 'http://localhost:5082') + '/api'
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
def msg(r): return (r or {}).get('message', '') if isinstance(r, dict) else str(r)

coastal = login('coastal@eventgaruda.com'); globe = login('globe@eventgaruda.com'); admin = login('admin@eventgaruda.com', 'Admin@1234')
today = datetime.datetime.now(datetime.UTC)
items = call('GET', '/marketplace?pageSize=200', globe)[1]['items']
goa = next(i for i in items if i['title'].startswith('Goa Beach Escape'))
def book(name, phone):
    st, bk = call('POST', '/bookings', globe, {'inventoryId': goa['id'], 'quantity': 1, 'customerName': name, 'customerPhone': phone, 'payDirect': True, 'travellers': [{'name': name}], 'rate': None})
    assert st == 200, (st, bk)
    st, c = call('POST', f"/bookings/{bk['id']}/confirm", coastal, {'note': None, 'supplierReference': 'GOA-MP', 'ticketDetails': None, 'attachmentUrl': None})
    assert st == 200, (st, c)
    return c
def booking(id, t=globe): return call('GET', f'/bookings/{id}', t)[1]
def claims_of(bid, t=globe): return call('GET', f'/payment-claims?bookingId={bid}', t)[1]

# ---------- Settings ----------
st, s0 = call('GET', '/admin/manual-payments/settings', admin)
check('test runner starts single-level', st == 200 and s0['twoLevel'] is False, s0)
check('agents cannot read the rules settings', call('GET', '/admin/manual-payments/settings', globe)[0] == 403)
on = dict(s0, twoLevel=True, onlineFirst=True, maxPerPayment={'INR': 500000, 'AED': 0, 'USD': 0}, maxPerMonth={'INR': 900000, 'AED': 0, 'USD': 0}, trustedOnly=True,
          allowedPlans=['Basic', 'BasicPlus', 'Premium', 'PremiumPlus', 'PremiumPlusApi'], blockedAgencies=[], minSupplierTrust=0, proofRequired=True, blockDuplicateRefs=True,
          supplierHours=24, buyerHours=48, autoConfirmSilentBuyer=True, assistant=True, assistantAi=False, flow='Old')
st, s1 = call('PUT', '/admin/manual-payments/settings', admin, on)
check('admin switches on two levels + restrictions', st == 200 and s1['twoLevel'] and s1['onlineFirst'] and s1['proofRequired'], s1)
check('new flow is the default; this first part chooses the old flow', s0.get('flow') == 'New' and s1['flow'] == 'Old' and s0.get('solo') == 'Wait' and s0.get('soloWaitMinutes') == 10, (s0.get('flow'), s1.get('flow')))

# ---------- Buyer sends a proof: online first, reference, limits ----------
bk = book('Manual One', '9000000901'); total = bk['totalAmount']; bid = bk['id']
st, rules = call('GET', f'/manual-payments/rules?key=b:{bid}', globe)
check('rules: online available, so a reason is required; reference required', st == 200 and rules['onlineAvailable'] and rules['reasonRequired'] and rules['referenceRequired'] and rules['twoLevel'], rules)
check('rules: limits shown', rules['maxPerPayment'] == 500000 and rules['leftThisMonth'] == 900000, rules)
half = round(total / 2, 2)
st, r = proof(globe, {'bookingId': bid, 'amount': half, 'method': 'Bank transfer', 'reference': 'UTR-MP-0001', 'paidOn': str(today.date()), 'note': ''})
check('no reason while online is available -> refused', st == 400 and 'online' in msg(r).lower(), (st, r))
st, r = proof(globe, {'bookingId': bid, 'amount': half, 'method': 'Cash', 'reference': '', 'paidOn': str(today.date()), 'note': '', 'reason': 'Paid cash at the office'})
check('cash without a receipt number -> refused (proof rule)', st == 400 and 'reference' in msg(r).lower(), (st, r))
call('PUT', '/admin/manual-payments/settings', admin, dict(on, maxPerPayment={'INR': 100, 'AED': 0, 'USD': 0}))
st, r = proof(globe, {'bookingId': bid, 'amount': half, 'method': 'UPI', 'reference': 'UPI-MP-1', 'paidOn': str(today.date()), 'note': '', 'reason': 'Gateway failed twice'})
check('above the per-payment limit -> refused', st == 400 and 'limited' in msg(r).lower(), (st, r))
call('PUT', '/admin/manual-payments/settings', admin, dict(on, allowedPlans=['Premium', 'PremiumPlus', 'PremiumPlusApi']))
st, rr = call('GET', f'/manual-payments/rules?key=b:{bid}', globe)
check('trusted only: Basic plan not allowed', st == 200 and rr['allowed'] is False and 'plan' in rr['notAllowedWhy'].lower(), rr)
st, r = proof(globe, {'bookingId': bid, 'amount': half, 'method': 'UPI', 'reference': 'UPI-MP-1', 'paidOn': str(today.date()), 'note': '', 'reason': 'Gateway failed twice'})
check('trusted only: proof refused for Basic', st == 400, (st, r))
call('PUT', '/admin/manual-payments/settings', admin, on)

st, c1 = proof(globe, {'bookingId': bid, 'amount': half, 'method': 'Bank transfer', 'reference': 'UTR-MP-0001', 'paidOn': str(today.date()), 'note': 'half now', 'reason': 'Bank transfer agreed with the supplier'})
check('valid proof accepted: level 1 (supplier)', st == 200 and c1['status'] == 'Pending' and c1['level'] == 1 and 'Level 1' in c1['stage'] and c1['manualReason'], (st, c1))
check('nothing paid yet', booking(bid)['paidAmount'] == 0)
check('buyer cannot confirm before the supplier', call('POST', f"/manual-payments/{c1['id']}/confirm", globe)[0] == 400)

# Duplicate reference (the supplier tries to record the rest with the same UTR).
st, r = call('POST', '/payfollow/received', coastal, {'key': f'b:{bid}', 'amount': 100, 'via': 'Offline', 'reference': 'utr mp 0001', 'note': None, 'reason': 'bank transfer'})
check('same reference twice -> refused', st == 400 and 'already used' in msg(r).lower(), (st, r))

# ---------- Level 1: supplier confirms what arrived (less) ----------
got = round(half - 500, 2)
st, a = call('POST', f"/payment-claims/{c1['id']}/approve", coastal, {'note': 'Received in HDFC', 'amount': got})
check('supplier confirms receipt -> level 2 (buyer)', st == 200 and a['status'] == 'PendingBuyer' and a['receivedAmount'] == got and a['supplierConfirmedAt'], (st, a))
check('still nothing paid after level 1', booking(bid)['paidAmount'] == 0)
st, pay = call('GET', '/payfollow?role=pay', globe)
it = next((i for i in pay['items'] if i['key'] == f'b:{bid}'), None)
check('To pay shows "confirm" (level 2) with the received amount', it and it['proofStage'] == 'buyer' and it['proofAmount'] == got, it and (it['proofStage'], it['proofAmount']))
check('summary counts payments to confirm', call('GET', '/payfollow/summary', globe)[1].get('payConfirm', 0) >= 1)
check('the supplier cannot do level 2', call('POST', f"/manual-payments/{c1['id']}/confirm", coastal)[0] == 404)

# ---------- Level 2: buyer confirms ----------
st, v = call('POST', f"/manual-payments/{c1['id']}/confirm", globe)
check('buyer confirms -> verified at both levels', st == 200 and v['status'] == 'Approved' and v['buyerConfirmedAt'] and 'both levels' in v['stage'], (st, v))
check('booking paid with the confirmed amount', abs(booking(bid)['paidAmount'] - got) < 0.01, booking(bid)['paidAmount'])

# ---------- Supplier records the rest -> buyer disputes -> MP4 verifies ----------
left = round(total - got, 2)
st, r = call('POST', '/payfollow/received', coastal, {'key': f'b:{bid}', 'amount': left, 'via': 'Offline', 'reference': 'UTR-MP-0002', 'note': None, 'reason': None})
check('supplier recording also needs the reason (online first)', st == 400 and 'online' in msg(r).lower(), (st, r))
st, r = call('POST', '/payfollow/received', coastal, {'key': f'b:{bid}', 'amount': left, 'via': 'Offline', 'reference': 'UTR-MP-0002', 'note': None, 'reason': 'Buyer paid by NEFT'})
check('supplier records the balance: waits for the buyer', st == 200 and r['waiting'] is True, (st, r))
check('booking not paid until the buyer confirms', booking(bid)['paymentStatus'] != 'Paid')
rec = next(c for c in claims_of(bid) if c['status'] == 'PendingBuyer')
check('recorded payment starts at level 2 (origin supplier)', rec['origin'] == 'Seller' and rec['level'] == 2, rec)
st, d = call('POST', f"/manual-payments/{rec['id']}/dispute", globe, {'reason': 'We paid only part of it so far'})
check('buyer disputes -> Disputed', st == 200 and d['status'] == 'Disputed' and d['disputeReason'], (st, d))
st, att = call('GET', '/admin/manual-payments?status=attention', admin)
check('MP4 sees the dispute under "Needs MP4"', st == 200 and any(x['id'] == rec['id'] for x in att), [x['id'] for x in att] if st == 200 else att)
check('MP4 must write what was checked', call('POST', f"/admin/manual-payments/{rec['id']}/resolve", admin, {'verify': True, 'note': ''})[0] == 400)
st, _ = call('POST', f"/admin/manual-payments/{rec['id']}/resolve", admin, {'verify': True, 'note': 'Bank statement matches the NEFT'})
b2 = booking(bid)
check('MP4 verifies -> booking fully paid', st == 200 and b2['paymentStatus'] == 'Paid', (st, b2['paymentStatus'], b2['paidAmount']))
check('agents cannot resolve', call('POST', f"/admin/manual-payments/{rec['id']}/resolve", globe, {'verify': True, 'note': 'x'})[0] == 403)

# ---------- Time limits: level 1 escalates, level 2 confirms automatically ----------
bk2 = book('Manual Two', '9000000902'); bid2 = bk2['id']
st, c2 = proof(globe, {'bookingId': bid2, 'amount': bk2['totalAmount'], 'method': 'UPI', 'reference': 'UPI-MP-2', 'paidOn': str(today.date()), 'note': '', 'reason': 'UPI to the supplier directly'})
check('second proof accepted', st == 200, (st, c2))
at = (today + datetime.timedelta(hours=25)).strftime('%Y-%m-%dT%H:%M:%S')
st, run = call('POST', f'/admin/manual-payments/run?at={at}', admin)
check('level 1 not done in 24 h -> escalated', st == 200 and run['escalated'] >= 1, run)
check('escalated payment shows under "Needs MP4"', any(x['id'] == c2['id'] for x in call('GET', '/admin/manual-payments?status=attention', admin)[1]))
call('POST', f"/payment-claims/{c2['id']}/approve", coastal, {'note': None})
at = (today + datetime.timedelta(hours=49)).strftime('%Y-%m-%dT%H:%M:%S')
st, run = call('POST', f'/admin/manual-payments/run?at={at}', admin)
cl = next(c for c in claims_of(bid2) if c['id'] == c2['id'])
check('buyer silent 48 h -> confirmed automatically', st == 200 and run['autoConfirmed'] >= 1 and cl['status'] == 'Approved' and cl['autoConfirmed'], (run, cl['status']))
check('auto-confirmed booking is paid', booking(bid2)['paymentStatus'] == 'Paid')

# ---------- Monthly limit ----------
st, rr = call('GET', f'/manual-payments/rules?key=b:{bid2}', globe)
check('monthly allowance went down', rr['leftThisMonth'] < 900000, rr['leftThisMonth'])

# ---------- Seller cancels a recorded payment ----------
bk3 = book('Manual Three', '9000000903'); bid3 = bk3['id']
st, b3 = call('POST', f'/bookings/{bid3}/payment/mark-paid', coastal, {'via': 'Offline', 'reference': 'CHQ-77881', 'note': None, 'amount': 1000, 'reason': 'Cheque handed over'})
check('mark received (booking page) waits for the buyer', st == 200 and b3['paymentStatus'] != 'Paid' and b3['paidAmount'] == 0, (st, b3 and b3.get('paymentStatus')))
r3 = next(c for c in claims_of(bid3, coastal) if c['status'] == 'PendingBuyer')
check('supplier can cancel what they recorded', call('POST', f"/manual-payments/{r3['id']}/cancel", coastal)[0] == 200)

# ---------- Payment assistant ----------
st, h = call('GET', '/payassist/hello', globe)
check('assistant greets with quick questions', st == 200 and 'payments' in h['text'].lower() and len(h['quick']) >= 4, h)
st, a1 = call('POST', '/payassist', globe, {'message': 'What do I have to pay?'})
check('assistant: what to pay lists the bookings', st == 200 and ('To pay' in a1['text'] or 'nothing to pay' in a1['text'].lower()) and not a1['ai'], a1)
st, a2 = call('POST', '/payassist', globe, {'message': f"status of {bk['reference']}"})
check('assistant: a booking reference gives its status', st == 200 and bk['reference'] in a2['text'], a2)
st, a3 = call('POST', '/payassist', globe, {'message': 'manual payment rules'})
check('assistant: explains the manual rules and both levels', st == 200 and 'level' in a3['text'].lower() and 'reason' in a3['text'].lower(), a3)
st, a4 = call('POST', '/payassist', coastal, {'message': 'Money to collect'})
check('assistant: seller sees what to collect', st == 200 and ('collect' in a4['text'].lower()), a4)
st, a5 = call('POST', '/payassist', globe, {'message': 'qwerty zxcv'})
check('assistant: unknown question -> menu + support (AI off)', st == 200 and not a5['ai'] and any(l['to'] == '/app/support' for l in a5['links']), a5)
call('PUT', '/admin/manual-payments/settings', admin, dict(on, assistantAi=True))
st, a6 = call('POST', '/payassist', globe, {'message': 'qwerty zxcv'})
check('assistant: AI answers free text when admin switches it on', st == 200 and a6['ai'] is True, a6)
call('PUT', '/admin/manual-payments/settings', admin, dict(on, assistant=False))
check('assistant off -> not available', call('GET', '/payassist/hello', globe)[0] == 404)

# ---------- Single level again (admin switch) ----------
call('PUT', '/admin/manual-payments/settings', admin, s0)
bk4 = book('Manual Four', '9000000904'); bid4 = bk4['id']
st, b4 = call('POST', f'/bookings/{bid4}/payment/mark-paid', coastal, {'via': 'Offline', 'reference': None, 'note': None, 'amount': None})
check('two levels off: mark received counts at once (old behaviour)', st == 200 and b4['paymentStatus'] == 'Paid', (st, b4 and b4.get('paymentStatus')))

# =====================================================================================================================================
# New flow (owner, 27 Nov 2026): "Buyer sends, seller checks twice". Level 1 = a person at the seller marks "Money arrived";
# level 2 = a different person (owner or Manager) approves; paid only after level 2. Solo sellers: Require / Alone / Wait.
# =====================================================================================================================================
run_id = uuid.uuid4().hex[:6].upper()
def ref(n): return f'NF-{run_id}-{n}'
WHY = 'Bank transfer agreed with the supplier'
newflow = dict(on, flow='New', solo='Wait', soloWaitMinutes=10, soloAllowed=[], autoConfirmSilentBuyer=False,
               maxPerPayment={'INR': 0, 'AED': 0, 'USD': 0}, maxPerMonth={'INR': 0, 'AED': 0, 'USD': 0}, blockedAgencies=[])
st, sn = call('PUT', '/admin/manual-payments/settings', admin, newflow)
check('admin chooses the new flow (seller checks twice)', st == 200 and sn['flow'] == 'New' and sn['solo'] == 'Wait', sn)
check('bad flow / solo values refused', call('PUT', '/admin/manual-payments/settings', admin, dict(newflow, flow='Both'))[0] == 400
      and call('PUT', '/admin/manual-payments/settings', admin, dict(newflow, solo='Nobody'))[0] == 400)
coastal_id = call('GET', '/auth/me', coastal)[1]['id'] if call('GET', '/auth/me', coastal)[0] == 200 else None

# Coastal's staff logins: Manager, Staff, Read-only (made by the test; unique per run).
def staff(name, role):
    email = f'{name.lower()}.{run_id.lower()}@eventgaruda.com'
    body = {'name': f'{name} {run_id}', 'email': email, 'phone': '9' + ''.join(random.choice('0123456789') for _ in range(9)), 'role': role, 'active': True, 'note': 'manualpaycheck', 'password': 'Demo@1234'}
    st, s = call('POST', '/staff', coastal, body)
    assert st == 200, (st, s)
    return s, body, login(email)
mgr, mgr_body, mgr_t = staff('Mona', 'Manager')
stf, stf_body, stf_t = staff('Sam', 'Staff')
ro, ro_body, ro_t = staff('Rita', 'ReadOnly')
def claim(cid, t=coastal): return next(c for c in call('GET', '/payment-claims?role=' + ('buyer' if t == globe else 'seller'), t)[1] if c['id'] == cid)
def send(bk, n, amount=None):
    st, c = proof(globe, {'bookingId': bk['id'], 'amount': amount or bk['totalAmount'], 'method': 'Bank transfer', 'reference': ref(n), 'paidOn': str(today.date()), 'note': '', 'reason': WHY})
    assert st == 200, (st, c)
    return c

# ---------- Buyer records → seller staff level 1 → same person can't approve → Manager approves → paid ----------
bkA = book('Seller Twice A', '9000000911'); totA = bkA['totalAmount']
cA = send(bkA, 'A')
check('new flow: buyer sends the payment -> Sent (level 1 at the seller)', cA['flow'] == 'New' and cA['status'] == 'Pending' and cA['stage'].startswith('Sent'), cA)
check('read-only staff: no step offered', claim(cA['id'], ro_t).get('myStep') is None)
check('read-only staff cannot mark it received', call('POST', f"/payment-claims/{cA['id']}/approve", ro_t, {'note': None, 'amount': totA})[0] == 403)
check('Staff login is offered level 1', claim(cA['id'], stf_t).get('myStep') == 'level1')
got = round(totA - 100, 2)
st, a = call('POST', f"/payment-claims/{cA['id']}/approve", stf_t, {'note': 'HDFC credit seen', 'amount': got})
check('Staff marks "Money arrived" (level 1) -> waiting for approval', st == 200 and a['status'] == 'PendingApproval' and a['receivedAmount'] == got and 'Sam' in (a['level1By'] or ''), (st, a))
check('nothing paid after level 1', booking(bkA['id'])['paidAmount'] == 0)
bA = claim(cA['id'], globe)
check('buyer sees "Received by seller", not the seller\'s staff names', bA['status'] == 'PendingApproval' and bA['level1By'] is None and 'Received by the seller' in bA['stage'], bA)
st, col = call('GET', '/payfollow?role=collect', coastal)
itA = next((i for i in col['items'] if i['key'] == f"b:{bkA['id']}"), None)
check('To collect: level 2 to approve, with who did level 1', itA and itA['proofStage'] == 'approve' and 'Sam' in (itA.get('proofBy') or ''), itA and (itA['proofStage'], itA.get('proofBy')))
todo = call('GET', '/todo', coastal)[1]
check('seller to-do: "Payment to approve" (level 2)', any(str(x.get('key', '')).startswith('approve:b:' + str(bkA['id'])) for x in todo.get('items', [])), [x.get('key') for x in todo.get('items', [])][:20])
notes = call('GET', '/notifications?take=20', coastal)[1]['items']
check('seller agency told: payment to approve', any(n['type'] == 'payment.approve' for n in notes), [n['type'] for n in notes][:8])
check('Staff login (not owner / Manager) cannot approve', call('POST', f"/payment-claims/{cA['id']}/approve", stf_t, {'note': None})[0] == 403)
check('Staff login: offered no level 2', claim(cA['id'], stf_t).get('myStep') is None)

# The amounts differ: the buyer may say it doesn't match → the seller corrects (level 1 again) → approved.
st, d = call('POST', f"/manual-payments/{cA['id']}/dispute", globe, {'reason': 'We sent the full amount'})
check('buyer: received amount differs -> Disputed', st == 200 and d['status'] == 'Disputed', (st, d))
check('disputed payment cannot be approved', call('POST', f"/payment-claims/{cA['id']}/approve", mgr_t, {'note': None})[0] == 400)
st, cr = call('POST', f"/manual-payments/{cA['id']}/correct", stf_t, {'amount': totA, 'note': 'Found the rest'})
check('seller corrects the amount -> back to approval (level 1 by the corrector)', st == 200 and cr['status'] == 'PendingApproval' and cr['receivedAmount'] == totA, (st, cr))
check('Manager is offered level 2', claim(cA['id'], mgr_t).get('myStep') == 'level2')
st, v = call('POST', f"/payment-claims/{cA['id']}/approve", mgr_t, {'note': None})
check('Manager approves (level 2) -> approved and paid', st == 200 and v['status'] == 'Approved' and 'two people' in v['stage'] and 'Mona' in (v['level2By'] or ''), (st, v))
check('booking paid in full after level 2', booking(bkA['id'])['paymentStatus'] == 'Paid')
gl = call('GET', '/notifications?take=20', globe)[1]['items']
check('buyer told at each step (received + approved)', any(n['type'] == 'payment.received' for n in gl) and any(n['type'] == 'payment.claim.approved' for n in gl), [n['type'] for n in gl][:8])

# ---------- Seller-recorded receipt = level 1 by that person; level 2 by another ----------
bkB = book('Seller Twice B', '9000000912')
st, r = call('POST', '/payfollow/received', mgr_t, {'key': f"b:{bkB['id']}", 'amount': bkB['totalAmount'], 'via': 'Offline', 'reference': ref('B'), 'note': None, 'reason': WHY})
check('Manager records money received: waits for a second person', st == 200 and r['waiting'] is True and 'owner or a Manager' in r['message'], (st, r))
cB = next(c for c in call('GET', f"/payment-claims?bookingId={bkB['id']}", coastal)[1] if c['status'] == 'PendingApproval')
check('recorded payment: origin seller, level 1 by the Manager', cB['origin'] == 'Seller' and cB['flow'] == 'New' and 'Mona' in (cB['level1By'] or ''), cB)
st, r = call('POST', f"/payment-claims/{cB['id']}/approve", mgr_t, {'note': None})
check('same person cannot do level 2', st == 403 and 'different person' in msg(r), (st, r))
check('dispute not offered when the amounts match', call('POST', f"/manual-payments/{cB['id']}/dispute", globe, {'reason': 'x'})[0] == 400)
st, v = call('POST', f"/payment-claims/{cB['id']}/approve", coastal, {'note': None})
check('owner approves (level 2) -> paid', st == 200 and v['status'] == 'Approved' and booking(bkB['id'])['paymentStatus'] == 'Paid', (st, v and v.get('status')))
check('read-only staff cannot record a payment', call('POST', '/payfollow/received', ro_t, {'key': 'b:1', 'amount': 1, 'via': 'Offline', 'reference': ref('RO'), 'note': None, 'reason': WHY})[0] == 403)

# ---------- Owner did level 1 while a Manager exists: owner can't also approve ----------
bkC = book('Seller Twice C', '9000000913'); cC = send(bkC, 'C')
call('POST', f"/payment-claims/{cC['id']}/approve", coastal, {'note': None, 'amount': bkC['totalAmount']})
st, r = call('POST', f"/payment-claims/{cC['id']}/approve", coastal, {'note': None})
check('owner did level 1 and a Manager exists: owner cannot approve', st == 403 and 'different person' in msg(r), (st, r))
st, v = call('POST', f"/payment-claims/{cC['id']}/approve", mgr_t, {'note': None})
check('the Manager approves it', st == 200 and v['status'] == 'Approved', (st, v))

# ---------- Solo seller (Manager switched off) ----------
call('PUT', f"/staff/{mgr['id']}", coastal, dict(mgr_body, active=False, password=None))
# (a) Require a second person
call('PUT', '/admin/manual-payments/settings', admin, dict(newflow, solo='Require'))
bkD = book('Solo D', '9000000914'); cD = send(bkD, 'D')
st, a = call('POST', f"/payment-claims/{cD['id']}/approve", coastal, {'note': None, 'amount': bkD['totalAmount']})
check('solo (a): owner level 1 -> waits', st == 200 and a['status'] == 'PendingApproval', (st, a))
check('solo (a): the screen says why', 'Add a staff login' in (claim(cD['id']).get('myStepNote') or ''), claim(cD['id']).get('myStepNote'))
st, r = call('POST', f"/payment-claims/{cD['id']}/approve", coastal, {'note': None})
check('solo (a) require a second person: owner refused', st == 403 and 'Add a staff login (Manager)' in msg(r), (st, r))
# (b) Owner alone: the same claim can now be approved; a new one is approved at level 1 at once.
call('PUT', '/admin/manual-payments/settings', admin, dict(newflow, solo='Alone'))
st, v = call('POST', f"/payment-claims/{cD['id']}/approve", coastal, {'note': None})
check('solo (b) owner alone: approved with single approval', st == 200 and v['status'] == 'Approved' and v['singleApproval'] is True and 'single approval' in v['stage'], (st, v))
bkF = book('Solo F', '9000000916'); cF = send(bkF, 'F')
st, v = call('POST', f"/payment-claims/{cF['id']}/approve", coastal, {'note': None, 'amount': bkF['totalAmount']})
check("solo (b): the owner's level 1 counts as both -> paid at once", st == 200 and v['status'] == 'Approved' and v['singleApproval'] and booking(bkF['id'])['paymentStatus'] == 'Paid', (st, v and v.get('status')))
au = call('GET', '/admin/audit?entity=PaymentClaim&q=single&pageSize=50', admin)
if au[0] == 200:
    check('audit: "single approval" recorded', any('single approval' in json.dumps(x).lower() for x in au[1]['items']), str(au[1])[:200])
else: check('audit readable', False, au)
# Per-agency allow list overrides "Require"
if coastal_id:
    call('PUT', '/admin/manual-payments/settings', admin, dict(newflow, solo='Require', soloAllowed=[coastal_id]))
    bkG = book('Solo G', '9000000917'); cG = send(bkG, 'G')
    st, v = call('POST', f"/payment-claims/{cG['id']}/approve", coastal, {'note': None, 'amount': bkG['totalAmount']})
    check('agency on the single-approval list: owner alone even with "Require"', st == 200 and v['status'] == 'Approved' and v['singleApproval'], (st, v and v.get('status')))
# (c) Owner twice with a wait (1 minute here) + re-typed amount
call('PUT', '/admin/manual-payments/settings', admin, dict(newflow, solo='Wait', soloWaitMinutes=1))
bkE = book('Solo E', '9000000915'); cE = send(bkE, 'E')
call('POST', f"/payment-claims/{cE['id']}/approve", coastal, {'note': None, 'amount': bkE['totalAmount']})
st, r = call('POST', f"/payment-claims/{cE['id']}/approve", coastal, {'note': None, 'amount': bkE['totalAmount']})
check('solo (c): before the wait -> refused with the minutes left', st == 400 and 'minutes after level 1' in msg(r), (st, r))
check('solo (c): the screen shows the wait', 'minute' in (claim(cE['id']).get('myStepNote') or ''), claim(cE['id']).get('myStepNote'))
time.sleep(62)
check('solo (c): after the wait the step is "type the amount again"', claim(cE['id']).get('myStep') == 'level2-retype', claim(cE['id']).get('myStep'))
st, r = call('POST', f"/payment-claims/{cE['id']}/approve", coastal, {'note': None})
check('solo (c): without the re-typed amount -> refused', st == 400 and 'amount' in msg(r).lower(), (st, r))
st, r = call('POST', f"/payment-claims/{cE['id']}/approve", coastal, {'note': None, 'amount': bkE['totalAmount'] - 1})
check('solo (c): a different amount -> refused', st == 400, (st, r))
st, v = call('POST', f"/payment-claims/{cE['id']}/approve", coastal, {'note': None, 'amount': bkE['totalAmount']})
check('solo (c): right amount after the wait -> approved (single approval)', st == 200 and v['status'] == 'Approved' and v['singleApproval'], (st, v))
call('PUT', f"/staff/{mgr['id']}", coastal, dict(mgr_body, active=True, password=None))
mgr_t = login(mgr_body['email'])

# ---------- Old flow still selectable; claims keep the flow they started with ----------
call('PUT', '/admin/manual-payments/settings', admin, dict(newflow, flow='Old'))
bkO = book('Old Flow O', '9000000918'); cO = send(bkO, 'O')
check('old flow chosen: claim starts in the old flow', cO['flow'] == 'Old' and 'supplier' in cO['stage'].lower(), cO)
call('PUT', '/admin/manual-payments/settings', admin, newflow)
st, a = call('POST', f"/payment-claims/{cO['id']}/approve", coastal, {'note': None})
check('started in the old flow, finishes in it: supplier -> buyer (level 2)', st == 200 and a['status'] == 'PendingBuyer', (st, a))
st, v = call('POST', f"/manual-payments/{cO['id']}/confirm", globe)
check('old flow: buyer confirms -> paid', st == 200 and v['status'] == 'Approved' and booking(bkO['id'])['paymentStatus'] == 'Paid', (st, v and v.get('status')))
bkN = book('New Flow N', '9000000919'); cN = send(bkN, 'N')
call('PUT', '/admin/manual-payments/settings', admin, dict(newflow, flow='Old'))
st, a = call('POST', f"/payment-claims/{cN['id']}/approve", stf_t, {'note': None, 'amount': bkN['totalAmount']})
check('started in the new flow, finishes in it after the switch', st == 200 and a['status'] == 'PendingApproval', (st, a))
st, v = call('POST', f"/payment-claims/{cN['id']}/approve", mgr_t, {'note': None})
check('... approved by the Manager', st == 200 and v['status'] == 'Approved', (st, v))
call('PUT', '/admin/manual-payments/settings', admin, newflow)

# ---------- Rejection at level 2 with a reason the buyer sees ----------
bkR = book('Reject R', '9000000920'); cR = send(bkR, 'R')
call('POST', f"/payment-claims/{cR['id']}/approve", stf_t, {'note': None, 'amount': bkR['totalAmount']})
check('Staff cannot reject at level 2', call('POST', f"/payment-claims/{cR['id']}/reject", stf_t, {'note': 'no'})[0] == 403)
st, rj = call('POST', f"/payment-claims/{cR['id']}/reject", mgr_t, {'note': 'Not in the bank statement'})
check('Manager rejects at level 2 with a reason the buyer sees', st == 200 and claim(cR['id'], globe)['status'] == 'Rejected' and claim(cR['id'], globe)['reviewNote'] == 'Not in the bank statement', (st, rj))

# ---------- Time limits ----------
bkT = book('Late T', '9000000921'); cT = send(bkT, 'T')
bkP = book('Late P', '9000000922'); cP = send(bkP, 'P')
call('POST', f"/payment-claims/{cT['id']}/approve", stf_t, {'note': None, 'amount': bkT['totalAmount']})
at = (datetime.datetime.now(datetime.UTC) + datetime.timedelta(hours=49)).strftime('%Y-%m-%dT%H:%M:%S')
st, run = call('POST', f'/admin/manual-payments/run?at={at}', admin)
check('time limits: level 1 late + level 2 late -> escalated (auto-confirm off)', st == 200 and run['escalated'] >= 2 and run['autoConfirmed'] == 0, run)
check('level 2 late: still waiting, marked late', claim(cT['id'])['status'] == 'PendingApproval' and claim(cT['id'])['escalatedAt'], claim(cT['id']))
gl = call('GET', '/notifications?take=30', globe)[1]['items']
check('buyer told the seller has not approved yet', any(n['type'] == 'payment.overdue' and 'approved' in n['message'] for n in gl), [n['title'] for n in gl][:8])
call('PUT', '/admin/manual-payments/settings', admin, dict(newflow, autoConfirmSilentBuyer=True, autoApproveNewFlow=True))
st, run = call('POST', f'/admin/manual-payments/run?at={at}', admin)
cT2 = claim(cT['id'])
check('auto-confirm switch on: level 2 approved automatically', st == 200 and run['autoConfirmed'] >= 1 and cT2['status'] == 'Approved' and cT2['autoConfirmed'], (run, cT2['status']))
call('POST', f"/payment-claims/{cP['id']}/reject", coastal, {'note': 'test clean-up'})
call('PUT', '/admin/manual-payments/settings', admin, newflow)

# ---------- Admin list + assistant ----------
st, allr = call('GET', '/admin/manual-payments?status=all', admin)
rA = next((x for x in allr if x['id'] == cA['id']), {}) if st == 200 else {}
check('admin list shows the flow and both levels', rA.get('flow') == 'New' and 'Sam' in (rA.get('level1By') or '') and 'Mona' in (rA.get('level2By') or ''), rA)
st, a7 = call('POST', '/payassist', coastal, {'message': 'manual payment rules'})
check('assistant explains the new flow (two people at the seller)', st == 200 and 'different person' in a7['text'], a7)
bkQ = book('Assist Q', '9000000923'); cQ = send(bkQ, 'Q')
call('POST', f"/payment-claims/{cQ['id']}/approve", stf_t, {'note': None, 'amount': bkQ['totalAmount']})
st, a8 = call('POST', '/payassist', coastal, {'message': 'What do I need to confirm?'})
check('assistant lists payments to approve (level 2)', st == 200 and 'Approve' in a8['text'] and 'level 2' in a8['text'], a8)
call('POST', f"/payment-claims/{cQ['id']}/reject", coastal, {'note': 'test clean-up'})
for x, body in ((mgr, mgr_body), (stf, stf_body), (ro, ro_body)): call('PUT', f"/staff/{x['id']}", coastal, dict(body, active=False, password=None))
call('PUT', '/admin/manual-payments/settings', admin, s0)

print('\nFAILURES:', ', '.join(fails) if fails else 'none')
