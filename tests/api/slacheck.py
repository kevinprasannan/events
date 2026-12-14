"""SLA as the key indicator, and review collection.
Instant bookings get their own (shorter) ticket deadline; buyers are asked to rate after travel and reminded; travellers who booked on a
portal get a private review link; the SLA report for admin and for the supplier.
Moves dates in the dev SQLite database to simulate time passing. Run on fresh demo data: python tests/api/slacheck.py
"""
import json, os, sqlite3, sys, urllib.request as u, urllib.error
from datetime import datetime, timedelta, timezone
sys.stdout.reconfigure(encoding='utf-8')
B = 'http://127.0.0.1:5082/api'
DB = os.path.join(os.path.dirname(__file__), '..', '..', 'server', 'Marketplace4Travel.Api', 'marketplace4travel.dev.db')
fails = []


def call(m, p, t=None, b=None):
    r = u.Request(B + p, method=m, data=json.dumps(b).encode() if b is not None else None, headers={'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + t} if t else {})})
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
def ago(**kw): return (datetime.now(timezone.utc) - timedelta(**kw)).strftime('%Y-%m-%d %H:%M:%S')
def sql(q, *a):
    c = sqlite3.connect(DB); cur = c.execute(q, a); rows = cur.fetchall(); c.commit(); c.close(); return rows


admin = login('admin@eventgaruda.com', 'Admin@1234'); wl = login('buyer@eventgaruda.com'); sky = login('skyline@eventgaruda.com')

# ---------- Settings ----------
st, s = call('GET', '/admin/trust/settings', admin)
check('new settings with defaults: instant ticket 2 h, review requests on (1 day, reminder 3 days), traveller reviews on',
      st == 200 and s['instantTicketHours'] == 2 and s['reviewRequests'] and s['reviewAfterDays'] == 1 and s['reviewReminderDays'] == 3 and s['travellerReviews'], s)
st, r = call('PUT', '/admin/trust/settings', admin, {**s, 'instantTicketHours': 0})
check('instant ticket hours must be 1 to 72', st == 400, (st, r))

# ---------- An instant booking: portal guest order, confirmed at once through the handshake ----------
cat = call('GET', '/sites/wanderlust/catalog')[1]
dxb = next(i for i in cat if i['title'].startswith('DEL → DXB Series'))
st, order = call('POST', '/sites/wanderlust/orders', None, {'inventoryId': dxb['id'], 'quantity': 1, 'travellers': [{'name': 'Meera Iyer', 'age': 30, 'gender': 'Female'}],
                                                           'customerName': 'Meera Iyer', 'customerEmail': 'meera@example.com', 'customerPhone': '9876500000'})
check('portal guest order confirmed instantly', st == 200 and order['status'] == 'Confirmed', (st, order))
oid, bid = sql('select Id, BookingId from ChannelOrders where Reference = ?', order['reference'])[0]
ref = sql('select Reference from Bookings where Id = ?', bid)[0][0]

# 3 hours later, still no ticket: an instant booking is late after 2 h (an offline one would have 24 h)
sql('update Bookings set CreatedAt = ?, ConfirmedAt = ? where Id = ?', ago(hours=3, minutes=1), ago(hours=3), bid)
call('POST', '/admin/escalation/run', admin)
br = [x for x in call('GET', '/admin/penalties?days=30', admin)[1]['breaches'] if x['bookingReference'] == ref]
check('instant booking without a ticket after 2 h: Ticket late breach', len(br) == 1 and br[0]['kind'] == 'TicketLate' and 'instant booking' in br[0]['detail'], br)
off = sql("select b.Id, b.Reference from Bookings b where b.Status = 2 and b.Source = 2 and b.FulfilledAt is null and b.RespondedAt is not null and b.Id <> ? limit 1", bid)
if off:
    sql('update Bookings set ConfirmedAt = ? where Id = ?', ago(hours=3), off[0][0])
    call('POST', '/admin/escalation/run', admin)
    check('an offline (supplier-confirmed) booking 3 h old is not late (24 h)', not [x for x in call('GET', '/admin/penalties?days=30', admin)[1]['breaches'] if x['bookingReference'] == off[0][1]], off)

# ---------- Review requests after travel ----------
sql('update Bookings set TravelDate = ? where Id = ?', ago(days=2)[:10] + ' 00:00:00', bid)
sql('update ChannelOrders set TravelDate = ? where Id = ?', ago(days=2)[:10] + ' 00:00:00', oid)
sql('update Bookings set TravelDate = ? where Id <> ? and TravelDate is not null and TravelDate < ?', ago(days=200)[:10] + ' 00:00:00', bid, ago(days=0)[:10])  # old trips are never mailed
st, run = call('POST', '/admin/sla/run-reviews', admin)
check('after travel: the buyer is asked to rate and the traveller gets a review link', st == 200 and run['asked'] >= 1 and run['travellers'] == 1, run)
n = call('GET', '/notifications?take=30', wl)[1]['items']
ask = [x for x in n if x['title'].startswith('How was')]
check('buyer alert links to My Trips with the booking to rate', ask and ask[0]['link'] == f'/app/trips?rate={bid}', ask[:1])
check('trips with a travel date 200 days ago are not asked', sql('select count(*) from Bookings where ReviewRequestedAt is not null and TravelDate < ?', ago(days=100))[0][0] == 0)
st, run2 = call('POST', '/admin/sla/run-reviews', admin)
check('asked only once', run2['asked'] == 0 and run2['travellers'] == 0, run2)
st, tr = call('GET', '/bookings/to-rate', wl)
check('"Rate your suppliers" list has the trip', st == 200 and any(x['bookingId'] == bid and x['asked'] for x in tr), tr)

sql('update Bookings set ReviewRequestedAt = ? where Id = ?', ago(days=4), bid)
st, run3 = call('POST', '/admin/sla/run-reviews', admin)
check('not rated 3 days later: one reminder', run3['reminded'] >= 1 and any(x['title'].startswith('Reminder: rate') for x in call('GET', '/notifications?take=30', wl)[1]['items']), run3)
check('reminded only once', call('POST', '/admin/sla/run-reviews', admin)[1]['reminded'] == 0)
st, r = call('POST', f'/bookings/{bid}/rate', wl, {'stars': 4, 'comment': 'Smooth, ticket a bit late'})
check('buyer rates from the list', st in (200, 204), (st, r))
check('rated trip leaves the list', not any(x['bookingId'] == bid for x in call('GET', '/bookings/to-rate', wl)[1]))

# ---------- Traveller review (private link, no login) ----------
token = sql('select ReviewToken from ChannelOrders where Id = ?', oid)[0][0]
check('the order has a private review token', token and len(token) == 32, token)
st, pg = call('GET', f'/public/review/{token}')
check('review page: agency, trip, first name, not done', st == 200 and pg['agency'] and pg['title'] == dxb['title'] and pg['customer'] == 'Meera' and not pg['done'], pg)
check('a wrong link is refused', call('GET', '/public/review/nottherealtoken')[0] == 404)
check('stars must be 1 to 5', call('POST', f'/public/review/{token}', None, {'stars': 6, 'comment': None})[0] == 400)
st, r = call('POST', f'/public/review/{token}', None, {'stars': 5, 'comment': 'Lovely trip, great service'})
check('traveller sends the review', st == 200, (st, r))
check('one review per order', call('POST', f'/public/review/{token}', None, {'stars': 1, 'comment': None})[0] == 400)
check('page now says thank you', call('GET', f'/public/review/{token}')[1]['done'])
check('the agency is alerted', any(x['title'].startswith('New traveller review: 5') for x in call('GET', '/notifications?take=30', wl)[1]['items']))
st, mine = call('GET', '/trust/traveller-reviews', wl)
check('agency sees the traveller review (as the portal owner)', st == 200 and mine and mine[0]['stars'] == 5 and mine[0]['name'] == 'Meera' and mine[0]['agency'] is None, mine)
st, sup = call('GET', '/trust/traveller-reviews', sky)
check('supplier behind the order sees it too, with the agency named', st == 200 and sup and sup[0]['agency'], sup)

# ---------- The SLA report ----------
st, rep = call('GET', '/admin/sla?days=90', admin)
row = next((x for x in rep['suppliers'] if x['name'].startswith('Skyline')), None) if st == 200 else None
check('admin report: Skyline has an instant booking, an instant ticket on time below 100, a breach and the agent rating',
      row and row['instant'] >= 1 and row['instantTicketPct'] is not None and row['instantTicketPct'] < 100 and row['breaches'] >= 1 and row['rating'] == 4.0 and row['travellerReviews'] == 1, row)
check('report totals and settings', rep['instantTicketHours'] == 2 and rep['ackMinutes'] > 0 and rep['ratings'] >= 1 and rep['travellerRating'] == 5.0, {k: rep[k] for k in ('instantTicketHours', 'ackMinutes', 'ratings', 'travellerRating')})
check('agencies cannot open the admin report', call('GET', '/admin/sla', wl)[0] == 403)
st, my = call('GET', '/trust/my-sla?days=90', sky)
check('supplier sees own SLA (only their row) with tips', st == 200 and len(my['suppliers']) == 1 and my['suppliers'][0]['name'].startswith('Skyline') and my['breaches'] >= 1 and my['tips'], my and {k: my[k] for k in ('breaches', 'tips')})
check('period is limited to 7 to 365 days', call('GET', '/admin/sla?days=5000', admin)[1]['days'] == 365)

print('\nFAILURES:', ', '.join(fails) if fails else 'none')
sys.exit(1 if fails else 0)
