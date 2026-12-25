/**
 * Answers a question about figures from the functions the pages themselves use: the reporting engine (dashboard, Weekly and Monthly MIS,
 * Follow-ups), `bdReport` (the Business Development part of the Weekly and Monthly MIS) and the register pages' own totals. The text is
 * final: it is sent as it is, no AI model rephrases it. Every figure says which dates it covers.
 *
 * The Business Development services open their own transaction; call this outside one (one connection per instance).
 */
import { eq } from "drizzle-orm"
import type { DbOrTx } from "@/db"
import * as s from "@/db/schema"
import { adMetrics, spendInRange } from "@/lib/ads/spend"
import {
  bdReport,
  companyPage,
  enquiryPage,
  followUpsOverview,
  invoicePage,
  quotePage,
  workPage,
} from "@/lib/business-development/service"
import { addDays, addMonths, fiscalYearStart, formatDate, formatMonth, formatRangeShort, inRange, quarterRange, type Range } from "@/lib/dates"
import { INCOME_TYPE_LABEL, LEAD_TYPES, PLATFORM_LABEL, PLATFORMS, type LeadType, type Platform } from "@/lib/domain"
import { formatInt, formatMoney, formatPct } from "@/lib/format"
import { presetRange, PRESETS } from "@/lib/period"
import { listVacancies } from "@/lib/recruitment/service"
import type { MisEngine } from "@/lib/reporting/engine"
import { pct } from "@/lib/reporting/engine"
import type { AskedFigure, FigureMetric, FigureQuestion, FigureScope } from "./figure-question"
import { bdReceived, bdReversed, combinedMoney, type BdReceived } from "./bd-money"
import { links } from "./links"
import type { Retrieval } from "./retrieve"
import type { AssistantLink } from "./schema"

export type FigureAccess = {
  organisationId: string
  /** Lead types whose module is on for this organisation. */
  leadTypes: readonly LeadType[]
  recruitment: boolean
  /** Why Business Development figures cannot be given to this user, or null when they can. */
  bdBlocked: string | null
  employee: boolean
}
/** Runs a read inside the organisation's own transaction. */
export type InOrganisation = <T>(run: (db: DbOrTx) => Promise<T>) => Promise<T>

type When = { id: string; label: string; range: Range | null }
export type FigureValue = { metric: FigureMetric; leadType?: LeadType; scope: string; value: number | string }

const BD_ALL_FROM = "2000-01-01"
/** Rows typed today by staff can carry any past date; the engine's lists have no lower bound either. */
const EVER_FROM = "1900-01-01"

const TITLE: Partial<Record<FigureMetric, string>> = {
  candidate: "Candidates",
  employer: "Employers",
  hr_service: "HR services",
  leads: "All leads",
  joined: "Candidates joined",
  placements: "Employer placements",
  conversion: "Conversion rate",
  // Never plain "income": the Weekly MIS shows the BD payments as collected too, and the two were read as one figure.
  income: "Recruitment income collected",
  income_combined: "Combined income (recruitment + BD)",
  invoiced: "Recruitment income invoiced",
  expected: "Recruitment income expected",
  proposed: "Recruitment income proposed",
  outstanding: "Recruitment income outstanding",
  target: "Target achievement",
  bd_target: "BD target",
  ad_spend: "Ad spend",
  vacancies: "Vacancies",
  vacancies_open: "Open vacancies",
  vacancies_closed: "Closed vacancies",
  companies: "BD companies",
  bd_enquiries: "BD enquiries",
  quotes: "Quotations",
  quotes_created: "Quotes created",
  quotes_sent: "Quotes sent",
  quotes_accepted: "Quotes accepted",
  quotes_rejected: "Quotes rejected",
  quotes_expired: "Quotes expired",
  quotes_draft: "Quotes in draft",
  quotes_awaiting: "Quotes awaiting a decision",
  quotes_value: "Quoted value",
  quotes_accepted_value: "Value of accepted quotations",
  work_orders: "Work orders",
  invoices: "BD invoices",
  invoices_unpaid: "Unpaid BD invoices",
  invoices_overdue: "Overdue BD invoices",
  invoices_paid: "Paid BD invoices",
  payments: "BD payments",
  payments_reversed: "BD payments reversed",
  bd_outstanding: "BD invoices outstanding",
}

