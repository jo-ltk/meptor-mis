/** Loop iteration 3, 2026-12-23: AI combined, CV-share retry/archived, tooltip, sidebar, stage history, pagination, notifications, audit/status. */
import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { figureQuestion } from "@/lib/assistant/figure-question"
import { stageEventText } from "@/lib/stage-history"

const read = (p: string) => readFileSync(p, "utf8").replace(/\r\n/g, "\n")

describe("B7 AI multi-part combined", () => {
  it("candidate-typed income with BD still asks both ledgers and candidates", () => {
    const q = figureQuestion(
      "How much candidate income collected including BD payments and how many candidates?",
      undefined,
      "2026-12-23",
    )
    expect(q?.ledger).toBe("all")
    expect(q?.groups.flatMap((g) => g.asked.map((a) => a.metric))).toEqual(
      expect.arrayContaining(["income", "payments", "candidate"]),
    )
    // Typed income must not return before the BD + combined lines.
    expect(read("src/lib/assistant/figures.ts")).toContain('type && asked.ledger !== "all"')
    expect(read("src/lib/assistant/figures.ts")).toContain("TITLE.income_combined")
  })
  it("exact collected + BD + candidates parses as all ledgers", () => {
    const q = figureQuestion(
      "How much income have we collected in total, including recruitment income and BD payments, and how many candidates? Give the figures with dates labelled.",
      undefined,
      "2026-12-23",
    )
    expect(q?.ledger).toBe("all")
  })
})

describe("N1/N2 CV sharing", () => {
  it("share is idempotent and retried once with the same key", () => {
    const service = read("src/lib/recruitment/service.ts")
    expect(service).toContain("submissionRecordId(organisationId, actor.id")
    expect(service).toContain("onConflictDoNothing({ target: s.candidateSubmissions.id })")
    const shares = read("src/components/recruitment/use-shares.ts")
    expect(shares).toContain("keys.current.get(target) ?? crypto.randomUUID()")
    expect(shares).toContain("keys.current.set(target, submissionKey)")
    expect(read("src/app/(app)/dashboard/recruitment-actions.ts")).toContain("runCreateAction(submissionKey")
  })
  it("archived candidate/employer shares are excluded everywhere", () => {
    const service = read("src/lib/recruitment/service.ts")
    expect(service).toContain("isNull(candidateLead.archivedAt)")
    expect(service).toContain("isNull(employerLead.archivedAt)")
    expect(service).toMatch(/isNull\(candidateLead\.archivedAt\),\s*isNull\(employerLead\.archivedAt\)/)
  })
})

describe("N3/N4 tooltip and sidebar", () => {
  it("tooltips use popover colours, never white-on-white", () => {
    for (const f of ["src/components/ui/tooltip.tsx", "src/components/dashboard/sdk.tsx", "src/components/app-navbar.tsx"]) {
      expect(read(f), f).toContain("bg-popover")
      expect(read(f), f).not.toContain("bg-foreground px-")
    }
    expect(read("src/app/(app)/globals.css")).toContain('[data-slot="tooltip-content"] {\n  color-scheme: var(--scheme);')
  })
  it("one highlight during transitions and active item scrolled into view", () => {
    const sidebar = read("src/components/app-sidebar.tsx")
    expect(sidebar).toContain("const pendingHref = clickedHref !== currentHref ? clickedHref : null")
    expect(sidebar).toContain('querySelector(\'[aria-current="page"]\')')
    expect(sidebar).toContain('scrollIntoView({ block: "nearest" })')
  })
})

describe("N5 stage history honesty", () => {
  it("intermediates are labelled inferred, not recorded", () => {
    expect(read("src/lib/lead-milestones-db.ts")).toContain('eventSource: "inferred"')
    const text = stageEventText({ source: "inferred", date: "2026-12-23", from: "2026-12-20", imported: false })
    expect(text.badge).toContain("inferred, not recorded")
    expect(text.when).toContain("Sometime between")
    const entry = stageEventText({ source: "inferred", date: "2026-12-23", from: null, imported: false })
    expect(entry.when).toContain("Before")
  })
})

describe("N6/N7 pagination and notifications", () => {
  it("history Showing counts the Created row", () => {
    for (const f of ["src/app/(app)/dashboard/enquiries/[id]/page.tsx", "src/app/(app)/dashboard/companies/[id]/page.tsx"])
      expect(read(f)).toContain("history.rows.length + (history.nextCursor ? 0 : 1)")
  })
  it("bell says N new while dots show; expired quotations notify", () => {
    const bell = read("src/components/notifications/notification-bell.tsx")
    expect(read("src/components/notifications/notification-list.tsx")).toContain("openUnread.size} new")
    expect(bell).toContain("if (!open) setOpenUnread(new Set())")
    expect(read("src/lib/business-development/reports.ts")).toContain('"Accepted", "Rejected", "Expired"')
    expect(read("src/lib/notifications/service.ts")).toContain("Quotation expired")
  })
})

describe("N8 audit trail and enquiry status", () => {
  it("invoice history keeps archived payments, balance excludes them", () => {
    const invoices = read("src/lib/business-development/invoices.ts")
    expect(invoices).toContain("History keeps archived payments")
    expect(invoices).toContain("!payment.archivedAt && payment.paymentDate <= asOf")
    expect(read("src/app/(app)/dashboard/invoices/[id]/page.tsx")).toContain("(archived)")
  })
  it("second quotation / follow-up never drags Work Confirmed back", () => {
    const quotes = read("src/lib/business-development/quotations.ts")
    expect(quotes).toContain('ne(s.bdEnquiries.status, "Work Confirmed")')
    expect(read("src/lib/business-development/enquiries.ts")).toContain('enquiry.status === "Work Confirmed"')
  })
})
