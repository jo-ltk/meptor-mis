"""Synthetic DEMO data for the Meptor MIS – clearly marked, never real Meptor records.

* Every record has is_demo = 1; names/organisations/campaigns carry the prefix "DEMO".
* E-mails use example.com and phone numbers use the 90000 series.
* Reports default to the Live data set; select Data Set = Demo to see these figures.

  bench --site mis.localhost execute meptor_mis.demo.create_demo
  bench --site mis.localhost execute meptor_mis.demo.remove_demo
"""

import random
from datetime import datetime, time, timedelta

import frappe
from frappe.utils import add_days, add_months, get_first_day, getdate, nowdate

from meptor_mis import pipeline as P
from meptor_mis.lead_events import add_history

SEED = 20261116
WEEKS = 15
PREFIX = "DEMO"

STAFF = [
	("anjali.demo@example.com", "Anjali", "Nair (DEMO)", "Recruiter"),
	("rahul.demo@example.com", "Rahul", "Menon (DEMO)", "Recruiter"),
	("fathima.demo@example.com", "Fathima", "Rasheed (DEMO)", "Business Development"),
	("joseph.demo@example.com", "Joseph", "Mathew (DEMO)", "HR Consultant"),
	("divya.demo@example.com", "Divya", "Krishnan (DEMO)", "HR Consultant"),
]
CAMPAIGNS = [
	# name, platform, category, currency, spend
	("DEMO Google – GCC Nursing Jobs", "Google Ads", P.CANDIDATE, "INR", 84000),
	("DEMO Google – Kerala IT & Accounts Jobs", "Google Ads", P.CANDIDATE, "INR", 52000),
	("DEMO Google – Hire Staff through Meptor", "Google Ads", P.EMPLOYER, "INR", 61000),
	("DEMO Google – Payroll Outsourcing", "Google Ads", P.HR_SERVICE, "INR", 38000),
	("DEMO Meta – Gulf Jobs Lead Form", "Meta Ads", P.CANDIDATE, "INR", 72000),
	("DEMO Meta – Freshers Hiring Drive", "Meta Ads", P.CANDIDATE, "INR", 31000),
	("DEMO Meta – Employer Hiring Partner", "Meta Ads", P.EMPLOYER, "INR", 44000),
	("DEMO Meta – HR Compliance & Training", "Meta Ads", P.HR_SERVICE, "INR", 29000),
]
FIRST = ["Arjun", "Sneha", "Vishnu", "Aswathy", "Nikhil", "Reshma", "Akhil", "Neethu", "Sarath", "Anu", "Jithin", "Merin",
         "Shyam", "Lekshmi", "Abdul", "Shabna", "Tony", "Riya", "Midhun", "Gopika", "Vivek", "Aparna", "Faisal", "Nimisha"]
LAST = ["Pillai", "Varghese", "Kumar", "Thomas", "Nambiar", "Joseph", "Iyer", "Haneef", "George", "Das", "Kurian", "Raj"]
CITIES = ["Kochi", "Thrissur", "Kozhikode", "Thiruvananthapuram", "Kannur", "Kottayam", "Bengaluru", "Chennai"]
GCC = ["Dubai", "Abu Dhabi", "Sharjah", "Doha", "Riyadh", "Muscat"]
ROLES = [("Staff Nurse", "BSc Nursing, DHA/HAAD"), ("Accountant", "Tally, GST, VAT"), ("Electrician", "ITI, MEP"),
         ("Sales Executive", "B2B sales, CRM"), ("Software Engineer", "Python, React"), ("HR Executive", "Recruitment, payroll"),
         ("Store Keeper", "Inventory, ERP"), ("Customer Support", "English, Malayalam, Arabic basics")]
