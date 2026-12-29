import { PhoneIcon, CircleCheckIcon } from "lucide-react"
import { StepButton, StepHost } from "@/components/business-development/steps"
import { HoverLink } from "@/components/hover-link"
import { OverdueBadge } from "@/components/sdk/overdue-badge"
import { NAME_TAP } from "@/components/sdk/styles"
import { Notice, SectionHeading } from "@/components/sdk/surface"
import { buttonVariants } from "@/components/ui/button"
import { invoiceStep } from "@/lib/business-development/next-step"
import { formatMinorAmount } from "@/lib/business-development/rules"
import type { moneyToCollect } from "@/lib/business-development/service"
import { daysBetween, formatDate } from "@/lib/dates"
import { formatInt } from "@/lib/format"
import { cn } from "@/lib/utils"

/** Unpaid invoices, the longest waiting first, each with its next step: record the payment. */
export function MoneyToCollect({ rows, total, today }: Awaited<ReturnType<typeof moneyToCollect>> & { today: string }) {
  return (
    <section aria-labelledby="fu-money" className="grid gap-4 rounded-2xl border border-border bg-card p-4 shadow-card sm:p-5">
      <SectionHeading id="fu-money" title={`Money to collect (${formatInt(total)})`} description="Business Development invoices that are not paid yet" />
      {rows.length ? (
        <StepHost>
          <ul className="divide-y divide-border border-y border-border">
            {rows.map((x) => {
              const step = invoiceStep({ ...x, number: x.number }, { write: true, manage: true, finance: true })
              const wait = x.dueDate ? daysBetween(x.dueDate, today) : 0
              return (
                <li key={x.id} className="relative flex flex-wrap items-center gap-x-4 gap-y-2 py-3 text-sm transition-colors hover:bg-accent/40">
                  <div className="min-w-0 flex-1 basis-48">
                    <HoverLink
                      href={`/dashboard/invoices/${x.id}`}
                      className={cn(NAME_TAP, "font-medium [overflow-wrap:anywhere] outline-none after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset max-sm:inline-block max-sm:min-w-11")}
                    >
                      {x.company}
                    </HoverLink>
                    <p className="flex flex-wrap items-center gap-2 text-body-sm text-muted-foreground">
                      {x.number} · {x.dueDate ? `Pay by ${formatDate(x.dueDate)}` : "No due date"}
                      {wait > 0 && <OverdueBadge days={wait} />}
                    </p>
                  </div>
                  <p className="font-medium tabular-nums">{formatMinorAmount(x.outstandingMinor, x.currency)}</p>
                  <div className="relative z-10 flex items-center gap-2">
                    {x.phone && (
                      <a
                        href={`tel:${x.phone.replace(/[^\d+]/g, "")}`}
                        aria-label={`Call ${x.company}, ${x.phone}`}
                        className={buttonVariants({ variant: "outline", size: "sm", className: "tabular-nums max-sm:h-11" })}
                      >
                        <PhoneIcon />
                        {x.phone}
                      </a>
                    )}
                    {step && <StepButton step={step} size="sm" variant="secondary" className="max-sm:h-11" />}
                  </div>
                </li>
              )
            })}
          </ul>
        </StepHost>
      ) : (
        <Notice icon={CircleCheckIcon}>Every invoice is paid.</Notice>
      )}
      {total > rows.length && (
        <HoverLink href="/dashboard/invoices?status=Unpaid" className="inline-flex items-center justify-self-start text-sm font-medium text-primary underline-offset-4 hover:underline max-sm:min-h-11">
          See all {formatInt(total)} unpaid invoices
        </HoverLink>
      )}
    </section>
  )
}
