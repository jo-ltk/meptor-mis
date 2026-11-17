frappe.query_reports["Monthly MIS"] = {
	filters: [
		{ fieldname: "month", label: __("Month"), fieldtype: "Date", reqd: 1,
		  default: frappe.datetime.month_start(), description: __("Pick any date in the month") },
		{ fieldname: "data_set", label: __("Data shown (Live / DEMO)"), fieldtype: "Select", options: "\nLive\nDemo\nAll" },
		{ fieldname: "lead_owner", label: __("Assigned To"), fieldtype: "Link", options: "User" },
		{ fieldname: "campaign", label: __("Campaign"), fieldtype: "Link", options: "Meptor Campaign" },
	],
	formatter(value, row, column, data, default_formatter) {
		let out = meptor.format_mis_cell(value, row, column, data, default_formatter,
			["current", "previous", "change", "change_pct", "qtd", "ytd"]);
		// rise / fall shown with an arrow as well as colour (never colour alone)
		if (data && !data.is_header && column.fieldname === "change" && data.change) {
			const up = data.change > 0;
			const digits = data.fmt === "Int" || !data.fmt ? 0 : 2;
			out = `<div style="text-align:right;color:${up ? "#1B444B" : "#B42318"}">${up ? "▲" : "▼"} ${format_number(Math.abs(data.change), null, digits)}</div>`;
		}
		return out;
	},
	onload(report) {
		meptor.settle_report_refresh(report);
		report.page.add_inner_button(__("Save as Monthly MIS Review"), () => {
			const f = report.get_values();
			frappe.call({ method: "meptor_mis.mis.review.create_review",
				args: { report_type: "Monthly", from_date: f.month, data_set: f.data_set } })
				.then((r) => frappe.set_route("Form", "Meptor MIS Review", r.message));
		});
	},
};
