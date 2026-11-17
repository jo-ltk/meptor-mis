// Meptor MIS – simple "Add enquiry" forms for non-technical users (desk-wide, see hooks.app_include_js).
// Creates a normal CRM Lead, so every existing rule (stage history, follow-up task, source → platform) still runs.
frappe.provide("meptor");

(function () {
	const TITLES = {
		Candidate: __("Add Candidate Enquiry"),
		Employer: __("Add Employer Enquiry"),
		"HR Service": __("Add HR Service Enquiry"),
	};
	const NOUN = { Candidate: __("Candidate enquiry"), Employer: __("Employer enquiry"), "HR Service": __("HR service enquiry") };

	const opts = (meta, fieldname) => {
		const f = meta && meta.fields.find((x) => x.fieldname === fieldname);
		return f ? f.options : "";
	};
	const sec = (label, extra = {}) => ({ fieldtype: "Section Break", label, ...extra });
	const col = () => ({ fieldtype: "Column Break" });

	function person_fields(first_label) {
		return [
			{ fieldname: "first_name", fieldtype: "Data", label: first_label, reqd: 1, placeholder: __("e.g. Anjali") },
			col(),
			{ fieldname: "last_name", fieldtype: "Data", label: __("Last name"), placeholder: __("e.g. Nair") },
		];
	}
	function contact_fields() {
		return [
			{ fieldname: "mobile_no", fieldtype: "Data", options: "Phone", label: __("Mobile number"),
			  placeholder: __("e.g. +91 98470 12345"), description: __("Enter a mobile number or an email address (at least one).") },
			col(),
			{ fieldname: "email", fieldtype: "Data", options: "Email", label: __("Email address"), placeholder: __("e.g. name@example.com") },
		];
	}
	function source_fields(sources) {
		return [
			sec(__("Where did this enquiry come from?")),
			{ fieldname: "source", fieldtype: "Select", label: __("Source"), reqd: 1, options: [""].concat(sources).join("\n"),
			  description: __("Choose Google Ads or Meta Ads for advertising enquiries.") },
			{ fieldname: "campaign", fieldtype: "Link", options: "Meptor Campaign", label: __("Campaign (if known)") },
			col(),
			{ fieldname: "enquiry_date", fieldtype: "Date", label: __("Enquiry date"), reqd: 1, default: frappe.datetime.get_today() },
		];
	}
	function owner_and_follow_up(owner_label) {
		return [
			sec(owner_label),
			{ fieldname: "lead_owner", fieldtype: "Link", options: "User", label: __("Assigned to"), reqd: 1,
			  default: frappe.session.user, description: __("The person responsible for this enquiry."),
			  get_query: () => ({ filters: { enabled: 1, user_type: "System User" } }) },
			sec(__("Follow-up")),
			{ fieldname: "next_follow_up", fieldtype: "Date", label: __("Next follow-up date"),
			  default: frappe.datetime.add_days(frappe.datetime.get_today(), 1),
			  description: __("A reminder appears on the dashboard on this date. Leave empty if no follow-up is needed.") },
			col(),
			{ fieldname: "remarks", fieldtype: "Small Text", label: __("Notes"), placeholder: __("Anything the team should know") },
		];
	}

	function fields_for(category, meta, sources) {
		if (category === "Candidate") {
			return [
				sec(__("Basic information")),
				...person_fields(__("First name")),
				{ fieldname: "current_designation", fieldtype: "Data", label: __("Current job title"), placeholder: __("e.g. Staff Nurse") },
				{ fieldname: "experience_years", fieldtype: "Float", label: __("Experience (years)"), precision: 1 },
				sec(__("Contact information")),
				...contact_fields(),
				{ fieldname: "candidate_location", fieldtype: "Data", label: __("Current location"), placeholder: __("e.g. Kochi") },
				{ fieldname: "preferred_location", fieldtype: "Data", label: __("Preferred work location"), placeholder: __("e.g. Dubai") },
				...source_fields(sources),
				sec(__("Recruitment information")),
				{ fieldname: "skills", fieldtype: "Small Text", label: __("Skills"), placeholder: __("e.g. ICU, patient care") },
				col(),
				{ fieldname: "job_requirement", fieldtype: "Link", options: "Meptor Job Requirement", label: __("Suitable vacancy (if any)") },
				...owner_and_follow_up(__("Assigned recruiter")),
			];
		}
		if (category === "Employer") {
			return [
				sec(__("Company information")),
				{ fieldname: "organization", fieldtype: "Data", label: __("Company name"), reqd: 1, placeholder: __("e.g. Aster Hospitals") },
				col(),
				{ fieldname: "company_location", fieldtype: "Data", label: __("Company location"), placeholder: __("e.g. Kochi") },
				sec(__("Contact person")),
				...person_fields(__("Contact first name")),
				{ fieldname: "job_title", fieldtype: "Data", label: __("Contact's job title"), placeholder: __("e.g. HR Manager") },
				sec(__("Contact details")),
				...contact_fields(),
				...source_fields(sources),
				sec(__("Job requirements")),
				{ fieldname: "positions_required", fieldtype: "Int", label: __("Number of positions") },
				col(),
				{ fieldname: "job_requirements_summary", fieldtype: "Small Text", label: __("Roles needed"), placeholder: __("e.g. 5 staff nurses, 2 lab technicians") },
				sec(__("Recruitment fee discussion"), { collapsible: 1 }),
				{ fieldname: "payment_model", fieldtype: "Select", label: __("Payment model"), options: opts(meta, "payment_model") },
				col(),
				{ fieldname: "fee_discussion", fieldtype: "Small Text", label: __("Fee discussion notes") },
				sec(__("Proposal and agreement"), { collapsible: 1 }),
				{ fieldname: "proposal_status", fieldtype: "Select", label: __("Proposal"), options: opts(meta, "proposal_status"), default: "Not Started" },
				col(),
				{ fieldname: "agreement_status", fieldtype: "Select", label: __("Agreement"), options: opts(meta, "agreement_status"), default: "Not Started" },
				...owner_and_follow_up(__("Assigned employee")),
			];
		}
		return [
			sec(__("Employer information")),
			{ fieldname: "organization", fieldtype: "Data", label: __("Company name"), reqd: 1, placeholder: __("e.g. Lulu Group") },
			col(),
			{ fieldname: "company_location", fieldtype: "Data", label: __("Company location"), placeholder: __("e.g. Kochi") },
			sec(__("Contact person")),
			...person_fields(__("Contact first name")),
			sec(__("Contact details")),
			...contact_fields(),
			sec(__("Required service")),
			{ fieldname: "hr_service_category", fieldtype: "Link", options: "Meptor HR Service Category", label: __("Service required"), reqd: 1,
			  get_query: () => ({ filters: { enabled: 1 } }) },
			...source_fields(sources),
			sec(__("Consultation"), { collapsible: 1 }),
			{ fieldname: "consultation_status", fieldtype: "Select", label: __("Consultation"), options: opts(meta, "consultation_status") },
			sec(__("Commercial discussion and proposal"), { collapsible: 1 }),
			{ fieldname: "commercial_discussion", fieldtype: "Small Text", label: __("Commercial discussion notes") },
			col(),
			{ fieldname: "proposal_status", fieldtype: "Select", label: __("Proposal"), options: opts(meta, "proposal_status"), default: "Not Started" },
			...owner_and_follow_up(__("Assigned employee")),
		];
	}

	async function find_duplicates(v) {
		const or = [];
		if (v.mobile_no) or.push(["mobile_no", "=", v.mobile_no]);
		if (v.email) or.push(["email", "=", v.email]);
		if (!or.length) return [];
		return frappe.db.get_list("CRM Lead", { filters: { lead_category: v.lead_category }, or_filters: or,
			fields: ["name", "lead_name", "status"], limit: 5 });
	}

	function saved(category, doc, on_saved) {
		const d = new frappe.ui.Dialog({
			title: __("{0} saved", [NOUN[category]]),
			fields: [{ fieldtype: "HTML", options: `<p>${__("{0} has been added with the status <b>New Enquiry</b>.", [frappe.utils.escape_html(doc.lead_name || doc.name)])}</p>` }],
			primary_action_label: __("Open enquiry"),
			primary_action: () => { window.location.href = `/crm/leads/${encodeURIComponent(doc.name)}`; },
			secondary_action_label: __("Add another"),
			secondary_action: () => { d.hide(); meptor.new_enquiry(category, on_saved); },
		});
		d.show();
		frappe.show_alert({ message: __("{0} saved", [NOUN[category]]), indicator: "green" }, 5);
	}

	meptor.new_enquiry = async function (category = "Candidate", on_saved) {
		await frappe.model.with_doctype("CRM Lead");
		const meta = frappe.get_meta("CRM Lead");
		const sources = (await frappe.db.get_list("CRM Lead Source", { pluck: "name", limit: 50, order_by: "name asc" })) || [];
		let busy = false;
		const d = new frappe.ui.Dialog({
			title: TITLES[category],
			size: "large",
			fields: fields_for(category, meta, sources),
			primary_action_label: __("Save enquiry"),
			secondary_action_label: __("Cancel"),
			secondary_action: () => d.hide(),
			primary_action: async (v) => {
				if (busy) return; // prevents double submission
				if (!v.mobile_no && !v.email) {
					frappe.msgprint({ title: __("Contact details needed"), indicator: "orange",
						message: __("Please enter a mobile number or an email address so the team can contact this person.") });
					return;
				}
				v.lead_category = category;
				busy = true;
				d.disable_primary_action();
				try {
					const dupes = await find_duplicates(v);
					if (dupes.length) {
						const list = dupes.map((x) => `<li><a href="/crm/leads/${encodeURIComponent(x.name)}" target="_blank">${frappe.utils.escape_html(x.lead_name)}</a> – ${frappe.utils.escape_html(x.status)}</li>`).join("");
						const go_on = await new Promise((resolve) => frappe.confirm(
							`<p>${__("An enquiry with the same mobile number or email already exists:")}</p><ul>${list}</ul><p>${__("Save this as a new enquiry anyway?")}</p>`,
							() => resolve(true), () => resolve(false)));
						if (!go_on) return;
					}
					const doc = await frappe.db.insert({ doctype: "CRM Lead", status: "New Enquiry", ...v });
					d.hide();
					saved(category, doc, on_saved);
					on_saved && on_saved(doc);
				} finally {
					busy = false;
					d.enable_primary_action();
				}
			},
		});
		d.show();
	};
})();

