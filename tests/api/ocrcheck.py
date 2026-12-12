"""Document scanner (OCR) add-on with controls: off by default, plans, free scans, wallet charge per successful scan, daily limit,
blocked agencies, only for visa applications / booking travellers, fake files refused (not charged), usage log.
Uses the simulated scanner (the test runner sets Ocr__Provider=Simulated): no call to Gemini.
Run on fresh demo data: python tests/api/ocrcheck.py
"""
import json, sys, urllib.request as u, urllib.error, uuid
sys.stdout.reconfigure(encoding='utf-8')
B = 'http://127.0.0.1:5082/api'
PNG = b'\x89PNG\r\n\x1a\n' + b'\x00' * 64
fails = []


def call(m, p, t=None, b=None, raw=None, ctype='application/json'):
    hd = {'Content-Type': ctype, **({'Authorization': 'Bearer ' + t} if t else {})}
    r = u.Request(B + p, method=m, data=raw if raw is not None else (json.dumps(b).encode() if b is not None else None), headers=hd)
    try:
        with u.urlopen(r, timeout=40) as res:
            body = res.read()
            return res.status, (json.loads(body) if body and 'json' in res.headers.get('Content-Type', '') else body)
    except urllib.error.HTTPError as e:
        body = e.read()
        try: return e.code, json.loads(body) if body else None
        except Exception: return e.code, body.decode()[:300]


