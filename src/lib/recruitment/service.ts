/**
 * Vacancies and CV submissions (0052), organisation-scoped in every query as well as by RLS.
 * Callers (server actions / pages) check the permission and module first and pass the verified
 * organisation id; this layer re-checks that every lead/vacancy it links belongs to that
 * organisation, is the right lead type and is not archived, so a forged id can never attach a
 * record to another tenant's lead. Writes are audited in the same transaction.
 */
import "server-only"
import { aliasedTable, and, asc, desc, eq, inArray, isNull, notInArray, sql } from "drizzle-orm"
import { z } from "zod"
import { rowsOf } from "@/db/rows"
import type { DbOrTx } from "@/db"
import { vacanciesStatus } from "@/db/schema-requirements"
import * as s from "@/db/schema"
import { audit } from "@/lib/audit"
import { BusinessRuleError } from "@/lib/business-development/rules"
import { today, formatDate } from "@/lib/dates"
import { lockContacts } from "@/lib/contact-keys"
import { normaliseKey } from "@/lib/domain"
import { EntryFieldError } from "@/lib/entry-validation"
import { submissionRecordId } from "@/lib/submission-id"
import {
  matchTokens,
  skillsTextFromExtra,
  submissionInputSchema,
  submissionUpdateSchema,
  suggestedCandidates,
  suggestedVacancies,
  vacancyInputSchema,
  type MatchCandidate,
} from "./model"
import { addConversation, NOTES_MAX } from "./lead-view"
import { firstShareProgress, stageFollowsShares, stageUndoesShare } from "./stage-sync"
import { candidateStep, isBigMove, JOIN_AFTER_SELECTED, reachedStep, skipsSelected, VACANCY_PAGE, type VacancyView } from "./vacancy-view"

export type Actor = { id: string; email: string }

async function requireLead(db: DbOrTx, organisationId: string, id: string, leadType: "candidate" | "employer") {
  const [lead] = await db
    .select()
    .from(s.leads)
    .where(and(eq(s.leads.id, id), eq(s.leads.organisationId, organisationId), eq(s.leads.leadType, leadType), isNull(s.leads.archivedAt)))
  if (!lead)
    throw new BusinessRuleError(
      leadType === "candidate" ? "This candidate record could not be found." : "This employer record could not be found.",
    )
  return lead
}

const vacancyRow = {
  id: s.vacancies.id,
  employerLeadId: s.vacancies.employerLeadId,
  employerName: s.leads.name,
  title: s.vacancies.title,
  positions: s.vacancies.positions,
  location: s.vacancies.location,
  status: s.vacancies.status,
  requirements: s.vacancies.requirements,
  openedDate: s.vacancies.openedDate,
  closedDate: s.vacancies.closedDate,
  updatedAt: s.vacancies.updatedAt,
  employerArchived: sql<boolean>`${s.leads.archivedAt} IS NOT NULL`,
}

/**
 * A vacancy of an archived employer is never "open", whatever its stored status: archiving an employer closes its open
 * vacancies (closeVacanciesOfEmployer), and vacancies left open by an archive made before that cascade existed are shown
 * as closed too, so they cannot be suggested, counted or shared against.
 */
function effectiveStatus<T extends { status: string; employerArchived: boolean }>(v: T): T {
  return v.employerArchived && v.status === "open" ? { ...v, status: "closed" } : v
}

export async function listVacancies(db: DbOrTx, organisationId: string) {
  const rows = await db
    .select(vacancyRow)
    .from(s.vacancies)
    .innerJoin(s.leads, eq(s.leads.id, s.vacancies.employerLeadId))
    .where(eq(s.vacancies.organisationId, organisationId))
    .orderBy(desc(s.vacancies.openedDate), asc(s.vacancies.title))
  return rows.map(effectiveStatus)
}

const vacancyStatusSchema = z.object({
  id: z.uuid("This vacancy could not be found."),
  status: z.enum(["open", "closed"]),
  confirmDuplicate: z.boolean().default(false),
})

/** "Staff Nurses" and "staff nurse" are the same job. */
const jobKey = (title: string) => normaliseKey(title).replace(/s\b/g, "")

/**
 * An employer's job is one open vacancy: a second one for the same job counts its positions twice, so it is only saved when confirmed
 * (`fields.confirmDuplicate`, as for a duplicate candidate). The employer form already creates a vacancy for the job typed there.
 * The lock makes two saves at the same moment see each other.
 */
async function refuseSecondVacancy(db: DbOrTx, organisationId: string, employerLeadId: string, title: string, exceptId?: string, creating = false) {
  await lockContacts(db, [`vacancy:${organisationId}:${employerLeadId}`])
  const open = await db
    .select({ id: s.vacancies.id, title: s.vacancies.title, positions: s.vacancies.positions, openedDate: s.vacancies.openedDate })
    .from(s.vacancies)
    .where(
      and(eq(s.vacancies.organisationId, organisationId), eq(s.vacancies.employerLeadId, employerLeadId), eq(s.vacancies.status, "open")),
    )
  // This very form was already saved: the caller answers with that vacancy.
  if (creating && open.some((v) => v.id === exceptId)) return
  const same = open.find((v) => v.id !== exceptId && jobKey(v.title) === jobKey(title))
  if (!same) return
  const message = `This employer already has an open vacancy “${same.title}” with ${same.positions} position${same.positions === 1 ? "" : "s"}, opened on ${formatDate(same.openedDate)}. With another one the positions count twice. To change the number, edit that vacancy.`
  throw new EntryFieldError(message, { confirmDuplicate: message })
}

