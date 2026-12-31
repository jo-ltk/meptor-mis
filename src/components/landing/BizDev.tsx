export function BizDev() {
  return (
    <section className="bd" id="bizdev" data-nav="light" data-opencard="" aria-labelledby="bd-title">
      <div className="bd-stage" data-m="bdstage">
        <div className="bd-head wrap">
          <div>
            <p className="label">( 06 ) Business Development</p>
            <h2 className="hd" id="bd-title" data-lines="" style={{ marginTop: "22px" }}>
              <span className="line-mask b">
                <span>From first enquiry</span>
              </span>{" "}
              <span className="line-mask lt">
                <span>to final payment.</span>
              </span>
            </h2>
          </div>
          <p className="lead" style={{ maxWidth: "32ch" }}>
            Company, enquiry, quotation, work order, invoice and payment, followed as one journey in one place.
          </p>
        </div>
        <div className="bd-rail wrap" data-m="bdrail">
          <div className="bd-line" data-m="bdline"></div>
          <div className="bd-fill" data-m="bdfill"></div>
          <div className="bd-pulse" aria-hidden="true" data-m="bdpulse"></div>
          <div className="bd-doc" data-m="bddoc" aria-hidden="true">
            <i>
              <svg
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.75"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M7 3.5h7l4 4V20H7z"></path>
                <path d="M14 3.5V8h4M10 12h5M10 16h5"></path>
              </svg>
            </i>
            <span className="dt">
              <span data-m="doct">Company</span>
              <small data-m="docs">Northwind Packaging</small>
            </span>
            <b data-m="doca">New</b>
          </div>
          <div className="bd-track" data-m="bdtrack">
            <div className="bd-vfill" data-m="bdvfill" aria-hidden="true"></div>
            <article className="st is-done" data-i="0" data-doc="Company" data-doc-sub="Northwind Packaging" data-doc-amount="New">
              <span className="st-node" aria-hidden="true"></span>
              <div className="st-n">
                <span>01</span>
                <i></i>
              </div>
              <h3>Company</h3>
              <p>Every client company and its contacts in one record.</p>
              <span className="doc">Northwind Packaging</span>
            </article>
            <article
              className="st is-done"
              data-i="1"
              data-doc="Enquiry · ENQ-0318"
              data-doc-sub="12 warehouse staff"
              data-doc-amount="Open"
            >
              <span className="st-node" aria-hidden="true"></span>
              <div className="st-n">
                <span>02</span>
                <i></i>
              </div>
              <h3>Enquiry</h3>
              <p>Capture each enquiry and lead, and follow it up.</p>
              <span className="doc">ENQ-0318 · 12 warehouse staff</span>
            </article>
            <article
              className="st is-now"
              data-i="2"
              data-doc="Quotation · QT-0412"
              data-doc-sub="Northwind Packaging"
              data-doc-amount="₹2,40,000"
            >
              <span className="st-node" aria-hidden="true"></span>
              <div className="st-n">
                <span>03</span>
                <i></i>
              </div>
              <h3>Quotation</h3>
              <p>Prepare the quotation from the enquiry.</p>
              <span className="doc">QT-0412 · ₹2,40,000</span>
            </article>
            <article className="st" data-i="3" data-doc="Work order · WO-1042" data-doc-sub="Approved" data-doc-amount="12 staff">
              <span className="st-node" aria-hidden="true"></span>
              <div className="st-n">
                <span>04</span>
                <i></i>
              </div>
              <h3>Work order</h3>
              <p>Turn the accepted quotation into a work order.</p>
              <span className="doc">WO-1042 · Approved</span>
            </article>
            <article className="st" data-i="4" data-doc="Invoice · INV-2207" data-doc-sub="Due in 15 days" data-doc-amount="₹2,40,000">
              <span className="st-node" aria-hidden="true"></span>
              <div className="st-n">
                <span>05</span>
                <i></i>
              </div>
              <h3>Invoice</h3>
              <p>Raise the invoice for the completed work.</p>
              <span className="doc">INV-2207 · ₹2,40,000</span>
            </article>
            <article className="st is-pay" data-i="5" data-doc="Payment · INV-2207" data-doc-sub="Received in full" data-doc-amount="Paid">
              <span className="st-node" aria-hidden="true"></span>
              <div className="st-n">
                <span>06</span>
                <i></i>
              </div>
              <h3>Payment</h3>
              <p>Record each payment against its invoice.</p>
              <span className="doc paid">Paid · ₹2,40,000</span>
            </article>
            <article className="st st-perf" data-i="6">
              <span className="st-node" aria-hidden="true"></span>
              <div>
                <p className="label" style={{ color: "color-mix(in srgb, var(--surface-000) 72%, transparent)" }}>
                  Business performance
                </p>
                <h3 style={{ marginTop: "10px" }}>Every deal adds up.</h3>
              </div>
              <div className="perf-n">
                <div>
                  <b>46</b> Quotations
                </div>
                <div>
                  <b>31</b> Won
                </div>
                <div>
                  <b>₹38.2L</b> Invoiced
                </div>
                <div>
                  <b>92%</b> Collected
                </div>
              </div>
              <p className="note" style={{ color: "color-mix(in srgb, var(--surface-000) 72%, transparent)" }}>
                Sample figures.
              </p>
            </article>
          </div>
        </div>
      </div>
    </section>
  )
}
