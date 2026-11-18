/**
 * Meptor MIS database schema (PostgreSQL, Drizzle ORM).
 *
 * Groups:
 *  - Better Auth tables (user, session, account, verification)
 *  - Configuration (settings, stage_definitions, stage_aliases, lead_sources, source_aliases, lookup_values,
 *    exchange_rates, import_mappings)
 *  - Import staging (import_batches, import_rows, import_row_issues)
 *  - Business records (leads, hr_service_leads, lead_snapshots, lead_stage_events, income_entries,
 *    income_payments, targets)
 *  - Audit (audit_logs)
 */
import { sql } from "drizzle-orm"
import {
  bigint,
  bigserial,
  boolean,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core"

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" })
const day = (name: string) => date(name, { mode: "string" })
const money = (name: string) => numeric(name, { precision: 16, scale: 2, mode: "number" })

// ───────────────────────────────────────────── Better Auth
export const user = pgTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").notNull().default(false),
  image: text("image"),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
  role: text("role").default("viewer"),
  banned: boolean("banned").default(false),
  banReason: text("ban_reason"),
  banExpires: ts("ban_expires"),
})

export const session = pgTable(
  "session",
  {
    id: text("id").primaryKey(),
    expiresAt: ts("expires_at").notNull(),
    token: text("token").notNull().unique(),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    impersonatedBy: text("impersonated_by"),
  },
  (t) => [index("session_user_idx").on(t.userId)]
)

export const account = pgTable(
  "account",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: ts("access_token_expires_at"),
    refreshTokenExpiresAt: ts("refresh_token_expires_at"),
    scope: text("scope"),
    password: text("password"),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [index("account_user_idx").on(t.userId)]
)

