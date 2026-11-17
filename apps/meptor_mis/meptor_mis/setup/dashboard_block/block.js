// Meptor MIS dashboard. `root_element` is the shadow root supplied by Frappe's Custom HTML Block.
const $ = (sel) => root_element.querySelector(sel);
const ref = (name) => root_element.querySelector(`[data-ref="${name}"]`);
const esc = (s) => frappe.utils.escape_html(s == null ? "" : String(s));
const num = (n) => (n == null ? "–" : Number(n).toLocaleString("en-IN"));
const money = (n, cur) => (n == null ? "–" : format_currency(n, cur, 0));
const nice_date = (d) => (d ? frappe.datetime.str_to_user(d) : "");
const lead_url = (name) => `/crm/leads/${encodeURIComponent(name)}`;
const STORE = "meptor_dashboard_prefs";
let prefs = { period: "month", data_set: null };
try { Object.assign(prefs, JSON.parse(localStorage.getItem(STORE) || "{}")); } catch (e) { /* storage unavailable */ }
let last = null;

function save_prefs() { try { localStorage.setItem(STORE, JSON.stringify(prefs)); } catch (e) { /* ignore */ } }

function press(attr, value) {
	root_element.querySelectorAll(`[data-${attr}]`).forEach((b) => b.setAttribute("aria-pressed", String(b.dataset[attr] === value)));
}

function greeting() {
	const h = new Date().getHours();
	const first = (frappe.boot.user.first_name || frappe.session.user_fullname || "").split(" ")[0];
	const part = h < 12 ? __("Good morning") : h < 17 ? __("Good afternoon") : __("Good evening");
	return first ? `${part}, ${first}` : part;
}

function kpi(label, value, hint, href, extra = "") {
	return `<a class="md-kpi ${extra}" href="${href}"><div class="md-kpi-label">${label}</div>
		<div class="md-kpi-value ${String(value).length > 9 ? "md-small" : ""}">${value}</div>${hint ? `<div class="md-kpi-hint">${hint}</div>` : ""}</a>`;
}

function bars(rows, max) {
	return `<div class="md-bars">${rows.map((r) => `
		<div class="md-bar-row"><span class="md-bar-label" title="${esc(r.label)}">${esc(r.label)}</span>
		<span class="md-bar-track" aria-hidden="true"><span class="md-bar-fill ${r.cls || ""}" style="width:${max ? Math.round((100 * r.value) / max) : 0}%"></span></span>
		<span class="md-bar-value">${num(r.value)}${r.share != null ? ` <small>${r.share}%</small>` : ""}</span></div>`).join("")}</div>`;
}

