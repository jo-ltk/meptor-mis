/** QA50 final verification: read-only counts from the disposable staging database (owner role, SELECT only). */
import fs from "node:fs"
import path from "node:path"
import { buildProfiles, RUN_ID, TAG, DOMAIN, TARGET_STAGE } from "./data"
import { closeReadDb, OUT, readDb } from "./evidence"
;(async () => {
  const db = await readDb()
  const P = buildProfiles()
  const tagged = db`(l.external_id like ${`${RUN_ID}-%`} or position(${TAG} in coalesce(l.notes,'')) > 0 or lower(coalesce(l.email,'')) like ${`%@${DOMAIN}`})`
  const rows =
    await db`select l.id, l.external_id, l.name, l.email, l.notes, l.assigned_to, l.next_follow_up_date::text fu, l.last_contacted_date::text lc,
      l.non_conversion_reason reason, l.archived_at is not null archived, l.archive_reason, s.label stage, l.created_batch_id is not null via_import,
      (select count(*)::int from lead_stage_events e where e.lead_id = l.id) events,
      (select count(*)::int from audit_logs a where a.entity_id = l.id::text) audits
    from leads l join stage_definitions s on s.id = l.stage_id where ${tagged}`
  const find = (p: (typeof P)[number]) =>
    rows.find(
      (r) => (p.externalId && r.external_id === p.externalId) || (!p.externalId && String(r.notes ?? "").includes(`${p.code} scenario`)),
    )
  const per = P.map((p) => {
    const r = find(p)
    // QA50 B1 (fixed): C49 (new CRM ID, C01's e-mail) is held as a possible duplicate and deliberately not imported.
    const expected = p.code === "C49" ? "MISSING" : TARGET_STAGE[p.scenario]
    const actual = r ? (r.archived ? "(archived)" : r.stage) : "MISSING"
    return {
      code: p.code,
      channel: p.channel,
      scenario: p.scenario,
      name: p.name,
      externalId: p.externalId,
      expected,
      actual,
      pass: actual === expected,
      followUp: r?.fu ?? null,
      lastContacted: r?.lc ?? null,
      recruiter: r?.assigned_to ?? null,
      reason: r?.reason ?? r?.archive_reason ?? null,
      events: r?.events ?? 0,
      audits: r?.audits ?? 0,
    }
  })
  const profileIds = new Set(P.map((p) => find(p)?.id).filter(Boolean))
  const extra = rows
    .filter((r) => !profileIds.has(r.id))
    .map((r) => ({ name: String(r.name).slice(0, 50), externalId: r.external_id, archived: r.archived }))
  const auditByAction =
    await db`select action, count(*)::int n from audit_logs where action like 'candidate.%' or action like 'lead.%' or action like 'import.%' group by action order by action`
  const batches =
    await db`select original_filename, status, total_rows, new_rows, updated_rows, duplicate_rows, review_rows, rejected_rows, warning_rows from import_batches order by uploaded_at`
  const transitions = await db`select count(*)::int n from lead_stage_events e join leads l on l.id = e.lead_id where ${tagged}`
  const out = {
    profiles: per,
    summary: {
      profilesPassing: per.filter((p) => p.pass).length,
      createdViaUi: per.filter((p) => p.channel === "ui" && p.actual !== "MISSING").length,
      importedViaExcel: per.filter((p) => p.channel === "import" && p.actual !== "MISSING").length,
      archived: rows.filter((r) => r.archived).length,
      totalTaggedRecords: rows.length,
      extraTaggedRecords: extra.length,
      stageEventsOnTaggedRecords: transitions[0].n,
    },
    extra,
    auditByAction,
    batches,
    unrelatedLeads: (await db`select count(*)::int n from leads l where not ${tagged}`)[0].n,
  }
  fs.writeFileSync(path.join(OUT, "results", "verify.json"), JSON.stringify(out, null, 2))
  console.log(JSON.stringify(out.summary, null, 1))
  console.log(
    "FAILING",
    per.filter((p) => !p.pass).map((p) => `${p.code} ${p.expected} != ${p.actual}`),
  )
  console.log("EXTRA", extra.length, "AUDIT", JSON.stringify(auditByAction))
  console.log("BATCHES", JSON.stringify(batches))
  await closeReadDb()
})()
