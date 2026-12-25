"use client"

import { useState } from "react"
import { toast } from "sonner"
import { Button } from "@ui-sdk/react/button"
import { confirmDialog } from "@/components/confirm-dialog"
import { Notice, Panel } from "@/components/sdk/surface"
import { Badge } from "@/components/ui/badge"
import { buttonVariants } from "@/components/ui/button"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { PLANS, planLength, type Plan } from "@/lib/billing/plan-catalogue"
import type { PlanState } from "@/lib/billing/plan-payments"
import { formatDate } from "@/lib/dates"
import { useAction } from "@/lib/use-action"
import { formatInr } from "@/config/site"
import { planPaymentStatusAction, setPlanStoppedAction, startPlanPaymentAction } from "./actions"

export type PlanView = {
  state: PlanState
  planCode: string | null
  planName: string | null
  paidUntil: string | null
  worksUntil: string | null
  payments: {
    id: string
    planName: string
    amountInr: number
    status: string
    refunded: boolean
    failure: string | null
    method: string | null
    at: string
  }[]
}
/** null view: the Razorpay keys are not set. */
type Props = { view: PlanView | null; payer: { name: string; email: string } }

const STATE: Record<PlanState, { label: string; tone: "success" | "warning" | "destructive" | "neutral" }> = {
  trial: { label: "Trial", tone: "neutral" },
  active: { label: "Active", tone: "success" },
  due: { label: "Payment due", tone: "warning" },
  stopped: { label: "Stops soon", tone: "warning" },
  expired: { label: "Ended", tone: "destructive" },
  blocked: { label: "On hold", tone: "destructive" },
  included: { label: "Full access", tone: "success" },
}

function explain({ state, paidUntil, worksUntil }: PlanView): string {
  const until = formatDate(worksUntil)
  switch (state) {
    case "trial":
      return `Your free trial ends on ${until}. Pay now and you keep the days that are left.`
    case "active":
      return `Next payment: ${formatDate(paidUntil)}. We never take money by ourselves. You pay each time.`
    case "due":
      return `Your plan ended on ${formatDate(paidUntil)}. Pay before ${until} to keep working.`
    case "stopped":
      return `You stopped this plan. It works until ${until}. No more payments.`
    case "expired":
      return "You can look at your records but not change them. Choose a plan to start again. Nothing is deleted."
    case "blocked":
      return "This workspace is on hold. Contact Meptor."
    case "included":
      return "This workspace has everything. There is nothing to pay."
  }
}

type Checkout = { open: () => void }
type RazorpayWindow = Window & { Razorpay?: new (options: Record<string, unknown>) => Checkout }

/** Razorpay's own payment window. It must come from their site, and is only fetched when someone pays. */
function loadCheckout(): Promise<NonNullable<RazorpayWindow["Razorpay"]>> {
  const ready = (window as RazorpayWindow).Razorpay
  if (ready) return Promise.resolve(ready)
  return new Promise((resolve, reject) => {
    const script = document.createElement("script")
    script.src = "https://checkout.razorpay.com/v1/checkout.js"
    script.onload = () => {
      const loaded = (window as RazorpayWindow).Razorpay
      if (loaded) resolve(loaded)
      else reject(new Error("checkout"))
    }
    script.onerror = () => {
      script.remove()
      reject(new Error("checkout"))
    }
    document.head.append(script)
  })
}

const CHECK_EVERY_MS = 3_000
const CHECKS = 40

