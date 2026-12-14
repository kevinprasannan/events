"""Sign-up emails (owner, 28 Nov 2026: "when register need to send mail then only I will login ... when they approved some notification"):
a new agency gets "confirm your email" and can't log in before clicking it; on approval it gets the approval email (login, Log in button,
one-time "set or reset your password" link). Run on a normally started API in Development (the links come back as devLink there):
python tests/api/signupcheck.py
"""
import json, random, re, sys, time, urllib.parse, urllib.request as u, urllib.error
sys.stdout.reconfigure(encoding='utf-8')
B = 'http://127.0.0.1:5082/api'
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
def login(i, pw='Demo@1234'):
    return call('POST', '/auth/login', b={'identifier': i, 'password': pw})
def token_of(link, kind): return urllib.parse.unquote(link.split(f'/{kind}/', 1)[1]) if link and f'/{kind}/' in link else ''
def register(tag):
    n = random.randint(10_000_000, 99_999_999)
    email = f'signup.{tag}.{n}@example.com'
    st, r = call('POST', '/auth/register', b={'businessType': 'Agency', 'interest': {'wants': 'buy'}, 'title': 'Ms.', 'firstName': 'Signup', 'lastName': tag, 'agencyName': f'Signup {tag} Travels {n}', 'email': email,
        'phone': f'+91 9{n}1', 'password': 'Trip-Kochi-2026', 'city': 'Kochi', 'country': 'India', 'marketCode': 'IN', 'heardFrom': 'Other', 'heardFromText': 'test'})
    return st, r, email
admin = login('admin@eventgaruda.com', 'Admin@1234')[1]['token']
def uid(email): return next(x['id'] for x in call('GET', '/admin/users?q=' + email, admin)[1]['items'] if x['email'] == email)

st, s = call('GET', '/admin/signup-settings', admin)
check('admin: sign-up settings (confirm email on by default)', st == 200 and s['verifyEmail'] is True, (st, s))

# ---- 1. sign up → check your email → can't log in → confirm → log in ----
st, r, email = register('a')
check('sign-up: "Registration received, we sent a link" (202)', st == 202 and 'sent a link' in r['message'] and email in r['message'], (st, r))
st, r = login(email, 'Trip-Kochi-2026')
check('login before confirming is refused, says to confirm the email', st == 403 and 'confirm your email' in r['message'], (st, r))
users = call('GET', '/admin/users?q=' + email, admin)[1]['items']
check('admin Agents list shows "email not confirmed"', users and users[0]['emailUnconfirmed'] is True, users)
st, r = call('POST', '/auth/verify-email/resend', b={'identifier': email})
link = r.get('devLink')
check('"Send the link again": same answer for anyone, link sent', st == 200 and link and '/verify-email/' in link, (st, r))
st, r = call('POST', '/auth/verify-email/resend', b={'identifier': 'nobody.' + email})
check('resend for an unknown email: same answer, nothing sent', st == 200 and not r.get('devLink'), (st, r))
check('a wrong link is refused', call('POST', '/auth/verify-email', b={'token': 'abc'})[0] == 400)
st, r = call('POST', '/auth/verify-email', b={'token': token_of(link, 'verify-email')})
check('the link confirms the email; auto-approved = "you can log in now"', st == 200 and r['status'] == 'Active' and 'log in now' in r['message'], (st, r))
st, r = call('POST', '/auth/verify-email', b={'token': token_of(link, 'verify-email')})
check('clicking it again: still fine', st == 200 and r['already'] is True, (st, r))
st, r = login(email, 'Trip-Kochi-2026')
check('logs in after confirming', st == 200 and r.get('token'), (st, r))
tok = r['token']
notes = call('GET', '/notifications', tok)[1]
notes = notes.get('items', notes) if isinstance(notes, dict) else notes
types = [n['type'] for n in notes]
check('emails sent: "confirm your email", then "account approved"', 'account.verify' in types and 'account.approved' in types, types)
appr = next(n for n in notes if n['type'] == 'account.approved')
check('approval email: Log in button = /login?u=email, set-password link inside', appr['link'].startswith('/login?u=') and '/set-password/' in appr['message'], appr)

