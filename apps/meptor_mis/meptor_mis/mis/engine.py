"""Meptor MIS calculation engine.

Reporting rules (see docs/MIS-LOGIC.md):
* "Total enquiries" = leads whose Enquiry Date falls in the period.
* A pipeline milestone counts in the period in which the lead FIRST reached that stage or any later
  stage (from the append-only Meptor Stage History). Current status is never re-counted every period.
* Follow-up monitoring and the open pipeline are snapshots as of the period end (or today, if earlier).
* Money is always reported per currency. Currencies are combined only when MIS Settings holds an
  exchange rate for every currency involved.
"""

from collections import defaultdict
from datetime import datetime, time, timedelta

import frappe
from frappe import _
from frappe.utils import add_days, flt, get_datetime, getdate, now_datetime, nowdate

from meptor_mis import pipeline as P
from meptor_mis.mis import periods

C, E, H = P.CANDIDATE, P.EMPLOYER, P.HR_SERVICE
STREAMS = ("Candidate", "Employer", "HR Services")
LOST = [s for s, m in P.SIDE_STATUSES.items() if m["type"] == "Lost"]

LEAD_FIELDS = [
	"name", "lead_name", "lead_category", "source", "ad_platform", "status", "lead_owner", "organization",
	"company_location", "candidate_location", "hr_service_category", "campaign", "enquiry_date", "creation",
	"modified", "next_follow_up", "last_contacted_on", "status_changed_on", "lost_reason", "lost_notes",
	"positions_required", "consultation_status", "proposal_status", "agreement_status", "conversion_status",
	"follow_up_status", "remarks", "is_demo", "job_requirement", "commercial_discussion",
]


def demo_flag(data_set):
	return {"Live": 0, "Demo": 1}.get(data_set or "Live")


def default_data_set():
	return periods.settings().default_data_set or "Live"


def full_name(user):
	if not user:
		return _("(Unassigned)")
	return frappe.get_cached_value("User", user, "full_name") or user


def _d(v):
	return getdate(v) if v else None


