// PGlite pre-check of the RLS migration (NOT real PostgreSQL; not a release-gate result).
// Run from the project root:  node artifacts/release-qa/rls-pglite-precheck.mjs   (in-memory PGlite only; never connects to a server)
import { createRequire } from "node:module"
import fs from "node:fs"
const root = process.cwd().split(String.fromCharCode(92)).join("/") + "/"
const require = createRequire(root + "package.json")
const { PGlite } = require("@electric-sql/pglite")
const { drizzle } = require("drizzle-orm/pglite")
const { migrate } = require("drizzle-orm/pglite/migrator")

const db = new PGlite()
await migrate(drizzle({ client: db }), { migrationsFolder: root + "drizzle" })
await db.exec(`CREATE ROLE meptor_app NOSUPERUSER NOBYPASSRLS; GRANT USAGE ON SCHEMA public TO meptor_app;`)
const sqlText = fs.readFileSync(root + "artifacts/release-qa/postgres-test-setup.sql", "utf8")
await db.exec(sqlText.slice(sqlText.indexOf("\n", sqlText.indexOf("PART-2-BEGIN"))))
const q = (s, p) => db.query(s, p).then((r) => r.rows)
for (const [id, role, banned] of [["adm", "admin", false], ["mgr", "manager", false], ["e1", "employee", false], ["e2", "employee", false], ["vw", "viewer", false], ["bn", "employee", true]])
  await q(`insert into "user"(id,name,email,role,banned) values ($1,$1,$1||'@x.io',$2,$3)`, [id, role, banned])
const [c1] = await q(`insert into bd_companies(name) values('C1') returning id`)
const [c2] = await q(`insert into bd_companies(name) values('C2') returning id`)
const [en1] = await q(`insert into bd_enquiries(company_id,enquiry_date,assignee_id) values($1,'2026-01-01','e1') returning id`, [c1.id])
const [en2] = await q(`insert into bd_enquiries(company_id,enquiry_date,assignee_id) values($1,'2026-01-01','e2') returning id`, [c2.id])
const [q1] = await q(`insert into bd_quotations(quote_number,company_id,enquiry_id,quote_date,amount_minor,currency) values('Q1',$1,$2,'2026-01-01',100,'INR') returning id`, [c1.id, en1.id])
const [w1] = await q(`insert into bd_work_orders(order_number,company_id,enquiry_id,quotation_id,agreed_amount_minor,currency,assignee_id) values('W1',$1,$2,$3,100,'INR','e1') returning id`, [c1.id, en1.id, q1.id])
const [i1] = await q(`insert into bd_invoices(invoice_number,company_id,work_order_id,invoice_date,amount_minor,currency) values('I1',$1,$2,'2026-01-01',100,'INR') returning id`, [c1.id, w1.id])
const [p1] = await q(`insert into bd_payments(company_id,payment_date,amount_minor,currency,idempotency_key) values($1,'2026-01-01',50,'INR','k1') returning id`, [c1.id])
await q(`insert into bd_payments(company_id,payment_date,amount_minor,currency,idempotency_key) values($1,'2026-01-01',50,'INR','k2')`, [c1.id])
await q(`insert into bd_payment_allocations(payment_id,invoice_id,amount_minor) values($1,$2,50)`, [p1.id, i1.id])

