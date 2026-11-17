const { execFileSync } = require("child_process");
const path = require("path");
const F = "http://mis.localhost:8080";
const MB = "http://localhost:3000";

/** Collect console errors, page errors and failed HTTP requests (>=400) for one page. */
function watch(page, { ignore = [] } = {}) {
	const issues = [];
	const skip = (t) => ignore.some((r) => r.test(t));
	page.on("console", (m) => { if (m.type() === "error" && !skip(m.text())) issues.push("console: " + m.text().slice(0, 200)); });
	page.on("pageerror", (e) => issues.push("pageerror: " + String(e).slice(0, 200) + " @ " + (e.stack || "").split(/\r?\n/).slice(1, 4).join(" | ").slice(0, 400)));
	page.on("response", (r) => { if (r.status() >= 400 && !skip(r.url())) issues.push(`http ${r.status()}: ${r.url().slice(0, 160)}`); });
	page.on("requestfailed", (r) => { const t = `${r.failure()?.errorText} ${r.url()}`; if (!/ERR_ABORTED/.test(t) && !skip(t)) issues.push("failed: " + t.slice(0, 160)); });
	return issues;
}

/** Call a Frappe API from inside a logged-in desk page (uses the page's CSRF token). */
async function frappeCall(page, method, args = {}, httpMethod = "POST") {
	return page.evaluate(async ({ method, args, httpMethod }) => {
		const opts = { method: httpMethod, headers: { "Content-Type": "application/json", "X-Frappe-CSRF-Token": window.frappe?.csrf_token || "" } };
		let url = "/api/method/" + method;
		if (httpMethod === "GET") url += "?" + new URLSearchParams(Object.entries(args).map(([k, v]) => [k, typeof v === "string" ? v : JSON.stringify(v)]));
		else opts.body = JSON.stringify(args);
		const r = await fetch(url, opts);
		const j = await r.json().catch(() => ({}));
		if (!r.ok) throw new Error(`${method} -> ${r.status} ${JSON.stringify(j).slice(0, 300)}`);
		return j.message;
	}, { method, args, httpMethod });
}

/** Server-side cleanup of QA test records (runs bench python inside the backend container). */
function cleanupQaRecords() {
	const script = path.join(__dirname, "..", "cleanup_qa.py");
	const out = execFileSync("wsl", ["-d", "MeptorFrappe", "--", "bash", "-c",
		"docker exec -i meptor-hr-backend-1 bash -c 'cd /home/frappe/frappe-bench/sites && ../env/bin/python -W ignore -'"],
		{ input: require("fs").readFileSync(script), encoding: "utf8" });
	return out.trim();
}

module.exports = { F, MB, watch, frappeCall, cleanupQaRecords };
