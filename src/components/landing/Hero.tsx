import { CurtainLink } from "@/components/site-ui/CurtainLink";
import { siteConfig } from "@/config/site";
const routes = siteConfig.routes;
import { Photo } from "@/components/site-ui/Photo";
import { HeroTitle3D } from "./HeroTitle3D";

export function Hero() {
  return (
    <section className="hero grain" id="platform" data-nav="light" aria-labelledby="hero-title">
      <span id="top"></span>
      <div className="hero-stage" data-m="hero">
        <div className="hero-top wrap">
          <p className="label" data-in="">( Self-hosted business management )</p>
          <ul className="hero-tags" aria-label="What Meptor covers">
            <li className="mp-tag" data-in="">Recruitment</li>
            <li className="mp-tag dot-moss" data-in="">HR Services</li>
            <li className="mp-tag dot-ember" data-in="">Business Development</li>
            <li className="mp-tag dot-ink t-x" data-in="">Finance</li>
            <li className="mp-tag dot-ink t-x" data-in="">Analytics</li>
          </ul>
        </div>
        <div className="hero-type wrap" data-m="herotype">
          <h1 id="hero-title">
            <span className="sr">One Platform.</span>
            <span className="h-tilt" data-m="tilt"><HeroTitle3D /></span>
            <span className="h-sub line-mask"><span data-m="hsub">Complete business <span className="lt">control.</span></span></span>
          </h1>
          <div className="hero-foot">
            <p className="lead" data-in="">Bring recruitment, HR services and business development together. Manage your operations, track performance and stay in control with Meptor MIS.</p>
            <div className="ctas" data-in="">
              <CurtainLink className="mp-btn mp-btn--primary mag" href={routes.requestDemo}>Request a Demo<span className="mp-disc"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5 11L11 5M6 5h5v5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"></path></svg></span></CurtainLink>
              <a className="mp-btn mp-btn--ghost mp-btn--down mag" href="#problems">Explore the Platform<span className="mp-disc"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v10M4 9l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"></path></svg></span></a>
            </div>
          </div>
        </div>
        <div className="hero-photo wrap" data-m="photo">
          <div className="hero-frame" data-m="frame">
            <div className="hero-pic" data-m="pic"><Photo name="hero" priority sizes="100vw" /></div>
            <div className="hk hk1" data-depth="300"><div className="mp-kpi"><div className="mp-kpi-top">Candidate leads <span>Nov</span></div><b>1,284</b><span className="mp-kpi-delta">+18% · sample</span></div></div>
            <div className="hk hk3" data-depth="420"><div className="mp-kpi"><div className="mp-kpi-top">Monthly revenue <span>Nov</span></div><b>₹18.4L</b><div className="mp-kpi-bars" aria-hidden="true"><span className="h1"></span><span className="h2"></span><span className="h3"></span><span className="h4"></span><span className="h5"></span><span className="h6"></span></div></div></div>
          </div>
          <div className="hero-blob hero-blob--m" aria-hidden="true" data-m="blobm"></div>
        </div>
        <div className="hero-blob" aria-hidden="true" data-m="blob"></div>
      </div>
    </section>
  );
}
