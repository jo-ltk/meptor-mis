/**
 * Optimistic route protection: redirects visitors without a session cookie to /login?next=<path>.
 * Public: the marketing site ("/", /request-demo, /get-started) and /login. A signed-in visitor on /login is sent on by the
 * login page itself, which checks the real session (a cookie-only check here would loop on an expired cookie).
 * This is only a convenience – every page, server action and API route re-checks the session and the
 * user's role on the server (src/lib/session.ts).
 */
import { NextResponse, type NextRequest } from "next/server"
import { getSessionCookie } from "better-auth/cookies"
import { serverEnv } from "@/config/server"
import { allowedHostsFor, isCrossSiteMutation } from "@/lib/csrf"
import { clientProfile, pathHiddenForProfile } from "@/lib/client-profile"
import { PATHNAME_HEADER, REQUEST_ID_HEADER } from "@/lib/request-id"

/** "/" is matched exactly; everything else here is a path prefix. Most of these never reach the proxy (see config.matcher). */
const PUBLIC = [
  "/login",
  "/request-demo",
  "/get-started",
  "/start-demo",
  "/setup",
  "/privacy",
  "/terms",
  "/contact",
  "/api/auth",
  "/api/storage/local",
  "/api/webhooks/razorpay",
]
/** Public endpoints that still get the cross-site mutation check (the others verify their own origin or signature). */
/** Uptime / deploy probes: cookie-free GET only (they expose no tenant data). */
const HEALTH = ["/api/health", "/api/health/live", "/api/health/ready"]
const PUBLIC_CHECKED = ["/api/demo-request", "/api/demo/start"]

/**
 * Passes the request on. A client can never supply the render request id: it is removed here, and set only for a signed-in
 * GET that is not a server action, so lookups are shared within one page render but never across a mutation (request-memo.ts).
 * The pathname header is likewise always replaced with the real one (the dashboard layout's
 * two-step enrolment gate reads it; see request-id.ts).
 */
function pass(request: NextRequest, withRequestId = false) {
  const headers = new Headers(request.headers)
  headers.delete(REQUEST_ID_HEADER)
  headers.set(PATHNAME_HEADER, request.nextUrl.pathname)
  // MIS_REQUEST_MEMO=off turns the shared lookups off without a code change: every lookup then reads afresh, as before.
  if (withRequestId && serverEnv.MIS_REQUEST_MEMO !== "off" && request.method === "GET" && !headers.has("next-action"))
    headers.set(REQUEST_ID_HEADER, crypto.randomUUID())
  return NextResponse.next({ request: { headers } })
}

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl
  // No address of this app holds a NUL character, and PostgreSQL refuses one: every search and filter would answer with a server error.
  if ((pathname + search).includes("%00")) return new NextResponse("Bad request.", { status: 400 })
  if (request.method === "GET" && HEALTH.includes(pathname)) return pass(request)
  const publicChecked = PUBLIC_CHECKED.includes(pathname)
  const isPublic = pathname === "/" || PUBLIC.some((p) => pathname === p || pathname.startsWith(p + "/"))
  if (isPublic && !publicChecked) return pass(request)
  if (pathname.startsWith("/api/") && isCrossSiteMutation(request.method, request.headers, allowedHostsFor(request))) {
    return NextResponse.json({ error: "Cross-site request blocked." }, { status: 403 })
  }
  if (publicChecked) return pass(request)
  if (!getSessionCookie(request, { cookiePrefix: serverEnv.AUTH_COOKIE_PREFIX || "mis" })) {
    if (pathname.startsWith("/api/")) return NextResponse.json({ error: "Please sign in." }, { status: 401 })
    // Only known protected pages bounce to login; unknown URLs fall through to the real 404 page (QA B7).
    if (pathname === "/dashboard" || pathname.startsWith("/dashboard/")) {
      const url = new URL("/login", request.url)
      url.searchParams.set("next", pathname + request.nextUrl.search)
      return NextResponse.redirect(url)
    }
    return pass(request)
  }
  // Recruitment-client profile: the modules this client does not use are not offered at all (data and roles are untouched).
  if (pathHiddenForProfile(clientProfile(serverEnv), pathname)) {
    if (pathname.startsWith("/api/")) return NextResponse.json({ error: "Not found." }, { status: 404 })
    return NextResponse.redirect(new URL("/dashboard?denied=1", request.url))
  }
  return pass(request, true)
}

/**
 * The proxy runs on the Node.js runtime, so on Vercel every matched request is a Fluid function invocation (billed Active CPU).
 * Paths the proxy would only pass through are therefore left out of the matcher, so they are served straight from the CDN:
 * - the PUBLIC paths above (the marketing pages and /login* are prerendered static HTML; /setup and the public API routes do their
 *   own checks). /api/demo-request is NOT excluded: it still needs the cross-site check below.
 * - "/" itself, and static files outside /api (robots.txt, images, fonts, …).
 * Vercel also tests the matcher against the RSC forms of a path (/login.rsc, /login.segments/…, "/" as /index.rsc), so each
 * excluded page ends at "/", end of path, or one of those suffixes; "/loginx" and "/dashboard.rsc" still match.
 * Everything else, including every /api route not listed and any new page, still runs the proxy (deny by default).
 * Keep this list in step with PUBLIC (tests/proxy-matcher.test.ts checks both). The value must stay a literal: Next reads it at build time.
 */
export const config = {
  matcher: [
    "/((?!$|index(?:\\.rsc$|\\.segments/)|(?:login|request-demo|get-started|start-demo|setup|api/auth|api/storage/local|api/webhooks/razorpay)(?:/|$|\\.rsc$|\\.segments/|\\.json$)|_next/static|_next/image|lottie/|(?!api/).*\\.(?:svg|png|jpg|jpeg|gif|webp|avif|ico|bmp|woff2?|ttf|otf|txt|xml|webmanifest|map)$).*)",
  ],
}
