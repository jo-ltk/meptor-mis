"use client"

import { createContext, lazy, Suspense, useContext, useEffect, useMemo, useState } from "react"
import { usePathname, useRouter } from "next/navigation"
import { PlusIcon, WalletIcon } from "lucide-react"
import { MarkSentButton } from "@/app/(app)/dashboard/quotations/mark-sent-button"
import { Button, buttonVariants } from "@/components/ui/button"
import type { CompanyChoice } from "@/lib/business-development/flow"
import { STEP_LABEL, type Step } from "@/lib/business-development/next-step"

/** The forms are only downloaded when somebody goes to open one. */
const load = () => import("./step-popups")
const OpenedPopup = lazy(() => load().then((m) => ({ default: m.OpenedPopup })))
const warm = { onPointerEnter: () => void load(), onFocus: () => void load() }

export type Opened =
  | { step: Step; stay?: boolean }
  | { payment: true; company?: { id: string; name: string } }
  | { enquiry: true; company?: CompanyChoice }
  | { company: true }
const OpenContext = createContext<(what: Opened) => void>(() => {})

/**
 * Holds the open popup for a whole page. Not the button that opened it: its row can leave the list as soon as the save is through, and the
 * next popup (finished work goes on to its invoice) would go with it.
 */
export function StepHost({ children }: { children: React.ReactNode }) {
  const [opened, setOpened] = useState<{ what: Opened; n: number } | null>(null)
  const open = useMemo(() => (what: Opened) => setOpened((was) => ({ what, n: (was?.n ?? 0) + 1 })), [])
  return (
    <OpenContext.Provider value={open}>
      {children}
      {opened && (
        <Suspense fallback={null}>
          <OpenedPopup key={opened.n} what={opened.what} onClose={() => setOpened(null)} />
        </Suspense>
      )}
    </OpenContext.Provider>
  )
}
export const useOpenPopup = () => useContext(OpenContext)

type Look = { variant?: React.ComponentProps<typeof Button>["variant"]; size?: "sm" | "default" | "lg"; className?: string }

/** The one button that moves a deal on. What it opens is filled in as far as the records allow. */
export function StepButton({ step, stay, variant, size, className }: Look & { step: Step; stay?: boolean }) {
  const open = useOpenPopup()
  if (step.kind === "send")
    return (
      <MarkSentButton quotationId={step.quotationId} quoteNumber={step.name} className={buttonVariants({ variant, size, className })}>
        {STEP_LABEL.send}
      </MarkSentButton>
    )
  return (
    <Button {...warm} variant={variant} size={size} className={className} aria-label={`${STEP_LABEL[step.kind]}: ${step.name}`} onClick={() => open({ step, stay })}>
      {STEP_LABEL[step.kind]}
    </Button>
  )
}

/** Money came in, from whom is asked inside. In the header of every Business Development page. */
export function RecordPaymentButton({ company }: { company?: { id: string; name: string } }) {
  const open = useOpenPopup()
  return (
    <Button {...warm} variant="outline" onClick={() => open({ payment: true, company })}>
      <WalletIcon />
      {STEP_LABEL.pay}
    </Button>
  )
}

export function NewEnquiryButton({ company, children = "New enquiry", ...look }: Look & { company?: CompanyChoice; children?: React.ReactNode }) {
  const open = useOpenPopup()
  return (
    <Button {...warm} {...look} onClick={() => open({ enquiry: true, company })}>
      <PlusIcon />
      {children}
    </Button>
  )
}

export function NewCompanyButton() {
  const open = useOpenPopup()
  return (
    <Button {...warm} variant="outline" onClick={() => open({ company: true })}>
      <PlusIcon />
      New company
    </Button>
  )
}

/** Opens a popup for a link from elsewhere ("+ New" in the top bar), then takes it out of the address so a reload does not open it again. */
export function OpenOnArrival({ what }: { what: "enquiry" | "company" }) {
  const open = useOpenPopup()
  const router = useRouter()
  const path = usePathname()
  useEffect(() => {
    open(what === "enquiry" ? { enquiry: true } : { company: true })
    router.replace(path, { scroll: false })
  }, [what, open, router, path])
  return null
}
