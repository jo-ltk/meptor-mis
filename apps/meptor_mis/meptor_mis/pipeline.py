"""Lead categories, pipelines and status ranks – the single definition used by validation,
stage history, reports, Metabase views and demo data."""

CANDIDATE, EMPLOYER, HR_SERVICE = "Candidate", "Employer", "HR Service"
CATEGORIES = (CANDIDATE, EMPLOYER, HR_SERVICE)

PIPELINES = {
	CANDIDATE: [
		"New Enquiry", "Contacted", "Screening", "Registered", "Suitable for Vacancy",
		"CV Shared", "Interview", "Selected", "Joined",
	],
	EMPLOYER: [
		"New Enquiry", "Contacted", "Requirement Received", "Fee Discussion", "Payment Model Agreed",
		"Proposal Sent", "Agreement Signed", "Recruitment Active", "Placement", "Joining Confirmed",
	],
	HR_SERVICE: [
		"New Enquiry", "Contacted", "Consultation", "Commercial Discussion", "Proposal Sent",
		"Agreement Signed", "Follow-up", "Converted",
	],
}

# Side statuses (rank 0): allowed in every category unless restricted.
SIDE_STATUSES = {
	"On Hold": {"type": "On Hold", "categories": CATEGORIES},
	"Rejected": {"type": "Lost", "categories": CATEGORIES},
	"Not Interested": {"type": "Lost", "categories": CATEGORIES},
	"Lost": {"type": "Lost", "categories": CATEGORIES},
	"Not Converted": {"type": "Lost", "categories": (HR_SERVICE,)},
}

# Final ("won") status of each pipeline.
WON = {CANDIDATE: "Joined", EMPLOYER: "Joining Confirmed", HR_SERVICE: "Converted"}

COLORS = {
	"New Enquiry": "gray", "Contacted": "orange", "Screening": "amber", "Registered": "yellow",
	"Suitable for Vacancy": "cyan", "CV Shared": "blue", "Interview": "purple", "Selected": "teal",
	"Joined": "green", "Requirement Received": "cyan", "Fee Discussion": "amber",
	"Payment Model Agreed": "yellow", "Proposal Sent": "blue", "Agreement Signed": "purple",
	"Recruitment Active": "pink", "Placement": "teal", "Joining Confirmed": "green",
	"Consultation": "cyan", "Commercial Discussion": "amber", "Follow-up": "pink", "Converted": "green",
	"On Hold": "gray", "Rejected": "red", "Not Interested": "red", "Lost": "red", "Not Converted": "red",
}


def all_statuses():
	"""Ordered union of statuses with CRM status type, for CRM Lead Status records."""
	seen, out = set(), []
	for cat in CATEGORIES:
		for s in PIPELINES[cat]:
			if s not in seen:
				seen.add(s)
				if s == "New Enquiry":
					t = "Open"
				elif s in WON.values():
					t = "Won"
				else:
					t = "Ongoing"
				out.append((s, t))
	for s, meta in SIDE_STATUSES.items():
		out.append((s, meta["type"]))
	return out


def allowed_statuses(category):
	return PIPELINES[category] + [s for s, m in SIDE_STATUSES.items() if category in m["categories"]]


def rank(category, status):
	"""1-based position in the category pipeline; 0 for side statuses / unknown."""
	try:
		return PIPELINES[category].index(status) + 1
	except (KeyError, ValueError):
		return 0


def rank_of(category, status):
	r = rank(category, status)
	if not r:
		raise ValueError(f"{status} is not a pipeline stage of {category}")
	return r


def is_closed(status):
	return status in WON.values() or (status in SIDE_STATUSES and SIDE_STATUSES[status]["type"] == "Lost")


def is_open(status):
	"""Open = still being worked (not won, not lost, not on hold)."""
	return not is_closed(status) and status != "On Hold"


def is_followable(status):
	"""Follow-up rule (single definition used by CRM, MIS reports and Metabase): a follow-up date counts as due or overdue on
	every lead that is not closed (Won / Lost). On Hold leads are not 'open pipeline' but keep their follow-up promise."""
	return not is_closed(status)


# Weekly Update Sheet rows -> (label, category, pipeline status reached)
SHEET_ROWS = {
	CANDIDATE: [
		("Contacted", "Contacted"), ("Screening", "Screening"), ("Registration", "Registered"),
		("Suitable for vacancies", "Suitable for Vacancy"), ("CV shared", "CV Shared"),
		("Interview", "Interview"), ("Selection", "Selected"), ("Joining", "Joined"),
	],
	EMPLOYER: [
		("Contacted", "Contacted"), ("Requirement positions (requirements received)", "Requirement Received"),
		("Fee discussion", "Fee Discussion"), ("Payment model agreed", "Payment Model Agreed"),
		("Proposal sent", "Proposal Sent"), ("Agreement signed", "Agreement Signed"),
		("Recruitment status (recruitment active)", "Recruitment Active"),
		("Placement status (placements)", "Placement"), ("Joining", "Joining Confirmed"),
	],
	HR_SERVICE: [
		("Contacted", "Contacted"), ("Consultation", "Consultation"),
		("Commercial discussion", "Commercial Discussion"), ("Proposal sent", "Proposal Sent"),
		("Agreement", "Agreement Signed"), ("Follow-up stage", "Follow-up"), ("Converted", "Converted"),
	],
}

PLATFORMS = ("Google Ads", "Meta Ads", "Other")
# CRM Lead Source names that belong to each ad platform (CRM's Meta sync uses "Facebook").
PLATFORM_SOURCES = {
	"Google Ads": ("Google Ads", "Google"),
	"Meta Ads": ("Meta Ads", "Facebook", "Instagram", "Meta"),
}


def platform_of(source):
	for p, names in PLATFORM_SOURCES.items():
		if source in names:
			return p
	return "Other"
