"""FICTIONAL demo data for a Meptor demo site. Every person, client, phone number and email here is invented.
Emails use the reserved `.example` domain and phone numbers use an invalid 00000 prefix.
Run:  bench --site <site> execute meptor_recruitment.demo.create_demo
Never run on a production site."""

import random
from datetime import datetime, time, timedelta

import frappe
from frappe.utils import add_days, add_months, flt, get_first_day, get_last_day, getdate, nowdate

COMPANY = "Meptor Consultancy Pvt Ltd"
ABBR = "MCPL"
PASSWORD = "MeptorDemo@2026"
DOMAIN = "meptor-demo.example"
TODAY = getdate(nowdate())
rng = random.Random(2026)

# ------------------------------------------------------------------ people (all fictional)
STAFF = [
	# key, first, last, gender, designation, department, roles, monthly gross, doj
	("deepa", "Deepa", "Varghese", "Female", "Recruitment Lead", "Human Resources",
	 ["Recruitment Lead", "Interviewer", "HR User", "Employee"], 78000, "2022-06-01"),
	("anjali", "Anjali", "Menon", "Female", "Recruiter", "Human Resources", ["Recruiter", "Employee"], 32000, "2023-08-16"),
	("rahul", "Rahul", "Nair", "Male", "Recruiter", "Human Resources", ["Recruiter", "Employee"], 30000, "2024-01-10"),
	("arun", "Arun", "Pillai", "Male", "Director", "Management", ["Management", "Employee"], 150000, "2021-04-01"),
	("neha", "Neha", "Joseph", "Female", "HR & Payroll Executive", "Human Resources",
	 ["HR Manager", "HR User", "Employee"], 36000, "2023-03-01"),
	("fathima", "Fathima", "Rasheed", "Female", "Accounts Executive", "Accounts",
	 ["Accounts User", "Employee"], 28000, "2024-07-01"),
	("vishnu", "Vishnu", "Prasad", "Male", "Office Administrator", "Operations", ["Employee"], 19500, "2025-02-03"),
	("sneha", "Sneha", "Thomas", "Female", "Training Coordinator", "Human Resources", ["Employee"], 26000, "2024-11-18"),
]

CLIENTS = [
	# name, territory, country, recruiter key, industry
	("Malabar Fresh Mart Pvt Ltd (Demo)", "India", "India", "anjali", "Retail"),
	("Periyar Precision Polymers (Demo)", "India", "India", "rahul", "Manufacturing"),
	("Lakeshore Multispeciality Clinic (Demo)", "India", "India", "anjali", "Healthcare"),
	("Technopark Codeworks LLP (Demo)", "India", "India", "rahul", "Information Technology"),
	("Gulf Horizon Trading LLC (Demo)", "United Arab Emirates", "United Arab Emirates", "anjali", "Trading"),
	("Najd Facility Services Co. (Demo)", "Saudi Arabia", "Saudi Arabia", "rahul", "Facility Management"),
]

