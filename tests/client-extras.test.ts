import { describe, expect, it } from "vitest"
import { answerFromKnowledge, KNOWLEDGE, knowledgeTopics, knowledgeVisible, linksForRole } from "@/lib/assistant/knowledge"
import { isApprovedHref } from "@/lib/assistant/links"
import { parseAdsFilter } from "@/lib/reporting/client"

describe("Paid Ads filter value", () => {
  it("accepts only google or meta", () => {
    expect(parseAdsFilter("google")).toBe("google")
    expect(parseAdsFilter("meta")).toBe("meta")
    for (const v of [undefined, null, "", "both", "GOOGLE", "other"]) expect(parseAdsFilter(v)).toBeNull()
  })
})

describe("assistant in the recruitment profile", () => {
  const bd = { id: "create-quotation", category: "Business Development" }
  it("hides the Business Development guides and links, keeps the rest", () => {
    expect(knowledgeVisible(bd, "recruitment")).toBe(false)
    expect(knowledgeVisible({ id: "bd-flow", category: "Concepts" }, "recruitment")).toBe(false)
    expect(knowledgeVisible({ id: "income", category: "Finance" }, "recruitment")).toBe(true)
    expect(knowledgeVisible(bd, "full")).toBe(true)
    const links = [
      { label: "Quotations", href: "/dashboard/quotations" },
      { label: "Income", href: "/dashboard/income" },
    ]
    expect(linksForRole(links, "admin", "recruitment").map((l) => l.href)).toEqual(["/dashboard/income"])
    expect(linksForRole(links, "admin", "full").map((l) => l.href)).toEqual(["/dashboard/quotations", "/dashboard/income"])
  })
  it("answers, topics and link checks follow the profile, also in the browser", () => {
    const entry = KNOWLEDGE.find((e) => e.category === "Business Development")!
    const question = entry.questions[0]
    expect(answerFromKnowledge(question)?.entry.id).toBe(entry.id)
    expect(answerFromKnowledge(question, undefined, "recruitment")?.entry.category).not.toBe("Business Development")
    const hidden = new Set(KNOWLEDGE.filter((e) => !knowledgeVisible(e, "recruitment")).map((e) => e.title))
    expect(knowledgeTopics(500, "recruitment").filter((t) => hidden.has(t))).toEqual([])
    expect(isApprovedHref("/dashboard/quotations")).toBe(true)
    expect(isApprovedHref("/dashboard/quotations", "recruitment")).toBe(false)
  })
  it("leaves the full guide untouched when the profile is not set", () => {
    expect(KNOWLEDGE.some((e) => e.category === "Business Development")).toBe(true)
  })
})
