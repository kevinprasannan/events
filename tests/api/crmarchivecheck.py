"""CRM archive and clean-up of closed leads (owner, 25 Nov 2026: "when close, is there a purge option?"; chose archive, an automatic
clean-up per agency (off by default) and an admin limit for the whole platform). A closed lead can be moved to the archive (off the board /
list, on the Archive tab) and restored; open leads can't; the agency sets "archive after N months" / "delete after N months (6+)"; admin
sets the longest any agency keeps closed leads. The clean-up is run "as of" a later date through the admin run call.
Run on a normally started API with demo data: python tests/api/crmarchivecheck.py
"""
import json, sys, datetime as dt, urllib.request as u, urllib.error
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

ag = login('coastal@eventgaruda.com'); admin = login('admin@eventgaruda.com', 'Admin@1234')
def lead(title, stage=None):
    st, d = call('POST', '/crm/leads', ag, {'title': title, 'contactName': 'Arun', 'contactPhone': '+91 90000 11111', 'source': 'Phone', 'currency': 'INR', 'priority': 2, 'tags': []})
    lid = d['lead']['id']
    if stage: call('POST', f'/crm/leads/{lid}/stage', ag, {'stage': stage, 'lostReason': 'Price too high' if stage == 'Lost' else None})
    return lid
ids = lambda archived=False: [x['id'] for x in call('GET', f'/crm/leads?archived={str(archived).lower()}', ag)[1]]

won = lead('Archive test: won', 'Won'); opn = lead('Archive test: still open')
st, r = call('POST', f'/crm/leads/{opn}/archive', ag, {'archive': True})
check('an open lead cannot go to the archive', st == 400, (st, r))
st, r = call('POST', f'/crm/leads/{won}/archive', ag, {'archive': True})
check('a won lead moves to the archive', st == 200 and r['lead']['archivedAt'], (st, r))
check('… off the board / list, on the Archive tab', won not in ids() and won in ids(True))
st, r = call('POST', f'/crm/leads/{won}/archive', ag, {'archive': False})
check('restore brings it back', st == 200 and not r['lead']['archivedAt'] and won in ids() and won not in ids(True), (st, r and r.get('lead', {}).get('archivedAt')))
call('POST', f'/crm/leads/{won}/archive', ag, {'archive': True})
call('POST', f'/crm/leads/{won}/stage', ag, {'stage': 'Negotiating'})
check('reopening an archived lead takes it off the archive', won in ids() and won not in ids(True))
call('POST', f'/crm/leads/{won}/stage', ag, {'stage': 'Won'})

st, c = call('GET', '/crm/cleanup', ag)
check('clean-up is off by default (never archive, never delete)', st == 200 and c['archiveAfterMonths'] == 0 and c['deleteAfterMonths'] == 0, c)
st, r = call('PUT', '/crm/cleanup', ag, {'archiveAfterMonths': 0, 'deleteAfterMonths': 3})
check('delete needs at least 6 months', st == 400, (st, r))
st, r = call('PUT', '/crm/cleanup', ag, {'archiveAfterMonths': 12, 'deleteAfterMonths': 6})
check('archive must come before delete', st == 400, (st, r))
st, r = call('PUT', '/crm/cleanup', login('neha@eventgaruda.com'), {'archiveAfterMonths': 1, 'deleteAfterMonths': 0})
check('a read-only staff login cannot change it', st == 403, (st, r))
st, c = call('PUT', '/crm/cleanup', ag, {'archiveAfterMonths': 1, 'deleteAfterMonths': 6})
check('agency saves: archive after 1 month, delete after 6', st == 200 and c['archiveAfterMonths'] == 1 and c['deleteAfterMonths'] == 6, (st, c))
check('nothing happens to a lead closed today', won in ids() and opn in ids())

at = lambda days: (dt.datetime.utcnow() + dt.timedelta(days=days)).strftime('%Y-%m-%dT%H:%M:%S')
st, r = call('POST', f'/admin/crm-cleanup/run?at={at(40)}', admin)
check('a month later: the closed lead is archived, the open one stays', st == 200 and won in ids(True) and opn in ids(), (st, r))
st, r = call('POST', f'/admin/crm-cleanup/run?at={at(200)}', admin)
check('6+ months later: the closed lead is deleted for good, the open one stays', call('GET', f'/crm/leads/{won}', ag)[0] == 404 and opn in ids(), (st, r))
call('PUT', '/crm/cleanup', ag, {'archiveAfterMonths': 0, 'deleteAfterMonths': 0})

st, r = call('PUT', '/admin/crm-cleanup', admin, {'maxKeepMonths': 3})
check('admin limit: at least 6 months', st == 400, (st, r))
st, r = call('PUT', '/admin/crm-cleanup', admin, {'maxKeepMonths': 12})
check('admin sets: keep closed leads at most 12 months', st == 200 and r['maxKeepMonths'] == 12, (st, r))
st, r = call('PUT', '/crm/cleanup', ag, {'archiveAfterMonths': 0, 'deleteAfterMonths': 18})
check("an agency can't keep them longer than the admin's limit", st == 400, (st, r))
check('agencies see the limit', call('GET', '/crm/cleanup', ag)[1]['maxKeepMonths'] == 12)
lost = lead('Archive test: lost', 'Lost')
call('POST', f'/admin/crm-cleanup/run?at={at(380)}', admin)
check("past the admin's limit: deleted even with the agency's clean-up off", call('GET', f'/crm/leads/{lost}', ag)[0] == 404 and opn in ids())
call('PUT', '/admin/crm-cleanup', admin, {'maxKeepMonths': 0})
check('agencies cannot use the admin calls', call('PUT', '/admin/crm-cleanup', ag, {'maxKeepMonths': 6})[0] == 403)
call('DELETE', f'/crm/leads/{opn}', ag)

print('\n' + (f'{len(fails)} FAILED: ' + ', '.join(fails) if fails else 'ALL OK'))
sys.exit(1 if fails else 0)
