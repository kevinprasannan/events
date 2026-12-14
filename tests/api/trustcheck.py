"""Supplier trust gate: verification (KYC), content completeness, agility (requests expire), SLA, refunds, ratings, badges, holds.
Run on fresh demo data with simulated payments: python tests/api/trustcheck.py
"""
import evkit as ev
import json, sys, time, datetime as dt, urllib.request as u, urllib.error, uuid
sys.stdout.reconfigure(encoding='utf-8')
B = 'http://127.0.0.1:5082/api'
fails = []


def call(m, p, t=None, b=None, raw=None, ctype='application/json'):
    hd = {'Content-Type': ctype, **({'Authorization': 'Bearer ' + t} if t else {})}
    data = raw if raw is not None else (json.dumps(b).encode() if b is not None else None)
    r = u.Request(B + p, method=m, data=data, headers=hd)
    try:
        with u.urlopen(r, timeout=40) as res:
            body = res.read(); ct = res.headers.get('Content-Type', '')
            return res.status, (json.loads(body) if body and 'json' in ct else body)
    except urllib.error.HTTPError as e:
        body = e.read()
        try: return e.code, json.loads(body) if body else None
        except Exception: return e.code, body.decode()[:300]


def check(name, ok, info=None):
    print(('OK   ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {info}'))
    if not ok: fails.append(name)


def login(i, pw='Demo@1234'): return call('POST', '/auth/login', b={'identifier': i, 'password': pw})[1]['token']


def upload(t, doc_type):
    bnd = uuid.uuid4().hex
    pdf = b'%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF'
    body = (f'--{bnd}\r\nContent-Disposition: form-data; name="docType"\r\n\r\n{doc_type}\r\n'
            f'--{bnd}\r\nContent-Disposition: form-data; name="file"; filename="doc.pdf"\r\nContent-Type: application/pdf\r\n\r\n').encode() + pdf + f'\r\n--{bnd}--\r\n'.encode()
    return call('POST', '/trust/documents', t, raw=body, ctype=f'multipart/form-data; boundary={bnd}')


admin = login('admin@eventgaruda.com', 'Admin@1234')
buyer = login('buyer@eventgaruda.com'); coastal = login('coastal@eventgaruda.com'); city = login('cityshows@eventgaruda.com')
tp = login('network@eventgaruda.com')   # live-like test agency: not verified
FULL = dict(description='An evening of live music with three bands, food stalls and a late-night DJ set.', cancellationPolicy='Full refund up to 7 days before the show.',
            inclusions='Entry, one drink', images=['https://example.com/concert.jpg'])
tpl = ev.create(tp, 'TEST - Trust check concert night', event=ev.event_info(city='Chennai'), **FULL)

# ---------- Settings ----------
st, s = call('GET', '/admin/trust/settings', admin)
check('trust gate off by default', st == 200 and not s['enabled'], s)
st, r = call('PUT', '/admin/trust/settings', admin, {**s, 'contentMin': 120})
check('bad level refused', st == 400, r)

# ---------- Scorecard & badges (gate off) ----------
st, card = call('GET', '/trust', coastal)
check('seller scorecard with five checks', st == 200 and {c['key'] for c in card['checks']} >= {'background', 'agility', 'content', 'sla', 'refunds'}, card.get('checks') if st == 200 else card)
check('demo seller verified, Verified badge', card['status'] == 'Verified' and 'Verified' in card['badges']['badges'], card['badges'])
st, page = call('GET', '/marketplace?pageSize=60', buyer)
item = next(i for i in page['items'] if i['seller']['agencyName'] == 'Coastal Beach Festivals')
check('marketplace items carry seller trust badges', item.get('trust') and item['trust']['verified'], item.get('trust'))
st, page2 = call('GET', '/marketplace?pageSize=60&verifiedOnly=true', buyer)
check('verified-only filter hides the unverified test agency', not any(i['seller']['agencyName'].startswith('Test Agency') for i in page2['items']) and any(i['seller']['agencyName'].startswith('Test Agency') for i in page['items']),
      [i['seller']['agencyName'] for i in page2['items']][:5])

