"use server"

import { redirect } from "next/navigation"
import { revalidatePath } from "next/cache"
import { runAction } from "@/lib/api"
import * as bd from "@/lib/business-development/service"
import { FOLLOW_UP_OUTCOMES, WORK_STATUSES } from "@/lib/business-development/rules"

function value(form: FormData, key: string) { return String(form.get(key) ?? "").trim() }
function fail(path: string, error: string): never { redirect(`${path}?error=${encodeURIComponent(error)}`) }

export async function createCompanyAction(form: FormData) {
  const path = "/companies"
  const result = await runAction(() => bd.createCompany({ name: value(form,"name"), industry:value(form,"industry"), contact:value(form,"contact"), phone:value(form,"phone"), email:value(form,"email"), address:value(form,"address"), notes:value(form,"notes") }))
  if (!result.ok) fail(path, result.error)
  revalidatePath("/business-development"); revalidatePath(path)
  redirect(`/companies/${result.data.company.id}${result.data.possibleDuplicate ? `?duplicateOf=${result.data.possibleDuplicate}` : ""}`)
}

export async function createEnquiryAction(form: FormData) {
  const companyId=value(form,"companyId"), path=`/companies/${companyId}`
  const result=await runAction(()=>bd.createEnquiry({ companyId, enquiryDate:value(form,"enquiryDate"), contact:value(form,"contact"), phone:value(form,"phone"), email:value(form,"email"), leadSourceId:value(form,"leadSourceId"), serviceTypeId:value(form,"serviceTypeId"), description:value(form,"description"), assigneeId:value(form,"assigneeId"), priority:value(form,"priority"), notes:value(form,"notes") }))
  if(!result.ok) fail(path,result.error)
  revalidatePath(path); revalidatePath("/business-development")
  redirect(`/enquiries/${result.data.id}`)
}

export async function addFollowUpAction(form: FormData) {
  const enquiryId=value(form,"enquiryId"), path=`/enquiries/${enquiryId}`
  const outcome=value(form,"outcome")
  if(!(FOLLOW_UP_OUTCOMES as readonly string[]).includes(outcome)) fail(path,"Choose a valid follow-up outcome.")
  const result=await runAction(()=>bd.addFollowUp({ enquiryId, scheduledDate:value(form,"scheduledDate"), actualDate:value(form,"actualDate"), outcome:outcome as (typeof FOLLOW_UP_OUTCOMES)[number], notes:value(form,"notes"), nextAction:value(form,"nextAction"), taskId:value(form,"taskId") }))
  if(!result.ok) fail(path,result.error)
  revalidatePath(path); revalidatePath("/business-development"); redirect(path)
}

export async function reopenEnquiryAction(form: FormData) {
  const id=value(form,"enquiryId"), path=`/enquiries/${id}`
  const result=await runAction(()=>bd.reopenEnquiry(id,value(form,"reason")))
  if(!result.ok) fail(path,result.error)
  revalidatePath(path); redirect(path)
}

export async function createQuotationAction(form: FormData) {
  const id=value(form,"enquiryId"), path=`/enquiries/${id}`
  const result=await runAction(()=>bd.createQuotation({ enquiryId:id, quoteDate:value(form,"quoteDate"), validUntil:value(form,"validUntil"), serviceTypeId:value(form,"serviceTypeId"), description:value(form,"description"), amount:value(form,"amount"), currency:value(form,"currency") }))
  if(!result.ok) fail(path,result.error)
  revalidatePath(path); revalidatePath("/quotations"); redirect("/quotations")
}

export async function decideQuotationAction(form: FormData) {
  const path="/quotations", status=value(form,"status")
  if(!["Sent","Accepted","Rejected","Expired"].includes(status)) fail(path,"Choose a valid quotation decision.")
  const result=await runAction(()=>bd.decideQuotation({ quotationId:value(form,"quotationId"), status:status as "Sent"|"Accepted"|"Rejected"|"Expired", reason:value(form,"reason") }))
  if(!result.ok) fail(path,result.error)
  revalidatePath(path); revalidatePath("/work"); revalidatePath("/business-development"); redirect(path)
}

export async function updateWorkAction(form: FormData) {
  const id=value(form,"workOrderId"), path=`/work/${id}`, status=value(form,"status")
  if(!(WORK_STATUSES as readonly string[]).includes(status)) fail(path,"Choose a valid work status.")
  const result=await runAction(()=>bd.updateWorkStatus({ workOrderId:id, status:status as (typeof WORK_STATUSES)[number], actualEndDate:value(form,"actualEndDate") }))
  if(!result.ok) fail(path,result.error)
  revalidatePath(path); revalidatePath("/work"); revalidatePath("/business-development"); redirect(path)
}

export async function createInvoiceAction(form: FormData) {
  const id=value(form,"workOrderId"), path=`/work/${id}`
  const result=await runAction(()=>bd.createInvoice({ workOrderId:id, invoiceNumber:value(form,"invoiceNumber"), invoiceDate:value(form,"invoiceDate"), dueDate:value(form,"dueDate"), amount:value(form,"amount") }))
  if(!result.ok) fail(path,result.error)
  revalidatePath("/invoices"); revalidatePath(path); redirect("/invoices")
}

export async function createPaymentAction(form: FormData) {
  const companyId=value(form,"companyId"), path="/payments/new"
  const invoiceIds=form.getAll("invoiceId").map(String), amounts=form.getAll("allocationAmount").map(String)
  const result=await runAction(()=>bd.recordPayment({ companyId, paymentDate:value(form,"paymentDate"), amount:value(form,"amount"), currency:value(form,"currency"), method:value(form,"method"), reference:value(form,"reference"), notes:value(form,"notes"), idempotencyKey:value(form,"idempotencyKey"), allocations:invoiceIds.map((invoiceId,i)=>({invoiceId,amount:amounts[i]||""})).filter((x)=>x.invoiceId && x.amount) }))
  if(!result.ok) fail(path,result.error)
  revalidatePath("/payments/new"); revalidatePath("/invoices"); revalidatePath("/business-development"); redirect(`/invoices?payment=${result.data.id}`)
}

export async function reversePaymentAction(form: FormData) {
  const id=value(form,"paymentId"), result=await runAction(()=>bd.reversePayment(id,value(form,"reason")))
  if(!result.ok) fail("/invoices",result.error)
  revalidatePath("/invoices"); revalidatePath("/business-development"); redirect("/invoices?reversed=1")
}

export async function addSettingAction(form: FormData) {
  const type=value(form,"type"), name=value(form,"name")
  if(type!=="service"&&type!=="source") fail("/business-development/settings","Choose a valid setting type.")
  const result=await runAction(()=>bd.addSetting(type,name))
  if(!result.ok) fail("/business-development/settings",result.error)
  revalidatePath("/business-development/settings"); redirect("/business-development/settings")
}
