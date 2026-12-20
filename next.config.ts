import type { NextConfig } from "next"
import { buildCsp } from "./src/lib/release/csp"
import { siteConfig } from "./src/config/site"

const nextConfig: NextConfig = {
  // Separate build folder for the demo dev server (pnpm dev:demo) so it can run beside `pnpm dev`.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  cacheComponents: true,
  partialPrefetching: true,
  // PGlite ships WebAssembly + data files; ExcelJS is large – keep both as plain Node packages.
  serverExternalPackages: ["@electric-sql/pglite", "exceljs"],
  // Migrations are read from ./drizzle at runtime (local PGlite / AUTO_MIGRATE).
  // Invoice PDFs embed Inter (₹ glyph) and the built-in Meptor logo from ./assets at runtime.
  outputFileTracingIncludes: {
    "/**": ["./drizzle/**/*"],
    "/api/business-development/invoices/*/pdf": ["./assets/fonts/inter/*.ttf", "./assets/brand/*"],
    "/invoices/*": ["./assets/brand/*"],
  },
  experimental: {
    // Staff data must never be served from the client router cache after a mutation
    // (archive/quotation/income/user counts went stale on soft navigation, TEST17).
    staleTimes: { dynamic: 0, static: 180 },
    globalNotFound: true,
    serverActions: { bodySizeLimit: "2mb" },
  },
  poweredByHeader: false,
  // Lead forms hidden (siteConfig.leadForms): their pages send visitors to the self-serve sign-up. Temporary, so it can be switched back.
  async redirects() {
    // /demo is a common guess for the demo page (it 404'd): send it to whichever demo/request screen is live.
    const demo = {
      source: "/demo",
      destination: siteConfig.leadForms ? siteConfig.routes.requestDemo : siteConfig.routes.getStarted,
      permanent: false,
    }
    if (siteConfig.leadForms) return [demo]
    const to: string = siteConfig.routes.getStarted
    return [
      demo,
      ...[siteConfig.routes.requestDemo, siteConfig.routes.startDemo].map((source) => ({ source, destination: to, permanent: false })),
      { source: "/start-demo/setup", destination: siteConfig.routes.setup, permanent: false },
    ]
  },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
          // Browsers ignore this over plain http, so it is harmless locally. No includeSubDomains/preload on purpose.
          { key: "Strict-Transport-Security", value: "max-age=31536000" },
          { key: "Content-Security-Policy", value: buildCsp() },
          { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
        ],
      },
    ]
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
}

export default nextConfig
