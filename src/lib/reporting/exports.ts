/** Turn report objects into export sheets – the SAME objects the screens render. */
import { formatMonth, formatRange } from "@/lib/dates"
import { LEAD_TYPE_LABEL } from "@/lib/domain"
import type { Column, SheetSpec } from "@/lib/export"
import type { MonthlyReport, WeeklyReport } from "./reports"
import type { bdReport } from "@/lib/business-development/service"

type BDReport=Awaited<ReturnType<typeof bdReport>>
function bdSheets(report:BDReport):SheetSpec[] {
  const rows=[
    ["Enquiries received",report.enquiries.received],["Interested",report.enquiries.interested],["Not interested",report.enquiries.notInterested],["Closed - no response",report.enquiries.closedNoResponse],
    ["Follow-ups completed",report.followUps.completed],["Follow-ups due",report.followUps.due],["Overdue follow-ups",report.followUps.overdue],
    ["Quotations created",report.quotations.created],["Quotations sent",report.quotations.sent],["Quotations accepted",report.quotations.accepted],["Quotations rejected",report.quotations.rejected],
    ["Work started",report.work.started],["Work completed",report.work.completed],["Invoices issued",report.invoices.issued],["Overdue invoices",report.invoices.overdue],
  ].map(([metric,value])=>({metric:String(metric),value:Number(value),currency:""}))
  const finances=report.finance.flatMap((x)=>[
    {metric:"Invoiced",value:x.invoicedMinor/100,currency:x.currency},
    {metric:"Collected",value:x.collectedMinor/100,currency:x.currency},
    {metric:"Outstanding at period end",value:x.outstandingMinor/100,currency:x.currency},
  ])
  return [
    {name:"Business Development",title:`BD MIS ${report.period.from} to ${report.period.to}`,notes:["Separate from recruitment. Collection is based on allocated payments by payment date. Outstanding is as of period end; later corrections do not rewrite prior balances."],columns:[{key:"metric",header:"Metric",width:38},{key:"value",header:"Count / Amount",width:18},{key:"currency",header:"Currency",width:12}],rows:[...rows,...finances]},
    {name:"BD dimensions",columns:[{key:"dimension",header:"Dimension"},{key:"name",header:"Name",width:36},{key:"count",header:"Enquiries"}],rows:[...report.bySource.map((x)=>({dimension:"Source",...x})),...report.byService.map((x)=>({dimension:"Service",...x})),...report.byEmployee.map((x)=>({dimension:"Employee",...x}))]},
  ]
}

export function weeklySheets(rep: WeeklyReport, generatedFor: string, bd:BDReport): SheetSpec[] {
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
    }))
  )
  return [
    { name: "Weekly MIS", title: `Meptor Weekly MIS – ${formatRange(rep.range)}`, notes: [generatedFor, "Currencies are never mixed. Stage counts use first-reach logic."], columns: cols, rows },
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
      rows: rep.hrDetails,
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
    ...bdSheets(bd),
  ]
}

export function monthlySheets(rep: MonthlyReport, generatedFor: string, bd:BDReport): SheetSpec[] {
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
    ...bdSheets(bd),
  ]
}
