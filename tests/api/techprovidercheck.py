"""MP4 is only the technical provider (23 Nov 2026): booking complaints, PNR chats, late requests and manual-payment disputes stay between
the buyer agency and the supplier. MP4 admins are not alerted, can't post in those chats or decide them (they can read them); complaints not
about a booking go to MP4 technical support; airline-API fares are hidden. Run on fresh demo data with the API started normally
(NOT through tests/run-suites.sh, which sets Platform__HandlesServiceIssues=true for the older suites):
python tests/api/techprovidercheck.py
"""
import json, sys, datetime, urllib.request as u, urllib.error
from datetime import timedelta
sys.stdout.reconfigure(encoding='utf-8')
B = 'http://127.0.0.1:5082/api'
fails = []
def call(m, p, t=None, b=None):
    r = u.Request(B + p, method=m, data=json.dumps(b).encode() if b is not None else None, headers={'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + t} if t else {})})
    try:
        with u.urlopen(r, timeout=60) as res:
            body = res.read(); return res.status, json.loads(body) if body else None
    except urllib.error.HTTPError as e:
        body = e.read()
        try: return e.code, json.loads(body) if body else None
        except Exception: return e.code, body.decode()[:300]
def check(name, ok, info=None):
    print(('OK   ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {info}'))
    if not ok: fails.append(name)
def login(i, pw='Demo@1234'): return call('POST', '/auth/login', b={'identifier': i, 'password': pw})[1]['token']
def msg(r): return (r or {}).get('message', '') if isinstance(r, dict) else str(r)
def admin_titles():
    st, n = call('GET', '/notifications', admin)
    items = n.get('items', n) if isinstance(n, dict) else n
    return [x.get('title', '') + ' ' + x.get('message', '') for x in items]

coastal, globe, admin = login('coastal@demo.m4t'), login('globe@demo.m4t'), login('admin@marketplace4travel.com', 'Admin@1234')
goa = next(i for i in call('GET', '/inventory', coastal)[1] if i['title'].startswith('Goa Beach Escape'))
st, bk = call('POST', '/bookings', globe, {'inventoryId': goa['id'], 'quantity': 1, 'customerName': 'Tech Check', 'customerPhone': '9000000001', 'payDirect': True, 'travellers': [{'name': 'Tech Check'}], 'rate': None})
assert st == 200, (st, bk)
bid = bk['id']

# ---------- Booking complaint: supplier only ----------
st, c = call('POST', '/complaints', globe, {'bookingId': bid, 'category': 'Other', 'subject': 'PNR not received TC1', 'description': 'No PNR yet.'})
check('buyer raises a booking complaint (against the supplier)', st == 200 and c['againstSeller'], (st, c))
check('MP4 admins are not alerted about a booking complaint', not any('PNR not received TC1' in t for t in admin_titles()))
st, cn = call('GET', '/notifications', coastal)
check('the supplier is alerted', any('Request about a booking' in (x.get('title') or '') for x in (cn.get('items', cn) if isinstance(cn, dict) else cn)))
st, r = call('PUT', f"/admin/complaints/{c['id']}", admin, {'status': 'Resolved', 'priority': 'Normal', 'assignedTo': None, 'resolution': 'x', 'upheld': True})
check('admin cannot decide a booking complaint', st == 400 and 'between the buyer agency and the supplier' in msg(r), (st, r))
check('admin can still read it', call('GET', '/admin/complaints', admin)[0] == 200 and call('GET', f"/chat/Complaint/{c['id']}", admin)[0] == 200)
check('admin cannot post in the booking complaint chat', call('POST', f"/chat/Complaint/{c['id']}", admin, {'body': 'MP4 here'})[0] == 400)
check('buyer cannot mark it resolved (supplier does)', call('POST', f"/complaints/{c['id']}/status", globe, {'action': 'resolved', 'resolution': 'done'})[0] == 400)
st, x = call('POST', f"/complaints/{c['id']}/status", coastal, {'action': 'progress'})
check('supplier: working on it', st == 200 and x['status'] == 'InProgress', (st, x))
check('resolved needs what was done', call('POST', f"/complaints/{c['id']}/status", coastal, {'action': 'resolved', 'resolution': ''})[0] == 400)
st, x = call('POST', f"/complaints/{c['id']}/status", coastal, {'action': 'resolved', 'resolution': 'PNR sent by email'})
check('supplier marks it resolved', st == 200 and x['status'] == 'Resolved' and x['resolution'] == 'PNR sent by email', (st, x))
st, x = call('POST', f"/complaints/{c['id']}/status", globe, {'action': 'reopen'})
check('buyer reopens', st == 200 and x['status'] == 'Open', (st, x))
st, x = call('POST', f"/complaints/{c['id']}/status", globe, {'action': 'close', 'solved': False, 'resolution': 'Still no PNR'})
check('buyer closes as not solved -> counts against the supplier', st == 200 and x['status'] == 'Closed' and x['upheld'], (st, x))
br = call('GET', '/trust/penalties', coastal)[1]
check("the supplier's breach list has it", 'TC1' in json.dumps(br) or 'not solved' in json.dumps(br), str(br)[:300])

# ---------- Booking chat: agencies only ----------
check('admin cannot post in a booking (PNR) chat', call('POST', f'/chat/Booking/{bid}', admin, {'body': 'MP4 here'})[0] == 400)
st, _ = call('POST', f'/chat/Booking/{bid}', globe, {'body': 'Where is my PNR TC2?'})
check('buyer posts in the booking chat', st == 200)
check('admins are not alerted about booking chat messages', not any('TC2' in t for t in admin_titles()))
check('admin can read the booking chat', call('GET', f'/chat/Booking/{bid}', admin)[0] == 200)

# ---------- Not about a booking: MP4 technical support ----------
st, tc = call('GET', '/complaints/categories?kind=technical', globe)
check('new complaint list = technical issues only', st == 200 and 'Login / password' in tc and 'Other technical issue' in tc and 'Refund' not in tc and 'Overcharged' not in tc, tc)
check('request to supplier keeps the booking list', 'Refund' in call('GET', '/complaints/categories', globe)[1])
st, t = call('POST', '/complaints', globe, {'bookingId': None, 'category': 'Refund', 'subject': 'Login keeps failing TC3', 'description': 'Technical problem.'})
check('a technical complaint only takes a technical category', st == 200 and t['category'] == 'Other technical issue', (st, t))
check('a complaint without a booking goes to MP4 technical support', st == 200 and any('TC3' in x for x in admin_titles()), (st, t))
check('admin can answer it', call('POST', f"/chat/Complaint/{t['id']}", admin, {'body': 'Fixed, please retry.'})[0] == 200)
st, _ = call('POST', '/chat/Support/0', globe, {'body': 'How do I change my logo TC4'})
check('support chat still reaches MP4', st == 200 and any('TC4' in x for x in admin_titles()))

# ---------- Manual payment dispute: settled by the agencies ----------
st, cf = call('POST', f'/bookings/{bid}/confirm', coastal, {'note': None, 'supplierReference': 'GOA-TC', 'ticketDetails': None, 'attachmentUrl': None})
st, rec = call('POST', '/payfollow/received', coastal, {'key': f'b:{bid}', 'amount': 1000, 'via': 'Offline', 'reference': 'UTR-TC-0001', 'note': None, 'reason': 'bank transfer agreed'})
claims = call('GET', f'/payment-claims?bookingId={bid}', globe)[1]
cl = next((x for x in claims if x['status'] == 'PendingBuyer'), None)
check('supplier records a payment -> buyer confirms (level 2)', st == 200 and cl, (st, rec, claims))
if cl:
    st, d = call('POST', f"/manual-payments/{cl['id']}/dispute", globe, {'reason': 'Only 900 sent TC5'})
    check('buyer disputes', st == 200 and d['status'] == 'Disputed', (st, d))
    check('MP4 admins are not alerted about the dispute', not any('TC5' in x for x in admin_titles()))
    st, r = call('POST', f"/admin/manual-payments/{cl['id']}/resolve", admin, {'verify': True, 'note': 'checked'})
    check('admin cannot decide the dispute', st == 400, (st, r))
    st, x = call('POST', f"/manual-payments/{cl['id']}/correct", coastal, {'amount': 900, 'note': 'Yes, 900 arrived'})
    check('supplier corrects the amount -> back to the buyer', st == 200 and x['status'] == 'PendingBuyer' and x['receivedAmount'] == 900, (st, x))
    st, x = call('POST', f"/manual-payments/{cl['id']}/confirm", globe)
    check('buyer confirms -> verified', st == 200 and x['status'] == 'Approved', (st, x))

# ---------- Airline-API fares hidden; admin to-do without booking complaints ----------
d20 = (datetime.date.today() + timedelta(days=20)).isoformat()
st, r = call('POST', '/flights/search', globe, {'tripType': 'OneWay', 'legs': [{'from': 'DEL', 'to': 'DXB', 'date': d20}], 'adults': 1, 'children': 0, 'infants': 0, 'cabin': 'Economy'})
check('flight search has no airline-API fares (MP4 would have to handle them)', st == 200 and not any(x['source'] == 'Api' for f in r['legs'][0]['flights'] for x in f['offers']), st)
td = call('GET', '/todo', admin)[1]
keys = [i['key'] for i in td.get('items', td) if isinstance(i, dict)] if isinstance(td, (dict, list)) else []
check("admin to-do has no booking complaint or late request to chase", not any(k.startswith(('a-sla:', 'a-claim:', 'a-refund:', 'a-visa:', 'a-fare:')) or k == f"a-complaint:{c['id']}" for k in keys), keys[:20])
check('admin to-do still has the technical complaint', f"a-complaint:{t['id']}" in keys, keys[:20])

print('\n' + ('ALL OK' if not fails else f'{len(fails)} FAILED: {fails}'))
sys.exit(1 if fails else 0)
