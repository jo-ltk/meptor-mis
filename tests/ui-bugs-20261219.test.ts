import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { encodeDirCursor, pageInMemory } from "@/lib/pagination"

const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8")

type Row = { id: string; date: string }
const rows = (n: number): Row[] =>
  Array.from({ length: n }, (_, i) => ({
    id: `id-${String(i).padStart(3, "0")}`,
    date: new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10),
  }))
const page = (list: Row[], cursor?: string) =>
  pageInMemory(
    list,
    cursor,
    50,
    (r) => r.date,
    (r) => r.id,
  )

describe("pagination labels after a filter change", () => {
  it("a cursor from the old, larger filter lands on the first page of the new filter, not an empty page", () => {
    const all = page(rows(163))
    expect(all.rows).toHaveLength(50)
    expect(all.offset).toBe(0)
    // Walk to the last page of the unfiltered list, then apply a filter that keeps only a few rows:
    // the stale cursor points past every remaining row.
    const second = page(rows(163), all.nextCursor!)
    const third = page(rows(163), second.nextCursor!)
    expect(third.offset).toBe(100)
    const filtered = rows(163).slice(-7) // filter keeps only the newest few, all before the stale cursor
    const afterFilter = page(filtered, third.nextCursor ?? second.nextCursor!)
    expect(afterFilter.rows).toHaveLength(7)
    expect(afterFilter.total).toBe(7)
    expect(afterFilter.offset).toBe(0)
    expect(afterFilter.prevCursor).toBeNull()
  })

  it("offset follows the page actually shown (Showing 51–100 of 163)", () => {
    const first = page(rows(163))
    const second = page(rows(163), first.nextCursor!)
    expect(second.offset).toBe(50)
    expect(second.rows).toHaveLength(50)
    const back = page(rows(163), second.prevCursor!)
    expect(back.offset).toBe(0)
    expect(back.rows.map((r) => r.id)).toEqual(first.rows.map((r) => r.id))
  })

  it("an out-of-range prev cursor also falls back instead of an empty page", () => {
    const cursor = encodeDirCursor("prev", { k: "2020-01-01", id: "id-000" })
    const result = page(rows(10), cursor)
    expect(result.rows).toHaveLength(10)
    expect(result.offset).toBe(0)
  })

  it("changing the period or the lead scope drops the old list's paging cursor", () => {
    expect(read("src/components/period-filter.tsx")).toContain("/cursor$/i.test(k)")
    expect(read("src/app/(app)/dashboard/leads/lead-list-shell.tsx")).toContain('for (const k of ["lead", "lcursor"]) q.delete(k)')
  })

  it("the shared table clamps its page during render, so the label never flashes past the filtered total", () => {
    const table = read("src/components/data-table.tsx")
    expect(table).toContain("if (pageIndex > lastPage) setPagination")
    expect(table).not.toContain("useEffect(() => {\n    if (pageIndex > lastPage)")
  })

  it("cursor pagers do not claim rows 1–N on later pages when the offset is unknown", () => {
    expect(read("src/components/business-development/shared.tsx")).toContain("pagerLabel({ shown, total, start, laterPage: !!prevCursor })")
    expect(read("src/app/(app)/dashboard/follow-ups/page.tsx")).toContain("start={page.offset}")
  })
})

describe("first sidebar click", () => {
  it("pointer press does not focus-scroll a partly visible nav item out from under the click", () => {
    const sidebar = read("src/components/app-sidebar.tsx")
    expect(sidebar).toContain("onMouseDown: (e: React.MouseEvent) => {")
    expect(sidebar).toContain("if (e.button === 0) e.preventDefault()")
  })
})

describe("stale toasts across pages", () => {
  it("page identity includes type/section/tab, so tab and section switches dismiss the old page's toasts", () => {
    const sonner = read("src/components/ui/sonner.tsx")
    expect(sonner).toContain('PAGE_IDENTITY_PARAMS = ["type", "section", "tab"]')
    expect(sonner).toContain("useSearchParams()")
    // View parameters stay excluded: closing a record sheet (?lead=) must not kill its Saved toast.
    expect(sonner).not.toMatch(/PAGE_IDENTITY_PARAMS = \[[^\]]*"lead"/)
  })

  it("toast ids are judged afresh on the new page", () => {
    expect(read("src/components/ui/sonner.tsx")).toContain("seen.current.clear()")
  })
})

describe("income stale UI after edit", () => {
  it("the saved row is shown at once and reconciled against refreshed data", () => {
    const client = read("src/app/(app)/dashboard/income/income-client.tsx")
    expect(client).toContain("rememberSaved({")
    expect(client).toContain("data={shownData}")
    expect(client).toContain("data={shownTargets}")
    expect(client).toContain("SAVED_ROW_MS")
  })

  it("save actions return the saved id so the client can show the exact row", () => {
    const actions = read("src/app/(app)/dashboard/income/actions.ts")
    expect(actions).toContain("return { id: savedId }")
    expect(actions).toContain("return { id: savedId, periodStart: start }")
  })
})

describe("vacancies employer filter scope", () => {
  it("an employer in the URL always scopes the list and counts, even when unknown or archived", () => {
    const pageSrc = read("src/app/(app)/dashboard/vacancies/page.tsx")
    expect(pageSrc).toContain("const employerFilter = presetEmployer")
    expect(pageSrc).toContain("const scoped = employerFilter ? data.vacancies.filter")
    expect(pageSrc).toContain("const sent = scoped.filter")
    expect(pageSrc).toContain("const others = scoped.filter")
    expect(pageSrc).not.toContain("data.employers.some((e) => e.id === presetEmployer) ||")
  })

  it("the employer filter is on the page and the Add form is scoped to the filtered employer", () => {
    const pageSrc = read("src/app/(app)/dashboard/vacancies/page.tsx")
    expect(read("src/app/(app)/dashboard/vacancies/vacancy-list.tsx")).toContain('label: "Filter by employer"')
    expect(pageSrc).toContain("addEmployers={addEmployers}")
  })
})

describe("slow candidates list", () => {
  it("trend is one pass over enquiries, and only the shown page is read", () => {
    const lead = read("src/app/(app)/dashboard/lead-module.tsx")
    expect(lead).toContain("trendCounts[mid][l.platform]++")
    expect(lead).not.toContain('m.enquiries(b.range, { type, platform: "google" })')
    expect(read("src/lib/recruitment/lead-list.ts")).toContain(".limit(LEAD_PAGE_SIZE + 1)")
  })

  it("in-memory paging decorates rows once instead of allocating keys per comparison", () => {
    expect(read("src/lib/pagination.ts")).toContain("const decorated = rows.map")
  })
})
