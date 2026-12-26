/**
 * DEMO data generator – synthetic, clearly labelled, SEPARATE database.
 *
 *   pnpm demo:seed      (fills .data/pglite-demo through the real import pipeline)
 *   pnpm demo:reset     (deletes the demo database folder first)
 *
 * Safety: refuses to run unless MIS_ENVIRONMENT=demo (set by scripts/with-env.mjs), refuses in
 * production, and refuses if the target database contains any non-demo record. All names end with
 * "(DEMO)", companies start with "DEMO", e-mails use example.com and phone numbers start +91 00000.
 *
 * It simulates 10 weekly CRM exports: the first is a baseline, later ones reveal stage changes
 * (observed history), and about half the leads also carry exported milestone dates (confirmed history).
 */
import crypto from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import ExcelJS from "exceljs"
import { sql } from "drizzle-orm"
import { closeDb, databaseUrl, getDb } from "@/db"
import { ensureDatabase } from "@/db/bootstrap"
import { requireCurrentOrgId } from "@/db/rls"
import * as s from "@/db/schema"
import { getAuth } from "@/lib/auth"
import { DEFAULT_LOOKUPS, DEFAULT_STAGES } from "@/lib/config/defaults"
import { addDays, addMonths, fiscalYearStart, monthStart, today as todayFn, type ISODate } from "@/lib/dates"
import type { DataType, LeadType } from "@/lib/domain"
import { suggestMapping, templateColumns } from "@/lib/imports/fields"
import { commitBatch, stageImport } from "@/lib/imports/service"
import { setSetting } from "@/lib/settings"
import { getLocalStorage, newStorageKey, sha256 } from "@/lib/storage"

// ───────────────────────────── safety
if (process.env.MIS_ENVIRONMENT !== "demo") {
  console.error("Refusing: run this with `pnpm demo:seed` (MIS_ENVIRONMENT=demo, separate demo database).")
  process.exit(1)
}
if (process.env.NODE_ENV === "production") {
  console.error("Refusing: demo data is never generated in production.")
  process.exit(1)
}
const url = databaseUrl()
if (process.argv.includes("--reset")) {
  if (!url.startsWith("pglite:") || !url.includes("demo")) {
    console.error("Refusing --reset: it only deletes a local PGlite folder whose path contains 'demo'.")
    process.exit(1)
  }
  const dir = path.resolve(url.slice("pglite:".length))
  fs.rmSync(dir, { recursive: true, force: true })
  fs.rmSync(path.resolve(process.env.STORAGE_LOCAL_DIR || ".data/uploads-demo"), { recursive: true, force: true })
  console.log(`Deleted demo database ${dir}`)
}

// ───────────────────────────── deterministic random
let seed = 20261118
function rnd() {
  seed |= 0
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}
const int = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1))
const pick = <T>(xs: readonly T[]) => xs[Math.floor(rnd() * xs.length)]
const chance = (p: number) => rnd() < p

const FIRST = [
  "Aarav",
  "Diya",
  "Kiran",
  "Meera",
  "Rahul",
  "Sneha",
  "Arjun",
  "Fathima",
  "Joseph",
  "Lakshmi",
  "Nikhil",
  "Priya",
  "Rohan",
  "Sara",
  "Vivek",
  "Anjali",
  "Faisal",
  "Gautam",
  "Hari",
  "Irene",
]
const LAST = ["Nair", "Menon", "Pillai", "Kumar", "Thomas", "Varghese", "Iyer", "Das", "Rao", "Khan", "George", "Mathew"]
const ROLES = [
  "Staff Nurse",
  "Accountant",
  "Sales Executive",
  "Electrician",
  "Software Developer",
  "HR Executive",
  "Driver",
  "Warehouse Assistant",
  "Receptionist",
  "Civil Engineer",
]
const PLACES = ["Kochi", "Thiruvananthapuram", "Kozhikode", "Thrissur", "Bengaluru", "Dubai", "Abu Dhabi", "Chennai"]
const OWNERS = ["Demo Recruiter A", "Demo Recruiter B", "Demo Recruiter C", "Demo Consultant D"]
const SOURCES = ["Google Ads", "Google Ads", "Meta Ads", "Facebook", "Instagram", "Website", "Referral"]
const COMPANY = [
  "Harbour",
  "Spice Coast",
  "Lakeview",
  "Malabar",
  "Greenleaf",
  "Coastal",
  "Sunrise",
  "Westgate",
  "Bluewave",
  "Summit",
  "Palm Grove",
  "Riverside",
]
const COMPANY_KIND = ["Hospitals", "Traders", "Logistics", "Builders", "Retail", "Foods", "Tech Solutions", "Engineering"]

