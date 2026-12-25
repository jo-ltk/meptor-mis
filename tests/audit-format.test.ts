import { describe, expect, it } from "vitest"
import { auditActionLabel, auditDetailLines, auditEntityLabel, auditNameFromDetails, auditTimestampLabel, humanizeKey } from "@/lib/audit-format"

describe("audit log formatting", () => {
  it("maps action codes to readable labels, with a sensible fallback", () => {
    expect(auditActionLabel("organisation.member_role_changed")).toBe("Changed a member's role")
    expect(auditActionLabel("bd.invoice.create")).toBe("Created an invoice")
    expect(auditActionLabel("employer.update.manual")).toBe("Edited an employer")
    expect(auditActionLabel("bd.service_type_setting.add")).toBe("Added a BD service type option")
    expect(auditActionLabel("widget.create")).toBe("Added widget")
    expect(auditActionLabel("weird_code")).toBe("Weird code")
  })

  it("labels record types and keys", () => {
    expect(auditEntityLabel("bd_work_order")).toBe("Work order")
    expect(auditEntityLabel(null)).toBeNull()
    expect(humanizeKey("previousRole")).toBe("Previous role")
    expect(humanizeKey("invoice_number")).toBe("Invoice number")
  })

  it("renders before/after as changed fields only", () => {
    const lines = auditDetailLines({ before: { status: "Proposed", notes: "a", version: "x" }, after: { status: "Cancelled", notes: "a", version: "y" } })
    expect(lines).toEqual([{ kind: "change", label: "Status", from: "Proposed", to: "Cancelled" }])
  })

  it("renders BD change sets and role changes", () => {
    expect(auditDetailLines({ changes: { phone: { from: null, to: "98765" } } })).toEqual([
      { kind: "change", label: "Phone", from: "(empty)", to: "98765" },
    ])
    expect(auditDetailLines({ targetUserId: "u1", previousRole: "viewer", newRole: "manager" }, { u1: "Asha" })).toEqual([
      { kind: "change", label: "Role", from: "Viewer", to: "MIS Manager" },
      { kind: "value", label: "Target user", value: "Asha", fullId: "u1" },
    ])
  })

  it("shows names for ids, short ids otherwise, and readable values", () => {
    const id = "0f8fad5b-d9cb-469f-a165-70867728950e"
    const [company] = auditDetailLines({ companyId: id }, { [id]: "ACME Ltd" })
    expect(company).toEqual({ kind: "value", label: "Company", value: "ACME Ltd", fullId: id })
    const [unknown] = auditDetailLines({ companyId: id })
    expect(unknown).toMatchObject({ value: "#0f8fad5b", fullId: id })
    expect(auditDetailLines({ aiEnabled: true, enabled: ["bd", "recruitment"] })).toEqual([
      { kind: "value", label: "AI enabled", value: "Yes" },
      { kind: "value", label: "Enabled", value: "bd, recruitment" },
    ])
    expect(auditDetailLines(null)).toEqual([])
  })

  it("shows audit timestamps in IST (Asia/Kolkata), not UTC", () => {
    // 18:00 UTC = 23:30 IST the same day.
    const label = auditTimestampLabel(new Date("2026-12-19T18:00:00Z"))
    expect(label).toMatch(/11:30/)
    expect(label).not.toMatch(/6:00/)
    expect(label).toMatch(/IST|GMT\+5:30/)
    const [line] = auditDetailLines({ expiresAt: "2026-12-19T18:00:00.000Z" })
    expect(line).toMatchObject({ value: expect.stringMatching(/11:30/) })
  })

  it("writes stored minor amounts as money, never as 'Amount minor'", () => {
    const value = (label: string, details: unknown) => {
      const line = auditDetailLines(details).find((l) => l.label === label)
      return line && ("value" in line ? line.value : `${line.from} > ${line.to}`)
    }
    const paid = { amountMinor: 1250050, currency: "INR", unappliedMinor: 50, submissionKey: "x", allocations: [{ amountMinor: 1250000 }] }
    expect(value("Amount", paid)).toBe("₹12,500.50")
    expect(value("Kept as advance", paid)).toBe("₹0.50")
    expect(value("Put on invoices", paid)).toBe("Amount: ₹12,500.00")
    expect(value("Amount", { changes: { amountMinor: { from: 100, to: 250 } } })).toBe("1.00 > 2.50")
    expect(JSON.stringify(auditDetailLines(paid))).not.toMatch(/minor|submission/i)
  })

  it("finds a record name in the details", () => {
    expect(auditNameFromDetails({ invoiceNumber: "INV-7" })).toBe("INV-7")
    expect(auditNameFromDetails({ amount: 1 })).toBeNull()
  })
})
