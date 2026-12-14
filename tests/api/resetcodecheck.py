# Password reset: a refused new password must not use up the reset code (owner, 8 Dec 2026: "Invalid or expired OTP"). Normal API, Development.
# Asks a reset code for a demo buyer, tries a too-common password (refused with the password message), then the same code with a good password.
# Usage: python tests/api/resetcodecheck.py [base, default http://localhost:5082]
import json, sys, urllib.request, urllib.error
B = (sys.argv[1] if len(sys.argv) > 1 else 'http://localhost:5082') + '/api'
fails = []
def check(n, ok, info=''):
    print(('OK   ' if ok else 'FAIL ') + n + ('' if ok else f'  -> {info}')); ok or fails.append(n)
def call(m, p, body=None):
    r = urllib.request.Request(B + p, method=m, data=json.dumps(body).encode() if body is not None else None, headers={'Content-Type': 'application/json'})
    try: return 200, json.load(urllib.request.urlopen(r))
    except urllib.error.HTTPError as e: return e.code, json.loads(e.read() or b'{}')
who = 'globe@eventgaruda.com'
_, sent = call('POST', '/auth/otp/send', {'identifier': who, 'purpose': 'ResetPassword'})
code = sent.get('devCode')
if not code: print('note: this server does not show the code (ExposeInResponse off), test skipped'); sys.exit(0)
st, r = call('POST', '/auth/password/reset', {'identifier': who, 'code': code, 'newPassword': 'Password@123'})
check('too-common password refused with the password message', st >= 400 and 'common' in r.get('message', ''), (st, r))
st, r = call('POST', '/auth/password/reset', {'identifier': who, 'code': code, 'newPassword': 'Demo@1234'})
check('the same code still works with a good password', st == 200, (st, r))
st, r = call('POST', '/auth/password/reset', {'identifier': who, 'code': code, 'newPassword': 'Demo@1234'})
check('the code is used up after a successful reset', st >= 400 and 'OTP' in r.get('message', ''), (st, r))
st, r = call('POST', '/auth/login', {'identifier': who, 'password': 'Demo@1234'})
check('login with the new password', st == 200, (st, r))
print(f'{len(fails)} FAILED' if fails else 'ALL OK'); sys.exit(1 if fails else 0)
