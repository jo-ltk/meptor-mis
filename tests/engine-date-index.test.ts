/** The date index of the reporting engine must return exactly what scanning every lead returned: same rows, same order. */
import { describe, expect, it } from "vitest"
import { inRange, type Range } from "@/lib/dates"
import type { EventSource, LeadType, Platform, StageCategory } from "@/lib/domain"
import { MisEngine, type LeadFilter, type RLead, type RStage } from "@/lib/reporting/engine"

let seed = 7
const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647
const pick = <T,>(list: readonly T[]): T => list[Math.floor(random() * list.length)]
const day = () => `2026-${pick(["09", "10", "11"])}-${pick(["01", "02", "09", "15", "28", "30"])}`
const TYPES: LeadType[] = ["candidate", "employer", "hr_service"]
const CATEGORIES: StageCategory[] = ["open", "open", "won", "lost"]
const stages: RStage[] = TYPES.flatMap((leadType, t) =>
  CATEGORIES.map((category, i) => ({
    id: t * 10 + i + 1, leadType, key: `s${i}`, label: `S${i}`, rank: category === "lost" ? null : i + 1, category, reportLabel: null, sortOrder: i, isActive: true,
  })),
)
const leads = Array.from({ length: 400 }, (_, i) => {
  const type = pick(TYPES)
  return { id: `l${i}`, type, name: `L${i}`, platform: pick<Platform>(["google", "meta", "other"] as Platform[]), sourceName: pick(["A", "B"]), enquiryDate: day(), stageId: 1 } as RLead
})
const events = leads.flatMap((l) =>
  Array.from({ length: pick([0, 1, 2, 4]) }, () => ({
    leadId: l.id,
    stageId: pick(stages.filter((s) => s.leadType === l.type)).id,
    source: pick<EventSource>(["confirmed", "observed", "baseline"]),
    date: day(),
    observedFrom: null,
  })),
)
const m = new MisEngine({
  stages, leads, events, income: [], payments: [], targets: [], fxRates: [], today: "2026-11-30", lastImportDate: null,
  settings: { baseCurrency: "INR", currencies: ["INR"], overdueIncludesOnHold: true, weekStartDay: 1, fyStartMonth: 4 },
} as unknown as ConstructorParameters<typeof MisEngine>[0])
const inner = m as unknown as { firstReach: Map<string, Map<number, string | null>>; datedEvents: Map<string, { date: string; stage: RStage; undone?: boolean }[]> }

const ranges: Range[] = [
  { from: "2026-09-01", to: "2026-11-30" },
  { from: "2026-10-02", to: "2026-10-15" },
  { from: "2026-10-03", to: "2026-10-08" },
  { from: "2026-11-30", to: "2026-11-30" },
  { from: "2027-01-01", to: "2027-01-31" },
]
const filters: LeadFilter[] = [{}, { type: "candidate" }, { platform: "google" }, { type: "employer", platform: "meta", pred: (l) => l.sourceName === "A" }]

describe("reporting date index", () => {
  it("gives the same leads in the same order as a scan", () => {
    const scan = (f: LeadFilter, keep: (l: RLead) => boolean) =>
      leads.filter((l) => (!f.type || l.type === f.type) && (!f.platform || l.platform === f.platform) && (!f.pred || f.pred(l)) && keep(l)).map((l) => l.id)
    const ids = (list: RLead[]) => list.map((l) => l.id)
    let found = 0
    for (const r of ranges)
      for (const f of filters) {
        expect(ids(m.enquiries(r, f))).toEqual(scan(f, (l) => inRange(l.enquiryDate, r)))
        for (const categories of [["won"], ["won", "lost"], ["open"]] as StageCategory[][]) {
          const want = scan(f, (l) => (inner.datedEvents.get(l.id) ?? []).some((e) => !e.undone && categories.includes(e.stage.category) && inRange(e.date, r)))
          expect(ids(m.entered(r, categories, f))).toEqual(want)
          found += want.length
        }
        for (const s of stages.filter((x) => x.rank)) {
          const want = scan({ ...f, type: s.leadType }, (l) => inRange(inner.firstReach.get(l.id)?.get(s.rank!) ?? null, r))
          expect(ids(m.reached(r, s, f))).toEqual(want)
          found += want.length
        }
      }
    expect(found).toBeGreaterThan(500)
  })
})
