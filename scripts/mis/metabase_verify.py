import json, os, urllib.request
MB = os.environ["MB_URL"]
def call(m, p, b=None, s=None):
    r = urllib.request.Request(MB + p, data=json.dumps(b).encode() if b is not None else None, method=m, headers={"Content-Type": "application/json"})
    if s: r.add_header("X-Metabase-Session", s)
    with urllib.request.urlopen(r, timeout=120) as x: return json.loads(x.read() or "null")
s = call("POST", "/api/session", {"username": "mis.admin@example.com", "password": os.environ["MB_ADMIN_PASSWORD"]})["id"]
for d in [x["id"] for x in call("GET", "/api/dashboard", s=s) if not x.get("archived") and x["name"].startswith("Meptor")]:
    dash = call("GET", f"/api/dashboard/{d}", s=s)
    bad = 0
    for dc in dash["dashcards"]:
        if not dc.get("card_id"):
            continue  # text / heading cards have no query
        params = [{"id": m["parameter_id"], "type": "date/all-options" if m["parameter_id"] == "p_period" else "string/=",
                   "target": m["target"], "value": ("past3months" if m["parameter_id"] == "p_period" else ["DEMO"])}
                  for m in dc["parameter_mappings"]]
        try:
            r = call("POST", f"/api/dashboard/{d}/dashcard/{dc['id']}/card/{dc['card_id']}/query", {"parameters": params}, s)
            err = r.get("error")
            rows = r["data"]["rows"] if not err else None
            if err: bad += 1
            print(f"  [{d}] {dc['card']['name'][:55]:55} rows={len(rows) if rows is not None else 'ERR'} {('first=' + str(rows[0])[:60]) if rows else ''} {err[:150] if err else ''}")
        except Exception as e:
            bad += 1; print("  EXC", dc["card"]["name"], e, getattr(e, "read", lambda: b"")()[:300])
    print(f"dashboard {dash['name']}: {len(dash['dashcards'])} cards, {bad} errors")
