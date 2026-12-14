"""A seller's join link (owner, 25 Nov 2026: a hotel wants "his known agents created as buyers, create themselves, like handshake"; chose the
join link): /join/{code}. New agents who sign up from it, and agents with an account who open it, are connected to the seller with its default
terms (My agent, markup, credit), or wait for the seller's approval; the link can be switched off.
Run on a normally started API with demo data: python tests/api/joincheck.py
"""
import json, sys, random, urllib.request as u, urllib.error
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
def login(i, pw='Demo@1234'): return call('POST', '/auth/login', b={'identifier': i, 'password': pw})[1]['token']

seller = login('coastal@eventgaruda.com')
st, info = call('GET', '/join/mine', seller)
code = info['code'] if st == 200 else None
check('seller has a join link (/join/CODE), on by default, My agent, no credit', st == 200 and info['link'].endswith('/join/' + code) and info['settings']['enabled']
      and info['settings']['kind'] == 'MyAgent' and info['settings']['creditLimit'] == 0, (st, info))
st, info = call('PUT', '/join/mine', seller, {'enabled': True, 'kind': 'MyAgent', 'markupType': 'Percent', 'markupValue': 2, 'creditLimit': 50000, 'approve': False})
check('seller sets the starting terms: 2% markup, credit 50,000', st == 200 and info['settings']['creditLimit'] == 50000, (st, info))
st, pub = call('GET', f'/join/{code}')
check('anyone can open the link page: agency name, open', st == 200 and pub['agencyName'] and pub['open'], (st, pub))


def confirm_signup(st, r, email, pw):
    """Sign-up email check (28 Nov 2026): a new agency must click the link in its email first; the test confirms it as an admin and logs in."""
    if st == 202 and 'sent a link' in json.dumps(r):
        adm = login('admin@eventgaruda.com', 'Admin@1234')
        uid = next(x['id'] for x in call('GET', '/admin/users?q=' + email, adm)[1]['items'] if x['email'] == email)
        call('POST', f'/admin/users/{uid}/confirm-email', adm)
        return call('POST', '/auth/login', b={'identifier': email, 'password': pw})
    return st, r

def register(join):
    n = random.randint(10_000_000, 99_999_999)
    st, r = call('POST', '/auth/register', b={'businessType': 'Agency', 'interest': {'wants': 'buy'}, 'title': 'Mr.', 'firstName': 'Arun', 'lastName': 'Test', 'agencyName': f'Join Test Travels {n}', 'email': f'join{n}@example.com',
                                            'phone': f'+91 9{n}1', 'password': 'Demo@12345', 'city': 'Kochi', 'country': 'India', 'gstNumber': None, 'referralCode': None, 'marketCode': 'IN', 'joinCode': join})
    return confirm_signup(st, r, f'join{n}@example.com', 'Demo@12345')
st, r = register(code)
tok = r.get('token') if isinstance(r, dict) else None
check('a new agent signs up from the link', st == 200 and tok, (st, r))
conns = call('GET', '/connections?role=suppliers', tok)[1] if tok else []
c = next((x for x in conns or [] if x['seller']['agencyName'] == pub['agencyName']), None)
check('… and is connected at once as My agent, with credit 50,000', c and c['status'] == 'Accepted' and c['kind'] == 'MyAgent' and c['creditLimit'] == 50000, c)
check('the seller sees 1 more joined', call('GET', '/join/mine', seller)[1]['joined'] >= 1)

other = login('tickethub@eventgaruda.com')
st, r = call('POST', f'/join/{code}', other)
check('an agent with an account opens the link and connects', st == 200 and r['status'] == 'Accepted', (st, r))
st, r = call('POST', f'/join/{code}', seller)
check("the seller can't join its own link", st == 400, (st, r))

call('PUT', '/join/mine', seller, {'enabled': True, 'kind': 'Handshake', 'markupType': 'Fixed', 'markupValue': 0, 'creditLimit': 0, 'approve': True})
st, r = register(code)
tok2 = r.get('token') if isinstance(r, dict) else None
inbox = call('GET', '/connections/inbox', seller)[1]
check('"I approve each agent first": the new agent waits on the seller\'s Requests', tok2 and any(x['status'] == 'Pending' and x['buyer']['agencyName'].startswith('Join Test Travels') for x in inbox), inbox[:3])

call('PUT', '/join/mine', seller, {'enabled': False, 'kind': 'MyAgent', 'markupType': 'Fixed', 'markupValue': 0, 'creditLimit': 0, 'approve': False})
st, pub2 = call('GET', f'/join/{code}')
check('switched off: the page says closed', st == 200 and not pub2['open'], pub2)
st, r = register(code)
check('switched off: signing up with the link is refused (no half account)', st == 400, (st, r))
st, r = call('GET', '/join/NOSUCHCODE1')
check('an unknown code is not found', st == 404, st)
buyer_code = call('GET', '/join/mine', login('buyer@eventgaruda.com'))[1]['code']
check("a buy-only (Basic) agency's link is not open", call('GET', f'/join/{buyer_code}')[1]['open'] is False)
call('PUT', '/join/mine', seller, {'enabled': True, 'kind': 'MyAgent', 'markupType': 'Fixed', 'markupValue': 0, 'creditLimit': 0, 'approve': False})

# Every product: a Premium seller's "Selected agents" listings (Himalaya: activity + sightseeing) show to agents who join.
him = login('himalaya@eventgaruda.com')
sel = [i for i in call('GET', '/inventory', him)[1] if i['visibility'] == 'SelectedAgents' and i['status'] == 'Active']
hcode = call('GET', '/join/mine', him)[1]['code']
def hset(share, approve=False):
    call('PUT', '/join/mine', him, {'enabled': True, 'kind': 'MyAgent', 'markupType': 'Fixed', 'markupValue': 0, 'creditLimit': 0, 'approve': approve, 'shareListings': share})
def sees(t): return [call('GET', f"/marketplace/{i['id']}", t)[0] for i in sel] if t else []
hset(True)
st, r = register(hcode); t3 = r.get('token') if isinstance(r, dict) else None
seen = sees(t3)
check(f"all products: an agent who joins sees the seller's Selected-agents listings ({', '.join(sorted({i['category'] for i in sel}))})", len(sel) >= 2 and seen and all(x == 200 for x in seen), (len(sel), seen))
hset(False)
st, r = register(hcode); t4 = r.get('token') if isinstance(r, dict) else None
seen = sees(t4)
check('setting off: connected, but Selected-agents listings stay as the seller ticked them', seen and all(x in (403, 404) for x in seen), seen)
hset(True, approve=True)
st, r = register(hcode); t5 = r.get('token') if isinstance(r, dict) else None
name = r.get('user', {}).get('agencyName') if isinstance(r, dict) else None
pend = next((x for x in call('GET', '/connections/inbox', him)[1] if x['status'] == 'Pending' and x['buyer']['agencyName'] == name), None)
if pend: call('POST', f"/connections/{pend['id']}/respond", him, {'accept': True, 'markupType': 'Fixed', 'markupValue': 0, 'creditLimit': 0})
seen = sees(t5)
check('approved by the seller later: they see those listings too', pend and seen and all(x == 200 for x in seen), (pend and pend['id'], seen))
hset(True)

print('\n' + (f'{len(fails)} FAILED: ' + ', '.join(fails) if fails else 'ALL OK'))
sys.exit(1 if fails else 0)