# ---- 2. set-password link from the approval email: once only ----
setpw = token_of(re.search(r'https?://\S+/set-password/\S+', appr['message']).group(0), 'set-password')
st, r = call('GET', '/auth/set-password/' + urllib.parse.quote(setpw))
check('set-password page: who it is for', st == 200 and r['email'] == email, (st, r))
st, r = call('POST', '/auth/set-password', b={'token': setpw, 'newPassword': 'short'})
check('weak password refused', st == 400, (st, r))
st, r = call('POST', '/auth/set-password', b={'token': setpw, 'newPassword': 'Backwaters-Boat-77'})
check('password set from the link', st == 200 and r['email'] == email, (st, r))
check('new password logs in, the old one no longer', login(email, 'Backwaters-Boat-77')[0] == 200 and login(email, 'Trip-Kochi-2026')[0] == 401)
check('the same link a second time is refused', call('POST', '/auth/set-password', b={'token': setpw, 'newPassword': 'Another-Pass-88'})[0] == 400)

# ---- 3. manual approval: confirm → still waiting → admin approves → approval email ----
st, r, email2 = register('b')
id2 = uid(email2)
call('PUT', f'/admin/users/{id2}', admin, {'status': 'Pending'})
st, r = call('POST', f'/admin/users/{id2}/signup-email', admin)
check('admin "Resend link" while unconfirmed', st == 200 and '/verify-email/' in (r.get('devLink') or ''), (st, r))
st, r = call('POST', '/auth/verify-email', b={'token': token_of(r['devLink'], 'verify-email')})
check('confirmed, waiting for approval: "our team will approve"', st == 200 and r['status'] == 'Pending' and 'approve' in r['message'], (st, r))
st, r = login(email2, 'Trip-Kochi-2026')
check('login while waiting for approval: "awaiting approval"', st == 403 and 'awaiting approval' in r['message'], (st, r))
st, r = call('PUT', f'/admin/users/{id2}', admin, {'status': 'Active'})
check('admin approves', st == 200 and r['status'] == 'Active', (st, r))
st, r = login(email2, 'Trip-Kochi-2026')
check('logs in after approval', st == 200, (st, r))
n2 = call('GET', '/notifications', r['token'])[1]; n2 = n2.get('items', n2) if isinstance(n2, dict) else n2
check('approval email sent on approve', any(n['type'] == 'account.approved' for n in n2), [n['type'] for n in n2])
st, r = call('POST', f'/admin/users/{id2}/signup-email', admin)
check('admin "Send login email" again (set-password link)', st == 200 and '/set-password/' in (r.get('devLink') or ''), (st, r))

print('(waiting a minute: the login rate limit)'); time.sleep(61)
# ---- 4. other ways: an OTP to the email proves it; admin "Mark confirmed"; the switch off ----
st, r, email3 = register('c')
st, o = call('POST', '/auth/otp/send', b={'identifier': email3, 'purpose': 'Login'})
st, r = call('POST', '/auth/otp/login', b={'identifier': email3, 'code': o.get('devCode') or '123456'})
check('login with an OTP sent to the email also confirms it', st == 200 and r.get('token'), (st, r))
st, r, email4 = register('d')
st, r = call('POST', f'/admin/users/{uid(email4)}/confirm-email', admin)
check('admin "Mark confirmed"', st == 200 and login(email4, 'Trip-Kochi-2026')[0] == 200, (st, r))
call('PUT', '/admin/signup-settings', admin, {'verifyEmail': False})
st, r, email5 = register('e')
check('switch off: sign-up logs in at once as before', st == 200 and r.get('token'), (st, r))
call('PUT', '/admin/signup-settings', admin, {'verifyEmail': True})
check('old accounts are never asked (demo buyer logs in)', login('buyer@eventgaruda.com')[0] == 200)

print('\n' + (f'{len(fails)} FAILED: ' + ', '.join(fails) if fails else 'ALL OK'))
sys.exit(1 if fails else 0)
