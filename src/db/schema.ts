/**
 * Meptor MIS database schema (PostgreSQL, Drizzle ORM).
 *
 * Groups:
 *  - Better Auth tables (user, session, account, verification, rate_limit)
 *  - Configuration (settings, stage_definitions, stage_aliases, lead_sources, source_aliases, lookup_values,
 *    exchange_rates, import_mappings)
 *  - Import staging (import_batches, import_rows, import_row_issues)
 *  - Business records (leads, hr_service_leads, lead_snapshots, lead_stage_events, income_entries,
 *    income_payments, targets)
 *  - Audit (audit_logs)
 */
import { relations, sql } from "drizzle-orm"
import {
  type AnyPgColumn,
  bigint,
  bigserial,
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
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
  twoFactorEnabled: boolean("two_factor_enabled").notNull().default(false),
})

/** Better Auth encrypted TOTP secret and one-time hashed recovery codes. Only the auth database role may access it. */
export const twoFactor = pgTable("two_factor", {
  id: text("id").primaryKey(),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  secret: text("secret").notNull(),
  backupCodes: text("backup_codes").notNull(),
  verified: boolean("verified").notNull().default(false),
  failedVerificationCount: integer("failed_verification_count").notNull().default(0),
  lockedUntil: ts("locked_until"),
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
    activeOrganisationId: uuid("active_organisation_id").references(() => organisations.id, { onDelete: "set null" }),
  },
  (t) => [index("session_user_idx").on(t.userId), index("session_active_org_idx").on(t.activeOrganisationId)],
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
  (t) => [index("account_user_idx").on(t.userId)],
)

// Better Auth reads a session (and an account) together with its user through these.
export const sessionRelations = relations(session, ({ one }) => ({ user: one(user, { fields: [session.userId], references: [user.id] }) }))
export const accountRelations = relations(account, ({ one }) => ({ user: one(user, { fields: [account.userId], references: [user.id] }) }))
export const userRelations = relations(user, ({ many }) => ({ accounts: many(account) }))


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
  (t) => [index("verification_identifier_idx").on(t.identifier)],
)

/**
 * Better Auth rate-limit counters (login throttling). Stored in the database - not in memory - because serverless
 * instances (Vercel) do not share memory, so an in-memory limiter would never actually block anyone.
 * Only the auth role (meptor_auth) can read or write it.
 */
export const rateLimit = pgTable(
  "rate_limit",
  {
    id: text("id").primaryKey(),
    key: text("key").notNull(),
    count: integer("count").notNull(),
    lastRequest: bigint("last_request", { mode: "number" }).notNull(),
  },
  (t) => [uniqueIndex("rate_limit_key_unique").on(t.key)],
)

export const demoRequestSubmissions = pgTable("demo_request_submissions", {
  idempotencyKey: uuid("idempotency_key").primaryKey(),
  status: text("status").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
})

export const demoRequests = pgTable(
  "demo_requests",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    name: text("name").notNull(),
    email: text("email").notNull(),
    phone: text("phone"),
    company: text("company").notNull(),
    teamSize: text("team_size"),
    message: text("message"),
    intent: text("intent").notNull().default("demo"),
    modules: jsonb("modules").notNull().default({}),
    status: text("status").notNull().default("new"),
    emailDeliveryStatus: text("email_delivery_status").notNull().default("pending"),
    idempotencyKey: uuid("idempotency_key").notNull().unique(),
    emailProviderId: text("email_provider_id"),
    emailLastError: text("email_last_error"),
    emailAttempts: integer("email_attempts").notNull().default(0),
    emailLastAttemptAt: ts("email_last_attempt_at"),
    emailSentAt: ts("email_sent_at"),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    check("demo_requests_intent_check", sql`${t.intent} in ('demo', 'buy')`),
    check("demo_requests_status_check", sql`${t.status} in ('new', 'contacted', 'qualified', 'rejected')`),
    check("demo_requests_email_delivery_status_check", sql`${t.emailDeliveryStatus} in ('pending', 'sending', 'sent', 'failed')`),
    index("demo_requests_created_at_idx").on(t.createdAt),
    index("demo_requests_status_idx").on(t.status, t.createdAt),
    index("demo_requests_email_status_idx").on(t.emailDeliveryStatus, t.createdAt),
  ],
)

// ───────────────────────────────────────────── Organisations (Multi-Tenancy)
export const organisations = pgTable(
  "organisations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    status: text("status").notNull().default("active"),
    plan: text("plan").notNull().default("free"),
    region: text("region"),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("organisations_slug_unique").on(t.slug), index("organisations_status_idx").on(t.status)],
)

export const organisationMembers = pgTable(
  "organisation_members",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organisationId: uuid("organisation_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    role: text("role").notNull().default("viewer"),
    isDefault: boolean("is_default").notNull().default(false),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("organisation_members_org_user_unique").on(t.organisationId, t.userId),
    index("organisation_members_user_idx").on(t.userId),
  ],
)

export const organisationSettings = pgTable(
  "organisation_settings",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organisationId: uuid("organisation_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    currency: text("currency").notNull().default("INR"),
    fiscalYearStart: integer("fiscal_year_start").notNull().default(4),
    dataMode: text("data_mode").notNull().default("live"),
    aiEnabled: boolean("ai_enabled").notNull().default(false),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("organisation_settings_org_unique").on(t.organisationId)],
)

export const organisationInvitations = pgTable(
  "organisation_invitations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organisationId: uuid("organisation_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    role: text("role").notNull().default("viewer"),
    tokenHash: text("token_hash").notNull(),
    invitedByUserId: text("invited_by_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    status: text("status").notNull().default("pending"),
    expiresAt: ts("expires_at").notNull(),
    acceptedAt: ts("accepted_at"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("organisation_invitations_token_unique").on(t.tokenHash),
    index("organisation_invitations_org_email_idx").on(t.organisationId, t.email),
    uniqueIndex("organisation_invitations_one_pending_per_email")
      .on(t.organisationId, sql`lower(${t.email})`)
      .where(sql`${t.status} = 'pending'`),
  ],
)

export const organisationIntegrations = pgTable(
  "organisation_integrations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organisationId: uuid("organisation_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    provider: text("provider").notNull(),
    status: text("status").notNull().default("configured"),
    encryptedSecret: text("encrypted_secret"),
    secretHint: text("secret_hint"),
    configJson: text("config_json"),
    updatedByUserId: text("updated_by_user_id").references(() => user.id, { onDelete: "set null" }),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("organisation_integrations_org_provider_unique").on(t.organisationId, t.provider)],
)

