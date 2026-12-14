"""Admin Eagle view: every open request (booking requests, website enquiries, complaints) with SLA,
and the looks (searches, listing views, quotes; agents, websites, public) by product, place and agency against bookings. Looks are
counted even with look-to-book limits off; admins are not counted.
Run on fresh demo data: python tests/api/eaglecheck.py
"""
import evkit as ev
import json, sys, urllib.request as u, urllib.error
from datetime import datetime, timedelta
sys.stdout.reconfigure(encoding='utf-8')
B = 'http://127.0.0.1:5082/api'
fails = []


def call(m, p, t=None, b=None):
    r = u.Request(B + p, method=m, data=json.dumps(b).encode() if b is not None else None, headers={'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + t} if t else {})})
    try:
        with u.urlopen(r, timeout=90) as res:
            body = res.read(); return res.status, json.loads(body) if body else None
    except urllib.error.HTTPError as e:
        body = e.read()
        try: return e.code, json.loads(body) if body else None
        except Exception: return e.code, body.decode()[:300]


def check(name, ok, info=None):
    print(('OK   ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {info}'))
    if not ok: fails.append(name)


def login(e, p='Demo@1234'): return call('POST', '/auth/login', b={'identifier': e, 'password': p})[1]['token']


admin, buyer, globe = login('admin@eventgaruda.com', 'Admin@1234'), login('buyer@eventgaruda.com'), login('globe@eventgaruda.com')
st, e0 = call('GET', '/admin/eagle', admin)
check('admin opens the eagle view', st == 200 and 'requests' in e0 and len(e0['hours']) == 24, st)
check('only admin', call('GET', '/admin/eagle', buyer)[0] == 403)
base_looks = e0['looks']

# Looks: agent searches, a listing view and a quote; public search; admin looks are not counted
day = (datetime.now() + timedelta(days=5)).strftime('%Y-%m-%d')
items = call('GET', '/marketplace?pageSize=200', buyer)[1]['items']
hotel = next(i for i in items if i['title'].startswith(ev.COMEDY))   # the Mumbai comedy night
for _ in range(3): call('POST', '/search/events', buyer, {})
call('GET', f"/marketplace/{hotel['id']}", buyer)
call('POST', '/marketplace/quote', buyer, {'inventoryId': hotel['id'], 'quantity': 1, 'travelDate': None, 'nights': None, 'rate': None})
call('POST', '/public/search/events', None, {})
call('POST', '/search/events', admin, {})
st, e1 = call('GET', '/admin/eagle', admin)
check('looks counted (limits off): 3 searches + 1 view + 1 quote + 1 public', e1['looks'] - base_looks >= 6 and e1['byAction'].get('View', 0) >= 1 and e1['byAction'].get('Quote', 0) >= 1, (e1['looks'], base_looks, e1['byAction']))
check('by who: agents and public visitors', e1['byActor'].get('Agent', 0) >= 5 and e1['byActor'].get('Public', 0) >= 1, e1['byActor'])
hrow = next((r for r in e1['byCategory'] if r['key'] == 'Event'), None)
check('by product: Event looks (searches, views, quotes)', hrow and hrow['looks'] >= 5 and hrow['views'] >= 1 and hrow['quotes'] >= 1, hrow)
check('by place: the viewed city', any(r['looks'] >= 1 for r in e1['byPlace']), e1['byPlace'][:3])
ag = next((a for a in e1['agencies'] if a['agency'].startswith('Wanderlust')), None)
check('by agency: the buyer agency with its looks', ag and ag['looks'] >= 5, [a['agency'] for a in e1['agencies']])
check('the hour chart has this hour\'s looks', e1['hours'][-1]['looks'] >= 6, e1['hours'][-1])

# Requests: a booking request (festival: the buyer's handshake with Coastal is still pending), a complaint about it, a website enquiry
goa = next(i for i in items if i['title'].startswith(ev.FEST))
st, bk = call('POST', '/bookings', buyer, ev.booking(buyer, goa['id'], 2, ['A', 'B'], phone='9000000001', customer='A', payDirect=True))
call('POST', '/complaints', buyer, {'bookingId': bk['id'], 'category': 'No response from supplier', 'subject': 'Supplier not answering', 'description': 'Waited for an hour.'})
call('POST', '/sites/wanderlust/enquiry', None, {'name': 'Ravi Kumar', 'phone': '9876500000', 'email': None, 'destination': 'Goa', 'travelDate': None, 'pax': 2, 'message': 'Festival passes', 'inventoryId': None})
st, e2 = call('GET', '/admin/eagle', admin)
types = {c['type']: c for c in e2['counts']}
check('booking request listed with buyer, supplier and SLA', any(r['type'] == 'Booking request' and r['ref'] == bk.get('reference') and r['dueAt'] and r['buyer'] and r['seller'] for r in e2['requests']), types.get('Booking request'))
check('website enquiry listed (not answered yet)', any(r['type'] == 'Website enquiry' and r['buyer'] == 'Ravi Kumar' for r in e2['requests']), list(types))
check('complaints listed', types.get('Complaint', {}).get('open', 0) >= 1, list(types))
check('overdue first', not any(not a['overdue'] and b['overdue'] for a, b in zip(e2['requests'], e2['requests'][1:])))
st, e7 = call('GET', '/admin/eagle?days=7', admin)
check('7-day view', st == 200 and e7['days'] == 7 and e7['looks'] >= e2['looks'], (st, e7.get('days')))

print('\nFAILURES:', ', '.join(fails) if fails else 'none')
sys.exit(1 if fails else 0)
