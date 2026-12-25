/**
 * QA50 part 1 - through the real browser UI on the isolated staging server:
 *   setup + accounts, 6 candidates created by hand (validation, duplicate gate, XSS probe), Excel import of the other 44
 *   (+ 9 invalid rows), stage transitions in the edit sheet, and archive/restore. Database checks are read-only.
 */
import fs from "node:fs"
import path from "node:path"
import { expect, test, type Page } from "@playwright/test"
import { buildProfiles, PATH, REASON, RUN_ID, TAG, type Profile } from "./data"
import { buildMainWorkbook, invalidRows } from "./workbooks"
import { QA_USERS, SETUP_TOKEN, type QaUser } from "./users"
import { closeReadDb, OUT, readDb, record, SCREENS } from "./evidence"

test.describe.configure({ mode: "serial" })
const ORIGIN = "http://localhost:3003"
const P = buildProfiles()
const byCode = (c: string) => P.find((p) => p.code === c)!
const ids: Record<string, string> = {}
const shot = (page: Page, name: string) => page.screenshot({ path: path.join(SCREENS, `${name}.png`), fullPage: true })

test.afterAll(async () => {
  record("ids.json", "ui", ids)
  await closeReadDb()
})

// Sign-in is rate limited (5 per minute per client, Better Auth). Each account signs in through the UI once; later
// switches reuse that account's session cookie, like a real user staying signed in.
const sessions = new Map<string, Awaited<ReturnType<ReturnType<Page["context"]>["cookies"]>>>()
async function login(page: Page, who: QaUser) {
  await page.context().clearCookies()
  const cached = sessions.get(who.email)
  if (cached) {
    await page.context().addCookies(cached)
    return
  }
  await page.goto("/login")
  await page.fill("#email", who.email)
  await page.fill("#password", who.password)
  await page.click("button[type=submit]")
  await page.waitForURL((u) => !u.pathname.startsWith("/login"))
  sessions.set(who.email, await page.context().cookies())
}

async function fillCandidate(
  page: Page,
  p: Pick<Profile, "name" | "enquiryDate" | "source" | "phone" | "email" | "jobRole" | "location" | "notes">,
  stage = "New Enquiry",
) {
  await page.goto("/dashboard/candidates/new")
  await page.locator('input[name="name"]').fill(p.name)
  await page.locator('input[name="enquiryDate"]').fill(p.enquiryDate)
  await page.locator('select[name="sourceId"]').selectOption({ label: p.source })
  await page.locator('select[name="stageId"]').selectOption({ label: stage })
  await page.locator('input[name="phone"]').fill(p.phone)
  await page.locator('input[name="email"]').fill(p.email)
  await page.locator('input[name="jobRole"]').fill(p.jobRole)
  await page.locator('input[name="location"]').fill(p.location)
  await page.locator('textarea[name="notes"]').fill(p.notes)
}

const leadIdFromUrl = (u: string) => new URL(u).searchParams.get("lead")!

test("staging identity: app is the local production build on meptor_mis_test, not production", async () => {
  const db = await readDb()
  const [r] =
    await db`select current_database() db, shobj_description((select oid from pg_database where datname = current_database()), 'pg_database') marker,
    (select max(id) from drizzle.__drizzle_migrations) migrations, (select count(*)::int from leads) leads, (select count(*)::int from "user") users`
  expect(r).toMatchObject({ db: "meptor_mis_test", marker: "meptor-disposable-test-database" })
  const res = await fetch(`${ORIGIN}/login`)
  expect(res.status).toBe(200)
  record("ui.json", "environment", {
    app: ORIGIN,
    build: "next build + next start (production mode), profile pg",
    database: r,
    verifiedAt: new Date().toISOString(),
  })
})

