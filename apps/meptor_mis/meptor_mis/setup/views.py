"""Read-only SQL views for Metabase (prefix mis_v_). Recreated on every migrate.

The Metabase MariaDB account is granted SELECT on these views only (see scripts/mis/04-metabase.sh),
so it never sees passwords, sessions or other Frappe internals. Every view has a data_set column
('LIVE' / 'DEMO') so dashboards never mix synthetic and real records.
"""

import frappe

from meptor_mis import pipeline as P

VIEW_NAMES = ["mis_v_leads", "mis_v_stage_history", "mis_v_milestones", "mis_v_income", "mis_v_payments",
              "mis_v_targets", "mis_v_campaigns", "mis_v_requirements", "mis_v_tasks"]


def _q(s):
	return "'" + s.replace("'", "''") + "'"


def _rank_case(alias_cat, alias_status):
	parts = []
	for cat, stages in P.PIPELINES.items():
		whens = " ".join(f"WHEN {_q(s)} THEN {i}" for i, s in enumerate(stages, 1))
		parts.append(f"WHEN {_q(cat)} THEN (CASE {alias_status} {whens} ELSE 0 END)")
	return f"(CASE {alias_cat} {' '.join(parts)} ELSE 0 END)"


def _milestone_name(alias_cat, alias_n):
	parts = [f"WHEN {_q(cat)} THEN ELT({alias_n}, {', '.join(_q(s) for s in stages)})" for cat, stages in P.PIPELINES.items()]
	return f"((CASE {alias_cat} {' '.join(parts)} END) COLLATE utf8mb4_unicode_ci)"


DS = "(IF(%s.is_demo = 1, 'DEMO', 'LIVE') COLLATE utf8mb4_unicode_ci)"


