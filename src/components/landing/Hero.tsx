import { Photo } from "@/components/site-ui/Photo"
import { getStartedHref, siteConfig } from "@/config/site"
import { AccountCta, SignedOutOnly } from "./AccountCtas"
import { HeroTitle3D } from "./HeroTitle3D"

/**
 * Hero: a short headline over a rounded photo window. On scroll the photo frame grows to the full screen, then a white headline with a short description rises over it before the next scene.
 */
export function Hero() {
  return (
    <section className="hero grain" id="platform" data-nav="light" aria-labelledby="hero-title">
      <span id="top"></span>
      <div className="hero-stage" data-m="hero">
        <div className="hero-copy wrap" data-m="herotype">
          <p className="label hero-label" data-in="">
            ( Business management, hosted for your company )
          </p>
          <h1 id="hero-title">
            <span className="sr">One Platform.</span>
            <span className="h-tilt" data-m="tilt">
              <HeroTitle3D />
            </span>
          </h1>
          <div className="hero-row">
            <p className="h-sub line-mask">
              <span data-m="hsub">
                Complete business <span className="lt">control.</span>
              </span>
            </p>
          </div>
          <div className="hero-cta">
            <AccountCta className="mp-btn mp-btn--primary" signedOutHref={getStartedHref} signedOutLabel="Get Started" />
            <SignedOutOnly>
              <a className="mp-btn mp-btn--ghost mp-btn--plain" href={siteConfig.routes.login}>
                Login
              </a>
            </SignedOutOnly>
          </div>
        </div>
        <div className="hero-photo wrap" data-m="photo">
          <div className="hero-frame" data-m="frame">
            <div className="hero-pic" data-m="pic">
              <Photo name="hero" priority sizes="100vw" />
            </div>
            <span className="hero-curtain" aria-hidden="true" data-m="hcurtain"></span>
          </div>
        </div>
        <div className="hero-panel wrap" data-m="panel">
          <p className="hero-panel-h">
            <span className="hp-line">
              <span>Every team.</span>
            </span>{" "}
            <span className="hp-line">
              <span>One place.</span>
            </span>
          </p>
          <p className="hero-panel-t">
            Recruitment, HR services, business development and finance in one workspace, so everyone works from the same numbers.
          </p>
        </div>
        <div className="hero-blob" aria-hidden="true" data-m="blob"></div>
      </div>
    </section>
  )
}
