import { describe, expect, it } from "vitest"
import { safeRedirectPath } from "@/lib/safe-redirect"

const BS = String.fromCharCode(92) // a backslash

describe("post-sign-in redirect (open-redirect regression)", () => {
  it("keeps same-site paths", () => {
    expect(safeRedirectPath("/dashboard/candidates?page=2#top")).toBe("/dashboard/candidates?page=2#top")
    expect(safeRedirectPath("/")).toBe("/")
  })
  it("refuses anything that can leave the site", () => {
    const bad = [
      "//evil.example",
      `/${BS}evil.example`,
      `/${BS}/evil.example`,
      "https://evil.example",
      "javascript:alert(1)",
      "evil.example",
      "/\t/evil.example",
      "/\n/evil.example",
      "",
    ]
    for (const b of bad) expect(safeRedirectPath(b), JSON.stringify(b)).toBe("/dashboard")
    expect(safeRedirectPath(null)).toBe("/dashboard")
    expect(safeRedirectPath(undefined)).toBe("/dashboard")
  })
})
