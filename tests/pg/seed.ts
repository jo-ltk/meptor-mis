import type { ownerClient } from "./env"

export const USERS = {
  admin: { id: "pg-admin", role: "admin" },
  manager: { id: "pg-manager", role: "manager" },
  e1: { id: "pg-emp-1", role: "employee" },
  e2: { id: "pg-emp-2", role: "employee" },
  viewer: { id: "pg-viewer", role: "viewer" },
  banned: { id: "pg-banned", role: "employee" },
} as const

export type Seed = Awaited<ReturnType<typeof seedBusinessData>>

export const SEED_ORG_ID = "00000000-0000-4000-8000-000000000001"

/** Inserts two employees' worth of related Business Development data using the OWNER role (bypasses RLS by design). */
export async function seedBusinessData(owner: ReturnType<typeof ownerClient>) {
  const [{ hasOrgs }] = await owner`select to_regclass('public.organisations') is not null as "hasOrgs"`
  if (hasOrgs) {
    await owner`insert into organisations (id, name, slug, status) values (${SEED_ORG_ID}, 'Meptor Seed Org', 'meptor-seed', 'active') on conflict (id) do nothing`
  }
  for (const [k, u] of Object.entries(USERS)) {
    await owner`insert into "user" (id, name, email, role, banned) values (${u.id}, ${k}, ${`${u.id}@example.com`}, ${u.role}, ${k === "banned"}) on conflict (id) do nothing`
    if (hasOrgs) {
      await owner`insert into organisation_members (organisation_id, user_id, role, is_default) values (${SEED_ORG_ID}, ${u.id}, ${u.role}, true) on conflict (organisation_id, user_id) do nothing`
    }
  }
  if (!hasOrgs) {
    await owner`insert into bd_service_types (name) values ('Seed Service') on conflict do nothing`
    const one = async <T>(p: Promise<T[]>) => (await p)[0]
    const company = (name: string) => one(owner`insert into bd_companies (name) values (${name}) returning id`).then((r) => r.id as string)
    const c1 = await company("Company One"),
      c2 = await company("Company Two"),
      c3 = await company("Company Three (no enquiry)")
    const enquiry = (c: string, assignee: string) =>
      one(
        owner`insert into bd_enquiries (company_id, enquiry_date, assignee_id, description) values (${c}, '2026-01-05', ${assignee}, 'seed') returning id`,
      ).then((r) => r.id as string)
    const en1 = await enquiry(c1, USERS.e1.id),
      en2 = await enquiry(c2, USERS.e2.id)
    const fu = (en: string) =>
      one(
        owner`insert into bd_follow_ups (enquiry_id, attempt_number, actual_date, outcome) values (${en}, 1, '2026-01-06', 'Connected') returning id`,
      ).then((r) => r.id as string)
    const fu1 = await fu(en1),
      fu2 = await fu(en2)
    const task = (en: string) =>
      one(
        owner`insert into bd_followup_tasks (enquiry_id, scheduled_date, next_action) values (${en}, '2026-02-01', 'Call') returning id`,
      ).then((r) => r.id as string)
    const t1 = await task(en1),
      t2 = await task(en2)
    const quote = (n: string, c: string, en: string) =>
      one(
        owner`insert into bd_quotations (quote_number, company_id, enquiry_id, quote_date, amount_minor, subtotal_minor, currency, status) values (${n}, ${c}, ${en}, '2026-01-07', 100000, 100000, 'INR', 'Accepted') returning id`,
      ).then((r) => r.id as string)
    const q1 = await quote("PGQ-1", c1, en1),
      q2 = await quote("PGQ-2", c2, en2)
    const qh1 = (await one(owner`insert into bd_quotation_history (quotation_id, to_status) values (${q1}, 'Accepted') returning id`))
      .id as string
    const qh2 = (await one(owner`insert into bd_quotation_history (quotation_id, to_status) values (${q2}, 'Accepted') returning id`))
      .id as string
    const work = (n: string, c: string, en: string, q: string, a: string) =>
      one(
        owner`insert into bd_work_orders (order_number, company_id, enquiry_id, quotation_id, agreed_amount_minor, currency, assignee_id, status) values (${n}, ${c}, ${en}, ${q}, 100000, 'INR', ${a}, 'In Progress') returning id`,
      ).then((r) => r.id as string)
    const w1 = await work("PGW-1", c1, en1, q1, USERS.e1.id),
      w2 = await work("PGW-2", c2, en2, q2, USERS.e2.id)
    const wh1 = (await one(owner`insert into bd_work_history (work_order_id, to_status) values (${w1}, 'In Progress') returning id`))
      .id as string
    const wh2 = (await one(owner`insert into bd_work_history (work_order_id, to_status) values (${w2}, 'In Progress') returning id`))
      .id as string
    const invoice = (n: string, c: string, w: string) =>
      one(
        owner`insert into bd_invoices (invoice_number, company_id, work_order_id, invoice_date, amount_minor, currency) values (${n}, ${c}, ${w}, '2026-01-10', 100000, 'INR') returning id`,
      ).then((r) => r.id as string)
    const i1 = await invoice("PGI-1", c1, w1),
      i2 = await invoice("PGI-2", c2, w2)
    const payment = (k: string, c: string) =>
      one(
        owner`insert into bd_payments (company_id, payment_date, amount_minor, currency, idempotency_key) values (${c}, '2026-01-12', 40000, 'INR', ${k}) returning id`,
      ).then((r) => r.id as string)
    const p1 = await payment("pg-p1", c1),
      p2 = await payment("pg-p2", c2),
      p3 = await payment("pg-p3-unallocated", c1)
    const al1 = (
      await one(owner`insert into bd_payment_allocations (payment_id, invoice_id, amount_minor) values (${p1}, ${i1}, 40000) returning id`)
    ).id as string
    const al2 = (
      await one(owner`insert into bd_payment_allocations (payment_id, invoice_id, amount_minor) values (${p2}, ${i2}, 40000) returning id`)
    ).id as string
    return { c1, c2, c3, en1, en2, fu1, fu2, t1, t2, q1, q2, qh1, qh2, w1, w2, wh1, wh2, i1, i2, p1, p2, p3, al1, al2 }
  }
  await owner`insert into bd_service_types (organisation_id, name) values (${SEED_ORG_ID}, 'Seed Service') on conflict do nothing`
  const one = async <T>(p: Promise<T[]>) => (await p)[0]
  const company = (name: string) =>
    one(owner`insert into bd_companies (organisation_id, name) values (${SEED_ORG_ID}, ${name}) returning id`).then((r) => r.id as string)
  const c1 = await company("Company One"),
    c2 = await company("Company Two"),
    c3 = await company("Company Three (no enquiry)")
  const enquiry = (c: string, assignee: string) =>
    one(
      owner`insert into bd_enquiries (organisation_id, company_id, enquiry_date, assignee_id, description) values (${SEED_ORG_ID}, ${c}, '2026-01-05', ${assignee}, 'seed') returning id`,
    ).then((r) => r.id as string)
  const en1 = await enquiry(c1, USERS.e1.id),
    en2 = await enquiry(c2, USERS.e2.id)
  const fu = (en: string) =>
    one(
      owner`insert into bd_follow_ups (organisation_id, enquiry_id, attempt_number, actual_date, outcome) values (${SEED_ORG_ID}, ${en}, 1, '2026-01-06', 'Connected') returning id`,
    ).then((r) => r.id as string)
  const fu1 = await fu(en1),
    fu2 = await fu(en2)
  const task = (en: string) =>
    one(
      owner`insert into bd_followup_tasks (organisation_id, enquiry_id, scheduled_date, next_action) values (${SEED_ORG_ID}, ${en}, '2026-02-01', 'Call') returning id`,
    ).then((r) => r.id as string)
  const t1 = await task(en1),
    t2 = await task(en2)
  const quote = (n: string, c: string, en: string) =>
    one(
      owner`insert into bd_quotations (organisation_id, quote_number, company_id, enquiry_id, quote_date, amount_minor, subtotal_minor, currency, status) values (${SEED_ORG_ID}, ${n}, ${c}, ${en}, '2026-01-07', 100000, 100000, 'INR', 'Accepted') returning id`,
    ).then((r) => r.id as string)
  const q1 = await quote("PGQ-1", c1, en1),
    q2 = await quote("PGQ-2", c2, en2)
  const qh1 = (
    await one(
      owner`insert into bd_quotation_history (organisation_id, quotation_id, to_status) values (${SEED_ORG_ID}, ${q1}, 'Accepted') returning id`,
    )
  ).id as string
  const qh2 = (
    await one(
      owner`insert into bd_quotation_history (organisation_id, quotation_id, to_status) values (${SEED_ORG_ID}, ${q2}, 'Accepted') returning id`,
    )
  ).id as string
  const work = (n: string, c: string, en: string, q: string, a: string) =>
    one(
      owner`insert into bd_work_orders (organisation_id, order_number, company_id, enquiry_id, quotation_id, agreed_amount_minor, currency, assignee_id, status) values (${SEED_ORG_ID}, ${n}, ${c}, ${en}, ${q}, 100000, 'INR', ${a}, 'In Progress') returning id`,
    ).then((r) => r.id as string)
  const w1 = await work("PGW-1", c1, en1, q1, USERS.e1.id),
    w2 = await work("PGW-2", c2, en2, q2, USERS.e2.id)
  const wh1 = (
    await one(
      owner`insert into bd_work_history (organisation_id, work_order_id, to_status) values (${SEED_ORG_ID}, ${w1}, 'In Progress') returning id`,
    )
  ).id as string
  const wh2 = (
    await one(
      owner`insert into bd_work_history (organisation_id, work_order_id, to_status) values (${SEED_ORG_ID}, ${w2}, 'In Progress') returning id`,
    )
  ).id as string
  const invoice = (n: string, c: string, w: string) =>
    one(
      owner`insert into bd_invoices (organisation_id, invoice_number, company_id, work_order_id, invoice_date, amount_minor, currency) values (${SEED_ORG_ID}, ${n}, ${c}, ${w}, '2026-01-10', 100000, 'INR') returning id`,
    ).then((r) => r.id as string)
  const i1 = await invoice("PGI-1", c1, w1),
    i2 = await invoice("PGI-2", c2, w2)
  const payment = (k: string, c: string) =>
    one(
      owner`insert into bd_payments (organisation_id, company_id, payment_date, amount_minor, currency, idempotency_key) values (${SEED_ORG_ID}, ${c}, '2026-01-12', 40000, 'INR', ${k}) returning id`,
    ).then((r) => r.id as string)
  const p1 = await payment("pg-p1", c1),
    p2 = await payment("pg-p2", c2),
    p3 = await payment("pg-p3-unallocated", c1)
  const al1 = (
    await one(
      owner`insert into bd_payment_allocations (organisation_id, payment_id, invoice_id, amount_minor) values (${SEED_ORG_ID}, ${p1}, ${i1}, 40000) returning id`,
    )
  ).id as string
  const al2 = (
    await one(
      owner`insert into bd_payment_allocations (organisation_id, payment_id, invoice_id, amount_minor) values (${SEED_ORG_ID}, ${p2}, ${i2}, 40000) returning id`,
    )
  ).id as string
  return { c1, c2, c3, en1, en2, fu1, fu2, t1, t2, q1, q2, qh1, qh2, w1, w2, wh1, wh2, i1, i2, p1, p2, p3, al1, al2 }
}
