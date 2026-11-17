#!/usr/bin/env python3
"""Provision Metabase OSS for the Meptor MIS through its REST API (idempotent: re-running rebuilds the
"Meptor MIS" collection's questions and dashboards).

Env: MB_URL, MB_ADMIN_EMAIL, MB_ADMIN_PASSWORD, MIS_DB_NAME, MB_RO_PASSWORD, [MB_DB_HOST=db], [MB_DEFAULT_DATA_SET=DEMO]
Run by 03-metabase.sh. Standard library only.
"""

import json
import os
import sys
import time
import urllib.error
import urllib.request
import uuid

MB = os.environ.get("MB_URL", "http://localhost:3000").rstrip("/")
EMAIL = os.environ.get("MB_ADMIN_EMAIL", "mis.admin@example.com")
PASSWORD = os.environ["MB_ADMIN_PASSWORD"]
DB_NAME = os.environ["MIS_DB_NAME"]
RO_PASSWORD = os.environ["MB_RO_PASSWORD"]
DB_HOST = os.environ.get("MB_DB_HOST", "db")
DEFAULT_DS = os.environ.get("MB_DEFAULT_DATA_SET", "DEMO")
DB_LABEL = "Meptor MIS (MariaDB, read-only)"
COLLECTION = "Meptor MIS"
SESSION = None


def call(method, path, body=None, ok=(200, 202, 204)):
	data = json.dumps(body).encode() if body is not None else None
	req = urllib.request.Request(MB + path, data=data, method=method, headers={"Content-Type": "application/json"})
	if SESSION:
		req.add_header("X-Metabase-Session", SESSION)
	try:
		with urllib.request.urlopen(req, timeout=120) as r:
			raw = r.read()
			return json.loads(raw) if raw else None
	except urllib.error.HTTPError as e:
		msg = e.read().decode(errors="replace")[:800]
		raise SystemExit(f"{method} {path} -> {e.code}: {msg}")


def wait_healthy():
	for _ in range(120):
		try:
			with urllib.request.urlopen(MB + "/api/health", timeout=5) as r:
				if json.loads(r.read()).get("status") == "ok":
					return
		except Exception:
			pass
		time.sleep(5)
	raise SystemExit("Metabase did not become healthy")


def login():
	global SESSION
	props = call("GET", "/api/session/properties")
	token = props.get("setup-token") if not props.get("has-user-setup") else None
	if token:
		res = call("POST", "/api/setup", {
			"token": token,
			"user": {"first_name": "MIS", "last_name": "Admin", "email": EMAIL, "password": PASSWORD, "site_name": "Meptor MIS"},
			"prefs": {"site_name": "Meptor MIS", "site_locale": "en", "allow_tracking": False},
		})
		SESSION = res["id"]
		print("Metabase admin user created:", EMAIL)
	else:
		SESSION = call("POST", "/api/session", {"username": EMAIL, "password": PASSWORD})["id"]
	for key, val in (("start-of-week", "monday"), ("report-timezone", "Asia/Kolkata"), ("anon-tracking-enabled", False),
	                 ("enable-embedding", False), ("humanization-strategy", "simple")):
		try:
			call("PUT", f"/api/setting/{key}", {"value": val})
		except SystemExit as e:
			print("setting", key, "skipped:", e)


def database():
	dbs = call("GET", "/api/database")
	dbs = dbs.get("data", dbs) if isinstance(dbs, dict) else dbs
	details = {"host": DB_HOST, "port": 3306, "dbname": DB_NAME, "user": "metabase_ro", "password": RO_PASSWORD,
	           "ssl": False, "tunnel-enabled": False, "additional-options": "allowPublicKeyRetrieval=true&sessionVariables=collation_connection=utf8mb4_unicode_ci"}
	for d in dbs:
		if d.get("is_sample"):
			call("DELETE", f"/api/database/{d['id']}")  # remove Metabase's demo "Sample Database"
			print("Removed Metabase Sample Database")
	for d in dbs:
		if d["name"] == DB_LABEL:
			call("PUT", f"/api/database/{d['id']}", {"details": details, "engine": "mysql", "name": DB_LABEL})
			db_id = d["id"]
			break
	else:
		db_id = call("POST", "/api/database", {"engine": "mysql", "name": DB_LABEL, "details": details,
		                                       "is_full_sync": True, "auto_run_queries": True})["id"]
		print("Database connection created:", db_id)
	call("POST", f"/api/database/{db_id}/sync_schema")
	for _ in range(60):
		meta = call("GET", f"/api/database/{db_id}/metadata?include_hidden=true")
		tables = {t["name"]: {f["name"]: f["id"] for f in t["fields"]} for t in meta["tables"]}
		if all(v in tables and tables[v] for v in ("mis_v_leads", "mis_v_milestones", "mis_v_payments", "mis_v_stage_history", "mis_v_income")):
			return db_id, tables
		time.sleep(5)
	raise SystemExit(f"Views not visible to Metabase. Seen: {sorted(tables)}")


