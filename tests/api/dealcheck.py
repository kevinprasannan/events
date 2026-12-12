import json, time, urllib.request as u, urllib.error
B = 'http://localhost:5082/api'
fails = []
def call(m, p, t=None, b=None):
    r = u.Request(B + p, method=m, data=json.dumps(b).encode() if b is not None else None,
                  headers={'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + t} if t else {})})
    try:
        with u.urlopen(r) as res:
            body = res.read()
            return res.status, (json.loads(body) if body else None)
    except urllib.error.HTTPError as e:
        body = e.read()
        return e.code, (json.loads(body) if body else None)
def check(name, ok, info=None):
    print(('OK   ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {info}'))
    if not ok: fails.append(name)
def login(i, pw='Demo@1234'):
    return call('POST', '/auth/login', b={'identifier': i, 'password': pw})[1]['token']

# wait for the background refresher (starts 10s after boot) to fill simulated Google prices
for _ in range(30):
    st, pub = call('GET', '/deals/public?market=IN')
    if st == 200 and any(d.get('marketLabel') == 'Google Flights' for d in pub['deals']): break
    time.sleep(1)

st, pub = call('GET', '/deals/public?market=IN')
check('public deals (Prices mode) returns deals with prices', st == 200 and pub['mode'] == 'Prices' and pub['deals'] and pub['deals'][0]['price'] is not None, pub)
dxb = [d for d in pub['deals'] if d['destination'] == 'Dubai (DXB)']
check('DEL-DXB route: one entry (lowest), 2 offers', len(dxb) == 1 and dxb[0]['offersOnRoute'] == 2 and 'Emirates' in dxb[0]['title'], dxb)
check('no RawSavings leaked', all('rawSavings' not in d for d in pub['deals']))
pkg = [d for d in pub['deals'] if d['category'] == 'Holidays']
check('manual market price used for holidays (MakeMyTrip)', pkg and pkg[0]['marketLabel'] == 'MakeMyTrip' and pkg[0]['savingsPercent'] > 0, pkg)

admin = login('admin@marketplace4travel.com', 'Admin@1234')
st, cfg = call('GET', '/admin/deals/settings', admin)
check('admin settings readable, provider Simulated', st == 200 and any(x['kind'] == 'Simulated' and x['usable'] for x in cfg['providers']), cfg)
s = cfg['settings']
s2 = dict(s, publicMode='Savings')
st, _ = call('PUT', '/admin/deals/settings', admin, s2)
st, pub2 = call('GET', '/deals/public?market=IN')
check('Savings mode hides prices', pub2['mode'] == 'Savings' and all(d['price'] is None and d['marketPrice'] is None and d['savings'] is None for d in pub2['deals']), pub2['deals'][:1])
st, r = call('PUT', '/admin/deals/settings', admin, dict(s, compare=dict(s['compare'], Visa='Api')))
check('Google not allowed for visa', st == 400, r)
call('PUT', '/admin/deals/settings', admin, dict(s, publicMode='Off'))
st, pub3 = call('GET', '/deals/public')
check('Off mode: no public deals', pub3['mode'] == 'Off' and pub3['deals'] == [], pub3)
call('PUT', '/admin/deals/settings', admin, s)
st, quotes = call('GET', '/admin/deals/quotes', admin)
check('quotes cached by refresher', st == 200 and any(':flight:DEL-DXB' in q['key'] for q in quotes), [q['key'] for q in quotes])

buyer = login('buyer@demo.m4t')
st, page = call('GET', '/marketplace?category=Airline', buyer)
em = next(i for i in page['items'] if i['title'].startswith('DEL → DXB Series'))
ai = next(i for i in page['items'] if 'Air India' in i['title'])
check('portal: Emirates marked lowest, Air India not', em['deal']['isLowest'] and not ai['deal']['isLowest'], (em['deal'], ai['deal']))
check('portal: Google Flights comparison on item', em['deal']['marketLabel'] == 'Google Flights' and em['deal']['marketPrice'] > 0, em['deal'])
st, deals = call('GET', '/deals', buyer)
check('portal deals strip returns items', st == 200 and len(deals) > 0 and all(d['deal'] for d in deals), deals[:1])

sky = login('skyline@demo.m4t')
st, mc = call('GET', f"/inventory/{em['id']}/market-check", sky)
check('seller market check shows Google quote', st == 200 and mc['quote'] and mc['quote']['lowestPrice'] > 0, mc)
st, inv = call('GET', '/inventory', sky)
heli = next(i for i in inv if i['category'] == 'Helicopter')
st, mc2 = call('GET', f"/inventory/{heli['id']}/market-check", sky)
check('helicopter: Google not supported, reason shown', mc2['apiSupported'] is False and mc2['reason'], mc2)

# seller turns off advertising -> leaves public deals
full = call('GET', f"/inventory/{em['id']}", sky)[1]
st, upd = call('PUT', f"/inventory/{em['id']}", sky, {**full, 'advertiseDeal': False, 'selectedAgentIds': [], 'agentMarkup': full['agentMarkup']})
st, pub4 = call('GET', '/deals/public?market=IN')
dxb4 = [d for d in pub4['deals'] if d['destination'] == 'Dubai (DXB)']
check('advertise off: route now shows the Air India offer', st == 200 and dxb4 and 'Air India' in dxb4[0]['title'], dxb4)
call('PUT', f"/inventory/{em['id']}", sky, {**full, 'advertiseDeal': True, 'selectedAgentIds': []})

print('\nFAILURES:', ', '.join(fails) if fails else 'none')
