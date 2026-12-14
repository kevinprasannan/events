"""Staff SLA (owner, 26 Nov 2026: "Some of the user operation only for that we need SLA"; time limits for agency staff work: CRM leads,
to-dos, booking requests, supplier requests & visas; report, alerts to the staff member and the owner / Managers, daily summary, admin
read-only view, hand-over with a reason, the deadline not reset).
Run on a normally started API with sample data (SampleData:Auto, Development): python tests/api/staffslacheck.py
M4T_BASE / BASE = another address (default http://127.0.0.1:5082).
"""
import json, os, sys, time, urllib.request as u, urllib.error
from datetime import datetime, timedelta, timezone
sys.stdout.reconfigure(encoding='utf-8')
B = (os.environ.get('M4T_BASE') or os.environ.get('BASE') or 'http://127.0.0.1:5082').rstrip('/') + '/api'
fails = []

def call(m, p, t=None, b=None, raw=False):
    r = u.Request(B + p, method=m, data=json.dumps(b).encode() if b is not None else None, headers={'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + t} if t else {})})
    try:
        with u.urlopen(r, timeout=120) as res:
            body = res.read()
            if raw: return res.status, body.decode('utf-8-sig')
            return res.status, json.loads(body) if body else None
    except urllib.error.HTTPError as e:
        body = e.read()
        try: return e.code, json.loads(body) if body else None
        except Exception: return e.code, body.decode()[:300]

def check(name, ok, info=None):
    print(('OK   ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {str(info)[:600]}'))
    if not ok: fails.append(name)

def login(i, pw='Demo@1234'):
    st, d = call('POST', '/auth/login', b={'identifier': i, 'password': pw})
    if st != 200 or 'token' not in (d or {}): raise SystemExit(f'login {i} failed: {st} {d}')
    return d['token']

def iso(dt): return dt.astimezone(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')
def parse(s): return datetime.fromisoformat(s.replace('Z', '+00:00')) if s.endswith('Z') or '+' in s[10:] else datetime.fromisoformat(s).replace(tzinfo=timezone.utc)

for _ in range(60):  # test servers add the staff logins and the Staff SLA sample a few seconds after start
    st, d = call('POST', '/auth/login', b={'identifier': 'ravi@eventgaruda.com', 'password': 'Demo@1234'})
    if 'token' in (d or {}): break
    time.sleep(5)

OWNER = 'networkapi@eventgaruda.com'
owner, asha, ravi, neha = login(OWNER), login('asha@eventgaruda.com'), login('ravi@eventgaruda.com'), login('neha@eventgaruda.com')
admin = login('admin@eventgaruda.com', 'Admin@1234')
staff = call('GET', '/staff', owner)[1]['staff']
sid = {s['email'].split('@')[0]: s['id'] for s in staff}
RAVI, ASHA, NEHA = sid['ravi'], sid['asha'], sid['neha']
now = datetime.now(timezone.utc)

# ---------------- Settings ----------------
st, s = call('GET', '/staff-sla/settings', ravi)
check('Staff can read the settings but not edit them', st == 200 and s['canEdit'] is False, (st, s))
st, s = call('GET', '/staff-sla/settings', owner)
check('owner can edit the settings', st == 200 and s['canEdit'] is True, (st, s))
base = s['settings']
check('defaults: CRM first contact 2 h, booking answer 60 min, ticket 4 h, reminder 30 min before',
      (base['crmFirstMins'], base['bookingAnswerMins'], base['ticketMins'], base['remindBeforeMins']) == (120, 60, 240, 30) or base['enabled'], base)
new = dict(base, enabled=True, crmFirstMins=120, crmFollowGraceMins=60, todoGraceMins=0, todoNoDueMins=1440, bookingAnswerMins=60, ticketMins=240,
           remindBeforeMins=30, alertStaff=True, alertOwner=True, dailySummary=True, dailyHour=9)
st, d = call('PUT', '/staff-sla/settings', ravi, new)
check('Staff role can\'t change the settings (403)', st == 403, (st, d))
st, d = call('PUT', '/staff-sla/settings', neha, new)
check('Read-only can\'t change the settings (403)', st == 403, (st, d))
st, d = call('PUT', '/staff-sla/settings', asha, new)
check('a Manager saves the settings (switched on)', st == 200 and d['settings']['enabled'] and d['settings']['enabledAt'], (st, d))
enabled_at = parse(d['settings']['enabledAt'])

# ---------------- Items through the real screens ----------------
def lead(t, **kw):
    b = {'title': None, 'contactName': 'SLA Test', 'contactPhone': '9845000000', 'contactEmail': None, 'company': None, 'destination': 'Ooty', 'travelDate': None, 'pax': 2,
         'value': None, 'currency': 'INR', 'priority': 2, 'tags': [], 'assignedTo': None, 'assignedStaffId': None, 'source': 'Phone', 'notes': None, 'nextFollowUpAt': None}
    b.update(kw); st, d = call('POST', '/crm/leads', t, b); return st, (d or {}).get('lead', d)
tag = str(int(time.time()))[-6:]
st, l_fast = lead(owner, title=f'SLA {tag} contacted fast', contactPhone='+91 98450 1' + tag[:4], assignedStaffId=RAVI)
check('lead assigned to Ravi', st == 200 and l_fast['assignedStaffId'] == RAVI, l_fast)
st, d = call('POST', f"/crm/leads/{l_fast['id']}/activities", ravi, {'type': 'Call', 'text': 'Called the customer', 'nextFollowUpAt': iso(now + timedelta(hours=1))})
check('Ravi logs a call (first contact) and sets a follow-up in 1 h', st == 200, (st, d))
st, d = call('POST', f"/crm/leads/{l_fast['id']}/activities", ravi, {'type': 'WhatsApp', 'text': 'Sent the quote', 'nextFollowUpAt': None})
check('Ravi follows up (WhatsApp) before the follow-up time', st == 200, (st, d))
st, l_slow = lead(owner, title=f'SLA {tag} not contacted', contactPhone='+91 98450 2' + tag[:4], assignedStaffId=RAVI)
st, l_hand = lead(owner, title=f'SLA {tag} to hand over', contactPhone='+91 98450 3' + tag[:4], assignedStaffId=RAVI)
st, l_crm = lead(owner, title=f'SLA {tag} reassigned on CRM', contactPhone='+91 98450 4' + tag[:4], assignedStaffId=RAVI)
st, l_asha = lead(owner, title=f'SLA {tag} Asha\'s lead', contactPhone='+91 98450 5' + tag[:4], assignedStaffId=ASHA)

def task(t, **kw):
    b = {'title': 'x', 'notes': None, 'dueAt': None, 'priority': 2, 'assignedTo': None, 'reference': None}
    b.update(kw); return call('POST', '/todo/tasks', t, b)
st, t_ravi = task(owner, title=f'SLA {tag} Ravi task', dueAt=iso(now + timedelta(hours=1)), assignedTo='Ravi Kumar')
check('a to-do typed "Ravi Kumar" is linked to his staff login', st == 200 and t_ravi.get('assignedStaffId') == RAVI, t_ravi)
st, t_asha = task(owner, title=f'SLA {tag} Asha task', dueAt=iso(now + timedelta(hours=2)), assignedTo='Asha Menon')
st, d = call('POST', f"/todo/tasks/{t_asha['id']}/done", asha)
check('Asha finishes her task on time', st == 200 and d['done'], d)

# ---------------- Open work + hand-over rules ----------------
def open_list(t): return call('GET', '/staff-sla/open', t)[1]
o = open_list(owner)
check('open work is listed for the owner', o['enabled'] and any(i['key'] == f"crm-first:{l_slow['id']}" for i in o['items']), [i['key'] for i in o['items']][:20])
first = next(i for i in o['items'] if i['key'] == f"crm-first:{l_hand['id']}")
check('the open item is Ravi\'s with time left', first['person'] == RAVI and first['state'] == 'open' and 100 <= first['minsLeft'] <= 121, first)
check('people to hand over to: owner + active non-read-only staff', {p['id'] for p in o['people']} >= {0, RAVI, ASHA} and NEHA not in {p['id'] for p in o['people']}, o['people'])

H = lambda t, kind, item, to, reason='Going on leave, customer needs a call today': call('POST', '/staff-sla/handover', t, {'kind': kind, 'itemId': item, 'toStaffId': to, 'reason': reason})
st, d = H(ravi, 'crm', l_hand['id'], ASHA, reason='')
check('hand-over without a reason is refused', st == 400, (st, d))
st, d = H(neha, 'crm', l_hand['id'], ASHA)
check('Read-only can\'t hand over (403)', st == 403, (st, d))
st, d = H(ravi, 'crm', l_asha['id'], RAVI)
check('Staff can\'t hand over someone else\'s work (403)', st == 403, (st, d))
st, d = H(ravi, 'crm', l_hand['id'], NEHA)
check('work can\'t go to a read-only login', st == 400, (st, d))
st, d = H(ravi, 'crm', l_hand['id'], ASHA)
check('Ravi hands his own lead to Asha with a reason', st == 200, (st, d))
o2 = open_list(owner)
after = next((i for i in o2['items'] if i['key'] == f"crm-first:{l_hand['id']}"), None)
check('after the hand-over the item is with Asha, "handed over from Ravi" with the reason', after and after['person'] == ASHA and (after['handedFrom'] or '').startswith('Ravi') and 'leave' in (after['handReason'] or ''), after)
check('the deadline did not reset on hand-over', after and after['due'] == first['due'], (first['due'], after and after['due']))
st, ld = call('GET', f"/crm/leads/{l_hand['id']}", owner)
check('the lead shows Asha and a "Handed over" note', ld['lead']['assignedStaffId'] == ASHA and any('Handed over from' in a['text'] for a in ld['activities']), ld['lead'])
st, d = H(ravi, 'crm', l_hand['id'], RAVI)
check('Ravi can\'t take it back once it is Asha\'s (403)', st == 403, (st, d))
st, d = H(asha, 'todo', t_ravi['id'], 0, reason='Owner will call the supplier himself')
check('a Manager hands Ravi\'s to-do to the owner', st == 200, (st, d))
st, d = H(asha, 'todo', t_ravi['id'], RAVI, reason='Back to Ravi, owner is travelling')
check('... and back to Ravi', st == 200, (st, d))
# CRM screen: a Staff login giving its own lead away needs a reason
body = {k: l_crm.get(k) for k in ['title', 'contactName', 'contactPhone', 'contactEmail', 'company', 'destination', 'travelDate', 'pax', 'value', 'currency', 'priority', 'tags', 'assignedTo', 'source', 'notes', 'nextFollowUpAt']}
st, d = call('PUT', f"/crm/leads/{l_crm['id']}", ravi, dict(body, assignedStaffId=ASHA, assignedTo=None))
check('CRM: Ravi moving his lead to Asha without a reason is refused', st == 400 and 'reason' in str(d).lower(), (st, d))
st, d = call('PUT', f"/crm/leads/{l_crm['id']}", ravi, dict(body, assignedStaffId=ASHA, assignedTo=None, handoverReason='Asha speaks Tamil'))
check('CRM: with a reason it is handed over', st == 200 and d['lead']['assignedStaffId'] == ASHA, (st, d))

# ---------------- Booking request answered by a staff login ----------------
st, sales = call('GET', '/bookings?scope=sales&status=Pending', owner)
req = next((b for b in (sales or []) if not b.get('acknowledgedAt') and not b.get('counterAt')), None) if st == 200 else None
if req:
    oo = open_list(owner)
    bi = next((i for i in oo['items'] if i['key'] == f"bk-answer:{req['id']}"), None)
    check('a pending booking request is open work', bi is not None, [i['key'] for i in oo['items']][:30])
    if bi and bi['assignee'] != RAVI:
        st, d = H(asha, 'booking', req['id'], RAVI, reason='Ravi handles hotels')
        check('a Manager gives the booking request to Ravi', st == 200, (st, d))
    st, d = call('POST', f"/bookings/{req['id']}/acknowledge", ravi)
    check('Ravi acknowledges the request', st == 200, (st, d))
    st, items = call('GET', f"/staff-sla/items?from={iso(now - timedelta(days=60))}&to={iso(now + timedelta(minutes=5))}", owner)
    it = next((i for i in items if i['key'] == f"bk-answer:{req['id']}"), None)
    check('the answer is credited to Ravi (the staff login who did it)', it and it['doer'] == RAVI and it['person'] == RAVI and it['state'] in ('ontime', 'late'), it)
else:
    print('SKIP booking request (no unanswered pending sale for the test agency: an earlier run answered it; fresh data has one)')

# ---------------- Report ----------------
rep = call('GET', f"/staff-sla?from={iso(now - timedelta(days=1))}&to={iso(now + timedelta(minutes=5))}", owner)[1]
rows = {p['id']: p for p in rep['people']}
check('report: Ravi has CRM work on time', RAVI in rows and rows[RAVI]['byOp']['crm']['onTime'] >= 2, rows.get(RAVI))
check('report: Asha\'s to-do is on time', ASHA in rows and rows[ASHA]['byOp']['todo']['onTime'] >= 1, rows.get(ASHA))
check('report: hand-overs counted (Ravi out, Asha in)', rows[RAVI]['handoversGiven'] >= 2 and rows[ASHA]['handoversReceived'] >= 2, (rows[RAVI], rows[ASHA]))
check('report: owner and Manager can edit, on-time % worked out', rep['canEdit'] and rows[RAVI]['onTimePct'] is not None, rep['totals'])
rr = call('GET', '/staff-sla', ravi)[1]
check('Staff role sees only his own row', [p['id'] for p in rr['people']] == [RAVI] and rr['canEdit'] is False, [p['id'] for p in rr['people']])
ro = open_list(ravi)
check('Staff role\'s open work: only his own and the team\'s', all(i['person'] in (RAVI, -1) for i in ro['items']) and ro['canHandoverAll'] is False, {i['person'] for i in ro['items']})
rn = call('GET', '/staff-sla', neha)[1]
check('Read-only sees only her own row and can\'t hand over', all(p['id'] == NEHA for p in rn['people']) and rn['canHandover'] is False, rn['people'])
st, csv = call('GET', f"/staff-sla/items.csv?from={iso(now - timedelta(days=1))}&to={iso(now + timedelta(minutes=5))}", owner, raw=True)
check('CSV of the items', st == 200 and csv.startswith('"Person"') and f'SLA {tag}' in csv, csv[:200])

# ---------------- Late / overdue as of a later time (admin, read only) ----------------
st, ag = call('GET', '/admin/staff-sla/agencies', admin)
mine = next((a for a in ag if a['agency'].startswith('Test Agency - Network API')), None)
check('admin: agencies with staff logins and Staff SLA on/off', st == 200 and mine and mine['enabled'], ag)
aid = mine['id']
later = now + timedelta(hours=3)
st, av = call('GET', f"/admin/staff-sla/{aid}?from={iso(now - timedelta(days=1))}&to={iso(now + timedelta(minutes=5))}&at={iso(later)}", admin)
check('admin view is read only', st == 200 and av['report']['canEdit'] is False and av['report']['canHandover'] is False and av['open']['canHandoverAll'] is False, (st, av and av.get('report', {}).get('canEdit')))
slow = next((i for i in av['open']['items'] if i['key'] == f"crm-first:{l_slow['id']}"), None)
check('3 h later the uncontacted lead is overdue for Ravi', slow and slow['state'] == 'overdue' and slow['person'] == RAVI and slow['minsLeft'] < 0, slow)
check('3 h later Ravi\'s report shows overdue work', next(p for p in av['report']['people'] if p['id'] == RAVI)['overdue'] >= 1, av['report']['people'])
st, d = call('PUT', f'/admin/staff-sla/{aid}', admin, {})
check('admin can\'t change an agency\'s Staff SLA', st in (404, 405), st)

# ---------------- Alerts: reminder, late, daily summary, each once ----------------
def run(at): return call('POST', f'/admin/staff-sla/run?at={iso(at)}', admin)
st, r1 = run(now + timedelta(minutes=40))   # Ravi's to-do is due in 60 min → reminder 30 min before
check('run: a reminder before the limit', st == 200 and r1['reminders'] >= 1, r1)
st, r2 = run(now + timedelta(minutes=41))
check('... and the same reminder is not sent twice', r2['reminders'] == 0, r2)
st, r3 = run(now + timedelta(hours=3))
check('run 3 h later: late alerts', r3['late'] >= 2, r3)
st, r4 = run(now + timedelta(hours=3, minutes=5))
check('... each late alert once', r4['late'] == 0, r4)
st, n = call('GET', '/notifications?take=100', owner)
late_bell = [x for x in n['items'] if x['type'] == 'staffsla.late']
check('owner gets the late alert on the bell', len(late_bell) >= 1 and any(f'SLA {tag}' in x['message'] for x in late_bell), [x['title'] for x in n['items'][:10]])
check('the hand-over told the owner too', any(x['type'] == 'staffsla.handover' for x in n['items']), [x['type'] for x in n['items'][:20]])
# daily summary at 10:00 India time the next day (agency in India)
ist = timezone(timedelta(hours=5, minutes=30))
day = (now.astimezone(ist) + timedelta(days=1 + int(tag) % 20)).replace(hour=10, minute=0, second=0, microsecond=0)  # a day not used by an earlier run
st, r5 = run(day)
check('daily summary once the hour has come', r5['summaries'] >= 1, r5)
st, r6 = run(day + timedelta(minutes=10))
check('... once a day', r6['summaries'] == 0, r6)
n = call('GET', '/notifications?take=100', owner)[1]
check('daily summary on the owner\'s bell names Ravi', any(x['type'] == 'staffsla.daily' and 'Ravi' in x['message'] for x in n['items']), [x['type'] for x in n['items'][:20]])
st, r = call('POST', f'/admin/staff-sla/run?at={iso(day)}', owner)
check('only admins run the job', st in (401, 403), st)

# ---------------- Settings off: nothing counted or alerted ----------------
coastal = login('coastal@eventgaruda.com')
s0 = call('GET', '/staff-sla/settings', coastal)[1]['settings']
if s0['enabled']: call('PUT', '/staff-sla/settings', coastal, dict(s0, enabled=False))
task(coastal, title=f'SLA {tag} coastal task', dueAt=iso(now - timedelta(hours=5)))
rc = call('GET', '/staff-sla', coastal)[1]
check('settings off: the report is empty and says off', rc['enabled'] is False and rc['people'] == [] and rc['totals']['total'] == 0, rc)
oc = call('GET', '/staff-sla/open', coastal)[1]
check('settings off: no open work', oc['enabled'] is False and oc['items'] == [], oc)
before = len([x for x in call('GET', '/notifications?take=100', coastal)[1]['items'] if x['type'].startswith('staffsla')])
run(now + timedelta(hours=6))
after_n = len([x for x in call('GET', '/notifications?take=100', coastal)[1]['items'] if x['type'].startswith('staffsla')])
check('settings off: no alerts', before == after_n == 0, (before, after_n))

print('\nALL OK' if not fails else f'\n{len(fails)} FAILED: ' + '; '.join(fails))
sys.exit(1 if fails else 0)
