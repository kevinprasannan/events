"""Multilingual (29 Nov 2026): languages, screen texts from the build, website texts collected, AI drafts (simulated), reviewer edits,
listing texts translated on first view (private fields never), visitors' dictionary.
Start the API with Ai__Simulated=true (sample data, Development). Usage: python tests/api/i18ncheck.py   (M4T_API=http://127.0.0.1:5086 for another copy)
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
def login(i, pw='Demo@1234'): return call('POST', '/auth/login', body={'identifier': i, 'password': pw})[1]['token']

admin = login('admin@marketplace4travel.com', 'Admin@1234')
seller = login('test.premiumplusapi@test.m4t')

st, langs = call('GET', '/i18n/langs')
check('languages: Arabic (right to left), Chinese, Hindi', st == 200 and [l['code'] for l in langs] == ['ar', 'zh', 'hi'] and langs[0]['rtl'], langs)
check('unknown language → empty dictionary', call('GET', '/i18n/xx')[1]['t'] == {})

st, p = call('GET', '/admin/i18n?lang=ar&kind=ui', admin)
check('admin list: screen texts from the build', st == 200 and p['total'] > 50, (st, p and p['total']))
check('AI available (start the API with Ai__Simulated=true)', p['aiOn'], p.get('aiWhy'))
check('agency refused', call('GET', '/admin/i18n?lang=ar', seller)[0] == 403)

st, c = call('POST', '/admin/i18n/collect', admin, {'kind': 'page', 'texts': ['Book. Explore. Experience.', 'Test page text for i18n']})
check('website texts collected', st == 200)
check('collect only takes website texts', call('POST', '/admin/i18n/collect', admin, {'kind': 'ui', 'texts': ['x']})[0] == 400)

st, r = call('POST', '/admin/i18n/translate', admin, {'lang': 'ar', 'kind': 'page', 'max': 1000})
check('AI drafts for missing website texts', st == 200 and r['translated'] >= 2 and r['left'] == 0, r)
d = call('GET', '/i18n/ar')[1]['t']
check('visitors get the draft', d.get('Test page text for i18n') == '[ar] Test page text for i18n', d.get('Test page text for i18n'))

row = next(x for x in call('GET', '/admin/i18n?lang=ar&kind=page&q=Test%20page%20text', admin)[1]['items'])
check('script refused', call('PUT', f"/admin/i18n/{row['id']}", admin, {'text': '<script>x</script>', 'reviewed': True})[0] == 400)
st, e = call('PUT', f"/admin/i18n/{row['id']}", admin, {'text': 'نص صفحة تجريبي', 'reviewed': True})
check('reviewer corrects and marks reviewed', st == 200 and e['status'] == 'reviewed' and e['text'] == 'نص صفحة تجريبي', e)
check('dictionary updated at once', call('GET', '/i18n/ar')[1]['t'].get('Test page text for i18n') == 'نص صفحة تجريبي')
st, r2 = call('POST', '/admin/i18n/translate', admin, {'lang': 'ar', 'kind': 'page', 'max': 1000})
check('AI never overwrites a reviewed text', call('GET', '/i18n/ar')[1]['t'].get('Test page text for i18n') == 'نص صفحة تجريبي')

# listings: translated on first view, kept; private fields never
inv = [i for i in call('GET', '/inventory?status=Active', seller)[1] if not i.get('resale') and i['visibility'] == 'Marketplace']
lid = inv[0]['id']
st, lt = call('GET', f'/i18n/listing/{lid}?lang=zh')
check('listing texts translated on first view', st == 200 and lt.get(inv[0]['title']) == f"[zh] {inv[0]['title']}", (st, list(lt.items())[:2] if isinstance(lt, dict) else lt))
st, lt2 = call('GET', f'/i18n/listing/{lid}?lang=zh')
check('second view from the saved copy (same answer)', lt2 == lt)
check('listing rows listed for the reviewer', call('GET', '/admin/i18n?lang=zh&kind=listing', admin)[1]['total'] >= 1)
check('unknown listing → 404', call('GET', '/i18n/listing/99999999?lang=ar')[0] == 404)

print('\n' + (f'{len(fails)} FAILED: {", ".join(fails)}' if fails else 'ALL OK'))
sys.exit(1 if fails else 0)
