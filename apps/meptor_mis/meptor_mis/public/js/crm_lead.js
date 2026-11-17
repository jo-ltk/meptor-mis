// Desk view of CRM Lead (the main UI is Frappe CRM at /crm). Adds a link to the stage history.
frappe.ui.form.on("CRM Lead", {
	refresh(frm) {
		if (frm.is_new()) return;
		frm.add_custom_button(__("Stage History"), () =>
			frappe.set_route("List", "Meptor Stage History", { lead: frm.doc.name }), __("Meptor MIS"));
		frm.add_custom_button(__("Open in CRM"), () => window.open(`/crm/leads/${frm.doc.name}`), __("Meptor MIS"));
	},
});
