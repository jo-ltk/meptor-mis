import { describe, expect, it } from "vitest"
import { DEFAULT_LOOKUPS, DEFAULT_SOURCES, DEFAULT_STAGES } from "@/lib/config/defaults"
import { normaliseKey, type LeadType } from "@/lib/domain"
import { suggestMapping, templateColumns } from "@/lib/imports/fields"
import { kindOf, profileColumn } from "@/lib/imports/column-match"
import { validateRow, type StageInfo, type ValidationContext } from "@/lib/imports/validate"

let id = 0
const stages: StageInfo[] = (["candidate", "employer", "hr_service"] as LeadType[]).flatMap((t) => {
  let rank = 0
  return DEFAULT_STAGES[t].map((s) => ({
    id: ++id,
    leadType: t,
    key: s.key,
    label: s.label,
    rank: s.category === "open" || s.category === "won" ? ++rank : null,
    category: s.category,
    dateField: s.dateField ?? null,
    isActive: true,
  }))
})
const stageAliases = new Map<string, number>()
for (const t of ["candidate", "employer", "hr_service"] as LeadType[])
  for (const s of DEFAULT_STAGES[t])
    for (const a of s.aliases ?? [])
      stageAliases.set(`${t}|${normaliseKey(a)}`, stages.find((x) => x.leadType === t && x.key === s.key)!.id)
const sources = DEFAULT_SOURCES.map((s, i) => ({ id: i + 1, name: s.name, platform: s.platform }))
const sourceAliases = new Map<string, number>()
DEFAULT_SOURCES.forEach((s, i) => s.aliases.forEach((a) => sourceAliases.set(normaliseKey(a), i + 1)))

function ctx(): ValidationContext {
  return {
    dataType: "candidate",
    dateFormat: "DMY",
    defaultCurrency: null,
    currencies: ["INR", "AED", "USD", "SGD"],
    stages,
    stageAliases,
    sources,
    sourceAliases,
    lookups: DEFAULT_LOOKUPS,
    today: "2026-11-18",
    fyStartMonth: 4,
  }
}
const identity = (keys: string[]) => Object.fromEntries(keys.map((k) => [k, k]))

const phoneRow = (phone: unknown) =>
  validateRow(ctx(), identity(templateColumns("candidate")), {
    external_id: "C1",
    enquiry_date: "18/11/2026",
    candidate_name: "Asha",
    source: "Google",
    current_stage: "New Enquiry",
    phone,
  })

describe("candidate phone cells from real spreadsheets", () => {
  it.each([
    ["98410 72316 (WhatsApp)", "9841072316"],
    ["+91 98410 72316 / 98410 11223", "+919841072316"],
    ["00 91 98410 72316", "+919841072316"],
    ["9841072316.0", "9841072316"],
    ["\u200e+91 98410 72316", "+919841072316"],
  ])("keeps the number in %j", (cell, expected) => {
    const r = phoneRow(cell)
    expect(r.normalized.phone).toBe(expected)
  })

  it.each([["98410 72316 (WhatsApp)"], ["\u200e+91 98410 72316"], ["9841072316.0"]])("column with %j is detected as a phone column", (cell) => {
    expect(kindOf(cell)).toBe("phone")
  })

  it("a column of WhatsApp-labelled numbers profiles as phone", () => {
    const p = profileColumn(["98410 72316 (WhatsApp)", "98410 11223 (Mobile)", "98410 99887 (WhatsApp)"])
    expect(p.kind).toBe("phone")
  })
})

describe("a messy phone cell does not lose the candidate", () => {
  it("keeps the candidate with the number and warns, when a name sits next to the digits", () => {
    const r = phoneRow("98410 72316 Ravi")
    expect(r.issues.filter((i) => i.severity === "error")).toEqual([])
    expect(r.normalized.phone).toBe("9841072316")
    expect(r.issues.map((i) => i.code)).toContain("phone_extracted")
  })
  it("a 'Contact' column is the candidate phone", () => {
    expect(suggestMapping("candidate", ["Candidate name", "Contact"]).phone).toBe("Contact")
  })
  it("the Contact alias does not take the employer contact person", () => {
    expect(suggestMapping("employer", ["Company", "Contact"]).contact_person).toBe("Contact")
    expect(suggestMapping("employer", ["Company", "Contact"]).phone).toBeUndefined()
  })
})
