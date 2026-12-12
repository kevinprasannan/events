"""Monthly / yearly plans and the platform fee on every sale (paid by the seller, monthly bill, paid fees count toward the plan).
Run on fresh demo data with simulated payments: python tests/api/feecheck.py
"""
import json, sys, datetime as dt, urllib.request as u, urllib.error
sys.stdout.reconfigure(encoding='utf-8')
B = 'http://127.0.0.1:5082/api'
fails = []


def call(m, p, t=None, b=None):
    h = {'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + t} if t else {})}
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


def pay(t, path, body):
    st, c = call('POST', path, t, body)
    if st != 200: return st, c
    return call('POST', '/payments/verify', t, {'paymentId': c['paymentId'], 'orderId': c['orderId'], 'gatewayPaymentId': 'pay_sim_' + str(c['paymentId']), 'signature': 'simulated-success'})


admin = login('admin@marketplace4travel.com', 'Admin@1234')
# These checks cover the offline plan request too: switch "plans online only" off for this run (paycheck.py tests the rule itself).
call('PUT', '/admin/payments/collection', admin, {'plansOnlineOnly': False, 'feesOnlineOnly': False, 'autoRenew': True, 'reminderDays': 3})
coastal = login('coastal@demo.m4t'); buyer = login('buyer@demo.m4t'); globe = login('globe@demo.m4t'); skyline = login('skyline@demo.m4t')

# ---------- Plan prices: monthly + yearly ----------
st, plans = call('GET', '/plans')
bp = next(p for p in plans if p['tier'] == 'BasicPlus')
check('plans list monthly and yearly prices', bp['pricePerMonth'] == 499 and bp['pricePerYear'] == 4999, bp)
st, prices = call('GET', '/admin/plan-prices', admin)
check('admin plan prices include monthly', st == 200 and any(p['tier'] == 'Premium' and p['amountPerMonth'] == 999 for p in prices), prices)

# ---------- Monthly plan bought online ----------
st, p = pay(buyer, '/payments/plan-checkout', {'plan': 'BasicPlus', 'cycle': 'Monthly'})
check('monthly plan paid online (499)', st == 200 and p['status'] == 'Paid' and p['amount'] == 499, p)
st, subs = call('GET', '/subscriptions', buyer)
end = dt.datetime.fromisoformat(subs['plan']['endsAt'].replace('Z', '')[:19])
days = (end - dt.datetime.now(dt.UTC).replace(tzinfo=None)).days
check('monthly plan runs about one month', subs['plan']['name'] == 'Basic Plus' and 27 <= days <= 31 and subs['cycle'] == 'Monthly' and subs['plan']['priceUnit'] == 'month', (subs['plan'], days, subs['cycle']))
check('history shows the period as monthly', subs['history'][0]['cycle'] == 'Monthly', subs['history'][0])

# ---------- Offline plan request, monthly ----------
st, r = call('POST', '/account/plan-requests', globe, {'requestedPlan': 'Premium', 'paymentMode': 'Offline', 'paymentReference': 'UTR-M1', 'note': None, 'cycle': 'Monthly'})
check('offline monthly plan request', st == 200 and r['cycle'] == 'Monthly', r)
st, r2 = call('POST', f"/admin/plan-requests/{r['id']}/decide", admin, {'approve': True, 'note': None})
st, gs = call('GET', '/subscriptions', globe)
gend = dt.datetime.fromisoformat(gs['plan']['endsAt'].replace('Z', '')[:19])
check('approved monthly request: one month of Premium', gs['plan']['name'] == 'Premium' and 27 <= (gend - dt.datetime.now(dt.UTC).replace(tzinfo=None)).days <= 31, gs['plan'])
st, r = call('POST', '/account/plan-requests', buyer, {'requestedPlan': 'PremiumPlusApi', 'paymentMode': 'Offline', 'paymentReference': 'x', 'note': None, 'cycle': 'Monthly'})
check('monthly request allowed only when a monthly price is set (it is)', st == 200, r)

# ---------- Fee settings ----------
st, s = call('GET', '/admin/platform-fees/settings', admin)
check('demo: platform fees on', st == 200 and s['enabled'] and s['chargeFrom'], s)
rules = [
    {'plan': None, 'category': None, 'percent': 2, 'fixed': 0, 'min': 20, 'max': 2000},
    {'plan': 'PremiumPlus', 'category': None, 'percent': 1.5, 'fixed': 0, 'min': 20, 'max': None},
    {'plan': None, 'category': 'Airline', 'percent': 0, 'fixed': 75, 'min': None, 'max': None},
]
st, r = call('PUT', '/admin/platform-fees/settings', admin, {**s, 'rules': [{'plan': None, 'category': None, 'percent': 60, 'fixed': 0, 'min': None, 'max': None}]})
check('percent over 50 refused', st == 400, r)
st, r = call('PUT', '/admin/platform-fees/settings', admin, {**s, 'rules': [rules[0], rules[0]]})
check('duplicate rule refused', st == 400, r)
st, s2 = call('PUT', '/admin/platform-fees/settings', admin, {**s, 'rules': rules})
check('rules saved, charge-from kept', st == 200 and s2['chargeFrom'] == s['chargeFrom'] and len(s2['rules']) == 3, s2)
st, r = call('GET', '/admin/platform-fees/settings', coastal)
check('agents cannot read fee settings', st == 403, st)

# ---------- A sale: category rule beats plan rule ----------
st, mine = call('GET', '/inventory', coastal)
ek = next(i for i in mine if 'EK 511 (Coastal block)' in i['title'])


def sale(qty):
    st, b = call('POST', '/bookings', buyer, {'inventoryId': ek['id'], 'quantity': qty, 'travelDate': None, 'travellers': [{'name': 'Ravi Kumar'}],
                                              'customerName': 'Ravi Kumar', 'customerPhone': '9000000001', 'notes': None})
    assert st == 200, b
    if b['status'] == 'Pending':
        st, b = call('POST', f"/bookings/{b['id']}/confirm", coastal, {'note': None, 'supplierReference': 'PNR', 'ticketDetails': None, 'attachmentUrl': None})
        assert st == 200, b
    return b


b1 = sale(2)
st, sm = call('GET', '/platform-fees', coastal)
f1 = next((f for f in sm['recent'] if f['bookingId'] == b1['id']), None)
check('fee charged when the sale is confirmed', f1 is not None and f1['status'] == 'Pending', sm['recent'][:2])
check('airline rule (fixed 75) beats the plan rule', f1 and f1['amount'] == 75 and 'INR 75' in f1['basis'], f1)
check('summary: this month and to be billed', sm['thisMonth'] >= 75 and sm['unbilled'] >= 75 and 'Airline' in sm['ruleText'], (sm['thisMonth'], sm['unbilled'], sm['ruleText']))

# Plan rule (1.5%, min 20) once the airline rule is removed
st, s3 = call('PUT', '/admin/platform-fees/settings', admin, {**s2, 'rules': rules[:2]})
b2 = sale(1)
st, sm = call('GET', '/platform-fees', coastal)
f2 = next((f for f in sm['recent'] if f['bookingId'] == b2['id']), None)
expected = max(20, round(b2['totalAmount'] * 0.015, 2))
check('plan rule: 1.5% of the sale, min 20', f2 and abs(f2['amount'] - expected) < 0.01, (f2, expected, b2['totalAmount']))

# ---------- Cancelled before billing: fee reversed ----------
st, r = call('POST', f"/bookings/{b2['id']}/cancel", coastal, {'note': 'Flight change'})
check('seller cancels the sale', st == 200 and r['status'] == 'Cancelled', r)
st, sm = call('GET', '/platform-fees', coastal)
f2 = next(f for f in sm['recent'] if f['bookingId'] == b2['id'])
check('fee reversed on cancellation', f2['status'] == 'Reversed', f2)
unbilled = sm['unbilled']

# ---------- Monthly bill ----------
st, run = call('POST', '/admin/platform-fees/run?includeCurrentMonth=true', admin)
check('billing run makes bills', st == 200 and run['billsCreated'] >= 1, run)
st, sm = call('GET', '/platform-fees', coastal)
bill = sm['bills'][0]
check('Coastal bill = its unbilled fees, open, due date set', bill['status'] == 'Open' and abs(bill['amount'] - unbilled) < 0.01 and bill['dueAt'], (bill, unbilled))
check('fees now on the bill', all(f['status'] in ('Billed', 'Reversed') for f in sm['recent']), [f['status'] for f in sm['recent']])
st, other = call('GET', f"/platform-fees/bills/{bill['id']}", skyline)
check('another seller cannot open the bill', st == 404, st)
st, det = call('GET', f"/platform-fees/bills/{bill['id']}", coastal)
check('bill detail lists its fees', st == 200 and len(det['fees']) == bill['feeCount'], det and len(det['fees']))
st, ns = call('GET', '/notifications', coastal)
items = ns if isinstance(ns, list) else ns.get('items', [])
check('seller alerted about the bill', any(n['type'] == 'fees.bill' for n in items), [n['type'] for n in items][:5])

# ---------- Pay the bill online ----------
st, p = pay(coastal, '/payments/platform-bill-checkout', {'billId': bill['id']})
check('bill paid online', st == 200 and p['status'] == 'Paid' and abs(p['amount'] - bill['amount']) < 0.01, p)
st, sm = call('GET', '/platform-fees', coastal)
check('bill marked paid, fees paid', sm['bills'][0]['status'] == 'Paid' and all(f['status'] in ('Paid', 'Reversed') for f in sm['recent']), sm['bills'][0])
st, r = call('POST', '/payments/platform-bill-checkout', coastal, {'billId': bill['id']})
check('paid bill cannot be paid again', st == 400, r)

# ---------- Paid fees count toward the plan ----------
st, cs = call('GET', '/subscriptions', coastal)
mq = next(q for q in cs['quotes'] if q['tier'] == 'PremiumPlus' and q['cycle'] == 'Monthly')
yq = next(q for q in cs['quotes'] if q['tier'] == 'PremiumPlus' and q['cycle'] == 'Yearly')
check('monthly renewal: paid fees deducted', abs(mq['feeCredit'] - min(bill['amount'], 1999)) < 0.01 and abs(mq['payNow'] - (1999 - mq['feeCredit'])) < 0.01, mq)
check('yearly: not deducted (admin setting off)', yq['feeCredit'] == 0, yq)
check('credit shown on the plan panel', abs(cs['feeCreditAvailable'] - bill['amount']) < 0.01 or cs['cycle'] == 'Yearly', cs['feeCreditAvailable'])
st, p = pay(coastal, '/payments/plan-checkout', {'plan': 'PremiumPlus', 'cycle': 'Monthly'})
check('monthly renewal paid with the fee credit taken off', st == 200 and abs(p['amount'] - mq['payNow']) < 0.01, (p, mq['payNow']))
st, sm = call('GET', '/platform-fees', coastal)
check('fees marked as used for the plan', sm['redeemableCredit'] == 0 and any(f['redeemedAmount'] > 0 for f in sm['recent']), (sm['redeemableCredit'], [f['redeemedAmount'] for f in sm['recent']]))
st, cs = call('GET', '/subscriptions', coastal)
check('history records the fee credit', any(h['feeCredit'] > 0 and h['cycle'] == 'Monthly' for h in cs['history']), cs['history'][:2])

# Yearly redeem switched on by admin
st, s4 = call('PUT', '/admin/platform-fees/settings', admin, {**s3, 'redeemYearly': True})
check('admin can switch yearly redeem on', st == 200 and s4['redeemYearly'], s4)

# ---------- Admin: waive a bill ----------
b3 = sale(1)
st, run = call('POST', '/admin/platform-fees/run?includeCurrentMonth=true', admin)
st, ov = call('GET', '/admin/platform-fees', admin)
open_bill = next(b for b in ov['bills'] if b['seller'] == 'Coastal Holidays' and b['status'] == 'Open')
st, r = call('POST', f"/admin/platform-fees/bills/{open_bill['id']}/waive", admin, {'reference': None, 'note': None})
check('waive needs a reason', st == 400, r)
st, r = call('POST', f"/admin/platform-fees/bills/{open_bill['id']}/waive", admin, {'reference': None, 'note': 'Launch offer'})
check('admin waives the bill', st == 200 and r['status'] == 'Waived', r)
st, ov = call('GET', '/admin/platform-fees', admin)
check('admin overview lists sellers and bills', any(x['seller'] == 'Coastal Holidays' for x in ov['sellers']) and len(ov['bills']) >= 2, ov['sellers'][:3])
st, r = call('GET', '/admin/platform-fees', coastal)
check('agents cannot open the admin overview', st == 403, st)

# Sale confirmed before fees were switched on is not charged
st, sky = call('GET', '/platform-fees', skyline)
check('older sales not back-charged', all(f['chargedAt'] >= s['chargeFrom'][:19] for f in sky['recent']), [f['chargedAt'] for f in sky['recent']][:3])

print('\nFAILURES:', fails or 'none')
sys.exit(1 if fails else 0)
