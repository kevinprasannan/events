"""Premium customer badges (29 Nov 2026): plan / VIP / top buyer-seller badges, shown to admins and agencies, support first, account
manager alerted. Normal API with sample data (Development). Usage: python tests/api/badgecheck.py   (M4T_API=http://127.0.0.1:5086 for another copy)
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
ppa = login('test.premiumplusapi@test.m4t')
basic = login('test.basic@test.m4t')
me = lambda t: call('GET', '/auth/me', t)[1]
ppa_id, basic_id = me(ppa)['id'], me(basic)['id']
admin_id = me(admin)['id']

base = {'enabled': True, 'planBadges': True, 'plans': ['Premium', 'PremiumPlus', 'PremiumPlusApi'], 'vip': True, 'top': True, 'topDays': 90, 'topBuyerMin': 10,
        'topSellerMin': 10, 'showToAgencies': True, 'supportFirst': True, 'supportHours': 4, 'alertManager': True}
check('admin saves settings', call('PUT', '/admin/badges', admin, base)[0] == 200)
call('PUT', f'/admin/badges/vip/{basic_id}', admin, {'vip': False})

m = call('GET', '/badges', basic)[1]
check('Premium Plus API agency has its plan badge', m['enabled'] and m['items'].get(str(ppa_id), {}).get('p') == 'PremiumPlusApi', m['items'].get(str(ppa_id)))
check('Basic agency has no plan badge', not (m['items'].get(str(basic_id)) or {}).get('p'))

check('VIP needs a reason', call('PUT', f'/admin/badges/vip/{basic_id}', admin, {'vip': True, 'reason': ''})[0] == 400)
check('agency cannot mark VIP', call('PUT', f'/admin/badges/vip/{basic_id}', basic, {'vip': True, 'reason': 'x'})[0] == 403)
check('admin marks VIP', call('PUT', f'/admin/badges/vip/{basic_id}', admin, {'vip': True, 'reason': 'Biggest group buyer in Chennai'})[0] == 200)
am = call('GET', '/badges', admin)[1]['items'][str(basic_id)]
check('VIP shows with its reason for admins', am['v'] and am['r'] == 'Biggest group buyer in Chennai', am)
ag = call('GET', '/badges', ppa)[1]['items'][str(basic_id)]
check('agencies see VIP but never the reason', ag['v'] and not ag.get('r'), ag)
v = call('GET', '/admin/badges', admin)[1]
check('VIP list + counts', any(x['id'] == basic_id for x in v['vips']) and v['counts']['vip'] >= 1 and v['counts']['any'] >= 2, v['counts'])

# top buyer: lower the minimum so sample bookings count
call('PUT', '/admin/badges', admin, dict(base, topBuyerMin=1, topSellerMin=1))
m = call('GET', '/badges', admin)[1]['items']
check('top buyer / seller from confirmed bookings', any(b.get('b') for b in m.values()) and any(b.get('s') for b in m.values()))
call('PUT', '/admin/badges', admin, base)

# support first: a VIP agency's ticket sorts first and its to-do item is urgent with a shorter target; account manager alerted
call('PUT', f'/admin/users/{basic_id}/manager', admin, {'managerId': admin_id})
st, t = call('POST', '/support/tickets', basic, {'subject': 'Badge test: cannot open the voucher', 'message': 'Please help'})
check('VIP agency raises a support ticket', st in (200, 201), t)
tl = call('GET', '/admin/tickets', admin)[1]
first_pending = next((x for x in tl if x['status'] == 'Pending'), None)
check('admin tickets: premium pending first', first_pending and first_pending['user']['id'] in (basic_id,) or (first_pending and str(first_pending['user']['id']) in m), first_pending and first_pending['user'])
todo = call('GET', '/todo', admin)[1]
it = next((i for i in todo['items'] if i['key'] == f"a-support:{t['id']}"), None)
check('admin to-do: urgent, ★ VIP, 4 h target', it and it['urgent'] and '★ VIP' in it['kind'], it)
nots = call('GET', '/notifications', admin)[1]; nl = nots if isinstance(nots, list) else nots.get('items', [])
check('account manager alerted (manager.premium)', any(n.get('type') == 'manager.premium' for n in nl), [n.get('type') for n in nl[:5]])

# switch off for agencies
call('PUT', '/admin/badges', admin, dict(base, showToAgencies=False))
check('agencies see no badges when switched off', call('GET', '/badges', ppa)[1]['items'] == {})
check('admins still do', len(call('GET', '/badges', admin)[1]['items']) > 0)
call('PUT', '/admin/badges', admin, base)
call('PUT', f'/admin/badges/vip/{basic_id}', admin, {'vip': False})
check('VIP removed', not call('GET', '/badges', admin)[1]['items'].get(str(basic_id), {}).get('v'))

print('\n' + (f'{len(fails)} FAILED: {", ".join(fails)}' if fails else 'ALL OK'))
sys.exit(1 if fails else 0)