test("first administrator via /setup UI, then recruiter/employee/viewer accounts", async ({ page }) => {
  await page.goto("/setup")
  await page.fill("#token", SETUP_TOKEN)
  await page.fill("#name", QA_USERS.admin.name)
  await page.fill("#email", QA_USERS.admin.email)
  await page.fill("#password", QA_USERS.admin.password)
  await page.fill("#confirm", QA_USERS.admin.password)
  await page.click("button[type=submit]")
  await expect(page.getByText("Administrator created")).toBeVisible({ timeout: 60_000 })
  await shot(page, "00-setup-admin-created")
  await login(page, QA_USERS.admin)
  for (const u of [QA_USERS.recruiter, QA_USERS.recruiter2, QA_USERS.employee, QA_USERS.viewer]) {
    const r = await page.request.post("/api/auth/admin/create-user", {
      data: { email: u.email, password: u.password, name: u.name, role: u.role },
      headers: { origin: ORIGIN },
    })
    expect(r.ok(), `create ${u.role}`).toBeTruthy()
  }
  const db = await readDb()
  const users = await db`select email, role from "user" where email like '%@meptor-qa50.test' order by email`
  expect(users).toHaveLength(5)
  record("ui.json", "users", users)
})

test("UI validation: required fields, server-side checks, e-mail and phone validation", async ({ page }) => {
  await login(page, QA_USERS.admin)
  const db = await readDb()
  const before = (await db`select count(*)::int n from leads`)[0].n
  const out: Record<string, unknown> = {}

  // 1. Browser-level required fields block an empty submit.
  await page.goto("/dashboard/candidates/new")
  await page.getByRole("button", { name: "Save candidate" }).click()
  out.emptySubmitBlockedByBrowser = await page.locator('input[name="name"]').evaluate((el: HTMLInputElement) => !el.validity.valid)
  expect(out.emptySubmitBlockedByBrowser).toBe(true)
  await shot(page, "01-ui-required-fields")

  // 2. Server-side validation with browser validation bypassed (a crafted request must not rely on the browser).
  const probe = { ...byCode("C06"), name: "", notes: `${TAG} validation probe` }
  await fillCandidate(page, probe)
  await page.locator("form").evaluate((f: HTMLFormElement) => (f.noValidate = true))
  await page.getByRole("button", { name: "Save candidate" }).click()
  await page.waitForURL(/\/candidates\/new\?error=/)
  out.serverMissingName = decodeURIComponent(new URL(page.url()).searchParams.get("error") ?? "")
  await expect(page.getByText(out.serverMissingName as string)).toBeVisible()
  await shot(page, "02-ui-server-missing-name")

  await fillCandidate(page, { ...byCode("C06"), name: "QA50 Email Probe", email: "not-an-email@", notes: `${TAG} email probe` })
  out.browserEmailInvalid = await page.locator('input[name="email"]').evaluate((el: HTMLInputElement) => !el.validity.valid)
  await page.locator("form").evaluate((f: HTMLFormElement) => (f.noValidate = true))
  await page.getByRole("button", { name: "Save candidate" }).click()
  await page.waitForURL(/\/candidates\/new\?error=/)
  out.serverInvalidEmail = decodeURIComponent(new URL(page.url()).searchParams.get("error") ?? "")
  await shot(page, "03-ui-invalid-email")

  // 3. Missing source / stage (bypassing the browser).
  await fillCandidate(page, { ...byCode("C06"), name: "QA50 Source Probe", notes: `${TAG} source probe` })
  await page.locator('select[name="sourceId"]').evaluate((el: HTMLSelectElement) => {
    el.querySelectorAll("option").forEach((o) => (o.disabled = false))
    el.value = ""
  })
  await page.locator("form").evaluate((f: HTMLFormElement) => (f.noValidate = true))
  await page.getByRole("button", { name: "Save candidate" }).click()
  await page.waitForURL(/\/candidates\/new\?error=/)
  out.serverMissingSource = decodeURIComponent(new URL(page.url()).searchParams.get("error") ?? "")

  const after = (await db`select count(*)::int n from leads`)[0].n
  out.recordsWrittenByInvalidAttempts = after - before
  expect(after).toBe(before)
  expect(out.serverInvalidEmail).toMatch(/valid email/i)
  record("ui.json", "validation", out)
})

async function createViaUi(page: Page, p: Profile, label: string) {
  await fillCandidate(page, p)
  await page.getByRole("button", { name: "Save candidate" }).click()
  await page.waitForURL(/\/candidates\?scope=all&lead=/)
  const id = leadIdFromUrl(page.url())
  await expect(page.getByRole("heading", { name: p.name.trim() })).toBeVisible()
  await shot(page, label)
  return id
}

