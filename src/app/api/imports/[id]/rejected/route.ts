/**
 * Download the rows that were not imported (errors, duplicates, undecided) with the reasons, as Excel.
 * The workbook holds the raw cells of the uploaded file (names, phone numbers, e-mails, fees), so it needs the same
 * permission as downloading the original file: imports:manage. Viewing reports does not grant raw import data.
 */
import { and, asc, eq, inArray } from "drizzle-orm"
import { z } from "zod"
import * as s from "@/db/schema"
import { apiError } from "@/lib/api"
import { audit } from "@/lib/audit"
import { fileResponse, toXlsx } from "@/lib/export"
import { requirePermission } from "@/lib/session"
import { withUserContext } from "@/db/rls"
import { resolveActiveOrganisation } from "@/lib/organisation-context"
import type { Tx } from "@/db"

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requirePermission("imports:manage")
    const membership = await resolveActiveOrganisation(user.id, user.activeOrganisationId)
    if (!membership) {
      return Response.json({ error: "No active organisation membership found for this user." }, { status: 403 })
    }

    const id = z.uuid().parse((await params).id)

    // Use withUserContext with the explicitly resolved organisation ID to force a fresh transaction.
    // This ensures we don't nest transactions on PGlite's single connection, which was causing the hang.
    const result = await withUserContext(user.id, membership.organisationId, async (tx: Tx) => {
      // Organisation filter on top of RLS: a batch id from another organisation is simply "not found".
      const [batch] = await tx
        .select()
        .from(s.importBatches)
        .where(and(eq(s.importBatches.id, id), eq(s.importBatches.organisationId, membership.organisationId)))
      if (!batch) return Response.json({ error: "Import not found." }, { status: 404 })
      const rows = await tx
        .select()
        .from(s.importRows)
        .where(and(eq(s.importRows.batchId, id), inArray(s.importRows.status, ["invalid", "duplicate_in_file", "possible_duplicate"])))
        .orderBy(asc(s.importRows.rowNumber))
      const issues = rows.length
        ? await tx
            .select()
            .from(s.importRowIssues)
            .where(
              inArray(
                s.importRowIssues.rowId,
                rows.map((r) => r.id),
              ),
            )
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
      // Recorded inside the verified organisation transaction (audit rows are RLS-protected), like the original-file download.
      await audit(
        {
          userId: user.id,
          userEmail: user.email,
          organisationId: membership.organisationId,
          action: "import.download_rejected_rows",
          entity: "import_batch",
          entityId: id,
        },
        tx,
      )
      return {
        sheets: [{ name: "Rows not imported", columns, rows: data }],
        filename: `${batch.originalFilename.replace(/\.(xlsx|csv)$/i, "")} - rows not imported.xlsx`,
      }
    })
    // Build the workbook after the verified transaction closes so ExcelJS does not hold a pooled connection.
    if (result instanceof Response) return result
    return fileResponse(await toXlsx(result.sheets), result.filename, "xlsx")
  } catch (e) {
    return apiError(e)
  }
}