export function PlanPanel({ view, payer }: Props) {
  const [pending, run] = useAction()
  const [checking, setChecking] = useState<"no" | "yes" | "slow">("no")

  if (!view)
    return (
      <Panel title="Your plan">
        <p className="px-5 text-muted-foreground">Payments not set up yet.</p>
      </Panel>
    )

  const { state } = view
  const current = PLANS.find((p) => p.code === view.planCode)
  const canPay = state !== "blocked" && state !== "included"
  const busy = pending || checking === "yes"

  /** The payment window closing is not proof. Only the server knows, once Razorpay has told it. */
  async function waitForServer(id: string) {
    setChecking("yes")
    for (let i = 0; i < CHECKS; i++) {
      await new Promise((r) => setTimeout(r, CHECK_EVERY_MS))
      const r = await planPaymentStatusAction({ id }).catch(() => null)
      // Refused means the workspace changed (for example it now asks for two-step sign-in): the page itself says what is next.
      if (r && (!r.ok || r.data.paid)) return window.location.reload()
    }
    setChecking("slow")
  }

  function pay(plan: Plan, themeColour: string) {
    run(async () => {
      const [r, Razorpay] = await Promise.all([startPlanPaymentAction({ planCode: plan.code }), loadCheckout().catch(() => null)])
      if (!r.ok) return void toast.error(r.error)
      if (!Razorpay) return void toast.error("The payment window could not be opened. Check your internet and try again.")
      new Razorpay({
        key: r.data.keyId,
        order_id: r.data.orderId,
        amount: r.data.amountMinor,
        currency: r.data.currency,
        name: "Meptor MIS",
        description: r.data.planName,
        prefill: payer,
        ...(/^#[0-9a-f]{6}$/i.test(themeColour) && { theme: { color: themeColour } }),
        handler: () => void waitForServer(r.data.attemptId),
        modal: {
          confirm_close: true,
          ondismiss: () => toast("Payment not finished.", { description: "Your plan did not change. You can try again any time." }),
        },
      }).open()
    })
  }

  async function setStopped(stopped: boolean) {
    if (
      stopped &&
      !(await confirmDialog({
        title: "Stop this plan?",
        description: `You can work until ${formatDate(view!.worksUntil)}. After that you can only look at your records. Nothing is deleted.`,
        confirmLabel: "Stop plan",
        cancelLabel: "Keep plan",
        destructive: true,
      }))
    )
      return
    run(async () => {
      const r = await setPlanStoppedAction({ stopped })
      if (!r.ok) return void toast.error(r.error)
      toast.success(stopped ? "Plan stopped." : "Plan kept.")
    })
  }

  return (
    <>
      <Panel
        title={view.planName ?? (state === "trial" ? "Free trial" : "Your plan")}
        action={<Badge variant={STATE[state].tone}>{STATE[state].label}</Badge>}
        bodyClassName="space-y-4"
      >
        <p>{explain(view)}</p>
        {checking === "yes" && <Notice>Checking your payment. Please wait and do not pay again.</Notice>}
        {checking === "slow" && (
          <Notice tone="warning">Razorpay has not confirmed the payment yet. Reload this page in a few minutes. Do not pay again.</Notice>
        )}
        {canPay && (
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {PLANS.map((plan) => {
              const mine = plan.code === view.planCode
              const bigger = current && plan.priceInr / plan.months > current.priceInr / current.months
              return (
                <li key={plan.code} className={`flex flex-col gap-3 rounded-lg border p-4 ${mine ? "border-primary" : ""}`}>
                  <div>
                    <h3 className="font-medium">{plan.name}</h3>
                    <p className="text-lg font-semibold tabular-nums">
                      {formatInr(plan.priceInr)} <span className="text-sm font-normal text-muted-foreground">for {planLength(plan.months)}</span>
                    </p>
                    <p className="text-muted-foreground">{plan.maxUsers ? `Up to ${plan.maxUsers} staff` : "Any number of staff"}</p>
                  </div>
                  <Button
                    className={buttonVariants({ variant: mine || !current ? "default" : "outline", className: "mt-auto w-full" })}
                    disabled={busy}
                    aria-label={`${mine || !current ? "Pay now" : bigger ? "Upgrade" : "Change"}: ${plan.name}`}
                    onClick={(e) => pay(plan, getComputedStyle(e.currentTarget).getPropertyValue("--brand").trim())}
                  >
                    {mine || !current ? "Pay now" : bigger ? "Upgrade" : "Change"}
                  </Button>
                </li>
              )
            })}
          </ul>
        )}
        {canPay && <p className="text-muted-foreground">Pay with UPI, card or netbanking. Test mode: no real money is taken.</p>}
        {(state === "active" || state === "due") && (
          <Button className={buttonVariants({ variant: "outline", size: "sm" })} disabled={busy} onClick={() => setStopped(true)}>
            Cancel plan
          </Button>
        )}
        {state === "stopped" && (
          <Button className={buttonVariants({ variant: "outline", size: "sm" })} disabled={busy} onClick={() => setStopped(false)}>
            Keep my plan
          </Button>
        )}
      </Panel>
      {view.payments.length > 0 && (
        <Panel title="Payments">
          <Table stack>
            <TableHeader>
              <TableRow>
                <TableHead>Plan</TableHead>
                <TableHead>Date</TableHead>
                <TableHead>Amount</TableHead>
                <TableHead>Result</TableHead>
                <TableHead>Receipt</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {view.payments.map((p) => (
                <TableRow key={p.id}>
                  <TableCell>{p.planName}</TableCell>
                  <TableCell data-label="Date">{formatDate(p.at)}</TableCell>
                  <TableCell data-label="Amount" className="tabular-nums">
                    {formatInr(p.amountInr)}
                    {p.method && <span className="text-muted-foreground"> · {p.method === "upi" ? "UPI" : p.method}</span>}
                  </TableCell>
                  <TableCell data-label="Result">
                    <PaymentResult payment={p} />
                  </TableCell>
                  <TableCell data-label="Receipt">
                    {(p.status === "paid" || p.status === "refunded") && (
                      <a className="text-primary underline underline-offset-4" href={`/api/organisations/current/billing/receipts/${p.id}`}>
                        Download
                      </a>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Panel>
      )}
    </>
  )
}

function PaymentResult({ payment: p }: { payment: PlanView["payments"][number] }) {
  if (p.status === "refunded") return <Badge variant="neutral">Money returned</Badge>
  if (p.status === "paid") return <Badge variant="success">{p.refunded ? "Paid, part returned" : "Paid"}</Badge>
  if (p.failure)
    return (
      <>
        <Badge variant="destructive">Failed</Badge> <span className="text-muted-foreground">{p.failure}</span>
      </>
    )
  return <Badge variant="neutral">Not finished</Badge>
}