EMPLOYERS = [("Al Noor Facilities LLC", "Dubai", "AED"), ("Malabar Agro Foods Pvt Ltd", "Kozhikode", "INR"),
             ("Seashore Hospitals", "Kochi", "INR"), ("Gulf Star Contracting", "Sharjah", "AED"),
             ("TechNest Solutions", "Kochi", "INR"), ("Periyar Logistics", "Aluva", "INR"),
             ("Emirates Retail Group", "Abu Dhabi", "AED"), ("Kerala Spices Exports", "Thrissur", "INR"),
             ("Coastline Hotels & Resorts", "Kovalam", "INR"), ("Doha Medical Centre", "Doha", "AED"),
             ("Bluewave Engineering", "Kochi", "INR"), ("Trivandrum Textiles", "Thiruvananthapuram", "INR")]
HR_SERVICES = ["Payroll Management", "HR Consultancy", "Employee Onboarding", "Training & Development",
               "Performance Management", "HR Compliance", "Other HR Services"]
LOST = {P.CANDIDATE: ["No response", "Salary expectation mismatch", "Location mismatch", "No suitable vacancy", "Not interested"],
        P.EMPLOYER: ["Fee / price not acceptable", "Chose another provider", "Requirement cancelled / on hold", "No response"],
        P.HR_SERVICE: ["Budget constraints", "Chose another provider", "Fee / price not acceptable", "No response"]}
# probability of moving one more stage forward, per category
ADVANCE = {P.CANDIDATE: 0.72, P.EMPLOYER: 0.84, P.HR_SERVICE: 0.82}


def _dt(d, rnd):
	return datetime.combine(getdate(d), time(rnd.randint(9, 18), rnd.choice([0, 15, 30, 45])))


def create_demo():
	if frappe.db.exists("CRM Lead", {"is_demo": 1}):
		print("DEMO data already present – run remove_demo first to regenerate.")
		return
	frappe.flags.in_meptor_demo = True
	rnd = random.Random(SEED)
	today = getdate(nowdate())
	start = add_days(today, -7 * WEEKS)

	users = _staff()
	recruiters = [u for u, *_x, role in STAFF if role == "Recruiter"]
	bd = [u for u, *_x, role in STAFF if role == "Business Development"]
	consultants = [u for u, *_x, role in STAFF if role == "HR Consultant"]
	camps = _campaigns(start)
	orgs = _organisations()

	leads = []
	day = getdate(start)
	while day <= today:
		for _ in range(rnd.choice([1, 2, 3, 3, 4, 5]) if day.weekday() < 6 else rnd.choice([0, 1])):
			cat = rnd.choices(P.CATEGORIES, weights=[62, 20, 18])[0]
			platform = rnd.choices(["Google Ads", "Meta Ads", "Other"], weights=[46, 44, 10])[0]
			leads.append(_lead(rnd, day, cat, platform, camps, orgs, recruiters, bd, consultants, today))
		day = add_days(day, 1)

	reqs = _requirements(rnd, leads, today)
	_link_candidates(rnd, leads, reqs)
	_income(rnd, leads, reqs, today)
	_targets(rnd, start, today)
	_settings()
	frappe.db.commit()
	_reviews(today)
	frappe.db.commit()
	print(f"DEMO data created: {len(leads)} leads, {len(reqs)} requirements, users {len(users)}")


# ------------------------------------------------------------------------------ masters
def _staff():
	out = []
	for email, first, last, role in STAFF:
		if not frappe.db.exists("User", email):
			u = frappe.get_doc({"doctype": "User", "email": email, "first_name": first, "last_name": last,
			                    "send_welcome_email": 0, "user_type": "System User", "enabled": 1,
			                    "bio": f"DEMO user – {role}"})
			u.append_roles("Sales User")
			u.flags.ignore_permissions = True
			u.insert()
		else:
			frappe.db.set_value("User", email, "enabled", 1)
		out.append(email)
	return out


def _campaigns(start):
	out = {}
	for name, platform, cat, cur, spend in CAMPAIGNS:
		if not frappe.db.exists("Meptor Campaign", name):
			frappe.get_doc({"doctype": "Meptor Campaign", "campaign_name": name, "platform": platform, "lead_category": cat,
			                "status": "Active", "campaign_id": str(abs(hash(name)) % 10**10), "start_date": start,
			                "currency": cur, "budget": spend * 1.3, "spend": spend, "is_demo": 1,
			                "objective": "DEMO campaign for the MIS demonstration."}).insert(ignore_permissions=True)
		out.setdefault((platform, cat), []).append(name)
	return out


