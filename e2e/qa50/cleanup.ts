/**
 * QA50 cleanup - removes ONLY the records created by test run QA50-20261122 from the disposable staging database.
 *
 *   npx tsx e2e/qa50/cleanup.ts            dry run: lists what would be removed, changes nothing
 *   npx tsx e2e/qa50/cleanup.ts --apply    deletes inside one transaction, re-counts, commits only if counts match
 *
 * Selection (all three are markers only this run writes):
 *   leads.external_id LIKE 'QA50-20261122-%'  |  leads.notes contains '[QA50-20261122]'  |  leads.email ends '@meptor-qa50.test'
 *   import_batches whose original file name starts with 'QA50-'
 * Lead stage events, snapshots and import rows cascade with their parent. The append-only audit log is NEVER touched
 * (its rows keep the entity id, action, actor e-mail and details as evidence). QA user accounts are kept unless
 * --users is given. Refuses to run against anything but the verified disposable database meptor_mis_test on localhost:
 * there is deliberately no production mode - production holds no QA50 data and needs explicit owner approval anyway.
 */
import { ensureVerified, ownerClient } from "../../tests/pg/env"
import { RUN_ID, TAG, DOMAIN } from "./data"

const apply = process.argv.includes("--apply")
const users = process.argv.includes("--users")

async function main() {
  await ensureVerified() // throws unless meptor_mis_test + disposable marker + localhost + safe roles
  const db = ownerClient(1)
  try {
    await db.begin(async (tx) => {
      const where = tx`(external_id like ${`${RUN_ID}-%`} or position(${TAG} in coalesce(notes, '')) > 0 or lower(coalesce(email, '')) like ${`%@${DOMAIN}`})`
      const leads =
        await tx`select id, lead_type, name, external_id, archived_at is not null as archived from leads where ${where} order by external_id nulls last, name`
      const unrelated = await tx`select count(*)::int n from leads where not ${where}`
      const batches = await tx`select id, original_filename, status from import_batches where original_filename like 'QA50-%'`
      const audits = await tx`select count(*)::int n from audit_logs where entity_id in ${tx(leads.map((l) => String(l.id)).concat(["-"]))}`
      const qaUsers = await tx`select id, email from "user" where email like ${`%@${DOMAIN}`}`
      console.log(
        `Selected ${leads.length} test leads (${leads.filter((l) => l.archived).length} archived), ${batches.length} import batches, ${qaUsers.length} QA users.`,
      )
      console.log(`Untouched: ${unrelated[0].n} unrelated leads; ${audits[0].n} audit entries about the test leads are kept as evidence.`)
      for (const l of leads)
        console.log(`  ${l.external_id ?? "(no CRM ID)"}  ${String(l.name).slice(0, 60)}${l.archived ? "  [archived]" : ""}`)
      if (!apply) {
        console.log("\nDry run - nothing changed. Re-run with --apply to delete.")
        return
      }
      const auditBefore = (await tx`select count(*)::int n from audit_logs`)[0].n
      const del = await tx`delete from leads where ${where}`
      await tx`delete from import_batches where original_filename like 'QA50-%'`
      if (users) await tx`delete from "user" where email like ${`%@${DOMAIN}`}`
      const left = (await tx`select count(*)::int n from leads where ${where}`)[0].n
      const unrelatedAfter = (await tx`select count(*)::int n from leads where not ${where}`)[0].n
      const auditAfter = (await tx`select count(*)::int n from audit_logs`)[0].n
      if (del.count !== leads.length || left !== 0 || unrelatedAfter !== unrelated[0].n || auditAfter !== auditBefore)
        throw new Error("Cleanup verification failed - rolled back, nothing was deleted.")
      console.log(
        `\nDeleted ${del.count} test leads and ${batches.length} import batches${users ? ` and ${qaUsers.length} QA users` : ""}. Unrelated leads: ${unrelatedAfter} (unchanged). Audit entries: ${auditAfter} (unchanged).`,
      )
    })
  } finally {
    await db.end()
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e)
  process.exit(1)
})
