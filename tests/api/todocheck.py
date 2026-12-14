"""To-do: automatic items from bookings / payments (seller and buyer side, each sees only its own), own tasks (add, edit, done, delete, privacy), count.
Run on fresh demo data (bash tests/run-suites.sh todocheck)."""
import json, sys, datetime, urllib.request as u, urllib.error
sys.stdout.reconfigure(encoding='utf-8')
B = 'http://127.0.0.1:5082/api'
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
def todo(t):
    st, d = call('GET', '/todo', t); assert st == 200, (st, d); return d
def keys(d): return {i['key'] for i in d['items']}

coastal = login('coastal@eventgaruda.com'); globe = login('globe@eventgaruda.com'); skyline = login('skyline@eventgaruda.com'); admin = login('admin@eventgaruda.com', 'Admin@1234')
now = datetime.datetime.now(datetime.UTC)

# ---- Automatic items: a booking request ----
items = call('GET', '/marketplace?q=Goa%20Beach&pageSize=50', globe)[1]['items']
goa = next(i for i in items if i['title'].startswith('Goa Beach Escape'))
st, bk = call('POST', '/bookings', globe, {'inventoryId': goa['id'], 'quantity': 1, 'customerName': 'To Do', 'customerPhone': '9000000771', 'payDirect': True, 'travellers': [{'name': 'To Do'}], 'rate': None})
check('buyer sends a booking request', st == 200 and bk['status'] == 'Pending', (st, bk))
bid = bk['id']; ref = bk['reference']
d = todo(coastal)
req = next((i for i in d['items'] if i['key'] == f'req:{bid}'), None)
check('seller: "Acknowledge the request" with SLA due time and a link to the booking', req and req['side'] == 'Selling' and req['dueAt'] and req['link'] == f'/app/sales?q={ref}'
      and req['counterparty'] and req['reference'] == ref, req)
check('buyer does not get the seller\'s request item', f'req:{bid}' not in keys(todo(globe)))
check('an unrelated agency sees nothing of it', not any(ref == i.get('reference') for i in todo(skyline)['items']))

# Counter offer: moves to the buyer.
st, _ = call('POST', f'/bookings/{bid}/counter', coastal, {'unitPrice': goa.get('price') or 1000, 'note': 'Best rate'})
check('seller sends a counter offer', st == 200, st)
check('the request item leaves the seller\'s list', f'req:{bid}' not in keys(todo(coastal)))
co = next((i for i in todo(globe)['items'] if i['key'] == f'counter:{bid}'), None)
check('buyer: "Accept or decline the counter offer"', co and co['side'] == 'Buying' and co['link'] == f'/app/trips?q={ref}', co)
st, _ = call('POST', f'/bookings/{bid}/counter/accept', globe)
check('buyer accepts the counter offer', st == 200, st)
check('counter item gone after accepting', f'counter:{bid}' not in keys(todo(globe)))

# Accepting the counter confirms the booking, with no ticket yet: "Add the ticket / PNR", gone once the PNR is added.
check('accepting the counter confirms the booking', call('GET', f'/bookings/{bid}', globe)[1]['status'] == 'Confirmed')
tk = next((i for i in todo(coastal)['items'] if i['key'] == f'ticket:{bid}'), None)
check('seller: ticket to issue with a deadline', tk and tk['dueAt'] and not tk['overdue'] and tk['side'] == 'Selling', tk)
st, _ = call('PUT', f'/bookings/{bid}/fulfilment', coastal, {'supplierReference': 'PNR-TODO', 'ticketDetails': None, 'attachmentUrl': None})
check('ticket item gone after adding the PNR', st == 200 and f'ticket:{bid}' not in keys(todo(coastal)), st)

# Payments: the buyer's instalment due (30% on confirmation) shows as "Pay".
pay = [i for i in todo(globe)['items'] if i['key'] == f'pay:b:{bid}']
check('buyer: payment due item links to Payments follow-up (To pay)', pay and pay[0]['link'] == '/app/payments?tab=pay', [i['key'] for i in todo(globe)['items']])

