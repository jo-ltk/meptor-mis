/**
 * Loads the 50 fictional QA50 candidates into PRODUCTION as clearly tagged sample data, on the owner's explicit request
 * (22 Nov 2026: "fill with 50 candidates and make it live so I can see in live"; chosen option: mixed in, removable).
 *
 *   PROD_OWNER_URL=... npx tsx e2e/qa50/sample-production.ts             dry run: shows what would be added
 *   PROD_OWNER_URL=... npx tsx e2e/qa50/sample-production.ts --apply     inserts in ONE transaction, re-counts, commits
 *   PROD_OWNER_URL=... npx tsx e2e/qa50/sample-production.ts --remove    dry run of removal (only these sample rows)
 *   PROD_OWNER_URL=... npx tsx e2e/qa50/sample-production.ts --remove --apply
 *
 * No real people: fictional names, reserved `.test` e-mails, Ofcom drama-range phone numbers (+44 7700 900xxx).
 * Markers (all three on every row): CRM ID `QA50-20261122-NNN`, notes tag `[QA50-20261122]`, e-mail `@meptor-qa50.test`.
 * Distribution = the QA50 campaign: 8 joined, 16 contacted with follow-ups (6/5/5), 5 on hold, 5 interview, 5 rejected,
 * 4 lost, 3 not interested, and 4 duplicate/invalid entries that are archived (visible under Administration -> Archived).
 * Removal never touches any row without the markers and never touches the append-only audit log.
 */
import postgres from "postgres"
import { buildProfiles, PATH, REASON, RUN_ID, TAG, DOMAIN, type Profile } from "./data"

const apply = process.argv.includes("--apply")
const remove = process.argv.includes("--remove")
const TODAY = "2026-11-22"
const url = process.env.PROD_OWNER_URL
if (!url) throw new Error("PROD_OWNER_URL is not set.")

const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}
const minDate = (a: string, b: string) => (a < b ? a : b)

/** Follow-up plan (next follow-up, last contacted) by scenario: due soon, later, and overdue, so every list has content. */
function followUp(p: Profile): { next: string | null; last: string | null } {
  if (p.scenario === "followup1") return { next: addDays(TODAY, 2), last: addDays(TODAY, -2) }
  if (p.scenario === "followup2") return { next: addDays(TODAY, 5), last: addDays(TODAY, -5) }
  if (p.scenario === "followup3") return { next: addDays(TODAY, -2), last: addDays(TODAY, -9) } // overdue
  if (p.scenario === "waiting") return { next: addDays(TODAY, 14), last: addDays(TODAY, -6) }
  if (p.scenario === "interview") return { next: addDays(TODAY, 3), last: addDays(TODAY, -1) }
  return { next: null, last: null }
}

const ARCHIVE_REASON: Record<string, string> = {
  C05: "Sample data: duplicate of C02 (same person re-entered)",
  C06: "Sample data: invalid entry (test name, no usable contact)",
  C49: "Sample data: duplicate of C01 (same e-mail, different CRM ID)",
  C50: "Sample data: duplicate of C03 (same phone)",
}

