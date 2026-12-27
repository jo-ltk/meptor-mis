/**
 * Business Development showcase data: a realistic, fully linked sample pipeline
 * (companies -> enquiries -> follow-ups -> quotations -> work orders -> invoices -> payments)
 * spread over the last six months, so the BD dashboard, registers and charts have something to show.
 *
 * Every row id is derived from the run id, so the whole set can be removed exactly:
 *   tsx --conditions=react-server scripts/seed-bd-showcase.ts --run-id SHOWCASE-2026-11            (seed)
 *   tsx --conditions=react-server scripts/seed-bd-showcase.ts --run-id SHOWCASE-2026-11 --cleanup  (remove)
 *
 * Connection: DATABASE_MIGRATION_URL (owner/migrator role; bypasses RLS). The URL is never printed.
 * A non-localhost database additionally requires --confirm-remote. Take a backup first.
 * Local PGlite: DATABASE_MIGRATION_URL=pglite:./.data/pglite (stop the dev server first; run with --tsconfig tsconfig.json).
 * Created rows are attributed to the oldest active administrator; no users are created.
 */
import { createHash } from "node:crypto"
import postgres from "postgres"

const args = process.argv.slice(2)
const flag = (name: string) => args.includes(name)
const runIdIndex = args.indexOf("--run-id")
const rawRunId = runIdIndex >= 0 ? args[runIdIndex + 1] : undefined
const allowed = new Set(["--cleanup", "--confirm-remote", "--run-id", rawRunId])
if (!rawRunId || args.some((a) => !allowed.has(a))) {
  console.error("Usage: tsx --conditions=react-server scripts/seed-bd-showcase.ts --run-id <ID> [--cleanup] [--confirm-remote]")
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
  const bytes = createHash("sha256").update(`meptor-bd-showcase:${runId}:${type}:${index}`).digest().subarray(0, 16)
  bytes[6] = (bytes[6] & 0x0f) | 0x50
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = bytes.toString("hex")
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}
const docNo = (prefix: string, date: string, type: string, i: number) =>
  `${prefix}-${date.slice(0, 4)}-${rowId(type, i).replace(/-/g, "").slice(0, 8).toUpperCase()}`