test("UI creation of C01-C04 by admin and recruiter: record, stage history and audit verified in the database", async ({ page }) => {
  const db = await readDb()
  const result: Record<string, unknown> = {}
  for (const [code, who] of [
    ["C01", QA_USERS.admin],
    ["C02", QA_USERS.recruiter],
    ["C03", QA_USERS.recruiter],
    ["C04", QA_USERS.recruiter2],
  ] as const) {
    await login(page, who)
    const p = byCode(code)
    const t0 = Date.now()
    ids[code] = await createViaUi(page, p, `10-ui-create-${code}`)
    const [lead] =
      await db`select l.name, l.email, l.phone, l.job_role, l.location, l.notes, l.enquiry_date::text enquiry_date, s.label stage, src.name source
      from leads l join stage_definitions s on s.id = l.stage_id left join lead_sources src on src.id = l.source_id where l.id = ${ids[code]}`
    expect(lead).toMatchObject({
      name: p.name,
      email: p.email,
      phone: p.phone,
      job_role: p.jobRole,
      location: p.location,
      stage: "New Enquiry",
      source: p.source,
      enquiry_date: p.enquiryDate,
    })
    const events = await db`select event_source, event_date::text event_date from lead_stage_events where lead_id = ${ids[code]}`
    expect(events).toEqual([{ event_source: "confirmed", event_date: p.enquiryDate }])
    const audits =
      await db`select a.action, u.email from audit_logs a left join "user" u on u.id = a.user_id where a.entity_id = ${ids[code]}`
    expect(audits).toEqual([{ action: "candidate.create.manual", email: who.email }])
    result[code] = { id: ids[code], by: who.role, ms: Date.now() - t0, stage: lead.stage, audit: audits[0].action }
  }
  record("ui.json", "created", result)
})

test("duplicate gate (C05 = C02 re-entered with another phone format and upper-case e-mail), then explicit confirmation", async ({
  page,
}) => {
  await login(page, QA_USERS.recruiter)
  const db = await readDb()
  const p = byCode("C05")
  await fillCandidate(page, p)
  await page.getByRole("button", { name: "Save candidate" }).click()
  await page.waitForURL(/\/candidates\/new\?error=/)
  const message = decodeURIComponent(new URL(page.url()).searchParams.get("error") ?? "")
  expect(message).toMatch(/already exists/)
  await shot(page, "11-ui-duplicate-warning")
  expect(await db`select 1 from leads where notes like ${`%${p.code} scenario%`}`).toHaveLength(0)
  await fillCandidate(page, p)
  await page.locator('input[name="confirmDuplicate"]').check()
  await page.getByRole("button", { name: "Save candidate" }).click()
  await page.waitForURL(/\/candidates\?scope=all&lead=/)
  ids.C05 = leadIdFromUrl(page.url())
  record("ui.json", "duplicate", { warning: message, savedAfterConfirmation: ids.C05 })
})

test("XSS + junk-phone probe (C06): junk phone refused with a clear message; script-like name stored as text, rendered inert", async ({
  page,
}) => {
  await login(page, QA_USERS.admin)
  let dialogFired = false
  page.on("dialog", async (d) => {
    dialogFired = true
    await d.dismiss()
  })
  const p = byCode("C06")
  // QA50 B5 (fixed): free text in the phone field is refused and nothing is saved.
  await fillCandidate(page, { ...p, phone: "call me maybe" })
  await page.getByRole("button", { name: "Save candidate" }).click()
  await page.waitForURL(/\/candidates\/new\?error=/)
  await expect(page.getByText(/valid phone number/).first()).toBeVisible()
  const phoneError = (
    await page
      .getByText(/valid phone number/)
      .first()
      .innerText()
  ).trim()
  expect(phoneError).toMatch(/valid phone number/)
  const db = await readDb()
  expect((await db`select count(*)::int n from leads where name = ${p.name}`)[0].n).toBe(0)
  await shot(page, "11b-ui-junk-phone-refused")
  // Same candidate with a real (fictional) number saves; the script-like name stays inert text.
  await fillCandidate(page, p)
  await page.getByRole("button", { name: "Save candidate" }).click()
  await page.waitForURL(/\/candidates\?scope=all&lead=/)
  ids.C06 = leadIdFromUrl(page.url())
  await expect(page.getByRole("heading", { name: p.name })).toBeVisible()
  await page.goto("/dashboard/candidates?scope=all")
  await page.getByRole("searchbox").first().fill("QA Probe")
  await expect(page.getByText(p.name).first()).toBeVisible()
  const injectedImages = await page.locator('img[src="x"]').count()
  await shot(page, "12-ui-xss-probe-rendered-as-text")
  const [row] = await db`select name, phone from leads where id = ${ids.C06}`
  expect(dialogFired).toBe(false)
  expect(injectedImages).toBe(0)
  record("ui.json", "xssAndPhone", {
    storedName: row.name,
    storedPhone: row.phone,
    scriptExecuted: dialogFired,
    injectedImgElements: injectedImages,
    junkPhone: phoneError,
  })
})

