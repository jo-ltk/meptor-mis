frappe.query_reports["Follow-up Monitor"] = {
	filters: [
		{ fieldname: "from_date", label: __("From"), fieldtype: "Date", default: frappe.datetime.add_days(frappe.datetime.get_today(), -7) },
		{ fieldname: "to_date", label: __("To"), fieldtype: "Date", default: frappe.datetime.get_today() },
		{ fieldname: "data_set", label: __("Data shown (Live / DEMO)"), fieldtype: "Select", options: "\nLive\nDemo\nAll" },
		{ fieldname: "lead_owner", label: __("Assigned To"), fieldtype: "Link", options: "User" },
		{
			fieldname: "issue", label: __("Issue"), fieldtype: "Select",
			options: "\nOverdue follow-up\nFollow-up due\nWithout contact\nPending proposal\nPending agreement\nInterview awaiting feedback\nAssignment without update",
		},
	],
};
