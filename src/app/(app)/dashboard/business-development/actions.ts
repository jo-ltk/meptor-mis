"use server"

import { redirect } from "next/navigation"
import { revalidatePath } from "next/cache"
import { friendlyError, runAction } from "@/lib/api"
import { withStaleConnectionRetry } from "@/lib/db-retry"
import { withSaveDeadline } from "@/lib/save-deadline"
import { withActiveOrganisationContext } from "@/lib/organisation-context"
import { getCurrentUser, withRequestUser } from "@/lib/session"
import * as bd from "@/lib/business-development/service"
import { DuplicateCompanyError, FOLLOW_UP_OUTCOMES, PAYMENT_METHODS, WORK_STATUSES, normalisePaymentMethod } from "@/lib/business-development/rules"

function value(form: FormData, key: string) {
  return String(form.get(key) ?? "").trim()
}
/** Create forms send a per-mount key and attempt counter so a retried save returns the first record (submission-retry.ts). */
const submission = (form: FormData) => ({
  submissionKey: value(form, "submissionKey"),
  submissionAttempt: value(form, "submissionAttempt"),
})
function fail(path: string, error: string): never {
  redirect(`${path}${path.includes("?") ? "&" : "?"}error=${encodeURIComponent(error)}`)
}

const companyFields = ["name", "industry", "contact", "phone", "email", "address", "notes"] as const
const companyValues = (form: FormData) =>
  Object.fromEntries(companyFields.map((k) => [k, value(form, k)])) as Record<(typeof companyFields)[number], string>

export async function createCompanyAction(form: FormData): Promise<{ error?: string; fields?: Record<string, string> } | undefined> {
  const path = "/dashboard/companies"
  const input = companyValues(form)
  // Duplicate gate: a company with the same name, phone or email must be confirmed explicitly before a second is created.
  let duplicate = false
  const result = await runAction(async () => {
    try {
      return await bd.createCompany({ ...input, confirmDuplicate: value(form, "confirmDuplicate") === "yes" })
    } catch (e) {
      duplicate = e instanceof DuplicateCompanyError
      throw e
    }
  })
  if (!result.ok) return duplicate ? { error: result.error, fields: { confirmDuplicate: result.error } } : { error: result.error }
  revalidatePath("/dashboard/business-development")
  revalidatePath(path)
  redirect(
    `/dashboard/companies/${result.data.company.id}?saved=created${result.data.possibleDuplicate ? `&duplicateOf=${result.data.possibleDuplicate}` : ""}`,
  )
}

export async function updateCompanyAction(form: FormData): Promise<{ error?: string; fields?: Record<string, string> } | undefined> {
  const companyId = value(form, "companyId"),
    path = `/dashboard/companies/${companyId}`
  const result = await runAction(() => bd.updateCompany({ companyId, ...companyValues(form) }))
  if (!result.ok) return { error: result.error }
  revalidatePath(path)
  revalidatePath("/dashboard/companies")
  redirect(
    `${path}?saved=${result.data.changed ? "updated" : "unchanged"}${result.data.possibleDuplicate ? `&duplicateOf=${result.data.possibleDuplicate}` : ""}`,
  )
}

export async function createEnquiryAction(form: FormData): Promise<{ error?: string; fields?: Record<string, string> } | undefined> {
  const companyId = value(form, "companyId"),
    path = `/dashboard/companies/${companyId}`
  const result = await runAction(() =>
    bd.createEnquiry({
      companyId,
      enquiryDate: value(form, "enquiryDate"),
      contact: value(form, "contact"),
      phone: value(form, "phone"),
      email: value(form, "email"),
      leadSourceId: value(form, "leadSourceId"),
      serviceTypeId: value(form, "serviceTypeId"),
      description: value(form, "description"),
      assigneeId: value(form, "assigneeId"),
      priority: value(form, "priority"),
      notes: value(form, "notes"),
      ...submission(form),
    }),
  )
  if (!result.ok) return { error: result.error }
  revalidatePath(path)
  revalidatePath("/dashboard/business-development")
  redirect(`/dashboard/enquiries/${result.data.id}?saved=created`)
}