class MISData:
	def __init__(self, data_set=None, owner=None, campaign=None):
		self.data_set = data_set or default_data_set()
		self.owner, self.campaign = owner, campaign
		self.s = periods.settings()
		demo = demo_flag(self.data_set)
		base = {} if demo is None else {"is_demo": demo}

		lf = dict(base)
		if owner:
			lf["lead_owner"] = owner
		if campaign:
			lf["campaign"] = campaign
		self.leads = frappe.get_all("CRM Lead", filters=lf, fields=LEAD_FIELDS, limit_page_length=0)
		for l in self.leads:
			l.platform = l.ad_platform or P.platform_of(l.source)
			l.enquiry_date = _d(l.enquiry_date) or _d(l.creation)
		self.by_name = {l.name: l for l in self.leads}

		self.first_reach = defaultdict(dict)  # lead -> {rank: datetime}
		self.entries = defaultdict(list)  # lead -> [(status, datetime)]
		hist = frappe.get_all(
			"Meptor Stage History", filters=base, fields=["lead", "to_status", "to_rank", "changed_on"],
			order_by="changed_on asc, creation asc", limit_page_length=0,
		)
		for h in hist:
			if h.lead not in self.by_name:
				continue
			fr = self.first_reach[h.lead]
			top = max(fr) if fr else 0
			if h.to_rank and h.to_rank > top:
				for r in range(top + 1, h.to_rank + 1):
					fr[r] = h.changed_on
			self.entries[h.lead].append((h.to_status, h.changed_on))

		self.tasks = [
			t for t in frappe.get_all(
				"CRM Task", filters={"reference_doctype": "CRM Lead"},
				fields=["name", "title", "status", "due_date", "assigned_to", "reference_docname"], limit_page_length=0,
			)
			if t.reference_docname in self.by_name
		]

		inf = dict(base)
		if owner:
			inf["owner_user"] = owner
		self.income = frappe.get_all(
			"Meptor Income Entry", filters=inf, limit_page_length=0,
			fields=["name", "income_stream", "client_name", "organization", "lead", "hr_service_category", "owner_user",
			        "currency", "proposed_amount", "proposal_date", "expected_amount", "expected_date", "invoiced_amount",
			        "invoice_date", "cancelled", "consultant_budget_estimate", "consultant_feedback", "improvement_suggestions"],
		)
		if campaign:
			self.income = [i for i in self.income if i.lead in self.by_name]
		self.payments = defaultdict(list)
		if self.income:
			for p in frappe.get_all(
				"Meptor Income Payment", filters={"parenttype": "Meptor Income Entry", "parent": ["in", [i.name for i in self.income]]},
				fields=["parent", "payment_date", "amount"], limit_page_length=0,
			):
				self.payments[p.parent].append(p)

		tf = dict(base)
		tf["assigned_to"] = owner if owner else ["is", "not set"]
		self.targets = frappe.get_all(
			"Meptor Income Target", filters=tf, limit_page_length=0,
			fields=["target_month", "income_stream", "currency", "target_amount", "reason_for_shortfall", "suggestions"],
		)
		self.requirements = frappe.get_all(
			"Meptor Job Requirement", filters=base, limit_page_length=0,
			fields=["name", "position", "employer_lead", "employer_name", "organization", "status", "no_of_positions",
			        "positions_filled", "recruiter", "modified", "received_on"],
		)
		self.campaigns = frappe.get_all(
			"Meptor Campaign", filters=base, limit_page_length=0,
			fields=["name", "platform", "lead_category", "currency", "spend", "budget", "status"],
		)

	# ------------------------------------------------------------------ lead counts
	def leads_of(self, category=None, platform=None, pred=None):
		return [
			l for l in self.leads
			if (not category or l.lead_category == category) and (not platform or l.platform == platform) and (not pred or pred(l))
		]

	def enquiries(self, frm, to, category=None, platform=None, pred=None):
		frm, to = getdate(frm), getdate(to)
		return [l for l in self.leads_of(category, platform, pred) if l.enquiry_date and frm <= l.enquiry_date <= to]

	def reached(self, frm, to, category, status, platform=None, pred=None):
		frm, to, r = getdate(frm), getdate(to), P.rank_of(category, status)
		out = []
		for l in self.leads_of(category, platform, pred):
			d = self.first_reach.get(l.name, {}).get(r)
			if d and frm <= getdate(d) <= to:
				out.append(l)
		return out

	def entered(self, frm, to, statuses, category=None, platform=None, pred=None):
		"""Leads that moved into one of `statuses` during the period."""
		frm, to = getdate(frm), getdate(to)
		out = []
		for l in self.leads_of(category, platform, pred):
			if any(s in statuses and frm <= getdate(d) <= to for s, d in self.entries.get(l.name, [])):
				out.append(l)
		return out

	def open_leads(self, category=None, platform=None, pred=None):
		return [l for l in self.leads_of(category, platform, pred) if P.is_open(l.status)]

	def followable_leads(self, category=None, platform=None, pred=None):
		return [l for l in self.leads_of(category, platform, pred) if P.is_followable(l.status)]

	# ------------------------------------------------------------------ follow-ups (snapshot)
	def followups(self, frm, to):
		frm, to = getdate(frm), getdate(to)
		ref = min(to, getdate(nowdate()))
		ref_end = datetime.combine(ref, time.max) if ref < getdate(nowdate()) else now_datetime()
		s = self.s
		open_ = self.open_leads()
		followable = self.followable_leads()

		def aged(statuses, days, category=None):
			cut = add_days(ref, -(days or 0))
			return [l for l in open_ if l.status in statuses and (not category or l.lead_category == category)
			        and l.status_changed_on and getdate(l.status_changed_on) <= getdate(cut)]

		stale_cut = getdate(add_days(ref, -(s.stale_after_days or 7)))
		other_tasks = [t for t in self.tasks if t.status not in ("Done", "Canceled") and not (t.title or "").startswith("Follow-up:")]
		return {
			"due": [l for l in followable if l.next_follow_up and frm <= getdate(l.next_follow_up) <= to],
			"overdue": [l for l in followable if l.next_follow_up and getdate(l.next_follow_up) < ref],
			"no_contact": [
				l for l in open_ if l.status == "New Enquiry" and not l.last_contacted_on
				and get_datetime(l.creation) <= ref_end - timedelta(hours=s.uncontacted_after_hours or 24)
			],
			"pending_proposals": aged(["Fee Discussion", "Payment Model Agreed", "Commercial Discussion"], s.proposal_pending_days),
			"pending_agreements": aged(["Proposal Sent"], s.proposal_pending_days),
			"interviews_awaiting": aged(["Interview"], s.interview_feedback_days, C),
			"stale_assignments": [l for l in aged(["Recruitment Active"], s.stale_after_days, E) if getdate(l.modified) <= stale_cut],
			"stale_requirements": [r for r in self.requirements if r.status == "Open" and getdate(r.modified) <= stale_cut],
			"tasks_due": [t for t in other_tasks if t.due_date and frm <= getdate(t.due_date) <= to],
			"tasks_overdue": [t for t in other_tasks if t.due_date and getdate(t.due_date) < ref],
		}

	# ------------------------------------------------------------------ money
	def currencies(self):
		cur = {i.currency for i in self.income} | {t.currency for t in self.targets}
		return sorted(c for c in cur if c) or [self.s.base_currency or "INR"]

	def _inc(self, stream=None, currency=None, pred=None):
		return [i for i in self.income if (not stream or i.income_stream == stream) and (not currency or i.currency == currency)
		        and (not pred or pred(i))]

	def collected(self, frm, to, stream=None, currency=None, pred=None):
		frm, to = getdate(frm), getdate(to)
		return sum(flt(p.amount) for i in self._inc(stream, currency, pred) for p in self.payments[i.name]
		           if not i.cancelled and frm <= getdate(p.payment_date) <= to)

	def _dated_sum(self, field, datefield, frm, to, stream=None, currency=None, pred=None):
		frm, to = getdate(frm), getdate(to)
		return sum(flt(i[field]) for i in self._inc(stream, currency, pred)
		           if not i.cancelled and i[datefield] and frm <= getdate(i[datefield]) <= to)

	def proposed(self, *a, **k):
		return self._dated_sum("proposed_amount", "proposal_date", *a, **k)

	def expected(self, *a, **k):
		return self._dated_sum("expected_amount", "expected_date", *a, **k)

	def invoiced(self, *a, **k):
		return self._dated_sum("invoiced_amount", "invoice_date", *a, **k)

	def outstanding(self, as_of, stream=None, currency=None, pred=None):
		as_of = getdate(as_of)
		total = 0
		for i in self._inc(stream, currency, pred):
			if i.cancelled or not i.invoice_date or getdate(i.invoice_date) > as_of:
				continue
			paid = sum(flt(p.amount) for p in self.payments[i.name] if getdate(p.payment_date) <= as_of)
			total += max(flt(i.invoiced_amount) - paid, 0)
		return total

	def pending_count(self, as_of, stream=None, currency=None):
		return sum(1 for i in self._inc(stream, currency) if not i.cancelled and i.invoice_date and getdate(i.invoice_date) <= getdate(as_of)
		           and flt(i.invoiced_amount) - sum(flt(p.amount) for p in self.payments[i.name] if getdate(p.payment_date) <= getdate(as_of)) > 0.005)

	def target(self, frm, to, stream=None, currency=None):
		frm, to = periods.month_range(frm)[0], getdate(to)
		return sum(flt(t.target_amount) for t in self.targets if (not stream or t.income_stream == stream)
		           and (not currency or t.currency == currency) and frm <= getdate(t.target_month) <= to)

	def target_notes(self, frm, to):
		frm, to = periods.month_range(frm)[0], getdate(to)
		return [t for t in self.targets if frm <= getdate(t.target_month) <= to and (t.reason_for_shortfall or t.suggestions)]

	def fx_rate(self, currency, as_of):
		base = self.s.base_currency or "INR"
		if currency == base:
			return 1.0
		# Only a verified rate (ticked, with a source and an effective date) may convert money. No assumed rates.
		rows = [r for r in self.s.exchange_rates if r.from_currency == currency and r.to_currency == base
		        and r.get("verified") and (r.get("rate_source") or "").strip() and r.effective_from
		        and getdate(r.effective_from) <= getdate(as_of)]
		if rows:
			return flt(sorted(rows, key=lambda r: getdate(r.effective_from))[-1].rate)
		return None

	def combined(self, values_by_currency, as_of):
		"""Sum several currencies into the reporting currency, or explain why not."""
		base = self.s.base_currency or "INR"
		total, missing = 0.0, []
		for cur, v in values_by_currency.items():
			if not v:
				continue
			r = self.fx_rate(cur, as_of)
			if r is None:
				missing.append(cur)
			else:
				total += v * r
		if missing:
			return None, _("not combined – no verified {0}→{1} exchange rate in MIS Settings").format("/".join(missing), base)
		return total, base

	# ------------------------------------------------------------------ people
	def owners(self, categories):
		users = {l.lead_owner for l in self.leads if l.lead_category in categories and l.lead_owner}
		streams = {"Candidate", "Employer"} if H not in categories else {"HR Services"}
		users |= {i.owner_user for i in self.income if i.owner_user and i.income_stream in streams}
		return sorted(users, key=full_name)


