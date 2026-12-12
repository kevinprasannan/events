"""Markets, currencies and the resale chain."""
import json, urllib.request, urllib.error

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

sky, desert, liberty, getaways, buyer, coastal = (login("skyline@demo.m4t"), login("desert@demo.m4t"), login("liberty@demo.m4t"),
                                                 login("getaways@demo.m4t"), login("buyer@demo.m4t"), login("coastal@demo.m4t"))

_, mk = call("GET", "/markets")
check("3 markets", sorted(m["code"] for m in mk) == ["AE", "IN", "US"], mk)

# --- market visibility ---
_, us = call("GET", "/marketplace?pageSize=200", getaways)
titles = [i["title"] for i in us["items"]]
check("US buyer sees US-targeted resale + all-markets Goa package, not India-only stock",
      "Delhi to Dubai on Emirates" in titles and any("Goa Beach" in t for t in titles) and not any("Taj" in t for t in titles), titles)
_, inb = call("GET", "/marketplace?pageSize=200", buyer)  # all demo listings on one page
it = [i["title"] for i in inb["items"]]
check("India buyer sees UAE safari (targets AE+IN) but not UAE/US resale listings",
      any("Desert Safari" in t for t in it) and "Delhi to Dubai on Emirates" not in it and not any("from India" in t for t in it), it)
_, ae = call("GET", "/marketplace?sellerMarket=AE", buyer)
check("filter by seller market", all(i["sellerMarket"] == "AE" for i in ae["items"]) and ae["total"] >= 1, [(i["title"], i["sellerMarket"]) for i in ae["items"]])

# --- seeded chain booking: Getaways -> Liberty -> Desert Rose -> Skyline ---
_, trips = call("GET", "/bookings?scope=trips", getaways)
leaf = trips[0]
check("leaf booking confirmed in USD, seller is Liberty (no Skyline visible)",
      leaf["status"] == "Confirmed" and leaf["currency"] == "USD" and leaf["seller"]["agencyName"] == "Liberty Travel Desk" and leaf["upstreamReference"] is None, leaf)
expected = round(round(round(round(18900 * 1.04, 2) * 0.044, 2) + 25, 2) * 0.2723, 2)
check("price flows through chain with FX and markups", abs(leaf["unitPrice"] - round(expected * 1.08, 2)) < 0.02, (leaf["unitPrice"], expected * 1.08))
_, lsales = call("GET", "/bookings?scope=sales", liberty)
ls = next(s for s in lsales if s["reference"] == leaf["reference"])
check("Liberty sees its own purchase behind the sale", ls["upstreamReference"] and ls["upstreamStatus"] == "Confirmed", ls)
_, dsales = call("GET", "/bookings?scope=sales", desert)
check("Desert Rose has a sale to Liberty in AED", any(s["buyer"]["agencyName"] == "Liberty Travel Desk" and s["currency"] == "AED" for s in dsales), dsales)
_, ssales = call("GET", "/bookings?scope=sales", sky)
root_sale = next(s for s in ssales if s["buyer"]["agencyName"] == "Desert Rose Tourism")
check("Skyline sees Desert Rose as buyer (not Getaways), INR, end traveller name passed", root_sale["currency"] == "INR" and root_sale["travellers"][0]["name"] == "Michael Lee" and root_sale["customerPhone"] is None, root_sale)

# stock held once at root
_, root_item = call("GET", f"/marketplace/{root_sale['inventoryId']}", buyer)
check("root stock reduced once (30 - 25 seeded seats = 5)", root_item["availableQuantity"] == 5, root_item["availableQuantity"])

# --- ticket propagates down the chain ---
call("PUT", f"/bookings/{root_sale['id']}/fulfilment", sky, {"supplierReference": "EK-PNR-77", "ticketDetails": "E-ticket 176-123"})
_, leaf2 = call("GET", f"/bookings/{leaf['id']}", getaways)
check("PNR reaches end buyer", leaf2["supplierReference"] == "EK-PNR-77", leaf2["supplierReference"])

# --- new chain booking, then supplier (root) cancels -> all downstream cancelled ---
lib_item = next(i for i in us["items"] if i["title"] == "Delhi to Dubai on Emirates")
_, b2 = call("POST", "/bookings", getaways, {"inventoryId": lib_item["id"], "quantity": 2})
check("second chain booking confirmed", b2["status"] == "Confirmed", b2)
_, ssales = call("GET", "/bookings?scope=sales", sky)
r2 = [s for s in ssales if s["buyer"]["agencyName"] == "Desert Rose Tourism" and s["quantity"] == 2][0]
call("POST", f"/bookings/{r2['id']}/cancel", sky, {"note": "Flight cancelled by airline"})
_, b2b = call("GET", f"/bookings/{b2['id']}", getaways)
check("root cancel cascades to end buyer", b2b["status"] == "Cancelled" and "airline" in (b2b["cancelReason"] or ""), b2b["status"])
_, root_item2 = call("GET", f"/marketplace/{root_sale['inventoryId']}", buyer)
check("stock released at root", root_item2["availableQuantity"] == 5, root_item2["availableQuantity"])
_, gconns = call("GET", "/connections?role=suppliers", getaways)
check("end buyer credit restored", abs(gconns[0]["creditUsed"] - leaf["totalAmount"]) < 0.01, (gconns[0]["creditUsed"], leaf["totalAmount"]))

