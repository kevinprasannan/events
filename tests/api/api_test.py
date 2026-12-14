"""API test for the four new feature areas. Run against a freshly seeded dev DB."""
import json, sys, urllib.request, urllib.error, datetime, io, uuid

B = "http://localhost:5082/api"
fails = []

def call(method, path, token=None, body=None, raw=None, ctype=None, expect=None):
    data = None
    headers = {}
    if token: headers["Authorization"] = "Bearer " + token
    if body is not None:
        data = json.dumps(body).encode(); headers["Content-Type"] = "application/json"
    if raw is not None:
        data = raw; headers["Content-Type"] = ctype
    req = urllib.request.Request(B + path, data=data, method=method, headers=headers)
    try:
        with urllib.request.urlopen(req) as r:
            status, text = r.status, r.read()
    except urllib.error.HTTPError as e:
        status, text = e.code, e.read()
    try: payload = json.loads(text) if text else None
    except Exception: payload = text
    if expect and status != expect:
        fails.append(f"{method} {path} -> {status} {payload}")
    return status, payload

def check(name, cond, info=""):
    print(("OK  " if cond else "FAIL"), name, "" if cond else info)
    if not cond: fails.append(name + " " + str(info))

def login(email, pw="Demo@1234"):
    return call("POST", "/auth/login", body={"identifier": email, "password": pw}, expect=200)[1]["token"]

buyer, coastal, skyline, admin, city = login("buyer@eventgaruda.com"), login("coastal@eventgaruda.com"), login("skyline@eventgaruda.com"), login("admin@eventgaruda.com", "Admin@1234"), login("cityshows@eventgaruda.com")

# ---------- Notifications ----------
_, n = call("GET", "/notifications", skyline, expect=200)
check("seed booking notified Skyline", any(i["type"] == "booking.created" for i in n["items"]), n)
check("unread count", n["unread"] >= 1, n)

# ---------- Rate calendar ----------
_, items = call("GET", "/marketplace?category=Hotel", buyer, expect=200)
cal = next(i for i in items["items"] if i["useRateCalendar"])
check("calendar item visible, price hidden (not connected)", cal["price"] is None and cal["access"] == "pending", cal["access"])
_, rates = call("GET", f"/marketplace/{cal['id']}/rates", buyer, expect=200)
check("rates without price before handshake", len(rates) > 30 and rates[0]["price"] is None, rates[:1])

# Coastal accepts buyer (pending request from seed) with 10% markup
_, inbox = call("GET", "/connections/inbox", coastal, expect=200)
cid = next(c["id"] for c in inbox if c["buyer"]["agencyName"] == "Wanderlust Tickets")
call("POST", f"/connections/{cid}/respond", coastal, {"accept": True, "markupType": "Percent", "markupValue": 10, "creditLimit": 100000}, expect=200)
_, n = call("GET", "/notifications", buyer, expect=200)
check("buyer notified of accept", any(i["type"] == "connection.accepted" for i in n["items"]))

_, rates = call("GET", f"/marketplace/{cal['id']}/rates", buyer, expect=200)
check("rates show marked-up price after handshake", rates[0]["price"] in (8900 * 1.1, 11500 * 1.1), rates[0])

# find next Thursday so stay = Thu (8900) + Fri (11500) = 20400 net, +10% = 22440
today = datetime.date.today()
thu = today + datetime.timedelta(days=((3 - today.weekday()) % 7) or 7)
_, q = call("POST", "/marketplace/quote", buyer, {"inventoryId": cal["id"], "quantity": 2, "travelDate": thu.isoformat(), "nights": 2}, expect=200)
check("quote 2 rooms x 2 nights", abs(q["unitPrice"] - 22440) < 0.01 and abs(q["total"] - 44880) < 0.01 and q["nights"] == 2, q)

