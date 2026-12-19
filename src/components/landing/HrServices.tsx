import { ShotFrame } from "@/components/site-ui/ShotFrame"

export function HrServices() {
  return (
    <section className="hrx" id="hr" data-nav="light" data-opencard="" aria-labelledby="hr-title">
      <div className="hrx-stage wrap" data-m="hrstage">
        <header className="hrx-head">
          <div>
            <p className="label">( 05 ) HR Services</p>
            <h2 className="hd hrx-h" id="hr-title" data-lines="">
              <span className="line-mask b">
                <span>Bring your HR operations</span>
              </span>{" "}
              <span className="line-mask lt">
                <span>into focus.</span>
              </span>
            </h2>
          </div>
          <p className="lead" data-rise="">
            Services, people, clients and reports for every company you support, in one HR workspace.
          </p>
        </header>
        <div className="hrx-body">
          <div className="hrx-index" data-m="hrindex">
            <span className="hrx-bar" aria-hidden="true" data-m="hrbar"></span>
            <ol>
              <li className="hrx-item" data-k="0">
                <span className="n">01</span>
                <div>
                  <h3>HR service management</h3>
                  <p>Every HR service you offer, organised by client.</p>
                </div>
              </li>
              <li className="hrx-item" data-k="1">
                <span className="n">02</span>
                <div>
                  <h3>Employee and client records</h3>
                  <p>People, client companies and their history in one place.</p>
                </div>
              </li>
              <li className="hrx-item" data-k="2">
                <span className="n">03</span>
                <div>
                  <h3>HR activities</h3>
                  <p>Day-to-day HR work, logged as it happens.</p>
                </div>
              </li>
              <li className="hrx-item" data-k="3">
                <span className="n">04</span>
                <div>
                  <h3>Service tracking</h3>
                  <p>Each request followed from open to done.</p>
                </div>
              </li>
              <li className="hrx-item" data-k="4">
                <span className="n">05</span>
                <div>
                  <h3>HR reports</h3>
                  <p>Headcount, services and activity, ready to share.</p>
                </div>
              </li>
            </ol>
          </div>
          <div className="hrx-tray" data-m="hrtray">
            <div className="hrx-tray-top">
              <span className="label">HR workspace</span>
              <span className="hrx-count">
                <span data-m="hrcount">01</span> <small>/ 05</small>
              </span>
            </div>
            <ShotFrame name="hrScreen" dataM="hrshot" className="hrx-shot" />
            <div className="hrx-deck" data-m="hrdeck">
              <article className="hrx-card dk0" data-k="0">
                <div className="hc-top">
                  <b>HR services</b>
                  <span>4 active</span>
                </div>
                <ul className="hc-rows">
                  <li>
                    <span>
                      <b>Payroll processing</b>
                    </span>
                    <em>12 clients</em>
                  </li>
                  <li>
                    <span>
                      <b>Onboarding</b>
                    </span>
                    <em>8 clients</em>
                  </li>
                  <li>
                    <span>
                      <b>Compliance filings</b>
                    </span>
                    <em>6 clients</em>
                  </li>
                  <li>
                    <span>
                      <b>Leave administration</b>
                    </span>
                    <em>9 clients</em>
                  </li>
                </ul>
              </article>
              <article className="hrx-card dk1" data-k="1">
                <div className="hc-person">
                  <i>PN</i>
                  <div>
                    <b>Priya Nair</b>
                    <span>Payroll executive · Northwind Packaging</span>
                  </div>
                </div>
                <div className="hc-kv">
                  <div>
                    Employee ID <b>MPT-0142</b>
                  </div>
                  <div>
                    Joined <b>14 Mar 2024</b>
                  </div>
                  <div>
                    Client <b>Northwind Packaging</b>
                  </div>
                  <div>
                    Status <b>Active</b>
                  </div>
                </div>
              </article>
              <article className="hrx-card dk2" data-k="2">
                <div className="hc-top">
                  <b>Activity today</b>
                  <span>4 updates</span>
                </div>
                <ul className="hc-rows">
                  <li>
                    <span>
                      <b>10:42</b> Offer letter sent
                    </span>
                    <em>Priya</em>
                  </li>
                  <li>
                    <span>
                      <b>11:15</b> Leave approved
                    </span>
                    <em>Sana</em>
                  </li>
                  <li>
                    <span>
                      <b>12:30</b> Onboarding started
                    </span>
                    <em>Bluepeak</em>
                  </li>
                  <li>
                    <span>
                      <b>15:05</b> Policy acknowledged
                    </span>
                    <em>14 staff</em>
                  </li>
                </ul>
              </article>
              <article className="hrx-card dk3" data-k="3">
                <div className="hc-top">
                  <b>Open services</b>
                  <span>3 tracked</span>
                </div>
                <div className="hc-prog">
                  <div>
                    <p>
                      Onboarding · Bluepeak<span>3 of 5 steps</span>
                    </p>
                    <div className="hc-track">
                      <i className="w60"></i>
                    </div>
                  </div>
                  <div>
                    <p>
                      Payroll query · Northwind <span>Open</span>
                    </p>
                    <div className="hc-track">
                      <i className="w20"></i>
                    </div>
                  </div>
                  <div>
                    <p>
                      Compliance filing · Lakeview <span>Done</span>
                    </p>
                    <div className="hc-track">
                      <i className="w100"></i>
                    </div>
                  </div>
                </div>
              </article>
              <article className="hrx-card dk4" data-k="4">
                <div className="hc-top">
                  <b>Headcount by client</b>
                  <span>December</span>
                </div>
                <p className="hc-big">
                  248 <small>employees · 16 clients</small>
                </p>
                <div className="hc-bars">
                  <div>
                    <span>Bluepeak</span>
                    <span className="hc-bar">
                      <i className="w100"></i>
                    </span>
                    <span>118</span>
                  </div>
                  <div>
                    <span>Northwind</span>
                    <span className="hc-bar">
                      <i className="w71"></i>
                    </span>
                    <span>84</span>
                  </div>
                  <div>
                    <span>Lakeview</span>
                    <span className="hc-bar">
                      <i className="w39"></i>
                    </span>
                    <span>46</span>
                  </div>
                </div>
              </article>
            </div>
            <p className="hrx-cap" data-m="hrcap">
              HR service management
            </p>
            <p className="note hrx-note">Sample data.</p>
          </div>
        </div>
      </div>
    </section>
  )
}