# --- end buyer cancels a pending request -> chain withdrawn ---
# make liberty listing offline so the leaf is pending (credit + offline)
# (instead: getaways pays direct -> leaf pending, upstream confirmed)
_, b3 = call("POST", "/bookings", getaways, {"inventoryId": lib_item["id"], "quantity": 1, "payDirect": True})
check("pay-direct leaf pending while upstream confirmed", b3["status"] == "Pending", b3["status"])
call("POST", f"/bookings/{b3['id']}/cancel", getaways, {"note": "Client changed plan"})
_, dsales2 = call("GET", "/bookings?scope=sales", desert)
newest = max(dsales2, key=lambda s: s["id"])
check("buyer cancel asks upstream (confirmed) for cancellation", newest["cancellationRequested"] or newest["status"] == "Cancelled", (newest["status"], newest["cancellationRequested"]))

# --- resell via API: Liberty resells Desert Rose's safari? (not allowed: Liberty not connected... it is MyAgent of desert) ---
_, safari = call("GET", "/marketplace?category=Activity", desert)  # desert's own -> not listed
st, r = call("POST", "/inventory/999999/resell", liberty, {"currency": "USD", "fxRate": 0.27, "visibility": "Marketplace", "allMarkets": False, "markets": ["US"],
    "bookingMode": "Online", "allowResale": False, "agentMarkupType": "Fixed", "agentMarkup": 0, "handshakeMarkupType": "Fixed", "handshakeMarkup": 0, "openMarkupType": "Fixed", "openMarkup": 0})
check("resell unknown listing -> 404", st == 404, (st, r))

# Coastal (IN, Premium Plus) can't resell Skyline fare without handshake... coastal IS connected to skyline in seed
dxb = next(i for i in inb["items"] if "DEL → DXB Series" in i["title"])
_, det = call("GET", f"/marketplace/{dxb['id']}", coastal)
check("connected Premium Plus agent can resell", det["canResell"] is True, det.get("canResell"))
st, rs = call("POST", f"/inventory/{dxb['id']}/resell", coastal, {"title": "Delhi-Dubai special", "currency": "INR", "fxRate": 1, "visibility": "Marketplace", "allMarkets": False, "markets": ["IN"],
    "bookingMode": "Online", "allowResale": False, "agentMarkupType": "Fixed", "agentMarkup": 200, "handshakeMarkupType": "Fixed", "handshakeMarkup": 400, "openMarkupType": "Fixed", "openMarkup": 700})
check("resale created with chain cost", st == 200 and rs["resale"]["chainOk"] and rs["resale"]["costPrice"] == round(18900 * 1.04, 2), (st, rs.get("resale") if isinstance(rs, dict) else rs))
st, err = call("POST", f"/inventory/{dxb['id']}/resell", coastal, {"currency": "AED", "fxRate": 0.044, "visibility": "Marketplace", "allMarkets": False, "markets": ["IN"],
    "bookingMode": "Online", "allowResale": False, "agentMarkupType": "Fixed", "agentMarkup": 0, "handshakeMarkupType": "Fixed", "handshakeMarkup": 0, "openMarkupType": "Fixed", "openMarkup": 0})
check("cannot resell twice", st == 400, err)
_, det2 = call("GET", f"/marketplace/{dxb['id']}", buyer)
check("Basic plan cannot resell", det2["canResell"] is False)

# resale listing of coastal visible to India buyer at Open price, globe (no handshake with coastal)
globe = login("globe@demo.m4t")
_, gl = call("GET", f"/marketplace/{rs['id']}", globe)
check("India stranger sees coastal resale at Open price", gl["price"] == round(18900 * 1.04 + 700, 2), gl["price"])

# trade currency guard
st, err = call("POST", "/inventory", liberty, {"category": "Visa", "title": "x", "origin": "US", "totalQuantity": 1, "netPrice": 10, "currency": "INR",
    "visibility": "Private", "bookingMode": "Offline", "apiDistribution": False, "attributes": {"country": "x"}})
check("listing currency must be a trade currency", st == 400 and "USD" in err["message"], err)

# currency settings
_, cs = call("PUT", "/account/currency", buyer, {"tradeCurrencies": ["INR"], "displayCurrency": "INR", "rates": [{"currency": "AED", "rate": 22.9}, {"currency": "USD", "rate": 84}]})
check("ROE saved", {r["currency"]: r["rate"] for r in cs["rates"]} == {"AED": 22.9, "USD": 84}, cs)

# turning off resale at root hides the whole chain
root_id = root_sale["inventoryId"]
_, rootinv = call("GET", f"/inventory/{root_id}", sky)
body = {k: rootinv[k] for k in ["category","title","description","origin","destination","startDate","endDate","totalQuantity","unit","currency","netPrice","visibility","bookingMode","apiDistribution","status","attributes","images","inclusions","exclusions","cancellationPolicy","terms","gstPercent","useRateCalendar","agentMarkupType","agentMarkup","handshakeMarkupType","handshakeMarkup","openMarkupType","openMarkup","allMarkets","markets"]}
body["selectedAgentIds"] = []; body["allowResale"] = False
st, upd = call("PUT", f"/inventory/{root_id}", sky, body)
_, us2 = call("GET", "/marketplace", getaways)
check("root resale off hides chain listings", st == 200 and "Delhi to Dubai on Emirates" not in [i["title"] for i in us2["items"]], (st, [i["title"] for i in us2["items"]]))

print("\nALL PASSED" if not fails else "\nFAILURES: " + ", ".join(fails))