const today = new Date().toISOString().slice(0, 10)
function addDays(date: string, days: number) {
  const d = new Date(`${date}T00:00:00.000Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}
const minDate = (a: string, b: string) => (a < b ? a : b)
const NOTE = `Sample data (${runId}) - safe to remove.`

// ---------------------------------------------------------------- fixture data (fictional companies)
const COMPANIES = [
  ["Sahyadri Precision Engineering", "Manufacturing", "Anil Menon", "Kochi, Kerala"],
  ["BlueWave Logistics Pvt Ltd", "Logistics", "Priya Nair", "Chennai, Tamil Nadu"],
  ["Greenleaf Agro Foods", "Food Processing", "Ravi Kumar", "Coimbatore, Tamil Nadu"],
  ["Coastal Marine Services", "Marine", "Thomas Mathew", "Mangaluru, Karnataka"],
  ["Nimbus Software Labs", "Technology", "Sneha Iyer", "Bengaluru, Karnataka"],
  ["Vertex Healthcare Solutions", "Healthcare", "Dr. Farah Khan", "Hyderabad, Telangana"],
  ["Malabar Spice Exporters", "Trading", "Abdul Rahman", "Kozhikode, Kerala"],
  ["Deccan Infra Projects", "Construction", "Suresh Reddy", "Pune, Maharashtra"],
  ["Orion Retail Ventures", "Retail", "Meera Joshi", "Mumbai, Maharashtra"],
  ["Kaveri Textiles", "Textiles", "Lakshmi Prasad", "Tiruppur, Tamil Nadu"],
  ["Summit Power Systems", "Energy", "Vikram Singh", "Ahmedabad, Gujarat"],
  ["Lotus Hospitality Group", "Hospitality", "Neha Kapoor", "Goa"],
  ["Trident Auto Components", "Automotive", "Rajesh Pillai", "Chennai, Tamil Nadu"],
  ["Evergreen Pharma Ltd", "Pharmaceuticals", "Dr. Arun Varghese", "Thiruvananthapuram, Kerala"],
  ["Skyline Facility Management", "Services", "Kiran Das", "Bengaluru, Karnataka"],
] as const

const SERVICES = [
  {
    title: "Bulk recruitment drive",
    lines: [
      ["Sourcing & screening (per hire)", 12, 18000_00],
      ["Assessment centre setup", 1, 45000_00],
    ],
  },
  {
    title: "Leadership hiring mandate",
    lines: [
      ["Executive search - retainer", 1, 150000_00],
      ["Psychometric assessments", 3, 12000_00],
    ],
  },
  {
    title: "Overseas placement programme",
    lines: [
      ["Candidate placement fee", 6, 35000_00],
      ["Visa & documentation support", 6, 8000_00],
    ],
  },
  {
    title: "Campus hiring partnership",
    lines: [
      ["Campus drive coordination", 2, 60000_00],
      ["Pre-placement training (per batch)", 2, 40000_00],
    ],
  },
  {
    title: "Contract staffing - 6 months",
    lines: [
      ["Contract staff (per person-month)", 24, 22000_00],
      ["Payroll administration", 6, 9000_00],
    ],
  },
  {
    title: "HR process consulting",
    lines: [
      ["Consulting days", 10, 25000_00],
      ["Policy handbook", 1, 75000_00],
    ],
  },
] as const

// Enquiry plan: [companyIndex, daysAgo, status, priority, serviceIndex, quotationStatus | null]
type Plan = [number, number, string, string, number, string | null]
const PLAN: Plan[] = [
  [0, 170, "Work Confirmed", "high", 0, "Accepted"],
  [1, 160, "Work Confirmed", "normal", 4, "Accepted"],
  [2, 150, "Not Interested", "low", 3, null],
  [3, 140, "Work Confirmed", "high", 2, "Accepted"],
  [4, 128, "Quoted", "normal", 5, "Rejected"],
  [5, 120, "Work Confirmed", "high", 1, "Accepted"],
  [6, 110, "Closed - No Response", "low", 2, null],
  [7, 100, "Work Confirmed", "normal", 0, "Accepted"],
  [8, 92, "Quoted", "normal", 4, "Expired"],
  [9, 85, "Work Confirmed", "high", 4, "Accepted"],
  [10, 76, "Work Confirmed", "normal", 1, "Accepted"],
  [11, 68, "Interested", "normal", 3, null],
  [12, 60, "Work Confirmed", "high", 0, "Accepted"],
  [13, 52, "Quoted", "high", 5, "Sent"],
  [14, 45, "Follow-up Required", "normal", 4, null],
  [0, 38, "Work Confirmed", "normal", 5, "Accepted"],
  [4, 30, "Quoted", "normal", 3, "Sent"],
  [5, 24, "Interested", "high", 2, "Draft"],
  [1, 18, "Follow-up Required", "normal", 1, null],
  [7, 12, "New", "normal", 0, null],
  [9, 8, "Interested", "low", 3, null],
  [12, 5, "New", "high", 2, null],
  [2, 3, "New", "normal", 5, null],
  [10, 1, "New", "low", 4, null],
]
// Per accepted quotation (in order): [workStatus, invoiceFraction (0 = not invoiced), paidFraction of invoice, invoice offset days]
const WORK: [string, number, number, number][] = [
  ["Completed", 1, 1, 25],
  ["Completed", 1, 1, 30],
  ["Completed", 1, 0.6, 28],
  ["In Progress", 0.5, 1, 20],
  ["In Progress", 0.5, 0, 15],
  ["Completed", 1, 0.5, 30],
  ["In Progress", 0.4, 0, 10],
  ["Not Started", 0, 0, 0],
  ["On Hold", 0, 0, 0],
]
const METHODS = ["Bank Transfer", "NEFT", "UPI", "Cheque"]
const OUTCOMES = ["Connected", "Callback Requested", "Interested", "No Response"]

// Minimal tagged-template client shared by postgres.js and PGlite (rows come back as plain objects).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>
type Tag = ((strings: TemplateStringsArray, ...values: unknown[]) => Promise<Row[]>) & { json: (value: unknown) => unknown }
type Client = { begin<T>(fn: (tx: Tag) => Promise<T>): Promise<T>; end(): Promise<void> }

async function connect(): Promise<Client> {
  if (isPglite) {
    // The app's own opener: same extensions, and the lock file refuses while the dev server holds the database.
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
          tag.json = (value) => JSON.stringify(value)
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
        tag.json = (value) => t.json(value as never)
        return fn(tag)
      }) as never,
    end: () => client.end(),
  }
}

async function seed(sql: Client) {
  return sql.begin(async (tx) => {
    const admins = await tx`select id from "user" where role = 'admin' and coalesce(banned, false) = false order by created_at asc limit 1`
    if (!admins.length) throw new Error("No active administrator found to attribute the sample data to.")
    const adminId: string = admins[0].id
    const staff = (
      await tx`select id from "user" where role in ('admin','manager','employee') and coalesce(banned, false) = false order by created_at asc limit 4`
    ).map((u) => u.id as string)
    const assignee = (i: number) => staff[i % staff.length]
    const leadSources = (await tx`select id from bd_lead_sources where active order by sort_order, id`).map((r) => r.id as number)
    const serviceTypes = (await tx`select id from bd_service_types where active order by sort_order, id`).map((r) => r.id as number)
    const pickLookup = (list: number[], i: number) => (list.length ? list[i % list.length] : null)

    const [existing] = await tx`select count(*)::int as n from bd_companies where id = ${rowId("company", 0)}`
    if (existing.n > 0) throw new Error(`Run ${runId} is already seeded. Use --cleanup first or choose another run id.`)

    for (let c = 0; c < COMPANIES.length; c++) {
      const [name, industry, contact, address] = COMPANIES[c]
      const slug = name
        .toLowerCase()
        .replace(/[^a-z]+/g, "")
        .slice(0, 14)
      await tx`insert into bd_companies (id, name, industry, contact, phone, email, address, notes, created_by, created_at, updated_at)
        values (${rowId("company", c)}, ${name}, ${industry}, ${contact}, ${`+91 98${String(4710000 + c * 7919).slice(0, 8)}`},
          ${`contact@${slug}.example.com`}, ${address}, ${NOTE}, ${adminId}, ${addDays(today, -180 + c)}, ${addDays(today, -180 + c)})`
      await tx`insert into bd_company_history (id, company_id, changes, actor_id, changed_at)
        values (${rowId("company-history", c)}, ${rowId("company", c)}, ${tx.json({ showcaseRunId: runId, created: { from: null, to: name } })}, ${adminId}, ${addDays(today, -180 + c)})`
    }

    let quoteIndex = 0
    let acceptedIndex = 0
    let paymentIndex = 0
    const totals = { companies: COMPANIES.length, enquiries: 0, followUps: 0, quotations: 0, workOrders: 0, invoices: 0, payments: 0 }
    for (let e = 0; e < PLAN.length; e++) {
      const [c, daysAgo, status, priority, svc, quoteStatus] = PLAN[e]
      const enquiryId = rowId("enquiry", e)
      const enquiryDate = addDays(today, -daysAgo)
      const service = SERVICES[svc]
      const [, , contact] = COMPANIES[c]
      await tx`insert into bd_enquiries (id, company_id, contact, phone, email, enquiry_date, lead_source_id, service_type_id, description, assignee_id, priority, status, notes, created_by, created_at, updated_at)
        values (${enquiryId}, ${rowId("company", c)}, ${contact}, null, null, ${enquiryDate}, ${pickLookup(leadSources, e)}, ${pickLookup(serviceTypes, svc)},
          ${service.title}, ${assignee(e)}, ${priority}, ${status}, ${NOTE}, ${adminId}, ${enquiryDate}, ${enquiryDate})`
      await tx`insert into bd_enquiry_history (id, enquiry_id, changes, actor_id, changed_at)
        values (${rowId("enquiry-history", e)}, ${enquiryId}, ${tx.json({ showcaseRunId: runId, status: { from: null, to: status } })}, ${adminId}, ${enquiryDate})`
      totals.enquiries++

      // Follow-ups: up to 3 logged attempts (only in the past), plus an open task for live enquiries.
      const attempts = status === "New" ? 0 : Math.min(3, 1 + (e % 3))
      for (let a = 0; a < attempts; a++) {
        const when = minDate(addDays(enquiryDate, 2 + a * 4), today)
        await tx`insert into bd_follow_ups (id, enquiry_id, attempt_number, scheduled_date, actual_date, outcome, notes, next_action, performed_by, created_at)
          values (${rowId(`follow-up-${e}`, a)}, ${enquiryId}, ${a + 1}, ${when}, ${when}, ${OUTCOMES[(e + a) % OUTCOMES.length]},
            ${`Discussed ${service.title.toLowerCase()} requirements.`}, ${a === attempts - 1 ? "Share proposal" : "Call back"}, ${assignee(e)}, ${when})`
        totals.followUps++
      }
      if (["New", "Follow-up Required", "Interested", "Quoted"].includes(status)) {
        await tx`insert into bd_followup_tasks (id, enquiry_id, scheduled_date, next_action, status, created_by)
          values (${rowId("follow-up-task", e)}, ${enquiryId}, ${addDays(today, (e % 6) - 2)},
            ${status === "Quoted" ? "Follow up on quotation" : status === "New" ? "First call with client" : "Schedule requirement meeting"}, 'Pending', ${adminId})`
      }
      if (!quoteStatus) continue

      // Quotation with itemised lines, 18% GST.
      const quoteId = rowId("quotation", quoteIndex)
      const quoteDate = minDate(addDays(enquiryDate, 6), today)
      let subtotal = 0,
        discount = 0,
        tax = 0
      const items = service.lines.map(([desc, qty, price], li) => {
        const gross = qty * price
        const disc = quoteIndex % 3 === 0 && li === 0 ? Math.round(gross * 0.05) : 0
        const t = Math.floor(((gross - disc) * 1800) / 10000)
        subtotal += gross
        discount += disc
        tax += t
        return { desc, qty, price, gross, disc, t, total: gross - disc + t }
      })
      const amount = subtotal - discount + tax
      const quoteNumber = docNo("QT", quoteDate, "quote-no", quoteIndex)
      await tx`insert into bd_quotations (id, quote_number, company_id, enquiry_id, service_type_id, quote_date, valid_until, description, amount_minor, subtotal_minor, discount_minor, tax_minor, currency, status, created_by, created_at, updated_at)
        values (${quoteId}, ${quoteNumber}, ${rowId("company", c)}, ${enquiryId}, ${pickLookup(serviceTypes, svc)}, ${quoteDate}, ${addDays(quoteDate, 30)},
          ${service.title}, ${amount}, ${subtotal}, ${discount}, ${tax}, 'INR', ${quoteStatus}, ${adminId}, ${quoteDate}, ${quoteDate})`
      for (let li = 0; li < items.length; li++) {
        const it = items[li]
        await tx`insert into bd_quotation_items (id, quotation_id, line_no, description, quantity_milli, unit_price_minor, discount_minor, tax_rate_bp, gross_minor, tax_minor, total_minor, created_at)
          values (${rowId(`quote-item-${quoteIndex}`, li)}, ${quoteId}, ${li + 1}, ${it.desc}, ${it.qty * 1000}, ${it.price}, ${it.disc}, 1800, ${it.gross}, ${it.t}, ${it.total}, ${quoteDate})`
      }
      const path = quoteStatus === "Draft" ? ["Draft"] : quoteStatus === "Sent" ? ["Draft", "Sent"] : ["Draft", "Sent", quoteStatus]
      for (let h = 0; h < path.length; h++) {
        await tx`insert into bd_quotation_history (id, quotation_id, from_status, to_status, reason, actor_id, changed_at)
          values (${rowId(`quote-history-${quoteIndex}`, h)}, ${quoteId}, ${h === 0 ? null : path[h - 1]}, ${path[h]}, null, ${adminId}, ${minDate(addDays(quoteDate, h * 3), today)})`
      }
      quoteIndex++
      totals.quotations++
      if (quoteStatus !== "Accepted") continue

      // Work order, invoice and payments for accepted quotations.
      const [workStatus, invoiceFraction, paidFraction, invoiceOffset] = WORK[acceptedIndex % WORK.length]
      const workId = rowId("work-order", acceptedIndex)
      const start = minDate(addDays(quoteDate, 7), today)
      const orderNumber = docNo("WO", start, "work-no", acceptedIndex)
      await tx`insert into bd_work_orders (id, order_number, company_id, enquiry_id, quotation_id, description, agreed_amount_minor, currency, start_date, expected_end_date, actual_end_date, assignee_id, status, created_by, created_at, updated_at)
        values (${workId}, ${orderNumber}, ${rowId("company", c)}, ${enquiryId}, ${quoteId}, ${service.title}, ${amount}, 'INR', ${start}, ${addDays(start, 60)},
          ${workStatus === "Completed" ? minDate(addDays(start, 50), today) : null}, ${assignee(e)}, ${workStatus}, ${adminId}, ${start}, ${start})`
      await tx`insert into bd_work_history (id, work_order_id, from_status, to_status, note, actor_id, changed_at)
        values (${rowId("work-history", acceptedIndex)}, ${workId}, null, ${workStatus}, ${"Work order created from accepted quotation."}, ${adminId}, ${start})`
      totals.workOrders++

      if (invoiceFraction > 0) {
        const invoiceId = rowId("invoice", acceptedIndex)
        const invoiceDate = minDate(addDays(start, invoiceOffset), today)
        const invoiceAmount = Math.round(amount * invoiceFraction)
        await tx`insert into bd_invoices (id, invoice_number, company_id, work_order_id, invoice_date, due_date, amount_minor, currency, status, created_by, created_at)
          values (${invoiceId}, ${docNo("INV", invoiceDate, "invoice-no", acceptedIndex)}, ${rowId("company", c)}, ${workId}, ${invoiceDate}, ${addDays(invoiceDate, 30)},
            ${invoiceAmount}, 'INR', 'Issued', ${adminId}, ${invoiceDate})`
        totals.invoices++
        const paid = Math.round(invoiceAmount * paidFraction)
        // Full payments arrive in one go; partial ones as a single part payment.
        if (paid > 0) {
          const paymentId = rowId("payment", paymentIndex)
          const payDate = minDate(addDays(invoiceDate, 12 + (acceptedIndex % 3) * 6), today)
          await tx`insert into bd_payments (id, company_id, payment_date, amount_minor, currency, method, reference, notes, idempotency_key, recorded_by, created_at)
            values (${paymentId}, ${rowId("company", c)}, ${payDate}, ${paid}, 'INR', ${METHODS[paymentIndex % METHODS.length]},
              ${`UTR${rowId("payment-ref", paymentIndex).replace(/-/g, "").slice(0, 10).toUpperCase()}`}, ${NOTE}, ${`showcase:${runId}:payment:${paymentIndex}`}, ${adminId}, ${payDate})`
          await tx`insert into bd_payment_allocations (id, payment_id, invoice_id, amount_minor, allocated_at, created_by, created_at)
            values (${rowId("allocation", paymentIndex)}, ${paymentId}, ${invoiceId}, ${paid}, ${payDate}, ${adminId}, ${payDate})`
          paymentIndex++
          totals.payments++
        }
      }
      acceptedIndex++
    }
    return totals
  })
}

async function cleanup(sql: Client) {
  return sql.begin(async (tx) => {
    const companyIds = COMPANIES.map((_, i) => rowId("company", i))
    // Everything hanging off the sample companies is sample data (including anything added while demoing).
    const enquiryIds = (await tx`select id from bd_enquiries where company_id = any(${companyIds})`).map((r) => r.id)
    const quoteIds = (await tx`select id from bd_quotations where company_id = any(${companyIds}) or enquiry_id = any(${enquiryIds})`).map(
      (r) => r.id,
    )
    const workIds = (await tx`select id from bd_work_orders where company_id = any(${companyIds}) or quotation_id = any(${quoteIds})`).map(
      (r) => r.id,
    )
    const invoiceIds = (await tx`select id from bd_invoices where company_id = any(${companyIds}) or work_order_id = any(${workIds})`).map(
      (r) => r.id,
    )
    const paymentIds = (await tx`select id from bd_payments where company_id = any(${companyIds})`).map((r) => r.id)

    // Refuse if a payment of a real company was allocated to a sample invoice: that needs a human decision.
    const foreign =
      await tx`select count(*)::int as n from bd_payment_allocations where invoice_id = any(${invoiceIds}) and not (payment_id = any(${paymentIds}))`
    if (foreign[0].n > 0)
      throw new Error(`${foreign[0].n} allocation(s) from non-sample payments point at sample invoices. Nothing was deleted.`)

    const counts: Record<string, number> = {}
    const del = async (name: string, q: Promise<Row[]>) => {
      counts[name] = (await q).length
    }
    // Reversal allocations/payments reference the originals, so they go first.
    await del(
      "payment_allocations(reversals)",
      tx`delete from bd_payment_allocations where payment_id = any(${paymentIds}) and reverses_allocation_id is not null returning id`,
    )
    await del(
      "payment_allocations",
      tx`delete from bd_payment_allocations where payment_id = any(${paymentIds}) or invoice_id = any(${invoiceIds}) returning id`,
    )
    await del(
      "payments(reversals)",
      tx`delete from bd_payments where id = any(${paymentIds}) and reverses_payment_id is not null returning id`,
    )
    await del("payments", tx`delete from bd_payments where id = any(${paymentIds}) returning id`)
    await del("invoices", tx`delete from bd_invoices where id = any(${invoiceIds}) returning id`)
    await del("work_history", tx`delete from bd_work_history where work_order_id = any(${workIds}) returning id`)
    await del("work_orders", tx`delete from bd_work_orders where id = any(${workIds}) returning id`)
    await del("quotation_items", tx`delete from bd_quotation_items where quotation_id = any(${quoteIds}) returning id`)
    await del("quotation_history", tx`delete from bd_quotation_history where quotation_id = any(${quoteIds}) returning id`)
    await del("quotations", tx`delete from bd_quotations where id = any(${quoteIds}) returning id`)
    await del("follow_ups", tx`delete from bd_follow_ups where enquiry_id = any(${enquiryIds}) returning id`)
    await del("followup_tasks", tx`delete from bd_followup_tasks where enquiry_id = any(${enquiryIds}) returning id`)
    await del("enquiry_history", tx`delete from bd_enquiry_history where enquiry_id = any(${enquiryIds}) returning id`)
    await del("enquiries", tx`delete from bd_enquiries where id = any(${enquiryIds}) returning id`)
    await del("company_history", tx`delete from bd_company_history where company_id = any(${companyIds}) returning id`)
    await del("companies", tx`delete from bd_companies where id = any(${companyIds}) returning id`)
    return counts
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
    console.error(error instanceof Error ? error.message : "Showcase seeding failed.")
    process.exitCode = 1
  })
