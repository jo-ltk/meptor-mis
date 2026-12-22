/** Polish round 7 of 2026-12-22, screen side: what each piece renders, and how a saved change is laid over the server's rows. No database. */
import { readFileSync } from "node:fs"
import { createElement as h, type ComponentType, type ReactNode } from "react"
import { renderToStaticMarkup, renderToString } from "react-dom/server"
import { QueryClientProvider } from "@tanstack/react-query"
import { InfoIcon } from "lucide-react"
import { afterEach, describe, expect, it, vi } from "vitest"

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: () => {}, push: () => {} }),
  usePathname: () => "/dashboard/admin/organisation",
}))
vi.mock("server-only", () => ({}))
// Server actions are not called here, and importing them would load the whole server.
vi.mock("@/app/(app)/dashboard/leads-actions", () => ({ restoreLead: vi.fn(), deleteArchivedLead: vi.fn() }))
vi.mock("@/app/(app)/dashboard/business-development/actions", () => ({ restoreBdAction: vi.fn(), deleteArchivedBdAction: vi.fn() }))
vi.mock("@/app/(app)/dashboard/recruitment-actions", () => ({
  deleteVacancyAction: vi.fn(),
  saveVacancyAction: vi.fn(),
  setVacancyStatusAction: vi.fn(),
}))

import { ArchivedCard, type ArchivedRow } from "@/app/(app)/dashboard/admin/archived/archived-table"
import { BdArchivedCard } from "@/app/(app)/dashboard/admin/archived/bd-archived-table"
import { OrganisationClient } from "@/app/(app)/dashboard/admin/organisation/organisation-client"
import { CombinedCollected, IncomeKpi, IncomeLiveProvider } from "@/app/(app)/dashboard/income/income-live"
import { Recalculating } from "@/app/(app)/dashboard/lead-figures"
import { VacancyDeleteButton } from "@/app/(app)/dashboard/vacancies/vacancy-forms"
import { withoutVacancy } from "@/app/(app)/dashboard/vacancies/vacancy-live-state"
import { KpiCard } from "@/components/dashboard/kpi-card"
import { NotificationBell } from "@/components/notifications/notification-bell"
import { applyIncomeChanges, type IncomeChange, type LiveIncome } from "@/lib/income-live"
import { factAfterEdit, pendingEdits, type LeadFact } from "@/lib/lead-figures"
import { lastList, lastListKey, rememberList } from "@/lib/notifications/read-state"
import { liveInvitations, liveMembers, organisationChangeConfirmed, pendingInvitations, type OrganisationChange } from "@/lib/organisation-live"
import type { OrganisationInvitationRow, OrganisationMemberRow } from "@/lib/organisation-page-data"
import { makeQueryClient } from "@/lib/query/api"

const markup = (component: unknown, props: object, ...children: ReactNode[]) =>
  renderToStaticMarkup(h(component as ComponentType<Record<string, unknown>>, props as Record<string, unknown>, ...children))
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ")

afterEach(() => vi.unstubAllGlobals())

