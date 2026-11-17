"""Google Ads lead form webhook receiver.

Google Ads → Assets → Lead form → "Export leads from Google Ads" → Webhook integration:
  Webhook URL : https://<site>/api/method/meptor_mis.api.google_ads.lead_webhook
  Key         : the value stored in Meptor MIS Settings → Webhook Key
Google POSTs JSON: lead_id, form_id, campaign_id, adgroup_id, creative_id, gcl_id, google_key, is_test,
user_column_data[{column_id, column_name, string_value}].
Only HTTPS endpoints are accepted by Google; on a local machine use CSV import instead
(see docs/INTEGRATIONS.md). No Google credentials are needed for the webhook itself.
"""

import hmac
import json

import frappe
from frappe import _
from frappe.rate_limiter import rate_limit
from frappe.utils import nowdate

FIELD_MAP = {
	"EMAIL": "email", "WORK_EMAIL": "email",
	"PHONE_NUMBER": "mobile_no", "WORK_PHONE": "mobile_no",
	"COMPANY_NAME": "organization", "JOB_TITLE": "job_title",
	"FIRST_NAME": "first_name", "LAST_NAME": "last_name",
}


def _log(status, payload, message, lead=None):
	safe = {k: v for k, v in (payload or {}).items() if k != "google_key"}
	frappe.get_doc({
		"doctype": "Meptor Integration Log", "integration": "Google Ads", "status": status,
		"external_lead_id": str(safe.get("lead_id") or ""), "form_id": str(safe.get("form_id") or ""),
		"lead": lead, "message": message, "payload": json.dumps(safe, indent=1, default=str)[:60000],
	}).insert(ignore_permissions=True)


@frappe.whitelist(allow_guest=True, methods=["POST"])
@rate_limit(limit=120, seconds=60)
def lead_webhook():
	try:
		payload = frappe.request.get_json(force=True, silent=True) or {}
	except Exception:
		payload = {}
	result = process(payload)
	frappe.db.commit()
	if result["status"] == "Rejected":
		frappe.local.response.http_status_code = 403
	elif result["status"] == "Failed":
		frappe.local.response.http_status_code = 400
	return {"status": result["status"]}


def process(payload):
	"""Validate and store one Google lead. Returns {'status', 'lead'}. Separate from the HTTP layer for tests."""
	s = frappe.get_cached_doc("Meptor MIS Settings")
	key = s.get_password("google_webhook_key", raise_exception=False) if s.google_ads_enabled else None
	if not key:
		_log("Rejected", payload, "Webhook disabled or webhook key not configured")
		return {"status": "Rejected", "lead": None}
	if not hmac.compare_digest(str(payload.get("google_key") or ""), key):
		_log("Rejected", payload, "Invalid google_key")
		return {"status": "Rejected", "lead": None}

	lead_id = str(payload.get("lead_id") or "").strip()
	if not lead_id:
		_log("Failed", payload, "Missing lead_id")
		return {"status": "Failed", "lead": None}
	if payload.get("is_test"):
		_log("Test", payload, "Test lead received from Google Ads – not stored as a CRM lead")
		return {"status": "Test", "lead": None}
	existing = frappe.db.get_value("CRM Lead", {"external_lead_id": lead_id})
	if existing:
		_log("Duplicate", payload, "Lead already exists", existing)
		return {"status": "Duplicate", "lead": existing}

	values = {"doctype": "CRM Lead", "source": "Google Ads", "external_lead_id": lead_id,
	          "form_id": str(payload.get("form_id") or ""), "campaign_id": str(payload.get("campaign_id") or ""),
	          "ad_group": str(payload.get("adgroup_id") or ""), "ad_id": str(payload.get("creative_id") or ""),
	          "utm_source": "google", "utm_medium": "cpc", "enquiry_date": nowdate()}
	extra = []
	for col in payload.get("user_column_data") or []:
		cid, val = (col.get("column_id") or "").upper(), col.get("string_value")
		if not val:
			continue
		if cid == "FULL_NAME":
			parts = val.split(" ", 1)
			values.setdefault("first_name", parts[0])
			if len(parts) > 1:
				values.setdefault("last_name", parts[1])
		elif cid in FIELD_MAP:
			values.setdefault(FIELD_MAP[cid], val)
		elif cid == "CITY":
			values["candidate_location"] = values["company_location"] = val
		else:
			extra.append(f"{col.get('column_name') or cid}: {val}")
	if payload.get("gcl_id"):
		extra.append(f"GCLID: {payload['gcl_id']}")
	if extra:
		values["remarks"] = "\n".join(extra)
	camp = frappe.db.get_value("Meptor Campaign", {"campaign_id": values["campaign_id"]}) if values["campaign_id"] else None
	if camp:
		values["campaign"] = camp
	if not values.get("first_name"):
		values["first_name"] = values.get("email") or values.get("mobile_no") or _("Google lead {0}").format(lead_id)
	try:
		lead = frappe.get_doc(values)
		lead.flags.ignore_permissions = True
		lead.insert()
	except Exception as e:
		frappe.db.rollback()
		_log("Failed", payload, f"{type(e).__name__}: {e}")
		return {"status": "Failed", "lead": None}
	_log("Success", payload, "Lead created", lead.name)
	return {"status": "Success", "lead": lead.name}