# ---- Own tasks ----
yesterday = (now - datetime.timedelta(days=1)).isoformat()
st, t1 = call('POST', '/todo/tasks', globe, {'title': '  Call the Sharma family  ', 'notes': 'Kerala quote', 'dueAt': yesterday, 'priority': 3, 'assignedTo': 'Anu', 'reference': ref})
check('add a task (title trimmed)', st == 200 and t1['title'] == 'Call the Sharma family' and t1['priority'] == 3 and t1['assignedTo'] == 'Anu', (st, t1))
check('a task due yesterday is overdue', t1['overdue'] is True, t1)
st, t2 = call('POST', '/todo/tasks', globe, {'title': 'Send the brochure', 'priority': 9})
check('task without a date; priority clamped to 1..3', st == 200 and t2['dueAt'] is None and t2['priority'] == 3 and not t2['overdue'], t2)
st, e = call('POST', '/todo/tasks', globe, {'title': '   '})
check('empty title refused', st == 400, (st, e))
d = todo(globe)
check('tasks listed with the work items', {t1['id'], t2['id']} <= {t['id'] for t in d['tasks']}, d['tasks'])
cnt = call('GET', '/todo/count', globe)[1]
check('count: work items + tasks due by today, overdue counted', cnt['total'] == len(d['items']) + 1 and cnt['overdue'] >= 1 and cnt['tasks'] == 1, (cnt, len(d['items'])))

check('another agency cannot see the task', t1['id'] not in {t['id'] for t in todo(coastal)['tasks']})
check('another agency cannot edit it', call('PUT', f"/todo/tasks/{t1['id']}", coastal, {'title': 'x'})[0] == 404)
check('another agency cannot tick it', call('POST', f"/todo/tasks/{t1['id']}/done", coastal)[0] == 404)
check('another agency cannot delete it', call('DELETE', f"/todo/tasks/{t1['id']}", coastal)[0] == 404)

tomorrow = (now + datetime.timedelta(days=1)).isoformat()
st, t1b = call('PUT', f"/todo/tasks/{t1['id']}", globe, {'title': 'Call the Sharma family', 'notes': None, 'dueAt': tomorrow, 'priority': 2, 'assignedTo': None, 'reference': None})
check('edit: new date is no longer overdue, notes cleared', st == 200 and not t1b['overdue'] and t1b['notes'] is None and t1b['priority'] == 2, (st, t1b))
st, dn = call('POST', f"/todo/tasks/{t2['id']}/done", globe)
check('tick a task done', st == 200 and dn['done'] and dn['doneAt'], dn)
check('done task stays in the list (last 30 days) as done', any(t['id'] == t2['id'] and t['done'] for t in todo(globe)['tasks']))
st, un = call('POST', f"/todo/tasks/{t2['id']}/done?done=false", globe)
check('undo', st == 200 and not un['done'] and un['doneAt'] is None, un)
st, _ = call('DELETE', f"/todo/tasks/{t2['id']}", globe)
check('delete', st == 204 and t2['id'] not in {t['id'] for t in todo(globe)['tasks']}, st)

# ---- Others ----
check('needs a login', call('GET', '/todo')[0] == 401)
srt = todo(coastal)['items']
check('overdue items come first', all(not srt[k]['overdue'] or all(x['overdue'] for x in srt[:k]) for k in range(len(srt))), [i['overdue'] for i in srt])

# ---- Admin team: work by role, tasks given to another admin ----
uid = datetime.datetime.now().strftime('%H%M%S%f')[:9]
def member(role, n):
    st, m = call('POST', '/admin/team', admin, {'firstName': f'{role}{n}', 'lastName': 'Todo', 'email': f'todo.{role.lower()}.{uid}@m4t.test', 'phone': f'9{n}{uid[:8]}',
                                                'password': 'Admin@1234x', 'role': role})
    assert st == 200, (st, m)
    return m['id'], login(f'todo.{role.lower()}.{uid}@m4t.test', 'Admin@1234x')
fin_id, fin = member('Finance', 1); sup_id, sup = member('Support', 2); ro_id, ro = member('ReadOnly', 3)