describe("F1 KPI labels on phones", () => {
  const zero = { proposed: 0, expected: 0, outstanding: 0, collected: 0 }
  it("a long note beside the label moves below it: the label keeps a readable width", () => {
    const html = markup(IncomeKpi, { server: zero, currency: "INR", target: null, scope: "recruitment" })
    expect(html).toContain("Collected income — recruitment only (INR)")
    const header = html.slice(0, html.indexOf("By payment date"))
    // The row may wrap, the label has a minimum width, and the note may shrink.
    expect(header).toMatch(/class="flex flex-wrap items-start justify-between/)
    expect(header).toMatch(/min-w-\[min\(100%,9rem\)\] flex-1/)
    expect(header).toMatch(/absolute top-0 right-3\.5 flex max-w-full/)
    expect(header).not.toMatch(/right-3\.5 flex shrink-0/)
  })
  it("every KPI card shares that header, with an icon, a link or neither", () => {
    for (const props of [{}, { href: "/dashboard" }, { icon: InfoIcon }, { meta: "This week" }, { meta: "This week", href: "/dashboard" }])
      expect(markup(KpiCard, { label: "Overdue follow-ups", value: "3", ...props })).toMatch(/min-w-\[min\(100%,9rem\)\] flex-1/)
  })
})

describe("F2 archived records on phones", () => {
  it("both actions are in a wrapping row inside the card, below the whole text", () => {
    const lead: ArchivedRow = {
      id: "1", leadType: "candidate", name: "A Very Long Candidate Name", externalId: "C-1", enquiryDate: "2026-12-01", stage: "Interview",
      archivedAt: "2026-12-20T05:00:00.000Z", archiveReason: "Duplicate", archivedBy: "Asha",
    }
    const bd = { id: "2", kind: "invoice", title: "INV-1", detail: "Acme", archivedAt: "2026-12-20T05:00:00.000Z", archiveReason: "Test", archivedBy: "Asha" }
    for (const [card, row, words] of [
      [ArchivedCard, lead, ["A Very Long Candidate Name", "Interview", "20 Dec 2026", "Duplicate", "by Asha"]],
      [BdArchivedCard, bd, ["INV-1", "Acme", "Invoice", "20 Dec 2026", "Test", "by Asha"]],
    ] as const) {
      const html = markup(card, { row, onRemoved: () => {} })
      for (const w of words) expect(text(html)).toContain(w)
      const actions = html.slice(html.lastIndexOf('<div class="flex flex-wrap gap-2">'))
      expect(text(actions)).toMatch(/Restore\s+Delete/)
    }
  })
})

describe("F3 the combined total", () => {
  const range = { from: "2026-12-01", to: "2026-12-31" }
  const basis = { range, asOf: "2026-12-22" }
  const server = { proposed: 0, expected: 0, outstanding: 0, collected: 1000 }
  it("shows recruitment income plus BD payments, and a currency without income shows the BD part", () => {
    const show = (figures: typeof server, currency: string) =>
      text(markup(IncomeLiveProvider, { data: [], basis }, h(CombinedCollected, { key: 1, server: figures, currency, bdPaid: 501 })))
    expect(show(server, "INR")).toContain("₹1,501")
    expect(show({ ...server, collected: 0 }, "USD")).toContain("501")
  })
  it("uses the card's own live figure, so a new or deleted record changes both in one render", () => {
    const row: LiveIncome = { id: "i1", currency: "INR", amount: 300, status: "paid", incomeDate: "2026-12-10", invoiceDate: null, collected: 300, paidToDate: 300 }
    const change: IncomeChange = { row: null, created: false }
    expect(applyIncomeChanges(server, "INR", new Map([["i1", change]]), [row], basis).collected).toBe(700)
    // Both read the same hook with the same arguments; the total only adds the BD part.
    const source = readFileSync("src/app/(app)/dashboard/income/income-live.tsx", "utf8")
    expect(source.match(/useIncomeLive\(\)\.figures\(server, currency\)/g)).toHaveLength(2)
    expect(readFileSync("src/app/(app)/dashboard/income/page.tsx", "utf8")).toContain("<CombinedCollected")
  })
})

describe("F5 the bell", () => {
  const bell = () =>
    renderToString(h(QueryClientProvider, { client: makeQueryClient() }, h(NotificationBell, { email: "a@example.com", organisationId: "org-1" })))
  it("holds the badge's place from the first paint instead of adding it later", () => {
    const html = bell()
    expect(html).toContain('data-slot="badge-placeholder"')
    expect(html).toContain('aria-label="Notifications"')
  })
  it("remembers the last list per person and organisation, and survives a refused or broken storage", () => {
    const kept = new Map<string, string>()
    vi.stubGlobal("window", { localStorage: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) } })
    const [mine, other, broken] = [lastListKey("A@example.com", "org-1"), lastListKey("a@example.com", "org-2"), lastListKey("b@example.com", "org-1")]
    expect(lastList(mine)).toBeNull()
    rememberList(mine, ["payment:1", "import:2"])
    expect(lastList(lastListKey("a@example.com", "org-1"))).toEqual(["payment:1", "import:2"])
    expect(JSON.parse(kept.get(mine)!)).toEqual(["payment:1", "import:2"])
    expect(lastList(other)).toBeNull()
    kept.set(broken, "{not json")
    expect(lastList(broken)).toBeNull()
  })
})

describe("F6 deleting a closed vacancy, on screen", () => {
  const button = (status: string, sharedCvs: number) => text(markup(VacancyDeleteButton, { id: "v", status, title: "Nurse", sharedCvs }))
  it("is offered for a closed vacancy only, and says why one with CVs stays", () => {
    expect(button("open", 0).trim()).toBe("")
    expect(button("closed", 0)).toContain("Delete vacancy")
    expect(button("closed", 2)).toContain("Cannot be deleted")
    expect(button("closed", 2)).not.toContain("Delete vacancy")
  })
  it("leaves the employer record's own list", () => {
    expect(withoutVacancy({ vacancies: [{ id: "a" }, { id: "b" }], submissions: 1 }, "a")).toEqual({ vacancies: [{ id: "b" }], submissions: 1 })
  })
})

