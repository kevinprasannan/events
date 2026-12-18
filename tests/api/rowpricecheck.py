"""Row prices inside a seated section (18 Dec 2026, owner: "seat based price").

A seat in a row with its own price costs that price, other rows the section price; a show with its own section price moves every row by the
same amount; the event's "from" price and the listing's net price include the cheapest row; a row that isn't in the section, a row price of 0
and a row equal to the section price are dropped or refused. Also: an event without a seating plan keeps its start time / gates open.
Run on a normally started API (Development). Usage: python tests/api/rowpricecheck.py
"""
import sys
sys.path.insert(0, __import__('os').path.dirname(__file__))
import evkit as ev
from datetime import date, timedelta

fails = []
def check(name, ok, info=None):
    print(('OK   ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {info}'))
    if not ok: fails.append(name)

st, login = ev._call('POST', '/auth/login', None, {'identifier': 'networkapi@eventgaruda.com', 'password': 'Demo@1234'})
T = login['token']

def info(rows=None, show_price=None):
    e = ev.event_info(days=45, price=1000, seats=(5, 10))  # section A: 1,500 a seat, rows A–E; floor F: 1,000
    e['sections'][0]['rowPrices'] = rows or {}
    if show_price: e['shows'][0]['prices'] = {'A': show_price}
    return e

# Rows A–B 2,500, row E 900 (cheaper than the floor), "Z" (no such row) and "C" at the section price are dropped.
inv = ev.create(T, 'TEST - row prices', event=info({'A': 2500, 'B': 2500, 'E': 900, 'Z': 4000, 'C': 1500}))
saved = inv['event']['sections'][0].get('rowPrices') or {}
check('row prices saved; unknown row and section-price row dropped', saved == {'A': 2500, 'B': 2500, 'E': 900}, saved)
check('listing net price = the cheapest row', float(inv['netPrice']) == 900, inv['netPrice'])

show = inv['event']['shows'][0]
day = show['start'][:10]
def quote(seat):
    body = {'inventoryId': inv['id'], 'quantity': 1, 'travelDate': day, 'nights': None,
            'rate': {'optionId': 'event', 'guided': False, 'extras': [], 'event': {'showId': show['id'], 'seats': [seat], 'standing': {}}}}
    st, q = ev._call('POST', '/marketplace/quote', T, body)
    return float(q.get('totalAmount', q.get('total', -1))) if st == 200 and isinstance(q, dict) else (st, q)

check('row A seat costs the row price (2,500)', quote('A-A3') == 2500, quote('A-A3'))
check('row C seat costs the section price (1,500)', quote('A-C3') == 1500, quote('A-C3'))
check('row E seat costs its own lower price (900)', quote('A-E3') == 900, quote('A-E3'))

st, page = ev._call('GET', f"/marketplace/{inv['id']}", T)
evv = page.get('event') or {}
sv = next((s for s in evv.get('shows', []) if s['id'] == show['id']), {})
check('buyers see row prices per show', (sv.get('rowPrices') or {}).get('A', {}).get('A') == 2500, sv.get('rowPrices'))
check("the event's from price is the cheapest row (900)", evv.get('from') == 900 and sv.get('from') == 900, (evv.get('from'), sv.get('from')))

# A show with its own section price (2,000 instead of 1,500) moves the rows by +500.
inv2 = ev.create(T, 'TEST - row prices + show price', event=info({'A': 2500}, show_price=2000))
s2 = inv2['event']['shows'][0]
body = lambda seat: {'inventoryId': inv2['id'], 'quantity': 1, 'travelDate': s2['start'][:10], 'nights': None,
                     'rate': {'optionId': 'event', 'guided': False, 'extras': [], 'event': {'showId': s2['id'], 'seats': [seat], 'standing': {}}}}
st, qa = ev._call('POST', '/marketplace/quote', T, body('A-A1'))
st, qc = ev._call('POST', '/marketplace/quote', T, body('A-C1'))
check('show price 2,000: row A = 3,000, row C = 2,000', (qa.get('total'), qc.get('total')) == (3000, 2000), (qa, qc))

# A row price of 0 is refused.
st, bad = ev._call('POST', '/inventory', T, ev.listing_body('TEST - row price 0', event=info({'B': 0})))
check('row price 0 refused', st == 400 and 'row B' in str(bad), (st, bad))

# An event without a seating plan keeps its start time and gates open.
d = (date.today() + timedelta(days=30)).isoformat()
body3 = ev.listing_body('TEST - simple event with a time', event=None, attributes={'eventType': 'Comedy', 'startTime': '19:30', 'gatesOpen': '18:45'})
body3.update({'event': None, 'origin': 'Chennai', 'destination': 'Test Hall', 'startDate': d, 'totalQuantity': 50, 'netPrice': 500})
st, simple = ev._call('POST', '/inventory', T, body3)
check('simple event saved with its start time and gates open', st in (200, 201) and simple['attributes'].get('startTime') == '19:30' and simple['attributes'].get('gatesOpen') == '18:45', (st, simple if st not in (200, 201) else simple['attributes']))

# Tidy up: delete the test listings.
for x in [inv, inv2] + ([simple] if st in (200, 201) else []):
    ev._call('DELETE', f"/inventory/{x['id']}", T)

print(f'\n{len(fails)} FAILED' if fails else '\nALL OK'); sys.exit(1 if fails else 0)