async function main() {
  const db = postgres(url!, { max: 1, prepare: false, ssl: "require", onnotice: () => {} })
  try {
    await db.begin(async (tx) => {
      const marker = tx`(external_id like ${`${RUN_ID}-%`} or position(${TAG} in coalesce(notes, '')) > 0 or lower(coalesce(email, '')) like ${`%@${DOMAIN}`})`
      const before = (await tx`select count(*)::int n from leads`)[0].n as number
      const existing = (await tx`select count(*)::int n from leads where ${marker}`)[0].n as number
      const auditBefore = (await tx`select count(*)::int n from audit_logs`)[0].n as number

      if (remove) {
        const rows = await tx`select id, name, archived_at is not null archived from leads where ${marker} order by external_id`
        console.log(
          `Removal: ${rows.length} sample candidates selected; ${before - rows.length} other records untouched; audit log untouched.`,
        )
        if (!apply) return console.log("Dry run - nothing changed. Add --apply to remove.")
        const del = await tx`delete from leads where ${marker}`
        const after = (await tx`select count(*)::int n from leads`)[0].n as number
        if (
          del.count !== rows.length ||
          after !== before - rows.length ||
          (await tx`select count(*)::int n from audit_logs`)[0].n !== auditBefore
        )
          throw new Error("Removal verification failed - rolled back.")
        return console.log(`Removed ${del.count} sample candidates. Leads now ${after}.`)
      }

      if (existing > 0) throw new Error(`${existing} QA50 sample rows already exist in this database - refusing to load twice.`)
      const stages = await tx`select id, label, rank, date_field from stage_definitions where lead_type = 'candidate' and is_active`
      const sources = await tx`select id, name, platform from lead_sources where is_active`
      const stageBy = new Map(stages.map((s) => [String(s.label), s]))
      const sourceBy = new Map(sources.map((s) => [String(s.name), s]))
      const entry = stages.find((s) => Number(s.rank) === 1)
      if (!entry) throw new Error("No entry stage (rank 1) for candidates.")
      for (const label of new Set(Object.values(PATH).flat()))
        if (!stageBy.has(label)) throw new Error(`Stage "${label}" does not exist in this database.`)

      const P = buildProfiles()
      // C06 was a stored-XSS probe on staging; production gets an ordinary fictional name instead.
      P[5].name = "Kavitha Suresh (sample)"
      const plan = P.map((p) => {
        const source = sourceBy.get(p.source) ?? sourceBy.get("Other") ?? sources[0]
        const archived = p.scenario === "dup_invalid"
        const path = archived ? [] : PATH[p.scenario as keyof typeof PATH]
        const events = [{ stage: entry, date: p.enquiryDate }]
        path.forEach((label, i) => events.push({ stage: stageBy.get(label)!, date: minDate(addDays(p.enquiryDate, (i + 1) * 3), TODAY) }))
        const final = events[events.length - 1].stage
        const milestones: Record<string, string> = {}
        for (const e of events) if (e.stage.date_field) milestones[String(e.stage.date_field)] = e.date
        return { p, source, archived, events, final, milestones, fu: followUp(p) }
      })
      const counts: Record<string, number> = {}
      for (const x of plan)
        counts[x.archived ? "(archived)" : String(x.final.label)] = (counts[x.archived ? "(archived)" : String(x.final.label)] ?? 0) + 1
      console.log(`Production now: ${before} candidates/leads. Will add ${plan.length} sample candidates:`, counts)
      if (!apply) return console.log("Dry run - nothing changed. Add --apply to insert.")

      for (const x of plan) {
        const { p } = x
        const [lead] = await tx`insert into leads ${tx({
          lead_type: "candidate",
          external_id: p.externalId ?? `${RUN_ID}-${String(p.no).padStart(3, "0")}`,
          name: p.name,
          enquiry_date: p.enquiryDate,
          source_raw: x.source.name,
          source_id: x.source.id,
          platform: x.source.platform,
          stage_id: x.final.id,
          phone: p.phone,
          email: p.email.toLowerCase(),
          job_role: p.jobRole,
          location: p.location,
          assigned_to: p.recruiter,
          notes: `${p.notes} Sample data loaded for review on ${TODAY}.`,
          non_conversion_reason: REASON[p.scenario] ?? null,
          next_follow_up_date: x.fu.next,
          last_contacted_date: x.fu.last,
          milestone_dates: x.milestones,
          extra: { sample: RUN_ID },
          is_demo: false,
          archived_at: x.archived ? new Date() : null,
          archived_by: null,
          archive_reason: x.archived ? ARCHIVE_REASON[p.code] : null,
        })} returning id`
        for (const e of x.events)
          await tx`insert into lead_stage_events (lead_id, stage_id, event_source, event_date) values (${lead.id}, ${e.stage.id}, 'confirmed', ${e.date}) on conflict do nothing`
        await tx`insert into audit_logs (user_id, user_email, action, entity, entity_id, details) values (null, 'sample-loader (Claude Code, owner request)', 'candidate.create.sample', 'lead', ${String(lead.id)}, ${tx.json({ run: RUN_ID, code: p.code, stage: x.archived ? "(archived)" : x.final.label })})`
      }
      const added = (await tx`select count(*)::int n from leads where ${marker}`)[0].n as number
      const after = (await tx`select count(*)::int n from leads`)[0].n as number
      if (added !== 50 || after !== before + 50)
        throw new Error(`Verification failed (added ${added}, total ${before} -> ${after}) - rolled back.`)
      console.log(`Inserted 50 sample candidates (46 active, 4 archived). Leads ${before} -> ${after}.`)
    })
  } finally {
    await db.end()
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e)
  process.exit(1)
})
