frappe.query_reports["Campaign Performance"] = {
	filters: [
		{ fieldname: "from_date", label: __("From"), fieldtype: "Date", reqd: 1, default: frappe.datetime.month_start() },
		{ fieldname: "to_date", label: __("To"), fieldtype: "Date", reqd: 1, default: frappe.datetime.month_end() },
		{ fieldname: "platform", label: __("Platform"), fieldtype: "Select", options: "\nGoogle Ads\nMeta Ads\nOther" },
		{ fieldname: "lead_category", label: __("Lead Category"), fieldtype: "Select", options: "\nCandidate\nEmployer\nHR Service" },
		{ fieldname: "data_set", label: __("Data shown (Live / DEMO)"), fieldtype: "Select", options: "\nLive\nDemo\nAll" },
	],
};