function render(d) {
	last = d;
	const period_word = d.period === "week" ? __("this week") : __("this month");
	ref("subtitle").textContent = `${greeting()} · ${d.period_label}`;
	press("period", d.period);
	press("set", d.data_set);

	const banner = ref("banner");
	if (d.data_set === "Demo") {
		banner.hidden = false;
		banner.innerHTML = `<span><b>${__("You are looking at DEMO data.")}</b> ${__("These are practice records, not real business figures.")}</span>
			<button type="button" data-set="Live">${__("Show real data")}</button>`;
	} else if (!d.live_lead_count) {
		banner.hidden = false;
		banner.innerHTML = `<span><b>${__("No real enquiries have been recorded yet.")}</b> ${__("Figures below will fill in as the team adds enquiries.")}</span>
			<button type="button" data-set="Demo">${__("Explore with DEMO data")}</button>`;
	} else {
		banner.hidden = true;
	}

	const e = d.enquiries, fu = d.follow_ups;
	const inc = d.income[0] || {};
	ref("kpi-heading").textContent = __("Overview – {0}", [period_word]);
	ref("kpis").innerHTML = [
		kpi(__("All enquiries"), num(e.total), "", "/crm/leads"),
		kpi(__("Candidate enquiries"), num(e.candidate), "", "/crm/leads/view/Candidate Enquiries"),
		kpi(__("Employer enquiries"), num(e.employer), "", "/crm/leads/view/Employer Enquiries"),
		kpi(__("HR service enquiries"), num(e.hr_service), "", "/crm/leads/view/Other HR Services"),
		kpi(__("Follow-ups due"), num(fu.due_today + fu.overdue), fu.overdue ? __("{0} overdue", [num(fu.overdue)]) : __("None overdue"),
			"/crm/leads/view/Follow-ups Due", fu.overdue ? "md-alert" : ""),
		kpi(__("Candidates joined"), num(d.joined), "", "/app/query-report/Weekly MIS"),
		kpi(__("Income received"), money(inc.collected, inc.currency),
			d.income.slice(1).filter((i) => i.collected).map((i) => __("plus {0}", [money(i.collected, i.currency)])).join(", "),
			"/app/query-report/Income vs Target"),
	].join("");

	// follow-ups
	ref("fu-summary").textContent = fu.due_today + fu.overdue
		? __("{0} due today · {1} overdue · {2} coming up in the next 7 days", [num(fu.due_today), num(fu.overdue), num(fu.upcoming)])
		: __("Nothing due today. {0} coming up in the next 7 days.", [num(fu.upcoming)]);
	ref("followups").innerHTML = fu.list.length ? fu.list.map((r) => `
		<div class="md-fu" data-lead="${esc(r.name)}">
			<div><a class="md-fu-name" href="${lead_url(r.name)}">${esc(r.title)}</a>
				<div class="md-fu-meta"><span class="md-pill md-pill-cat">${esc(r.category)}</span> ${esc(r.status)}${r.title !== r.person ? " · " + esc(r.person) : ""}</div></div>
			<div class="md-fu-meta">${r.days_overdue
				? `<span class="md-pill md-pill-over">${__("Overdue {0} day(s)", [r.days_overdue])}</span>`
				: `<span class="md-pill md-pill-today">${__("Due today")}</span>`}
				<div>${r.owner ? esc(r.owner) : __("Not assigned")}${r.remarks ? " · " + esc(r.remarks).slice(0, 80) : ""}</div></div>
			<div class="md-fu-actions">
				${r.mobile_no ? `<a class="md-btn md-btn-ghost md-btn-sm" href="tel:${esc(r.mobile_no)}" aria-label="${__("Call {0}", [esc(r.person)])}">${__("Call")}</a>` : ""}
				<button type="button" class="md-btn md-btn-ghost md-btn-sm" data-act="reschedule">${__("Reschedule")}</button>
				<button type="button" class="md-btn md-btn-primary md-btn-sm" data-act="done">${__("Mark done")}</button>
			</div>
		</div>`).join("") : `<p class="md-empty">${__("You're all caught up – no follow-ups are due or overdue.")}</p>`;

	// sources
	const p = d.platforms, tot = p["Google Ads"] + p["Meta Ads"] + p.Other;
	const share = (v) => (tot ? Math.round((100 * v) / tot) : 0);
	ref("sources").innerHTML = tot ? bars([
		{ label: "Google Ads", value: p["Google Ads"], share: share(p["Google Ads"]) },
		{ label: "Meta Ads", value: p["Meta Ads"], share: share(p["Meta Ads"]), cls: "md-meta" },
		{ label: __("Other sources"), value: p.Other, share: share(p.Other), cls: "md-other" },
	], Math.max(p["Google Ads"], p["Meta Ads"], p.Other)) : `<p class="md-empty">${__("No enquiries {0}.", [period_word])}</p>`;

	// income vs target
	ref("income").innerHTML = `<div class="md-inc">${d.income.map((i) => {
		const pc = i.achievement == null ? null : Math.min(100, i.achievement);
		return `<div><div class="md-inc-top"><span class="md-inc-amount">${money(i.month_collected, i.currency)}</span>
			<span class="md-fu-meta">${i.month_target ? __("Target {0}", [money(i.month_target, i.currency)]) : __("No target set")}</span></div>
			${i.month_target ? `<div class="md-progress ${i.achievement >= 100 ? "" : "md-gold"}" role="img" aria-label="${__("{0}% of target", [i.achievement])}"><span style="width:${pc}%"></span></div>
			<div class="md-fu-meta">${i.achievement >= 100 ? __("Target achieved ({0}%)", [i.achievement]) : __("{0}% of target reached", [i.achievement])}</div>` : ""}</div>`;
	}).join("")}</div>`;

	// funnel
	const fmax = Math.max(...d.funnel.map((f) => f.count), 0);
	ref("funnel").innerHTML = fmax ? bars(d.funnel.map((f) => ({ label: f.stage, value: f.count })), fmax)
		: `<p class="md-empty">${__("No candidate progress recorded {0}.", [period_word])}</p>`;

	// recent
	ref("recent").innerHTML = d.recent.length ? d.recent.map((r) => `<li>
		<span><a href="${lead_url(r.lead)}">${esc(r.lead_name)}</a> · ${esc(r.lead_category)}</span>
		<span>${r.from_status ? `${esc(r.from_status)} → <b>${esc(r.to_status)}</b>` : `${__("New enquiry added")}`}</span>
		<small>${esc(r.changed_by)} · ${esc(frappe.datetime.comment_when(r.changed_on))}</small></li>`).join("")
		: `<li class="md-empty">${__("No updates yet.")}</li>`;
}

