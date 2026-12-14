"""Test helper for the audit log's IP signs (28 Nov 2026): on the local SQLite dev database, adds two logins for Test Agency - Starter,
one from a known Indian IP and a later one from a new data-centre IP in Germany, with their IP look-ups (Access & IP security normally fills
them). Local development only. Usage: python tests/api/auditsample.py [path to marketplace4travel.dev.db]
"""
import sqlite3, sys, datetime as dt
db = sys.argv[1] if len(sys.argv) > 1 else 'server/Marketplace4Travel.Api/marketplace4travel.dev.db'
c = sqlite3.connect(db)
uid, name, email = c.execute("select Id, FirstName || ' ' || LastName, Email from Users where Email = 'starter@eventgaruda.com'").fetchone()
now = dt.datetime.utcnow()
def login(ip, mins):
    at = (now - dt.timedelta(minutes=mins)).strftime('%Y-%m-%d %H:%M:%S')
    c.execute("insert into AuditLogs (At, Category, Severity, Action, Title, ChangesJson, OwnerUserId, ActorRole, ActorName, ActorUserId, Ip) values (?,4,1,'auth.login',?,'[]',?,'Agent',?,?,?)",
              (at, f'Logged in ({email})', uid, name, uid, ip))
for ip, cc, country, city, org, hosting in [('49.37.10.1', 'IN', 'India', 'Chennai', 'Reliance Jio', 0), ('185.220.101.5', 'DE', 'Germany', 'Frankfurt', 'Hetzner Online (data centre)', 1)]:
    c.execute("insert or replace into IpInfos (Ip, CountryCode, Country, City, Org, Proxy, Hosting, LookedUpAt) values (?,?,?,?,?,0,?,?)", (ip, cc, country, city, org, hosting, now.strftime('%Y-%m-%d %H:%M:%S')))
login('49.37.10.1', 90)
login('49.37.10.1', 60)
login('185.220.101.5', 5)
c.commit()
print('ok', uid)
