/**
 * One validation definition for the basic entry forms (candidate, employer / HR service, income, targets),
 * shared by the server actions and the client form kit so a value the form accepts is never rejected by the
 * server (or the other way round). Client-safe: no server imports.
 *
 * User-correctable problems are reported as field errors (EntryFieldError / { error, fields }), never as a
 * thrown opaque failure: the form keeps what was typed and marks the field that needs attention.
 */
import { z } from "zod"
import { isISODate, today } from "@/lib/dates"
import { HR_CONSULTATION_STATUSES, HR_FOLLOW_UP_STATUSES, HR_PROPOSAL_AGREEMENT_STATUSES } from "@/lib/domain"
import { phoneProblem } from "@/lib/phone"

export type FieldErrors = Record<string, string>

/** A user-correctable entry problem: a form-level message plus optional per-field messages. Safe to show as-is. */
export class EntryFieldError extends Error {
  readonly fields: FieldErrors
  constructor(message: string, fields: FieldErrors = {}) {
    super(message)
    this.name = "EntryFieldError"
    this.fields = fields
  }
}

export function fieldsFromZod(error: z.ZodError): FieldErrors {
  const fields: FieldErrors = {}
  for (const issue of error.issues) {
    const key = String(issue.path[0] ?? "")
    if (key && !fields[key]) fields[key] = issue.message
  }
  return fields
}

/** Parse entry input, or throw EntryFieldError carrying every field problem (for runAction-style actions). */
export function parseEntry<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input)
  if (!parsed.success) throw new EntryFieldError("Some fields need attention.", fieldsFromZod(parsed.error))
  return parsed.data
}

/** Postgres text cannot hold a NUL byte (it fails the whole save with a raw "invalid byte sequence" error), so refuse it up front. */
const noNul = (v: string) => !v.includes("\u0000")
const NUL_MESSAGE = "Remove unsupported characters and try again."

const cleanSpaces = (v: string) => v.replace(/[\u00a0\u2000-\u200b\ufeff]/g, " ").replace(/[^\S\n]+/g, " ").trim()
const text = (max: number) => z.string().transform(cleanSpaces).pipe(z.string().refine(noNul, NUL_MESSAGE).max(max, `Too long — keep it under ${max} characters. Shorten it and try again.`))
const requiredText = (max: number, message: string) =>
  z.string().transform(cleanSpaces).pipe(z.string().min(1, message).refine(noNul, NUL_MESSAGE).max(max, `Too long — keep it under ${max} characters. Shorten it and try again.`))

/** A positive integer id as typed/submitted by a form ("12"); anything else is the same "choose one" message. */
const idField = (message: string) =>
  z
    .string()
    .trim()
    .regex(/^\d+$/, message)
    .transform(Number)
    .refine((n) => n > 0 && Number.isSafeInteger(n), message)

/** Enquiry dates are never in the future (the form caps its date picker at today; the server must agree). */
const enquiryDate = z
  .string()
  .trim()
  .refine(isISODate, "Enter a valid enquiry date.")
  .refine((v) => v <= today(), "Enquiry date can't be in the future.")

const optionalDate = (message: string) => z.union([z.literal(""), z.string().trim().refine(isISODate, message)])

const phone = z
  .string()
  .trim()
  .refine(noNul, NUL_MESSAGE)
  .max(80, "Keep it under 80 characters.")
  .superRefine((v, ctx) => {
    const m = phoneProblem(v)
    if (m) ctx.addIssue({ code: "custom", message: m })
  })

const emailCheck = z.email()
/** Empty, or a valid e-mail. Surrounding spaces are trimmed first, exactly as the client validator does. */
export const optionalEmail = z
  .string()
  .trim()
  .max(254, "Keep it under 254 characters.")
  .refine((v) => v === "" || emailCheck.safeParse(v).success, "Enter a valid email address, like name@example.com.")

/** Client-side twin of optionalEmail (empty is fine; required-ness is the field's own rule). */
export function emailProblem(raw: string): string | null {
  const v = raw.trim()
  if (!v) return null
  if (v.length > 254) return "Keep it under 254 characters."
  return emailCheck.safeParse(v).success ? null : "Enter a valid email address, like name@example.com."
}

