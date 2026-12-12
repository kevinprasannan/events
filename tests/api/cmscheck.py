"""Website CMS: built-in pages show the original until published; drafts (Super admin + Support), publish (Super admin only), history and
restore, discard, new pages in the menu, delete, no scripts, SEO title / description in the served HTML. Run on fresh demo data."""
import json, sys, datetime, urllib.request as u, urllib.error
sys.stdout.reconfigure(encoding='utf-8')
ROOT = 'http://127.0.0.1:5082'
B = ROOT + '/api'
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
def login(i, pw='Demo@1234'): return call('POST', '/auth/login', b={'identifier': i, 'password': pw})[1]['token']
def html(path):
    with u.urlopen(u.Request(ROOT + path, headers={'Accept': 'text/html'}), timeout=30) as r: return r.read().decode()

admin = login('admin@marketplace4travel.com', 'Admin@1234'); agent = login('skyline@demo.m4t')
uid = datetime.datetime.now().strftime('%H%M%S%f')[:8]
def member(role, n):
    st, m = call('POST', '/admin/team', admin, {'firstName': role, 'lastName': 'Cms', 'email': f'cms.{role.lower()}.{uid}@m4t.test', 'phone': f'8{n}{uid[:8]}', 'password': 'Admin@1234x', 'role': role})
    assert st == 200, (st, m)
    return login(f'cms.{role.lower()}.{uid}@m4t.test', 'Admin@1234x')
support = member('Support', 1); readonly = member('ReadOnly', 2)

rows = call('GET', '/admin/cms/pages', admin)[1]
check('page list: the 7 built-in pages + header/footer, all "Original"', {'home', 'about', 'contact', 'become-an-agent', 'terms', 'privacy', 'disclaimer', '_site'} <= {r['slug'] for r in rows}
      and all(r['status'] == 'Original' for r in rows if r['system']), [(r['slug'], r['status']) for r in rows])
st, p = call('GET', '/cms/page/about')
check('visitors: built-in page not published yet = original (no content sent)', st == 200 and p['content'] is None, p)
check('agencies can\'t open the editor', call('GET', '/admin/cms/pages', agent)[0] == 403)

about = {'title': 'About us', 'seo': {'title': 'About Marketplace4Travel', 'description': 'The B2B travel marketplace for agents.'},
         'blocks': [{'id': 'a1', 'type': 'text', 'title': 'About us', 'heading': 'page', 'body': 'We **connect** agents.\n\n- One\n- Two'}]}
st, d = call('PUT', '/admin/cms/pages/about/draft', support, {'content': about})
check('Support saves a draft', st == 200 and d['draft']['blocks'][0]['body'].startswith('We **connect**') and d['canPublish'] is False, (st, d))
check('the draft is not live yet', call('GET', '/cms/page/about')[1]['content'] is None)
check('admin preview sees the draft', call('GET', '/cms/page/about?preview=1', admin)[1]['content']['title'] == 'About us')
check('visitors asking for preview get the live page', call('GET', '/cms/page/about?preview=1')[1]['content'] is None)
st, e = call('POST', '/admin/cms/pages/about/publish', support)
check('Support cannot publish', st == 403, (st, e))
check('Read-only cannot save drafts', call('PUT', '/admin/cms/pages/about/draft', readonly, {'content': about})[0] == 403)
st, d = call('POST', '/admin/cms/pages/about/publish', admin)
check('Super admin publishes', st == 200 and d['publishedAt'] and d['publishedBy'], (st, d))
lp = call('GET', '/cms/page/about')[1]
check('visitors now get the published page', lp['content'] and lp['content']['blocks'][0]['id'] == 'a1', lp)
h = html('/about')
check('SEO: the served HTML has the page title and description', '<title>About Marketplace4Travel</title>' in h and 'The B2B travel marketplace for agents.' in h and 'og:title' in h, h[:400])
check('pages not published keep the normal HTML title', '<title>Marketplace4Travel</title>' in html('/terms'))