_, bk = call("POST", "/bookings", buyer, {"inventoryId": cal["id"], "quantity": 2, "travelDate": thu.isoformat(), "nights": 2, "customerName": "Calendar Test"}, expect=200)
check("calendar booking confirmed (online) with invoice", bk["status"] == "Confirmed" and bk["invoiceNumber"] and bk["nights"] == 2, bk)
_, srates = call("GET", f"/inventory/{cal['id']}/rates?from={thu.isoformat()}&to={(thu + datetime.timedelta(days=2)).isoformat()}", coastal, expect=200)
check("stock held on both nights only", [r["availableQuantity"] for r in srates] == [6, 6, 8], [r["availableQuantity"] for r in srates])

# bulk: close a date, set price on weekdays
call("POST", f"/inventory/{cal['id']}/rates/bulk", coastal, {"from": thu.isoformat(), "to": thu.isoformat(), "closed": True}, expect=200)
st, err = call("POST", "/marketplace/quote", buyer, {"inventoryId": cal["id"], "quantity": 1, "travelDate": thu.isoformat(), "nights": 1})
check("closed date not bookable", st == 400 and "Not available" in err["message"], err)
call("POST", f"/inventory/{cal['id']}/rates/bulk", coastal, {"from": thu.isoformat(), "to": thu.isoformat(), "closed": False}, expect=200)
st, r = call("POST", f"/inventory/{cal['id']}/rates/bulk", coastal, {"from": thu.isoformat(), "to": thu.isoformat(), "quantity": 1})
check("cannot set total below sold (kept at sold)", st == 200)
_, srates = call("GET", f"/inventory/{cal['id']}/rates?from={thu.isoformat()}&to={thu.isoformat()}", coastal, expect=200)
check("total clamped to sold", srates[0]["totalQuantity"] == 2 and srates[0]["availableQuantity"] == 0, srates)

# cancel releases nights
call("POST", f"/bookings/{bk['id']}/cancel", coastal, {"note": "test"}, expect=200)
_, srates = call("GET", f"/inventory/{cal['id']}/rates?from={thu.isoformat()}&to={(thu + datetime.timedelta(days=1)).isoformat()}", coastal, expect=200)
check("cancel releases stock", [r["availableQuantity"] for r in srates] == [2, 8], [r["availableQuantity"] for r in srates])

# ---------- Fulfilment + documents ----------
_, inv5 = call("GET", "/marketplace?category=Holidays", buyer, expect=200)
pkg = inv5["items"][0]
_, b2 = call("POST", "/bookings", buyer, {"inventoryId": pkg["id"], "quantity": 2, "customerName": "Meera"}, expect=200)
check("offline booking pending, no invoice yet", b2["status"] == "Pending" and b2["invoiceNumber"] is None, b2)
_, b2 = call("POST", f"/bookings/{b2['id']}/confirm", coastal, {"note": "Enjoy", "supplierReference": "GOA-HTL-8891", "ticketDetails": "Room 304, 305"}, expect=200)
check("confirm sets reference + invoice", b2["supplierReference"] == "GOA-HTL-8891" and b2["invoiceNumber"].startswith("INV/"), b2)
_, doc = call("GET", f"/bookings/{b2['id']}/document", buyer, expect=200)
check("document has both parties and GST", doc["seller"]["gstNumber"] and doc["buyer"]["gstNumber"] and doc["booking"]["gstPercent"] == 5, doc["booking"]["gstPercent"])
st, _ = call("GET", f"/bookings/{b2['id']}/document", city)
check("other agent cannot read document", st == 404, st)

# ---------- Bulk upload ----------
st, tpl = call("GET", "/inventory/import/template?category=Bus", city)
check("template download", st == 200)
csv = ("Title*,Origin / City*,Destination,Start date,Total quantity*,Net price*,Visibility,Booking mode,Operator*,Bus type\n"
       "Chennai to Bengaluru Sleeper,Chennai,Bengaluru,2026-12-20,30,950,Private,Offline,KPN Travels,AC Sleeper\n"
       "\"Madurai, overnight\",Madurai,Chennai,20/12/2026,20,850,Private,Online,SRS,Volvo Multi-Axle Sleeper\n"
       "Bad row,Chennai,,,abc,,Marketplace,,,\n")
