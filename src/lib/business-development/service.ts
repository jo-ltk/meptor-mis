/**
 * Business Development service — public barrel.
 *
 * Implementation is split by domain (companies, enquiries, quotations,
 * work-orders, invoices, payments, settings, reports) over shared plumbing
 * in ./shared. This file re-exports the exact same names the former
 * single-file service exported, so existing imports are unchanged.
 */
export { PAGE_SIZE, HISTORY_PAGE_SIZE, addDays } from "./shared"
export * from "./companies"
export * from "./enquiries"
export * from "./quotations"
export * from "./work-orders"
export * from "./invoices"
export * from "./payments"
export * from "./settings"
export * from "./reports"
export * from "./client-overview"
export * from "./archive"
export * from "./flow"
