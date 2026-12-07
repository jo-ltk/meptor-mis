/**
 * Optimistic route protection: redirects visitors without a session cookie to /login.
 * This is only a convenience – every page, server action and API route re-checks the session and the
 * user's role on the server (src/lib/session.ts).
 */
import { NextResponse, type NextRequest } from "next/server"
import { getSessionCookie } from "better-auth/cookies"
import { allowedHostsFor, isCrossSiteMutation } from "@/lib/csrf"
import { clientProfile, pathHiddenForProfile } from "@/lib/client-profile"

const PUBLIC = ["/login", "/setup", "/api/auth", "/api/storage/local", "/api/webhooks/razorpay"]

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl
  if (PUBLIC.some((p) => pathname === p || pathname.startsWith(p + "/"))) return NextResponse.next()
  if (pathname.startsWith("/api/") && isCrossSiteMutation(request.method, request.headers, allowedHostsFor(request))) {
    return NextResponse.json({ error: "Cross-site request blocked." }, { status: 403 })
  }
  if (!getSessionCookie(request, { cookiePrefix: process.env.AUTH_COOKIE_PREFIX || "mis" })) {
    if (pathname.startsWith("/api/")) return NextResponse.json({ error: "Please sign in." }, { status: 401 })
    const url = new URL("/login", request.url)
    if (pathname !== "/") url.searchParams.set("next", pathname)
    return NextResponse.redirect(url)
  }
  // Recruitment-client profile: the modules this client does not use are not offered at all (data and roles are untouched).
  if (pathHiddenForProfile(clientProfile(), pathname)) {
    if (pathname.startsWith("/api/")) return NextResponse.json({ error: "Not found." }, { status: 404 })
    return NextResponse.redirect(new URL("/?denied=1", request.url))
  }
  return NextResponse.next()
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)"],
}
