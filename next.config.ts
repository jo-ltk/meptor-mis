import type { NextConfig } from "next"
import { checkEnv } from "./src/config/check"
import { buildCsp } from "./src/lib/release/csp"
import { siteConfig } from "./src/config/site"

// A Vercel build with a missing or wrong setting stops here, so the running site stays up on the previous build.
if (process.env.VERCEL === "1") checkEnv(process.env)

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
    "/api/business-development/quotations/*/pdf": ["./assets/fonts/inter/*.ttf", "./assets/brand/*"],
    "/api/organisations/current/billing/receipts/*": ["./assets/fonts/inter/*.ttf"],
    "/invoices/*": ["./assets/brand/*"],
  },
  // Function Storage: keep local-only/heavy files out of every Vercel function.
  // PGlite (WASM + data) is only for local/demo `pglite:` URLs; production uses
  // Supabase Postgres. Migration snapshots are drizzle-kit history — the runtime
  // migrator only needs the .sql files + meta/_journal.json. Docs/tests/e2e are
  // never read at runtime.
  outputFileTracingExcludes: {
    "/**": [
      "./node_modules/@electric-sql/pglite/**",
      "./drizzle/meta/*_snapshot.json",
      "./docs/**",
      "./tests/**",
      "./e2e/**",
    ],
  },
  experimental: {
    globalNotFound: true,
    serverActions: { bodySizeLimit: "2mb" },
    // The kept build cache once shipped new pages with the old globals.css, so every production build starts fresh.
    turbopackFileSystemCacheForBuild: false,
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
    // Guessed/bookmarked dashboard aliases (QA found these 404): send each to the real page.
    const aliases = [
      ["/dashboard/work-orders", "/dashboard/work"],
      ["/dashboard/import-history", "/dashboard/imports/history"],
      ["/dashboard/org", "/dashboard/admin/organisation"],
      ["/dashboard/organisation", "/dashboard/admin/organisation"],
      ["/dashboard/users", "/dashboard/admin/users"],
      ["/dashboard/settings", "/dashboard/admin/settings"],
      ["/dashboard/branding", "/dashboard/admin/settings/branding"],
      ["/dashboard/modules", "/dashboard/admin/settings/modules"],
      ["/dashboard/audit", "/dashboard/admin/audit"],
      ["/dashboard/archived", "/dashboard/admin/archived"],
      ["/dashboard/security", "/dashboard/account/security"],
      ["/dashboard/admin/security", "/dashboard/account/security"],
    ].map(([source, destination]) => ({ source, destination, permanent: false }))
    if (siteConfig.leadForms) return [demo, ...aliases]
    const to: string = siteConfig.routes.getStarted
    return [
      demo,
      ...aliases,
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
          // Nginx holds a page back until it is complete unless it is told not to; the app sends pages in parts.
          { key: "X-Accel-Buffering", value: "no" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
          // Browsers ignore this over plain http, so it is harmless locally. No includeSubDomains/preload on purpose.
          { key: "Strict-Transport-Security", value: "max-age=31536000" },
          { key: "Content-Security-Policy", value: buildCsp(process.env) },
          // allow-popups: a bank's login page opens in its own window during a payment and has to report back.
          { key: "Cross-Origin-Opener-Policy", value: "same-origin-allow-popups" },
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
