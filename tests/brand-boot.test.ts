import { describe, expect, it } from "vitest"
import { BRAND_BOOT, BRAND_ICON_KEY, BRAND_IDENTITY_KEY, brandPlaceholderCss } from "@/lib/branding/boot"

type Link = { attrs: Record<string, string>; getAttribute: (n: string) => string | null; setAttribute: (n: string, v: string) => void }

const link = (href: string): Link => {
  const attrs: Record<string, string> = { href }
  return { attrs, getAttribute: (n) => attrs[n] ?? null, setAttribute: (n, v) => void (attrs[n] = v) }
}

/** Runs the <head> script against a stand-in page. */
function boot(path: string, stored: Record<string, string>) {
  const links = [link("/favicon.ico"), link("/apple-icon.png")]
  const added: { id?: string; textContent?: string }[] = []
  let changed = () => {}
  const window: { __brandIcon?: (url: string | null) => void } = {}
  const localStorage = {
    getItem: (k: string) => stored[k] ?? null,
    setItem: (k: string, v: string) => void (stored[k] = v),
    removeItem: (k: string) => void delete stored[k],
  }
  const document = {
    createElement: () => ({}),
    head: { appendChild: (e: object) => added.push(e), querySelectorAll: () => links },
  }
  class MutationObserver {
    constructor(cb: () => void) {
      changed = cb
    }
    observe() {}
  }
  new Function("window", "document", "localStorage", "location", "MutationObserver", BRAND_BOOT)(
    window,
    document,
    localStorage,
    { pathname: path },
    MutationObserver,
  )
  return { links, added, window, stored, changed: () => changed(), hrefs: () => links.map((l) => l.attrs.href) }
}

describe("what a refresh shows before the organisation is known", () => {
  it("points every built-in icon link at the organisation's tab icon, including ones added later", () => {
    const page = boot("/dashboard/candidates", { [BRAND_ICON_KEY]: "/icon?v=2" })
    expect(page.hrefs()).toEqual(["/icon?v=2", "/icon?v=2"])
    page.links.push(link("/favicon.ico"))
    page.changed()
    expect(page.hrefs()).toEqual(["/icon?v=2", "/icon?v=2", "/icon?v=2"])
  })

  it("takes a newly saved icon and gives the built-in ones back when it is removed", () => {
    const page = boot("/dashboard", { [BRAND_ICON_KEY]: "/icon?v=2" })
    page.window.__brandIcon!("/icon?v=3")
    expect(page.hrefs()).toEqual(["/icon?v=3", "/icon?v=3"])
    page.window.__brandIcon!(null)
    expect(page.hrefs()).toEqual(["/favicon.ico", "/apple-icon.png"])
    expect(page.stored[BRAND_ICON_KEY]).toBeUndefined()
  })

  it("leaves the built-in icons on pages outside the workspace", () => {
    expect(boot("/login", { [BRAND_ICON_KEY]: "/icon?v=2" }).hrefs()).toEqual(["/favicon.ico", "/apple-icon.png"])
  })

  it("draws the cached logo and name into the loading slot, and keeps a name inside its string", () => {
    const css = brandPlaceholderCss({ logo: "/logo?v=2&o=x", name: 'Joel "}</style>' })
    expect(css).not.toContain("<")
    expect(css).not.toContain('Joel "')
    expect(css).toContain("::before")
    expect(boot("/dashboard", { [BRAND_IDENTITY_KEY]: css }).added).toEqual([{ id: "brand-identity", textContent: css }])
  })
})
