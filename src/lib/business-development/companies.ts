/** Business Development: companies. Public entry point remains ./service (barrel). */
import "server-only"
import { and, asc, desc, eq, gt, or, sql, type SQL } from "drizzle-orm"
import { getCurrentOrgId, getUserDb } from "@/db/rls"
import { z } from "zod"
import * as s from "@/db/schema"
import { PermissionError } from "@/lib/session"
import {
  clampPageSize,
  decodeCursor,
  finishKeysetPage,
  keysetPredicate,
  parseDirCursor,
  queryDescending,
  splitCursorPage,
} from "@/lib/pagination"
import { BusinessRuleError, COMPANY_NAME_RULE, companyNameKey, DuplicateCompanyError, normaliseContact } from "./rules"
import {
  clean,
  phoneField,
  audit,
  bd,
  bdRead,
  requirePermission,
  manage,
  PAGE_SIZE,
  HISTORY_PAGE_SIZE,
  like,
  diff,
  opt,
  phoneMatch,
  likePat,
  companyCols,
  enquiryCols,
  notArchived,
  notArchivedSql,
  archiveInfo,
  assertActive,
  insertBdRow,
  withoutKey,
  creatorName,
} from "./shared"
import { submissionRecordId } from "@/lib/submission-id"
import type { SubmissionInput } from "./submission-retry"
import { assignableEmployees, bdLookups } from "./settings"
import { inTurn } from "@/lib/in-turn"

const companyNameKeySql = sql`regexp_replace(btrim(regexp_replace(regexp_replace(lower(${s.bdCompanies.name}), ${COMPANY_NAME_RULE.drop}, '', 'g'), ${COMPANY_NAME_RULE.space}, ' ', 'g')), ${COMPANY_NAME_RULE.suffix}, '')`

/** Same name, phone or e-mail as an existing company (undefined when there is nothing to compare). */
function sameCompany(input: { name?: string | null; phone?: string | null; email?: string | null }): SQL | undefined {
  const name = companyNameKey(input.name),
    phone = normaliseContact(input.phone),
    email = input.email?.trim().toLowerCase()
  const conds = [
    name ? sql`${companyNameKeySql} = ${name}` : undefined,
    phone ? phoneMatch(phone) : undefined,
    email ? sql`lower(coalesce(${s.bdCompanies.email}, '')) = ${email}` : undefined,
  ].filter((x): x is SQL => Boolean(x))
  return conds.length ? or(...conds) : undefined
}

const companyInput = z.object({
  name: z.string().trim().min(1, "Company name is required.").max(180),
  industry: z.string().max(120).optional(),
  contact: z.string().max(180).optional(),
  phone: phoneField,
  email: z.union([z.literal(""), z.email()]).optional(),
  address: z.string().max(600).optional(),
  notes: z.string().max(4000).optional(),
})

async function _listCompanies(search = "") {
  const me = await requirePermission("bd:view")
  const db = getUserDb()
  const needle = `%${search.trim().replace(/[\%_]/g, "\\$&")}%`
  const filter = search.trim()
    ? or(
        sql`${s.bdCompanies.name} ilike ${needle}`,
        sql`${s.bdCompanies.phone} ilike ${needle}`,
        sql`${s.bdCompanies.email} ilike ${needle}`,
      )
    : undefined
  const scope =
    me.role === "employee"
      ? sql`exists (select 1 from bd_enquiries e where e.company_id = "bd_companies"."id" and e.assignee_id = ${me.id}${notArchivedSql("e")})`
      : undefined
  return db
    .select(companyCols)
    .from(s.bdCompanies)
    .where(and(filter, scope, notArchived(s.bdCompanies.archivedAt)))
    .orderBy(asc(s.bdCompanies.name))
    .limit(100)
}