# ---------- Switch the gate on ----------
st, s2 = call('PUT', '/admin/trust/settings', admin, {**s, 'enabled': True})
check('admin switches the gate on', st == 200 and s2['enabled'], s2)
st, page = call('GET', '/marketplace?pageSize=60', buyer)
check('unverified supplier\'s listings leave the open Marketplace', not any(i['seller']['agencyName'] == 'Test Agency - Network' for i in page['items']), [i['seller']['agencyName'] for i in page['items']])
st, tcard = call('GET', '/trust', tp)
bg = next(c for c in tcard['checks'] if c['key'] == 'background')
check('test agency sees why: background check blocking', bg['blocking'] and tcard['holdReason'] and 'not verified' in tcard['holdReason'], (bg, tcard['holdReason']))
st, pub = call('POST', '/public/search/events', None, {})
check('held listings left out of public search too', st == 200 and not any(e['inventoryId'] == tpl['id'] for e in pub['events']), pub)

# ---------- Verification flow ----------
st, r = call('POST', '/trust/submit', tp)
check('submit without details refused', st == 400, r)
call('PUT', '/trust/profile', tp, {'legalName': 'Test Agency Pvt Ltd', 'registrationType': 'GST', 'registrationNumber': '33ABCDE1234F1Z5', 'memberships': 'IATA', 'turnaroundHours': 2, 'ticketHours': 12, 'refundDays': 5})
st, r = call('POST', '/trust/submit', tp)
check('submit without the required documents refused', st == 400 and 'GST certificate' in r['message'], r)
st, d1 = upload(tp, 'GST certificate'); st2, d2 = upload(tp, 'PAN card')
check('documents uploaded (private)', st == 200 and st2 == 200 and d1['docType'] == 'GST certificate', (st, d1))
st, r = call('GET', f"/trust/documents/{d1['id']}/file", buyer)
check('another agent cannot open the document', st == 404, st)
st, r = call('GET', f"/trust/documents/{d1['id']}/file", admin)
check('admin can open the document', st == 200 and isinstance(r, bytes) and r.startswith(b'%PDF'), st)
st, r = call('POST', '/trust/submit', tp)
check('sent for verification', st == 200 and r['status'] == 'Pending', r.get('status') if st == 200 else r)
st, q = call('GET', '/admin/trust/sellers?filter=pending', admin)
row = next((x for x in q if x['agency'] == 'Test Agency - Network'), None)
check('admin queue lists it', row is not None, q)
st, r = call('POST', f"/admin/trust/sellers/{row['userId']}/decide", admin, {'approve': False, 'note': None})
check('reject needs a reason', st == 400, r)
st, r = call('POST', f"/admin/trust/sellers/{row['userId']}/decide", admin, {'approve': True, 'note': 'Documents match'})
check('admin approves: verified', st == 200 and r['status'] == 'Verified' and not r['holdReason'], (r.get('status'), r.get('holdReason')))
st, page = call('GET', '/marketplace?pageSize=60', buyer)
check('verified supplier\'s listings back on the Marketplace', any(i['seller']['agencyName'] == 'Test Agency - Network' for i in page['items']), None)

# ---------- Content gate ----------
st, full = call('GET', f"/inventory/{tpl['id']}", tp)
check('listing shows completeness and what is missing', isinstance(full['contentScore'], int) and isinstance(full.get('contentMissing'), list), (full.get('contentScore'), full.get('contentMissing')))
hotel = tpl
base = ev.listing_body(tpl['title'], event=full['event'], **FULL)
st, r = call('PUT', f"/inventory/{hotel['id']}", tp, {**base, 'description': 'Short', 'cancellationPolicy': None, 'inclusions': None, 'images': []})
check('stripped-down listing saves but is held (content below level)', st == 200 and r['trustHold'] and 'complete' in (r['trustHoldReason'] or ''), (st, r.get('contentScore') if st == 200 else r, r.get('trustHoldReason') if st == 200 else None))
st, page = call('GET', '/marketplace?pageSize=60', buyer)
check('incomplete listing not on the Marketplace', not any(i['id'] == hotel['id'] for i in page['items']), None)
st, r = call('PUT', f"/inventory/{hotel['id']}", tp, base)
check('completed again: back on the Marketplace', st == 200 and not r['trustHold'], (r.get('contentScore'), r.get('trustHoldReason')))

