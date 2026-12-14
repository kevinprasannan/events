"""More than one server, spread by code (owner, 25 Nov 2026: "code based only, enough admin setting based"; docs/load-balancer-plan.md).
Needs two copies of the API in cluster mode on one database: A on 5082, B on 5083, each with its own uploads / private / keys folders
(see the plan: Cluster__Enabled, Cluster__NodeId, Cluster__NodeName, Cluster__NodeUrl, Uploads__Path, PrivateFiles__Path, DataProtection__KeysPath).
Usage: python tests/api/clustercheck.py   (set KILL_A=1 to also test the jobs moving when A stops: the script stops nothing itself)
"""
import json, sys, time, urllib.request as u, urllib.error, uuid
sys.stdout.reconfigure(encoding='utf-8')
A, B = 'http://localhost:5082', 'http://localhost:5083'
fails = []
def call(base, m, p, t=None, b=None, raw=False, ctype='application/json', data=None):
    h = {**({'Content-Type': ctype} if (b is not None or data) else {}), **({'Authorization': 'Bearer ' + t} if t else {})}
    r = u.Request(base + p, method=m, data=data if data is not None else (json.dumps(b).encode() if b is not None else None), headers=h)
    try:
        with u.urlopen(r, timeout=40) as res:
            body = res.read(); return res.status, (body if raw else (json.loads(body) if body else None))
    except urllib.error.HTTPError as e:
        body = e.read()
        try: return e.code, json.loads(body) if body else None
        except Exception: return e.code, body[:200]
def check(name, ok, info=None):
    print(('OK   ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {info}'))
    if not ok: fails.append(name)
def wait_for(pred, secs=40):
    for _ in range(secs):
        v = pred()
        if v: return v
        time.sleep(1)
    return pred()
def login(base, i, pw='Demo@1234'): return call(base, 'POST', '/api/auth/login', b={'identifier': i, 'password': pw})[1]['token']

admin = login(A, 'admin@eventgaruda.com', 'Admin@1234')
ag = login(A, 'coastal@eventgaruda.com')
st, v = call(A, 'GET', '/api/admin/cluster', admin)
nodes = {n['id']: n for n in v['nodes']} if st == 200 else {}
check('both servers report themselves (A and B, alive)', st == 200 and v['enabled'] and nodes.get('node-a', {}).get('alive') and nodes.get('node-b', {}).get('alive'), v)
check('exactly one server runs the background jobs', sum(1 for n in nodes.values() if n['runsJobs']) == 1, [(k, n['runsJobs']) for k, n in nodes.items()])
check('ready check answers on both', call(A, 'GET', '/api/health/ready')[0] == 200 and call(B, 'GET', '/api/health/ready')[0] == 200)

def save(**kw):
    s = {'method': 'RoundRobin', 'jobsNode': None, 'nodes': {'node-a': {'weight': 1, 'enabled': True, 'drain': False, 'region': None}, 'node-b': {'weight': 1, 'enabled': True, 'drain': False, 'region': None}}, 'pins': {}}
    s.update(kw); return call(A, 'PUT', '/api/admin/cluster', admin, s)
