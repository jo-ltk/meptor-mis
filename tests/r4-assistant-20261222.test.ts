/** R4-07 (22 Dec 2026): 4 candidate enquiries exist, 2 of them dated today. The assistant answered "2" for the total. */
import { PGlite } from "@electric-sql/pglite"
import { drizzle } from "drizzle-orm/pglite"
import { and, eq } from "drizzle-orm"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))

import { setDbForTests, type Db } from "@/db"
import { ensureDefaults, runMigrations } from "@/db/bootstrap"
import * as s from "@/db/schema"
import { finalPlan, heuristicPlan, isDeterministicCountQuestion, reconcileCountPlan } from "@/lib/assistant/planner"
import { retrieve, stageLabels } from "@/lib/assistant/retrieve"
import type { Plan } from "@/lib/assistant/schema"
import { loadEngine } from "@/lib/reporting/load"
import { ensureTestOrganisation, TEST_ORG_ID } from "./helpers/tenant-fixture"

const TODAY = "2026-12-22"
let client: PGlite
let db: Db

beforeAll(async () => {
  client = new PGlite()
  db = drizzle({ client, schema: s }) as unknown as Db
  setDbForTests(db)
  await runMigrations(db, "pglite")
  await ensureDefaults(db)
  await ensureTestOrganisation(db)
  const stage = async (type: string) =>
    (
      await db
        .select()
        .from(s.stageDefinitions)
        .where(and(eq(s.stageDefinitions.leadType, type), eq(s.stageDefinitions.rank, 1)))
    )[0].id
  const candidate = await stage("candidate")
  const employer = await stage("employer")
  await db.insert(s.leads).values([
    ...[TODAY, TODAY, "2026-12-03", "2026-10-10"].map((enquiryDate, i) => ({
      organisationId: TEST_ORG_ID,
      leadType: "candidate",
      name: `Candidate ${i}`,
      stageId: candidate,
      enquiryDate,
      platform: i === 0 ? "google" : "other",
    })),
    { organisationId: TEST_ORG_ID, leadType: "employer", name: "Employer", stageId: employer, enquiryDate: TODAY, platform: "other" },
  ])
})
afterAll(async () => {
  setDbForTests(undefined)
  await client.close()
})

/** The route's own steps after the model has (or has not) returned a plan. */
async function ask(question: string, model?: Plan) {
  const engine = await loadEngine(db, { today: TODAY })
  const plan = finalPlan(
    question,
    (model ?? heuristicPlan([{ role: "user", content: question }], stageLabels(engine))),
    TODAY,
  )
  const result = await retrieve(db, engine, plan)
  return { answer: result.summary, facts: result.facts, verbatim: isDeterministicCountQuestion(question, plan) }
}

const TOTAL = "4 candidate enquiries in total (any enquiry date). 2 dated today (22/12/2026). 4 in the financial year to date, as on the dashboard for that period."
const FOR_TODAY = "2 candidate enquiries dated today (22/12/2026). 4 in total (any enquiry date)."
/** Plans a model has been seen to return, or plausibly returns, for these questions. */
const MODEL_PLANS: Plan[] = [
  { intent: "pipeline", leadType: "candidate" },
  { intent: "pipeline", leadType: "candidate", stage: "New Enquiry", period: "this_month" },
  { intent: "list", leadType: "candidate", from: TODAY, to: TODAY },
  { intent: "bd", bdKind: "enquiry" },
  { intent: "overview", period: "this_month" },
  { intent: "find", search: "candidate enquiries" },
]

describe("R4-07 counts state the scope that was asked", () => {
  it.each([
    "How many candidate enquiries in total?",
    "how many candidates are there",
    "Total number of candidate enquiries",
    "count of all candidates",
  ])("%s", async (question) => {
    for (const plan of [undefined, ...MODEL_PLANS]) {
      const r = await ask(question, plan)
      expect(r.answer, JSON.stringify(plan)).toBe(TOTAL)
      expect(r.verbatim).toBe(true)
      expect(r.facts.counts).toMatchObject({ totalAnyEnquiryDate: 4, datedToday: 2, datedThisMonth: 3 })
    }
  })
  it.each(["How many candidate enquiries today?", "How many candidates did we get today?", "total candidate enquiries today"])(
    "%s",
    async (question) => {
      for (const plan of [undefined, ...MODEL_PLANS]) expect((await ask(question, plan)).answer, JSON.stringify(plan)).toBe(FOR_TODAY)
    },
  )
  it("names a longer period, a source and every lead type", async () => {
    expect((await ask("How many candidate enquiries this month?")).answer).toMatch(/^3 candidate enquiries dated in .*4 in total/)
    expect((await ask("How many candidates from Google in total?")).answer).toMatch(/^1 candidate enquiry from Google in total/)
    expect((await ask("How many leads in total?")).answer).toMatch(/^5 lead enquiries in total.*3 dated today/)
    expect((await ask("How many employers today?")).answer).toMatch(/^1 employer enquiry dated today/)
  })
  it("keeps what the question does name, and leaves other questions alone", () => {
    const placed: Plan = { intent: "list", leadType: "candidate", stage: "Joined" }
    expect(reconcileCountPlan("How many candidates were placed?", placed).stage).toBe("Joined")
    const novemberDates = { from: "2026-11-01", to: "2026-11-30" }
    expect(
      reconcileCountPlan("How many candidates in November?", { intent: "pipeline", leadType: "candidate", ...novemberDates }),
    ).toMatchObject(novemberDates)
    const bd: Plan = { intent: "bd", bdKind: "enquiry" }
    expect(reconcileCountPlan("How many BD company enquiries?", bd)).toEqual(bd)
    const find: Plan = { intent: "find", search: "Asha" }
    expect(reconcileCountPlan("Find candidate Asha", find)).toEqual(find)
  })
})
