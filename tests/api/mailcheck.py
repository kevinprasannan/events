"""Email & alerts (24 Nov 2026): admin email account (SMTP) + test, email on / off per alert type, extra admin alert recipients, delivery log,
agencies' own email (plans, owner only, test, fallback to MP4's email with the agency as reply-to), website order emails, and the agency is told
when admin takes a listing off sale or suspends it (reason required). Run on a normally started API with fresh demo data:
python tests/api/mailcheck.py
"""
import json, sys, time, urllib.request as u, urllib.error
sys.stdout.reconfigure(encoding='utf-8')
B = 'http://127.0.0.1:5082/api'
fails = []
def call(m, p, t=None, b=None):
    r = u.Request(B + p, method=m, data=json.dumps(b).encode() if b is not None else None, headers={'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + t} if t else {})})
    try:
        with u.urlopen(r, timeout=60) as res:
            body = res.read(); return res.status, json.loads(body) if body else None
    except urllib.error.HTTPError as e:
        body = e.read()
        try: return e.code, json.loads(body) if body else None
        except Exception: return e.code, body.decode()[:300]
def check(name, ok, info=None):
    print(('OK   ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {info}'))
    if not ok: fails.append(name)
def login(i, pw='Demo@1234'): return call('POST', '/auth/login', b={'identifier': i, 'password': pw})[1]['token']
def titles(t): n = call('GET', '/notifications', t)[1]; return [x.get('title', '') + ' ' + x.get('message', '') for x in (n.get('items', n) if isinstance(n, dict) else n)]
def log(failed=False): return call('GET', f'/admin/mail/log?failed={"true" if failed else "false"}', admin)[1]
def wait_for(pred, timeout=120):
    # Emails go through a queue; on a test server the sample data queues many at start, so wait for ours.
    end = time.time() + timeout
    while time.time() < end:
        if pred(): return True
        time.sleep(3)
    return False
for _ in range(60):  # let the sample data finish (the staff logins come last)
    if call('POST', '/auth/login', b={'identifier': 'karan@eventgaruda.com', 'password': 'Demo@1234'})[1].get('token'): break
    time.sleep(5)

admin = login('admin@eventgaruda.com', 'Admin@1234')
buyer, sky, himalaya, coastal = login('buyer@eventgaruda.com'), login('skyline@eventgaruda.com'), login('himalaya@eventgaruda.com'), login('coastal@eventgaruda.com')

# ---- Admin email account ----
st, v = call('GET', '/admin/mail', admin)
check('admin email screen: groups of alert types, nothing off, own email on for all plans', st == 200 and len(v['groups']) >= 10 and v['offGroups'] == [] and v['ownEnabled'] and len(v['ownPlans']) == 5, v)
base = {k: v[k] for k in ['enabled', 'host', 'port', 'useSsl', 'username', 'from', 'fromName', 'offGroups', 'adminRecipients', 'ownEnabled', 'ownPlans', 'ownBlocked']}
check('switched on without a server is refused', call('PUT', '/admin/mail', admin, {**base, 'enabled': True, 'host': '', 'password': None})[0] == 400)
check('a bad admin recipient is refused', call('PUT', '/admin/mail', admin, {**base, 'adminRecipients': ['not-an-email'], 'password': None})[0] == 400)
st, v2 = call('PUT', '/admin/mail', admin, {**base, 'enabled': True, 'host': '127.0.0.1', 'port': 1, 'useSsl': False, 'username': 'alerts', 'password': 'secret-pass', 'from': 'alerts@m4t.example', 'fromName': 'MP4'})
check('SMTP saved on screen (password kept, never shown)', st == 200 and v2['source'] == 'Saved on this screen' and v2['passwordSet'] and 'secret' not in json.dumps(v2), v2)
st, t = call('POST', '/admin/mail/test', admin, {'to': 'me@example.com'})
check('send test: the error is shown when the server is unreachable', st == 200 and t['ok'] is False and len(t['message']) > 5, t)
call('PUT', '/admin/mail', admin, {**base, 'enabled': False, 'host': '127.0.0.1', 'port': 1, 'useSsl': False, 'username': 'alerts', 'password': None, 'from': 'alerts@m4t.example', 'fromName': 'MP4'})
check('agencies cannot open the admin email screen', call('GET', '/admin/mail', buyer)[0] == 403)

# ---- Alerts by email: off per type; extra admin recipients ----
st, v = call('GET', '/admin/mail', admin)
base = {k: v[k] for k in ['enabled', 'host', 'port', 'useSsl', 'username', 'from', 'fromName', 'offGroups', 'adminRecipients', 'ownEnabled', 'ownPlans', 'ownBlocked']}
call('PUT', '/admin/mail', admin, {**base, 'offGroups': ['ticket'], 'adminRecipients': ['ops@m4t.example'], 'password': None})
st, rep = call('POST', '/ticket-reports', None, {'listingId': None, 'eventName': 'Mail check gala', 'reason': 'Other', 'details': 'Testing alert email', 'reporterName': 'QA', 'reporterEmail': 'qa@example.com', 'organisation': None})
call('PUT', '/admin/mail', admin, {**base, 'offGroups': [], 'adminRecipients': ['ops@m4t.example'], 'password': None})
call('POST', '/ticket-reports', None, {'listingId': None, 'eventName': 'Mail check gala 2', 'reason': 'Other', 'details': 'Testing again', 'reporterName': 'QA', 'reporterEmail': 'qa@example.com', 'organisation': None})
got = wait_for(lambda: any('ops@m4t.example' in x['title'] and 'Resale ticket reported' in x['title'] for x in log()))
check('switched back on: admins and the extra recipient get the email', got, [x['title'] for x in log()][:6])
# The first report (sent while ticket alerts were off) was queued before the second, so by now it would be in the log if it had been emailed.
check('alert type switched off: no email for it (the bell always gets alerts)', sum('Resale ticket reported' in x['title'] and 'ops@m4t.example' in x['title'] for x in log()) == 1)

# ---- Agency's own email ----
st, ev = call('GET', '/account/email', buyer)
check('agency email settings: allowed, not set, lists what goes from it', st == 200 and ev['allowed'] and not ev['set'] and len(ev['usedFor']) >= 3, ev)
check('incomplete settings are refused', call('PUT', '/account/email', buyer, {'enabled': True, 'host': '', 'port': 587, 'useSsl': True, 'username': 'x', 'password': 'p', 'fromAddress': 'x@y.z', 'fromName': None})[0] == 400)
st, ev = call('PUT', '/account/email', buyer, {'enabled': True, 'host': '127.0.0.1', 'port': 1, 'useSsl': False, 'username': 'bookings@wanderlust.example', 'password': 'app-pass', 'fromAddress': 'bookings@wanderlust.example', 'fromName': 'Wanderlust Holidays'})
check('the agency saves its own email (password never shown)', st == 200 and ev['set'] and ev['passwordSet'] and 'app-pass' not in json.dumps(ev), (st, ev))
st, t = call('POST', '/account/email/test', buyer, {'to': None})
check('agency test: the error is shown and kept', st == 200 and t['ok'] is False and call('GET', '/account/email', buyer)[1]['lastError'], t)

cat = call('GET', '/sites/wanderlust/catalog')[1]
for it in [x for x in cat if x['price'] > 0]:  # the first one that books on this data
    st, o = call('POST', '/sites/wanderlust/orders', None, {'inventoryId': it['id'], 'quantity': 1, 'travellers': [{'name': 'Lakshmi P'}], 'customerName': 'Lakshmi P', 'customerEmail': 'lakshmi@example.com', 'customerPhone': '9876500444'})
    if st == 200: break
wait_for(lambda: any('lakshmi@example.com' in x['title'] for x in call('GET', '/account/email/log', buyer)[1]))
mine = call('GET', '/account/email/log', buyer)[1]
hit = [x for x in mine if 'lakshmi@example.com' in x['title']]
check('website order: the traveller gets an email', st == 200 and len(hit) >= 1, [x['title'] for x in mine][:5])
check("...the agency's own email failed, so MP4 sent it on the agency's behalf (logged)", any("agency's email failed" in x['title'] for x in hit), [x['title'] for x in hit])

# Plans and owner-only
v = call('GET', '/admin/mail', admin)[1]
base = {k: v[k] for k in ['enabled', 'host', 'port', 'useSsl', 'username', 'from', 'fromName', 'offGroups', 'adminRecipients', 'ownEnabled', 'ownPlans', 'ownBlocked']}
call('PUT', '/admin/mail', admin, {**base, 'ownPlans': ['PremiumPlus', 'PremiumPlusApi'], 'password': None})
st, hv = call('GET', '/account/email', himalaya)
check('admin limits own email to plans: a Premium agency is not allowed', st == 200 and hv['allowed'] is False and hv['whyNot'], hv)
check('...and cannot save one', call('PUT', '/account/email', himalaya, {'enabled': True, 'host': 'smtp.example.com', 'port': 587, 'useSsl': True, 'username': 'a@b.c', 'password': 'p', 'fromAddress': 'a@b.c', 'fromName': None})[0] == 403)
call('PUT', '/admin/mail', admin, {**base, 'password': None})
for _ in range(60):
    karan = call('POST', '/auth/login', b={'identifier': 'karan@eventgaruda.com', 'password': 'Demo@1234'})[1].get('token')
    if karan: break
    time.sleep(5)
check('a staff login cannot change the email settings (owner only)', call('PUT', '/account/email', karan, {'enabled': True, 'host': 'smtp.example.com', 'port': 587, 'useSsl': True, 'username': 'a@b.c', 'password': 'p', 'fromAddress': 'a@b.c', 'fromName': None})[0] == 403)
check('admin sees agencies with their own email', any(r['agency'] for r in call('GET', '/admin/mail/agencies', admin)[1]))
call('DELETE', '/account/email', buyer)
check('the agency removes its own email', call('GET', '/account/email', buyer)[1]['set'] is False)

# ---- Admin takes a listing off sale / suspends an agency: the agency is told ----
inv = next(i for i in call('GET', '/inventory', coastal)[1] if i['status'] == 'Active')
check('pausing a listing needs a reason', call('PATCH', f"/admin/inventory/{inv['id']}/status", admin, {'status': 'Paused'})[0] == 400)
st, _ = call('PATCH', f"/admin/inventory/{inv['id']}/status", admin, {'status': 'Paused', 'reason': 'Photos break the content rules'})
check('paused with a reason: the seller is told why', st in (200, 204) and any('taken off sale' in x and 'Photos break the content rules' in x for x in titles(coastal)), titles(coastal)[:3])
call('PATCH', f"/admin/inventory/{inv['id']}/status", admin, {'status': 'Active'})
check('back on sale: the seller is told', any('back on sale' in x.lower() for x in titles(coastal)))
users = call('GET', '/admin/users?q=himalaya', admin)[1]
hid = (users.get('items', users) if isinstance(users, dict) else users)[0]['id']
check('suspending needs a reason', call('PUT', f'/admin/users/{hid}', admin, {'status': 'Suspended'})[0] == 400)
call('PUT', f'/admin/users/{hid}', admin, {'status': 'Suspended', 'reason': 'KYC documents expired'})
check('suspended: the agency gets the reason by email', wait_for(lambda: any('Your account is suspended' in x['title'] for x in log())))
call('PUT', f'/admin/users/{hid}', admin, {'status': 'Active', 'reason': None})
check('reactivated: the agency is told', any('active again' in x for x in titles(login('himalaya@eventgaruda.com'))))

print('\n' + ('ALL OK' if not fails else f'{len(fails)} FAILED: {fails}'))
sys.exit(1 if fails else 0)
