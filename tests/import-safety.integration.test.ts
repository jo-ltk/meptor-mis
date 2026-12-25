/** Imports must not lose, hide or repeat records: same file twice, empty cells, undo then upload again, Business Development. */
import { PGlite } from "@electric-sql/pglite"
import { eq } from "drizzle-orm"
import { drizzle } from "drizzle-orm/pglite"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { setDbForTests, type Db } from "@/db"
import { ensureDefaults, runMigrations } from "@/db/bootstrap"
import * as s from "@/db/schema"
import type { DataType } from "@/lib/domain"
import { suggestMapping } from "@/lib/imports/fields"
import { commitBatch, stageImport, undoImportBatch } from "@/lib/imports/service"
import { sha256 } from "@/lib/storage"
import { ensureTestUserWithOrg, TEST_ORG_ID } from "./helpers/tenant-fixture"

let client: PGlite
let db: Db
beforeAll(async () => {
  client = new PGlite()
  db = drizzle({ client, schema: s }) as unknown as Db
  setDbForTests(db)
  await runMigrations(db, "pglite")
  await ensureDefaults(db)
  await ensureTestUserWithOrg(db, { id: "u1", role: "admin" })
})
afterAll(async () => {
  setDbForTests(undefined)
  await client.close()
})

async function check(text: string, dataType: DataType = "candidate", sheetName = "CSV") {
  const buffer = new TextEncoder().encode(text)
  return stageImport(db, {
    organisationId: TEST_ORG_ID,
    dataType,
    filename: "list.csv",
    storageKey: "imports/2026/12/00000000-0000-0000-0000-000000000000.csv",
    buffer,
    fileHash: sha256(buffer),
    sheetName,
    columnMap: suggestMapping(dataType, text.split("\n")[0].split(",")),
    dateFormat: "DMY",
    defaultCurrency: null,
    reportingDate: "2026-12-24",
    userId: "u1",
  })
}
/** The same options as the import screen. */
const save = (batchId: string, includeRowIds: number[] = []) =>
  commitBatch(db, {
    batchId,
    userId: "u1",
    includeRowIds,
    applyUpdates: true,
    acknowledgeDuplicateFile: true,
  })
async function upload(text: string, dataType: DataType = "candidate") {
  const { batchId } = await check(text, dataType)
  return { batchId, ...(await save(batchId)) }
}
const byId = async (id: string) => (await db.select().from(s.leads).where(eq(s.leads.externalId, id)))[0]
const byPhone = (phone: string) => db.select().from(s.leads).where(eq(s.leads.phone, phone))

describe("contact number + position", () => {
  it("the same file twice adds nobody twice, with or without positions", async () => {
    for (const file of ["Name,Phone\nAsha,9847000001\nBinu,9847000002", "Name,Phone,Position\nCini,9847000003,Nurse"]) {
      const rows = file.split("\n").length - 1
      expect(await upload(file)).toMatchObject({ inserted: rows, skipped: 0 })
      expect(await upload(file)).toMatchObject({ inserted: 0, skipped: rows })
    }
  })
  it("the same person for another position is skipped until picked; coming back for either is recognised", async () => {
    const file = "Name,Phone,Position\nCini,+91 98470 00003,Driver"
    expect(await upload(file)).toMatchObject({ inserted: 0, skipped: 1 })
    const { batchId } = await check(file, "candidate")
    const [row] = await db.select().from(s.importRows).where(eq(s.importRows.batchId, batchId))
    expect(await save(batchId, [row.id])).toMatchObject({ inserted: 1 })
    expect(await upload("Name,Phone,Position\nCini K,9847000003,driver\nCini,9847000003,NURSE")).toMatchObject({ inserted: 0, skipped: 2 })
  })
  it("of two people sharing a phone, without positions, the second is added only when picked", async () => {
    const file = "Name,Phone\nDev,9847000010\nDevi,9847000010\nDev,9847000010"
    const { batchId } = await check(file, "candidate")
    const rows = await db.select().from(s.importRows).where(eq(s.importRows.batchId, batchId)).orderBy(s.importRows.rowNumber)
    expect(await save(batchId, [rows[1].id])).toMatchObject({ inserted: 2, skipped: 1 })
    expect(await upload("Name,Phone\nDevan,9847000010")).toMatchObject({ inserted: 0, skipped: 1 })
  })
  it("a skipped person is added when the user picks them", async () => {
    const { batchId } = await check("Name,Phone\nAsha,9847000001")
    const [row] = await db.select().from(s.importRows).where(eq(s.importRows.batchId, batchId))
    expect(await save(batchId, [row.id])).toMatchObject({ inserted: 1 })
  })
})