export async function updateEnquiryAction(form: FormData): Promise<{ error?: string; fields?: Record<string, string> } | undefined> {
  const enquiryId = value(form, "enquiryId"),
    path = `/dashboard/enquiries/${enquiryId}`
  const opt = (k: string) => (form.has(k) ? value(form, k) : undefined)
  const priority = opt("priority"),
    status = opt("status")
  const result = await runAction(() =>
    bd.updateEnquiry({
      enquiryId,
      contact: opt("contact"),
      phone: opt("phone"),
      email: opt("email"),
      leadSourceId: opt("leadSourceId"),
      serviceTypeId: opt("serviceTypeId"),
      description: opt("description"),
      assigneeId: opt("assigneeId"),
      priority: (priority || undefined) as "low" | "normal" | "high" | undefined,
      notes: opt("notes"),
      status: (status || undefined) as never,
      reason: opt("reason"),
    }),
  )
  if (!result.ok) return { error: result.error }
  revalidatePath(path)
  revalidatePath("/dashboard/enquiries")
  revalidatePath("/dashboard/business-development")
  redirect(`${path}?saved=${result.data.changed ? "updated" : "unchanged"}`)
}

export async function addFollowUpAction(form: FormData): Promise<{ error?: string; fields?: Record<string, string> } | undefined> {
  const enquiryId = value(form, "enquiryId"),
    path = `/dashboard/enquiries/${enquiryId}`
  const outcome = value(form, "outcome")
  if (!(FOLLOW_UP_OUTCOMES as readonly string[]).includes(outcome)) return { error: "Choose a valid follow-up outcome." }
  const result = await runAction(() =>
    bd.addFollowUp({
      enquiryId,
      scheduledDate: value(form, "scheduledDate"),
      actualDate: value(form, "actualDate"),
      outcome: outcome as (typeof FOLLOW_UP_OUTCOMES)[number],
      notes: value(form, "notes"),
      nextAction: value(form, "nextAction"),
      taskId: value(form, "taskId"),
      ...submission(form),
    }),
  )
  if (!result.ok) return { error: result.error }
  revalidatePath(path)
  revalidatePath("/dashboard/business-development")
  redirect(`${path}?saved=followup`)
}

export async function reopenEnquiryAction(form: FormData): Promise<{ error?: string; fields?: Record<string, string> } | undefined> {
  const id = value(form, "enquiryId"),
    path = `/dashboard/enquiries/${id}`
  const result = await runAction(() => bd.reopenEnquiry(id, value(form, "reason")))
  if (!result.ok) return { error: result.error }
  revalidatePath(path)
  redirect(`${path}?saved=reopened`)
}

export async function createQuotationAction(
  form: FormData,
): Promise<{ error?: string; fields?: Record<string, string>; redirectTo?: string } | undefined> {
  const id = value(form, "enquiryId"),
    path = `/dashboard/enquiries/${id}`
  const col = (k: string) => form.getAll(k).map((v) => String(v))
  const descriptions = col("itemDescription"),
    quantities = col("itemQuantity"),
    prices = col("itemUnitPrice"),
    discounts = col("itemDiscount"),
    taxes = col("itemTaxRate")
  const items = descriptions.map((description, i) => ({
    description,
    quantity: quantities[i] ?? "",
    unitPrice: prices[i] ?? "",
    discount: discounts[i] ?? "",
    taxRate: taxes[i] ?? "",
  }))
  const result = await runAction(() =>
    bd.createQuotation({
      enquiryId: id,
      quoteDate: value(form, "quoteDate"),
      validUntil: value(form, "validUntil"),
      serviceTypeId: value(form, "serviceTypeId"),
      description: value(form, "description"),
      items,
      amount: value(form, "amount") || undefined,
      currency: value(form, "currency"),
      ...submission(form),
    }),
  )
  if (!result.ok) return { error: result.error }
  revalidatePath(path)
  revalidatePath("/dashboard/quotations")
  // Return where to go instead of redirect(): a server-side redirect makes the action response render
  // the quotation detail page (layout + detail queries on the single pooled socket) before the form
  // stops showing "Saving..." — in TEST12 that render, not the insert, pushed create past 60 s and the
  // record existed on refresh. The form navigates once success is known (form-kit redirectTo).
  return { redirectTo: `/dashboard/quotations/${result.data.id}?saved=created` }
}

