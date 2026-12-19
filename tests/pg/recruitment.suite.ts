/**
 * Recruitment candidate server actions (src/app/(app)/dashboard/candidate-actions.ts, leads-actions.ts) against real PostgreSQL
 * through the RESTRICTED runtime role with the verified (HMAC-signed) database identity.
 *
 * Regression for the production failure where manual candidate creation was rejected with
 * `new row violates row-level security policy for table "audit_logs"`: the audit row must be written inside the same
 * verified-identity transaction as the lead, attributed to the acting user, or the whole create rolls back.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { act } from "./auth-state"
import { appUrl, ensureVerified, ownerClient } from "./env"
import { USERS } from "./seed"

const run = Math.random().toString(36).slice(2, 8)
const today = new Date().toISOString().slice(0, 10)

/** next/navigation redirect() is mocked in suite.pg.test.ts to throw `REDIRECT:<url>`. */
async function redirectOf(p: Promise<unknown>): Promise<string> {
  try {
    await p
  } catch (e) {
    const m = String((e as Error)?.message ?? e).match(/^REDIRECT:(.*)$/)
    if (m) return m[1]
    throw e
  }
  throw new Error("Expected the action to redirect.")
}

/** The redirect target on success, or "error:<message>" when the action returned a validation result. */
async function outcomeOf(p: Promise<{ error?: string } | undefined | void>): Promise<string> {
  try {
    const result = await p
    return `error:${result?.error ?? ""}`
  } catch (e) {
    const m = String((e as Error)?.message ?? e).match(/^REDIRECT:(.*)$/)
    if (m) return m[1]
    throw e
  }
}

function form(values: Record<string, string>) {
  const f = new FormData()
  for (const [k, v] of Object.entries(values)) f.set(k, v)
  return f
}