/** Close (or reopen) one vacancy without opening the full editor. Closing stamps today (never before the opened date). */
export async function setVacancyStatus(db: DbOrTx, organisationId: string, actor: Actor, input: unknown) {
  const p = vacancyStatusSchema.parse(input)
  const [before] = await db
    .select({
      id: s.vacancies.id,
      title: s.vacancies.title,
      status: s.vacancies.status,
      openedDate: s.vacancies.openedDate,
      employerLeadId: s.vacancies.employerLeadId,
      updatedAt: s.vacancies.updatedAt,
    })
    .from(s.vacancies)
    .where(and(eq(s.vacancies.id, p.id), eq(s.vacancies.organisationId, organisationId)))
    .for("update")
  if (!before) throw new BusinessRuleError("This vacancy could not be found.")
  // Reopening needs a live employer (an archived employer's vacancies stay closed until it is restored).
  if (p.status === "open") await requireLead(db, organisationId, before.employerLeadId, "employer")
  if (before.status === p.status) return { id: before.id, updatedAt: before.updatedAt }
  if (p.status === "open" && !p.confirmDuplicate)
    await refuseSecondVacancy(db, organisationId, before.employerLeadId, before.title, before.id)
  const day = today()
  const [row] = await db
    .update(s.vacancies)
    .set({
      status: p.status,
      closedDate: p.status === "closed" ? (day < before.openedDate ? before.openedDate : day) : null,
      updatedBy: actor.id,
      updatedAt: new Date(),
    })
    .where(and(eq(s.vacancies.id, p.id), eq(s.vacancies.organisationId, organisationId)))
    .returning({ id: s.vacancies.id, updatedAt: s.vacancies.updatedAt })
  if (!row) throw new BusinessRuleError("The record could not be saved.")
  await audit(
    {
      organisationId,
      userId: actor.id,
      userEmail: actor.email,
      action: p.status === "closed" ? "vacancy.close" : "vacancy.reopen",
      entity: "vacancy",
      entityId: row.id,
      details: { title: before.title, from: before.status, to: p.status, employerLeadId: before.employerLeadId },
    },
    db,
  )
  return row
}

/**
 * Deletes one closed vacancy for good. An open vacancy has to be closed first, and one that CVs were shared for is kept: those CVs
 * (stages, outcomes) belong to it and would lose their vacancy. The row lock holds back a CV being shared for it meanwhile.
 */
/** Also the answer to a second try after a lost reply: the first one may have deleted it. */
export const VACANCY_GONE = "This vacancy could not be found. It may already have been deleted."

export async function deleteVacancy(db: DbOrTx, organisationId: string, actor: Actor, input: unknown) {
  const { id } = vacancyStatusSchema.pick({ id: true }).parse(input)
  const [before] = await db
    .select()
    .from(s.vacancies)
    .where(and(eq(s.vacancies.id, id), eq(s.vacancies.organisationId, organisationId)))
    .for("update")
  if (!before) throw new BusinessRuleError(VACANCY_GONE)
  const [employer] = await db
    .select({ name: s.leads.name, archivedAt: s.leads.archivedAt })
    .from(s.leads)
    .where(and(eq(s.leads.id, before.employerLeadId), eq(s.leads.organisationId, organisationId)))
  // An archived employer's vacancies are shown as closed whatever is stored (effectiveStatus).
  if (before.status !== "closed" && !employer?.archivedAt) throw new BusinessRuleError("Close the vacancy before deleting it.")
  const [shared] = await db
    .select({ id: s.candidateSubmissions.id })
    .from(s.candidateSubmissions)
    .where(and(eq(s.candidateSubmissions.vacancyId, id), eq(s.candidateSubmissions.organisationId, organisationId)))
    .limit(1)
  if (shared)
    throw new BusinessRuleError("CVs were shared for this vacancy, so it cannot be deleted: it is kept, closed, with their history.")
  const [row] = await db
    .delete(s.vacancies)
    .where(and(eq(s.vacancies.id, id), eq(s.vacancies.organisationId, organisationId)))
    .returning({ id: s.vacancies.id })
  if (!row) throw new BusinessRuleError("The vacancy could not be deleted.")
  await audit(
    {
      organisationId,
      userId: actor.id,
      userEmail: actor.email,
      action: "vacancy.delete",
      entity: "vacancy",
      entityId: row.id,
      details: {
        title: before.title,
        employer: employer?.name ?? null,
        employerLeadId: before.employerLeadId,
        positions: before.positions,
        location: before.location,
        requirements: before.requirements,
        openedDate: before.openedDate,
        closedDate: before.closedDate,
      },
    },
    db,
  )
  return row
}

/**
 * Employer archive cascade: closes every open vacancy of the employer in the caller's transaction (one audit row per
 * vacancy) and returns the closed ids, which the archive audit keeps so a restore can reopen exactly those vacancies.
 * Without the vacancies tables (migration 0052 not applied / not granted) there is nothing to close.
 */
export async function closeVacanciesOfEmployer(
  db: DbOrTx,
  organisationId: string,
  actor: Actor,
  employerLeadId: string,
  reason: string,
): Promise<string[]> {
  if ((await vacanciesStatus(db)) !== "ready") return []
  const day = today()
  const rows = await db
    .update(s.vacancies)
    .set({
      status: "closed",
      closedDate: sql`greatest(${day}::date, ${s.vacancies.openedDate})`,
      updatedBy: actor.id,
      updatedAt: new Date(),
    })
    .where(
      and(eq(s.vacancies.organisationId, organisationId), eq(s.vacancies.employerLeadId, employerLeadId), eq(s.vacancies.status, "open")),
    )
    .returning({ id: s.vacancies.id, title: s.vacancies.title })
  for (const v of rows)
    await audit(
      {
        organisationId,
        userId: actor.id,
        userEmail: actor.email,
        action: "vacancy.close",
        entity: "vacancy",
        entityId: v.id,
        details: { title: v.title, from: "open", to: "closed", employerLeadId, cause: "employer_archived", reason },
      },
      db,
    )
  return rows.map((v) => v.id)
}

/** Restore cascade: reopens the vacancies the employer's archive closed (ids from its archive audit) that are still closed. */
export async function reopenVacanciesOfEmployer(
  db: DbOrTx,
  organisationId: string,
  actor: Actor,
  employerLeadId: string,
  vacancyIds: readonly string[],
): Promise<string[]> {
  const ids = vacancyIds.filter((x) => z.uuid().safeParse(x).success)
  if (!ids.length || (await vacanciesStatus(db)) !== "ready") return []
  const rows = await db
    .update(s.vacancies)
    .set({ status: "open", closedDate: null, updatedBy: actor.id, updatedAt: new Date() })
    .where(
      and(
        eq(s.vacancies.organisationId, organisationId),
        eq(s.vacancies.employerLeadId, employerLeadId),
        eq(s.vacancies.status, "closed"),
        inArray(s.vacancies.id, ids),
      ),
    )
    .returning({ id: s.vacancies.id, title: s.vacancies.title })
  for (const v of rows)
    await audit(
      {
        organisationId,
        userId: actor.id,
        userEmail: actor.email,
        action: "vacancy.reopen",
        entity: "vacancy",
        entityId: v.id,
        details: { title: v.title, from: "closed", to: "open", employerLeadId, cause: "employer_restored" },
      },
      db,
    )
  return rows.map((v) => v.id)
}