# ====================================================================== report rows
def pct(a, b):
	return round(100.0 * a / b, 1) if b else None


def weekly_rows(frm, to, data_set=None, owner=None, campaign=None):
	"""Weekly MIS: one row per metric with Google / Meta / Other / Total columns."""
	m = MISData(data_set, owner, campaign)
	frm, to = getdate(frm), getdate(to)
	rows = []

	def add(section, metric, fn=None, by_platform=True, details=None, indent=0, value=None, fmt="Int"):
		r = {"section": section, "metric": metric, "details": details, "indent": indent, "fmt": fmt}
		if fn is not None:
			if by_platform:
				for p, key in (("Google Ads", "google"), ("Meta Ads", "meta"), ("Other", "other")):
					r[key] = fn(p)
			r["total"] = fn(None)
		elif value is not None:
			r["total"] = value
		rows.append(r)

	def head(title):
		rows.append({"section": title, "metric": title, "is_header": 1, "indent": 0})

	# A / B / C – lead pipelines, template rows
	for code, cat, title in (("A", C, "A. Candidate Leads"), ("B", E, "B. Employer Leads"), ("C", H, "C. Other HR Services")):
		head(title)
		add(title, _("Total enquiries"), lambda p, cat=cat: len(m.enquiries(frm, to, cat, p)), indent=1)
		for label, status in P.SHEET_ROWS[cat]:
			add(title, label, lambda p, cat=cat, status=status: len(m.reached(frm, to, cat, status, p)), indent=1)
		if cat == E:
			add(title, _("Positions in requirements received"), indent=1, by_platform=False, value=sum(
				r.no_of_positions or 0 for r in m.requirements
				if r.received_on and frm <= getdate(r.received_on) <= to and r.employer_lead in m.by_name))
		if cat == H:
			add(title, _("Not converted"), lambda p: len(m.entered(frm, to, LOST, H, p)), indent=1)
		add(title, _("Open pipeline at period end (all ages)"), lambda p, cat=cat: len(m.open_leads(cat, p)), indent=1)

	# C2 – HR service enquiry details (Weekly Update Sheet columns)
	hr = sorted(m.enquiries(frm, to, H), key=lambda l: (l.platform, l.enquiry_date))
	if hr:
		head(_("C2. HR service enquiries received – details"))
		for l in hr:
			who = l.organization or l.lead_name
			loc = f" ({l.company_location})" if l.company_location else ""
			rows.append({
				"section": "C2", "indent": 1,
				"metric": f"{l.platform}: {who}{loc} – {l.hr_service_category or _('service not set')}",
				"details": " | ".join(x for x in [
					f"Consultation: {l.consultation_status or '-'}",
					f"Commercial: {(l.commercial_discussion or '-')[:60]}",
					f"Proposal/Agreement: {l.proposal_status or '-'} / {l.agreement_status or '-'}",
					f"Follow-up: {l.follow_up_status or '-'}",
					f"Conversion: {l.conversion_status or '-'}",
					f"Reason: {l.lost_reason}" if l.lost_reason else "",
					f"Remarks: {l.remarks[:80]}" if l.remarks else "",
				] if x),
			})
	reasons = defaultdict(int)
	for l in m.entered(frm, to, LOST):
		reasons[(l.lead_category, l.lost_reason or _("(no reason given)"))] += 1
	if reasons:
		head(_("C3. Non-conversion reasons (leads lost this period)"))
		for (cat, reason), n in sorted(reasons.items(), key=lambda kv: -kv[1]):
			add("C3", f"{cat}: {reason}", by_platform=False, value=n, indent=1)

	# D – follow-ups
	f = m.followups(frm, to)
	head(_("D. Follow-up Monitoring (as of period end)"))
	for key, label in (
		("due", _("Follow-ups due in period")), ("overdue", _("Overdue follow-ups")),
		("no_contact", _("Leads without contact")), ("pending_proposals", _("Pending proposals (discussion done, proposal not sent)")),
		("pending_agreements", _("Pending agreements (proposal sent, not signed)")),
		("interviews_awaiting", _("Interviews awaiting feedback")),
		("stale_assignments", _("Recruitment assignments without updates")),
		("stale_requirements", _("Open job requirements without updates")),
		("tasks_due", _("Other CRM tasks due in period")), ("tasks_overdue", _("Other CRM tasks overdue")),
	):
		items = f[key]
		if key.startswith("tasks") or key == "stale_requirements":
			add("D", label, by_platform=False, value=len(items), indent=1)
		else:
			add("D", label, lambda p, items=items: len([l for l in items if not p or l.platform == p]), indent=1)

	# E – income
	head(_("E. Income (per currency – never mixed)"))
	month_start, month_end = periods.month_range(to)
	for cur in m.currencies():
		for stream in STREAMS:
			collected = m.collected(frm, to, stream, cur)
			add("E", f"{stream} – collected this period ({cur})", by_platform=False, value=collected, indent=1, fmt="Currency")
		add("E", f"Pending payments – outstanding invoices ({cur})", by_platform=False, value=m.outstanding(to, None, cur), indent=1, fmt="Currency")
		add("E", f"Proposed revenue this period ({cur})", by_platform=False, value=m.proposed(frm, to, None, cur), indent=1, fmt="Currency")
		add("E", f"Expected revenue this period ({cur})", by_platform=False, value=m.expected(frm, to, None, cur), indent=1, fmt="Currency")
		for stream in STREAMS:
			tgt = m.target(month_start, month_end, stream, cur)
			if not tgt:
				continue
			mtd = m.collected(month_start, to, stream, cur)
			add("E", f"{stream} – month target ({cur}, {month_start.strftime('%b %Y')})", by_platform=False, value=tgt, indent=1, fmt="Currency")
			add("E", f"{stream} – collected month-to-date ({cur})", by_platform=False, value=mtd, indent=2, fmt="Currency")
			add("E", f"{stream} – shortfall to target ({cur})", by_platform=False, value=max(tgt - mtd, 0), indent=2, fmt="Currency")
			add("E", f"{stream} – achievement %", by_platform=False, value=pct(mtd, tgt), indent=2, fmt="Percent")
	total, note = m.combined({c: m.collected(frm, to, None, c) for c in m.currencies()}, to)
	add("E", _("All income collected this period, combined ({0})").format(note if total is None else note), by_platform=False,
	    value=total if total is not None else None, indent=1, fmt="Currency")
	for t in m.target_notes(month_start, month_end):
		if t.reason_for_shortfall:
			rows.append({"section": "E", "indent": 1, "metric": f"Reason for shortfall – {t.income_stream} ({t.currency})", "details": t.reason_for_shortfall})
		if t.suggestions:
			rows.append({"section": "E", "indent": 1, "metric": f"Suggestion to overcome barrier – {t.income_stream}", "details": t.suggestions})

	# F – performance
	head(_("F. Performance"))
	add("F", _("Source-wise conversions: joinings / joining confirmed / converted"),
	    lambda p: sum(len(m.reached(frm, to, cat, P.WON[cat], p)) for cat in P.CATEGORIES), indent=1)
	add("F", _("Source-wise: enquiries contacted"), lambda p: sum(len(m.reached(frm, to, cat, "Contacted", p)) for cat in P.CATEGORIES), indent=1)
	for team, cats in ((_("Recruiter"), (C, E)), (_("Consultant"), (H,))):
		for u in m.owners(cats):
			new = len([l for l in m.enquiries(frm, to) if l.lead_owner == u and l.lead_category in cats])
			moved = sum(1 for l in m.leads if l.lead_owner == u and l.lead_category in cats
			            for s, d in m.entries.get(l.name, []) if frm <= getdate(d) <= to and P.rank(l.lead_category, s) >= 2)
			won = sum(len(m.reached(frm, to, cat, P.WON[cat], pred=lambda l, u=u: l.lead_owner == u)) for cat in cats)
			openn = len([l for l in m.open_leads() if l.lead_owner == u and l.lead_category in cats])
			over = len([l for l in f["overdue"] if l.lead_owner == u])
			rows.append({"section": "F", "indent": 1, "metric": f"{team}: {full_name(u)}", "total": won,
			             "details": f"New leads {new} · stage moves {moved} · conversions {won} · open workload {openn} · overdue follow-ups {over}"})
	return rows