def collection():
	for c in call("GET", "/api/collection"):
		if c.get("name") == COLLECTION and not c.get("archived") and c.get("id") != "root":
			cid = c["id"]
			items = call("GET", f"/api/collection/{cid}/items")
			for it in items.get("data", []):
				if it["model"] in ("card", "dataset", "metric"):
					call("PUT", f"/api/card/{it['id']}", {"archived": True})
				elif it["model"] == "dashboard":
					call("PUT", f"/api/dashboard/{it['id']}", {"archived": True})
			return cid
	return call("POST", "/api/collection", {"name": COLLECTION, "color": "#26565D",
	                                         "description": "Meptor Weekly & Monthly MIS (source: Frappe CRM + meptor_mis)"})["id"]


# ----------------------------------------------------------------------------- questions
def tag_period(fid):
	return {"id": str(uuid.uuid4()), "name": "period", "display-name": "Period", "type": "dimension",
	        "dimension": ["field", fid, None], "widget-type": "date/all-options"}


def tag_ds(fid):
	return {"id": str(uuid.uuid4()), "name": "ds", "display-name": "Data set", "type": "dimension",
	        "dimension": ["field", fid, None], "widget-type": "string/="}


LOST = "'Rejected','Not Interested','Lost','Not Converted'"
WON = "(lead_category='Candidate' AND milestone='Joined') OR (lead_category='Employer' AND milestone='Joining Confirmed') OR (lead_category='HR Service' AND milestone='Converted')"


