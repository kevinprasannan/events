"""Ticket fees (EventGaruda phase 4, owner 12 Dec 2026: fee from the seller, booking fee paid by the buyer, fees on website sales too,
caps per plan; all admin-switchable). Uses the sample mini-site /e/chennai-live (Test Agency - Premium Plus API's own cricket final,
standing tickets). Puts the fee settings back at the end. Run on a normally started API with sample data (Development):
python tests/api/ticketfeecheck.py
"""
import json, sys, time, urllib.request as u, urllib.error
sys.stdout.reconfigure(encoding='utf-8')
B = 'http://127.0.0.1:5082/api'
fails = []


def call(m, p, t=None, b=None):
    req = u.Request(B + p, method=m, data=json.dumps(b).encode() if b is not None else None,
                    headers={'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + t} if t else {})})
    try:
        with u.urlopen(req, timeout=60) as r:
            raw = r.read()
            return r.status, json.loads(raw) if raw else None
    except urllib.error.HTTPError as e:
        raw = e.read()
        try: return e.code, json.loads(raw)
        except Exception: return e.code, raw.decode(errors='replace')


def check(name, ok, info=None):
    print(('OK   ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {info}'))
    if not ok: fails.append(name)


def login(i, p='Demo@1234'):
    return call('POST', '/auth/login', None, {'identifier': i, 'password': p})[1]['token']


admin = login('admin@marketplace4travel.com', 'Admin@1234')
owner = login('test.premiumplusapi@test.m4t')
st, old = call('GET', '/admin/platform-fees/settings', admin)
SITE, ITEM, SHOW = 'chennai-live', 6, 'p1'
rate = {'optionId': 'event', 'event': {'showId': SHOW, 'standing': {'GA': 2}}}
quote_req = {'inventoryId': ITEM, 'quantity': 2, 'travelDate': '2027-01-02', 'nights': 1, 'rate': rate}


def settings(**kw):
    s = {**old, 'enabled': True, 'rules': [{'plan': None, 'category': None, 'percent': 2, 'fixed': 0, 'min': 0, 'max': 0}], **kw}
    st, r = call('PUT', '/admin/platform-fees/settings', admin, s)
    return st, r


def order(n):
    return call('POST', f'/sites/{SITE}/orders', None, {**quote_req, 'customerName': f'Fee Test {n}', 'customerEmail': f'fee{n}@fee.test', 'customerPhone': '+91 9876500000',
                                                        'travellers': [{'name': f'Fee Test {n}'}, {'name': f'Fee Guest {n}'}]})


try:
    # 1. The buyer always pays: website checkout shows a booking fee line (2% of the tickets), part of the total
    st, s = settings(feePayer='Buyer', chargeWebsiteSales=True, monthlyCap={})
    check('admin saves "the buyer pays" + website sales', st == 200 and s['feePayer'] == 'Buyer' and s['chargeWebsiteSales'] is True, (st, s))
    st, q = call('POST', f'/sites/{SITE}/quote', None, quote_req)
    tickets = (q or {}).get('unitPrice', 0) * 2
    check('website quote: booking fee 2% on top, in the total', st == 200 and abs(q['bookingFee'] - round(tickets * 0.02, 2)) < 0.02 and abs(q['total'] - tickets - q['bookingFee']) < 0.02, (st, q))
    st, o = order(1)
    check('website order placed with the booking fee in its total', st == 200 and abs(o['totalAmount'] - q['total']) < 0.02, (st, o))
    call('POST', '/admin/platform-fees/run', admin)
    st, summ = call('GET', '/platform-fees', owner)
    recent = (summ or {}).get('recent', [])
    hit = [f for f in recent if 'order' in f.get('basis', '') and f.get('fromBuyer')]
    check('the website sale is charged, marked "collected from the buyer"', bool(hit) and abs(hit[0]['amount'] - q['bookingFee']) < 0.05, recent[:3])

    # 2. The seller always pays: no booking fee on the website, still charged to the seller
    st, s = settings(feePayer='Seller', chargeWebsiteSales=True, monthlyCap={})
    st, q2 = call('POST', f'/sites/{SITE}/quote', None, quote_req)
    check('seller pays: no booking fee line', st == 200 and q2['bookingFee'] == 0 and abs(q2['total'] - q2['unitPrice'] * 2) < 0.02, q2)
    st, sm = call('GET', '/platform-fees', owner)
    check('the seller page says who pays (set by the platform)', sm.get('feePayer') == 'Seller', sm.get('feePayer'))
    st, r = call('PUT', '/platform-fees/collect-from-buyer', owner, {'fromBuyer': True})
    check('the seller cannot switch it while admin decides', st == 400, (st, r))

    # 3. Monthly cap for the seller's plan: the next website sale is capped at what is left this month
    used = sum(f['amount'] for f in recent if not f.get('fromBuyer') and f.get('status') != 'Reversed')
    cap = round(used + 5, 2)
    st, s = settings(feePayer='Seller', chargeWebsiteSales=True, monthlyCap={'PremiumPlusApi': cap})
    st, o2 = order(2)
    call('POST', '/admin/platform-fees/run', admin)
    st, summ2 = call('GET', '/platform-fees', owner)
    capped = [f for f in summ2.get('recent', []) if 'monthly cap' in f.get('basis', '')]
    check('monthly cap: the fee is cut to what is left this month', st == 200 and bool(capped) and capped[0]['amount'] <= 5.01, summ2.get('recent', [])[:3])
    check('the seller page shows the cap', summ2.get('monthlyCap') == cap, summ2.get('monthlyCap'))

    # 4. Website sales switched off: no fee on the next website order
    st, s = settings(feePayer='Seller', chargeWebsiteSales=False, monthlyCap={})
    before = len(summ2.get('recent', []))
    st, o3 = order(3)
    call('POST', '/admin/platform-fees/run', admin)
    st, summ3 = call('GET', '/platform-fees', owner)
    new = [f for f in summ3.get('recent', []) if o3 and o3.get('reference', '#') in f.get('basis', '')]
    check('website sales off: the order is not charged', not new, new)
finally:
    call('PUT', '/admin/platform-fees/settings', admin, old)

print('\n' + (f'{len(fails)} FAILED' if fails else 'ALL OK'))
sys.exit(1 if fails else 0)
