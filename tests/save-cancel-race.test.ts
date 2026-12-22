import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"

const kit = readFileSync("src/components/form/form-kit.tsx", "utf8")

describe("save-then-cancel race", () => {
  it("disables every form control while saving", () => {
    // …and until the next page has opened, so a saved record cannot be saved again or "cancelled".
    expect(kit).toContain('<fieldset key={formKey} disabled={pending || leaving} className="contents">')
  })
  it("ignores late save results after unmount or navigation", () => {
    expect(kit).toContain("const alive = () => mounted.current && window.location.pathname === startPath")
    expect(kit).toContain("if (!alive()) return")
  })
  it("page Cancel links are disabled while pending", () => {
    expect(kit).toContain("export function CancelButton")
    for (const f of [
      "src/app/(app)/dashboard/candidates/new/candidate-form.tsx",
      "src/app/(app)/dashboard/leads/new/recruitment-lead-form.tsx",
      "src/app/(app)/dashboard/payments/new/payment-form.tsx",
    ]) {
      const s = readFileSync(f, "utf8")
      expect(s).toContain("<CancelButton")
      expect(s).not.toContain("render={<Link")
    }
  })
})
