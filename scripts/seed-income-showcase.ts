/**
 * Income showcase data: sample recruitment income (income entries, payments received and monthly
 * targets) over the last six months, so the Income and targets page, its charts and the MIS
 * collected-income figures have something to show.
 *
 * Every row id is derived from the run id, so the whole set can be removed exactly:
 *   tsx --conditions=react-server scripts/seed-income-showcase.ts --run-id INCOME-SHOWCASE-2026-11            (seed)
 *   tsx --conditions=react-server scripts/seed-income-showcase.ts --run-id INCOME-SHOWCASE-2026-11 --cleanup  (remove)
 *
 * Rows are stored as live data (is_demo = false) so they show while the app is in live mode.
 * Targets never overwrite an existing target for the same month/type/currency (those are skipped).
 *
 * Connection: DATABASE_MIGRATION_URL (owner/migrator role; bypasses RLS). The URL is never printed.
 * A non-localhost database additionally requires --confirm-remote. Take a backup first.
 * Local PGlite: DATABASE_MIGRATION_URL=pglite:./.data/pglite (stop the dev server first; run with --tsconfig tsconfig.json).
 */
import { createHash } from "node:crypto"
import postgres from "postgres"

const args = process.argv.slice(2)
const flag = (name: string) => args.includes(name)
const runIdIndex = args.indexOf("--run-id")
const rawRunId = runIdIndex >= 0 ? args[runIdIndex + 1] : undefined
const allowed = new Set(["--cleanup", "--confirm-remote", "--run-id", rawRunId])
if (!rawRunId || args.some((a) => !allowed.has(a))) {
  console.error("Usage: tsx --conditions=react-server scripts/seed-income-showcase.ts --run-id <ID> [--cleanup] [--confirm-remote]")
  process.exit(1)
}
const runId = rawRunId.trim().toUpperCase()
if (!/^[A-Z0-9][A-Z0-9_-]{7,47}$/.test(runId)) {
  console.error("Run ID must be 8-48 characters: letters, digits, hyphens or underscores.")
  process.exit(1)
}

const url = process.env.DATABASE_MIGRATION_URL
if (!url) {
  console.error("Set DATABASE_MIGRATION_URL to a PostgreSQL owner/migrator URL or a local pglite: URL.")
  process.exit(1)
}
const isPglite = url.startsWith("pglite:")
if (isPglite) {
  console.log(`Target: local PGlite ${url.slice("pglite:".length)} (run ${runId})`)
} else {
  const target = new URL(url)
  const isLocal = ["localhost", "127.0.0.1", "::1", "[::1]"].includes(target.hostname)
  if (!isLocal && !flag("--confirm-remote")) {
    console.error(`Refusing: ${target.hostname} is not local. Re-run with --confirm-remote after taking a backup.`)
    process.exit(1)
  }
  console.log(`Target: ${target.hostname} / ${decodeURIComponent(target.pathname.slice(1))} (run ${runId})`)
}

