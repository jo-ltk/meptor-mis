/**
 * Repeatable speed check of a LOCAL production build (never a hosted site). Steps and targets: docs/performance/SPEED-TEST.md
 *
 *   SPEED_EMAIL=… SPEED_PASSWORD=… node scripts/speed-test.mjs <what> <name=port> [<name=port>…]
 *
 * what: pages | search | exports | changed. Several builds are asked in turn, so all of them see the same computer at the same moment.
 * SPEED_ROUNDS (default 20) is the number of repeat visits. Start the server with MIS_QUERY_LOG=1 and give its log as SPEED_LOG_<name> to
 * also get the number of SQL statements of a repeat visit.
 *
 * changed = the first report after somebody saved a record: before each visit one candidate is touched in the database named by
 * SPEED_CHANGE_DB (postgres://…, this computer only).
 */
import fs from "node:fs"
import postgres from "postgres"

const [what, ...builds] = process.argv.slice(2)
const { SPEED_EMAIL: email, SPEED_PASSWORD: password } = process.env
const rounds = Number(process.env.SPEED_ROUNDS || 20)
if (!["pages", "search", "exports", "changed"].includes(what) || !builds.length || !email || !password) {
  console.error("Usage: SPEED_EMAIL=… SPEED_PASSWORD=… node scripts/speed-test.mjs pages|search|exports|changed <name=port> [<name=port>…]")
  process.exit(2)
}

const changeDb = what === "changed" ? process.env.SPEED_CHANGE_DB : undefined
if (what === "changed" && !["127.0.0.1", "localhost"].includes(URL.canParse(changeDb ?? "") ? new URL(changeDb).hostname : "")) {
  console.error("SPEED_CHANGE_DB must be a test database on this computer.")
  process.exit(2)
}
const db = changeDb && postgres(changeDb, { max: 1 })
/** Touches one candidate, so the figures kept by the server no longer fit. */
const change = () =>
  db &&
  db`UPDATE leads SET updated_at = now() WHERE id = (SELECT id FROM leads WHERE lead_type = 'candidate' AND id >= gen_random_uuid() ORDER BY id LIMIT 1)`

const month = new Date().toISOString().slice(0, 7)
const ROUTES = {
  pages: {
    Dashboard: "/dashboard",
    Candidates: "/dashboard/candidates",
    Employers: "/dashboard/employers",
    Vacancies: "/dashboard/vacancies",
    "Follow-ups": "/dashboard/follow-ups",
    "BD home": "/dashboard/business-development",
    Enquiries: "/dashboard/enquiries",
    Invoices: "/dashboard/invoices",
    Payments: "/dashboard/payments",
    Income: "/dashboard/income",
    Weekly: "/dashboard/weekly",
    Monthly: "/dashboard/monthly",
    Reports: "/dashboard/reports",
  },
  search: {
    "Candidates: name": "/dashboard/candidates?scope=all&q=person%20123",
    "Candidates: phone": "/dashboard/candidates?scope=all&q=8000001234",
    "Candidates: no match": "/dashboard/candidates?scope=all&q=zzqqxx",
    "Ctrl+K: name": "/api/search?q=person%20123",
    "Ctrl+K: no match": "/api/search?q=zzqqxx",
  },
  exports: {
    "Candidates xlsx": "/api/exports/leads?type=candidate",
    "Candidates csv": "/api/exports/leads?type=candidate&format=csv",
    "Income xlsx": "/api/exports/income?format=xlsx",
    "Weekly xlsx": "/api/exports/weekly?x=1",
    "Monthly xlsx": `/api/exports/monthly?month=${month}`,
  },
  changed: {
    Dashboard: "/dashboard",
    Weekly: "/dashboard/weekly",
    Monthly: "/dashboard/monthly",
    "Weekly xlsx": "/api/exports/weekly?x=1",
  },
}[what]

const sites = await Promise.all(
  builds.map(async (b) => {
    const [name, port] = b.split("=")
    const base = `http://localhost:${Number(port)}`
    const res = await fetch(`${base}/api/auth/sign-in/email`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: base },
      body: JSON.stringify({ email, password }),
    })
    if (!res.ok) throw new Error(`${name}: sign-in answered ${res.status}`)
    const cookie = res.headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; ")
    return { name, base, cookie, log: process.env[`SPEED_LOG_${name}`] }
  }),
)

async function visit(site, path, tries = 4) {
  await change()
  const start = performance.now()
  const res = await fetch(site.base + path, { headers: { cookie: site.cookie }, redirect: "manual", signal: AbortSignal.timeout(90_000) })
  let first = 0
  let bytes = 0
  for await (const part of res.body ?? []) {
    first ||= performance.now() - start
    bytes += part.length
  }
  // Exports are limited per person and minute: wait and ask again, the refusal is not a timing.
  if (res.status === 429 && tries) {
    await new Promise((r) => setTimeout(r, Math.min(Number(res.headers.get("retry-after")) || 30, 60) * 1000))
    return visit(site, path, tries - 1)
  }
  if (res.status !== 200) throw new Error(`${site.name} ${path} answered ${res.status}`)
  return { ms: performance.now() - start, first, bytes }
}

const at = (list, share) => [...list].sort((a, b) => a - b)[Math.min(list.length - 1, Math.ceil(list.length * share) - 1)]
const statements = (site) => (site.log ? fs.readFileSync(site.log, "utf8").split("[sql]").length - 1 : 0)

const rows = []
for (const [title, path] of Object.entries(ROUTES)) {
  const seen = new Map(sites.map((s) => [s, []]))
  const cold = new Map()
  const sqlCount = new Map()
  for (const s of sites) cold.set(s, await visit(s, path))
  for (const s of sites) {
    const before = statements(s)
    await visit(s, path)
    if (s.log) {
      await new Promise((r) => setTimeout(r, 150))
      sqlCount.set(s, statements(s) - before)
    }
  }
  for (let i = 0; i < rounds; i++) for (const s of i % 2 ? sites : [...sites].reverse()) seen.get(s).push(await visit(s, path))
  for (const s of sites) {
    const v = seen.get(s)
    rows.push({
      what: title,
      build: s.name,
      "first visit ms": Math.round(cold.get(s).ms),
      "p50 ms": Math.round(
        at(
          v.map((x) => x.ms),
          0.5,
        ),
      ),
      "p95 ms": Math.round(
        at(
          v.map((x) => x.ms),
          0.95,
        ),
      ),
      "first byte p50": Math.round(
        at(
          v.map((x) => x.first),
          0.5,
        ),
      ),
      KB: Math.round(v[0].bytes / 1024),
      SQL: sqlCount.get(s) ?? "",
    })
  }
}
console.table(rows)
await db?.end()
