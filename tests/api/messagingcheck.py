"""WhatsApp purpose templates + customer messages + branded emails + sales reports (owner, 27 Nov 2026: "different ticket copy, enquiry,
sales report, sales achieve, analysis ... mail alert and mail login plain text, improvise"). Uses the NEXA stand-in tests/api/nexa_mock.py on
127.0.0.1:5099 (started by this test). Run on a normally started API with sample data (Development): python tests/api/messagingcheck.py
"""
import json, sys, time, subprocess, datetime as dt, urllib.request as u, urllib.error, pathlib
sys.stdout.reconfigure(encoding='utf-8')
B = 'http://127.0.0.1:5082/api'; NEXA = 'http://127.0.0.1:5099'
fails = []


def call(m, p, t=None, b=None, base=B, raw=False):
    h = {'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + t} if t else {})}
    r = u.Request(base + p, method=m, data=json.dumps(b).encode() if b is not None else None, headers=h)
    try:
        with u.urlopen(r, timeout=60) as res:
            body = res.read()
            if raw: return res.status, body.decode('utf-8')
            return res.status, (json.loads(body) if body else None)
    except urllib.error.HTTPError as e:
        body = e.read()
        try: return e.code, json.loads(body) if body else None
        except Exception: return e.code, body.decode()[:300]


def check(name, ok, info=None):
    print(('OK   ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {str(info)[:600]}'))
    if not ok: fails.append(name)


def login(i, pw='Demo@1234'): return call('POST', '/auth/login', b={'identifier': i, 'password': pw})[1]['token']
def wait_for(pred, secs=10):
    for _ in range(secs * 4):
        v = pred()
        if v: return v
        time.sleep(0.25)
    return pred()
def D(d): return d.isoformat()


mock = subprocess.Popen([sys.executable, '-I', str(pathlib.Path(__file__).with_name('nexa_mock.py')), '5099'])
time.sleep(1)
try:
    admin = login('admin@marketplace4travel.com', 'Admin@1234')
    seller = login('test.premiumplusapi@test.m4t'); buyer = login('test.basic@test.m4t')
    reqs = lambda: call('GET', '/_requests', base=NEXA)[1]
    ALL = ['Basic', 'BasicPlus', 'Premium', 'PremiumPlus', 'PremiumPlusApi']

    # ---- 1. purpose templates on the admin screen ----
    st, v = call('GET', '/admin/whatsapp', admin)
    ps = {p['key']: p for p in (v or {}).get('purposes') or []}
    check('8 purpose templates listed', st == 200 and len(ps) == 8, list(ps))
    check('each has the suggested text with {{1}} {{2}} {{3}} and an example', all('{{1}}' in p['body'] and '{{2}}' in p['body'] and '{{3}}' in p['body'] and len(p['example']) == 3 for p in ps.values()))
    check('names: mp4_booking_confirmed, mp4_ticket_copy, mp4_travel_reminder, mp4_sales_report …',
          ps['booking']['name'] == 'mp4_booking_confirmed' and ps['ticket']['name'] == 'mp4_ticket_copy' and ps['travel']['name'] == 'mp4_travel_reminder' and ps['report']['name'] == 'mp4_sales_report')
    on = {'booking': True, 'ticket': True, 'travel': True, 'report': True}
    tpl = {k: {'name': ps[k]['name'], 'on': on.get(k, False)} for k in ps}
    tpl['enquiry'] = {'name': 'My_Bad Name', 'on': False}
    b = {'enabled': True, 'provider': 'Nexa', 'baseUrl': NEXA, 'apiKey': 'nxs_test_ok', 'language': '', 'otpOn': True, 'otpTemplate': 'login_otp', 'otpSms': False,
         'alertTemplate': 'mp4_alert', 'alertVars': 3, 'agenciesOn': True, 'plans': ALL, 'freePerPlan': {p: 100 for p in ALL}, 'pricePerMessage': 0, 'templates': tpl}
    st, r = call('PUT', '/admin/whatsapp', admin, b)
    check('a bad template name is refused', st == 400 and 'small letters' in json.dumps(r), (st, r))
    tpl['enquiry'] = {'name': '', 'on': False}
    st, v = call('PUT', '/admin/whatsapp', admin, b)
    check('saved: booking / ticket / travel / report in use', st == 200 and [p['key'] for p in v['purposes'] if p['on']] == ['booking', 'ticket', 'travel', 'report'], (st, v and [(p['key'], p['on']) for p in v['purposes']]))

    call('POST', '/_reset', b={}, base=NEXA)
    st, r = call('POST', '/admin/whatsapp/test', admin, {'to': '+91 98450 22001', 'kind': 'booking'})
    x = next((q for q in reqs() if q['body']['toNumber'].endswith('22001')), None)
    check('test of a purpose template: its name + the 3 example values', st == 200 and r['ok'] and x and x['body']['templateName'] == 'mp4_booking_confirmed'
          and set(x['body']['variables']) == {'1', '2', '3'} and 'language' not in x['body'], (st, r, x))

    # ---- 2. the buying agency gets "booking confirmed" on its own template; its customer the ticket copy ----
    st, w = call('PUT', '/account/whatsapp', buyer, {'on': True, 'mode': 'Mp4', 'groups': ['booking', 'payment', 'pulse'], 'phone': '+91 98450 22002', 'provider': 'Nexa', 'baseUrl': '',
                                                     'apiKey': None, 'alertTemplate': '', 'alertVars': 3, 'customerTicket': True, 'customerReminder': True})
    check('agency: alerts on + customer ticket copy and travel reminder on, both templates ready', st == 200 and w['on'] and w['customerTicket'] and w['customerReminder']
          and w['ticketTemplateReady'] and w['reminderTemplateReady'], (st, w))
    call('PUT', '/account/whatsapp', seller, {'on': True, 'mode': 'Mp4', 'groups': ['pulse'], 'phone': '+91 98450 22003', 'provider': 'Nexa', 'baseUrl': '', 'apiKey': None,
                                              'alertTemplate': '', 'alertVars': 3})

    KEYS = ('category', 'title', 'description', 'origin', 'destination', 'startDate', 'endDate', 'totalQuantity', 'unit', 'currency', 'netPrice', 'visibility', 'bookingMode',
            'apiDistribution', 'status', 'attributes', 'images', 'inclusions', 'exclusions', 'cancellationPolicy', 'terms', 'gstPercent', 'agentMarkupType', 'agentMarkup',
            'handshakeMarkupType', 'handshakeMarkup', 'openMarkupType', 'openMarkup', 'allMarkets', 'markets', 'allowResale', 'advertiseDeal', 'allowPartnerChannels')
    mine = call('GET', '/inventory', seller)[1]
    src = next(i for i in mine if i['category'] == 'Activity' and not i['useRateCalendar'] and i['status'] == 'Active')
    full = call('GET', f"/inventory/{src['id']}", seller)[1]
    body = {k: full[k] for k in KEYS}
    today_ist = (dt.datetime.now(dt.timezone.utc) + dt.timedelta(hours=5, minutes=30)).date()
    body.update({'title': 'TEST - Messaging check tour', 'totalQuantity': 50, 'netPrice': 1000, 'bookingMode': 'Online', 'visibility': 'SelectedAgents',
                 'selectedAgentIds': [a['id'] for a in call('GET', '/inventory/selectable-agents', seller)[1]], 'useRateCalendar': False, 'status': 'Active',
                 'startDate': D(today_ist), 'endDate': D(today_ist + dt.timedelta(days=60))})
    st, inv = call('POST', '/inventory', seller, body)
    L = inv['id']

    def book(day, phone, name):
        return call('POST', '/bookings', buyer, {'inventoryId': L, 'quantity': 2, 'travelDate': D(day), 'travellers': [{'name': name}, {'name': 'Second Traveller'}],
                                               'customerName': name, 'customerPhone': phone, 'notes': None, 'payDirect': False})
    call('POST', '/_reset', b={}, base=NEXA)
    st, bk = book(today_ist + dt.timedelta(days=6), '+91 90000 22077', 'Ravi Kumar')
    check('handshake booking confirmed at once', st == 200 and bk['status'] == 'Confirmed', (st, bk))
    alert = wait_for(lambda: next((q for q in reqs() if q['body']['toNumber'].endswith('9845022002')), None))
    check('buyer agency: "booking confirmed" on mp4_booking_confirmed, {{3}} = the booking link', alert and alert['body']['templateName'] == 'mp4_booking_confirmed'
          and f"booking={bk['id']}" in alert['body']['variables']['3'] and bk['reference'] in alert['body']['variables']['2'], alert)

    st, r = call('POST', '/admin/customer-messages/run', admin)
    cust = wait_for(lambda: next((q for q in reqs() if q['body']['toNumber'] == '919000022077'), None), 3)
    check('customer: ticket copy on mp4_ticket_copy with the traveller name and a voucher link', cust and cust['body']['templateName'] == 'mp4_ticket_copy'
          and cust['body']['variables']['1'] == 'Ravi Kumar' and '/voucher/' in cust['body']['variables']['3'] and 'Booked by' in cust['body']['variables']['2'], (r, cust))
    call('POST', '/admin/customer-messages/run', admin)
    check('sent once only', sum(1 for q in reqs() if q['body']['toNumber'] == '919000022077') == 1)

    token = cust['body']['variables']['3'].split('/voucher/')[1] if cust else 'x'
    st, vo = call('GET', f'/public/voucher/{token}')
    check('voucher page (no login): reference, travellers, agency contact, no prices', st == 200 and vo['reference'] == bk['reference'] and vo['status'] == 'Confirmed'
          and 'Ravi Kumar' in vo['travellers'] and vo['agency'] and 'total' not in json.dumps(vo).lower() and 'price' not in json.dumps(vo).lower(), (st, vo))
    st, _ = call('GET', f"/public/voucher/{token[:-1]}{'A' if token[-1] != 'A' else 'B'}")
    check('a changed voucher link is refused', st == 404, st)
    st, vl = call('GET', f"/bookings/{bk['id']}/voucher-link", buyer)
    check('the agency can copy the voucher link', st == 200 and vl['path'] == f'/voucher/{token}', (st, vl))

    # ---- 3. travel reminder the day before (from 09:00 the agency's time) ----
    st, bk2 = book(today_ist + dt.timedelta(days=1), '+91 90000 22088', 'Meera Nair')
    call('POST', '/admin/customer-messages/run', admin)  # its ticket copy first
    at = dt.datetime(today_ist.year, today_ist.month, today_ist.day, 5, 0, tzinfo=dt.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')  # 10:30 India time
    call('POST', f'/admin/customer-messages/run?at={at}', admin)
    rem = [q for q in reqs() if q['body']['toNumber'] == '919000022088']
    check('customer: ticket copy, then the travel reminder on mp4_travel_reminder', [q['body']['templateName'] for q in rem] == ['mp4_ticket_copy', 'mp4_travel_reminder'], [q['body']['templateName'] for q in rem])
    night = dt.datetime(today_ist.year, today_ist.month, today_ist.day, 17, 0, tzinfo=dt.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')  # 22:30 India time
    call('POST', f'/admin/customer-messages/run?at={night}', admin)
    check('no second reminder', len([q for q in reqs() if q['body']['toNumber'] == '919000022088']) == 2)

    # ---- 4. a purpose switched off = the general alert template ----
    tpl['booking']['on'] = False
    call('PUT', '/admin/whatsapp', admin, b)
    call('POST', '/_reset', b={}, base=NEXA)
    st, bk3 = book(today_ist + dt.timedelta(days=9), '+91 90000 22099', 'Arun Das')
    alert = wait_for(lambda: next((q for q in reqs() if q['body']['toNumber'].endswith('9845022002') and f"booking={bk3['id']}" in json.dumps(q['body'])), None))
    check('booking template off: mp4_alert (name, title, message + link)', alert and alert['body']['templateName'] == 'mp4_alert' and alert['body']['variables']['2'] == 'Booking confirmed'
          and f"booking={bk3['id']}" in alert['body']['variables']['3'], alert)

    # ---- 5. daily sales report + weekly analysis ----
    call('POST', '/_reset', b={}, base=NEXA)
    st, r = call('POST', '/admin/sales-pulse/report-now?kind=daily', admin)
    n = call('GET', '/notifications?take=20', admin)[1]['items']
    check('admin: daily sales report (platform) in the bell', st == 200 and r['sent'] >= 1 and any(x['title'].startswith('Sales report') and '(platform)' in x['title'] for x in n), (st, r, [x['title'] for x in n[:5]]))
    st, r = call('POST', '/admin/sales-pulse/report-now?kind=daily&all=true', admin)
    rep = wait_for(lambda: next((q for q in reqs() if q['body']['toNumber'].endswith('9845022003')), None))
    check('seller: daily report on mp4_sales_report ("Today … from … sales")', rep and rep['body']['templateName'] == 'mp4_sales_report' and 'sale' in rep['body']['variables']['2'], (r, rep))
    st, r = call('POST', '/admin/sales-pulse/report-now?kind=weekly', admin)
    n = call('GET', '/notifications?take=20', admin)[1]['items']
    check('admin: weekly sales analysis in the bell', st == 200 and any(x['title'].startswith('Weekly sales analysis') for x in n), (st, r, [x['title'] for x in n[:5]]))
    st, s = call('GET', '/admin/sales-pulse/settings', admin)
    check('report settings: daily off by default, hour 21, weekly off', st == 200 and s.get('dailyReport') is False and s.get('dailyHour') == 21 and s.get('weeklyAnalysis') is False, s)

    # ---- 6. branded emails ----
    for kind, must in [('otp', '482913'), ('booking', 'Booking confirmed'), ('payment', 'Pay now'), ('report', 'Daily sales report'), ('alert', 'Open the listing'), ('agency', 'Skyline Travels')]:
        st, html = call('GET', f'/admin/mail/preview?kind={kind}', admin, raw=True)
        check(f'email design "{kind}": HTML with the brand layout', st == 200 and html.startswith('<!doctype html>') and must in html and '<table' in html, (st, html[:200]))
    st, html = call('GET', '/admin/mail/preview?kind=booking', admin, raw=True)
    check('booking email: the details lines became a card (PNR row)', 'PNR / confirmation no.' in html and 'ABC123' in html and 'View the booking' in html)
    st, html = call('GET', '/admin/mail/preview?kind=agency', admin, raw=True)
    check("agency email: the agency's name, not MP4's logo", 'Sent by Skyline Travels' in html and '<img' not in html)

    call('DELETE', f'/inventory/{L}', seller)
    for t in (buyer, seller):
        call('PUT', '/account/whatsapp', t, {'on': False, 'mode': 'Mp4', 'groups': ['booking'], 'phone': None, 'provider': 'Nexa', 'baseUrl': '', 'apiKey': None, 'alertTemplate': '', 'alertVars': 3,
                                            'customerTicket': False, 'customerReminder': False})
    b['enabled'] = False
    call('PUT', '/admin/whatsapp', admin, b)
finally:
    mock.kill()
print('\n' + ('ALL OK' if not fails else f'{len(fails)} FAILED: ' + ', '.join(fails)))
sys.exit(1 if fails else 0)
