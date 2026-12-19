import { Photo } from "@/components/site-ui/Photo"

export function Modules() {
  return (
    <section className="modules sheet" id="modules" data-nav="light" aria-labelledby="mod-title">
      <header className="sc-head wrap">
        <p className="label">( 03 ) Modules</p>
        <h2 className="hd" id="mod-title" data-lines="">
          <span className="line-mask b">
            <span>Everything your business needs.</span>
          </span>{" "}
          <span className="line-mask lt">
            <span>Working together.</span>
          </span>
        </h2>
        <p className="lead" data-rise="">
          Three modules in one platform, with income and expense tracking, reports, users and notifications shared across all of them.
        </p>
      </header>
      <div className="stack wrap" data-m="stack">
        <article className="card mp-module ci0">
          <div className="card-shade" aria-hidden="true"></div>
          <div className="m-left">
            <span className="mp-module-n">01 / 03</span>
            <h3>Recruitment</h3>
            <p>Candidates, employers, openings and interviews in one pipeline, from first lead to placement.</p>
            <ul>
              <li>Candidate management</li>
              <li>Employer management</li>
              <li>Candidate leads</li>
              <li>Employer leads</li>
              <li>Job openings</li>
              <li>Recruitment pipeline</li>
              <li>Interview tracking</li>
              <li>Placement tracking</li>
            </ul>
            <a className="m-go" href="#recruitment">
              See recruitment in motion
              <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
                <path
                  d="M8 3v10M4 9l4 4 4-4"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                ></path>
              </svg>
            </a>
          </div>
          <div className="m-right">
            <div className="m-photo">
              <Photo name="recruitment" sizes="(min-width: 1024px) 58vw, 94vw" position="50% 30%" />
            </div>
            <div className="m-flow" aria-label="Sample pipeline">
              <span>
                <b>42</b> Applied
              </span>
              <span>
                <b>18</b> Screening
              </span>
              <span>
                <b>9</b> Interview
              </span>
              <span>
                <b>4</b> Placed
              </span>
            </div>
          </div>
        </article>
        <article className="card mp-module mp-module--hr ci1">
          <div className="card-shade" aria-hidden="true"></div>
          <div className="m-left">
            <span className="mp-module-n">02 / 03</span>
            <h3>HR Services</h3>
            <p>Every HR client, employee record and service request, in focus and up to date.</p>
            <ul>
              <li>HR client management</li>
              <li>Employee records</li>
              <li>HR activities</li>
              <li>Service tracking</li>
              <li>HR reporting</li>
            </ul>
            <a className="m-go" href="#hr">
              See HR services in motion
              <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
                <path
                  d="M8 3v10M4 9l4 4 4-4"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                ></path>
              </svg>
            </a>
          </div>
          <div className="m-right">
            <div className="m-photo">
              <Photo name="hr" sizes="(min-width: 1024px) 58vw, 94vw" />
            </div>
            <div className="m-flow" aria-label="Sample HR figures">
              <span>
                <b>248</b> Employees
              </span>
              <span>
                <b>16</b> HR clients
              </span>
              <span>
                <b>7</b> Open services
              </span>
            </div>
          </div>
        </article>
        <article className="card mp-module mp-module--bd ci2">
          <div className="card-shade" aria-hidden="true"></div>
          <div className="m-left">
            <span className="mp-module-n">03 / 03</span>
            <h3>Business Development</h3>
            <p>Every deal from first enquiry to final payment, followed in one place.</p>
            <ul>
              <li>Company and client management</li>
              <li>Enquiries and leads</li>
              <li>Quotations</li>
              <li>Work orders</li>
              <li>Invoices</li>
              <li>Payments</li>
              <li>Business performance</li>
            </ul>
            <a className="m-go" href="#bizdev">
              See the deal path in motion
              <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
                <path
                  d="M8 3v10M4 9l4 4 4-4"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                ></path>
              </svg>
            </a>
          </div>
          <div className="m-right">
            <div className="m-photo">
              <Photo name="business" sizes="(min-width: 1024px) 58vw, 94vw" position="50% 30%" />
            </div>
            <div className="m-flow" aria-label="Sample deal figures">
              <span>
                <b>34</b> Enquiries
              </span>
              <span>
                <b>21</b> Quotations
              </span>
              <span>
                <b>12</b> Work orders
              </span>
              <span>
                <b>9</b> Paid
              </span>
            </div>
          </div>
        </article>
      </div>
      <p className="note wrap m-note">Figures on the cards are sample data.</p>
      <div className="shared wrap">
        <p className="label">Shared by every module</p>
        <ul>
          <li>
            Income and expenses<small>Track money in and out beside the work that earned it.</small>
          </li>
          <li>
            Reports and analytics<small>Numbers from every module in one place.</small>
          </li>
          <li>
            Users and roles<small>Give each person the access their role needs.</small>
          </li>
          <li>
            Notifications<small>The right people hear when something changes.</small>
          </li>
          <li>
            Activity tracking<small>See who did what, and when.</small>
          </li>
        </ul>
      </div>
      <div className="band" aria-hidden="true">
        <div className="band-track" data-m="band">
          <span className="f1">Candidates</span>
          <span>Employers</span>
          <span>Job openings</span>
          <span className="f1">Interviews</span>
          <span>Placements</span>
          <span className="f2">Employee records</span>
          <span>HR clients</span>
          <span>Services</span>
          <span className="f3">Enquiries</span>
          <span>Quotations</span>
          <span>Work orders</span>
          <span className="f3">Invoices</span>
          <span>Payments</span>
          <span className="f1">Candidates</span>
          <span>Employers</span>
          <span>Job openings</span>
          <span className="f1">Interviews</span>
          <span>Placements</span>
          <span className="f2">Employee records</span>
          <span>HR clients</span>
          <span>Services</span>
          <span className="f3">Enquiries</span>
          <span>Quotations</span>
          <span>Work orders</span>
          <span className="f3">Invoices</span>
          <span>Payments</span>
        </div>
      </div>
    </section>
  )
}
