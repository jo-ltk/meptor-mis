"use server"

import { redirect } from "next/navigation"
import { revalidatePath } from "next/cache"
import { runAction } from "@/lib/api"
import * as bd from "@/lib/business-development/service"
import { FOLLOW_UP_OUTCOMES, WORK_STATUSES } from "@/lib/business-development/rules"

function value(form: FormData, key: string) { return String(form.get(key) ?? "").trim() }
function fail(path: string, error: string): never { redirect(`${path}${path.includes("?") ? "&" : "?"}error=${encodeURIComponent(error)}`) }

const companyFields = ["name", "industry", "contact", "phone", "email", "address", "notes"] as const
const companyValues = (form: FormData) => Object.fromEntries(companyFields.map((k) => [k, value(form, k)])) as Record<(typeof companyFields)[number], string>

export async function createCompanyAction(form: FormData) {
  const path = "/companies"
  const input = companyValues(form)
  // Duplicate gate: an exact name, phone or email match must be confirmed explicitly before a second record is created.
  if (value(form, "confirmDuplicate") !== "yes") {
    const dupes = await runAction(() => bd.findCompanyDuplicates({ name: input.name, phone: input.phone, email: input.email }))
    if (!dupes.ok) fail(path, dupes.error)
    if (dupes.data.length) {
      const q = new URLSearchParams({ ...input, duplicates: dupes.data.map((d) => d.id).join(",") })
      redirect(`${path}?${q.toString()}`)
    }
  }
  const result = await runAction(() => bd.createCompany(input))
  if (!result.ok) fail(path, result.error)
  revalidatePath("/business-development"); revalidatePath(path)
  redirect(`/companies/${result.data.company.id}?saved=created${result.data.possibleDuplicate ? `&duplicateOf=${result.data.possibleDuplicate}` : ""}`)
}

export async function updateCompanyAction(form: FormData) {
  const companyId = value(form, "companyId"), path = `/companies/${companyId}`
  const result = await runAction(() => bd.updateCompany({ companyId, ...companyValues(form) }))
  if (!result.ok) fail(path, result.error)
  revalidatePath(path); revalidatePath("/companies")
  redirect(`${path}?saved=${result.data.changed ? "updated" : "unchanged"}${result.data.possibleDuplicate ? `&duplicateOf=${result.data.possibleDuplicate}` : ""}`)
}

export async function createEnquiryAction(form: FormData) {
  const companyId=value(form,"companyId"), path=`/companies/${companyId}`
  const result=await runAction(()=>bd.createEnquiry({ companyId, enquiryDate:value(form,"enquiryDate"), contact:value(form,"contact"), phone:value(form,"phone"), email:value(form,"email"), leadSourceId:value(form,"leadSourceId"), serviceTypeId:value(form,"serviceTypeId"), description:value(form,"description"), assigneeId:value(form,"assigneeId"), priority:value(form,"priority"), notes:value(form,"notes") }))
  if(!result.ok) fail(path,result.error)
  revalidatePath(path); revalidatePath("/business-development")
  redirect(`/enquiries/${result.data.id}?saved=created`)
}

export async function updateEnquiryAction(form: FormData) {
  const enquiryId=value(form,"enquiryId"), path=`/enquiries/${enquiryId}`
  const opt=(k:string)=>form.has(k)?value(form,k):undefined
  const priority=opt("priority"), status=opt("status")
  const result=await runAction(()=>bd.updateEnquiry({ enquiryId, contact:opt("contact"), phone:opt("phone"), email:opt("email"), leadSourceId:opt("leadSourceId"), serviceTypeId:opt("serviceTypeId"), description:opt("description"), assigneeId:opt("assigneeId"), priority:(priority||undefined) as "low"|"normal"|"high"|undefined, notes:opt("notes"), status:(status||undefined) as never, reason:opt("reason") }))
  if(!result.ok) fail(path,result.error)
  revalidatePath(path); revalidatePath("/enquiries"); revalidatePath("/business-development")
  redirect(`${path}?saved=${result.data.changed?"updated":"unchanged"}`)
}