// Shared cell formatter for the Weekly / Monthly MIS query reports: counts as whole numbers, percentages with "%",
// money with 2 decimals, and blank numeric cells on section header rows. Display only – values are unchanged.
// Changing report filters quickly made Frappe redraw the chart while the previous chart was still being replaced, which
// logged a 'removeChild' error from frappe-charts. Coalesce rapid refreshes so only the last filter change is drawn.
meptor.settle_report_refresh = function (report, delay = 400) {
	if (!report || report._meptor_settled || typeof report.refresh !== "function") return;
	report._meptor_settled = true;
	const original = report.refresh.bind(report);
	let timer = null;
	report.refresh = function (...args) {
		clearTimeout(timer);
		return new Promise((resolve) => {
			timer = setTimeout(() => resolve(original(...args)), delay);
		});
	};
};

meptor.format_mis_cell = function (value, row, column, data, default_formatter, numeric_fields) {
	const numeric = numeric_fields.includes(column.fieldname);
	if (data && data.is_header) {
		return numeric ? "" : `<b>${default_formatter(value, row, column, data) || ""}</b>`;
	}
	if (numeric && data && value !== null && value !== undefined && value !== "") {
		const right = (s) => `<div style="text-align:right">${s}</div>`;
		if (column.fieldname === "change_pct" || data.fmt === "Percent") return right(`${format_number(value, null, 1)}%`);
		if (data.fmt === "Int" || !data.fmt) return right(format_number(value, null, 0));
	}
	let out = default_formatter(value, row, column, data);
	if (data && column.fieldname === "metric" && data.indent) out = `<span style="padding-left:${data.indent * 14}px">${out}</span>`;
	return out;
};