def _organisations():
	out = []
	for name, city, cur in EMPLOYERS:
		full = f"{PREFIX} {name}"
		if not frappe.db.exists("CRM Organization", full):
			frappe.get_doc({"doctype": "CRM Organization", "organization_name": full}).insert(ignore_permissions=True)
		out.append((full, city, cur))
	return out


# ------------------------------------------------------------------------------ leads
def _lead(rnd, day, cat, platform, camps, orgs, recruiters, bd, consultants, today):
	first, last = rnd.choice(FIRST), rnd.choice(LAST)
	pipeline = P.PIPELINES[cat]
	# progress through the pipeline with back-dated stage times
	path, when = [("New Enquiry", _dt(day, rnd))], _dt(day, rnd)
	r = 1
	while r < len(pipeline) and rnd.random() < ADVANCE[cat] * (0.97 if r > 3 else 1):
		when = when + timedelta(days=rnd.choice([0, 1, 1, 2, 3, 4, 6]), hours=rnd.randint(1, 6))
		if when.date() > today:
			break
		path.append((pipeline[r], when))
		r += 1
	final = path[-1][0]
	lost_reason = None
	if final != P.WON[cat] and rnd.random() < 0.32:
		side = rnd.choice(["Not Interested", "Lost", "On Hold"] + (["Rejected"] if cat == P.CANDIDATE else ["Not Converted"] if cat == P.HR_SERVICE else []))
		when = when + timedelta(days=rnd.randint(1, 5))
		if when.date() <= today:
			path.append((side, when))
			final = side
			if P.SIDE_STATUSES[side]["type"] == "Lost":
				lost_reason = rnd.choice(LOST[cat])

	camp_list = camps.get((platform, cat)) or []
	campaign = rnd.choice(camp_list) if camp_list else None
	owner = rnd.choice(recruiters if cat == P.CANDIDATE else bd + recruiters[:1] if cat == P.EMPLOYER else consultants)
	values = {
		"doctype": "CRM Lead", "first_name": first, "last_name": f"{last} ({PREFIX})", "lead_category": cat,
		"status": final, "lead_owner": owner, "is_demo": 1, "enquiry_date": day,
		"source": platform if platform != "Other" else rnd.choice(["Website", "Reference", "Walk In"]),
		"email": f"{first.lower()}.{last.lower()}.{rnd.randint(100, 999)}@example.com",
		"mobile_no": f"+91 90000 {rnd.randint(10000, 99999)}", "lost_reason": lost_reason,
		"campaign": campaign if platform != "Other" else None,
		"utm_source": {"Google Ads": "google", "Meta Ads": rnd.choice(["facebook", "instagram"])}.get(platform),
		"utm_medium": "cpc" if platform == "Google Ads" else ("paid_social" if platform == "Meta Ads" else None),
		"utm_campaign": campaign, "external_lead_id": f"DEMO-{platform[:1]}-{rnd.randint(10**8, 10**9)}" if platform != "Other" else None,
		"stage_comment": None,
	}
	if cat == P.CANDIDATE:
		role, skills = rnd.choice(ROLES)
		values.update({"candidate_location": rnd.choice(CITIES), "preferred_location": rnd.choice(GCC + CITIES[:3]),
		               "experience_years": rnd.choice([0, 1, 2, 3, 4, 5, 7, 9, 12]), "current_designation": role, "skills": skills})
	else:
		org, city, cur = rnd.choice(orgs)
		values.update({"organization": org, "company_location": city, "job_title": rnd.choice(["HR Manager", "Director", "Admin Head", "CEO"])})
		if cat == P.EMPLOYER:
			values.update({"positions_required": rnd.randint(1, 12), "payment_model": rnd.choice(["Percentage of annual CTC", "Fixed fee per position"]),
			               "job_requirements_summary": ", ".join(sorted({rnd.choice(ROLES)[0] for _ in range(2)})),
			               "fee_discussion": rnd.choice(["8.33% of annual CTC proposed", "Fixed fee per hire discussed", "Client asked for volume discount"])})
		else:
			values.update({"hr_service_category": rnd.choice(HR_SERVICES),
			               "commercial_discussion": rnd.choice(["Monthly retainer discussed", "Per-employee pricing shared", "Awaiting budget approval", "One-time project fee"])})
	if P.is_open(final) or final == "On Hold":
		values["next_follow_up"] = add_days(today, rnd.randint(-6, 8))
		values["remarks"] = rnd.choice(["Call back after 6 pm", "Asked for details on WhatsApp", "Waiting for documents", "Interested, follow up", ""])
	lead = frappe.get_doc(values)
	lead.flags.skip_mis_history = True
	lead.flags.ignore_permissions = True
	lead.insert()

	prev = None
	for status, at in path:
		add_history(lead, prev, status, comments="DEMO stage change", changed_on=at, changed_by=owner)
		prev = status
	created = path[0][1]
	last_at = path[-1][1]
	upd = {"status_changed_on": last_at, "creation": created, "modified": max(last_at, created)}
	if len(path) > 1:
		upd["last_contacted_on"] = last_at
	if cat == P.EMPLOYER and final == P.WON[cat]:
		upd["joining_confirmed_on"] = last_at.date()
	frappe.db.set_value("CRM Lead", lead.name, upd, update_modified=False)
	lead.update(upd)
	lead._path = path
	return lead


