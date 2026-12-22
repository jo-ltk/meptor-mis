/** Turn report objects into export sheets – the SAME objects the screens render. */
import { formatDate, formatMonth, formatRange } from "@/lib/dates"
import { LEAD_TYPE_LABEL } from "@/lib/domain"
import type { Column, SheetSpec } from "@/lib/export"
import type { ClientBlocks } from "./client"
import type { MonthlyReport, WeeklyReport } from "./reports"
import type { bdReport } from "@/lib/business-development/service"

type BDReport = Awaited<ReturnType<typeof bdReport>>
function bdSheets(report: BDReport): SheetSpec[] {
  const rows = [
    ["Enquiries received", report.enquiries.received],
    ["Interested", report.enquiries.interested],
    ["Not interested", report.enquiries.notInterested],
    ["Closed - no response", report.enquiries.closedNoResponse],
    ["Follow-ups completed", report.followUps.completed],
    ["Follow-ups due", report.followUps.due],
    ["Overdue follow-ups", report.followUps.overdue],
    ["Quotations created", report.quotations.created],
    ["Quotations sent", report.quotations.sent],
    ["Quotations accepted", report.quotations.accepted],
    ["Quotations rejected", report.quotations.rejected],
    ["Work started", report.work.started],
    ["Work completed", report.work.completed],
    ["Invoices issued", report.invoices.issued],
    ["Overdue invoices", report.invoices.overdue],
  ].map(([metric, value]) => ({ metric: String(metric), value: Number(value), currency: "" }))
  const finances = report.finance.flatMap((x) => [
    { metric: "Quoted (non-draft, by quote date)", value: x.quotedMinor / 100, currency: x.currency },
    { metric: "Accepted quotations value", value: x.acceptedQuotedMinor / 100, currency: x.currency },
    { metric: "Invoiced", value: x.invoicedMinor / 100, currency: x.currency },
    { metric: "Payments received (gross, net of reversals)", value: x.paymentsReceivedMinor / 100, currency: x.currency },
    { metric: "Collected (allocated to invoices)", value: x.collectedMinor / 100, currency: x.currency },
    { metric: "Outstanding at period end", value: x.outstandingMinor / 100, currency: x.currency },
  ])
  return [
    {
      name: "Business Development",
      title: `BD MIS ${formatRange(report.period)}`,
      notes: [
        "Separate from recruitment. Collection is based on allocated payments by payment date. Outstanding is as of period end; later corrections do not rewrite prior balances.",
      ],
      columns: [
        { key: "metric", header: "Metric", width: 38 },
        { key: "value", header: "Count / Amount", width: 18 },
        { key: "currency", header: "Currency", width: 12 },
      ],
      rows: [...rows, ...finances],
    },
    {
      name: "BD dimensions",
      columns: [
        { key: "dimension", header: "Dimension" },
        { key: "name", header: "Name", width: 36 },
        { key: "count", header: "Enquiries" },
      ],
      rows: [
        ...report.bySource.map((x) => ({ dimension: "Source", ...x })),
        ...report.byService.map((x) => ({ dimension: "Service", ...x })),
        ...report.byEmployee.map((x) => ({ dimension: "Employee", ...x })),
      ],
    },
  ]
}

