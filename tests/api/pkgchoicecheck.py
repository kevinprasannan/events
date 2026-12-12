"""Holiday package choices (owner, 26 Nov 2026: "multiple options: flight pairs, different hotels, car for two or SUV or sharing, extra
bed"; chose hotel category, flights, transport, meal plan, each a difference on the base price). Uses the sample "ALL - Kerala Complete"
holiday (occupancy fares; choices: Standard / Deluxe / Premium hotels, without flights / IndiGo / Air India, sharing / sedan (3) / SUV (6),
CP / MAP / AP over 4 nights). Run on a normally started API with sample data: python tests/api/pkgchoicecheck.py
"""
import json, sys, datetime as dt, urllib.request as u, urllib.error
sys.stdout.reconfigure(encoding='utf-8')
B = 'http://localhost:5082/api'
fails = []
def call(m, p, t=None, b=None):
    r = u.Request(B + p, method=m, data=json.dumps(b).encode() if b is not None else None, headers={'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + t} if t else {})})
    try:
        with u.urlopen(r, timeout=60) as res:
            body = res.read(); return res.status, (json.loads(body) if body else None)
    except urllib.error.HTTPError as e:
        body = e.read()
        try: return e.code, json.loads(body) if body else None
        except Exception: return e.code, body.decode()[:200]
def check(name, ok, info=None):
    print(('OK   ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {info}'))
    if not ok: fails.append(name)
def login(i): return call('POST', '/auth/login', b={'identifier': i, 'password': 'Demo@1234'})[1]['token']

seller = login('test.premiumplusapi@test.m4t'); hs = login('test.basic@test.m4t')
kerala = next(i for i in call('GET', '/inventory', seller)[1] if 'Kerala Complete' in i['title'])
st, it = call('GET', f"/marketplace/{kerala['id']}", hs)
groups = (it.get('package') or {}).get('options') or []
check('buyer sees 4 choice groups at their own prices', st == 200 and [g['key'] for g in groups] == ['hotel', 'flight', 'transport', 'meal'], groups and [g['key'] for g in groups])
deluxe = next(c for c in groups[0]['choices'] if c['id'] == 'h4')
check('the Deluxe difference is at the buyer level (above the seller\'s 3,500)', deluxe['adult'] > 3500, deluxe)
day = max(kerala['startDate'][:10], (dt.date.today() + dt.timedelta(days=10)).isoformat())
def quote(occ, choices=None):
    st, q = call('POST', '/marketplace/quote', hs, {'inventoryId': kerala['id'], 'quantity': occ['twin'] + occ['single'] + occ['triple'] + occ['childBed'] + occ['childNoBed'], 'travelDate': day, 'nights': None,
                                                     'rate': {'optionId': 'package', 'guided': False, 'extras': [], 'package': occ, 'choices': choices}})
    return st, q
two = {'twin': 2, 'single': 0, 'triple': 0, 'childBed': 0, 'childNoBed': 0, 'infant': 0}
st, base = quote(two)
factor = base['total'] / (2 * 24500)
check('base price: 2 adults twin, standard choices', st == 200 and base['total'] > 49000, (st, base))
near = lambda a, b: abs(a - b) <= max(2, 0.002 * b)
st, q = quote(two, {'hotel': 'h4'})
check('Deluxe 4★: + 2 × 3,500 at the buyer level', st == 200 and near(q['total'] - base['total'], 7000 * factor), (q['total'] - base['total'], 7000 * factor))
st, q = quote({**two, 'infant': 1}, {'flight': 'f1'})
st0, q0 = quote({**two, 'infant': 1})
check('IndiGo flights: + 2 adults × 7,800 + infant 1,500', st == 200 and near(q['total'] - q0['total'], (2 * 7800 + 1500) * factor), (q['total'] - q0['total'], (2 * 7800 + 1500) * factor))
fam = {'twin': 2, 'single': 0, 'triple': 0, 'childBed': 1, 'childNoBed': 1, 'infant': 0}
st0, f0 = quote(fam)
st, q = quote(fam, {'transport': 't2'})
check('family of 4 with extra bed + private SUV (6 seats): one SUV', st == 200 and near(q['total'] - f0['total'], 14000 * factor) and 'SUV' in (q.get('details') or ''), (q['total'] - f0['total'], q.get('details')))
st, q = quote(fam, {'transport': 't1'})
check('private sedan (3 seats) for 4 persons: two sedans', st == 200 and near(q['total'] - f0['total'], 2 * 9000 * factor) and '× 2' in (q.get('details') or ''), (q['total'] - f0['total'], q.get('details')))
st, q = quote(two, {'meal': 'm1'})
check('MAP: + 650 × 2 adults × 4 nights', st == 200 and near(q['total'] - base['total'], 650 * 2 * 4 * factor), (q['total'] - base['total'], 650 * 8 * factor))
st, q = quote(two, {'hotel': 'nope'})
check('an unknown choice is refused', st == 400, (st, q))
occ = {'twin': 2, 'single': 0, 'triple': 0, 'childBed': 0, 'childNoBed': 0, 'infant': 0}
st, b = call('POST', '/bookings', hs, {'inventoryId': kerala['id'], 'quantity': 2, 'travelDate': day, 'travellers': [{'name': 'Ravi Kumar', 'age': 34}, {'name': 'Meera Kumar', 'age': 31}],
                                      'customerName': 'Ravi Kumar', 'customerPhone': '+91 90000 00001', 'notes': None, 'payDirect': False,
                                      'rate': {'optionId': 'package', 'guided': False, 'extras': [], 'package': occ, 'choices': {'hotel': 'h5', 'flight': 'f2', 'transport': 't1', 'meal': 'm2'}}})
sd = (b or {}).get('serviceDetails') or ''
check('booking keeps the choices (Premium 5★, Air India, sedan, AP)', st == 200 and all(x in sd for x in ['Premium 5★', 'Air India', 'sedan', 'AP']), (st, b if st != 200 else sd))
st, inv = call('GET', f"/inventory/{kerala['id']}", seller)
check('seller still sees the raw choice groups to edit', st == 200 and (inv.get('package') or {}).get('options', {}).get('hotels'), (inv.get('package') or {}).get('options'))
print('\n' + (f'{len(fails)} FAILED: ' + ', '.join(fails) if fails else 'ALL OK'))
sys.exit(1 if fails else 0)