// ───────────────────────────────────────────── Configuration
/** Key/value application settings (reporting rules, currencies, data mode…), one set per organisation (migration 0038). */
export const settings = pgTable(
  "settings",
  {
    organisationId: uuid("organisation_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    value: jsonb("value").notNull(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
    updatedBy: text("updated_by").references(() => user.id, { onDelete: "set null" }),
  },
  (t) => [primaryKey({ columns: [t.organisationId, t.key], name: "settings_pkey" })],
)

/** Per-user dashboard arrangement inside one organisation (migration 0043). A user reads and writes only their own row. */
export const dashboardPreferences = pgTable(
  "dashboard_preferences",
  {
    organisationId: uuid("organisation_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    config: jsonb("config").notNull(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.organisationId, t.userId], name: "dashboard_preferences_pkey" })],
)

/** One-time-purchase licence of an organisation (migration 0044). Read-only for the runtime role: written only through app_licence_write(). */
export const organisationLicences = pgTable("organisation_licences", {
  id: uuid("id").defaultRandom().primaryKey(),
  organisationId: uuid("organisation_id")
    .notNull()
    .references(() => organisations.id, { onDelete: "cascade" }),
  licenceRef: text("licence_ref").notNull(),
  tokenHash: text("token_hash"),
  source: text("source").notNull(),
  customerName: text("customer_name").notNull(),
  edition: text("edition").notNull(),
  status: text("status").notNull().default("pending"),
  features: jsonb("features"),
  maxUsers: integer("max_users"),
  issuedAt: ts("issued_at").notNull().defaultNow(),
  activatedAt: ts("activated_at"),
  expiresAt: ts("expires_at"),
  revokedAt: ts("revoked_at"),
  revokedReason: text("revoked_reason"),
  createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
})

/** Append-only licence history: who changed what, when, from which status to which. Never holds tokens. */
export const licenceEvents = pgTable("licence_events", {
  id: uuid("id").defaultRandom().primaryKey(),
  organisationId: uuid("organisation_id")
    .notNull()
    .references(() => organisations.id, { onDelete: "cascade" }),
  licenceId: uuid("licence_id")
    .notNull()
    .references(() => organisationLicences.id, { onDelete: "cascade" }),
  action: text("action").notNull(),
  fromStatus: text("from_status"),
  toStatus: text("to_status"),
  actorUserId: text("actor_user_id"),
  actorKind: text("actor_kind").notNull(),
  detail: jsonb("detail"),
  createdAt: ts("created_at").notNull().defaultNow(),
})

/** One row per attempt to pay for a plan (migration 0067). Only the signed Razorpay webhook can mark a row paid. */
export const planPayments = pgTable("plan_payments", {
  id: uuid("id").defaultRandom().primaryKey(),
  organisationId: uuid("organisation_id")
    .notNull()
    .references(() => organisations.id, { onDelete: "cascade" }),
  planCode: text("plan_code").notNull(),
  planName: text("plan_name").notNull(),
  edition: text("edition").notNull(),
  maxUsers: integer("max_users"),
  months: integer("months").notNull(),
  amountMinor: integer("amount_minor").notNull(),
  currency: text("currency").notNull().default("INR"),
  status: text("status").notNull().default("created"),
  providerOrderId: text("provider_order_id"),
  providerPaymentId: text("provider_payment_id"),
  method: text("method"),
  failureReason: text("failure_reason"),
  refundedMinor: integer("refunded_minor").notNull().default(0),
  periodStart: ts("period_start"),
  periodEnd: ts("period_end"),
  paidAt: ts("paid_at"),
  cancelledAt: ts("cancelled_at"),
  createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
  createdAt: ts("created_at").notNull().defaultNow(),
})

/**
 * Pipeline stages per lead type. `rank` > 0 for pipeline stages (ordered); side statuses (lost / on hold)
 * have rank NULL. `category`: open | won | lost | on_hold.
 */
export const stageDefinitions = pgTable(
  "stage_definitions",
  {
    organisationId: uuid("organisation_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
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
  (t) => [uniqueIndex("stage_type_key_uq").on(t.organisationId, t.leadType, t.key)],
)

/** Alternative names that map an exported stage value to a stage definition. */
export const stageAliases = pgTable(
  "stage_aliases",
  {
    organisationId: uuid("organisation_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    id: serial("id").primaryKey(),
    leadType: text("lead_type").notNull(),
    alias: text("alias").notNull(), // normalised (lower-case, trimmed, single spaces)
    stageId: integer("stage_id")
      .notNull()
      .references(() => stageDefinitions.id, { onDelete: "cascade" }),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("stage_alias_uq").on(t.organisationId, t.leadType, t.alias)],
)

/** Lead sources. `platform` groups them for reporting: google | meta | other. */
export const leadSources = pgTable(
  "lead_sources",
  {
    organisationId: uuid("organisation_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    id: serial("id").primaryKey(),
    name: text("name").notNull(),
    platform: text("platform").notNull().default("other"),
    isActive: boolean("is_active").notNull().default(true),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (t) => [uniqueIndex("lead_sources_org_name_uq").on(t.organisationId, t.name)],
)

export const sourceAliases = pgTable(
  "source_aliases",
  {
    organisationId: uuid("organisation_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    id: serial("id").primaryKey(),
    alias: text("alias").notNull(), // normalised
    sourceId: integer("source_id")
      .notNull()
      .references(() => leadSources.id, { onDelete: "cascade" }),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("source_aliases_org_alias_uq").on(t.organisationId, t.alias)],
)

/** Editable lists: hr_service_type, non_conversion_reason, payment_model. */
export const lookupValues = pgTable(
  "lookup_values",
  {
    organisationId: uuid("organisation_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    id: serial("id").primaryKey(),
    list: text("list").notNull(),
    value: text("value").notNull(),
    isActive: boolean("is_active").notNull().default(true),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (t) => [uniqueIndex("lookup_list_value_uq").on(t.organisationId, t.list, t.value)],
)

/** Only verified rates (with a source) are ever used to combine currencies. */
export const exchangeRates = pgTable(
  "exchange_rates",
  {
    organisationId: uuid("organisation_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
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
  (t) => [uniqueIndex("fx_uq").on(t.organisationId, t.fromCurrency, t.toCurrency, t.effectiveFrom)],
)

/** Saved column mappings: internal field key → file column header. */
export const importMappings = pgTable(
  "import_mappings",
  {
    organisationId: uuid("organisation_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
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
  (t) => [uniqueIndex("mapping_type_name_uq").on(t.organisationId, t.dataType, t.name)],
)

// ───────────────────────────────────────────── Import staging
export const importBatches = pgTable(
  "import_batches",
  {
    organisationId: uuid("organisation_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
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
    unmappedColumns: jsonb("unmapped_columns")
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    duplicateOfBatchId: uuid("duplicate_of_batch_id"),
    errorMessage: text("error_message"),
    applyUpdates: boolean("apply_updates").notNull().default(true),
    isDemo: boolean("is_demo").notNull().default(false),
  },
  (t) => [
    index("batch_type_status_idx").on(t.dataType, t.status),
    index("batch_hash_idx").on(t.fileHash),
    index("batch_reporting_date_idx").on(t.reportingDate),
  ],
)

/**
 * One staged row. status: new | update | unchanged | duplicate_in_file | possible_duplicate | invalid.
 * decision: include | exclude (user choice for possible duplicates). result: what the commit did.
 */
export const importRows = pgTable(
  "import_rows",
  {
    organisationId: uuid("organisation_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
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
  (t) => [index("import_rows_batch_status_idx").on(t.batchId, t.status), index("import_rows_batch_row_idx").on(t.batchId, t.rowNumber)],
)

export const importRowIssues = pgTable(
  "import_row_issues",
  {
    organisationId: uuid("organisation_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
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
  (t) => [index("issues_batch_idx").on(t.batchId), index("issues_row_idx").on(t.rowId)],
)

// ───────────────────────────────────────────── Business records
/** Candidate, employer and HR-service leads (lead_type: candidate | employer | hr_service). */
export const leads = pgTable(
  "leads",
  {
    organisationId: uuid("organisation_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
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
    milestoneDates: jsonb("milestone_dates")
      .$type<Record<string, string>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    /** Extra columns from the file that are not mapped to a field. Kept, never dropped. */
    extra: jsonb("extra")
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    isDemo: boolean("is_demo").notNull().default(false),
    createdBatchId: uuid("created_batch_id").references(() => importBatches.id, { onDelete: "set null" }),
    updatedBatchId: uuid("updated_batch_id").references(() => importBatches.id, { onDelete: "set null" }),
    lastSeenOn: day("last_seen_on"),
    /** Soft delete: an archived record keeps its history and audit trail but leaves reports and lists. Admin only (0014). */
    archivedAt: ts("archived_at"),
    archivedBy: text("archived_by").references(() => user.id, { onDelete: "set null" }),
    archiveReason: text("archive_reason"),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    index("leads_archived_idx")
      .on(t.archivedAt)
      .where(sql`${t.archivedAt} is not null`),
    uniqueIndex("leads_type_external_uq")
      .on(t.organisationId, t.leadType, t.externalId)
      .where(sql`${t.externalId} is not null`),
    index("leads_type_enquiry_idx").on(t.leadType, t.enquiryDate),
    index("leads_org_type_enquiry_idx").on(t.organisationId, t.leadType, t.enquiryDate),
    index("leads_org_newest_idx")
      .on(t.organisationId, t.leadType, t.enquiryDate.desc(), t.createdAt.desc(), t.id.desc())
      .where(sql`${t.archivedAt} is null`),
    index("leads_org_follow_up_idx")
      .on(t.organisationId, t.nextFollowUpDate)
      .where(sql`${t.archivedAt} is null and ${t.nextFollowUpDate} is not null`),
    index("leads_org_phone_idx").on(t.organisationId, t.phone),
    index("leads_org_email_idx").on(t.organisationId, t.email),
    index("leads_stage_idx").on(t.stageId),
    index("leads_phone_idx").on(t.phone),
    index("leads_email_idx").on(t.email),
  ],
)

/** HR-service specific fields (1:1 with leads where lead_type = hr_service). */
export const hrServiceLeads = pgTable("hr_service_leads", {
  organisationId: uuid("organisation_id")
    .notNull()
    .references(() => organisations.id, { onDelete: "cascade" }),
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
  /** Structured status fields (0016). Vocabularies: HR_CONSULTATION_STATUSES etc. in src/lib/domain.ts. */
  consultationStatus: text("consultation_status"),
  commercialDetails: text("commercial_details"),
  proposalAgreementStatus: text("proposal_agreement_status"),
  followUpStatus: text("follow_up_status"),
})

/** The state of a lead as seen in one import (as-of the batch reporting date). */
export const leadSnapshots = pgTable(
  "lead_snapshots",
  {
    organisationId: uuid("organisation_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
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
    data: jsonb("data")
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("snapshot_lead_batch_uq").on(t.leadId, t.batchId), index("snapshot_lead_asof_idx").on(t.leadId, t.asOf)],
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
    organisationId: uuid("organisation_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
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
  ],
)

/** income_type: candidate | employer | hr_service. status: proposed | expected | invoiced | partly_paid | paid | cancelled */
export const incomeEntries = pgTable(
  "income_entries",
  {
    organisationId: uuid("organisation_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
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
    /** The consultant (a real user) the income is assigned to, mainly for HR-service income (0016). */
    consultantId: text("consultant_id").references(() => user.id, { onDelete: "set null" }),
    extra: jsonb("extra")
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    isDemo: boolean("is_demo").notNull().default(false),
    createdBatchId: uuid("created_batch_id").references(() => importBatches.id, { onDelete: "set null" }),
    updatedBatchId: uuid("updated_batch_id").references(() => importBatches.id, { onDelete: "set null" }),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("income_external_uq").on(t.organisationId, t.externalId),
    index("income_type_date_idx").on(t.incomeType, t.incomeDate),
    index("income_consultant_idx")
      .on(t.consultantId)
      .where(sql`${t.consultantId} is not null`),
  ],
)

/** Actual money received. Collected income is ALWAYS calculated from these rows by payment_date. */
export const incomePayments = pgTable(
  "income_payments",
  {
    organisationId: uuid("organisation_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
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
  (t) => [uniqueIndex("payment_dedupe_uq").on(t.incomeEntryId, t.dedupeKey), index("payment_date_idx").on(t.paymentDate)],
)

/** period_type: month | quarter | year. income_type: candidate | employer | hr_service | all */
export const targets = pgTable(
  "targets",
  {
    organisationId: uuid("organisation_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    id: uuid("id").primaryKey().defaultRandom(),
    periodType: text("period_type").notNull().default("month"),
    periodStart: day("period_start").notNull(),
    incomeType: text("income_type").notNull(),
    targetAmount: money("target_amount").notNull(),
    currency: text("currency").notNull(),
    notes: text("notes"),
    /** Why the target was (or may not be) reached, and what would help (0016). Entered by hand, never generated. */
    shortfallReason: text("shortfall_reason"),
    improvementSuggestion: text("improvement_suggestion"),
    isDemo: boolean("is_demo").notNull().default(false),
    batchId: uuid("batch_id").references(() => importBatches.id, { onDelete: "set null" }),
    updatedBy: text("updated_by").references(() => user.id, { onDelete: "set null" }),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("target_uq").on(t.organisationId, t.periodType, t.periodStart, t.incomeType, t.currency)],
)

/** Budget, feedback and suggestions per consultant (a real user), month and currency (0016). The budget is entered by hand. */
export const consultantBudgets = pgTable(
  "consultant_budgets",
  {
    organisationId: uuid("organisation_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    id: uuid("id").primaryKey().defaultRandom(),
    consultantId: text("consultant_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    periodStart: day("period_start").notNull(),
    currency: text("currency").notNull(),
    budgetAmount: numeric("budget_amount", { precision: 16, scale: 2, mode: "number" }),
    feedback: text("feedback"),
    improvementSuggestions: text("improvement_suggestions"),
    isDemo: boolean("is_demo").notNull().default(false),
    updatedBy: text("updated_by").references(() => user.id, { onDelete: "set null" }),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("consultant_budget_uq").on(t.organisationId, t.consultantId, t.periodStart, t.currency),
    index("consultant_budget_period_idx").on(t.periodStart),
  ],
)

/** Ad spend entered by hand per organisation, ad platform ("google" | "meta"), month and currency (0049). Read by the Ads pages. */
export const adSpend = pgTable(
  "ad_spend",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organisationId: uuid("organisation_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    platform: text("platform").notNull(),
    periodStart: day("period_start").notNull(),
    currency: text("currency").notNull(),
    amount: money("amount").notNull(),
    notes: text("notes"),
    updatedBy: text("updated_by").references(() => user.id, { onDelete: "set null" }),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("ad_spend_uq").on(t.organisationId, t.platform, t.periodStart, t.currency)],
)

/**
 * One employer requirement (0052): a vacancy the employer lead is hiring for. The employer's
 * jobRole/positionsRequired summary on the lead stays as imported; vacancies are the detailed,
 * staff-maintained records (several per employer). No backfill from lead fields.
 */
export const vacancies = pgTable(
  "vacancies",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organisationId: uuid("organisation_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    employerLeadId: uuid("employer_lead_id")
      .notNull()
      .references(() => leads.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    positions: integer("positions").notNull().default(1),
    location: text("location"),
    status: text("status").notNull().default("open"),
    /** Requirement details in staff words: skills, experience, salary, shift… Matching reads this text. */
    requirements: text("requirements"),
    openedDate: day("opened_date").notNull(),
    closedDate: day("closed_date"),
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
    updatedBy: text("updated_by").references(() => user.id, { onDelete: "set null" }),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    index("vacancies_org_status_idx").on(t.organisationId, t.status),
    index("vacancies_employer_idx").on(t.employerLeadId),
    index("vacancies_opened_idx").on(t.openedDate),
    check("vacancies_status_chk", sql`${t.status} IN ('open', 'closed')`),
    check("vacancies_positions_chk", sql`${t.positions} >= 1 AND ${t.positions} <= 10000`),
    check("vacancies_dates_chk", sql`${t.closedDate} IS NULL OR ${t.closedDate} >= ${t.openedDate}`),
  ],
)

/**
 * One CV shared with one employer (0052), optionally for a specific vacancy. This is the
 * per-employer interview/selection/joining history the lead's single stage cannot hold:
 * the same candidate can be shortlisted by one employer and rejected by another.
 */
export const candidateSubmissions = pgTable(
  "candidate_submissions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organisationId: uuid("organisation_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    candidateLeadId: uuid("candidate_lead_id")
      .notNull()
      .references(() => leads.id, { onDelete: "cascade" }),
    employerLeadId: uuid("employer_lead_id")
      .notNull()
      .references(() => leads.id, { onDelete: "cascade" }),
    vacancyId: uuid("vacancy_id").references(() => vacancies.id, { onDelete: "set null" }),
    sharedDate: day("shared_date").notNull(),
    interviewStage: text("interview_stage").notNull().default("cv_shared"),
    interviewDate: day("interview_date"),
    outcome: text("outcome").notNull().default("pending"),
    notes: text("notes"),
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
    updatedBy: text("updated_by").references(() => user.id, { onDelete: "set null" }),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    index("candidate_submissions_candidate_idx").on(t.candidateLeadId, t.sharedDate),
    index("candidate_submissions_employer_idx").on(t.employerLeadId, t.sharedDate),
    index("candidate_submissions_vacancy_idx").on(t.vacancyId),
    index("candidate_submissions_org_outcome_idx").on(t.organisationId, t.outcome),
    check(
      "candidate_submissions_stage_chk",
      sql`${t.interviewStage} IN ('cv_shared', 'screening', 'interview_scheduled', 'interviewed', 'final_round')`,
    ),
    check(
      "candidate_submissions_outcome_chk",
      sql`${t.outcome} IN ('pending', 'shortlisted', 'rejected', 'selected', 'joined', 'withdrawn')`,
    ),
    check("candidate_submissions_distinct_leads_chk", sql`${t.candidateLeadId} <> ${t.employerLeadId}`),
    check("candidate_submissions_dates_chk", sql`${t.interviewDate} IS NULL OR ${t.interviewDate} >= ${t.sharedDate}`),
  ],
)

// ───────────────────────────────────────────── Audit
export const auditLogs = pgTable(
  "audit_logs",
  {
    organisationId: uuid("organisation_id").references(() => organisations.id, { onDelete: "set null" }),
    id: bigserial("id", { mode: "number" }).primaryKey(),
    userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
    userEmail: text("user_email"),
    action: text("action").notNull(),
    entity: text("entity"),
    entityId: text("entity_id"),
    details: jsonb("details").$type<Record<string, unknown>>(),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("audit_created_idx").on(t.createdAt), index("audit_action_idx").on(t.action)],
)

// Business Development is deliberately separate from imported recruitment CRM records.
// Amounts use integer minor units; payment/allocations are append-only and reversals link back.
const bdMoney = (name: string) => bigint(name, { mode: "number" })
const bdDate = (name: string) => date(name, { mode: "string" })

export const bdCompanies = pgTable(
  "bd_companies",
  {
    organisationId: uuid("organisation_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    industry: text("industry"),
    contact: text("contact"),
    phone: text("phone"),
    email: text("email"),
    address: text("address"),
    notes: text("notes"),
    /** Soft delete (0056): archived BD records keep history/audit but leave lists, totals and reports. Admin only.
     *  BD queries select explicit column maps (shared.ts) that omit these, so code deployed before 0056 still runs. */
    archivedAt: ts("archived_at"),
    archivedBy: text("archived_by").references(() => user.id, { onDelete: "set null" }),
    archiveReason: text("archive_reason"),
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    index("bd_companies_name_idx").on(t.name),
    index("bd_companies_phone_idx").on(t.phone),
    index("bd_companies_email_idx").on(t.email),
    index("bd_companies_archived_idx")
      .on(t.archivedAt)
      .where(sql`${t.archivedAt} is not null`),
  ],
)

export const bdServiceTypes = pgTable(
  "bd_service_types",
  {
    organisationId: uuid("organisation_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    id: serial("id").primaryKey(),
    name: text("name").notNull(),
    active: boolean("active").notNull().default(true),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (t) => [uniqueIndex("bd_service_types_org_name_uq").on(t.organisationId, t.name)],
)

export const bdLeadSources = pgTable(
  "bd_lead_sources",
  {
    organisationId: uuid("organisation_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    id: serial("id").primaryKey(),
    name: text("name").notNull(),
    active: boolean("active").notNull().default(true),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (t) => [uniqueIndex("bd_lead_sources_org_name_uq").on(t.organisationId, t.name)],
)

export const bdEnquiries = pgTable(
  "bd_enquiries",
  {
    organisationId: uuid("organisation_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id")
      .notNull()
      .references(() => bdCompanies.id, { onDelete: "restrict" }),
    contact: text("contact"),
    phone: text("phone"),
    email: text("email"),
    enquiryDate: bdDate("enquiry_date").notNull(),
    leadSourceId: integer("lead_source_id").references(() => bdLeadSources.id, { onDelete: "set null" }),
    serviceTypeId: integer("service_type_id").references(() => bdServiceTypes.id, { onDelete: "set null" }),
    description: text("description"),
    assigneeId: text("assignee_id").references(() => user.id, { onDelete: "set null" }),
    priority: text("priority").notNull().default("normal"),
    status: text("status").notNull().default("New"),
    notes: text("notes"),
    /** Soft delete (0056): archived BD records keep history/audit but leave lists, totals and reports. Admin only.
     *  BD queries select explicit column maps (shared.ts) that omit these, so code deployed before 0056 still runs. */
    archivedAt: ts("archived_at"),
    archivedBy: text("archived_by").references(() => user.id, { onDelete: "set null" }),
    archiveReason: text("archive_reason"),
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    index("bd_enquiries_company_idx").on(t.companyId),
    index("bd_enquiries_date_idx").on(t.enquiryDate),
    index("bd_enquiries_status_idx").on(t.status),
    index("bd_enquiries_assignee_idx").on(t.assigneeId),
    index("bd_enquiries_archived_idx")
      .on(t.archivedAt)
      .where(sql`${t.archivedAt} is not null`),
  ],
)

export const bdFollowUps = pgTable(
  "bd_follow_ups",
  {
    organisationId: uuid("organisation_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    id: uuid("id").primaryKey().defaultRandom(),
    enquiryId: uuid("enquiry_id")
      .notNull()
      .references(() => bdEnquiries.id, { onDelete: "restrict" }),
    attemptNumber: integer("attempt_number").notNull(),
    scheduledDate: bdDate("scheduled_date"),
    actualDate: bdDate("actual_date").notNull(),
    outcome: text("outcome").notNull(),
    notes: text("notes"),
    nextAction: text("next_action"),
    performedBy: text("performed_by").references(() => user.id, { onDelete: "set null" }),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("bd_followup_attempt_uq").on(t.enquiryId, t.attemptNumber),
    index("bd_followup_scheduled_idx").on(t.scheduledDate),
    index("bd_followup_actual_idx").on(t.actualDate),
  ],
)

export const bdFollowUpTasks = pgTable(
  "bd_followup_tasks",
  {
    organisationId: uuid("organisation_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    id: uuid("id").primaryKey().defaultRandom(),
    enquiryId: uuid("enquiry_id")
      .notNull()
      .references(() => bdEnquiries.id, { onDelete: "restrict" }),
    scheduledDate: bdDate("scheduled_date").notNull(),
    nextAction: text("next_action").notNull(),
    status: text("status").notNull().default("Pending"),
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
    completedAt: ts("completed_at"),
    completedBy: text("completed_by").references(() => user.id, { onDelete: "set null" }),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("bd_followup_tasks_enquiry_idx").on(t.enquiryId), index("bd_followup_tasks_queue_idx").on(t.status, t.scheduledDate)],
)

export const bdQuotations = pgTable(
  "bd_quotations",
  {
    organisationId: uuid("organisation_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    id: uuid("id").primaryKey().defaultRandom(),
    quoteNumber: text("quote_number").notNull(),
    companyId: uuid("company_id")
      .notNull()
      .references(() => bdCompanies.id, { onDelete: "restrict" }),
    enquiryId: uuid("enquiry_id")
      .notNull()
      .references(() => bdEnquiries.id, { onDelete: "restrict" }),
    serviceTypeId: integer("service_type_id").references(() => bdServiceTypes.id, { onDelete: "set null" }),
    quoteDate: bdDate("quote_date").notNull(),
    validUntil: bdDate("valid_until"),
    description: text("description"),
    /** Grand total (= subtotal − discount + tax). Legacy single-amount quotations have subtotal = amount and no items. */
    amountMinor: bdMoney("amount_minor").notNull(),
    subtotalMinor: bdMoney("subtotal_minor").notNull(),
    discountMinor: bdMoney("discount_minor").notNull().default(0),
    taxMinor: bdMoney("tax_minor").notNull().default(0),
    currency: text("currency").notNull(),
    status: text("status").notNull().default("Draft"),
    /** Soft delete (0056): archived BD records keep history/audit but leave lists, totals and reports. Admin only.
     *  BD queries select explicit column maps (shared.ts) that omit these, so code deployed before 0056 still runs. */
    archivedAt: ts("archived_at"),
    archivedBy: text("archived_by").references(() => user.id, { onDelete: "set null" }),
    archiveReason: text("archive_reason"),
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("bd_quotations_org_quote_number_uq").on(t.organisationId, t.quoteNumber),
    index("bd_quotes_company_idx").on(t.companyId),
    index("bd_quotes_date_idx").on(t.quoteDate),
    index("bd_quotes_status_idx").on(t.status),
    index("bd_quotations_archived_idx")
      .on(t.archivedAt)
      .where(sql`${t.archivedAt} is not null`),
  ],
)

export const bdQuotationItems = pgTable(
  "bd_quotation_items",
  {
    organisationId: uuid("organisation_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    id: uuid("id").primaryKey().defaultRandom(),
    quotationId: uuid("quotation_id")
      .notNull()
      .references(() => bdQuotations.id, { onDelete: "restrict" }),
    lineNo: integer("line_no").notNull(),
    description: text("description").notNull(),
    quantityMilli: bdMoney("quantity_milli").notNull(),
    unitPriceMinor: bdMoney("unit_price_minor").notNull(),
    discountMinor: bdMoney("discount_minor").notNull().default(0),
    taxRateBp: integer("tax_rate_bp").notNull().default(0),
    grossMinor: bdMoney("gross_minor").notNull(),
    taxMinor: bdMoney("tax_minor").notNull(),
    totalMinor: bdMoney("total_minor").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("bd_quote_item_line_uq").on(t.quotationId, t.lineNo), index("bd_quote_items_quote_idx").on(t.quotationId)],
)

export const bdCompanyHistory = pgTable(
  "bd_company_history",
  {
    organisationId: uuid("organisation_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id")
      .notNull()
      .references(() => bdCompanies.id, { onDelete: "restrict" }),
    changes: jsonb("changes").$type<Record<string, { from: unknown; to: unknown }>>().notNull(),
    actorId: text("actor_id").references(() => user.id, { onDelete: "set null" }),
    changedAt: ts("changed_at").notNull().defaultNow(),
  },
  (t) => [index("bd_company_history_company_idx").on(t.companyId, t.changedAt)],
)

export const bdEnquiryHistory = pgTable(
  "bd_enquiry_history",
  {
    organisationId: uuid("organisation_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    id: uuid("id").primaryKey().defaultRandom(),
    enquiryId: uuid("enquiry_id")
      .notNull()
      .references(() => bdEnquiries.id, { onDelete: "restrict" }),
    changes: jsonb("changes").$type<Record<string, { from: unknown; to: unknown }>>().notNull(),
    actorId: text("actor_id").references(() => user.id, { onDelete: "set null" }),
    changedAt: ts("changed_at").notNull().defaultNow(),
  },
  (t) => [index("bd_enquiry_history_enquiry_idx").on(t.enquiryId, t.changedAt)],
)

export const bdQuotationHistory = pgTable(
  "bd_quotation_history",
  {
    organisationId: uuid("organisation_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    id: uuid("id").primaryKey().defaultRandom(),
    quotationId: uuid("quotation_id")
      .notNull()
      .references(() => bdQuotations.id, { onDelete: "restrict" }),
    fromStatus: text("from_status"),
    toStatus: text("to_status").notNull(),
    reason: text("reason"),
    actorId: text("actor_id").references(() => user.id, { onDelete: "set null" }),
    changedAt: ts("changed_at").notNull().defaultNow(),
  },
  (t) => [index("bd_quote_history_quote_idx").on(t.quotationId), index("bd_quote_history_date_idx").on(t.changedAt)],
)

export const bdWorkOrders = pgTable(
  "bd_work_orders",
  {
    organisationId: uuid("organisation_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    id: uuid("id").primaryKey().defaultRandom(),
    orderNumber: text("order_number").notNull(),
    companyId: uuid("company_id")
      .notNull()
      .references(() => bdCompanies.id, { onDelete: "restrict" }),
    enquiryId: uuid("enquiry_id")
      .notNull()
      .references(() => bdEnquiries.id, { onDelete: "restrict" }),
    quotationId: uuid("quotation_id")
      .notNull()
      .unique()
      .references(() => bdQuotations.id, { onDelete: "restrict" }),
    description: text("description"),
    agreedAmountMinor: bdMoney("agreed_amount_minor").notNull(),
    currency: text("currency").notNull(),
    startDate: bdDate("start_date"),
    expectedEndDate: bdDate("expected_end_date"),
    actualEndDate: bdDate("actual_end_date"),
    assigneeId: text("assignee_id").references(() => user.id, { onDelete: "set null" }),
    status: text("status").notNull().default("Not Started"),
    /** Soft delete (0056): archived BD records keep history/audit but leave lists, totals and reports. Admin only.
     *  BD queries select explicit column maps (shared.ts) that omit these, so code deployed before 0056 still runs. */
    archivedAt: ts("archived_at"),
    archivedBy: text("archived_by").references(() => user.id, { onDelete: "set null" }),
    archiveReason: text("archive_reason"),
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("bd_work_orders_org_order_number_uq").on(t.organisationId, t.orderNumber),
    index("bd_work_company_idx").on(t.companyId),
    index("bd_work_status_idx").on(t.status),
    index("bd_work_orders_archived_idx")
      .on(t.archivedAt)
      .where(sql`${t.archivedAt} is not null`),
  ],
)

export const bdWorkHistory = pgTable(
  "bd_work_history",
  {
    organisationId: uuid("organisation_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    id: uuid("id").primaryKey().defaultRandom(),
    workOrderId: uuid("work_order_id")
      .notNull()
      .references(() => bdWorkOrders.id, { onDelete: "restrict" }),
    fromStatus: text("from_status"),
    toStatus: text("to_status").notNull(),
    note: text("note"),
    actorId: text("actor_id").references(() => user.id, { onDelete: "set null" }),
    changedAt: ts("changed_at").notNull().defaultNow(),
  },
  (t) => [index("bd_work_history_order_idx").on(t.workOrderId), index("bd_work_history_date_idx").on(t.changedAt)],
)

export const bdInvoices = pgTable(
  "bd_invoices",
  {
    organisationId: uuid("organisation_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    id: uuid("id").primaryKey().defaultRandom(),
    invoiceNumber: text("invoice_number").notNull(),
    companyId: uuid("company_id")
      .notNull()
      .references(() => bdCompanies.id, { onDelete: "restrict" }),
    workOrderId: uuid("work_order_id")
      .notNull()
      .references(() => bdWorkOrders.id, { onDelete: "restrict" }),
    invoiceDate: bdDate("invoice_date").notNull(),
    dueDate: bdDate("due_date"),
    amountMinor: bdMoney("amount_minor").notNull(),
    currency: text("currency").notNull(),
    status: text("status").notNull().default("Issued"),
    /** Soft delete (0056): archived BD records keep history/audit but leave lists, totals and reports. Admin only.
     *  BD queries select explicit column maps (shared.ts) that omit these, so code deployed before 0056 still runs. */
    archivedAt: ts("archived_at"),
    archivedBy: text("archived_by").references(() => user.id, { onDelete: "set null" }),
    archiveReason: text("archive_reason"),
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("bd_invoices_org_invoice_number_uq").on(t.organisationId, t.invoiceNumber),
    index("bd_invoices_company_idx").on(t.companyId),
    index("bd_invoices_work_idx").on(t.workOrderId),
    index("bd_invoices_date_idx").on(t.invoiceDate),
    index("bd_invoices_due_idx").on(t.dueDate),
    index("bd_invoices_archived_idx")
      .on(t.archivedAt)
      .where(sql`${t.archivedAt} is not null`),
  ],
)

export const bdPayments = pgTable(
  "bd_payments",
  {
    organisationId: uuid("organisation_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id")
      .notNull()
      .references(() => bdCompanies.id, { onDelete: "restrict" }),
    paymentDate: bdDate("payment_date").notNull(),
    amountMinor: bdMoney("amount_minor").notNull(),
    currency: text("currency").notNull(),
    method: text("method"),
    reference: text("reference"),
    notes: text("notes"),
    idempotencyKey: text("idempotency_key").notNull(),
    reversesPaymentId: uuid("reverses_payment_id").references((): AnyPgColumn => bdPayments.id, { onDelete: "restrict" }),
    /** Soft delete (0056): archived BD records keep history/audit but leave lists, totals and reports. Admin only.
     *  BD queries select explicit column maps (shared.ts) that omit these, so code deployed before 0056 still runs. */
    archivedAt: ts("archived_at"),
    archivedBy: text("archived_by").references(() => user.id, { onDelete: "set null" }),
    archiveReason: text("archive_reason"),
    recordedBy: text("recorded_by").references(() => user.id, { onDelete: "set null" }),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("bd_payments_org_idempotency_key_uq").on(t.organisationId, t.idempotencyKey),
    uniqueIndex("bd_payment_reference_company_uq")
      .on(t.companyId, t.reference)
      .where(sql`${t.reference} is not null`),
    uniqueIndex("bd_payment_reversal_uq")
      .on(t.reversesPaymentId)
      .where(sql`${t.reversesPaymentId} is not null`),
    index("bd_payment_date_idx").on(t.paymentDate),
    index("bd_payment_company_idx").on(t.companyId),
    index("bd_payments_archived_idx")
      .on(t.archivedAt)
      .where(sql`${t.archivedAt} is not null`),
  ],
)

export const bdPaymentAllocations = pgTable(
  "bd_payment_allocations",
  {
    organisationId: uuid("organisation_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    id: uuid("id").primaryKey().defaultRandom(),
    paymentId: uuid("payment_id")
      .notNull()
      .references(() => bdPayments.id, { onDelete: "restrict" }),
    invoiceId: uuid("invoice_id")
      .notNull()
      .references(() => bdInvoices.id, { onDelete: "restrict" }),
    amountMinor: bdMoney("amount_minor").notNull(),
    allocatedAt: ts("allocated_at").notNull().defaultNow(),
    reversesAllocationId: uuid("reverses_allocation_id").references((): AnyPgColumn => bdPaymentAllocations.id, { onDelete: "restrict" }),
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("bd_allocation_reversal_uq")
      .on(t.reversesAllocationId)
      .where(sql`${t.reversesAllocationId} is not null`),
    index("bd_allocation_payment_idx").on(t.paymentId),
    index("bd_allocation_invoice_idx").on(t.invoiceId),
    index("bd_allocation_effective_idx").on(t.allocatedAt, t.createdAt),
  ],
)

// ───────────────────────────────────────────── SaaS Subscription Billing
// NOTE: These tables are for SaaS platform subscription billing only.
// They are completely separate from Business Development (bd_invoices, bd_payments)
// which track invoices Meptor sends to its clients for services rendered.
// Amounts use integer minor units (e.g., paise for INR, cents for USD).

const billingMoney = (name: string) => bigint(name, { mode: "number" })

/** Platform-global subscription plans (Free, Basic, Professional, Enterprise). */
export const subscriptionPlans = pgTable(
  "subscription_plans",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    code: text("code").notNull().unique(), // e.g., "free", "basic", "professional", "enterprise"
    name: text("name").notNull(),
    description: text("description"),
    /** monthly | yearly */
    interval: text("interval").notNull().default("monthly"),
    currency: text("currency").notNull().default("INR"),
    /** Price in minor units (integer). Never use floating-point for money. */
    priceMinor: billingMoney("price_minor").notNull(),
    /** Trial period in days, null if no trial */
    trialDays: integer("trial_days"),
    /** JSON blob of feature entitlements and limits */
    featuresJson: text("features_json").notNull().default("{}"),
    /** active | inactive (plans are soft-deleted, not removed) */
    status: text("status").notNull().default("active"),
    /** Version for price history tracking */
    version: integer("version").notNull().default(1),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("subscription_plans_code_version_uq").on(t.code, t.version), index("subscription_plans_status_idx").on(t.status)],
)

/** Organisation's subscription to a plan. One active subscription per organisation. */
export const organisationSubscriptions = pgTable(
  "organisation_subscriptions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organisationId: uuid("organisation_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    planId: uuid("plan_id")
      .notNull()
      .references(() => subscriptionPlans.id),
    /** trialing | active | past_due | cancelled | expired | suspended */
    status: text("status").notNull().default("trialing"),
    /** External ID from payment provider (e.g., Stripe subscription ID) */
    providerSubscriptionId: text("provider_subscription_id"),
    /** When the trial ends (null if no trial) */
    trialEndsAt: ts("trial_ends_at"),
    /** Current billing period start */
    currentPeriodStart: ts("current_period_start"),
    /** Current billing period end */
    currentPeriodEnd: ts("current_period_end"),
    /** When subscription was cancelled (null if active) */
    cancelledAt: ts("cancelled_at"),
    /** When subscription expires (for fixed-term plans) */
    expiresAt: ts("expires_at"),
    /** Grace period end for past-due subscriptions */
    gracePeriodEndsAt: ts("grace_period_ends_at"),
    /** Snapshot of plan features at subscription time */
    featuresJson: text("features_json").notNull().default("{}"),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("org_subscriptions_org_current_uq")
      .on(t.organisationId)
      .where(sql`${t.status} in ('trialing','active','past_due')`),
    index("org_subscriptions_org_idx").on(t.organisationId),
    index("org_subscriptions_status_idx").on(t.status),
    index("org_subscriptions_provider_idx").on(t.providerSubscriptionId),
  ],
)

/** Subscription items for multi-component plans (e.g., base + add-ons). */
export const subscriptionItems = pgTable(
  "subscription_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    subscriptionId: uuid("subscription_id")
      .notNull()
      .references(() => organisationSubscriptions.id, { onDelete: "cascade" }),
    /** External ID from payment provider */
    providerItemId: text("provider_item_id"),
    /** SKU or product code */
    productCode: text("product_code").notNull(),
    quantity: integer("quantity").notNull().default(1),
    /** Price in minor units at time of subscription */
    priceMinor: billingMoney("price_minor").notNull(),
    currency: text("currency").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("subscription_items_provider_uq")
      .on(t.providerItemId)
      .where(sql`${t.providerItemId} is not null`),
    index("subscription_items_subscription_idx").on(t.subscriptionId),
  ],
)

/** Mapping of organisations to payment provider customer IDs. */
export const billingCustomers = pgTable(
  "billing_customers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organisationId: uuid("organisation_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    /** External customer ID from payment provider */
    providerCustomerId: text("provider_customer_id").notNull(),
    /** stripe | razorpay | test */
    provider: text("provider").notNull(),
    /** Email for billing communications */
    email: text("email"),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("billing_customers_org_provider_uq").on(t.organisationId, t.provider),
    uniqueIndex("billing_customers_provider_customer_uq").on(t.provider, t.providerCustomerId),
  ],
)

/** SaaS subscription invoices (separate from BD invoices). */
export const billingInvoices = pgTable(
  "billing_invoices",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organisationId: uuid("organisation_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    subscriptionId: uuid("subscription_id")
      .notNull()
      .references(() => organisationSubscriptions.id),
    /** External invoice ID from payment provider */
    providerInvoiceId: text("provider_invoice_id"),
    /** Human-readable invoice number */
    invoiceNumber: text("invoice_number").notNull(),
    /** draft | open | paid | void | uncollectible */
    status: text("status").notNull().default("draft"),
    /** Due date for payment */
    dueDate: ts("due_date"),
    /** Subtotal in minor units */
    subtotalMinor: billingMoney("subtotal_minor").notNull().default(0),
    /** Tax amount in minor units */
    taxMinor: billingMoney("tax_minor").notNull().default(0),
    /** Total amount in minor units */
    totalMinor: billingMoney("total_minor").notNull().default(0),
    /** Currency */
    currency: text("currency").notNull(),
    /** Invoice PDF URL from provider */
    invoiceUrl: text("invoice_url"),
    /** Billing period covered */
    periodStart: ts("period_start"),
    periodEnd: ts("period_end"),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("billing_invoices_provider_uq")
      .on(t.providerInvoiceId)
      .where(sql`${t.providerInvoiceId} is not null`),
    uniqueIndex("billing_invoices_number_uq").on(t.invoiceNumber),
    index("billing_invoices_org_idx").on(t.organisationId),
    index("billing_invoices_subscription_idx").on(t.subscriptionId),
    index("billing_invoices_status_idx").on(t.status),
  ],
)

/** Payments for SaaS subscription invoices. */
export const billingPayments = pgTable(
  "billing_payments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organisationId: uuid("organisation_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    invoiceId: uuid("invoice_id")
      .notNull()
      .references(() => billingInvoices.id),
    /** External payment ID from payment provider */
    providerPaymentId: text("provider_payment_id").notNull(),
    /** stripe | razorpay | test */
    provider: text("provider").notNull(),
    /** Amount in minor units */
    amountMinor: billingMoney("amount_minor").notNull(),
    /** Currency */
    currency: text("currency").notNull(),
    /** pending | succeeded | failed | refunded */
    status: text("status").notNull().default("pending"),
    /** Payment method used */
    paymentMethod: text("payment_method"),
    /** Refunded amount in minor units */
    refundedMinor: billingMoney("refunded_minor").notNull().default(0),
    /** Failure reason if applicable */
    failureReason: text("failure_reason"),
    /** Idempotency key to prevent duplicate processing */
    idempotencyKey: text("idempotency_key").notNull().unique(),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("billing_payments_provider_uq").on(t.provider, t.providerPaymentId),
    index("billing_payments_org_idx").on(t.organisationId),
    index("billing_payments_invoice_idx").on(t.invoiceId),
    index("billing_payments_status_idx").on(t.status),
  ],
)

/** Audit trail of billing operations (subscriptions, invoices, payments). */
export const billingEvents = pgTable(
  "billing_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organisationId: uuid("organisation_id").references(() => organisations.id, { onDelete: "set null" }),
    /** subscription_created | subscription_updated | subscription_cancelled | invoice_created | payment_succeeded | payment_failed */
    eventType: text("event_type").notNull(),
    /** Related entity ID */
    entityId: text("entity_id").notNull(),
    /** Entity type: subscription | invoice | payment */
    entityType: text("entity_type").notNull(),
    /** Event details as JSON */
    detailsJson: text("details_json").notNull().default("{}"),
    /** User who triggered the event (null for webhooks) */
    userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    index("billing_events_org_idx").on(t.organisationId),
    index("billing_events_entity_idx").on(t.entityType, t.entityId),
    index("billing_events_type_idx").on(t.eventType),
    index("billing_events_created_idx").on(t.createdAt),
  ],
)

/** Idempotent webhook event processing from payment providers. */
export const billingWebhookEvents = pgTable(
  "billing_webhook_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** stripe | razorpay */
    provider: text("provider").notNull(),
    /** Webhook event ID from provider */
    providerEventId: text("provider_event_id").notNull(),
    /** Event type (e.g., invoice.payment_succeeded) */
    eventType: text("event_type").notNull(),
    /** Raw payload (encrypted at rest in production) */
    payloadJson: text("payload_json").notNull(),
    /** processed | failed | ignored */
    status: text("status").notNull().default("processed"),
    /** Error message if processing failed */
    errorMessage: text("error_message"),
    /** When the webhook was received */
    receivedAt: ts("received_at").notNull().defaultNow(),
    /** When processing completed */
    processedAt: ts("processed_at"),
  },
  (t) => [
    uniqueIndex("billing_webhook_provider_event_uq").on(t.provider, t.providerEventId),
    index("billing_webhook_status_idx").on(t.status),
    index("billing_webhook_received_idx").on(t.receivedAt),
  ],
)

/** Derived entitlements for an organisation (cached from subscription). */
export const organisationEntitlements = pgTable(
  "organisation_entitlements",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organisationId: uuid("organisation_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    /** Feature name (e.g., max_users, max_candidates, ai_enabled) */
    feature: text("feature").notNull(),
    /** Limit value (null for boolean features) */
    limitValue: integer("limit_value"),
    /** Whether the feature is enabled */
    enabled: boolean("enabled").notNull().default(true),
    /** Computed from subscription */
    subscriptionId: uuid("subscription_id").references(() => organisationSubscriptions.id),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("org_entitlements_org_feature_uq").on(t.organisationId, t.feature),
    index("org_entitlements_org_idx").on(t.organisationId),
  ],
)

/** Usage records for metered/usage-based billing. */
export const usageRecords = pgTable(
  "usage_records",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organisationId: uuid("organisation_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    /** Metric name (e.g., api_calls, storage_gb, ai_tokens) */
    metricName: text("metric_name").notNull(),
    /** Quantity consumed */
    quantity: integer("quantity").notNull(),
    /** Billing period this record belongs to */
    periodStart: ts("period_start").notNull(),
    periodEnd: ts("period_end").notNull(),
    /** External ID from provider (if already reported) */
    providerUsageId: text("provider_usage_id"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("usage_records_org_metric_period_uq").on(t.organisationId, t.metricName, t.periodStart, t.periodEnd),
    index("usage_records_org_idx").on(t.organisationId),
    index("usage_records_period_idx").on(t.periodStart, t.periodEnd),
  ],
)
