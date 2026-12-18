/** Offline help guide: the knowledge base is valid and real questions find the right guide without any AI. */
import { describe, expect, it } from "vitest"
import {
  answerFromKnowledge,
  formatKnowledgeAnswer,
  KNOWLEDGE,
  knowledgeContext,
  linksForRole,
  questionKind,
  rankGuides,
} from "@/lib/assistant/knowledge"
import { isApprovedHref } from "@/lib/assistant/links"
import { heuristicPlan } from "@/lib/assistant/planner"
import { PERMISSIONS } from "@/lib/permissions"

describe("knowledge base file", () => {
  it("has unique ids, approved links and known permissions", () => {
    const ids = KNOWLEDGE.map((e) => e.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const e of KNOWLEDGE) {
      expect(e.title && e.answer && e.questions.length && e.keywords.length, e.id).toBeTruthy()
      for (const l of e.links ?? []) expect(isApprovedHref(l.href), `${e.id} ${l.href}`).toBe(true)
      if (e.permission) expect(PERMISSIONS, e.id).toContain(e.permission)
      expect(e.answer, e.id).not.toMatch(/https?:\/\//)
    }
  })

  it("every example question finds its own guide first", () => {
    for (const e of KNOWLEDGE) for (const q of e.questions) expect(rankGuides(q)[0]?.entry.id, q).toBe(e.id)
  })
})

describe("answering how-to questions offline", () => {
  const cases: [string, string][] = [
    ["how can I add an employee", "add-user"],
    ["How do i create a login for my new staff?", "add-user"],
    ["steps to add new user", "add-user"],
    ["how to upload excel sheet", "excel-import"],
    ["how do I add a new candidate", "add-candidate"],
    ["How can I record a payment from a client?", "record-payment"],
    ["how to raise an invoice", "issue-invoice"],
    ["I forgot my password", "reset-password"],
    ["how do i set the monthly target", "set-target"],
    ["how to download the weekly report as pdf", "export"],
    ["what is a work order", "bd-flow"],
    ["how do I undo an import", "import-history"],
    ["how can I add a company", "add-company"],
  ]
  for (const [q, id] of cases)
    it(`"${q}" → ${id}`, () => {
      expect(answerFromKnowledge(q)?.entry.id).toBe(id)
    })

  it("a vague follow-up uses the previous question", () => {
    expect(answerFromKnowledge("give me the step by step so i can do it", "how can I add an employee")?.entry.id).toBe("add-user")
  })

  it("leaves data questions and unrelated questions alone", () => {
    for (const q of [
      "How many candidates joined this month?",
      "Find John Mathew",
      "Show this month's collected income",
      "how do I bake a cake",
      "what is the capital of France",
    ])
      expect(answerFromKnowledge(q), q).toBeNull()
  })

  it("classifies question kinds", () => {
    expect(questionKind("How do I add a user?")).toBe("how_to")
    expect(questionKind("How many candidates joined last month?")).toBe("data")
    expect(questionKind("What is a quotation?")).toBe("concept")
  })

  it("adds a role note and hides links the role cannot open", () => {
    const a = answerFromKnowledge("how do I add an employee")!
    expect(formatKnowledgeAnswer(a, "viewer")).toMatch(/your role cannot do this/)
    expect(formatKnowledgeAnswer(a, "admin")).not.toMatch(/your role cannot/)
    expect(linksForRole(a.entry.links, "viewer")).toEqual([])
    expect(linksForRole(a.entry.links, "admin").map((l) => l.href)).toEqual(["/dashboard/admin/users"])
  })

  it("gives the model the closest guides as context", () => {
    expect(knowledgeContext("explain the quotation and invoice process").map((e) => e.id)).toContain("bd-flow")
  })

  it("offline planner routes how-to questions to help instead of a name search", () => {
    expect(heuristicPlan([{ role: "user", content: "how do I bake a cake" }], {}).intent).toBe("help")
  })
})
