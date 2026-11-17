frappe.query_reports["Income vs Target"] = {
	filters: [
		{ fieldname: "from_date", label: __("From Month"), fieldtype: "Date", reqd: 1, default: frappe.datetime.add_months(frappe.datetime.month_start(), -5) },
		{ fieldname: "to_date", label: __("To"), fieldtype: "Date", reqd: 1, default: frappe.datetime.month_end() },
		{ fieldname: "data_set", label: __("Data shown (Live / DEMO)"), fieldtype: "Select", options: "\nLive\nDemo\nAll" },
		{ fieldname: "currency", label: __("Currency"), fieldtype: "Link", options: "Currency" },
	],
};