async function _companyDetail(companyId: string) {
  const me = await requirePermission("bd:view")
  if (!z.uuid().safeParse(companyId).success) return null
  const db = getUserDb()
  const [company] = await db
    .select({ ...companyCols, createdByName: creatorName(s.bdCompanies.createdBy) })
    .from(s.bdCompanies)
    .where(eq(s.bdCompanies.id, companyId))
  if (!company) return null
  // Employee scope in SQL (was: load every enquiry of the company, filter in JS). Archive state rides
  // along. One after another: they share one transaction (see inTurn).
  const [enquiries, archive] = await inTurn(
    () => db
      .select(enquiryCols)
      .from(s.bdEnquiries)
      .where(
        and(
          eq(s.bdEnquiries.companyId, companyId),
          notArchived(s.bdEnquiries.archivedAt),
          me.role === "employee" ? eq(s.bdEnquiries.assigneeId, me.id) : undefined,
        ),
      )
      .orderBy(desc(s.bdEnquiries.enquiryDate)),
    () => archiveInfo("company", companyId),
  )
  if (me.role === "employee" && !enquiries.length) throw new PermissionError()
  return { company, enquiries, archive }
}

/**
 * `confirmDuplicate: false` refuses a company that already exists (DuplicateCompanyError); omit it to save and only
 * report the match. The check runs in the saving transaction behind a per-organisation lock, so two people (or two
 * clicks) saving the same company at once cannot both pass it.
 */