type Path = { key: string; date: ISODate }[]
type SimLead = {
  type: LeadType
  id: string
  enquiry: ISODate
  path: Path
  exportsDates: boolean
  data: Record<string, unknown>
  reason: string | null
}

function simulatePath(type: LeadType, enquiry: ISODate, end: ISODate): { path: Path; reason: string | null } {
  const pipeline = DEFAULT_STAGES[type].filter((x) => x.category === "open" || x.category === "won").map((x) => x.key)
  const pathOut: Path = [{ key: pipeline[0], date: enquiry }]
  let i = 0
  let d = enquiry
  let reason: string | null = null
  const advance = type === "candidate" ? 0.78 : type === "employer" ? 0.75 : 0.72
  while (i < pipeline.length - 1) {
    d = addDays(d, int(1, i < 2 ? 4 : 10))
    if (d > end) break
    const r = rnd()
    if (r < advance) {
      i += i > 1 && i < pipeline.length - 2 && chance(0.12) ? 2 : 1
      i = Math.min(i, pipeline.length - 1)
      pathOut.push({ key: pipeline[i], date: d })
    } else if (r < advance + 0.12) {
      const lost = type === "hr_service" && chance(0.5) ? "not_converted" : pick(["rejected", "not_interested", "lost"])
      pathOut.push({ key: lost, date: d })
      reason = pick(DEFAULT_LOOKUPS.non_conversion_reason)
      break
    } else if (r < advance + 0.15) {
      pathOut.push({ key: "on_hold", date: d })
      break
    } else break
  }
  return { path: pathOut, reason }
}

const stageAt = (p: Path, d: ISODate) => [...p].reverse().find((x) => x.date <= d)
const reachedOn = (p: Path, key: string, d: ISODate) => p.find((x) => x.key === key && x.date <= d)?.date ?? null
const labelOf = (type: LeadType, key: string) => DEFAULT_STAGES[type].find((x) => x.key === key)!.label

function phone(n: number) {
  return `+91 00000 ${String(10000 + n).slice(-5)}`
}

async function workbook(type: DataType, rows: Record<string, unknown>[]) {
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet("Export")
  const cols = templateColumns(type)
  ws.addRow(cols)
  for (const r of rows) ws.addRow(cols.map((c) => r[c] ?? null))
  return new Uint8Array(await wb.xlsx.writeBuffer())
}

async function importFile(type: DataType, rows: Record<string, unknown>[], asOf: ISODate, userId: string, label: string) {
  const buf = await workbook(type, rows)
  const key = newStorageKey(requireCurrentOrgId(), "xlsx")
  await getLocalStorage().write(key, buf)
  const filename = `DEMO ${label}.xlsx`
  const staged = await stageImport(getDb(), {
    allowMadeUpPhones: true,
    dataType: type,
    filename,
    storageKey: key,
    buffer: buf,
    fileHash: sha256(buf),
    sheetName: "Export",
    columnMap: suggestMapping(type, templateColumns(type)),
    dateFormat: "DMY",
    defaultCurrency: null,
    reportingDate: asOf,
    userId,
  })
  const res = await commitBatch(getDb(), {
    batchId: staged.batchId,
    userId,
    includeRowIds: [],
    applyUpdates: true,
    acknowledgeDuplicateFile: true,
  })
  console.log(
    `  ${filename}: ${staged.counts.total} rows → +${res.inserted} new, ${res.updated} updated, ${res.unchanged} unchanged, ${res.rejected} rejected`,
  )
}

