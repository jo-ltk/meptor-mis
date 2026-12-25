import fs from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"

// form-kit SelectField / DateField open ui-sdk popups. Inside a Base UI dialog (@/components/ui/dialog) a pick in such a
// popup counts as a press outside the dialog, so the chosen value (role, status, date) can be lost. They must sit in a
// ui-sdk dialog (<SdkDialog>), as the income record editor and the Add user dialog do.
function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name)
    return e.isDirectory() ? sourceFiles(p) : /\.tsx$/.test(e.name) ? [p] : []
  })
}

describe("ui-sdk popups are not nested in Base UI dialogs", () => {
  it("every form-kit SelectField/DateField in a file using the Base UI dialog sits inside an SdkDialog", () => {
    const offenders: string[] = []
    for (const file of sourceFiles(path.resolve("src"))) {
      const text = fs.readFileSync(file, "utf8")
      if (!text.includes('from "@/components/ui/dialog"')) continue
      const lines = text.split(/\r?\n/)
      let sdkDepth = 0
      lines.forEach((line, i) => {
        if (/<SdkDialog[\s>]/.test(line) || /<SdkDialog$/.test(line)) sdkDepth++
        if (/<\/SdkDialog>/.test(line)) sdkDepth--
        if (/<(SelectField|DateField)\b/.test(line) && sdkDepth <= 0) offenders.push(`${path.relative(process.cwd(), file)}:${i + 1}`)
      })
    }
    expect(offenders).toEqual([])
  })

  it("the Add user dialog is a ui-sdk dialog", () => {
    const text = fs.readFileSync(path.resolve("src/app/(app)/dashboard/admin/users/users-client.tsx"), "utf8")
    const add = text.slice(text.indexOf("export function AddUserDialog"))
    expect(add).toMatch(/<SdkDialog\b/)
    expect(add.slice(0, add.indexOf("<SelectField"))).toMatch(/<SdkDialogContent\b/)
  })
})

describe("one close press closes a dialog with a dropdown open", () => {
  it("RecordDialog and the follow-up dialog share the one-press close hook", () => {
    const dialog = fs.readFileSync(path.resolve("src/components/records/record-dialog.tsx"), "utf8")
    expect(dialog).toContain("useOnePressClose(open, element, onRequestClose)")
    expect(dialog).toContain('\'[role="listbox"], [role="menu"]\'')
    const followUp = fs.readFileSync(path.resolve("src/app/(app)/dashboard/follow-ups/complete-follow-up.tsx"), "utf8")
    expect(followUp).toContain("useOnePressClose(open, dialogEl")
  })

  it("an X press is not defeated by ui-sdk dismissing the dropdown first", () => {
    // ui-sdk select/menu layers dismiss on pointerdown from a window-capture listener, before this hook's
    // document-capture press handler runs, and swallow the click after it. Asking the DOM for the listbox
    // during the press therefore finds nothing; the hook must track popup-open state across the press.
    const dialog = fs.readFileSync(path.resolve("src/components/records/record-dialog.tsx"), "utf8")
    expect(dialog).toContain("new MutationObserver")
    expect(dialog).toContain("popupOpen || popup()")
    expect(dialog).not.toContain("|| !popup()) return")
  })

  it("Cancel buttons in dialogs with dropdowns are one-press close too", () => {
    const followUp = fs.readFileSync(path.resolve("src/app/(app)/dashboard/follow-ups/complete-follow-up.tsx"), "utf8")
    expect(followUp).toContain("data-one-press-close")
    const users = fs.readFileSync(path.resolve("src/app/(app)/dashboard/admin/users/users-client.tsx"), "utf8")
    const add = users.slice(users.indexOf("export function AddUserDialog"))
    expect(add).toContain("useOnePressClose(open, dialogEl")
    expect(add).toContain("data-one-press-close")
  })
})