let pass = 0, fail = 0
async function as(user, stmt, params = []) {
  await db.exec("begin")
  try {
    await q("set local role meptor_app")
    if (user !== null) await q("select set_config('app.user_id', $1, true)", [user])
    const r = await q(stmt, params)
    await db.exec("commit")
    return { rows: r }
  } catch (e) {
    await db.exec("rollback")
    return { error: e.code || e.message }
  }
}
function check(name, cond, detail) {
  if (cond) pass++
  else fail++
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}${cond ? "" : "  -> " + JSON.stringify(detail)}`)
}
let r
r = await as(null, "select id from bd_enquiries"); check("no context: 0 enquiries", r.rows?.length === 0, r)
r = await as("nobody", "select id from bd_enquiries"); check("unknown user: 0 rows", r.rows?.length === 0, r)
r = await as("bn", "select id from bd_enquiries"); check("banned user: 0 rows", r.rows?.length === 0, r)
r = await as("adm", "select id from bd_enquiries"); check("admin: 2 enquiries", r.rows?.length === 2, r)
r = await as("vw", "select id from bd_enquiries"); check("viewer: 2 enquiries", r.rows?.length === 2, r)
r = await as("e1", "select id from bd_enquiries"); check("e1: only own enquiry", r.rows?.length === 1 && r.rows[0].id === en1.id, r)
r = await as("e2", "select id from bd_companies"); check("e2: only own company", r.rows?.length === 1 && r.rows[0].id === c2.id, r)
r = await as("e1", "select id from bd_payments"); check("e1: only allocated payment", r.rows?.length === 1 && r.rows[0].id === p1.id, r)
r = await as("e2", "select id from bd_payment_allocations"); check("e2: no allocations of e1", r.rows?.length === 0, r)
r = await as("e2", "select id from bd_invoices"); check("e2: no invoices of e1", r.rows?.length === 0, r)
r = await as("e1", "update bd_enquiries set status='Interested' where id=$1 returning id", [en2.id]); check("e1 cannot update e2 enquiry", r.rows?.length === 0, r)
r = await as("e1", "update bd_enquiries set status='Interested' where id=$1 returning id", [en1.id]); check("e1 can update own enquiry", r.rows?.length === 1, r)
r = await as("e1", "update bd_enquiries set assignee_id='e2' where id=$1", [en1.id]); check("e1 cannot reassign", r.error === "42501", r)
r = await as("e1", "insert into bd_companies(name) values('x')"); check("e1 cannot create company", r.error === "42501", r)
r = await as("e1", "insert into bd_follow_ups(enquiry_id,attempt_number,actual_date,outcome,performed_by) values($1,1,'2026-01-02','Connected','e1')", [en1.id]); check("e1 follow-up on own enquiry", !r.error, r)
r = await as("e1", "insert into bd_follow_ups(enquiry_id,attempt_number,actual_date,outcome,performed_by) values($1,1,'2026-01-02','Connected','e1')", [en2.id]); check("e1 follow-up on e2 enquiry denied", r.error === "42501", r)
r = await as("e1", "insert into bd_payments(company_id,payment_date,amount_minor,currency,idempotency_key) values($1,'2026-01-01',1,'INR','e')", [c1.id]); check("e1 cannot record payment", r.error === "42501", r)
r = await as("vw", "insert into bd_companies(name) values('x')"); check("viewer cannot insert", r.error === "42501", r)
r = await as("vw", "update bd_work_orders set status='Completed' returning id"); check("viewer update affects 0 rows", r.rows?.length === 0, r)
r = await as("mgr", "insert into bd_companies(name) values('m')"); check("manager can create company", !r.error, r)
r = await as("mgr", "insert into bd_service_types(name) values('m')"); check("manager cannot edit settings list", r.error === "42501", r)
r = await as("adm", "insert into bd_service_types(name) values('a')"); check("admin can edit settings list", !r.error, r)
r = await as("mgr", "insert into bd_payments(company_id,payment_date,amount_minor,currency,idempotency_key) values($1,'2026-01-01',1,'INR','m1')", [c1.id]); check("manager can record payment", !r.error, r)
r = await as("adm", "delete from bd_payments"); check("no DELETE on bd_payments even for admin", r.error === "42501", r)
r = await as("adm", "update bd_payments set amount_minor=1"); check("no UPDATE on bd_payments (append-only)", r.error === "42501", r)
r = await as("adm", "truncate bd_payments"); check("no TRUNCATE", r.error === "42501", r)
r = await as("adm", "alter table bd_payments disable row level security"); check("cannot disable RLS", r.error === "42501", r)
r = await as("adm", "drop policy bd_payments_select on bd_payments"); check("cannot drop policy", r.error === "42501", r)
r = await as("e1", "select set_config('app.user_role','admin',true); "); r = await as("e1", "select app_user_role() as r"); check("role comes from user table", r.rows?.[0]?.r === "employee", r)
await db.exec("begin"); await q("set local role meptor_app"); await q("select set_config('app.user_id','adm',true)"); await db.exec("commit")
r = await as(null, "select id from bd_enquiries"); check("context gone after commit (same connection)", r.rows?.length === 0, r)
r = await q("select coalesce(current_setting('app.user_id', true),'') as v"); check("app.user_id empty after commit", r[0].v === "", r)
await db.exec("begin"); await q("set local role meptor_app"); await q("select set_config('app.user_id','adm',true)"); await db.exec("rollback")
r = await q("select coalesce(current_setting('app.user_id', true),'') as v"); check("app.user_id empty after rollback", r[0].v === "", r)
r = await as("e1", "set local row_security = off; select id from bd_enquiries")
r = await (async () => { await db.exec("begin"); try { await q("set local role meptor_app"); await q("select set_config('app.user_id','e1',true)"); await q("set local row_security = off"); await q("select id from bd_enquiries"); await db.exec("commit"); return { ok: true } } catch (e) { await db.exec("rollback"); return { error: e.code } } })()
check("row_security=off cannot bypass RLS", r.error === "42501", r)
console.log(`\nPGlite pre-check: ${pass} passed, ${fail} failed`)
await db.close()
process.exit(fail ? 1 : 0)