const CHANGED_MEANWHILE =
  "This record was changed by someone else. Reload the page to see the latest version, then make your change again."

/**
 * An edit made from an old copy is refused, so that it cannot undo a colleague's change. True = the record already holds exactly these
 * values: this very save was stored before and its answer was lost (runCreateAction repeats it), so there is nothing left to write.
 */
function alreadySaved<T extends { updatedAt: Date }>(before: T, version: string | undefined, values: Partial<T>): boolean {
  if (!version || before.updatedAt.toISOString() === version) return false
  if ((Object.keys(values) as (keyof T)[]).every((k) => before[k] === values[k])) return true
  throw new BusinessRuleError(CHANGED_MEANWHILE)
}

export async function saveVacancy(db: DbOrTx, organisationId: string, actor: Actor, input: unknown) {
  const p = vacancyInputSchema.parse(input)
  const { submissionKey, confirmDuplicate } = input as { submissionKey?: string; confirmDuplicate?: unknown }
  await requireLead(db, organisationId, p.employerLeadId, "employer")
  const fields = {
    organisationId,
    employerLeadId: p.employerLeadId,
    title: p.title,
    positions: p.positions,
    location: p.location || null,
    status: p.status,
    requirements: p.requirements || null,
    openedDate: p.openedDate,
    // Closing stamps the closed date when staff did not type one; reopening clears it.
    closedDate: p.status === "closed" ? p.closedDate || p.openedDate : null,
  }
  const values = { ...fields, updatedBy: actor.id, updatedAt: new Date() }
  if (p.id) {
    const [before] = await db
      .select()
      .from(s.vacancies)
      .where(and(eq(s.vacancies.id, p.id), eq(s.vacancies.organisationId, organisationId)))
      .for("update")
    if (!before) throw new BusinessRuleError("This vacancy could not be found.")
    if (alreadySaved(before, p.version, fields)) return before
    // Only when this edit makes it a second one: changing something else on it is never held up.
    const becomes =
      before.status !== "open" || before.employerLeadId !== p.employerLeadId || jobKey(before.title) !== jobKey(p.title)
    if (p.status === "open" && becomes && confirmDuplicate !== true)
      await refuseSecondVacancy(db, organisationId, p.employerLeadId, p.title, p.id)
    const [row] = await db
      .update(s.vacancies)
      .set(values)
      .where(and(eq(s.vacancies.id, p.id), eq(s.vacancies.organisationId, organisationId)))
      .returning()
    if (!row) throw new BusinessRuleError("The record could not be saved.")
    await audit(
      {
        organisationId,
        userId: actor.id,
        userEmail: actor.email,
        action: "vacancy.update",
        entity: "vacancy",
        entityId: row.id,
        details: { title: row.title, status: row.status, positions: row.positions, employerLeadId: row.employerLeadId },
      },
      db,
    )
    return row
  }
  // The same form sent again (double click, slow server) returns the vacancy it already created.
  const submissionId = submissionRecordId(organisationId, actor.id, submissionKey)
  if (p.status === "open" && confirmDuplicate !== true)
    await refuseSecondVacancy(db, organisationId, p.employerLeadId, p.title, submissionId ?? undefined, true)
  const [row] = await db
    .insert(s.vacancies)
    .values({ ...values, ...(submissionId ? { id: submissionId } : {}), createdBy: actor.id })
    .onConflictDoNothing({ target: s.vacancies.id })
    .returning()
  if (!row && submissionId) {
    const [saved] = await db
      .select()
      .from(s.vacancies)
      .where(and(eq(s.vacancies.id, submissionId), eq(s.vacancies.organisationId, organisationId)))
    if (saved) return saved
  }
  if (!row) throw new BusinessRuleError("The record could not be saved.")
  await audit(
    {
      organisationId,
      userId: actor.id,
      userEmail: actor.email,
      action: "vacancy.create",
      entity: "vacancy",
      entityId: row.id,
      details: { title: row.title, status: row.status, positions: row.positions, employerLeadId: row.employerLeadId },
    },
    db,
  )
  return row
}

const candidateLead = aliasedTable(s.leads, "submission_candidate")
const employerLead = aliasedTable(s.leads, "submission_employer")

const submissionRow = {
  id: s.candidateSubmissions.id,
  candidateLeadId: s.candidateSubmissions.candidateLeadId,
  employerLeadId: s.candidateSubmissions.employerLeadId,
  vacancyId: s.candidateSubmissions.vacancyId,
  vacancyTitle: s.vacancies.title,
  sharedDate: s.candidateSubmissions.sharedDate,
  interviewStage: s.candidateSubmissions.interviewStage,
  interviewDate: s.candidateSubmissions.interviewDate,
  outcome: s.candidateSubmissions.outcome,
  notes: s.candidateSubmissions.notes,
  updatedAt: s.candidateSubmissions.updatedAt,
  candidateArchived: sql<boolean>`${candidateLead.archivedAt} is not null`,
  employerArchived: sql<boolean>`${employerLead.archivedAt} is not null`,
}

/**
 * CV shares of live records: vacancy lists exclude archived counterparts. Employer/candidate panels
 * pass includeArchived so a recorded share never silently vanishes ("No CVs shared yet") — it shows
 * labelled archived with its closed outcome instead.
 */
async function submissionsFor(db: DbOrTx, organisationId: string, where: ReturnType<typeof eq>, includeArchived = false) {
  return db
    .select({ ...submissionRow, employerName: employerLead.name })
    .from(s.candidateSubmissions)
    .innerJoin(candidateLead, eq(candidateLead.id, s.candidateSubmissions.candidateLeadId))
    .innerJoin(employerLead, eq(employerLead.id, s.candidateSubmissions.employerLeadId))
    .leftJoin(s.vacancies, eq(s.vacancies.id, s.candidateSubmissions.vacancyId))
    .where(
      and(
        eq(s.candidateSubmissions.organisationId, organisationId),
        ...(includeArchived ? [] : [isNull(candidateLead.archivedAt), isNull(employerLead.archivedAt)]),
        where,
      ),
    )
    .orderBy(desc(s.candidateSubmissions.sharedDate), desc(s.candidateSubmissions.createdAt))
}

