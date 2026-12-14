"""CRM follow-ups and the to-do across time zones (23 Nov 2026: "CRM follow-up, interzone"; chose agency time, the customer's time and staff
zones): the work clock is the staff login's zone, else the agency's; "due today" ends at midnight on that clock; a CRM lead knows the
customer's zone (chosen, else from the phone's country code). Run on fresh demo data: python tests/api/zonecheck.py
"""
import json, sys, random, urllib.request as u, urllib.error
from datetime import datetime, timedelta, timezone
# Fixed offsets (no daylight saving in Dubai / Kathmandu; Windows Python has no tz database).
ZONES = {'Asia/Dubai': timezone(timedelta(hours=4)), 'Asia/Kathmandu': timezone(timedelta(hours=5, minutes=45))}
ZoneInfo = ZONES.__getitem__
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
def login(i, pw='Demo@1234'):
    st, r = call('POST', '/auth/login', b={'identifier': i, 'password': pw}); assert st == 200, (st, r); return r['token']
def iso(dt): return dt.astimezone(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')
def lead(t, **kw):
    body = {'title': 'Zone check', 'contactName': 'Zone', 'contactPhone': '+971 50 111 2233', 'contactEmail': None, 'company': None, 'destination': None, 'travelDate': None, 'pax': None,
            'value': None, 'currency': 'AED', 'priority': 2, 'tags': [], 'assignedTo': None, 'source': 'Phone', 'notes': None, 'nextFollowUpAt': None}
    body.update(kw); st, r = call('POST', '/crm/leads', t, body); assert st == 200, (st, r); return r['lead']

desert = login('desert@eventgaruda.com')
st, tz = call('GET', '/account/timezone', desert)
check('UAE agency works on Dubai time', st == 200 and tz['workZone'] == 'Asia/Dubai' and tz['workShort'] == 'Dubai time' and not tz['staff'], tz)
check('Gulf zones in the list (Saudi, Qatar, Oman ...)', {'Asia/Riyadh', 'Asia/Qatar', 'Asia/Muscat'} <= {o['id'] for o in tz['options']})

# Customer's zone on a lead
l1 = lead(desert, contactPhone='+91 98450 11223')
check('customer zone from the phone code (+91 = India)', l1['customerZone'] == 'Asia/Kolkata' and l1['customerTimeZone'] is None, l1)
l2 = lead(desert, contactPhone='+91 98450 11224', customerTimeZone='Asia/Riyadh')
check('a chosen customer zone wins', l2['customerZone'] == 'Asia/Riyadh' and l2['customerTimeZone'] == 'Asia/Riyadh', l2)
l3 = lead(desert, contactPhone='050 123 4567', customerTimeZone='Mars/Base')
check('a local UAE number gets +971 (24 Nov 2026: phone with the country code) and a bad zone is ignored', l3['contactPhone'] == '+971 50 123 4567' and l3['customerZone'] == 'Asia/Dubai' and l3['customerTimeZone'] is None, l3)
check('UAE mobile with +971 -> Dubai', lead(desert, contactPhone='+971 50 964 8082')['customerZone'] == 'Asia/Dubai')

# "Due today" ends at midnight Dubai time
dubai = ZoneInfo('Asia/Dubai'); now = datetime.now(dubai)
end_today = datetime(now.year, now.month, now.day, tzinfo=dubai) + timedelta(days=1)
s0 = call('GET', '/crm/summary', desert)[1]
lead(desert, nextFollowUpAt=iso(end_today - timedelta(minutes=5)))
lead(desert, nextFollowUpAt=iso(end_today + timedelta(minutes=30)))
s1 = call('GET', '/crm/summary', desert)[1]
check('CRM due today counts until midnight Dubai time, not after', s1['dueToday'] == s0['dueToday'] + 1, (s0, s1))

# To-do: own task due today on the Dubai clock
c0 = call('GET', '/todo/count', desert)[1]
call('POST', '/todo/tasks', desert, {'title': 'Call back before midnight', 'dueAt': iso(end_today - timedelta(minutes=10)), 'priority': 2})
call('POST', '/todo/tasks', desert, {'title': 'Tomorrow morning', 'dueAt': iso(end_today + timedelta(minutes=20)), 'priority': 2})
c1 = call('GET', '/todo/count', desert)[1]
check('to-do badge counts tasks due today on the Dubai clock only', c1['tasks'] == c0['tasks'] + 1, (c0, c1))

# Staff in another zone
email = f"zone{random.randint(1000, 9999)}@eventgaruda.com"
st, sm = call('POST', '/staff', desert, {'name': 'Priya (Kochi)', 'email': email, 'phone': '', 'role': 'Staff', 'active': True, 'note': None, 'password': 'Staff@1234', 'timeZone': 'Asia/Kolkata'})
check('owner adds a staff login in India', st == 200 and sm['timeZone'] == 'Asia/Kolkata', (st, sm))
staff = login(email, 'Staff@1234')
st, tz = call('GET', '/account/timezone', staff)
check('the staff login works on India time', st == 200 and tz['staff'] and tz['workZone'] == 'Asia/Kolkata' and tz['timeZone'] == 'Asia/Dubai', tz)
st, tz2 = call('PUT', '/account/timezone', staff, {'timeZone': 'Asia/Kathmandu'})
check('a staff login can change its own zone', st == 200 and tz2['workZone'] == 'Asia/Kathmandu' and tz2['staffZone'] == 'Asia/Kathmandu', (st, tz2))
check("...without changing the agency's", call('GET', '/account/timezone', desert)[1]['workZone'] == 'Asia/Dubai')
ktm = ZoneInfo('Asia/Kathmandu'); kn = datetime.now(ktm); k_end = datetime(kn.year, kn.month, kn.day, tzinfo=ktm) + timedelta(days=1)
between = k_end + timedelta(minutes=10) < end_today  # after Kathmandu midnight but before Dubai midnight
s2 = call('GET', '/crm/summary', staff)[1]
lead(desert, nextFollowUpAt=iso(k_end + timedelta(minutes=10)))
s3 = call('GET', '/crm/summary', staff)[1]; s3o = call('GET', '/crm/summary', desert)[1]
check("staff's due today ends at their own midnight", s3['dueToday'] == s2['dueToday'] and (not between or s3o['dueToday'] == s1['dueToday'] + 1), (s2, s3, s3o, between))
call('PUT', '/account/timezone', staff, {'timeZone': ''})
check('back to the agency clock', call('GET', '/account/timezone', staff)[1]['workZone'] == 'Asia/Dubai')

print('\n' + ('ALL OK' if not fails else f'{len(fails)} FAILED: {fails}'))
sys.exit(1 if fails else 0)
