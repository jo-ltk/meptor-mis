import { CurtainLink } from "@/components/site-ui/CurtainLink"
import { getStartedHref, siteConfig } from "@/config/site"
const routes = siteConfig.routes
import { Wordmark } from "@/components/site-ui/Wordmark"
import { AccountCta, SignedInOnly, SignedOutOnly } from "./AccountCtas"

export function Closing() {
  return (
    <section className="cta on-dark sheet" id="cta" data-nav="dark" aria-labelledby="cta-title">
      <div className="cta-stage wrap" data-m="ctastage">
        <div>
          <p className="label" style={{ marginBottom: "28px" }}>
            ( 10 ) Get going
          </p>
          <h2 className="cta-h" id="cta-title" data-m="ctah">
            <span className="wd">Ready</span> <span className="wd">to</span> <span className="wd">bring</span>{" "}
            <span className="wd">your</span> <span className="wd">business</span> <span className="wd lt">together?</span>
          </h2>
          <div className="cta-merge" data-m="ctamerge">
            <span className="cm cm1" aria-hidden="true">
              Recruitment
            </span>
            <span className="cm cm2" aria-hidden="true">
              HR Services
            </span>
            <span className="cm cm3" aria-hidden="true">
              Business Development
            </span>
            {siteConfig.leadForms ? (
              <>
                <AccountCta className="mp-btn mp-btn--signal cta-btn" signedOutHref={routes.requestDemo} signedOutLabel="Request a Demo">
                  <span className="mp-disc">
                    <svg viewBox="0 0 16 16" aria-hidden="true">
                      <path
                        d="M5 11L11 5M6 5h5v5"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.8"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      ></path>
                    </svg>
                  </span>
                </AccountCta>
                <SignedOutOnly>
                  <CurtainLink className="mp-btn mp-btn--light mp-btn--plain" href={routes.startDemo}>
                    Start Free Demo
                  </CurtainLink>
                </SignedOutOnly>
              </>
            ) : (
              <AccountCta className="mp-btn mp-btn--signal cta-btn" signedOutHref={getStartedHref} signedOutLabel="Get Started">
                <span className="mp-disc">
                  <svg viewBox="0 0 16 16" aria-hidden="true">
                    <path
                      d="M5 11L11 5M6 5h5v5"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.8"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    ></path>
                  </svg>
                </span>
              </AccountCta>
            )}
          </div>
          {siteConfig.leadForms ? (
            <p className="cta-alt">
              <SignedOutOnly>
                Ready to buy? <CurtainLink href={routes.getStarted}>Get Started</CurtainLink>. Want to try it first?{" "}
                <CurtainLink href={routes.startDemo}>Start Free Demo</CurtainLink>. Already a customer?{" "}
                <CurtainLink href={routes.login}>Login</CurtainLink>.
              </SignedOutOnly>
              <SignedInOnly>
                Already signed in? <CurtainLink href={routes.dashboard}>Open dashboard</CurtainLink>.
              </SignedInOnly>
            </p>
          ) : (
            <p className="cta-alt">
              <SignedOutOnly>
                Already a customer? <CurtainLink href={routes.login}>Login</CurtainLink>.
              </SignedOutOnly>
              <SignedInOnly>
                Already signed in? <CurtainLink href={routes.dashboard}>Open dashboard</CurtainLink>.
              </SignedInOnly>
            </p>
          )}
        </div>
      </div>
      <footer className="foot wrap">
        <div>
          <Wordmark href="#top" style={{ color: "#f1f0ea" }} />
          <p>Business management for recruitment, HR services and business development, hosted for your company on a one-time licence.</p>
        </div>
        <div>
          <h3 className="label">Platform</h3>
          <nav aria-label="Platform">
            <a href="#recruitment">Recruitment</a>
            <a href="#hr">HR Services</a>
            <a href="#bizdev">Business Development</a>
            <a href="#analytics">Analytics</a>
            <a href="#pricing">Pricing</a>
          </nav>
        </div>
        <div>
          <h3 className="label">Account</h3>
          <nav aria-label="Account">
            <AccountCta signedOutHref={routes.login} signedOutLabel="Login" />
            <SignedOutOnly>
              {siteConfig.leadForms && <CurtainLink href={routes.requestDemo}>Request a Demo</CurtainLink>}
              <CurtainLink href={getStartedHref}>Get Started</CurtainLink>
            </SignedOutOnly>
            <a href="/privacy">Privacy</a>
            <a href="/terms">Terms</a>
            <a href="/contact">Contact</a>
          </nav>
        </div>
        <div className="foot-mark" aria-hidden="true" data-m="footmark">
          <span>M</span>
          <span>e</span>
          <span>p</span>
          <span>t</span>
          <span>o</span>
          <span>r</span>
        </div>
        <div className="foot-base">
          <span>© 2026 Meptor MIS</span>
          <span>Figures shown in product panels are sample data.</span>
        </div>
      </footer>
    </section>
  )
}