/** A rejected/archived candidate (or archived employer) has no live CV share left: close pending/shortlisted outcomes. */
export async function closePendingSubmissions(
  db: DbOrTx,
  organisationId: string,
  leadId: string,
  leadType: string,
  outcome: "rejected" | "withdrawn",
) {
  if (leadType !== "candidate" && leadType !== "employer") return
  await db
    .update(s.candidateSubmissions)
    .set({ outcome, updatedAt: new Date() })
    .where(
      and(
        eq(s.candidateSubmissions.organisationId, organisationId),
        leadType === "candidate" ? eq(s.candidateSubmissions.candidateLeadId, leadId) : eq(s.candidateSubmissions.employerLeadId, leadId),
        inArray(s.candidateSubmissions.outcome, ["pending", "shortlisted"]),
      ),
    )
}

const CONFIRM_MOVE = "Not saved yet. Moving a candidate out of Joined has to be confirmed first."
function checkMove(from: Parameters<typeof isBigMove>[0], to: Parameters<typeof isBigMove>[1], confirmed: boolean) {
  if (skipsSelected(from, to)) throw new BusinessRuleError(`${JOIN_AFTER_SELECTED} Move them to Selected first, then to Joined.`)
  if (!confirmed && isBigMove(from, to)) throw new EntryFieldError(CONFIRM_MOVE, { confirmStage: CONFIRM_MOVE })
}

export async function createSubmission(db: DbOrTx, organisationId: string, actor: Actor, input: unknown) {
  const p = submissionInputSchema.parse(input)
  checkMove({ interviewStage: "cv_shared", outcome: "pending" }, p, p.confirmed)
  await requireLead(db, organisationId, p.candidateLeadId, "candidate")
  let employerLeadId = p.employerLeadId || null
  let vacancyId: string | null = null
  if (p.vacancyId) {
    const [vacancy] = await db
      .select()
      .from(s.vacancies)
      .where(and(eq(s.vacancies.id, p.vacancyId), eq(s.vacancies.organisationId, organisationId)))
    if (!vacancy) throw new BusinessRuleError("This vacancy could not be found.")
    if (employerLeadId && employerLeadId !== vacancy.employerLeadId)
      throw new BusinessRuleError(
        "That vacancy belongs to a different employer. Choose the vacancy or the employer, not two different ones.",
      )
    employerLeadId = vacancy.employerLeadId
    vacancyId = vacancy.id
  }
  await requireLead(db, organisationId, employerLeadId!, "employer")
  // Two people sharing this candidate at the same moment: the second waits here, then finds the first one's share below.
  await lockContacts(db, [`cv-share:${organisationId}:${p.candidateLeadId}`])
  // Idempotent retry: the same form mount carries one submission key, so a lost answer retried
  // (by the client once, or by staff) finds the share it already recorded instead of failing.
  const submissionId = submissionRecordId(organisationId, actor.id, (input as { submissionKey?: string }).submissionKey)
  if (submissionId) {
    const [saved] = await db
      .select()
      .from(s.candidateSubmissions)
      .where(and(eq(s.candidateSubmissions.id, submissionId), eq(s.candidateSubmissions.organisationId, organisationId)))
    if (saved) return saved
  }
  const [existing] = await db
    .select({ id: s.candidateSubmissions.id, sharedDate: s.candidateSubmissions.sharedDate })
    .from(s.candidateSubmissions)
    .where(
      and(
        eq(s.candidateSubmissions.organisationId, organisationId),
        eq(s.candidateSubmissions.candidateLeadId, p.candidateLeadId),
        vacancyId
          ? eq(s.candidateSubmissions.vacancyId, vacancyId)
          : and(eq(s.candidateSubmissions.employerLeadId, employerLeadId!), isNull(s.candidateSubmissions.vacancyId)),
      ),
    )
    .limit(1)
  if (existing)
    throw new BusinessRuleError(
      `This candidate's CV was already shared with this ${vacancyId ? "vacancy" : "employer"} on ${formatDate(existing.sharedDate)}. Update that record instead of adding a duplicate.`,
    )
  const asked = { interviewStage: p.interviewStage, outcome: p.outcome }
  const progress = candidateStep(asked) === "shared" ? await firstShareProgress(db, organisationId, p.candidateLeadId, asked) : asked
  const [row] = await db
    .insert(s.candidateSubmissions)
    .values({
      ...(submissionId ? { id: submissionId } : {}),
      organisationId,
      candidateLeadId: p.candidateLeadId,
      employerLeadId: employerLeadId!,
      vacancyId,
      sharedDate: p.sharedDate,
      ...progress,
      interviewDate: p.interviewDate || null,
      notes: p.notes || null,
      createdBy: actor.id,
      updatedBy: actor.id,
    })
    .onConflictDoNothing({ target: s.candidateSubmissions.id })
    .returning()
  if (!row && submissionId) {
    const [saved] = await db
      .select()
      .from(s.candidateSubmissions)
      .where(and(eq(s.candidateSubmissions.id, submissionId), eq(s.candidateSubmissions.organisationId, organisationId)))
    if (saved) return saved
  }
  if (!row) throw new BusinessRuleError("The record could not be saved.")
  // Sharing the CV is the candidate reaching CV Shared. A closed candidate is back in the running.
  await stageFollowsShares(db, organisationId, row.candidateLeadId, row.sharedDate, { reopened: true })
  await audit(
    {
      organisationId,
      userId: actor.id,
      userEmail: actor.email,
      action: "candidate_submission.create",
      entity: "candidate_submission",
      entityId: row.id,
      details: {
        candidateLeadId: row.candidateLeadId,
        employerLeadId: row.employerLeadId,
        vacancyId: row.vacancyId,
        sharedDate: row.sharedDate,
        outcome: row.outcome,
      },
    },
    db,
  )
  return row
}

