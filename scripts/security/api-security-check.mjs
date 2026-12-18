/**
 * Phase 9 — deterministic API security smoke test against an authorised LOCAL target only.
 * Unauthenticated access, invalid input, method misuse, security headers, CORS, information disclosure.
 * No secrets printed. No production targets. No destructive requests (all GET/unauth, plus safe POST invalid-body).
 */
const BASE = process.env.TARGET_URL || "http://localhost:3005"
if (!/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(new URL(BASE).origin)) {
  console.error("Refusing non-local target")
  process.exit(2)
}

const results = []
let passed = 0,
  failed = 0
function check(name, cond, detail = "") {
  results.push({ name, ok: !!cond, detail })
  if (cond) passed++
  else failed++
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}${detail ? "  :: " + detail : ""}`)
}

async function req(path, init = {}) {
  try {
    const r = await fetch(BASE + path, { redirect: "manual", ...init })
    const text = await r.text()
    return { status: r.status, headers: r.headers, body: text.slice(0, 500), ok: true }
  } catch (e) {
    return { status: 0, error: String(e.message || e), ok: false }
  }
}

// Representative API endpoints (no auth). Require auth or reject.
const PROTECTED = [
  "/api/organisations",
  "/api/organisations/current",
  "/api/organisations/current/members",
  "/api/organisations/current/invitations",
  "/api/organisations/current/billing/subscription",
  "/api/organisations/current/billing/history",
  "/api/organisations/current/billing/plans",
  "/api/organisations/current/integrations",
  "/api/organisations/switch",
  "/api/organisations/current/billing/overview",
  "/api/platform/organisations",
  "/api/platform/billing/overview",
  "/api/platform/billing/subscriptions",
  "/api/platform/billing/invoices",
  "/api/platform/billing/plans",
  "/api/business-development/companies",
  "/api/business-development/invoices/00000000-0000-4000-8000-000000000000/balance",
  "/api/exports/leads",
  "/api/exports/income",
  "/api/exports/business-development",
  "/api/imports/00000000-0000-4000-8000-000000000000/file",
  "/api/imports/00000000-0000-4000-8000-000000000000/rejected",
  "/api/storage/upload",
  "/api/organisations/current/billing/subscription".replace("subscription", "plans"),
  "/api/platform/organisations/00000000-0000-4000-8000-000000000000/status",
]

console.log("=== Unauthenticated access control ===")
for (const p of PROTECTED) {
  const r = await req(p)
  const denied = r.status === 401 || r.status === 403 || r.status === 404 || r.status === 400 || (r.status >= 300 && r.status < 400)
  const leaksData = r.body && /organisation_id|provider_secret|encrypted_secret|payload_json|@/.test(r.body) && !/error/i.test(r.body)
  check(`unauth ${p} denied`, denied && !leaksData, `status=${r.status}`)
}

// Platform admin endpoints must not be accessible unauthenticated
console.log("=== Platform admin protection ===")
for (const p of [
  "/api/platform/organisations",
  "/api/platform/billing/overview",
  "/api/platform/billing/plans",
  "/api/platform/organisations/00000000-0000-4000-8000-000000000000/status",
]) {
  const r = await req(p)
  check(`platform ${p} unauth denied`, r.status === 401 || r.status === 403 || r.status === 404, `status=${r.status}`)
}

// Webhook endpoint must require valid signature
console.log("=== Razorpay webhook ===")
let r = await req("/api/webhooks/razorpay", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ event: "test" }),
})
check("webhook without signature rejected", r.status === 400 || r.status === 401, `status=${r.status}`)
r = await req("/api/webhooks/razorpay", {
  method: "POST",
  headers: { "content-type": "application/json", "x-razorpay-signature": "invalid", "x-razorpay-event-id": "evt_test_1" },
  body: JSON.stringify({ event: "payment.captured" }),
})
check("webhook with invalid signature rejected", r.status === 401 || r.status === 400, `status=${r.status}`)
// method misuse on webhook
r = await req("/api/webhooks/razorpay")
check("webhook GET not allowed", r.status === 405 || r.status === 404 || r.status === 401, `status=${r.status}`)

// Invalid JSON / unexpected content types on an authed-ish POST endpoint (unauthenticated first)
console.log("=== Input validation (unauthenticated) ===")
r = await req("/api/organisations/switch", { method: "POST", headers: { "content-type": "application/json" }, body: "{not valid json" })
check(
  "invalid JSON handled gracefully (not 200, no stack)",
  r.status !== 200 && !/at\s+\w+\.\w+|node_modules|SyntaxError/.test(r.body),
  `status=${r.status}`,
)
r = await req("/api/organisations/switch", { method: "POST", headers: { "content-type": "text/plain" }, body: "organisationId=x" })
check("unexpected content-type handled", r.status !== 200, `status=${r.status}`)
r = await req("/api/organisations/switch", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ organisationId: "not-a-uuid", extra: "x".repeat(10000) }),
})
check("invalid uuid + oversized extra handled", r.status !== 200 && !/at\s+\w+\.\w+|node_modules/.test(r.body), `status=${r.status}`)

// HTTP method misuse
console.log("=== HTTP method handling ===")
for (const m of ["PUT", "DELETE", "PATCH", "OPTIONS"]) {
  const r = await req("/api/organisations", { method: m })
  check(`${m} /api/organisations not 500`, r.status !== 500, `status=${r.status}`)
}

// Security headers on a public page
console.log("=== Security headers ===")
r = await req("/login")
const h = r.headers
check(
  "X-Content-Type-Options: nosniff",
  (h.get("x-content-type-options") || "").toLowerCase() === "nosniff",
  h.get("x-content-type-options") || "",
)
check("X-Frame-Options present", !!h.get("x-frame-options"), h.get("x-frame-options") || "")
check("Referrer-Policy present", !!h.get("referrer-policy"), h.get("referrer-policy") || "")
check("Content-Security-Policy present", !!h.get("content-security-policy"), (h.get("content-security-policy") || "").slice(0, 60))
check("no X-Powered-By", !h.get("x-powered-by"))
check("no Server version banner leak", !/(nginx|apache|iis|next)[\/ ].*\d/i.test(h.get("server") || ""), h.get("server") || "")
check("CSP frame-ancestors 'none'", /frame-ancestors\s+'none'/.test(h.get("content-security-policy") || ""))
check("CSP object-src 'none'", /object-src\s+'none'/.test(h.get("content-security-policy") || ""))
// HSTS note (over http it is inert; check presence)
check("Strict-Transport-Security header present", !!h.get("strict-transport-security"), h.get("strict-transport-security") || "")

// CORS: no permissive Access-Control-Allow-Origin on API
console.log("=== CORS ===")
r = await req("/api/organisations", { headers: { Origin: "https://evil.example" } })
const acao = r.headers.get("access-control-allow-origin")
check("no permissive CORS ACAO for API", acao !== "*" && acao !== "https://evil.example", acao || "(none)")
check("no Access-Control-Allow-Credentials wildcard", !(r.headers.get("access-control-allow-credentials") === "true" && acao === "*"))

// Cross-origin POST attempt (CSRF) unauthenticated -> still denied
console.log("=== CSRF / origin ===")
r = await req("/api/organisations/switch", {
  method: "POST",
  headers: { "content-type": "application/json", Origin: "https://evil.example", "sec-fetch-site": "cross-site" },
  body: JSON.stringify({ organisationId: "00000000-0000-4000-8000-000000000000" }),
})
check("cross-origin POST not 200", r.status !== 200, `status=${r.status}`)

// Information disclosure: error responses shouldn't leak stack/SQL
console.log("=== Information disclosure ===")
r = await req("/api/this-route-does-not-exist")
check(
  "unknown route 404 no stack",
  (r.status === 404 || r.status === 401) && !/at\\s+\\w+\\.\\w+|node_modules|Error:/.test(r.body),
  `status=${r.status}`,
)
r = await req("/api/organisations/current/members/%00")
check("null-byte in id no crash", r.status !== 500 || !/at\s+\w+\.\w+|node_modules/.test(r.body), `status=${r.status}`)

// Open redirect check on auth-ish endpoints (unauthenticated): no Location to external host
console.log("=== Open redirect ===")
for (const p of ["/login?next=https://evil.example", "/login?next=//evil.example", "/api/auth/sign-out?callbackURL=https://evil.example"]) {
  const r = await req(p)
  const loc = r.headers.get("location") || ""
  check(
    `no open redirect ${p}`,
    !/^https?:\/\/evil\.example/i.test(loc) && !/^\/\/evil\.example/i.test(loc),
    loc ? "location=" + loc.slice(0, 60) : `status=${r.status}`,
  )
}

console.log(`\nAPI security smoke test: ${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