export async function addFollowUpAction(form: FormData) {
  const enquiryId=value(form,"enquiryId"), path=`/enquiries/${enquiryId}`
  const outcome=value(form,"outcome")
  if(!(FOLLOW_UP_OUTCOMES as readonly string[]).includes(outcome)) fail(path,"Choose a valid follow-up outcome.")
  const result=await runAction(()=>bd.addFollowUp({ enquiryId, scheduledDate:value(form,"scheduledDate"), actualDate:value(form,"actualDate"), outcome:outcome as (typeof FOLLOW_UP_OUTCOMES)[number], notes:value(form,"notes"), nextAction:value(form,"nextAction"), taskId:value(form,"taskId") }))
  if(!result.ok) fail(path,result.error)
  revalidatePath(path); revalidatePath("/business-development"); redirect(`${path}?saved=followup`)
}

export async function reopenEnquiryAction(form: FormData) {
  const id=value(form,"enquiryId"), path=`/enquiries/${id}`
  const result=await runAction(()=>bd.reopenEnquiry(id,value(form,"reason")))
  if(!result.ok) fail(path,result.error)
  revalidatePath(path); redirect(`${path}?saved=reopened`)
}

export async function createQuotationAction(form: FormData) {
  const id=value(form,"enquiryId"), path=`/enquiries/${id}`
  const col=(k:string)=>form.getAll(k).map((v)=>String(v))
  const descriptions=col("itemDescription"), quantities=col("itemQuantity"), prices=col("itemUnitPrice"), discounts=col("itemDiscount"), taxes=col("itemTaxRate")
  const items=descriptions.map((description,i)=>({ description, quantity:quantities[i]??"", unitPrice:prices[i]??"", discount:discounts[i]??"", taxRate:taxes[i]??"" }))
  const result=await runAction(()=>bd.createQuotation({ enquiryId:id, quoteDate:value(form,"quoteDate"), validUntil:value(form,"validUntil"), serviceTypeId:value(form,"serviceTypeId"), description:value(form,"description"), items, amount:value(form,"amount")||undefined, currency:value(form,"currency") }))
  if(!result.ok) fail(path,result.error)
  revalidatePath(path); revalidatePath("/quotations"); redirect(`/quotations/${result.data.id}?saved=created`)
}

export async function decideQuotationAction(form: FormData) {
  const path="/quotations", status=value(form,"status")
  const quotationId=value(form,"quotationId"), back=value(form,"back")==="detail"?`/quotations/${quotationId}`:path
  if(!["Sent","Accepted","Rejected","Expired"].includes(status)) fail(back,"Choose a valid quotation decision.")
  const result=await runAction(()=>bd.decideQuotation({ quotationId, status:status as "Sent"|"Accepted"|"Rejected"|"Expired", reason:value(form,"reason") }))
  if(!result.ok) fail(back,result.error)
  revalidatePath(path); revalidatePath(`/quotations/${quotationId}`); revalidatePath("/work"); revalidatePath("/business-development")
  redirect(result.data.order?`/work/${result.data.order.id}?saved=created`:`${back}?saved=${status.toLowerCase()}`)
}

export async function updateWorkAction(form: FormData) {
  const id=value(form,"workOrderId"), path=`/work/${id}`, status=value(form,"status")
  if(!(WORK_STATUSES as readonly string[]).includes(status)) fail(path,"Choose a valid work status.")
  const note=value(form,"note")
  const result=await runAction(async()=>{
    await bd.updateWorkStatus({ workOrderId:id, status:status as (typeof WORK_STATUSES)[number], actualEndDate:value(form,"actualEndDate") })
    if(note) await bd.addWorkNote(id,note)
  })
  if(!result.ok) fail(path,result.error)
  revalidatePath(path); revalidatePath("/work"); revalidatePath("/business-development"); redirect(`${path}?saved=status`)
}

export async function updateWorkOrderAction(form: FormData) {
  const id=value(form,"workOrderId"), path=`/work/${id}`
  const result=await runAction(()=>bd.updateWorkOrder({ workOrderId:id, assigneeId:value(form,"assigneeId"), startDate:value(form,"startDate"), expectedEndDate:value(form,"expectedEndDate"), description:value(form,"description") }))
  if(!result.ok) fail(path,result.error)
  revalidatePath(path); revalidatePath("/work"); redirect(`${path}?saved=${result.data.changed?"updated":"unchanged"}`)
}