OPENINGS = [
	# client idx, title, designation, vacancies, currency, low, high (monthly), fee %, posted days ago, open?, skills
	(0, "Store Manager – Kochi", "Store Manager", 2, "INR", 35000, 45000, 8.33, 95, True, "Retail operations, P&L, team handling, inventory"),
	(0, "Cashier – Kochi", "Cashier", 5, "INR", 15000, 18000, 8.33, 70, True, "POS billing, cash handling, customer service"),
	(1, "Production Supervisor – Aluva", "Production Supervisor", 2, "INR", 30000, 40000, 8.33, 110, False, "Injection moulding, shift planning, 5S, safety"),
	(1, "Quality Inspector – Aluva", "Quality Inspector", 3, "INR", 22000, 28000, 8.33, 60, True, "QC inspection, ISO 9001, measuring instruments"),
	(2, "Staff Nurse – Kochi", "Staff Nurse", 6, "INR", 22000, 30000, 8.33, 120, True, "BSc Nursing, KNC registration, ICU/ward care"),
	(2, "Front Office Executive – Kochi", "Front Office Executive", 2, "INR", 16000, 20000, 8.33, 45, True, "Patient registration, billing software, Malayalam/English"),
	(3, "Senior Python Developer – Trivandrum", "Senior Python Developer", 3, "INR", 90000, 140000, 10, 100, True, "Python, Django/FastAPI, PostgreSQL, AWS"),
	(3, "QA Engineer – Trivandrum", "QA Engineer", 2, "INR", 50000, 75000, 10, 80, True, "Selenium, Playwright, API testing, CI"),
	(4, "Sales Executive – Dubai", "Sales Executive", 3, "AED", 6000, 9000, 12, 90, True, "B2B sales, UAE driving licence, FMCG trading"),
	(4, "Logistics Coordinator – Jebel Ali", "Logistics Coordinator", 1, "AED", 7000, 10000, 12, 130, False, "Freight forwarding, customs docs, WMS"),
	(5, "Facility Supervisor – Riyadh", "Facility Supervisor", 2, "SAR", 6000, 8000, 12, 75, True, "Soft & hard FM, team supervision, HSE"),
	(5, "HVAC Technician – Riyadh", "HVAC Technician", 4, "SAR", 3500, 5000, 12, 55, True, "Chillers, split/VRF systems, ITI/diploma"),
]
TO_INR = {"INR": 1, "AED": 23, "SAR": 22}  # rough demo conversion for fee calculation only

FIRST = ["Aditya", "Akhil", "Amal", "Anagha", "Ancy", "Anoop", "Aparna", "Arjun", "Athira", "Basil", "Bincy", "Dhanya",
         "Divya", "Ebin", "Fahad", "Gokul", "Hari", "Irfan", "Jasmine", "Jithu", "Kavya", "Keerthi", "Lijo", "Manu",
         "Meera", "Midhun", "Nandana", "Nikhil", "Nithya", "Pranav", "Reshma", "Riya", "Rohith", "Safiya", "Sajan",
         "Sandeep", "Shilpa", "Sreya", "Sruthi", "Sujith", "Tessa", "Vineeth", "Vismaya", "Yadu", "Zainab"]
LAST = ["Abraham", "Babu", "Chacko", "Das", "George", "Haneef", "Iyer", "Jacob", "Kumar", "Krishnan", "Mathew",
        "Mohan", "Nambiar", "Panicker", "Paul", "Raj", "Ravi", "Salim", "Sebastian", "Sunil", "Unni", "Varma", "Xavier"]
CITIES = ["Kochi", "Thrissur", "Kozhikode", "Thiruvananthapuram", "Kottayam", "Kollam", "Kannur", "Palakkad", "Alappuzha", "Malappuram"]

# stage plan per opening: how many candidates end at each stage
STAGE_STATUS = {
	"Sourced": "Open", "Screened": "Replied", "Submitted to Client": "Shortlisted", "Client Interview": "Shortlisted",
	"Offered": "Shortlisted", "Offer Accepted": "Accepted", "Joined": "Accepted", "Backed Out": "Rejected",
	"Rejected by Client": "Rejected", "On Hold": "Hold",
}


def user_email(key):
	return f"{key}@{DOMAIN}"


def as_user(key):
	return user_email(key)


# ------------------------------------------------------------------ entry point
def create_demo():
	if frappe.db.exists("Customer", CLIENTS[0][0]):
		print("Demo data already present – skipping.")
		return
	frappe.flags.mute_emails = True
	frappe.set_user("Administrator")
	setup_masters()
	users = create_users()
	employees = create_hr(users)
	create_recruitment(employees)
	frappe.db.commit()
	print("Recruitment + HR demo data created.")


# ------------------------------------------------------------------ masters
def ensure(doctype, name, values):
	if not frappe.db.exists(doctype, name):
		frappe.get_doc({"doctype": doctype, **values}).insert(ignore_permissions=True)
	return name


