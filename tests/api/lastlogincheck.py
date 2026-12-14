"""Last login line (30 Nov 2026): the login before this one + failed attempts since, per person (owner / staff login separately).
Normal API with sample data (Development). Usage: python tests/api/lastlogincheck.py   (M4T_API=http://127.0.0.1:5086 for another copy)
"""
import json, os, sys, urllib.request, urllib.error
sys.stdout.reconfigure(encoding='utf-8')
API = os.environ.get('M4T_API', 'http://127.0.0.1:5082')
fails = []
def check(name, ok, info=None):
    print(('OK   ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {info}'))
    if not ok: fails.append(name)
def call(method, path, token=None, body=None):
    req = urllib.request.Request(API + '/api' + path, method=method, data=None if body is None else json.dumps(body).encode(), headers={'Content-Type': 'application/json'})
    if token: req.add_header('Authorization', 'Bearer ' + token)
    try:
        with urllib.request.urlopen(req) as r:
            t = r.read().decode(); return r.status, (json.loads(t) if t else None)
    except urllib.error.HTTPError as e:
        t = e.read().decode()
        try: return e.code, json.loads(t)
        except Exception: return e.code, t
def login(i, pw='Demo@1234'): return call('POST', '/auth/login', body={'identifier': i, 'password': pw})

check('needs a login', call('GET', '/account/last-login')[0] == 401)
st, a = login('globe@eventgaruda.com')
st2, first = call('GET', '/account/last-login', a['token'])
check('answers for a logged-in agency', st2 == 200, first)
check('wrong password is refused', login('globe@eventgaruda.com', 'Wrong@1234')[0] in (400, 401))
st, b = login('globe@eventgaruda.com')
st, ll = call('GET', '/account/last-login', b['token'])
check('shows the login before this one', st == 200 and ll['at'] and not ll['firstLogin'], ll)
check('counts the failed attempt since', ll['failedSince'] == 1, ll)
st, c = login('globe@eventgaruda.com')
ll2 = call('GET', '/account/last-login', c['token'])[1]
check('next login: no failed attempts since the last one', ll2['failedSince'] == 0 and ll2['at'] >= ll['at'], ll2)

# staff login: its own history, not the owner's
st, s1 = login('asha@eventgaruda.com')
st, s2 = login('asha@eventgaruda.com')
sl = call('GET', '/account/last-login', s2['token'])[1]
check('staff login sees its own last login', not sl['firstLogin'] and sl['failedSince'] == 0, sl)
st, adm = login('admin@eventgaruda.com', 'Admin@1234')
check('admins too', call('GET', '/account/last-login', adm['token'])[0] == 200)

print('\n' + (f'{len(fails)} FAILED: {", ".join(fails)}' if fails else 'ALL OK'))
sys.exit(1 if fails else 0)