# ---------- Agility: unanswered requests expire ----------
ek = ev.find(buyer, ev.FEST)
def floor_left():
    show = ev.event_of(coastal, ek['id'])['shows'][0]['id']
    return call('GET', f"/marketplace/{ek['id']}/event-seats?show={show}", coastal)[1]['standingLeft']['GA']
st, bk = call('POST', '/bookings', buyer, ev.booking(buyer, ek['id'], 1, names=['Ravi'], customer='Ravi', phone='9000000001'))
check('request created (pending)', st == 200 and bk['status'] == 'Pending', (st, bk))
avail_before = floor_left()
call('PUT', '/trust/profile', coastal, {'legalName': 'Demo company', 'registrationType': 'GST', 'registrationNumber': card['registrationNumber'], 'memberships': None, 'turnaroundHours': 1, 'ticketHours': 24, 'refundDays': 7})
st, card2 = call('GET', '/trust', coastal)
check('promised turnaround saved (1 h)', card2['turnaroundHours'] == 1, card2['turnaroundHours'])
st, r = call('PUT', '/trust/profile', coastal, {'legalName': 'Demo company', 'registrationType': 'GST', 'registrationNumber': card['registrationNumber'], 'memberships': None, 'turnaroundHours': 500, 'ticketHours': 24, 'refundDays': 7})
check('turnaround above the admin maximum refused', st == 400, r)
# Age the request by 3 hours in the local test database, then run the trust job.
import sqlite3, os
dbp = os.path.join(os.path.dirname(__file__), '..', '..', 'server', 'Marketplace4Travel.Api', 'marketplace4travel.dev.db')
con = sqlite3.connect(dbp); con.execute("UPDATE Bookings SET CreatedAt = datetime('now', '-3 hours') WHERE Id = ?", (bk['id'],)); con.commit(); con.close()
st, run = call('POST', '/admin/trust/recompute', admin)
check('trust job expires the unanswered request', st == 200 and run['expired'] >= 1, run)
st, bx = call('GET', f"/bookings/{bk['id']}", buyer)
check('buyer sees it expired (rejected, reason, time)', bx['status'] == 'Rejected' and bx['autoExpiredAt'] and 'expired' in (bx['cancelReason'] or ''), (bx['status'], bx.get('autoExpiredAt'), bx.get('cancelReason')))
check('tickets released', floor_left() == avail_before + 1, (floor_left(), avail_before))
st, card2 = call('GET', '/trust', coastal)
ag = next(c for c in card2['checks'] if c['key'] == 'agility')
check('expired request counts against agility', ag['status'] != 'Not enough data' and '%' in ag['detail'], ag)
st, bk = call('POST', '/bookings', buyer, ev.booking(buyer, ek['id'], 1, names=['Ravi'], customer='Ravi', phone='9000000001'))
st, r = call('POST', f"/bookings/{bk['id']}/confirm", coastal, {'note': None, 'supplierReference': 'PNR9', 'ticketDetails': None, 'attachmentUrl': None})
st, b1 = call('GET', f"/bookings/{bk['id']}", coastal)
check('confirming records the answer and the ticket time', st == 200 and b1['status'] == 'Confirmed', b1.get('status'))

