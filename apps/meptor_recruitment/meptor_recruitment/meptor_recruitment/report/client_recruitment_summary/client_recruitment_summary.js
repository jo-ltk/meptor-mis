frappe.query_reports["Client Recruitment Summary"] = {
	filters: [
		{ fieldname: "from_date", label: __("Candidates added from"), fieldtype: "Date", default: frappe.datetime.add_months(frappe.datetime.get_today(), -6) },
		{ fieldname: "to_date", label: __("To"), fieldtype: "Date", default: frappe.datetime.get_today() },
		{ fieldname: "client", label: __("Client"), fieldtype: "Link", options: "Customer" },
		{ fieldname: "recruiter", label: __("Recruiter"), fieldtype: "Link", options: "User" },
	],
};
