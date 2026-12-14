"""Movie/event ticket resale. Run on fresh demo data."""
import json, uuid, urllib.request as u, urllib.error
from datetime import datetime, timedelta, timezone
B = 'http://localhost:5082/api'
fails = []
def call(m, p, t=None, b=None, raw=False):
    h = {'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + t} if t else {})}
    r = u.Request(B + p, method=m, data=json.dumps(b).encode() if b is not None else None, headers=h)
    try:
        with u.urlopen(r, timeout=20) as res:
            body = res.read()
            if raw: return res.status, body, res.headers.get('Content-Type')
            return res.status, (json.loads(body) if body else None)
    except urllib.error.HTTPError as e:
        body = e.read()
        if raw: return e.code, body, e.headers.get('Content-Type')
        try: return e.code, json.loads(body) if body else None
        except Exception: return e.code, body.decode()[:300]
def upload(t, content, name='ticket.pdf', ctype='application/pdf'):
    bnd = uuid.uuid4().hex
    body = (f'--{bnd}\r\nContent-Disposition: form-data; name="file"; filename="{name}"\r\nContent-Type: {ctype}\r\n\r\n').encode() + content + f'\r\n--{bnd}--\r\n'.encode()
    r = u.Request(B + '/tickets/upload', method='POST', data=body, headers={'Content-Type': f'multipart/form-data; boundary={bnd}', 'Authorization': 'Bearer ' + t})
    try:
        with u.urlopen(r, timeout=20) as res: return res.status, json.loads(res.read())
    except urllib.error.HTTPError as e: return e.code, json.loads(e.read() or b'{}')
def check(name, ok, info=None):
    print(('OK   ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {info}'))
    if not ok: fails.append(name)
def login(i, pw='Demo@1234'):
    return call('POST', '/auth/login', b={'identifier': i, 'password': pw})[1]['token']
def pdf(tag): return b'%PDF-1.4\n% test ticket ' + tag.encode() + b'\n%%EOF'

sky = login('skyline@eventgaruda.com'); globe = login('globe@eventgaruda.com'); coastal = login('coastal@eventgaruda.com'); admin = login('admin@eventgaruda.com', 'Admin@1234')
show = (datetime.now(timezone.utc) + timedelta(days=4)).replace(microsecond=0).isoformat()

st, br = call('GET', '/tickets', globe)
check('demo tickets listed for agents', st == 200 and len(br) >= 3, br)

st, up = upload(sky, b'not a pdf at all', ctype='application/pdf')
check('fake PDF rejected', st == 400, up)
st, up = upload(sky, pdf('A1'))
check('ticket file uploaded (private)', st == 200 and up['fileId'].endswith('.pdf'), up)
base = {'kind': 'Movie', 'title': 'Test Movie (2D)', 'venue': 'PVR Select Citywalk', 'city': 'New Delhi', 'showAt': show, 'seatInfo': 'J 5-6', 'quantity': 2,
        'currency': 'INR', 'facePrice': 1000, 'bookingRef': 'BMS-TEST-0001', 'fileId': up['fileId'], 'notes': None,
        'declaredTransferable': True, 'sellerIdNumber': 'ABCDE1234F'}  # seller declaration + PAN (24 Nov 2026)
st, r = call('POST', '/tickets', sky, {**base, 'price': 1100})
check('price above printed price blocked', st == 400 and 'more than' in r['message'], r)
st, r = call('POST', '/tickets', sky, {**base, 'price': 1000, 'fileId': ''})
check('ticket file required', st == 400, r)
st, l1 = call('POST', '/tickets', sky, {**base, 'price': 950})
check('listing created at/below printed price (auto-publish)', st == 200 and l1['status'] == 'Live', l1)

st, up2 = upload(sky, pdf('A2'))
st, r = call('POST', '/tickets', sky, {**base, 'price': 900, 'bookingRef': 'bms test 0001', 'fileId': up2['fileId']})
check('same booking ID cannot be listed twice', st == 400 and 'already been listed' in r['message'], r)
st, up3 = upload(coastal, pdf('A1'))
st, r = call('POST', '/tickets', coastal, {**base, 'price': 900, 'bookingRef': 'OTHER-REF-77', 'fileId': up3['fileId']})
check('same ticket file (by another agent) cannot be listed', st == 400 and 'already been listed' in r['message'], r)
st, up4 = upload(sky, pdf('A4'))
st, r = call('POST', '/tickets', sky, {**base, 'price': 900, 'bookingRef': 'BMS-TEST-0002', 'fileId': up4['fileId'], 'quantity': 3})
check('max tickets per show enforced', st == 400 and 'at most' in r['message'], r)

# ---- agent buys ----
st, r = call('POST', f"/tickets/{l1['id']}/buy", sky)
check('seller cannot buy own ticket', st == 400, r)
st, c = call('POST', f"/tickets/{l1['id']}/buy", globe)
check('buyer checkout started (ticket reserved)', st == 200 and c['amountMinor'] == 95000, c)
st, r = call('POST', f"/tickets/{l1['id']}/buy", coastal)
check('reserved ticket cannot be bought by someone else meanwhile', st == 404, r)
st, p = call('POST', '/payments/verify', globe, {'paymentId': c['paymentId'], 'orderId': c['orderId'], 'gatewayPaymentId': 'pay_sim_t1', 'signature': 'simulated-success'})
st, pur = call('GET', '/tickets/purchases', globe)
sale = next(x for x in pur if x['listingId'] == l1['id'])
check('paid -> money held, buyer can download', sale['status'] == 'Paid' and sale['canDownload'], sale)
st, body, ctype = call('GET', f"/tickets/sales/{sale['reference']}/file", globe, raw=True)
check('buyer downloads the original ticket file', st == 200 and body.startswith(b'%PDF') and b'A1' in body, (st, ctype))
st, body, _ = call('GET', f"/tickets/sales/{sale['reference']}/file", coastal, raw=True)
check('other agents cannot download it', st == 404)
st, body, ctype = call('GET', '/../private-files/tickets/' + up['fileId'], raw=True)
check('private files are not publicly served', not (body or b'').startswith(b'%PDF'), (st, ctype))
check('fee: seller pays 5% -> payout 902.50', abs(sale['sellerPayout'] - 902.5) < 0.01 and sale['total'] == 950, sale)
st, r = call('POST', f"/tickets/sales/{sale['reference']}/confirm", globe)
st, ms = call('GET', '/tickets/mine', sky)
mine = next(x for x in ms if x['id'] == l1['id'])
check('buyer confirms -> completed, payout due to seller', mine['status'] == 'Sold' and mine['sale']['status'] == 'Completed' and mine['sale']['payoutStatus'] == 'Pending', mine)
st, sales = call('GET', '/admin/tickets/sales', admin)
asale = next(x for x in sales if x['reference'] == sale['reference'])
st, r = call('POST', f"/admin/tickets/sales/{asale['id']}/payout", admin, {'reference': 'UTR123'})
st, ms = call('GET', '/tickets/mine', sky)
check('admin records payout', next(x for x in ms if x['id'] == l1['id'])['sale']['payoutStatus'] == 'Settled')

# ---- fee paid by buyer: cap includes the fee ----
st, s = call('GET', '/admin/tickets/settings', admin)
call('PUT', '/admin/tickets/settings', admin, {**s, 'feePayer': 'Buyer', 'autoPublish': False})
st, up5 = upload(sky, pdf('B1'))
b2 = {**base, 'title': 'Concert X', 'kind': 'Event', 'bookingRef': 'INS-B1-555', 'fileId': up5['fileId'], 'quantity': 1, 'facePrice': 2100}
st, r = call('POST', '/tickets', sky, {**b2, 'price': 2100})
check('buyer-paid fee: asking the full printed price is blocked', st == 400 and 'most you can ask' in r['message'], r)
st, l2 = call('POST', '/tickets', sky, {**b2, 'price': 2000})
check('review mode: listing waits for admin', st == 200 and l2['status'] == 'PendingReview' and l2['buyerTotal'] <= 2100, l2)
st, br = call('GET', '/tickets', globe)
check('pending listing not visible to buyers', not any(x['id'] == l2['id'] for x in br))
st, r = call('POST', f"/admin/tickets/listings/{l2['id']}/review", admin, {'approve': True, 'note': None})
st, br = call('GET', '/tickets', globe)
check('admin approves -> visible', any(x['id'] == l2['id'] for x in br))

# ---- traveller on a portal ----
st, tl = call('GET', '/sites/wanderlust/tickets')
check('portal shows resale tickets to travellers', st == 200 and any(x['id'] == l2['id'] for x in tl), tl)
st, r = call('POST', f"/sites/wanderlust/tickets/{l2['id']}/buy", None, {'name': 'Asha', 'email': 'asha@example.com', 'phone': '9000011111'})
check('traveller checkout', st == 200 and r['reference'].startswith('TKT'), r)
ref = r['reference']; c = r['checkout']
st, v = call('POST', f"/sites/wanderlust/tickets/sales/{ref}/verify?email=asha@example.com", None, {'paymentId': c['paymentId'], 'orderId': c['orderId'], 'gatewayPaymentId': 'pay_sim_t2', 'signature': 'simulated-success'})
check('traveller paid, total within printed price', st == 200 and v['status'] == 'Paid' and v['total'] <= 2100 and v['buyerFee'] > 0, v)
st, body, _ = call('GET', f"/sites/wanderlust/tickets/sales/{ref}/file?email=asha@example.com", raw=True)
check('traveller downloads ticket with email', st == 200 and body.startswith(b'%PDF'))
st, _ = call('GET', f"/sites/wanderlust/tickets/sales/{ref}?email=x@y.com")
check('wrong email cannot see the purchase', st == 404)
st, r = call('POST', f"/sites/wanderlust/tickets/sales/{ref}/dispute", None, {'email': 'asha@example.com', 'reason': 'QR already used'})
check('traveller reports a problem -> disputed', st == 200)
st, sales = call('GET', '/admin/tickets/sales?status=Disputed', admin)
d = next(x for x in sales if x['reference'] == ref)
st, r = call('POST', f"/admin/tickets/sales/{d['id']}/resolve", admin, {'refund': True, 'note': 'Seller sold a used ticket'})
st, v = call('GET', f"/sites/wanderlust/tickets/sales/{ref}?email=asha@example.com")
st, ms = call('GET', '/tickets/mine', sky)
check('admin refunds -> buyer refunded, listing removed', v['status'] == 'Refunded' and next(x for x in ms if x['id'] == l2['id'])['status'] == 'Removed', (v['status'],))

call('PUT', '/admin/tickets/settings', admin, s)
st, up6 = upload(coastal, pdf('W1'))
st, l3 = call('POST', '/tickets', coastal, {**base, 'bookingRef': 'W-REF-1', 'fileId': up6['fileId'], 'price': 500, 'quantity': 1})
st, r = call('POST', f"/tickets/{l3['id']}/withdraw", coastal)
st, br = call('GET', '/tickets', globe)
check('seller withdraws -> gone', st == 200 and not any(x['id'] == l3['id'] for x in br))
print('\nFAILURES:', ', '.join(fails) if fails else 'none')
