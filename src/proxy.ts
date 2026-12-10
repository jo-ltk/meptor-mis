/**
 * Optimistic route protection: redirects visitors without a session cookie to /login?next=<path>.
 * Public: the marketing site ("/", /request-demo, /get-started) and /login. A signed-in visitor on /login is sent on by the
 * login page itself, which checks the real session (a cookie-only check here would loop on an expired cookie).
 * This is only a convenience – every page, server action and API route re-checks the session and the
 * user's role on the server (src/lib/session.ts).
 */
import { NextResponse, type NextRequest } from "next/server"
import { getSessionCookie } from "better-auth/cookies"
import { allowedHostsFor, isCrossSiteMutation } from "@/lib/csrf"
import { clientProfile, pathHiddenForProfile } from "@/lib/client-profile"

/** "/" is matched exactly; everything else here is a path prefix. */
const PUBLIC = ["/login", "/request-demo", "/get-started", "/setup", "/api/auth", "/api/storage/local", "/api/webhooks/razorpay"]
/** Public endpoints that still get the cross-site mutation check (the others verify their own origin or signature). */
const PUBLIC_CHECKED = ["/api/demo-request"]

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl
  const publicChecked = PUBLIC_CHECKED.includes(pathname)
  const isPublic = pathname === "/" || PUBLIC.some((p) => pathname === p || pathname.startsWith(p + "/"))
  if (isPublic && !publicChecked) return NextResponse.next()
  if (pathname.startsWith("/api/") && isCrossSiteMutation(request.method, request.headers, allowedHostsFor(request))) {
    return NextResponse.json({ error: "Cross-site request blocked." }, { status: 403 })
  }
  if (publicChecked) return NextResponse.next()
  if (!getSessionCookie(request, { cookiePrefix: process.env.AUTH_COOKIE_PREFIX || "mis" })) {
    if (pathname.startsWith("/api/")) return NextResponse.json({ error: "Please sign in." }, { status: 401 })
    const url = new URL("/login", request.url)
    url.searchParams.set("next", pathname + request.nextUrl.search)
    return NextResponse.redirect(url)
  }
  // Recruitment-client profile: the modules this client does not use are not offered at all (data and roles are untouched).
  if (pathHiddenForProfile(clientProfile(), pathname)) {
    if (pathname.startsWith("/api/")) return NextResponse.json({ error: "Not found." }, { status: 404 })
    return NextResponse.redirect(new URL("/dashboard?denied=1", request.url))
  }
  return NextResponse.next()
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|woff2)$).*)"],
}
