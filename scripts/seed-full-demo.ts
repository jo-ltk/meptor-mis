/**
 * FULL DEMO data set for client presentations – synthetic, clearly labelled, SEPARATE database only.
 *
 *   pnpm demo:full          fill the isolated demo database (.data/pglite-demo, or DEMO_DATABASE_URL)
 *   pnpm demo:full:reset    delete the local demo PGlite folder first, then rebuild everything
 *
 * Covers every data-dependent screen from 1 April 2026 to today:
 *   - users for every role (Indian names, example.com e-mails) + one deactivated account
 *   - recruitment: candidate / employer / HR-service leads imported as WEEKLY CRM exports through the real import
 *     pipeline (validation, identity keys, snapshots, confirmed + observed stage history, follow-ups, lost reasons),
 *     including rejected rows, possible duplicates, one export awaiting review and one cancelled export
 *   - recruitment income (proposed → collected, INR + a little AED) per month and monthly targets for the whole FY
 *   - Business Development: companies → enquiries → follow-ups/tasks → itemised quotations → work orders →
 *     staged invoices → payments/allocations (full, partial, multi-invoice, unapplied, reversal), with history + audit
 *   - settings: invoice issuer, verified AED→INR rate, saved import mappings, extra BD sources/services
 *   - archived records and a realistic audit trail
 *
 * Repeatable: committed import files are skipped by name, BD/extra sections are skipped when already present, and
 * all BD ids are deterministic. Nothing is ever duplicated; `--reset` rebuilds the local demo database from scratch.
 *
 * Safety: runs only with MIS_ENVIRONMENT=demo (scripts/with-env.mjs demo), never with NODE_ENV=production, and refuses
 * any database that holds non-demo recruitment records. Every record says DEMO DATA in its notes, files start with
 * "DEMO", e-mails use example.com, phone numbers start +91 00000 and payment references start DEMO-.
 */
import { createHash, randomBytes } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import ExcelJS from "exceljs"
import { and, eq, like, sql } from "drizzle-orm"
import { closeDb, databaseUrl, getDb } from "@/db"
import { ensureDatabase } from "@/db/bootstrap"
import { withUserContext } from "@/db/rls"
import * as s from "@/db/schema"
import { getAuth } from "@/lib/auth"
import { createOrganisationForUser } from "@/lib/organisation-context"
import { computeQuoteTotals } from "@/lib/business-development/rules"
import { DEFAULT_INVOICE_ISSUER, DEFAULT_LOOKUPS, DEFAULT_STAGES } from "@/lib/config/defaults"
import { addDays, addMonths, today as todayFn, type ISODate } from "@/lib/dates"
import type { DataType, LeadType } from "@/lib/domain"
import { suggestMapping, templateColumns } from "@/lib/imports/fields"
import { cancelBatch, commitBatch, stageImport } from "@/lib/imports/service"
import { setSetting } from "@/lib/settings"
import { getStorage, newStorageKey, sha256 } from "@/lib/storage"

// ───────────────────────────── safety
if (process.env.MIS_ENVIRONMENT !== "demo") {
  console.error("Refusing: run with `pnpm demo:full` (MIS_ENVIRONMENT=demo, separate demo database).")
  process.exit(1)
}
if (process.env.NODE_ENV === "production") {
  console.error("Refusing: demo data is never generated with NODE_ENV=production.")
  process.exit(1)
}
const url = databaseUrl()
if (process.argv.includes("--reset")) {
  if (!url.startsWith("pglite:") || !url.includes("demo")) {
    console.error(
      "Refusing --reset: it only deletes a local PGlite folder whose path contains 'demo'. Use a fresh database for hosted demos.",
    )
    process.exit(1)
  }
  const dir = path.resolve(url.slice("pglite:".length))
  fs.rmSync(dir, { recursive: true, force: true })
  fs.rmSync(path.resolve(process.env.STORAGE_LOCAL_DIR || ".data/uploads-demo"), { recursive: true, force: true })
  console.log(`Deleted demo database ${dir}`)
}

// ───────────────────────────── time window
const START: ISODate = "2026-04-01"
const HORIZON: ISODate = "2026-12-31" // leads are simulated to here; only what happened by T is ever exported
const T: ISODate = process.env.DEMO_END_DATE || todayFn("Asia/Kolkata")
const days = (a: ISODate, b: ISODate) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000)
const minD = (a: ISODate, b: ISODate) => (a < b ? a : b)
const maxD = (a: ISODate, b: ISODate) => (a > b ? a : b)
const at = (d: ISODate, hm = "10:30") => new Date(`${d}T${hm}:00+05:30`)
const fmt = (d: ISODate | null | undefined) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : null)
const NOTE = "DEMO DATA – synthetic record for presentations"

// ───────────────────────────── deterministic random (separate streams per section)
function rng(name: string) {
  let seed = parseInt(createHash("sha256").update(`meptor-full-demo:${name}`).digest("hex").slice(0, 8), 16)
  const next = () => {
    seed |= 0
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const int = (a: number, b: number) => a + Math.floor(next() * (b - a + 1))
  const pick = <T>(xs: readonly T[]) => xs[Math.floor(next() * xs.length)]
  const chance = (p: number) => next() < p
  const weighted = <T extends string>(w: [T, number][]) => {
    const total = w.reduce((a, [, n]) => a + n, 0)
    let r = next() * total
    for (const [k, n] of w) if ((r -= n) < 0) return k
    return w[w.length - 1][0]
  }
  return { next, int, pick, chance, weighted }
}
/** Deterministic UUID (v5-shaped) so BD rows are stable across runs. */
function did(kind: string, i: number | string) {
  const b = createHash("sha256").update(`meptor-full-demo:${kind}:${i}`).digest().subarray(0, 16)
  b[6] = (b[6] & 0x0f) | 0x50
  b[8] = (b[8] & 0x3f) | 0x80
  const h = b.toString("hex")
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}

// ───────────────────────────── people
type U = { id: string; email: string; name: string; role: string }
const PEOPLE = [
  { key: "admin", email: "demo-admin@example.com", name: "Ramesh Iyer", role: "admin", since: "2026-03-20" },
  { key: "manager", email: "demo-manager@example.com", name: "Anitha Joseph", role: "manager", since: "2026-03-22" },
  { key: "finance", email: "meera.krishnan@example.com", name: "Meera Krishnan", role: "manager", since: "2026-03-25" },
  { key: "employee", email: "demo-employee@example.com", name: "Rejin Mathew", role: "employee", since: "2026-03-26" },
  { key: "sruthi", email: "sruthi.menon@example.com", name: "Sruthi Menon", role: "employee", since: "2026-03-27" },
  { key: "aneesh", email: "aneesh.kumar@example.com", name: "Aneesh Kumar", role: "employee", since: "2026-03-28" },
  { key: "divya", email: "divya.pillai@example.com", name: "Divya Pillai", role: "employee", since: "2026-04-14" },
  { key: "viewer", email: "demo-viewer@example.com", name: "Kavya Nair", role: "viewer", since: "2026-04-02" },
  {
    key: "former",
    email: "vivek.rao@example.com",
    name: "Vivek Rao",
    role: "employee",
    since: "2026-03-28",
    banned: "Left the organisation in September 2026 (DEMO)",
  },
] as const
type PersonKey = (typeof PEOPLE)[number]["key"]

// ───────────────────────────── organisation
// Every tenant row carries organisation_id (migrations 0019-0038). The demo lives in one organisation of its own, owned by the
// demo administrator; every other demo person is a member with the same role. Nothing is written to any other organisation.
const DEMO_ORG = { name: "Meptor HR Solutions (DEMO)", slug: "meptor-demo" }
let ORG = ""
function orgId() {
  if (!ORG) throw new Error("The demo organisation is not set up yet.")
  return ORG
}

// Recruitment owners (free text in the CRM export) – the same people as the user accounts.
const RECRUITERS = ["Anitha Joseph", "Rejin Mathew", "Sruthi Menon"]
const HR_OWNERS = ["Aneesh Kumar", "Divya Pillai"]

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
  "Abhijith",
  "Aswathy",
  "Basil",
  "Deepa",
  "Ebin",
  "Gopika",
  "Jithin",
  "Kavya",
  "Manu",
  "Nimisha",
  "Shalini",
  "Tony",
  "Varun",
  "Reshma",
  "Akhil",
  "Neethu",
  "Sanjay",
  "Amal",
  "Athira",
  "Midhun",
  "Pooja",
  "Ajay",
  "Sabitha",
  "Naveen",
  "Ritu",
  "Imran",
  "Swathi",
  "Harish",
]
const LAST = [
  "Nair",
  "Menon",
  "Pillai",
  "Kumar",
  "Thomas",
  "Varghese",
  "Iyer",
  "Das",
  "Rao",
  "Khan",
  "George",
  "Mathew",
  "Joseph",
  "Krishnan",
  "Raj",
  "Paul",
  "Abraham",
  "Chacko",
  "Babu",
  "Haridas",
  "Sharma",
  "Reddy",
  "Shetty",
  "Gupta",
]
const ROLES = [
  "Staff Nurse",
  "ICU Nurse",
  "Accountant",
  "Sales Executive",
  "Electrician",
  "Software Developer",
  "HR Executive",
  "Heavy Driver",
  "Warehouse Supervisor",
  "Front Office Executive",
  "Civil Engineer",
  "Mechanical Engineer",
  "Pharmacist",
  "Lab Technician",
  "Customer Support Executive",
  "Digital Marketing Executive",
  "Quantity Surveyor",
  "Chef de Partie",
  "Plumber",
  "Store Keeper",
]
const PLACES = [
  "Kochi",
  "Kochi",
  "Kochi",
  "Thiruvananthapuram",
  "Kozhikode",
  "Thrissur",
  "Kannur",
  "Bengaluru",
  "Chennai",
  "Coimbatore",
  "Dubai",
  "Abu Dhabi",
]
// Mostly Google / Meta (the MIS warns when "Other" exceeds 20 %).
const SOURCES = [
  "Google Ads",
  "Google Ads",
  "Google Ads",
  "Google Ads",
  "Meta Ads",
  "Meta Ads",
  "Facebook",
  "Instagram",
  "Website",
  "Referral",
]
const COMPANY = [
  "Harbourline",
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
  "Periyar",
  "Silverline",
  "Crescent",
  "Anchorage",
  "Evergreen",
  "Kingsway",
]
const COMPANY_KIND = [
  "Hospitals",
  "Traders",
  "Logistics",
  "Builders",
  "Retail",
  "Foods",
  "Tech Solutions",
  "Engineering",
  "Healthcare",
  "Hospitality",
  "Facility Services",
  "Constructions",
]
const SUFFIX = ["Pvt Ltd", "LLP", "Group", "& Co", "Pvt Ltd"]

// ───────────────────────────── recruitment simulation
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
const CLOSED = ["Joined", "Joining Confirmed", "Rejected", "Lost", "Not Interested", "Converted", "Not Converted"]
const stageAt = (p: Path, d: ISODate) => [...p].reverse().find((x) => x.date <= d)
const reachedOn = (p: Path, key: string, d: ISODate) => p.find((x) => x.key === key && x.date <= d)?.date ?? null
const labelOf = (type: LeadType, key: string) => DEFAULT_STAGES[type].find((x) => x.key === key)!.label

