"""Subscriptions: day-based upgrade (unused days deducted), renewal, add-on credit, reminders, grace, expiry to Basic and restore. Fresh demo data (SQLite dev db)."""
import os
import json, sqlite3, sys, urllib.request as u, urllib.error
from datetime import datetime, timedelta, timezone
sys.stdout.reconfigure(encoding='utf-8')
B = 'http://localhost:5082/api'
DB = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'server', 'Marketplace4Travel.Api', 'marketplace4travel.dev.db')
fails = []
def call(m, p, t=None, b=None):
    h = {'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + t} if t else {})}
    r = u.Request(B + p, method=m, data=json.dumps(b).encode() if b is not None else None, headers=h)
    try:
        with u.urlopen(r, timeout=30) as res:
            body = res.read(); return res.status, (json.loads(body) if body else None)
    except urllib.error.HTTPError as e:
        body = e.read()
        try: return e.code, json.loads(body) if body else None
        except Exception: return e.code, body.decode()[:300]
def check(name, ok, info=None):
    print(('OK   ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {info}'))
    if not ok: fails.append(name)
def login(i, pw='Demo@1234'): return call('POST', '/auth/login', b={'identifier': i, 'password': pw})[1]['token']
def set_expiry(email, days):
    when = (datetime.now(timezone.utc) + timedelta(days=days)).strftime('%Y-%m-%d %H:%M:%S')
    db = sqlite3.connect(DB); db.execute('update Users set PlanExpiresAt=? where Email=?', (when, email)); db.commit(); db.close()
def pay(t, c):
    return call('POST', '/payments/verify', t, {'paymentId': c['paymentId'], 'orderId': c['orderId'], 'gatewayPaymentId': 'pay_sim_' + str(c['paymentId']), 'signature': 'simulated-success'})

admin = login('admin@eventgaruda.com', 'Admin@1234')
# These checks cover the offline plan request too: switch "plans online only" off for this run (paycheck.py tests the rule itself).
call('PUT', '/admin/payments/collection', admin, {'plansOnlineOnly': False, 'feesOnlineOnly': False, 'autoRenew': True, 'reminderDays': 3})
city = login('cityshows@eventgaruda.com')

# ---- day-based upgrade: Basic Plus (4,999/yr) with 200 days left -> Premium (9,999) ----
set_expiry('cityshows@eventgaruda.com', 200)
st, s = call('GET', '/subscriptions', city)
check('plan shown with expiry and days left', st == 200 and s['plan']['name'] == 'Basic Plus' and s['plan']['status'] == 'Active' and 199 <= s['plan']['daysLeft'] <= 200, s['plan'] if st == 200 else s)
q = next(x for x in s['quotes'] if x['tier'] == 'Premium')
expected = round(4999 * 200 / 365, 2)
check('upgrade quote: unused days of the old plan deducted', abs(q['credit'] - expected) < 15 and abs(q['payNow'] - (9999 - q['credit'])) < 0.01 and not q['isRenewal'], (q['credit'], expected, q['payNow']))
check('new plan runs one year from today', q['validUntil'][:10] == (datetime.now(timezone.utc) + timedelta(days=365)).strftime('%Y-%m-%d') or q['validUntil'][:10] == (datetime.now(timezone.utc) + timedelta(days=366)).strftime('%Y-%m-%d'), q['validUntil'])
r = next(x for x in s['quotes'] if x['tier'] == 'BasicPlus')
check('renewal quote: full price, starts when the current year ends', r['isRenewal'] and r['payNow'] == 4999 and r['credit'] == 0, r)
st, c = call('POST', '/payments/plan-checkout', city, {'plan': 'Premium'})
check('checkout charges only the difference', st == 200 and abs(c['amountMinor'] / 100 - q['payNow']) < 0.02, (st, c))
st, p = pay(city, c)
st, s2 = call('GET', '/subscriptions', city)
h = s2['history'][0]
check('upgraded: Premium for a year, history shows the deduction', s2['plan']['name'] == 'Premium' and 364 <= s2['plan']['daysLeft'] <= 366 and h['name'] == 'Premium' and abs(h['credit'] - q['credit']) < 0.02 and abs(h['paid'] - q['payNow']) < 0.02, (s2['plan'], h))

# ---- add-on credit: Wanderlust (Basic) has the portal add-on; Premium Plus includes the portal ----
buyer = login('buyer@eventgaruda.com')
st, sb = call('GET', '/subscriptions', buyer)
qp = next(x for x in sb['quotes'] if x['tier'] == 'PremiumPlus')
check('unused portal add-on days credited when the plan includes the portal', any('portal' in l['label'].lower() for l in qp['creditLines']) and qp['credit'] > 0, qp)
portal = next(a for a in sb['addOns'] if a['kind'] == 'Portal')
check('add-ons listed with their expiry', portal['status'] == 'Active' and portal['endsAt'], portal)

# ---- fully covered upgrade ----
st, prices = call('GET', '/admin/plan-prices', admin)
cheap = [{'tier': x['tier'], 'name': x['name'], 'amountPerYear': (100 if x['tier'] == 'PremiumPlus' else x['amountPerYear'])} for x in prices]
call('PUT', '/admin/plan-prices', admin, {'prices': cheap})
st, s3 = call('GET', '/subscriptions', city)
q3 = next(x for x in s3['quotes'] if x['tier'] == 'PremiumPlus')
check('credit can cover the whole price', q3['payNow'] == 0, q3)
st, r3 = call('POST', '/subscriptions/upgrade-with-credit', city, {'plan': 'PremiumPlus'})
check('upgrade with credit, no payment', st == 200 and r3['plan']['name'] == 'Premium Plus', r3 if st != 200 else r3['plan'])
call('PUT', '/admin/plan-prices', admin, {'prices': [{'tier': x['tier'], 'name': x['name'], 'amountPerYear': x['amountPerYear']} for x in prices]})

# ---- reminders, grace, expiry ----
st, g = call('GET', '/admin/subscriptions/settings', admin)
check('admin grace days setting', st == 200 and g['graceDays'] == 7, g)
sky = login('skyline@eventgaruda.com')
set_expiry('skyline@eventgaruda.com', 5)
call('POST', '/admin/subscriptions/run', admin)
st, n = call('GET', '/notifications?take=20', sky)
check('reminder before expiry', any('ends in' in x['title'] for x in n['items']), [x['title'] for x in n['items'][:4]])
coastal = login('coastal@eventgaruda.com')
set_expiry('coastal@eventgaruda.com', -2)
call('POST', '/admin/subscriptions/run', admin)
st, sc = call('GET', '/subscriptions', coastal)
check('expired: grace period, plan kept', sc['plan']['status'] == 'Grace' and sc['plan']['name'] == 'Premium Plus' and sc['plan']['graceEndsAt'], sc['plan'])
st, n = call('GET', '/notifications?take=20', coastal)
check('told the plan expired and the grace end date', any('expired' in x['title'].lower() for x in n['items']))
st, live_before = call('GET', '/inventory', coastal)
active_before = sum(1 for i in live_before if i['status'] in ('Active', 'SoldOut'))
set_expiry('coastal@eventgaruda.com', -10)
call('POST', '/admin/subscriptions/run', admin)
st, sc2 = call('GET', '/subscriptions', coastal)
st, inv = call('GET', '/inventory', coastal)
check('grace over: Basic, listings paused (not deleted)', sc2['plan']['name'] == 'Basic' and all(i['status'] in ('Paused', 'Draft', 'Expired') for i in inv) and len(inv) == len(live_before), (sc2['plan']['name'], [i['status'] for i in inv][:5]))
st, mk = call('GET', '/marketplace?category=Hotel', buyer)
check("paused listings hidden from buyers", not any(i['seller']['agencyName'] == 'Coastal Beach Festivals' for i in mk['items']))
st, c4 = call('POST', '/payments/plan-checkout', coastal, {'plan': 'PremiumPlus'})
check('after expiry: full price, no credit', st == 200 and c4['amountMinor'] == 1999900, c4)
pay(coastal, c4)
st, inv2 = call('GET', '/inventory', coastal)
st, sc3 = call('GET', '/subscriptions', coastal)
check('renewed: plan back and listings restored', sc3['plan']['name'] == 'Premium Plus' and sum(1 for i in inv2 if i['status'] in ('Active', 'SoldOut')) == active_before, (sc3['plan']['name'], active_before, [i['status'] for i in inv2][:5]))

# ---- offline plan request approved by admin ----
globe = login('globe@eventgaruda.com')
call('POST', '/account/plan-requests', globe, {'requestedPlan': 'BasicPlus', 'paymentMode': 'Offline', 'paymentReference': 'UTR998877', 'note': None})
st, reqs = call('GET', '/admin/plan-requests', admin)
pr = next(x for x in reqs if x['status'] == 'Pending')
call('POST', f"/admin/plan-requests/{pr['id']}/decide", admin, {'approve': True, 'note': 'ok'})
st, sg = call('GET', '/subscriptions', globe)
check('offline approval recorded as a subscription period', sg['plan']['name'] == 'Basic Plus' and sg['history'] and 'Offline' in sg['history'][0]['source'], sg['history'][:1])
print('\nFAILURES:', ', '.join(fails) if fails else 'none')
