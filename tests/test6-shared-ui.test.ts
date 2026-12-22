import { readFileSync } from "node:fs"
import { join } from "node:path"
import { afterEach, describe, expect, it, vi } from "vitest"
import { SAVE_TIMEOUT_MESSAGE, SAVE_TIMEOUT_MS, SaveTimeoutError, withSaveTimeout } from "@/lib/save-timeout"

const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8")

describe("TEST6 #9 stale toasts", () => {
  const sonner = read("src/components/ui/sonner.tsx")

  it("dismisses toasts per id when the pathname changes, keeping persist: toasts", () => {
    expect(sonner).toContain("usePathname()")
    expect(sonner).toContain('PERSISTENT_TOAST_PREFIX = "persist:"')
    expect(sonner).toMatch(/for \(const t of toast\.getToasts\(\)\) if \(!isPersistentToast\(t\.id\)\) toast\.dismiss\(t\.id\)/)
  })

  it("drops a late toast that arrives on a new page before the user touched it", () => {
    expect(sonner).toContain("useSonner()")
    expect(sonner).toContain('window.addEventListener("pointerdown", mark, options)')
    expect(sonner).toContain("interactionPath.current !== currentPath.current")
  })

  it("the toaster (usePathname) is rendered inside a Suspense boundary", () => {
    expect(read("src/app/(app)/layout.tsx")).toMatch(/<Suspense fallback=\{null\}>\s*<Toaster/)
  })
})

describe("TEST6 #9 first click swallowed after a menu/select closes", () => {
  it("Base UI dropdown menus and selects are non-modal by default", () => {
    expect(read("src/components/ui/dropdown-menu.tsx")).toContain("function DropdownMenu({ modal = false, ...props }")
    const select = read("src/components/ui/select.tsx")
    expect(select).toContain("modal = false")
    expect(select).not.toContain("const Select = SelectPrimitive.Root")
  })

  it("ui-sdk menus pass modal={false} (default 'pointer' consumes the outside press)", () => {
    expect(read("src/components/dashboard/sdk.tsx")).toContain("<Menu modal={false}>")
    expect(read("src/components/report-actions.tsx")).toContain("<Menu modal={false}")
    expect(read("src/components/notifications/notification-bell.tsx")).toMatch(/<Menu\s+modal=\{false\}/)
  })

  it("form-kit select is non-modal on desktop and keeps the modal sheet on phones", () => {
    const kit = read("src/components/form/form-kit.tsx")
    expect(kit).toContain("modal={isMobile ? undefined : false}")
  })
})

describe("TEST6 #9 dialogs stuck on Saving", () => {
  afterEach(() => vi.useRealTimers())

  it("withSaveTimeout passes results and errors through and clears its timer", async () => {
    vi.useFakeTimers()
    await expect(withSaveTimeout(Promise.resolve(7))).resolves.toBe(7)
    await expect(withSaveTimeout(Promise.reject(new Error("nope")))).rejects.toThrow("nope")
    expect(vi.getTimerCount()).toBe(0)
  })

  it("withSaveTimeout rejects with a readable message when the action never answers", async () => {
    vi.useFakeTimers()
    const stuck = withSaveTimeout(new Promise<never>(() => {}), 1000)
    const assertion = expect(stuck).rejects.toBeInstanceOf(SaveTimeoutError)
    await vi.advanceTimersByTimeAsync(1000)
    await assertion
    expect(SAVE_TIMEOUT_MESSAGE).toMatch(/refresh the page to check/)
    expect(SAVE_TIMEOUT_MS).toBeGreaterThanOrEqual(30_000)
  })

  it("the form kit, PendingSubmit and the BD SubmitButton all end the pending state", () => {
    const kit = read("src/components/form/form-kit.tsx")
    expect(kit).toContain("result = await withVerifiedSaveTimeout(")
    expect(kit).toContain("e instanceof SaveTimeoutError ? (fastSave ? FAST_SAVE_TIMEOUT_MESSAGE : e.message) : saveFailureMessage(e)")
    const pending = read("src/components/pending-submit.tsx")
    expect(pending).toContain("export function usePendingStall")
    expect(pending).toContain("const busy = pending && !stalled")
    expect(read("src/components/business-development/form-controls.tsx")).toContain("usePendingStall(formPending)")
  })
})

describe("TEST6 #9 field error border follows the current value", () => {
  it("controls are not styled by :user-invalid (it outlived a cleared/corrected field)", () => {
    const control = read("src/components/ui/control.ts")
    expect(control).not.toMatch(/\buser-invalid:/)
    expect(control).toContain("aria-invalid:border-destructive")
    expect(control).toContain("data-live-invalid:border-destructive")
  })

  it("live validation re-checks flagged fields on a successful submit", () => {
    const live = read("src/components/form/live-validation.tsx")
    expect(live).toContain('document.addEventListener("submit", onSubmit, options)')
    expect(live).toContain('document.removeEventListener("submit", onSubmit, options)')
  })
})

describe("TEST6 #12 mobile overflow and sticky offsets", () => {
  const css = read("src/app/(app)/globals.css")

  it("defines the header height variable and offsets sticky parts and anchor scrolling by it", () => {
    expect(css).toContain("--app-header-h: 3.5rem")
    expect(css).toContain("scroll-padding-top: calc(var(--app-header-h) + 0.75rem)")
    expect(css).toContain("top: calc(var(--app-header-h) + 1rem)")
  })

  it("grid items can shrink (base layer, so min-w-* utilities still win) and date inputs fit their column", () => {
    expect(css).toMatch(/@layer base \{\s*\/\*[\s\S]*?\*\/\s*\[data-slot="sidebar-inset"\] \.grid > \* \{\s*min-width: 0;/)
    expect(css).toMatch(/input:is\(\[type="date"\][^{]*\{\s*min-width: 0;\s*max-width: 100%;/)
  })

  it("tab strips scroll sideways on phones instead of wrapping", () => {
    expect(css).toMatch(/\[role="tablist"\]:not\(\[aria-orientation="vertical"\]\) \{[^}]*flex-wrap: nowrap;[^}]*overflow-x: auto;/)
    const tabs = read("src/components/sdk/link-tabs.tsx")
    expect(tabs).toContain("overflow-x-auto")
    expect(tabs).not.toContain("flex-wrap")
  })

  it("toolbars wrap, the filter sheet is sized to its content and the hero title keeps its width", () => {
    const toolbar = read("src/components/filter-toolbar.tsx")
    expect(toolbar).toContain("ml-auto flex max-w-full min-w-0 flex-wrap items-center justify-end gap-2")
    expect(toolbar).toContain('className="max-h-[85dvh] gap-2 overflow-y-auto rounded-t-2xl')
    expect(read("src/components/report-actions.tsx")).toContain("min-w-0 rounded-full px-4 tabular-nums max-md:flex-1")
    const hero = read("src/components/page-hero.tsx")
    expect(hero).toContain("min-w-0 flex-[1_1_14rem]")
    expect(hero).toContain("relative z-10 flex flex-wrap items-start gap-3")
    expect(read("src/components/form/form-kit.tsx")).toContain("data-[presentation=sheet]:max-h-[70dvh]")
  })

  it("the shared table keeps its own horizontal scroll container", () => {
    expect(read("src/components/ui/table.tsx")).toContain("max-w-full min-w-0 overflow-x-auto")
  })
})
