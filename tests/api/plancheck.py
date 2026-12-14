"""Admin changes an agent's plan directly (Admin -> Agents -> Change plan).

Checks: upgrade with a valid-until date, the agency's alert, the admin "Plan changed" alert,
subscription history, downgrade to Basic pauses listings, upgrade restores them, validation.
Run on fresh demo data: python tests/api/plancheck.py
"""
import json, sys, time, datetime as dt, urllib.request as u, urllib.error

sys.stdout.reconfigure(encoding='utf-8')
B = 'http://127.0.0.1:5082/api'
ok = fail = 0


def call(method, path, token=None, body=None):
    r = u.Request(B + path, method=method, data=json.dumps(body).encode() if body is not None else None,
                  headers={'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + token} if token else {})})
    try:
        with u.urlopen(r) as resp:
            t = resp.read()
            return resp.status, json.loads(t) if t else None
    except urllib.error.HTTPError as e:
        t = e.read()
        return e.code, json.loads(t) if t else None


def login(ident, pw='Demo@1234'):
    s, d = call('POST', '/auth/login', body={'identifier': ident, 'password': pw})
    assert s == 200, (ident, s, d)
    return d['token']


def check(name, cond, extra=''):
    global ok, fail
    if cond: ok += 1; print('  ok  ', name)
    else: fail += 1; print('  FAIL', name, extra)


admin = login('admin@eventgaruda.com', 'Admin@1234')
city = login('cityshows@eventgaruda.com')
s, page = call('GET', '/admin/users?q=citytours', admin)
cu = page['items'][0]
check('City Tours starts on Basic Plus', cu['plan'] == 'BasicPlus', cu['plan'])
s, mine = call('GET', '/inventory', city)
mine = mine if isinstance(mine, list) else mine.get('items', [])
active_before = [i for i in mine if i['status'] in ('Active', 'SoldOut')]

# 1. Upgrade to Premium until a chosen date, with a payment reference
until = (dt.date.today() + dt.timedelta(days=90)).isoformat()
s, r = call('POST', f"/admin/users/{cu['id']}/plan", admin, {'plan': 'Premium', 'validUntil': until, 'paid': 4999, 'reference': 'UTR123', 'note': 'Trial upgrade'})
check('upgrade returns 200', s == 200, (s, r))
check('result says BasicPlus -> Premium', r and r['oldPlan'] == 'Basic Plus' and r['newPlan'] == 'Premium', r and (r['oldPlan'], r['newPlan']))
check('valid until is the chosen day', r and r['validUntil'][:10] == until, r and r['validUntil'])
check('user now Premium', r and r['user']['plan'] == 'Premium')

time.sleep(0.5)
s, notes = call('GET', '/notifications', city)
items = notes if isinstance(notes, list) else notes.get('items', [])
pn = [n for n in items if n.get('type') == 'plan.changed']
check('agency got a plan.changed alert', len(pn) >= 1, [n.get('type') for n in items][:5])
check('alert mentions plan, date and note', pn and 'Premium' in pn[0]['message'] and 'Trial upgrade' in pn[0]['message'], pn and pn[0]['message'])

s, an = call('GET', '/notifications', admin)
aitems = an if isinstance(an, list) else an.get('items', [])
check('admins got the "Plan changed" alert', any('plan' in (n.get('message', '') + n.get('title', '')).lower() and 'City Tours' in n.get('message', '') for n in aitems),
      [(n.get('title'), n.get('message')) for n in aitems][:4])

s, subs = call('GET', '/subscriptions', city)
check('subscription shows Premium until the date', subs['plan']['name'] == 'Premium' and subs['plan']['endsAt'][:10] == until, subs['plan'])
check('history records the admin change', any('admin' in (h.get('source') or '').lower() and 'UTR123' in (h.get('source') or '') for h in subs['history']), [h.get('source') for h in subs['history']][:3])

s, audit = call('GET', '/admin/audit?q=City%20Tours', admin)
rows = audit if isinstance(audit, list) else audit.get('items', [])
pr = [r_ for r_ in rows if r_.get('action') == 'plan.changed']
check('audit log has a "plan.changed" entry', len(pr) == 1, [r_.get('action') for r_ in rows][:8])
check('plan entry is Critical', pr and pr[0].get('severity') == 'Critical', pr and pr[0].get('severity'))
check('plan entry title names agency and plans', pr and 'City Tours' in pr[0]['title'] and 'Basic Plus' in pr[0]['title'] and 'Premium' in pr[0]['title'], pr and pr[0]['title'])
check('plan entry has the reason and payment ref', pr and any(c.get('field') == 'Reason' and 'Trial upgrade' in (c.get('new') or '') and 'UTR123' in (c.get('new') or '') for c in pr[0].get('changes') or []), pr and pr[0].get('changes'))
check('plan entry actor is the admin', pr and pr[0].get('actorRole') == 'Admin', pr and pr[0].get('actorRole'))
s, act = call('GET', '/activity', city)
arows = act if isinstance(act, list) else act.get('items', [])
check('agency sees the plan change in its own activity log', any(r_.get('action') == 'plan.changed' for r_ in arows), [r_.get('action') for r_ in arows][:5])
s, hist = call('GET', f"/admin/users/{cu['id']}/plan-history", admin)
check('plan history lists the change with reason', s == 200 and hist and 'Trial upgrade' in (hist[0].get('reason') or ''), (s, hist and hist[0]))

# Reason is required
s, r = call('POST', f"/admin/users/{cu['id']}/plan", admin, {'plan': 'PremiumPlus', 'validUntil': until})
check('no reason: refused', s == 400 and 'reason' in r.get('message', '').lower(), (s, r))

# 2. Down to Basic pauses own listings
s, r = call('POST', f"/admin/users/{cu['id']}/plan", admin, {'plan': 'Basic', 'note': 'Unpaid'})
check('downgrade to Basic returns 200', s == 200, (s, r))
check('listings paused count', r and r['listingsPaused'] == len(active_before), r and (r['listingsPaused'], len(active_before)))
check('no end date on Basic', r and r['validUntil'] is None)

# 3. Back up restores them
s, r = call('POST', f"/admin/users/{cu['id']}/plan", admin, {'plan': 'BasicPlus', 'validUntil': until, 'note': 'Paid again'})
check('back to Basic Plus restores listings', s == 200 and r['listingsRestored'] == len(active_before), r and r.get('listingsRestored'))
time.sleep(0.3)
s2, notes2 = call('GET', '/notifications', city)
items2 = notes2 if isinstance(notes2, list) else notes2.get('items', [])
check('agency alerted on every change', len([n for n in items2 if n.get('type') == 'plan.changed']) == 3, len([n for n in items2 if n.get('type') == 'plan.changed']))
s, hist = call('GET', f"/admin/users/{cu['id']}/plan-history", admin)
check('plan history has all 3 changes', s == 200 and len([h for h in hist if h['severity'] == 'Critical']) == 3, hist and [h['title'] for h in hist])

# 4. Validation and permissions
s, r = call('POST', f"/admin/users/{cu['id']}/plan", admin, {'plan': 'Premium', 'validUntil': '2020-01-01', 'note': 'x'})
check('past date refused', s == 400, (s, r))
s, r = call('POST', f"/admin/users/{cu['id']}/plan", city, {'plan': 'PremiumPlusApi', 'note': 'x'})
check('agent cannot call the admin endpoint', s in (401, 403), s)

print(f'\n{ok} passed, {fail} failed')
sys.exit(1 if fail else 0)