# Second version, history, restore, discard.
about2 = json.loads(json.dumps(about)); about2['blocks'][0]['title'] = 'About the marketplace'
call('PUT', '/admin/cms/pages/about/draft', admin, {'content': about2})
call('POST', '/admin/cms/pages/about/publish', admin)
vs = call('GET', '/admin/cms/pages/about/versions', admin)[1]
check('history keeps both published versions, newest first', len(vs) == 2 and vs[0]['id'] > vs[1]['id'], vs)
st, d = call('POST', f"/admin/cms/pages/about/versions/{vs[1]['id']}/restore", admin)
check('restore puts the older version into the draft (live unchanged until publish)', st == 200 and d['draft']['blocks'][0]['title'] == 'About us'
      and call('GET', '/cms/page/about')[1]['content']['blocks'][0]['title'] == 'About the marketplace', d and d['draft']['blocks'][0]['title'])
st, d = call('POST', '/admin/cms/pages/about/discard', admin)
check('discard goes back to the published copy', st == 200 and d['draft']['blocks'][0]['title'] == 'About the marketplace', d and d['draft'])
check('Support cannot restore', call('POST', f"/admin/cms/pages/about/versions/{vs[1]['id']}/restore", support)[0] == 403)

# Safety.
bad = {'title': 'x', 'blocks': [{'id': 'x', 'type': 'text', 'body': '[click](javascript:alert(1))'}]}
check('scripts are refused (javascript: links)', call('PUT', '/admin/cms/pages/about/draft', admin, {'content': bad})[0] == 400)
bad2 = {'title': 'x', 'blocks': [{'id': 'x', 'type': 'text', 'body': '<script>alert(1)</script>'}]}
check('scripts are refused (<script>)', call('PUT', '/admin/cms/pages/about/draft', admin, {'content': bad2})[0] == 400)
check('content must be an object', call('PUT', '/admin/cms/pages/about/draft', admin, {'content': [1, 2]})[0] == 400)

# New page in the menu.
st, e = call('POST', '/admin/cms/pages', admin, {'slug': 'About', 'title': 'x'})
check('new page: address must be small letters / numbers / dashes', st == 400, (st, e))
check('new page: can\'t take a built-in address', call('POST', '/admin/cms/pages', admin, {'slug': 'contact', 'title': 'x'})[0] == 400)
st, n = call('POST', '/admin/cms/pages', support, {'slug': f'group-tours-{uid}', 'title': 'Group tours'})
slug = f'group-tours-{uid}'
check('Support creates a page (draft only)', st == 200 and n['draft']['title'] == 'Group tours', (st, n))
check('a new page is not public until published', call('GET', f'/cms/page/{slug}')[0] == 404)
c = n['draft']; c['menu'] = {'show': True, 'label': 'Group tours', 'order': 1}
call('PUT', f'/admin/cms/pages/{slug}/draft', support, {'content': c})
call('POST', f'/admin/cms/pages/{slug}/publish', admin)
check('published page with "show in menu" is in the website menu', any(m['slug'] == slug and m['label'] == 'Group tours' for m in call('GET', '/cms/menu')[1]))
check('…and readable by visitors', call('GET', f'/cms/page/{slug}')[0] == 200)
check('built-in pages can\'t be deleted', call('DELETE', '/admin/cms/pages/about', admin)[0] == 400)
check('Support cannot delete', call('DELETE', f'/admin/cms/pages/{slug}', support)[0] == 403)
check('Super admin deletes the page', call('DELETE', f'/admin/cms/pages/{slug}', admin)[0] == 204 and call('GET', f'/cms/page/{slug}')[0] == 404
      and not any(m['slug'] == slug for m in call('GET', '/cms/menu')[1]))

# Header / footer.
site = {'phone': '9000011111', 'email': 'hello@example.com', 'whatsapp': '919000011111', 'announcement': 'New: series fares', 'headerLinks': [{'label': 'Search', 'link': '/search'}]}
call('PUT', '/admin/cms/pages/_site/draft', admin, {'content': site})
call('POST', '/admin/cms/pages/_site/publish', admin)
check('header / footer content is public once published', call('GET', '/cms/page/_site')[1]['content']['phone'] == '9000011111')

print('\n' + ('ALL OK' if not fails else f'{len(fails)} FAILED: {fails}'))
sys.exit(1 if fails else 0)