test("Excel import of 44 valid + 9 invalid rows through the wizard: mapping, preview, validation, partial failure, include possible duplicate", async ({
  page,
}) => {
  test.setTimeout(600_000)
  await login(page, QA_USERS.recruiter)
  const buf = await buildMainWorkbook(P)
  fs.writeFileSync(path.join(OUT, "QA50-candidates-import.xlsx"), buf)
  const out: Record<string, unknown> = {}
  await page.goto("/dashboard/imports")
  await page.getByText("Candidate Leads", { exact: true }).click()
  await page.locator("#asof").fill("2026-11-22")
  const t0 = Date.now()
  await page.setInputFiles("#file", {
    name: "QA50-candidates-import.xlsx",
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer: buf,
  })
  await expect(page.getByRole("button", { name: "Check the data" })).toBeVisible()
  out.uploadAnalyseMs = Date.now() - t0
  const mapping: Record<string, string> = {}
  for (const cb of await page.getByRole("combobox", { name: /^Column for / }).all())
    mapping[(await cb.getAttribute("aria-label"))!.replace("Column for ", "")] = (await cb.innerText()).trim()
  out.autoMapping = mapping
  await shot(page, "20-import-column-mapping")
  const t1 = Date.now()
  await page.getByRole("button", { name: "Check the data" }).click()
  await expect(page.getByText("Validation summary")).toBeVisible({ timeout: 120_000 })
  out.validateMs = Date.now() - t1
  out.unknownValuesShown = await page.getByText("Values we do not recognise").isVisible()
  await shot(page, "21-import-validation-summary")

  // Rejected rows download (error report).
  const dl = page.getByRole("button", { name: /Download rows with errors/ })
  await expect(dl).toBeVisible()
  const rejected = await page.request.get((await dl.getAttribute("href"))!)
  expect(rejected.status()).toBe(200)
  fs.writeFileSync(path.join(OUT, "QA50-rejected-rows.xlsx"), await rejected.body())

  // Possible duplicate (C50, no CRM ID, C03's phone): excluded by default - include it explicitly.
  await page.getByRole("tab", { name: /needs decision/i }).click()
  await expect(page.getByText(byCode("C50").name)).toBeVisible()
  await shot(page, "22-import-possible-duplicate")
  // QA50 B1 (fixed): C49 has its own new CRM ID but C01's e-mail - it is now also held for a decision. Leave it excluded.
  await expect(page.getByText(byCode("C49").name)).toBeVisible()
  out.c49HeldForDecision = true
  const c50Row = page.getByRole("row").filter({ hasText: byCode("C50").name })
  await c50Row.getByRole("checkbox", { name: "Import as new" }).click()
  await expect(c50Row.getByRole("checkbox", { name: "Import as new" })).toBeChecked()
  await page.getByRole("tab", { name: /^All/ }).click()
  await page.getByRole("button", { name: "Save to MIS…" }).click()
  out.confirmText = await page
    .getByRole("alertdialog")
    .innerText()
    .catch(async () => page.getByRole("dialog").innerText())
  await shot(page, "23-import-confirm")
  const t2 = Date.now()
  await page.getByRole("button", { name: "Save to MIS", exact: true }).click()
  await expect(page.getByText("Import saved", { exact: true })).toBeVisible({ timeout: 180_000 })
  out.commitMs = Date.now() - t2
  await shot(page, "24-import-saved")

  const db = await readDb()
  const [batch] =
    await db`select id, status, total_rows, new_rows, updated_rows, duplicate_rows, review_rows, rejected_rows, warning_rows, committed_at from import_batches where original_filename = 'QA50-candidates-import.xlsx' order by uploaded_at desc limit 1`
  out.batch = batch
  const rows = await db`select r.row_number, r.status, r.decision, r.result, r.external_id, r.normalized->>'name' as name,
      (select string_agg(i.code || ':' || i.severity, ',' order by i.code) from import_row_issues i where i.row_id = r.id) issues
    from import_rows r where r.batch_id = ${batch.id} order by r.row_number`
  out.rows = rows
  for (const p of P.filter((x) => x.channel === "import")) {
    const [l] = p.externalId
      ? await db`select id from leads where external_id = ${p.externalId} and lead_type = 'candidate'`
      : await db`select id from leads where notes like ${`%${p.code} scenario%`}`
    if (l) ids[p.code] = String(l.id)
  }
  out.importedProfiles = P.filter((x) => x.channel === "import").map((p) => ({ code: p.code, created: !!ids[p.code] }))
  out.invalidOutcome = []
  for (const bad of invalidRows()) {
    const createdRows = await db`select id, name from leads where external_id = ${`${RUN_ID}-${bad.id}`}`
    ;(out.invalidOutcome as unknown[]).push({ ...bad, values: undefined, recordCreated: createdRows.length > 0 })
  }
  record("import.json", "main", out)
  await page.goto("/dashboard/imports/history")
  await expect(page.getByRole("link", { name: "QA50-candidates-import.xlsx" })).toBeVisible()
  await shot(page, "25-import-history")
})