export function recruitmentSuite() {
  describe("Recruitment candidate actions on real PostgreSQL (runtime role, verified identity)", () => {
    const owner = ownerClient(1)
    let candidates: typeof import("@/app/(app)/dashboard/candidate-actions")
    let leads: typeof import("@/app/(app)/dashboard/leads-actions")
    let stageId = 0,
      laterStageId = 0,
      sourceId = 0

    beforeAll(async () => {
      await ensureVerified()
      // Key row 'pg-test' and DATABASE_IDENTITY_* env are provisioned by rlsSuite, which runs first.
      expect(process.env.DATABASE_IDENTITY_KEY_ID).toBe("pg-test")
      expect(await owner`select 1 from identity_verification_keys where key_id = 'pg-test'`).toHaveLength(1)
      process.env.DATABASE_URL = appUrl
      const db = await import("@/db")
      expect(db.databaseKind()).toBe("postgres")
      candidates = await import("@/app/(app)/dashboard/candidate-actions")
      leads = await import("@/app/(app)/dashboard/leads-actions")
      for (const [k, u] of Object.entries(USERS)) {
        await owner`insert into "user" (id, name, email, role, banned) values (${u.id}, ${k}, ${`${u.id}@example.com`}, ${u.role}, ${k === "banned"}) on conflict (id) do nothing`
        await owner`insert into organisation_members (organisation_id, user_id, role, is_default) values ('00000000-0000-4000-8000-000000000001', ${u.id}, ${u.role}, true) on conflict (organisation_id, user_id) do nothing`
      }
      const [s1] =
        await owner`insert into stage_definitions (organisation_id, lead_type, key, label, rank, category) values ('00000000-0000-4000-8000-000000000001', 'candidate', ${`pg_rec_new_${run}`}, 'PG rec new', 1, 'open') returning id`
      const [s2] =
        await owner`insert into stage_definitions (organisation_id, lead_type, key, label, rank, category) values ('00000000-0000-4000-8000-000000000001', 'candidate', ${`pg_rec_later_${run}`}, 'PG rec later', 2, 'open') returning id`
      const [src] =
        await owner`insert into lead_sources (organisation_id, name) values ('00000000-0000-4000-8000-000000000001', ${`PG rec source ${run}`}) returning id`
      stageId = Number(s1.id)
      laterStageId = Number(s2.id)
      sourceId = Number(src.id)
    })
    afterAll(async () => {
      const { closeDb } = await import("@/db")
      await closeDb()
      await owner.end()
    })

    /** The optimistic-locking token the edit form echoes back (same Date parsing as the app). */
    const version = async (id: string) => new Date((await owner`select updated_at from leads where id = ${id}`)[0].updated_at).toISOString()
    const editBase = {
      leadType: "candidate",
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
    }

    const candidate = (name: string, extra: Record<string, string> = {}) =>
      form({
        name,
        enquiryDate: today,
        sourceId: String(sourceId),
        stageId: String(stageId),
        phone: "",
        email: "",
        jobRole: "Welder",
        location: "Kochi",
        notes: "",
        ...extra,
      })

    it("identity verifier uses core sha256 HMAC, identical to Node's HMAC-SHA256, with no pgcrypto dependency", async () => {
      const { createHmac, randomBytes } = await import("node:crypto")
      for (const [keyLen, msgLen] of [
        [32, 0],
        [32, 77],
        [64, 200],
        [65, 10],
        [100, 1000],
      ]) {
        const key = randomBytes(keyLen),
          msg = randomBytes(msgLen)
        const [r] = await owner`select public.app_hmac_sha256(${msg}, ${key}) as h`
        expect(Buffer.from(r.h).toString("hex")).toBe(createHmac("sha256", key).update(msg).digest("hex"))
      }
      // Supabase keeps pgcrypto in an "extensions" schema the owner role cannot use; the verifier must not call it.
      const [src] = await owner`select prosrc from pg_proc where oid = 'public.app_verified_claims()'::regprocedure`
      expect(src.prosrc).toContain("public.app_hmac_sha256(")
      expect(src.prosrc).not.toMatch(/(^|[^_])hmac\(/)
    })

    it("Admin and Manager create a candidate: lead, stage event and attributed audit row commit together", async () => {
      for (const who of ["admin", "manager"] as const) {
        act(who)
        const name = `PG Candidate ${who} ${run}`
        const url = await redirectOf(candidates.createCandidateAction(candidate(name, { email: `${who}-${run}@example.com` })))
        const [lead] = await owner`select id, lead_type, source_id, stage_id from leads where name = ${name}`
        expect(lead).toMatchObject({ lead_type: "candidate", source_id: sourceId, stage_id: stageId })
        expect(url).toBe(`/dashboard/candidates?scope=all&lead=${lead.id}`)
        expect(await owner`select event_source from lead_stage_events where lead_id = ${lead.id}`).toEqual([{ event_source: "confirmed" }])
        const audits = await owner`select user_id, action from audit_logs where entity = 'lead' and entity_id = ${String(lead.id)}`
        expect(audits).toEqual([{ user_id: USERS[who].id, action: "candidate.create.manual" }])
      }
    })

    it("a duplicate e-mail asks for confirmation and saves nothing until confirmed", async () => {
      act("admin")
      const name = `PG Duplicate ${run}`
      const result = await candidates.createCandidateAction(candidate(name, { email: `admin-${run}@example.com` }))
      expect(result?.error).toMatch(/possible duplicate.*same email address/)
      expect(result?.fields?.confirmDuplicate).toMatch(/Not saved yet — possible duplicate/)
      expect(await owner`select 1 from leads where name = ${name}`).toHaveLength(0)
      await redirectOf(candidates.createCandidateAction(candidate(name, { email: `admin-${run}@example.com`, confirmDuplicate: "yes" })))
      expect(await owner`select 1 from leads where name = ${name}`).toHaveLength(1)
    })

    it("invalid input returns field errors and writes nothing", async () => {
      act("admin")
      const result = await candidates.createCandidateAction(candidate("", {}))
      expect(result?.fields?.name).toBe("Enter the candidate's name.")
    })

    it("editing a candidate updates it and appends an attributed audit row", async () => {
      act("manager")
      const name = `PG Candidate manager ${run}`
      const [lead] = await owner`select id from leads where name = ${name}`
      const result = await leads.updateRecruitmentLead(
        form({
          id: String(lead.id),
          leadType: "candidate",
          name: `${name} edited`,
          enquiryDate: "2026-01-15",
          sourceId: String(sourceId),
          stageId: String(laterStageId),
          contactPerson: "",
          phone: "",
          email: `manager-${run}@example.com`,
          location: "Kochi",
          notes: "edited",
          jobRole: "Fitter",
          positionsRequired: "",
          paymentModel: "",
          feeDiscussion: "",
          nonConversionReason: "",
          serviceType: "",
          conversionStatus: "",
          followUpDate: "",
          version: await version(String(lead.id)),
        }),
      )
      expect(result).toEqual({ ok: true, data: true })
      // QA50 B2: the stage change is dated the day it was made (business time zone), not the enquiry date.
      const { today: businessToday } = await import("@/lib/dates")
      expect(
        await owner`select event_date::text d, event_source from lead_stage_events where lead_id = ${lead.id} and stage_id = ${laterStageId}`,
      ).toEqual([{ d: businessToday(), event_source: "confirmed" }])
      expect(await owner`select name, stage_id, job_role from leads where id = ${lead.id}`).toEqual([
        { name: `${name} edited`, stage_id: laterStageId, job_role: "Fitter" },
      ])
      expect(
        await owner`select user_id from audit_logs where action = 'candidate.update.manual' and entity_id = ${String(lead.id)}`,
      ).toEqual([{ user_id: USERS.manager.id }])
    })

    it("edit validation, duplicate and not-found errors reach the user verbatim (not a generic failure)", async () => {
      act("admin")
      const [a] = await owner`select id from leads where name = ${`PG Candidate admin ${run}`}`
      const base = {
        leadType: "candidate",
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
      }
      const dup = await leads.updateRecruitmentLead(
        form({ ...base, id: String(a.id), name: "x", email: `manager-${run}@example.com`, version: await version(String(a.id)) }),
      )
      expect(dup).toMatchObject({ ok: false, error: expect.stringMatching(/duplicate/i) })
      const missing = await leads.updateRecruitmentLead(
        form({ ...base, id: "00000000-0000-4000-8000-000000000000", name: "x", version: new Date().toISOString() }),
      )
      expect(missing).toMatchObject({ ok: false, error: expect.stringMatching(/could not be found/i) })
      const badEmail = await leads.updateRecruitmentLead(
        form({ ...base, id: String(a.id), name: "x", email: "not-an-email", version: await version(String(a.id)) }),
      )
      expect(badEmail).toMatchObject({ ok: false, error: expect.stringMatching(/valid email/i) })
      const badPhone = await leads.updateRecruitmentLead(
        form({ ...base, id: String(a.id), name: "x", phone: "call me maybe", version: await version(String(a.id)) }),
      )
      expect(badPhone).toMatchObject({ ok: false, error: expect.stringMatching(/valid phone number/i) })
      const noVersion = await leads.updateRecruitmentLead(form({ ...base, id: String(a.id), name: "x" }))
      expect(noVersion).toMatchObject({ ok: false, error: expect.stringMatching(/out of date/i) })
      expect(await owner`select name from leads where id = ${a.id}`).toEqual([{ name: `PG Candidate admin ${run}` }])
      expect(await leads.getLeadDetail("00000000-0000-4000-8000-000000000000")).toMatchObject({
        ok: false,
        error: expect.stringMatching(/could not be found/i),
      })
      expect(await leads.getLeadDetail("not-a-uuid")).toMatchObject({ ok: false, error: expect.stringMatching(/could not be found/i) })
    })

    it("QA50 B5: free text in the phone field is refused on create; a formatted number with country code matches the same candidate", async () => {
      act("admin")
      const bad = await candidates.createCandidateAction(candidate(`PG Bad phone ${run}`, { phone: "call me maybe" }))
      expect(bad?.fields?.phone).toMatch(/valid phone number/)
      expect(await owner`select 1 from leads where name = ${`PG Bad phone ${run}`}`).toHaveLength(0)
      const tail = String(Math.floor(Math.random() * 90000) + 10000)
      await redirectOf(candidates.createCandidateAction(candidate(`PG Phone A ${run}`, { phone: `07700 9${tail}` })))
      const dup = await candidates.createCandidateAction(candidate(`PG Phone B ${run}`, { phone: `+44 7700 9${tail}` }))
      expect(dup?.error).toMatch(/same phone or email already exists \(PG Phone A/)
      expect(await owner`select 1 from leads where name = ${`PG Phone B ${run}`}`).toHaveLength(0)
    })

    it("QA50 B3: ten simultaneous identical submissions create exactly one candidate; the rest get the duplicate warning", async () => {
      act("admin")
      const email = `double-${run}@example.com`
      const urls = await Promise.all(
        Array.from({ length: 10 }, () => outcomeOf(candidates.createCandidateAction(candidate(`PG Double ${run}`, { email })))),
      )
      expect(await owner`select 1 from leads where email = ${email}`).toHaveLength(1)
      expect(urls.filter((u) => u.startsWith("/dashboard/candidates?scope=all&lead="))).toHaveLength(1)
      expect(urls.filter((u) => u.startsWith("error:A candidate with the same phone or email"))).toHaveLength(9)
    })

    it("QA50 B4: a save based on an outdated copy is refused instead of silently overwriting; simultaneous saves keep exactly one", async () => {
      act("manager")
      const [lead] = await owner`select id from leads where name = ${`PG Double ${run}`}`
      const id = String(lead.id)
      const v = await version(id)
      const edit = (over: Record<string, string>) =>
        leads.updateRecruitmentLead(
          form({
            ...editBase,
            id,
            name: `PG Double ${run}`,
            enquiryDate: today,
            sourceId: String(sourceId),
            stageId: String(stageId),
            email: `double-${run}@example.com`,
            jobRole: "Welder",
            location: "Kochi",
            version: v,
            ...over,
          }),
        )
      const [ra, rb] = await Promise.all([edit({ notes: "edit by A" }), edit({ location: "Town B" })])
      expect([ra.ok, rb.ok].filter(Boolean)).toHaveLength(1)
      const loser = ra.ok ? rb : ra
      expect(loser).toMatchObject({ ok: false, error: expect.stringMatching(/changed this record after you opened it/) })
      const [after] = await owner`select notes, location from leads where id = ${id}`
      expect(after).toEqual(ra.ok ? { notes: "edit by A", location: "Kochi" } : { notes: null, location: "Town B" })
      // A stale tab saving later is refused too; a fresh copy saves.
      expect(await edit({ notes: "stale" })).toMatchObject({ ok: false })
      expect(await edit({ notes: "fresh", version: await version(id) })).toEqual({ ok: true, data: true })
    })

    it("Employee and Viewer cannot create or edit candidates; nothing is written", async () => {
      for (const who of ["e1", "viewer"] as const) {
        act(who)
        const name = `PG Blocked ${who} ${run}`
        expect(await candidates.createCandidateAction(candidate(name))).toMatchObject({ error: expect.any(String) })
        expect(await owner`select 1 from leads where name = ${name}`).toHaveLength(0)
        const [lead] = await owner`select id from leads where name = ${`PG Candidate admin ${run}`}`
        const result = await leads.updateRecruitmentLead(
          form({
            id: String(lead.id),
            leadType: "candidate",
            name: "tampered",
            enquiryDate: today,
            sourceId: String(sourceId),
            stageId: String(stageId),
          }),
        )
        expect(result).toMatchObject({ ok: false })
        expect(await owner`select name from leads where id = ${lead.id}`).toEqual([{ name: `PG Candidate admin ${run}` }])
      }
    })

    it("without a matching database key the create fails closed and rolls back completely", async () => {
      act("admin")
      const saved = process.env.DATABASE_IDENTITY_KEY_ID
      process.env.DATABASE_IDENTITY_KEY_ID = "not-provisioned"
      try {
        const name = `PG Unverified ${run}`
        expect(await candidates.createCandidateAction(candidate(name))).toMatchObject({ error: expect.any(String) })
        expect(await owner`select 1 from leads where name = ${name}`).toHaveLength(0)
      } finally {
        process.env.DATABASE_IDENTITY_KEY_ID = saved
      }
    })
  })
}
