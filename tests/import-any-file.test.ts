/** "Upload any Excel": finding headings, dates and sections, and what the AI may and may not decide. */
import { describe, expect, it, vi } from "vitest"
import { complete, FREE_IMPORT_MODELS, IMPORT_MAX_PRICE, importModels } from "@/lib/assistant/openrouter"
import { DATA_TYPES } from "@/lib/domain"
import { understandSheet } from "@/lib/imports/column-match"
import { detectSection } from "@/lib/imports/detect"
import { FIELDS, suggestMapping } from "@/lib/imports/fields"
import { inferDateFormat, parseCsv, sheetFromMatrix } from "@/lib/imports/parse"

const csv = (text: string) => parseCsv(new TextEncoder().encode(text))[0]
const detect = (headers: string[], name = "Sheet1", start: "candidate" | "employer" = "candidate") =>
  detectSection({ name, headers }, DATA_TYPES, start)

describe("finding the list in a sheet", () => {
  it("skips a title row, even one that fills two cells", () => {
    const sh = csv("Candidate list,December 2026\n\nName,Phone,Position\nFay,9847000006,Nurse")
    expect(sh.headers).toEqual(["Name", "Phone", "Position"])
    expect(sh.rows).toEqual([{ rowNumber: 4, values: { Name: "Fay", Phone: "9847000006", Position: "Nurse" } }])
  })
  it("reads a list without headings from its first row", () => {
    const sh = csv("Asha,9847000001,Nurse\nBinu,9847000002,Driver")
    expect(sh.headers).toEqual(["Column 1", "Column 2", "Column 3"])
    expect(sh.rows).toHaveLength(2)
  })
  it("keeps a column without a heading, and drops repeated headings and empty numbered rows", () => {
    const sh = csv("Sl No,Name,Phone\n1,Asha,9847000001,call after 5\nSl No,Name,Phone\n2,,\n3,Binu,9847000002")
    expect(sh.rows.map((r) => r.values.Name)).toEqual(["Asha", "Binu"])
    expect(sh.rows[0].values["Column 4"]).toBe("call after 5")
  })
  it("ordinary unknown headings are still the heading row", () => {
    expect(
      sheetFromMatrix(
        "x",
        [
          { rowNumber: 1, cells: ["Foo", "Bar"] },
          { rowNumber: 2, cells: ["1", "2"] },
        ],
        10,
      ).headers,
    ).toEqual(["Foo", "Bar"])
  })
})

describe("typed dates", () => {
  const rows = (...d: string[]) => d.map((v, i) => ({ rowNumber: i + 2, values: { Date: v } }))
  it("takes the order from the dates that can only be read one way", () => {
    expect(inferDateFormat(rows("03/04/2026", "11/18/2026"))).toEqual({ dateFormat: "MDY", sure: true })
    expect(inferDateFormat(rows("03/04/2026", "18/11/2026"))).toEqual({ dateFormat: "DMY", sure: true })
  })
  it("says so when it is a guess", () => {
    expect(inferDateFormat(rows("03/04/2026"))).toEqual({ dateFormat: "DMY", sure: false })
    expect(inferDateFormat(rows("2026-04-03"))).toEqual({ dateFormat: "DMY", sure: true })
  })
})