function simulateLeads() {
  const r = rng("recruitment")
  const leads: SimLead[] = []
  const counts: Record<LeadType, number> = { candidate: 260, employer: 85, hr_service: 70 }
  const span = days(START, HORIZON)
  let n = 0
  for (const type of ["candidate", "employer", "hr_service"] as LeadType[]) {
    const pipeline = DEFAULT_STAGES[type].filter((x) => x.category === "open" || x.category === "won").map((x) => x.key)
    const advance = type === "candidate" ? 0.8 : type === "employer" ? 0.77 : 0.74
    for (let i = 1; i <= counts[type]; i++) {
      n++
      // Slight growth over the year: more enquiries in later months.
      const enquiry = addDays(START, Math.floor(Math.pow(r.next(), 0.85) * span))
      const p: Path = [{ key: pipeline[0], date: enquiry }]
      let k = 0
      let d = enquiry
      let reason: string | null = null
      while (k < pipeline.length - 1) {
        d = addDays(d, r.int(2, k < 2 ? 6 : 12))
        if (d > HORIZON) break
        const x = r.next()
        if (x < advance) {
          k += k > 1 && k < pipeline.length - 2 && r.chance(0.12) ? 2 : 1
          k = Math.min(k, pipeline.length - 1)
          p.push({ key: pipeline[k], date: d })
        } else if (x < advance + 0.09) {
          p.push({
            key: type === "hr_service" && r.chance(0.5) ? "not_converted" : r.pick(["rejected", "not_interested", "lost"]),
            date: d,
          })
          reason = r.pick(DEFAULT_LOOKUPS.non_conversion_reason)
          break
        } else if (x < advance + 0.12) {
          p.push({ key: "on_hold", date: d })
          break
        } else break
      }
      const first = r.pick(FIRST)
      const last = r.pick(LAST)
      const company = `${r.pick(COMPANY)} ${r.pick(COMPANY_KIND)} ${r.pick(SUFFIX)}`
      leads.push({
        type,
        id: `DEMO-${type === "candidate" ? "CAN" : type === "employer" ? "EMP" : "HRS"}-${String(1000 + i)}`,
        enquiry,
        path: p,
        exportsDates: r.chance(0.8),
        reason,
        data: {
          name: type === "candidate" ? `${first} ${last}` : company,
          contact: `${first} ${last}`,
          phone: `+91 00000 ${String(10000 + n).slice(-5)}`,
          email: `${first}.${last}.${n}@example.com`.toLowerCase(),
          source: r.pick(SOURCES),
          job_role: r.pick(ROLES),
          location: r.pick(PLACES),
          assigned_to: type === "hr_service" ? r.pick(HR_OWNERS) : r.pick(RECRUITERS),
          positions: r.int(1, 15),
          service: r.pick(DEFAULT_LOOKUPS.hr_service_type),
          payment_model: r.pick(DEFAULT_LOOKUPS.payment_model),
          fee: r.pick(["8.33% of annual CTC", "One month's salary per hire", "Fixed fee per position"]),
          followOffset: r.int(-6, 14),
        },
      })
    }
  }
  return leads
}

function exportRow(l: SimLead, asOf: ISODate): Record<string, unknown> | null {
  if (l.enquiry > asOf) return null
  const st = stageAt(l.path, asOf)!
  const label = labelOf(l.type, st.key)
  const d = (key: string) => (l.exportsDates ? fmt(reachedOn(l.path, key, asOf)) : null)
  // Follow-up dates move with each export; open leads keep a mix of upcoming and slightly overdue follow-ups.
  const follow = CLOSED.includes(label) ? null : fmt(addDays(asOf, Number(l.data.followOffset)))
  const base = {
    external_id: l.id,
    enquiry_date: fmt(l.enquiry),
    phone: l.data.phone,
    email: l.data.email,
    source: l.data.source,
    current_stage: label,
    location: l.data.location,
    assigned_to: l.data.assigned_to,
    non_conversion_reason: ["rejected", "not_interested", "lost", "not_converted"].includes(st.key) ? l.reason : null,
    notes: NOTE,
    next_follow_up_date: l.type !== "hr_service" ? follow : null,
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
      fee_discussion: reachedOn(l.path, "fee_discussion", asOf) ? l.data.fee : null,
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
    contact_person: l.data.contact,
    service_type: l.data.service,
    consultation_date: d("consultation"),
    commercial_discussion_date: d("commercial_discussion"),
    proposal_date: d("proposal_sent"),
    agreement_date: d("agreement_signed"),
    follow_up_date: follow,
    conversion_status: st.key === "converted" ? "Converted" : st.key === "not_converted" || st.key === "lost" ? "Not Converted" : "Pending",
  }
}

/** Realistic data-quality problems for some exports: these rows are rejected or held for review by the importer. */
function problemRows(type: LeadType, asOf: ISODate, week: number, leads: SimLead[]) {
  const out: Record<string, unknown>[] = []
  const first = labelOf(type, DEFAULT_STAGES[type].find((x) => x.category === "open")!.key)
  const nameKey = type === "candidate" ? "candidate_name" : "employer_name"
  const base = {
    enquiry_date: fmt(addDays(asOf, -2)),
    source: "Google Ads",
    current_stage: first,
    assigned_to: type === "hr_service" ? HR_OWNERS[0] : RECRUITERS[1],
    notes: NOTE,
  }
  if (week % 3 === 1)
    out.push({
      ...base,
      external_id: `DEMO-ERR-${type}-${week}-1`,
      [nameKey]: "Vishnu Prasad",
      phone: "+91 00000 99001",
      email: "vishnu.prasad@@example",
      job_role: "Driver",
    })
  if (week % 4 === 2)
    out.push({
      ...base,
      external_id: `DEMO-ERR-${type}-${week}-2`,
      [nameKey]: "Haneef Ali",
      phone: "+91 00000 99002",
      email: "haneef.ali@example.com",
      current_stage: "Waiting for callback",
    })
  if (week % 5 === 3)
    out.push({
      ...base,
      external_id: `DEMO-ERR-${type}-${week}-3`,
      [nameKey]: "Teena Joy",
      phone: "+91 00000 99003",
      email: "teena.joy@example.com",
      source: "Newspaper ad",
    })
  if (week % 6 === 4)
    out.push({
      ...base,
      external_id: `DEMO-ERR-${type}-${week}-4`,
      [nameKey]: "Arun Sebastian",
      phone: "+91 00000 99004",
      email: "arun.s@example.com",
      enquiry_date: fmt(addDays(T, 20)),
    })
  // Possible duplicate: a "new" record id carrying the phone number of an existing lead (held for review, skipped).
  const existing = leads.find((l) => l.type === type && l.enquiry < addDays(asOf, -30))
  if (week % 4 === 0 && existing)
    out.push({
      ...base,
      external_id: `DEMO-DUP-${type}-${week}`,
      [nameKey]: String(existing.data.name),
      phone: existing.data.phone,
      email: null,
      job_role: existing.data.job_role,
    })
  return out
}

// ───────────────────────────── import helpers (real pipeline)
function leadColumns(type: DataType) {
  return [
    ...new Set([
      ...templateColumns(type),
      ...(type === "hr_service" ? ["contact_person"] : type === "income" || type === "targets" ? [] : ["next_follow_up_date"]),
      ...(type === "income" || type === "targets" ? [] : ["non_conversion_reason"]),
    ]),
  ]
}

async function workbook(type: DataType, rows: Record<string, unknown>[]) {
  const cols = leadColumns(type)
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet("Export")
  ws.addRow(cols)
  for (const r of rows) ws.addRow(cols.map((c) => r[c] ?? null))
  return { cols, buf: new Uint8Array(await wb.xlsx.writeBuffer()) }
}

async function batchByName(filename: string) {
  const [b] = await getDb()
    .select({ id: s.importBatches.id, status: s.importBatches.status })
    .from(s.importBatches)
    .where(eq(s.importBatches.originalFilename, filename))
    .limit(1)
  return b ?? null
}

