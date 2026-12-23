import { describe, expect, it, vi } from "vitest"
import { FIELDS, suggestMapping } from "@/lib/imports/fields"
import { matchColumns, type MatchInput } from "@/lib/imports/column-match"

const fields = FIELDS.candidate
const input = (over: Partial<MatchInput> = {}): MatchInput => ({
  headers: ["Name", "Mob No", "Current City", "Designation", "Candidate Status"],
  rows: [
    ["Test One", "91 9000000001", "Kochi", "HR", ""],
    ["Test Two", "90000 00002,", "Calicut", "HR", ""],
    ["Test Three", "9000000003", "Kochi", "HR", ""],
    ["Test Four", "9000000004", "Calicut", "HR", ""],
  ],
  fields,
  base: { candidate_name: "Name" },
  ...over,
})
const reply = (columns: unknown[]) => vi.fn(async () => JSON.stringify({ columns }))
const col = (c: number, field: string, confidence = 0.9) => ({ c, field, confidence })
const base = { candidate_name: "Name" }
// Phone-shaped column is matched by value shape even if the model reply is unusable.
const baseWithPhone = { ...base, phone: "Mob No" }

describe("matchColumns", () => {
  it("maps unfamiliar headers", async () => {
    const ask = reply([col(1, "phone"), col(2, "location"), col(3, "job_role"), col(4, "current_stage")])
    const res = await matchColumns(input(), ask)
    expect(res.mapping).toEqual({
      ...base,
      phone: "Mob No",
      location: "Current City",
      job_role: "Designation",
      current_stage: "Candidate Status",
    })
    expect(res.matched).toBe(4)
    expect(ask).toHaveBeenCalledTimes(1)
  })

  it("makes no request when everything already matched", async () => {
    const ask = reply([])
    const headers = ["Name", "phone_number", "Place", "Position", "lead_status"]
    const suggested = suggestMapping("candidate", headers)
    expect(suggested).toEqual({
      candidate_name: "Name",
      phone: "phone_number",
      location: "Place",
      job_role: "Position",
      current_stage: "lead_status",
    })
    await matchColumns(input({ headers, base: suggested }), ask)
    expect(ask).not.toHaveBeenCalled()
  })

  it("common messy headers match deterministically with no model call", () => {
    const suggested = suggestMapping("candidate", ["Name", "Mob No", "Current City", "Designation", "Candidate Status"])
    expect(suggested).toEqual({
      candidate_name: "Name",
      phone: "Mob No",
      location: "Current City",
      job_role: "Designation",
      current_stage: "Candidate Status",
    })
  })

  it("does not send names or phone numbers", async () => {
    let sent = ""
    await matchColumns(input(), async (p) => {
      sent = p.user
      return "{}"
    })
    expect(sent).not.toMatch(/Test One|9000000001|00002/)
    expect(sent).toContain("HR") // repetitive category value is allowed
  })

  it.each([
    ["unknown key", [col(1, "made_up")]],
    ["exact match override", [col(1, "candidate_name", 1), col(0, "phone", 1)]],
    ["low confidence", [col(1, "phone", 0.5)]],
    ["wrong value shape", [col(2, "phone", 1)]],
  ])("rejects %s", async (_name, columns) => {
    expect((await matchColumns(input(), reply(columns))).mapping).toEqual(baseWithPhone)
  })

  it("gives a contested field to the higher confidence", async () => {
    const ask = reply([col(2, "location", 0.8), col(3, "location", 0.95)])
    expect((await matchColumns(input(), ask)).mapping.location).toBe("Designation")
  })

  it("falls back on errors, bad JSON and timeout", async () => {
    const asks = [
      async () => {
        throw new Error("down")
      },
      async () => "not json",
      () => new Promise<string>(() => {}),
    ]
    for (const ask of asks) expect((await matchColumns(input(), ask, 10)).mapping).toEqual(baseWithPhone)
  })
})