async function _createCompany(input: {
  confirmDuplicate?: boolean
  name: string
  industry?: string
  contact?: string
  phone?: string
  email?: string
  address?: string
  notes?: string
} & SubmissionInput) {
  const me = await manage()
  // The same form sent again finds the company it already created by this id, instead of a "duplicate" warning about it.
  const submissionId = submissionRecordId(getCurrentOrgId()!, me.id, input.submissionKey)
  const refuseDuplicate = input.confirmDuplicate === false
  input = companyInput.parse(input)
  const name = input.name.trim().slice(0, 180)
  if (!name) throw new BusinessRuleError("Company name is required.")
  const phone = clean(input.phone, 80)
  const email = clean(input.email, 180)?.toLowerCase() ?? null
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new BusinessRuleError("Enter a valid email address.")
  const db = getUserDb()
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`bd-company:${getCurrentOrgId()}`}, 0))`)
    if (submissionId) {
      const [saved] = await tx.select(companyCols).from(s.bdCompanies).where(eq(s.bdCompanies.id, submissionId))
      if (saved) return { company: saved, possibleDuplicate: null }
    }
    const matches = await tx
      .select({ id: s.bdCompanies.id, name: s.bdCompanies.name })
      .from(s.bdCompanies)
      .where(and(notArchived(s.bdCompanies.archivedAt), sameCompany({ name, phone, email })))
      .orderBy(asc(s.bdCompanies.createdAt), asc(s.bdCompanies.id))
      .limit(10)
    if (refuseDuplicate && matches.length) throw new DuplicateCompanyError(matches.map((d) => d.name))
    const duplicate = matches[0]?.id ?? null
    const company = await insertBdRow(tx, s.bdCompanies, companyCols, {
      id: submissionId ?? undefined,
      organisationId: getCurrentOrgId()!,
      name,
      industry: clean(input.industry, 120),
      contact: clean(input.contact, 180),
      phone,
      email,
      address: clean(input.address, 600),
      notes: clean(input.notes),
      createdBy: me.id,
    })
    await audit(tx, me, "company.create", "bd_company", company.id, { name, possibleDuplicateOf: duplicate })
    return { company, possibleDuplicate: duplicate }
  })
}

const companyUpdateInput = companyInput.extend({ companyId: z.uuid() })

async function _updateCompany(input: z.input<typeof companyUpdateInput>) {
  const me = await manage()
  const parsed = companyUpdateInput.parse(input)
  const db = getUserDb()
  return db.transaction(async (tx) => {
    const [company] = await tx.select(companyCols).from(s.bdCompanies).where(eq(s.bdCompanies.id, parsed.companyId)).for("update")
    if (!company) throw new BusinessRuleError("Company not found.")
    await assertActive("company", company.id)
    const next = {
      name: parsed.name.trim().slice(0, 180),
      industry: opt(parsed.industry, (v) => clean(v, 120)),
      contact: opt(parsed.contact, (v) => clean(v, 180)),
      phone: opt(parsed.phone, (v) => clean(v, 80)),
      email: opt(parsed.email, (v) => clean(v, 180)?.toLowerCase() ?? null),
      address: opt(parsed.address, (v) => clean(v, 600)),
      notes: opt(parsed.notes, (v) => clean(v)),
    }
    const changes = diff(company as unknown as Record<string, unknown>, next)
    const set = Object.fromEntries(Object.keys(changes).map((k) => [k, next[k as keyof typeof next]]))
    if (!Object.keys(changes).length) return { company, changed: false, possibleDuplicate: null as string | null }
    const email = next.email === undefined ? company.email : next.email
    const [dup] = await tx
      .select({ id: s.bdCompanies.id })
      .from(s.bdCompanies)
      .where(
        and(
          notArchived(s.bdCompanies.archivedAt),
          sql`${s.bdCompanies.id} <> ${company.id}`,
          sameCompany({ name: next.name, phone: next.phone ?? company.phone, email }),
        ),
      )
      .limit(1)
    const [updated] = await tx
      .update(s.bdCompanies)
      .set({ ...set, updatedAt: new Date() })
      .where(eq(s.bdCompanies.id, company.id))
      .returning(companyCols)
    await tx.insert(s.bdCompanyHistory).values({ organisationId: getCurrentOrgId()!, companyId: company.id, changes, actorId: me.id })
    await audit(tx, me, "company.update", "bd_company", company.id, { changes, possibleDuplicateOf: dup?.id ?? null })
    return { company: updated, changed: true, possibleDuplicate: dup?.id ?? null }
  })
}

/** Duplicate candidates for a company (exact name, normalised phone or email). Used before creation to warn the user. */
async function _findCompanyDuplicates(input: { name?: string; phone?: string; email?: string }) {
  await requirePermission("bd:view")
  const match = sameCompany(input)
  if (!match) return []
  return getUserDb()
    .select({ id: s.bdCompanies.id, name: s.bdCompanies.name, phone: s.bdCompanies.phone, email: s.bdCompanies.email })
    .from(s.bdCompanies)
    .where(and(notArchived(s.bdCompanies.archivedAt), match))
    .limit(10)
}

async function _companyHistory(companyId: string, cursor?: string | null) {
  await requirePermission("bd:view")
  const { dir, cursor: cur } = parseDirCursor(cursor)
  const t = s.bdCompanyHistory,
    size = HISTORY_PAGE_SIZE,
    back = queryDescending(true, dir)
  const rows = await getUserDb()
    .select({ h: t, actor: s.user.name, ck: sql<string>`${t.changedAt}::text`, total: sql<number>`(select count(*)::int from bd_company_history where company_id = ${companyId})` })
    .from(t)
    .leftJoin(s.user, eq(s.user.id, t.actorId))
    .where(and(eq(t.companyId, z.uuid().parse(companyId)), keysetPredicate(t.changedAt, t.id, cur, dir, true, "timestamptz")))
    .orderBy(back ? desc(t.changedAt) : asc(t.changedAt), back ? desc(t.id) : asc(t.id))
    .limit(size + 1)
  // Total rides along so detail sub-lists read "Showing 1–25 of 40 records" like every main list,
  // not a bare range on one page and "on this page" on the next.
  return {
    ...finishKeysetPage(
      rows,
      size,
      dir,
      !!cur,
      (r) => r.ck,
      (r) => r.h.id,
    ),
    total: rows[0]?.total ?? 0,
  }
}

async function _companyPage(opts: { search?: string; page?: number; cursor?: string | null } = {}) {
  const me = await requirePermission("bd:view")
  const { dir, cursor: cur } = parseDirCursor(opts.cursor)
  const db = getUserDb(),
    q = opts.search?.trim() ?? ""
  const where = and(
    q
      ? or(
          sql`${s.bdCompanies.name} ilike ${like(q)}`,
          sql`${s.bdCompanies.phone} ilike ${like(q)}`,
          sql`${s.bdCompanies.email} ilike ${like(q)}`,
          sql`${s.bdCompanies.contact} ilike ${like(q)}`,
          sql`${s.bdCompanies.industry} ilike ${like(q)}`,
        )
      : undefined,
    me.role === "employee"
      ? sql`exists (select 1 from bd_enquiries e where e.company_id = "bd_companies"."id" and e.assignee_id = ${me.id}${notArchivedSql("e")})`
      : undefined,
    notArchived(s.bdCompanies.archivedAt),
  )
  const size = PAGE_SIZE
  const keyset = keysetPredicate(s.bdCompanies.name, s.bdCompanies.id, cur, dir, false, "text")
  // Total as a window count in the same statement (was count-then-rows: 2 round trips on pool max 1).
  const rows = await db
    .select({
      total: sql<number>`count(*) over ()::int`,
      company: companyCols,
      enquiries: sql<number>`(select count(*)::int from bd_enquiries e where e.company_id = "bd_companies"."id"${notArchivedSql("e")}${me.role === "employee" ? sql` and e.assignee_id = ${me.id}` : sql``})`,
    })
    .from(s.bdCompanies)
    .where(and(where, keyset))
    .orderBy(
      queryDescending(false, dir) ? desc(s.bdCompanies.name) : asc(s.bdCompanies.name),
      queryDescending(false, dir) ? desc(s.bdCompanies.id) : asc(s.bdCompanies.id),
    )
    .limit(size + 1)
  // Empty cursor page has no row for the window count to ride on: only then pay for a count query.
  const total =
    rows[0]?.total ??
    (cur
      ? (
          await db
            .select({ total: sql<number>`count(*)::int` })
            .from(s.bdCompanies)
            .where(where)
        )[0].total
      : 0)
  return {
    ...finishKeysetPage(
      rows.map((r) => withoutKey(r, "total")),
      size,
      dir,
      !!cur,
      (r) => r.company.name,
      (r) => r.company.id,
    ),
    total: Number(total),
    page: 1,
  }
}

async function _listCompaniesCursor(search = "", cursorRaw?: string | null, pageSize = 50) {
  const me = await requirePermission("bd:view")
  const db = getUserDb()
  const q = search.trim()
  const filter = q
    ? or(
        sql`${s.bdCompanies.name} ilike ${likePat(q)}`,
        sql`${s.bdCompanies.phone} ilike ${likePat(q)}`,
        sql`${s.bdCompanies.email} ilike ${likePat(q)}`,
      )
    : undefined
  const scope =
    me.role === "employee"
      ? sql`exists (select 1 from bd_enquiries e where e.company_id = "bd_companies"."id" and e.assignee_id = ${me.id}${notArchivedSql("e")})`
      : undefined
  const cur = decodeCursor(cursorRaw ?? null)
  // orderBy asc name, asc id; keyset: (name,id) > (k,id)
  const keyset = cur ? or(gt(s.bdCompanies.name, cur.k), and(eq(s.bdCompanies.name, cur.k), gt(s.bdCompanies.id, cur.id))) : undefined
  const size = clampPageSize(pageSize, 50, 100)
  const rows = await db
    .select(companyCols)
    .from(s.bdCompanies)
    .where(and(filter, scope, keyset, notArchived(s.bdCompanies.archivedAt)))
    .orderBy(asc(s.bdCompanies.name), asc(s.bdCompanies.id))
    .limit(size + 1)
  return splitCursorPage(
    rows,
    size,
    (r) => r.name,
    (r) => r.id,
  )
}

/** Company detail page data in ONE bd() context (detail + lookups + assignees + history): the page
 *  used to open four top-level BD contexts, serialised on the single pooled socket. */
async function _companyDetailPageData(companyId: string, historyCursor?: string) {
  const detail = await companyDetail(companyId)
  if (!detail) return null
  const [lookups, employees, history] = await inTurn(() => bdLookups(), () => assignableEmployees(), () => companyHistory(companyId, historyCursor))
  return { detail, ...lookups, employees, history }
}

export const companyDetailPageData = bdRead("companyDetailPageData", _companyDetailPageData)
export const listCompaniesCursor = bdRead("listCompaniesCursor", _listCompaniesCursor)
export const listCompanies = bdRead("listCompanies", _listCompanies)
export const companyDetail = bdRead("companyDetail", _companyDetail)
export const createCompany = bd(_createCompany)
export const updateCompany = bd(_updateCompany)
export const findCompanyDuplicates = bd(_findCompanyDuplicates)
export const companyHistory = bdRead("companyHistory", _companyHistory)
export const companyPage = bdRead("companyPage", _companyPage)
