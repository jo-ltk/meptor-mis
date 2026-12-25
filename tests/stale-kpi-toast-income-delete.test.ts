import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"

const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8")

describe("stale KPIs/counts after mutations", () => {
  it("lead edit/archive/restore revalidate the audit page and reports, not only the list", () => {
    const leads = read("src/app/(app)/dashboard/leads-actions.ts")
    expect(leads.match(/revalidatePath\("\/dashboard\/admin\/audit"\)/g)?.length).toBeGreaterThanOrEqual(1)
    expect(leads).toContain('"/dashboard/admin/audit",')
    expect(leads).toContain('revalidatePath("/dashboard/reports")')
  })

  it("candidate/employer/HR creation revalidates ads, follow-ups, vacancies, reports and audit", () => {
    const create = read("src/app/(app)/dashboard/candidate-actions.ts")
    for (const path of [
      "/dashboard/meta-ads",
      "/dashboard/google-ads",
      "/dashboard/follow-ups",
      "/dashboard/vacancies",
      "/dashboard/reports",
      "/dashboard/admin/audit",
    ])
      expect(create.match(new RegExp(`revalidatePath\\("${path}"\\)`, "g"))?.length, path).toBe(2)
  })

  it("income mutations revalidate the audit page with the income pages", () => {
    expect(read("src/app/(app)/dashboard/income/actions.ts")).toContain('"/dashboard/admin/audit",')
  })

  it("user create/activate/deactivate/password-reset revalidate users, organisation and audit", () => {
    const users = read("src/app/(app)/dashboard/admin/users/actions.ts")
    expect(users).toContain('for (const path of ["/dashboard/admin/users", "/dashboard/admin/organisation", "/dashboard/admin/audit"])')
    expect(users.match(/revalidateTeamPages\(\)/g)?.length).toBe(5) // definition + create + activate/deactivate + edit details + password reset
  })

  it("users client refreshes after every mutation and shows status/revoke changes at once", () => {
    const client = read("src/app/(app)/dashboard/admin/users/users-client.tsx")
    // Route handlers send no page back; a server action's answer already is the page (page-drawn.ts).
    expect(client).toMatch(/if \(opts\.viaRoute\) router\.refresh\(\)\s+else redraw\(\)/)
    expect(client).toContain("statusOverride")
    expect(client).toContain("onSuccess: () => hide(target)")
    // Add-user dialog refreshes the Members chip behind it.
    expect(client).toMatch(/redraw\(\)\s+setPendingAdd\(true\)/)
  })

  it("BD archive/restore revalidate audit and dashboard with the BD lists", () => {
    const bd = read("src/app/(app)/dashboard/business-development/actions.ts")
    expect(bd).toContain('"/dashboard/admin/audit",')
  })
})

describe("stale quotation toast across pages", () => {
  it("sonner dismisses non-persistent toasts on an internal-link click to a different page", () => {
    const sonner = read("src/components/ui/sonner.tsx")
    expect(sonner).toContain("dismissOnNavigate")
    expect(sonner).toContain('document.addEventListener("click", dismissOnNavigate, true)')
    // Route-change dismissal stays, without exemptions.
    expect(sonner).toContain("for (const t of toast.getToasts()) toast.dismiss(t.id)")
  })

  it("the ?saved= success banner strips its param and hides on route change", () => {
    const banner = read("src/components/business-development/saved-banner.tsx")
    expect(banner).toContain('url.searchParams.delete("saved")')
    expect(banner).toContain("window.history.replaceState")
    expect(banner).toContain("pathname !== shownOn")
    expect(read("src/components/business-development/shared.tsx")).toContain("<SavedBanner message={SAVED[key]} />")
  })
})

describe("first-click feedback and sidebar highlight", () => {
  it("sidebar shows pending on the clicked item and highlights only one item", () => {
    const sidebar = read("src/components/app-sidebar.tsx")
    expect(sidebar).toContain("setClickedHref(href)")
    expect(sidebar).toContain('"aria-busy": pendingHref === href || undefined')
    expect(sidebar).toContain("isActive: !nav.pendingHref && here")
    // Most specific match wins.
    expect(sidebar).toContain(".sort((a, b) => b.href.length - a.href.length)[0]?.href")
  })

  it("pending submit buttons show a spinner, archived restore shows Restoring…", () => {
    expect(read("src/components/pending-submit.tsx")).toContain("{busy && <Spinner aria-hidden />}")
    expect(read("src/app/(app)/dashboard/admin/archived/archived-table.tsx")).toContain('{busy ? "Restoring…" : "Restore"}')
  })
})

describe("income delete", () => {
  it("server action is admin-gated, audited with a snapshot, and revalidates income pages", () => {
    const actions = read("src/app/(app)/dashboard/income/actions.ts")
    const del = actions.slice(actions.indexOf("export async function deleteIncomeRecord"))
    expect(del).toContain('requirePermission("records:archive")')
    expect(del).toContain('action: "income.delete.manual"')
    expect(del).toContain("details: { deleted: old, payments }")
    expect(del).toContain("revalidateIncomePages()")
    // No soft-archive column exists on income_entries, so the delete is hard (documented in the action).
    expect(read("src/db/schema.ts")).not.toMatch(/incomeEntries[\s\S]{0,1200}archivedAt/)
  })

  it("client asks for confirmation, hides the row at once and refreshes KPIs", () => {
    const client = read("src/app/(app)/dashboard/income/income-client.tsx")
    expect(client).toContain("deleteIncomeRecord(row.id)")
    expect(client).toContain('confirmLabel: "Delete record"')
    expect(client).toContain("canDelete")
    expect(read("src/app/(app)/dashboard/income/page.tsx")).toContain('canDelete={can(ctx.user.role, "records:archive")}')
  })
})
