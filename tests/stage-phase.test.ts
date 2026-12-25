import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { BdStatus } from "@/components/business-development/bd-list"
import { StageBadge, stagePhase, STEP_PHASE } from "@/components/sdk/stage-badge"
import { DEFAULT_STAGES } from "@/lib/config/defaults"
import { CANDIDATE_STEP_LABEL, CANDIDATE_STEPS } from "@/lib/recruitment/vacancy-view"

describe("one colour per phase", () => {
  it("gives a candidate stage the colour of its column on the vacancy board", () => {
    for (const step of CANDIDATE_STEPS)
      expect(stagePhase(CANDIDATE_STEP_LABEL[step], step === "joined" ? "won" : "open"), step).toBe(STEP_PHASE[step])
    expect(stagePhase("Rejected", "lost")).toBe(STEP_PHASE.out)
  })

  it("says the same with and without the category, for every default stage", () => {
    for (const stage of Object.values(DEFAULT_STAGES).flat())
      expect(stagePhase(stage.label), stage.label).toBe(stagePhase(stage.label, stage.category))
  })

  it("never goes back on the way to the last stage", () => {
    const order = ["start", "sent", "doing", "nearly", "done"]
    for (const type of ["candidate", "employer"] as const) {
      const way = DEFAULT_STAGES[type]
        .filter((x) => x.category === "open" || x.category === "won")
        .map((x) => order.indexOf(stagePhase(x.label, x.category)))
      expect(way, type).toEqual([...way].sort((a, b) => a - b))
    }
  })

  it("uses the same colours in Business Development and keeps red for what is late", () => {
    const html = (status: string) => renderToStaticMarkup(createElement(BdStatus, { status }))
    expect(html("Sent")).toContain("phase-sent")
    expect(html("In Progress")).toContain("phase-doing")
    expect(html("Rejected")).toContain("phase-stopped")
    expect(html("Paid")).toContain("phase-done")
    expect(html("Overdue")).toContain("text-destructive")
    expect(renderToStaticMarkup(createElement(StageBadge, { label: "Rejected", category: "lost" }))).not.toContain("text-destructive")
  })
})