async function moveStage(page: Page, id: string, stage: string, opts: { reason?: string; note?: string } = {}) {
  await page.goto(`/dashboard/candidates?scope=all&lead=${id}`)
  const dialog = page.getByRole("dialog")
  await dialog.getByText("Edit this record").click()
  await dialog.getByLabel("Current stage").selectOption({ label: stage })
  if (opts.reason !== undefined) await dialog.getByLabel("Non-conversion reason").fill(opts.reason)
  if (opts.note) await dialog.getByLabel("Notes").fill(opts.note)
  await dialog.getByRole("button", { name: "Save changes" }).click()
  const ok = page.getByText("Record updated.")
  const err = page.locator("[data-sonner-toast][data-type=error]")
  await expect(ok.or(err)).toBeVisible()
  if (await err.isVisible()) throw new Error(`Stage change to ${stage} failed: ${await err.innerText()}`)
}

test("UI archive with confirmation + reason (C05/C49/C50 duplicates, C06 invalid data); restore and re-archive from the admin page", async ({
  page,
}) => {
  const db = await readDb()
  // Undetected / confirmed duplicates block every edit of the original record (hard duplicate gate on edit).
  await login(page, QA_USERS.recruiter)
  const blocked: Record<string, string> = {}
  for (const code of ["C01", "C02", "C03"]) {
    try {
      await moveStage(page, ids[code], "Contacted")
      blocked[code] = "not blocked"
    } catch (e) {
      blocked[code] = String((e as Error).message)
    }
  }
  await shot(page, "39-ui-edit-blocked-by-duplicate")
  record("archive.json", "editsBlockedByDuplicates", blocked)
  // Recruiter (Manager) does not get the archive control.
  await page.goto(`/dashboard/candidates?scope=all&lead=${ids.C05}`)
  await expect(page.getByRole("dialog").getByText("Edit this record")).toBeVisible()
  const managerSeesArchive = await page.getByRole("button", { name: "Archive this record" }).count()
  const managerArchivedPage = await page.request.get("/dashboard/admin/archived", { maxRedirects: 0 })
  await login(page, QA_USERS.admin)
  for (const [code, reason] of [
    ["C05", "Duplicate of C02 (same person, re-entered)"],
    ["C06", "Invalid data: script-like name and non-numeric phone"],
    ["C50", "Duplicate of C03 (same phone, imported without CRM ID)"],
  ] as const) {
    await page.goto(`/dashboard/candidates?scope=all&lead=${ids[code]}`)
    await page.getByRole("button", { name: "Archive this record" }).click()
    const confirm = page.getByRole("alertdialog")
    await expect(confirm.getByRole("button", { name: "Archive record" })).toBeDisabled()
    await confirm.getByLabel("Reason (required)").fill(reason)
    await shot(page, `40-ui-archive-confirm-${code}`)
    await confirm.getByRole("button", { name: "Archive record" }).click()
    await expect(page.getByText("Record archived.")).toBeVisible()
  }
  await page.goto("/dashboard/candidates?scope=all")
  await page.getByRole("searchbox").first().fill(byCode("C05").name)
  const c05StillListed = await page.getByRole("button", { name: byCode("C05").name, exact: true }).count()
  await page.goto("/dashboard/admin/archived")
  await expect(page.getByText(byCode("C05").name)).toBeVisible()
  await shot(page, "41-ui-archived-records")
  await page.getByRole("button", { name: `Restore ${byCode("C06").name}` }).click()
  await page.getByRole("alertdialog").getByRole("button", { name: "Restore record" }).click()
  await expect(page.getByText("Record restored.")).toBeVisible()
  const restored = (await db`select archived_at from leads where id = ${ids.C06}`)[0].archived_at === null
  await page.goto(`/dashboard/candidates?scope=all&lead=${ids.C06}`)
  await page.getByRole("button", { name: "Archive this record" }).click()
  await page.getByRole("alertdialog").getByLabel("Reason (required)").fill("Invalid data: script-like name and non-numeric phone")
  await page.getByRole("alertdialog").getByRole("button", { name: "Archive record" }).click()
  await expect(page.getByText("Record archived.")).toBeVisible()
  const audits =
    await db`select a.action, a.entity_id, u.email, a.details->>'reason' reason from audit_logs a left join "user" u on u.id = a.user_id
    where a.action in ('lead.archive','lead.restore') and a.entity_id in (${ids.C05}, ${ids.C06}) order by a.id`
  record("archive.json", "ui", {
    managerSeesArchiveControl: managerSeesArchive,
    managerArchivedPageStatus: managerArchivedPage.status(),
    managerArchivedPageLocation: managerArchivedPage.headers().location ?? null,
    c05StillListedAfterArchive: c05StillListed,
    c06RestoredThenReArchived: restored,
    audits,
  })
  expect(managerSeesArchive).toBe(0)
  expect(c05StillListed).toBe(0)
  expect(audits.map((a) => a.action)).toEqual(["lead.archive", "lead.archive", "lead.restore", "lead.archive"])
})

