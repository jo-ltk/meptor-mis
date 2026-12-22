import { Suspense } from "react"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { bdPaymentsReceived } from "@/lib/business-development/service"
import type { Range } from "@/lib/dates"
import { formatMoney } from "@/lib/format"

/**
 * Recruitment and HR income next to Business Development payments, with their sum: the "Collected income" card is the recruitment and HR
 * ledger only. Streams in after the page, so its one extra read never holds back the headline figures.
 */
export async function CombinedIncome({ range, own, base }: { range: Range; own: { currency: string; collected: number }[]; base: string }) {
  let bd: { currency: string; minor: number }[]
  try {
    ;[bd] = await bdPaymentsReceived([range])
  } catch (e) {
    console.error("[dashboard] combined income:", e instanceof Error ? e.message : e)
    return (
      <Frame>
        <p className="text-body-sm text-muted-foreground">Business Development payments could not be loaded. Reload the page to try again.</p>
      </Frame>
    )
  }
  const currencies = [...new Set([...own.map((x) => x.currency), ...bd.filter((x) => x.minor !== 0).map((x) => x.currency)])]
  const shown = currencies.length ? currencies : [base]
  return (
    <Frame>
      <div className="grid gap-4">
        {shown.map((currency) => {
          const mine = own.find((x) => x.currency === currency)?.collected ?? 0
          const theirs = (bd.find((x) => x.currency === currency)?.minor ?? 0) / 100
          return (
            <dl key={currency} className="grid gap-3 sm:grid-cols-3" aria-label={`Income collected in ${currency}`}>
              {[
                ["Recruitment and HR services", mine],
                ["Business Development payments", theirs],
                [`Combined (${currency})`, Math.round((mine + theirs) * 100) / 100],
              ].map(([label, value]) => (
                <div key={label} className="min-w-0">
                  <dt className="text-body-sm text-muted-foreground">{label}</dt>
                  <dd className="text-kpi-sm font-semibold tabular-nums">{formatMoney(value as number, currency)}</dd>
                </div>
              ))}
            </dl>
          )
        })}
      </div>
    </Frame>
  )
}

/** The placeholder keeps the card's height and is a Skeleton, so the page's slow-loading notice covers it too (LoadingWatch). */
export const AllIncomeCard = (props: Parameters<typeof CombinedIncome>[0]) => (
  <Suspense
    fallback={
      <Frame>
        <Skeleton className="h-[52px] w-full" />
      </Frame>
    }
  >
    <CombinedIncome {...props} />
  </Suspense>
)

function Frame({ children }: { children: React.ReactNode }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>All income collected</CardTitle>
        <CardDescription>Money received in the period by payment date, reversals taken off. The same total as Income, Weekly and Monthly MIS.</CardDescription>
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  )
}