async function decideQuotation(
  form: FormData,
  returnError: boolean,
): Promise<{ error?: string; fields?: Record<string, string> } | undefined> {
  const path = "/dashboard/quotations",
    status = value(form, "status")
  const quotationId = value(form, "quotationId"),
    back = value(form, "back") === "detail" ? `/dashboard/quotations/${quotationId}` : path
  if (!["Sent", "Accepted", "Rejected", "Expired"].includes(status)) {
    if (returnError) return { error: "Choose a valid quotation decision." }
    fail(back, "Choose a valid quotation decision.")
  }
  const result = await runAction(() =>
    bd.decideQuotation({ quotationId, status: status as "Sent" | "Accepted" | "Rejected" | "Expired", reason: value(form, "reason") }),
  )
  if (!result.ok) {
    if (returnError) return { error: result.error }
    fail(back, result.error)
  }
  revalidatePath(path)
  revalidatePath(`/dashboard/quotations/${quotationId}`)
  revalidatePath("/dashboard/work")
  revalidatePath("/dashboard/business-development")
  redirect(result.data.order ? `/dashboard/work/${result.data.order.id}?saved=created` : `${back}?saved=${status.toLowerCase()}`)
}

/**
 * Mark-as-sent for the optimistic client button (quotations/mark-sent-button.tsx): returns a result
 * instead of redirecting, so the client can time out at 12 s and verify status rather than showing
 * the generic 45 s save-timeout false negative. Idempotent server-side (decideQuotation): a retry
 * after a late-committing first attempt returns success without a duplicate history/audit row.
 */
export async function markQuotationSentAction(quotationId: string): Promise<{ ok: true; status: string } | { ok: false; error: string }> {
  const id = String(quotationId ?? "")
  const result = await runAction(() => bd.decideQuotation({ quotationId: id, status: "Sent" }))
  if (!result.ok) return { ok: false, error: result.error }
  revalidatePath("/dashboard/quotations")
  revalidatePath(`/dashboard/quotations/${id}`)
  revalidatePath("/dashboard/business-development")
  return { ok: true, status: "Sent" }
}

/** Status verification after a mark-as-sent timeout: one lightweight read, no redirect. */
export async function quotationStatusAction(
  quotationId: string,
): Promise<{ ok: true; status: string | null } | { ok: false; error: string }> {
  const result = await runAction(() => bd.quotationStatus(String(quotationId ?? "")))
  if (!result.ok) return { ok: false, error: result.error }
  return { ok: true, status: result.data?.status ?? null }
}

export async function decideQuotationAction(form: FormData): Promise<void> {
  await decideQuotation(form, false)
}
export async function decideQuotationFormAction(form: FormData): Promise<{ error?: string; fields?: Record<string, string> } | undefined> {
  return decideQuotation(form, true)
}

export async function updateWorkAction(
  form: FormData,
): Promise<{ error?: string; fields?: Record<string, string>; redirectTo?: string } | undefined> {
  const id = value(form, "workOrderId"),
    path = `/dashboard/work/${id}`,
    status = value(form, "status")
  if (!(WORK_STATUSES as readonly string[]).includes(status)) return { error: "Choose a valid work status." }
  const note = value(form, "note")
  const result = await runAction(async () => {
    await bd.updateWorkStatus({
      workOrderId: id,
      status: status as (typeof WORK_STATUSES)[number],
      actualEndDate: value(form, "actualEndDate"),
    })
    if (note) await bd.addWorkNote(id, note)
  })
  if (!result.ok) return { error: result.error }
  revalidatePath(path)
  revalidatePath("/dashboard/work")
  revalidatePath("/dashboard/business-development")
  return { redirectTo: `${path}?saved=status` }
}

export async function updateWorkOrderAction(form: FormData): Promise<{ error?: string; fields?: Record<string, string> } | undefined> {
  const id = value(form, "workOrderId"),
    path = `/dashboard/work/${id}`
  const result = await runAction(() =>
    bd.updateWorkOrder({
      workOrderId: id,
      assigneeId: value(form, "assigneeId"),
      startDate: value(form, "startDate"),
      expectedEndDate: value(form, "expectedEndDate"),
      description: value(form, "description"),
    }),
  )
  if (!result.ok) return { error: result.error }
  revalidatePath(path)
  revalidatePath("/dashboard/work")
  redirect(`${path}?saved=${result.data.changed ? "updated" : "unchanged"}`)
}

