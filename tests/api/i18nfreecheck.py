"""Multilingual without cost (29 Nov 2026): when the AI can't translate, the free translator (LibreTranslate) does; settings, test button,
the disclaimer flag per language and the review state visitors receive. Starts the stand-in tests/api/libretranslate_mock.py on 127.0.0.1:5095.
Normal API with sample data (Development). Usage: python tests/api/i18nfreecheck.py   (M4T_API=http://127.0.0.1:5086 for another copy)
"""
import json, os, subprocess, sys, time, urllib.request, urllib.error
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
def login(i, pw='Demo@1234'): return call('POST', '/auth/login', body={'identifier': i, 'password': pw})[1]['token']

mock = subprocess.Popen([sys.executable, os.path.join(os.path.dirname(__file__), 'libretranslate_mock.py'), '5095'])
time.sleep(1)
try:
    admin = login('admin@marketplace4travel.com', 'Admin@1234')
    seller = login('test.premiumplusapi@test.m4t')
    # AI translation off, so the free translator is the only way
    ai = call('GET', '/admin/ai/settings', admin)[1]
    feats = [{**f, 'enabled': False} if f['key'] == 'translate' else f for f in ai['features']]
    call('PUT', '/admin/ai/settings', admin, {'features': feats, 'claudeKey': None, 'clearClaudeKey': False})

    st, s = call('GET', '/admin/i18n/settings', admin)
    check('settings: AI off shows why', st == 200 and not s['aiOn'] and s['aiWhy'], s)
    check('agency refused', call('GET', '/admin/i18n/settings', seller)[0] == 403)
    check('bad address refused', call('PUT', '/admin/i18n/settings', admin, {'autoFill': False, 'notice': {}, 'freeUrl': 'ftp://x', 'freeKey': None, 'clearFreeKey': False, 'freeOn': True})[0] == 400)
    st, s = call('PUT', '/admin/i18n/settings', admin, {'autoFill': False, 'notice': {'ar': True, 'zh': True, 'hi': False}, 'freeUrl': 'http://127.0.0.1:5095', 'freeKey': 'k-123', 'clearFreeKey': False, 'freeOn': True})
    check('admin saves the free translator (key kept secret)', st == 200 and s['freeUrl'] == 'http://127.0.0.1:5095' and s['freeKeySet'] and 'freeKeyProtected' not in s, s)
    st, r = call('POST', '/admin/i18n/settings/test?lang=ar', admin)
    check('Test: the free translator answers', st == 200 and '[lt-ar] Book now' in r['message'], r)

    call('POST', '/admin/i18n/collect', admin, {'kind': 'page', 'texts': ['Free translator check text']})
    st, r = call('POST', '/admin/i18n/translate', admin, {'lang': 'ar', 'kind': 'page', 'max': 1000})
    check('AI off → the free translator fills the drafts', st == 200 and r['translated'] >= 1 and not r['error'], r)
    st, r = call('POST', '/admin/i18n/translate', admin, {'lang': 'zh', 'kind': 'page', 'max': 1000})
    d = call('GET', '/i18n/zh')[1]
    check('Chinese: retried as "zh" for an older server', d['t'].get('Free translator check text') == '[lt-zh] Free translator check text', d['t'].get('Free translator check text'))
    rows = call('GET', '/admin/i18n?lang=ar&kind=page&q=Free%20translator%20check', admin)[1]['items']
    check('drafts are marked as from the free translator', rows and rows[0]['status'] == 'ai' and 'Free translator' in (rows[0]['updatedBy'] or ''), rows[:1])

    d = call('GET', '/i18n/ar')[1]
    check('visitors get translations, the not-reviewed list and the note flag', 'Free translator check text' in d['a'] and d['n'] is True, {k: (v if k == 'n' else len(v)) for k, v in d.items()})
    check('note switched off for Hindi', call('GET', '/i18n/hi')[1]['n'] is False)
    call('PUT', f"/admin/i18n/{rows[0]['id']}", admin, {'text': rows[0]['text'], 'reviewed': True})
    check('reviewed text leaves the not-reviewed list', 'Free translator check text' not in call('GET', '/i18n/ar')[1]['a'])

    inv = [i for i in call('GET', '/inventory?status=Active', seller)[1] if not i.get('resale') and i['visibility'] == 'Marketplace']
    st, lt = call('GET', f"/i18n/listing/{inv[-1]['id']}?lang=hi")
    check('listing translated by the free translator too', st == 200 and any(v.startswith('[lt-hi]') for v in lt.values()), (st, list(lt.values())[:1] if isinstance(lt, dict) else lt))

    # back to normal
    call('PUT', '/admin/i18n/settings', admin, {'autoFill': True, 'notice': {'ar': True, 'zh': True, 'hi': True}, 'freeUrl': None, 'freeKey': None, 'clearFreeKey': True, 'freeOn': True})
    feats = [{**f, 'enabled': True} if f['key'] == 'translate' else f for f in feats]
    call('PUT', '/admin/ai/settings', admin, {'features': feats, 'claudeKey': None, 'clearClaudeKey': False})
finally:
    mock.terminate()

print('\n' + (f'{len(fails)} FAILED: {", ".join(fails)}' if fails else 'ALL OK'))
sys.exit(1 if fails else 0)
