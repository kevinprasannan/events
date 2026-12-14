"""Markets, currencies and the resale chain, on event listings (EventGaruda is events only).
The chain Skyline -> Desert Rose -> Liberty -> Global Ticket Hub is built here on a fresh event (the demo handshakes are seeded).
"""
import json, urllib.request, urllib.error
import evkit as ev

B = "http://localhost:5082/api"
fails = []

def call(method, path, token=None, body=None):
    h = {"Content-Type": "application/json"}
    if token: h["Authorization"] = "Bearer " + token
    req = urllib.request.Request(B + path, data=json.dumps(body).encode() if body is not None else None, method=method, headers=h)
    try:
        with urllib.request.urlopen(req) as r: s, t = r.status, r.read()
    except urllib.error.HTTPError as e: s, t = e.code, e.read()
    try: return s, (json.loads(t) if t else None)
    except Exception: return s, t

def check(name, cond, info=""):
    print(("OK  " if cond else "FAIL"), name, "" if cond else info)
    if not cond: fails.append(name)

def login(e, p="Demo@1234"):
    s, r = call("POST", "/auth/login", body={"identifier": e, "password": p})
    if s != 200: raise SystemExit(f"login failed {e}: {r}")
    return r["token"]

sky, desert, liberty, getaways, buyer, coastal = (login("skyline@eventgaruda.com"), login("desert@eventgaruda.com"), login("liberty@eventgaruda.com"),
                                                 login("tickethub@eventgaruda.com"), login("buyer@eventgaruda.com"), login("coastal@eventgaruda.com"))

_, mk = call("GET", "/markets")
check("3 markets", sorted(m["code"] for m in mk) == ["AE", "IN", "US"], mk)

# --- market visibility ---
ev.create(sky, "MKT - Chennai India-only night", event=ev.event_info(city="Chennai"), allMarkets=False, markets=["IN"])
ev.create(desert, "MKT - Dubai desert gala", currency="AED", event=ev.event_info(city="Dubai"), allMarkets=False, markets=["AE", "IN"])
_, us = call("GET", "/marketplace?pageSize=200", getaways)
titles = [i["title"] for i in us["items"]]
check("US buyer sees neither India-only nor AE+IN events", "MKT - Chennai India-only night" not in titles and "MKT - Dubai desert gala" not in titles, titles)
_, inb = call("GET", "/marketplace?pageSize=200", buyer)
it = [i["title"] for i in inb["items"]]
check("India buyer sees the India-only and the AE+IN events", "MKT - Chennai India-only night" in it and "MKT - Dubai desert gala" in it, it)
_, ae = call("GET", "/marketplace?sellerMarket=AE", buyer)
check("filter by seller market", all(i["sellerMarket"] == "AE" for i in ae["items"]) and ae["total"] >= 1, [(i["title"], i["sellerMarket"]) for i in ae["items"]])

# --- the chain: Skyline (INR) -> Desert Rose (AED) -> Liberty (USD) -> Getaways ---
P = 5000
root = ev.create(sky, "MKT - Chain concert Mumbai", event=ev.event_info(price=P, standing=30, city="Mumbai"), allMarkets=True,
                 allowResale=True, handshakeMarkupType="Percent", handshakeMarkup=4)
RES = lambda **k: {"visibility": "Marketplace", "allMarkets": False, "bookingMode": "Online", "allowResale": False,
                   "agentMarkupType": "Fixed", "agentMarkup": 0, "handshakeMarkupType": "Fixed", "handshakeMarkup": 0,
                   "openMarkupType": "Fixed", "openMarkup": 0, **k}