export const verification = pgTable(
  "verification",
  {
    id: text("id").primaryKey(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: ts("expires_at").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [index("verification_identifier_idx").on(t.identifier)]
)

// ───────────────────────────────────────────── Configuration
/** Key/value application settings (reporting rules, currencies, data mode…). */
export const settings = pgTable("settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
  updatedBy: text("updated_by").references(() => user.id, { onDelete: "set null" }),
})

/**
 * Pipeline stages per lead type. `rank` > 0 for pipeline stages (ordered); side statuses (lost / on hold)
 * have rank NULL. `category`: open | won | lost | on_hold.
 */
export const stageDefinitions = pgTable(
  "stage_definitions",
  {
    id: serial("id").primaryKey(),
    leadType: text("lead_type").notNull(),
    key: text("key").notNull(),
    label: text("label").notNull(),
    rank: integer("rank"),
    category: text("category").notNull().default("open"),
    /** Label used in the Weekly / Monthly MIS rows (from the Weekly Update Sheet). Null = not reported as a row. */
    reportLabel: text("report_label"),
    /** Import field holding the date this stage was reached (e.g. cv_shared_date) → confirmed history. */
    dateField: text("date_field"),
    isActive: boolean("is_active").notNull().default(true),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (t) => [uniqueIndex("stage_type_key_uq").on(t.leadType, t.key)]
)

/** Alternative names that map an exported stage value to a stage definition. */
export const stageAliases = pgTable(
  "stage_aliases",
  {
    id: serial("id").primaryKey(),
    leadType: text("lead_type").notNull(),
    alias: text("alias").notNull(), // normalised (lower-case, trimmed, single spaces)
    stageId: integer("stage_id")
      .notNull()
      .references(() => stageDefinitions.id, { onDelete: "cascade" }),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("stage_alias_uq").on(t.leadType, t.alias)]
)

/** Lead sources. `platform` groups them for reporting: google | meta | other. */
export const leadSources = pgTable("lead_sources", {
  id: serial("id").primaryKey(),
  name: text("name").notNull().unique(),
  platform: text("platform").notNull().default("other"),
  isActive: boolean("is_active").notNull().default(true),
  sortOrder: integer("sort_order").notNull().default(0),
})

export const sourceAliases = pgTable("source_aliases", {
  id: serial("id").primaryKey(),
  alias: text("alias").notNull().unique(), // normalised
  sourceId: integer("source_id")
    .notNull()
    .references(() => leadSources.id, { onDelete: "cascade" }),
  createdAt: ts("created_at").notNull().defaultNow(),
})

/** Editable lists: hr_service_type, non_conversion_reason, payment_model. */
export const lookupValues = pgTable(
  "lookup_values",
  {
    id: serial("id").primaryKey(),
    list: text("list").notNull(),
    value: text("value").notNull(),
    isActive: boolean("is_active").notNull().default(true),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (t) => [uniqueIndex("lookup_list_value_uq").on(t.list, t.value)]
)

/** Only verified rates (with a source) are ever used to combine currencies. */
export const exchangeRates = pgTable(
  "exchange_rates",
  {
    id: serial("id").primaryKey(),
    fromCurrency: text("from_currency").notNull(),
    toCurrency: text("to_currency").notNull(),
    rate: numeric("rate", { precision: 18, scale: 8, mode: "number" }).notNull(),
    effectiveFrom: day("effective_from").notNull(),
    verified: boolean("verified").notNull().default(false),
    source: text("source"),
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("fx_uq").on(t.fromCurrency, t.toCurrency, t.effectiveFrom)]
)

/** Saved column mappings: internal field key → file column header. */
export const importMappings = pgTable(
  "import_mappings",
  {
    id: serial("id").primaryKey(),
    dataType: text("data_type").notNull(),
    name: text("name").notNull(),
    columnMap: jsonb("column_map").$type<Record<string, string>>().notNull(),
    dateFormat: text("date_format").notNull().default("DMY"),
    defaultCurrency: text("default_currency"),
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("mapping_type_name_uq").on(t.dataType, t.name)]
)

// ───────────────────────────────────────────── Import staging
export const importBatches = pgTable(
  "import_batches",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    dataType: text("data_type").notNull(),
    /** staged → committing → committed | cancelled | failed */
    status: text("status").notNull().default("staged"),
    originalFilename: text("original_filename").notNull(),
    fileHash: text("file_hash").notNull(),
    fileSize: integer("file_size").notNull(),
    storageKey: text("storage_key").notNull(),
    sheetName: text("sheet_name"),
    columnMap: jsonb("column_map").$type<Record<string, string>>().notNull(),
    dateFormat: text("date_format").notNull().default("DMY"),
    defaultCurrency: text("default_currency"),
    /** "As-of" date of the export – used for snapshots and observed stage changes. */
    reportingDate: day("reporting_date").notNull(),
    uploadedBy: text("uploaded_by").references(() => user.id, { onDelete: "set null" }),
    uploadedAt: ts("uploaded_at").notNull().defaultNow(),
    committedBy: text("committed_by").references(() => user.id, { onDelete: "set null" }),
    committedAt: ts("committed_at"),
    totalRows: integer("total_rows").notNull().default(0),
    newRows: integer("new_rows").notNull().default(0),
    updatedRows: integer("updated_rows").notNull().default(0),
    unchangedRows: integer("unchanged_rows").notNull().default(0),
    duplicateRows: integer("duplicate_rows").notNull().default(0),
    reviewRows: integer("review_rows").notNull().default(0),
    rejectedRows: integer("rejected_rows").notNull().default(0),
    warningRows: integer("warning_rows").notNull().default(0),
    unmappedColumns: jsonb("unmapped_columns").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    duplicateOfBatchId: uuid("duplicate_of_batch_id"),
    errorMessage: text("error_message"),
    isDemo: boolean("is_demo").notNull().default(false),
  },
  (t) => [
    index("batch_type_status_idx").on(t.dataType, t.status),
    index("batch_hash_idx").on(t.fileHash),
    index("batch_reporting_date_idx").on(t.reportingDate),
  ]
)

/**
 * One staged row. status: new | update | unchanged | duplicate_in_file | possible_duplicate | invalid.
 * decision: include | exclude (user choice for possible duplicates). result: what the commit did.
 */
export const importRows = pgTable(
  "import_rows",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    batchId: uuid("batch_id")
      .notNull()
      .references(() => importBatches.id, { onDelete: "cascade" }),
    rowNumber: integer("row_number").notNull(),
    raw: jsonb("raw").$type<Record<string, unknown>>().notNull(),
    normalized: jsonb("normalized").$type<Record<string, unknown>>().notNull(),
    externalId: text("external_id"),
    status: text("status").notNull(),
    decision: text("decision"),
    matchedRecordId: text("matched_record_id"),
    changes: jsonb("changes").$type<Record<string, { from: unknown; to: unknown }>>(),
    result: text("result"),
  },
  (t) => [index("import_rows_batch_status_idx").on(t.batchId, t.status), index("import_rows_batch_row_idx").on(t.batchId, t.rowNumber)]
)

export const importRowIssues = pgTable(
  "import_row_issues",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    batchId: uuid("batch_id")
      .notNull()
      .references(() => importBatches.id, { onDelete: "cascade" }),
    rowId: bigint("row_id", { mode: "number" })
      .notNull()
      .references(() => importRows.id, { onDelete: "cascade" }),
    field: text("field"),
    severity: text("severity").notNull(), // error | warning
    code: text("code").notNull(),
    message: text("message").notNull(),
    value: text("value"),
  },
  (t) => [index("issues_batch_idx").on(t.batchId), index("issues_row_idx").on(t.rowId)]
)

