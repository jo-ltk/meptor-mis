frappe.query_reports["Weekly MIS"] = {
	filters: [
		{ fieldname: "from_date", label: __("Week starting"), fieldtype: "Date", reqd: 1,
		  default: frappe.datetime.add_days(frappe.datetime.get_today(), -((new Date().getDay() + 6) % 7)) },
		{ fieldname: "to_date", label: __("Week ending"), fieldtype: "Date", reqd: 1,
		  default: frappe.datetime.add_days(frappe.datetime.get_today(), 6 - ((new Date().getDay() + 6) % 7)) },
		{ fieldname: "data_set", label: __("Data shown (Live / DEMO)"), fieldtype: "Select", options: "\nLive\nDemo\nAll" },
		{ fieldname: "lead_owner", label: __("Assigned To"), fieldtype: "Link", options: "User" },
		{ fieldname: "campaign", label: __("Campaign"), fieldtype: "Link", options: "Meptor Campaign" },
	],
	formatter(value, row, column, data, default_formatter) {
		return meptor.format_mis_cell(value, row, column, data, default_formatter, ["google", "meta", "other", "total"]);
	},
	onload(report) {
		meptor.settle_report_refresh(report);
		report.page.add_inner_button(__("Save as Weekly MIS Review"), () => {
			const f = report.get_values();
			frappe.call({ method: "meptor_mis.mis.review.create_review",
				args: { report_type: "Weekly", from_date: f.from_date, to_date: f.to_date, data_set: f.data_set } })
				.then((r) => frappe.set_route("Form", "Meptor MIS Review", r.message));
		});
	},
};
