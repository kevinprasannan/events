"""Shared event helpers for the API suites (EventGaruda is events only).

The demo data always has three events (also with sample data off):
  COMEDY  "The Big Laugh Tour: Stand-up Comedy Night"  Skyline (INR, Online, open network; buyer@eventgaruda.com has a handshake, credit 5,00,000)
  FEST    "Sunset Beats Festival 2026, Vagator"         Coastal (INR; standing + tables; buyer@eventgaruda.com's handshake is still pending)
  SUMMIT  "Travel Tech Summit Dubai 2026"               Desert Rose (AED)

    import evkit as ev
    inv = ev.find(token, ev.COMEDY)                      # the listing (marketplace row) visible to that agency
    body = ev.booking(token, inv['id'], qty=2)           # a full POST /bookings body with free seats on the first show
    rate, day = ev.rate(token, inv['id'], 2)             # just the rate + the show's date (for quotes)
    body = ev.booking(token, inv['id'], 1, day='2027-01-10')  # the first show on / after that date
    new = ev.create(seller_token, 'TEST - my event')     # a fresh event listing of the seller (Online, open network)

Seats are picked fresh on each call (free ones of the cheapest section; standing first when there is a standing section),
so bookings one after another never take the same seat.
"""
import json, os, urllib.request as u, urllib.error
from datetime import date, timedelta

B = os.environ.get('M4T_BASE', 'http://127.0.0.1:5082').rstrip('/')
B = B if B.endswith('/api') else B + '/api'
COMEDY, FEST, SUMMIT = 'The Big Laugh Tour', 'Sunset Beats Festival', 'Travel Tech Summit'


