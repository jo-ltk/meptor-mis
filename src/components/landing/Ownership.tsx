export function Ownership() {
  return (
    <section className="own sheet" id="ownership" data-nav="light" aria-labelledby="own-title">
      <div className="own-stage wrap" data-m="ownstage">
        <div className="own-copy">
          <p className="label">( 08 ) Your workspace</p>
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
                Your workspace.
              </span>
            </span>
          </h2>
          <p className="lead">
            Each customer gets a private workspace of their own. The app is hosted on Vercel and your data is stored in Supabase — there is
            no server of your own to install or maintain.
          </p>
          <ul className="own-list">
            <li data-k="0">
              <b>Private workspace</b>
              <span>Your own workspace, separate from every other customer.</span>
            </li>
            <li data-k="0">
              <b>Hosted for you</b>
              <span>Hosted on Vercel, and you decide who on your team has access.</span>
            </li>
            <li data-k="1">
              <b>Your data in Supabase</b>
              <span>Your records are stored in Supabase, private to your company.</span>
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
              <b>Hosted app</b>
              <span>Running on Vercel</span>
            </div>
            <div className="plate pl1" data-k="1">
              <b>Your data</b>
              <span>Stored in Supabase</span>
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