function load() {
	root_element.querySelector(".md").classList.add("md-loading");
	return frappe.call({ method: "meptor_mis.api.dashboard.get_summary", args: { period: prefs.period, data_set: prefs.data_set } })
		.then((r) => render(r.message))
		.always(() => root_element.querySelector(".md").classList.remove("md-loading"));
}

function follow_up_dialog(lead, mode) {
	const row = (last.follow_ups.list || []).find((x) => x.name === lead) || {};
	const done = mode === "done";
	const d = new frappe.ui.Dialog({
		title: done ? __("Follow-up done: {0}", [row.title]) : __("Reschedule follow-up: {0}", [row.title]),
		fields: [
			{ fieldname: "note", fieldtype: "Small Text", label: done ? __("What happened?") : __("Reason (optional)"),
			  placeholder: done ? __("e.g. Spoke to candidate, CV requested") : "" },
			{ fieldname: "next_follow_up", fieldtype: "Date", label: done ? __("Next follow-up date (optional)") : __("New follow-up date"),
			  reqd: done ? 0 : 1, default: done ? "" : frappe.datetime.add_days(frappe.datetime.get_today(), 1) },
		],
		primary_action_label: done ? __("Mark as done") : __("Reschedule"),
		primary_action: (v) => {
			d.disable_primary_action();
			frappe.call({
				method: done ? "meptor_mis.api.dashboard.complete_follow_up" : "meptor_mis.api.dashboard.reschedule_follow_up",
				args: { lead, note: v.note, next_follow_up: v.next_follow_up },
			}).then(() => {
				d.hide();
				frappe.show_alert({ message: done ? __("Follow-up marked as done") : __("Follow-up rescheduled"), indicator: "green" });
				load();
			}).always(() => d.enable_primary_action());
		},
	});
	d.show();
}

let search_timer = null;
function search(q) {
	const out = ref("results");
	if (!q || q.length < 2) { out.hidden = true; out.innerHTML = ""; return; }
	frappe.db.get_list("CRM Lead", {
		or_filters: [["lead_name", "like", `%${q}%`], ["organization", "like", `%${q}%`], ["mobile_no", "like", `%${q}%`], ["email", "like", `%${q}%`]],
		fields: ["name", "lead_name", "organization", "lead_category", "status"], limit: 8, order_by: "modified desc",
	}).then((rows) => {
		out.hidden = false;
		out.innerHTML = rows.length ? rows.map((r) => `<li role="option"><a href="${lead_url(r.name)}">
			<span>${esc(r.lead_name)}${r.organization ? ` · ${esc(r.organization)}` : ""}</span><small>${esc(r.lead_category)} · ${esc(r.status)}</small></a></li>`).join("")
			: `<li class="md-empty" style="padding:8px 10px">${__("No matching enquiries")}</li>`;
	});
}

root_element.addEventListener("click", (ev) => {
	const b = ev.target.closest("button");
	if (!b) return;
	if (b.dataset.period) { prefs.period = b.dataset.period; save_prefs(); load(); }
	else if (b.dataset.set) { prefs.data_set = b.dataset.set; save_prefs(); load(); }
	else if (b.dataset.add) { meptor.new_enquiry(b.dataset.add, () => load()); }
	else if (b.dataset.act) { follow_up_dialog(b.closest("[data-lead]").dataset.lead, b.dataset.act); }
});
// read the value now: inside a shadow root the browser clears ev.target once the event has been dispatched
ref("search").addEventListener("input", (ev) => { const q = ev.target.value.trim(); clearTimeout(search_timer); search_timer = setTimeout(() => search(q), 250); });
ref("search").addEventListener("keydown", (ev) => { if (ev.key === "Escape") { ev.target.value = ""; search(""); } });
load();
