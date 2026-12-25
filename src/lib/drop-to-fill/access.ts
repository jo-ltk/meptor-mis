/** Who may drop something into a section: the same people who may save its form. */
import "server-only"
import { leadPermission } from "@/lib/permissions"
import { requireLeadTypeModule, requireModule, requirePart, requirePermission, type CurrentUser } from "@/lib/session"
import type { SectionId } from "./sections"

async function lead(type: "candidate" | "employer" | "hr_service") {
  const user = await requirePermission(leadPermission(type, "edit"))
  await requireLeadTypeModule(type)
  return user
}

const ACCESS: Record<SectionId, () => Promise<CurrentUser>> = {
  candidate: () => lead("candidate"),
  employer: () => lead("employer"),
  hr_service: () => lead("hr_service"),
  vacancy: async () => {
    const user = await requirePermission("leads:edit")
    await requireModule("recruitment")
    return user
  },
  enquiry: () => requirePermission("bd:manage"),
  company: () => requirePermission("bd:manage"),
  quotation: async () => {
    const user = await requirePermission("bd:manage")
    await requirePart("bd-quotations")
    return user
  },
  invoice: () => finance(),
  payment: () => finance(),
  income: () => requirePermission("imports:manage"),
  follow_up: () => requirePermission("leads:view"),
}

async function finance() {
  const user = await requirePermission("bd:finance")
  await requirePart("bd-invoices")
  return user
}

export const requireSection = (id: SectionId) => ACCESS[id]()