/** Money as a number: finite, within the stored range, at most two decimal places (the column is numeric(16,2)). */
const moneyAmount = (message: string, { allowZero = false } = {}) =>
  z
    // Plain decimal digits only: Number() alone would also take "0x10" (16), "1e3" (1000) or " " (0).
    .preprocess((v) => (typeof v === "string" ? (/^\s*(\d+\.?\d*|\.\d+)\s*$/.test(v) ? Number(v) : Number.NaN) : v), z.number({ error: message }))
    .refine((v) => Number.isFinite(v) && (allowZero ? v >= 0 : v > 0), message)
    .refine((v) => v <= 1e12, "That amount is too large. Check for an extra digit.")
    .refine((v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6, "Enter an amount with at most two decimal places.")

const currency = z
  .string()
  .trim()
  .transform((v) => v.toUpperCase())
  .pipe(z.string().length(3, "Choose a currency."))

export const candidateInput = z.object({
  name: requiredText(180, "Enter the candidate's name."),
  enquiryDate,
  sourceId: idField("Choose a lead source."),
  stageId: idField("Choose a current stage."),
  phone,
  email: optionalEmail,
  jobRole: text(180),
  location: text(180),
  assignedTo: text(180),
  notes: text(4000),
})

export const leadCreateSchema = z.object({
  leadType: z.enum(["employer", "hr_service"], { error: "Choose the record type." }),
  name: requiredText(180, "Enter the name."),
  enquiryDate,
  sourceId: idField("Choose a source."),
  stageId: idField("Choose a stage."),
  contactPerson: text(180),
  phone,
  email: optionalEmail,
  location: text(180),
  notes: text(4000),
  positionsRequired: z
    .string()
    .trim()
    .max(9, "Positions required is too large.")
    .regex(/^\d*$/, "Positions required must be a whole number, for example 5.")
    // The same limit as a vacancy.
    .refine((v) => Number(v) <= 10000, "Positions required cannot be more than 10,000. Check for an extra digit."),
  paymentModel: text(100),
  feeDiscussion: text(1000),
  serviceType: text(180),
  conversionStatus: text(100),
  followUpDate: optionalDate("Enter a valid follow-up date."),
  confirmDuplicate: z.boolean(),
  assignedTo: text(180),
  recruitmentStatus: text(200),
  placementStatus: text(200),
  consultationStatus: z.enum(["", ...HR_CONSULTATION_STATUSES], "Choose a valid consultation status."),
  commercialDetails: text(2000),
  proposalAgreementStatus: z.enum(["", ...HR_PROPOSAL_AGREEMENT_STATUSES], "Choose a valid proposal status."),
  followUpStatus: z.enum(["", ...HR_FOLLOW_UP_STATUSES], "Choose a valid follow-up status."),
})

export const incomeRecordSchema = z.object({
  id: z.uuid().optional(),
  consultantId: z
    .string()
    .trim()
    .max(200)
    .optional()
    .nullable()
    .transform((v) => v || null),
  externalId: requiredText(180, "Enter a record ID."),
  incomeDate: z.string().trim().refine(isISODate, "Enter a valid income date."),
  incomeType: z.enum(["candidate", "employer", "hr_service"], { error: "Choose the income type." }),
  status: z.enum(["proposed", "expected", "invoiced", "partly_paid", "paid", "cancelled"], { error: "Choose a status." }),
  amount: moneyAmount("Enter an amount above 0."),
  currency,
  invoiceDate: optionalDate("Enter a valid invoice date."),
  relatedExternalId: text(180),
  notes: text(4000),
})

export const targetSchema = z.object({
  /** Present when an existing target is edited (its period, type or currency may change); absent = create or replace. */
  id: z.uuid().optional(),
  periodType: z.enum(["month", "quarter", "year"], { error: "Choose the period." }),
  periodStart: z.string().trim().refine(isISODate, "Choose a date."),
  incomeType: z.enum(["candidate", "employer", "hr_service", "all"], { error: "Choose the income type." }),
  currency,
  targetAmount: moneyAmount("Enter a target amount (0 or more).", { allowZero: true }),
  notes: z.string().trim().refine(noNul, NUL_MESSAGE).max(1000, "Keep it under 1000 characters.").optional().nullable(),
})

export const paymentSchema = z.object({
  incomeEntryId: z.uuid("Choose an income record."),
  paymentDate: z.string().trim().refine(isISODate, "Choose the payment date."),
  amount: moneyAmount("Enter the amount received."),
  reference: z.string().trim().refine(noNul, NUL_MESSAGE).max(180, "Keep it under 180 characters.").optional().nullable(),
  /** Random per-dialog key: a retried save (after a slow first attempt) returns the payment already recorded. */
  submissionKey: z.uuid().optional(),
})

/** Postgres SQLSTATE of an error (Drizzle nests the driver error under `cause`), or undefined. */
export function pgErrorCode(error: unknown): string | undefined {
  let e: unknown = error
  for (let depth = 0; depth < 3 && e && typeof e === "object"; depth++) {
    const code = (e as { code?: unknown }).code
    if (typeof code === "string" && /^[0-9A-Z]{5}$/.test(code)) return code
    e = (e as { cause?: unknown }).cause
  }
  return undefined
}

/**
 * A safe, specific form message for a known database refusal, or null when the failure is not one we can
 * explain. Returning this (instead of throwing) is what stops a permission/constraint problem reaching the
 * form as a generic "check your connection" message: thrown server-action errors are masked in production.
 */
export function entryDbErrorMessage(error: unknown, ref = ""): string | null {
  const withRef = (m: string) => m + ref
  // Driver/pooler connection failures carry a word code, not a SQLSTATE (postgres.js: CONNECT_TIMEOUT,
  // CONNECTION_CLOSED/DESTROYED/ENDED; Node: ECONNRESET/ETIMEDOUT). Unmapped, they used to be rethrown
  // and reach the form as Next's masked production error ("Minified React error #441").
  let e: unknown = error
  for (let depth = 0; depth < 3 && e && typeof e === "object"; depth++) {
    const code = (e as { code?: unknown }).code
    if (
      typeof code === "string" &&
      ["CONNECT_TIMEOUT", "CONNECTION_CLOSED", "CONNECTION_DESTROYED", "CONNECTION_ENDED", "ECONNRESET", "ETIMEDOUT", "EPIPE"].includes(code)
    )
      return withRef("The server is busy right now, so nothing was saved. Your entries are still here — wait a few seconds and try again.")
    e = (e as { cause?: unknown }).cause
  }
  switch (pgErrorCode(error)) {
    case "42501": // insufficient_privilege: row-level security refused the write
      return withRef("You do not have permission to save this record in the active organisation. Check you are in the right organisation, or ask an administrator.")
    case "23505": // unique_violation
      return withRef("A record with one of these unique values already exists. Check the ID, phone and email, then try again.")
    case "23503": // foreign_key_violation: a chosen stage/source/related record went away
      return withRef("A chosen option is no longer available. Refresh the page, choose again, and save.")
    case "23514": // check_violation
      return withRef("These values break a data rule (for example a zero or negative amount). Check the form and try again.")
    case "22001": // string_data_right_truncation
      return withRef("One of the fields is too long. Shorten it and try again.")
    case "57014": // query_canceled: statement timeout inside the save transaction
      return withRef("Saving took too long and was stopped, so nothing was saved. Your entries are still here — try again.")
    case "XX000": // internal_error: pooler session limit (EMAXCONNSESSION) surfaces as this
    case "53300": // too_many_connections
    case "08003": // connection_does_not_exist
    case "08006": // connection_failure
    case "57P01": // admin_shutdown: pooler dropped the connection mid-save
      return withRef("The server is busy right now, so nothing was saved. Your entries are still here — wait a few seconds and try again.")
    case "42P01": // undefined_table
    case "42883": // undefined_function
    case "42703": // undefined_column: code deployed ahead of a database migration
      return withRef("A database update is still pending, so this could not be saved. Tell an administrator to apply the pending migration, then try again.")
    case "55P03": // lock_not_available (e.g. advisory/row lock wait gave up)
      return withRef("Another save is using this record right now, so nothing was saved. Your entries are still here — try again.")
    case "08000": // connection_exception
    case "08001": // sqlclient_unable_to_establish_sqlconnection
    case "08004": // sqlserver_rejected_establishment_of_sqlconnection
    case "57P02": // crash_shutdown
    case "57P03": // cannot_connect_now
      return withRef("The server is busy right now, so nothing was saved. Your entries are still here — wait a few seconds and try again.")
    case "40001": // serialization_failure
    case "40P01": // deadlock_detected
      return withRef("Another save clashed with this one, so nothing was saved. Your entries are still here — try again.")
    default:
      return null
  }
}

/**
 * The form message for a thrown save failure. Known user errors return as a result and never reach here;
 * a short plain message is shown as-is, a transport failure says so, and anything else (including Next's
 * masked production message and raw database text) is reported honestly as unexpected — never as a
 * connection problem by default.
 */
export function saveFailureMessage(error: unknown, ref = ""): string {
  if (error instanceof TypeError)
    return "Saving failed — the connection dropped. Your entries are still here; check your connection and try again."
  const message = error instanceof Error ? error.message.trim() : ""
  const plain =
    message.length > 0 &&
    message.length <= 300 &&
    !/NEXT_|digest|server components|minified react error|react\.dev\/errors|failed query|select |insert into|update |delete from|postgres|sqlstate|\b\d{5}\b/i.test(
      message,
    )
  return plain
    ? `${message} Your entries are still here.${ref}`
    : `Saving failed for an unexpected reason, so nothing was saved. Your entries are still here — try again, and tell your administrator if it keeps happening.${ref}`
}
