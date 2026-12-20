import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { ORG_RENDER_CACHE_TTL_MS } from "@/lib/org-render-context"

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8")

describe("server-busy: sidebar prefetch burst", () => {
  it("sidebar links never viewport-prefetch; only one intent link is warmed, once", () => {
    const sidebar = read("src/components/app-sidebar.tsx")
    expect(sidebar).not.toContain("prefetch={true}")
    expect(sidebar).toContain("prefetch={false}")
    // Hover dwell + focus + touch, deduped per href, previous pending intent cancelled.
    expect(sidebar).toContain("onMouseEnter={() => warmOnHover(item.href)}")
    expect(sidebar).toContain("onFocus={() => warm(item.href)}")
    expect(sidebar).toContain("onTouchStart={() => warm(item.href)}")
    expect(sidebar).toContain("warmedHrefs.current.has(href)")
    expect(sidebar).toContain("clearTimeout(intentTimer.current)")
    // Account-security menu link must not viewport-prefetch either.
    expect(sidebar).toContain('<Link href="/dashboard/account/security" prefetch={false} />')
  })

  it("notification bell polls slower with jitter and re-checks on open", () => {
    const bell = read("src/components/notifications/notification-bell.tsx")
    expect(bell).toContain("const POLL_MS = 90_000")
    expect(bell).toContain("POLL_JITTER_MS")
    expect(bell).toContain("refetchIntervalInBackground: false")
    expect(bell).toContain("if (isStale(dataUpdatedAt)) void refetch()")
  })
})

describe("server-busy: short render caches, no stale permission", () => {
  it("org bundle cross-request cache is short and GET-render-only", () => {
    expect(ORG_RENDER_CACHE_TTL_MS).toBeGreaterThan(0)
    expect(ORG_RENDER_CACHE_TTL_MS).toBeLessThanOrEqual(2_000)
    const org = read("src/lib/org-render-context.ts")
    // Mutations/actions (no proxy render scope) always read afresh.
    expect(org).toContain("if (await requestScope()) return cachedBundle(userId, organisationId)")
    expect(org).toContain("return withUserContext(userId, organisationId")
    // Inside a transaction only a settled value is served, never another tx's in-flight read.
    expect(org).toContain("const settled = settledBundle(userId, organisationId)")
    expect(org).toContain("ORG_RENDER_CACHE_MAX")
  })

  it("session lookup coalesces in-flight renders only; repair runs only without membership", () => {
    const session = read("src/lib/session.ts")
    expect(session).toContain("inFlightRenders")
    // Only proxy-marked read-only renders join/register; actions never share a lookup.
    expect(session).toContain("if (renderId && cookie) p = inFlightRenders.get(cookie)")
    expect(session).toContain('hdrs.has("next-action") ? null : hdrs.get(REQUEST_ID_HEADER)')
    // Braces: ensureUserOrganisation is inside the no-membership branch, not on every lookup.
    expect(session).toMatch(/if \(!membership\) \{\s*\n\s*await ensureIdentityKeyProvisioned\(\)/)
    // Render lookup retries transient pool failures, bounded to two retries.
    expect(session).toContain('withTransientDbRetry(() => lookupUser(hdrs), "session-lookup", [300, 900])')
  })
})