def questions(T):
	"""(key, name, display, sql, period_table or None, ds_table, viz)"""
	q = []

	def add(key, name, display, sql, period, ds, viz=None, period_field=None, desc=None):
		q.append(dict(key=key, name=name, display=display, sql=sql, period=period, period_field=period_field, ds=ds, viz=viz or {},
		              desc=desc))

	add("enq_total", "All enquiries", "scalar", "SELECT COUNT(*) AS enquiries FROM mis_v_leads WHERE {{period}} AND {{ds}}", "mis_v_leads", "mis_v_leads", period_field="enquiry_date")
	add("enq_google", "Google Ads enquiries", "scalar", "SELECT COUNT(*) AS enquiries FROM mis_v_leads WHERE platform='Google Ads' AND {{period}} AND {{ds}}", "mis_v_leads", "mis_v_leads", period_field="enquiry_date")
	add("enq_meta", "Meta Ads enquiries", "scalar", "SELECT COUNT(*) AS enquiries FROM mis_v_leads WHERE platform='Meta Ads' AND {{period}} AND {{ds}}", "mis_v_leads", "mis_v_leads", period_field="enquiry_date")
	add("overdue", "Overdue follow-ups (today)", "scalar", "SELECT COUNT(*) AS overdue FROM mis_v_leads WHERE follow_up_status='Overdue' AND {{ds}}", None, "mis_v_leads")
	add("enq_cat_platform", "Enquiries by type and ad platform", "bar",
	    "SELECT lead_category AS category, platform, COUNT(*) AS enquiries FROM mis_v_leads WHERE {{period}} AND {{ds}} GROUP BY 1, 2 ORDER BY 1, 2",
	    "mis_v_leads", "mis_v_leads", {"graph.dimensions": ["category", "platform"], "graph.metrics": ["enquiries"], "stackable.stack_type": "stacked"}, "enquiry_date")
	for cat, title in (("Candidate", "Candidate progress – stage reached in period"), ("Employer", "Employer progress – stage reached in period"),
	                   ("HR Service", "HR services progress – stage reached in period")):
		add(f"funnel_{cat}", title, "bar",
		    f"SELECT CONCAT(LPAD(milestone_rank, 2, '0'), ' ', milestone) AS stage, platform, COUNT(*) AS leads FROM mis_v_milestones "
		    f"WHERE lead_category='{cat}' AND milestone_rank > 1 AND {{{{period}}}} AND {{{{ds}}}} GROUP BY 1, 2 ORDER BY 1",
		    "mis_v_milestones", "mis_v_milestones", {"graph.dimensions": ["stage", "platform"], "graph.metrics": ["leads"], "stackable.stack_type": "stacked"}, "reached_date")
	add("source_conv", "Successful results by ad platform (joined / converted)", "bar",
	    f"SELECT platform, lead_category AS category, COUNT(*) AS conversions FROM mis_v_milestones WHERE ({WON}) AND {{{{period}}}} AND {{{{ds}}}} GROUP BY 1, 2",
	    "mis_v_milestones", "mis_v_milestones", {"graph.dimensions": ["platform", "category"], "graph.metrics": ["conversions"], "stackable.stack_type": "stacked"}, "reached_date")
	add("owner_perf", "Results by recruiter / consultant", "table",
	    "SELECT owner_name AS person, lead_category AS category, SUM(milestone_rank = 1) AS new_leads, SUM(milestone_rank = 2) AS contacted, "
	    f"SUM({WON}) AS conversions FROM mis_v_milestones WHERE {{{{period}}}} AND {{{{ds}}}} GROUP BY 1, 2 ORDER BY 1, 2",
	    "mis_v_milestones", "mis_v_milestones", None, "reached_date")
	add("followups", "Enquiries by follow-up status (today)", "bar",
	    "SELECT follow_up_status, lead_category AS category, COUNT(*) AS leads FROM mis_v_leads WHERE follow_up_status <> 'Closed' AND {{ds}} GROUP BY 1, 2",
	    None, "mis_v_leads", {"graph.dimensions": ["follow_up_status", "category"], "graph.metrics": ["leads"], "stackable.stack_type": "stacked"})
	add("pending_work", "Waiting for action: proposals, agreements, interviews (today)", "table",
	    "SELECT status, lead_category AS category, owner_name AS owner, COUNT(*) AS leads, MIN(DATE(status_changed_on)) AS oldest_since FROM mis_v_leads "
	    "WHERE is_open=1 AND status IN ('Fee Discussion','Payment Model Agreed','Commercial Discussion','Proposal Sent','Interview','Recruitment Active') AND {{ds}} "
	    "GROUP BY 1, 2, 3 ORDER BY 1, 2", None, "mis_v_leads")
	add("income_period", "Income received in period (by currency)", "table",
	    "SELECT income_stream AS stream, currency, SUM(amount) AS collected, COUNT(*) AS payments FROM mis_v_payments WHERE {{period}} AND {{ds}} GROUP BY 1, 2 ORDER BY 2, 1",
	    "mis_v_payments", "mis_v_payments", None, "payment_date")
	add("pending_pay", "Payments still due – unpaid invoices (today)", "table",
	    "SELECT income_stream AS stream, currency, COUNT(*) AS invoices, SUM(outstanding_amount) AS outstanding FROM mis_v_income "
	    "WHERE outstanding_amount > 0 AND cancelled = 0 AND {{ds}} GROUP BY 1, 2 ORDER BY 2, 1", None, "mis_v_income")
	add("target_actual", "Monthly income target vs received (by currency)", "table",
	    "SELECT DATE_FORMAT(mis_v_targets.target_month, '%Y-%m') AS month, mis_v_targets.income_stream AS stream, mis_v_targets.currency, "
	    "SUM(mis_v_targets.target_amount) AS target, "
	    "(SELECT COALESCE(SUM(p.amount), 0) FROM mis_v_payments p WHERE p.payment_month = mis_v_targets.target_month AND p.income_stream = mis_v_targets.income_stream "
	    " AND p.currency = mis_v_targets.currency AND p.data_set = mis_v_targets.data_set) AS collected "
	    "FROM mis_v_targets WHERE mis_v_targets.assigned_to IS NULL AND {{ds}} GROUP BY 1, 2, 3, mis_v_targets.target_month, mis_v_targets.data_set ORDER BY 1 DESC, 2",
	    None, "mis_v_targets")
	add("enq_trend", "Enquiries per month – Google vs Meta vs other", "line",
	    "SELECT STR_TO_DATE(enquiry_month, '%Y-%m-%d') AS month, platform, COUNT(*) AS enquiries FROM mis_v_leads WHERE {{ds}} GROUP BY 1, 2 ORDER BY 1",
	    None, "mis_v_leads", {"graph.dimensions": ["month", "platform"], "graph.metrics": ["enquiries"]})
	add("conv_trend", "Successful results per month by type", "bar",
	    f"SELECT STR_TO_DATE(reached_month, '%Y-%m-%d') AS month, lead_category AS category, COUNT(*) AS conversions FROM mis_v_milestones WHERE ({WON}) AND {{{{ds}}}} GROUP BY 1, 2 ORDER BY 1",
	    None, "mis_v_milestones", {"graph.dimensions": ["month", "category"], "graph.metrics": ["conversions"], "stackable.stack_type": "stacked"})
	add("lost_reasons", "Why enquiries did not convert (period)", "row",
	    f"SELECT COALESCE(l.lost_reason, '(no reason)') AS reason, COUNT(DISTINCT mis_v_stage_history.lead) AS leads FROM mis_v_stage_history "
	    f"JOIN mis_v_leads l ON l.lead = mis_v_stage_history.lead WHERE mis_v_stage_history.to_status IN ({LOST}) AND {{{{period}}}} AND {{{{ds}}}} GROUP BY 1 ORDER BY 2 DESC",
	    "mis_v_stage_history", "mis_v_stage_history", {"graph.dimensions": ["reason"], "graph.metrics": ["leads"]}, "changed_date")
	add("campaigns", "Campaign results in period", "table",
	    f"SELECT COALESCE(mis_v_milestones.campaign, '(none)') AS campaign, mis_v_milestones.platform, SUM(mis_v_milestones.milestone_rank = 1) AS enquiries, "
	    f"SUM(mis_v_milestones.milestone_rank = 2) AS contacted, SUM({WON.replace('lead_category', 'mis_v_milestones.lead_category').replace('milestone=', 'mis_v_milestones.milestone=')}) AS conversions "
	    f"FROM mis_v_milestones WHERE {{{{period}}}} AND {{{{ds}}}} GROUP BY 1, 2 ORDER BY 3 DESC",
	    "mis_v_milestones", "mis_v_milestones", None, "reached_date")
	add("clients", "Income received by client (period)", "table",
	    "SELECT COALESCE(organization, client_name) AS client, income_stream AS stream, currency, SUM(amount) AS collected FROM mis_v_payments "
	    "WHERE income_stream <> 'Candidate' AND {{period}} AND {{ds}} GROUP BY 1, 2, 3 ORDER BY 4 DESC", "mis_v_payments", "mis_v_payments", None, "payment_date")
	add("hr_services", "HR service enquiries by service (period)", "row",
	    "SELECT COALESCE(hr_service_category, '(not set)') AS service, COUNT(*) AS enquiries, SUM(conversion_status='Converted') AS converted FROM mis_v_leads "
	    "WHERE lead_category='HR Service' AND {{period}} AND {{ds}} GROUP BY 1 ORDER BY 2 DESC", "mis_v_leads", "mis_v_leads",
	    {"graph.dimensions": ["service"], "graph.metrics": ["enquiries", "converted"]}, "enquiry_date")
	money = {"column_settings": {'["name","received"]': {"number_style": "currency", "currency": "INR", "currency_style": "symbol"}}}
	for cat, key, label in (("Candidate", "enq_candidate", "Candidate enquiries"), ("Employer", "enq_employer", "Employer enquiries"),
	                        ("HR Service", "enq_hr", "HR service enquiries")):
		add(key, label, "scalar", f"SELECT COUNT(*) AS enquiries FROM mis_v_leads WHERE lead_category='{cat}' AND {{{{period}}}} AND {{{{ds}}}}",
		    "mis_v_leads", "mis_v_leads", period_field="enquiry_date")
	add("joined", "Candidates joined", "scalar",
	    "SELECT COUNT(*) AS joined FROM mis_v_milestones WHERE lead_category='Candidate' AND milestone='Joined' AND {{period}} AND {{ds}}",
	    "mis_v_milestones", "mis_v_milestones", period_field="reached_date",
	    desc="Candidates who reached the Joined stage during the selected period.")
	add("income_inr", "Income received (INR)", "scalar",
	    "SELECT COALESCE(SUM(amount), 0) AS received FROM mis_v_payments WHERE currency='INR' AND {{period}} AND {{ds}}",
	    "mis_v_payments", "mis_v_payments", money, "payment_date",
	    desc="Payments received in Indian Rupees. Other currencies are listed separately in 'Income received in period'.")
	add("platform_compare", "Google Ads vs Meta Ads – side by side", "table",
	    f"SELECT platform AS 'Ad platform', SUM(milestone_rank = 1) AS 'Enquiries', SUM(milestone_rank = 2) AS 'Contacted', "
	    f"SUM({WON}) AS 'Joined / converted', "
	    f"ROUND(100 * SUM({WON}) / NULLIF(SUM(milestone_rank = 1), 0), 1) AS 'Success rate %' "
	    f"FROM mis_v_milestones WHERE {{{{period}}}} AND {{{{ds}}}} GROUP BY 1 ORDER BY FIELD(platform, 'Google Ads', 'Meta Ads', 'Other')",
	    "mis_v_milestones", "mis_v_milestones", None, "reached_date",
	    desc="Enquiries, contacts and successful results for each ad platform, counted when each stage was first reached.")
	return q


