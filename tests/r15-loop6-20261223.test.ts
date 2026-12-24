import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { phoneProblem } from "@/lib/phone"

const read = (p: string) => readFileSync(p, "utf8")

describe("loop 6 minor fixes", () => {
  it("rejects placeholder phone numbers, keeps real ones", () => {
    for (const bad of ["9000000999", "9999999999", "+91 9000000999", "1234567890"])
      expect(phoneProblem(bad)).toMatch(/valid phone number/)
    for (const ok of ["98111 22233", "+91 98470 43210", "0484-2345678", "+44 7700 900123"])
      expect(phoneProblem(ok)).toBeNull()
  })

  it("select value truncates with ellipsis instead of hard-clipping under the chevron", () => {
    const select = read("src/components/ui/select.tsx")
    expect(select).toContain('"block min-w-0 flex-1 truncate text-left"')
    expect(select).toContain("max-w-full min-w-0")
    expect(select).toContain("size-4 shrink-0")
  })

  it("sidebar Follow-ups carries an overdue/due-today badge", () => {
    expect(read("src/components/app-sidebar.tsx")).toContain("SidebarMenuBadge")
    expect(read("src/components/app-sidebar.tsx")).toContain('item.href === "/dashboard/follow-ups" && followUpCount > 0')
    expect(read("src/lib/follow-up-badge.ts")).toContain("pendingFollowUpCount(day)")
    expect(read("src/app/(app)/dashboard/layout.tsx")).toContain("followUpBadgeCount(user)")
  })

  it("rejected/archived leads close pending CV shares; archived shares stay visible labelled", () => {
    const service = read("src/lib/recruitment/service.ts")
    expect(service).toContain("closePendingSubmissions")
    expect(service).toContain("candidateArchived")
    const actions = read("src/app/(app)/dashboard/leads-actions.ts")
    expect(actions).toContain('closePendingSubmissions(tx, orgId, p.id, p.leadType, "rejected")')
    expect(actions).toContain('"withdrawn")')
    expect(read("src/app/(app)/dashboard/recruitment-panel.tsx")).toContain("Archived {x.candidateArchived")
  })
})