export async function addWorkNoteAction(form: FormData) {
  const id=value(form,"workOrderId"), path=`/work/${id}`
  const result=await runAction(()=>bd.addWorkNote(id,value(form,"note")))
  if(!result.ok) fail(path,result.error)
  revalidatePath(path); redirect(`${path}?saved=note`)
}

export async function createInvoiceAction(form: FormData) {
  const id=value(form,"workOrderId"), path=`/work/${id}`
  const result=await runAction(()=>bd.createInvoice({ workOrderId:id, invoiceNumber:value(form,"invoiceNumber"), invoiceDate:value(form,"invoiceDate"), dueDate:value(form,"dueDate"), amount:value(form,"amount") }))
  if(!result.ok) fail(path,result.error)
  revalidatePath("/invoices"); revalidatePath(path); redirect(`/invoices/${result.data.id}?saved=created`)
}

export async function updateInvoiceAction(form: FormData) {
  const id=value(form,"invoiceId"), path=`/invoices/${id}`
  const result=await runAction(()=>bd.updateInvoice({ invoiceId:id, invoiceNumber:value(form,"invoiceNumber"), invoiceDate:value(form,"invoiceDate"), dueDate:value(form,"dueDate"), amount:value(form,"amount") }))
  if(!result.ok) fail(path,result.error)
  revalidatePath("/invoices"); revalidatePath(path); revalidatePath(`/work/${result.data.invoice.workOrderId}`); revalidatePath("/business-development"); redirect(`${path}?saved=${result.data.changed?"updated":"unchanged"}`)
}

export async function createPaymentAction(form: FormData) {
  const companyId=value(form,"companyId"), path=`/payments/new${companyId?`?company=${companyId}`:""}`
  const invoiceIds=form.getAll("invoiceId").map(String), amounts=form.getAll("allocationAmount").map(String)
  const result=await runAction(()=>bd.recordPayment({ companyId, paymentDate:value(form,"paymentDate"), amount:value(form,"amount"), currency:value(form,"currency"), method:value(form,"method"), reference:value(form,"reference"), notes:value(form,"notes"), idempotencyKey:value(form,"idempotencyKey"), allocations:invoiceIds.map((invoiceId,i)=>({invoiceId,amount:(amounts[i]??"").trim()})).filter((x)=>x.invoiceId && x.amount) }))
  if(!result.ok) fail(path,result.error)
  revalidatePath("/payments"); revalidatePath("/invoices"); revalidatePath("/business-development"); redirect(`/payments?saved=recorded`)
}

export async function reversePaymentAction(form: FormData) {
  const id=value(form,"paymentId"), result=await runAction(()=>bd.reversePayment(id,value(form,"reason")))
  if(!result.ok) fail("/payments",result.error)
  revalidatePath("/payments"); revalidatePath("/invoices"); revalidatePath("/business-development"); redirect("/payments?saved=reversed")
}

export async function allocatePaymentAction(form: FormData) {
  const paymentId=value(form,"paymentId"), path="/payments"
  const invoiceIds=form.getAll("invoiceId").map(String), amounts=form.getAll("allocationAmount").map(String)
  const allocations=invoiceIds.map((invoiceId,i)=>({invoiceId,amount:(amounts[i]??"").trim()})).filter((x)=>x.invoiceId&&x.amount)
  if(!allocations.length) fail(path,"Choose an invoice and an amount to allocate.")
  const result=await runAction(()=>bd.allocatePayment({ paymentId, allocations }))
  if(!result.ok) fail(path,result.error)
  revalidatePath(path); revalidatePath("/invoices"); revalidatePath("/business-development"); redirect(`${path}?saved=allocated`)
}

export async function addSettingAction(form: FormData) {
  const type=value(form,"type"), name=value(form,"name")
  if(type!=="service"&&type!=="source") fail("/business-development/settings","Choose a valid setting type.")
  const result=await runAction(()=>bd.addSetting(type,name))
  if(!result.ok) fail("/business-development/settings",result.error)
  revalidatePath("/business-development/settings"); redirect("/business-development/settings?saved=added")
}