/** Sheets of the recruitment-client MIS blocks (comparison, Paid Ads, HR statuses, shortfall reasons, consultants). */
export function clientSheets(
  cb: ClientBlocks,
  labels: { current: string; previous: string },
  opts: { targets?: boolean; ads?: "google" | "meta" | null } = {},
): SheetSpec[] {
  const paidPlatforms = opts.ads ? cb.paid.platforms.filter((p) => p.platform === opts.ads) : cb.paid.platforms
  const num = (fmt: string, v: number | null) => (fmt === "pct" || fmt === "money" || fmt === "int" ? v : null)
  const sheets: SheetSpec[] = [
    {
      name: "Comparison",
      title: `${labels.current} compared with ${labels.previous}`,
      notes: ["Enquiries, conversions and income collected. Income is per currency and never combined."],
      columns: [
        { key: "label", header: "Measure", width: 44 },
        { key: "current", header: labels.current, width: 16 },
        { key: "previous", header: labels.previous, width: 16 },
        { key: "change", header: "Change", width: 14 },
        { key: "changePct", header: "Change %", width: 12 },
      ],
      rows: cb.comparison.map((r) => ({
        label: `${"  ".repeat(r.indent ?? 0)}${r.label}`,
        current: num(r.fmt, r.current),
        previous: num(r.fmt, r.previous),
        change: r.change,
        changePct: r.fmt === "pct" ? null : r.changePct,
      })),
    },
    {
      name: "Paid Ads",
      title: opts.ads && paidPlatforms[0] ? paidPlatforms[0].label : "Google Ads vs Meta Ads",
      notes: [
        "Both platforms use the same candidate, employer and HR service leads; the platform comes from the lead source. Stage counts are leads that first reached the stage in the period.",
      ],
      columns: [
        { key: "platform", header: "Platform", width: 14 },
        { key: "type", header: "Lead type", width: 16 },
        { key: "stage", header: "Stage", width: 36 },
        { key: "count", header: "Leads", width: 12 },
      ],
      rows: paidPlatforms.flatMap((p) =>
        p.types.flatMap((t) => [
          { platform: p.label, type: t.label, stage: "Total enquiries", count: t.enquiries },
          ...t.stages.map((s) => ({ platform: p.label, type: t.label, stage: s.label, count: s.total })),
          { platform: p.label, type: t.label, stage: "Conversions (won stage)", count: t.converted },
        ]),
      ),
    },
    {
      name: "HR service status",
      columns: [
        { key: "field", header: "Status field", width: 26 },
        { key: "value", header: "Value", width: 26 },
        { key: "count", header: "HR service enquiries", width: 20 },
      ],
      rows: [
        ...cb.hr.consultation.map((x) => ({ field: "Consultation", value: x.label, count: x.count })),
        ...cb.hr.proposalAgreement.map((x) => ({ field: "Proposal / agreement", value: x.label, count: x.count })),
        ...cb.hr.followUpStatus.map((x) => ({ field: "Follow-up", value: x.label, count: x.count })),
        ...cb.hr.conversion.map((x) => ({ field: "Conversion", value: x.label, count: x.count })),
      ],
    },
    {
      name: "Employer status",
      columns: [
        { key: "field", header: "Status field", width: 26 },
        { key: "value", header: "Value", width: 40 },
        { key: "count", header: "Employer enquiries", width: 20 },
      ],
      rows: [
        { field: "Positions required", value: "Total", count: cb.employers.positionsRequired },
        ...cb.employers.recruitmentStatus.map((x) => ({ field: "Recruitment status", value: x.label, count: x.count })),
        ...cb.employers.placementStatus.map((x) => ({ field: "Placement status", value: x.label, count: x.count })),
      ],
    },
  ]
  if (opts.targets) {
    sheets.push(
      {
        name: "Target shortfall",
        columns: [
          { key: "period", header: "Period start", width: 14 },
          { key: "type", header: "Income type", width: 22 },
          { key: "currency", header: "Currency", width: 10 },
          { key: "target", header: "Target", width: 16, numFmt: "#,##0.00" },
          { key: "collected", header: "Collected", width: 16, numFmt: "#,##0.00" },
          { key: "shortfall", header: "Shortfall", width: 16, numFmt: "#,##0.00" },
          { key: "reason", header: "Reason for not achieving target", width: 44 },
          { key: "suggestion", header: "Suggestion for facing the barrier", width: 44 },
        ],
        rows: cb.targets.map((t) => ({
          period: formatDate(t.periodStart),
          type: t.incomeLabel,
          currency: t.currency,
          target: t.target,
          collected: t.collected,
          shortfall: t.shortfall,
          reason: t.reason,
          suggestion: t.suggestion,
        })),
      },
      {
        name: "Consultants",
        columns: [
          { key: "consultant", header: "Consultant", width: 28 },
          { key: "currency", header: "Currency", width: 10 },
          { key: "collected", header: "HR service income collected", width: 26, numFmt: "#,##0.00" },
          { key: "budget", header: "Budget (entered)", width: 18, numFmt: "#,##0.00" },
          { key: "used", header: "Income vs budget %", width: 18 },
          { key: "feedback", header: "Feedback", width: 44 },
          { key: "suggestions", header: "Suggestions", width: 44 },
        ],
        rows: cb.consultants.map((c) => ({
          consultant: c.consultant,
          currency: c.currency,
          collected: c.collected,
          budget: c.budget,
          used: c.budgetUsedPct,
          feedback: c.feedback.join(" · ") || null,
          suggestions: c.suggestions.join(" · ") || null,
        })),
      },
    )
  }
  return sheets
}

