"""Escalation & support: acknowledge / escalate requests (SLA delay), breaches, penalties (rules + manual, cancel), complaints, PNR / complaint / support chat.
Run on fresh demo data with simulated payments: python tests/api/escalationcheck.py
"""
import json, os, sqlite3, sys, urllib.request as u, urllib.error
sys.stdout.reconfigure(encoding='utf-8')
B = 'http://127.0.0.1:5082/api'
DB = os.path.join(os.path.dirname(__file__), '..', '..', 'server', 'Marketplace4Travel.Api', 'marketplace4travel.dev.db')
fails = []


def call(m, p, t=None, b=None):
    hd = {'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + t} if t else {})}
    r = u.Request(B + p, method=m, data=json.dumps(b).encode() if b is not None else None, headers=hd)
    try:
        with u.urlopen(r, timeout=40) as res:
            body = res.read()
            return res.status, (json.loads(body) if body and 'json' in res.headers.get('Content-Type', '') else body)
    except urllib.error.HTTPError as e:
        body = e.read()
        try: return e.code, json.loads(body) if body else None
        except Exception: return e.code, body.decode()[:300]


def check(name, ok, info=None):
    print(('OK   ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {info}'))
    if not ok: fails.append(name)


def login(i, pw='Demo@1234'): return call('POST', '/auth/login', b={'identifier': i, 'password': pw})[1]['token']


def sql(q, *a):
    con = sqlite3.connect(DB); con.execute(q, a); con.commit(); con.close()


def notes(t): return [n['title'] for n in call('GET', '/notifications?take=50', t)[1]['items']]


admin = login('admin@eventgaruda.com', 'Admin@1234')
buyer = login('buyer@eventgaruda.com'); coastal = login('coastal@eventgaruda.com'); globe = login('globe@eventgaruda.com')
me_buyer = call('GET', '/auth/me', buyer)[1]
buyer_id = (me_buyer.get('user') or me_buyer)['id']

# ---------- Settings ----------
st, s = call('GET', '/admin/escalation/settings', admin)
check('escalation on by default, automatic penalties off', st == 200 and s['enabled'] and not s['penaltiesEnabled'] and s['ackMinutes'] == 30, s)
check('default penalty ladder: warning, deduction, fine, suspension', [r['kind'] for r in s['rules']] == ['Warning', 'ScoreDeduction', 'Fine', 'Suspension'], s['rules'])
st, r = call('PUT', '/admin/escalation/settings', admin, {**s, 'ackMinutes': 2})
check('acknowledge window under 5 minutes refused', st == 400, r)
st, r = call('PUT', '/admin/escalation/settings', admin, {**s, 'rules': [{**s['rules'][2], 'amount': None}]})
check('fine rule without an amount refused', st == 400, r)
st, r = call('GET', '/admin/escalation/settings', buyer)
check('agents cannot read escalation settings', st == 403, st)

# ---------- Requests: acknowledge, escalate ----------
st, inv = call('GET', '/inventory', coastal)
ek = next(i for i in inv if 'EK 511 (Coastal block)' in i['title'])
req = {'inventoryId': ek['id'], 'quantity': 1, 'travelDate': None, 'travellers': [{'name': 'Ravi'}], 'customerName': 'Ravi', 'customerPhone': '9000000001', 'notes': None}
st, b1 = call('POST', '/bookings', buyer, req)
st2, b2 = call('POST', '/bookings', buyer, {**req, 'travellers': [{'name': 'Mala'}], 'customerName': 'Mala'})
check('two requests created (pending)', st == 200 and st2 == 200 and b1['status'] == 'Pending' and b2['status'] == 'Pending', (st, b1, st2))
check('supplier alerted on the new request', any('request' in n.lower() for n in notes(coastal)), notes(coastal)[:5])
st, r = call('POST', f"/bookings/{b1['id']}/acknowledge", buyer)
check('buyer cannot acknowledge', st == 404, st)
st, a1 = call('POST', f"/bookings/{b1['id']}/acknowledge", coastal)
check('supplier acknowledges request 1', st == 200 and a1['acknowledgedAt'], a1)
check('buyer told the supplier is on it', 'Supplier is on it' in notes(buyer), notes(buyer)[:5])
sql("UPDATE Bookings SET CreatedAt = datetime('now', '-45 minutes') WHERE Id IN (?, ?)", b1['id'], b2['id'])
st, run = call('POST', '/admin/escalation/run', admin)
check('escalation run finds the unacknowledged request', st == 200 and run['alerts'] >= 1, run)
x1 = call('GET', f"/bookings/{b1['id']}", buyer)[1]; x2 = call('GET', f"/bookings/{b2['id']}", buyer)[1]
check('acknowledged request not escalated', not x1['escalatedAt'] and not x1['slaDelayed'], x1)
check('unacknowledged request escalated and marked SLA delayed', x2['escalatedAt'] and x2['slaDelayed'], x2)
check('supplier gets the urgent alert', 'Urgent: booking request waiting' in notes(coastal), notes(coastal)[:5])
check('buyer (customer\'s owner) alerted', "Supplier hasn't answered yet" in notes(buyer), notes(buyer)[:5])
check('MP4 admin alerted', 'SLA delay: request not acknowledged' in notes(admin), notes(admin)[:5])
st, run2 = call('POST', '/admin/escalation/run', admin)
st, pen = call('GET', '/admin/penalties?days=30', admin)
nack = [b for b in pen['breaches'] if b['kind'] == 'NotAcknowledged' and b['bookingReference'] == b2['reference']]
check('breach recorded once (re-run does not duplicate)', len(nack) == 1 and nack[0]['seller'] == 'Coastal Beach Festivals', nack)
st, mine = call('GET', '/trust/penalties', coastal)
check('supplier sees own breach', st == 200 and any(b['id'] == nack[0]['id'] for b in mine['breaches']), mine)
st, other = call('GET', '/trust/penalties', globe)
check('other agents do not see it', not any(b['id'] == nack[0]['id'] for b in other['breaches']), other)

# ---------- Booking (PNR) chat ----------
st, t = call('POST', f"/chat/Booking/{b2['id']}", buyer, {'body': 'Any update on this request?', 'attachmentUrl': None})
check('buyer writes in the booking chat', st == 200 and t['messages'][-1]['mine'] and t['messages'][-1]['senderRole'] == 'Buyer', t)
st, t = call('GET', f"/chat/Booking/{b2['id']}", coastal)
check('seller reads it', st == 200 and t['messages'][-1]['body'] == 'Any update on this request?' and not t['messages'][-1]['mine'], t)
check('seller alerted about the message', any(n.startswith('New message: Booking') for n in notes(coastal)), notes(coastal)[:5])
st, r = call('GET', f"/chat/Booking/{b2['id']}", globe)
check('another agency cannot read the booking chat', st == 404, st)
st, r = call('POST', f"/chat/Booking/{b2['id']}", coastal, {'body': '', 'attachmentUrl': 'javascript:alert(1)'})
check('unsafe attachment link refused', st == 400, r)
st, t = call('POST', f"/chat/Booking/{b2['id']}", admin, {'body': 'MP4 support here, following up.', 'attachmentUrl': None})
check('MP4 support joins the booking chat', st == 200 and t['messages'][-1]['senderRole'] == 'Support' and t['messages'][-1]['senderName'] == 'MP4 Support', t['messages'][-1] if st == 200 else t)
st, inbox = call('GET', '/chat/inbox', coastal)
check('booking chat in the seller\'s inbox', any(r['kind'] == 'Booking' and r['id'] == b2['id'] for r in inbox), inbox)

# ---------- Support chat ----------
st, t = call('POST', '/chat/Support/0', buyer, {'body': 'How do I add a sub-agent?', 'attachmentUrl': None})
check('agent writes to MP4 support', st == 200 and t['messages'][-1]['senderRole'] == 'Agent', t)
st, rows = call('GET', '/admin/chats', admin)
row = next((r for r in rows if r['kind'] == 'Support' and r['id'] == buyer_id), None)
check('admin inbox shows it waiting for support', row and row['waitingForSupport'], rows[:3])
st, t = call('POST', f"/chat/Support/{buyer_id}", admin, {'body': 'Go to My portal > Sub-agents.', 'attachmentUrl': None})
st, t = call('GET', '/chat/Support/0', buyer)
check('agent sees the support reply', t['messages'][-1]['senderRole'] == 'Support', t['messages'])
glob_id = (lambda m: (m.get('user') or m)['id'])(call('GET', '/auth/me', globe)[1])
st, r = call('GET', f'/chat/Support/{glob_id}', buyer)
check('agent cannot open another agent\'s support chat', st == 404, st)

# ---------- Complaints ----------
st, cats = call('GET', '/complaints/categories', buyer)
check('complaint categories', st == 200 and 'Refund' in cats, cats)
st, c = call('POST', '/complaints', buyer, {'bookingId': b2['id'], 'category': 'No response from supplier', 'subject': 'Supplier not answering', 'description': 'Waited for an hour.'})
check('buyer raises a complaint on the booking', st == 200 and c['againstSeller'] == 'Coastal Beach Festivals' and c['status'] == 'Open' and c['reference'].startswith('REQ'), c)  # booking problems are requests to suppliers (REQ…) since 23 Nov 2026
st, r = call('POST', '/complaints', globe, {'bookingId': b2['id'], 'category': 'Other', 'subject': 'x', 'description': 'y'})
check('cannot complain about someone else\'s booking', st == 404, r)
check('supplier sees the complaint about them', any(x['id'] == c['id'] for x in call('GET', '/complaints', coastal)[1]), None)
check('other agents do not', not any(x['id'] == c['id'] for x in call('GET', '/complaints', globe)[1]), None)
check('admin alerted about the complaint', 'New complaint' in notes(admin), notes(admin)[:5])
st, t = call('POST', f"/chat/Complaint/{c['id']}", coastal, {'body': 'Sorry, we were offline. Confirming now.', 'attachmentUrl': None})
check('supplier replies in the complaint chat', st == 200 and t['messages'][-1]['senderRole'] == 'Supplier', t)
st, r = call('GET', f"/chat/Complaint/{c['id']}", globe)
check('outsider cannot read the complaint chat', st == 404, st)
upd = {'status': 'Resolved', 'priority': 'High', 'assignedTo': 'Asha', 'resolution': None, 'upheld': True}
st, r = call('PUT', f"/admin/complaints/{c['id']}", admin, upd)
check('cannot resolve without a resolution', st == 400, r)
st, r = call('PUT', f"/admin/complaints/{c['id']}", admin, {**upd, 'resolution': 'Supplier confirmed; reminded about acknowledging.'})
check('admin resolves and upholds it', st == 200, r)
cx = next(x for x in call('GET', '/complaints', buyer)[1] if x['id'] == c['id'])
check('agent sees resolved with resolution', cx['status'] == 'Resolved' and cx['resolution'] and cx['upheld'] and cx['messages'] == 1, cx)
st, pen = call('GET', '/admin/penalties?days=30', admin)
check('upheld complaint recorded as a breach', any(b['kind'] == 'Complaint' and b['seller'] == 'Coastal Beach Festivals' for b in pen['breaches']), pen['breaches'][:3])

# ---------- Manual penalties ----------
coastal_id = nack[0]['sellerId']
score0 = call('GET', '/trust', coastal)[1]['trustScore']
st, r = call('POST', '/admin/penalties', admin, {'sellerId': coastal_id, 'kind': 'ScoreDeduction', 'reason': 'Repeated slow answers', 'points': None, 'amount': None, 'days': 30})
check('deduction without points refused', st == 400, r)
st, r = call('POST', '/admin/penalties', admin, {'sellerId': coastal_id, 'kind': 'ScoreDeduction', 'reason': 'Repeated slow answers', 'points': 10, 'amount': None, 'days': 30})
check('admin applies a score deduction', st == 200, r)
score1 = call('GET', '/trust', coastal)[1]['trustScore']
check('trust score drops by the points', score1 == max(0, score0 - 10), (score0, score1))
check('supplier alerted about the penalty', 'Service-level penalty' in notes(coastal), notes(coastal)[:5])
ded = next(p for p in call('GET', '/admin/penalties', admin)[1]['penalties'] if p['kind'] == 'ScoreDeduction' and p['status'] == 'Active')
st, r = call('POST', f"/admin/penalties/{ded['id']}/cancel", admin, {'note': ''})
check('cancel without a reason refused', st == 400, r)
st, r = call('POST', f"/admin/penalties/{ded['id']}/cancel", admin, {'note': 'Supplier had a system outage'})
check('admin cancels the deduction', st == 200, r)
check('score restored', call('GET', '/trust', coastal)[1]['trustScore'] == score0, call('GET', '/trust', coastal)[1]['trustScore'])

page = call('GET', '/marketplace?pageSize=100', buyer)[1]
check('Coastal on the Marketplace before suspension', any(i['seller']['agencyName'] == 'Coastal Beach Festivals' for i in page['items']), None)
st, r = call('POST', '/admin/penalties', admin, {'sellerId': coastal_id, 'kind': 'Suspension', 'reason': 'Serious complaint', 'points': None, 'amount': None, 'days': 7})
check('admin suspends from the Marketplace (gate off)', st == 200, r)
page = call('GET', '/marketplace?pageSize=100', buyer)[1]
check('suspended supplier\'s listings leave the open Marketplace', not any(i['seller']['agencyName'] == 'Coastal Beach Festivals' for i in page['items']), [i['seller']['agencyName'] for i in page['items']])
card = call('GET', '/trust', coastal)[1]
check('supplier sees why', 'suspended' in (card.get('holdReason') or ''), card.get('holdReason'))
sus = next(p for p in call('GET', '/admin/penalties', admin)[1]['penalties'] if p['kind'] == 'Suspension' and p['status'] == 'Active')
call('POST', f"/admin/penalties/{sus['id']}/cancel", admin, {'note': 'Resolved with the buyer'})
page = call('GET', '/marketplace?pageSize=100', buyer)[1]
check('cancelled suspension: back on the Marketplace', any(i['seller']['agencyName'] == 'Coastal Beach Festivals' for i in page['items']), None)

# Fine goes on the monthly platform-fee bill; a billed fine cannot be cancelled.
st, r = call('POST', '/admin/penalties', admin, {'sellerId': coastal_id, 'kind': 'Fine', 'reason': 'Refund overdue', 'points': None, 'amount': 500, 'days': None})
fine = next(p for p in call('GET', '/admin/penalties', admin)[1]['penalties'] if p['kind'] == 'Fine')
check('admin applies a fine', st == 200 and fine['amount'] == 500, fine)
sql("UPDATE Penalties SET CreatedAt = datetime('now', '-40 days') WHERE Id = ?", fine['id'])
st, run = call('POST', '/admin/platform-fees/run', admin)
summary = call('GET', '/platform-fees', coastal)[1]
check('fine billed on the platform-fee bill', st == 200 and any(b['amount'] >= 500 for b in summary['bills']), (run, summary['bills']))
st, r = call('POST', f"/admin/penalties/{fine['id']}/cancel", admin, {'note': 'x'})
check('billed fine cannot be cancelled here', st == 400 and 'bill' in r['message'], r)

# ---------- Automatic penalty rules ----------
st, s2 = call('PUT', '/admin/escalation/settings', admin, {**s, 'penaltiesEnabled': True, 'rules': [{'key': 'warn2', 'name': '2 breaches: warning', 'count': 2, 'withinDays': 30, 'kind': 'Warning', 'points': None, 'amount': None, 'days': None}]})
check('admin switches the penalty program on with a rule', st == 200 and s2['penaltiesEnabled'], s2)
st, run = call('POST', '/admin/escalation/run', admin)
auto = [p for p in call('GET', '/admin/penalties', admin)[1]['penalties'] if p['ruleKey'] == 'warn2' and p['sellerId'] == coastal_id]
check('rule applies a warning automatically', st == 200 and run['penalties'] >= 1 and len(auto) == 1 and auto[0]['seller'] == 'Coastal Beach Festivals' and auto[0]['createdBy'] == 'System', (run, auto))
call('POST', '/admin/escalation/run', admin)
check('rule applies once per window', len([p for p in call('GET', '/admin/penalties', admin)[1]['penalties'] if p['ruleKey'] == 'warn2' and p['sellerId'] == coastal_id]) == 1, None)
st, r = call('POST', f"/admin/breaches/{nack[0]['id']}/excuse", admin, {'note': 'Network outage'})
ex = next(b for b in call('GET', '/admin/penalties?days=30', admin)[1]['breaches'] if b['id'] == nack[0]['id'])
check('admin excuses a breach', st == 200 and ex['excused'] and ex['excuseNote'] == 'Network outage', ex)

print('\nFAILURES:', ', '.join(fails) if fails else 'none')
sys.exit(1 if fails else 0)