// ───────────────────────────────────────────── Business records
/** Candidate, employer and HR-service leads (lead_type: candidate | employer | hr_service). */
export const leads = pgTable(
  "leads",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    leadType: text("lead_type").notNull(),
    externalId: text("external_id"),
    name: text("name").notNull(),
    contactPerson: text("contact_person"),
    phone: text("phone"),
    email: text("email"),
    enquiryDate: day("enquiry_date").notNull(),
    sourceRaw: text("source_raw"),
    sourceId: integer("source_id").references(() => leadSources.id, { onDelete: "set null" }),
    platform: text("platform").notNull().default("other"),
    stageId: integer("stage_id")
      .notNull()
      .references(() => stageDefinitions.id),
    stageRaw: text("stage_raw"),
    jobRole: text("job_role"),
    location: text("location"),
    assignedTo: text("assigned_to"),
    positionsRequired: integer("positions_required"),
    feeDiscussion: text("fee_discussion"),
    paymentModel: text("payment_model"),
    recruitmentStatus: text("recruitment_status"),
    placementStatus: text("placement_status"),
    nextFollowUpDate: day("next_follow_up_date"),
    lastContactedDate: day("last_contacted_date"),
    nonConversionReason: text("non_conversion_reason"),
    notes: text("notes"),
    /** Milestone dates as exported (e.g. cv_shared_date) for display. */
    milestoneDates: jsonb("milestone_dates").$type<Record<string, string>>().notNull().default(sql`'{}'::jsonb`),
    /** Extra columns from the file that are not mapped to a field. Kept, never dropped. */
    extra: jsonb("extra").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    isDemo: boolean("is_demo").notNull().default(false),
    createdBatchId: uuid("created_batch_id").references(() => importBatches.id, { onDelete: "set null" }),
    updatedBatchId: uuid("updated_batch_id").references(() => importBatches.id, { onDelete: "set null" }),
    lastSeenOn: day("last_seen_on"),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("leads_type_external_uq").on(t.leadType, t.externalId).where(sql`${t.externalId} is not null`),
    index("leads_type_enquiry_idx").on(t.leadType, t.enquiryDate),
    index("leads_stage_idx").on(t.stageId),
    index("leads_phone_idx").on(t.phone),
    index("leads_email_idx").on(t.email),
  ]
)

/** HR-service specific fields (1:1 with leads where lead_type = hr_service). */
export const hrServiceLeads = pgTable("hr_service_leads", {
  leadId: uuid("lead_id")
    .primaryKey()
    .references(() => leads.id, { onDelete: "cascade" }),
  serviceType: text("service_type"),
  consultationDate: day("consultation_date"),
  commercialDiscussionDate: day("commercial_discussion_date"),
  proposalDate: day("proposal_date"),
  agreementDate: day("agreement_date"),
  followUpDate: day("follow_up_date"),
  conversionStatus: text("conversion_status"),
})

/** The state of a lead as seen in one import (as-of the batch reporting date). */
export const leadSnapshots = pgTable(
  "lead_snapshots",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    leadId: uuid("lead_id")
      .notNull()
      .references(() => leads.id, { onDelete: "cascade" }),
    batchId: uuid("batch_id")
      .notNull()
      .references(() => importBatches.id, { onDelete: "cascade" }),
    asOf: day("as_of").notNull(),
    stageId: integer("stage_id")
      .notNull()
      .references(() => stageDefinitions.id),
    data: jsonb("data").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("snapshot_lead_batch_uq").on(t.leadId, t.batchId), index("snapshot_lead_asof_idx").on(t.leadId, t.asOf)]
)