def scan(t, doc='Passport', ctx='booking', app=None, content=PNG, name='p.png', ctype='image/png'):
    bnd = uuid.uuid4().hex
    fields = {'docType': doc, 'context': ctx, **({'applicationId': str(app)} if app else {})}
    body = b''.join(f'--{bnd}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode() for k, v in fields.items())
    body += f'--{bnd}\r\nContent-Disposition: form-data; name="file"; filename="{name}"\r\nContent-Type: {ctype}\r\n\r\n'.encode() + content + f'\r\n--{bnd}--\r\n'.encode()
    return call('POST', '/ocr/scan', t, raw=body, ctype=f'multipart/form-data; boundary={bnd}')


def check(name, ok, info=None):
    print(('OK   ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {info}'))
    if not ok: fails.append(name)


def login(i, pw='Demo@1234'): return call('POST', '/auth/login', b={'identifier': i, 'password': pw})[1]['token']
def me(t): m = call('GET', '/auth/me', t)[1]; return (m.get('user') or m)['id']


admin = login('admin@marketplace4travel.com', 'Admin@1234')
buyer = login('buyer@demo.m4t'); coastal = login('coastal@demo.m4t'); globe = login('globe@demo.m4t'); desert = login('desert@demo.m4t')

# ---------- Off by default ----------
st, s = call('GET', '/ocr/status', coastal)
check('scanner off by default (with the reason)', st == 200 and not s['available'] and 'not switched on' in s['reason'], s)
st, r = scan(coastal)
check('scan refused while off', st == 400, r)
st, cfg = call('GET', '/admin/ocr/settings', admin)
check('admin sees settings and the engine', st == 200 and cfg['provider'] == 'Simulated' and not cfg['settings']['enabled'], cfg)
settings = {**cfg['settings'], 'enabled': True, 'pricePerScan': 5}
st, r = call('PUT', '/admin/ocr/settings', admin, {**settings, 'pricePerScan': -1})
check('negative price refused', st == 400, r)
st, r = call('PUT', '/admin/ocr/settings', admin, settings)
check('admin switches the scanner on (price 5 / scan)', st == 200 and r['enabled'], r)

# ---------- Free scans (Premium Plus: 50 a month) ----------
st, s = call('GET', '/ocr/status', coastal)
check('Premium Plus agency: 50 free scans', s['available'] and s['freeLeft'] == 50, s)
st, r = scan(coastal, ctx='anything')
check('only for visa applications and booking travellers', st == 400, r)
st, r = scan(coastal)
check('passport read: name, number, nationality, birth, sex, expiry', st == 200 and r['fullName'] == 'RAVI KUMAR' and r['documentNumber'] == 'Z1234567' and r['nationality'] == 'IND'
      and r['dateOfBirth'] == '1988-04-12' and r['sex'] == 'M' and r['expiryDate'] and r['coveredBy'] == 'free' and not r['charged'], r)
st, r = scan(coastal, doc='PanCard')
check('PAN card read: number and father\'s name', st == 200 and r['documentNumber'] == 'ABCDE1234F' and r['fatherName'] == 'SURESH KUMAR', r)
check('free scans counted (48 left)', call('GET', '/ocr/status', coastal)[1]['freeLeft'] == 48, None)
st, r = scan(coastal, content=b'not an image')
check('fake image refused, not counted', st == 400 and call('GET', '/ocr/status', coastal)[1]['freeLeft'] == 48, r)

# ---------- Wallet charge (Basic: no free scans) ----------
st, s = call('GET', '/ocr/status', buyer)
check('Basic agency without wallet balance: not available, says top up', not s['available'] and 'wallet' in s['reason'].lower(), s)
call('POST', f'/admin/deals/accounts/{me(buyer)}/adjust', admin, {'amount': 12, 'note': 'Test top-up', 'payLaterLimit': None, 'clearLimit': False})
st, r = scan(buyer)
check('scan charged 5 from the wallet', st == 200 and r['charged'] and r['amount'] == 5 and r['coveredBy'] == 'wallet', r)
check('wallet now 7', call('GET', '/ocr/status', buyer)[1]['walletBalance'] == 7, None)
scan(buyer)
st, r = scan(buyer)
check('wallet too low for a third scan: refused', st == 400 and 'wallet' in r['message'].lower(), r)
st, use = call('GET', '/ocr/usage', buyer)
check('agency sees its scans and charges', st == 200 and len(use) == 2 and all(x['amount'] == 5 for x in use), use)

# ---------- Visa application context ----------
items = call('GET', '/marketplace?category=Visa&pageSize=60', globe)[1]['items']
uae = next(i for i in items if i['title'].startswith('UAE Tourist e-Visa | 30'))
st, b = call('POST', '/bookings', coastal, {'inventoryId': uae['id'], 'quantity': 1, 'travelDate': None, 'customerName': 'Ravi', 'customerPhone': None, 'notes': None, 'payDirect': True,
                                            'travellers': [{'name': 'Ravi Kumar'}], 'rate': {'optionId': 'visa', 'guided': False, 'extras': [], 'visa': {'adults': 1, 'children': 0, 'express': False}}})
app = call('GET', f"/bookings/{b['id']}/visa", coastal)[1]['applications'][0]['id']
st, r = scan(coastal, ctx='visa', app=app)
check('scan for a visa application the agency is on', st == 200 and r['documentNumber'], r)
st, r = scan(globe, ctx='visa', app=app)
check('another agency cannot scan on that application', st in (400, 404), r)
st, r = scan(coastal, ctx='visa', app=None)
check('visa scan needs the application', st == 404, r)

# ---------- Controls ----------
call('PUT', '/admin/ocr/settings', admin, {**settings, 'dailyLimit': 3})
st, r = scan(coastal)
check('daily limit reached (3 scans today)', st == 400 and 'Daily limit' in r['message'], r)
call('PUT', '/admin/ocr/settings', admin, {**settings, 'plans': {**settings['plans'], 'PremiumPlus': False}})
check('plan without the scanner refused', not call('GET', '/ocr/status', coastal)[1]['available'] and 'plan' in call('GET', '/ocr/status', coastal)[1]['reason'], None)
call('PUT', '/admin/ocr/settings', admin, {**settings, 'blockedAgencies': [me(desert)]})
st, s = call('GET', '/ocr/status', desert)
check('blocked agency refused', not s['available'] and 'blocked' in s['reason'], s)
st, all_ = call('GET', '/admin/ocr/usage', admin)
check('admin sees every scan (with agency, result, charge)', st == 200 and len(all_) == 5 and any(x['amount'] == 5 for x in all_), len(all_) if st == 200 else all_)
check('agents cannot open admin settings', call('GET', '/admin/ocr/settings', coastal)[0] == 403, None)

print('\nFAILURES:', ', '.join(fails) if fails else 'none')
sys.exit(1 if fails else 0)
