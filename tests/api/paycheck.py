"""MP4 collects through its payment gateway: plans online only, platform-fee bills online only (admin switches), and plan auto-renew
(simulated Razorpay subscription: set up, confirm, renewal charged extends the plan, cancel).
Run on fresh demo data with simulated payments: python tests/api/paycheck.py
"""
import datetime as dt, json, sys, urllib.request as u, urllib.error
sys.stdout.reconfigure(encoding='utf-8')
B = 'http://127.0.0.1:5082/api'
fails = []


def call(m, p, t=None, b=None):
    hd = {'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + t} if t else {})}
    r = u.Request(B + p, method=m, data=json.dumps(b).encode() if b is not None else None, headers=hd)
    try:
        with u.urlopen(r, timeout=40) as res:
            body = res.read()
            return res.status, (json.loads(body) if body and 'json' in res.headers.get('Content-Type', '') else body)
    except urllib.error.HTTPError as e:
        body = e.read()
        try: return e.code, json.loads(body) if body else None
        except Exception: return e.code, body.decode()[:300]


def check(name, ok, info=None):
    print(('OK   ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {info}'))
    if not ok: fails.append(name)


def login(i, pw='Demo@1234'): return call('POST', '/auth/login', b={'identifier': i, 'password': pw})[1]['token']
def ends(t): return dt.datetime.fromisoformat(call('GET', '/subscriptions', t)[1]['plan']['endsAt'].replace('Z', '')[:19])


admin = login('admin@eventgaruda.com', 'Admin@1234')
globe = login('globe@eventgaruda.com'); coastal = login('coastal@eventgaruda.com'); buyer = login('buyer@eventgaruda.com'); sky = login('skyline@eventgaruda.com')

# ---------- Rules ----------
st, cfg = call('GET', '/payments/config', globe)
check('gateway on: plans and fees online only, auto-renew offered', st == 200 and cfg['enabled'] and cfg['plansOnlineOnly'] and cfg['feesOnlineOnly'] and cfg['autoRenew'], cfg)
st, s = call('GET', '/admin/payments/collection', admin)
check('admin sees the collection rules', st == 200 and s['plansOnlineOnly'] and s['feesOnlineOnly'], s)
REQ = {'requestedPlan': 'Premium', 'paymentMode': 'Offline', 'paymentReference': 'UTR-1', 'note': None, 'cycle': 'Yearly'}
st, r = call('POST', '/account/plan-requests', globe, REQ)
check('offline plan request refused (pay online)', st == 400 and 'online' in r['message'].lower(), r)
st, r = call('GET', '/admin/payments/collection', globe)
check('agents cannot read the admin rules', st == 403, st)
call('PUT', '/admin/payments/collection', admin, {**s, 'plansOnlineOnly': False})
st, r = call('POST', '/account/plan-requests', globe, REQ)
check('admin switches the rule off: offline request accepted', st == 200 and r['paymentMode'] == 'Offline', r)
call('PUT', '/admin/payments/collection', admin, s)
check('rule back on', call('GET', '/payments/config', globe)[1]['plansOnlineOnly'], None)
st, co = call('POST', '/payments/plan-checkout', buyer, {'plan': 'BasicPlus', 'cycle': 'Yearly'})
check('online plan checkout still works', st == 200 and co['provider'] == 'Simulated', co)

# ---------- Platform-fee bill: online only ----------
st, inv = call('GET', '/inventory', coastal)
ek = next(i for i in inv if 'EK 511 (Coastal block)' in i['title'])
st, b = call('POST', '/bookings', buyer, {'inventoryId': ek['id'], 'quantity': 1, 'travelDate': None, 'travellers': [{'name': 'Ravi'}], 'customerName': 'Ravi', 'customerPhone': None, 'notes': None})
call('POST', f"/bookings/{b['id']}/confirm", coastal, {'note': None, 'supplierReference': 'PNR', 'ticketDetails': None, 'attachmentUrl': None})
call('POST', '/admin/platform-fees/run?includeCurrentMonth=true', admin)
bills = call('GET', '/admin/platform-fees', admin)[1]['bills']
bill = next((x for x in bills if x['seller'] == 'Coastal Beach Festivals' and x['status'] in ('Open', 'Overdue')), None)
check('a platform-fee bill to collect', bill is not None, [(x['seller'], x['status']) for x in bills])
st, r = call('POST', f"/admin/platform-fees/bills/{bill['id']}/mark-paid", admin, {'reference': 'NEFT-9', 'note': None})
check('admin cannot mark a fee bill paid offline (online only)', st == 400 and 'gateway' in r['message'], r)
st, co = call('POST', '/payments/platform-bill-checkout', coastal, {'billId': bill['id']})
check('seller pays the bill online', st == 200 and co['provider'] == 'Simulated', co)
call('PUT', '/admin/payments/collection', admin, {**s, 'feesOnlineOnly': False})
st, r = call('POST', f"/admin/platform-fees/bills/{bill['id']}/mark-paid", admin, {'reference': 'NEFT-9', 'note': None})
check('rule off: admin can mark paid offline', st == 200, r)
call('PUT', '/admin/payments/collection', admin, s)

# ---------- Auto-renew ----------
st, cur = call('GET', '/payments/autorenew', sky)
check('no auto-renew yet', st == 200 and cur['current'] is None, cur)
st, r = call('POST', '/payments/autorenew/start', buyer)
check('Basic plan has nothing to renew', st == 400, r)
end0 = ends(sky)
st, sr = call('POST', '/payments/autorenew/start', sky)
check('auto-renew set up for the current plan (simulated subscription)', st == 200 and sr['subscriptionId'].startswith('sub_sim_') and sr['amount'] > 0, sr)
check('first renewal on the plan expiry', st == 200 and abs((dt.datetime.fromisoformat(sr['startsAt'].replace('Z', '')[:19]) - end0).total_seconds()) < 120, (sr.get('startsAt'), end0))
st, r = call('POST', '/payments/autorenew/confirm', sky, {'subscriptionId': sr['subscriptionId'], 'paymentId': None, 'signature': 'forged'})
check('mandate with a bad signature refused', st == 400, r)
st, r = call('POST', '/payments/autorenew/confirm', globe, {'subscriptionId': sr['subscriptionId'], 'paymentId': None, 'signature': 'simulated-success'})
check('another agency cannot confirm it', st == 404, st)
st, r = call('POST', '/payments/autorenew/confirm', sky, {'subscriptionId': sr['subscriptionId'], 'paymentId': None, 'signature': 'simulated-success'})
check('mandate confirmed: auto-renew active', st == 200 and r['current']['status'] == 'Active', r)
check('agency told', any(n['title'] == 'Auto-renew is on' for n in call('GET', '/notifications?take=20', sky)[1]['items']), None)
st, r = call('POST', '/payments/autorenew/start', sky)
check('cannot set it up twice', st == 400, r)
st, rows = call('GET', '/admin/payments/autorenewals', admin)
row = next((x for x in rows if x['agency'] == 'Skyline Live Events'), None)
check('admin sees it', row and row['status'] == 'Active', rows)
st, r = call('POST', f"/admin/payments/autorenewals/{row['id']}/simulate-charge", admin)
end1 = ends(sky)
check('renewal charged: plan extended by one cycle', st == 200 and 360 <= (end1 - end0).days <= 370, (end0, end1))
pays = call('GET', '/payments/mine', sky)[1]
check('renewal payment recorded as paid', any(p['status'] == 'Paid' and p['purpose'] == 'PlanUpgrade' for p in pays), [(p['purpose'], p['status']) for p in pays][:3])
check('charge counted', call('GET', '/payments/autorenew', sky)[1]['current']['charges'] == 1, None)
st, r = call('POST', '/payments/autorenew/cancel', sky)
check('agency turns auto-renew off', st == 200 and call('GET', '/payments/autorenew', sky)[1]['current'] is None, r)
st, r = call('POST', '/payments/autorenew/cancel', sky)
check('nothing to turn off twice', st == 400, r)
call('PUT', '/admin/payments/collection', admin, {**s, 'autoRenew': False})
check('admin switches auto-renew offer off', not call('GET', '/payments/config', sky)[1]['autoRenew'] and call('POST', '/payments/autorenew/start', sky)[0] == 400, None)

print('\nFAILURES:', ', '.join(fails) if fails else 'none')
sys.exit(1 if fails else 0)