test("UI lifecycle: C01 full walk to Joined, C02 to Interview, C03 to Rejected, C04 to Not Interested (withdrawn)", async ({ page }) => {
  test.setTimeout(600_000)
  await login(page, QA_USERS.recruiter)
  const db = await readDb()
  const out: Record<string, unknown> = {}
  for (const code of ["C01", "C02", "C03", "C04"]) {
    const p = byCode(code)
    const path = PATH[p.scenario as keyof typeof PATH]
    const timings: number[] = []
    for (const [i, stage] of path.entries()) {
      const last = i === path.length - 1
      const t0 = Date.now()
      await moveStage(page, ids[code], stage, {
        reason: last ? REASON[p.scenario] : undefined,
        note: `${p.notes} Moved to ${stage} via UI.`,
      })
      timings.push(Date.now() - t0)
    }
    await page.goto(`/dashboard/candidates?scope=all&lead=${ids[code]}`)
    await expect(page.getByRole("dialog").getByRole("tab", { name: "History" })).toBeVisible()
    await shot(page, `30-ui-lifecycle-${code}`)
    const [l] =
      await db`select s.label stage, l.non_conversion_reason reason from leads l join stage_definitions s on s.id = l.stage_id where l.id = ${ids[code]}`
    const events =
      await db`select s.label, e.event_source, e.event_date::text event_date from lead_stage_events e join stage_definitions s on s.id = e.stage_id where e.lead_id = ${ids[code]} order by e.id`
    const audits = await db`select count(*)::int n from audit_logs where entity_id = ${ids[code]} and action = 'candidate.update.manual'`
    expect(l.stage).toBe(path[path.length - 1])
    out[code] = {
      finalStage: l.stage,
      reason: l.reason,
      transitions: path.length,
      events,
      updateAudits: audits[0].n,
      msPerTransition: timings,
    }
  }
  record("lifecycle.json", "ui", out)
})
