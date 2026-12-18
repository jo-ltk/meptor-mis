/**
 * QA50 part 2 - HTTP-level API, lifecycle, follow-up import, concurrency and security tests against the ISOLATED staging
 * server (http://localhost:3003, meptor_mis_test). Run after 01-ui.spec.ts:  npx tsx e2e/qa50/02-api.ts
 * Every request goes through the real session cookie, permission checks, verified DB identity and RLS.
 */
import fs from "node:fs"
import path from "node:path"
import ExcelJS from "exceljs"
import { buildProfiles, PATH, REASON, RUN_ID, TAG } from "./data"
import { buildFollowupWorkbook } from "./workbooks"
import { QA_USERS } from "./users"
import { closeReadDb, OUT, readDb, record } from "./evidence"
import { callAction, callFormAction, get, ORIGIN, percentile, signIn, type ActionResponse } from "./http"

const P = buildProfiles()
const byCode = (c: string) => P.find((p) => p.code === c)!
const ids: Record<string, string> = JSON.parse(fs.readFileSync(path.join(OUT, "results", "ids.json"), "utf8")).ui
type Check = { area: string; name: string; expected: string; actual: string; pass: boolean; ms?: number }
const checks: Check[] = []
function check(area: string, name: string, expected: string, actual: unknown, pass: boolean, ms?: number) {
  checks.push({
    area,
    name,
    expected,
    actual: typeof actual === "string" ? actual : JSON.stringify(actual),
    pass,
    ms: ms === undefined ? undefined : Math.round(ms),
  })
  console.log(
    `${pass ? "PASS" : "FAIL"} [${area}] ${name}${pass ? "" : ` :: expected ${expected} :: actual ${checks[checks.length - 1].actual.slice(0, 400)}`}`,
  )
  record("api.json", "checks", checks)
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
// A long text field is streamed as a separate React text chunk the minimal decoder does not resolve; fall back to the raw reply.
const ok = (r: ActionResponse) => (r.value as { ok?: boolean } | null)?.ok === true || (r.status === 200 && /^1:\{"ok":true/m.test(r.raw))
const errOf = (r: ActionResponse) => (r.value as { error?: string } | null)?.error ?? `HTTP ${r.status}`

async function login(who: { email: string; password: string }) {
  for (let i = 0; i < 4; i++) {
    try {
      return await signIn(who.email, who.password)
    } catch (e) {
      if (!String(e).includes("429")) throw e
      await sleep(65_000) // sign-in limit: 5 per minute per client
    }
  }
  throw new Error("sign-in kept being rate limited")
}

async function stageIds() {
  const db = await readDb()
  const rows = await db`select id, label from stage_definitions where lead_type = 'candidate' and is_active`
  const sources = await db`select id, name from lead_sources where is_active`
  return {
    stage: Object.fromEntries(rows.map((r) => [r.label, String(r.id)])) as Record<string, string>,
    source: Object.fromEntries(sources.map((r) => [r.name, String(r.id)])) as Record<string, string>,
  }
}

/** Current record as the edit form would submit it, with overrides. */
async function editFields(id: string, over: Record<string, string>) {
  const db = await readDb()
  const [l] = await db`select * from leads where id = ${id}`
  return {
    id,
    leadType: "candidate",
    name: l.name,
    enquiryDate: new Date(l.enquiry_date).toISOString().slice(0, 10),
    sourceId: String(l.source_id ?? ""),
    stageId: String(l.stage_id),
    contactPerson: l.contact_person ?? "",
    phone: l.phone ?? "",
    email: l.email ?? "",
    location: l.location ?? "",
    notes: l.notes ?? "",
    jobRole: l.job_role ?? "",
    positionsRequired: "",
    paymentModel: "",
    feeDiscussion: "",
    nonConversionReason: l.non_conversion_reason ?? "",
    serviceType: "",
    conversionStatus: "",
    followUpDate: "",
    version: new Date(l.updated_at).toISOString(),
    ...over,
  }
}

async function main() {
  const db = await readDb()
  const S: Record<string, string> = {}
  for (const k of ["admin", "recruiter", "recruiter2", "employee", "viewer"] as const) S[k] = await login(QA_USERS[k])
  const { stage, source } = await stageIds()
  const lat: Record<string, number[]> = {}
  const note = (k: string, ms: number) => (lat[k] ??= []).push(ms)

  // ── 1. Read candidate (getLeadDetail) per role, invalid ids, injection attempts
  const c01 = ids.C01
  for (const [who, expectOk] of [
    ["admin", true],
    ["recruiter", true],
    ["viewer", true],
    ["employee", false],
  ] as const) {
    const r = await callAction("getLeadDetail", [c01], S[who])
    note("read", r.ms)
    check("API read", `getLeadDetail as ${who}`, expectOk ? "ok" : "refused", ok(r) ? "ok" : errOf(r), ok(r) === expectOk, r.ms)
  }
  const anon = await callAction("getLeadDetail", [c01], null)
  check(
    "API read",
    "getLeadDetail without session",
    "refused, no data",
    `${anon.status} ${errOf(anon)}`,
    !ok(anon) && !anon.raw.includes(byCode("C01").email),
  )
  for (const bad of ["not-a-uuid", "' OR 1=1 --", "00000000-0000-4000-8000-000000000000", "1; DROP TABLE leads;--"]) {
    const r = await callAction("getLeadDetail", [bad], S.admin)
    check(
      "Security",
      `getLeadDetail invalid/injected id ${JSON.stringify(bad)}`,
      "refused with friendly error",
      errOf(r),
      !ok(r) && !/syntax|sql|postgres/i.test(r.raw),
    )
  }
  check(
    "Security",
    "leads table intact after injection attempts",
    ">= 49 rows",
    (await db`select count(*)::int n from leads`)[0].n,
    (await db`select count(*)::int n from leads`)[0].n >= 49,
  )

  // ── 2. Update: invalid, missing fields, malformed payloads, duplicates, forbidden, unauthenticated
  const c07 = ids.C07
  const before07 = (await db`select updated_at from leads where id = ${c07}`)[0].updated_at
  const cases: [string, Record<string, string>, string | null][] = [
    ["missing name", { name: "" }, null],
    ["invalid email", { email: "bad@" }, null],
    ["invalid date", { enquiryDate: "2026-02-31" }, null],
    ["stage of another lead type", { stageId: "999999" }, null],
    ["duplicate e-mail of C08", { email: byCode("C08").email }, null],
    ["over-long name (181 chars)", { name: "N".repeat(181) }, null],
  ]
  for (const [name, over] of cases) {
    const r = await callFormAction("updateRecruitmentLead", await editFields(c07, over), S.recruiter)
    check(
      "API update",
      `update rejected: ${name}`,
      "ok:false with specific message",
      errOf(r),
      !ok(r) && !/something went wrong/i.test(errOf(r)),
    )
  }
  const missingFields = await callFormAction("updateRecruitmentLead", { id: c07 }, S.recruiter)
  check("API update", "update with almost all fields missing", "ok:false", errOf(missingFields), !ok(missingFields))
  const malformed = await fetch(`${ORIGIN}/candidates`, {
    method: "POST",
    headers: {
      "next-action": (await import("./http")).actionId("updateRecruitmentLead"),
      cookie: S.recruiter,
      origin: ORIGIN,
      "content-type": "text/plain;charset=UTF-8",
    },
    body: "{this is not json",
  })
  check("API update", "malformed action payload", "4xx/5xx, no change", `HTTP ${malformed.status}`, malformed.status >= 400)
  for (const who of ["viewer", "employee"] as const) {
    const r = await callFormAction("updateRecruitmentLead", await editFields(c07, { name: "tampered" }), S[who])
    check("Permissions", `update as ${who}`, "refused", errOf(r), !ok(r))
  }
  const anonUpd = await callFormAction("updateRecruitmentLead", await editFields(c07, { name: "tampered" }), null)
  check("Permissions", "update without session", "refused", `${anonUpd.status} ${errOf(anonUpd)}`, !ok(anonUpd))
  const foreign = await fetch(`${ORIGIN}/candidates`, {
    method: "POST",
    headers: {
      "next-action": (await import("./http")).actionId("getLeadDetail"),
      cookie: S.admin,
      origin: "https://attacker.invalid",
      "content-type": "text/plain;charset=UTF-8",
      accept: "text/x-component",
    },
    body: JSON.stringify([c01]),
  })
  const foreignBody = await foreign.text()
  check(
    "Security",
    "server action with foreign Origin (CSRF)",
    "rejected",
    `HTTP ${foreign.status}`,
    foreign.status >= 400 && !foreignBody.includes(byCode("C01").email),
  )
  const after07 = (await db`select updated_at, name from leads where id = ${c07}`)[0]
  check(
    "Data integrity",
    "no rejected update changed C07 (rollback)",
    "unchanged",
    after07.name,
    String(after07.updated_at) === String(before07) && after07.name === byCode("C07").name,
  )

  // ── 3. Lifecycle over HTTP: imported candidates walk their stage path; candidates in parallel, steps sequential
  const lifecycle: Record<string, unknown> = {}
  const imported = P.filter((p) => p.channel === "import" && p.scenario !== "dup_invalid")
  let transitionsOk = 0,
    transitionsFailed = 0
  const t0 = performance.now()
  await Promise.all(
    imported.map(async (p, i) => {
      const pathStages = PATH[p.scenario as keyof typeof PATH]
      const who = i % 2 ? S.recruiter : S.recruiter2
      const steps: { stage: string; ok: boolean; ms: number; error?: string }[] = []
      for (const [n, st] of pathStages.entries()) {
        const last = n === pathStages.length - 1
        const r = await callFormAction(
          "updateRecruitmentLead",
          await editFields(ids[p.code], { stageId: stage[st], nonConversionReason: last ? (REASON[p.scenario] ?? "") : "" }),
          who,
        )
        note("stageUpdate", r.ms)
        if (ok(r)) transitionsOk++
        else transitionsFailed++
        steps.push({ stage: st, ok: ok(r), ms: Math.round(r.ms), error: ok(r) ? undefined : errOf(r) })
      }
      lifecycle[p.code] = steps
    }),
  )
  const lifecycleWall = performance.now() - t0
  check(
    "Lifecycle",
    `${imported.length} imported candidates walked their paths concurrently`,
    "all transitions ok",
    `${transitionsOk} ok, ${transitionsFailed} failed in ${Math.round(lifecycleWall)} ms`,
    transitionsFailed === 0,
  )

  // ── 4. Follow-up import (weekly CRM re-export) through the import actions, incl. retry/duplicate-file behaviour
  const fuBuf = await buildFollowupWorkbook(P)
  fs.writeFileSync(path.join(OUT, "QA50-followups-update.xlsx"), fuBuf)
  async function upload(buf: Buffer, filename: string, cookie: string) {
    const req = await callAction(
      "requestUpload",
      [{ filename, size: buf.byteLength, contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }],
      cookie,
      "/dashboard/imports",
    )
    if (!ok(req)) return { ok: false as const, error: errOf(req), status: req.status, key: "", token: "", expiresAt: 0, body: "" }
    const u = (
      req.value as { data: { key: string; token: string; expiresAt: number; upload: { url: string; headers: Record<string, string> } } }
    ).data
    const put = await fetch(`${ORIGIN}${u.upload.url}`, {
      method: "PUT",
      headers: { ...u.upload.headers, cookie, origin: ORIGIN },
      body: new Uint8Array(buf),
    })
    return { ok: put.ok, status: put.status, body: await put.text(), ...u }
  }
  const map = {
    external_id: "Lead ID",
    enquiry_date: "Created On",
    candidate_name: "Full Name",
    phone: "Mobile",
    email: "Email ID",
    source: "Lead Source",
    current_stage: "Status",
    assigned_to: "Lead Owner",
    next_follow_up_date: "Next Follow Up",
    last_contacted_date: "Last Contacted",
    interview_date: "Interview Date",
    notes: "Remarks",
  }
  const up = await upload(fuBuf, "QA50-followups-update.xlsx", S.recruiter)
  const val = await callAction(
    "validateImport",
    [
      {
        key: up.key,
        token: up.token,
        expiresAt: up.expiresAt,
        filename: "QA50-followups-update.xlsx",
        dataType: "candidate",
        sheetName: null,
        columnMap: map,
        dateFormat: "YMD",
        defaultCurrency: null,
        reportingDate: "2026-11-22",
      },
    ],
    S.recruiter,
    "/dashboard/imports",
  )
  const review = (val.value as { data?: { batchId: string; batch: Record<string, unknown> } })?.data
  check(
    "Follow-up import",
    "validate weekly follow-up file",
    "25 updates",
    review?.batch ?? errOf(val),
    ok(val) && review?.batch.update === 25,
  )
  const commit = await callAction(
    "commitImport",
    [{ batchId: review!.batchId, includeRowIds: [], applyUpdates: true, acknowledgeDuplicateFile: false }],
    S.recruiter,
    "/dashboard/imports",
  )
  check("Follow-up import", "commit with updates applied", "ok", commit.value, ok(commit))
  const again = await callAction(
    "commitImport",
    [{ batchId: review!.batchId, includeRowIds: [], applyUpdates: true, acknowledgeDuplicateFile: false }],
    S.recruiter,
    "/dashboard/imports",
  )
  check("Import retry", "second commit of the same batch (double submit)", "refused, no duplicate writes", errOf(again), !ok(again))
  const up2 = await upload(fuBuf, "QA50-followups-update.xlsx", S.recruiter)
  const val2 = await callAction(
    "validateImport",
    [
      {
        key: up2.key,
        token: up2.token,
        expiresAt: up2.expiresAt,
        filename: "QA50-followups-update.xlsx",
        dataType: "candidate",
        sheetName: null,
        columnMap: map,
        dateFormat: "YMD",
        defaultCurrency: null,
        reportingDate: "2026-11-22",
      },
    ],
    S.recruiter,
    "/dashboard/imports",
  )
  const b2 = (val2.value as { data?: { batchId: string; batch: { duplicateOfBatchId: string | null; unchanged: number } } })?.data
  const c2 = await callAction(
    "commitImport",
    [{ batchId: b2!.batchId, includeRowIds: [], applyUpdates: true, acknowledgeDuplicateFile: false }],
    S.recruiter,
    "/dashboard/imports",
  )
  check(
    "Import retry",
    "re-upload of an already imported file",
    "flagged as duplicate file; commit refused without acknowledgement",
    { duplicateOf: b2?.batch.duplicateOfBatchId, unchanged: b2?.batch.unchanged, commit: errOf(c2) },
    !!b2?.batch.duplicateOfBatchId && !ok(c2),
  )
  await callAction("cancelImport", [b2!.batchId], S.recruiter, "/dashboard/imports")
  const fu =
    await db`select external_id, next_follow_up_date::text f, last_contacted_date::text c, assigned_to, notes, milestone_dates from leads where external_id like ${`${RUN_ID}-0%`} and next_follow_up_date is not null order by external_id`
  check(
    "Follow-up import",
    "follow-up dates, recruiter and notes stored",
    "21 follow-up/waiting records with dates",
    fu.length,
    fu.length === 21,
  )

  // ── 5. Import security: file types, disguised content, unauthorised import
  const exe = Buffer.concat([Buffer.from("MZ"), Buffer.alloc(2000)])
  const disguised = await upload(exe, "cv.xlsx", S.recruiter)
  check("Upload security", "executable bytes renamed to .xlsx", "rejected (415)", `HTTP ${disguised.status}`, disguised.status === 415)
  const xlsm = await callAction(
    "requestUpload",
    [{ filename: "macro.xlsm", size: 1000, contentType: "application/vnd.ms-excel.sheet.macroEnabled.12" }],
    S.recruiter,
    "/dashboard/imports",
  )
  check("Upload security", ".xlsm upload request", "refused", errOf(xlsm), !ok(xlsm))
  const huge = await callAction(
    "requestUpload",
    [{ filename: "big.xlsx", size: 500 * 1024 * 1024, contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }],
    S.recruiter,
    "/dashboard/imports",
  )
  check("Upload security", "500 MB upload request", "refused", errOf(huge), !ok(huge))
  for (const who of ["viewer", "employee"] as const) {
    const r = await callAction(
      "requestUpload",
      [{ filename: "a.xlsx", size: 1000, contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }],
      S[who],
      "/dashboard/imports",
    )
    check("Permissions", `import upload as ${who}`, "refused", errOf(r), !ok(r))
  }
  const noToken = await fetch(`${ORIGIN}/api/storage/upload?key=x.xlsx&exp=1`, {
    method: "PUT",
    headers: { cookie: S.recruiter, origin: ORIGIN },
    body: "abc",
  })
  check(
    "Upload security",
    "PUT upload without a valid token",
    "4xx",
    `HTTP ${noToken.status}`,
    noToken.status >= 400 && noToken.status < 500,
  )

  // ── 6. Export, formula injection, archived exclusion, roles
  for (const [who, expected] of [
    ["admin", 200],
    ["recruiter", 200],
    ["viewer", 200],
    ["employee", 403],
    [null, 401],
  ] as const) {
    const r = await get("/api/exports/leads?type=candidate&format=xlsx", who ? S[who] : null)
    note("export", r.ms)
    check("API export", `export candidates as ${who ?? "anonymous"}`, String(expected), String(r.status), r.status === expected, r.ms)
    if (who === "admin" && r.status === 200) {
      const wb = new ExcelJS.Workbook()
      await wb.xlsx.load(r.body as unknown as ArrayBuffer)
      const ws = wb.worksheets[0]
      const cells: string[] = []
      ws.eachRow((row) =>
        row.eachCell((c) => {
          if (typeof c.value === "string") cells.push(c.value)
        }),
      )
      const formulaCells: number[] = []
      ws.eachRow((row) =>
        row.eachCell((c) => {
          if (c.type === ExcelJS.ValueType.Formula) formulaCells.push(1)
        }),
      )
      const c17 = cells.find((c) => c.includes("C17 formula-injection")) ?? ""
      check(
        "Security",
        "formula-injection text neutralised in Excel export",
        "not starting with =, no formula cells",
        c17.slice(0, 40),
        !c17.startsWith("=") && formulaCells.length === 0,
      )
      check(
        "Archive",
        "archived C05/C06 absent from export",
        "absent",
        cells.some((c) => c.includes(byCode("C05").name) || c.includes("QA Probe")) ? "present" : "absent",
        !cells.some((c) => c === byCode("C05").name || c.includes("QA Probe")),
      )
      fs.writeFileSync(path.join(OUT, "QA50-candidates-export.xlsx"), r.body)
    }
  }
  const csv = await get("/api/exports/leads?type=candidate&format=csv", S.recruiter)
  const csvText = csv.body.toString("utf8")
  const injLine = csvText.split("\n").find((l) => l.includes("C17 formula-injection")) ?? ""
  check(
    "Security",
    "formula injection neutralised in CSV export",
    "cell prefixed (e.g. ')",
    injLine.slice(0, 120),
    /[,"]'=HYPERLINK/.test(injLine) || !/[,"]=HYPERLINK/.test(injLine),
  )
  const badType = await get("/api/exports/leads?type=../../etc&format=xlsx", S.admin)
  check("API export", "export with invalid type", "400", String(badType.status), badType.status === 400)
  const [mainBatch] =
    await db`select id from import_batches where original_filename = 'QA50-candidates-import.xlsx' and status = 'committed'`
  for (const [who, expected] of [
    ["recruiter", 200],
    ["viewer", 200],
    ["employee", 403],
    [null, 401],
  ] as const) {
    const r = await get(`/api/imports/${mainBatch.id}/rejected`, who ? S[who] : null)
    check(
      "API import history",
      `rejected-rows download as ${who ?? "anonymous"}`,
      String(expected),
      String(r.status),
      r.status === expected,
    )
  }
  const badBatch = await get("/api/imports/not-a-uuid/file", S.admin)
  check(
    "API import history",
    "original file with invalid batch id",
    "400/404",
    String(badBatch.status),
    [400, 404].includes(badBatch.status),
  )
  const tmpl = await get("/api/template?type=candidate", S.recruiter)
  check("API import", "download candidate template", "200", String(tmpl.status), tmpl.status === 200)

  // ── 7. List / search / filter / pagination (server-rendered list; search and paging run in the browser table)
  for (const q of [
    "/dashboard/candidates?scope=all",
    "/dashboard/candidates?period=last_12_months",
    "/dashboard/candidates?scope=all&q=%27%20OR%201%3D1--",
    "/dashboard/candidates?scope=all&platform=google",
  ]) {
    const r = await get(q, S.viewer)
    note("listPage", r.ms)
    check(
      "List",
      `GET ${q} as viewer`,
      "200, archived records absent",
      `HTTP ${r.status}, ${r.body.byteLength} bytes`,
      r.status === 200 && !r.body.toString().includes("QA Probe"),
      r.ms,
    )
  }
  const emp = await get("/dashboard/candidates?scope=all", S.employee)
  const empHtml = emp.body.toString()
  check(
    "Permissions",
    "candidate list as employee",
    "redirected away (no recruitment data)",
    `HTTP ${emp.status}, streamed redirect ${/NEXT_REDIRECT/.test(empHtml)}`,
    ((emp.status >= 300 && emp.status < 400) || /NEXT_REDIRECT/.test(empHtml)) && !empHtml.includes(byCode("C07").name),
  )

  // ── 8. Concurrency: 50 simultaneous creations (5 accounts x 10), duplicate submissions, same-record races, list load
  const probe = (i: number) => ({
    name: `QA50 Load Probe ${String(i).padStart(2, "0")}`,
    enquiryDate: "2026-11-20",
    sourceId: source["Website"],
    stageId: stage["New Enquiry"],
    phone: `+44 7700 900${String(500 + i)}`,
    email: `load.probe.${i}@meptor-qa50.test`,
    jobRole: "Load probe",
    location: "Kochi",
    notes: `${TAG} concurrency probe ${i}`,
  })
  const creators = [S.admin, S.recruiter, S.recruiter2, S.admin, S.recruiter]
  const tc = performance.now()
  const created = await Promise.all(
    Array.from({ length: 50 }, (_, i) =>
      callFormAction("createCandidateAction", probe(i + 1), creators[i % 5], "/dashboard/candidates/new"),
    ),
  )
  const createWall = performance.now() - tc
  for (const r of created) note("createConcurrent", r.ms)
  const createdOk = created.filter((r) => r.redirect?.includes("lead=")).length
  const probeRows = (await db`select count(*)::int n from leads where notes like ${`${TAG} concurrency probe %`}`)[0].n
  const probeAudits = (
    await db`select count(*)::int n from audit_logs a join leads l on l.id::text = a.entity_id where a.action = 'candidate.create.manual' and l.notes like ${`${TAG} concurrency probe %`}`
  )[0].n
  check(
    "Concurrency",
    "50 simultaneous candidate creations (5 signed-in accounts)",
    "50 records, 50 audits, 0 errors",
    {
      redirectsOk: createdOk,
      rows: probeRows,
      audits: probeAudits,
      wallMs: Math.round(createWall),
      p95: Math.round(percentile(lat.createConcurrent, 95)),
    },
    createdOk === 50 && probeRows === 50 && probeAudits === 50,
  )

  const dupe = {
    ...probe(99),
    name: "QA50 Double Submit",
    email: "double.submit@meptor-qa50.test",
    phone: "+44 7700 900699",
    notes: `${TAG} double-submit probe`,
  }
  const dupRes = await Promise.all(
    Array.from({ length: 10 }, () => callFormAction("createCandidateAction", dupe, S.recruiter, "/dashboard/candidates/new")),
  )
  const dupRows = (await db`select count(*)::int n from leads where email = 'double.submit@meptor-qa50.test'`)[0].n
  check(
    "Concurrency",
    "10 simultaneous identical submissions (double-click / retry storm)",
    "1 record, 9 duplicate warnings",
    { recordsCreated: dupRows, duplicateWarnings: dupRes.filter((r) => r.redirect?.includes("error=")).length },
    dupRows === 1,
  )

  const race = ids.C14
  const [ra, rb] = await Promise.all([
    callFormAction("updateRecruitmentLead", await editFields(race, { notes: `${TAG} C14 race edit by recruiter A` }), S.recruiter),
    callFormAction("updateRecruitmentLead", await editFields(race, { location: "Race Town B" }), S.recruiter2),
  ])
  const raceRow = (await db`select notes, location from leads where id = ${race}`)[0]
  check(
    "Concurrency",
    "two recruiters edit the same record at the same time",
    "both changes kept, or the later one refused (no silent lost update)",
    {
      a: ok(ra),
      b: ok(rb),
      notesKeptA: raceRow.notes.includes("race edit by recruiter A"),
      locationKeptB: raceRow.location === "Race Town B",
    },
    !(ok(ra) && ok(rb)) || (raceRow.notes.includes("race edit by recruiter A") && raceRow.location === "Race Town B"),
  )

  const tl = performance.now()
  const loads = await Promise.all(
    Array.from({ length: 50 }, (_, i) => get("/dashboard/candidates?scope=all", [S.admin, S.recruiter, S.recruiter2, S.viewer][i % 4])),
  )
  for (const r of loads) note("listConcurrent", r.ms)
  check(
    "Concurrency",
    "50 simultaneous candidate-list loads",
    "all 200",
    {
      ok: loads.filter((r) => r.status === 200).length,
      wallMs: Math.round(performance.now() - tl),
      p50: Math.round(percentile(lat.listConcurrent, 50)),
      p95: Math.round(percentile(lat.listConcurrent, 95)),
    },
    loads.every((r) => r.status === 200),
  )

  const ts = performance.now()
  const stageStorm = await Promise.all(
    Array.from({ length: 50 }, async (_, i) => {
      const id = ids[P.filter((p) => p.channel === "import" && p.scenario !== "dup_invalid")[i % 42].code]
      return callAction("getLeadDetail", [id], [S.admin, S.recruiter, S.viewer][i % 3])
    }),
  )
  for (const r of stageStorm) note("readConcurrent", r.ms)
  check(
    "Concurrency",
    "50 simultaneous candidate detail reads",
    "all ok",
    { ok: stageStorm.filter(ok).length, wallMs: Math.round(performance.now() - ts) },
    stageStorm.every(ok),
  )

  const conn =
    await db`select count(*)::int n, count(*) filter (where state = 'idle in transaction')::int idle_tx from pg_stat_activity where datname = 'meptor_mis_test' and usename in ('meptor_app','meptor_auth')`
  check("Stability", "database connections after the load", "no connection stuck idle in transaction", conn[0], conn[0].idle_tx === 0)

  // ── 9. Archive over HTTP: permissions + probe cleanup path
  const loadProbe = (await db`select id from leads where name = 'QA50 Load Probe 01'`)[0].id
  for (const who of ["recruiter", "viewer", "employee"] as const) {
    const r = await callAction("archiveLead", [{ id: loadProbe, reason: "not allowed" }], S[who])
    check("Archive", `archive as ${who}`, "refused", errOf(r), !ok(r))
  }
  const noReason = await callAction("archiveLead", [{ id: loadProbe, reason: "" }], S.admin)
  check("Archive", "archive without reason", "refused", errOf(noReason), !ok(noReason))
  const arch = await callAction("archiveLead", [{ id: loadProbe, reason: "QA50 load probe" }], S.admin)
  check("Archive", "admin archives load probe", "ok", arch.value, ok(arch))

  record("api.json", "checks", checks)
  record(
    "api.json",
    "latencyMs",
    Object.fromEntries(
      Object.entries(lat).map(([k, v]) => [
        k,
        { n: v.length, p50: Math.round(percentile(v, 50)), p95: Math.round(percentile(v, 95)), max: Math.round(Math.max(...v)) },
      ]),
    ),
  )
  record("lifecycle.json", "http", lifecycle)
  const failed = checks.filter((c) => !c.pass)
  console.log(`\n${checks.length - failed.length}/${checks.length} checks passed`)
  await closeReadDb()
}

main().catch(async (e) => {
  console.error(e)
  await closeReadDb()
  process.exit(1)
})
