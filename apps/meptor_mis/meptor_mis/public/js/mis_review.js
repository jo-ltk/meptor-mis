frappe.ui.form.on("Meptor MIS Review", {
	refresh(frm) {
		if (!frm.is_new()) {
			frappe.call("meptor_mis.mis.review.get_snapshot_html", { name: frm.doc.name }).then((r) => {
				frm.get_field("summary_html").$wrapper.html(r.message || "");
			});
			if (frm.doc.status !== "Final") {
				frm.add_custom_button(__("Refresh Figures"), () =>
					frappe.call("meptor_mis.mis.review.refresh_review", { name: frm.doc.name }).then(() => frm.reload_doc())
				);
			}
			frm.add_custom_button(__("Download Excel"), () => {
				window.open(`/api/method/meptor_mis.mis.review.download_xlsx?name=${encodeURIComponent(frm.doc.name)}`);
			});
			frm.add_custom_button(__("Download PDF"), () => {
				window.open(`/api/method/frappe.utils.print_format.download_pdf?doctype=Meptor%20MIS%20Review&name=${encodeURIComponent(frm.doc.name)}&format=Meptor%20MIS%20Review&no_letterhead=1&orientation=Landscape`);
			});
		}
	},
	after_save(frm) {
		if (!frm.doc.snapshot_json) {
			frappe.call("meptor_mis.mis.review.refresh_review", { name: frm.doc.name }).then(() => frm.reload_doc());
		}
	},
});
