"""Agency websites as their own app and on their own domain: web app manifest (name, colours, start page for /p/{slug} or the
agency's own domain), initials icon, the agency's uploaded icon, admin switch, domain check with the DNS records.
Run on fresh demo data: python tests/api/portalappcheck.py
"""
import json, sys, urllib.request as u, urllib.error
sys.stdout.reconfigure(encoding='utf-8')
B = 'http://127.0.0.1:5082/api'
fails = []


def call(m, p, t=None, b=None, raw=False):
    r = u.Request(B + p, method=m, data=json.dumps(b).encode() if b is not None else None, headers={'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + t} if t else {})})
    try:
        with u.urlopen(r, timeout=60) as res:
            body = res.read(); ct = res.headers.get('Content-Type', '')
            return res.status, (body.decode() if raw else json.loads(body) if body else None), ct
    except urllib.error.HTTPError as e:
        body = e.read()
        try: return e.code, json.loads(body) if body else None, ''
        except Exception: return e.code, body.decode()[:300], ''


def check(name, ok, info=None):
    print(('OK   ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {info}'))
    if not ok: fails.append(name)


admin = call('POST', '/auth/login', b={'identifier': 'admin@eventgaruda.com', 'password': 'Admin@1234'})[1]['token']
wl = call('POST', '/auth/login', b={'identifier': 'buyer@eventgaruda.com', 'password': 'Demo@1234'})[1]['token']

st, site, _ = call('GET', '/sites/wanderlust')
check('the website says it can be installed as an app', st == 200 and site['app'] is True, site)
st, m, ct = call('GET', '/sites/wanderlust/manifest.webmanifest')
check('manifest: agency name, colours, standalone, starts at /p/wanderlust/', st == 200 and 'manifest+json' in ct and m['name'] == site['brandName'] and m['display'] == 'standalone'
      and m['start_url'] == '/p/wanderlust/' and m['scope'] == '/p/wanderlust/' and m['theme_color'] == site['primaryColor'] and len(m['short_name']) <= 12, m)
check('manifest has the initials icon (normal and maskable)', any(i['src'].endswith('/app-icon.svg') for i in m['icons']) and any(i['purpose'] == 'maskable' for i in m['icons']), m['icons'])
st, m2, _ = call('GET', '/sites/wanderlust/manifest.webmanifest?root=true')
check("on the agency's own domain the app starts at /", m2['start_url'] == '/' and m2['scope'] == '/', m2)
st, svg, ct = call('GET', '/sites/wanderlust/app-icon.svg', raw=True)
initials = ''.join(w[0].upper() for w in site['brandName'].split()[:2])
check('initials icon: SVG in the brand colour with the initials', st == 200 and 'svg' in ct and site['primaryColor'] in svg and f'>{initials}</text>' in svg, (initials, svg[:240]))

# the agency uploads its own icon
st, mine, _ = call('GET', '/my-portal', wl)
p = mine['portal']
st, r, _ = call('PUT', '/my-portal', wl, {**p, 'appIconUrl': '/uploads/app-icon-test.png'})
check('agency saves its own app icon', st == 200 and r['appIconUrl'] == '/uploads/app-icon-test.png', (st, r))
m3 = call('GET', '/sites/wanderlust/manifest.webmanifest')[1]
check('manifest uses the uploaded PNG first (512 and 192)', m3['icons'][0]['src'] == '/uploads/app-icon-test.png' and {i['sizes'] for i in m3['icons'] if i['type'] == 'image/png'} == {'512x512', '192x192'}, m3['icons'])
check('the website gets the icon for iPhones', call('GET', '/sites/wanderlust')[1]['appIcon'] == '/uploads/app-icon-test.png')

# domain check
st, s, _ = call('GET', '/admin/channels/settings', admin)
call('PUT', '/admin/channels/settings', admin, {**s, 'allowCustomDomains': True})
st, r, _ = call('PUT', '/my-portal', wl, {**p, 'customDomain': 'www.example.com'})
st, dc, _ = call('GET', '/my-portal/domain-check', wl)
check('domain check: the domain, where it points, the server address and the A records to add', st == 200 and dc['domain'] == 'www.example.com' and dc['serverAddresses']
      and not dc['domainPoints'] and any(x['type'] == 'A' and x['name'] == 'example.com' for x in dc['records']) and dc['message'], dc)
pid = next(x['id'] for x in call('GET', '/admin/channels/portals', admin)[1] if x['slug'] == 'wanderlust')
st, dc2, _ = call('GET', f'/admin/channels/portals/{pid}/domain-check', admin)
check('admin can check the same domain before approving', st == 200 and dc2['domain'] == 'www.example.com', dc2)
check('agencies cannot use the admin check', call('GET', f'/admin/channels/portals/{pid}/domain-check', wl)[0] == 403)

# admin switch
call('PUT', '/admin/channels/settings', admin, {**s, 'allowInstallableApp': False})
check('admin off: no manifest, the website is not offered as an app', call('GET', '/sites/wanderlust/manifest.webmanifest')[0] == 404 and call('GET', '/sites/wanderlust')[1]['app'] is False)
call('PUT', '/admin/channels/settings', admin, {**s, 'allowInstallableApp': True})

print('\nFAILURES:', ', '.join(fails) if fails else 'none')
sys.exit(1 if fails else 0)
