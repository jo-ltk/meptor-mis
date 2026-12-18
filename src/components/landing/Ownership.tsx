export function Ownership() {
  return (
    <section className="own sheet" id="ownership" data-nav="light" aria-labelledby="own-title">
      <div className="own-stage wrap" data-m="ownstage">
        <div className="own-copy">
          <p className="label">( 08 ) Self-hosted</p>
          <h2 className="own-h" id="own-title">
            <span className="drum">
              <span className="dl" data-k="2">
                Your business.
              </span>
            </span>
            <span className="drum lt">
              <span className="dl" data-k="1">
                Your data.
              </span>
            </span>
            <span className="drum">
              <span className="dl" data-k="0">
                Your infrastructure.
              </span>
            </span>
          </h2>
          <p className="lead">Each customer gets an independent installation, their own database and their own hosting environment.</p>
          <ul className="own-list">
            <li data-k="0">
              <b>Independent deployment</b>
              <span>Your own installation, separate from every other customer.</span>
            </li>
            <li data-k="0">
              <b>Customer-controlled infrastructure</b>
              <span>Host it where you choose and decide who has access.</span>
            </li>
            <li data-k="1">
              <b>Customer-owned database</b>
              <span>Your records live in your own database.</span>
            </li>
            <li data-k="2">
              <b>Company branding</b>
              <span>Your name and logo on the platform your team uses.</span>
            </li>
            <li data-k="2">
              <b>Business data ownership</b>
              <span>Your business data stays yours.</span>
            </li>
          </ul>
        </div>
        <div className="own-viz" aria-hidden="true">
          <div className="iso" data-m="iso">
            <div className="plate pl0" data-k="0">
              <b>Your server</b>
              <span>Hosting you control</span>
            </div>
            <div className="plate pl1" data-k="1">
              <b>Your database</b>
              <span>Your records, your copy</span>
            </div>
            <div className="plate pl2" data-k="2">
              <b>Meptor MIS</b>
              <span>Recruitment · HR · Business</span>
            </div>
            <div className="plate pl3" data-k="3">
              <span className="logo-slot" aria-hidden="true" />
              <b>Your brand</b>
              <span>Your name and logo</span>
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}
