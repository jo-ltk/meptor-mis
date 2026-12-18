import { Photo } from "@/components/site-ui/Photo"

export function Recruitment() {
  return (
    <section className="rec on-dark" id="recruitment" data-nav="dark" data-opencard="" aria-labelledby="rec-title">
      <div className="rec-grid wrap">
        <div className="rec-visual">
          <div className="rec-card">
            <div className="rec-card-top">
              <span className="label">Recruitment</span>
              <span className="rec-count">
                <span data-m="reccount">05</span> <small>/ 05</small>
              </span>
            </div>
            <div className="rec-photo">
              <Photo name="interview" sizes="(min-width: 1024px) 40vw, 90vw" position="50% 28%" />
            </div>
            <div className="kanban" aria-label="Sample recruitment pipeline">
              <div className="kb-board" data-m="kb">
                <div className="kb-cols" aria-hidden="true">
                  <div className="kb-col">Applied</div>
                  <div className="kb-col">Screening</div>
                  <div className="kb-col">Interview</div>
                  <div className="kb-col">Placed</div>
                </div>
                <div className="kb-chip col1 row0" data-c="0">
                  <i>AR</i>
                  <span>
                    Ananya R.<small>Accounts exec</small>
                  </span>
                </div>
                <div className="kb-chip col2 row0" data-c="1">
                  <i>VS</i>
                  <span>
                    Vikram S.<small>Site supervisor</small>
                  </span>
                </div>
                <div className="kb-chip col3 row0 is-placed" data-c="2">
                  <i>MK</i>
                  <span>
                    Meera K.<small>HR coordinator</small>
                  </span>
                </div>
                <div className="kb-chip col3 row1 is-placed" data-c="3">
                  <i>RD</i>
                  <span>
                    Rahul D.<small>Sales associate</small>
                  </span>
                </div>
                <div className="kb-chip col3 row2 is-placed" data-c="4">
                  <i>FN</i>
                  <span>
                    Farah N.<small>Warehouse lead</small>
                  </span>
                </div>
              </div>
            </div>
            <div className="rec-foot">
              <span className="rec-name" data-m="recname">
                Placement progress
              </span>
              <span className="dashes" aria-hidden="true" data-m="dashes">
                <i className="on"></i>
                <i className="on"></i>
                <i className="on"></i>
                <i className="on"></i>
                <i className="on"></i>
              </span>
            </div>
          </div>
        </div>
        <div className="rec-copy">
          <p className="label">( 04 ) Recruitment</p>
          <h2 className="hd" id="rec-title" data-lines="">
            <span className="line-mask b">
              <span>Find the right people.</span>
            </span>{" "}
            <span className="line-mask lt">
              <span>Manage every opportunity.</span>
            </span>
          </h2>
          <p className="lead" data-rise="">
            Candidates, employers, leads, openings and interviews in one pipeline, from first contact to placement.
          </p>
          <ol className="feats">
            <li className="feat" data-step="0">
              <span className="fn">01</span>
              <h3>Candidate pipeline</h3>
              <p>See every candidate's stage at a glance and move them forward with their history attached.</p>
              <div className="feat-tags">
                <span className="mp-tag">Candidate management</span>
                <span className="mp-tag">Candidate leads</span>
              </div>
            </li>
            <li className="feat" data-step="1">
              <span className="fn">02</span>
              <h3>Job openings</h3>
              <p>Record each opening against its employer and link the candidates who fit it.</p>
            </li>
            <li className="feat" data-step="2">
              <span className="fn">03</span>
              <h3>Employer leads</h3>
              <p>Follow employers from first lead to active client, with every contact and opening in one record.</p>
              <div className="feat-tags">
                <span className="mp-tag">Employer management</span>
                <span className="mp-tag">Employer leads</span>
              </div>
            </li>
            <li className="feat" data-step="3">
              <span className="fn">04</span>
              <h3>Interview tracking</h3>
              <p>Log every interview and its outcome, so the next one is never a guess.</p>
            </li>
            <li className="feat" data-step="4">
              <span className="fn">05</span>
              <h3>Placement progress</h3>
              <p>See each placement through to the finish, and how many roles you have filled.</p>
              <div className="feat-tags">
                <span className="mp-tag">Placement tracking</span>
              </div>
            </li>
          </ol>
          <p className="note" style={{ marginTop: "20px" }}>
            Candidates shown are sample data.
          </p>
        </div>
      </div>
    </section>
  )
}
