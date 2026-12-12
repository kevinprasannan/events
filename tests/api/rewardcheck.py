"""Booking rewards (owner, 2 Dec 2026: "when we buy high value holiday we can give some gift voucher … or holiday travel will give food chain gift").
  - Test Agency - Premium Plus API (seller) stocks Domino's codes and a Sales rule on its listing's product, shown on the listing;
  - Test Agency - Premium Plus (buyer) stocks Starbucks codes and a Purchases rule for its own travellers;
  - MP4 stocks Amazon codes and an MP4 rule rewarding the buying agency.
  The buyer books one of the seller's request-only listings, the seller confirms, the rules run: three rewards (one each), the right people see
  them, the public reward page shows the code, nothing is given twice; a give by hand with no stock waits and goes out when codes are added.
Run on a normally started API with sample data: python tests/api/rewardcheck.py   (it switches its rules off at the end)
"""
import json, sys, datetime as dt, urllib.request as u, urllib.error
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

admin = login('admin@marketplace4travel.com', 'Admin@1234')
seller = login('test.premiumplusapi@test.m4t'); buyer = login('test.premiumplus@test.m4t'); other = login('test.basic@test.m4t')
stamp = dt.datetime.now().strftime('%H%M%S')
listing = next(i for i in call('GET', '/inventory', seller)[1] if i['status'] == 'Active' and i['title'].startswith('ALL') and i['bookingMode'] == 'RequestOnly'
               and not i['useRateCalendar'] and i['currency'] == 'INR' and i['category'] in ('Airline', 'Visa', 'Holidays', 'Activity', 'Hotel'))
cat = listing['category']

# Stock + rules
st, sp = call('POST', '/rewards/pools', seller, {'brand': "Domino's", 'title': "Domino's ₹500 e-voucher", 'value': 500, 'currency': 'INR', 'howToUse': 'Enter the code at checkout.', 'lowAt': 1})
check('seller adds brand voucher stock', st == 200 and sp['free'] == 0, (st, sp))
st, r = call('POST', f"/rewards/pools/{sp['id']}/codes", seller, {'text': f"Code,PIN,Valid\nDOM{stamp}A, 1111, 2030-12-31\nDOM{stamp}B\nDOM{stamp}C\nDOM{stamp}A"})
check('codes pasted: 3 added, a duplicate skipped, header ignored', st == 200 and r['added'] == 3 and r['skipped'] == 1 and r['pool']['free'] == 3, (st, r))
st, srule = call('POST', '/rewards/rules', seller, {'scope': 'Sales', 'title': f'Free Domino\'s voucher {stamp}', 'source': 'Pool', 'poolId': sp['id'], 'categories': [cat], 'listingIds': [listing['id']],
                                                    'minTotal': 1000, 'currency': 'INR', 'trigger': 'Confirmed', 'quantity': 1, 'showOnListing': True})
check('seller rule on its listing', st == 200 and srule['scope'] == 'Sales', (st, srule))
st, x = call('POST', '/rewards/rules', other, {'scope': 'Purchases', 'source': 'Pool', 'poolId': sp['id'], 'minTotal': 0, 'currency': 'INR', 'trigger': 'Paid'})
check('another agency can\'t use someone else\'s stock (or isn\'t on a plan with rewards)', st in (400, 403), (st, x))

st, bp = call('POST', '/rewards/pools', buyer, {'brand': 'Starbucks', 'value': 300, 'currency': 'INR', 'lowAt': 0})
call('POST', f"/rewards/pools/{bp['id']}/codes", buyer, {'text': f'SBX{stamp}1'})
st, brule = call('POST', '/rewards/rules', buyer, {'scope': 'Purchases', 'source': 'Pool', 'poolId': bp['id'], 'categories': [cat], 'minTotal': 0, 'currency': 'INR', 'trigger': 'Confirmed'})
check('buyer rule for its own travellers', st == 200 and brule['scope'] == 'Purchases', (st, brule))

st, ap = call('POST', '/admin/rewards/pools', admin, {'brand': 'Amazon', 'value': 250, 'currency': 'INR'})
call('POST', f"/admin/rewards/pools/{ap['id']}/codes", admin, {'text': f'AMZ{stamp}1\nAMZ{stamp}2'})
st, arule = call('POST', '/admin/rewards/rules', admin, {'source': 'Pool', 'poolId': ap['id'], 'categories': [cat], 'listingIds': [listing['id']], 'minTotal': 1000, 'currency': 'INR', 'trigger': 'Confirmed'})
check('MP4 rule rewarding agencies', st == 200 and arule['scope'] == 'Mp4', (st, arule))