export async function addWorkNoteAction(form: FormData): Promise<{ error?: string; fields?: Record<string, string> } | undefined> {
  const id = value(form, "workOrderId"),
    path = `/dashboard/work/${id}`
  const result = await runAction(() => bd.addWorkNote(id, value(form, "note")))
  if (!result.ok) return { error: result.error }
  revalidatePath(path)
}

export async function createInvoiceAction(form: FormData): Promise<{ error?: string; fields?: Record<string, string> } | undefined> {
  const id = value(form, "workOrderId"),
    path = `/dashboard/work/${id}`
  const result = await runAction(() =>
    bd.createInvoice({
      workOrderId: id,
      invoiceNumber: value(form, "invoiceNumber"),
      invoiceDate: value(form, "invoiceDate"),
      dueDate: value(form, "dueDate"),
      amount: value(form, "amount"),
      ...submission(form),
    }),
  )
  if (!result.ok) return { error: result.error }
  revalidatePath("/dashboard/invoices")
  revalidatePath(path)
  redirect(`/dashboard/invoices/${result.data.id}?saved=created`)
}

export async function updateInvoiceAction(form: FormData): Promise<{ error?: string; fields?: Record<string, string> } | undefined> {
  const id = value(form, "invoiceId"),
    path = `/dashboard/invoices/${id}`
  const result = await runAction(() =>
    bd.updateInvoice({
      invoiceId: id,
      invoiceNumber: value(form, "invoiceNumber"),
      invoiceDate: value(form, "invoiceDate"),
      dueDate: value(form, "dueDate"),
      amount: value(form, "amount"),
    }),
  )
  if (!result.ok) return { error: result.error }
  revalidatePath("/dashboard/invoices")
  revalidatePath(path)
  revalidatePath(`/dashboard/work/${result.data.invoice.workOrderId}`)
  revalidatePath("/dashboard/business-development")
  redirect(`${path}?saved=${result.data.changed ? "updated" : "unchanged"}`)
}

export async function createPaymentAction(form: FormData): Promise<{ error?: string; fields?: Record<string, string>; redirectTo?: string }> {
  const method = normalisePaymentMethod(value(form, "method"))
  if (!method) {
    const message = `Choose a payment method: ${PAYMENT_METHODS.join(", ")}.`
    return { error: message, fields: { method: message } }
  }
  const companyId = value(form, "companyId")
  const invoiceIds = form.getAll("invoiceId").map(String),
    amounts = form.getAll("allocationAmount").map(String)
  const result = await runAction(() =>
    bd.recordPayment({
      companyId,
      paymentDate: value(form, "paymentDate"),
      amount: value(form, "amount"),
      currency: value(form, "currency"),
      method,
      reference: value(form, "reference"),
      notes: value(form, "notes"),
      idempotencyKey: value(form, "idempotencyKey"),
      allocations: invoiceIds
        .map((invoiceId, i) => ({ invoiceId, amount: (amounts[i] ?? "").trim() }))
        .filter((x) => x.invoiceId && x.amount),
    }),
  )
  if (!result.ok) return { error: result.error }
  revalidatePath("/dashboard/payments")
  revalidatePath("/dashboard/invoices")
  revalidatePath("/dashboard/business-development")
  return { redirectTo: `/dashboard/payments?saved=recorded` }
}

export async function reversePaymentAction(form: FormData): Promise<{ error?: string; fields?: Record<string, string> } | undefined> {
  const id = value(form, "paymentId"),
    result = await runAction(() => bd.reversePayment(id, value(form, "reason")))
  if (!result.ok) return { error: result.error }
  revalidatePath("/dashboard/payments")
  revalidatePath("/dashboard/invoices")
  revalidatePath("/dashboard/business-development")
  redirect("/dashboard/payments?saved=reversed")
}

export async function allocatePaymentAction(form: FormData): Promise<{ error?: string; fields?: Record<string, string>; redirectTo?: string }> {
  const paymentId = value(form, "paymentId"),
    path = "/dashboard/payments"
  const invoiceIds = form.getAll("invoiceId").map(String),
    amounts = form.getAll("allocationAmount").map(String)
  const allocations = invoiceIds
    .map((invoiceId, i) => ({ invoiceId, amount: (amounts[i] ?? "").trim() }))
    .filter((x) => x.invoiceId && x.amount)
  if (!allocations.length) return { error: "Choose an invoice and an amount to allocate." }
  const result = await runAction(() => bd.allocatePayment({ paymentId, allocations }))
  if (!result.ok) return { error: result.error }
  revalidatePath(path)
  revalidatePath("/dashboard/invoices")
  revalidatePath("/dashboard/business-development")
  return { redirectTo: `${path}?saved=allocated` }
}

