"""Helicopter fares: per person, or the whole helicopter privately (all its seats, one price at the buyer's level). The seller's private base
price stays hidden from buyers. Run on fresh demo data (Dubai Helicopter Tour: AED 715 per person, AED 3,575 private up to 5)."""
import json, sys, datetime, urllib.request as u, urllib.error
sys.stdout.reconfigure(encoding='utf-8')
B = 'http://127.0.0.1:5082/api'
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

desert = login('desert@demo.m4t'); buyer = login('globe@demo.m4t')
day = (datetime.date.today() + datetime.timedelta(days=10)).isoformat()
items = call('GET', '/marketplace?q=Dubai%20Helicopter&pageSize=20', buyer)[1]['items']
heli = next((i for i in items if i['title'].startswith('Dubai Helicopter Tour')), None)
check('demo Dubai helicopter tour on the marketplace (AED)', heli and heli['currency'] == 'AED' and heli['category'] == 'Helicopter', items[:1])
hid = heli['id']
item = call('GET', f'/marketplace/{hid}', buyer)[1]
a = item['attributes']
check('buyers never see the seller\'s private base price', 'privatePrice' not in a, a)
check('buyers see the private flight for up to 5 persons with their own price', a.get('privateSeats') == '5' and float(a.get('privateFlightPrice') or 0) > 0, a)
own = call('GET', f'/marketplace/{hid}', desert)[1]['attributes']
check('the seller sees their own private price', own.get('privatePrice') == '3575' and float(own.get('privateFlightPrice')) == 3575, own)

q1 = call('POST', '/marketplace/quote', buyer, {'inventoryId': hid, 'quantity': 2, 'travelDate': day, 'nights': None, 'rate': None})[1]
check('per person: 2 persons = 2 × the per-person price', abs(q1['total'] - 2 * item['price']) < 0.02, (q1, item['price']))
st, q2 = call('POST', '/marketplace/quote', buyer, {'inventoryId': hid, 'quantity': 5, 'travelDate': day, 'nights': None, 'rate': {'optionId': 'private', 'guided': False, 'extras': []}})
check('private flight: one price = the private price shown to this buyer', st == 200 and abs(q2['total'] - float(a['privateFlightPrice'])) < 0.05, (st, q2, a.get('privateFlightPrice')))
st, e = call('POST', '/marketplace/quote', buyer, {'inventoryId': hid, 'quantity': 3, 'travelDate': day, 'nights': None, 'rate': {'optionId': 'private', 'guided': False, 'extras': []}})
check('private flight must take all 5 seats', st == 400 and '5 seats' in e['message'], (st, e))
qo = call('POST', '/marketplace/quote', desert, {'inventoryId': hid, 'quantity': 5, 'travelDate': day, 'nights': None, 'rate': {'optionId': 'private', 'guided': False, 'extras': []}})[1]
check('seller in-house: private flight at the own price AED 3,575', abs(qo['total'] - 3575) < 0.05, qo)

before = item['availableQuantity']
st, bk = call('POST', '/bookings', buyer, {'inventoryId': hid, 'quantity': 5, 'travelDate': day, 'customerName': 'Private Heli', 'travellers': [{'name': 'Private Heli'}, {'name': 'Guest Two'}],
                                           'rate': {'optionId': 'private', 'guided': False, 'extras': []}, 'payDirect': True})
check('book a private flight', st == 200 and abs(bk['totalAmount'] - q2['total']) < 0.05 and 'Private flight' in (bk.get('serviceDetails') or ''), (st, bk))
after = call('GET', f'/marketplace/{hid}', buyer)[1]['availableQuantity']
check('the private flight holds all 5 seats', after == before - 5, (before, after))
call('POST', f"/bookings/{bk['id']}/cancel", desert, {'note': 'test'})
check('cancelling gives the 5 seats back', call('GET', f'/marketplace/{hid}', buyer)[1]['availableQuantity'] == before)
nh = call('GET', '/marketplace?q=Kedarnath&pageSize=20', buyer)[1]['items']
kh = next((i for i in nh if i['category'] == 'Helicopter'), None)
if kh:
    check('a helicopter without a private price has no private option', call('POST', '/marketplace/quote', buyer, {'inventoryId': kh['id'], 'quantity': 5, 'travelDate': None, 'nights': None,
          'rate': {'optionId': 'private', 'guided': False, 'extras': []}})[0] == 400)

print('\n' + ('ALL OK' if not fails else f'{len(fails)} FAILED: {fails}'))
sys.exit(1 if fails else 0)
