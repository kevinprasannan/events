"""What the public sees (events only): Full / Teaser / Off for events, set by admin. Teaser = the first few events, one show, no organiser,
seller, tickets left or trust; the rest counted; no booking. Off = visitors must log in. Agents always see everything.
Run on fresh demo data (bash tests/run-suites.sh publicviewcheck: PublicView__Default=Full).
"""
import datetime as dt, json, urllib.request as u, urllib.error
B = 'http://localhost:5082/api'
fails = []
def call(m, p, t=None, b=None):
    r = u.Request(B + p, method=m, data=json.dumps(b).encode() if b is not None else None,
                  headers={'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + t} if t else {})})
    try:
        with u.urlopen(r) as res:
            body = res.read()
            return res.status, (json.loads(body) if body else None)
    except urllib.error.HTTPError as e:
        body = e.read()
        try: return e.code, (json.loads(body) if body else None)
        except ValueError: return e.code, None
def check(name, ok, info=None):
    print(('OK   ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {info}'))
    if not ok: fails.append(name)
def login(i, pw='Demo@1234'):
    return call('POST', '/auth/login', b={'identifier': i, 'password': pw})[1]['token']

admin = login('admin@marketplace4travel.com', 'Admin@1234')
buyer = login('buyer@demo.m4t')

st, s0 = call('GET', '/admin/public-view', admin)
ev_row = next((c for c in s0['categories'] if c['category'] == 'Event'), None) if st == 200 else None
check('admin reads the settings: events on, the removed products always Off', ev_row and all(c['mode'] == 'Off' for c in s0['categories'] if c['category'] != 'Event'), s0)
st, _ = call('GET', '/admin/public-view', buyer)
check('agents cannot read admin settings', st == 403, st)
st, _ = call('PUT', '/admin/public-view', buyer, s0)
check('agents cannot change them', st == 403, st)

# ---- Full: visitors see every event ----
st, full = call('POST', '/public/search/events', None, {})
check('Full: public event search shows all 3 demo events with shows', st == 200 and len(full['events']) == 3 and not full.get('teaser') and all(e['shows'] for e in full['events']), (st, full))

# ---- Teaser ----
teaser = {'categories': [{'category': c['category'], 'mode': 'Teaser'} for c in s0['categories']], 'teaserResults': 2, 'dealsOnHome': 3}
st, s1 = call('PUT', '/admin/public-view', admin, teaser)
evm = next((c['mode'] for c in s1['categories'] if c['category'] == 'Event'), None) if st == 200 else None
check('admin sets Teaser, 2 results, 3 deals (removed products stay Off)', st == 200 and evm == 'Teaser' and s1['teaserResults'] == 2 and s1['dealsOnHome'] == 3
      and all(c['mode'] == 'Off' for c in s1['categories'] if c['category'] != 'Event'), s1)
st, v = call('GET', '/public/search/view')
check('visitors read the modes', st == 200 and any(c['category'] == 'Event' and c['mode'] == 'Teaser' for c in v['categories']), v)

st, te = call('POST', '/public/search/events', None, {})
es = te['events'] if st == 200 else []
check('Teaser: only 2 events, the rest counted', st == 200 and len(es) == 2 and te['teaser'] and te['more'] == 1, (st, te and {k: te.get(k) for k in ('teaser', 'more')}))
check('Teaser: no organiser, seller, tickets left or trust; one show', all(e['organiser'] is None and e['sellerName'] is None and e['sellerId'] is None and e['left'] == -1
      and len(e['shows']) <= 1 and all(x['left'] == -1 for x in e['shows']) for e in es), es)
check('Teaser: "from" price kept', all(e['from'] is not None for e in es), [e['from'] for e in es])
check('Teaser: cannot book', st == 200 and not te['canBook'])
st, ae = call('POST', '/search/events', buyer, {})
check('agents still see every event with the organiser', st == 200 and len(ae['events']) == 3 and all(e['sellerName'] for e in ae['events']) and not ae.get('teaser'), st)
st, deals = call('GET', '/deals/public?market=IN&take=12')
check('home page: at most 3 deals', st == 200 and len(deals['deals']) <= 3, len(deals['deals']) if st == 200 else st)

# ---- Off ----
off = dict(teaser, categories=[{'category': c['category'], 'mode': 'Off'} for c in s0['categories']])
call('PUT', '/admin/public-view', admin, off)
check('Off: public event search needs a login', call('POST', '/public/search/events', None, {})[0] == 401)
st, db = call('GET', '/deals/public?market=IN&category=Event')
check('Off: no event deals on the home page', st == 200 and db['deals'] == [], db)
st, _ = call('POST', '/search/events', buyer, {})
check('Off: agents still search events', st == 200, st)

# ---- back to Full ----
call('PUT', '/admin/public-view', admin, s0)
st, again = call('POST', '/public/search/events', None, {})
check('restored: full public event search again', st == 200 and len(again['events']) == len(full['events']) and not again.get('teaser'), st)

print('\nFAILURES:', ', '.join(fails) if fails else 'none')
