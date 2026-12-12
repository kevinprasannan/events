"""Booking timeline (owner, 2 Dec 2026: "all offline booking can we show some timeline?"): an unknown agent (Test Agency - Premium Plus) sends a
request for one of Test Agency - Premium Plus API's "ALL - ..." request-only / offline listings; the seller acknowledges, counters, the buyer
accepts, the seller confirms, records a payment and adds the PNR. After each step GET /api/bookings/{id}/timeline must show it in order, with
who did it ("You" for the viewer's own steps, the other agency's name otherwise) and what the booking waits for next (with the SLA time).
Run on a normally started API with sample data: python tests/api/timelinecheck.py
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

seller = login('test.premiumplusapi@test.m4t'); buyer = login('test.premiumplus@test.m4t'); other = login('test.basic@test.m4t')
today = dt.date.today()
mine = [i for i in call('GET', '/inventory', seller)[1] if i['status'] == 'Active' and i['title'].startswith('ALL') and i['bookingMode'] in ('RequestOnly', 'Offline')
        and i['category'] in ('Visa', 'Holidays', 'Activity', 'Sightseeing', 'Helicopter', 'Hotel', 'Airline') and not i['useRateCalendar']]
bk = None
for f in mine:
    start = (f.get('startDate') or '')[:10]
    d = max(start, (today + dt.timedelta(days=5)).isoformat()) if start else (today + dt.timedelta(days=5)).isoformat()
    st, r = call('POST', '/bookings', buyer, {'inventoryId': f['id'], 'quantity': 1, 'travelDate': d, 'customerName': 'Timeline Test', 'customerPhone': '+919000000931',
                                              'payDirect': True, 'travellers': [{'name': 'Timeline Test', 'age': 30, 'gender': 'Male'}], 'rate': None})
    if st == 200 and r['status'] == 'Pending': bk, listing = r, f; break
check('an unknown agent sends a request', bk is not None, [(f['title'], f['bookingMode']) for f in mine][:6])
if not bk: print('\nFAILURES:', ', '.join(fails)); sys.exit(1)
bid = bk['id']; print('   ', bk['reference'], listing['title'], listing['bookingMode'])
def tl(t=buyer): return call('GET', f'/bookings/{bid}/timeline', t)
def kinds(x): return [e['kind'] for e in x['events']]

st, t = tl()
check('timeline: request sent, by You', st == 200 and t['events'][0]['kind'] == 'requested' and t['events'][0]['who'] == 'You', t)
check('…mode is the listing\'s (Request only / Offline)', t['mode'] in ('Request only', 'Offline'), t['mode'])
n = t['next'][0] if t['next'] else {}
check('next: the request to answer (seller turn), with the answer time', n.get('title') == 'Request to answer' and n.get('dueBy') and n.get('who') == 'Test Agency - Premium Plus API', t['next'])
st, ts = tl(seller)
check('seller\'s view: the request is by the buyer agency', ts['events'][0]['who'] == 'Test Agency - Premium Plus' and ts['events'][0]['side'] == 'other', ts['events'][0])
st, x = tl(other)
check('another agency can\'t read it', st == 404, (st, x))

call('POST', f'/bookings/{bid}/acknowledge', seller)
st, t = tl()
check('acknowledged: on the timeline, by the seller', 'ack' in kinds(t) and next(e for e in t['events'] if e['kind'] == 'ack')['who'] == 'Test Agency - Premium Plus API', kinds(t))
check('…seller answered in N minutes', t['answeredMinutes'] is not None, t['answeredMinutes'])

price = round(bk['unitPrice'] * 0.95, 2)
st, r = call('POST', f'/bookings/{bid}/counter', seller, {'unitPrice': price, 'note': 'Best I can do'})
st, t = tl()
ce = next((e for e in t['events'] if e['kind'] == 'counter'), None)
check('counter offer: price and note', st == 200 and ce and 'Counter offer' in ce['title'] and ce['detail'] == 'Best I can do', (st, kinds(t)))
check('the counter offer shows once', kinds(t).count('counter') == 1, kinds(t))
check('…next: the buyer\'s turn', t['next'] and 'counter offer' in t['next'][0]['title'].lower() and t['next'][0]['who'] == 'You', t['next'])

st, r = call('POST', f'/bookings/{bid}/counter/accept', buyer)
st, t = tl()
check('counter accepted by the buyer', 'counter-ok' in kinds(t) and next(e for e in t['events'] if e['kind'] == 'counter-ok')['who'] == 'You', (st, kinds(t)))

st, t = tl()
check('accepting the counter confirms it (by the buyer\'s answer)', 'confirmed' in kinds(t) and next(e for e in t['events'] if e['kind'] == 'confirmed')['who'] == 'You', kinds(t))
titles = [n['title'] for n in t['next']]
check('…next: payment and the ticket (with the ticket time)', any('payment' in x.lower() for x in titles) and any('ticket' in x.lower() for x in titles)
      and next(n for n in t['next'] if 'ticket' in n['title'].lower())['dueBy'], t['next'])

pst, pr = call('POST', f'/bookings/{bid}/payment/mark-paid', seller, {'via': 'Offline', 'reference': f'NEFT-TL-{bid}', 'note': None, 'amount': round(price / 2, 2), 'reason': 'Bank transfer agreed'})
st, t = tl()
check('a payment shows (received, or the seller\'s check)', any(k == 'received' or k.startswith('pc') for k in kinds(t)), (pst, pr if pst != 200 else '', kinds(t)))

st, r = call('PUT', f'/bookings/{bid}/fulfilment', seller, {'supplierReference': f'PNRTL{bid}', 'ticketDetails': 'Seat 12A', 'attachmentUrl': None})
st, t = tl()
te = next((e for e in t['events'] if e['kind'] == 'ticket'), None)
check('ticket / PNR issued with the PNR', te and f'PNRTL{bid}' in (te['detail'] or ''), kinds(t))
check('…ticket time worked out', t['ticketMinutes'] is not None, t['ticketMinutes'])
check('…no more "waiting for the ticket"', not any('ticket' in n['title'].lower() for n in t['next']), t['next'])
ats = [e['at'] for e in t['events']]
check('steps in time order', ats == sorted(ats), ats)
st, ts = tl(seller)
check('seller\'s own steps say "You"', all(e['who'].startswith('You') for e in ts['events'] if e['kind'] in ('ack', 'counter', 'ticket')),[(e['kind'], e['who']) for e in ts['events']])

call('POST', f'/bookings/{bid}/cancel', seller, {'reason': 'timeline test'})
print('\nFAILURES:', ', '.join(fails) if fails else 'none')
sys.exit(1 if fails else 0)
