"""Sign-up interest (30 Nov 2026): buy / sell / both required (not for join links / referral codes), the optional answers kept, a free trial of
the plan picked (admin days + plans), the dashboard nudge, the admin lead list with "ready to upgrade", the manager / admin alert.
Normal API (Development, sample data). Usage: python tests/api/interestcheck.py   (M4T_API=http://127.0.0.1:5086 for another copy)
"""
import json, os, random, sys, urllib.request, urllib.error
sys.stdout.reconfigure(encoding='utf-8')
API = os.environ.get('M4T_API', 'http://127.0.0.1:5082')
fails = []
def check(name, ok, info=None):
    print(('OK   ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {info}'))
    if not ok: fails.append(name)
def call(method, path, token=None, b=None):
    req = urllib.request.Request(API + '/api' + path, method=method, data=None if b is None else json.dumps(b).encode(), headers={'Content-Type': 'application/json'})
    if token: req.add_header('Authorization', 'Bearer ' + token)
    try:
        with urllib.request.urlopen(req) as r:
            t = r.read().decode(); return r.status, (json.loads(t) if t else None)
    except urllib.error.HTTPError as e:
        t = e.read().decode()
        try: return e.code, json.loads(t)
        except Exception: return e.code, t
def login(i, pw='Demo@1234'): return call('POST', '/auth/login', b={'identifier': i, 'password': pw})[1]['token']

admin = login('admin@eventgaruda.com', 'Admin@1234')
view = call('GET', '/admin/signup-interest', admin)[1]
orig = view['settings']
check('admin saves settings (14-day trial on Premium)', call('PUT', '/admin/signup-interest/settings', admin, {**orig, 'enabled': True, 'wantsRequired': True, 'trialDays': 14, 'trialPlans': ['BasicPlus', 'Premium', 'PremiumPlus']})[0] == 200)
o = call('GET', '/public/signup-interest')[1]
check('sign-up form options (events only, 6 plans)', o['enabled'] and [p['value'] for p in o['products']] == ['Event'] and len(o['plans']) == 6 and o['trialDays'] == 14, o)

def register(interest, ref=None):
    n = random.randint(10_000_000, 99_999_999)
    email = f'interest{n}@example.com'
    st, r = call('POST', '/auth/register', b={'title': 'Mr.', 'firstName': 'Interest', 'lastName': 'Test', 'agencyName': f'Interest Travels {n}', 'email': email,
        'phone': f'+91 9{n}', 'password': 'Trip-Kochi-2026', 'city': 'Kochi', 'country': 'India', 'gstNumber': None, 'referralCode': ref, 'marketCode': 'IN',
        'heardFrom': 'Google search', 'heardFromText': None, 'interest': interest, 'businessType': 'Organiser'})
    return st, r, email

st, r, email0 = register({'plan': 'unsure'})
check('no buy / sell question: sign-up without it accepted', st in (200, 202), (st, r))
u0 = (lambda x: (x.get('items') if isinstance(x, dict) else x)[0])(call('GET', f'/admin/users?q={email0}', admin)[1])
check('...an organiser is recorded as listing its own events', call('GET', f"/admin/signup-interest/agency/{u0['id']}", admin)[1]['interest']['wants'] == 'sell', u0)
st, r, email = register({'wants': 'sell', 'products': ['Event', 'Hotel', 'Nonsense'], 'plan': 'Premium', 'volume': '11-50', 'staff': '2-5', 'needs': ['website', 'crm']})
check('sign-up with answers accepted', st in (200, 202), (st, r))
users = call('GET', f'/admin/users?q={email}', admin)[1]
u = (users.get('items') if isinstance(users, dict) else users)[0]
if u.get('emailUnconfirmed'): call('POST', f"/admin/users/{u['id']}/confirm-email", admin)
check('free trial: the picked plan (Premium) for 14 days', u['plan'] == 'Premium' and u['planExpiresAt'], u)
leads = call('GET', f'/admin/signup-interest?q={email}', admin)[1]['items']
lead = leads[0] if leads else {}
check('admin lead list: answers kept, unknown / removed products dropped', lead and lead['interest']['wants'] == 'sell' and lead['interest']['products'] == ['Event'] and lead['interest']['needs'] == ['website', 'crm'], lead)
check('…trial active and "ready to upgrade" → their own pick (website comes with every paid plan)', lead.get('trialActive') and lead.get('ready') and lead.get('suggested') == 'Premium', lead)
check('ready filter includes it', any(x['id'] == lead.get('id') for x in call('GET', '/admin/signup-interest?ready=true', admin)[1]['items']))
check('buy-only filter excludes it', not any(x['id'] == lead.get('id') for x in call('GET', '/admin/signup-interest?wants=buy', admin)[1]['items']))
notes = call('GET', '/notifications', admin)[1]
items = notes.get('items', notes) if isinstance(notes, dict) else notes
check('MP4 admins alerted (no account manager)', any('Interest Travels' in (x.get('title', '') + x.get('message', '')) for x in items[:30]), [x.get('title') for x in items[:5]])

