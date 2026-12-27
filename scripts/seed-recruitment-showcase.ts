/**
 * Recruitment showcase data: realistic sample candidates, employer leads and HR-service leads,
 * imported as 10 weekly CRM exports through the REAL import pipeline (so validation, identity keys,
 * stage history, snapshots, weekly/monthly MIS and follow-up reports all behave as for real imports).
 * Income and targets come from scripts/seed-income-showcase.ts; BD data from scripts/seed-bd-showcase.ts.
 *
 *   tsx --conditions=react-server scripts/seed-recruitment-showcase.ts --run-id RECRUIT-SHOWCASE-2026-11            (seed)
 *   tsx --conditions=react-server scripts/seed-recruitment-showcase.ts --run-id RECRUIT-SHOWCASE-2026-11 --cleanup  (remove)
 *
 * Identifiable: external ids start with "S<tag>-", import files are named "SHOWCASE <tag> …",
 * e-mails use example.com and phone numbers start +91 00000. Rows are live data (dataMode must be "live").
 * Cleanup deletes exactly those leads (cascades to snapshots/stage events/HR details) and those batches.
 *
 * Connection: the app's own DATABASE_URL + identity key env (the URL/key are never printed).
 * A non-localhost database additionally requires --confirm-remote. Take a backup first.
 * Attributed to the oldest active administrator; no users are created.
 */
import { createHash } from "node:crypto"
import ExcelJS from "exceljs"
import { and, asc, eq, inArray, like, sql } from "drizzle-orm"
import { closeDb, databaseUrl, getAuthDb, getDb } from "@/db"
import { requireCurrentOrgId, withUserContext } from "@/db/rls"
import { ensureDatabase } from "@/db/bootstrap"
import * as s from "@/db/schema"
import { DEFAULT_LOOKUPS, DEFAULT_STAGES } from "@/lib/config/defaults"
import { addDays, today as todayFn, type ISODate } from "@/lib/dates"
import type { DataType, LeadType } from "@/lib/domain"
import { suggestMapping, templateColumns } from "@/lib/imports/fields"
import { commitBatch, stageImport } from "@/lib/imports/service"
import { getSettings } from "@/lib/settings"
import { getStorage, newStorageKey, sha256 } from "@/lib/storage"

// ───────────────────────────── args & safety
const args = process.argv.slice(2)
const flag = (name: string) => args.includes(name)
const runIdIndex = args.indexOf("--run-id")
const rawRunId = runIdIndex >= 0 ? args[runIdIndex + 1] : undefined
const allowed = new Set(["--cleanup", "--confirm-remote", "--run-id", rawRunId])
if (!rawRunId || args.some((a) => !allowed.has(a))) {
  console.error("Usage: tsx --conditions=react-server scripts/seed-recruitment-showcase.ts --run-id <ID> [--cleanup] [--confirm-remote]")
  process.exit(1)
}
const runId = rawRunId.trim().toUpperCase()
if (!/^[A-Z0-9][A-Z0-9_-]{7,47}$/.test(runId)) {
  console.error("Run ID must be 8-48 characters: letters, digits, hyphens or underscores.")
  process.exit(1)
}
const url = databaseUrl()
if (url.startsWith("pglite:")) console.log(`Target: local PGlite ${url.slice("pglite:".length)} (run ${runId})`)
else {
  const target = new URL(url)
  const isLocal = ["localhost", "127.0.0.1", "::1", "[::1]"].includes(target.hostname)
  if (!isLocal && !flag("--confirm-remote")) {
    console.error(`Refusing: ${target.hostname} is not local. Re-run with --confirm-remote after taking a backup.`)
    process.exit(1)
  }
  console.log(`Target: ${target.hostname} (run ${runId})`)
}
const runTag = createHash("sha256").update(runId).digest("hex").slice(0, 4).toUpperCase()
const idPrefix = `S${runTag}-`
const filePrefix = `SHOWCASE ${runTag} `