def multipart(fname, content, ctype):
    boundary = uuid.uuid4().hex
    body = (f"--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{fname}\"\r\nContent-Type: {ctype}\r\n\r\n").encode() + content + f"\r\n--{boundary}--\r\n".encode()
    return body, f"multipart/form-data; boundary={boundary}"
body, ct = multipart("buses.csv", csv.encode(), "text/csv")
_, dry = call("POST", "/inventory/import?category=Bus&dryRun=true", city, raw=body, ctype=ct, expect=200)
check("dry run finds 1 bad row of 3", dry["total"] == 3 and dry["errors"] == 1 and dry["imported"] == 0, dry)
print("     row errors:", [r["error"] for r in dry["rows"] if not r["ok"]])
good = "\n".join(csv.splitlines()[:3]) + "\n"
body, ct = multipart("buses.csv", good.encode(), "text/csv")
_, res = call("POST", "/inventory/import?category=Bus&dryRun=false", city, raw=body, ctype=ct, expect=200)
check("import 2 rows", res["imported"] == 2, res)
_, mine = call("GET", "/inventory?category=Bus", city, expect=200)
check("imported listings exist", sum(1 for i in mine if i["title"] in ("Chennai to Bengaluru Sleeper", "Madurai, overnight")) == 2)

# ---------- Payments (simulated) ----------
_, cfg = call("GET", "/payments/config", expect=200)
check("payments enabled (simulated)", cfg["enabled"] and cfg["provider"] == "Simulated", cfg)
_, co = call("POST", "/payments/plan-checkout", buyer, {"plan": "BasicPlus"}, expect=200)
check("plan checkout amount 4999 in paise", co["amountMinor"] == 499900, co)
st, err = call("POST", "/payments/verify", buyer, {"paymentId": co["paymentId"], "orderId": co["orderId"], "gatewayPaymentId": "pay_x", "signature": "forged"})
check("forged signature rejected", st == 400, err)
_, co = call("POST", "/payments/plan-checkout", buyer, {"plan": "BasicPlus"}, expect=200)
_, paid = call("POST", "/payments/verify", buyer, {"paymentId": co["paymentId"], "orderId": co["orderId"], "gatewayPaymentId": "pay_sim_1", "signature": "simulated-success"}, expect=200)
_, me = call("GET", "/auth/me", buyer, expect=200)
check("plan upgraded after payment", paid["status"] == "Paid" and me["plan"] == "BasicPlus", (paid["status"], me["plan"]))

# settlement: buyer owes Skyline from seed booking (38,500)
_, sups = call("GET", "/connections?role=suppliers", buyer, expect=200)
sky = next(c for c in sups if c["seller"]["agencyName"] == "Skyline Live Events")
st, err = call("POST", "/payments/settlement-checkout", buyer, {"connectionId": sky["id"], "amount": sky["creditUsed"] + 1})
check("cannot overpay", st == 400, err)
_, co = call("POST", "/payments/settlement-checkout", buyer, {"connectionId": sky["id"], "amount": 10000}, expect=200)
call("POST", "/payments/verify", buyer, {"paymentId": co["paymentId"], "orderId": co["orderId"], "gatewayPaymentId": "pay_sim_2", "signature": "simulated-success"}, expect=200)
_, sups = call("GET", "/connections?role=suppliers", buyer, expect=200)
sky2 = next(c for c in sups if c["id"] == sky["id"])
check("credit freed by online settlement", abs(sky2["creditUsed"] - (sky["creditUsed"] - 10000)) < 0.01, (sky["creditUsed"], sky2["creditUsed"]))
_, pays = call("GET", "/admin/payments?payout=Pending", admin, expect=200)
check("admin sees pending payout", len(pays) == 1 and pays[0]["payee"]["agencyName"] == "Skyline Live Events", pays)
_, done = call("POST", f"/admin/payments/{pays[0]['id']}/payout", admin, {"reference": "NEFT-123"}, expect=200)
check("payout settled", done["payoutStatus"] == "Settled")
_, prices = call("GET", "/admin/plan-prices", admin, expect=200)
check("admin plan prices", len(prices) == 5)

print("\nFAILURES:" if fails else "\nALL PASSED", *fails, sep="\n")