st, r, email2 = register({'wants': 'buy'})
users = call('GET', f'/admin/users?q={email2}', admin)[1]
u2 = (users.get('items') if isinstance(users, dict) else users)[0]
check('buy only: stays on Basic, no trial', u2['plan'] == 'Basic', u2)
check('…not "ready to upgrade"', not any(x['id'] == u2['id'] for x in call('GET', '/admin/signup-interest?ready=true', admin)[1]['items']))
# 11 Dec 2026: every sign-up alerts admins (buyers too), the Agents page line + the agency panel (wanted vs now), the approval to-do.
notes = call('GET', '/notifications', admin)[1]
items = notes.get('items', notes) if isinstance(notes, dict) else notes
check('buy-only sign-up: admins get "New sign-up" with what it wants', any(x.get('type') == 'signup.new' and 'resell events to my customers' in x.get('message', '') and x.get('link') == f"/admin/agents?open={u2['id']}" for x in items[:40]), [x.get('title') for x in items[:5]])
br = call('GET', f"/admin/signup-interest/brief?ids={u['id']},{u2['id']}", admin)[1]
check('Agents line: organiser "Own events · Events …", ready', br.get(str(u['id']), {}).get('text', '').startswith('Own events · Events') and br[str(u['id'])]['ready'], br)
check('Agents line: reseller "Resells events", not ready', br.get(str(u2['id']), {}).get('text') == 'Resells events' and not br[str(u2['id'])]['ready'], br)
st, ag = call('GET', f"/admin/signup-interest/agency/{u['id']}", admin)
check('agency panel: wanted + now', st == 200 and ag['interest']['wants'] == 'sell' and ag['now']['plan'] == 'Premium' and ag['trialActive'], ag)
check('agency panel: website wanted, not using; products wanted listed', any(n['key'] == 'website' and n['wanted'] and n['using'] is False for n in ag.get('needs', [])) and [p['key'] for p in ag.get('products', []) if p['wanted']] == ['Event'], ag.get('needs'))
check('agency panel: agencies refused', call('GET', f"/admin/signup-interest/agency/{u['id']}", login('buyer@eventgaruda.com'))[0] == 403)

# the agency's own view (log in after confirming)
call('POST', f"/admin/users/{u['id']}/confirm-email", admin)
st, lg = call('POST', '/auth/login', b={'identifier': email, 'password': 'Trip-Kochi-2026'})
if st == 200:
    tok = lg['token']
    mine = call('GET', '/account/interest', tok)[1]
    check('agency: dashboard nudge shows its trial', mine['showNudge'] and mine['trialActive'] and mine['trialUntil'], mine)
    st, s2 = call('PUT', '/account/interest', tok, {'wants': 'both', 'products': ['Event'], 'plan': 'PremiumPlusApi', 'volume': None, 'staff': None, 'needs': ['api']})
    check('agency edits its answers', st == 200 and s2['mine']['interest']['wants'] == 'both' and s2['mine']['suggested'] == 'PremiumPlusApi', s2)
else:
    check('agency can log in to see its nudge', False, (st, lg))

check('agency refused on the admin list', call('GET', '/admin/signup-interest', login('buyer@eventgaruda.com'))[0] == 403)
call('PUT', '/admin/signup-interest/settings', admin, orig)
print('\n' + (f'{len(fails)} FAILED: {", ".join(fails)}' if fails else 'ALL OK'))
sys.exit(1 if fails else 0)