def setup_masters():
	for t in ["United Arab Emirates", "Saudi Arabia"]:
		ensure("Territory", t, {"territory_name": t, "parent_territory": "All Territories"})
	for d in {s[4] for s in STAFF} | {o[2] for o in OPENINGS}:
		ensure("Designation", d, {"designation_name": d})
	for ind in {c[4] for c in CLIENTS}:
		ensure("Industry Type", ind, {"industry": ind})
	for src in ["LinkedIn", "Job Portal", "CV Database", "WhatsApp Referral"]:
		ensure("Job Applicant Source", src, {"source_name": src})
	skills = ["Communication", "Domain Knowledge", "Technical Skills", "Customer Orientation", "Problem Solving", "Attitude & Culture Fit"]
	for s in skills:
		ensure("Skill", s, {"skill_name": s})
	for name, sk in [
		("Meptor HR Screening", ["Communication", "Attitude & Culture Fit", "Domain Knowledge"]),
		("Client Technical Round", ["Technical Skills", "Domain Knowledge", "Problem Solving"]),
		("Client Final Round", ["Communication", "Customer Orientation", "Attitude & Culture Fit"]),
	]:
		ensure("Interview Type", name, {"interview_type_name": name, "name": name, "expected_average_rating": 0.6,
		                                "expected_skill_set": [{"skill": s} for s in sk]})
	frappe.db.commit()


# ------------------------------------------------------------------ users
def create_users():
	admin = "admin@meptor-demo.example"
	if frappe.db.exists("User", admin):
		u = frappe.get_doc("User", admin)
		u.add_roles("HR Manager", "HR User", "Recruitment Lead", "Management", "Interviewer", "Accounts Manager", "Accounts User")
	users = {}
	for key, first, last, gender, *_rest in STAFF:
		roles = _rest[2]
		email = user_email(key)
		if not frappe.db.exists("User", email):
			u = frappe.get_doc({"doctype": "User", "email": email, "first_name": first, "last_name": last,
			                    "gender": gender, "send_welcome_email": 0, "user_type": "System User",
			                    "new_password": PASSWORD})
			u.flags.no_welcome_mail = True
			u.insert(ignore_permissions=True)
			u.add_roles(*roles)
		users[key] = email
	frappe.db.commit()
	return users


# ------------------------------------------------------------------ HR: holiday list, employees, leave
def create_hr(users):
	hl = "Kerala Office 2026-27 (Demo)"
	if not frappe.db.exists("Holiday List", hl):
		h = frappe.get_doc({"doctype": "Holiday List", "holiday_list_name": hl,
		                    "from_date": "2026-04-01", "to_date": "2027-03-31", "weekly_off": "Sunday"})
		h.get_weekly_off_dates()
		for d, desc in [("2026-08-15", "Independence Day"), ("2026-10-02", "Gandhi Jayanti"),
		                ("2026-12-25", "Christmas"), ("2027-01-26", "Republic Day"), ("2026-05-01", "May Day")]:
			if not any(str(x.holiday_date) == d for x in h.holidays):
				h.append("holidays", {"holiday_date": d, "description": desc})
		h.insert(ignore_permissions=True)
	frappe.db.set_value("Company", COMPANY, "default_holiday_list", hl)

	employees = {}
	for key, first, last, gender, desig, dept, roles, gross, doj in STAFF:
		existing = frappe.db.get_value("Employee", {"user_id": users[key]})
		if existing:
			employees[key] = existing
			continue
		e = frappe.get_doc({
			"doctype": "Employee", "first_name": first, "last_name": last, "gender": gender,
			"date_of_birth": f"{rng.randint(1982, 2001)}-{rng.randint(1, 12):02d}-{rng.randint(1, 28):02d}",
			"date_of_joining": doj, "company": COMPANY, "status": "Active",
			"designation": desig, "department": f"{dept} - {ABBR}", "user_id": users[key],
			"create_user_permission": 0, "holiday_list": hl,
			"cell_number": f"+91 00000 {rng.randint(10000, 99999)}", "company_email": users[key],
			"prefered_contact_email": "Company Email", "salary_mode": "Bank", "bank_name": "Demo Bank",
			"bank_ac_no": f"000000{rng.randint(1000000, 9999999)}", "ifsc_code": "DEMO0000001",
			"ctc": gross * 12, "salary_currency": "INR",
		})
		e.insert(ignore_permissions=True)
		employees[key] = e.name
	# reporting lines
	for key in ["anjali", "rahul", "sneha"]:
		frappe.db.set_value("Employee", employees[key], {"reports_to": employees["deepa"], "leave_approver": users["deepa"]})
	for key in ["deepa", "neha", "fathima", "vishnu"]:
		frappe.db.set_value("Employee", employees[key], {"reports_to": employees["arun"], "leave_approver": users["arun"]})
	frappe.db.commit()
	create_leave(employees, users)
	return employees