export async function updateSubmission(db: DbOrTx, organisationId: string, actor: Actor, input: unknown) {
  const p = submissionUpdateSchema.parse(input)
  const [before] = await db
    .select()
    .from(s.candidateSubmissions)
    .where(and(eq(s.candidateSubmissions.id, p.id), eq(s.candidateSubmissions.organisationId, organisationId)))
    .for("update")
  if (!before) throw new BusinessRuleError("This CV submission could not be found.")
  const fields = {
    interviewStage: p.interviewStage,
    interviewDate: p.interviewDate || null,
    outcome: p.outcome,
    notes: p.notes || null,
  }
  if (alreadySaved(before, p.version, fields)) return before
  checkMove(before, p, p.confirmed)
  if (p.interviewDate && p.interviewDate < before.sharedDate)
    throw new BusinessRuleError("The interview date cannot be before the CV was shared.")
  const [row] = await db
    .update(s.candidateSubmissions)
    .set({ ...fields, updatedBy: actor.id, updatedAt: new Date() })
    .where(and(eq(s.candidateSubmissions.id, p.id), eq(s.candidateSubmissions.organisationId, organisationId)))
    .returning()
  if (!row) throw new BusinessRuleError("The record could not be saved.")
  // The candidate's stage follows the same step the board, the chip and the button show, forward and back.
  // The interview date belongs to the interview only: "selected" and "joined" happen on the day they are recorded.
  await stageFollowsShares(db, organisationId, row.candidateLeadId, reachedStep(row) === "interview" ? (row.interviewDate ?? today()) : today(), {
    leftJoined: isBigMove(before, row),
    reopened: candidateStep(before) === "out" && candidateStep(row) !== "out",
  })
  // A rejected/withdrawn (or joined/selected) candidate with no other live share has nothing to
  // follow up: the next follow-up date used to stay on the record and in due lists.
  if (["rejected", "withdrawn", "joined", "selected"].includes(row.outcome)) {
    const others = await db
      .select({ id: s.candidateSubmissions.id })
      .from(s.candidateSubmissions)
      .where(
        and(
          eq(s.candidateSubmissions.organisationId, organisationId),
          eq(s.candidateSubmissions.candidateLeadId, row.candidateLeadId),
          inArray(s.candidateSubmissions.outcome, ["pending", "shortlisted"]),
        ),
      )
      .limit(1)
    if (!others.length)
      await db
        .update(s.leads)
        .set({ nextFollowUpDate: null, updatedAt: new Date() })
        .where(and(eq(s.leads.id, row.candidateLeadId), eq(s.leads.organisationId, organisationId)))
  }
  await audit(
    {
      organisationId,
      userId: actor.id,
      userEmail: actor.email,
      action: "candidate_submission.update",
      entity: "candidate_submission",
      entityId: row.id,
      details: {
        from: { interviewStage: before.interviewStage, outcome: before.outcome },
        to: { interviewStage: row.interviewStage, outcome: row.outcome },
      },
    },
    db,
  )
  return row
}

const undoInput = z.object({ id: z.uuid("This CV submission could not be found."), version: z.string() })

/**
 * A CV shared by mistake: the share is removed, so the candidate is a match again. The candidate's history and the audit log keep that it
 * happened. Only while it is still at CV shared.
 */
export async function undoSubmission(db: DbOrTx, organisationId: string, actor: Actor & { name?: string | null }, input: unknown) {
  const p = undoInput.parse(input)
  const own = and(eq(s.candidateSubmissions.id, p.id), eq(s.candidateSubmissions.organisationId, organisationId))
  const [before] = await db.select().from(s.candidateSubmissions).where(own).for("update")
  if (!before) throw new BusinessRuleError("This CV submission could not be found.")
  if (before.updatedAt.toISOString() !== p.version) throw new BusinessRuleError(CHANGED_MEANWHILE)
  if (candidateStep(before) !== "shared") throw new BusinessRuleError("Only a CV that is still at CV shared can be undone.")
  await lockContacts(db, [`cv-share:${organisationId}:${before.candidateLeadId}`])
  await stageUndoesShare(db, organisationId, before)
  const [candidate] = await db
    .select({ notes: s.leads.notes })
    .from(s.leads)
    .where(and(eq(s.leads.id, before.candidateLeadId), eq(s.leads.organisationId, organisationId)))
  const [employer] = await db.select({ name: s.leads.name }).from(s.leads).where(eq(s.leads.id, before.employerLeadId))
  const [vacancy] = before.vacancyId
    ? await db.select({ title: s.vacancies.title }).from(s.vacancies).where(eq(s.vacancies.id, before.vacancyId))
    : []
  const job = [vacancy?.title, employer?.name].filter(Boolean).join(" at ")
  const notes = addConversation(candidate?.notes ?? null, {
    date: today(),
    by: actor.name || actor.email,
    text: `Share undone: CV for ${job} (shared ${formatDate(before.sharedDate)})`,
  })
  if (notes.length > NOTES_MAX)
    throw new BusinessRuleError("The notes of this candidate are full. Open Edit, shorten the older notes, then undo the share again.")
  // Row security lets only some roles delete: nothing removed must not pass for done.
  if (!(await db.delete(s.candidateSubmissions).where(own).returning({ id: s.candidateSubmissions.id })).length)
    throw new BusinessRuleError("Your role cannot undo a shared CV. Ask a manager.")
  await db
    .update(s.leads)
    .set({ notes, updatedAt: new Date() })
    .where(and(eq(s.leads.id, before.candidateLeadId), eq(s.leads.organisationId, organisationId)))
  await audit(
    {
      organisationId,
      userId: actor.id,
      userEmail: actor.email,
      action: "candidate_submission.undo",
      entity: "candidate_submission",
      entityId: before.id,
      details: {
        candidateLeadId: before.candidateLeadId,
        employerLeadId: before.employerLeadId,
        vacancyId: before.vacancyId,
        sharedDate: before.sharedDate,
        interviewDate: before.interviewDate,
        notes: before.notes,
      },
    },
    db,
  )
  return before
}

const matchCandidate = (l: {
  id: string
  name: string
  jobRole: string | null
  location: string | null
  extra: Record<string, unknown>
}): MatchCandidate => ({
  id: l.id,
  name: l.name,
  jobRole: l.jobRole,
  location: l.location,
  skillsText: skillsTextFromExtra(l.extra),
})

/**
 * The candidate's own stage, milestone dates and stage history as they stand now. The share/update
 * actions return this with the panel so the open record dialog can show the new stage/date/history
 * in the same answer, instead of waiting for a re-read queued behind other server actions (it
 * stayed stale until a manual reload).
 */
