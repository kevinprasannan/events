"""Admin → Keys & Gateways: Super admin only, secrets never returned (last 4 only), screen values win over the server settings and fall back
when removed, Razorpay / Gemini key tests, the scanner on screen, and an agency's own Gemini key (admin switch, checked with Google).
Needs internet for the key tests (the fake keys must be refused). Run on fresh demo data: python tests/api/keycheck.py
"""
import json, sys, urllib.request as u, urllib.error
sys.stdout.reconfigure(encoding='utf-8')
B = 'http://127.0.0.1:5082/api'
fails = []


def call(m, p, t=None, b=None):
    r = u.Request(B + p, method=m, data=json.dumps(b).encode() if b is not None else None, headers={'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + t} if t else {})})
    try:
        with u.urlopen(r, timeout=60) as res:
            body = res.read()
            return res.status, (json.loads(body) if body else None)
    except urllib.error.HTTPError as e:
        body = e.read()
        try: return e.code, json.loads(body) if body else None
        except Exception: return e.code, body.decode()[:300]


def check(name, ok, info=None):
    print(('OK   ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {info}'))
    if not ok: fails.append(name)


def login(i, pw='Demo@1234'): return call('POST', '/auth/login', b={'identifier': i, 'password': pw})[1]['token']


admin = login('admin@eventgaruda.com', 'Admin@1234'); coastal = login('coastal@eventgaruda.com')
EMPTY = {k: None for k in ('paymentProvider', 'razorpayKeyId', 'razorpayKeySecret', 'razorpayWebhookSecret', 'paytmMid', 'paytmMerchantKey', 'paytmWebsite', 'paytmLive', 'ocrProvider', 'geminiApiKey', 'geminiModel')}

# ---------- Who may see it ----------
st, k = call('GET', '/admin/keys', admin)
check('Super admin sees the keys page (server settings: simulated gateway and scanner)', st == 200 and k['effectivePayments'] == 'Simulated' and k['paymentProvider']['source'] == 'server' and k['effectiveOcr'] == 'Simulated', k)
check('agents cannot open it', call('GET', '/admin/keys', coastal)[0] == 403, None)
call('POST', '/admin/team', admin, {'firstName': 'Fin', 'lastName': 'Ance', 'email': 'finance.keys@m4t.test', 'phone': '9876500099', 'password': 'Finance@123', 'role': 'Finance'})
fin = login('finance.keys@m4t.test', 'Finance@123')
st, r = call('GET', '/admin/keys', fin)
check('Finance admin cannot see keys (Super admin only)', st == 403, (st, r))

# ---------- Razorpay on screen ----------
st, r = call('PUT', '/admin/keys', admin, {**EMPTY, 'paymentProvider': 'Razorpay', 'razorpayKeyId': 'abc', 'razorpayKeySecret': 'x'})
check('a Razorpay Key ID must start with rzp_', st == 400, r)
st, r = call('PUT', '/admin/keys', admin, {**EMPTY, 'paymentProvider': 'Razorpay', 'razorpayKeyId': 'rzp_test_FAKE1234', 'razorpayKeySecret': 'secretvalue9876', 'razorpayWebhookSecret': 'hooksecret5555'})
check('keys saved on screen: Razorpay in force', st == 200 and r['effectivePayments'] == 'Razorpay' and r['razorpayKeyId']['value'] == 'rzp_test_FAKE1234' and r['razorpayKeySecret']['source'] == 'screen', r)
check('secrets never sent back, only the last 4', r['razorpayKeySecret']['value'] is None and r['razorpayKeySecret']['last4'] == '9876' and 'secretvalue9876' not in json.dumps(r), r['razorpayKeySecret'])
check('agents see the new gateway', call('GET', '/payments/config', coastal)[1]['provider'] == 'Razorpay', None)
st, t = call('POST', '/admin/keys/test/razorpay', admin, {'keyId': None, 'secret': None})
check('test: Razorpay refuses the fake keys', st == 200 and not t['ok'], t)
st, r = call('PUT', '/admin/keys', admin, {**EMPTY, 'razorpayWebhookSecret': None, 'razorpayKeyId': None})
check('saving without the secret keeps it', st == 200 and r['razorpayKeySecret']['last4'] == '9876', r['razorpayKeySecret'])
st, r = call('PUT', '/admin/keys', admin, {**EMPTY, 'paymentProvider': '', 'razorpayKeyId': '', 'razorpayKeySecret': '', 'razorpayWebhookSecret': ''})
check('removed from screen: back to the server settings', st == 200 and r['effectivePayments'] == 'Simulated' and r['paymentProvider']['source'] == 'server' and r['razorpayKeySecret']['source'] != 'screen', r)
st, r = call('PUT', '/admin/keys', admin, {**EMPTY, 'paymentProvider': 'Off'})
check('gateway switched off on screen', st == 200 and r['effectivePayments'] == '' and not call('GET', '/payments/config', coastal)[1]['enabled'], r)
call('PUT', '/admin/keys', admin, {**EMPTY, 'paymentProvider': ''})
check('screen value removed: gateway back', call('GET', '/payments/config', coastal)[1]['provider'] == 'Simulated', None)
st, r = call('PUT', '/admin/keys', fin, {**EMPTY, 'paymentProvider': 'Off'})
check('Finance admin cannot change keys', st == 403, st)

# ---------- Scanner key on screen ----------
st, r = call('PUT', '/admin/keys', admin, {**EMPTY, 'ocrProvider': 'Gemini', 'geminiApiKey': 'AIzaFAKEKEY000012345'})
check('Gemini key saved on screen: scanner engine Gemini', st == 200 and r['effectiveOcr'] == 'Gemini' and r['geminiApiKey']['last4'] == '2345' and r['geminiApiKey']['value'] is None, r)
st, t = call('POST', '/admin/keys/test/gemini', admin, {'keyId': None, 'secret': None})
check('test: Google refuses the fake key', st == 200 and not t['ok'], t)
call('PUT', '/admin/keys', admin, {**EMPTY, 'ocrProvider': '', 'geminiApiKey': ''})
check('removed: scanner back to the server settings', call('GET', '/admin/keys', admin)[1]['effectiveOcr'] == 'Simulated', None)

# ---------- Agency's own scanner key ----------
s = call('GET', '/admin/ocr/settings', admin)[1]['settings']
call('PUT', '/admin/ocr/settings', admin, {**s, 'enabled': True, 'allowOwnKey': False})
st, r = call('PUT', '/ocr/own-key', coastal, {'key': 'AIzaFAKEKEY000012345'})
check('own keys not allowed: refused', st == 400 and 'not allowed' in r['message'], r)
call('PUT', '/admin/ocr/settings', admin, {**s, 'enabled': True, 'allowOwnKey': True})
st, r = call('PUT', '/ocr/own-key', coastal, {'key': 'AIzaFAKEKEY000012345'})
check('own key checked with Google: a fake key is refused', st == 400 and 'Google' in r['message'], r)
st, sts = call('GET', '/ocr/status', coastal)
check('no own key: MP4 prices apply, own keys offered', not sts['ownKey'] and sts['allowOwnKey'], sts)
st, r = call('PUT', '/ocr/own-key', coastal, {'key': ''})
check('removing an own key works', st == 200, r)

print('\nFAILURES:', ', '.join(fails) if fails else 'none')
sys.exit(1 if fails else 0)