async function main() {
  await ensureDatabase()
  const db = getDb()
  const [{ live }] = await db
    .select({ live: sql<number>`count(*)::int` })
    .from(s.leads)
    .where(sql`${s.leads.isDemo} = false`)
  const [{ liveIncome }] = await db
    .select({ liveIncome: sql<number>`count(*)::int` })
    .from(s.incomeEntries)
    .where(sql`${s.incomeEntries.isDemo} = false`)
  if (live || liveIncome) {
    console.error("Refusing: this database contains non-demo records. Demo data must live in its own database.")
    process.exit(1)
  }
  const [{ existing }] = await db.select({ existing: sql<number>`count(*)::int` }).from(s.leads)
  if (existing) {
    console.error("Demo data already exists. Use `pnpm demo:reset` to rebuild it from scratch.")
    process.exit(1)
  }
  await setSetting("dataMode", "demo", null)

  // Demo users (one per role). Password from DEMO_ADMIN_PASSWORD or generated and printed once.
  const password = process.env.DEMO_ADMIN_PASSWORD || crypto.randomBytes(12).toString("base64url")
  const users: Record<string, string> = {}
  for (const role of ["admin", "manager", "employee", "viewer"] as const) {
    const email = `demo-${role}@example.com`
    const [u] = await db
      .select()
      .from(s.user)
      .where(sql`${s.user.email} = ${email}`)
    if (u) users[role] = u.id
    else
      users[role] = (
        await getAuth().api.createUser({ body: { email, password, name: `Demo ${role[0].toUpperCase() + role.slice(1)} (DEMO)`, role } })
      ).user.id
  }
  const importer = users.manager

  const T = todayFn("Asia/Kolkata")
  const snapshots: ISODate[] = Array.from({ length: 10 }, (_, i) => addDays(T, -7 * (9 - i)))
  const start = addDays(T, -200)

  // Simulate leads
  const leads: SimLead[] = []
  const counts: Record<LeadType, number> = { candidate: 140, employer: 50, hr_service: 45 }
  let n = 0
  for (const type of ["candidate", "employer", "hr_service"] as LeadType[]) {
    for (let i = 1; i <= counts[type]; i++) {
      n++
      const enquiry = addDays(start, Math.floor(Math.pow(rnd(), 0.8) * 200))
      const { path: p, reason } = simulatePath(type, enquiry, T)
      const company = `DEMO ${pick(COMPANY)} ${pick(COMPANY_KIND)}`
      const person = `${pick(FIRST)} ${pick(LAST)} (DEMO)`
      leads.push({
        type,
        id: `${type === "candidate" ? "CAN" : type === "employer" ? "EMP" : "HRS"}-${String(1000 + i)}`,
        enquiry,
        path: p,
        exportsDates: chance(0.55),
        reason,
        data: {
          name: type === "candidate" ? person : company,
          contact: person,
          phone: phone(n),
          email: `demo.${type}.${i}@example.com`,
          source: pick(SOURCES),
          job_role: pick(ROLES),
          location: pick(PLACES),
          assigned_to: type === "hr_service" ? pick(OWNERS.slice(3)) : pick(OWNERS.slice(0, 3)),
          positions: int(1, 12),
          service: pick(DEFAULT_LOOKUPS.hr_service_type),
          payment_model: pick(DEFAULT_LOOKUPS.payment_model),
        },
      })
    }
  }

  const fmt = (d: ISODate | null) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : null)
  function exportRow(l: SimLead, asOf: ISODate): Record<string, unknown> | null {
    if (l.enquiry > asOf) return null
    const st = stageAt(l.path, asOf)!
    const closed = ["joined", "joining_confirmed", "converted", "rejected", "not_interested", "lost", "not_converted"].includes(st.key)
    const d = (key: string) => (l.exportsDates ? fmt(reachedOn(l.path, key, asOf)) : null)
    const base = {
      external_id: l.id,
      enquiry_date: fmt(l.enquiry),
      phone: l.data.phone,
      email: l.data.email,
      source: l.data.source,
      current_stage: labelOf(l.type, st.key),
      location: l.data.location,
      assigned_to: l.data.assigned_to,
      non_conversion_reason: ["rejected", "not_interested", "lost", "not_converted"].includes(st.key) ? l.reason : null,
      notes: "Synthetic DEMO record",
    }
    if (l.type === "candidate")
      return {
        ...base,
        candidate_name: l.data.name,
        job_role: l.data.job_role,
        cv_shared_date: d("cv_shared"),
        interview_date: d("interview"),
        selection_date: d("selected"),
        joining_date: d("joined"),
      }
    if (l.type === "employer")
      return {
        ...base,
        employer_name: l.data.name,
        contact_person: l.data.contact,
        positions_required: l.data.positions,
        fee_discussion: reachedOn(l.path, "fee_discussion", asOf) ? "8.33% of annual CTC discussed" : null,
        payment_model: reachedOn(l.path, "payment_model_agreed", asOf) ? l.data.payment_model : null,
        proposal_date: d("proposal_sent"),
        agreement_date: d("agreement_signed"),
        recruitment_status: reachedOn(l.path, "recruitment_active", asOf) ? "Active" : null,
        placement_status: reachedOn(l.path, "placement", asOf) ? "Placed" : null,
        joining_date: d("joining_confirmed"),
      }
    return {
      ...base,
      employer_name: l.data.name,
      service_type: l.data.service,
      consultation_date: d("consultation"),
      commercial_discussion_date: d("commercial_discussion"),
      proposal_date: d("proposal_sent"),
      agreement_date: d("agreement_signed"),
      follow_up_date: closed ? null : fmt(addDays(asOf, int(-10, 14))),
      conversion_status:
        st.key === "converted" ? "Converted" : st.key === "not_converted" || st.key === "lost" ? "Not Converted" : "Pending",
    }
  }

  console.log("Importing 10 weekly DEMO snapshots per lead type…")
  for (const [i, asOf] of snapshots.entries()) {
    for (const type of ["candidate", "employer", "hr_service"] as LeadType[]) {
      const rows = leads
        .filter((l) => l.type === type)
        .map((l) => {
          const r = exportRow(l, asOf)
          if (
            r &&
            type !== "hr_service" &&
            !["Joined", "Joining Confirmed", "Rejected", "Lost", "Not Interested"].includes(String(r.current_stage))
          )
            (r as Record<string, unknown>).next_follow_up_date = fmt(addDays(asOf, int(-8, 14)))
          return r
        })
        .filter(Boolean) as Record<string, unknown>[]
      // next_follow_up_date is not a template column; include it so the follow-up reports have data.
      await importFileWithExtras(type, rows, asOf, importer, `${type} export week ${i + 1}`)
    }
  }

  // Income: employer agreements, HR conversions, candidate fees. Mostly INR, a few AED.
  console.log("Importing DEMO income and targets…")
  const income: Record<string, unknown>[] = []
  let inc = 0
  for (const l of leads) {
    const agreed = reachedOn(l.path, l.type === "candidate" ? "joined" : l.type === "employer" ? "agreement_signed" : "converted", T)
    const proposed = l.type !== "candidate" ? reachedOn(l.path, "proposal_sent", T) : null
    if (!agreed && !proposed) continue
    if (l.type === "candidate" && !chance(0.6)) continue
    inc++
    const currency = l.data.location === "Dubai" || l.data.location === "Abu Dhabi" ? "AED" : "INR"
    const amount = currency === "AED" ? int(3, 15) * 1000 : l.type === "candidate" ? int(5, 15) * 1000 : int(40, 220) * 1000
    const id = `INC-${String(5000 + inc)}`
    const base = {
      external_id: id,
      income_type: l.type,
      related_record_external_id: l.id,
      amount,
      currency,
      notes: "Synthetic DEMO income",
    }
    if (!agreed) {
      income.push({ ...base, income_date: fmt(proposed), status: "proposed" })
      continue
    }
    const invoice = addDays(agreed, int(2, 15))
    if (invoice > T) {
      income.push({ ...base, income_date: fmt(agreed), status: "expected" })
      continue
    }
    const p1 = addDays(invoice, int(5, 40))
    if (p1 > T || chance(0.2)) {
      income.push({ ...base, income_date: fmt(agreed), status: "invoiced", invoice_date: fmt(invoice) })
      continue
    }
    const full = chance(0.65)
    const first = full ? amount : Math.round(amount * 0.5)
    income.push({
      ...base,
      income_date: fmt(agreed),
      status: full ? "paid" : "partly_paid",
      invoice_date: fmt(invoice),
      paid_date: fmt(p1),
      paid_amount: first,
      payment_reference: `DEMO-RCPT-${inc}A`,
    })
    const p2 = addDays(p1, int(10, 30))
    if (!full && p2 <= T && chance(0.6)) {
      income.push({
        ...base,
        income_date: fmt(agreed),
        status: "partly_paid",
        invoice_date: fmt(invoice),
        paid_date: fmt(p2),
        paid_amount: Math.round(amount * 0.25),
        payment_reference: `DEMO-RCPT-${inc}B`,
      })
    }
  }
  await importFile("income", income, T, importer, "income export")

  const targets: Record<string, unknown>[] = []
  for (let m = fiscalYearStart(T); m <= addMonths(monthStart(T), 2); m = addMonths(m, 1)) {
    targets.push({
      period_type: "month",
      period_start: fmt(m),
      income_type: "candidate",
      target_amount: 60000,
      currency: "INR",
      notes: "DEMO target",
    })
    targets.push({
      period_type: "month",
      period_start: fmt(m),
      income_type: "employer",
      target_amount: 450000,
      currency: "INR",
      notes: "DEMO target",
    })
    targets.push({
      period_type: "month",
      period_start: fmt(m),
      income_type: "hr_service",
      target_amount: 300000,
      currency: "INR",
      notes: "DEMO target",
    })
    targets.push({
      period_type: "month",
      period_start: fmt(m),
      income_type: "employer",
      target_amount: 20000,
      currency: "AED",
      notes: "DEMO target",
    })
  }
  await importFile("targets", targets, T, importer, "targets")

  console.log("\nDEMO environment ready (separate database, every record labelled DEMO).")
  console.log("Sign in at http://localhost:3001 after `pnpm dev:demo` with:")
  for (const role of ["admin", "manager", "employee", "viewer"]) console.log(`  demo-${role}@example.com`)
  if (!process.env.DEMO_ADMIN_PASSWORD) console.log(`  password (all three, shown once): ${password}`)
  await closeDb()
}