def create_leave(employees, users):
	types = [lt for lt in ["Casual Leave", "Sick Leave", "Privilege Leave"] if frappe.db.exists("Leave Type", lt)]
	if not types:
		frappe.get_doc({"doctype": "Leave Type", "leave_type_name": "Casual Leave", "max_leaves_allowed": 12}).insert(ignore_permissions=True)
		types = ["Casual Leave"]
	alloc = {"Casual Leave": 12, "Sick Leave": 12, "Privilege Leave": 15}
	for key, emp in employees.items():
		for lt in types:
			if frappe.db.exists("Leave Allocation", {"employee": emp, "leave_type": lt, "docstatus": 1}):
				continue
			a = frappe.get_doc({"doctype": "Leave Allocation", "employee": emp, "leave_type": lt,
			                    "from_date": "2026-04-01", "to_date": "2027-03-31",
			                    "new_leaves_allocated": alloc.get(lt, 10)})
			a.insert(ignore_permissions=True)
			a.submit()
	# a few leave applications (approved + one open)
	samples = [("anjali", types[0], "2026-10-12", "2026-10-13", "Approved", "Family function"),
	           ("rahul", types[-1], "2026-09-21", "2026-09-23", "Approved", "Travel to hometown"),
	           ("sneha", types[0], "2026-11-23", "2026-11-23", "Open", "Personal work")]
	for key, lt, f, t, status, reason in samples:
		la = frappe.get_doc({"doctype": "Leave Application", "employee": employees[key], "leave_type": lt,
		                     "from_date": f, "to_date": t, "status": status, "description": reason,
		                     "leave_approver": frappe.db.get_value("Employee", employees[key], "leave_approver"),
		                     "posting_date": add_days(getdate(f), -7), "follow_via_email": 0})
		la.insert(ignore_permissions=True)
		if status == "Approved":
			la.submit()
	frappe.db.commit()


# ------------------------------------------------------------------ recruitment
def backdate(doctype, name, dt):
	frappe.db.set_value(doctype, name, {"creation": dt, "modified": dt}, update_modified=False)


def to_dt(d, hour=10):
	return datetime.combine(getdate(d), time(hour, rng.randint(0, 59)))


def minimal_pdf(lines):
	"""Very small valid one-page PDF (Helvetica text) for demo CVs."""
	text = "BT /F1 12 Tf 50 780 Td 16 TL " + " ".join(
		"(" + ln.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)") + ") '" for ln in lines
	) + " ET"
	text = text.encode("latin-1", "replace")
	objs = [
		b"<< /Type /Catalog /Pages 2 0 R >>",
		b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
		b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
		b"<< /Length " + str(len(text)).encode() + b" >>\nstream\n" + text + b"\nendstream",
		b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
	]
	out, offsets = bytearray(b"%PDF-1.4\n"), []
	for i, o in enumerate(objs, 1):
		offsets.append(len(out))
		out += f"{i} 0 obj\n".encode() + o + b"\nendobj\n"
	xref = len(out)
	out += f"xref\n0 {len(objs) + 1}\n0000000000 65535 f \n".encode()
	for off in offsets:
		out += f"{off:010d} 00000 n \n".encode()
	out += f"trailer\n<< /Size {len(objs) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF".encode()
	return bytes(out)