st, dres = call("POST", f"/inventory/{root['id']}/resell", desert, RES(currency="AED", fxRate=0.044, markets=["AE", "US"], allowResale=True, agentMarkup=25))
check("Desert Rose resells the event in AED", st == 200, (st, dres))
st, lres = call("POST", f"/inventory/{dres['id']}/resell", liberty, RES(currency="USD", fxRate=0.2723, markets=["US"], handshakeMarkupType="Percent", handshakeMarkup=8))
check("Liberty resells it in USD", st == 200, (st, lres))
_, us = call("GET", "/marketplace?pageSize=200", getaways)
lib_item = next((i for i in us["items"] if i["id"] == lres["id"]), None)
check("US buyer sees Liberty's resale", lib_item is not None, [i["title"] for i in us["items"]])

_, leaf = call("POST", "/bookings", getaways, ev.booking(getaways, lres["id"], 2, names=["Michael Lee", "Sara Lee"]))
check("leaf booking confirmed in USD, seller is Liberty (no Skyline visible)",
      leaf["status"] == "Confirmed" and leaf["currency"] == "USD" and leaf["seller"]["agencyName"] == "Liberty Ticket Desk" and leaf["upstreamReference"] is None, leaf)
expected = round(round(round(round(P * 1.04, 2) * 0.044, 2) + 25, 2) * 0.2723, 2)
check("price flows through chain with FX and markups", abs(leaf["unitPrice"] - round(expected * 1.08, 2)) < 0.02, (leaf["unitPrice"], expected * 1.08))
_, lsales = call("GET", "/bookings?scope=sales", liberty)
ls = next(s for s in lsales if s["reference"] == leaf["reference"])
check("Liberty sees its own purchase behind the sale", ls["upstreamReference"] and ls["upstreamStatus"] == "Confirmed", ls)
_, dsales = call("GET", "/bookings?scope=sales", desert)
check("Desert Rose has a sale to Liberty in AED", any(s["buyer"]["agencyName"] == "Liberty Ticket Desk" and s["currency"] == "AED" for s in dsales), dsales)
_, ssales = call("GET", "/bookings?scope=sales", sky)
root_sale = next(s for s in ssales if s["buyer"]["agencyName"] == "Desert Rose Events" and s["inventoryId"] == root["id"])
check("Skyline sees Desert Rose as buyer (not Getaways), INR, end guest name passed", root_sale["currency"] == "INR" and root_sale["travellers"][0]["name"] == "Michael Lee" and root_sale["customerPhone"] is None, root_sale)

# tickets held once, at the root event
def floor_left():
    show = ev.event_of(sky, root["id"])["shows"][0]["id"]
    _, t = call("GET", f"/marketplace/{root['id']}/event-seats?show={show}", sky)
    return (t.get("standingLeft") or {}).get("F")
check("root standing tickets reduced once (30 - 2 = 28)", floor_left() == 28, floor_left())

# --- ticket propagates down the chain ---
call("PUT", f"/bookings/{root_sale['id']}/fulfilment", sky, {"supplierReference": "MKT-TKT-77", "ticketDetails": "E-tickets 1-2"})
_, leaf2 = call("GET", f"/bookings/{leaf['id']}", getaways)
check("ticket reference reaches end buyer", leaf2["supplierReference"] == "MKT-TKT-77", leaf2["supplierReference"])

# --- new chain booking, then the organiser (root) cancels -> all downstream cancelled ---
_, b2 = call("POST", "/bookings", getaways, ev.booking(getaways, lres["id"], 1))
check("second chain booking confirmed", b2["status"] == "Confirmed", b2)
_, ssales = call("GET", "/bookings?scope=sales", sky)
r2 = max((s for s in ssales if s["inventoryId"] == root["id"]), key=lambda s: s["id"])
call("POST", f"/bookings/{r2['id']}/cancel", sky, {"note": "Show cancelled by the artist"})
_, b2b = call("GET", f"/bookings/{b2['id']}", getaways)
check("root cancel cascades to end buyer", b2b["status"] == "Cancelled" and "artist" in (b2b["cancelReason"] or ""), b2b["status"])
check("tickets released at root", floor_left() == 28, floor_left())
_, gconns = call("GET", "/connections?role=suppliers", getaways)
gl_conn = next(c for c in gconns if c["seller"]["agencyName"] == "Liberty Ticket Desk")
check("end buyer credit restored", abs(gl_conn["creditUsed"] - leaf["totalAmount"]) < 0.01, (gl_conn["creditUsed"], leaf["totalAmount"]))

