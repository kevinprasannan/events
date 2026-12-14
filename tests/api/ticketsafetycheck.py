"""Ticket resale safety (24 Nov 2026: "ticket resale any legal issue", chose all six): blocked events (cricket / IPL by default), the seller's
declaration, seller check (PAN / ID, or verified agencies only), monthly value cap, markets, reports from organisers (remove / block / dismiss)
and the admin to-do. Run on fresh demo data: python tests/api/ticketsafetycheck.py
"""
import json, sys, uuid, urllib.request as u, urllib.error
from datetime import datetime, timedelta, timezone
sys.stdout.reconfigure(encoding='utf-8')
B = 'http://127.0.0.1:5082/api'
fails = []
def call(m, p, t=None, b=None):
    r = u.Request(B + p, method=m, data=json.dumps(b).encode() if b is not None else None, headers={'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + t} if t else {})})
    try:
        with u.urlopen(r, timeout=60) as res:
            body = res.read(); return res.status, json.loads(body) if body else None
    except urllib.error.HTTPError as e:
        body = e.read()
        try: return e.code, json.loads(body) if body else None
        except Exception: return e.code, body.decode()[:300]
def check(name, ok, info=None):
    print(('OK   ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {info}'))
    if not ok: fails.append(name)
def login(i, pw='Demo@1234'): return call('POST', '/auth/login', b={'identifier': i, 'password': pw})[1]['token']
def upload(t, tag):
    bnd = uuid.uuid4().hex; content = b'%PDF-1.4\n% safety ' + tag.encode() + b'\n%%EOF'
    body = (f'--{bnd}\r\nContent-Disposition: form-data; name="file"; filename="t.pdf"\r\nContent-Type: application/pdf\r\n\r\n').encode() + content + f'\r\n--{bnd}--\r\n'.encode()
    r = u.Request(B + '/tickets/upload', method='POST', data=body, headers={'Content-Type': f'multipart/form-data; boundary={bnd}', 'Authorization': 'Bearer ' + t})
    with u.urlopen(r, timeout=20) as res: return json.loads(res.read())['fileId']

sky, coastal, globe, desert = login('skyline@eventgaruda.com'), login('coastal@eventgaruda.com'), login('globe@eventgaruda.com'), login('desert@eventgaruda.com')
admin = login('admin@eventgaruda.com', 'Admin@1234')
show = (datetime.now(timezone.utc) + timedelta(days=6)).replace(microsecond=0).isoformat()
n = [0]
def ticket(t, title, **kw):
    n[0] += 1
    b = {'kind': 'Event', 'title': title, 'venue': 'Phoenix Arena', 'city': 'Chennai', 'showAt': show, 'seatInfo': 'Block C', 'quantity': 1, 'currency': 'INR',
         'facePrice': 1000, 'price': 900, 'bookingRef': f'SAFE-{uuid.uuid4().hex[:8]}', 'fileId': upload(t, f'{title}{n[0]}'), 'notes': None,
         'declaredTransferable': True, 'sellerIdNumber': 'ABCDE1234F'}
    b.update(kw); return call('POST', '/tickets', t, b)

st, s0 = call('GET', '/admin/tickets/settings', admin)
check('defaults: cricket / IPL blocked, declaration on, PAN check, India only, files deleted after 30 days',
      st == 200 and 'IPL' in s0['blockedEvents'] and 'cricket' in s0['blockedEvents'] and s0['requireDeclaration'] and s0['sellerCheck'] == 'IdNumber' and s0['markets'] == 'IN' and s0['deleteFilesAfterDays'] == 30, s0)
st, ps = call('GET', '/tickets/settings', sky)
check('agents see the rules (blocked events, ID label PAN, market open)', 'IPL' in ps['blockedEvents'] and ps['idLabel'] == 'PAN' and ps['marketOpen'] is True, ps)

# Blocked events
st, r = ticket(sky, 'IPL 2027: CSK vs MI')
check('an IPL ticket is refused', st == 400 and 'IPL' in r['message'], (st, r))
st, r = ticket(sky, 'Big Match Day', venue='MA Chidambaram Stadium', notes='India vs Australia cricket, ODI')
check('cricket in the note / venue is refused too', st == 400 and 'organiser' in r['message'], (st, r))
st, r = ticket(sky, 'Tipple Night Live')
check('whole words only: "Tipple" is not "IPL"', st == 200, (st, r))

# Declaration and seller ID
st, r = ticket(sky, 'Jazz Evening', declaredTransferable=False)
check('the declaration is required', st == 400 and 'transferred' in r['message'], (st, r))
st, r = ticket(sky, 'Jazz Evening', sellerIdNumber='12345')
check('a PAN in the wrong format is refused', st == 400 and 'PAN' in r['message'], (st, r))
st, jazz = ticket(sky, 'Jazz Evening', sellerIdNumber='abcde 1234 f')
check('a valid PAN (any spacing) lists the ticket', st == 200 and jazz['status'] == 'Live' and jazz['declaredTransferable'], (st, jazz))
st, lst = call('GET', '/admin/tickets/listings', admin)
check('admin sees the seller PAN on the listing', any(x['id'] == jazz['id'] and x['sellerId'] == 'PAN: ABCDE1234F' for x in lst), [x.get('sellerId') for x in lst][:5])
st, br = call('GET', '/tickets', globe)
check('buyers never see the PAN', all(x.get('sellerId') is None for x in br) and any(x['id'] == jazz['id'] for x in br))
check('the last PAN is offered again on the next listing', call('GET', '/tickets/settings', sky)[1]['lastIdNumber'] == 'ABCDE1234F')

# Markets
st, r = ticket(desert, 'Dubai Comedy Night', sellerIdNumber='784199012345678')
check('UAE seller: resale not open in the UAE market', st == 403 and 'market' in r['message'], (st, r))
call('PUT', '/admin/tickets/settings', admin, {**s0, 'markets': 'IN,AE'})
st, r = ticket(desert, 'Dubai Comedy Night', sellerIdNumber='784199012345678')
check('admin opens the UAE: the UAE seller can list (ID number)', st == 200, (st, r))

# Monthly value cap
call('PUT', '/admin/tickets/settings', admin, {**s0, 'maxValuePerMonth': 2500})
st, r = ticket(sky, 'Sufi Night', facePrice=1000, price=900)
check('monthly value cap: over the printed-value limit is refused', st == 400 and 'worth up to' in r['message'], (st, r))

# Verified agencies only
call('PUT', '/admin/tickets/settings', admin, {**s0, 'sellerCheck': 'Verified'})
gv = call('GET', '/tickets/settings', globe)[1]['sellerVerified']
st, r = ticket(globe, 'Rock Show')
check('verified-only: an unverified agency is refused', gv or (st == 403 and 'verified' in r['message']), (gv, st, r))

# Blocking an event takes down live listings
call('PUT', '/admin/tickets/settings', admin, {**s0, 'blockedEvents': s0['blockedEvents'] + '\nJazz Evening'})
st, mine = call('GET', '/tickets/mine', sky)
j = next(x for x in mine if x['id'] == jazz['id'])
check('saving a new blocked event takes the live listing down (seller told)', j['status'] == 'Removed' and 'not allowed' in (j['reviewNote'] or ''), j)
call('PUT', '/admin/tickets/settings', admin, s0)

# Reports from organisers
st, folk = ticket(coastal, 'Folk Fest Chennai')
check('another listing', st == 200, (st, folk))
st, r = call('POST', '/ticket-reports', None, {'listingId': folk['id'], 'eventName': None, 'reason': 'Other', 'details': '', 'reporterName': 'Ops', 'reporterEmail': 'not-an-email', 'organisation': None})
check('report: a valid email is required', st == 400, (st, r))
st, rep = call('POST', '/ticket-reports', None, {'listingId': folk['id'], 'eventName': None, 'reason': "The organiser doesn't allow resale", 'details': 'Tickets are named and ID-checked',
                                                 'reporterName': 'Priya (Folk Fest)', 'reporterEmail': 'ops@folkfest.example', 'organisation': 'Folk Fest Pvt Ltd'})
check('anyone (no login) can report a listing', st == 200 and rep['reference'].startswith('TRP'), (st, rep))
st, reps = call('GET', '/admin/tickets/reports?status=Open', admin)
rp = next((x for x in reps if x['reference'] == rep['reference']), None)
check('admin sees the open report with the listing and seller', rp and rp['listingId'] == folk['id'] and rp['sellerName'] == 'Coastal Beach Festivals', rp)
check('admin to-do lists it', any(i['key'] == f"a-ticketreport:{rp['id']}" for i in call('GET', '/todo', admin)[1]['items']))
check('dismiss needs a reason', call('POST', f"/admin/tickets/reports/{rp['id']}/decide", admin, {'action': 'dismiss', 'note': '', 'blockWord': None})[0] == 400)
check('agents cannot decide reports', call('POST', f"/admin/tickets/reports/{rp['id']}/decide", globe, {'action': 'remove', 'note': 'x', 'blockWord': None})[0] == 403)
st, d = call('POST', f"/admin/tickets/reports/{rp['id']}/decide", admin, {'action': 'block', 'note': 'Organiser confirmed', 'blockWord': 'Folk Fest'})
check('remove + block: report closed', st == 200 and d['status'] == 'Removed' and d['decidedBy'], (st, d))
st, mine = call('GET', '/tickets/mine', coastal)
check('the listing is removed (seller told why)', next(x for x in mine if x['id'] == folk['id'])['status'] == 'Removed')
st, r = ticket(sky, 'Folk Fest Chennai - Day 2')
check('the event is now blocked for everyone', st == 400 and 'Folk Fest' in r['message'], (st, r))
check('decided twice is refused', call('POST', f"/admin/tickets/reports/{rp['id']}/decide", admin, {'action': 'remove', 'note': None, 'blockWord': None})[0] == 400)

# A report on a sold ticket whose money is held refunds the buyer
st, gig = ticket(coastal, 'Indie Night Encore', price=800)
st, c = call('POST', f"/tickets/{gig['id']}/buy", globe)
call('POST', '/payments/verify', globe, {'paymentId': c['paymentId'], 'orderId': c['orderId'], 'gatewayPaymentId': 'pay_sim_safe1', 'signature': 'simulated-success'})
st, rep2 = call('POST', '/ticket-reports', None, {'listingId': gig['id'], 'eventName': None, 'reason': 'Fake or already used ticket', 'details': 'Booking ID cancelled by us',
                                                  'reporterName': 'Box office', 'reporterEmail': 'box@venue.example', 'organisation': 'Venue'})
rid = next(x['id'] for x in call('GET', '/admin/tickets/reports?status=Open', admin)[1] if x['reference'] == rep2['reference'])
call('POST', f"/admin/tickets/reports/{rid}/decide", admin, {'action': 'remove', 'note': 'Cancelled by the venue', 'blockWord': None})
pur = next(x for x in call('GET', '/tickets/purchases', globe)[1] if x['listingId'] == gig['id'])
check('report on a sold ticket with held money: the buyer is refunded', pur['status'] == 'Refunded', pur['status'])
st, reasons = call('GET', '/ticket-reports/reasons')
check('report reasons are public', st == 200 and len(reasons) == 5)

call('PUT', '/admin/tickets/settings', admin, s0)
print('\n' + ('ALL OK' if not fails else f'{len(fails)} FAILED: {fails}'))
sys.exit(1 if fails else 0)