/** Lead exports with an extra next_follow_up_date column (mapped automatically). */
async function importFileWithExtras(type: DataType, rows: Record<string, unknown>[], asOf: ISODate, userId: string, label: string) {
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet("Export")
  const cols = [...templateColumns(type), ...(type === "hr_service" ? [] : ["next_follow_up_date"])]
  ws.addRow(cols)
  for (const r of rows) ws.addRow(cols.map((c) => r[c] ?? null))
  const buf = new Uint8Array(await wb.xlsx.writeBuffer())
  const key = newStorageKey(requireCurrentOrgId(), "xlsx")
  await getLocalStorage().write(key, buf)
  const staged = await stageImport(getDb(), {
    allowMadeUpPhones: true,
    dataType: type,
    filename: `DEMO ${label}.xlsx`,
    storageKey: key,
    buffer: buf,
    fileHash: sha256(buf),
    sheetName: "Export",
    columnMap: suggestMapping(type, cols),
    dateFormat: "DMY",
    defaultCurrency: null,
    reportingDate: asOf,
    userId,
  })
  const res = await commitBatch(getDb(), {
    batchId: staged.batchId,
    userId,
    includeRowIds: [],
    applyUpdates: true,
    acknowledgeDuplicateFile: true,
  })
  console.log(
    `  DEMO ${label}: ${staged.counts.total} rows → +${res.inserted} new, ${res.updated} updated, ${res.unchanged} unchanged, ${res.rejected} rejected`,
  )
}

main().catch(async (e) => {
  console.error(e)
  await closeDb().catch(() => {})
  process.exit(1)
})
