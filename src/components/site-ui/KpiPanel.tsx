import { cx } from "@/lib/cx";

interface KpiPanelProps {
  label: string;
  period: string;
  value: string;
  /** count-up target, read by the landing motion */
  count?: number;
  inr?: boolean;
  delta?: string;
  bars?: boolean;
  spark?: boolean;
  night?: boolean;
}

/** A small floating figure panel. */
export function KpiPanel({ label, period, value, count, inr, delta, bars, spark, night }: KpiPanelProps) {
  return (
    <div className={cx("mp-kpi", night && "mp-kpi--night")}>
      <div className="mp-kpi-top">
        {label} <span>{period}</span>
      </div>
      <b data-count={count} data-inr={inr ? "" : undefined}>
        {value}
      </b>
      {delta && <span className="mp-kpi-delta">{delta}</span>}
      {bars && (
        <div className="mp-kpi-bars" aria-hidden="true">
          <span className="h1" />
          <span className="h2" />
          <span className="h3" />
          <span className="h4" />
          <span className="h5" />
          <span className="h6" />
        </div>
      )}
      {spark && (
        <svg className="spark" viewBox="0 0 200 44" preserveAspectRatio="none" aria-hidden="true">
          <path d="M2 38 L30 32 L58 34 L86 24 L114 26 L142 16 L170 18 L198 6" pathLength={1} vectorEffect="non-scaling-stroke" />
        </svg>
      )}
    </div>
  );
}
