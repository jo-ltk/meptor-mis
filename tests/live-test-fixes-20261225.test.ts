/** Bugs found in live testing on 2026-12-25: checks that keep the same pattern from coming back anywhere in the app. */
import { execSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { createElement as h } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"

vi.mock("next/navigation", () => ({ useRouter: () => ({}), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }))

import { ValidatedForm } from "@/components/form/form-kit"
import { AssigneeField } from "@/components/records/assignee-field"
import { trialMessage } from "@/lib/demo/model"

const files = execSync("git ls-files -co --exclude-standard src", { encoding: "utf8" })
  .split("\n")
  .filter((f) => f.endsWith(".tsx"))
  .map((path) => ({ path, code: readFileSync(path, "utf8") }))
const app = files.filter((f) => !/components\/(landing|site-ui|auth)\/|\(marketing\)/.test(f.path))
const source = (end: string) => app.find((f) => f.path.endsWith(end))!.code

describe("live test fixes", () => {
  it("1. nothing in the app is drawn through a CSS mask (the phone menu came up blank)", () => {
    expect(app.filter((f) => /[\s"'`]mask-[a-z]/.test(f.code)).map((f) => f.path)).toEqual([])
  })

  it("2. every assignee field is a list of the team", () => {
    expect(app.filter((f) => /<TextField\s[^>]*name="(assignedTo|assigneeId)"/.test(f.code)).map((f) => f.path)).toEqual([])
    const html = renderToStaticMarkup(
      h(ValidatedForm, { action: async () => undefined, children: h(AssigneeField, { team: ["Asha"], value: "Demo" }) }),
    )
    expect(html).toContain("Demo (not in your team)")
    expect(html).not.toMatch(/<input[^>]*type="text"[^>]*name="assignedTo"/)
  })

  it("3. the trial banner and the Licence page ask the same question and use the same words", () => {
    const page = source("settings/licence/page.tsx")
    for (const code of [source("dashboard/layout.tsx"), page]) {
      expect(code).toContain("licenceAccessFor(user)")
      expect(code).toContain("trialMessage(")
    }
    expect(app.filter((f) => f.code.includes("licenceEnforced(")).map((f) => f.path)).toEqual([])
    expect(trialMessage({ writable: true, ends: "06/01/2027" })).toContain("ends on 06/01/2027")
    expect(trialMessage({ writable: false, ends: "06/01/2027" })).toContain("has ended")
  })

  it("4. a popup redraws the page on every save, also when another popup follows", () => {
    const save = /onSaved: \(to\) => \{[\s\S]*?\n {6}\},/.exec(source("business-development/popup.tsx").replace(/\r\n/g, "\n"))![0]
    expect(save.indexOf("redraw()")).toBeGreaterThan(-1)
    expect(save.indexOf("redraw()")).toBeLessThan(save.indexOf("if (onSaved)"))
  })

  it("5. every in-page list, menu and popover forgets that it was open when its page is hidden", () => {
    // The top bar stays on screen on every page, so Next never hides it.
    const shell = /components\/(app-navbar|notifications\/notification-bell)\.tsx$/
    const own = app.filter((f) => /from "@ui-sdk\/react\/(select|combobox|menu|popover|date-picker)"/.test(f.code) && !shell.test(f.path))
    const roots = /<(Select|Combobox|Menu|Popover|DatePicker)(?=[\s>])/g
    const missing = own.filter((f) => (f.code.match(roots) ?? []).length && !f.code.includes("useOpen("))
    expect(missing.map((f) => f.path)).toEqual([])
    for (const base of ["dropdown-menu", "popover", "select"]) expect(source(`components/ui/${base}.tsx`)).toContain("useOpen(onOpenChange)")
  })
})