# ---------- Refunds ----------
st, bk2 = call('POST', '/bookings', buyer, ev.booking(buyer, ek['id'], 1, names=['Mala'], customer='Mala', phone='9000000002', payDirect=True))
call('POST', f"/bookings/{bk2['id']}/confirm", coastal, {'note': None, 'supplierReference': 'PNR10', 'ticketDetails': None, 'attachmentUrl': None})
st, r = call('POST', f"/bookings/{bk2['id']}/payment/mark-paid", coastal, {'via': 'Offline', 'reference': 'UTR-1', 'note': None})
check('buyer paid the seller directly', st == 200 and r['paymentStatus'] == 'Paid', (st, r))
st, r = call('POST', f"/bookings/{bk2['id']}/cancel", coastal, {'note': 'Show time change'})
st, card3 = call('GET', '/trust', coastal)
due = next((x for x in card3['refunds'] if x['bookingId'] == bk2['id']), None)
check('refund due listed on the scorecard with a due date', due is not None and not due['refundedAt'] and due['dueAt'], due)
st, r = call('POST', f"/bookings/{bk2['id']}/refund-dispute", buyer, {'note': 'No refund yet'})
check('buyer raises a refund dispute', st == 200 and r['refundDisputedAt'], (st, r))
st, disp = call('GET', '/admin/trust/disputes', admin)
check('admin sees the dispute', any(x['bookingId'] == bk2['id'] for x in disp), disp)
st, r = call('POST', f"/bookings/{bk2['id']}/refunded", buyer, {'reference': 'x'})
check('buyer cannot mark the refund', st == 404, st)
st, r = call('POST', f"/bookings/{bk2['id']}/refunded", coastal, {'reference': 'NEFT-778'})
check('seller marks refunded', st == 200 and r['refundedAt'] and r['refundReference'] == 'NEFT-778', (st, r))

# ---------- Ratings ----------
st, r = call('POST', f"/bookings/{bk['id']}/rate", buyer, {'stars': 5, 'comment': 'Great'})
check('rating before travel refused', st == 400 and 'after the' in r['message'], r)
con = sqlite3.connect(dbp); con.execute("UPDATE Bookings SET TravelDate = datetime('now', '-2 days') WHERE Id = ?", (bk['id'],)); con.commit(); con.close()
st, trips = call('GET', '/bookings?scope=trips', buyer)
past = next((x for x in trips if x['status'] == 'Confirmed' and x['travelDate'] and x['travelDate'][:10] < dt.date.today().isoformat()), None)
if past:
    st, r = call('POST', f"/bookings/{past['id']}/rate", buyer, {'stars': 4, 'comment': 'Good service'})
    check('rating after travel saved', st == 200 and r['myRating'] == 4, (st, r))
    st, r = call('POST', f"/bookings/{past['id']}/rate", buyer, {'stars': 5, 'comment': None})
    check('only one rating per booking', st == 400, r)
else:
    print('     (no past confirmed trip in demo data: rating-after-travel check skipped)')

# ---------- SLA and reviews shown to buyers (offline / request listings) ----------
st, page = call('GET', '/marketplace?pageSize=60', buyer)
ci = next(i for i in page['items'] if i['seller']['agencyName'] == 'Coastal Beach Festivals')
check('listing trust includes SLA and response figures', 'slaScore' in ci['trust'] and 'responseScore' in ci['trust'], ci['trust'])
st, sr = call('POST', '/search/events', buyer, {})
offers = sr['events']
check("search offers carry the seller's SLA / rating for agents", offers and all(o.get('trust') is not None for o in offers if o.get('sellerName')), [o.get('trust') for o in offers][:2])
st, rv = call('GET', f"/trust/sellers/{ci['seller']['id']}/reviews", buyer)
check('seller reviews readable by agents (names hidden)', st == 200 and rv['reviews'] and rv['reviews'][0]['stars'] == 4 and 'buyer' not in rv['reviews'][0], rv)

# ---------- Admin overview ----------
st, all_ = call('GET', '/admin/trust/sellers', admin)
check('admin sees every supplier with scores', st == 200 and any(x['agency'] == 'Coastal Beach Festivals' and x['trustScore'] > 0 for x in all_), all_[:2])
st, r = call('GET', '/admin/trust/settings', coastal)
check('agents cannot open trust settings', st == 403, st)
call('PUT', '/admin/trust/settings', admin, {**s2, 'enabled': False})

print('\nFAILURES:', fails or 'none')
sys.exit(1 if fails else 0)