st, offers = call('GET', f"/rewards/listing/{listing['id']}", buyer)
check('the listing shows the seller\'s reward and the buyer\'s own', st == 200 and any("Domino" in o['what'] and not o['yours'] for o in offers) and any('Starbucks' in o['what'] and o['yours'] for o in offers), (st, offers))

# The booking
day = max((listing.get('startDate') or '')[:10], (dt.date.today() + dt.timedelta(days=6)).isoformat())
st, bk = call('POST', '/bookings', buyer, {'inventoryId': listing['id'], 'quantity': 1, 'travelDate': day, 'customerName': 'Reward Traveller', 'customerPhone': '+919000000951',
                                           'customerEmail': 'reward.traveller@example.com', 'payDirect': True, 'travellers': [{'name': 'Reward Traveller', 'age': 40, 'gender': 'Female'}], 'rate': None})
check('request sent', st == 200 and bk['status'] == 'Pending', (st, bk))
call('POST', '/admin/rewards/run', admin)
st, g0 = call('GET', f"/rewards/booking/{bk['id']}", buyer)
check('nothing given before it is confirmed', st == 200 and g0 == [], g0)
st, x = call('POST', f"/bookings/{bk['id']}/confirm", seller, {'note': None, 'supplierReference': None, 'ticketDetails': None, 'attachmentUrl': None})
check('seller confirms', st == 200 and x['status'] == 'Confirmed', (st, x))
st, run = call('POST', '/admin/rewards/run', admin)
st, gb = call('GET', f"/rewards/booking/{bk['id']}", buyer)
givers = sorted(g['giver'] for g in gb) if st == 200 else []
check('three rewards: seller, buyer and MP4', st == 200 and len(gb) == 3 and all(g['status'] == 'Given' and g['code'] for g in gb), (st, run, gb))
dom = next((g for g in gb if g['brand'] == "Domino's"), None)
check('the traveller got the seller\'s voucher by email (first code by expiry first)', dom and dom['toEmail'] == 'reward.traveller@example.com' and dom['sentAt'], dom)
amz = next((g for g in gb if g['brand'] == 'Amazon'), None)
check('MP4\'s voucher went to the buying agency', amz and amz['toAgency'] == 'Test Agency - Premium Plus', amz)
st, gs = call('GET', f"/rewards/booking/{bk['id']}", seller)
check('the seller sees only its own reward on the booking', st == 200 and [g['brand'] for g in gs] == ["Domino's"], (st, gs))
st, x = call('GET', f"/rewards/booking/{bk['id']}", other)
check('another agency can\'t read them', st == 404, (st, x))
tok = dom['link'].split('/')[-1]
st, pub = call('GET', f"/public/reward/{tok}")
check('public reward page: code, brand, how to use, from the seller', st == 200 and pub['code'] == dom['code'] and pub['brand'] == "Domino's" and pub['howToUse'] and pub['from'] == 'Test Agency - Premium Plus API', (st, pub))
call('POST', '/admin/rewards/run', admin)
st, gb2 = call('GET', f"/rewards/booking/{bk['id']}", buyer)
check('running again gives nothing twice', len(gb2) == 3, gb2)

# By hand, with no stock left -> waiting -> codes added -> given
st, gh = call('POST', '/rewards/give', buyer, {'bookingId': bk['id'], 'source': 'Pool', 'poolId': bp['id'], 'toName': 'Second Traveller', 'toEmail': 'second.traveller@example.com'})
check('given by hand with no stock: waiting', st == 200 and gh['status'] == 'Waiting' and 'Starbucks' in (gh['waitReason'] or ''), (st, gh))
st, r = call('POST', f"/rewards/pools/{bp['id']}/codes", buyer, {'text': f'SBX{stamp}2'})
st, given = call('GET', '/rewards/given', buyer)
w = next((g for g in given if g['id'] == gh['id']), None)
check('…goes out as soon as codes are added', w and w['status'] == 'Given' and w['code'] == f'SBX{stamp}2', w)

# Clean up: rules and stock off (they act on future bookings)
for t, base, rule in ((seller, '/rewards', srule), (buyer, '/rewards', brule), (admin, '/admin/rewards', arule)):
    call('PUT', f"{base}/rules/{rule['id']}", t, {**rule, 'active': False, 'poolId': rule['poolId'], 'categories': rule['categories'], 'listingIds': rule['listingIds']})
call('POST', f"/bookings/{bk['id']}/cancel", seller, {'reason': 'reward test done'})
print('\nFAILURES:', ', '.join(fails) if fails else 'none')
sys.exit(1 if fails else 0)