async function candidateLeadSummary(db: DbOrTx, candidateLeadId: string) {
  const [lead] = await db.select().from(s.leads).where(eq(s.leads.id, candidateLeadId))
  if (!lead) return null
  // Sequential, never Promise.all on one transaction: production is one socket with
  // max_pipeline 1 (db/index.ts), so parallel queries on a reserved tx connection
  // pipeline past the Supavisor limit and intermittently crash the page.
  const [stage] = await db
    .select({ label: s.stageDefinitions.label, category: s.stageDefinitions.category })
    .from(s.stageDefinitions)
    .where(eq(s.stageDefinitions.id, lead.stageId))
  const events = await db
    .select({
      date: s.leadStageEvents.eventDate,
      from: s.leadStageEvents.observedFrom,
      source: s.leadStageEvents.eventSource,
      imported: sql<boolean>`${s.leadStageEvents.batchId} IS NOT NULL`,
      stage: s.stageDefinitions.label,
      rank: s.stageDefinitions.rank,
      sortOrder: s.stageDefinitions.sortOrder,
    })
    .from(s.leadStageEvents)
    .innerJoin(s.stageDefinitions, eq(s.stageDefinitions.id, s.leadStageEvents.stageId))
    .where(eq(s.leadStageEvents.leadId, candidateLeadId))
    .orderBy(asc(s.leadStageEvents.eventDate), asc(s.stageDefinitions.rank), asc(s.stageDefinitions.sortOrder), asc(s.leadStageEvents.id))
  return {
    stageId: lead.stageId,
    stage: stage?.label ?? null,
    stageCategory: stage?.category ?? null,
    milestoneDates: lead.milestoneDates,
    nextFollowUp: lead.nextFollowUpDate,
    version: lead.updatedAt.toISOString(),
    events,
  }
}

/**
 * Everything the candidate detail sheet shows: CV history, employer/vacancy choices, suitable vacancies.
 * The Jobs tab gets the newest 500 open vacancies and the first 500 employers by name; `more` tells it when there are others.
 */
export const PANEL_CHOICES = 500

export async function candidateRecruitment(db: DbOrTx, organisationId: string, candidateLeadId: string) {
  const candidate = await requireLead(db, organisationId, candidateLeadId, "candidate")
  const schemaStatus = await vacanciesStatus(db)
  // One more than PANEL_CHOICES is read, so that the panel can say when there are others.
  const employers = await db
    .select({ id: s.leads.id, name: s.leads.name, contactPerson: s.leads.contactPerson, location: s.leads.location })
    .from(s.leads)
    .where(and(eq(s.leads.organisationId, organisationId), eq(s.leads.leadType, "employer"), isNull(s.leads.archivedAt)))
    .orderBy(asc(s.leads.name), asc(s.leads.id))
    .limit(PANEL_CHOICES + 1)
  if (schemaStatus !== "ready") {
    return {
      submissions: [],
      employers: employers.slice(0, PANEL_CHOICES),
      more: employers.length > PANEL_CHOICES,
      openVacancies: [],
      suggestions: [],
      schemaMissing: true,
      schemaStatus,
      lead: await candidateLeadSummary(db, candidateLeadId),
    }
  }
  // Sequential on the one tx connection (see candidateLeadSummary).
  const submissions = await submissionsFor(db, organisationId, eq(s.candidateSubmissions.candidateLeadId, candidateLeadId), true)
  const vacancies = await db
    .select({
      id: s.vacancies.id,
      title: s.vacancies.title,
      employerLeadId: s.vacancies.employerLeadId,
      employerName: s.leads.name,
      location: s.vacancies.location,
      positions: s.vacancies.positions,
      status: s.vacancies.status,
      requirements: s.vacancies.requirements,
    })
    .from(s.vacancies)
    .innerJoin(s.leads, eq(s.leads.id, s.vacancies.employerLeadId))
    // An archived employer's vacancy is never open (effectiveStatus).
    .where(and(eq(s.vacancies.organisationId, organisationId), eq(s.vacancies.status, "open"), isNull(s.leads.archivedAt)))
    .orderBy(desc(s.vacancies.openedDate), asc(s.vacancies.title), asc(s.vacancies.id))
    .limit(PANEL_CHOICES + 1)
  const openVacancies = vacancies.slice(0, PANEL_CHOICES)
  const alreadySubmitted = new Set(submissions.map((x) => x.vacancyId).filter((x): x is string => Boolean(x)))
  return {
    submissions: submissions.map((x) => ({
      ...x,
      employerName: x.employerArchived ? "Employer" : x.employerName,
      updatedAt: x.updatedAt.toISOString(),
    })),
    employers: employers.slice(0, PANEL_CHOICES),
    more: employers.length > PANEL_CHOICES || vacancies.length > PANEL_CHOICES,
    openVacancies: openVacancies.map((v) => ({
      id: v.id,
      title: v.title,
      employerLeadId: v.employerLeadId,
      employerName: v.employerName,
      location: v.location,
      positions: v.positions,
    })),
    suggestions: suggestedVacancies(matchCandidate(candidate), openVacancies, alreadySubmitted).map((x) => ({
      vacancyId: x.vacancy.id,
      title: x.vacancy.title,
      employerLeadId: x.vacancy.employerLeadId,
      employerName: x.vacancy.employerName,
      location: x.vacancy.location,
      positions: x.vacancy.positions,
      score: x.score,
      reasons: x.reasons,
    })),
    schemaMissing: false,
    schemaStatus,
    lead: await candidateLeadSummary(db, candidateLeadId),
  }
}

/** Everything the employer detail sheet shows: its vacancies and the CVs received. */
export async function employerRecruitment(db: DbOrTx, organisationId: string, employerLeadId: string) {
  await requireLead(db, organisationId, employerLeadId, "employer")
  const schemaStatus = await vacanciesStatus(db)
  if (schemaStatus !== "ready") return { vacancies: [], submissions: [], schemaMissing: true, schemaStatus }
  const vacancies = await db
    .select(vacancyRow)
    .from(s.vacancies)
    .innerJoin(s.leads, eq(s.leads.id, s.vacancies.employerLeadId))
    .where(and(eq(s.vacancies.organisationId, organisationId), eq(s.vacancies.employerLeadId, employerLeadId)))
    .orderBy(desc(s.vacancies.openedDate))
  const submissions = await submissionsFor(db, organisationId, eq(s.candidateSubmissions.employerLeadId, employerLeadId), true)
  const candidateIds = [...new Set(submissions.map((x) => x.candidateLeadId))]
  const candidates = candidateIds.length
    ? await db
        .select({ id: s.leads.id, name: s.leads.name })
        .from(s.leads)
        .where(and(eq(s.leads.organisationId, organisationId), inArray(s.leads.id, candidateIds)))
    : []
  const candidateName = new Map(candidates.map((c) => [c.id, c.name]))
  return {
    vacancies: vacancies.map((v) => ({ ...effectiveStatus(v), updatedAt: v.updatedAt.toISOString() })),
    submissions: submissions.map((x) => ({
      ...x,
      candidateName: candidateName.get(x.candidateLeadId) ?? "Candidate",
      updatedAt: x.updatedAt.toISOString(),
    })),
    schemaMissing: false,
    schemaStatus,
  }
}

