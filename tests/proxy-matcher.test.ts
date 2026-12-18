/**
 * The proxy is a Node.js function on Vercel (billed Fluid Active CPU per invocation). These tests pin which requests reach it:
 * pass-through-only paths (static marketing pages, /login*, public API routes, static files) must skip it, and every protected
 * page, API route and unknown path must still run it, including the RSC/segment forms Vercel matches against.
 */
import { describe, expect, it } from "vitest"
import { NextRequest } from "next/server"
import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server"
import { config, proxy } from "@/proxy"

const runs = (url: string) => unstable_doesMiddlewareMatch({ config, url })

/** Mirrors PUBLIC in src/proxy.ts (minus "/", tested separately). */
const PUBLIC = [
  "/login",
  "/request-demo",
  "/get-started",
  "/start-demo",
  "/setup",
  "/api/auth",
  "/api/storage/local",
  "/api/webhooks/razorpay",
]

describe("proxy matcher: skipped (served without a function)", () => {
  it.each([
    "/",
    "/?utm_source=x",
    "/index.rsc",
    "/index.segments/_tree.segment.rsc",
    ...PUBLIC,
    ...PUBLIC.map((p) => `${p}/`),
    ...PUBLIC.map((p) => `${p}.rsc`),
    "/login.segments/_tree.segment.rsc",
    "/login?next=%2Fdashboard",
    "/login/two-factor",
    "/login/forgot-password",
    "/login/reset-password?token=abc",
    "/api/auth/get-session",
    "/api/auth/sign-in/email",
    "/api/storage/local?key=x",
    "/api/webhooks/razorpay",
    "/robots.txt",
    "/sitemap.xml",
    "/favicon.ico",
    "/apple-icon.png",
    "/meptor-mark.png",
    "/brand/logo.svg",
    "/images/hero.webp",
    "/site.webmanifest",
    "/_next/static/chunks/main.js",
    "/_next/image?url=%2Fimages%2Fa.png&w=640&q=75",
    // Mascot animations: also shown on the signed-out 404 page.
    "/lottie/laughing-cat.json",
  ])("%s", (url) => {
    expect(runs(url)).toBe(false)
  })
})

describe("proxy matcher: still runs (protected, checked or unknown)", () => {
  it.each([
    "/dashboard",
    "/dashboard/",
    "/dashboard.rsc",
    "/dashboard.segments/_tree.segment.rsc",
    "/dashboard/leads",
    "/dashboard/admin/users",
    "/dashboard/business-development",
    "/dashboard/invoices/123",
    "/dashboard/invitations/accept?token=t",
    "/api/demo-request",
    "/api/exports/weekly",
    "/api/branding/asset?kind=logo&v=1",
    "/api/health",
    "/api/organisations/current/members",
    "/api/storage/upload",
    "/api/imports/abc/file",
    // API paths keep the proxy even when they end in a static-file extension.
    "/api/exports/report.png",
    "/api/template.txt",
    // Prefix boundaries: only whole segments are public.
    "/loginx",
    "/login-admin",
    "/setupx",
    "/api/authx",
    "/api/storage/localx",
    "/request-demo-x",
    "/index",
    // Unknown/probe paths still get the sign-in redirect.
    "/wp-login.php",
    "/.env",
    "/admin",
  ])("%s", (url) => {
    expect(runs(url)).toBe(true)
  })
})

describe("proxy behaviour on matched paths (unchanged)", () => {
  const req = (url: string, init: { method?: string; headers?: Record<string, string> } = {}) =>
    new NextRequest(new URL(url, "https://mis.example.test"), { method: init.method ?? "GET", headers: init.headers })

  it("redirects a signed-out page request to /login with next", () => {
    const res = proxy(req("/dashboard/leads?page=2"))
    expect(res.status).toBe(307)
    const loc = new URL(res.headers.get("location")!)
    expect(loc.pathname).toBe("/login")
    expect(loc.searchParams.get("next")).toBe("/dashboard/leads?page=2")
  })

  it("lets cookie-free GET health probes through but not other methods", () => {
    for (const path of ["/api/health", "/api/health/live", "/api/health/ready"]) {
      expect(proxy(req(path)).status).toBe(200)
      expect(proxy(req(path, { method: "POST" })).status).not.toBe(200)
    }
  })

  it("answers 401 to a signed-out API request", async () => {
    const res = proxy(req("/api/organisations/current"))
    expect(res.status).toBe(401)
  })

  it("lets a request with a session cookie through (the server re-checks the session)", () => {
    const res = proxy(req("/dashboard", { headers: { cookie: "mis.session_token=abc.def" } }))
    expect(res.headers.get("x-middleware-next")).toBe("1")
  })

  it("blocks a cross-site POST to /api/demo-request", () => {
    const res = proxy(
      req("/api/demo-request", { method: "POST", headers: { origin: "https://evil.example", "sec-fetch-site": "cross-site" } }),
    )
    expect(res.status).toBe(403)
  })

  it("lets a same-origin POST to /api/demo-request through without a session", () => {
    const res = proxy(
      req("/api/demo-request", { method: "POST", headers: { origin: "https://mis.example.test", "sec-fetch-site": "same-origin" } }),
    )
    expect(res.headers.get("x-middleware-next")).toBe("1")
  })

  it("blocks a cross-site POST to a protected API even with a session cookie", () => {
    const res = proxy(
      req("/api/organisations", { method: "POST", headers: { origin: "https://evil.example", cookie: "mis.session_token=abc.def" } }),
    )
    expect(res.status).toBe(403)
  })

  it("sets the pathname header itself, replacing any client-supplied value (two-step enrolment gate)", () => {
    const res = proxy(
      req("/dashboard/leads", {
        headers: { cookie: "mis.session_token=abc.def", "x-mis-pathname": "/dashboard/account/security" },
      }),
    )
    expect(res.headers.get("x-middleware-request-x-mis-pathname")).toBe("/dashboard/leads")
  })
})
