"""WhatsApp by NEXA (owner, 25 Nov 2026: a WhatsApp supplier "like an add-on, for login OTP and alert notifications, not anything more";
login codes by WhatsApp + email; agencies pick alert groups; MP4's number = free per plan then a price per message from the wallet, or the
agency's own NEXA key). Uses the NEXA stand-in tests/api/nexa_mock.py on 127.0.0.1:5099 (started by this test).
Run on a normally started API with demo data: python tests/api/whatsappcheck.py
"""
import json, sys, time, subprocess, datetime as dt, urllib.request as u, urllib.error, pathlib
sys.stdout.reconfigure(encoding='utf-8')
B = 'http://localhost:5082/api'; NEXA = 'http://127.0.0.1:5099'
fails = []
def call(m, p, t=None, b=None, base=B):
    h = {'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + t} if t else {})}
    r = u.Request(base + p, method=m, data=json.dumps(b).encode() if b is not None else None, headers=h)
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
def wait_for(pred, secs=8):
    for _ in range(secs * 4):
        v = pred()
        if v: return v
        time.sleep(0.25)
    return pred()

mock = subprocess.Popen([sys.executable, str(pathlib.Path(__file__).with_name('nexa_mock.py')), '5099'])
time.sleep(1)
try:
    admin = login('admin@marketplace4travel.com', 'Admin@1234')
    reqs = lambda: call('GET', '/_requests', base=NEXA)[1]
    ALL = ['Basic', 'BasicPlus', 'Premium', 'PremiumPlus', 'PremiumPlusApi']
    def settings(**kw):
        b = {'enabled': True, 'provider': 'Nexa', 'baseUrl': NEXA, 'apiKey': 'nxs_test_ok', 'language': 'en', 'otpOn': True, 'otpTemplate': 'login_otp', 'otpSms': False,
             'alertTemplate': 'mp4_alert', 'alertVars': 3, 'agenciesOn': True, 'plans': ALL, 'freePerPlan': {p: 1 for p in ALL}, 'pricePerMessage': 0.5}
        b.update(kw); return call('PUT', '/admin/whatsapp', admin, b)

    st, v = call('GET', '/admin/whatsapp', admin)
    check('off by default, NEXA the supplier', st == 200 and v['enabled'] is False and 'Nexa' in v['providers'], v)
    check('switching on needs the address and key', settings(baseUrl='', apiKey=None)[0] == 400)
    check('only https (or this machine) as the address', settings(baseUrl='http://nexa.example.com')[0] == 400)
    st, v = settings()
    check('admin: on, NEXA address, key stored (never shown)', st == 200 and v['enabled'] and v['keySet'] and 'nxs_test_ok' not in json.dumps(v), (st, v))

    # Login code by WhatsApp (+ email), the code in otpCode, number digits only with the country code
    call('POST', '/_reset', b={}, base=NEXA)
    call('POST', '/auth/otp/send', b={'identifier': 'coastal@demo.m4t', 'purpose': 'Login'})
    otp = wait_for(lambda: next((x for x in reqs() if x['body'].get('templateName') == 'login_otp'), None))
    check('login code goes to NEXA: OTP template, otpCode, no variables', otp and otp['body'].get('otpCode', '').isdigit() and 'variables' not in otp['body'], otp)
    check('NEXA call: X-Api-Key + JSON, number digits only with the country code', otp and otp['key'] == 'nxs_test_ok' and otp['contentType'].startswith('application/json')
          and otp['body']['toNumber'].isdigit() and otp['body']['toNumber'].startswith('91'), otp)
    st, r = call('POST', '/admin/whatsapp/test', admin, {'to': '+91 98450 11223', 'kind': 'alert'})
    check('admin test alert: sent, NEXA id shown', st == 200 and r['ok'] and 'NEXA id' in r['message'], (st, r))
    st, r = call('POST', '/admin/whatsapp/test', admin, {'to': '+91 98450 11429', 'kind': 'alert'})
    check('429 from NEXA: waited and sent again (no error)', st == 200 and r['ok'] and sum(1 for x in reqs() if x['body']['toNumber'].endswith('429')) == 2, (st, r))
    settings(alertTemplate='missing')
    st, r = call('POST', '/admin/whatsapp/test', admin, {'to': '+91 98450 11224', 'kind': 'alert'})
    check("NEXA's error code is shown (TEMPLATE_NOT_FOUND), not retried", st == 200 and not r['ok'] and 'TEMPLATE_NOT_FOUND' in r['message'] and sum(1 for x in reqs() if x['body']['toNumber'].endswith('11224')) == 1, (st, r))
    settings(apiKey='nxs_wrong')
    st, r = call('POST', '/admin/whatsapp/test', admin, {'to': '+91 98450 11225', 'kind': 'otp'})
    check('a wrong key: INVALID_API_KEY', st == 200 and not r['ok'] and 'INVALID_API_KEY' in r['message'], (st, r))
    settings()

    # Agency add-on on MP4's number: groups, 1 free a month, then ₹0.50 from the wallet
    ag = login('coastal@demo.m4t')
    st, w = call('GET', '/account/whatsapp', ag)
    check('agency: add-on available, off until switched on, free per plan shown', st == 200 and w['allowed'] and not w['on'] and w['freePerMonth'] == 1, w)
    check('a read-only staff login cannot change it', call('PUT', '/account/whatsapp', login('neha@staff.m4t'), {'on': True, 'mode': 'Mp4', 'groups': ['booking'], 'alertVars': 3})[0] == 403)
    st, w = call('PUT', '/account/whatsapp', ag, {'on': True, 'mode': 'Mp4', 'groups': ['booking'], 'phone': '+91 98110 00002', 'alertVars': 3})
    check('agency switches WhatsApp alerts on for bookings', st == 200 and w['on'] and w['groups'] == ['booking'], (st, w))
    call('POST', '/_reset', b={}, base=NEXA)
    globe = login('globe@demo.m4t')
    listing = next(i for i in call('GET', '/inventory', ag)[1] if i['status'] == 'Active' and i['bookingMode'] != 'Online' and not i.get('useRateCalendar') and i['category'] in ('Holidays', 'Activity', 'Sightseeing') and i['availableQuantity'] > 4)
    day = max(listing['startDate'][:10], (dt.date.today() + dt.timedelta(days=5)).isoformat())
    def book():
        return call('POST', '/bookings', globe, {'inventoryId': listing['id'], 'quantity': 1, 'travelDate': day, 'travellers': [{'name': 'Ravi'}], 'customerName': 'Ravi', 'customerPhone': '+91 90000 00001', 'notes': None, 'payDirect': True})
    st, b = book()
    alert = wait_for(lambda: next((x for x in reqs() if x['body'].get('templateName') == 'mp4_alert'), None))
    check('a booking request alert goes to the agency on WhatsApp (3 variables, no line breaks)', st == 200 and alert and set(alert['body']['variables']) == {'1', '2', '3'}
          and all('\n' not in v for v in alert['body']['variables'].values()) and alert['body']['toNumber'] == '919811000002', (st, alert))
    w = wait_for(lambda: (lambda x: x if x['usedThisMonth'] >= 1 else None)(call('GET', '/account/whatsapp', ag)[1]))
    check('first one is free (1 a month on this plan)', w and w['recent'][0]['free'] and w['recent'][0]['charged'] == 0, w and w['recent'][:2])
    acc_before = (call('GET', '/price-service', ag)[1] or {}).get('account', {}).get('walletBalance')
    book()
    w = wait_for(lambda: (lambda x: x if len([r for r in x['recent'] if r['purpose'] == 'alert']) >= 2 else None)(call('GET', '/account/whatsapp', ag)[1]))
    second = w and [r for r in w['recent'] if r['purpose'] == 'alert'][0]
    if acc_before and acc_before >= 0.5:
        check('after the free ones: ₹0.50 from the wallet', second and second['status'] == 'Sent' and second['charged'] == 0.5, second)
    else:
        check('after the free ones with an empty wallet: skipped (bell + email still go), nothing charged', second and second['status'] == 'Skipped' and second['errorCode'] == 'WALLET_EMPTY', second)
    n = len(reqs())
    call('POST', '/support/tickets', ag, {'subject': 'x', 'message': 'y'})  # a group the agency did not pick: no WhatsApp
    time.sleep(1.5)
    check('alerts of groups the agency did not pick are not sent on WhatsApp', len(reqs()) == n, len(reqs()) - n)

    # Own account: the agency's own NEXA key and template, no charge
    st, w = call('PUT', '/account/whatsapp', ag, {'on': True, 'mode': 'Own', 'groups': ['booking'], 'phone': '+91 98110 00002', 'provider': 'Nexa', 'baseUrl': '', 'apiKey': None, 'alertTemplate': 'coastal_alert', 'alertVars': 2})
    check('own account needs its address, key and template', st == 400, (st, w))
    st, w = call('PUT', '/account/whatsapp', ag, {'on': True, 'mode': 'Own', 'groups': ['booking'], 'phone': '+91 98110 00002', 'provider': 'Nexa', 'baseUrl': NEXA, 'apiKey': 'nxs_test_ok', 'alertTemplate': 'coastal_alert', 'alertVars': 2})
    check('agency saves its own NEXA account (key never shown)', st == 200 and w['mode'] == 'Own' and w['ownKeySet'] and 'nxs_test_ok' not in json.dumps(w), (st, w))
    book()
    own = wait_for(lambda: next((x for x in reqs() if x['body'].get('templateName') == 'coastal_alert'), None))
    check("alerts go from the agency's own account (its template, 2 variables)", own and set(own['body']['variables']) == {'1', '2'}, own)
    w = call('GET', '/account/whatsapp', ag)[1]
    check('own account: no charge', w['recent'][0]['via'] == 'Own' and w['recent'][0]['charged'] == 0, w['recent'][:1])
    st, r = call('POST', '/account/whatsapp/test', ag, {'to': '+91 98110 00002', 'kind': 'alert'})
    check('agency "Send me a test"', st == 200 and r['ok'], (st, r))
    log = call('GET', '/admin/whatsapp/log', admin)[1]
    check('admin log: OTP, alerts, tests, failures; numbers masked', len(log) >= 6 and all('•' in x['to'] for x in log) and {'otp', 'alert', 'test'} <= {x['purpose'] for x in log}, len(log))
    check('agencies cannot use the admin settings', call('GET', '/admin/whatsapp', ag)[0] == 403)

    settings(plans=['Basic'])
    st, w = call('GET', '/account/whatsapp', ag)
    check('a plan not included: the agency sees why', st == 200 and not w['allowed'] and w['whyNot'], w)
finally:
    call('PUT', '/account/whatsapp', login('coastal@demo.m4t'), {'on': False, 'mode': 'Mp4', 'groups': ['booking'], 'alertVars': 3})
    call('PUT', '/admin/whatsapp', login('admin@marketplace4travel.com', 'Admin@1234'), {'enabled': False, 'provider': 'Nexa', 'baseUrl': NEXA, 'apiKey': None, 'language': 'en', 'otpOn': True, 'otpTemplate': 'login_otp',
        'otpSms': False, 'alertTemplate': 'mp4_alert', 'alertVars': 3, 'agenciesOn': True, 'plans': ['Basic', 'BasicPlus', 'Premium', 'PremiumPlus', 'PremiumPlusApi'], 'freePerPlan': {}, 'pricePerMessage': 0.5})
    mock.terminate()

print('\n' + (f'{len(fails)} FAILED: ' + ', '.join(fails) if fails else 'ALL OK'))
sys.exit(1 if fails else 0)
