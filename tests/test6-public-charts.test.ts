import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import nextConfig from "../next.config"
import { siteConfig } from "@/config/site"
import { CONTACT_MESSAGE_PREFIX, demoRequestKind } from "@/lib/demo-request-kind"

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8")

describe("TEST6 public site and chart loading", () => {
  it("/demo redirects to the live demo/request screen instead of 404", async () => {
    const redirects = (await nextConfig.redirects?.()) ?? []
    const demo = redirects.find((r) => r.source === "/demo")
    expect(demo?.destination).toBe(siteConfig.leadForms ? siteConfig.routes.requestDemo : siteConfig.routes.getStarted)
    expect(demo?.permanent).toBe(false)
  })

  it("Contact page has a working form posted to the demo-request endpoint as a contact message", () => {
    expect(read("src/app/(marketing)/contact/page.tsx")).toContain("<ContactForm />")
    const form = read("src/components/landing/ContactForm.tsx")
    expect(form).toContain('fetch("/api/demo-request"')
    expect(form).toContain('intent: "contact"')
    expect(demoRequestKind("demo", `${CONTACT_MESSAGE_PREFIX}Hello`)).toBe("contact")
    expect(demoRequestKind("demo", "Hello")).toBe("demo")
    expect(demoRequestKind("buy", null)).toBe("licence")
  })

  it("Get Started with sign-up off shows the working request form and explains invitations", () => {
    const page = read("src/app/(marketing)/get-started/page.tsx")
    expect(page).toContain('if (!demoSignupEnabled()) return <DemoScreen initialIntent="demo" notice={invitationNotice} />')
    expect(page).toContain("created by invitation")
  })

  it("privacy and terms describe only what exists and follow the licence model", () => {
    const privacy = read("src/app/(marketing)/privacy/page.tsx")
    expect(privacy).toContain("Contact form")
    expect(privacy).toContain("demoSignupEnabled()")
    const terms = read("src/app/(marketing)/terms/page.tsx")
    expect(terms).toContain("EDITION_DEFINITIONS")
    expect(terms).toMatch(/not a recurring\s+subscription/)
    expect(siteConfig.description).not.toMatch(/self-hosted/i)
  })

  it("hero headline is plain words on phones and with reduced motion", () => {
    const motion = read("src/lib/motion/landing-motion.ts")
    expect(motion).toContain("desk ? chars : (tilt ?? h3d)")
    expect(motion).toContain("if (!desk) tl.to(h3d, { y: -60, opacity: 0")
    expect(motion).toContain("if (desk && !fine && tilt)")
    const css = read("src/styles/meptor/foundation.css")
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\s*\.h3d \.ch \.d \{\s*display: none;/)
  })

  it("charts never wait on a Suspense boundary and show a slow/error state with Retry", () => {
    const charts = read("src/components/charts.tsx")
    expect(charts).not.toContain("React.lazy")
    expect(charts).not.toContain("React.Suspense")
    expect(charts).toContain("CHART_SLOW_MS")
    expect(charts).toContain("Retry")
    expect(charts).toContain("plotsPromise = null")
  })
})