export function weeklySheets(rep: WeeklyReport, generatedFor: string, bd?: BDReport | null, client?: SheetSpec[]): SheetSpec[] {
  const cols: Column[] = [
    { key: "section", header: "Section", width: 34 },
    { key: "label", header: "Metric", width: 52 },
    { key: "google", header: "Google", width: 12 },
    { key: "meta", header: "Meta", width: 12 },
    { key: "other", header: "Other", width: 12 },
    { key: "total", header: "Total", width: 14 },
  ]
  const rows = rep.sections.flatMap((s) =>
    s.rows.map((r) => ({
      section: s.title,
      label: `${r.indent ? "  " : ""}${r.label}`,
      google: s.kind === "platform" ? (r.google ?? null) : null,
      meta: s.kind === "platform" ? (r.meta ?? null) : null,
      other: s.kind === "platform" ? (r.other ?? null) : null,
      total: r.total,
    })),
  )
  return [
    {
      name: "Weekly MIS",
      title: `Meptor Weekly MIS – ${formatRange(rep.range)}`,
      notes: [generatedFor, "Currencies are never mixed. Stage counts use first-reach logic."],
      columns: cols,
      rows,
    },
    {
      name: "HR service enquiries",
      columns: [
        { key: "date", header: "Enquiry date" },
        { key: "name", header: "Employer", width: 36 },
        { key: "location", header: "Location" },
        { key: "platform", header: "Source" },
        { key: "service", header: "Service", width: 26 },
        { key: "stage", header: "Stage", width: 22 },
        { key: "conversion", header: "Conversion" },
        { key: "reason", header: "Non-conversion reason", width: 30 },
      ],
      rows: rep.hrDetails.map((r) => ({ ...r, date: formatDate(r.date) })),
    },
    {
      name: "Non-conversion",
      columns: [
        { key: "type", header: "Lead type" },
        { key: "reason", header: "Reason", width: 40 },
        { key: "count", header: "Leads" },
      ],
      rows: rep.nonConversion.map((r) => ({ ...r, type: LEAD_TYPE_LABEL[r.type] })),
    },
    {
      name: "Team performance",
      columns: [
        { key: "team", header: "Team" },
        { key: "person", header: "Person", width: 26 },
        { key: "newLeads", header: "New leads" },
        { key: "conversions", header: "Conversions" },
        { key: "open", header: "Open workload" },
        { key: "overdue", header: "Overdue follow-ups" },
      ],
      rows: rep.people,
    },
    ...(client ?? []),
    ...(bd ? bdSheets(bd) : []),
  ]
}

export function monthlySheets(rep: MonthlyReport, generatedFor: string, bd?: BDReport | null, client?: SheetSpec[]): SheetSpec[] {
  return [
    {
      name: "Monthly MIS",
      title: `Meptor Monthly MIS – ${formatMonth(rep.month.from)}`,
      notes: [generatedFor, rep.basis, `Quarter to date: ${formatRange(rep.qtd)} · Financial year to date: ${formatRange(rep.ytd)}`],
      columns: [
        { key: "label", header: "Metric", width: 56 },
        { key: "current", header: formatMonth(rep.month.from), width: 16 },
        { key: "previous", header: formatMonth(rep.previous.from), width: 16 },
        { key: "change", header: "Change", width: 14 },
        { key: "changePct", header: "Change %", width: 12 },
        { key: "qtd", header: "Quarter to date", width: 16 },
        { key: "ytd", header: "FY to date", width: 16 },
        { key: "note", header: "Note", width: 40 },
      ],
      rows: rep.rows.map((r) => ({
        label: r.header ? r.label.toUpperCase() : `${"  ".repeat(r.indent ?? 0)}${r.label}`,
        current: r.current ?? null,
        previous: r.previous ?? null,
        change: r.change ?? null,
        changePct: r.changePct ?? null,
        qtd: r.qtd ?? null,
        ytd: r.ytd ?? null,
        note: r.note ?? null,
      })),
    },
    ...(client ?? []),
    ...(bd ? bdSheets(bd) : []),
  ]
}