// Accessibility helpers (WCAG 4.1.2 Name, Role, Value): Frappe renders some icon-only buttons and report filter
// inputs without an accessible name. We add names here, from our app, without touching Frappe's source.
(function () {
	const label = (el, text) => { if (text && !el.getAttribute("aria-label")) el.setAttribute("aria-label", text); };
	function enhance() {
		document.querySelectorAll(".sidebar-toggle-btn").forEach((b) => label(b, __("Open or close the menu")));
		document.querySelectorAll(".body-sidebar .drop-icon.btn-reset").forEach((b) => {
			const item = b.closest("[item-name]");
			label(b, item ? __("Show or hide {0}", [item.getAttribute("item-name")]) : __("Show or hide section"));
		});
		document.querySelectorAll(".dt-filter.dt-input").forEach((i) => label(i, __("Filter this column")));
		document.querySelectorAll(".page-form .frappe-control[data-fieldname], .form-in-grid .frappe-control[data-fieldname]").forEach((c) => {
			const text = c.getAttribute("title") || c.querySelector("[placeholder]")?.getAttribute("placeholder") || c.dataset.fieldname;
			c.querySelectorAll("input, select, textarea").forEach((i) => label(i, text));
		});
	}
	let timer = null;
	const schedule = () => { clearTimeout(timer); timer = setTimeout(enhance, 150); };
	$(document).on("page-change", schedule);
	$(() => {
		schedule();
		new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true });
	});
})();