def _requirements(rnd, leads, today):
	reqs = []
	for l in leads:
		if l.lead_category != P.EMPLOYER:
			continue
		reached = [s for s, _d in l._path]
		if "Requirement Received" not in reached:
			continue
		at = dict(l._path)["Requirement Received"]
		for _ in range(rnd.choice([1, 1, 2, 3])):
			role, skills = rnd.choice(ROLES)
			r = frappe.get_doc({
				"doctype": "Meptor Job Requirement", "position": role, "employer_lead": l.name, "organization": l.organization,
				"received_on": at.date(), "no_of_positions": rnd.randint(1, 6), "recruiter": l.lead_owner,
				"work_location": l.company_location, "skills_required": skills, "experience_required": f"{rnd.randint(1, 5)}+ years",
				"fee_model": l.payment_model, "fee_value": "8.33% of annual CTC" if "Percentage" in (l.payment_model or "") else "INR 25,000 per hire",
				"status": "Open" if P.is_open(l.status) else ("Filled" if l.status == P.WON[P.EMPLOYER] else "On Hold"), "is_demo": 1,
			}).insert(ignore_permissions=True)
			frappe.db.set_value("Meptor Job Requirement", r.name, "modified", at + timedelta(days=rnd.randint(0, 20)), update_modified=False)
			reqs.append(r)
	return reqs


def _link_candidates(rnd, leads, reqs):
	if not reqs:
		return
	for l in leads:
		top = max(P.rank(l.lead_category, s) for s, _d in l._path)
		if l.lead_category == P.CANDIDATE and top >= P.rank_of(P.CANDIDATE, "Suitable for Vacancy"):
			frappe.db.set_value("CRM Lead", l.name, "job_requirement", rnd.choice(reqs).name, update_modified=False)
	for r in reqs:
		joined = frappe.db.count("CRM Lead", {"job_requirement": r.name, "status": "Joined"})
		frappe.db.set_value("Meptor Job Requirement", r.name, "positions_filled", joined, update_modified=False)


