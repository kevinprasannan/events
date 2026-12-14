"""Manual booking for an agent (owner, 25 Nov 2026: "some time inventory is not our platform, still want to do manual booking and give it to
them"; chose any agency, the seller chooses the payment, platform fee with an admin switch, confirmed at once). Sell → Manual booking: the
seller types the product, travellers, price and PNR; it is a normal confirmed booking in the agency's My Trips, on credit / paid separately /
already paid; the one-off listing is never shown or bookable by anyone else.
Run on a normally started API with sample data: python tests/api/issuecheck.py
"""
import json, sys, datetime as dt, urllib.request as u, urllib.error
sys.stdout.reconfigure(encoding='utf-8')
B = 'http://localhost:5082/api'
fails = []
def call(m, p, t=None, b=None):
    h = {'Content-Type': 'application/json', 'X-M4T-Own': '1', **({'Authorization': 'Bearer ' + t} if t else {})}
    r = u.Request(B + p, method=m, data=json.dumps(b).encode() if b is not None else None, headers=h)
    try:
        with u.urlopen(r, timeout=40) as res:
            body = res.read(); return res.status, (json.loads(body) if body else None)
    except urllib.error.HTTPError as e:
        body = e.read()
        try: return e.code, json.loads(body) if body else None
        except Exception: return e.code, body.decode()[:300]
def check(name, ok, info=None):
    print(('OK   ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {info}'))
    if not ok: fails.append(name)
def login(i, pw='Demo@1234'): return call('POST', '/auth/login', b={'identifier': i, 'password': pw})[1]['token']

seller = login('networkapi@eventgaruda.com'); hs = login('starter@eventgaruda.com'); other = login('globe@eventgaruda.com')
day = (dt.date.today() + dt.timedelta(days=21)).isoformat()
st, ag = call('GET', '/issued-bookings/agencies', seller)
basic = next((a for a in ag or [] if a['agencyName'] == 'Test Agency - Starter'), None)
check('agency list: handshake agents first, with credit left', st == 200 and basic and basic['handshake'] and basic['creditAvailable'] > 0 and ag[0]['handshake'], (st, ag))
st, found = call('GET', '/issued-bookings/agencies?q=globe', seller)
globe = next((a for a in found or [] if 'Globe' in a['agencyName']), None)
check('any agency can be found by name (no handshake)', globe is not None and not globe['handshake'], found)

def issue(t, buyer_id, pay, total=42000, **kw):
    body = {'buyerId': buyer_id, 'category': 'Event', 'title': 'Arena Live: A R Rahman, Chennai', 'origin': 'Chennai', 'destination': 'Nehru Indoor Stadium',
            'travelDate': day, 'endDate': None, 'quantity': 2, 'total': total, 'currency': 'INR', 'details': 'Gold section, row C, seats 11-12, gates open 18:00', 'cost': 38000,
            'travellers': [{'name': 'Ravi Kumar', 'age': 34, 'gender': 'Male', 'documentNumber': None}, {'name': 'Meera Kumar', 'age': 31, 'gender': 'Female', 'documentNumber': None}],
            'customerName': None, 'customerPhone': '90000 00001', 'customerEmail': None, 'payment': pay, 'paymentReference': kw.get('ref'), 'pnr': 'ARL-C1112',
            'ticketDetails': 'E-tickets ARL-0001, ARL-0002', 'notes': None}
    return call('POST', '/issued-bookings', t, body)

def credit_used():
    return next(c for c in call('GET', '/connections?role=buyers', seller)[1] if c['buyer']['agencyName'] == 'Test Agency - Starter')['creditUsed']
before = credit_used()
st, b = issue(seller, basic['id'], 'credit')
check('on credit: confirmed at once, credit charged, PNR + ticket on it', st == 200 and b['status'] == 'Confirmed' and b['paymentMethod'] == 'Credit' and abs(credit_used() - before - 42000) < 1
      and b.get('supplierReference') == 'ARL-C1112', (st, b if st != 200 else (b['status'], b['paymentMethod'], b.get('supplierReference'))))
check('the customer mobile gets the country code (+91)', st == 200 and (b.get('customerPhone') or '').startswith('+91'), b.get('customerPhone') if isinstance(b, dict) else b)
check("seller sees its buying cost (38,000)", st == 200 and b.get('costAmount') == 38000, b.get('costAmount') if isinstance(b, dict) else None)
trips = call('GET', '/bookings?scope=trips', hs)[1]
mine = next((x for x in trips if x['id'] == b['id']), None)
check("it is in the agency's My Trips, confirmed, without the seller's cost", mine and mine['status'] == 'Confirmed' and mine.get('costAmount') is None and mine['totalAmount'] == 42000, mine)
inv_id = b['inventoryId']
check("the one-off listing is not in the seller's My Inventory", all(i['id'] != inv_id for i in call('GET', '/inventory', seller)[1]))
st, _ = call('GET', f'/marketplace/{inv_id}', other)
check('another agency cannot open it', st in (403, 404), st)
st, r = call('POST', '/bookings', other, {'inventoryId': inv_id, 'quantity': 1, 'travelDate': day, 'travellers': [{'name': 'X'}], 'customerName': 'X', 'customerPhone': '+91 90000 00009',
                                          'notes': None, 'payDirect': True, 'rate': {'optionId': 'issued'}})
check('another agency cannot book it', st in (400, 403, 404), (st, r))

st, r = issue(seller, globe['id'], 'credit')
check('on credit without a handshake is refused', st == 400 and 'handshake' in json.dumps(r).lower(), (st, r))
st, r = issue(seller, basic['id'], 'credit', total=999_999_999 / 100)
check('more than the credit left is refused (no silent request)', st == 400 and 'credit' in json.dumps(r).lower(), (st, r))
st, b2 = issue(seller, globe['id'], 'separately')
check('paid separately: confirmed, payment awaited', st == 200 and b2['status'] == 'Confirmed' and b2['paymentMethod'] == 'Direct' and b2['paymentStatus'] == 'Awaiting', (st, b2))
st, b3 = issue(seller, globe['id'], 'paid', ref='UTR998877')
claims = call('GET', '/manual-payments/mine?role=buyer', other)[1] or []
check('already paid: recorded as a manual payment (paid, or waiting for the agency to confirm)', st == 200 and (b3['paymentStatus'] == 'Paid' or any(c.get('bookingId') == b3['id'] for c in claims)), (st, b3 if st != 200 else b3['paymentStatus'], claims[:2]))
st, r = issue(hs, globe['id'], 'separately')
check('a Basic (buy-only) agency cannot issue manual bookings', st == 403, (st, r))
st, r = issue(seller, basic['id'], 'separately', total=0)
check('a price is required', st == 400, (st, r))

print('\n' + (f'{len(fails)} FAILED: ' + ', '.join(fails) if fails else 'ALL OK'))
sys.exit(1 if fails else 0)
