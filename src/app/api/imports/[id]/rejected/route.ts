/** Download the rows that were not imported (errors, duplicates, undecided) with the reasons, as Excel. */
import { and, asc, eq, inArray } from "drizzle-orm"
import { z } from "zod"
import { getDb } from "@/db"
import * as s from "@/db/schema"
import { apiError } from "@/lib/api"
import { fileResponse, toXlsx } from "@/lib/export"
import { requirePermission } from "@/lib/session"
import { withActiveOrganisationContext } from "@/lib/organisation-context"

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requirePermission("reports:view")
    const result = await withActiveOrganisationContext(user.id, user.activeOrganisationId, async () => {
    const id = z.uuid().parse((await params).id)
    const db = getDb()
    const [batch] = await db.select().from(s.importBatches).where(eq(s.importBatches.id, id))
    if (!batch) return Response.json({ error: "Import not found." }, { status: 404 })
    const rows = await db
      .select()
      .from(s.importRows)
      .where(and(eq(s.importRows.batchId, id), inArray(s.importRows.status, ["invalid", "duplicate_in_file", "possible_duplicate"])))
      .orderBy(asc(s.importRows.rowNumber))
    const issues = rows.length
      ? await db.select().from(s.importRowIssues).where(inArray(s.importRowIssues.rowId, rows.map((r) => r.id)))
      : []
    const notImported = rows.filter((r) => r.status !== "possible_duplicate" || r.decision !== "include")
    const headers = [...new Set(notImported.flatMap((r) => Object.keys(r.raw)))]
    const columns = [
      { key: "__row", header: "Row in your file", width: 10 },
      { key: "__reason", header: "Why it was not imported", width: 70 },
      ...headers.map((h) => ({ key: `c:${h}`, header: h })),
    ]
    const data = notImported.map((r) => ({
      __row: r.rowNumber,
      __reason: issues
        .filter((i) => i.rowId === r.id && (i.severity === "error" || i.code === "possible_duplicate"))
        .map((i) => i.message)
        .join(" | "),
      ...Object.fromEntries(headers.map((h) => [`c:${h}`, r.raw[h] ?? null])),
    }))
    return { sheets: [{ name: "Rows not imported", columns, rows: data }], filename: `${batch.originalFilename.replace(/\.(xlsx|csv)$/i, "")} - rows not imported.xlsx` }
    })
    // Build the workbook after the verified transaction closes so ExcelJS does not hold a pooled connection.
    if (result instanceof Response) return result
    return fileResponse(await toXlsx(result.sheets), result.filename, "xlsx")
  } catch (e) {
    return apiError(e)
  }
}