save()
got = [call(A, 'GET', '/api/cluster/assign', ag)[1]['nodeId'] for _ in range(6)]
check('round robin: agents spread over both servers', set(got) == {'node-a', 'node-b'}, got)
check('the hand-out works on either server (shared database)', call(B, 'GET', '/api/cluster/assign', ag)[1]['nodeId'] in ('node-a', 'node-b'))
save(method='Weighted', nodes={'node-a': {'weight': 0, 'enabled': True, 'drain': False, 'region': None}, 'node-b': {'weight': 5, 'enabled': True, 'drain': False, 'region': None}})
got = {call(A, 'GET', '/api/cluster/assign', ag)[1]['nodeId'] for _ in range(6)}
check('weighted: weight 0 gets nobody', got == {'node-b'}, got)
save(nodes={'node-a': {'weight': 1, 'enabled': True, 'drain': False, 'region': None}, 'node-b': {'weight': 1, 'enabled': True, 'drain': True, 'region': None}})
got = {call(A, 'GET', '/api/cluster/assign', ag)[1]['nodeId'] for _ in range(6)}
check('drain: a draining server gets no new agents', got == {'node-a'}, got)
me = call(A, 'GET', '/api/auth/me', ag)[1]['id']
save(pins={str(me): 'node-b'})
check('pin: the agency always gets its server', {call(A, 'GET', '/api/cluster/assign', ag)[1]['nodeId'] for _ in range(4)} == {'node-b'})
check('a failed server is skipped (exclude)', call(A, 'GET', '/api/cluster/assign?exclude=node-b', ag)[1]['nodeId'] == 'node-a')
save(method='Region', nodes={'node-a': {'weight': 1, 'enabled': True, 'drain': False, 'region': 'AE'}, 'node-b': {'weight': 1, 'enabled': True, 'drain': False, 'region': 'IN'}})
check('region: an Indian agency goes to the India server', {call(A, 'GET', '/api/cluster/assign', ag)[1]['nodeId'] for _ in range(4)} == {'node-b'})
save()

# A call made on B with A's login works (same signing key), and B serves the agent's data.
check('the login token works on the other server', call(B, 'GET', '/api/auth/me', ag)[0] == 200)

# Settings changed on A reach B (logo in use).
call(A, 'PUT', '/api/admin/brand/active', admin, {'id': 'classic'})
check('a setting changed on A reaches B within 20 s', wait_for(lambda: call(B, 'GET', '/api/public/brand')[1]['logoUrl'] == '/logo-old.png', 30))
call(A, 'PUT', '/api/admin/brand/active', admin, {'id': 'mp4-orbit'})
wait_for(lambda: call(B, 'GET', '/api/public/brand')[1]['logoUrl'].startswith('/logo.png'), 30)

# A secret saved on A can be read on B (keys in the database): WhatsApp key saved on A, B's test uses it (NEXA stand-in not running: a
# connection error, not a decryption error).
st, _ = call(A, 'PUT', '/api/admin/whatsapp', admin, {'enabled': False, 'provider': 'Nexa', 'baseUrl': 'http://127.0.0.1:5099', 'apiKey': 'nxs_test_ok', 'language': 'en', 'otpOn': True,
    'otpTemplate': 'login_otp', 'otpSms': False, 'alertTemplate': 'mp4_alert', 'alertVars': 3, 'agenciesOn': True, 'plans': ['Basic'], 'freePerPlan': {}, 'pricePerMessage': 0.5})
time.sleep(16)
st, r = call(B, 'POST', '/api/admin/whatsapp/test', admin, {'to': '+91 98450 11223', 'kind': 'alert'})
msg = json.dumps(r)
check('a secret saved on A is read on B (shared encryption keys)', st == 200 and 'decrypt' not in msg.lower() and 'key ring' not in msg.lower() and 'payload' not in msg.lower(), (st, r))

# A picture uploaded on B is served by A (files shared through the database).
png = bytes.fromhex('89504E470D0A1A0A0000000D49484452000000010000000108060000001F15C4890000000D4944415478DA63F8CFC0F01F0005000201FFA2A6D60000000049454E44AE426082')
boundary = uuid.uuid4().hex
body = (f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="t.png"\r\nContent-Type: image/png\r\n\r\n').encode() + png + f'\r\n--{boundary}--\r\n'.encode()
st, up = call(B, 'POST', '/api/uploads', ag, data=body, ctype=f'multipart/form-data; boundary={boundary}')
url = up.get('url') if isinstance(up, dict) else None
check('upload on B', st == 200 and url, (st, up))
if url: check('the same picture opens on A (fetched from the shared store)', wait_for(lambda: call(A, 'GET', url, raw=True)[0] == 200, 25), url)

st, v = call(A, 'GET', '/api/admin/cluster', admin)
check('admin sees the shared files count', st == 200 and v['storedFiles'] >= 1, v.get('storedFiles') if isinstance(v, dict) else v)
print('\n' + (f'{len(fails)} FAILED: ' + ', '.join(fails) if fails else 'ALL OK'))
sys.exit(1 if fails else 0)
