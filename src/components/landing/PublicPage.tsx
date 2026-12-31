import type { ReactNode } from "react"
import Link from "next/link"
import { getStartedHref, siteConfig } from "@/config/site"
import { Wordmark } from "@/components/site-ui/Wordmark"
import { AccountCta, SignedOutOnly } from "./AccountCtas"

const routes = siteConfig.routes

/**
 * Branded shell for the public text pages (Contact / Privacy / Terms): the same Meptor MIS wordmark,
 * header actions and footer as the landing page, instead of a bare unbranded document.
 */
export function PublicPage({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="mp-page">
      <header className="nav">
        <Wordmark href={routes.home} label="Meptor MIS home" />
        <div className="nav-actions">
          <SignedOutOnly>
            <Link className="nav-link" href={routes.login}>
              Login
            </Link>
          </SignedOutOnly>
          <AccountCta className="mp-btn mp-btn--primary mp-btn--plain" variant="start" />
        </div>
      </header>
      <main className="wrap" style={{ padding: "150px 24px 90px", maxWidth: 820, margin: "0 auto" }}>
        <p className="label">Meptor MIS</p>
        <h1 className="hd" style={{ marginTop: 14, fontSize: "clamp(38px, 5vw, 64px)" }}>
          {title}
        </h1>
        <div style={{ marginTop: 28, display: "grid", gap: 18, lineHeight: 1.7 }}>{children}</div>
      </main>
      <section className="cta on-dark" aria-label="Meptor MIS footer">
        <footer className="foot wrap">
          <div>
            <Wordmark href={routes.home} label="Meptor MIS home" style={{ color: "var(--on-forest)" }} />
            <p>Business management for recruitment, HR services and business development, hosted for your company on a one-time licence.</p>
          </div>
          <div>
            <h3 className="label">Platform</h3>
            <nav aria-label="Platform">
              <Link href="/#recruitment">Recruitment</Link>
              <Link href="/#hr">HR Services</Link>
              <Link href="/#bizdev">Business Development</Link>
              <Link href="/#analytics">Analytics</Link>
              <Link href="/#pricing">Pricing</Link>
            </nav>
          </div>
          <div>
            <h3 className="label">Account</h3>
            <nav aria-label="Account">
              <AccountCta variant="login" />
              <SignedOutOnly>
                <Link href={getStartedHref}>Get Started</Link>
              </SignedOutOnly>
              <Link href="/privacy">Privacy</Link>
              <Link href="/terms">Terms</Link>
              <Link href="/contact">Contact</Link>
            </nav>
          </div>
          <div className="foot-base">
            <span>© {siteConfig.copyrightYear} Meptor MIS</span>
            <span>Figures shown in product panels are sample data.</span>
          </div>
        </footer>
      </section>
    </div>
  )
}