describe("choosing the section", () => {
  it.each([
    [["Name", "WhatsApp No", "Post applied for", "Native place"], "Sheet1", "candidate"],
    [["Company", "Contact", "Phone", "No of vacancies"], "Sheet1", "employer"],
    [["Client Name", "Contact Person", "Phone", "Requirement"], "Sheet1", "bd_enquiry"],
    [["Company", "Phone", "Type of HR service"], "Sheet1", "hr_service"],
    [["Company", "Phone"], "BD December", "bd_enquiry"],
    [["Record ID", "Income type", "Amount", "Paid on", "Amount received"], "Sheet1", "income"],
  ])("%j on %s → %s", (headers, name, type) => expect(detect(headers, name)).toBe(type))

  it("does not guess on a tie or on headings it does not know, unless the page it was opened from settles it", () => {
    expect(detect(["Company", "Phone"])).toBeNull()
    expect(detect(["Company", "Phone"], "Sheet1", "employer")).toBe("employer")
    expect(detect(["Foo", "Bar"])).toBeNull()
  })
  it("never picks a section the user may not import into", () => {
    const allowed = DATA_TYPES.filter((t) => t !== "bd_enquiry")
    expect(detectSection({ name: "BD", headers: ["Client Name", "Phone", "Requirement"] }, allowed, "candidate")).not.toBe("bd_enquiry")
  })
  it("the client's four columns need no question and no AI", () => {
    const headers = ["Name", "Contact Number", "Position", "Location"]
    expect(Object.keys(suggestMapping("candidate", headers)).sort()).toEqual(["candidate_name", "job_role", "location", "phone"])
  })
})

describe("understandSheet (AI)", () => {
  const sections = (["candidate", "bd_enquiry"] as const).map((t) => ({ key: t, description: t, fields: FIELDS[t] }))
  const input = {
    sheetName: "list 2",
    headers: ["Party", "Ph.", "Wants"],
    rows: [["Secret Ltd", "9847000001", "Website for shop"]],
    sections,
  }
  const reply = (o: unknown) => async () => JSON.stringify(o)
  const columns = [
    { c: 0, field: "company_name", confidence: 0.9 },
    { c: 2, field: "description", confidence: 0.9 },
  ]
  it("returns the section and its columns", async () => {
    expect(await understandSheet(input, reply({ section: "bd_enquiry", confidence: 0.9, columns }))).toEqual({
      section: "bd_enquiry",
      mapping: { company_name: "Party", description: "Wants" },
    })
  })
  it("ignores fields of another section, unknown sections, low confidence and failures", async () => {
    expect((await understandSheet(input, reply({ section: "candidate", confidence: 0.9, columns })))?.mapping).toEqual({})
    expect(await understandSheet(input, reply({ section: "users", confidence: 1, columns }))).toBeNull()
    expect(await understandSheet(input, reply({ section: "bd_enquiry", confidence: 0.4, columns }))).toBeNull()
    expect(await understandSheet(input, async () => Promise.reject(new Error("down")))).toBeNull()
    expect(await understandSheet(input, () => new Promise(() => {}), 10)).toBeNull()
  })
  it("never sends names, numbers or free text", async () => {
    let sent = ""
    await understandSheet(input, async (p) => ((sent = p.user), "{}"))
    expect(sent).not.toMatch(/Secret|9847000001|Website/)
  })
})

describe("the import model", () => {
  it("is the paid one the owner chose, with free models behind it; a free one can be set instead", () => {
    expect(importModels({})).toEqual(["deepseek/deepseek-v4.1-flash-1214:tee", ...FREE_IMPORT_MODELS])
    expect(importModels({ OPENROUTER_IMPORT_MODEL: "openrouter/free" })).toEqual(["openrouter/free", FREE_IMPORT_MODELS[0]])
  })
  it("may cost money only in its own requests, up to the cap; everything else keeps the $0 cap", async () => {
    vi.stubEnv("OPENROUTER_API_KEY", "test-key")
    const bodies: { provider: { max_price: unknown } }[] = []
    vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)))
      return Response.json({ model: "x/y:free", choices: [{ message: { content: "{}" } }] })
    })
    try {
      await complete([{ role: "user", content: "x" }], { models: importModels({}), maxPrice: IMPORT_MAX_PRICE })
      await complete([{ role: "user", content: "x" }])
    } finally {
      vi.unstubAllGlobals()
      vi.unstubAllEnvs()
    }
    expect(bodies.map((b) => b.provider.max_price)).toEqual([IMPORT_MAX_PRICE, { prompt: 0, completion: 0, request: 0 }])
  })
})