def create_card(db_id, coll, T, qd):
	tags = {}
	if qd["period"]:
		tags["period"] = tag_period(T[qd["period"]][qd["period_field"]])
	tags["ds"] = tag_ds(T[qd["ds"]]["data_set"])
	body = {"name": qd["name"], "collection_id": coll, "display": qd["display"], "visualization_settings": qd["viz"],
	        "dataset_query": {"database": db_id, "type": "native", "native": {"query": qd["sql"], "template-tags": tags}},
	        "description": qd.get("desc") or "Source: Meptor MIS (Frappe CRM). Choose LIVE for real records or DEMO for practice data – they are never mixed."}
	card = call("POST", "/api/card", body)
	return card["id"], tags


KEY_FIGURES = [
	("H:Key figures for the selected period", 24, 1),
	("enq_total", 6, 2), ("enq_candidate", 6, 2), ("enq_employer", 6, 2), ("enq_hr", 6, 2),
	("enq_google", 6, 2), ("enq_meta", 6, 2), ("joined", 6, 2), ("income_inr", 6, 2),
]
# (name, default period, description, layout). "H:" entries are section headings.
DASHBOARDS = [
	("Meptor Weekly MIS", "thisweek",
	 "This week's enquiries, progress, follow-ups and income. Change 'Period' to look at another week. "
	 "'Data' chooses LIVE (real records) or DEMO (practice data).", KEY_FIGURES + [
		("H:Google Ads vs Meta Ads", 24, 1),
		("platform_compare", 12, 5), ("enq_cat_platform", 12, 5),
		("H:Recruitment progress", 24, 1),
		("funnel_Candidate", 24, 7), ("funnel_Employer", 12, 7), ("funnel_HR Service", 12, 7),
		("H:Follow-ups and work waiting for action", 24, 1),
		("overdue", 6, 6), ("followups", 9, 6), ("pending_work", 9, 6),
		("H:Income", 24, 1),
		("income_period", 12, 5), ("pending_pay", 12, 5),
		("H:Team and lost enquiries", 24, 1),
		("owner_perf", 24, 7), ("hr_services", 12, 6), ("lost_reasons", 12, 6),
	]),
	("Meptor Monthly MIS", "thismonth",
	 "Month results with trends, targets and income. Change 'Period' to compare another month, quarter or year. "
	 "'Data' chooses LIVE (real records) or DEMO (practice data).", KEY_FIGURES + [
		("H:Trends", 24, 1),
		("enq_trend", 12, 6), ("conv_trend", 12, 6),
		("H:Income and targets", 24, 1),
		("target_actual", 24, 6), ("income_period", 12, 5), ("pending_pay", 12, 5), ("clients", 24, 6),
		("H:Recruitment progress", 24, 1),
		("funnel_Candidate", 24, 7), ("funnel_Employer", 12, 7), ("funnel_HR Service", 12, 7),
		("H:Marketing and team", 24, 1),
		("platform_compare", 12, 5), ("owner_perf", 12, 5), ("campaigns", 24, 7),
		("H:Lost enquiries and HR services", 24, 1),
		("lost_reasons", 12, 6), ("hr_services", 12, 6),
	]),
	("Meptor Lead Sources & Campaigns", "past3months",
	 "Compare Google Ads and Meta Ads: how many enquiries each brings and how many turn into results. "
	 "'Data' chooses LIVE (real records) or DEMO (practice data).", [
		("H:Google Ads vs Meta Ads", 24, 1),
		("enq_total", 8, 2), ("enq_google", 8, 2), ("enq_meta", 8, 2),
		("platform_compare", 24, 5),
		("enq_cat_platform", 12, 7), ("source_conv", 12, 7),
		("H:Campaigns and trend", 24, 1),
		("campaigns", 24, 7), ("enq_trend", 24, 6),
	]),
]