describe("an existing record", () => {
  it("keeps everything when the new file has empty or unknown cells", async () => {
    await upload("ID,Name,Phone,Date,Source,Status,Notes\nX1,Cini,9847000020,01/11/2026,Google,Interview,call back")
    const before = await byId("X1")
    expect(await upload("ID,Name,Phone,Date,Source,Status,Notes\nX1,Cini,,,,,")).toMatchObject({ unchanged: 1, updated: 0 })
    // One real change next to unusable values: only that one is saved.
    expect(await upload("ID,Name,Phone,Date,Source,Status,Notes\nX1,Cini Jose,abc,99/99/2026,zzz,zzz,")).toMatchObject({ updated: 1 })
    const after = await byId("X1")
    expect(after).toMatchObject({
      name: "Cini Jose",
      phone: before.phone,
      enquiryDate: "2026-11-01",
      stageId: before.stageId,
      sourceId: before.sourceId,
      platform: before.platform,
      notes: "call back",
    })
    const events = await db.select().from(s.leadStageEvents).where(eq(s.leadStageEvents.leadId, before.id))
    expect(events.every((e) => e.stageId === before.stageId)).toBe(true)
  })
  it("keeps HR service details too", async () => {
    await upload("ID,Company,HR service type,Commercial details\nH1,Acme,Payroll,10k", "hr_service")
    await upload("ID,Company,HR service type,Commercial details\nH1,Acme Ltd,,", "hr_service")
    const lead = await byId("H1")
    const [hr] = await db.select().from(s.hrServiceLeads).where(eq(s.hrServiceLeads.leadId, lead.id))
    expect(lead.name).toBe("Acme Ltd")
    expect(hr).toMatchObject({ serviceType: "Payroll", commercialDetails: "10k" })
  })
  it("an income row keeps its link, invoice date and notes", async () => {
    await upload(
      "Record ID,Date,Income type,Status,Amount,Currency,Invoice date,Related id,Notes\nI1,01/11/2026,candidate,invoiced,100,INR,02/11/2026,X1,first",
      "income",
    )
    await upload(
      "Record ID,Date,Income type,Status,Amount,Currency,Invoice date,Related id,Notes\nI1,01/11/2026,candidate,invoiced,150,INR,,,",
      "income",
    )
    const [entry] = await db.select().from(s.incomeEntries).where(eq(s.incomeEntries.externalId, "I1"))
    expect(entry).toMatchObject({
      amount: 150,
      invoiceDate: "2026-11-02",
      relatedExternalId: "X1",
      relatedLeadId: (await byId("X1")).id,
      notes: "first",
    })
  })
})

describe("undo, then upload again", () => {
  const undo = (batchId: string) => undoImportBatch(db, { batchId, orgId: TEST_ORG_ID, userId: "u1" })
  it("brings people back, and that upload can be undone as well", async () => {
    const first = await upload("ID,Name,Phone\nY1,Dev,9847000030")
    await undo(first.batchId)
    const again = await upload("ID,Name,Phone\nY1,Dev,9847000030")
    expect(again).toMatchObject({ updated: 1 })
    expect(await byId("Y1")).toMatchObject({ archivedAt: null, archiveReason: null })
    expect(await undo(again.batchId)).toEqual({ archived: 1, kept: 0 })
  })
  it("works for people without a record ID", async () => {
    const first = await upload("Name,Phone\nElsa,9847000031")
    await undo(first.batchId)
    expect(await upload("Name,Phone\nElsa,9847000031")).toMatchObject({ inserted: 1 })
    expect((await byPhone("9847000031")).filter((l) => !l.archivedAt)).toHaveLength(1)
  })
  it("a record staff archived stays archived", async () => {
    await upload("ID,Name,Phone\nY2,Faby,9847000032")
    await db.update(s.leads).set({ archivedAt: new Date(), archiveReason: "Asked to be removed" }).where(eq(s.leads.externalId, "Y2"))
    await upload("ID,Name,Phone\nY2,Faby J,9847000032")
    expect((await byId("Y2")).archivedAt).not.toBeNull()
  })
})

it("a wrong e-mail does not cost the person", async () => {
  expect(await upload("Name,Phone,Email\nEby,9847000040,none")).toMatchObject({ inserted: 1, rejected: 0 })
  expect((await byPhone("9847000040"))[0]).toMatchObject({ email: null, extra: { "Email (as written)": "none" } })
})

describe("Business Development", () => {
  const file =
    "Client Name,Contact Person,Phone,Requirement,City floor,Date\nBlue Shop,Mia,9847000050,Website,2nd,01/12/2026\nBlue Shop,Mia,9847000050,Payroll help,,02/12/2026\nRed Cafe,,,Staff training,,"
  it("becomes companies and enquiries, never recruitment leads", async () => {
    const leads = (await db.select().from(s.leads)).length
    expect(await upload(file, "bd_enquiry")).toMatchObject({ inserted: 3 })
    expect((await db.select().from(s.bdCompanies)).map((c) => c.name).sort()).toEqual(["Blue Shop", "Red Cafe"])
    const enquiries = await db.select().from(s.bdEnquiries)
    expect(enquiries.find((e) => e.description === "Website")).toMatchObject({
      status: "New",
      enquiryDate: "2026-12-01",
      notes: "City floor: 2nd",
      createdBy: "u1",
    })
    expect((await db.select().from(s.leads)).length).toBe(leads)
  })
  it("the same file again adds nothing; a new request reuses the company", async () => {
    expect(await upload(file, "bd_enquiry")).toMatchObject({ inserted: 0, skipped: 3 })
    expect(await upload("Company,Requirement\nblue shop,Logo", "bd_enquiry")).toMatchObject({ inserted: 1 })
    expect(await db.select().from(s.bdCompanies)).toHaveLength(2)
  })
})
