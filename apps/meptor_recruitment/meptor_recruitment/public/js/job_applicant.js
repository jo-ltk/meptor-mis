frappe.ui.form.on("Job Applicant", {
	refresh(frm) {
		if (frm.is_new() || !frm.doc.client) return;
		const placeable = ["Offered", "Offer Accepted", "Joined"];
		if (placeable.includes(frm.doc.client_stage)) {
			frm.add_custom_button(__("Placement"), () => {
				frappe.new_doc("Placement", { job_applicant: frm.doc.name });
			}, __("Create"));
		}
		frm.add_custom_button(__("Placements"), () => {
			frappe.set_route("List", "Placement", { job_applicant: frm.doc.name });
		}, __("View"));
	},
});