const CHOICES = 20
/** Best matches are picked from at most 500 candidates: those whose position has a word of the job title first, then the newest. */
export const MATCHED_CANDIDATES = 500
/** The extra columns skillsTextFromExtra reads, without the rest of an imported row. */
const skillColumns = sql`(
  SELECT coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb)
  FROM jsonb_each(CASE WHEN jsonb_typeof(${s.leads.extra}) = 'object' THEN ${s.leads.extra} ELSE '{}'::jsonb END) e
  WHERE e.key ~* 'skill|qualif|experience|expertise|certificat|trade'
)`.mapWith(s.leads.extra)

/**
 * Candidates who can be connected to an employer. Without a search: the best matches for the vacancy, or the newest candidates
 * when none is chosen. Candidates already shared for the same vacancy (or generally, without one) are left out, because
 * createSubmission refuses them; closed candidates are only found by searching.
 */
export async function candidateChoices(
  db: DbOrTx,
  organisationId: string,
  input: { employerLeadId: string; vacancyId: string; search: string },
) {
  const employer = await requireLead(db, organisationId, input.employerLeadId, "employer")
  const [vacancy] = input.vacancyId
    ? await db
        .select()
        .from(s.vacancies)
        .where(
          and(
            eq(s.vacancies.id, input.vacancyId),
            eq(s.vacancies.employerLeadId, employer.id),
            eq(s.vacancies.organisationId, organisationId),
          ),
        )
    : []
  if (input.vacancyId && !vacancy) throw new BusinessRuleError("This vacancy could not be found.")
  const shared = db
    .select({ id: s.candidateSubmissions.candidateLeadId })
    .from(s.candidateSubmissions)
    .where(
      and(
        eq(s.candidateSubmissions.organisationId, organisationId),
        vacancy
          ? eq(s.candidateSubmissions.vacancyId, vacancy.id)
          : and(eq(s.candidateSubmissions.employerLeadId, employer.id), isNull(s.candidateSubmissions.vacancyId)),
      ),
    )
  const q = input.search.toLowerCase()
  const like = `%${q.replace(/[\\%_]/g, "\\$&")}%`
  const digits = q.replace(/\D/g, "").slice(-10)
  const suggest = !q && !!vacancy
  const titleWords = suggest ? [...matchTokens(vacancy.title)] : []
  const roleFirst = titleWords.length
    ? [
        sql`CASE WHEN ${sql.join(
          titleWords.map((w) => sql`position(${w} IN lower(${s.leads.jobRole})) > 0`),
          sql` OR `,
        )} THEN 0 ELSE 1 END`,
      ]
    : []
  const query = db
    .select({
      id: s.leads.id,
      name: s.leads.name,
      jobRole: s.leads.jobRole,
      location: s.leads.location,
      stage: s.stageDefinitions.label,
      stageCategory: s.stageDefinitions.category,
      extra: skillColumns,
    })
    .from(s.leads)
    .innerJoin(s.stageDefinitions, eq(s.stageDefinitions.id, s.leads.stageId))
    .where(
      and(
        eq(s.leads.organisationId, organisationId),
        eq(s.leads.leadType, "candidate"),
        eq(s.leads.isDemo, employer.isDemo),
        isNull(s.leads.archivedAt),
        notInArray(s.leads.id, shared),
        q
          ? sql`(lower(${s.leads.name}) LIKE ${like} OR lower(${s.leads.jobRole}) LIKE ${like} OR lower(${s.leads.location}) LIKE ${like}${
              digits.length >= 4 ? sql` OR regexp_replace(${s.leads.phone}, '[^0-9]', '', 'g') LIKE ${`%${digits}%`}` : sql``
            })`
          : inArray(s.stageDefinitions.category, ["open", "on_hold"]),
      ),
    )
    .orderBy(...roleFirst, desc(s.leads.enquiryDate), desc(s.leads.id))
    .limit(suggest ? MATCHED_CANDIDATES : CHOICES)
  const rows = await query
  const byId = new Map(rows.map((r) => [r.id, r]))
  const choice = (r: (typeof rows)[number], reasons: string[]) => ({
    id: r.id,
    name: r.name,
    jobRole: r.jobRole,
    location: r.location,
    stage: r.stage,
    stageCategory: r.stageCategory,
    reasons,
  })
  if (!suggest) return { suggested: false, candidates: rows.map((r) => choice(r, [])) }
  const best = suggestedCandidates({ ...vacancy, status: "open" }, rows.map(matchCandidate), new Set(), 8)
  return { suggested: true, candidates: best.map((x) => choice(byId.get(x.candidate.id)!, x.reasons)) }
}

/**
 * Employers to choose from, by name: the first ones, those that match `search`, the one with `id`, or those named in a pasted message
 * (`text`). One more than CHOICES is read, so that the caller knows whether there are others.
 */
export async function employerChoices(
  db: DbOrTx,
  organisationId: string,
  { search = "", text, id }: { search?: string; text?: string; id?: string } = {},
) {
  const { name, contactPerson, location } = s.leads
  // The same words as readVacancy compares: letters and digits, one space between them.
  const words = (v: unknown) => sql`' ' || btrim(regexp_replace(lower(${v}), '[^[:alnum:]]+', ' ', 'g')) || ' '`
  const like = `%${search.toLowerCase().replace(/[\\%_]/g, "\\$&")}%`
  const rows = await db
    .select({ id: s.leads.id, name, contactPerson, location })
    .from(s.leads)
    .where(
      and(
        eq(s.leads.organisationId, organisationId),
        eq(s.leads.leadType, "employer"),
        isNull(s.leads.archivedAt),
        id ? sql`${s.leads.id}::text = ${id}` : undefined,
        search ? sql`(lower(${name}) LIKE ${like} OR lower(${contactPerson}) LIKE ${like} OR lower(${location}) LIKE ${like})` : undefined,
        text ? sql`length(${name}) > 2 AND position(${words(name)} IN ${words(sql`${text}::text`)}) > 0` : undefined,
      ),
    )
    .orderBy(...(text ? [desc(sql`length(${name})`)] : []), asc(name), asc(s.leads.id))
    .limit(CHOICES + 1)
  return { employers: rows.slice(0, CHOICES), more: rows.length > CHOICES }
}

/** Sent although they may not be on screen, so that a save which moves a vacancy to another tab is still confirmed. */
const LAST_CHANGED = 30