async function stageFile(type: DataType, rows: Record<string, unknown>[], asOf: ISODate, user: U, filename: string) {
  const { cols, buf } = await workbook(type, rows)
  const key = newStorageKey(orgId(), "xlsx")
  await getStorage().write(key, buf, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
  return withUserContext(user.id, orgId(), () =>
    stageImport(getDb(), {
      allowMadeUpPhones: true,
      dataType: type,
      filename,
      storageKey: key,
      buffer: buf,
      fileHash: sha256(buf),
      sheetName: "Export",
      columnMap: suggestMapping(type, cols),
      dateFormat: "DMY",
      defaultCurrency: null,
      reportingDate: asOf,
      userId: user.id,
    }),
  )
}

/** Stages and commits one export as `user`, then dates the batch and its audit entries to the export day. */
async function importFile(type: DataType, rows: Record<string, unknown>[], asOf: ISODate, user: U, filename: string) {
  if (await batchByName(filename)) return null
  const staged = await stageFile(type, rows, asOf, user, filename)
  let res: Awaited<ReturnType<typeof commitBatch>>
  do {
    res = await withUserContext(user.id, orgId(), () =>
      commitBatch(getDb(), {
        batchId: staged.batchId,
        userId: user.id,
        userEmail: user.email,
        includeRowIds: [],
        applyUpdates: true,
        acknowledgeDuplicateFile: true,
      }),
    )
  } while (!res.complete)
  const uploaded = at(asOf, "10:05")
  const committed = at(asOf, "10:20")
  const db = getDb()
  await db.update(s.importBatches).set({ uploadedAt: uploaded, committedAt: committed }).where(eq(s.importBatches.id, staged.batchId))
  await db
    .update(s.auditLogs)
    .set({ createdAt: committed })
    .where(and(eq(s.auditLogs.entityId, staged.batchId), eq(s.auditLogs.action, "import.commit")))
  await db.insert(s.auditLogs).values({
    organisationId: orgId(),
    userId: user.id,
    userEmail: user.email,
    action: "import.upload",
    entity: "import_batch",
    entityId: staged.batchId,
    details: { dataType: type, file: filename, rows: staged.counts.total },
    createdAt: uploaded,
  })
  console.log(
    `  ${filename}: ${staged.counts.total} rows → +${res.inserted} new, ${res.updated} updated, ${res.unchanged} unchanged, ${res.skipped} held, ${res.rejected} rejected`,
  )
  return staged.batchId
}

// ───────────────────────────── sections
async function ensureUsers() {
  const db = getDb()
  const password = process.env.DEMO_ADMIN_PASSWORD || randomBytes(12).toString("base64url")
  let created = 0
  const users = {} as Record<PersonKey, U>
  for (const p of PEOPLE) {
    let [u] = await db.select().from(s.user).where(eq(s.user.email, p.email))
    if (!u) {
      await getAuth().api.createUser({ body: { email: p.email, password, name: p.name, role: p.role as never } })
      ;[u] = await db.select().from(s.user).where(eq(s.user.email, p.email))
      await db
        .update(s.user)
        .set({
          createdAt: at(p.since, "09:30"),
          updatedAt: at(p.since, "09:30"),
          emailVerified: true,
          ...("banned" in p ? { banned: true, banReason: p.banned } : {}),
        })
        .where(eq(s.user.id, u.id))
      created++
    }
    users[p.key] = { id: u.id, email: u.email, name: u.name, role: u.role ?? p.role }
  }
  if (created) {
    const file = path.resolve(".data/demo-credentials.txt")
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(
      file,
      `Meptor MIS DEMO accounts (synthetic, demo database only)\nPassword for all: ${process.env.DEMO_ADMIN_PASSWORD ? "(the DEMO_ADMIN_PASSWORD you set)" : password}\n${PEOPLE.map((p) => `${p.role.padEnd(9)} ${p.email}${"banned" in p ? "  (deactivated)" : ""}`).join("\n")}\n`,
    )
    console.log(`Created ${created} demo users; sign-in details written to ${file}`)
  }
  return users
}

/** The demo organisation (created once through the app's own path, reused on later runs) with every demo person as a member. */
async function ensureOrganisation(users: Record<PersonKey, U>) {
  const db = getDb()
  const [existing] = await db
    .select({ id: s.organisations.id })
    .from(s.organisations)
    .where(eq(s.organisations.slug, DEMO_ORG.slug))
    .limit(1)
  ORG =
    existing?.id ?? (await createOrganisationForUser({ userId: users.admin.id, name: DEMO_ORG.name, slug: DEMO_ORG.slug })).organisationId
  for (const p of PEOPLE) {
    // isDefault: this is their only organisation, so sign-in opens it.
    if (p.key !== "admin")
      await db
        .insert(s.organisationMembers)
        .values({ organisationId: ORG, userId: users[p.key].id, role: p.role, isDefault: true })
        .onConflictDoNothing()
  }
  console.log(`Demo organisation: ${DEMO_ORG.name} (${existing ? "existing" : "created"}), ${PEOPLE.length} members`)
}

async function configure(users: Record<PersonKey, U>) {
  const db = getDb()
  const admin = users.admin
  await setSetting("dataMode", "demo", admin.id, getDb(), orgId())
  await setSetting(
    "invoiceIssuer",
    {
      ...DEFAULT_INVOICE_ISSUER,
      name: "Meptor HR Solutions",
      address: "2nd Floor, Demo Business Park, MG Road, Kochi, Kerala 682016 (DEMO address)",
      phone: "+91 00000 12345",
      email: "accounts@meptor-demo.example.com",
      website: "www.meptor-demo.example.com",
      bankName: "DEMO Bank",
      accountName: "Meptor HR Solutions",
      accountNumber: "DEMO-0000-1234-5678",
      ifsc: "DEMO0000001",
      branch: "MG Road, Kochi",
      upiId: "meptor-demo@upi",
      paymentTerms: "Payment due within 30 days of the invoice date.",
      notes: "DEMO DATA – synthetic invoice for presentation only.",
    },
    admin.id,
    getDb(),
    orgId(),
  )
  await db
    .insert(s.exchangeRates)
    .values({
      organisationId: orgId(),
      fromCurrency: "AED",
      toCurrency: "INR",
      rate: 22.7,
      effectiveFrom: START,
      verified: true,
      source: "DEMO: RBI reference rate, 1 Apr 2026",
      createdBy: users.finance.id,
    })
    .onConflictDoNothing()
  // Extra BD settings: two more active sources, one retired source, one extra service type.
  await db
    .insert(s.bdLeadSources)
    .values(
      [
        { name: "LinkedIn", sortOrder: 7 },
        { name: "Trade Expo", sortOrder: 8 },
        { name: "Newspaper", sortOrder: 9, active: false },
      ].map((r) => ({ ...r, organisationId: orgId() })),
    )
    .onConflictDoNothing()
  await db
    .insert(s.bdServiceTypes)
    .values(
      [
        { name: "Executive Search", sortOrder: 7 },
        { name: "Background Verification", sortOrder: 8 },
      ].map((r) => ({ ...r, organisationId: orgId() })),
    )
    .onConflictDoNothing()
  // Saved column matching (Import configuration).
  for (const [type, name] of [
    ["candidate", "Zoho CRM – candidate export"],
    ["employer", "Zoho CRM – employer export"],
    ["hr_service", "HR services tracker"],
    ["income", "Tally income register"],
  ] as const) {
    const cols = leadColumns(type)
    await db
      .insert(s.importMappings)
      .values({
        organisationId: orgId(),
        dataType: type,
        name,
        columnMap: suggestMapping(type, cols),
        dateFormat: "DMY",
        defaultCurrency: type === "income" ? "INR" : null,
        createdBy: users.manager.id,
        createdAt: at("2026-04-03"),
        updatedAt: at("2026-04-03"),
      })
      .onConflictDoNothing()
  }
}

/** Weekly CRM exports from the first week of April to today, plus one held for review and one cancelled. */
async function seedRecruitment(users: Record<PersonKey, U>, leads: SimLead[]) {
  const snapshots: ISODate[] = []
  for (let d: ISODate = "2026-04-06"; d <= T; d = addDays(d, 7)) snapshots.push(d)
  if (snapshots[snapshots.length - 1] !== T) snapshots.push(T)
  console.log(`Recruitment: ${snapshots.length} weekly exports × 3 lead types (${snapshots[0]} → ${T})…`)
  const importers = [users.manager, users.manager, users.admin]
  for (const [w, asOf] of snapshots.entries()) {
    for (const type of ["candidate", "employer", "hr_service"] as LeadType[]) {
      const rows = leads
        .filter((l) => l.type === type)
        .map((l) => exportRow(l, asOf))
        .filter(Boolean) as Record<string, unknown>[]
      rows.push(...problemRows(type, asOf, w, leads))
      if (!rows.length) continue
      const name = type === "candidate" ? "Candidates" : type === "employer" ? "Employers" : "HR Services"
      await importFile(type, rows, asOf, importers[w % importers.length], `DEMO ${name} CRM export ${asOf}.xlsx`)
    }
  }

  // One export held for review (shows new / update / possible duplicate / invalid rows) and one cancelled export.
  const pending = `DEMO Candidates CRM export ${T} – evening update (awaiting review).xlsx`
  if (!(await batchByName(pending))) {
    const open = leads
      .filter((l) => l.type === "candidate" && l.enquiry <= T && !CLOSED.includes(labelOf("candidate", stageAt(l.path, T)!.key)))
      .slice(0, 4)
    const pipeline = DEFAULT_STAGES.candidate.filter((x) => x.category === "open" || x.category === "won")
    const rows: Record<string, unknown>[] = open.map((l) => {
      const r = exportRow(l, T)!
      const k = pipeline.findIndex((x) => x.key === stageAt(l.path, T)!.key)
      return {
        ...r,
        current_stage: pipeline[Math.min(k + 1, pipeline.length - 1)].label,
        notes: "DEMO DATA – stage updated in the CRM this evening",
      }
    })
    rows.push(
      {
        external_id: "DEMO-CAN-NEW-1",
        candidate_name: "Aditi Varma",
        enquiry_date: fmt(T),
        phone: "+91 00000 88001",
        email: "aditi.varma@example.com",
        source: "Google Ads",
        current_stage: pipeline[0].label,
        job_role: "Staff Nurse",
        location: "Kochi",
        assigned_to: RECRUITERS[0],
        notes: NOTE,
      },
      {
        external_id: "DEMO-CAN-NEW-2",
        candidate_name: "Sameer Hussain",
        enquiry_date: fmt(T),
        phone: "+91 00000 88002",
        email: "sameer.hussain@example.com",
        source: "Instagram",
        current_stage: pipeline[0].label,
        job_role: "Accountant",
        location: "Kozhikode",
        assigned_to: RECRUITERS[2],
        notes: NOTE,
      },
      ...problemRows("candidate", T, 4, leads),
      ...problemRows("candidate", T, 1, leads),
    )
    await stageFile("candidate", rows, T, users.manager, pending)
    console.log(`  ${pending}: staged and left for review`)
  }
  const cancelled = `DEMO HR Services export ${addDays(T, -3)} (wrong sheet).xlsx`
  if (!(await batchByName(cancelled))) {
    const rows = leads
      .filter((l) => l.type === "hr_service")
      .map((l) => exportRow(l, addDays(T, -3)))
      .filter(Boolean)
      .slice(0, 12) as Record<string, unknown>[]
    const staged = await stageFile("hr_service", rows, addDays(T, -3), users.admin, cancelled)
    await withUserContext(users.admin.id, orgId(), () => cancelBatch(getDb(), staged.batchId, users.admin.id))
    await getDb()
      .update(s.importBatches)
      .set({ uploadedAt: at(addDays(T, -3), "16:40") })
      .where(eq(s.importBatches.id, staged.batchId))
    console.log(`  ${cancelled}: staged and cancelled`)
  }

  // Record dates: a lead is created on the day of the export that first contained it.
  await getDb().execute(
    sql`update leads l set created_at = b.committed_at from import_batches b where l.created_batch_id = b.id and l.is_demo`,
  )
  await getDb().execute(
    sql`update leads l set updated_at = b.committed_at from import_batches b where l.updated_batch_id = b.id and l.is_demo`,
  )
}

/** Recruitment income: placement fees, employer agreements, HR-service projects and monthly payroll retainers. */
async function seedIncome(users: Record<PersonKey, U>, leads: SimLead[]) {
  const r = rng("income")
  type Entry = Record<string, unknown> & { income_date: string; currency: string; income_type: string; payments: [ISODate, number][] }
  const entries: Entry[] = []
  let inc = 0
  const add = (e: Record<string, unknown> & Omit<Entry, "external_id">) =>
    entries.push({ ...e, external_id: `DEMO-INC-${String(++inc).padStart(4, "0")}` } as unknown as Entry)

  for (const l of leads) {
    const agreed = reachedOn(l.path, l.type === "candidate" ? "joined" : l.type === "employer" ? "agreement_signed" : "converted", T)
    const proposed = l.type !== "candidate" ? reachedOn(l.path, "proposal_sent", T) : null
    if (!agreed && !proposed) continue
    if (l.type === "candidate" && !r.chance(0.7)) continue
    const gulf = l.data.location === "Dubai" || l.data.location === "Abu Dhabi"
    const currency = gulf ? "AED" : "INR"
    const amount = gulf
      ? r.int(3, 14) * 1000
      : l.type === "candidate"
        ? r.int(8, 25) * 1000
        : l.type === "employer"
          ? r.int(60, 240) * 1000
          : r.int(40, 180) * 1000
    const what =
      l.type === "candidate"
        ? `Placement fee – ${l.data.job_role} (${l.data.name})`
        : l.type === "employer"
          ? `Recruitment agreement – ${l.data.name}`
          : `${l.data.service} – ${l.data.name}`
    const base = { income_type: l.type, related_record_external_id: l.id, amount, currency, notes: `${what}. ${NOTE}` }
    if (!agreed) {
      add({ ...base, income_date: proposed!, status: "proposed", payments: [] })
      continue
    }
    const invoice = addDays(agreed, r.int(2, 12))
    if (invoice > T) {
      add({ ...base, income_date: agreed, status: "expected", payments: [] })
      continue
    }
    if (r.chance(0.04)) {
      add({
        ...base,
        income_date: agreed,
        status: "cancelled",
        invoice_date: invoice,
        notes: `${what} – client withdrew. ${NOTE}`,
        payments: [],
      })
      continue
    }
    const p1 = addDays(invoice, r.int(6, 35))
    if (p1 > T || r.chance(0.18)) {
      add({ ...base, income_date: agreed, status: "invoiced", invoice_date: invoice, payments: [] })
      continue
    }
    const full = r.chance(0.65)
    if (full && amount >= 100000) {
      const p2 = addDays(p1, r.int(10, 25))
      if (p2 <= T)
        add({
          ...base,
          income_date: agreed,
          status: "paid",
          invoice_date: invoice,
          payments: [
            [p1, Math.round(amount * 0.5)],
            [p2, amount - Math.round(amount * 0.5)],
          ],
        })
      else add({ ...base, income_date: agreed, status: "partly_paid", invoice_date: invoice, payments: [[p1, Math.round(amount * 0.5)]] })
    } else if (full) add({ ...base, income_date: agreed, status: "paid", invoice_date: invoice, payments: [[p1, amount]] })
    else add({ ...base, income_date: agreed, status: "partly_paid", invoice_date: invoice, payments: [[p1, Math.round(amount * 0.4)]] })
  }

  // Monthly payroll retainers (HR services) – guarantees steady INR collections in every month from April.
  const retainers = [
    ["Payroll processing retainer – Periyar Healthcare", 48000],
    ["Statutory compliance retainer – Coastal Logistics", 32000],
    ["HR helpdesk retainer – Malabar Foods", 26000],
  ] as const
  for (let m: ISODate = START; m <= T; m = addMonths(m, 1)) {
    for (const [i, [what, amount]] of retainers.entries()) {
      if (i === 2 && m < "2026-06-01") continue // third client signed in June
      const incomeDate = addDays(m, 1)
      if (incomeDate > T) continue
      const invoice = addDays(m, 2)
      const paid = addDays(m, 9 + i * 3)
      const base = {
        income_type: "hr_service",
        amount,
        currency: "INR",
        income_date: incomeDate,
        notes: `${what} (${m.slice(0, 7)}). ${NOTE}`,
      }
      if (invoice > T) add({ ...base, status: "expected", payments: [] })
      else if (paid > T) add({ ...base, status: "invoiced", invoice_date: invoice, payments: [] })
      else add({ ...base, status: "paid", invoice_date: invoice, payments: [[paid, amount]] })
    }
  }

  // Deals closed in the last quarter of FY 2025-26 that were billed and collected in April / May.
  const carryOver: [string, string, number, string, ISODate, ISODate][] = [
    ["employer", "Placement fees – 3 staff nurses, Lakeview Hospitals", 165000, "paid", "2026-04-03", "2026-04-18"],
    ["employer", "Recruitment agreement – Westgate Logistics (warehouse team)", 120000, "paid", "2026-04-06", "2026-04-24"],
    ["candidate", "Placement fees – March joiners (6 candidates)", 72000, "paid", "2026-04-02", "2026-04-15"],
    ["employer", "Placement fee – Plant Manager, Summit Engineering", 95000, "paid", "2026-04-20", "2026-05-08"],
    ["candidate", "Placement fees – April joiners (5 candidates)", 61000, "paid", "2026-05-04", "2026-05-16"],
    ["employer", "Bulk hiring – 6 CNC operators, Kingsway Engineering", 180000, "partly_paid", "2026-05-06", "2026-05-27"],
    ["hr_service", "HR policy manual & compliance audit – Riverside Foods", 85000, "paid", "2026-05-11", "2026-05-29"],
  ]
  for (const [type, what, amount, status, incomeDate, paid] of carryOver) {
    if (incomeDate > T) continue
    const share = status === "paid" ? amount : Math.round(amount * 0.5)
    add({
      income_type: type,
      amount,
      currency: "INR",
      income_date: incomeDate,
      status: paid <= T ? status : "invoiced",
      invoice_date: addDays(incomeDate, 1),
      notes: `${what}. ${NOTE}`,
      payments: paid <= T ? [[paid, share]] : [],
    })
  }

  // One income register per month (as exported from accounts), committed through the income importer.
  console.log(`Income: ${entries.length} income records…`)
  for (let m: ISODate = START; m <= T; m = addMonths(m, 1)) {
    const month = m.slice(0, 7)
    const rows: Record<string, unknown>[] = []
    for (const e of entries.filter((x) => x.income_date.startsWith(month))) {
      const { payments, ...rest } = e
      const row = { ...rest, income_date: fmt(e.income_date), invoice_date: fmt(e.invoice_date as string | undefined) }
      if (!payments.length) rows.push(row)
      for (const [pi, [d, amt]] of payments.entries())
        rows.push({
          ...row,
          paid_date: fmt(d),
          paid_amount: amt,
          payment_reference: `DEMO-RCPT-${String(e.external_id).slice(-4)}${String.fromCharCode(65 + pi)}`,
        })
    }
    if (rows.length)
      await importFile("income", rows, minD(addDays(addMonths(m, 1), -1), T), users.finance, `DEMO Income register ${month}.xlsx`)
  }

  // Targets: every month of FY 2026-27, sized around actual collections so some months beat target and some miss it.
  const collected = new Map<string, number>()
  for (const e of entries)
    if (e.currency === "INR" && e.status !== "cancelled")
      for (const [d, amt] of e.payments)
        collected.set(`${d.slice(0, 7)}|${e.income_type}`, (collected.get(`${d.slice(0, 7)}|${e.income_type}`) ?? 0) + amt)
  const floors: Record<string, number> = { candidate: 60000, employer: 250000, hr_service: 120000 }
  const targets: Record<string, unknown>[] = []
  for (let m: ISODate = START; m < "2027-04-01"; m = addMonths(m, 1)) {
    for (const type of ["candidate", "employer", "hr_service"]) {
      const actual = collected.get(`${m.slice(0, 7)}|${type}`) ?? 0
      const basis = m <= T && actual > 0 ? actual * (0.8 + r.next() * 0.45) : floors[type] * (1 + (r.next() - 0.3) * 0.4)
      targets.push({
        period_type: "month",
        period_start: fmt(m),
        income_type: type,
        target_amount: Math.max(Math.round(basis / 5000) * 5000, floors[type] / 2),
        currency: "INR",
        notes: "DEMO DATA – monthly collection target",
      })
    }
    targets.push({
      period_type: "month",
      period_start: fmt(m),
      income_type: "employer",
      target_amount: 3000,
      currency: "AED",
      notes: "DEMO DATA – Gulf placements target",
    })
  }
  // Targets register as last re-saved by the manager (keeps the "data as of" freshness check green).
  await importFile("targets", targets, T, users.manager, "DEMO Targets FY 2026-27.xlsx")
}

// ───────────────────────────── Business Development
const BD_COMPANIES = [
  ["Sahyadri Precision Engineering Pvt Ltd", "Manufacturing", "Anil Menon", "Kakkanad, Kochi, Kerala", "INR"],
  ["BlueWave Logistics Pvt Ltd", "Logistics", "Priya Nair", "Guindy, Chennai, Tamil Nadu", "INR"],
  ["Greenleaf Agro Foods", "Food Processing", "Ravi Kumar", "Peelamedu, Coimbatore, Tamil Nadu", "INR"],
  ["Coastal Marine Services", "Marine", "Thomas Mathew", "Bunder, Mangaluru, Karnataka", "INR"],
  ["Nimbus Software Labs", "Technology", "Sneha Iyer", "Whitefield, Bengaluru, Karnataka", "INR"],
  ["Vertex Healthcare Solutions", "Healthcare", "Dr. Farah Khan", "Banjara Hills, Hyderabad, Telangana", "INR"],
  ["Malabar Spice Exporters", "Trading", "Abdul Rahman", "Beach Road, Kozhikode, Kerala", "INR"],
  ["Deccan Infra Projects", "Construction", "Suresh Reddy", "Hinjewadi, Pune, Maharashtra", "INR"],
  ["Orion Retail Ventures", "Retail", "Meera Joshi", "Andheri East, Mumbai, Maharashtra", "INR"],
  ["Kaveri Textiles", "Textiles", "Lakshmi Prasad", "Avinashi Road, Tiruppur, Tamil Nadu", "INR"],
  ["Summit Power Systems", "Energy", "Vikram Singh", "SG Highway, Ahmedabad, Gujarat", "INR"],
  ["Lotus Hospitality Group", "Hospitality", "Neha Kapoor", "Candolim, Goa", "INR"],
  ["Trident Auto Components", "Automotive", "Rajesh Pillai", "Sriperumbudur, Chennai, Tamil Nadu", "INR"],
  ["Evergreen Pharma Ltd", "Pharmaceuticals", "Dr. Arun Varghese", "Technopark, Thiruvananthapuram, Kerala", "INR"],
  ["Skyline Facility Management", "Facility Services", "Kiran Das", "Koramangala, Bengaluru, Karnataka", "INR"],
  ["Periyar Healthcare Pvt Ltd", "Healthcare", "Dr. Smitha George", "Aluva, Kochi, Kerala", "INR"],
  ["Anchorage Shipping Services", "Marine", "Captain Joseph Chacko", "Willingdon Island, Kochi, Kerala", "INR"],
  ["Konkan Cold Chain Logistics", "Logistics", "Prakash Sawant", "MIDC, Ratnagiri, Maharashtra", "INR"],
  ["Silverline Hotels & Resorts", "Hospitality", "Anu Philip", "Munnar, Idukki, Kerala", "INR"],
  ["Crescent Builders LLP", "Construction", "Shafeek Ahmed", "Mavoor Road, Kozhikode, Kerala", "INR"],
  ["Indus Fintech Solutions", "Technology", "Rohit Malhotra", "Cyber City, Gurugram, Haryana", "INR"],
  ["Western Ghats Plantations", "Agriculture", "Jose Kuruvilla", "Kalpetta, Wayanad, Kerala", "INR"],
  ["Pearl City Diagnostics", "Healthcare", "Dr. Selvi Raman", "Thoothukudi, Tamil Nadu", "INR"],
  ["Sapphire EduTech", "Education", "Nisha Varghese", "Infopark, Kochi, Kerala", "INR"],
  ["Bharat Agro Machinery", "Manufacturing", "Gurpreet Sandhu", "Focal Point, Ludhiana, Punjab", "INR"],
  ["Coromandel Chemicals", "Chemicals", "Venkatesh Iyer", "Manali, Chennai, Tamil Nadu", "INR"],
  ["Gulf Horizon Contracting LLC", "Construction", "Mohammed Saleem", "Al Quoz, Dubai, UAE", "AED"],
  ["Al Noor Facilities Management LLC", "Facility Services", "Fazil Rahman", "Mussafah, Abu Dhabi, UAE", "AED"],
] as const

type Line = [string, number, number] // description, quantity, unit price (rupees)
const CATALOG: { type: string; title: string; lines: (r: ReturnType<typeof rng>) => Line[] }[] = [
  {
    type: "HR Services",
    title: "Bulk recruitment drive",
    lines: (r) => [
      ["Sourcing & screening (per hire)", r.int(8, 20), r.int(15, 22) * 1000],
      ["Assessment centre setup", 1, 45000],
    ],
  },
  {
    type: "Executive Search",
    title: "Leadership hiring mandate",
    lines: (r) => [
      ["Executive search – retainer", 1, r.int(12, 20) * 10000],
      ["Psychometric assessments", r.int(2, 5), 12000],
    ],
  },
  {
    type: "Payroll",
    title: "Payroll outsourcing – 12 months",
    lines: (r) => [
      ["Monthly payroll processing", 12, r.int(22, 34) * 1000],
      ["Statutory filings (PF / ESI / PT)", 12, 6500],
    ],
  },
  {
    type: "Compliance",
    title: "Labour law compliance audit",
    lines: (r) => [
      ["Compliance audit (per site)", r.int(1, 4), 85000],
      ["Registers & returns setup", 1, 35000],
    ],
  },
  {
    type: "Training",
    title: "Leadership & soft-skills training",
    lines: (r) => [
      ["Training days", r.int(3, 8), 30000],
      ["Training material (per participant)", r.int(25, 60), 750],
    ],
  },
  {
    type: "HR Consultancy",
    title: "HR policy & process consulting",
    lines: (r) => [
      ["Consulting days", r.int(6, 15), 25000],
      ["Employee handbook & policy pack", 1, 75000],
    ],
  },
  {
    type: "Background Verification",
    title: "Background verification programme",
    lines: (r) => [
      ["Verification (per profile)", r.int(30, 120), 1200],
      ["Address & education checks (per profile)", r.int(20, 60), 650],
    ],
  },
  {
    type: "HR Services",
    title: "Contract staffing – 6 months",
    lines: (r) => [
      ["Contract staff (per person-month)", r.int(12, 30), 22000],
      ["Payroll administration (per month)", 6, 9000],
    ],
  },
]
const REJECT_REASONS = [
  "Client chose a lower-priced vendor",
  "Budget not approved this quarter",
  "Client decided to hire in-house",
  "Requirement put on hold by client management",
]
const WORK_NOTES = [
  "Kick-off meeting held with the client HR team",
  "Job descriptions finalised and approved",
  "First shortlist of candidates shared",
  "Interviews scheduled with the hiring managers",
  "Offer letters released for selected candidates",
  "Weekly status report shared with the client",
  "Client feedback received; second shortlist in progress",
  "Onboarding documentation completed",
]
const METHODS = ["NEFT", "RTGS", "UPI", "Bank Transfer", "Cheque"]

async function seedBD(users: Record<PersonKey, U>) {
  const db = getDb()
  if (
    (
      await db
        .select({ id: s.bdCompanies.id })
        .from(s.bdCompanies)
        .where(eq(s.bdCompanies.id, did("company", 0)))
    ).length
  ) {
    console.log("Business Development: demo pipeline already present – skipped.")
    return
  }
  const r = rng("bd")
  const sources = await db.select().from(s.bdLeadSources).where(eq(s.bdLeadSources.active, true))
  const services = await db.select().from(s.bdServiceTypes)
  const sourceId = (name: string) => sources.find((x) => x.name === name)?.id ?? null
  const serviceId = (name: string) => services.find((x) => x.name === name)?.id ?? null
  const employees = [users.employee, users.sruthi, users.aneesh, users.divya]
  const managers = [users.manager, users.admin]
  const finance = users.finance

  const companies: (typeof s.bdCompanies.$inferInsert)[] = []
  const companyHistory: (typeof s.bdCompanyHistory.$inferInsert)[] = []
  const enquiries: (typeof s.bdEnquiries.$inferInsert)[] = []
  const enquiryHistory: (typeof s.bdEnquiryHistory.$inferInsert)[] = []
  const followUps: (typeof s.bdFollowUps.$inferInsert)[] = []
  const tasks: (typeof s.bdFollowUpTasks.$inferInsert)[] = []
  const quotes: (typeof s.bdQuotations.$inferInsert)[] = []
  const items: (typeof s.bdQuotationItems.$inferInsert)[] = []
  const quoteHistory: (typeof s.bdQuotationHistory.$inferInsert)[] = []
  const orders: (typeof s.bdWorkOrders.$inferInsert)[] = []
  const workHistory: (typeof s.bdWorkHistory.$inferInsert)[] = []
  type Inv = {
    id: string
    companyIdx: number
    companyId: string
    workOrderId: string
    date: ISODate
    due: ISODate
    amount: number
    currency: string
    by: U
  }
  const invoices: Inv[] = []
  const audits: (typeof s.auditLogs.$inferInsert)[] = []
  const log = (actor: U, action: string, entity: string, entityId: string, when: Date, details: Record<string, unknown>) =>
    audits.push({ userId: actor.id, userEmail: actor.email, action: `bd.${action}`, entity, entityId, details, createdAt: when })

  // Companies (created as their first enquiry arrives; a few existing clients were set up before April).
  for (const [c, [name, industry, contact, address, currency]] of BD_COMPANIES.entries()) {
    const id = did("company", c)
    const created = c < 4 ? "2026-03-28" : addDays(START, Math.floor((c / BD_COMPANIES.length) * Math.max(days(START, T) - 20, 30)))
    const slug = name
      .toLowerCase()
      .replace(/[^a-z]+/g, "")
      .slice(0, 16)
    const by = managers[c % 2]
    companies.push({
      organisationId: orgId(),
      id,
      name,
      industry,
      contact,
      phone: `+91 00000 ${String(40000 + c * 37).slice(-5)}`,
      email: `${
        contact
          .toLowerCase()
          .replace(/^dr\. |^captain /, "")
          .split(" ")[0]
      }@${slug}.example.com`,
      address,
      notes: `${currency === "AED" ? "Gulf client – billed in AED. " : ""}${NOTE}`,
      createdBy: by.id,
      createdAt: at(created, "11:00"),
      updatedAt: at(created, "11:00"),
    })
    companyHistory.push({
      organisationId: orgId(),
      id: did("company-history", c),
      companyId: id,
      changes: { name: { from: null, to: name } },
      actorId: by.id,
      changedAt: at(created, "11:00"),
    })
    log(by, "company.create", "bd_company", id, at(created, "11:00"), { name })
    if (c % 5 === 2 && addDays(created, 40) <= T) {
      const when = at(addDays(created, 40), "15:10")
      companyHistory.push({
        organisationId: orgId(),
        id: did("company-history-edit", c),
        companyId: id,
        changes: {
          contact: { from: "Front office", to: contact },
          address: { from: address.split(",").slice(-2).join(",").trim(), to: address },
        },
        actorId: users.manager.id,
        changedAt: when,
      })
      log(users.manager, "company.update", "bd_company", id, when, { changes: ["contact", "address"] })
    }
  }

  // Enquiries spread over April → today.
  const N = 84
  const span = days(START, T)
  let quoteSeq = 0
  for (let e = 0; e < N; e++) {
    const d0 = addDays(START, Math.min(span, Math.floor(Math.pow((e + r.next()) / N, 0.92) * span)))
    const age = days(d0, T)
    let c = e % BD_COMPANIES.length
    if (r.chance(0.25)) c = r.int(0, BD_COMPANIES.length - 1) // repeat business from existing clients
    const companyCreated = companies[c].createdAt as Date
    const enquiryDate = maxD(d0, companyCreated.toISOString().slice(0, 10))
    const [, , contact, , currency] = BD_COMPANIES[c]
    const svc = CATALOG[r.int(0, CATALOG.length - 1)]
    const assignee = employees[e % employees.length]
    const owner = managers[e % 2]
    const story =
      age < 7
        ? r.weighted([
            ["new", 5],
            ["followup", 3],
            ["interested", 2],
          ])
        : age < 25
          ? r.weighted([
              ["new", 1],
              ["followup", 3],
              ["interested", 3],
              ["draft", 2],
              ["sent", 4],
              ["accepted", 3],
              ["notinterested", 1],
            ])
          : r.weighted([
              ["accepted", 44],
              ["rejected", 10],
              ["expired", 6],
              ["sent", age < 50 ? 8 : 0],
              ["notinterested", 10],
              ["noresponse", 10],
              ["followup", 5],
              ["interested", 4],
              ["reopened", e === 30 ? 50 : 0],
            ])
    const id = did("enquiry", e)
    const priority = r.weighted([
      ["high", 3],
      ["normal", 6],
      ["low", 2],
    ])
    const source = r.pick(["Google", "Google", "Meta", "Referral", "Direct", "Existing Client", "LinkedIn", "Trade Expo", "Other"])
    enquiries.push({
      organisationId: orgId(),
      id,
      companyId: did("company", c),
      contact,
      phone: null,
      email: null,
      enquiryDate,
      leadSourceId: sourceId(source),
      serviceTypeId: serviceId(svc.type),
      description: `${svc.title} – requirement discussed with ${contact}.`,
      assigneeId: assignee.id,
      priority,
      status: "New",
      notes: NOTE,
      createdBy: owner.id,
      createdAt: at(enquiryDate, "10:00"),
      updatedAt: at(enquiryDate, "10:00"),
    })
    enquiryHistory.push({
      organisationId: orgId(),
      id: did("enquiry-history", e),
      enquiryId: id,
      changes: { status: { from: null, to: "New" } },
      actorId: owner.id,
      changedAt: at(enquiryDate, "10:00"),
    })
    log(owner, "enquiry.create", "bd_enquiry", id, at(enquiryDate, "10:00"), { companyId: did("company", c), status: "New" })

    let status = "New"
    let attempt = 0
    let noResponses = 0
    const followUp = (date: ISODate, outcome: string, notes: string, nextAction: string | null, next: ISODate | null) => {
      if (date > T) return false
      attempt++
      if (outcome === "No Response") noResponses++
      const from = status
      status =
        outcome === "No Response"
          ? noResponses >= 3
            ? "Closed - No Response"
            : "Follow-up Required"
          : outcome === "Interested"
            ? "Interested"
            : outcome === "Not Interested"
              ? "Not Interested"
              : "Follow-up Required"
      if (["Quoted", "Work Confirmed"].includes(from) && outcome !== "Not Interested") status = from
      const fid = did(`follow-up-${e}`, attempt)
      followUps.push({
        organisationId: orgId(),
        id: fid,
        enquiryId: id,
        attemptNumber: attempt,
        scheduledDate: date,
        actualDate: date,
        outcome,
        notes,
        nextAction,
        performedBy: assignee.id,
        createdAt: at(date, "12:15"),
      })
      log(assignee, "followup.record", "bd_enquiry", id, at(date, "12:15"), {
        from,
        to: status,
        followUpId: fid,
        outcome,
        attemptNumber: attempt,
      })
      if (next && nextAction)
        tasks.push({
          organisationId: orgId(),
          id: did(`task-${e}`, attempt),
          enquiryId: id,
          scheduledDate: next,
          nextAction,
          status: next <= T ? "Completed" : "Pending",
          createdBy: assignee.id,
          createdAt: at(date, "12:16"),
          completedAt: next <= T ? at(next, "12:10") : null,
          completedBy: next <= T ? assignee.id : null,
        })
      return true
    }
    const pendingTask = (nextAction: string) => {
      // Spread open actions over overdue, due today and the coming week.
      const offset = r.weighted([
        ["-4", 1],
        ["-2", 2],
        ["-1", 1],
        ["0", 3],
        ["1", 2],
        ["3", 2],
        ["5", 2],
        ["9", 1],
      ])
      tasks.push({
        organisationId: orgId(),
        id: did(`task-open-${e}`, 0),
        enquiryId: id,
        scheduledDate: addDays(T, Number(offset)),
        nextAction,
        status: "Pending",
        createdBy: assignee.id,
        createdAt: at(minD(addDays(enquiryDate, 1), T), "17:00"),
      })
    }

    if (story === "new") {
      pendingTask("First call with the client")
    } else if (story === "noresponse" || story === "reopened") {
      followUp(addDays(enquiryDate, 2), "No Response", "Called twice, no answer. Left a voicemail.", "Call again", addDays(enquiryDate, 6))
      followUp(addDays(enquiryDate, 6), "No Response", "No response on phone or e-mail.", "Final attempt", addDays(enquiryDate, 11))
      followUp(addDays(enquiryDate, 11), "No Response", "Third attempt without response – enquiry closed.", null, null)
      if (story === "reopened" && addDays(enquiryDate, 30) <= T) {
        const when = at(addDays(enquiryDate, 30), "11:40")
        log(users.admin, "enquiry.reopen", "bd_enquiry", id, when, {
          from: status,
          to: "Follow-up Required",
          reason: "Client called back – requirement is active again.",
        })
        status = "Follow-up Required"
        pendingTask("Re-qualify the requirement after reopening")
      }
    } else if (story === "notinterested") {
      followUp(
        addDays(enquiryDate, 2),
        "Connected",
        `Explained our ${svc.title.toLowerCase()} offering.`,
        "Share brochure and call back",
        addDays(enquiryDate, 7),
      )
      followUp(
        addDays(enquiryDate, 7),
        "Not Interested",
        r.pick(["Client has an existing vendor contract.", "No hiring planned this year.", "Budget freeze announced by the client."]),
        null,
        null,
      )
    } else {
      followUp(
        addDays(enquiryDate, 1),
        "Connected",
        `Discussed ${svc.title.toLowerCase()} requirements and timelines.`,
        "Share capability deck",
        addDays(enquiryDate, 3),
      )
      if (story === "followup") {
        followUp(
          addDays(enquiryDate, 3),
          "Callback Requested",
          "Client asked us to call back after their internal review.",
          "Call back after internal review",
          null,
        )
        pendingTask("Call back after the client's internal review")
      } else {
        followUp(
          addDays(enquiryDate, 3),
          "Interested",
          "Client confirmed interest; requested a formal quotation.",
          "Prepare quotation",
          addDays(enquiryDate, 5),
        )
        if (story === "interested") pendingTask("Schedule requirement meeting")
      }
    }

    if (["draft", "sent", "accepted", "rejected", "expired"].includes(story)) {
      const r2 = rng(`quote-${e}`)
      // About one in five accepted deals went through a rejected first quotation (revised pricing).
      const versions: string[] = story === "accepted" && r2.chance(0.2) && age > 40 ? ["revised", "accepted"] : [story]
      let qDate = minD(addDays(enquiryDate, r2.int(5, 9)), T)
      for (const [v, outcome] of versions.entries()) {
        const qid = did("quotation", `${e}-${v}`)
        const factor = outcome === "accepted" && v > 0 ? 0.92 : 1
        const aed = currency === "AED"
        const raw = svc.lines(r2).map(([desc, qty, price]) => ({
          description: desc,
          quantityMilli: qty * 1000,
          unitPriceMinor: Math.round((aed ? Math.max(50, Math.round(price / 22.7 / 50) * 50) : price) * factor) * 100,
          discountMinor: 0,
          taxRateBp: aed ? 500 : 1800,
        }))
        if (r2.chance(0.3))
          raw[0].discountMinor = Math.round((raw[0].quantityMilli / 1000) * raw[0].unitPriceMinor * (r2.chance(0.5) ? 0.05 : 0.1))
        const totals = computeQuoteTotals(raw)
        const validDays = outcome === "expired" ? 15 : 30
        const quoteNumber = `QT-${qDate.slice(0, 4)}-${String(++quoteSeq).padStart(4, "0")}`
        const quoteStatus =
          outcome === "draft"
            ? "Draft"
            : outcome === "sent"
              ? "Sent"
              : outcome === "accepted"
                ? "Accepted"
                : outcome === "expired"
                  ? "Expired"
                  : "Rejected"
        quotes.push({
          organisationId: orgId(),
          id: qid,
          quoteNumber,
          companyId: did("company", c),
          enquiryId: id,
          serviceTypeId: serviceId(svc.type),
          quoteDate: qDate,
          validUntil: addDays(qDate, validDays),
          description: svc.title,
          amountMinor: totals.totalMinor,
          subtotalMinor: totals.subtotalMinor,
          discountMinor: totals.discountMinor,
          taxMinor: totals.taxMinor,
          currency,
          status: quoteStatus,
          createdBy: owner.id,
          createdAt: at(qDate, "14:00"),
          updatedAt: at(qDate, "14:00"),
        })
        totals.lines.forEach((l, li) =>
          items.push({
            organisationId: orgId(),
            id: did(`quote-item-${e}-${v}`, li),
            quotationId: qid,
            lineNo: li + 1,
            description: l.description,
            quantityMilli: l.quantityMilli,
            unitPriceMinor: l.unitPriceMinor,
            discountMinor: l.discountMinor,
            taxRateBp: l.taxRateBp,
            grossMinor: l.grossMinor,
            taxMinor: l.taxMinor,
            totalMinor: l.totalMinor,
            createdAt: at(qDate, "14:00"),
          }),
        )
        quoteHistory.push({
          organisationId: orgId(),
          id: did(`quote-history-${e}-${v}`, 0),
          quotationId: qid,
          fromStatus: null,
          toStatus: "Draft",
          reason: "Created",
          actorId: owner.id,
          changedAt: at(qDate, "14:00"),
        })
        log(owner, "quotation.create", "bd_quotation", qid, at(qDate, "14:00"), {
          quoteNumber,
          companyId: did("company", c),
          amountMinor: totals.totalMinor,
          subtotalMinor: totals.subtotalMinor,
          discountMinor: totals.discountMinor,
          taxMinor: totals.taxMinor,
          items: totals.lines.length,
          currency,
        })
        enquiryHistory.push({
          organisationId: orgId(),
          id: did(`enquiry-history-quote-${e}`, v),
          enquiryId: id,
          changes: { status: { from: status, to: "Quoted" } },
          actorId: owner.id,
          changedAt: at(qDate, "14:01"),
        })
        status = "Quoted"
        if (outcome === "draft") {
          pendingTask("Review the draft quotation with the manager")
          break
        }
        const sent = minD(addDays(qDate, 1), T)
        quoteHistory.push({
          organisationId: orgId(),
          id: did(`quote-history-${e}-${v}`, 1),
          quotationId: qid,
          fromStatus: "Draft",
          toStatus: "Sent",
          reason: null,
          actorId: owner.id,
          changedAt: at(sent, "10:15"),
        })
        log(owner, "quotation.decision", "bd_quotation", qid, at(sent, "10:15"), {
          from: "Draft",
          to: "Sent",
          reason: null,
          workOrderId: null,
          paymentCreated: false,
        })
        if (outcome === "sent") {
          pendingTask("Follow up on the quotation")
          break
        }
        if (outcome === "rejected" || outcome === "revised") {
          const when = minD(addDays(sent, r2.int(5, 14)), T)
          const reason =
            outcome === "revised" ? "Client requested revised pricing – superseded by a new quotation" : r2.pick(REJECT_REASONS)
          quoteHistory.push({
            organisationId: orgId(),
            id: did(`quote-history-${e}-${v}`, 2),
            quotationId: qid,
            fromStatus: "Sent",
            toStatus: "Rejected",
            reason,
            actorId: owner.id,
            changedAt: at(when, "16:30"),
          })
          log(owner, "quotation.decision", "bd_quotation", qid, at(when, "16:30"), {
            from: "Sent",
            to: "Rejected",
            reason,
            workOrderId: null,
            paymentCreated: false,
          })
          if (outcome === "revised") {
            qDate = minD(addDays(when, 2), T)
            continue
          }
          if (r2.chance(0.5))
            followUp(minD(addDays(when, 3), T), "Not Interested", "Client confirmed they will not proceed this year.", null, null)
          break
        }
        if (outcome === "expired") {
          const when = minD(addDays(qDate, validDays + r2.int(1, 4)), T)
          quoteHistory.push({
            organisationId: orgId(),
            id: did(`quote-history-${e}-${v}`, 2),
            quotationId: qid,
            fromStatus: "Sent",
            toStatus: "Expired",
            reason: "Validity lapsed without client confirmation",
            actorId: owner.id,
            changedAt: at(when, "18:00"),
          })
          log(owner, "quotation.decision", "bd_quotation", qid, at(when, "18:00"), {
            from: "Sent",
            to: "Expired",
            reason: "Validity lapsed without client confirmation",
            workOrderId: null,
            paymentCreated: false,
          })
          break
        }
        // Accepted → work order (same transaction in the app). Acceptance never creates an invoice or payment.
        const accepted = minD(addDays(sent, r2.int(3, 12)), T)
        const woId = did("work-order", e)
        quoteHistory.push({
          organisationId: orgId(),
          id: did(`quote-history-${e}-${v}`, 2),
          quotationId: qid,
          fromStatus: "Sent",
          toStatus: "Accepted",
          reason: null,
          actorId: owner.id,
          changedAt: at(accepted, "12:00"),
        })
        log(owner, "quotation.decision", "bd_quotation", qid, at(accepted, "12:00"), {
          from: "Sent",
          to: "Accepted",
          reason: null,
          workOrderId: woId,
          paymentCreated: false,
        })
        enquiryHistory.push({
          organisationId: orgId(),
          id: did("enquiry-history-won", e),
          enquiryId: id,
          changes: { status: { from: "Quoted", to: "Work Confirmed" } },
          actorId: owner.id,
          changedAt: at(accepted, "12:00"),
        })
        status = "Work Confirmed"
        await planWork({ e, c, woId, qid, svc, accepted, amount: totals.totalMinor, currency, assignee, owner, r: r2 })
      }
    }
    // final enquiry status + an edit for some (priority change shown in change history)
    const last = enquiries[enquiries.length - 1]
    last.status = status
    last.updatedAt = at(minD(addDays(enquiryDate, 12), T), "17:30")
    if (e % 9 === 4 && age > 10) {
      const when = at(addDays(enquiryDate, 4), "09:50")
      const to = priority === "high" ? "normal" : "high"
      enquiryHistory.push({
        organisationId: orgId(),
        id: did("enquiry-history-edit", e),
        enquiryId: id,
        changes: { priority: { from: priority, to } },
        actorId: users.manager.id,
        changedAt: when,
      })
      log(users.manager, "enquiry.update", "bd_enquiry", id, when, { changes: { priority: { from: priority, to } } })
      last.priority = to
    }
  }

  async function planWork(p: {
    e: number
    c: number
    woId: string
    qid: string
    svc: (typeof CATALOG)[number]
    accepted: ISODate
    amount: number
    currency: string
    assignee: U
    owner: U
    r: ReturnType<typeof rng>
  }) {
    const { e, c, woId, qid, svc, accepted, amount, currency, assignee, owner, r: rr } = p
    const start = addDays(accepted, rr.int(3, 9))
    const duration = rr.int(30, 80)
    const expectedEnd = addDays(start, duration)
    const h = (i: number, from: string | null, to: string, note: string | null, date: ISODate, actor: U) => {
      workHistory.push({
        organisationId: orgId(),
        id: did(`work-history-${e}`, i),
        workOrderId: woId,
        fromStatus: from,
        toStatus: to,
        note,
        actorId: actor.id,
        changedAt: at(date, "15:00"),
      })
      if (from !== to || from === null) {
        if (from !== null)
          log(actor, "work.status", "bd_work_order", woId, at(date, "15:00"), { from, to, actualEndDate: to === "Completed" ? date : null })
      } else log(actor, "work.note", "bd_work_order", woId, at(date, "15:00"), { note })
    }
    let hi = 0
    h(hi++, null, "Not Started", null, accepted, owner)
    let status = "Not Started"
    let actualEnd: ISODate | null = null
    const cancelled = e % 23 === 11
    if (cancelled && addDays(accepted, 10) <= T) {
      h(hi++, "Not Started", "Cancelled", null, addDays(accepted, 10), owner)
      h(
        hi++,
        "Cancelled",
        "Cancelled",
        "Client merged with another group; engagement cancelled before kick-off.",
        addDays(accepted, 10),
        owner,
      )
      status = "Cancelled"
    } else if (start <= T) {
      h(hi++, "Not Started", "In Progress", null, start, assignee)
      status = "In Progress"
      const notes = Math.min(3, Math.floor(days(start, minD(expectedEnd, T)) / 12))
      for (let i = 0; i < notes; i++)
        h(hi++, "In Progress", "In Progress", WORK_NOTES[(e + i) % WORK_NOTES.length], addDays(start, 8 + i * 12), assignee)
      if (e % 13 === 6 && addDays(start, 15) <= T) {
        h(hi++, "In Progress", "On Hold", null, addDays(start, 15), assignee)
        h(hi++, "On Hold", "On Hold", "Client paused hiring pending budget approval.", addDays(start, 15), assignee)
        status = "On Hold"
        if (addDays(start, 35) <= T) {
          h(hi++, "On Hold", "In Progress", null, addDays(start, 35), assignee)
          status = "In Progress"
        }
      }
      const finish = addDays(expectedEnd, status === "In Progress" && e % 13 === 6 ? 20 : rr.int(-5, 8))
      if (status === "In Progress" && finish <= T) {
        h(hi++, "In Progress", "Completed", null, finish, assignee)
        status = "Completed"
        actualEnd = finish
      }
    }
    orders.push({
      organisationId: orgId(),
      id: woId,
      orderNumber: `WO-${accepted.slice(0, 4)}-${String(orders.length + 1).padStart(4, "0")}`,
      companyId: did("company", c),
      enquiryId: did("enquiry", e),
      quotationId: qid,
      description: svc.title,
      agreedAmountMinor: amount,
      currency,
      startDate: start,
      expectedEndDate: expectedEnd,
      actualEndDate: actualEnd,
      assigneeId: assignee.id,
      status,
      createdBy: owner.id,
      createdAt: at(accepted, "12:00"),
      updatedAt: at(minD(actualEnd ?? T, T), "15:00"),
    })

    // Invoicing: only after work has started; cumulative invoices never exceed the agreed amount.
    if (status === "Not Started" || status === "Cancelled") return
    const plan: [ISODate, number][] = []
    const advanceShare = rr.pick([0.3, 0.4, 0.5])
    if (status === "Completed" && rr.chance(0.45)) plan.push([minD(addDays(actualEnd!, rr.int(0, 4)), T), amount])
    else {
      const advDate = addDays(start, rr.int(4, 12))
      if (advDate <= T && (status !== "In Progress" || rr.chance(0.75))) {
        const adv = Math.round(amount * advanceShare)
        plan.push([advDate, adv])
        if (status === "Completed") plan.push([minD(addDays(actualEnd!, rr.int(0, 4)), T), amount - adv])
      }
    }
    for (const [i, [date, amt]] of plan.entries()) {
      invoices.push({
        id: did(`invoice-${e}`, i),
        companyIdx: c,
        companyId: did("company", c),
        workOrderId: woId,
        date: maxD(date, start),
        due: addDays(maxD(date, start), rr.chance(0.25) ? 15 : 30),
        amount: amt,
        currency,
        by: finance,
      })
    }
  }

  // Invoice numbers follow issue order within the financial year.
  invoices.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))
  const invoiceRows = invoices.map((inv, i) => ({
    organisationId: orgId(),
    id: inv.id,
    invoiceNumber: `MEP/26-27/${String(i + 1).padStart(4, "0")}`,
    companyId: inv.companyId,
    workOrderId: inv.workOrderId,
    invoiceDate: inv.date,
    dueDate: inv.due,
    amountMinor: inv.amount,
    currency: inv.currency,
    status: "Issued",
    createdBy: inv.by.id,
    createdAt: at(inv.date, "16:00"),
  }))
  invoiceRows.forEach((x) =>
    log(finance, "invoice.create", "bd_invoice", x.id, x.createdAt, {
      invoiceNumber: x.invoiceNumber,
      amountMinor: x.amountMinor,
      currency: x.currency,
      status: "Issued",
    }),
  )

  // Payments: full, staged (part + balance), partial only, overdue/unpaid, one cheque bounce + reversal + replacement,
  // one receipt covering two invoices, unapplied advances and one receipt dated today.
  const rp = rng("payments")
  const payments: (typeof s.bdPayments.$inferInsert)[] = []
  const allocations: (typeof s.bdPaymentAllocations.$inferInsert)[] = []
  let pn = 0
  let reversalDone = false
  let todayDone = false
  const ref = (n: number) => `DEMO-UTR-${String(260000000 + n * 7919).slice(-9)}`
  const pay = (
    companyId: string,
    date: ISODate,
    amount: number,
    currency: string,
    method: string,
    allocs: { invoiceId: string; amount: number }[],
    notes: string,
  ) => {
    const id = did("payment", ++pn)
    payments.push({
      organisationId: orgId(),
      id,
      companyId,
      paymentDate: date,
      amountMinor: amount,
      currency,
      method,
      reference: method === "Cash" ? null : ref(pn),
      notes,
      idempotencyKey: `demo-payment-${pn}`,
      recordedBy: finance.id,
      createdAt: at(date, "17:00"),
    })
    const allocIds = allocs.map((a, i) => {
      const aid = did(`allocation-${pn}`, i)
      allocations.push({
        organisationId: orgId(),
        id: aid,
        paymentId: id,
        invoiceId: a.invoiceId,
        amountMinor: a.amount,
        allocatedAt: at(date, "17:00"),
        createdBy: finance.id,
        createdAt: at(date, "17:00"),
      })
      return aid
    })
    log(finance, "payment.record", "bd_payment", id, at(date, "17:00"), {
      companyId,
      amountMinor: amount,
      currency,
      allocations: allocs.map((a) => ({ invoiceId: a.invoiceId, amountMinor: a.amount })),
      unappliedMinor: amount - allocs.reduce((x, a) => x + a.amount, 0),
    })
    return { id, allocIds }
  }
  const handled = new Set<string>()
  for (const [i, inv] of invoiceRows.entries()) {
    if (handled.has(inv.id)) continue
    const mode = rp.weighted([
      ["full", 55],
      ["staged", 15],
      ["partial", 10],
      ["unpaid", 20],
    ])
    const payDate = addDays(inv.invoiceDate, rp.int(8, 40))
    if (mode === "unpaid" || payDate > T) continue
    // A receipt covering this and the next invoice of the same company when both are due around the same time.
    const twin = invoiceRows
      .slice(i + 1)
      .find((x) => x.companyId === inv.companyId && x.currency === inv.currency && !handled.has(x.id) && x.invoiceDate <= payDate)
    if (mode === "full" && twin && rp.chance(0.5)) {
      pay(
        inv.companyId,
        payDate,
        inv.amountMinor + twin.amountMinor,
        inv.currency,
        "RTGS",
        [
          { invoiceId: inv.id, amount: inv.amountMinor },
          { invoiceId: twin.id, amount: twin.amountMinor },
        ],
        `Single transfer covering ${inv.invoiceNumber} and ${twin.invoiceNumber}. ${NOTE}`,
      )
      handled.add(twin.id)
      continue
    }
    if (mode === "full" && !reversalDone && addDays(payDate, 20) <= T) {
      // Cheque bounce: original receipt → reversal (new rows, nothing erased) → replacement by NEFT.
      const original = pay(
        inv.companyId,
        payDate,
        inv.amountMinor,
        inv.currency,
        "Cheque",
        [{ invoiceId: inv.id, amount: inv.amountMinor }],
        `Cheque deposited. ${NOTE}`,
      )
      const revDate = addDays(payDate, 6)
      const revId = did("payment-reversal", 1)
      payments.push({
        organisationId: orgId(),
        id: revId,
        companyId: inv.companyId,
        paymentDate: revDate,
        amountMinor: inv.amountMinor,
        currency: inv.currency,
        method: null,
        reference: null,
        notes: "Cheque returned unpaid by the bank (insufficient funds). DEMO DATA",
        idempotencyKey: `reverse-${original.id}`,
        reversesPaymentId: original.id,
        recordedBy: finance.id,
        createdAt: at(revDate, "11:00"),
      })
      original.allocIds.forEach((aid, k) =>
        allocations.push({
          organisationId: orgId(),
          id: did("allocation-reversal", k),
          paymentId: original.id,
          invoiceId: inv.id,
          amountMinor: inv.amountMinor,
          allocatedAt: at(revDate, "11:00"),
          reversesAllocationId: aid,
          createdBy: finance.id,
          createdAt: at(revDate, "11:00"),
        }),
      )
      log(finance, "payment.reverse", "bd_payment", original.id, at(revDate, "11:00"), {
        reversalId: revId,
        reason: "Cheque returned unpaid by the bank (insufficient funds).",
        amountMinor: inv.amountMinor,
        currency: inv.currency,
      })
      pay(
        inv.companyId,
        addDays(revDate, 9),
        inv.amountMinor,
        inv.currency,
        "NEFT",
        [{ invoiceId: inv.id, amount: inv.amountMinor }],
        `Replacement payment for the returned cheque. ${NOTE}`,
      )
      reversalDone = true
      continue
    }
    if (mode === "full") {
      pay(inv.companyId, payDate, inv.amountMinor, inv.currency, rp.pick(METHODS), [{ invoiceId: inv.id, amount: inv.amountMinor }], NOTE)
      continue
    }
    const part = Math.round(inv.amountMinor * rp.pick([0.4, 0.5, 0.6]))
    pay(
      inv.companyId,
      payDate,
      part,
      inv.currency,
      rp.pick(METHODS),
      [{ invoiceId: inv.id, amount: part }],
      `Part payment against ${inv.invoiceNumber}. ${NOTE}`,
    )
    const balanceDate = addDays(payDate, rp.int(12, 30))
    if (mode === "staged" && balanceDate <= T)
      pay(
        inv.companyId,
        balanceDate,
        inv.amountMinor - part,
        inv.currency,
        rp.pick(METHODS),
        [{ invoiceId: inv.id, amount: inv.amountMinor - part }],
        `Balance payment for ${inv.invoiceNumber}. ${NOTE}`,
      )
  }
  // A receipt dated today (BD "Collected today") against the oldest still-open INR invoice.
  const paidByInvoice = new Map<string, number>()
  for (const a of allocations)
    paidByInvoice.set(a.invoiceId, (paidByInvoice.get(a.invoiceId) ?? 0) + (a.reversesAllocationId ? -a.amountMinor : a.amountMinor))
  const open = invoiceRows.find((x) => x.currency === "INR" && (paidByInvoice.get(x.id) ?? 0) === 0 && x.dueDate < addDays(T, -10))
  if (open) {
    pay(
      open.companyId,
      T,
      open.amountMinor,
      "INR",
      "UPI",
      [{ invoiceId: open.id, amount: open.amountMinor }],
      `Received today against ${open.invoiceNumber}. ${NOTE}`,
    )
    todayDone = true
  }
  // Unapplied advances (money received before the next invoice is raised).
  for (const [k, c] of [3, 9].entries()) {
    const companyId = did("company", c)
    if (!orders.some((o) => o.companyId === companyId)) continue
    const date = addDays(T, -(6 + k * 11))
    pay(
      companyId,
      date,
      (k ? 75000 : 120000) * 100,
      "INR",
      "NEFT",
      [],
      `Advance received for the next phase – not yet allocated to an invoice. ${NOTE}`,
    )
  }

  // Insert in foreign-key order, in chunks.
  await db.transaction(async (tx) => {
    const putTx = async <R>(table: Parameters<typeof tx.insert>[0], rows: R[]) => {
      for (let i = 0; i < rows.length; i += 200)
        if (rows.slice(i, i + 200).length)
          await tx
            .insert(table)
            .values(rows.slice(i, i + 200).map((r) => ("organisationId" in table ? { ...r, organisationId: orgId() } : r)) as never)
            .onConflictDoNothing()
    }
    await putTx(s.bdCompanies, companies)
    await putTx(s.bdCompanyHistory, companyHistory)
    await putTx(s.bdEnquiries, enquiries)
    await putTx(s.bdEnquiryHistory, enquiryHistory)
    await putTx(s.bdFollowUps, followUps)
    await putTx(s.bdFollowUpTasks, tasks)
    await putTx(s.bdQuotations, quotes)
    await putTx(s.bdQuotationItems, items)
    await putTx(s.bdQuotationHistory, quoteHistory)
    await putTx(s.bdWorkOrders, orders)
    await putTx(s.bdWorkHistory, workHistory)
    await putTx(s.bdInvoices, invoiceRows)
    await putTx(
      s.bdPayments,
      payments.filter((x) => !x.reversesPaymentId),
    )
    await putTx(
      s.bdPayments,
      payments.filter((x) => x.reversesPaymentId),
    )
    await putTx(
      s.bdPaymentAllocations,
      allocations.filter((x) => !x.reversesAllocationId),
    )
    await putTx(
      s.bdPaymentAllocations,
      allocations.filter((x) => x.reversesAllocationId),
    )
    await putTx(s.auditLogs, audits)
  })
  console.log(
    `Business Development: ${companies.length} companies, ${enquiries.length} enquiries, ${followUps.length} follow-ups, ${tasks.length} tasks, ${quotes.length} quotations, ${orders.length} work orders, ${invoiceRows.length} invoices, ${payments.length} payments (reversal: ${reversalDone ? "yes" : "no"}, today: ${todayDone ? "yes" : "no"})`,
  )
}

