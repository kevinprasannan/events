"""AI Travel Planner (owner, 27 Nov 2026). Needs an API with Ai__Simulated=true, Planner__GoogleSimulated=true, Payments__Provider=Simulated and
sample data (SampleData__Auto=true, Development): never calls real Google or AI.
Covers: create from text (clarification questions → answers), places only from (simulated) Places, route + optimise + reorder, day edits, regenerate
a day, budget estimate + admin rates + overrides, assistant proposal → diff → apply / discard, duplicate / delete / print, limits, paid mode (wallet),
AI credits path, access (other agency, Staff, Read-only), public save needs contact, agency website trip → CRM lead, marketplace matches at the
viewer's own price, product-request prefill, draft package (Paused, private), plan gate for packages.
Usage: python tests/api/plannercheck.py [base url, default http://127.0.0.1:5082]"""
import json, sys, uuid, urllib.request as u, urllib.error
sys.stdout.reconfigure(encoding='utf-8')
BASE = (sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:5082').rstrip('/')
B = BASE + '/api'
fails = []
def call(m, p, t=None, b=None):
    h = {'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + t} if t else {})}
    r = u.Request(B + p, method=m, data=json.dumps(b).encode() if b is not None else None, headers=h)
    try:
        with u.urlopen(r, timeout=90) as res:
            body = res.read(); return res.status, (json.loads(body) if body else None)
    except urllib.error.HTTPError as e:
        body = e.read()
        try: return e.code, json.loads(body) if body else None
        except Exception: return e.code, body.decode()[:300]
def check(name, ok, info=None):
    print(('OK   ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {str(info)[:600]}'))
    if not ok: fails.append(name)
def login(i, pw='Demo@1234'): return call('POST', '/auth/login', b={'identifier': i, 'password': pw})[1]['token']

admin = login('admin@marketplace4travel.com', 'Admin@1234')
seller = login('test.premiumplusapi@test.m4t')   # Premium Plus API (sells the "ALL - …" listings)
buyer = login('test.basic@test.m4t')             # Basic, handshake buyer of the seller
manager = login('asha@staff.m4t'); staff = login('ravi@staff.m4t'); readonly = login('neha@staff.m4t')
wander = login('buyer@demo.m4t')                          # owns the agency website /p/wanderlust
buyer_id = call('GET', '/auth/me', buyer)[1]['id']

s0 = call('GET', '/admin/planner/settings', admin)[1]
def settings(**kw):
    st, r = call('PUT', '/admin/planner/settings', admin, {**s0, **kw}); assert st == 200, (st, r); return r
settings(agencyDaily=500, publicIpDaily=500, siteIpDaily=500, platformDaily=100000, pricing='free')
ai0 = call('GET', '/admin/ai/settings', admin)[1]
check('AI layer: "planner" feature listed (switch, provider, caps)', any(f['key'] == 'planner' for f in ai0['features']), [f['key'] for f in ai0['features']])
call('PUT', '/admin/ai/settings', admin, {'features': [{**f, 'enabled': True, 'perAgencyDaily': 1000, 'totalDaily': 100000} if f['key'] == 'planner' else f for f in ai0['features']], 'claudeKey': None, 'clearClaudeKey': False})

# ---- config + sample trips ----
st, c = call('GET', '/planner/config', seller)
check('agent config: on, simulated maps, links on, free', st == 200 and c['enabled'] and c['mapsSource'] == 'simulated' and c['matchListings'] and c['package'] and c['canSell'], c)
st, mine = call('GET', '/planner/trips', seller)
check('sample trips for Test Agency - Premium Plus API (marker demo.planner)', st == 200 and len(mine) >= 2 and any('Kerala' in t['title'] for t in mine), mine)

# ---- create: clarification first ----
st, r = call('POST', '/planner/trips', seller, {'text': 'Plan a nice family holiday with waterfalls'})
check('missing destination / days → questions, no trip', st == 200 and r['questions'] and not r['trip'], r)
st, r = call('POST', '/planner/trips', seller, {'text': 'Plan a nice family holiday with waterfalls', 'answers': ['to Kerala', '5 days', 'from Chennai'], 'budget': 35000})
trip = r['trip'] if st == 200 else None
check('answers → a trip', st == 200 and trip and len(trip['days']) == 5 and trip['settings']['start'] == 'Chennai', r)
K = trip['key']; T = f'/planner/t/{K}'
stops = [s for d in trip['days'] for s in d['stops']]
check('every place comes from (simulated) Places with id, name, position, rating, address', stops and all(s['place']['source'] == 'simulated' and s['place']['id'].startswith('sim:') and s['place']['lat'] and s['place']['address'] and s['place']['rating'] for s in stops), stops[:2])
check('hotels suggested for every night except the drive home, none on the last day', all(d['hotel'] for d in trip['days'][:-1]) and trip['days'][-1]['hotel'] is None and trip['days'][-1]['to']['name'] == 'Chennai', [d['hotel'] for d in trip['days']])
check('route: km and drive time per day, legs on stops', all(d['km'] > 0 and d['driveMin'] > 0 for d in trip['days']) and all(s['legKm'] is not None for s in stops) and trip['totalKm'] > 500, [(d['km'], d['driveMin']) for d in trip['days']])
check('long first day flagged over the driving limit', trip['days'][0]['overLimit'] is True, trip['days'][0]['driveMin'])
b = trip['budget']
check('budget: fuel / stay / food / activities / other, total vs budget, marked estimate', [l['key'] for l in b['lines']] == ['fuel', 'hotel', 'food', 'activities', 'other'] and b['total'] == sum(l['amount'] for l in b['lines']) and b['budget'] == 35000 and 'Estimates' in b['note'], b)

# ---- edits: reorder, remove, unknown place dropped, title ----
d2 = trip['days'][1]
def edit_body(days): return [{'title': d['title'], 'notes': d['notes'], 'hotelId': d['hotel']['id'] if d['hotel'] else None, 'stops': [{'id': s['id'], 'placeId': s['place']['id'], 'kind': s['kind'], 'minutes': s['minutes'], 'note': s['note']} for s in d['stops']]} for d in days]
days = edit_body(trip['days'])
days[1]['stops'].reverse(); days[1]['title'] = 'My own day two'
days[1]['stops'].append({'id': None, 'placeId': 'ChIJ-invented-place-123456', 'kind': 'attraction', 'minutes': 60, 'note': None})
st, t2 = call('PUT', T, seller, {'days': days})
check('reorder by drag (order saved), title edited', st == 200 and [s['id'] for s in t2['days'][1]['stops']] == [s['id'] for s in reversed(d2['stops'])] and t2['days'][1]['title'] == 'My own day two', st)
check('a place the server does not know is dropped (no invented places)', st == 200 and len(t2['days'][1]['stops']) == len(d2['stops']), [s['place']['name'] for s in t2['days'][1]['stops']])
st, t3 = call('POST', f'{T}/route?optimize=true', seller)
check('optimise route: same stops, drive not longer', st == 200 and sorted(s['id'] for s in t3['days'][1]['stops']) == sorted(s['id'] for s in d2['stops']) and t3['totalDriveMin'] <= t2['totalDriveMin'] + 1, (t2['totalDriveMin'], t3['totalDriveMin']))
# add from a search (Hotels & activities)
st, sr = call('POST', f'{T}/places/search', seller, {'kind': 'waterfall', 'day': 3})
check('search near a day: simulated places', st == 200 and sr['places'] and sr['source'] == 'simulated', sr)
new = next(p for p in sr['places'] if p['id'] not in {s['place']['id'] for d in t3['days'] for s in d['stops']})
days = edit_body(t3['days']); days[2]['stops'].append({'id': None, 'placeId': new['id'], 'kind': 'waterfall', 'minutes': 60, 'note': None})
st, t4 = call('PUT', T, seller, {'days': days})
check('a searched place is added to the day', st == 200 and any(s['place']['id'] == new['id'] for s in t4['days'][2]['stops']), st)
hs = call('POST', f'{T}/places/search', seller, {'kind': 'hotel', 'day': 2})[1]['places']
days = edit_body(t4['days']); days[1]['hotelId'] = hs[-1]['id']
st, t5 = call('PUT', T, seller, {'days': days})
check('choose a stay for a day', st == 200 and t5['days'][1]['hotel']['id'] == hs[-1]['id'], st)

# ---- regenerate a day ----
old3 = {s['place']['id'] for s in t5['days'][2]['stops']}
st, t6 = call('POST', f'{T}/regenerate', seller, {'day': 3})
check('regenerate one day: new places, other days kept', st == 200 and {s['place']['id'] for s in t6['days'][2]['stops']} != old3 and t6['days'][0]['stops'] == t5['days'][0]['stops'], st)

# ---- budget: admin rates + overrides ----
total0 = t6['budget']['total']
rates = json.loads(json.dumps(s0['rates'])); rates['IN']['foodPerPersonDay'] = 2000
settings(rates=rates, agencyDaily=500, publicIpDaily=500, siteIpDaily=500, platformDaily=100000)
st, t7 = call('GET', T, seller)
check('admin default rates change the estimate (food per person a day)', t7['budget']['total'] > total0, (total0, t7['budget']['total']))
st, t8 = call('PUT', T, seller, {'budgetOverrides': {'fuel': 1000}})
fuel = next(l for l in t8['budget']['lines'] if l['key'] == 'fuel')
check('own amount for a line (overridden)', st == 200 and fuel['amount'] == 1000 and fuel['overridden'], fuel)
settings(rates=s0['rates'], agencyDaily=500, publicIpDaily=500, siteIpDaily=500, platformDaily=100000)
st, t8 = call('PUT', T, seller, {'settings': {'hotelLevel': 'premium', 'adults': 3}})
check('trip details: travellers and hotel level saved', st == 200 and t8['settings']['adults'] == 3 and t8['settings']['hotelLevel'] == 'premium', st)

# ---- assistant: proposal → diff → apply / discard ----
before = call('GET', T, seller)[1]
st, a = call('POST', f'{T}/assistant', seller, {'text': 'Add a waterfall near the current route on day 2'})
p = a['proposal'] if st == 200 else None
check('assistant proposes (diff: added …), nothing applied yet', st == 200 and p and any(c['type'] == 'added' for c in p['changes']) and a['days'] == before['days'], a if st != 200 else p)
st, ap = call('POST', f'{T}/assistant/{p["id"]}/apply', seller)
check('apply: the change is in the trip', st == 200 and sum(len(d['stops']) for d in ap['days']) == sum(len(d['stops']) for d in before['days']) + 1 and not ap['proposal'], st)
st, a2 = call('POST', f'{T}/assistant', seller, {'text': 'Find affordable accommodation'})
check('affordable stays: hotel level change in the diff', st == 200 and any('Hotel level' in c['label'] for c in a2['proposal']['changes']), a2.get('proposal') if st == 200 else a2)
st, ds = call('POST', f'{T}/assistant/{a2["proposal"]["id"]}/discard', seller)
check('discard: trip unchanged', st == 200 and ds['settings']['hotelLevel'] == 'premium' and not ds['proposal'], st)
check('an old proposal can\'t be applied', call('POST', f'{T}/assistant/{a2["proposal"]["id"]}/apply', seller)[0] == 409)
st, a3 = call('POST', f'{T}/assistant', seller, {'text': 'Reduce driving time on Day 1'})
check('reduce driving on a day: a stop removed + drive change shown', st == 200 and any(c['type'] == 'removed' and c['day'] == 1 for c in a3['proposal']['changes']), a3.get('proposal') if st == 200 else a3)
call('POST', f'{T}/assistant/{a3["proposal"]["id"]}/discard', seller)
st, a4 = call('POST', f'{T}/assistant', seller, {'text': 'Reduce the overall budget'})
check('reduce the budget: budget hotels + estimated total lower', st == 200 and any('Estimated total' in c['label'] for c in a4['proposal']['changes']) and a4['proposal']['newTotal'] < a4['budget']['total'], a4.get('proposal') if st == 200 else a4)
call('POST', f'{T}/assistant/{a4["proposal"]["id"]}/discard', seller)

# ---- access ----
check('another agency can\'t open the trip', call('GET', T, buyer)[0] == 404 and call('PUT', T, buyer, {'title': 'x'})[0] == 404)
st, rt = call('GET', T, readonly)
check('Read-only staff: can look, can\'t change or plan', st == 200 and rt['canEdit'] is False and call('PUT', T, readonly, {'title': 'x'})[0] == 403 and call('POST', '/planner/trips', readonly, {'text': '3 days to Goa from Pune'})[0] == 403, st)
st, r = call('POST', '/planner/trips', staff, {'text': '3-day trip from Pune to Goa with beaches'})
check('Staff login plans for the agency (shared list, named)', st == 200 and r['trip']['createdBy'] == 'Ravi Kumar' and any(x['key'] == r['trip']['key'] for x in call('GET', '/planner/trips', manager)[1]), r)
check('public visitor without the agency login can\'t read an agency trip by key', call('GET', T)[0] == 404)

# ---- duplicate / delete / print ----
st, dup = call('POST', f'{T}/duplicate', seller)
check('duplicate: a separate copy', st == 200 and dup['key'] != K and dup['title'].startswith('Copy of'), st)
st, _ = call('DELETE', f'/planner/t/{dup["key"]}', seller)
check('delete: gone from the list and the link', st == 200 and call('GET', f'/planner/t/{dup["key"]}', seller)[0] == 404 and all(x['key'] != dup['key'] for x in call('GET', '/planner/trips', seller)[1]))
st, pr = call('GET', f'/planner/print/{K}')
check('print / PDF data by link: read-only, no input text', st == 200 and pr['canEdit'] is False and pr['inputText'] is None and len(pr['days']) == 5, st)
with u.urlopen(BASE + f'/planner/print/{K}', timeout=30) as res: html = res.read().decode()
check('print page is served (window.print page)', res.status == 200 and '<div id="root"' in html)

# ---- marketplace links ----
st, r = call('POST', '/planner/trips', buyer, {'text': '3-day trip from Bengaluru to Ooty for 2 adults'})
OK = r['trip']['key'] if st == 200 else None
check('buyer plans a trip to Ooty', st == 200 and r['trip']['days'][0]['base'] == 'Ooty', r)
st, m = call('GET', f'/planner/t/{OK}/matches?day=1', buyer)
hotels = next((g for g in m.get('groups', []) if g['category'] == 'Hotel'), None) if st == 200 else None
item = next((x for x in (hotels or {}).get('items', []) if 'Hill View' in x['title']), None)
check('matching listings near the day (the handshake supplier\'s Ooty hotel, with a price and a marketplace link)', item and item['price'] and item['link'] == f'/app/marketplace/{item["inventoryId"]}', m)
if item:
    srch = call('POST', '/search', buyer, {'category': 'Hotel', 'place': 'Ooty', 'date': m['date'][:10], 'nights': 1, 'quantity': 1})[1]
    same = next((o for x in srch['results'] for o in x['offers'] if o['inventoryId'] == item['inventoryId']), None)
    check('same price as the normal search for this viewer (visibility and price rules reused)', same and same['price'] == item['price'], (same, item))
st, pq = call('GET', f'/planner/t/{OK}/product-request', buyer)
check('product request prefill: Holidays, places, travellers, day plan in the details', st == 200 and pq['category'] == 'Holidays' and pq['adults'] == 2 and 'Day 1' in pq['details'] and pq['origin'] == 'Bengaluru', pq)
check('package needs a plan that allows listings (Basic refused)', call('POST', f'/planner/t/{OK}/package', buyer)[0] == 403)
st, pk = call('POST', f'{T}/package', seller)
inv = call('GET', f'/inventory/{pk["inventoryId"]}', seller)[1] if st == 200 else {}
check('save as a holiday package: Paused, private draft with the day plan', st == 200 and inv.get('status') == 'Paused' and inv.get('visibility') == 'Private' and inv.get('category') == 'Holidays' and len((inv.get('package') or {}).get('itinerary') or []) == 5, (st, pk, {k: inv.get(k) for k in ('status', 'visibility', 'category')}))
check('the draft is not on the marketplace', call('GET', f'/marketplace/{pk["inventoryId"]}', buyer)[0] in (403, 404))

# ---- public website ----
st, r = call('POST', '/planner/public/trips', None, {'text': 'Plan a 4-day trip from Delhi to Rajasthan with forts and food, 2 adults'})
P = r['trip']['key'] if st == 200 else None
check('public visitor plans without a login (draft)', st == 200 and r['trip']['status'] == 'draft' and r['trip']['channel'] == 'public', r)
check('saving needs a name and mobile', call('POST', f'/planner/t/{P}/save', None, {'name': 'Asha'})[0] == 400)
st, sv = call('POST', f'/planner/t/{P}/save', None, {'name': 'Asha Traveller', 'phone': '9876543210', 'email': 'asha@example.com'})
check('saved with contact (phone gets the country code)', st == 200 and sv['status'] == 'saved' and sv['contactName'] == 'Asha Traveller', sv)
st, en = call('POST', f'/planner/t/{P}/enquiry', None, {'name': 'Asha Traveller', 'phone': '9876543210'})
check('send as an enquiry → MP4 support (status sent)', st == 200 and en['status'] == 'sent', en)
check('an agency login can\'t open a public trip by key', call('GET', f'/planner/t/{P}', seller)[0] == 404)
st, m = call('GET', f'/planner/t/{P}/matches?day=1')
check('public matches use the public (teaser) rules', st == 200 and all(x['link'].startswith('/search') for g in m['groups'] for x in g['items']), m)

# ---- agency website → CRM lead ----
st, r = call('POST', '/planner/sites/wanderlust/trips', None, {'text': '3-day trip from Chennai to Pondicherry, 2 adults, beaches'})
W = r['trip']['key'] if st == 200 else None
check('traveller plans on the agency website', st == 200 and r['trip']['channel'] == 'site', r)
check('a website trip is reachable only through its site', call('GET', f'/planner/t/{W}')[0] == 404 and call('GET', f'/planner/sites/wanderlust/t/{W}')[0] == 200)
st, sv = call('POST', f'/planner/sites/wanderlust/t/{W}/save', None, {'name': 'Meena Iyer', 'phone': '9845011000', 'message': 'Sea view please'})
check('save & send → a CRM lead for that agency', st == 200 and sv['status'] == 'sent' and sv['crmLeadId'], sv)
leads = call('GET', '/crm/leads', wander)[1]
leads = leads if isinstance(leads, list) else (leads or {}).get('leads', [])
lead = next((l for l in leads if l.get('id') == sv.get('crmLeadId')), None)
check('the lead is in the agency\'s CRM (Website enquiry, trip plan title)', lead and lead['title'].startswith('Trip plan:') and lead['contactName'] == 'Meena Iyer', lead or (leads[:1] if leads else leads))
check('the agency sees it under "From my website" (read-only, can copy)', any(x['key'] == W for x in call('GET', '/planner/trips?scope=website', wander)[1]) and call('GET', f'/planner/t/{W}', wander)[1]['canEdit'] is False and call('POST', f'/planner/t/{W}/duplicate', wander)[0] == 200)
check('another agency can\'t read it', call('GET', f'/planner/t/{W}', seller)[0] == 404)

# ---- limits ----
settings(agencyDaily=1, publicIpDaily=500, siteIpDaily=500, platformDaily=100000)
st, r = call('POST', '/planner/trips', buyer, {'text': '2-day trip from Chennai to Pondicherry'})
check('agency daily limit reached → 429 with a clear message', st == 429 and 'today' in r['message'], (st, r))
settings(agencyDaily=500, publicIpDaily=0, siteIpDaily=500, platformDaily=100000, enabled=True, public=False)
check('public switched off → not available', call('POST', '/planner/public/trips', None, {'text': '3 days in Goa from Pune'})[0] == 404 and call('GET', '/planner/public/config')[1]['enabled'] is False)

# ---- planner Google limit: over it, our own place list (limited) ----
used = call('GET', '/admin/planner/stats', admin)[1]['googleToday']
settings(agencyDaily=500, publicIpDaily=500, siteIpDaily=500, platformDaily=100000, googleDailyLimit=used)
st, sr = call('POST', f'{T}/places/search', seller, {'query': f'temple {uuid.uuid4().hex[:6]}', 'day': 2})  # a new query: a cached answer costs nothing and is still served
check('planner Google limit reached → own place list, marked limited', st == 200 and sr['limited'] is True and sr['source'] == 'list', sr)
settings(agencyDaily=500, publicIpDaily=500, siteIpDaily=500, platformDaily=100000, googleDailyLimit=0)

# ---- paid mode ----
def wallet(): return call('GET', '/ai/balance', buyer)[1]['walletBalance']
w = wallet()
if w: call('POST', f'/admin/deals/accounts/{buyer_id}/adjust', admin, {'amount': -w, 'note': 'test: empty'})
settings(agencyDaily=500, publicIpDaily=500, siteIpDaily=500, platformDaily=100000, pricing='paid', price=15, priceUnit='trip', freePlans=['PremiumPlus', 'PremiumPlusApi'])
st, r = call('POST', '/planner/trips', buyer, {'text': '2-day trip from Chennai to Pondicherry'})
check('paid mode, Basic plan, empty wallet → 402 (add money)', st == 402 and 'Wallet & Services' in r['message'], (st, r))
check('plans that include it stay free', call('POST', '/planner/trips', seller, {'text': '2-day trip from Chennai to Pondicherry'})[0] == 200)
call('POST', f'/admin/deals/accounts/{buyer_id}/adjust', admin, {'amount': 40, 'note': 'test: top up'})
st, r = call('POST', '/planner/trips', buyer, {'text': '2-day trip from Chennai to Pondicherry'})
check('paid: a new trip charges the price from the wallet', st == 200 and wallet() == 25, (st, wallet()))
st, _ = call('POST', f'/planner/t/{r["trip"]["key"]}/assistant', buyer, {'text': 'Add a temple'})
check('assistant answers on that trip are not charged again', st == 200 and wallet() == 25, wallet())
settings(pricing='paid', price=15, priceUnit='month', freePlans=['PremiumPlus', 'PremiumPlusApi'], agencyDaily=500, publicIpDaily=500, siteIpDaily=500, platformDaily=100000)
call('POST', '/planner/trips', buyer, {'text': '2-day trip from Chennai to Pondicherry'})
check('per month: already charged this month → not charged again', wallet() == 25, wallet())
settings(pricing='free', agencyDaily=500, publicIpDaily=500, siteIpDaily=500, platformDaily=100000)

# ---- AI credits path (free → wallet; nothing left = the rules make the plan, never an error) ----
cr0 = call('GET', '/admin/ai/credits', admin)[1]
call('PUT', '/admin/ai/credits', admin, {**cr0, 'enabled': True, 'freePerDay': 1000, 'creditsPerBooking': 0, 'pricePerRequest': 1})
st, r = call('POST', '/planner/trips', buyer, {'text': '2-day trip from Chennai to Pondicherry'})
usage = [x for x in call('GET', '/admin/ai/usage', admin)[1] if x['feature'] == 'planner']
check('AI credits on: the planner\'s AI request is paid with today\'s free quota', st == 200 and usage and usage[0]['paidWith'] == 'free', usage[:1])
call('PUT', '/admin/ai/credits', admin, {**cr0, 'enabled': True, 'freePerDay': 0, 'creditsPerBooking': 0, 'pricePerRequest': 1000})
st, r = call('POST', '/planner/trips', buyer, {'text': '2-day trip from Chennai to Pondicherry'})
check('nothing to pay the AI with → plan still made by the rules, with a notice', st == 200 and r['trip'] and 'AI is not available' in (r['trip']['notice'] or ''), r)
call('PUT', '/admin/ai/credits', admin, cr0)

# ---- admin ----
check('agencies can\'t read or change planner settings', call('GET', '/admin/planner/settings', seller)[0] == 403 and call('PUT', '/admin/planner/settings', seller, s0)[0] == 403)
st, stt = call('GET', '/admin/planner/stats', admin)
check('admin stats: trips per channel, Google calls counted', st == 200 and stt['tripsAgent'] >= 3 and stt['tripsPublic'] >= 1 and stt['tripsSite'] >= 1 and stt['googleToday'] > 0, stt)
st, hub = call('GET', '/admin/settings-hub', admin)
check('All settings card state', st == 200 and hub.get('planner', {}).get('state') == 'on', hub.get('planner'))
st, bad = call('PUT', '/admin/planner/settings', admin, {**s0, 'pricing': 'maybe'})
check('settings validated', st == 400, (st, bad))
call('PUT', '/admin/planner/settings', admin, s0)
call('PUT', '/admin/ai/settings', admin, {'features': ai0['features'], 'claudeKey': None, 'clearClaudeKey': False})

print('\nFAILURES: ' + (', '.join(fails) if fails else 'none'))
sys.exit(1 if fails else 0)
