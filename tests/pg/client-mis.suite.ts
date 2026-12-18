/**
 * Client MIS server actions (migration 0016) through the RESTRICTED runtime role with the verified identity:
 * milestone dates, HR status fields, manual payments, target reasons and consultant budgets.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { act } from "./auth-state"
import { appUrl, ensureVerified, ownerClient } from "./env"
import { USERS } from "./seed"

const run = Math.random().toString(36).slice(2, 8)
const today = new Date().toISOString().slice(0, 10)
const form = (values: Record<string, string>) => {
  const f = new FormData()
  for (const [k, v] of Object.entries(values)) f.set(k, v)
  return f
}

export function clientMisSuite() {
  describe("Client MIS actions on real PostgreSQL (runtime role, verified identity)", () => {
    const owner = ownerClient(1)
    let leads: typeof import("@/app/(app)/dashboard/leads-actions")
    let income: typeof import("@/app/(app)/dashboard/income/actions")
    let hrStage = 0,
      hrLaterStage = 0,
      sourceId = 0,
      hrLead = ""
    const version = async (id: string) => new Date((await owner`select updated_at from leads where id = ${id}`)[0].updated_at).toISOString()

    beforeAll(async () => {
      await ensureVerified()
      process.env.DATABASE_URL = appUrl
      leads = await import("@/app/(app)/dashboard/leads-actions")
      income = await import("@/app/(app)/dashboard/income/actions")
      for (const [k, u] of Object.entries(USERS)) {
        await owner`insert into "user" (id, name, email, role, banned) values (${u.id}, ${k}, ${`${u.id}@example.com`}, ${u.role}, ${k === "banned"}) on conflict (id) do nothing`
        await owner`insert into organisation_members (organisation_id, user_id, role, is_default) values ('00000000-0000-4000-8000-000000000001', ${u.id}, ${u.role}, true) on conflict (organisation_id, user_id) do nothing`
      }
      const [s1] =
        await owner`insert into stage_definitions (organisation_id, lead_type, key, label, rank, category) values ('00000000-0000-4000-8000-000000000001', 'hr_service', ${`pg_cm_new_${run}`}, 'PG cm new', 1, 'open') returning id`
      const [s2] =
        await owner`insert into stage_definitions (organisation_id, lead_type, key, label, rank, category, date_field) values ('00000000-0000-4000-8000-000000000001', 'hr_service', ${`pg_cm_consult_${run}`}, 'PG cm consultation', 2, 'open', 'consultation_date') returning id`
      const [src] =
        await owner`insert into lead_sources (organisation_id, name) values ('00000000-0000-4000-8000-000000000001', ${`PG cm source ${run}`}) returning id`
      hrStage = Number(s1.id)
      hrLaterStage = Number(s2.id)
      sourceId = Number(src.id)
      const [l] =
        await owner`insert into leads (organisation_id, lead_type, name, enquiry_date, stage_id, source_id, source_raw, platform) values ('00000000-0000-4000-8000-000000000001', 'hr_service', ${`PG HR ${run}`}, '2026-01-10', ${hrStage}, ${sourceId}, 'x', 'other') returning id`
      hrLead = String(l.id)
    })
    afterAll(async () => {
      const { closeDb } = await import("@/db")
      await closeDb()
      await owner.end()
    })

    const edit = async (extra: Record<string, string>) =>
      leads.updateRecruitmentLead(
        form({
          id: hrLead,
          leadType: "hr_service",
          name: `PG HR ${run}`,
          enquiryDate: "2026-01-10",
          sourceId: String(sourceId),
          stageId: String(hrStage),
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
          serviceType: "Payroll",
          conversionStatus: "",
          followUpDate: "",
          version: await version(hrLead),
          ...extra,
        }),
      )

    it("a manager edits HR statuses, a milestone date and a stage change: fields, confirmed event and audit commit together", async () => {
      act("manager")
      const r = await edit({
        stageId: String(hrLaterStage),
        consultationStatus: "Completed",
        proposalAgreementStatus: "Proposal sent",
        followUpStatus: "Pending",
        commercialDetails: "AED 5,000 / month",
        date_consultation_date: "2026-01-20",
      })
      expect(r).toEqual({ ok: true, data: true })
      expect(
        await owner`select consultation_status, proposal_agreement_status, follow_up_status, commercial_details, consultation_date::text d from hr_service_leads where lead_id = ${hrLead}`,
      ).toEqual([
        {
          consultation_status: "Completed",
          proposal_agreement_status: "Proposal sent",
          follow_up_status: "Pending",
          commercial_details: "AED 5,000 / month",
          d: "2026-01-20",
        },
      ])
      expect(
        await owner`select event_date::text d, event_source from lead_stage_events where lead_id = ${hrLead} and stage_id = ${hrLaterStage}`,
      ).toEqual([{ d: "2026-01-20", event_source: "confirmed" }])
      expect(await owner`select user_id from audit_logs where action = 'hr_service.update.manual' and entity_id = ${hrLead}`).toEqual([
        { user_id: USERS.manager.id },
      ])
    })

    it("correcting the date replaces the old confirmed event (DELETE allowed for staff); a blank date keeps it", async () => {
      act("manager")
      expect(await edit({ stageId: String(hrLaterStage), consultationStatus: "Completed", date_consultation_date: "2026-01-22" })).toEqual({
        ok: true,
        data: true,
      })
      expect(
        await owner`select event_date::text d from lead_stage_events where lead_id = ${hrLead} and stage_id = ${hrLaterStage} and event_source = 'confirmed'`,
      ).toEqual([{ d: "2026-01-22" }])
      expect(await edit({ stageId: String(hrLaterStage), consultationStatus: "Completed", date_consultation_date: "" })).toEqual({
        ok: true,
        data: true,
      })
      expect((await owner`select consultation_date::text d from hr_service_leads where lead_id = ${hrLead}`)[0].d).toBe("2026-01-22")
    })

    it("future dates and unknown status values are refused with a clear message", async () => {
      act("manager")
      const future = await edit({ date_consultation_date: "2999-01-01" })
      expect(future).toMatchObject({ ok: false })
      expect((future as { error: string }).error).toMatch(/future/)
      const bad = await edit({ consultationStatus: "Whenever" })
      expect((bad as { error: string }).error).toMatch(/Consultation status must be one of/)
    })

    it("editing something else still works when the record already holds a milestone date that predates the enquiry", async () => {
      act("manager")
      await owner`update hr_service_leads set proposal_date = '2025-12-01' where lead_id = ${hrLead}`
      expect(
        await edit({
          stageId: String(hrLaterStage),
          consultationStatus: "Completed",
          date_consultation_date: "2026-01-22",
          date_proposal_date: "2025-12-01",
          notes: "only the notes changed",
        }),
      ).toEqual({ ok: true, data: true })
      expect((await owner`select proposal_date::text d from hr_service_leads where lead_id = ${hrLead}`)[0].d).toBe("2025-12-01")
      // a NEW date before the enquiry is still refused
      const bad = await edit({ stageId: String(hrLaterStage), date_agreement_date: "2025-12-05" })
      expect((bad as { error: string }).error).toMatch(/before the enquiry date/)
    })

    it("a viewer cannot edit", async () => {
      act("viewer")
      expect(await edit({ followUpStatus: "Completed" })).toMatchObject({ ok: false })
    })

    it("manual payment: appends to the ledger, status follows, overpayment and future dates are refused, viewer is refused", async () => {
      const [e] =
        await owner`insert into income_entries (organisation_id, external_id, income_date, income_type, status, amount, currency, consultant_id) values ('00000000-0000-4000-8000-000000000001', ${`PG-INC-${run}`}, ${today}, 'hr_service', 'invoiced', 1000, 'INR', ${USERS.e1.id}) returning id`
      const id = String(e.id)
      act("manager")
      expect(await income.recordIncomePayment({ incomeEntryId: id, paymentDate: today, amount: 400, reference: "R1" })).toEqual({
        ok: true,
        data: true,
      })
      expect((await owner`select status from income_entries where id = ${id}`)[0].status).toBe("partly_paid")
      expect(await income.recordIncomePayment({ incomeEntryId: id, paymentDate: today, amount: 700 })).toEqual({
        ok: false,
        error: "This is more than the amount still due (600.00 INR). Raise the record's total first if the amount really is higher.",
      })
      expect(await income.recordIncomePayment({ incomeEntryId: id, paymentDate: "2999-01-01", amount: 10 })).toMatchObject({
        ok: false,
        error: expect.stringMatching(/cannot be in the future/),
      })
      expect(await income.recordIncomePayment({ incomeEntryId: id, paymentDate: today, amount: 600 })).toEqual({ ok: true, data: true })
      expect((await owner`select status from income_entries where id = ${id}`)[0].status).toBe("paid")
      expect(await owner`select amount::float a from income_payments where income_entry_id = ${id} order by amount`).toEqual([
        { a: 400 },
        { a: 600 },
      ])
      expect(await owner`select user_id from audit_logs where action = 'income.payment.manual' and entity_id = ${id}`).toHaveLength(2)
      act("viewer")
      expect(await income.recordIncomePayment({ incomeEntryId: id, paymentDate: today, amount: 1 })).toMatchObject({ ok: false })
    })

    it("consultant budget and target reasons: manager saves (upsert), viewer and employee cannot, unknown consultant refused", async () => {
      act("manager")
      const base = {
        consultantId: USERS.e1.id,
        periodStart: "2026-02-17",
        currency: "INR",
        budgetAmount: "2500",
        feedback: "Needs templates",
        improvementSuggestions: "Proposal pack",
      }
      expect(await income.saveConsultantBudget(base)).toEqual({ ok: true, data: true })
      expect(await income.saveConsultantBudget({ ...base, budgetAmount: "", feedback: "Changed" })).toEqual({ ok: true, data: true })
      expect(
        await owner`select period_start::text p, budget_amount, feedback from consultant_budgets where consultant_id = ${USERS.e1.id} and period_start = '2026-02-01'`,
      ).toEqual([{ p: "2026-02-01", budget_amount: null, feedback: "Changed" }])
      expect(await income.saveConsultantBudget({ ...base, consultantId: "ghost" })).toEqual({
        ok: false,
        error: "Choose an existing user as the consultant.",
      })
      act("viewer")
      expect(await income.saveConsultantBudget(base)).toMatchObject({ ok: false })
      act("e1")
      expect(await income.saveConsultantBudget(base)).toMatchObject({ ok: false })

      const [t] =
        await owner`insert into targets (organisation_id, period_type, period_start, income_type, target_amount, currency) values ('00000000-0000-4000-8000-000000000001', 'month', '2026-02-01', 'hr_service', 100, 'INR') returning id`
      act("manager")
      expect(
        await income.saveTargetReasons({ id: String(t.id), shortfallReason: "Slow proposals", improvementSuggestion: "Weekly follow-up" }),
      ).toEqual({ ok: true, data: true })
      expect(await owner`select shortfall_reason, improvement_suggestion from targets where id = ${t.id}`).toEqual([
        { shortfall_reason: "Slow proposals", improvement_suggestion: "Weekly follow-up" },
      ])
      act("viewer")
      expect(await income.saveTargetReasons({ id: String(t.id), shortfallReason: "x", improvementSuggestion: "" })).toMatchObject({
        ok: false,
      })
    })
  })
}