def definitions():
	open_list = ", ".join(_q(s) for s, m in P.SIDE_STATUSES.items()) + ", " + ", ".join(_q(s) for s in P.WON.values())
	max_rank = max(len(v) for v in P.PIPELINES.values())
	numbers = " UNION ALL ".join(f"SELECT {i} AS n" for i in range(1, max_rank + 1))
	return {
		"mis_v_leads": f"""
			SELECT l.name AS lead, l.lead_name, l.lead_category, l.source,
				(COALESCE(NULLIF(l.ad_platform, ''), 'Other') COLLATE utf8mb4_unicode_ci) AS platform, l.campaign, l.status, s.type AS status_type,
				{_rank_case('l.lead_category', 'l.status')} AS pipeline_rank,
				l.lead_owner AS owner, u.full_name AS owner_name, l.organization, l.company_location, l.candidate_location,
				l.hr_service_category, l.positions_required, l.payment_model, l.proposal_status, l.agreement_status,
				l.consultation_status, l.conversion_status, l.lost_reason,
				COALESCE(l.enquiry_date, DATE(l.creation)) AS enquiry_date,
				DATE_SUB(COALESCE(l.enquiry_date, DATE(l.creation)), INTERVAL WEEKDAY(COALESCE(l.enquiry_date, DATE(l.creation))) DAY) AS enquiry_week,
				DATE_FORMAT(COALESCE(l.enquiry_date, DATE(l.creation)), '%Y-%m-01') AS enquiry_month,
				l.next_follow_up, l.follow_up_status, l.last_contacted_on, l.status_changed_on,
				IF(l.status IN ({open_list}), 0, 1) AS is_open, l.creation, l.modified,
				{DS % 'l'} AS data_set
			FROM `tabCRM Lead` l
			LEFT JOIN `tabCRM Lead Status` s ON s.name = l.status
			LEFT JOIN `tabUser` u ON u.name = l.lead_owner""",
		"mis_v_stage_history": f"""
			SELECT h.name AS id, h.lead, h.lead_category, (COALESCE(NULLIF(l.ad_platform, ''), 'Other') COLLATE utf8mb4_unicode_ci) AS platform, l.campaign,
				l.lead_owner AS owner, h.from_status, h.to_status, h.to_rank, h.changed_by, h.changed_on,
				DATE(h.changed_on) AS changed_date, h.comments, {DS % 'h'} AS data_set
			FROM `tabMeptor Stage History` h JOIN `tabCRM Lead` l ON l.name = h.lead""",
		"mis_v_milestones": f"""
			SELECT x.lead, x.lead_category, x.platform, x.campaign, x.owner, x.owner_name, x.organization,
				x.hr_service_category, x.n AS milestone_rank, {_milestone_name('x.lead_category', 'x.n')} AS milestone,
				x.reached_on, DATE(x.reached_on) AS reached_date,
				DATE_SUB(DATE(x.reached_on), INTERVAL WEEKDAY(x.reached_on) DAY) AS reached_week,
				DATE_FORMAT(x.reached_on, '%Y-%m-01') AS reached_month, x.data_set
			FROM (
				SELECT h.lead, h.lead_category, (COALESCE(NULLIF(l.ad_platform, ''), 'Other') COLLATE utf8mb4_unicode_ci) AS platform, l.campaign,
					l.lead_owner AS owner, u.full_name AS owner_name, l.organization, l.hr_service_category, nums.n,
					MIN(h.changed_on) AS reached_on, {DS % 'h'} AS data_set
				FROM `tabMeptor Stage History` h
				JOIN `tabCRM Lead` l ON l.name = h.lead
				LEFT JOIN `tabUser` u ON u.name = l.lead_owner
				JOIN ({numbers}) nums ON h.to_rank >= nums.n
				GROUP BY h.lead, h.lead_category, l.ad_platform, l.campaign, l.lead_owner, u.full_name, l.organization,
					l.hr_service_category, nums.n, h.is_demo
			) x""",
		"mis_v_income": f"""
			SELECT e.name AS entry, e.income_stream, e.client_name, e.organization, e.lead, e.hr_service_category,
				e.owner_user AS owner, u.full_name AS owner_name, e.currency, e.proposed_amount, e.proposal_date,
				e.expected_amount, e.expected_date, e.invoiced_amount, e.invoice_no, e.invoice_date, e.due_date,
				e.amount_received, e.outstanding_amount, e.payment_status, e.last_payment_date, e.cancelled,
				e.consultant_budget_estimate, e.consultant_feedback, e.improvement_suggestions, {DS % 'e'} AS data_set
			FROM `tabMeptor Income Entry` e LEFT JOIN `tabUser` u ON u.name = e.owner_user""",
		"mis_v_payments": f"""
			SELECT p.name AS id, e.name AS entry, e.income_stream, e.client_name, e.organization, e.hr_service_category,
				e.owner_user AS owner, u.full_name AS owner_name, e.currency, p.payment_date, p.amount, p.mode,
				DATE_SUB(p.payment_date, INTERVAL WEEKDAY(p.payment_date) DAY) AS payment_week,
				DATE_FORMAT(p.payment_date, '%Y-%m-01') AS payment_month, {DS % 'e'} AS data_set
			FROM `tabMeptor Income Payment` p
			JOIN `tabMeptor Income Entry` e ON e.name = p.parent AND p.parenttype = 'Meptor Income Entry'
			LEFT JOIN `tabUser` u ON u.name = e.owner_user
			WHERE e.cancelled = 0""",
		"mis_v_targets": f"""
			SELECT t.name AS id, t.target_month, t.income_stream, t.currency, t.target_amount, t.assigned_to,
				t.reason_for_shortfall, t.suggestions, {DS % 't'} AS data_set
			FROM `tabMeptor Income Target` t""",
		"mis_v_campaigns": f"""
			SELECT c.name AS campaign, c.platform, c.lead_category, c.status, c.campaign_id, c.start_date, c.end_date,
				c.currency, c.budget, c.spend, {DS % 'c'} AS data_set
			FROM `tabMeptor Campaign` c""",
		"mis_v_requirements": f"""
			SELECT r.name AS requirement, r.position, r.employer_lead, r.employer_name, r.status, r.received_on,
				r.no_of_positions, r.positions_filled, r.recruiter, r.fee_model, r.modified, {DS % 'r'} AS data_set
			FROM `tabMeptor Job Requirement` r""",
		"mis_v_tasks": f"""
			SELECT t.name AS task, t.title, t.status, t.priority, t.due_date, t.assigned_to, t.reference_docname AS lead,
				l.lead_category, {DS % 'l'} AS data_set
			FROM `tabCRM Task` t JOIN `tabCRM Lead` l ON l.name = t.reference_docname AND t.reference_doctype = 'CRM Lead'""",
	}


def create_views():
	for name, sql in definitions().items():
		frappe.db.sql_ddl(f"CREATE OR REPLACE SQL SECURITY DEFINER VIEW `{name}` AS {sql}")
