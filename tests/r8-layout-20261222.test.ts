import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"

const read = (path: string) => readFileSync(path, "utf8").replace(/\r\n/g, "\n")
const css = read("src/app/(app)/globals.css")

// Round 8, bug 6: nothing overlaps or is cut off on a phone or on a short screen.
describe("layers and clipping", () => {
  it("a dialog does not take over the single-line text of the table cell its button is in", () => {
    const rule = css.slice(css.indexOf("A ui-sdk dialog keeps the text style"))
    expect(rule).toMatch(/:is\(\[role="dialog"\], \[role="alertdialog"\]\) \{\s*white-space: normal;/)
    expect(css).toContain(".grid > fieldset.contents > *")
    expect(read("src/app/(app)/dashboard/follow-ups/complete-follow-up.tsx")).toContain("grid-cols-[minmax(0,1fr)]")
  })

  it("page text is not readable through the top bar", () => {
    const bar = read("src/components/app-navbar.tsx").match(/<header[\s\S]*?>/)![0]
    // Solid at the top of the page; once it scrolls nearly solid, with the page blurred behind it.
    expect(bar).toMatch(/ bg-background /)
    expect(bar).toContain("data-scrolled:bg-background/92")
    expect(bar).toContain("data-scrolled:backdrop-blur-sm")
    expect(read("src/app/(app)/dashboard/layout.tsx")).not.toContain("bg-background/85")
  })

  it("messages start below the top bar and stay above an open dialog", () => {
    const src = read("src/components/ui/sonner.tsx")
    expect(src).toContain('top: "calc(var(--app-header-h) + env(safe-area-inset-top, 0px) + 16px)"')
    expect(css).toContain("--app-header-h:")
    expect(src).toContain("bindPersistentLayer(el)")
    expect(src).toContain("zIndex: 70")
  })

  it("the sidebar's links end above the user menu, its only row, and all stay reachable", () => {
    expect(read("src/components/app-sidebar.tsx")).toContain('<SidebarFooter className="border-t')
    const content = read("src/components/ui/sidebar.tsx").match(/function SidebarContent[\s\S]*?\n\}/)![0]
    expect(content).toContain("min-h-0 flex-1")
    expect(content).not.toContain("group-data-[collapsible=icon]:overflow-hidden")
    // Organisations are switched inside the user menu, and only by people who have more than one.
    expect(read("src/app/(app)/dashboard/layout.tsx")).not.toContain("organisation-switcher")
    expect(read("src/components/user-menu.tsx")).toContain("<OrganisationMenuItems")
    expect(read("src/components/organisation-switcher.tsx")).toContain("if (organisations.length < 2) return null")
  })

  it("Complete is reachable on a phone without scrolling the follow-ups sideways", () => {
    const page = read("src/app/(app)/dashboard/follow-ups/day-list.tsx")
    expect(page).not.toContain("<Table")
    // On a phone the call and Complete buttons get a line of their own.
    expect(page).toMatch(/max-lg:col-span-2 max-lg:justify-start">[\s\S]{0,900}\{x\.target && <CompleteFollowUpButton/)
  })
})