def _call(m, p, t=None, b=None):
    r = u.Request(B + p, method=m, data=json.dumps(b).encode() if b is not None else None,
                  headers={'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + t} if t else {})})
    try:
        with u.urlopen(r, timeout=60) as res:
            body = res.read(); return res.status, (json.loads(body) if body else None)
    except urllib.error.HTTPError as e:
        body = e.read()
        try: return e.code, json.loads(body) if body else None
        except Exception: return e.code, body.decode()[:300]


def find(token, prefix, own=False):
    """The marketplace row whose title starts with prefix (own=True also lists the agency's own stock)."""
    path = '/marketplace?pageSize=200'
    r = u.Request(B + path, headers={'Authorization': 'Bearer ' + token, **({'X-M4T-Own': '1'} if own else {})})
    with u.urlopen(r, timeout=60) as res:
        items = json.loads(res.read())['items']
    return next((i for i in items if i['title'].startswith(prefix)), None)


def _seat_ids(s):
    def label(first, k):
        start = ord((first or 'A')[0].upper()) - 65 if (first or 'A')[0].isalpha() else 0
        n = start + k
        return chr(65 + n) if n < 26 else chr(65 + n // 26 - 1) + chr(65 + n % 26)
    if s['kind'] == 'Seated':
        return [f"{s['id']}-{label(s.get('firstRow'), r)}{n}" for r in range(s['rows'])
                for n in range(1, max(1, s['seatsPerRow'] + r * (s.get('taper') or 0)) + 1)]
    if s['kind'] == 'Tables':
        return [f"{s['id']}-T{t}-{n}" for t in range(1, s['tables'] + 1) for n in range(1, s['seatsPerTable'] + 1)]
    return []


def event_of(token, inv_id, path=None):
    """The listing's event block (from /marketplace/{id}, or a website item path)."""
    st, it = _call('GET', path or f'/marketplace/{inv_id}', token)
    assert st == 200 and it.get('event'), (st, it)
    return it['event']


def pick_show(shows, show=0, day=None):
    """Show number `show`, or (day = 'yyyy-mm-dd') the first show on or after that day (else the last one)."""
    if day is None: return shows[show]
    return next((x for x in shows if x['start'][:10] >= day), shows[-1])


def rate(token, inv_id, qty=1, show=0, seats_path=None, day=None, item_path=None):
    """(rate, show date) for qty tickets on show number `show` (or the first show on / after `day`): standing when possible, else free seats.
    On a website: item_path = '/sites/{slug}/catalog/{id}', seats_path = '/sites/{slug}/catalog/{id}/event-seats?show={show}'."""
    e = event_of(token, inv_id, item_path)
    sh = pick_show(e['shows'], show, day)
    st, t = _call('GET', (seats_path or "/marketplace/" + str(inv_id) + "/event-seats?show={show}").replace('{show}', sh['id']), token)
    taken = set(t.get('taken') or []) if st == 200 else set()
    secs = sorted(e['sections'], key=lambda s: (s['kind'] != 'Standing', s['price']))
    for s in secs:
        if s['kind'] == 'Standing':
            left = (t.get('standingLeft') or {}).get(s['id'], s.get('capacity') or 0) if st == 200 else s.get('capacity') or 0
            if left >= qty:
                return {'optionId': 'event', 'guided': False, 'extras': [], 'event': {'showId': sh['id'], 'seats': [], 'standing': {s['id']: qty}}}, sh['start'][:10]
            continue
        free = [x for x in _seat_ids(s) if x not in taken and x not in (s.get('blocked') or [])]
        if len(free) >= qty:
            return {'optionId': 'event', 'guided': False, 'extras': [], 'event': {'showId': sh['id'], 'seats': free[:qty], 'standing': {}}}, sh['start'][:10]
    raise AssertionError(f'no {qty} free tickets on listing {inv_id}')


def booking(token, inv_id, qty=1, names=None, phone='9000000081', customer='Asha Rao', show=0, day=None, **extra):
    """A full POST /bookings body for qty tickets (one guest name per ticket); day = book the first show on / after that date."""
    r, day = rate(token, inv_id, qty, show, day=day)
    names = list(names or [])
    names += [f'Guest {n + 1}' for n in range(len(names), qty)]
    return {'inventoryId': inv_id, 'quantity': qty, 'travelDate': day, 'customerName': customer, 'customerPhone': phone,
            'notes': None, 'payDirect': False, 'travellers': [{'name': n} for n in names[:qty]], 'rate': r, **extra}


def quote_body(token, inv_id, qty=1, show=0, day=None):
    r, day = rate(token, inv_id, qty, show, day=day)
    return {'inventoryId': inv_id, 'quantity': qty, 'travelDate': day, 'nights': None, 'rate': r}


def event_info(days=40, price=1000, standing=200, seats=(4, 10), city='Goa', shows=1):
    """An event block for POST /inventory: a seated section + a standing floor; `shows` daily shows from `days` days ahead,
    or days = a list of day offsets (one show on each)."""
    offs = sorted(days) if isinstance(days, (list, tuple)) else [days + k for k in range(shows)]
    return {'eventType': 'Concert', 'organiser': 'Test Org', 'venueName': 'Test Hall', 'city': city, 'venueKind': 'Hall',
            'sections': [{'id': 'A', 'name': 'Seats', 'kind': 'Seated', 'x': 10, 'y': 10, 'w': 80, 'h': 30, 'price': price + 500,
                          'rows': seats[0], 'seatsPerRow': seats[1]},
                         {'id': 'F', 'name': 'Floor', 'kind': 'Standing', 'x': 10, 'y': 60, 'w': 80, 'h': 30, 'price': price, 'capacity': standing}],
            'shows': [{'id': '', 'start': f'{(date.today() + timedelta(days=k)).isoformat()}T19:00'} for k in offs],
            'maxPerOrder': 20, 'holdMinutes': 10}


def listing_body(title, event=None, visibility='Marketplace', mode='Online', currency='INR', attributes=None, **extra):
    return {'category': 'Event', 'title': title, 'description': 'Test event', 'origin': '', 'destination': '', 'startDate': None, 'endDate': None,
            'totalQuantity': 1, 'unit': 'ticket', 'currency': currency, 'netPrice': 0, 'visibility': visibility, 'bookingMode': mode,
            'apiDistribution': False, 'attributes': attributes or {}, 'images': [], 'gstPercent': 0, 'useRateCalendar': False,
            'event': event or event_info(), **extra}


def create(token, title, **kw):
    """POST /inventory with an event listing; returns the saved listing (asserts it saved)."""
    st, inv = _call('POST', '/inventory', token, listing_body(title, **kw))
    assert st in (200, 201), (st, inv)
    return inv
