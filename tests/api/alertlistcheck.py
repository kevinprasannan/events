"""Alert list (owner, 28 Nov 2026: "Alerts by email only, not able to find what template, which template ... and alert interval"): every alert
with who / when / where, email on / off per alert over its group, at once vs the admin digest, the preview of the real email.
Run on a normally started API in Development: python tests/api/alertlistcheck.py
"""
import json, sys, urllib.parse, urllib.request as u, urllib.error
sys.stdout.reconfigure(encoding='utf-8')
import os
B = os.environ.get('M4T_API', 'http://127.0.0.1:5082') + '/api'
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
def row(v, t): return next((r for r in v['items'] if r['type'] == t), None)
q = urllib.parse.quote

admin = call('POST', '/auth/login', b={'identifier': 'admin@eventgaruda.com', 'password': 'Admin@1234'})[1]['token']
st, v = call('GET', '/admin/mail/alerts', admin)
check('the list: 150+ alerts, each with who and when', st == 200 and len(v['items']) >= 150 and all(r['who'] and r['when'] for r in v['items'] if '.' in r['type'] and r['label'] != r['type']), (st, v and len(v['items'])))
b = row(v, 'booking.confirmed')
check('booking confirmed: to the buyer, at once, its WhatsApp template named', b and 'buying' in b['who'].lower() and b['when'].startswith('At once') and b['waTemplate'], b)
p = row(v, 'payment.reminder')
check('payment reminder: says how often', p and 'overdue' in p['when'], p)
h = row(v, 'system.health')
check('server health: to MP4 admins, at once (not in the digest), once an hour', h and h['toAdmins'] and h['atOnce'] and 'hour' in h['when'], h)
check('sign-up emails always go', row(v, 'account.verify')['alwaysEmail'] and row(v, 'account.verify')['emailOn'])

# email off for one alert, group stays on
st, r = call('PUT', f"/admin/mail/alerts/{q('stock.low')}", admin, {'email': 'off'})
v = call('GET', '/admin/mail/alerts', admin)[1]
check('switch email off for one alert ("Low stock"), its group stays on', row(v, 'stock.low')['emailOn'] is False and row(v, 'stock.soldout')['emailOn'] is True, (row(v, 'stock.low'), row(v, 'stock.soldout')))
call('PUT', f"/admin/mail/alerts/{q('stock.low')}", admin, {'email': 'default'})
check('back to "as its group"', row(call('GET', '/admin/mail/alerts', admin)[1], 'stock.low')['emailOn'] is True)
check("account emails can't be switched off", call('PUT', f"/admin/mail/alerts/{q('account.approved')}", admin, {'email': 'off'})[0] == 400)
check('unknown alert refused', call('PUT', f"/admin/mail/alerts/{q('nope.nothing')}", admin, {'email': 'off'})[0] == 404)

# at once vs digest for an admin alert
call('PUT', f"/admin/mail/alerts/{q('plan.request')}", admin, {'atOnce': True})
check('admin alert set to "at once"', row(call('GET', '/admin/mail/alerts', admin)[1], 'plan.request')['atOnce'] is True)
g = call('GET', '/admin/mail/guard', admin)[1]
check('… the same switch the email protection uses', 'plan.request' in g['settings']['atOnce'], g['settings']['atOnce'])
call('PUT', f"/admin/mail/alerts/{q('plan.request')}", admin, {'atOnce': False})
check('… and back to the digest', row(call('GET', '/admin/mail/alerts', admin)[1], 'plan.request')['atOnce'] is False)

# preview
st, pv = call('GET', f"/admin/mail/alerts/{q('booking.confirmed')}/preview", admin)
check('preview: the email design with subject', st == 200 and '<html' in pv['html'] and pv['subject'], (st, pv and pv.get('subject')))
st, pv = call('GET', f"/admin/mail/alerts/{q('alert.*')}/preview", admin)
check('preview works for a pattern too', st == 200 and pv['html'], st)
desk = call('POST', '/auth/login', b={'identifier': 'prasannan@shreyastechsolutions.com', 'password': 'password@123'})[1]
check('Super admin can open it too', desk and call('GET', '/admin/mail/alerts', desk['token'])[0] == 200)

# ---- own templates per alert (28 Nov 2026: "edit the row templates") ----
import time
tpl = {'subject': 'Low stock: {title}', 'heading': 'Stock running low', 'badge': 'Stock alert', 'intro': 'Hello from {agency}, a quick note.', 'outro': 'Top it up on My Inventory.',
       'buttonText': 'Open my stock', 'tone': 'bad', 'waText': '{name}: {message}'}
st, r = call('PUT', f"/admin/mail/alerts/{q('stock.low')}/template", admin, tpl)
check('save an own template for "Low stock"', st == 200, (st, r))
check('the row says it has its own template', row(call('GET', '/admin/mail/alerts', admin)[1], 'stock.low')['edited'] is True)
st, t = call('GET', f"/admin/mail/alerts/{q('stock.low')}/template", admin)
check('template read back', st == 200 and t['badge'] == 'Stock alert' and t['tone'] == 'bad', t)
st, pv = call('POST', f"/admin/mail/alerts/{q('stock.low')}/preview", admin, {'template': tpl})
check('live preview: own subject, badge, heading, intro, button; WhatsApp text', st == 200 and pv['subject'].startswith('Low stock:') and 'Stock alert' in pv['html']
      and 'Stock running low' in pv['html'] and 'a quick note' in pv['html'] and 'Open my stock' in pv['html'] and ':' in pv['whatsApp'], (st, pv and pv['subject']))
whole = {'subject': 'Note: {title}', 'body': 'Dear {name},\n\n{message}\n\nSent on {date}.\n\nMP4 team'}
st, pv = call('POST', f"/admin/mail/alerts/{q('stock.low')}/preview", admin, {'template': whole})
check('whole-body text replaces the normal text (placeholders filled)', st == 200 and 'Sent on' in pv['html'] and '{date}' not in pv['html'], (st, pv and pv['subject']))
agency = call('GET', '/admin/users?q=buyer@eventgaruda.com', admin)[1]['items'][0]
call('POST', '/admin/mail/guard/try', admin, {'userId': agency['id'], 'kind': 'stock.low', 'title': 'Goa Beach Holiday'})
time.sleep(4)
log = call('GET', '/admin/mail/log', admin)[1]
check('a real "Low stock" email goes out with the own subject', any('Low stock: Goa Beach Holiday' in r['title'] for r in log), [r['title'] for r in log[:5]])
check('HTML refused (plain text only)', call('PUT', f"/admin/mail/alerts/{q('stock.low')}/template", admin, {'intro': '<script>x</script>'})[0] == 400)
check("account email's whole body must keep {message} (it carries the link)", call('PUT', f"/admin/mail/alerts/{q('account.approved')}/template", admin, {'body': 'Hi {name}'})[0] == 400)
check('too long refused', call('PUT', f"/admin/mail/alerts/{q('stock.low')}/template", admin, {'body': '{message} ' + 'x' * 3100})[0] == 400)
check('back to normal', call('DELETE', f"/admin/mail/alerts/{q('stock.low')}/template", admin)[0] == 200 and row(call('GET', '/admin/mail/alerts', admin)[1], 'stock.low')['edited'] is False)

print('\n' + (f'{len(fails)} FAILED: ' + ', '.join(fails) if fails else 'ALL OK'))
sys.exit(1 if fails else 0)