export async function addSettingAction(form: FormData): Promise<{ error?: string; fields?: Record<string, string> } | undefined> {
  const type = value(form, "type"),
    name = value(form, "name")
  if (type !== "service" && type !== "source") return { error: "Choose a valid setting type." }
  const result = await runAction(() => bd.addSetting(type, name))
  if (!result.ok) return { error: result.error }
  revalidatePath("/dashboard/business-development/settings")
  redirect("/dashboard/business-development/settings?saved=added")
}

const ARCHIVE_LIST_PATH: Record<string, string> = {
  company: "/dashboard/companies",
  enquiry: "/dashboard/enquiries",
  quotation: "/dashboard/quotations",
  workOrder: "/dashboard/work",
  invoice: "/dashboard/invoices",
  payment: "/dashboard/payments",
}

const revalidateBdLists = () => {
  for (const path of [
    ...Object.values(ARCHIVE_LIST_PATH),
    "/dashboard/business-development",
    "/dashboard/follow-ups",
    "/dashboard/admin/archived",
    "/dashboard/admin/audit",
    "/dashboard",
  ])
    revalidatePath(path)
}

/**
 * Archive revalidation fan-out, per kind (TEST12): only the lists the cascade can actually change.
 * Archiving an enquiry used to invalidate all 11 paths including companies/payments, which its cascade
 * never touches. Restore/delete keep the full fan-out above (they can resurrect/remove any chain).
 */
const ARCHIVE_REVALIDATE: Record<string, string[]> = {
  company: [
    "/dashboard/companies",
    "/dashboard/enquiries",
    "/dashboard/quotations",
    "/dashboard/work",
    "/dashboard/invoices",
    "/dashboard/payments",
    "/dashboard/follow-ups",
  ],
  enquiry: ["/dashboard/enquiries", "/dashboard/quotations", "/dashboard/work", "/dashboard/invoices", "/dashboard/follow-ups"],
  quotation: ["/dashboard/quotations", "/dashboard/work", "/dashboard/invoices"],
  workOrder: ["/dashboard/work", "/dashboard/invoices"],
  invoice: ["/dashboard/invoices"],
  payment: ["/dashboard/payments", "/dashboard/invoices"],
}
const revalidateArchive = (kind: string) => {
  for (const path of [
    ...(ARCHIVE_REVALIDATE[kind] ?? Object.values(ARCHIVE_LIST_PATH)),
    "/dashboard/business-development",
    "/dashboard/admin/archived",
    "/dashboard/admin/audit",
    "/dashboard",
  ])
    revalidatePath(path)
}

/**
 * Admin only (records:archive, checked again in the service): archive a BD record and its chain.
 * Returns where to go instead of calling redirect(): this action is called from a click handler, where a
 * server-side redirect rejects the client promise with a NEXT_REDIRECT control-flow error. The old handler
 * caught that as a failure, so a successful archive showed "Archiving failed" and stayed on the page.
 */
export async function archiveBdAction(form: FormData): Promise<{ error?: string; redirectTo?: string }> {
  const kind = value(form, "kind"),
    id = value(form, "id")
  if (!ARCHIVE_LIST_PATH[kind]) return { error: "Choose a valid record to archive." }
  // Same stale-connection retry as restore/delete (TEST12: archive was the odd one out — a dead pooled
  // socket after an idle spell surfaced as a 60-90 s hang then "Something went wrong"). One transaction,
  // so a retry is safe; if the first attempt committed and only the reply was lost, the retry meets
  // "already archived", which is the goal state, so report success instead of a false failure. The
  // archive button is hidden for archived records, so this cannot mask a deliberate second archive.
  try {
    // The whole archive answers within 7 s (save-deadline.ts): repeating it is safe, so staff can simply try again.
    const signedIn = await withSaveDeadline(
      async () => {
        const user = await getCurrentUser()
        if (!user) return false
        await withStaleConnectionRetry(
          () =>
            withRequestUser(user, () =>
              withActiveOrganisationContext(user.id, user.activeOrganisationId, () =>
                bd.archiveBdRecord({ kind: kind as Parameters<typeof bd.archiveBdRecord>[0]["kind"], id, reason: value(form, "reason") }),
              ),
            ),
          "BD archive",
        )
        return true
      },
      { ms: 7_000, message: "Archiving took too long, so it was stopped. Try again: archiving the same record twice is safe." },
    )
    if (!signedIn) return { error: "Your session has ended. Please sign in again, then archive the record." }
  } catch (e) {
    const error = friendlyError(e)
    if (!/already archived/i.test(error)) return { error }
  }
  revalidateArchive(kind)
  return { redirectTo: `${ARCHIVE_LIST_PATH[kind]}?saved=archived` }
}