def monthly_rows(month, data_set=None, owner=None, campaign=None):
	"""Monthly MIS: current month, previous month, change, quarter-to-date and year-to-date."""
	m = MISData(data_set, owner, campaign)
	cur = periods.month_range(month)
	prev = periods.previous_month(month)
	q = (periods.quarter_range(month)[0], cur[1])
	y = (periods.fiscal_year_start(month), cur[1])
	P4 = {"current": cur, "previous": prev, "qtd": q, "ytd": y}
	rows = []

	def head(title):
		rows.append({"metric": title, "is_header": 1, "indent": 0})

	def add(metric, fn, fmt="Int", indent=1, snapshot=False):
		r = {"metric": metric, "fmt": fmt, "indent": indent}
		for k, (a, b) in P4.items():
			if snapshot and k in ("qtd", "ytd"):
				r[k] = None
				continue
			r[k] = fn(a, b)
		if isinstance(r["current"], (int, float)) and isinstance(r["previous"], (int, float)):
			r["change"] = r["current"] - r["previous"]
			r["change_pct"] = pct(r["change"], r["previous"])
		rows.append(r)

	def note(metric, text):
		rows.append({"metric": metric, "details": text, "indent": 1})

	won = lambda a, b, p=None, pred=None: sum(len(m.reached(a, b, cat, P.WON[cat], p, pred)) for cat in P.CATEGORIES)

	# 1 Executive summary
	head(_("1. Executive Summary"))
	add(_("Total enquiries"), lambda a, b: len(m.enquiries(a, b)))
	add(_("Google Ads enquiries"), lambda a, b: len(m.enquiries(a, b, platform="Google Ads")))
	add(_("Meta Ads enquiries"), lambda a, b: len(m.enquiries(a, b, platform="Meta Ads")))
	add(_("Candidate joinings"), lambda a, b: len(m.reached(a, b, C, "Joined")))
	add(_("Employer joinings confirmed"), lambda a, b: len(m.reached(a, b, E, "Joining Confirmed")))
	add(_("HR service conversions"), lambda a, b: len(m.reached(a, b, H, "Converted")))
	for c in m.currencies():
		add(f"Income collected – all streams ({c})", lambda a, b, c=c: m.collected(a, b, None, c), "Currency")
		add(f"Income target – all streams ({c})", lambda a, b, c=c: m.target(a, b, None, c), "Currency")
		add(f"Target achievement % ({c})", lambda a, b, c=c: pct(m.collected(a, b, None, c), m.target(a, b, None, c)), "Percent")
		add(f"Pending payments at period end ({c})", lambda a, b, c=c: m.outstanding(b, None, c), "Currency")

	# 2 Marketing lead performance
	head(_("2. Marketing Lead Performance"))
	for cat in P.CATEGORIES:
		for p in P.PLATFORMS:
			add(f"{cat} enquiries – {p}", lambda a, b, cat=cat, p=p: len(m.enquiries(a, b, cat, p)))
	add(_("Conversion milestones from Google Ads"), lambda a, b: won(a, b, "Google Ads"))
	add(_("Conversion milestones from Meta Ads"), lambda a, b: won(a, b, "Meta Ads"))

	# 3/4 Platform performance per campaign
	for num, plat in (("3", "Google Ads"), ("4", "Meta Ads")):
		head(f"{num}. {plat} Performance")
		camps = [c for c in m.campaigns if c.platform == plat]
		add(f"{plat}: enquiries (all campaigns)", lambda a, b, plat=plat: len(m.enquiries(a, b, platform=plat)))
		add(f"{plat}: contacted", lambda a, b, plat=plat: sum(len(m.reached(a, b, cat, "Contacted", plat)) for cat in P.CATEGORIES))
		add(f"{plat}: conversions", lambda a, b, plat=plat: won(a, b, plat))
		for c in camps:
			pred = lambda l, c=c: l.campaign == c.name
			add(f"Campaign {c.name}: enquiries", lambda a, b, pred=pred: len(m.enquiries(a, b, pred=pred)), indent=2)
			add(f"Campaign {c.name}: conversions", lambda a, b, pred=pred: won(a, b, pred=pred), indent=2)
			if c.spend:
				tot = len([l for l in m.leads if l.campaign == c.name])
				note(f"Campaign {c.name}: spend to date / cost per lead",
				     f"{c.currency} {flt(c.spend):,.0f} spend · {tot} leads to date · {c.currency} {flt(c.spend) / tot:,.0f} per lead" if tot else f"{c.currency} {flt(c.spend):,.0f}")

	# 5/6/7 Funnels
	for num, cat, title in (("5", C, "Candidate Recruitment Funnel"), ("6", E, "Employer Recruitment Funnel"), ("7", H, "Other HR Services Performance")):
		head(f"{num}. {title}")
		add(_("Enquiries received"), lambda a, b, cat=cat: len(m.enquiries(a, b, cat)))
		for label, status in P.SHEET_ROWS[cat]:
			add(label, lambda a, b, cat=cat, status=status: len(m.reached(a, b, cat, status)))
		add(_("Lost / not converted"), lambda a, b, cat=cat: len(m.entered(a, b, LOST, cat)))
		add(_("Open pipeline at period end (snapshot)"), lambda a, b, cat=cat: len(m.open_leads(cat)), snapshot=True)
		if cat == H:
			for sc in sorted({l.hr_service_category for l in m.leads if l.hr_service_category}):
				pred = lambda l, sc=sc: l.hr_service_category == sc
				add(f"{sc}: enquiries", lambda a, b, pred=pred: len(m.enquiries(a, b, H, pred=pred)), indent=2)
				add(f"{sc}: converted", lambda a, b, pred=pred: len(m.reached(a, b, H, "Converted", pred=pred)), indent=2)

	# 8 Client-wise
	head(_("8. Client-wise Performance"))
	clients = sorted({l.organization for l in m.leads if l.organization and l.lead_category in (E, H)})
	for org in clients:
		lp = lambda l, org=org: l.organization == org
		ip = lambda i, org=org: (i.organization == org or i.client_name == org)
		add(f"{org}: requirements / service milestones", lambda a, b, lp=lp: len(m.reached(a, b, E, "Requirement Received", pred=lp)) + len(m.reached(a, b, H, "Consultation", pred=lp)), indent=1)
		add(f"{org}: placements + conversions", lambda a, b, lp=lp: len(m.reached(a, b, E, "Placement", pred=lp)) + len(m.reached(a, b, H, "Converted", pred=lp)), indent=2)
		for c in m.currencies():
			add(f"{org}: income collected ({c})", lambda a, b, ip=ip, c=c: m.collected(a, b, None, c, ip), "Currency", indent=2)

	# 9/10 People
	for num, team, cats in (("9", "Recruiter", (C, E)), ("10", "Consultant", (H,))):
		head(f"{num}. {team}-wise Performance")
		streams = ("Candidate", "Employer") if H not in cats else ("HR Services",)
		for u in m.owners(cats):
			pred = lambda l, u=u: l.lead_owner == u
			add(f"{full_name(u)}: new leads", lambda a, b, pred=pred, cats=cats: len([l for l in m.enquiries(a, b, pred=pred) if l.lead_category in cats]), indent=1)
			add(f"{full_name(u)}: conversions", lambda a, b, pred=pred, cats=cats: sum(len(m.reached(a, b, cat, P.WON[cat], pred=pred)) for cat in cats), indent=2)
			for c in m.currencies():
				add(f"{full_name(u)}: income collected ({c})",
				    lambda a, b, u=u, c=c, streams=streams: sum(m.collected(a, b, s_, c, lambda i: i.owner_user == u) for s_ in streams), "Currency", indent=2)

	# 11-14 Income
	head(_("11. Income Generation"))
	for c in m.currencies():
		for s_ in STREAMS:
			add(f"{s_} – collected ({c})", lambda a, b, s_=s_, c=c: m.collected(a, b, s_, c), "Currency")
			add(f"{s_} – invoiced ({c})", lambda a, b, s_=s_, c=c: m.invoiced(a, b, s_, c), "Currency", indent=2)
			add(f"{s_} – expected ({c})", lambda a, b, s_=s_, c=c: m.expected(a, b, s_, c), "Currency", indent=2)
			add(f"{s_} – proposed ({c})", lambda a, b, s_=s_, c=c: m.proposed(a, b, s_, c), "Currency", indent=2)
	head(_("12. Monthly Targets"))
	for c in m.currencies():
		for s_ in STREAMS:
			add(f"{s_} target ({c})", lambda a, b, s_=s_, c=c: m.target(a, b, s_, c), "Currency")
	head(_("13. Target Achievement %"))
	for c in m.currencies():
		for s_ in STREAMS:
			add(f"{s_} achievement % ({c})", lambda a, b, s_=s_, c=c: pct(m.collected(a, b, s_, c), m.target(a, b, s_, c)), "Percent")
			add(f"{s_} shortfall ({c})", lambda a, b, s_=s_, c=c: max(m.target(a, b, s_, c) - m.collected(a, b, s_, c), 0) if m.target(a, b, s_, c) else None, "Currency", indent=2)
	head(_("14. Pending Payments (outstanding at period end)"))
	for c in m.currencies():
		for s_ in STREAMS:
			add(f"{s_} outstanding ({c})", lambda a, b, s_=s_, c=c: m.outstanding(b, s_, c), "Currency", snapshot=True)
		add(f"Invoices with balance due ({c})", lambda a, b, c=c: m.pending_count(b, None, c), snapshot=True)
	total, label = m.combined({c: m.collected(*cur, None, c) for c in m.currencies()}, cur[1])
	note(_("Current month income, all currencies combined"), f"{total:,.2f} {label}" if total is not None else label)

	# 15 Non-conversion
	head(_("15. Non-conversion Analysis"))
	reasons = sorted({(l.lead_category, l.lost_reason or _("(no reason given)")) for l in m.entered(*y, LOST)})
	for cat, reason in reasons:
		pred = lambda l, reason=reason: (l.lost_reason or _("(no reason given)")) == reason
		add(f"{cat}: {reason}", lambda a, b, cat=cat, pred=pred: len(m.entered(a, b, LOST, cat, pred=pred)))

	# 16 Follow-up analysis
	head(_("16. Follow-up Analysis (snapshot at period end)"))
	for key, label in (("due", "Follow-ups due in period"), ("overdue", "Overdue follow-ups"), ("no_contact", "Leads without contact"),
	                   ("pending_proposals", "Pending proposals"), ("pending_agreements", "Pending agreements"),
	                   ("interviews_awaiting", "Interviews awaiting feedback"), ("stale_assignments", "Recruitment assignments without updates")):
		add(label, lambda a, b, key=key: len(m.followups(a, b)[key]), snapshot=True)

	# 17/18 Narrative
	head(_("17. Reasons for Missing Targets"))
	for t in m.target_notes(*cur):
		if t.reason_for_shortfall:
			note(f"{t.income_stream} ({t.currency})", t.reason_for_shortfall)
		if t.suggestions:
			note(f"{t.income_stream} – suggestions", t.suggestions)
	for i in m._inc(pred=lambda i: i.consultant_feedback and i.income_stream == "HR Services"):
		pays = m.payments[i.name]
		if any(getdate(cur[0]) <= getdate(p.payment_date) <= getdate(cur[1]) for p in pays) or (i.invoice_date and getdate(cur[0]) <= getdate(i.invoice_date) <= getdate(cur[1])):
			note(f"Consultant feedback – {i.client_name}", i.consultant_feedback)
	head(_("18. Recommendations and Improvement Actions"))
	review = frappe.db.get_value(
		"Meptor MIS Review", {"report_type": "Monthly", "from_date": cur[0], "data_set": m.data_set},
		["recommendations", "improvements_needed", "hr_improvement_suggestions"], as_dict=True,
	)
	if review:
		for k, label in (("recommendations", "Recommendations"), ("improvements_needed", "Improvements needed"),
		                 ("hr_improvement_suggestions", "HR services – suggestions")):
			if review.get(k):
				note(label, review[k])
	else:
		note(_("Recommendations"), _("Enter in the Monthly MIS Review for this month."))
	return rows, P4
