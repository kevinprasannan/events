"""Admin login security (VAPT, 25 Nov 2026): two-step login for MP4 admins (Super admin switch, turned on only with a code that arrived),
password + code, an OTP alone refused for admins while on, agents unaffected; admin sessions 2 hours; security headers.
Run on a normally started API (Development: the master OTP 123456 stands in for the code): python tests/api/adminsecuritycheck.py
"""
import json, sys, base64, time, urllib.request as u, urllib.error
sys.stdout.reconfigure(encoding='utf-8')
B = 'http://localhost:5082/api'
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
def exp_hours(tok):
    p = tok.split('.')[1]; p += '=' * (-len(p) % 4)
    return (json.loads(base64.urlsafe_b64decode(p))['exp'] - time.time()) / 3600

ADMIN = {'identifier': 'admin@marketplace4travel.com', 'password': 'Admin@1234'}
st, r = call('POST', '/auth/login', b=ADMIN)
admin = r['token']
check('two-step login is off by default: password alone logs in', st == 200 and admin, (st, r))
check('admin sessions last 2 hours', 1.9 < exp_hours(admin) <= 2.01, exp_hours(admin))
agent = call('POST', '/auth/login', b={'identifier': 'coastal@demo.m4t', 'password': 'Demo@1234'})[1]['token']
check('agents keep the normal session (12 hours)', exp_hours(agent) > 11, exp_hours(agent))
st, v = call('GET', '/admin/security', admin)
check('admin sees the login security', st == 200 and v['twoFactor'] is False and v['adminSessionHours'] == 2 and v['idleMinutes'] == 30 and v['canChange'], v)
st, r = call('POST', '/admin/security/2fa', admin, {'enable': True, 'code': '000000'})
check('switching on needs a code that arrived (wrong code refused)', st == 400, (st, r))
st, r = call('POST', '/admin/security/2fa/code', admin)
check('a code is sent to the Super admin', st == 200 and 'Code sent' in r['message'], (st, r))
st, v = call('POST', '/admin/security/2fa', admin, {'enable': True, 'code': '123456'})
check('switched on with the code', st == 200 and v['twoFactor'] is True, (st, v))

st, r = call('POST', '/auth/login', b=ADMIN)
check('admin password now asks for the code (no session yet)', st == 200 and r.get('otpRequired') and r.get('challenge') and not r.get('token') and '•' in r.get('sentTo', ''), (st, r))
challenge = r.get('challenge')
st, r2 = call('POST', '/auth/login/2fa', b={'challenge': challenge, 'code': '999999'})
check('a wrong code is refused', st == 401, (st, r2))
st, r2 = call('POST', '/auth/login/2fa', b={'challenge': 'forged-ticket', 'code': '123456'})
check('a forged ticket is refused', st == 401, (st, r2))
st, r2 = call('POST', '/auth/login/2fa', b={'challenge': challenge, 'code': '123456'})
check('password + code logs the admin in', st == 200 and r2.get('token'), (st, r2))
admin = r2['token']
st, r = call('POST', '/auth/otp/login', b={'identifier': 'admin@marketplace4travel.com', 'code': '123456'})
check('an OTP alone is refused for admins while two-step is on', st == 403, (st, r))
st, r = call('POST', '/auth/login', b={'identifier': 'coastal@demo.m4t', 'password': 'Demo@1234'})
check('agents still log in with the password only', st == 200 and r.get('token'), (st, r))
st, r = call('POST', '/auth/login', b={'identifier': 'admin@marketplace4travel.com', 'password': 'wrong-pass'})
check('a wrong admin password never sends a code', st == 401, (st, r))
support = None
team = call('GET', '/admin/team', admin)[1]
check('agencies cannot read or change it', call('GET', '/admin/security', agent)[0] == 403 and call('POST', '/admin/security/2fa/code', agent)[0] == 403)

call('POST', '/admin/security/2fa/code', admin)
st, v = call('POST', '/admin/security/2fa', admin, {'enable': False, 'code': '123456'})
check('switched off again with a code', st == 200 and v['twoFactor'] is False, (st, v))
st, r = call('POST', '/auth/login', b=ADMIN)
check('password alone works again', st == 200 and r.get('token'), (st, r))
log = call('GET', '/admin/audit?category=Security', r['token'])
check('switching it is in the audit log', log[0] == 200 and 'security.admin2fa' in json.dumps(log[1]), log[0])

print('\n' + (f'{len(fails)} FAILED: ' + ', '.join(fails) if fails else 'ALL OK'))
sys.exit(1 if fails else 0)
