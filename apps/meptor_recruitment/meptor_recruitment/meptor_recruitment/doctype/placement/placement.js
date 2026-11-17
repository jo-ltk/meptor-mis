frappe.ui.form.on("Placement", {
	refresh(frm) {
		if (frm.is_new()) return;
		if (frm.doc.sales_invoice) {
			frm.add_custom_button(__("Open Invoice"), () =>
				frappe.set_route("Form", "Sales Invoice", frm.doc.sales_invoice)
			);
		} else if (frm.doc.status === "Joined" && frm.doc.fee_amount) {
			frm.add_custom_button(__("Create Fee Invoice"), () => {
				frappe.call({
					method: "meptor_recruitment.meptor_recruitment.doctype.placement.placement.make_sales_invoice",
					args: { placement: frm.doc.name },
					freeze: true,
				}).then((r) => {
					frm.reload_doc();
					frappe.set_route("Form", "Sales Invoice", r.message);
				});
			}).addClass("btn-primary");
		}
	},
	annual_ctc: (frm) => frm.trigger("calc_fee"),
	fee_percent: (frm) => frm.trigger("calc_fee"),
	calc_fee(frm) {
		frm.set_value("fee_amount", (flt(frm.doc.annual_ctc) * flt(frm.doc.fee_percent)) / 100);
	},
});