describe("F7 organisation members and invitations", () => {
  const member = (id: string, role: string): OrganisationMemberRow => ({ id, name: id, email: `${id}@example.com`, role, isDefault: true, createdAt: "2026-12-01T00:00:00.000Z" })
  const invite = (id: string, status = "pending"): OrganisationInvitationRow => ({
    id, email: `${id}@example.com`, role: "viewer", status, expiresAt: "2026-12-29T00:00:00.000Z", createdAt: "2026-12-22T00:00:00.000Z",
  })
  const members = [member("m1", "viewer"), member("m2", "manager")]
  const invitations = [invite("i1"), invite("i2", "accepted")]
  const changes = new Map<string, OrganisationChange>([
    ["m1", { kind: "role", role: "employee" }],
    ["m2", { kind: "removed" }],
    ["i1", { kind: "revoked" }],
    ["i3", { kind: "invited", row: invite("i3") }],
  ])
  it("shows a new role, a removal, a new and a revoked invitation before the refresh", () => {
    expect(liveMembers(members, changes)).toEqual([{ ...members[0], role: "employee" }])
    const list = liveInvitations(invitations, changes)
    expect(list.map((i) => `${i.id} ${i.status}`)).toEqual(["i3 pending", "i1 revoked", "i2 accepted"])
    expect(pendingInvitations(list) - pendingInvitations(invitations)).toBe(0)
  })
  it("each change waits for the refreshed rows, then the server's rows stand alone", () => {
    const page = { rows: invitations, firstPage: true }
    for (const [id, c] of changes) expect(organisationChangeConfirmed(id, c, members, page), id).toBe(false)
    const after = { rows: [invite("i3"), invite("i1", "revoked"), invitations[1]], firstPage: true }
    for (const [id, c] of changes) expect(organisationChangeConfirmed(id, c, [member("m1", "employee")], after), id).toBe(true)
    // A later page of the list never shows a new invitation: nothing to wait for.
    expect(organisationChangeConfirmed("i3", changes.get("i3")!, members, { rows: [], firstPage: false })).toBe(true)
  })
  it("the page still renders the server's rows and counts", () => {
    const page = <T,>(rows: T[]) => ({ rows, nextCursor: null, prevCursor: null, hasNext: false, hasPrev: false, pageSize: 25 })
    const html = renderToStaticMarkup(
      h(QueryClientProvider, { client: makeQueryClient() },
        h(OrganisationClient, {
          overview: { name: "Org", slug: "org", status: "active", createdAt: "2026-01-01T00:00:00.000Z", memberCount: 2, pendingInvitationCount: 1 },
          role: "owner", userName: "A", canManageMembers: true, canManageInvitations: true, isPlatformAdmin: false,
          membersPage: page(members) as never, invitationsPage: page(invitations) as never, initialTab: "overview",
        })),
    )
    expect(text(html)).toMatch(/Members 2 Pending invitations 1/)
  })
})

describe("F7 stage and source charts", () => {
  const basis = { from: "2026-12-01", to: "2026-12-31", today: "2026-12-22", platform: null }
  const fact: LeadFact = {
    id: "l", listed: true, inPeriod: true, platform: "meta", won: false, lost: false, open: true, overdue: false,
    charted: { enquiryDate: "2026-12-10", stage: "Contacted", source: "Facebook" },
  }
  const same = { enquiryDate: "2026-12-10", platform: "meta", category: "open", stageChangedOn: null, followUp: null }
  const waits = (edit: Parameters<typeof factAfterEdit>[1]) => pendingEdits([{ before: fact, after: factAfterEdit(fact, edit, basis) }], [fact]).length === 1

  it("an edit that moves no headline figure still marks the charts out of date", () => {
    expect(waits({ ...same, stageChangedOn: "2026-12-22", charted: { stage: "Screening" } }), "open stage to open stage").toBe(true)
    expect(waits({ ...same, charted: { source: "Instagram" } }), "source inside one platform").toBe(true)
    expect(waits({ ...same, enquiryDate: "2026-12-11" }), "another day of the same period").toBe(true)
    expect(waits(same), "only the name").toBe(false)
  })
  it("is over as soon as the server's row differs from before the edit", () => {
    const edit = { before: fact, after: factAfterEdit(fact, { ...same, charted: { stage: "Screening" } }, basis) }
    expect(pendingEdits([edit], [{ ...fact, charted: { ...fact.charted!, stage: "Screening" } }])).toHaveLength(0)
  })
  it("the charts are shown as they are while nothing is waiting", () => {
    const html = markup(Recalculating, {}, "Charts")
    expect(html).toContain("Charts")
    expect(html).not.toContain("invisible")
    expect(html).not.toContain("Updating figures")
  })
})