# --- end buyer pays direct (leaf pending while upstream confirmed), then cancels -> asks upstream ---
_, b3 = call("POST", "/bookings", getaways, ev.booking(getaways, lres["id"], 1, payDirect=True))
check("pay-direct leaf pending while upstream confirmed", b3["status"] == "Pending", b3["status"])
call("POST", f"/bookings/{b3['id']}/cancel", getaways, {"note": "Client changed plan"})
_, dsales2 = call("GET", "/bookings?scope=sales", desert)
newest = max(dsales2, key=lambda s: s["id"])
check("buyer cancel asks upstream (confirmed) for cancellation", newest["cancellationRequested"] or newest["status"] == "Cancelled", (newest["status"], newest["cancellationRequested"]))

st, r = call("POST", "/inventory/999999/resell", liberty, RES(currency="USD", fxRate=0.27, markets=["US"]))
check("resell unknown listing -> 404", st == 404, (st, r))

# Coastal (IN, Premium Plus) has a handshake with Skyline
_, det = call("GET", f"/marketplace/{root['id']}", coastal)
check("connected Premium Plus agent can resell", det["canResell"] is True, det.get("canResell"))
st, rs = call("POST", f"/inventory/{root['id']}/resell", coastal, RES(title="Mumbai chain concert special", currency="INR", fxRate=1, markets=["IN"],
              agentMarkup=200, handshakeMarkup=400, openMarkup=700))
check("resale created with chain cost", st == 200 and rs["resale"]["chainOk"] and rs["resale"]["costPrice"] == round(P * 1.04, 2), (st, rs.get("resale") if isinstance(rs, dict) else rs))
st, err = call("POST", f"/inventory/{root['id']}/resell", coastal, RES(currency="AED", fxRate=0.044, markets=["IN"]))
check("cannot resell twice", st == 400, err)
_, det2 = call("GET", f"/marketplace/{root['id']}", buyer)
check("Basic plan cannot resell", det2["canResell"] is False)

globe = login("globe@eventgaruda.com")
_, gl = call("GET", f"/marketplace/{rs['id']}", globe)
check("India stranger sees coastal resale at Open price", gl["price"] == round(P * 1.04 + 700, 2), gl["price"])

# trade currency guard
st, err = call("POST", "/inventory", liberty, ev.listing_body("x", currency="INR", visibility="Private"))
check("listing currency must be a trade currency", st == 400 and "USD" in err["message"], err)

# currency settings
_, cs = call("PUT", "/account/currency", buyer, {"tradeCurrencies": ["INR"], "displayCurrency": "INR", "rates": [{"currency": "AED", "rate": 22.9}, {"currency": "USD", "rate": 84}]})
check("ROE saved", {r["currency"]: r["rate"] for r in cs["rates"]} == {"AED": 22.9, "USD": 84}, cs)

# turning off resale at the root hides the whole chain
_, rootinv = call("GET", f"/inventory/{root['id']}", sky)
upd_body = ev.listing_body(rootinv["title"], event=rootinv["event"], allMarkets=True, allowResale=False, handshakeMarkupType="Percent", handshakeMarkup=4)
st, upd = call("PUT", f"/inventory/{root['id']}", sky, upd_body)
_, us2 = call("GET", "/marketplace?pageSize=200", getaways)
check("root resale off hides chain listings", st == 200 and lres["id"] not in [i["id"] for i in us2["items"]], (st, upd if st != 200 else [i["title"] for i in us2["items"]]))

print("\nALL PASSED" if not fails else "\nFAILURES: " + ", ".join(fails))
