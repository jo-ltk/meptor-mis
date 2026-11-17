"""Integration tests for the Meptor MIS.

bench --site mis.localhost run-tests --app meptor_mis
Each test runs in a transaction that is rolled back; records are owned by a dedicated test user so the
engine can be scoped to them (owner filter) regardless of other data on the site.
"""

from datetime import datetime

import frappe
from frappe.tests import IntegrationTestCase
from frappe.utils import add_days, getdate, nowdate

from meptor_mis.api import google_ads
from meptor_mis.lead_events import add_history
from meptor_mis.mis import engine, periods

TEST_USER = "mis.test.owner@example.com"


def _user():
	if not frappe.db.exists("User", TEST_USER):
		u = frappe.get_doc({"doctype": "User", "email": TEST_USER, "first_name": "MIS Test", "send_welcome_email": 0})
		u.append_roles("Sales User")
		u.insert(ignore_permissions=True)
	return TEST_USER


def _lead(category="Candidate", **kw):
	values = {"doctype": "CRM Lead", "first_name": "Test", "last_name": frappe.generate_hash(length=6),
	          "lead_category": category, "lead_owner": _user(), "source": "Google Ads"}
	values.update(kw)
	return frappe.get_doc(values).insert(ignore_permissions=True)


class TestMeptorMIS(IntegrationTestCase):
	def test_new_lead_starts_at_new_enquiry_with_history(self):
		lead = _lead()
		self.assertEqual(lead.status, "New Enquiry")
		self.assertEqual(lead.ad_platform, "Google Ads")
		rows = frappe.get_all("Meptor Stage History", filters={"lead": lead.name}, fields=["to_status", "to_rank"])
		self.assertEqual(len(rows), 1)
		self.assertEqual(rows[0].to_rank, 1)

	def test_status_change_appends_history_and_is_immutable(self):
		lead = _lead()
		lead.status, lead.stage_comment = "Contacted", "Called, interested"
		lead.save(ignore_permissions=True)
		lead.reload()
		lead.status = "Screening"
		lead.save(ignore_permissions=True)
		hist = frappe.get_all("Meptor Stage History", filters={"lead": lead.name}, fields=["name", "from_status", "to_status", "comments"],
		                      order_by="creation asc")
		self.assertEqual([h.to_status for h in hist], ["New Enquiry", "Contacted", "Screening"])
		self.assertEqual(hist[1].from_status, "New Enquiry")
		self.assertEqual(hist[1].comments, "Called, interested")
		self.assertFalse(frappe.db.get_value("CRM Lead", lead.name, "stage_comment"))
		row = frappe.get_doc("Meptor Stage History", hist[0].name)
		row.comments = "tampered"
		self.assertRaises(frappe.PermissionError, row.save, ignore_permissions=True)

	def test_status_must_belong_to_category(self):
		lead = _lead("Employer", organization="Test Employer")
		lead.status = "Screening"  # candidate-only stage
		self.assertRaises(frappe.ValidationError, lead.save, ignore_permissions=True)

	def test_meta_source_normalised(self):
		lead = _lead(source="Facebook", facebook_lead_id="FB123TEST", facebook_form_id="FORM1")
		self.assertEqual(lead.source, "Meta Ads")
		self.assertEqual(lead.ad_platform, "Meta Ads")
		self.assertEqual(lead.external_lead_id, "FB123TEST")

	def test_milestones_counted_once_in_the_period_first_reached(self):
		lead = _lead(enquiry_date="2026-01-05")
		frappe.db.delete("Meptor Stage History", {"lead": lead.name})
		add_history(lead, None, "New Enquiry", changed_on=datetime(2026, 1, 5, 10))
		add_history(lead, "New Enquiry", "Contacted", changed_on=datetime(2026, 1, 6, 10))
		add_history(lead, "Contacted", "CV Shared", changed_on=datetime(2026, 1, 14, 10))  # skips 3 stages
		add_history(lead, "CV Shared", "Screening", changed_on=datetime(2026, 1, 21, 10))  # moved back
		m = engine.MISData("Live", owner=_user())
		w1, w2, w3 = ("2026-01-05", "2026-01-11"), ("2026-01-12", "2026-01-18"), ("2026-01-19", "2026-01-25")
		self.assertEqual(len(m.enquiries(*w1, "Candidate")), 1)
		self.assertEqual(len(m.reached(*w1, "Candidate", "Contacted")), 1)
		self.assertEqual(len(m.reached(*w2, "Candidate", "Contacted")), 0)
		# skipped stages are achieved when a later stage is reached
		self.assertEqual(len(m.reached(*w2, "Candidate", "Screening")), 1)
		self.assertEqual(len(m.reached(*w2, "Candidate", "CV Shared")), 1)
		# moving back does not count Screening again
		self.assertEqual(len(m.reached(*w3, "Candidate", "Screening")), 0)
		self.assertEqual(len(m.reached(*w3, "Candidate", "Interview")), 0)

	def test_week_range_is_configurable(self):
		frappe.db.set_single_value("Meptor MIS Settings", "week_start_day", "Monday")
		frappe.clear_document_cache("Meptor MIS Settings", "Meptor MIS Settings")
		self.assertEqual(periods.week_range("2026-11-18"), (getdate("2026-11-16"), getdate("2026-11-22")))
		self.assertEqual(periods.week_range("2026-11-18", "Sunday"), (getdate("2026-11-15"), getdate("2026-11-21")))
		self.assertEqual(periods.quarter_range("2026-11-18")[0], getdate("2026-10-01"))

	def test_income_status_and_currency_rules(self):
		e = frappe.get_doc({"doctype": "Meptor Income Entry", "income_stream": "Employer", "client_name": "Test Co",
		                    "currency": "AED", "invoiced_amount": 1000, "invoice_date": nowdate(), "owner_user": _user(),
		                    "payments": [{"payment_date": nowdate(), "amount": 400}]}).insert(ignore_permissions=True)
		self.assertEqual(e.payment_status, "Partly Paid")
		self.assertEqual(e.outstanding_amount, 600)
		m = engine.MISData("Live", owner=_user())
		self.assertEqual(m.collected(nowdate(), nowdate(), "Employer", "AED"), 400)
		self.assertEqual(m.collected(nowdate(), nowdate(), "Employer", "INR"), 0)
		total, note = m.combined({"INR": 100, "XYZ": 5}, nowdate())
		self.assertIsNone(total)
		self.assertIn("XYZ", note)
		over = frappe.get_doc({"doctype": "Meptor Income Entry", "income_stream": "Candidate", "client_name": "X", "currency": "INR",
		                       "invoiced_amount": 100, "payments": [{"payment_date": nowdate(), "amount": 150}]})
		self.assertRaises(frappe.ValidationError, over.insert, ignore_permissions=True)

	def test_follow_up_creates_crm_task(self):
		lead = _lead(next_follow_up=add_days(nowdate(), 2))
		tasks = frappe.get_all("CRM Task", filters={"reference_docname": lead.name}, fields=["title", "status", "assigned_to"])
		self.assertEqual(len(tasks), 1)
		self.assertEqual(tasks[0].assigned_to, _user())
		self.assertEqual(lead.follow_up_status, "Scheduled")

	def test_google_webhook(self):
		s = frappe.get_single("Meptor MIS Settings")
		s.google_ads_enabled = 1
		s.google_webhook_key = "test-key-123"
		s.save(ignore_permissions=True)
		frappe.clear_document_cache("Meptor MIS Settings", "Meptor MIS Settings")
		payload = {"lead_id": "GTEST-" + frappe.generate_hash(length=8), "form_id": 999, "campaign_id": 1, "google_key": "test-key-123",
		           "user_column_data": [{"column_id": "FULL_NAME", "string_value": "Webhook Person"},
		                                {"column_id": "EMAIL", "string_value": "webhook.person@example.com"},
		                                {"column_id": "CITY", "string_value": "Kochi"}]}
		self.assertEqual(google_ads.process(dict(payload, google_key="wrong"))["status"], "Rejected")
		ok = google_ads.process(payload)
		self.assertEqual(ok["status"], "Success")
		lead = frappe.get_doc("CRM Lead", ok["lead"])
		self.assertEqual(lead.source, "Google Ads")
		self.assertEqual(lead.candidate_location, "Kochi")
		self.assertEqual(google_ads.process(payload)["status"], "Duplicate")
		self.assertEqual(google_ads.process(dict(payload, lead_id="T1", is_test=True))["status"], "Test")
		log = frappe.get_all("Meptor Integration Log", filters={"external_lead_id": payload["lead_id"]}, pluck="payload")
		self.assertTrue(log and all("test-key-123" not in p for p in log))

	def test_weekly_and_monthly_reports_run(self):
		from meptor_mis.meptor_mis.report.monthly_mis.monthly_mis import execute as monthly
		from meptor_mis.meptor_mis.report.weekly_mis.weekly_mis import execute as weekly

		_lead()
		frm, to = periods.week_range()
		cols, rows, *_ = weekly({"from_date": frm, "to_date": to, "data_set": "All"})
		self.assertTrue(any(r.get("metric") == "Total enquiries" for r in rows))
		cols, rows, *_ = monthly({"month": nowdate(), "data_set": "All"})
		self.assertTrue(any("Executive Summary" in (r.get("metric") or "") for r in rows))

	def test_overdue_rule_includes_on_hold_but_not_closed(self):
		past = add_days(nowdate(), -3)
		held = _lead(status="On Hold", next_follow_up=past)
		lost = _lead(status="Lost", next_follow_up=past, lost_reason="No response")
		active = _lead(next_follow_up=past)
		self.assertEqual([held.follow_up_status, lost.follow_up_status, active.follow_up_status], ["Overdue", "Closed", "Overdue"])
		m = engine.MISData("Live", owner=_user())
		names = {l.name for l in m.followups(nowdate(), nowdate())["overdue"]}
		self.assertEqual(names, {held.name, active.name})  # same set the CRM 'Overdue' filter shows

	def test_only_verified_exchange_rates_combine_currencies(self):
		s = frappe.get_single("Meptor MIS Settings")
		s.exchange_rates = []
		s.append("exchange_rates", {"from_currency": "AED", "to_currency": "INR", "rate": 22.0, "effective_from": "2026-01-01"})
		s.flags.ignore_permissions = True
		s.save()
		frappe.clear_document_cache("Meptor MIS Settings", "Meptor MIS Settings")
		m = engine.MISData("Live", owner=_user())
		total, note = m.combined({"INR": 100, "AED": 10}, nowdate())
		self.assertIsNone(total)  # present but not verified -> not used
		s = frappe.get_doc("Meptor MIS Settings")
		s.exchange_rates[0].verified = 1
		self.assertRaises(frappe.ValidationError, s.save)  # verified needs a source
		s = frappe.get_doc("Meptor MIS Settings")
		s.exchange_rates[0].verified = 1
		s.exchange_rates[0].rate_source = "Test source, 2026-01-01"
		s.flags.ignore_permissions = True
		s.save()
		frappe.clear_document_cache("Meptor MIS Settings", "Meptor MIS Settings")
		total, base = engine.MISData("Live", owner=_user()).combined({"INR": 100, "AED": 10}, nowdate())
		self.assertEqual((total, base), (320.0, "INR"))