type VacanciesQuery = { view?: VacancyView; search?: string; employerId?: string; focus?: string; show?: number; /** Only the vacancies of employers assigned to this person. */ owner?: string }
const NO_FIGURES = { total: 0, any: false, rest: { open: 0, positions: 0, views: { open: 0, needs: 0, closed: 0, all: 0 } } }

/**
 * One part of the Vacancies page: the first `show` vacancies of a view, the ones changed last, the one to open, and everything else
 * only as counts. Counted and cut in the database, so the page costs the same with fifty vacancies as with fifty thousand.
 */
export async function vacanciesPageData(
  db: DbOrTx,
  organisationId: string,
  { view = "open", search = "", employerId = "", focus = "", show = VACANCY_PAGE, owner }: VacanciesQuery = {},
) {
  // Migration 0052 not applied yet (code deployed ahead of the database): employers still load
  // from the existing leads table and the page shows a friendly setup-pending state, no crash.
  const schemaStatus = await vacanciesStatus(db)
  const choices = await employerChoices(db, organisationId, { id: employerId })
  if (schemaStatus !== "ready") return { ...choices, ...NO_FIGURES, pageIds: [], vacancies: [], schemaMissing: true, schemaStatus }
  const q = search.toLowerCase()
  // The same rules as effectiveStatus and vacancyState (vacancy-view.ts).
  const result = await db.execute(sql`
    WITH shares AS (
      SELECT x.vacancy_id,
             count(*) FILTER (WHERE x.outcome = 'joined') AS joined,
             count(*) FILTER (WHERE x.outcome NOT IN ('joined', 'rejected', 'withdrawn')) AS active
      FROM candidate_submissions x
      JOIN leads c ON c.id = x.candidate_lead_id AND c.archived_at IS NULL
      WHERE x.organisation_id = ${organisationId}::uuid AND x.vacancy_id IS NOT NULL
      GROUP BY x.vacancy_id
    ), listed AS (
      SELECT v.id, v.positions, v.opened_date, v.title, v.updated_at, state.open,
             state.open AND coalesce(shares.joined, 0) < v.positions AND coalesce(shares.active, 0) = 0 AS needs,
             ${q} = '' OR position(${q} IN lower(concat_ws(chr(10), v.title, e.name, v.location, v.requirements))) > 0 AS found
      FROM vacancies v
      JOIN leads e ON e.id = v.employer_lead_id
      CROSS JOIN LATERAL (SELECT v.status = 'open' AND e.archived_at IS NULL AS open) state
      LEFT JOIN shares ON shares.vacancy_id = v.id
      WHERE v.organisation_id = ${organisationId}::uuid ${employerId ? sql`AND v.employer_lead_id::text = ${employerId}` : sql``}
        ${owner ? sql`AND lower(trim(e.assigned_to)) = ${owner.trim().toLowerCase()}` : sql``}
    ), matching AS (
      SELECT * FROM listed WHERE found AND ${{ open: sql`open`, needs: sql`needs`, closed: sql`NOT open`, all: sql`true` }[view]}
    ), page AS (
      SELECT id, row_number() OVER (ORDER BY opened_date DESC, title, id) AS place FROM matching
      ORDER BY place LIMIT ${show}
    ), sent AS (
      SELECT id FROM page
      UNION (SELECT id FROM listed ORDER BY updated_at DESC, id LIMIT ${LAST_CHANGED})
      UNION SELECT id FROM listed WHERE id::text = ${focus}
    )
    SELECT (SELECT count(*)::int FROM matching) AS total,
           EXISTS (SELECT 1 FROM listed) AS "any",
           (SELECT coalesce(json_agg(id ORDER BY place), '[]'::json) FROM page) AS "pageIds",
           (SELECT coalesce(json_agg(id), '[]'::json) FROM sent) AS "sentIds",
           (SELECT json_build_object(
              'open', count(*) FILTER (WHERE open),
              'positions', coalesce(sum(positions) FILTER (WHERE open), 0),
              'views', json_build_object('open', count(*) FILTER (WHERE open), 'needs', count(*) FILTER (WHERE needs),
                                         'closed', count(*) FILTER (WHERE NOT open), 'all', count(*)))
            FROM listed WHERE id NOT IN (SELECT id FROM sent)) AS rest
  `)
  type Figures = typeof NO_FIGURES & { pageIds: string[]; sentIds: string[] }
  const { sentIds, ...figures } = rowsOf(result)[0] as Figures
  if (!sentIds.length) return { ...choices, ...figures, vacancies: [], schemaMissing: false, schemaStatus }
  // Sequential on the one tx connection: Promise.all here pipelined 4 queries past
  // max_pipeline 1 and intermittently crashed Vacancies on direct load in production.
  const vacancies = await db
    .select(vacancyRow)
    .from(s.vacancies)
    .innerJoin(s.leads, eq(s.leads.id, s.vacancies.employerLeadId))
    .where(and(eq(s.vacancies.organisationId, organisationId), inArray(s.vacancies.id, sentIds)))
    .orderBy(desc(s.vacancies.openedDate), asc(s.vacancies.title), asc(s.vacancies.id))
  const submissions = await db
    // submissionRow reads candidateLead/employerLead aliases: both must be joined under
    // those aliases (joining plain leads left submission_candidate unbound and crashed
    // the whole Vacancies page in Postgres).
    .select({ ...submissionRow, candidateName: candidateLead.name })
    .from(s.candidateSubmissions)
    .innerJoin(candidateLead, eq(candidateLead.id, s.candidateSubmissions.candidateLeadId))
    .innerJoin(employerLead, eq(employerLead.id, s.candidateSubmissions.employerLeadId))
    .leftJoin(s.vacancies, eq(s.vacancies.id, s.candidateSubmissions.vacancyId))
    .where(
      and(
        eq(s.candidateSubmissions.organisationId, organisationId),
        inArray(s.candidateSubmissions.vacancyId, sentIds),
        isNull(candidateLead.archivedAt),
        isNull(employerLead.archivedAt),
      ),
    )
    .orderBy(desc(s.candidateSubmissions.sharedDate))
  const byVacancy = Map.groupBy(submissions, (x) => x.vacancyId)
  return {
    ...choices,
    ...figures,
    vacancies: vacancies.map(effectiveStatus).map((v) => ({
      ...v,
      updatedAt: v.updatedAt.toISOString(),
      submissions: (byVacancy.get(v.id) ?? []).map((x) => ({ ...x, updatedAt: x.updatedAt.toISOString() })),
    })),
    schemaMissing: false,
    schemaStatus,
  }
}
