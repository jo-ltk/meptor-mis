import { CurtainLink } from "@/components/site-ui/CurtainLink"
import { formatInr, getStartedHref, siteConfig } from "@/config/site"
const routes = siteConfig.routes
import { AccountCta } from "./AccountCtas"

export function Pricing() {
  return (
    <section className="price" id="pricing" data-nav="light" aria-labelledby="price-title">
      <div className="price-grid wrap">
        <div className="price-copy">
          <p className="label">( 09 ) Pricing</p>
          <h2 className="hd" id="price-title" data-lines="">
            <span className="line-mask b">
              <span>Own your business</span>
            </span>{" "}
            <span className="line-mask lt">
              <span>management software.</span>
            </span>
          </h2>
          <p className="lead">
            One licence, one payment. Recruitment, HR services and business development, hosted for your company — no server of your own to
            run.
          </p>
          <div className="mp-stats">
            <div className="mp-stat">
              <b>3</b>
              <small>Business modules included</small>
            </div>
            <div className="mp-stat">
              <b>1</b>
              <small>One-time payment</small>
            </div>
            <div className="mp-stat">
              <b>1</b>
              <small>Database, owned by you</small>
            </div>
          </div>
        </div>
        <div className="lic-wrap" data-m="licwrap">
          <article className="mp-licence" data-m="lic" aria-label={`Meptor MIS licence, ${formatInr(siteConfig.licencePrice)} one-time`}>
            <div className="mp-licence-top">
              <span>Meptor MIS licence</span>
              <span>One-time</span>
            </div>
            <div>
              <div className="mp-price">
                <span data-m="price" data-amount={siteConfig.licencePrice}>
                  {formatInr(siteConfig.licencePrice)}
                </span>
              </div>
              <p className="mp-price-sub">One-time licence. Your own private workspace, hosted on Vercel with your data in Supabase.</p>
            </div>
            <div className="mp-licence-cut" aria-hidden="true"></div>
            <ul>
              <li>Recruitment management</li>
              <li>HR services</li>
              <li>Business development</li>
              <li>Income and expense tracking</li>
              <li>Reports and analytics</li>
              <li>User and role management</li>
              <li>Notifications and activity tracking</li>
              <li>Company branding</li>
            </ul>
            <div className="lic-actions">
              <AccountCta className="mp-btn mp-btn--primary mag" signedOutHref={getStartedHref} signedOutLabel="Get Started">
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
              {siteConfig.leadForms && (
                <CurtainLink className="mp-btn mp-btn--ghost mp-btn--plain" href={routes.requestDemo}>
                  Request a Demo
                </CurtainLink>
              )}
            </div>
            <span className="lic-sheen" aria-hidden="true" data-m="sheen"></span>
            <div className="lic-serial">
              <span>Licence holder: your company</span>
              <span>Hosted on: Vercel · Data: Supabase</span>
            </div>
          </article>
        </div>
      </div>
    </section>
  )
}
