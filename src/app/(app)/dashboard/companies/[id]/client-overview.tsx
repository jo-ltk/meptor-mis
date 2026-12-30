import { cache } from "react"
import { HoverLink } from "@/components/hover-link"
import { BdList, BdStatus, type BdRow } from "@/components/business-development/bd-list"
import { BdCard, BdFacts, BdLink, money } from "@/components/business-development/shared"
import { StepButton } from "@/components/business-development/steps"
import { SectionHeading } from "@/components/sdk/surface"
import type { BdAccess } from "@/lib/business-development/access"
import { invoiceStep, workStep } from "@/lib/business-development/next-step"
import { CLIENT_OVERVIEW_ROWS, clientOverview } from "@/lib/business-development/service"
import { formatDate } from "@/lib/dates"
import { formatInt } from "@/lib/format"

// The money card and the lists under it share one load.
const loadOverview = cache(clientOverview)

export async function ClientMoney({ companyId, access }: { companyId: string; access: BdAccess }) {
  // An employee has only the invoices of their own work: a total of those would read as the client's.
  if (access.employee) return null
  const { invoices } = await loadOverview(companyId)
  return invoices.balances.map((b) => (
    <BdCard
      key={b.currency}
      title={invoices.balances.length > 1 ? `Money in ${b.currency}` : "Money"}
      action={<BdLink href={`/dashboard/companies/${companyId}/balance`}>What they owe and paid</BdLink>}
    >
      <BdFacts
        items={[
          [
            "Still to pay",
            <span key="o" className="text-kpi">
              {money(Number(b.outstandingMinor), b.currency)}
            </span>,
          ],
          ["Invoiced", money(Number(b.amountMinor), b.currency)],
          ["Paid", money(Number(b.allocatedMinor), b.currency)],
        ]}
      />
    </BdCard>
  ))
}

/**
 * The whole story of a client under its enquiries: money, quotations, work, invoices, payments and calls. A kind that is switched off is
 * left out, and one with nothing in it takes one line together with the others.
 */
export async function ClientOverview({ company, access }: { company: { id: string; name: string }; access: BdAccess }) {
  const { invoices, quotations, work, payments, calls } = await loadOverview(company.id)
  const on = (href: string) => access.tabs.some((t) => t.href === href)
  const all = (path: string) => `${path}?q=${encodeURIComponent(company.name)}`
  const kinds: { title: string; path: string; total: number; rows: BdRow[] }[] = [
    {
      title: "Quotations",
      path: "/dashboard/quotations",
      total: quotations.total,
      rows: quotations.rows.slice(0, CLIENT_OVERVIEW_ROWS).map(({ quote: q }) => ({
        id: q.id,
        href: `/dashboard/quotations/${q.id}`,
        title: q.quoteNumber,
        facts: [formatDate(q.quoteDate), q.validUntil && `Valid until ${formatDate(q.validUntil)}`],
        status: <BdStatus status={q.status} />,
        amount: money(q.amountMinor, q.currency),
      })),
    },
    {
      title: "Work",
      path: "/dashboard/work",
      total: work.total,
      rows: work.rows.slice(0, CLIENT_OVERVIEW_ROWS).map(({ work: w, assignee, remainingMinor }) => {
        const step = workStep({ id: w.id, status: w.status, number: w.orderNumber, remainingMinor }, access.can)
        return {
          id: w.id,
          href: `/dashboard/work/${w.id}`,
          title: w.orderNumber,
          facts: [assignee ?? "Unassigned", w.startDate && `Started ${formatDate(w.startDate)}`],
          status: <BdStatus status={w.status} />,
          amount: money(w.agreedAmountMinor, w.currency),
          action: step && <StepButton step={step} stay size="sm" variant="secondary" />,
        }
      }),
    },
    {
      title: "Invoices",
      path: "/dashboard/invoices",
      total: invoices.total,
      rows: invoices.rows.slice(0, CLIENT_OVERVIEW_ROWS).map(({ invoice: i, status, outstandingMinor }) => {
        const step = invoiceStep({ id: i.id, companyId: company.id, number: i.invoiceNumber, outstandingMinor }, access.can)
        return {
          id: i.id,
          href: `/dashboard/invoices/${i.id}`,
          title: i.invoiceNumber,
          facts: [formatDate(i.invoiceDate), i.dueDate && `Pay by ${formatDate(i.dueDate)}`],
          status: <BdStatus status={status} />,
          amount: money(i.amountMinor, i.currency),
          amountNote: outstandingMinor > 0 && `${money(outstandingMinor, i.currency)} to pay`,
          action: step && <StepButton step={step} stay size="sm" variant="secondary" />,
        }
      }),
    },
    {
      title: "Payments",
      path: "/dashboard/payments",
      total: payments.total,
      rows: payments.rows.slice(0, CLIENT_OVERVIEW_ROWS).map((x) => ({
        id: x.payment.id,
        href: x.allocations[0] ? `/dashboard/invoices/${x.allocations[0].allocation.invoiceId}` : all("/dashboard/payments"),
        title: formatDate(x.payment.paymentDate),
        facts: [x.payment.method, x.payment.reference],
        status: <BdStatus status={x.status} />,
        amount: money(x.payment.amountMinor, x.payment.currency),
      })),
    },
  ]
  const shown = kinds.filter((k) => on(k.path))
  const filled = shown.filter((k) => k.total > 0)
  const none = [...shown.filter((k) => !k.total).map((k) => k.title.toLowerCase()), ...(calls.length ? [] : ["calls"])]
  return (
    <>
      <div className="grid items-start gap-x-4 gap-y-5 xl:grid-cols-2">
        {filled.map((k) => (
          <section key={k.title} aria-labelledby={`client-${k.title}`} className="grid min-w-0 gap-3">
            <SectionHeading id={`client-${k.title}`} title={`${k.title} (${formatInt(k.total)})`}>
              {k.total > CLIENT_OVERVIEW_ROWS && (
                <HoverLink
                  href={all(k.path)}
                  className="inline-flex items-center text-sm font-medium text-primary underline-offset-4 hover:underline max-sm:min-h-11"
                >
                  See all
                </HoverLink>
              )}
            </SectionHeading>
            <BdList label={k.title} rows={k.rows} empty={{ title: `No ${k.title.toLowerCase()} yet` }} />
          </section>
        ))}
        {calls.length > 0 && (
          <section aria-labelledby="client-calls" className="grid min-w-0 gap-3">
            <SectionHeading id="client-calls" title="Last calls" />
            <BdList
              label="Last calls"
              rows={calls.map((c) => ({
                id: c.id,
                href: `/dashboard/enquiries/${c.enquiryId}`,
                title: c.outcome,
                sub: [c.nextAction, c.notes].filter(Boolean).join(" · "),
                facts: [formatDate(c.date), c.by],
              }))}
              empty={{ title: "No calls yet" }}
            />
          </section>
        )}
      </div>
      {none.length > 0 && <p className="text-body-sm text-muted-foreground">Nothing yet: {none.join(", ")}.</p>}
    </>
  )
}
