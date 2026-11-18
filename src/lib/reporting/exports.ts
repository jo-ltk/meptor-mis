/** Turn report objects into export sheets – the SAME objects the screens render. */
import { formatMonth, formatRange } from "@/lib/dates"
import { LEAD_TYPE_LABEL } from "@/lib/domain"
import type { Column, SheetSpec } from "@/lib/export"
import type { MonthlyReport, WeeklyReport } from "./reports"

export function weeklySheets(rep: WeeklyReport, generatedFor: string): SheetSpec[] {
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
  ]
}

export function monthlySheets(rep: MonthlyReport, generatedFor: string): SheetSpec[] {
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
  ]
}
