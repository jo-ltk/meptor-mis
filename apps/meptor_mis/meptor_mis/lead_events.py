"""CRM Lead hooks: category rules, source normalisation, form routing, stage history, follow-up tasks.

Runs after CRM's own controller logic (doc_events), so CRM behaviour is preserved.
"""

import frappe
from frappe import _
from frappe.utils import getdate, now_datetime, nowdate

from meptor_mis import pipeline as P


def validate(doc, method=None):
	_route_from_form(doc)
	_normalise_source(doc)
	_default_category(doc)
	_map_crm_default_status(doc)
	_validate_status(doc)
	_derive_fields(doc)


def after_insert(doc, method=None):
	if doc.flags.skip_mis_history:  # demo loader writes back-dated history itself
		sync_follow_up_task(doc)
		return
	add_history(doc, None, doc.status, comments=doc.get("stage_comment") or _("Lead created"))
	_clear_stage_comment(doc)
	sync_follow_up_task(doc)


def on_update(doc, method=None):
	if doc.flags.in_insert:
		return
	before = doc.get_doc_before_save()
	if before and before.status != doc.status and not doc.flags.skip_mis_history:
		add_history(doc, before.status, doc.status, comments=doc.get("stage_comment"))
		_clear_stage_comment(doc)
	if before and (before.get("next_follow_up") != doc.get("next_follow_up") or before.lead_owner != doc.lead_owner):
		sync_follow_up_task(doc)
	if doc.get("job_requirement") and before and before.status != doc.status:
		update_requirement_fill(doc.job_requirement)


# ----------------------------------------------------------------------------- helpers
def _settings():
	return frappe.get_cached_doc("Meptor MIS Settings")


def _route_from_form(doc):
	"""Lead forms (Google webhook / CRM Meta sync) -> category, campaign, owner."""
	if not doc.is_new():
		return
	form_id = doc.get("form_id") or doc.get("facebook_form_id")
	if not form_id:
		return
	doc.form_id = form_id
	for route in _settings().get("lead_form_routes") or []:
		if route.form_id == str(form_id):
			doc.lead_category = doc.lead_category or route.lead_category
			doc.campaign = doc.campaign or route.campaign
			if route.default_owner and not doc.lead_owner:
				doc.lead_owner = route.default_owner
			if not doc.source:
				doc.source = route.platform
			break


def _normalise_source(doc):
	if doc.get("facebook_lead_id") and not doc.get("external_lead_id"):
		doc.external_lead_id = doc.facebook_lead_id
	platform = P.platform_of(doc.source)
	# CRM's Facebook/Instagram sync writes source "Facebook": report it as Meta Ads.
	if platform == "Meta Ads" and doc.source != "Meta Ads" and frappe.db.exists("CRM Lead Source", "Meta Ads"):
		doc.source = "Meta Ads"
	if platform == "Google Ads" and doc.source != "Google Ads" and frappe.db.exists("CRM Lead Source", "Google Ads"):
		doc.source = "Google Ads"
	doc.ad_platform = platform
	if doc.get("campaign"):
		c = frappe.get_cached_value("Meptor Campaign", doc.campaign, ["campaign_id", "platform"], as_dict=True)
		if c:
			doc.campaign_id = doc.campaign_id or c.campaign_id


def _default_category(doc):
	if doc.get("lead_category"):
		return
	if doc.get("hr_service_category"):
		doc.lead_category = P.HR_SERVICE
	elif doc.get("organization"):
		doc.lead_category = P.EMPLOYER
	else:
		doc.lead_category = P.CANDIDATE
	doc.category_needs_review = 1


def _map_crm_default_status(doc):
	# CRM defaults new leads to "New" (or the first Open status); the MIS pipeline starts at "New Enquiry".
	if doc.is_new() and doc.status in (None, "", "New"):
		doc.status = "New Enquiry"


def _validate_status(doc):
	allowed = P.allowed_statuses(doc.lead_category)
	if doc.status not in allowed:
		frappe.throw(
			_("Status {0} is not used for {1} leads. Allowed: {2}").format(
				frappe.bold(doc.status), doc.lead_category, ", ".join(allowed)
			),
			title=_("Invalid status for lead category"),
		)


