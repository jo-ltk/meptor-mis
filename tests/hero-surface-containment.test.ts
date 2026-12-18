import { readdirSync, readFileSync, statSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"

// `.hero-surface::after` (src/app/(app)/globals.css) is an absolutely positioned glow that reaches past its box (inset -10%,
// drifting +12%). Without `relative overflow-hidden` on the element it escapes and widens the page: the branding preview's
// mini-hero made /dashboard/admin/settings/branding scroll sideways by 33-77 px. `isolate` keeps its z-index:-1 inside the hero.
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = path.join(dir, n)
    return statSync(p).isDirectory() ? files(p) : p.endsWith(".tsx") ? [p] : []
  })
}

describe("hero-surface containment", () => {
  it("every hero-surface element contains its decorative glow", () => {
    const uses = files(path.join(process.cwd(), "src")).flatMap((f) =>
      [...readFileSync(f, "utf8").matchAll(/["'`][^"'`]*\bhero-surface\b[^"'`]*["'`]/g)].map((m) => ({
        f: path.relative(process.cwd(), f),
        cls: m[0],
      })),
    )
    expect(uses.length).toBeGreaterThanOrEqual(3)
    for (const u of uses)
      for (const c of ["relative", "isolate", "overflow-hidden"]) expect(u.cls.split(/[\s"'`]+/), `${u.f}: ${u.cls}`).toContain(c)
  })
})