st, tk = call('POST', '/support/tickets', globe, {'subject': 'To-do support check', 'message': 'Please help', 'bookingReference': None})
check('agency raises a support ticket', st == 200, (st, tk))
def akeys(t): return [i for i in todo(t)['items']]
sa = akeys(admin); fi = akeys(fin); su = akeys(sup)
check('super admin: support ticket in the Support section', any(i['kind'] == 'Support ticket' and i['title'] == 'To-do support check' and i['side'] == 'Support' and i['link'] == '/admin/support' for i in sa),
      [i['kind'] for i in sa])
check('support admin sees the ticket', any(i['title'] == 'To-do support check' for i in su))
check('finance admin does not see support work', not any(i['side'] == 'Support' for i in fi), {i['side'] for i in fi})
check('support admin does not see finance or platform work', not any(i['side'] in ('Finance', 'Platform') for i in su), {i['side'] for i in su})
check('super admin sections are Support / Finance / Platform only', {i['side'] for i in sa} <= {'Support', 'Finance', 'Platform'}, {i['side'] for i in sa})
check('read-only admin has no work items', todo(ro)['items'] == [])

ppl = call('GET', '/todo/people', admin)[1]
check('admin team list for assigning (agencies get none)', {fin_id, sup_id} <= {p['id'] for p in ppl} and call('GET', '/todo/people', globe)[1] == [], ppl)
check('an agency cannot give a task to an admin', call('POST', '/todo/tasks', globe, {'title': 'x', 'assignToUserId': fin_id})[0] == 403)
agent_id = call('GET', '/auth/me', globe)[1]['id']
check('an admin cannot give a task to an agency', call('POST', '/todo/tasks', admin, {'title': 'x', 'assignToUserId': agent_id})[0] == 400)

st, g = call('POST', '/todo/tasks', admin, {'title': 'Call the bank about settlement', 'dueAt': yesterday, 'priority': 3, 'assignToUserId': fin_id})
check('super admin gives Finance a task', st == 200 and g['doneBy'] and not g['mine'], (st, g))
ft = next((t for t in todo(fin)['tasks'] if t['id'] == g['id']), None)
check('finance sees it as theirs, "from" the super admin, overdue', ft and ft['mine'] and ft['givenBy'] and ft['overdue'], ft)
check('the task counts for Finance, not for the giver', call('GET', '/todo/count', fin)[1]['tasks'] >= 1 and all(not (t['id'] == g['id'] and t['mine']) for t in todo(admin)['tasks']))
nf = call('GET', '/notifications?take=5', fin)[1]['items']
check('finance gets a bell alert "New task for you"', any(n['title'] == 'New task for you' and n['link'] == '/admin/todo' for n in nf), [n['title'] for n in nf])
check('support (not involved) cannot touch it', call('POST', f"/todo/tasks/{g['id']}/done", sup)[0] == 404)
st, d2 = call('POST', f"/todo/tasks/{g['id']}/done", fin)
check('finance ticks it done', st == 200 and d2['done'], d2)
na = call('GET', '/notifications?take=5', admin)[1]['items']
check('the giver gets "Task done"', any(n['title'] == 'Task done' and 'Call the bank' in n['message'] for n in na), [n['title'] for n in na])
check('the giver sees it done in their list', any(t['id'] == g['id'] and t['done'] for t in todo(admin)['tasks']))
st, re = call('PUT', f"/todo/tasks/{g['id']}", admin, {'title': 'Call the bank about settlement', 'priority': 2, 'assignToUserId': sup_id})
check('giver hands it to Support instead', st == 200 and re['userId'] == sup_id, (st, re))
check('Support now has it; Finance no longer', any(t['id'] == g['id'] for t in todo(sup)['tasks']) and not any(t['id'] == g['id'] for t in todo(fin)['tasks']))
check('giver can delete it', call('DELETE', f"/todo/tasks/{g['id']}", admin)[0] == 204)

print('\n' + ('ALL OK' if not fails else f'{len(fails)} FAILED: {fails}'))
sys.exit(1 if fails else 0)