/** Archived records, an administrator audit trail and a few report exports / invoice PDF downloads. */
async function seedGovernance(users: Record<PersonKey, U>) {
  const db = getDb()
  const [{ n }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(s.auditLogs)
    .where(sql`${s.auditLogs.details} ->> 'demoSeed' = 'governance'`)
  if (n) return console.log("Governance extras already present – skipped.")
  const g = { demoSeed: "governance" }
  const rows: (typeof s.auditLogs.$inferInsert)[] = []
  const a = (u: U, action: string, entity: string | null, entityId: string | null, when: Date, details: Record<string, unknown>) =>
    rows.push({
      organisationId: orgId(),
      userId: u.id,
      userEmail: u.email,
      action,
      entity,
      entityId,
      details: { ...details, ...g },
      createdAt: when,
    })

  for (const p of PEOPLE)
    if (p.key !== "admin") a(users.admin, "user.create", "user", users[p.key].id, at(p.since, "09:31"), { email: p.email, role: p.role })
  a(users.admin, "user.set_role", "user", users.finance.id, at("2026-04-01", "10:00"), { from: "viewer", to: "manager" })
  a(users.admin, "user.ban", "user", users.former.id, at("2026-09-30", "18:10"), { reason: "Left the organisation" })
  a(users.admin, "settings.reporting", "settings", "reporting", at("2026-03-30", "12:00"), {
    weekStartsOn: "Monday",
    fiscalYearStartMonth: 4,
  })
  a(users.admin, "settings.invoice_issuer", "settings", "invoiceIssuer", at("2026-04-02", "12:20"), {
    fields: ["name", "address", "bank details"],
  })
  a(users.finance, "settings.fx_add", "exchange_rate", "AED-INR", at("2026-04-01", "16:00"), {
    from: "AED",
    to: "INR",
    rate: 22.7,
    verified: true,
  })
  a(users.manager, "mapping.columns", "import_mapping", "Zoho CRM – candidate export", at("2026-04-03", "10:30"), { dataType: "candidate" })
  a(users.manager, "target.save", "target", null, at("2026-04-02", "11:00"), { period: "2026-04", incomeType: "employer", currency: "INR" })

  // Archive a few lost / duplicate leads (an archived lead leaves every report but keeps its history).
  const lost = await db
    .select({ id: s.leads.id, name: s.leads.name, type: s.leads.leadType })
    .from(s.leads)
    .innerJoin(s.stageDefinitions, eq(s.leads.stageId, s.stageDefinitions.id))
    .where(
      and(
        eq(s.leads.isDemo, true),
        eq(s.stageDefinitions.category, "lost"),
        sql`${s.leads.archivedAt} is null`,
        like(s.leads.externalId, "DEMO-%"),
      ),
    )
    .limit(6)
  const reasons = [
    "Duplicate of an existing candidate record",
    "Test entry created during CRM training",
    "Candidate asked us to delete their details",
    "Company closed operations",
    "Duplicate enquiry from the same employer",
  ]
  for (const [i, l] of lost.slice(0, 5).entries()) {
    const when = at(addDays(T, -(5 + i * 9)), "17:45")
    await db.update(s.leads).set({ archivedAt: when, archivedBy: users.admin.id, archiveReason: reasons[i] }).where(eq(s.leads.id, l.id))
    a(users.admin, "lead.archive", "lead", l.id, when, { name: l.name, leadType: l.type, reason: reasons[i] })
  }
  if (lost[5]) {
    a(users.admin, "lead.archive", "lead", lost[5].id, at(addDays(T, -30), "12:00"), {
      name: lost[5].name,
      leadType: lost[5].type,
      reason: "Marked as duplicate by mistake",
    })
    a(users.admin, "lead.restore", "lead", lost[5].id, at(addDays(T, -29), "09:40"), { name: lost[5].name, leadType: lost[5].type })
  }

  // Report exports and invoice PDF downloads.
  const invoices = await db
    .select({ id: s.bdInvoices.id, invoiceNumber: s.bdInvoices.invoiceNumber, date: s.bdInvoices.invoiceDate })
    .from(s.bdInvoices)
    .limit(12)
  for (const [i, inv] of invoices.entries())
    a(i % 2 ? users.finance : users.manager, "bd.invoice.pdf", "bd_invoice", inv.id, at(minD(addDays(inv.date, 1), T), "11:20"), {
      invoiceNumber: inv.invoiceNumber,
    })
  for (let m: ISODate = "2026-05-01"; m <= T; m = addMonths(m, 1)) {
    a(users.manager, "report.export", "report", "monthly", at(addDays(m, 2), "10:00"), {
      report: "monthly",
      period: addMonths(m, -1).slice(0, 7),
      format: "xlsx",
    })
    a(users.viewer, "report.export", "report", "weekly", at(addDays(m, 7), "09:15"), { report: "weekly", format: "xlsx" })
  }
  await db.insert(s.auditLogs).values(rows)
  console.log(`Governance: ${rows.length} audit entries, ${Math.min(lost.length, 5)} archived records.`)
}

async function main() {
  await ensureDatabase()
  const db = getDb()
  const [{ live }] = await db
    .select({ live: sql<number>`count(*)::int` })
    .from(s.leads)
    .where(eq(s.leads.isDemo, false))
  const [{ liveIncome }] = await db
    .select({ liveIncome: sql<number>`count(*)::int` })
    .from(s.incomeEntries)
    .where(eq(s.incomeEntries.isDemo, false))
  if (live || liveIncome) {
    console.error("Refusing: this database contains non-demo records. Demo data must live in its own database.")
    process.exit(1)
  }
  const foreign = await db.select({ id: s.bdCompanies.id }).from(s.bdCompanies)
  const ours = new Set(BD_COMPANIES.map((_, i) => did("company", i)))
  if (foreign.some((x) => !ours.has(x.id)) && !foreign.some((x) => ours.has(x.id))) {
    console.error("Refusing: this database already holds Business Development companies that this demo seeder did not create.")
    process.exit(1)
  }
  console.log(`DEMO data window: ${START} → ${T}`)
  const users = await ensureUsers()
  await ensureOrganisation(users)
  await configure(users)
  const leads = simulateLeads()
  await seedRecruitment(users, leads)
  await seedIncome(users, leads)
  await seedBD(users)
  await seedGovernance(users)
  const [{ n: leadCount }] = await db.select({ n: sql<number>`count(*)::int` }).from(s.leads)
  const [{ n: batchCount }] = await db.select({ n: sql<number>`count(*)::int` }).from(s.importBatches)
  console.log(
    `\nDEMO environment ready: ${leadCount} leads, ${batchCount} import batches. Start it with \`pnpm dev:demo\` (http://localhost:3001).`,
  )
}

main()
  .then(() => closeDb())
  .catch(async (e) => {
    console.error(e)
    await closeDb().catch(() => {})
    process.exit(1)
  })
