# Meptor MIS — Lighthouse optimisation report (17 Dec 2026, final mission)

Fresh audits this session: Lighthouse 13.8.0 (via `pnpm dlx`, no dependency added), system Chrome, against the isolated production build (`next build` + `next start`, `.data/e2e-isolated/env.mjs`, throw-away PGlite). Default form factor is mobile (simulated Moto G / Slow-4G throttling) unless stated desktop preset. Host is a loaded local Windows machine (many stray node processes), so performance scores are pessimistic vs Vercel; treat them as relative, not absolute. Authenticated routes were not audited with Lighthouse (no shared session cookie in CLI); they are covered by Playwright layout/a11y checks instead. Dashboard routes carry `robots: { index: false, follow: false }` (`src/app/(app)/layout.tsx`) — never index private pages.

## Scores (3 runs per route, mobile unless noted)

| Route | Perf | Accessibility | Best Practices | SEO |
|---|---|---|---|---|
| `/` before fixes | 39 / 39 / 40 | 91 / 91 / 91 | 100 | 100 |
| `/` after fixes | 39 / 38 / 39 | 100 / 96 / 100 | 100 | 100 |
| `/` after wordmark fix | 39 / 39 / 39 | 100 / 100 / 100 | 100 | 100 |
| `/` desktop preset (1 run) | 59 | 96 | 100 | 100 |
| `/login` | 83 / 81 (+75 perf-only run) | 100 | 100 | 100 |
| `/login` desktop preset (1 run) | 99 | 100 | 100 | 100 |
| `/get-started` | 75 / 77 / 78 | 100 | 100 | 100 |

Prior reported baseline (Perf 99 / A11y 100 / BP 96 / SEO 63) is consistent with desktop-preset measurement of app pages (login desktop = 99 here). Best Practices is now 100 on all tested routes (was 96). SEO is 100 on all tested public routes (was 63) following the page-description work already merged in PR #38.

## Fixes made (home page accessibility 91 → 100)

| Failed audit | Root cause | Fix | Files |
|---|---|---|---|
| `color-contrast` (`.hrx-note`, 3.72:1) | `rgba(255,255,255,0.82)` over green tray | Solid `#ffffff` | `src/styles/meptor/scenes.css` |
| `heading-order` (`h4.label` after `h2`) | Footer sub-headings skipped `h3` | `h4` → `h3` (same class/visuals) | `src/components/landing/Closing.tsx` |
| `link-in-text-block` (`/login` in `.cta-alt`) | No underline, low contrast vs surrounding text | `text-decoration: underline` | `src/styles/meptor/scenes.css` |
| `label-content-name-mismatch` (wordmark) | `aria-label` ("…, back to top") ≠ visible text | Removed `aria-label`; accessible name now comes from visible text | `src/components/landing/Nav.tsx` |

One intermediate run scored 96 from two run-dependent audits (animated `.band-track .f3` colour caught mid-animation; wordmark mismatch before its final fix). The final three runs are 100/100/100.

## Remaining performance opportunities (not fixed this round)

Home-page performance (mobile 39, desktop 59 on this host) is dominated by: LCP image delivery/discovery, unused JavaScript/CSS, legacy-JS transpilation, forced reflow, and boot-up/main-thread work from GSAP/Lottie animation bundles. These are design-carrying costs on the marketing page. Fixing them properly (image sizing/`next/image`, code-splitting animation, deferring below-fold scenes) is a separate measured change; do not trade away the design or accessibility for a local score. Re-measure on staging/Vercel with desktop + mobile presets before prioritising. Login/get-started performance (75–83 mobile, 99 desktop for login) is acceptable.

CSP note: the `unsafe-inline` script/style allowances remain (required by Next.js Cache Components static shells; see `src/lib/release/csp.ts`). This does not appear as a Lighthouse Best Practices failure (BP = 100) and must not be "fixed" by weakening the policy further.
