"""Gift cards & vouchers (owner, 2 Dec 2026: "gift card sales"; agencies to customers, suppliers to buyer agencies, MP4 to agencies;
"not only gift card, food coupon voucher"; spent only with the issuer; counter / bulk; add-on free now).
  1. Test Agency - Premium Plus API sells a customer gift card (money) at the counter: code, email sent, public card page, redeemed in parts;
     another agency can't look it up; more than the balance is refused.
  2. A food coupon (uses) sold in bulk: 3 codes in one batch; a use is taken; part uses refused.
  3. A supplier card for an agency (Test Agency - Premium Plus): it holds it, sees it as usable with that supplier, pays a request booking
     (paid separately) with it; the booking is then declined and the amount goes back on the card.
  4. MP4 gives Test Agency - Basic a card; it goes into its Wallet & Services balance. Basic can't sell cards (plan).
  5. Cancel with a reason; a cancelled card can't be used; admin sees every card.
Run on a normally started API with sample data: python tests/api/giftcardcheck.py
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
BATCH = 'CORP-' + dt.datetime.now().strftime('%H%M%S')
seller = login('test.premiumplusapi@test.m4t'); buyer = login('test.premiumplus@test.m4t'); basic = login('test.basic@test.m4t')
st, S0 = call('GET', '/admin/gift-cards', admin)
check('admin reads gift card settings (on, free)', st == 200 and S0['settings']['enabled'], (st, S0))
S0 = S0['settings']
call('PUT', '/admin/gift-cards/settings', admin, dict(S0, enabled=True, feePerCard=0))

# 1. Customer gift card at the counter
st, gt = call('POST', '/gift-cards/types', seller, {'kind': 'GiftCard', 'title': 'Holiday gift card', 'unit': 'Money', 'values': '1000, 2000', 'allowCustom': False, 'currency': 'INR',
                                                    'validDays': 365, 'audience': 'Customers', 'useAtBooking': False, 'color': '#0b6e4f', 'terms': 'Not exchangeable for cash.'})
check('seller creates a customer gift card type', st == 200 and gt['values'] == [1000, 2000], (st, gt))
st, r = call('POST', '/gift-cards/issue', seller, {'typeId': gt['id'], 'value': 1500, 'holderName': 'Asha'})
check('a value not on offer is refused', st == 400, (st, r))
st, cards = call('POST', '/gift-cards/issue', seller, {'typeId': gt['id'], 'value': 1000, 'holderName': 'Asha Rao', 'holderEmail': 'asha.rao@example.com', 'holderPhone': '+91 90000 00941',
                                                       'message': 'Happy anniversary!', 'paidHow': 'UPI', 'paymentRef': 'UPI123',
                                                       'giverName': 'Ravi Rao', 'giverEmail': 'ravi.rao@example.com', 'giverPhone': '+91 90000 00943'})
c = cards[0] if st == 200 else {}
check('card issued at the counter: code, active, emailed', st == 200 and len(c['code']) == 14 and c['state'] == 'Active' and c['sentAt'] and c['soldVia'] == 'Counter', (st, cards))
st, pub = call('GET', f"/public/gift/{c['code']}")
check('card shows who gives it (giver)', c.get('giverName') == 'Ravi Rao' and c.get('giverEmail') == 'ravi.rao@example.com', c)
check('public card page without login', st == 200 and pub['balance'] == 1000 and pub['message'] == 'Happy anniversary!' and pub['giverName'] == 'Ravi Rao' and pub['issuer'] == 'Test Agency - Premium Plus API', (st, pub))
st, x = call('GET', f"/gift-cards/lookup?code={c['code'].replace('-', '').lower()}", seller)
check('look-up works with the code typed without dashes / in small letters', st == 200 and x['id'] == c['id'], (st, x))
st, x = call('GET', f"/gift-cards/lookup?code={c['code']}", buyer)
check('another agency can\'t use it', st == 403, (st, x))
st, x = call('POST', '/gift-cards/redeem', seller, {'code': c['code'], 'amount': 400, 'note': 'Ooty day tour'})
check('redeemed in part at the counter', st == 200 and x['balance'] == 600 and x['state'] == 'Part used' and len(x['uses']) == 1, (st, x))
st, x = call('POST', '/gift-cards/redeem', seller, {'code': c['code'], 'amount': 700})
check('more than the balance is refused', st == 400 and '600' in x['message'], (st, x))

# 2. Food coupon in bulk
st, ft = call('POST', '/gift-cards/types', seller, {'kind': 'FoodCoupon', 'title': 'Lunch coupon', 'unit': 'Uses', 'values': '5', 'currency': 'INR', 'validDays': 30, 'audience': 'Customers', 'useAtBooking': False})
check('food coupon type (5 meals)', st == 200 and ft['unit'] == 'Uses', (st, ft))
st, bulk = call('POST', '/gift-cards/issue', seller, {'typeId': ft['id'], 'value': 5, 'count': 3, 'paidHow': 'Bank transfer', 'batchRef': BATCH})
check('bulk: 3 coupons in one batch', st == 200 and len(bulk) == 3 and all(b['batchRef'] == BATCH and b['soldVia'] == 'Bulk' for b in bulk) and len({b['code'] for b in bulk}) == 3, (st, bulk))
st, x = call('POST', '/gift-cards/redeem', seller, {'code': bulk[0]['code'], 'amount': 1, 'note': 'Lunch'})
check('a meal used: 4 left', st == 200 and x['balance'] == 4, (st, x))
st, x = call('POST', '/gift-cards/redeem', seller, {'code': bulk[0]['code'], 'amount': 1.5})
check('part of a use is refused', st == 400, (st, x))
st, lst = call('GET', f'/gift-cards/cards?q={BATCH}', seller)
check('the batch is found by its reference', st == 200 and len(lst) == 3, (st, lst))

# 3. Supplier card for an agency, paying a booking
st, at = call('POST', '/gift-cards/types', seller, {'kind': 'GiftCard', 'title': 'Partner credit card', 'unit': 'Money', 'values': '50000', 'allowCustom': True, 'currency': 'INR', 'validDays': 90,
                                                    'audience': 'Agencies', 'useAtBooking': True})
check('agency card type (pays bookings)', st == 200 and at['useAtBooking'], (st, at))
st, picks = call('GET', '/gift-cards/agencies?q=Premium%20Plus', seller)
target = next((a for a in (picks or []) if a['agencyName'] == 'Test Agency - Premium Plus'), None)
check('agency search finds the buyer', st == 200 and target, (st, picks))
st, ac = call('POST', '/gift-cards/issue', seller, {'typeId': at['id'], 'value': 50000, 'holderAgencyId': target['id'], 'paidHow': 'Free / promotion'})
ac = ac[0] if st == 200 else {}
check('card given to the agency', st == 200 and ac['holderAgencyId'] == target['id'], (st, ac))
st, held = call('GET', '/gift-cards/held', buyer)
check('the agency holds it', st == 200 and any(h['id'] == ac['id'] for h in held), (st, held))
sid = None
for i in call('GET', '/inventory', seller)[1]:
    if i['status'] == 'Active' and i['title'].startswith('ALL') and i['bookingMode'] == 'RequestOnly' and not i['useRateCalendar'] and i['currency'] == 'INR' and i['category'] in ('Airline', 'Visa', 'Holidays', 'Activity', 'Hotel'):
        listing = i; break
st, usable = call('GET', f"/gift-cards/usable?sellerId={ac['issuerId']}&currency=INR", buyer)
check('usable with this supplier in INR', st == 200 and any(x['id'] == ac['id'] for x in usable), (st, usable))
day = max((listing.get('startDate') or '')[:10], (dt.date.today() + dt.timedelta(days=6)).isoformat())
body = {'inventoryId': listing['id'], 'quantity': 1, 'travelDate': day, 'customerName': 'Gift Test', 'customerPhone': '+919000000942', 'travellers': [{'name': 'Gift Test', 'age': 30, 'gender': 'Male'}], 'rate': None}
st, bk = call('POST', '/bookings', buyer, dict(body, payDirect=True, giftCardId=ac['id']))
paid = min(50000, bk['totalAmount']) if st == 200 else 0
check('the booking is paid with the card', st == 200 and bk['paidAmount'] == paid and (bk['paymentStatus'] == 'Paid') == (paid >= bk['totalAmount']), (st, bk if st != 200 else (bk['paidAmount'], bk['totalAmount'], bk['paymentStatus'])))
st, h2 = call('GET', f"/gift-cards/cards/{ac['id']}", buyer)
check('…the card balance went down, use shows the booking', st == 200 and h2['balance'] == 50000 - paid and h2['uses'][0]['bookingRef'] == bk['reference'], (st, h2))
st, x = call('GET', f"/gift-cards/usable?sellerId={ac['issuerId']}&currency=INR", basic)
check('another agency doesn\'t see the card', st == 200 and not any(y['id'] == ac['id'] for y in x), (st, x))
st, x = call('POST', f"/bookings/{bk['id']}/reject", seller, {'reason': 'No seats'})
st, r = call('POST', '/admin/gift-cards/run', admin)
st, h3 = call('GET', f"/gift-cards/cards/{ac['id']}", buyer)
check('declined booking: the amount is back on the card', h3['balance'] == 50000 and h3['uses'][0]['reversedAt'], (r, h3))

# 4. MP4 card into the wallet; Basic can't sell
st, mt = call('POST', '/admin/gift-cards/types', admin, {'kind': 'GiftCard', 'title': 'MP4 welcome credit', 'unit': 'Money', 'values': '500', 'currency': 'INR', 'validDays': 60})
check('MP4 card type (for agencies)', st == 200 and mt['audience'] == 'Agencies', (st, mt))
bid = next(a['id'] for a in call('GET', '/admin/gift-cards/agencies?q=Test%20Agency%20-%20Basic', admin)[1] if a['agencyName'] == 'Test Agency - Basic')
st, mc = call('POST', '/admin/gift-cards/issue', admin, {'typeId': mt['id'], 'value': 500, 'holderAgencyId': bid, 'paidHow': 'Free / promotion'})
mc = mc[0] if st == 200 else {}
check('MP4 gives Test Agency - Basic a card', st == 200 and mc['issuerId'] == 0, (st, mc))
w0 = call('GET', '/price-service', basic)[1]['walletBalance']
st, x = call('POST', f"/gift-cards/held/{mc['id']}/wallet", basic, {})
w1 = call('GET', '/price-service', basic)[1]['walletBalance']
check('…added to Wallet & Services', st == 200 and x['balance'] == 0 and abs(w1 - w0 - 500) < 0.01, (st, x, w0, w1))
st, x = call('POST', f"/gift-cards/held/{mc['id']}/wallet", basic, {})
check('…only once', st == 400, (st, x))
st, x = call('POST', '/gift-cards/types', basic, {'kind': 'GiftCard', 'title': 'x', 'unit': 'Money', 'values': '100', 'currency': 'INR', 'validDays': 30, 'audience': 'Customers'})
check('Basic plan can\'t sell cards', st == 403, (st, x))

# 5. Cancel, admin list
st, x = call('POST', f"/gift-cards/cards/{c['id']}/cancel", seller, {'reason': ''})
check('cancel needs a reason', st == 400, (st, x))
st, x = call('POST', f"/gift-cards/cards/{c['id']}/cancel", seller, {'reason': 'Refunded to the customer'})
check('cancelled', st == 200 and x['state'] == 'Cancelled', (st, x))
st, x = call('POST', '/gift-cards/redeem', seller, {'code': c['code'], 'amount': 10})
check('a cancelled card can\'t be used', st == 400 and 'cancelled' in x['message'], (st, x))
st, allc = call('GET', '/admin/gift-cards/all/cards', admin)
check('admin sees every card', st == 200 and {c['id'], ac['id'], mc['id']} <= {y['id'] for y in allc}, st)
st, ad = call('GET', '/addons', seller)
card = next((y for y in (ad or {}).get('items', []) if y['key'] == 'giftcards'), None) if isinstance(ad, dict) else None
check('My add-ons shows Gift cards & vouchers (on)', card and card['state'] == 'on', card)

call('POST', f"/gift-cards/cards/{ac['id']}/cancel", seller, {'reason': 'test done'})
for t in (gt, ft, at): call('PUT', f"/gift-cards/types/{t['id']}", seller, {**t, 'values': ','.join(str(v) for v in t['values']), 'active': False})
call('PUT', f"/admin/gift-cards/types/{mt['id']}", admin, {**mt, 'values': '500', 'active': False})
call('PUT', '/admin/gift-cards/settings', admin, S0)
print('\nFAILURES:', ', '.join(fails) if fails else 'none')
sys.exit(1 if fails else 0)
