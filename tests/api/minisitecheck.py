"""Mini-sites (2 Dec 2026): one seller's small website for an event (closes by itself after the event, then the address is released) or
for its own products; /e/{address} + subdomain + own domain; each listing books here, on the seller's own site (link) or by enquiry;
add-on with admin settings (free now, price later). Normal API with sample data (Test Agency - Premium Plus API sells the "ALL - …" listings).
Usage: python tests/api/minisitecheck.py   (M4T_API for another address). Puts the admin settings back.
"""
import json, os, sys, time, urllib.request as u, urllib.error
from datetime import datetime, timedelta
sys.stdout.reconfigure(encoding='utf-8')
B = os.environ.get('M4T_API', 'http://127.0.0.1:5082') + '/api'
fails = []
def call(m, p, t=None, b=None, h=None):
    r = u.Request(B + p, method=m, data=json.dumps(b).encode() if b is not None else None, headers={'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + t} if t else {}), **(h or {})})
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
def login(e, p='Demo@1234'):
    st, r = call('POST', '/auth/login', b={'identifier': e, 'password': p})
    return r['token'] if st == 200 else sys.exit(f'login {e}: {st} {r}')

admin = login('admin@marketplace4travel.com', 'Admin@1234')
seller = login('test.premiumplusapi@test.m4t')
buyer = login('buyer@demo.m4t')
st, original = call('GET', '/admin/mini-sites', admin)
check('admin reads mini-sites + settings (on; prices are placeholders)', st == 200 and original['settings']['enabled'] and 'freeDays' in original['settings'], (st, original if st != 200 else original['settings']))
S0 = original['settings']
stamp = str(int(time.time()))[-6:]
# room for the test's own sites next to the sample ones (put back at the end)
call('PUT', '/admin/mini-sites/settings', admin, dict(S0, maxSites=max(S0['maxSites'], 20), eventPrice=0, productMonthly=0))

try:
    st, mine = call('GET', '/mini-sites', seller)
    check('seller: add-on available', st == 200 and mine['entitlement']['available'], (st, mine))
    st, bm = call('GET', '/mini-sites', buyer)
    check('Basic plan: not part of the plan', st == 200 and not bm['entitlement']['available'] and 'plan' in (bm['entitlement']['whyNot'] or ''), bm)
    check('Basic plan can\'t create one', call('POST', '/mini-sites', buyer, {'kind': 'Product', 'slug': f'b{stamp}x', 'title': 'X', 'listings': []})[0] == 400)

    # copy from a website: safe fetch only (no internet needed for these checks)
    check('copy: an address is needed', call('POST', '/mini-sites/copy', seller, {'url': '', 'kind': 'Product'})[0] == 400)
    st, r = call('POST', '/mini-sites/copy', seller, {'url': 'http://127.0.0.1:5082/', 'kind': 'Product'})
    check('copy: our own server / private addresses are refused', st == 400 and 'public' in (r or {}).get('message', ''), (st, r))
    check('copy: not part of a Basic plan', call('POST', '/mini-sites/copy', buyer, {'url': 'https://example.com', 'kind': 'Product'})[0] == 400)

    # price 0 = "no price" (booked on the seller's own website): only on a Private listing
    today = datetime.now().date()
    zero = {'category': 'Car', 'title': f'TEST - zero price car {stamp}', 'description': None, 'origin': 'Chennai', 'destination': None, 'startDate': today.isoformat(),
            'endDate': (today + timedelta(days=30)).isoformat(), 'totalQuantity': 1, 'unit': 'vehicle', 'currency': 'INR', 'netPrice': 0, 'visibility': 'Marketplace',
            'bookingMode': 'RequestOnly', 'apiDistribution': False, 'status': 'Active', 'attributes': {'vehicleType': 'Sedan', 'seats': '4'}, 'images': [], 'inclusions': None,
            'exclusions': None, 'cancellationPolicy': None, 'terms': None, 'selectedAgentIds': [], 'gstPercent': 0, 'useRateCalendar': False, 'agentMarkupType': 'Percent',
            'agentMarkup': 0, 'handshakeMarkupType': 'Percent', 'handshakeMarkup': 0, 'openMarkupType': 'Percent', 'openMarkup': 0, 'allMarkets': True, 'markets': [],
            'allowResale': False, 'advertiseDeal': False, 'allowPartnerChannels': False}
    st, r = call('POST', '/inventory', seller, zero)
    check('price 0 on a shared listing is refused', st == 400 and 'Private' in (r or {}).get('message', ''), (st, r))
    st, r = call('POST', '/inventory', seller, dict(zero, visibility='Private'))
    check('price 0 on a Private listing saves', st in (200, 201) and r.get('netPrice') == 0, (st, r))
    if st in (200, 201): call('DELETE', f"/inventory/{r['id']}", seller)

    st, picks = call('GET', '/mini-sites/listings', seller)
    cats = {}
    for p in picks:
        if p['status'] == 'Active': cats.setdefault(p['category'], []).append(p)
    check('own listings to pick from (bus, car, sightseeing / activity)', st == 200 and 'Bus' in cats and 'Car' in cats and ('Sightseeing' in cats or 'Activity' in cats), list(cats))
    tour = (cats.get('Activity') or cats.get('Sightseeing'))[0]
    bus = cats['Bus'][0]; car = cats['Car'][0]

    slug = f'ooty-cabs-{stamp}'
    body = {'kind': 'Product', 'template': 'auto', 'slug': slug, 'subdomain': f'ootycabs{stamp}', 'title': 'Ooty Hills Cabs', 'tagline': 'Cabs, tours and buses in the Nilgiris',
            'about': 'Local operator since 2005.', 'primaryColor': '#0b6e4f', 'accentColor': '#f59e0b', 'contactPhone': '+91 90000 00001', 'whatsApp': '+91 90000 00001',
            'listings': [{'id': tour['id'], 'mode': 'site'}, {'id': bus['id'], 'mode': 'redirect', 'url': 'https://example.com/book/bus'}, {'id': car['id'], 'mode': 'enquiry'}],
            'notices': [{'title': 'Ghat road closed after 20:00', 'text': 'Plan pickups before 19:00.', 'level': 'urgent'}, {'title': 'Toy train timings changed', 'level': 'info'}],
            'content': {'highlights': [{'icon': '🚗', 'title': 'AC fleet', 'text': 'Sedan to Tempo Traveller'}], 'faqs': [{'q': 'Hill driving?', 'a': 'Experienced drivers.'}],
                        'schedule': [], 'infos': [{'title': 'Weather', 'text': 'Carry a jacket.'}], 'gallery': [], 'hidden': ['schedule']},
            'markupPercent': 10, 'onlinePayment': True}
    for bad, why in ((dict(body, slug='api'), 'reserved address refused'), (dict(body, slug='wanderlust'), 'address of an agency website refused'), (dict(body, slug='A b'), 'bad address refused'),
                     (dict(body, listings=[{'id': 1, 'mode': 'site'}]), "someone else's listing refused"),
                     (dict(body, listings=[{'id': bus['id'], 'mode': 'redirect'}]), 'redirect without a booking address refused')):
        st, r = call('POST', '/mini-sites', seller, bad)
        check(why, st == 400, (st, r))
    st, r = call('POST', '/mini-sites', seller, body)
    check('product site saved as a draft', st == 200 and r['site']['state'] == 'draft' and len(r['site']['listings']) == 3 and r['site']['notices'][0]['id'], (st, r))
    site = r['site']; sid = site['id']; key = site['previewKey']
    check('same address twice refused', call('POST', '/mini-sites', seller, dict(body, subdomain=None))[0] == 400)

    st, pub = call('GET', f'/sites/{slug}')
    check('draft: not open to visitors, but it is a mini-site', st == 200 and not pub['available'] and pub['mini']['state'] == 'draft', (st, pub))
    st, pv = call('GET', f'/sites/{slug}', h={'X-M4T-Preview': key})
    check('draft opens with the preview key', st == 200 and pv['available'] and pv['mini']['preview'], (st, pv))
    check('a wrong preview key does not', not call('GET', f'/sites/{slug}', h={'X-M4T-Preview': 'nope'})[1]['available'])

    st, r = call('POST', f'/mini-sites/{sid}/status', seller, {'status': 'Live'})
    check('go live', st == 200 and r['site']['state'] == 'live', (st, r))
    st, pub = call('GET', f'/sites/{slug}')
    m = pub.get('mini') or {}
    check('live: open, B2C only, its own content', pub['available'] and pub['b2CEnabled'] and not pub['b2BEnabled'] and m['kind'] == 'Product' and m['notices'][0]['level'] == 'urgent'
          and m['content']['hidden'] == ['schedule'] and pub['brandName'] == 'Ooty Hills Cabs', pub)
    st, cat = call('GET', f'/sites/{slug}/catalog')
    ids = [i['id'] for i in cat] if st == 200 else []
    check('catalogue = exactly the picked listings, in order', ids == [tour['id'], bus['id'], car['id']], (st, ids))
    tprice = next(i for i in cat if i['id'] == tour['id'])['price']
    check('price = the seller\'s price + 10% markup', abs(tprice - round(tour['price'] * 1.10, 2)) < 1.0, (tprice, tour['price']))
    other = next((p for p in picks if p['status'] == 'Active' and p['id'] not in ids), None)
    if other: check('a listing not on the site isn\'t there', call('GET', f'/sites/{slug}/catalog/{other["id"]}')[0] == 404)

    st, sub = call('GET', f'/sites/resolve?host=ootycabs{stamp}.{mine["entitlement"]["baseDomain"]}')
    chs = call('GET', '/admin/channels/settings', admin)[1]
    check('subdomain opens the mini-site' + ('' if chs.get('allowSubdomains') else ' (subdomains off on this server: not checked)'), not chs.get('allowSubdomains') or (st == 200 and sub['slug'] == slug), (st, sub))

    # booking on the site
    st, it = call('GET', f'/sites/{slug}/catalog/{tour["id"]}')
    d = (datetime.now() + timedelta(days=10)).date().isoformat()
    tpick = None
    pk = it.get('package') or {}
    if pk.get('slots'): tpick = {'slotId': pk['slots'][0]['id'], 'tickets': {(pk.get('tickets') or [{'id': 'adult'}])[0]['id']: 2} if pk.get('tickets') else {}}
    order = {'inventoryId': tour['id'], 'quantity': 2, 'travelDate': d, 'travellers': [{'name': 'Asha Rao'}, {'name': 'Ravi Rao'}], 'customerName': 'Asha Rao',
             'customerEmail': 'asha@example.com', 'customerPhone': '+91 98765 43210', 'rate': {'optionId': '', 'tour': tpick} if tpick else None}
    st, o = call('POST', f'/sites/{slug}/orders', None, order)
    check('traveller books on the mini-site', st == 200 and o['reference'].startswith('WEB'), (st, o))
    if st == 200:
        st, mo = call('GET', f'/mini-sites/{sid}/orders', seller)
        check('the order is on the mini-site\'s orders', st == 200 and any(x['reference'] == o['reference'] for x in mo), (st, mo))
        st, look = call('GET', f'/sites/{slug}/orders/{o["reference"]}?email=asha@example.com')
        check('"find my booking" works on the mini-site', st == 200 and look['reference'] == o['reference'], (st, look))
        st, look2 = call('GET', f'/sites/wanderlust/orders/{o["reference"]}?email=asha@example.com')
        check('…and not on another website', st == 404, (st, look2))
    st, r = call('POST', f'/sites/{slug}/orders', None, dict(order, inventoryId=bus['id'], rate=None))
    check('a listing that books on the seller\'s own website can\'t be ordered here', st == 400 and 'own website' in r['message'], (st, r))
    st, r = call('POST', f'/sites/{slug}/enquiry', None, {'name': 'Kiran', 'phone': '+91 99999 11111', 'inventoryId': car['id'], 'message': 'Need a cab for 3 days'})
    check('enquiry goes to the seller\'s CRM', st == 200, (st, r))

    # admin: take down / back on
    st, r = call('POST', f'/admin/mini-sites/{sid}/suspend', admin, {'suspend': True})
    check('take down needs a reason', st == 400, (st, r))
    st, r = call('POST', f'/admin/mini-sites/{sid}/suspend', admin, {'suspend': True, 'reason': 'Test take-down'})
    check('admin takes it down', st == 200 and r['site']['state'] == 'suspended', (st, r))
    check('…visitors can\'t open it', not call('GET', f'/sites/{slug}')[1]['available'])
    call('POST', f'/admin/mini-sites/{sid}/suspend', admin, {'suspend': False})
    check('…back on', call('GET', f'/sites/{slug}')[1]['available'])

    # event site: closes by itself, then the address is released
    start = (datetime.now() + timedelta(days=5)).replace(microsecond=0)
    ev = dict(body, kind='Event', template='event', slug=f'fest-{stamp}', subdomain=None, title='Hills Music Fest', eventStart=start.isoformat(), eventEnd=(start + timedelta(days=2)).isoformat(),
              closeAfterDays=1, venueName='Ooty Lake', venueAddress='Ooty, Tamil Nadu', listings=[{'id': tour['id'], 'mode': 'site'}],
              content={'schedule': [{'day': 'Day 1', 'time': '18:00', 'title': 'Opening night'}]})
    check('event needs a start date', call('POST', '/mini-sites', seller, dict(ev, eventStart=None))[0] == 400)
    st, r = call('POST', '/mini-sites', seller, ev)
    check('event site saved', st == 200 and r['site']['kind'] == 'Event', (st, r))
    eid = r['site']['id']
    call('POST', f'/mini-sites/{eid}/status', seller, {'status': 'Live'})
    st, pub = call('GET', f'/sites/fest-{stamp}')
    check('event site live with its dates and schedule', pub['available'] and pub['mini']['eventStart'] and pub['mini']['content']['schedule'][0]['title'] == 'Opening night', pub)
    over = (start + timedelta(days=4, hours=1)).isoformat()   # end + 1 day + 1 day open after
    call('POST', f'/admin/mini-sites/run?at={over}&site={eid}', admin)
    st, pub = call('GET', f'/sites/fest-{stamp}')
    check('after the event (+ the days it stays open) the site shows the "event is over" page', st == 200 and not pub['available'] and pub['mini']['state'] == 'over', (st, pub))
    st, rows = call('GET', '/mini-sites', seller)
    check('…and the seller sees it as "over"', any(x['id'] == eid and x['state'] == 'over' for x in rows['sites']), rows)
    rel = (start + timedelta(days=4 + S0['releaseDays'], hours=2)).isoformat()
    call('POST', f'/admin/mini-sites/run?at={rel}&site={eid}', admin)
    st, gone = call('GET', f'/sites/fest-{stamp}')
    check('address released after the release days: the site no longer exists', st == 404, (st, gone))
    st, r = call('POST', '/mini-sites', seller, dict(ev, eventStart=(datetime.now() + timedelta(days=40)).isoformat(), eventEnd=None))
    check('the released address can be used again', st == 200, (st, r))
    call('DELETE', f'/mini-sites/{eid}', seller)
    if st == 200: call('DELETE', f'/mini-sites/{r["site"]["id"]}', seller)
    st, r = call('POST', '/mini-sites', seller, dict(ev, slug=f'past-{stamp}', eventStart=(datetime.now() - timedelta(days=10)).isoformat(), eventEnd=(datetime.now() - timedelta(days=9)).isoformat()))
    if st == 200:
        st2, r2 = call('POST', f'/mini-sites/{r["site"]["id"]}/status', seller, {'status': 'Live'})
        check('an event that is already over can\'t go live', st2 == 400 and 'over' in r2['message'], (st2, r2))
        st3, p3 = call('GET', f'/sites/past-{stamp}')
        check('…its address shows the "event is over" page', st3 == 200 and not p3['available'] and p3['mini']['state'] == 'over', (st3, p3))
        call('DELETE', f'/mini-sites/{r["site"]["id"]}', seller)

    # price set by admin: going live takes it from the wallet (short wallet = refused); only a Super admin saves
    st, r = call('PUT', '/admin/mini-sites/settings', admin, dict(S0, eventPrice=99999999))
    check('admin sets an event price', st == 200 and r['settings']['eventPrice'] > 0, (st, r))
    st, r = call('POST', '/mini-sites', seller, dict(ev, slug=f'paid-{stamp}', eventStart=(datetime.now() + timedelta(days=30)).isoformat(), eventEnd=None))
    if st == 200:
        st2, r2 = call('POST', f'/mini-sites/{r["site"]["id"]}/status', seller, {'status': 'Live'})
        check('wallet short: going live refused with the price', st2 == 400 and 'Wallet' in r2['message'], (st2, r2))
        call('DELETE', f'/mini-sites/{r["site"]["id"]}', seller)
    check('agencies can\'t change the settings', call('PUT', '/admin/mini-sites/settings', seller, S0)[0] in (401, 403))

    st, r = call('PUT', '/admin/mini-sites/settings', admin, dict(S0, maxSites=max(S0['maxSites'], 20), eventPrice=0, productMonthly=499, freeDays=30))
    st, r = call('POST', '/mini-sites', seller, dict(body, slug=f'paidprod-{stamp}', subdomain=None))
    if st == 200:
        st2, r2 = call('POST', f"/mini-sites/{r['site']['id']}/status", seller, {'status': 'Live'})
        check('product site with a price: live, first 30 days free', st2 == 200 and r2['site']['state'] == 'live' and 'Paid until' in r2['site']['stateNote'] and '499' in r2['site']['stateNote'], (st2, r2))
        call('POST', '/admin/mini-sites/run', admin)
        st3, r3 = call('GET', f"/mini-sites/{r['site']['id']}", seller)
        check('…the job starts the free period (paid until a date)', 'Paid until' in r3.get('stateNote', ''), r3.get('stateNote'))
        call('DELETE', f"/mini-sites/{r['site']['id']}", seller)
    call('PUT', '/admin/mini-sites/settings', admin, dict(S0, maxSites=max(S0['maxSites'], 20), eventPrice=0, productMonthly=0))

    st, ad = call('GET', '/addons', seller)
    card = next((c for c in (ad or {}).get('items', []) if c['key'] == 'minisites'), None)
    check('My add-ons shows Mini-sites (on)', card and card['state'] == 'on', card)
    st, aad = call('GET', '/admin/addons', admin)
    check('Admin add-ons lists Mini-sites', any(c['key'] == 'minisites' for c in (aad or {}).get('items', [])), st)

    st, r = call('DELETE', f'/mini-sites/{sid}', seller)
    check('delete', st == 200 and call('GET', f'/sites/{slug}')[0] == 404, (st, r))
finally:
    call('PUT', '/admin/mini-sites/settings', admin, S0)

print('\n' + (f'{len(fails)} FAILED: {", ".join(fails)}' if fails else 'ALL OK'))
sys.exit(1 if fails else 0)