function rowId(type: string, index: number) {
  const bytes = createHash("sha256").update(`meptor-income-showcase:${runId}:${type}:${index}`).digest().subarray(0, 16)
  bytes[6] = (bytes[6] & 0x0f) | 0x50
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = bytes.toString("hex")
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}
const runTag = createHash("sha256").update(runId).digest("hex").slice(0, 6).toUpperCase()
const externalId = (i: number) => `INC-SAMPLE-${runTag}-${String(i + 1).padStart(3, "0")}`
const today = new Date().toISOString().slice(0, 10)
function addDays(date: string, days: number) {
  const d = new Date(`${date}T00:00:00.000Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}
const minDate = (a: string, b: string) => (a < b ? a : b)
function monthStart(offset: number) {
  const d = new Date(`${today.slice(0, 7)}-01T00:00:00.000Z`)
  d.setUTCMonth(d.getUTCMonth() + offset)
  return d.toISOString().slice(0, 10)
}
const NOTE = `Sample data (${runId}) - safe to remove.`

// ---------------------------------------------------------------- fixture data
type Type = "candidate" | "employer" | "hr_service"
type Status = "proposed" | "expected" | "invoiced" | "partly_paid" | "paid" | "cancelled"
// [type, days before today, amount (INR), status, short description]
const ENTRIES: [Type, number, number, Status, string][] = [
  ["employer", 172, 85000, "paid", "Placement fee - Senior Mechanical Engineer"],
  ["candidate", 165, 12000, "paid", "Candidate registration and placement - Welder"],
  ["hr_service", 158, 45000, "paid", "Payroll processing - quarterly retainer"],
  ["employer", 150, 120000, "paid", "Bulk hiring - 4 site supervisors"],
  ["candidate", 141, 15000, "paid", "Overseas placement - Electrician"],
  ["employer", 134, 65000, "paid", "Placement fee - Accounts Manager"],
  ["hr_service", 127, 38000, "paid", "HR policy manual and compliance audit"],
  ["candidate", 120, 9500, "paid", "Placement - Office Assistant"],
  ["employer", 112, 140000, "paid", "Bulk hiring - 6 CNC operators"],
  ["hr_service", 104, 52000, "partly_paid", "Recruitment process outsourcing - phase 1"],
  ["candidate", 97, 18000, "paid", "Overseas placement - HVAC Technician"],
  ["employer", 90, 95000, "paid", "Placement fee - Plant Manager"],
  ["candidate", 83, 11000, "cancelled", "Placement - Driver (candidate withdrew)"],
  ["employer", 76, 72000, "paid", "Placement fee - Quality Lead"],
  ["hr_service", 69, 41000, "paid", "Payroll processing - quarterly retainer"],
  ["candidate", 62, 14000, "paid", "Placement - Pipe Fitter"],
  ["employer", 55, 160000, "partly_paid", "Bulk hiring - 8 warehouse associates"],
  ["candidate", 48, 16500, "paid", "Overseas placement - Rigger"],
  ["hr_service", 41, 36000, "invoiced", "Background verification - 30 profiles"],
  ["employer", 34, 88000, "paid", "Placement fee - Project Engineer"],
  ["candidate", 27, 12500, "partly_paid", "Placement - Welder"],
  ["employer", 21, 110000, "invoiced", "Placement fee - Operations Head"],
  ["hr_service", 15, 47000, "invoiced", "Payroll processing - quarterly retainer"],
  ["candidate", 10, 13000, "paid", "Placement - Electrician"],
  ["employer", 7, 78000, "expected", "Placement fee - Sales Manager (offer accepted)"],
  ["candidate", 5, 17000, "expected", "Overseas placement - Scaffolder"],
  ["hr_service", 3, 55000, "proposed", "Training needs assessment"],
  ["employer", 1, 135000, "proposed", "Bulk hiring - 5 nursing staff"],
]
// Monthly collection targets per type (INR) for the last six months and the current month.
const TARGETS: Record<Type, number> = { candidate: 30000, employer: 180000, hr_service: 60000 }
const TARGET_MONTHS = [-6, -5, -4, -3, -2, -1, 0]

// Minimal tagged-template client shared by postgres.js and PGlite (rows come back as plain objects).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>
type Tag = (strings: TemplateStringsArray, ...values: unknown[]) => Promise<Row[]>
type Client = { begin<T>(fn: (tx: Tag) => Promise<T>): Promise<T>; end(): Promise<void> }

async function connect(): Promise<Client> {
  if (isPglite) {
    process.env.DATABASE_URL = url
    const { getDb } = await import("@/db")
    const pg = (getDb() as unknown as { $client: import("@electric-sql/pglite").PGlite }).$client
    return {
      begin: (fn) =>
        pg.transaction((t) => {
          const tag = ((strings: TemplateStringsArray, ...values: unknown[]) =>
            t
              .query<Row>(
                strings.reduce((acc, s, i) => acc + `$${i}` + s),
                values,
              )
              .then((r) => r.rows)) as Tag
          return fn(tag)
        }) as never,
      end: () => pg.close(),
    }
  }
  const client = postgres(url!, { max: 2, onnotice: () => {} })
  return {
    begin: (fn) =>
      client.begin((t) => {
        const tag = ((strings: TemplateStringsArray, ...values: unknown[]) =>
          t(strings, ...(values as never[])) as unknown as Promise<Row[]>) as Tag
        return fn(tag)
      }) as never,
    end: () => client.end(),
  }
}

const entryIds = ENTRIES.map((_, i) => rowId("income", i))
const targetIds = (Object.keys(TARGETS) as Type[]).flatMap((t, ti) => TARGET_MONTHS.map((_, mi) => rowId("target", ti * 100 + mi)))

async function seed(sql: Client) {
  return sql.begin(async (tx) => {
    const [existing] = await tx`select count(*)::int as n from income_entries where id = any(${entryIds})`
    if (existing.n > 0) throw new Error(`Run ${runId} is already seeded. Use --cleanup first or choose another run id.`)
    const admins = await tx`select id from "user" where role = 'admin' and coalesce(banned, false) = false order by created_at asc limit 1`
    const adminId: string | null = admins[0]?.id ?? null

    let payments = 0
    for (const [i, [type, ago, amount, status, description]] of ENTRIES.entries()) {
      const incomeDate = addDays(today, -ago)
      const invoiced = status === "invoiced" || status === "partly_paid" || status === "paid"
      const invoiceDate = invoiced ? minDate(addDays(incomeDate, 3), today) : null
      await tx`insert into income_entries (id, external_id, income_date, income_type, status, amount, currency, invoice_date, notes, extra, is_demo, created_at, updated_at)
        values (${entryIds[i]}, ${externalId(i)}, ${incomeDate}, ${type}, ${status}, ${amount}, 'INR', ${invoiceDate},
          ${`${description}. ${NOTE}`}, ${JSON.stringify({ showcaseRunId: runId })}::jsonb, false, ${incomeDate}, ${incomeDate})`

      // paid: one or two instalments covering the full amount; partly_paid: an advance of about 40%.
      const parts: [number, number][] =
        status === "paid"
          ? amount >= 100000
            ? [
                [0.5, 12],
                [0.5, 30],
              ]
            : [[1, 14]]
          : status === "partly_paid"
            ? [[0.4, 10]]
            : []
      for (const [p, [share, after]] of parts.entries()) {
        const payDate = minDate(addDays(invoiceDate!, after), today)
        const paid = Math.round(amount * share * 100) / 100
        await tx`insert into income_payments (id, income_entry_id, payment_date, amount, currency, reference, dedupe_key, created_at)
          values (${rowId(`payment-${i}`, p)}, ${entryIds[i]}, ${payDate}, ${paid}, 'INR',
            ${`UTR${rowId(`payment-ref-${i}`, p).replace(/-/g, "").slice(0, 10).toUpperCase()}`}, ${`showcase:${runId}:${i}:${p}`}, ${payDate})`
        payments++
      }
    }

    let targets = 0
    let skippedTargets = 0
    for (const [ti, type] of (Object.keys(TARGETS) as Type[]).entries()) {
      for (const [mi, offset] of TARGET_MONTHS.entries()) {
        const inserted =
          await tx`insert into targets (id, period_type, period_start, income_type, target_amount, currency, notes, is_demo, updated_by)
          values (${rowId("target", ti * 100 + mi)}, 'month', ${monthStart(offset)}, ${type}, ${TARGETS[type]}, 'INR', ${NOTE}, false, ${adminId})
          on conflict (period_type, period_start, income_type, currency) do nothing returning id`
        if (inserted.length) targets++
        else skippedTargets++
      }
    }
    return { incomeEntries: ENTRIES.length, payments, targets, skippedTargets }
  })
}

async function cleanup(sql: Client) {
  return sql.begin(async (tx) => {
    const payments = await tx`delete from income_payments where income_entry_id = any(${entryIds}) returning id`
    const entries = await tx`delete from income_entries where id = any(${entryIds}) returning id`
    const targets = await tx`delete from targets where id = any(${targetIds}) returning id`
    return { payments: payments.length, incomeEntries: entries.length, targets: targets.length }
  })
}

connect()
  .then(async (sql) => {
    try {
      const result = flag("--cleanup") ? await cleanup(sql) : await seed(sql)
      console.log(JSON.stringify({ action: flag("--cleanup") ? "cleanup" : "seed", runId, result }, null, 2))
    } finally {
      await sql.end()
    }
  })
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : "Income showcase seeding failed.")
    process.exitCode = 1
  })
