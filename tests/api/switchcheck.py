"""Switch to agency: Super admin acts as an agency; actions are logged under the admin. Run on fresh demo data."""
import json, sys, urllib.request as u, urllib.error
sys.stdout.reconfigure(encoding='utf-8')
B = 'http://localhost:5082/api'
fails = []
def call(m, p, t=None, b=None):
    h = {'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + t} if t else {})}
    r = u.Request(B + p, method=m, data=json.dumps(b).encode() if b is not None else None, headers=h)
    try:
        with u.urlopen(r, timeout=30) as res:
            body = res.read(); return res.status, (json.loads(body) if body else None)
    except urllib.error.HTTPError as e:
        body = e.read()
        try: return e.code, json.loads(body) if body else None
        except Exception: return e.code, body.decode()[:300]
def check(name, ok, info=None):
    print(('OK   ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {info}'))
    if not ok: fails.append(name)
def login(i, pw='Demo@1234'): return call('POST', '/auth/login', b={'identifier': i, 'password': pw})[1]['token']
admin = login('admin@eventgaruda.com', 'Admin@1234')
st, ags = call('GET', '/admin/switch/agencies', admin)
check('Super admin lists agencies with plans', st == 200 and len({a['plan'] for a in ags}) >= 4, ags[:2] if st == 200 else ags)
coastal = next(a for a in ags if a['agencyName'] == 'Coastal Beach Festivals')
st, r = call('POST', f"/admin/switch/{coastal['id']}", admin)
check('switch returns an agency session', st == 200 and r['user']['agencyName'] == 'Coastal Beach Festivals' and r['user']['actingAdmin'], r)
t = r['token']
st, me = call('GET', '/auth/me', t)
check('app knows an admin is acting', me['agencyName'] == 'Coastal Beach Festivals' and me['actingAdmin'] == 'Platform Admin' or (me['actingAdmin'] or '') != '', me.get('actingAdmin'))
st, inv = call('GET', '/inventory', t)
check('sees the agency\'s own listings', st == 200 and len(inv) > 0)
st, full = call('GET', f"/inventory/{inv[0]['id']}", t)
keys = ('category','title','description','origin','destination','startDate','endDate','totalQuantity','unit','currency','netPrice','visibility','bookingMode','apiDistribution','status','attributes','images','inclusions','exclusions','cancellationPolicy','terms','gstPercent','agentMarkupType','agentMarkup','handshakeMarkupType','handshakeMarkup','openMarkupType','openMarkup','allMarkets','markets','allowResale','advertiseDeal','allowPartnerChannels')
body = {k: full[k] for k in keys}; body['selectedAgentIds'] = []
call('PUT', f"/inventory/{inv[0]['id']}", t, {**body, 'title': full['title'] + ' (edited)'})
st, log = call('GET', '/admin/audit?category=Change', admin)
row = next((x for x in log['items'] if x['entityType'] == 'Inventory'), None)
check('action logged under the admin (as the agency)', row and row['actorRole'] == 'Admin' and '(as Coastal Beach Festivals)' in (row['actorName'] or ''), row and (row['actorName'], row['actorRole']))
st, sec = call('GET', '/admin/audit?category=Security', admin)
check('the switch itself is logged', any(x['action'] == 'admin.switch' for x in sec['items']))
call('POST', '/admin/team', admin, {'firstName': 'Sam', 'lastName': 'Support', 'email': 'sam@m4t.example', 'phone': '9811100077', 'password': 'Sam@12345', 'role': 'Support'})
sup = login('sam@m4t.example', 'Sam@12345')
check('Support admins cannot switch', call('POST', f"/admin/switch/{coastal['id']}", sup)[0] == 403 and call('GET', '/admin/switch/agencies', sup)[0] == 403)
check('agencies cannot switch', call('POST', f"/admin/switch/{coastal['id']}", t)[0] == 403)
check('cannot switch to an admin account', call('POST', '/admin/switch/1', admin)[0] == 404)
print('\nFAILURES:', ', '.join(fails) if fails else 'none')
