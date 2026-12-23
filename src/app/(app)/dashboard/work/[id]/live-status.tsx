"use client"

/** A saved work status shows in the page header at once, without waiting for the refreshed page. */
import { createContext, useContext, useMemo, useState } from "react"

type Saved = { from: string; to: string } | null
type Ctx = { status: string; saved: (to: string) => void }
const StatusContext = createContext<Ctx | null>(null)

export function WorkStatusProvider({ status, children }: { status: string; children: React.ReactNode }) {
  const [change, setChange] = useState<Saved>(null)
  // The saved value only stands in while the server still sends the status it replaced.
  const shown = change && change.from === status ? change.to : status
  const value = useMemo(() => ({ status: shown, saved: (to: string) => setChange({ from: status, to }) }), [shown, status])
  return <StatusContext.Provider value={value}>{children}</StatusContext.Provider>
}

export const useWorkStatus = () => useContext(StatusContext)

/** What the invoice part says for a status. null: the invoice form is shown. */
export function invoiceStepText(
  status: string,
  { finance, canStart, fullyInvoiced, archived = false }: { finance: boolean; canStart: boolean; fullyInvoiced: boolean; archived?: boolean },
): string | null {
  // Archived first: folding it into `finance` told administrators they lacked the finance role.
  if (archived) return "This work order is archived, so no invoices can be created. An administrator can restore it from Archived records."
  if (fullyInvoiced) return "The full agreed amount has been invoiced."
  if (status === "Cancelled") return "This work order is cancelled, so no more invoices can be created."
  if (status === "Not Started")
    return canStart
      ? "The work has not started. Set its status to In Progress above to create an invoice."
      : "The work has not started. An invoice can be created once it is In Progress."
  return finance ? null : "Creating an invoice needs the finance role. Ask an administrator or finance user."
}

/** Follows the status just saved, not the one the page was loaded with: it kept asking for In Progress while the header already said so. */
export function InvoiceStep({ children, ...can }: { finance: boolean; canStart: boolean; fullyInvoiced: boolean; archived?: boolean; children: React.ReactNode }) {
  const text = invoiceStepText(useContext(StatusContext)?.status ?? "", can)
  return text ? <p className="mt-4 text-sm text-muted-foreground">{text}</p> : <>{children}</>
}

export function LiveWorkStatus() {
  return <>{useContext(StatusContext)?.status}</>
}
