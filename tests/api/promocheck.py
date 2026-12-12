"""Offers & vouchers, phase 1 (owner, 23 Nov 2026): seller and MP4 voucher codes + automatic offers by category / seller / listing,
% or fixed, min amount, limits; one discount per booking as a line on the booking; usage freed when a booking is cancelled."""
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

admin = login('admin@marketplace4travel.com', 'Admin@1234'); coastal = login('coastal@demo.m4t'); sky = login('skyline@demo.m4t'); buyer = login('buyer@demo.m4t')
call('PUT', '/admin/promotions/settings', admin, {'enabled': True, 'sellerOffers': True, 'minSellerPlan': 'BasicPlus', 'maxSellerPercent': 50})

def offer(t, kind, title, dtype, value, **kw):
    body = {'kind': kind, 'code': kw.get('code'), 'title': title, 'description': None, 'discountType': dtype, 'value': value, 'maxDiscount': kw.get('maxDiscount'), 'minAmount': kw.get('minAmount'),
            'currency': kw.get('currency'), 'categories': kw.get('categories', []), 'sellerIds': kw.get('sellerIds', []), 'inventoryIds': kw.get('inventoryIds', []), 'startsAt': None, 'endsAt': None,
            'maxUses': kw.get('maxUses'), 'maxUsesPerBuyer': kw.get('perBuyer'), 'firstBookingOnly': kw.get('first', False), 'active': True}
    return call('POST', '/admin/promotions' if t == admin else '/promotions', t, body)

# ---- Creating offers ----
st, c10 = offer(coastal, 'Code', 'Coastal holidays 10% off', 'Percent', 10, code='COAST10', categories=['Holidays'], perBuyer=1)
check('seller creates a voucher code for their holidays', st == 200 and c10['code'] == 'COAST10' and c10['state'] == 'Live', (st, c10))
st, e = offer(coastal, 'Code', 'Too much', 'Percent', 60, code='COAST60')
check('a seller may not give more than the admin maximum (50%)', st == 400 and '50' in e['message'], (st, e))
st, e = offer(sky, 'Code', 'Copy', 'Percent', 5, code='COAST10')
check('codes are unique', st == 400, (st, e))
st, auto = offer(coastal, 'Auto', 'Hotels 5% off this week', 'Percent', 5, categories=['Hotel'])
check('seller creates an automatic offer for hotels', st == 200 and auto['kind'] == 'Auto', (st, auto))
st, mp4 = offer(admin, 'Code', 'MP4 welcome 500 off', 'Fixed', 500, code='MP4WELCOME', currency='INR', minAmount=2000, perBuyer=1)
check('admin creates a Marketplace4Travel code (fixed INR 500, min 2,000)', st == 200 and mp4['platform'], (st, mp4))
st, e = offer(admin, 'Code', 'Bad', 'Fixed', 100, code='NOCUR1')
check('a fixed amount needs a currency', st == 400, (st, e))

# ---- Listings ----
inv = call('GET', '/inventory', coastal)[1]
hol = next(i for i in inv if i['category'] == 'Holidays' and i['status'] == 'Active' and not i['useRateCalendar'] and i['availableQuantity'] > 2)
hot = next((i for i in inv if i['category'] == 'Hotel' and i['status'] == 'Active'), None)
skyl = next(i for i in call('GET', '/inventory', sky)[1] if i['status'] == 'Active' and i['currency'] == 'INR' and not i['useRateCalendar'] and i['availableQuantity'] > 2)
def quote(t, i, code=None, qty=1): return call('POST', '/marketplace/quote', t, {'inventoryId': i['id'], 'quantity': qty, 'travelDate': (i.get('startDate') or '')[:10] or None, 'nights': None, 'rate': None, 'promoCode': code})

st, q0 = quote(buyer, hol)
st, q1 = quote(buyer, hol, 'coast10')
sale = round(q0['unitPrice'] * 1, 2)
check('code applied in the quote: 10% off, total lowered, offer named', st == 200 and abs(q1['discount'] - round(sale * 0.10, 2)) < 0.02 and abs(q1['total'] - (q0['total'] - q1['discount'])) < 0.02 and 'COAST10' in q1['offer'], (st, q0, q1))
st, e = quote(buyer, hol, 'NOPE99')
check("unknown code: refused", st == 400 and "doesn't exist" in e['message'], (st, e))
st, e = quote(buyer, skyl, 'COAST10')
check("a seller's code doesn't work on another supplier", st == 400 and 'another supplier' in e['message'], (st, e))
if hot:
    st, qh = quote(buyer, hot)
    check('automatic offer without a code (hotels 5%)', st == 200 and qh['discount'] > 0 and 'Hotels 5%' in qh['offer'], (st, qh))
    st, lo = call('GET', f"/promotions/listing/{hot['id']}", buyer)
    check('the listing page shows the automatic offer', st == 200 and any('5% off' in o['label'] for o in lo), lo)

# ---- Booking with a code ----
day = (hol.get('startDate') or '')[:10] or None
st, bk = call('POST', '/bookings', buyer, {'inventoryId': hol['id'], 'quantity': 1, 'travelDate': day, 'travellers': [{'name': 'Asha'}], 'payDirect': True, 'promoCode': 'COAST10'})
check('booking with the code: discount line on the booking', st in (200, 201) and abs(bk['discount'] - q1['discount']) < 0.02 and 'COAST10' in (bk['offer'] or ''), (st, bk if st >= 400 else (bk['discount'], bk['offer'])))
check('booking total is after the discount', st in (200, 201) and abs(bk['totalAmount'] - q1['total']) < 0.02, (bk.get('totalAmount'), q1['total']))
st, e = quote(buyer, hol, 'COAST10')
check('one use per buyer: the second use is refused', st == 400 and 'already used' in e['message'], (st, e))
st, c = call('POST', f"/bookings/{bk['id']}/cancel", coastal, {'note': 'test'})
st2, q2 = quote(buyer, hol, 'COAST10')
check('booking cancelled: the use is freed', st2 == 200 and q2['discount'] > 0, (st, st2, q2))

# ---- MP4 code ----
st, qm = quote(buyer, skyl, 'MP4WELCOME', qty=1)
if qm and 'unitPrice' in qm and qm['unitPrice'] >= 2000:
    check('MP4 code on any seller: INR 500 off', st == 200 and qm['discount'] == 500, (st, qm))
else:
    check('MP4 code: minimum amount enforced', st == 400 and 'at least' in qm['message'], (st, qm))

st, al = call('GET', '/admin/promotions?all=true', admin)
mine = next((o for o in al if o['code'] == 'COAST10'), None)
check('admin sees every offer, with the seller and uses', st == 200 and mine and mine['creator'] == 'Coastal Holidays' and mine['uses'] == 0, mine)
call('PUT', '/admin/promotions/settings', admin, {'enabled': False, 'sellerOffers': True, 'minSellerPlan': 'BasicPlus', 'maxSellerPercent': 50})
st, e = quote(buyer, hol, 'COAST10')
check('offers switched off: codes refused', st == 400 and 'switched off' in e['message'], (st, e))
call('PUT', '/admin/promotions/settings', admin, {'enabled': True, 'sellerOffers': True, 'minSellerPlan': 'BasicPlus', 'maxSellerPercent': 50})

print('\n' + ('ALL OK' if not fails else f'{len(fails)} FAILED: {fails}'))
sys.exit(1 if fails else 0)
