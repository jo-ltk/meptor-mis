import frappe
from frappe import _
from frappe.model.document import Document
from frappe.utils import get_url


class MeptorMISSettings(Document):
	def validate(self):
		self.reporting_timezone = frappe.db.get_single_value("System Settings", "time_zone") or "Asia/Kolkata"
		for r in self.exchange_rates:
			if r.from_currency == r.to_currency:
				frappe.throw(_("Exchange rate row {0}: currencies must differ.").format(r.idx))
			if (r.rate or 0) <= 0:
				frappe.throw(_("Exchange rate row {0}: rate must be positive.").format(r.idx))
			if r.get("verified") and not (r.get("rate_source") or "").strip():
				frappe.throw(_("Exchange rate row {0}: enter the rate source before marking it verified.").format(r.idx))
		seen = set()
		for r in self.lead_form_routes:
			key = (r.platform, r.form_id)
			if key in seen:
				frappe.throw(_("Form {0} is routed twice.").format(r.form_id))
			seen.add(key)
		self.refresh_status()

	def refresh_status(self):
		self.google_webhook_url = get_url("/api/method/meptor_mis.api.google_ads.lead_webhook")
		if not self.google_ads_enabled:
			self.google_ads_status = "Pending setup – webhook disabled"
		elif not self.get_password("google_webhook_key", raise_exception=False):
			self.google_ads_status = "Pending setup – webhook key missing"
		else:
			last = frappe.db.get_value(
				"Meptor Integration Log", {"integration": "Google Ads", "status": "Success"}, "creation", order_by="creation desc"
			)
			self.google_ads_status = f"Enabled – last lead received {last}" if last else "Enabled – no lead received yet"
		self.meta_status = meta_status()


def meta_status():
	if not frappe.db.exists("DocType", "Lead Sync Source"):
		return "Not available in this CRM version"
	src = frappe.get_all("Lead Sync Source", filters={"type": "Facebook"}, fields=["name", "enabled", "last_synced_at"])
	if not src:
		return "Pending setup – no Facebook/Instagram Lead Sync Source configured in CRM (beta feature)"
	enabled = [s for s in src if s.enabled]
	if not enabled:
		return "Configured but disabled"
	last = max((s.last_synced_at for s in enabled if s.last_synced_at), default=None)
	return f"Enabled ({len(enabled)} form(s)) – last sync {last or 'never'}"