def heading(i, text, row):
	return {"id": i, "card_id": None, "row": row, "col": 0, "size_x": 24, "size_y": 1, "parameter_mappings": [],
	        "visualization_settings": {"virtual_card": {"name": None, "display": "heading", "visualization_settings": {},
	                                                    "dataset_query": {}, "archived": False},
	                                   "text": text, "dashcard.background": False}}


def archive_examples():
	"""Metabase ships an 'Examples' collection built on its (removed) sample database – archive it to avoid clutter."""
	for c in call("GET", "/api/collection"):
		if c.get("name") == "Examples" and not c.get("archived") and c.get("id") != "root":
			call("PUT", f"/api/collection/{c['id']}", {"archived": True})
			print("Archived Metabase 'Examples' collection")


def main():
	wait_healthy()
	login()
	db_id, T = database()
	archive_examples()
	coll = collection()
	cards = {}
	for qd in questions(T):
		cards[qd["key"]] = (*create_card(db_id, coll, T, qd), qd)
	for name, default_period, description, layout in DASHBOARDS:
		params = [
			{"id": "p_period", "name": "Period", "slug": "period", "type": "date/all-options", "sectionId": "date", "default": default_period},
			{"id": "p_ds", "name": "Data (LIVE = real, DEMO = practice)", "slug": "data_set", "type": "string/=", "sectionId": "string",
			 "default": [DEFAULT_DS], "values_query_type": "list", "values_source_type": "static-list",
			 "values_source_config": {"values": ["LIVE", "DEMO"]}, "required": True},
		]
		dash = call("POST", "/api/dashboard", {"name": name, "collection_id": coll, "parameters": params, "description": description})
		dashcards, row, col, i, rowh = [], 0, 0, -1, 0
		for key, w, h in layout:
			if col + w > 24:
				row, col, rowh = row + rowh, 0, 0
			if key.startswith("H:"):
				dashcards.append(heading(i, key[2:], row))
				i -= 1
				row, col, rowh = row + 1, 0, 0
				continue
			card_id, tags, qd = cards[key]
			maps = [{"parameter_id": "p_ds", "card_id": card_id, "target": ["dimension", ["template-tag", "ds"]]}]
			if "period" in tags:
				maps.append({"parameter_id": "p_period", "card_id": card_id, "target": ["dimension", ["template-tag", "period"]]})
			dashcards.append({"id": i, "card_id": card_id, "row": row, "col": col, "size_x": w, "size_y": h, "parameter_mappings": maps,
			                  "visualization_settings": {}})
			rowh = h if col == 0 else max(rowh, h)
			col += w
			i -= 1
		call("PUT", f"/api/dashboard/{dash['id']}", {"dashcards": dashcards, "parameters": params, "width": "full"})
		print(f"Dashboard: {MB}/dashboard/{dash['id']}  ({name})")
	print("Metabase provisioning complete.")


if __name__ == "__main__":
	sys.exit(main())
