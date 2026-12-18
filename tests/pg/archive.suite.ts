/**
 * Recruitment record archive/restore (soft delete) on real PostgreSQL through the RESTRICTED runtime role with the
 * verified database identity. Archive keeps the row, its stage history and the audit trail; only Admin may archive or
 * restore, and the database itself refuses archive changes from any other verified role.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { sql } from "drizzle-orm"
import { act } from "./auth-state"
import { appUrl, ensureVerified, ownerClient } from "./env"
import { USERS } from "./seed"

const run = Math.random().toString(36).slice(2, 8)
const today = new Date().toISOString().slice(0, 10)

function form(values: Record<string, string>) {
  const f = new FormData()
  for (const [k, v] of Object.entries(values)) f.set(k, v)
  return f
}

export function archiveSuite() {
  describe("Recruitment record archive and restore (soft delete)", () => {
    const owner = ownerClient(1)
    let leads: typeof import("@/app/(app)/dashboard/leads-actions")
    let rls: typeof import("@/db/rls")
    let load: typeof import("@/lib/reporting/load")
    let stageId = 0,
      sourceId = 0
    const ids: Record<string, string> = {}

    const newLead = async (key: string, extra: { email?: string; phone?: string } = {}) => {
      const [l] = await owner`insert into leads (organisation_id, lead_type, name, enquiry_date, source_id, stage_id, email, phone)
        values ('00000000-0000-4000-8000-000000000001', 'candidate', ${`PG Archive ${key} ${run}`}, ${today}, ${sourceId}, ${stageId}, ${extra.email ?? null}, ${extra.phone ?? null}) returning id`
      await owner`insert into lead_stage_events (organisation_id, lead_id, stage_id, event_source, event_date) values ('00000000-0000-4000-8000-000000000001', ${l.id}, ${stageId}, 'confirmed', ${today})`
      ids[key] = String(l.id)
      return ids[key]
    }
    const row = async (id: string) => (await owner`select archived_at, archived_by, archive_reason from leads where id = ${id}`)[0]
    /** The optimistic-locking token the edit form echoes back (same Date parsing as the app). */
    const version = async (id: string) => new Date((await owner`select updated_at from leads where id = ${id}`)[0].updated_at).toISOString()

    beforeAll(async () => {
      await ensureVerified()
      process.env.DATABASE_URL = appUrl
      leads = await import("@/app/(app)/dashboard/leads-actions")
      rls = await import("@/db/rls")
      load = await import("@/lib/reporting/load")
      for (const [k, u] of Object.entries(USERS)) {
        await owner`insert into "user" (id, name, email, role, banned) values (${u.id}, ${k}, ${`${u.id}@example.com`}, ${u.role}, ${k === "banned"}) on conflict (id) do nothing`
        await owner`insert into organisation_members (organisation_id, user_id, role, is_default) values ('00000000-0000-4000-8000-000000000001', ${u.id}, ${u.role}, true) on conflict (organisation_id, user_id) do nothing`
      }
      const [st] =
        await owner`insert into stage_definitions (organisation_id, lead_type, key, label, rank, category) values ('00000000-0000-4000-8000-000000000001', 'candidate', ${`pg_arch_${run}`}, 'PG archive stage', 1, 'open') returning id`
      const [src] =
        await owner`insert into lead_sources (organisation_id, name) values ('00000000-0000-4000-8000-000000000001', ${`PG archive source ${run}`}) returning id`
      stageId = Number(st.id)
      sourceId = Number(src.id)
      await newLead("a")
      await newLead("b")
      await newLead("dup1", { email: `dup-${run}@example.test` })
      await newLead("dup2", { email: `dup-${run}@example.test` })
    })
    afterAll(async () => {
      const { closeDb } = await import("@/db")
      await closeDb()
      await owner.end()
    })

    it("Manager, Employee, Viewer and signed-out users cannot archive; nothing changes and nothing is audited", async () => {
      for (const who of ["manager", "e1", "viewer", null] as const) {
        act(who)
        const r = await leads.archiveLead({ id: ids.a, reason: "Test record created by QA" })
        expect(r.ok, `role ${who}`).toBe(false)
        expect((await row(ids.a)).archived_at).toBeNull()
      }
      expect(await owner`select 1 from audit_logs where action = 'lead.archive' and entity_id = ${ids.a}`).toHaveLength(0)
    })

    it("Admin must give a reason; invalid and unknown ids are refused with a clear message", async () => {
      act("admin")
      expect(await leads.archiveLead({ id: ids.a, reason: "  " })).toMatchObject({ ok: false, error: expect.stringMatching(/reason/i) })
      expect(await leads.archiveLead({ id: "not-a-uuid", reason: "Duplicate entry" })).toMatchObject({ ok: false })
      expect(await leads.archiveLead({ id: "00000000-0000-4000-8000-000000000000", reason: "Duplicate entry" })).toMatchObject({
        ok: false,
        error: expect.stringMatching(/could not be found/i),
      })
      expect((await row(ids.a)).archived_at).toBeNull()
    })

    it("Admin archives: row and stage history are kept, attribution + reason stored, audit appended, hidden from reports", async () => {
      act("admin")
      const r = await leads.archiveLead({ id: ids.a, reason: "Duplicate entry" })
      expect(r).toEqual({ ok: true, data: true })
      const after = await row(ids.a)
      expect(after.archived_at).not.toBeNull()
      expect(after).toMatchObject({ archived_by: USERS.admin.id, archive_reason: "Duplicate entry" })
      expect(await owner`select 1 from lead_stage_events where lead_id = ${ids.a}`).toHaveLength(1)
      expect(
        await owner`select user_id, details->>'reason' as reason from audit_logs where action = 'lead.archive' and entity_id = ${ids.a}`,
      ).toEqual([{ user_id: USERS.admin.id, reason: "Duplicate entry" }])
      const engine = await rls.withUserContext(USERS.admin.id, "00000000-0000-4000-8000-000000000001", () => load.loadEngine())
      const visible = engine.leadsOf({ type: "candidate" }).map((l) => l.id)
      expect(visible).not.toContain(ids.a)
      expect(visible).toContain(ids.b)
      // Archived records stay readable for the detail sheet, flagged as archived.
      const detail = await leads.getLeadDetail(ids.a)
      expect(detail).toMatchObject({ ok: true, data: { lead: { archived: true, archiveReason: "Duplicate entry" } } })
      expect(
        (await leads.listArchivedLeads()).ok &&
          ((await leads.listArchivedLeads()) as { ok: true; data: { rows: { id: string }[] } }).data.rows.map((l) => l.id),
      ).toContain(ids.a)
    })

    it("an archived record cannot be archived twice or edited", async () => {
      act("admin")
      expect(await leads.archiveLead({ id: ids.a, reason: "Again" })).toMatchObject({
        ok: false,
        error: expect.stringMatching(/already archived/i),
      })
      const edit = await leads.updateRecruitmentLead(
        form({
          id: ids.a,
          leadType: "candidate",
          name: "edited while archived",
          enquiryDate: today,
          sourceId: String(sourceId),
          stageId: String(stageId),
          contactPerson: "",
          phone: "",
          email: "",
          location: "",
          notes: "",
          jobRole: "",
          positionsRequired: "",
          paymentModel: "",
          feeDiscussion: "",
          nonConversionReason: "",
          serviceType: "",
          conversionStatus: "",
          followUpDate: "",
          version: await version(ids.a),
        }),
      )
      expect(edit).toMatchObject({ ok: false, error: expect.stringMatching(/archived/i) })
      expect((await owner`select name from leads where id = ${ids.a}`)[0].name).toBe(`PG Archive a ${run}`)
    })

    it("only Admin can list archived records", async () => {
      for (const who of ["manager", "e1", "viewer"] as const) {
        act(who)
        expect((await leads.listArchivedLeads()).ok, `role ${who}`).toBe(false)
      }
    })

    it("the database refuses archive changes from a verified non-admin, and forged attribution from an admin", async () => {
      await expect(
        rls.withUserContext(USERS.manager.id, "00000000-0000-4000-8000-000000000001", (tx) =>
          tx.execute(
            sql`update leads set archived_at = now(), archived_by = ${USERS.manager.id}, archive_reason = 'bypass' where id = ${ids.b}`,
          ),
        ),
      ).rejects.toThrow()
      await expect(
        rls.withUserContext(USERS.manager.id, "00000000-0000-4000-8000-000000000001", (tx) =>
          tx.execute(sql`update leads set archived_at = null, archived_by = null, archive_reason = null where id = ${ids.a}`),
        ),
      ).rejects.toThrow()
      await expect(
        rls.withUserContext(USERS.admin.id, "00000000-0000-4000-8000-000000000001", (tx) =>
          tx.execute(
            sql`update leads set archived_at = now(), archived_by = ${USERS.manager.id}, archive_reason = 'forged' where id = ${ids.b}`,
          ),
        ),
      ).rejects.toThrow()
      await expect(
        rls.withUserContext(USERS.manager.id, "00000000-0000-4000-8000-000000000001", (tx) =>
          tx.execute(
            sql`insert into leads (organisation_id, lead_type, name, enquiry_date, stage_id, archived_at, archived_by) values ('00000000-0000-4000-8000-000000000001', 'candidate', 'pre-archived', ${today}, ${stageId}, now(), ${USERS.manager.id})`,
          ),
        ),
      ).rejects.toThrow()
      expect((await row(ids.b)).archived_at).toBeNull()
      expect((await row(ids.a)).archived_at).not.toBeNull()
      // Ordinary manager edits of other columns still work under the trigger.
      await rls.withUserContext(USERS.manager.id, "00000000-0000-4000-8000-000000000001", (tx) =>
        tx.execute(sql`update leads set notes = 'manager note' where id = ${ids.b}`),
      )
      expect((await owner`select notes from leads where id = ${ids.b}`)[0].notes).toBe("manager note")
    })

    it("a knowingly duplicated record stays editable; moving contact onto another active record is refused unless that one is archived", async () => {
      act("admin")
      const base = {
        leadType: "candidate",
        enquiryDate: today,
        sourceId: String(sourceId),
        stageId: String(stageId),
        contactPerson: "",
        phone: "",
        email: `dup-${run}@example.test`,
        location: "",
        notes: "",
        jobRole: "",
        positionsRequired: "",
        paymentModel: "",
        feeDiscussion: "",
        nonConversionReason: "",
        serviceType: "",
        conversionStatus: "",
        followUpDate: "",
      }
      // QA50 B1: both records share an e-mail (confirmed duplicate / import); editing one without touching the e-mail works.
      expect(
        await leads.updateRecruitmentLead(form({ ...base, id: ids.dup1, name: "dup one edited", version: await version(ids.dup1) })),
      ).toEqual({ ok: true, data: true })
      // Changing a different record's e-mail onto the shared one is still a hard block.
      const moved = await leads.updateRecruitmentLead(
        form({ ...base, id: ids.b, name: `PG Archive b ${run}`, version: await version(ids.b) }),
      )
      expect(moved).toMatchObject({ ok: false, error: expect.stringMatching(/duplicate/i) })
      expect((await leads.archiveLead({ id: ids.dup2, reason: "Duplicate of another candidate" })).ok).toBe(true)
      // dup1 still holds the e-mail (active), so b stays blocked; archive dup1 too and the address is free.
      expect((await leads.archiveLead({ id: ids.dup1, reason: "Duplicate of another candidate" })).ok).toBe(true)
      expect(
        await leads.updateRecruitmentLead(form({ ...base, id: ids.b, name: `PG Archive b ${run}`, version: await version(ids.b) })),
      ).toEqual({ ok: true, data: true })
    })

    it("Manager cannot restore; Admin restores, record reappears in reports, audit appended", async () => {
      act("manager")
      expect((await leads.restoreLead({ id: ids.a })).ok).toBe(false)
      expect((await row(ids.a)).archived_at).not.toBeNull()
      act("admin")
      expect(await leads.restoreLead({ id: ids.a })).toEqual({ ok: true, data: true })
      expect(await row(ids.a)).toMatchObject({ archived_at: null, archived_by: null, archive_reason: null })
      expect(await leads.restoreLead({ id: ids.a })).toMatchObject({ ok: false, error: expect.stringMatching(/not archived/i) })
      expect(await owner`select user_id from audit_logs where action = 'lead.restore' and entity_id = ${ids.a}`).toEqual([
        { user_id: USERS.admin.id },
      ])
      const engine = await rls.withUserContext(USERS.admin.id, "00000000-0000-4000-8000-000000000001", () => load.loadEngine())
      expect(engine.leadsOf({ type: "candidate" }).map((l) => l.id)).toContain(ids.a)
    })

    it("audit entries for archive/restore cannot be altered or deleted by the runtime role", async () => {
      // Refused either by missing privilege (error) or by RLS (zero rows); both leave the trail intact.
      await rls
        .withUserContext(USERS.admin.id, "00000000-0000-4000-8000-000000000001", (tx) =>
          tx.execute(sql`delete from audit_logs where entity_id = ${ids.a}`),
        )
        .catch(() => {})
      await rls
        .withUserContext(USERS.admin.id, "00000000-0000-4000-8000-000000000001", (tx) =>
          tx.execute(sql`update audit_logs set action = 'tampered' where entity_id = ${ids.a}`),
        )
        .catch(() => {})
      const rows = await owner`select action from audit_logs where entity_id = ${ids.a} order by id`
      expect(rows.map((r) => r.action)).toEqual(["lead.archive", "lead.restore"])
    })
  })
}