# ------------------------------------------------------------------------------ income & targets
def _entry(rnd, values, invoice_at, today, pay_ratio):
	doc = frappe.get_doc({"doctype": "Meptor Income Entry", "is_demo": 1, **values})
	if invoice_at and invoice_at <= today:
		doc.invoice_date = invoice_at
		doc.invoice_no = f"DEMO-INV-{rnd.randint(1000, 9999)}"
		doc.due_date = add_days(invoice_at, 15)
		paid_at = add_days(invoice_at, rnd.randint(0, 25))
		if pay_ratio and getdate(paid_at) <= today:
			amt = round(doc.invoiced_amount * pay_ratio, 0)
			doc.append("payments", {"payment_date": paid_at, "amount": amt, "mode": rnd.choice(["Bank Transfer", "UPI", "Cheque"]),
			                        "reference": f"DEMO-UTR-{rnd.randint(10**6, 10**7)}"})
	else:
		doc.invoiced_amount = 0
	doc.flags.ignore_permissions = True
	doc.insert()


def _income(rnd, leads, reqs, today):
	for l in leads:
		path = dict(l._path)
		if l.lead_category == P.CANDIDATE and "Registered" in path and rnd.random() < 0.55:
			at = path["Registered"].date()
			_entry(rnd, {"income_stream": "Candidate", "lead": l.name, "client_name": l.lead_name, "currency": "INR",
			             "invoiced_amount": rnd.choice([1500, 2000, 2500]), "owner_user": l.lead_owner,
			             "description": "DEMO candidate registration / service fee"}, at, today, 1.0)
		if l.lead_category == P.EMPLOYER and "Proposal Sent" in path:
			cur = "AED" if l.company_location in GCC else "INR"
			base = rnd.choice([30000, 45000, 60000, 90000]) if cur == "INR" else rnd.choice([3000, 4500, 6000])
			values = {"income_stream": "Employer", "lead": l.name, "client_name": l.organization, "organization": l.organization,
			          "currency": cur, "owner_user": l.lead_owner, "proposed_amount": base * 1.2, "proposal_date": path["Proposal Sent"].date(),
			          "description": "DEMO placement fee"}
			if "Agreement Signed" in path:
				values.update({"expected_amount": base, "expected_date": add_days(path["Agreement Signed"].date(), 30)})
			inv = path.get("Placement") or path.get("Joining Confirmed")
			if inv:
				values["invoiced_amount"] = base
			_entry(rnd, values, inv.date() if inv else None, today, rnd.choice([1.0, 1.0, 0.5, 0]) if inv else 0)
		if l.lead_category == P.HR_SERVICE and "Proposal Sent" in path:
			base = rnd.choice([25000, 40000, 75000, 120000])
			values = {"income_stream": "HR Services", "lead": l.name, "client_name": l.organization, "organization": l.organization,
			          "hr_service_category": l.hr_service_category, "currency": "INR", "owner_user": l.lead_owner,
			          "proposed_amount": base, "proposal_date": path["Proposal Sent"].date(),
			          "consultant_budget_estimate": round(base * 0.3), "budget_basis_note": "DEMO: 30% of fee assumed (basis not confirmed)",
			          "description": "DEMO HR service engagement"}
			if "Agreement Signed" in path:
				values.update({"expected_amount": base, "expected_date": add_days(path["Agreement Signed"].date(), 20)})
			inv = path.get("Converted") or path.get("Follow-up")
			if inv:
				values["invoiced_amount"] = base
				values["consultant_feedback"] = rnd.choice(["Client needs faster turnaround on payroll queries.",
				                                            "Scope grew after kickoff – revise estimate template.",
				                                            "Smooth delivery; client open to training add-on."])
				values["improvement_suggestions"] = rnd.choice(["Standard SOW for payroll clients.", "Weekly status call with client HR.", ""])
			_entry(rnd, values, inv.date() if inv else None, today, rnd.choice([1.0, 0.5, 0]) if inv else 0)