// ───────────────────────────── deterministic random
let seed = parseInt(createHash("sha256").update(`recruit:${runId}`).digest("hex").slice(0, 8), 16)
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
  "Thiruvananthapuram",
  "Kozhikode",
  "Thrissur",
  "Kannur",
  "Bengaluru",
  "Chennai",
  "Dubai",
  "Abu Dhabi",
  "Doha",
  "Muscat",
]
const OWNERS = ["Anitha Joseph", "Rejin Mathew", "Sruthi Menon", "Aneesh Kumar"]
const SOURCES = ["Google Ads", "Google Ads", "Meta Ads", "Facebook", "Instagram", "Website", "Website", "Referral", "Referral", "Walk-in"]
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
const SUFFIX = ["Pvt Ltd", "LLP", "LLC", "Group", "& Co"]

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
  const advance = type === "candidate" ? 0.8 : type === "employer" ? 0.77 : 0.74
  while (i < pipeline.length - 1) {
    d = addDays(d, int(1, i < 2 ? 4 : 9))
    if (d > end) break
    const r = rnd()
    if (r < advance) {
      i += i > 1 && i < pipeline.length - 2 && chance(0.12) ? 2 : 1
      i = Math.min(i, pipeline.length - 1)
      pathOut.push({ key: pipeline[i], date: d })
    } else if (r < advance + 0.06) {
      const lost = type === "hr_service" && chance(0.5) ? "not_converted" : pick(["rejected", "not_interested", "lost"])
      pathOut.push({ key: lost, date: d })
      reason = pick(DEFAULT_LOOKUPS.non_conversion_reason)
      break
    } else if (r < advance + 0.08) {
      pathOut.push({ key: "on_hold", date: d })
      break
    } else break
  }
  return { path: pathOut, reason }
}
const stageAt = (p: Path, d: ISODate) => [...p].reverse().find((x) => x.date <= d)
const reachedOn = (p: Path, key: string, d: ISODate) => p.find((x) => x.key === key && x.date <= d)?.date ?? null
const labelOf = (type: LeadType, key: string) => DEFAULT_STAGES[type].find((x) => x.key === key)!.label
const fmt = (d: ISODate | null) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : null)
const CLOSED = ["Joined", "Joining Confirmed", "Rejected", "Lost", "Not Interested", "Converted", "Not Converted"]

/** True when a showcase file with exactly this name was already committed (lets an interrupted run resume). */
async function alreadyCommitted(userId: string, filename: string) {
  return withUserContext(userId, async () => {
    const found = await getDb()
      .select({ id: s.importBatches.id })
      .from(s.importBatches)
      .where(and(eq(s.importBatches.originalFilename, filename), eq(s.importBatches.status, "committed")))
      .limit(1)
    return found.length > 0
  })
}

/**
 * One weekly export. Large exports are split into parts of PART_SIZE rows: each part is committed in one transaction under
 * a 2-minute identity token, and from a laptop to the remote pooler a 120+ row export can outlast it.
 */
const PART_SIZE = 40
async function importExport(type: DataType, rows: Record<string, unknown>[], asOf: ISODate, userId: string, label: string) {
  if (await alreadyCommitted(userId, `${filePrefix}${label}.xlsx`))
    return console.log(`  ${filePrefix}${label}.xlsx: already imported, skipped`)
  const parts = Math.ceil(rows.length / PART_SIZE)
  if (parts <= 1) return importPart(type, rows, asOf, userId, label)
  for (let i = 0; i < parts; i++) {
    const partLabel = `${label} part ${i + 1} of ${parts}`
    if (await alreadyCommitted(userId, `${filePrefix}${partLabel}.xlsx`)) {
      console.log(`  ${filePrefix}${partLabel}.xlsx: already imported, skipped`)
      continue
    }
    await importPart(type, rows.slice(i * PART_SIZE, (i + 1) * PART_SIZE), asOf, userId, partLabel)
  }
}

