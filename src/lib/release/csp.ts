/**
 * Content-Security-Policy for Meptor MIS.
 *
 * The app uses Cache Components / partial prefetching, which Next.js documents as incompatible with nonce-based CSP
 * (static shells cannot carry a per-request nonce). We therefore use the documented "without nonces" policy:
 * scripts and styles only from this origin (+ the inline bootstrap scripts Next.js emits), and everything else locked
 * down: no plugins, no framing, no foreign form targets, no foreign base URI. Browser uploads go straight to the
 * Supabase Storage signed URL, so that single origin is allowed for fetch(). 'wasm-unsafe-eval' lets the browser read text from pictures
 * (drop-to-fill/read-picture.ts, WebAssembly from this origin); it does not allow eval().
 */
import { SENTRY_DSN } from "../sentry-dsn"

export function buildCsp(env: { NODE_ENV?: string; SUPABASE_URL?: string; NEXT_PUBLIC_SENTRY_DSN?: string } = process.env): string {
  const dev = env.NODE_ENV !== "production"
  let storageOrigin = ""
  try {
    if (env.SUPABASE_URL) storageOrigin = new URL(env.SUPABASE_URL).origin
  } catch {
    storageOrigin = ""
  }
  let sentryOrigin = ""
  try {
    const dsn = env.NEXT_PUBLIC_SENTRY_DSN === undefined ? SENTRY_DSN : env.NEXT_PUBLIC_SENTRY_DSN
    if (dsn) sentryOrigin = new URL(dsn).origin
  } catch {
    sentryOrigin = ""
  }
  const directives: Record<string, string[]> = {
    "default-src": ["'self'"],
    "script-src": ["'self'", "'unsafe-inline'", "'wasm-unsafe-eval'", "https://checkout.razorpay.com", ...(dev ? ["'unsafe-eval'"] : [])],
    "style-src": ["'self'", "'unsafe-inline'"],
    "img-src": ["'self'", "data:", "blob:", "https://*.razorpay.com"],
    "font-src": ["'self'", "data:"],
    // Sentry event ingest (browser and server SDKs post events directly to this origin).
    "connect-src": [
      "'self'",
      ...(storageOrigin ? [storageOrigin] : []),
      ...(sentryOrigin ? [sentryOrigin] : []),
      "https://*.razorpay.com",
      ...(dev ? ["ws:"] : []),
    ],
    // Razorpay's payment window (plan payments) is a frame from its own site.
    "frame-src": ["'self'", "https://*.razorpay.com"],
    "object-src": ["'none'"],
    "base-uri": ["'self'"],
    "form-action": ["'self'"],
    "frame-ancestors": ["'none'"],
    "worker-src": ["'self'", "blob:"],
    "manifest-src": ["'self'"],
  }
  const parts = Object.entries(directives).map(([k, v]) => `${k} ${v.join(" ")}`)
  if (!dev) parts.push("upgrade-insecure-requests")
  return parts.join("; ")
}