def _targets(rnd, start, today):
	m = get_first_day(start)
	while getdate(m) <= today:
		for stream, amt, cur in (("Candidate", 40000, "INR"), ("Employer", 250000, "INR"), ("Employer", 15000, "AED"), ("HR Services", 200000, "INR")):
			doc = {"doctype": "Meptor Income Target", "target_month": m, "income_stream": stream, "currency": cur,
			       "target_amount": amt, "is_demo": 1}
			if rnd.random() < 0.5:
				doc["reason_for_shortfall"] = rnd.choice(["DEMO: Two employer agreements slipped to next month.",
				                                          "DEMO: Candidate walk-ins lower during festival season.",
				                                          "DEMO: Meta campaign paused for 6 days (creative review)."])
				doc["suggestions"] = rnd.choice(["DEMO: Weekly pipeline review with BD team.", "DEMO: Increase Google budget for GCC nursing.",
				                                 "DEMO: Offer milestone-based payment model to SMEs."])
			frappe.get_doc(doc).insert(ignore_permissions=True)
		m = add_months(m, 1)


def _settings():
	s = frappe.get_single("Meptor MIS Settings")
	s.default_data_set = "Demo"
	if not any(r.from_currency == "AED" for r in s.exchange_rates):
		s.append("exchange_rates", {"from_currency": "AED", "to_currency": "INR", "rate": 22.7, "effective_from": "2026-01-01"})
	s.flags.ignore_permissions = True
	s.save()


def _reviews(today):
	from meptor_mis.mis import periods, review

	frm, _to = periods.week_range(add_days(periods.week_range(today)[0], -1))
	name = review.create_review("Weekly", frm, None, "Demo")
	frappe.db.set_value("Meptor MIS Review", name, {
		"recruitment_shortfall_reasons": "DEMO: Employer collections below plan; two placements awaiting joining.",
		"recruitment_suggestions": "DEMO: Daily follow-up call list for Interview stage candidates.",
		"consultant_feedback": "DEMO: Payroll clients want a fixed monthly reporting calendar.",
		"recommendations": "DEMO: Shift 10% of Meta budget to the Google GCC nursing campaign."})
	month = add_months(get_first_day(today), -1)
	name = review.create_review("Monthly", month, None, "Demo")
	frappe.db.set_value("Meptor MIS Review", name, {
		"recommendations": "DEMO: Introduce a 48-hour first-contact SLA for all ad leads.",
		"improvements_needed": "DEMO: Overdue follow-ups concentrated with two owners – rebalance workload.",
		"hr_improvement_suggestions": "DEMO: Package onboarding + payroll for SME clients."})


# ------------------------------------------------------------------------------ cleanup
def remove_demo():
	leads = frappe.get_all("CRM Lead", filters={"is_demo": 1}, pluck="name")
	for dt, f in (("Meptor Income Entry", {"is_demo": 1}), ("Meptor Income Target", {"is_demo": 1}),
	              ("Meptor MIS Review", {"data_set": "Demo"}), ("Meptor Job Requirement", {"is_demo": 1})):
		for n in frappe.get_all(dt, filters=f, pluck="name"):
			frappe.delete_doc(dt, n, force=True, ignore_permissions=True)
	if leads:
		frappe.db.delete("Meptor Stage History", {"lead": ["in", leads]})
		frappe.db.delete("CRM Task", {"reference_doctype": "CRM Lead", "reference_docname": ["in", leads]})
		frappe.db.delete("ToDo", {"reference_type": "CRM Lead", "reference_name": ["in", leads]})
		frappe.db.delete("FCRM Note", {"reference_doctype": "CRM Lead", "reference_docname": ["in", leads]})
		for n in leads:
			frappe.delete_doc("CRM Lead", n, force=True, ignore_permissions=True)
	for n in frappe.get_all("Meptor Campaign", filters={"is_demo": 1}, pluck="name"):
		frappe.delete_doc("Meptor Campaign", n, force=True, ignore_permissions=True)
	for n in frappe.get_all("CRM Organization", filters={"organization_name": ["like", f"{PREFIX} %"]}, pluck="name"):
		frappe.delete_doc("CRM Organization", n, force=True, ignore_permissions=True)
	for email, *_x in STAFF:
		if frappe.db.exists("User", email):
			frappe.db.set_value("User", email, "enabled", 0)
	frappe.db.set_single_value("Meptor MIS Settings", "default_data_set", "Live")
	frappe.db.commit()
	print(f"Removed DEMO data ({len(leads)} leads). Demo users disabled.")