async function importPart(type: DataType, rows: Record<string, unknown>[], asOf: ISODate, userId: string, label: string) {
  const cols = [
    ...new Set([
      ...templateColumns(type),
      ...(type === "hr_service" ? ["contact_person"] : ["next_follow_up_date"]),
      "non_conversion_reason",
    ]),
  ]
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet("Export")
  ws.addRow(cols)
  for (const r of rows) ws.addRow(cols.map((c) => r[c] ?? null))
  const buf = new Uint8Array(await wb.xlsx.writeBuffer())
  const key = newStorageKey(requireCurrentOrgId(), "xlsx")
  await getStorage().write(key, buf, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
  const filename = `${filePrefix}${label}.xlsx`
  // Each export is staged and committed as the administrator (verified RLS context), in its own short transaction.
  const { staged, res } = await withUserContext(userId, async () => {
    const staged = await stageImport(getDb(), {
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
      userId,
    })
    const res = await commitBatch(getDb(), {
      batchId: staged.batchId,
      userId,
      includeRowIds: [],
      applyUpdates: true,
      acknowledgeDuplicateFile: true,
    })
    return { staged, res }
  })
  console.log(
    `  ${filename}: ${staged.counts.total} rows → +${res.inserted} new, ${res.updated} updated, ${res.unchanged} unchanged, ${res.rejected} rejected`,
  )
}

async function cleanup() {
  const db = getDb()
  const leadIds = (
    await db
      .select({ id: s.leads.id })
      .from(s.leads)
      .where(like(s.leads.externalId, `${idPrefix}%`))
  ).map((r) => r.id)
  const batchIds = (
    await db
      .select({ id: s.importBatches.id })
      .from(s.importBatches)
      .where(like(s.importBatches.originalFilename, `${filePrefix}%`))
  ).map((r) => r.id)
  if (leadIds.length) await db.delete(s.leads).where(inArray(s.leads.id, leadIds))
  if (batchIds.length) await db.delete(s.importBatches).where(inArray(s.importBatches.id, batchIds))
  console.log(`Removed ${leadIds.length} showcase leads and ${batchIds.length} showcase import batches (run ${runId}).`)
}

async function main() {
  await ensureDatabase()
  // Row-level security: the runtime role sees nothing without a verified user context, so find the administrator through
  // the auth connection (the one sign-in uses) and run every data query as that administrator, like the import page does.
  const [admin] = await getAuthDb()
    .select({ id: s.user.id })
    .from(s.user)
    .where(and(eq(s.user.role, "admin"), sql`coalesce(${s.user.banned}, false) = false`))
    .orderBy(asc(s.user.createdAt))
    .limit(1)
  if (!admin) {
    console.error("Refusing: no active administrator to attribute the imports to.")
    process.exit(1)
  }
  if (flag("--cleanup")) return withUserContext(admin.id, () => cleanup())

  const blocker = await withUserContext(admin.id, async () => {
    if ((await getSettings()).dataMode === "demo") return "Refusing: the app is in demo data mode; showcase data is meant to be live data."
    const [{ existing }] = await getDb()
      .select({ existing: sql<number>`count(*)::int` })
      .from(s.leads)
      .where(like(s.leads.externalId, `${idPrefix}%`))
    if (!existing) return null
    // Resume only on the same day: the weekly snapshot dates are derived from today, so another day would not line up.
    const first = `${filePrefix}Candidates CRM export ${fmt(addDays(todayFn("Asia/Kolkata"), -63))!.replaceAll("/", "-")}`
    const [started] = await getDb()
      .select({ id: s.importBatches.id })
      .from(s.importBatches)
      .where(and(like(s.importBatches.originalFilename, `${first}%`), eq(s.importBatches.status, "committed")))
      .limit(1)
    if (!started) return `Showcase run ${runId} already exists (${existing} leads) from another day. Run --cleanup first to rebuild it.`
    console.log(`Resuming run ${runId}: ${existing} showcase leads already imported; finished files are skipped.`)
    return null
  })
  if (blocker) {
    console.error(blocker)
    process.exit(1)
  }

  const T = todayFn("Asia/Kolkata")
  const snapshots: ISODate[] = Array.from({ length: 10 }, (_, i) => addDays(T, -7 * (9 - i)))
  const start = addDays(T, -180)

  const leads: SimLead[] = []
  const counts: Record<LeadType, number> = { candidate: 160, employer: 55, hr_service: 45 }
  let n = 0
  for (const type of ["candidate", "employer", "hr_service"] as LeadType[]) {
    for (let i = 1; i <= counts[type]; i++) {
      n++
      const enquiry = addDays(start, Math.floor(Math.pow(rnd(), 0.75) * 180))
      const { path: p, reason } = simulatePath(type, enquiry, T)
      const company = `${pick(COMPANY)} ${pick(COMPANY_KIND)} ${pick(SUFFIX)}`
      const first = pick(FIRST)
      const last = pick(LAST)
      leads.push({
        type,
        id: `${idPrefix}${type === "candidate" ? "CAN" : type === "employer" ? "EMP" : "HRS"}-${String(1000 + i)}`,
        enquiry,
        path: p,
        exportsDates: chance(0.6),
        reason,
        data: {
          name: type === "candidate" ? `${first} ${last}` : company,
          contact: `${first} ${last}`,
          phone: `+91 00000 7${String(n).padStart(4, "0")}`,
          email: `${first}.${last}.${runTag}${n}@example.com`.toLowerCase(),
          source: pick(SOURCES),
          job_role: pick(ROLES),
          location: pick(PLACES),
          assigned_to: type === "hr_service" ? pick(OWNERS.slice(2)) : pick(OWNERS.slice(0, 3)),
          positions: int(1, 15),
          service: pick(DEFAULT_LOOKUPS.hr_service_type),
          payment_model: pick(DEFAULT_LOOKUPS.payment_model),
        },
      })
    }
  }

  function exportRow(l: SimLead, asOf: ISODate): Record<string, unknown> | null {
    if (l.enquiry > asOf) return null
    const st = stageAt(l.path, asOf)!
    const label = labelOf(l.type, st.key)
    const d = (key: string) => (l.exportsDates ? fmt(reachedOn(l.path, key, asOf)) : null)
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
      notes: "Showcase sample record",
      next_follow_up_date: l.type !== "hr_service" && !CLOSED.includes(label) ? fmt(addDays(asOf, int(-6, 14))) : null,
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
        fee_discussion: reachedOn(l.path, "fee_discussion", asOf)
          ? pick(["8.33% of annual CTC", "One month's salary per hire", "Fixed fee per position"])
          : null,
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
      follow_up_date: CLOSED.includes(label) ? null : fmt(addDays(asOf, int(-6, 14))),
      conversion_status:
        st.key === "converted" ? "Converted" : st.key === "not_converted" || st.key === "lost" ? "Not Converted" : "Pending",
    }
  }

  console.log(`Importing 10 weekly showcase exports per lead type (prefix ${idPrefix})…`)
  for (const asOf of snapshots) {
    for (const type of ["candidate", "employer", "hr_service"] as LeadType[]) {
      const rows = leads
        .filter((l) => l.type === type)
        .map((l) => exportRow(l, asOf))
        .filter(Boolean) as Record<string, unknown>[]
      const name = type === "candidate" ? "Candidates" : type === "employer" ? "Employers" : "HR Services"
      await importExport(type, rows, asOf, admin.id, `${name} CRM export ${fmt(asOf)!.replaceAll("/", "-")}`)
    }
  }
  console.log(`Done. Remove later with: --run-id ${runId} --cleanup`)
}

main()
  .then(() => closeDb())
  .catch(async (e) => {
    console.error(e)
    await closeDb().catch(() => {})
    process.exit(1)
  })
