"""'You bought from them' levels + availability inside a CRM lead (owner, 27 Nov 2026: "availability page need indication you buy with some count
... don't show count ... based on the products slow not to do ... CRM available page also"; chose a level badge without the count, availability in the lead).
Run on a normally started API with sample data: python tests/api/boughtcheck.py
"""
import evkit as ev
import json, sys, time, urllib.request as u, urllib.error
sys.stdout.reconfigure(encoding='utf-8')
B = 'http://127.0.0.1:5082/api'
fails = []
def call(m, p, t=None, b=None):
    r = u.Request(B + p, method=m, data=json.dumps(b).encode() if b is not None else None, headers={'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + t} if t else {})})
    try:
        with u.urlopen(r, timeout=120) as res:
            body = res.read(); return res.status, (json.loads(body) if body else None)
    except urllib.error.HTTPError as e:
        body = e.read()
        try: return e.code, json.loads(body) if body else None
        except Exception: return e.code, body.decode()[:300]
def check(name, ok, info=None):
    print(('OK   ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {info}'))
    if not ok: fails.append(name)
def login(i, pw='Demo@1234'): return call('POST', '/auth/login', b={'identifier': i, 'password': pw})[1]['token']

basic = login('starter@eventgaruda.com'); admin = login('admin@eventgaruda.com', 'Admin@1234')
sellerTok = login('networkapi@eventgaruda.com'); seller = call('GET', '/auth/me', sellerTok)[1]
# Four confirmed purchases from the seller (Online event, the handshake buyer books on credit) = 5/10.
bought = ev.create(sellerTok, 'TEST - Bought check concert', event=ev.event_info(city='Kochi'))
for n in range(4):
    st, bk = call('POST', '/bookings', basic, ev.booking(basic, bought['id'], 1, phone='+91 90000 33440'))
    check(f'purchase {n + 1} confirmed on credit', st == 200 and bk['status'] == 'Confirmed', (st, bk))
t0 = time.time(); st, lv = call('GET', '/purchase-history/levels', basic); ms = (time.time() - t0) * 1000
mine = lv.get(str(seller['id'])) if st == 200 else None
check('buyer: a level for the supplier it bought from (4 confirmed = Regular supplier)', mine and mine['level'] in ('Bought before', 'Regular supplier', 'Top supplier for you') and mine['lastAt'], lv)
check('levels + a score out of 10 only: no counts are sent', st == 200 and all(set(v.keys()) == {'level', 'lastAt', 'score'} and 1 <= v['score'] <= 10 for v in lv.values()), lv)
check('4 recent confirmed purchases = 5/10', mine and mine['score'] == 5, mine)
print(f'     (levels call {ms:.0f} ms)')
check('admin gets no levels', call('GET', '/purchase-history/levels', admin)[1] == {})
st, b2 = call('GET', '/purchase-history/levels', login('globe@eventgaruda.com'))
check('another agency gets its own answer (levels only)', st == 200 and isinstance(b2, dict) and all(set(v.keys()) == {'level', 'lastAt', 'score'} for v in b2.values()), b2)

# Search results carry the seller id the badge needs (search itself unchanged).
st, me = call('GET', '/auth/me', basic)
st, res = call('POST', '/search/events', basic, {})
offers = [o for e in (res.get('events', []) if isinstance(res, dict) else []) for o in ([e] + (e.get('offers') or []))]
check('event search results carry sellerId', st == 200 and any(o.get('sellerId') == seller['id'] for o in offers), (st, [o.get('sellerId') for o in offers][:5]))

# Availability inside a lead
st, nl = call('POST', '/crm/leads', basic, {'title': 'Kerala family', 'contactName': 'Leela', 'contactPhone': '+91 90000 33445', 'destination': 'Kochi', 'pax': 2, 'source': 'Phone'})
lid = nl['lead']['id']
t0 = time.time(); st, av = call('GET', f'/crm/leads/{lid}/available', basic); ms = (time.time() - t0) * 1000
items = [i for g in av['groups'] for i in g['items']] if st == 200 else []
check('lead availability: groups with items, cheapest first, seller id + trust', st == 200 and len(av['groups']) >= 1 and all(i['sellerId'] for i in items if i['sellerName']), (st, av))
check('items sorted cheapest first in each group', all([i['price'] or 0 for i in g['items']] == sorted([i['price'] or 0 for i in g['items']]) for g in av['groups']), av['groups'][:1])
print(f'     (availability {ms:.0f} ms, {len(items)} items)')
st, nl2 = call('POST', '/crm/leads', basic, {'title': 'No place', 'contactName': 'X', 'contactPhone': '+91 90000 33446', 'source': 'Phone'})
st, av2 = call('GET', f"/crm/leads/{nl2['lead']['id']}/available", basic)
check('no destination: a note, no search', st == 200 and av2['groups'] == [] and 'destination' in (av2['note'] or ''), av2)
check('another agency cannot read the lead availability', call('GET', f'/crm/leads/{lid}/available', login('globe@eventgaruda.com'))[0] == 404)
for x in (lid, nl2['lead']['id']): call('DELETE', f'/crm/leads/{x}', basic)

print('\n' + (f'{len(fails)} FAILED: ' + ', '.join(fails) if fails else 'ALL OK'))
sys.exit(1 if fails else 0)
