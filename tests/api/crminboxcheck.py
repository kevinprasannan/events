"""CRM inbox, labels, spam and the CRM dashboard (owner, 27 Nov 2026: "CRM how set a lead continue .. like inboxes or labels .. delete spam mail ..
report CRM usage level and SLA level .. analytical view and dashboard way"; chose Inbox + labels, Spam folder + block sender, agency + MP4 admin reports).
Emails come in through the Mailgun webhook like mailincheck.py. Run on a normally started API with demo data: python tests/api/crminboxcheck.py
"""
import json, sys, uuid, urllib.parse, urllib.request as u, urllib.error
sys.stdout.reconfigure(encoding='utf-8')
B = 'http://127.0.0.1:5082/api'
fails = []
def call(m, p, t=None, b=None, form=None):
    h = {'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + t} if t else {})}
    data = json.dumps(b).encode() if b is not None else None
    if form is not None: h['Content-Type'] = 'application/x-www-form-urlencoded'; data = urllib.parse.urlencode(form).encode()
    r = u.Request(B + p, method=m, data=data, headers=h)
    try:
        with u.urlopen(r, timeout=90) as res:
            body = res.read(); return res.status, (json.loads(body) if body else None)
    except urllib.error.HTTPError as e:
        body = e.read()
        try: return e.code, json.loads(body) if body else None
        except Exception: return e.code, body.decode()[:300]
def check(name, ok, info=None):
    print(('OK   ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {info}'))
    if not ok: fails.append(name)
def login(i, pw='Demo@1234'): return call('POST', '/auth/login', b={'identifier': i, 'password': pw})[1]['token']

admin = login('admin@eventgaruda.com', 'Admin@1234'); ag = login('coastal@eventgaruda.com')
RUN = uuid.uuid4().hex[:6]
ALL = ['Basic', 'BasicPlus', 'Premium', 'PremiumPlus', 'PremiumPlusApi']
st, v = call('PUT', '/admin/mail-in', admin, {'enabled': True, 'mode': 'Mailgun', 'plans': ALL, 'mailbox': '', 'imapHost': '', 'imapPort': 993, 'imapSsl': True, 'imapUser': '',
    'imapPassword': None, 'imapFolder': 'INBOX', 'inboundDomain': 'in.agency.test', 'localPart': 'enquiry', 'useAi': False, 'replyFromCrm': True})
token = v['webhookUrl'].rsplit('/', 1)[-1]
call('PUT', '/crm/mail-in', ag, {'enabled': True})
addr = call('GET', '/crm/mail-in', ag)[1]['address']
def mail(frm, subject, body, headers='[]', **kw):
    f = {'recipient': addr, 'sender': frm, 'from': frm, 'subject': subject, 'body-plain': body, 'Message-Id': f'<{uuid.uuid4()}@mail.example.com>', 'message-headers': headers, 'attachment-count': '0'}
    f.update(kw); return call('POST', f'/mail-in/{token}', form=f)[1]
def leads(q=''): return call('GET', f'/crm/leads?{q}', ag)[1]
def lead_of(email, q='folder=all'): return next((l for l in leads(q) if l.get('contactEmail') == email), None)

# ---- Inbox: unread, folders, labels ----
cust = f'ravi.{RUN}@example.com'
r = mail(f'Ravi K <{cust}>', 'Kashmir family trip', 'Hello, 4 adults to Srinagar in May for 6 nights. Please send options.')
check('a real enquiry becomes a lead', r['status'] == 'New lead', r)
l = lead_of(cust)
check('new email lead is unread and shows a preview line', l and l['unread'] and 'Srinagar' in (l.get('lastText') or ''), l)
st, f = call('GET', '/crm/folders', ag)
check('folders: counts incl. unread / email / spam; default labels', st == 200 and f['counts']['unread'] >= 1 and f['counts']['email'] >= 1 and any(x['name'] == 'Hot' for x in f['labels']), f)
check('unread folder lists it', any(x['id'] == l['id'] for x in leads('folder=unread')))
call('GET', f"/crm/leads/{l['id']}", ag)
check('opening the lead marks it read', not lead_of(cust)['unread'])
st, r = call('POST', '/crm/leads/bulk', ag, {'ids': [l['id']], 'action': 'unread'})
check('mark unread again', st == 200 and lead_of(cust)['unread'], r)
st, r = call('POST', '/crm/leads/bulk', ag, {'ids': [l['id']], 'action': 'star'})
check('star', st == 200 and any(x['id'] == l['id'] for x in leads('folder=starred')), r)
st, r = call('POST', '/crm/leads/bulk', ag, {'ids': [l['id']], 'action': 'label', 'label': 'Family'})
check('label added', st == 200 and 'Family' in lead_of(cust)['tags'], r)
check('label filter (tag=Family) finds it', any(x['id'] == l['id'] for x in leads('tag=Family')))
st, s = call('PUT', '/crm/labels', ag, {'labels': [{'name': 'Families', 'color': 'blue'}, {'name': 'Hot', 'color': 'red'}, {'name': f'VIP{RUN}', 'color': 'violet'}], 'renames': {'Family': 'Families'}})
check('labels saved; a renamed label follows on the leads', st == 200 and 'Families' in lead_of(cust)['tags'], (st, s))
call('PUT', '/crm/labels', ag, {'labels': [{'name': 'Hot', 'color': 'red'}, {'name': f'VIP{RUN}', 'color': 'violet'}]})
check('a removed label comes off the leads', 'Families' not in lead_of(cust)['tags'])

# ---- Conversation continues: merge, move an email ----
r = mail(f'Ravi K <{cust}>', 'Another question', 'Also, can you quote houseboat in Srinagar?')
check('same customer, new subject = a second lead', r['status'] == 'New lead', r)
two = [x for x in leads() if x.get('contactEmail') == cust]
check('two leads for the customer', len(two) == 2, len(two))
newer, older = sorted(two, key=lambda x: -x['id'])
st, d = call('POST', f"/crm/leads/{newer['id']}/merge", ag, {'intoId': older['id']})
check('merge: the newer lead moves into the older one', st == 200 and d['lead']['id'] == older['id'] and len([x for x in leads() if x.get('contactEmail') == cust]) == 1, (st, d))
st, em = call('GET', f"/crm/leads/{older['id']}/emails", ag)
check('both emails are on the merged lead', st == 200 and len(em) == 2, em)
st, d = call('POST', f"/crm/emails/{em[-1]['id']}/move", ag, {'toLeadId': None})
check('move an email to a new lead', st == 200 and d['lead']['id'] != older['id'] and d['lead']['kind'] == 'Email', (st, d))
moved = d['lead']['id']
st, d = call('POST', f"/crm/emails/{em[-1]['id']}/move", ag, {'toLeadId': older['id']})
check('and back to the first lead', st == 200 and d['lead']['id'] == older['id'] and len(call('GET', f"/crm/leads/{older['id']}/emails", ag)[1]) == 2, (st, d))
call('DELETE', f'/crm/leads/{moved}', ag)

# ---- Spam ----
st, r = call('POST', '/crm/leads/bulk', ag, {'ids': [older['id']], 'action': 'spam', 'block': 'sender'})
check('report spam + block the sender', st == 200 and r['done'] == 1 and 'straight to Spam' in r['message'], r)
check('spam is out of the inbox and in the Spam folder', lead_of(cust) is None and any(x['id'] == older['id'] for x in leads('folder=spam')))
st, f = call('GET', '/crm/folders', ag)
check('blocked list has the sender', cust in f['settings']['blocked'], f['settings'])
r = mail(f'Ravi K <{cust}>', 'Kashmir again', 'Any update?')
check('a blocked sender goes straight to Spam (no new inbox lead)', r['status'].startswith('Spam') and lead_of(cust) is None, r)
st, r = call('POST', '/crm/leads/bulk', ag, {'ids': [older['id']], 'action': 'notspam'})
check('not spam: back in the inbox, sender unblocked', st == 200 and lead_of(cust) is not None and cust not in call('GET', '/crm/folders', ag)[1]['settings']['blocked'], r)

news = f'newsletter.{RUN}@deals-example.com'
r = mail(f'Deals <{news}>', 'Big sale this week', 'Best offers. Click to unsubscribe.')
check('automatic guess: a newsletter goes to Spam', r['status'].startswith('Spam'), r)
r = mail(f'Promo <noreply.{RUN}@example.org>', 'Hello', 'Hi there')
check('automatic guess: a no-reply sender goes to Spam', r['status'].startswith('Spam'), r)
r = mail(f'SEO <seo.{RUN}@example.net>', 'Rank your website on Google', 'We offer SEO services and backlinks.')
check('automatic guess: typical spam words', r['status'].startswith('Spam'), r)
r = mail(f'Bulk <bulk.{RUN}@example.net>', 'Hi', 'Plain text', headers='[["List-Unsubscribe", "<mailto:x@y.z>"]]')
check('automatic guess: List-Unsubscribe header', r['status'].startswith('Spam'), r)
st, s = call('PUT', '/crm/spam-settings', ag, {'autoSpam': False, 'spamDays': 30, 'blocked': ['@spam-co.example']})
r = mail(f'Promo <noreply2.{RUN}@example.org>', 'Hello again', 'Hi there')
check('automatic guess off: the same kind of email is a lead', r['status'] == 'New lead', r)
r = mail(f'Sales <sales.{RUN}@spam-co.example>', 'Offer', 'Buy now')
check('a blocked domain goes to Spam', r['status'].startswith('Spam'), r)
check('spam settings: owner / Manager only', call('PUT', '/crm/spam-settings', login('ravi@eventgaruda.com'), {'autoSpam': True, 'spamDays': 30, 'blocked': []})[0] in (403, 404))
call('PUT', '/crm/spam-settings', ag, {'autoSpam': True, 'spamDays': 30, 'blocked': []})
st, s = call('PUT', '/crm/spam-settings', ag, {'autoSpam': True, 'spamDays': 3, 'blocked': []})
check('spam days 7-90', st == 400, (st, s))
spamIds = [x['id'] for x in leads('folder=spam')]
bk = next((x for x in leads() if x.get('bookingId')), None)
if bk:
    st, r = call('POST', '/crm/leads/bulk', ag, {'ids': [bk['id']], 'action': 'spam'})
    check('a booking lead cannot be spam', st == 200 and r['done'] == 0 and r['skipped'] == 1, r)
st, r = call('POST', '/crm/leads/bulk', ag, {'ids': spamIds, 'action': 'delete'})
check('delete spam forever', st == 200 and r['done'] == len(spamIds) and len(leads('folder=spam')) == 0, r)
st, s = call('GET', '/crm/summary', ag)
check('summary still works', st == 200, s)

# ---- Dashboard ----
st, a = call('GET', '/crm/analytics?days=30', ag)
check('dashboard: KPIs, trend, funnel, heat 7x24, levels', st == 200 and a['leads'] > 0 and len(a['trend']) >= 30 and len(a['funnel']) == 5 and len(a['heat']) == 7 and len(a['heat'][0]) == 24
      and a['usageLevel'] in ('High', 'Medium', 'Low', 'Not using') and a['slaLevel'] in ('Excellent', 'Good', 'Fair', 'Poor', 'No data'), {k: a.get(k) for k in ('leads', 'usageLevel', 'slaLevel')} if isinstance(a, dict) else a)
me = next((p for p in a['peopleRows'] if p['id'] == 0), None)
check('people: the owner has CRM actions this period (we just worked)', me and me['actions'] > 0 and me['usageLevel'] != 'Not using', me)
st, a = call('GET', '/crm/analytics?days=365', ag)
check('a year is shown by week', st == 200 and a['trendBy'] == 'week', a.get('trendBy') if isinstance(a, dict) else a)
staff = login('ravi@eventgaruda.com') if False else None
tp = login('networkapi@eventgaruda.com')
st, a = call('GET', '/crm/analytics?days=30', tp)
check('agency with staff: rows per person', st == 200 and len(a['peopleRows']) >= 1, st)
st, a = call('GET', '/crm/analytics?days=30', login('ravi@eventgaruda.com'))
check('a Staff login sees only its own row', st == 200 and a['onlyMe'] and len(a['peopleRows']) <= 1, (st, a.get('onlyMe') if isinstance(a, dict) else a))

# ---- Admin ----
st, us = call('GET', '/admin/crm-usage?days=30', admin)
row = next((x for x in us['rows'] if x['agency'].startswith('Coastal')), None) if st == 200 else None
check('admin: CRM usage per agency with levels', st == 200 and row and row['usageLevel'] and row['slaLevel'] and sum(us['byUsage'].values()) == len(us['rows']), (st, row))
st, d = call('GET', f"/admin/crm-usage/{row['agencyId']}?days=30", admin) if row else (0, None)
check("admin: one agency's dashboard (read only)", st == 200 and d['agency'].startswith('Coastal'), st)
check('agencies cannot read admin CRM usage', call('GET', '/admin/crm-usage', ag)[0] == 403)

print('\n' + (f'{len(fails)} FAILED: ' + ', '.join(fails) if fails else 'ALL OK'))
sys.exit(1 if fails else 0)
