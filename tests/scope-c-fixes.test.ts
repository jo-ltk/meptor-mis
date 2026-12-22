import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { greeting } from "@/components/fun/greeting"

const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8").replace(/\r\n/g, "\n")

describe("greeting time zone", () => {
  it("greets by IST, not server UTC (01:30 IST is morning while UTC is still evening)", () => {
    expect(greeting("Asia/Kolkata", new Date("2026-12-18T20:00:00Z"))).toBe("Good morning")
    expect(greeting("Asia/Kolkata", new Date("2026-12-19T04:00:00Z"))).toBe("Good morning") // 09:30 IST
    expect(greeting("Asia/Kolkata", new Date("2026-12-19T08:00:00Z"))).toBe("Good afternoon") // 13:30 IST
    expect(greeting("Asia/Kolkata", new Date("2026-12-19T14:00:00Z"))).toBe("Good evening") // 19:30 IST
    expect(greeting("", new Date("2026-12-18T20:00:00Z"))).toBe("Good morning") // empty zone -> IST
    expect(greeting("Not/AZone", new Date("2026-12-18T20:00:00Z"))).toBe("Good morning")
  })
})

describe("archived restore/delete counts are not stale", () => {
  it("the shell owns chip + pager counts and tables report every removed cascade id", () => {
    const shell = read("src/app/(app)/dashboard/admin/archived/archived-shell.tsx")
    expect(shell).toContain('label="Archived records" value={total.toLocaleString("en-IN")}')
    expect(shell).toContain("shown={matching ?? visible}")
    expect(shell).toContain("onRemoved={onRemoved}")
    const page = read("src/app/(app)/dashboard/admin/archived/page.tsx")
    expect(page).toContain("<ArchivedShell")
    const bd = read("src/app/(app)/dashboard/admin/archived/bd-archived-table.tsx")
    expect(bd).toContain("onRemoved(r.restoredIds")
    expect(bd).toContain("onRemoved(r.deletedIds")
    const rec = read("src/app/(app)/dashboard/admin/archived/archived-table.tsx")
    expect(rec).toContain("onRestored([row.id])")
  })

  it("BD permanent delete asks destructively first and the action is admin-gated in the service", () => {
    const bd = read("src/app/(app)/dashboard/admin/archived/bd-archived-table.tsx")
    expect(bd).toContain('confirmLabel: "Delete permanently"')
    expect(bd).toContain("destructive: true")
    expect(bd).toContain("deleteArchivedBdAction({ kind: row.kind, id: row.id })")
    const svc = read("src/lib/business-development/archive.ts")
    const del = svc.slice(svc.indexOf("async function _deleteArchivedBdRecord"))
    expect(del).toContain('requirePermission("records:archive")')
    expect(del).toContain("delete_permanent")
    expect(del).toContain("migration 0057")
    const mig = read("drizzle/0057_bd_archived_delete.sql")
    expect(mig).toContain("app_is_admin()")
    expect(mig).toContain("OLD.archived_at IS NULL")
  })
})

describe("IST dates everywhere (obvious UTC displays)", () => {
  it("no archived/created date is sliced from the UTC string any more", () => {
    for (const f of [
      "src/app/(app)/dashboard/admin/archived/archived-table.tsx",
      "src/app/(app)/dashboard/admin/archived/bd-archived-table.tsx",
      "src/app/(app)/dashboard/companies/[id]/page.tsx",
      "src/components/business-development/archive-action.tsx",
      "src/app/(app)/dashboard/invoices/[id]/page.tsx",
    ]) {
      expect(read(f), f).not.toMatch(/archivedAt\??\.slice\(0, 10\)|createdAt\.toISOString\(\)/)
    }
    expect(read("src/app/(app)/dashboard/ad-spend-editor.tsx")).toContain("today().slice(0, 7)")
    expect(read("src/components/sidebar-glass-widget.tsx")).toContain("timeZone: DEFAULT_TIME_ZONE")
  })
})

describe("toast + page-name delay", () => {
  it("toasts dismiss on back/forward too, not only link clicks", () => {
    const sonner = read("src/components/ui/sonner.tsx")
    expect(sonner).toContain('window.addEventListener("popstate", dismissOnPopState)')
    expect(sonner).toContain("dismissOnNavigate")
  })

  it("recent page name is written at once and follows the streamed heading (no 900 ms wait)", () => {
    const nav = read("src/components/app-navbar.tsx")
    expect(nav).not.toContain("}, 900)")
    expect(nav).toContain("new MutationObserver(write)")
    expect(nav).toContain("write()\n    if (!loc.nested) return")
  })
})