def stage_plan(open_flag, vacancies):
	"""Return a list of final stages for the candidates of one opening."""
	if not open_flag:  # closed opening: filled
		plan = ["Joined"] * vacancies + ["Rejected by Client"] * 2 + ["Backed Out"] + ["Screened"] * 2 + ["Sourced"]
	else:
		joined = max(0, vacancies // 2 - (0 if vacancies > 2 else 1))
		plan = (["Joined"] * joined + ["Offer Accepted"] * (1 if vacancies > 1 else 0) + ["Offered"]
		        + ["Client Interview"] * 2 + ["Submitted to Client"] * 2 + ["Rejected by Client"]
		        + ["Screened"] + ["Sourced"] * 2 + (["On Hold"] if vacancies > 3 else []))
	return plan


def create_recruitment(employees):
	deepa_user, deepa_emp = user_email("deepa"), employees["deepa"]
	rec_user = {"anjali": user_email("anjali"), "rahul": user_email("rahul")}

	# clients + user permissions
	for name, territory, country, rec, industry in CLIENTS:
		if not frappe.db.exists("Customer", name):
			frappe.get_doc({"doctype": "Customer", "customer_name": name, "customer_type": "Company",
			                "customer_group": "Commercial", "territory": territory, "industry": industry,
			                "default_currency": "INR", "account_manager": rec_user[rec],
			                "customer_details": "FICTIONAL demo client"}).insert(ignore_permissions=True)
		if not frappe.db.exists("User Permission", {"user": rec_user[rec], "allow": "Customer", "for_value": name}):
			frappe.get_doc({"doctype": "User Permission", "user": rec_user[rec], "allow": "Customer",
			                "for_value": name, "apply_to_all_doctypes": 1}).insert(ignore_permissions=True)

	used_emails = set()
	sources = ["LinkedIn", "Job Portal", "CV Database", "WhatsApp Referral", "Website Listing", "Walk In", "Campaign"]
	interviewer_slot = {}

	for ci, title, desig, vac, cur, low, high, fee, ago, open_flag, skills in OPENINGS:
		client, _t, country, rec, _ind = CLIENTS[ci]
		recruiter = rec_user[rec]
		posted = add_days(TODAY, -ago)

		jr = frappe.get_doc({
			"doctype": "Job Requisition", "designation": desig, "department": f"Human Resources - {ABBR}",
			"no_of_positions": vac, "expected_compensation": (low + high) / 2 * TO_INR[cur], "company": COMPANY,
			"client": client, "status": "Filled" if not open_flag else "Open & Approved",
			"requested_by": deepa_emp, "posting_date": add_days(posted, -3), "expected_by": add_days(posted, 45),
			"description": f"<p>Client requirement from <b>{client}</b>: {vac} × {desig}.</p><p>Key skills: {skills}</p>",
			"reason_for_requesting": "Client mandate (demo)",
		})
		jr.insert(ignore_permissions=True)
		backdate("Job Requisition", jr.name, to_dt(add_days(posted, -3)))

		jo = frappe.get_doc({
			"doctype": "Job Opening", "job_title": title, "designation": desig, "company": COMPANY,
			"client": client, "recruiter": recruiter, "placement_fee_percent": fee, "work_country": country,
			"status": "Open", "posted_on": to_dt(posted, 9), "closes_on": add_days(TODAY, 30),
			"planned_vacancies": vac, "job_requisition": jr.name, "currency": cur, "lower_range": low,
			"upper_range": high, "salary_per": "Month", "publish_salary_range": 1, "publish": 1 if open_flag else 0,
			"employment_type": "Full-time" if frappe.db.exists("Employment Type", "Full-time") else None,
			"description": (f"<p><b>{title}</b> for a {_ind.lower()} client of Meptor (fictional demo opening).</p>"
			                f"<p><b>Skills:</b> {skills}</p><p><b>Positions:</b> {vac}</p>"),
		})
		jo.insert(ignore_permissions=True)
		backdate("Job Opening", jo.name, to_dt(posted, 9))

		plan = stage_plan(open_flag, vac)
		rng.shuffle(plan)
		joined_dates = []
		for stage in plan:
			first, last = rng.choice(FIRST), rng.choice(LAST)
			email = f"{first}.{last}".lower()
			n = 1
			while f"{email}{n}@example.com" in used_emails:
				n += 1
			email = f"{email}{n}@example.com"
			used_emails.add(email)
			created = add_days(posted, rng.randint(1, max(2, min(ago - 5, 40))))
			city = rng.choice(CITIES)
			exp = round(rng.uniform(1, 12), 1)
			ja = frappe.get_doc({
				"doctype": "Job Applicant", "applicant_name": f"{first} {last}", "email_id": email,
				"phone_number": f"+91 00000 {rng.randint(10000, 99999)}", "job_title": jo.name, "country": "India",
				"status": STAGE_STATUS[stage], "client_stage": stage, "recruiter": recruiter,
				"source": rng.choice(sources), "applicant_rating": rng.choice([0.4, 0.6, 0.6, 0.8, 0.8, 1.0]),
				"total_experience": exp, "current_employer": "Previous employer (demo)",
				"current_ctc": round((low * 0.85) * 12 * TO_INR[cur], -3), "notice_period_days": rng.choice([0, 15, 30, 60, 90]),
				"current_location": city, "key_skills": skills, "currency": cur,
				"lower_range": low, "upper_range": high,
			})
			ja.insert(ignore_permissions=True)
			backdate("Job Applicant", ja.name, to_dt(created))
			attach_cv(ja, first, last, desig, exp, city, skills)
			if stage in {"Client Interview", "Offered", "Offer Accepted", "Joined", "Backed Out", "Rejected by Client"}:
				iv_date = add_days(created, rng.randint(5, 12))
				if stage == "Client Interview":
					iv_date = add_days(TODAY, rng.choice([-2, 1, 2, 3, 5]))
				iv_date = min(getdate(iv_date), add_days(TODAY, 6))
				result = None if stage == "Client Interview" else ("Rejected" if stage == "Rejected by Client" else "Cleared")
				create_interview(ja, iv_date, result, deepa_user, interviewer_slot)
			if stage in {"Offered", "Offer Accepted", "Joined", "Backed Out"}:
				offer_date = add_days(created, rng.randint(14, 20))
				if getdate(offer_date) > TODAY:
					offer_date = TODAY
				create_offer_and_placement(ja, jo, stage, offer_date, low, high, cur, recruiter, joined_dates)

		if not open_flag:
			close_date = max(joined_dates) if joined_dates else add_days(TODAY, -10)
			frappe.db.set_value("Job Opening", jo.name, {"status": "Closed", "closed_on": close_date})
	frappe.db.commit()
	raise_invoices()


def attach_cv(ja, first, last, desig, exp, city, skills):
	content = minimal_pdf([
		f"{first} {last} - Curriculum Vitae",
		"FICTIONAL CANDIDATE - DEMO DATA ONLY",
		"",
		f"Target role: {desig}",
		f"Experience: {exp} years",
		f"Location: {city}, Kerala",
		f"Key skills: {skills}",
		"Education: Graduate (demo)",
	])
	f = frappe.get_doc({"doctype": "File", "file_name": f"CV-{first}-{last}.pdf".replace(" ", "-"),
	                    "attached_to_doctype": "Job Applicant", "attached_to_name": ja.name,
	                    "attached_to_field": "resume_attachment", "is_private": 1, "content": content})
	f.insert(ignore_permissions=True)
	frappe.db.set_value("Job Applicant", ja.name, "resume_attachment", f.file_url, update_modified=False)


def create_interview(ja, iv_date, result, interviewer, slot):
	day = str(getdate(iv_date))
	n = slot.setdefault(day, 0)
	slot[day] = n + 1
	hour, minute = 9 + n // 2, 0 if n % 2 == 0 else 30  # 30-minute slots from 09:00, unique per day
	start, end = time(hour, minute), time(hour, minute + 25)
	iv = frappe.get_doc({
		"doctype": "Interview", "interview_type": "Client Technical Round", "job_applicant": ja.name,
		"scheduled_on": iv_date, "from_time": start, "to_time": end, "status": "Pending",
		"interview_details": [{"interviewer": interviewer}],
	})
	iv.flags.ignore_validate = False
	iv.insert(ignore_permissions=True)
	backdate("Interview", iv.name, to_dt(add_days(iv_date, -4)))
	if not result or getdate(iv_date) > TODAY:
		return
	frappe.set_user(interviewer)
	try:
		skills = [s.skill for s in frappe.get_doc("Interview Type", "Client Technical Round").expected_skill_set]
		good = result == "Cleared"
		fb = frappe.get_doc({
			"doctype": "Interview Feedback", "interview": iv.name, "interview_type": "Client Technical Round",
			"job_applicant": ja.name, "interviewer": interviewer, "result": result,
			"skill_assessment": [{"skill": s, "rating": rng.choice([0.6, 0.8, 1.0] if good else [0.2, 0.4, 0.6])} for s in skills],
			"feedback": "Client panel feedback (demo): " + ("strong fit, recommended." if good else "does not meet the client's bar."),
		})
		fb.insert(ignore_permissions=True)
		fb.submit()
	finally:
		frappe.set_user("Administrator")
	iv.reload()
	iv.status = result
	iv.interview_summary = "Demo interview outcome: " + result
	iv.save(ignore_permissions=True)
	iv.submit()


def create_offer_and_placement(ja, jo, stage, offer_date, low, high, cur, recruiter, joined_dates):
	offer_status = {"Offered": "Awaiting Response", "Offer Accepted": "Accepted", "Joined": "Accepted", "Backed Out": "Rejected"}[stage]
	ja_doc = frappe.get_doc("Job Applicant", ja.name)
	jof = frappe.get_doc({
		"doctype": "Job Offer", "job_applicant": ja.name, "applicant_name": ja_doc.applicant_name,
		"applicant_email": ja_doc.email_id, "offer_date": offer_date, "designation": jo.designation,
		"company": COMPANY, "status": offer_status,
	})
	jof.insert(ignore_permissions=True)
	if offer_status != "Awaiting Response":
		jof.submit()
	backdate("Job Offer", jof.name, to_dt(offer_date))
	# Job Offer changes the applicant status; keep the client stage we planned
	frappe.db.set_value("Job Applicant", ja.name, {"client_stage": stage, "status": STAGE_STATUS[stage]}, update_modified=False)
	if stage == "Offered":
		return

	monthly = rng.randint(int(low), int(high))
	joining = add_days(offer_date, rng.randint(15, 35))
	status = {"Offer Accepted": "Offer Accepted", "Joined": "Joined", "Backed Out": "Backed Out"}[stage]
	if stage == "Joined" and getdate(joining) > TODAY:
		joining = add_days(TODAY, -rng.randint(1, 5))
	if stage == "Offer Accepted" and getdate(joining) <= TODAY:
		joining = add_days(TODAY, rng.randint(5, 25))
	pl = frappe.get_doc({
		"doctype": "Placement", "job_applicant": ja.name, "job_offer": jof.name, "status": status,
		"recruiter": recruiter, "company": COMPANY, "offer_date": offer_date,
		"joining_date": joining if stage != "Backed Out" else None, "currency": "INR",
		"annual_ctc": monthly * 12 * TO_INR[cur], "guarantee_days": 90,
		"remarks": "Demo placement" + (" – candidate backed out before joining" if stage == "Backed Out" else ""),
	})
	pl.insert(ignore_permissions=True)
	backdate("Placement", pl.name, to_dt(offer_date, 16))
	if stage == "Joined":
		joined_dates.append(getdate(joining))


def raise_invoices():
	"""Invoice every joined placement; submit those older than 10 days; record payment for the oldest few."""
	from erpnext.accounts.doctype.payment_entry.payment_entry import get_payment_entry

	from meptor_recruitment.meptor_recruitment.doctype.placement.placement import make_sales_invoice

	joined = frappe.get_all("Placement", filters={"status": "Joined", "sales_invoice": ["is", "not set"]},
	                        fields=["name", "joining_date"], order_by="joining_date asc")
	paid = 0
	for p in joined:
		si_name = make_sales_invoice(p.name)
		if getdate(p.joining_date) <= add_days(TODAY, -10):
			si = frappe.get_doc("Sales Invoice", si_name)
			si.submit()
			if getdate(p.joining_date) <= add_days(TODAY, -45) and paid < 6:
				pe = get_payment_entry("Sales Invoice", si_name)
				pe.reference_no = f"NEFT-DEMO-{rng.randint(100000, 999999)}"
				pe.reference_date = add_days(p.joining_date, 25)
				pe.posting_date = add_days(p.joining_date, 25)
				pe.insert(ignore_permissions=True)
				pe.submit()
				paid += 1
	frappe.db.commit()