/**
 * Verify read for a timed-out/failed archive (TEST12): is the record archived now?
 * The client polls this before showing an error, so a late-committing archive is reported as success.
 */
export async function archiveStatusAction(input: {
  kind: string
  id: string
}): Promise<{ ok: true; archived: boolean } | { ok: false; error: string }> {
  const kind = String(input?.kind ?? ""),
    id = String(input?.id ?? "")
  if (!ARCHIVE_LIST_PATH[kind]) return { ok: false, error: "Choose a valid record to check." }
  const result = await runAction(() =>
    bd.bdArchiveStatus({ kind: kind as Parameters<typeof bd.bdArchiveStatus>[0]["kind"], id }),
  )
  if (!result.ok) return { ok: false, error: result.error }
  return { ok: true, archived: result.data.archived }
}

/**
 * Admin only (records:archive, checked again in the service): restore an archived BD record and what was archived with it.
 * Not runAction: a stale pooled connection (first action after an idle spell on serverless) must retry the WHOLE
 * organisation transaction on a fresh connection, and runAction would swallow that error into a result first.
 * Restore is safe to retry: it is one transaction, and a retry after a committed restore reports "not archived".
 */
export async function restoreBdAction(input: {
  kind: string
  id: string
}): Promise<{ ok: true; restoredIds: string[] } | { ok: false; error: string }> {
  const kind = String(input?.kind ?? ""),
    id = String(input?.id ?? "")
  if (!ARCHIVE_LIST_PATH[kind]) return { ok: false, error: "Choose a valid record to restore." }
  try {
    const user = await getCurrentUser()
    if (!user) return { ok: false, error: "Your session has ended. Please sign in again, then restore the record." }
    const result = await withStaleConnectionRetry(
      () =>
        withRequestUser(user, () =>
          withActiveOrganisationContext(user.id, user.activeOrganisationId, () =>
            bd.restoreBdRecord({ kind: kind as Parameters<typeof bd.restoreBdRecord>[0]["kind"], id }),
          ),
        ),
      "BD restore",
    )
    revalidateBdLists()
    return { ok: true, restoredIds: result.restoredIds }
  } catch (e) {
    return { ok: false, error: friendlyError(e) }
  }
}

/**
 * Admin only (records:archive, checked again in the service): PERMANENTLY delete an archived BD record and
 * its archived chain. The Archived tab confirms first (destructive popup); the service refuses active
 * records/descendants and writes the audit snapshot. Same stale-connection retry as restore: one
 * transaction, and a retry after a committed delete reports "not found" instead of deleting twice.
 */
export async function deleteArchivedBdAction(input: {
  kind: string
  id: string
}): Promise<{ ok: true; deletedIds: string[] } | { ok: false; error: string }> {
  const kind = String(input?.kind ?? ""),
    id = String(input?.id ?? "")
  if (!ARCHIVE_LIST_PATH[kind]) return { ok: false, error: "Choose a valid record to delete." }
  try {
    const user = await getCurrentUser()
    if (!user) return { ok: false, error: "Your session has ended. Please sign in again, then delete the record." }
    const result = await withStaleConnectionRetry(
      () =>
        withRequestUser(user, () =>
          withActiveOrganisationContext(user.id, user.activeOrganisationId, () =>
            bd.deleteArchivedBdRecord({ kind: kind as Parameters<typeof bd.deleteArchivedBdRecord>[0]["kind"], id }),
          ),
        ),
      "BD archived delete",
    )
    revalidateBdLists()
    return { ok: true, deletedIds: result.deletedIds }
  } catch (e) {
    return { ok: false, error: friendlyError(e) }
  }
}