/**
 * Stage history. event_source:
 *  - confirmed: the export contained the date the stage was reached
 *  - observed:  the stage changed between two imports (event_date = later import date,
 *               observed_from = earlier import date). Precision = the interval.
 *  - baseline:  first time we saw the lead; date unknown → never counted as reached in a period.
 */
export const leadStageEvents = pgTable(
  "lead_stage_events",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    leadId: uuid("lead_id")
      .notNull()
      .references(() => leads.id, { onDelete: "cascade" }),
    stageId: integer("stage_id")
      .notNull()
      .references(() => stageDefinitions.id),
    eventSource: text("event_source").notNull(),
    eventDate: day("event_date").notNull(),
    observedFrom: day("observed_from"),
    batchId: uuid("batch_id").references(() => importBatches.id, { onDelete: "set null" }),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("stage_event_uq").on(t.leadId, t.stageId, t.eventSource, t.eventDate),
    index("stage_event_date_idx").on(t.eventDate),
    index("stage_event_lead_idx").on(t.leadId),
  ]
)

/** income_type: candidate | employer | hr_service. status: proposed | expected | invoiced | partly_paid | paid | cancelled */
export const incomeEntries = pgTable(
  "income_entries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    externalId: text("external_id").notNull(),
    incomeDate: day("income_date").notNull(),
    incomeType: text("income_type").notNull(),
    relatedExternalId: text("related_external_id"),
    relatedLeadId: uuid("related_lead_id").references(() => leads.id, { onDelete: "set null" }),
    status: text("status").notNull(),
    amount: money("amount").notNull(),
    currency: text("currency").notNull(),
    invoiceDate: day("invoice_date"),
    notes: text("notes"),
    extra: jsonb("extra").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    isDemo: boolean("is_demo").notNull().default(false),
    createdBatchId: uuid("created_batch_id").references(() => importBatches.id, { onDelete: "set null" }),
    updatedBatchId: uuid("updated_batch_id").references(() => importBatches.id, { onDelete: "set null" }),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("income_external_uq").on(t.externalId), index("income_type_date_idx").on(t.incomeType, t.incomeDate)]
)

/** Actual money received. Collected income is ALWAYS calculated from these rows by payment_date. */
export const incomePayments = pgTable(
  "income_payments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    incomeEntryId: uuid("income_entry_id")
      .notNull()
      .references(() => incomeEntries.id, { onDelete: "cascade" }),
    paymentDate: day("payment_date").notNull(),
    amount: money("amount").notNull(),
    currency: text("currency").notNull(),
    reference: text("reference"),
    dedupeKey: text("dedupe_key").notNull(),
    batchId: uuid("batch_id").references(() => importBatches.id, { onDelete: "set null" }),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("payment_dedupe_uq").on(t.incomeEntryId, t.dedupeKey), index("payment_date_idx").on(t.paymentDate)]
)

/** period_type: month | quarter | year. income_type: candidate | employer | hr_service | all */
export const targets = pgTable(
  "targets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    periodType: text("period_type").notNull().default("month"),
    periodStart: day("period_start").notNull(),
    incomeType: text("income_type").notNull(),
    targetAmount: money("target_amount").notNull(),
    currency: text("currency").notNull(),
    notes: text("notes"),
    isDemo: boolean("is_demo").notNull().default(false),
    batchId: uuid("batch_id").references(() => importBatches.id, { onDelete: "set null" }),
    updatedBy: text("updated_by").references(() => user.id, { onDelete: "set null" }),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("target_uq").on(t.periodType, t.periodStart, t.incomeType, t.currency)]
)

// ───────────────────────────────────────────── Audit
export const auditLogs = pgTable(
  "audit_logs",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
    userEmail: text("user_email"),
    action: text("action").notNull(),
    entity: text("entity"),
    entityId: text("entity_id"),
    details: jsonb("details").$type<Record<string, unknown>>(),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("audit_created_idx").on(t.createdAt), index("audit_action_idx").on(t.action)]
)