export async function answerFigures(
  asked: FigureQuestion,
  m: MisEngine,
  access: FigureAccess,
  inOrganisation: InOrganisation,
): Promise<Retrieval> {
  const { weekStartDay, fyStartMonth, baseCurrency } = m.settings
  const today = m.today
  const values: FigureValue[] = []
  const lines: { title: string; text: string }[] = []
  const pages = new Map<string, AssistantLink>()
  const link = (label: string, href: string) => void (pages.has(label) || pages.set(label, { label, href }))

  const preset = (p: Parameters<typeof presetRange>[0]): When => {
    const range = presetRange(p, today, weekStartDay, fyStartMonth)
    const name = (PRESETS.find((x) => x.value === p)?.label ?? p).replace(/^[A-Z]/, (c) => c.toLowerCase()).replace(" (FY)", "")
    return { id: p, label: `${p === "fytd" ? "in the " : ""}${name} (${formatRangeShort(range)})`, range }
  }
  const TOTAL: When = { id: "total", label: "in total", range: null }
  const TODAY: When = { id: "today", label: `today (${formatDate(today)})`, range: { from: today, to: today } }
  const FYTD = preset("fytd")
  const MONTH = preset("this_month")
  /** The financial year is one of the dashboard's periods, so the two can be compared. */
  const DASHBOARD: When = { ...FYTD, label: `${FYTD.label}, as on the dashboard for that period` }
  const ON_DASHBOARD = new Set<FigureMetric>(["candidate", "employer", "hr_service", "leads", "joined", "placements", "conversion", "income", "target"])

  const when = (x: FigureScope): When => {
    switch (x.kind) {
      case "total":
        return TOTAL
      case "today":
        return TODAY
      case "yesterday": {
        const day = addDays(today, -1)
        return { id: "yesterday", label: `yesterday (${formatDate(day)})`, range: { from: day, to: day } }
      }
      case "tomorrow": {
        const day = addDays(today, 1)
        return { id: "tomorrow", label: `tomorrow (${formatDate(day)})`, range: { from: day, to: day } }
      }
      case "preset":
        return preset(x.preset)
      case "last_quarter": {
        const range = quarterRange(addDays(quarterRange(today, fyStartMonth).from, -1), fyStartMonth)
        return { id: "last_quarter", label: `last quarter (${formatRangeShort(range)})`, range }
      }
      case "last_year": {
        const start = fiscalYearStart(today, fyStartMonth)
        const range = { from: addMonths(start, -12), to: addDays(start, -1) }
        return { id: "last_year", label: `last financial year (${formatRangeShort(range)})`, range }
      }
      case "next_7_days": {
        const range = { from: today, to: addDays(today, 7) }
        return { id: "next_7_days", label: `in the next 7 days (${formatRangeShort(range)})`, range }
      }
      case "days": {
        const range = { from: addDays(today, 1 - x.days), to: today }
        return { id: `days_${x.days}`, label: `last ${x.days} days (${formatRangeShort(range)})`, range }
      }
      case "months": {
        const range = { from: addDays(addMonths(today, -x.months), 1), to: today }
        return { id: `months_${x.months}`, label: `last ${x.months} months (${formatRangeShort(range)})`, range }
      }
      case "fy": {
        const start = `${x.start}-${String(fyStartMonth).padStart(2, "0")}-01`
        const range = { from: start, to: addDays(addMonths(start, 12), -1) }
        return { id: `fy_${x.start}`, label: `in financial year ${x.start}-${String((x.start + 1) % 100).padStart(2, "0")} (${formatRangeShort(range)})`, range }
      }
      case "fy_quarter": {
        let from = addMonths(fiscalYearStart(today, fyStartMonth), (x.quarter - 1) * 3)
        if (from > today) from = addMonths(from, -12)
        const range = quarterRange(from, fyStartMonth)
        return { id: `q${x.quarter}_${from}`, label: `in quarter ${x.quarter} of the financial year (${formatRangeShort(range)})`, range }
      }
      case "range": {
        const one = x.range.from === x.range.to
        return { id: `${x.range.from}_${x.range.to}`, label: one ? `on ${formatDate(x.range.from)}` : formatRangeShort(x.range), range: x.range }
      }
    }
  }
  /** The asked dates, with "in total" replaced by `total` where a figure has no all-time version, or `none` when no date was asked. */
  const scoped = (scopes: readonly FigureScope[], none: When[], total: When[] = none): When[] => {
    const list = scopes.length ? scopes.flatMap((x) => (x.kind === "total" ? total : [when(x)])) : none
    return list.filter((w, i) => list.findIndex((o) => o.id === w.id) === i)
  }
  const note = (a: AskedFigure, scope: string, value: number | string) =>
    values.push({ metric: a.metric, ...(a.leadType ? { leadType: a.leadType } : {}), scope, value })

  const platform = asked.platform ?? null
  const from = platform ? ` from ${PLATFORM_LABEL[platform]}` : ""
  const split = (count: (p: Platform) => number | string) =>
    asked.byPlatform ? ` (${PLATFORMS.map((p) => `${PLATFORM_LABEL[p]} ${typeof count(p) === "number" ? formatInt(count(p) as number) : count(p)}`).join(", ")})` : ""

  // ─────────── Business Development: one report per period, one page read per register, however many figures use them
  const memo = new Map<string, Promise<unknown>>()
  const once = <T>(key: string, run: () => Promise<T>) => {
    if (!memo.has(key)) memo.set(key, run())
    return memo.get(key) as Promise<T>
  }
  const report = (w: When) => {
    const r = w.range ?? { from: BD_ALL_FROM, to: today }
    return once(`report:${r.from}:${r.to}`, () => bdReport(r.from, r.to))
  }
  const quotesNow = (status: string) => once(`quotes:${status}`, async () => (await quotePage({ status })).total)
  const invoicesNow = (status?: string) => once(`invoices:${status ?? ""}`, async () => (await invoicePage(status ? { status } : {})).total)
  const minor = (rows: { currency: string; value: number }[]) => {
    const list = rows.length ? rows : [{ currency: baseCurrency, value: 0 }]
    return list.map((x) => formatMoney(x.value / 100, x.currency)).join(" + ")
  }

  const money = (value: (currency: string) => number) => m.currencies().map((c) => formatMoney(value(c), c)).join(" + ")
  /** Every payment ever: the dates it covers are said too, so no amount stands without them. */
  const ALL_PAYMENTS: When = { id: "total", label: `in total, any payment date up to ${formatDate(today)}`, range: { from: EVER_FROM, to: today } }
  const paid = new Map<string, BdReceived[]>()
  const bdPaidIn = async (list: readonly When[]) => {
    const missing = list.filter((w) => !paid.has(w.id))
    if (missing.length && access.employee) {
      for (const w of missing)
        paid.set(w.id, (await report(w)).finance.map((x) => ({ currency: x.currency, minor: x.paymentsReceivedMinor, payments: x.paymentsReceivedCount })))
    } else if (missing.length) {
      const got = await inOrganisation((db) => bdReceived(db, missing.map((w) => w.range!)))
      missing.forEach((w, i) => paid.set(w.id, got[i]))
    }
    return list.map((w) => ({ w, rows: paid.get(w.id)! }))
  }
  const fromPlatform = (p: Platform | null) =>
    p ? (i: { relatedLeadId: string | null }) => !!i.relatedLeadId && m.leadById.get(i.relatedLeadId)?.platform === p : undefined

  const sayPayments = async (list: readonly When[]) => {
    const parts = (await bdPaidIn(list)).map(({ w, rows }) => {
      const n = rows.reduce((sum, x) => sum + x.payments, 0)
      const some = rows.filter((x) => x.minor || x.payments)
      const v = minor((some.length ? some : rows.slice(0, 1)).map((x) => ({ currency: x.currency, value: x.minor })))
      note({ metric: "payments" }, w.id, v)
      return `${v} received in ${formatInt(n)} ${n === 1 ? "payment" : "payments"} ${w.id === "fytd" ? FYTD.label : w.label}`
    })
    lines.push({ title: TITLE.payments!, text: `${parts.join("; ")} (a separate ledger from recruitment income, less reversed payments)` })
    link("Open BD invoices", "/dashboard/invoices")
  }

  const failed: { title: string; error: unknown }[] = []
  const run = async (a: AskedFigure, scopes: readonly FigureScope[]) => {
    const name = TITLE[a.metric] ?? "Follow-ups"
    const title = a.leadType ? `${INCOME_TYPE_LABEL[a.leadType]} – ${name.replace(/^Recruitment income/, "income")}` : name
    const say = (text: string, label = title) => lines.push({ title: label, text })
    const each = async (list: When[], make: (w: When) => Promise<string> | string) => {
      const parts: string[] = []
      for (const w of list) parts.push(await make(w.id === "fytd" ? (ON_DASHBOARD.has(a.metric) ? DASHBOARD : FYTD) : w))
      return parts.join("; ")
    }

    // Not permitted: said for this figure only, the others are still answered.
    const recruitmentOnly = ["candidate", "employer", "joined", "placements", "vacancies", "vacancies_open", "vacancies_closed"].includes(a.metric)
    if ((recruitmentOnly && !access.recruitment) || (a.metric === "hr_service" && !access.leadTypes.includes("hr_service"))) {
      if (!asked.overview) say(`the ${recruitmentOnly ? "Recruitment" : "HR Services"} module is switched off for your organisation.`)
      return
    }
    const bdOnly = /^(companies|bd_|quotes|work_orders|invoices|payments)/.test(a.metric)
    if (bdOnly && access.bdBlocked) {
      if (!asked.overview && !a.extra) say(access.bdBlocked)
      return
    }

    switch (a.metric) {
      case "candidate":
      case "employer":
      case "hr_service":
      case "leads": {
        const types = a.metric === "leads" ? access.leadTypes : [a.metric]
        const inside = (r: Range, p: Platform | null) => types.reduce((n, type) => n + m.enquiries(r, { type, platform: p }).length, 0)
        const all = (p: Platform | null) => types.reduce((n, type) => n + m.leadsOf({ type, platform: p }).length, 0)
        const list = scoped(scopes, [TOTAL, TODAY, DASHBOARD], asked.overview ? [TOTAL] : [TOTAL, TODAY, DASHBOARD])
        if (!list.some((w) => !w.range)) list.push(TOTAL) // a period's number is never mistaken for the total
        say(
          await each(list, (w) => {
            const n = w.range ? inside(w.range, platform) : all(platform)
            note(a, w.id, n)
            const parts = split((p) => (w.range ? inside(w.range, p) : all(p)))
            return w.range ? `${formatInt(n)}${from} ${w.id === "fytd" ? "" : "dated "}${w.label}${parts}` : `${formatInt(n)}${from} in total, any enquiry date${parts}`
          }),
        )
        for (const t of types) link(`Open ${t === "candidate" ? "Candidates" : t === "employer" ? "Employers" : "HR services"}`, links.leadModule(t, null))
        return
      }
      case "joined":
      case "placements": {
        const type = a.metric === "joined" ? "candidate" : "employer"
        // The same stage the dashboard's card counts.
        const stage =
          a.metric === "joined" ? m.wonStage("candidate") : (m.stagesOf("employer").find((x) => x.key === "placement") ?? m.wonStage("employer"))
        const now = (p: Platform | null) => m.leadsOf({ type, platform: p }).filter((l) => l.stageId === stage?.id).length
        const reached = (r: Range, p: Platform | null) => (stage ? m.reached(r, stage, { platform: p }).length : 0)
        say(
          await each(scoped(scopes, [DASHBOARD, TOTAL], [TOTAL, DASHBOARD]), (w) => {
            const n = w.range ? reached(w.range, platform) : now(platform)
            note(a, w.id, n)
            const parts = split((p) => (w.range ? reached(w.range, p) : now(p)))
            return w.range ? `${formatInt(n)}${from} ${w.label}${parts}` : `${formatInt(n)}${from} at that stage now${parts}`
          }),
        )
        link("Open dashboard", links.dashboard(null))
        return
      }
      case "conversion": {
        const rate = (r: Range, p: Platform | null) => {
          const won = LEAD_TYPES.reduce((n, t) => n + (m.wonStage(t) ? m.reached(r, m.wonStage(t), { platform: p }).length : 0), 0)
          return formatPct(pct(won, m.enquiries(r, { platform: p }).length))
        }
        say(
          await each(scoped(scopes, [DASHBOARD]), (w) => {
            const v = rate(w.range!, platform)
            note(a, w.id, v)
            return `${v === "—" ? "no enquiries to measure" : v}${from} ${w.label}${split((p) => rate(w.range!, p))}`
          }),
        )
        link("Open dashboard", links.dashboard(null))
        return
      }
      case "expected":
      case "proposed": {
        const status = a.metric
        say(
          (await each(scoped(scopes, [DASHBOARD, MONTH], [{ ...ALL_PAYMENTS, id: "total", label: "in total, any income date", range: { from: EVER_FROM, to: "2999-12-31" } }]), (w) => {
            const v = money((c) => m.byStatus(status, w.range!, null, c))
            note(a, w.id, v)
            return `${v} ${w.label}`
          })) + ` (entries still marked as ${status}, by income date; not collected yet)`,
        )
        link("Open Income and targets", links.income(null))
        return
      }
      case "income_combined":
        return
      case "income":
      case "invoiced": {
        const type = a.leadType ?? null
        const amount = (r: Range, p: Platform | null, t: LeadType | null = type) =>
          a.metric === "invoiced" ? money((c) => m.invoiced(r, t, c)) : money((c) => m.collected(r, t, c, fromPlatform(p)))
        const total = a.metric === "invoiced" ? { ...ALL_PAYMENTS, label: `in total, any invoice date up to ${formatDate(today)}` } : ALL_PAYMENTS
        const list = scoped(scopes, [DASHBOARD, MONTH], [total, DASHBOARD])
        say(
          await each(list, (w) => {
            const v = amount(w.range!, platform)
            note(a, w.id, v)
            const types = asked.byType && !type ? ` (${LEAD_TYPES.map((t) => `${INCOME_TYPE_LABEL[t]} ${amount(w.range!, platform, t)}`).join(", ")})` : ""
            return `${v}${a.metric === "income" ? from : ""} ${w.label}${types}${a.metric === "income" ? split((p) => amount(w.range!, p)) : ""}`
          }),
        )
        link("Open Income and targets", links.income(null))
        // "Income" means the money from Business Development too: each ledger under its own name, then the sum the Income page shows. An
        // answer with only one of them was read as "there is no BD income".
        // A typed income ("candidate income … including BD") still owes the BD ledger and the combined total when both were asked.
        if ((type && asked.ledger !== "all") || asked.ledger === "recruitment") return
        const bdTitle = "BD payments"
        if (platform) {
          if (asked.ledger === "all") say("not recorded by lead source, so they are not included here.", bdTitle)
          return
        }
        if (access.bdBlocked) {
          if (asked.ledger === "all") say(`${access.bdBlocked} The amounts above are recruitment income only.`, bdTitle)
          return
        }
        if (a.metric === "invoiced") return void (await run({ metric: "invoices", extra: true }, scopes.length ? scopes : [{ kind: "preset", preset: "fytd" }, { kind: "preset", preset: "this_month" }]))
        if (type)
          say(
            await each(list, (w) => {
              const v = money((c) => m.collected(w.range!, null, c))
              note({ metric: "income" }, w.id, v)
              return `${v} ${w.label}`
            }),
            TITLE.income,
          )
        await sayPayments(list)
        const received = await bdPaidIn(list)
        say(
          received
            .map(({ w, rows }) => {
              const v = combinedMoney(m.currencies().map((c) => ({ currency: c, amount: m.collected(w.range!, null, c) })), rows, baseCurrency)
              note({ metric: "income_combined" }, w.id, v)
              return `${v} ${w.id === "fytd" ? FYTD.label : w.label}`
            })
            .join("; "),
          TITLE.income_combined,
        )
        return
      }
      case "outstanding": {
        // A balance on a day: today, or the end of a past period, the date the Weekly and Monthly MIS use.
        const days = scoped(scopes, [TODAY], [TODAY]).map((w) => m.refDate(w.range!))
        const dates = [...new Set(days)]
        say(
          dates
            .map((d) => {
              const v = money((c) => m.outstanding(d, null, c))
              note(a, d, v)
              return `${v} as of ${formatDate(d)}`
            })
            .join("; "),
        )
        link("Open Income and targets", links.income(null))
        if (asked.ledger === "recruitment") return
        if (!access.bdBlocked) await run({ metric: "bd_outstanding" }, scopes)
        else if (asked.ledger === "all") say(`${access.bdBlocked} The balance above is recruitment income only.`, TITLE.bd_outstanding)
        return
      }
      case "bd_outstanding": {
        const dates = [...new Set(scoped(scopes, [TODAY], [TODAY]).map((w) => m.refDate(w.range!)))]
        const parts: string[] = []
        for (const d of dates) {
          const r = await report({ id: d, label: "", range: { from: d, to: d } })
          const v = minor(r.finance.map((x) => ({ currency: x.currency, value: x.outstandingMinor })))
          note(a, d, v)
          parts.push(`${v} as of ${formatDate(d)}`)
        }
        say(`${parts.join("; ")} (a separate ledger from recruitment income)`)
        link("Open BD invoices", "/dashboard/invoices")
        return
      }
      case "bd_target":
        return void say("no targets are kept for Business Development; the targets in Income and targets measure recruitment income.")
      case "target": {
        const type = a.leadType ?? null
        say(
          await each(scoped(scopes, [MONTH, DASHBOARD], [DASHBOARD]), (w) => {
            const withTarget = m.currencies().filter((c) => m.target(w.range!, type, c))
            if (!withTarget.length) {
              note(a, w.id, "no target")
              return `no target set ${w.label}`
            }
            return withTarget
              .map((c) => {
                const target = m.target(w.range!, type, c)
                const got = m.collected(w.range!, type, c)
                note(a, w.id, formatPct(pct(got, target)))
                return `${formatPct(pct(got, target))} (${formatMoney(got, c)} of ${formatMoney(target, c)}) ${w.label}`
              })
              .join(", ")
          }),
        )
        link("Open Income and targets", links.income(null))
        return
      }
      case "ad_spend": {
        const rows = await once("spend", () =>
          inOrganisation((db) =>
            db.select({ platform: s.adSpend.platform, periodStart: s.adSpend.periodStart, amount: s.adSpend.amount }).from(s.adSpend).where(eq(s.adSpend.currency, baseCurrency)),
          ),
        )
        const spend = (r: Range | null, p: Platform) => {
          const own = rows.filter((x) => x.platform === p).map((x) => ({ periodStart: x.periodStart, amount: Number(x.amount) }))
          return r ? spendInRange(own, r) : own.reduce((n, x) => n + x.amount, 0)
        }
        const paid: ("google" | "meta")[] = platform && platform !== "other" ? [platform] : ["google", "meta"]
        say(
          await each(scoped(scopes, [DASHBOARD, MONTH], [TOTAL]), (w) => {
            const parts = paid.map((p) => {
              const amount = spend(w.range, p)
              const leads = w.range ? m.enquiries(w.range, { platform: p }).length : m.leadsOf({ platform: p }).length
              const cost = adMetrics({ spend: amount, leads, placements: 0, income: 0 }).costPerLead
              note(a, `${w.id}:${p}`, formatMoney(amount, baseCurrency))
              return `${PLATFORM_LABEL[p]} ${formatMoney(amount, baseCurrency)}${cost === null ? "" : `, ${formatMoney(cost, baseCurrency)} per lead`}`
            })
            const sum = paid.reduce((n, p) => n + spend(w.range, p), 0)
            return `${formatMoney(sum, baseCurrency)} ${w.label} (${parts.join("; ")})`
          }),
        )
        for (const p of paid) link(`Open ${PLATFORM_LABEL[p]} Ads`, `/dashboard/${p}-ads`)
        return
      }
      case "followups":
      case "followups_overdue":
      case "followups_due": {
        const f = { platform }
        const bd = access.bdBlocked || platform || asked.ledger === "recruitment" ? null : await once("followups", () => followUpsOverview({ today, days: 7 }))
        const made = (leads: number, tasks: number) => (bd ? ` (${formatInt(leads)} recruitment, ${formatInt(tasks)} Business Development)` : "")
        const overdue = () => {
          const leads = m.followUpsOverdue({ from: BD_ALL_FROM, to: today }, f).length
          const n = leads + (bd?.overdue ?? 0)
          note({ metric: "followups_overdue" }, "now", n)
          say(`${formatInt(n)}${from} overdue now${made(leads, bd?.overdue ?? 0)}`, "Overdue follow-ups")
        }
        const list = scoped(scopes, [TODAY, when({ kind: "next_7_days" })], [TODAY, when({ kind: "next_7_days" })])
        if (a.metric !== "followups_due") overdue()
        if (a.metric !== "followups_overdue") {
          const parts: string[] = []
          for (const w of list) {
            const leads = m.followUpsDue(w.range!, f).length
            if (w.id === "today" || w.id === "next_7_days") {
              const tasks = (w.id === "today" ? bd?.today : bd?.week) ?? 0
              note({ metric: "followups_due" }, w.id, leads + tasks)
              parts.push(`${formatInt(leads + tasks)}${from} due ${w.label}${made(leads, tasks)}`)
            } else {
              note({ metric: "followups_due" }, w.id, leads)
              const open = bd ? (await report(w)).followUps.due : 0
              parts.push(
                `${formatInt(leads)}${from} recruitment follow-ups due ${w.label}${bd ? `, and ${formatInt(open)} Business Development ones still open that were due by ${formatDate(w.range!.to)}` : ""}`,
              )
            }
          }
          say(parts.join("; "), "Follow-ups due")
        }
        link("Open Follow-ups", "/dashboard/follow-ups")
        return
      }
      case "followups_completed": {
        if (access.bdBlocked) return void say("completed follow-ups are counted for Business Development only, which is not available to you.", "Follow-ups completed")
        say(
          await each(scoped(scopes, [TOTAL]), async (w) => {
            const n = (await report(w)).followUps.completed
            note(a, w.id, n)
            return `${formatInt(n)} ${w.label}`
          }) + " (Business Development; the Weekly and Monthly MIS count completed follow-ups there only)",
          "Follow-ups completed",
        )
        link("Open Follow-ups", "/dashboard/follow-ups")
        return
      }
      case "vacancies":
      case "vacancies_open":
      case "vacancies_closed": {
        const rows = await once("vacancies", () => inOrganisation((db) => listVacancies(db, access.organisationId)))
        const open = rows.filter((v) => v.status === "open")
        const closed = rows.filter((v) => v.status === "closed")
        const parts: string[] = []
        if (a.metric !== "vacancies_closed") {
          note({ metric: "vacancies_open" }, "now", open.length)
          parts.push(`${formatInt(open.length)} open now for ${formatInt(open.reduce((n, v) => n + v.positions, 0))} positions`)
        }
        if (a.metric !== "vacancies_open") {
          note({ metric: "vacancies_closed" }, "now", closed.length)
          parts.push(`${formatInt(closed.length)} closed (a filled vacancy is marked as closed)`)
        }
        if (a.metric === "vacancies") {
          note(a, "total", rows.length)
          parts.unshift(`${formatInt(rows.length)} in total`)
        }
        for (const w of asked.overview ? [] : scoped(scopes, [], [])) {
          if (a.metric !== "vacancies_closed") parts.push(`${formatInt(rows.filter((v) => inRange(v.openedDate, w.range!)).length)} opened ${w.label}`)
          if (a.metric !== "vacancies_open") parts.push(`${formatInt(closed.filter((v) => inRange(v.closedDate, w.range!)).length)} closed ${w.label}`)
        }
        say(parts.join("; "))
        link("Open Vacancies", "/dashboard/vacancies")
        return
      }
      case "companies": {
        const total = await once("companies", async () => (await companyPage()).total)
        note(a, "total", total)
        say(`${formatInt(total)} in total${scopes.some((x) => x.kind !== "total") ? " (companies are not counted by date)" : ""}`)
        link("Open Companies", "/dashboard/companies")
        return
      }
      case "bd_enquiries": {
        say(
          await each(scoped(scopes, [TOTAL]), async (w) => {
            const n = w.range ? (await report(w)).enquiries.received : await once("enquiries", async () => (await enquiryPage()).total)
            note(a, w.id, n)
            return `${formatInt(n)} ${w.range ? "received " : ""}${w.label}`
          }),
        )
        link("Open BD enquiries", "/dashboard/enquiries")
        return
      }
      case "quotes": {
        say(
          await each(scoped(scopes, [TOTAL]), async (w) => {
            const q = (await report(w)).quotations
            for (const k of ["created", "sent", "accepted", "rejected"] as const) note({ metric: `quotes_${k}` }, w.id, q[k])
            return `${formatInt(q.created)} created, ${formatInt(q.sent)} marked as sent, ${formatInt(q.accepted)} accepted, ${formatInt(q.rejected)} rejected ${w.label}`
          }),
        )
        link("Open Quotations", "/dashboard/quotations")
        return
      }
      case "quotes_created":
      case "quotes_sent":
      case "quotes_accepted":
      case "quotes_rejected": {
        const key = a.metric.slice(7) as "created" | "sent" | "accepted" | "rejected"
        const basis = {
          created: "by quotation date",
          sent: "every quotation marked as sent, also if since accepted or rejected",
          accepted: "by the date it was accepted",
          rejected: "by quotation date",
        }[key]
        say(
          (await each(scoped(scopes, [TOTAL]), async (w) => {
            const n = (await report(w)).quotations[key]
            note(a, w.id, n)
            return `${formatInt(n)} ${w.label}`
          })) + ` (${basis})`,
        )
        link("Open Quotations", "/dashboard/quotations")
        return
      }
      case "quotes_expired":
      case "quotes_draft":
      case "quotes_awaiting": {
        const n = await quotesNow({ quotes_expired: "Expired", quotes_draft: "Draft", quotes_awaiting: "Sent" }[a.metric])
        note(a, "now", n)
        say(`${formatInt(n)} at that status now${scopes.some((x) => x.kind !== "total") ? " (this status is not counted by date)" : ""}`)
        link("Open Quotations", "/dashboard/quotations")
        return
      }
      case "quotes_accepted_value": {
        say(
          (await each(scoped(scopes, [TOTAL]), async (w) => {
            const r = await report(w)
            const v = minor(r.finance.map((x) => ({ currency: x.currency, value: x.acceptedQuotedMinor })))
            note(a, w.id, v)
            return `${v} in ${formatInt(r.quotations.accepted)} accepted ${w.label}`
          })) + " (by the date it was accepted)",
        )
        link("Open Quotations", "/dashboard/quotations")
        return
      }
      case "quotes_value": {
        say(
          (await each(scoped(scopes, [TOTAL]), async (w) => {
            const v = minor((await report(w)).finance.map((x) => ({ currency: x.currency, value: x.quotedMinor })))
            note(a, w.id, v)
            return `${v} ${w.label}`
          })) + " (quotations that are not drafts, by quotation date)",
        )
        link("Open Quotations", "/dashboard/quotations")
        return
      }
      case "work_orders": {
        say(
          await each(scoped(scopes, [TOTAL]), async (w) => {
            const r = await report(w)
            if (w.range) {
              note(a, w.id, r.work.started)
              return `${formatInt(r.work.started)} started and ${formatInt(r.work.completed)} completed ${w.label}`
            }
            const n = await once("work", async () => (await workPage()).total)
            note(a, w.id, n)
            return `${formatInt(n)} in total, ${formatInt(r.work.inProgress)} in progress now, ${formatInt(r.work.completed)} completed`
          }),
        )
        link("Open Work orders", "/dashboard/work")
        return
      }
      case "invoices": {
        say(
          await each(scoped(scopes, [TOTAL]), async (w) => {
            const r = await report(w)
            const n = w.range ? r.invoices.issued : await invoicesNow()
            note(a, w.id, n)
            return `${formatInt(n)} ${w.range ? "issued " : ""}${w.label} (${minor(r.finance.map((x) => ({ currency: x.currency, value: x.invoicedMinor })))})`
          }),
        )
        link("Open BD invoices", "/dashboard/invoices")
        return
      }
      case "invoices_unpaid": {
        const n = await invoicesNow("Unpaid")
        const owed = minor((await report({ ...TODAY, range: { from: today, to: today } })).finance.map((x) => ({ currency: x.currency, value: x.outstandingMinor })))
        note(a, "now", n)
        say(`${formatInt(n)} with a balance to collect, ${owed} as of ${formatDate(today)}`)
        link("Open BD invoices", "/dashboard/invoices")
        return
      }
      case "invoices_paid": {
        const n = await invoicesNow("Paid")
        note(a, "now", n)
        say(`${formatInt(n)} fully paid now${scopes.some((x) => x.kind !== "total") ? " (paid invoices are not counted by date; BD payments are)" : ""}`)
        link("Open BD invoices", "/dashboard/invoices")
        return
      }
      case "payments_reversed": {
        const list = scoped(scopes, [ALL_PAYMENTS], [ALL_PAYMENTS])
        if (access.employee) return void say("reversed payments are not shown to your role.")
        const parts: string[] = []
        for (const w of list) {
          const rows = await inOrganisation((db) => bdReversed(db, w.range!))
          const n = rows.reduce((sum, x) => sum + x.reversals, 0)
          note(a, w.id, n)
          parts.push(`${formatInt(n)} worth ${minor(rows.map((x) => ({ currency: x.currency, value: x.minor })))} ${w.label.replace("payment date", "reversal date")}`)
        }
        say(`${parts.join("; ")} (by the date of the reversal)`)
        link("Open Payments", "/dashboard/payments")
        return
      }
      case "invoices_overdue": {
        const n = (await report(TODAY)).invoices.overdue
        note(a, "now", n)
        say(`${formatInt(n)} past the due date with a balance to collect, as of ${formatDate(today)}`)
        link("Open BD invoices", "/dashboard/invoices")
        return
      }
      case "payments": {
        await sayPayments(scoped(scopes, [ALL_PAYMENTS], [ALL_PAYMENTS]))
        return
      }
    }
  }

  for (const g of asked.groups)
    for (const a of g.asked) {
      // The income answer already holds the payments for these dates.
      if (a.metric === "payments" && !platform && asked.ledger !== "recruitment")
        if (asked.groups.some((o) => o.asked.some((x) => x.metric === "income" && (!x.leadType || asked.ledger === "all")) && (!g.scopes.length || JSON.stringify(o.scopes) === JSON.stringify(g.scopes)))) continue
      // A summary without dates covers the dashboard's own period; follow-ups are always as of now.
      const scopes: readonly FigureScope[] = asked.overview && !g.scopes.length && a.metric !== "followups" ? [{ kind: "preset", preset: "fytd" }] : g.scopes
      try {
        await run(a, scopes)
      } catch (e) {
        // One register that cannot be read must not take the other answers with it.
        failed.push({ title: TITLE[a.metric] ?? "Follow-ups", error: e })
        console.error("[assistant] figure not read:", a.metric, e instanceof Error ? e.name : "unknown error")
      }
    }
  if (failed.length && !lines.length) throw failed[0].error
  for (const title of new Set(failed.map((f) => f.title))) lines.push({ title, text: "could not be read just now. Ask for this one again in a moment" })

  if (asked.overview) {
    const scopes = asked.groups.flatMap((g) => g.scopes)
    const first = scopes[0]
    pages.clear()
    const w = first ? when(first) : DASHBOARD
    if (w.range && (w.id === "this_week" || w.id === "last_week")) link(`Open Weekly MIS (${formatRangeShort(w.range)})`, links.weekly(w.range.from))
    if (w.range && (w.id === "this_month" || w.id === "last_month")) link(`Open Monthly MIS (${formatMonth(w.range.from)})`, links.monthly(w.range.from))
    link("Open dashboard", w.id === "today" || !w.range ? "/dashboard" : links.dashboard({ preset: "custom", range: w.range }))
  }

  const unique = lines.filter((l, i) => lines.findIndex((o) => o.title === l.title && o.text === l.text) === i)
  if (asked.archived) unique.push({ title: "Note", text: "archived records are not counted in any figure; an administrator finds them under Archived records" })
  if (asked.partial && asked.unused?.length)
    unique.push({
      title: "Not used",
      text: `I did not understand ${asked.unused.map((w) => `“${w}”`).join(", ")} in your question, so the figures above are not narrowed by it. Ask that part on its own`,
    })
  else if (asked.unused?.length)
    unique.push({ title: "Note", text: `these amounts are for the whole organisation; not used from your question: ${asked.unused.map((w) => `“${w}”`).join(", ")}` })
  const text =
    unique.length === 1 ? `**${unique[0].title}:** ${unique[0].text}.`.replace(/\.\.$/, ".") : unique.map((l) => `- **${l.title}:** ${l.text}`).join("\n")
  return {
    facts: { figures: values },
    records: [],
    links: [...pages.values()].slice(0, 6),
    summary: text || "Those figures are not switched on for your organisation.",
  }
}