def _derive_fields(doc):
	before = None if doc.is_new() else doc.get_doc_before_save()
	if doc.is_new() or (before and before.status != doc.status):
		doc.status_changed_on = doc.get("status_changed_on") if (doc.is_new() and doc.get("status_changed_on")) else now_datetime()
		if P.rank(doc.lead_category, doc.status) >= 2 or doc.status in ("Not Interested", "Rejected", "On Hold"):
			if not doc.get("last_contacted_on"):
				doc.last_contacted_on = doc.status_changed_on
		# keep the Weekly Update Sheet's status columns in step with the pipeline
		r = P.rank(doc.lead_category, doc.status)
		if doc.lead_category in (P.EMPLOYER, P.HR_SERVICE) and r:
			ps, ag = P.rank_of(doc.lead_category, "Proposal Sent"), P.rank_of(doc.lead_category, "Agreement Signed")
			if r >= ag:
				doc.proposal_status, doc.agreement_status = "Accepted", "Signed"
			elif r >= ps:
				doc.proposal_status = "Sent"
		if doc.lead_category == P.HR_SERVICE and r >= P.rank_of(P.HR_SERVICE, "Consultation") and doc.consultation_status in (None, "", "Not Scheduled", "Scheduled"):
			doc.consultation_status = "Completed"
		if doc.status == P.WON.get(P.EMPLOYER) and not doc.get("joining_confirmed_on"):
			doc.joining_confirmed_on = getdate(doc.status_changed_on)
	if not doc.get("enquiry_date"):
		doc.enquiry_date = getdate(doc.creation) if doc.get("creation") else nowdate()
	if doc.lead_category == P.HR_SERVICE:
		if doc.status == "Converted":
			doc.conversion_status = "Converted"
		elif doc.status in ("Not Converted", "Lost", "Not Interested", "Rejected"):
			doc.conversion_status = "Not Converted"
		else:
			doc.conversion_status = "In Progress"
	doc.follow_up_status = follow_up_status(doc.get("next_follow_up"), doc.status)


def follow_up_status(next_follow_up, status):
	if P.is_closed(status):
		return "Closed"
	if not next_follow_up:
		return "Not Scheduled"
	d, today = getdate(next_follow_up), getdate(nowdate())
	if d < today:
		return "Overdue"
	if d == today:
		return "Due Today"
	return "Scheduled"


def _clear_stage_comment(doc):
	if doc.get("stage_comment"):
		frappe.db.set_value("CRM Lead", doc.name, "stage_comment", None, update_modified=False)
		doc.stage_comment = None


def add_history(doc, from_status, to_status, comments=None, changed_on=None, changed_by=None):
	"""Append-only stage history. Existing rows are never modified (see MeptorStageHistory)."""
	h = frappe.get_doc(
		{
			"doctype": "Meptor Stage History",
			"lead": doc.name,
			"lead_name": doc.lead_name,
			"lead_category": doc.lead_category,
			"source": doc.source,
			"from_status": from_status,
			"to_status": to_status,
			"to_rank": P.rank(doc.lead_category, to_status),
			"changed_by": changed_by or frappe.session.user,
			"changed_on": changed_on or doc.get("status_changed_on") or now_datetime(),
			"comments": comments,
			"is_demo": doc.get("is_demo") or 0,
		}
	)
	h.flags.ignore_permissions = True
	h.insert()
	return h


def sync_follow_up_task(doc):
	"""Mirror the lead's next follow-up date as a CRM Task so it shows in CRM's Tasks page."""
	if not frappe.db.exists("DocType", "CRM Task"):
		return
	existing = frappe.get_all(
		"CRM Task",
		filters={
			"reference_doctype": "CRM Lead",
			"reference_docname": doc.name,
			"status": ["not in", ["Done", "Canceled"]],
			"title": ["like", "Follow-up:%"],
		},
		pluck="name",
	)
	if not doc.get("next_follow_up") or P.is_closed(doc.status):
		for name in existing:
			frappe.db.set_value("CRM Task", name, "status", "Canceled")
		return
	values = {
		"title": f"Follow-up: {doc.lead_name or doc.name}",
		"due_date": f"{doc.next_follow_up} 10:00:00",
		"assigned_to": doc.lead_owner,
		"priority": "Medium",
		"description": doc.get("remarks") or "",
	}
	if existing:
		task = frappe.get_doc("CRM Task", existing[0])
		task.update(values)
	else:
		task = frappe.get_doc(
			{"doctype": "CRM Task", "status": "Todo", "reference_doctype": "CRM Lead", "reference_docname": doc.name, **values}
		)
	task.flags.ignore_permissions = True
	task.save()


def update_requirement_fill(requirement):
	joined = frappe.db.count("CRM Lead", {"job_requirement": requirement, "status": P.WON[P.CANDIDATE]})
	frappe.db.set_value("Meptor Job Requirement", requirement, "positions_filled", joined)


def refresh_follow_up_statuses():
	"""Daily: follow-up status depends on today's date."""
	rows = frappe.get_all("CRM Lead", fields=["name", "next_follow_up", "status", "follow_up_status"])
	for r in rows:
		s = follow_up_status(r.next_follow_up, r.status)
		if s != r.follow_up_status:
			frappe.db.set_value("CRM Lead", r.name, "follow_up_status", s, update_modified=False)
