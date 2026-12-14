"""Wallet & Services billing (the price checks went with the price APIs): admin credit, pay later + its limit, featured placement
(prepaid / pay later, first in public deals), bill paid online, wallet top-up, subscription from the wallet.
Run on fresh demo data: python tests/api/billingcheck.py
"""
import evkit as ev
import json, time, urllib.request as u, urllib.error
B = 'http://localhost:5082/api'
fails = []
def call(m, p, t=None, b=None):
    r = u.Request(B + p, method=m, data=json.dumps(b).encode() if b is not None else None,
                  headers={'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + t} if t else {})})
    try:
        with u.urlopen(r) as res:
            body = res.read()
            return res.status, (json.loads(body) if body else None)
    except urllib.error.HTTPError as e:
        body = e.read()
        try: return e.code, json.loads(body) if body else None
        except Exception: return e.code, body.decode()[:300]
def check(name, ok, info=None):
    print(('OK   ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {info}'))
    if not ok: fails.append(name)
def login(i, pw='Demo@1234'):
    return call('POST', '/auth/login', b={'identifier': i, 'password': pw})[1]['token']
def pay(t, endpoint, body):
    st, c = call('POST', endpoint, t, body)
    assert st == 200, (st, c)
    st, p = call('POST', '/payments/verify', t, {'paymentId': c['paymentId'], 'orderId': c['orderId'], 'gatewayPaymentId': 'pay_sim_' + str(c['paymentId']), 'signature': 'simulated-success'})
    return st, p

admin = login('admin@eventgaruda.com', 'Admin@1234')
coastal = login('coastal@eventgaruda.com')
st, bs = call('GET', '/admin/deals/billing', admin)
check('billing settings', st == 200 and bs['enabled'], (st, bs))
fest = next(i for i in call('GET', '/inventory', coastal)[1] if i['title'].startswith(ev.FEST))

call('GET', '/price-service', coastal)   # the wallet account is made on first use
cid = call('GET', '/auth/me', coastal)[1]['id']
st, r = call('POST', f'/admin/deals/accounts/{cid}/adjust', admin, {'amount': 100, 'note': 'Welcome credit'})
ps = call('GET', '/price-service', coastal)[1]
check('admin credits ₹100 to the wallet', st == 200 and abs(ps['walletBalance'] - 100) < 0.01, (st, r, ps.get('walletBalance')))

st, r = call('PUT', '/price-service/method', coastal, {'method': 'PayLater'})
check('seller picks pay later', st == 200, (st, r))
st, r = call('POST', f"/inventory/{fest['id']}/feature", coastal, {'payWith': 'PayLater'})
ps = call('GET', '/price-service', coastal)[1]
check(f"featured placement on the bill (₹{bs['featuredPayLater']:.0f})", st == 200 and abs(ps['outstanding'] - bs['featuredPayLater']) < 0.01 and abs(ps['walletBalance'] - 100) < 0.01, (st, r, ps['outstanding']))
st, pub = call('GET', '/deals/public?market=IN')
check('the featured event comes first in public deals', st == 200 and pub['deals'] and pub['deals'][0]['id'] == fest['id'] and pub['deals'][0]['isFeatured'], pub and pub.get('deals', [])[:1])

st, p = pay(coastal, '/payments/bill-checkout', {'amount': 0})
ps = call('GET', '/price-service', coastal)[1]
check('bill paid online -> outstanding 0', st == 200 and ps['outstanding'] == 0, (st, p, ps['outstanding']))

st, p = pay(coastal, '/payments/wallet-checkout', {'amount': 500})
ps = call('GET', '/price-service', coastal)[1]
check('wallet top-up ₹500', st == 200 and abs(ps['walletBalance'] - 600) < 0.01, ps['walletBalance'])
st, r = call('POST', '/price-service/subscribe', coastal, {'payWith': 'Prepaid'})
ps = call('GET', '/price-service', coastal)[1]
check(f"subscription from the wallet (₹{bs['subscriptionFee']:.0f})", st == 200 and ps['method'] == 'Subscription' and abs(ps['walletBalance'] - (600 - bs['subscriptionFee'])) < 0.01, (r, ps['method'], ps['walletBalance']))

# pay-later limit
st, r = call('POST', f'/admin/deals/accounts/{cid}/adjust', admin, {'amount': 0, 'payLaterLimit': 4})
call('PUT', '/price-service/method', coastal, {'method': 'PayLater'})
st, r = call('POST', f"/inventory/{fest['id']}/feature", coastal, {'payWith': 'PayLater'})
check('pay-later limit enforced', st == 400 and 'limit' in r['message'], (st, r))
print('\nFAILURES:', ', '.join(fails) if fails else 'none')
