"use server"

import { runAction, runCreateAction } from "@/lib/api"
import * as bd from "@/lib/business-development/service"
import { readEnquiryWithAi } from "@/lib/business-development/enquiry-ai"
import { DuplicateCompanyError } from "@/lib/business-development/rules"
import { revalidateFigures } from "@/lib/revalidate-figures"
import { getCurrentUser } from "@/lib/session"
import { can } from "@/lib/permissions"

/** What the popups open with. Reads only; the service checks who may ask. */
export async function enquiryDefaultsAction() {
  return runAction(() => bd.enquiryDefaults())
}
export async function quotationDefaultsAction(enquiryId: string) {
  return runAction(() => bd.quotationDefaults(String(enquiryId)))
}
export async function invoiceDefaultsAction(workId: string) {
  return runAction(() => bd.invoiceDefaults(String(workId)))
}
export async function paymentDefaultsAction(companyId?: string) {
  return runAction(() => bd.paymentDefaults(companyId ? String(companyId) : undefined))
}
export async function companyChoicesAction(search: string) {
  return runAction(() => bd.companyChoices(String(search)))
}

/** Outside any transaction: the model can take seconds, and the form is already filled by the plain rules. */
export async function readEnquiryAction(text: string) {
  const user = await getCurrentUser()
  return user && can(user.role, "bd:manage") ? readEnquiryWithAi(user.id, String(text)) : {}
}

export async function createEnquiryForCompanyAction(form: FormData) {
  const value = (key: string) => String(form.get(key) ?? "").trim()
  let duplicate = false
  const result = await runCreateAction(value("submissionKey"), async () => {
    try {
      return await bd.createEnquiryForCompany({
        company: value("company"),
        companyId: value("companyId") || undefined,
        confirmDuplicate: value("confirmDuplicate") === "yes",
        enquiryDate: value("enquiryDate"),
        contact: value("contact"),
        phone: value("phone"),
        email: value("email"),
        leadSourceId: value("leadSourceId"),
        serviceTypeId: value("serviceTypeId"),
        description: value("description"),
        assigneeId: value("assigneeId"),
        priority: value("priority"),
        notes: value("notes"),
        submissionKey: value("submissionKey"),
        submissionAttempt: value("submissionAttempt"),
      })
    } catch (e) {
      duplicate = e instanceof DuplicateCompanyError
      throw e
    }
  })
  if (!result.ok) return duplicate ? { error: result.error, fields: { confirmDuplicate: result.error } } : { error: result.error }
  revalidateFigures("/dashboard/enquiries", "/dashboard/companies", `/dashboard/companies/${result.data.companyId}`)
  return { redirectTo: `/dashboard/enquiries/${result.data.id}?saved=created` }
}
