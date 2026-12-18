import { ShotFrame } from "@/components/site-ui/ShotFrame"

export function Analytics() {
  return (
    <section className="night grain grain--light on-dark" id="analytics" data-nav="dark" aria-labelledby="an-title">
      <div className="an-stage" data-m="anstage">
        <div className="an-stars" aria-hidden="true"></div>
        <div className="an-head wrap" data-m="anhead">
          <p className="label">( 07 ) Analytics</p>
          <h2 className="hd" id="an-title" style={{ fontSize: "clamp(40px, 5vw, 72px)" }}>
            <span className="b">See your entire business</span> <span className="lt">at a glance.</span>
          </h2>
          <p className="lead">Leads, jobs, placements, revenue and performance from every module on one dashboard.</p>
          <p className="note">Sample figures.</p>
        </div>
        <div className="an-cam">
          <div className="an-world" data-m="anworld">
            <ShotFrame name="analyticsScreen" dataZ={-2600} className="an-shot" />
            <div className="ap ap1" data-z="-300">
              <div className="mp-kpi mp-kpi--night">
                <div className="mp-kpi-top">
                  Candidate leads <span>Nov</span>
                </div>
                <b data-count="1284">1,284</b>
                <span className="mp-kpi-delta">+18% vs Oct</span>
              </div>
            </div>
            <div className="ap ap2" data-z="-700">
              <div className="mp-kpi mp-kpi--night">
                <div className="mp-kpi-top">
                  Employer leads <span>Nov</span>
                </div>
                <b data-count="342">342</b>
                <span className="mp-kpi-delta">+9% vs Oct</span>
              </div>
            </div>
            <div className="ap ap3" data-z="-1100">
              <div className="mp-kpi mp-kpi--night">
                <div className="mp-kpi-top">
                  Active jobs <span>Today</span>
                </div>
                <b data-count="57">57</b>
                <span className="mp-kpi-delta">12 opened this week</span>
              </div>
            </div>
            <div className="ap ap4" data-z="-1500">
              <div className="mp-kpi mp-kpi--night">
                <div className="mp-kpi-top">
                  Successful placements <span>2026</span>
                </div>
                <b data-count="311">311</b>
                <span className="mp-kpi-delta">26 this month</span>
              </div>
            </div>
            <div className="ap ap5" data-z="-1900">
              <div className="mp-kpi mp-kpi--night">
                <div className="mp-kpi-top">
                  Monthly revenue <span>Nov</span>
                </div>
                <b data-count="1840500" data-inr="">
                  ₹18,40,500
                </b>
                <div className="mp-kpi-bars" aria-hidden="true">
                  <span className="h1"></span>
                  <span className="h2"></span>
                  <span className="h3"></span>
                  <span className="h4"></span>
                  <span className="h5"></span>
                  <span className="h6"></span>
                </div>
              </div>
            </div>
            <div className="ap ap6" data-z="-2200">
              <div className="mp-kpi mp-kpi--night">
                <div className="mp-kpi-top">
                  Business performance <span>6 months</span>
                </div>
                <b>67%</b>
                <span className="mp-kpi-delta">Quotation win rate</span>
                <svg className="spark" viewBox="0 0 200 44" preserveAspectRatio="none" aria-hidden="true">
                  <path
                    d="M2 38 L30 32 L58 34 L86 24 L114 26 L142 16 L170 18 L198 6"
                    pathLength={1}
                    vectorEffect="non-scaling-stroke"
                  ></path>
                </svg>
              </div>
            </div>
          </div>
        </div>
        <div className="an-words" aria-hidden="true" data-m="anwords">
          at a glance · at a glance
        </div>
      </div>
    </section>
  )
}
