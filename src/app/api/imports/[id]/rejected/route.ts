/**
 * Download the rows that were not imported (errors, duplicates, undecided) with the reasons, as Excel.
 * The workbook holds the raw cells of the uploaded file (names, phone numbers, e-mails, fees), so it needs the same
 * permission as downloading the original file: imports:manage. Viewing reports does not grant raw import data.
 */
import { and, asc, eq, inArray, or, sql } from "drizzle-orm"
import { z } from "zod"
import * as s from "@/db/schema"
import { apiError, safeErrorFacts } from "@/lib/api"
import { audit } from "@/lib/audit"
import { fileResponse, fileStream } from "@/lib/export"
import { requirePermission } from "@/lib/session"
import { resolveActiveOrganisation, withOrganisationContext } from "@/lib/organisation-context"
import type { Tx } from "@/db"

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requirePermission("imports:manage")
    const membership = await resolveActiveOrganisation(user.id, user.activeOrganisationId)
    if (!membership) {
      return Response.json({ error: "No active organisation membership found for this user." }, { status: 403 })
    }

    const id = z.uuid().parse((await params).id)

    const result = await withOrganisationContext(user.id, membership.organisationId, async (tx: Tx) => {
      // Organisation filter on top of RLS: a batch id from another organisation is simply "not found".
      const [batch] = await tx
        .select()
        .from(s.importBatches)
        .where(and(eq(s.importBatches.id, id), eq(s.importBatches.organisationId, membership.organisationId)))
      if (!batch) return Response.json({ error: "Import not found." }, { status: 404 })
      const rows = await tx
        .select({ id: s.importRows.id, rowNumber: s.importRows.rowNumber, raw: s.importRows.raw })
        .from(s.importRows)
        .where(
          and(
            eq(s.importRows.batchId, id),
            or(
              inArray(s.importRows.status, ["invalid", "duplicate_in_file"]),
              and(eq(s.importRows.status, "possible_duplicate"), sql`${s.importRows.decision} is distinct from 'include'`),
            ),
          ),
        )
        .orderBy(asc(s.importRows.rowNumber))
      const issues = rows.length
        ? await tx
            .select({ rowId: s.importRowIssues.rowId, message: s.importRowIssues.message })
            .from(s.importRowIssues)
            .where(
              and(
                eq(s.importRowIssues.batchId, id),
                or(eq(s.importRowIssues.severity, "error"), inArray(s.importRowIssues.code, ["possible_duplicate", "already_here"])),
              ),
            )
            .orderBy(asc(s.importRowIssues.id))
        : []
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
      return { rows, issues, filename: `${batch.originalFilename.replace(/\.(xlsx|csv)$/i, "")} - rows not imported.xlsx` }
    })
    if (result instanceof Response) return result
    // The file is made after the transaction, so nobody waits for the database behind it.
    const reasons = new Map<number, string>()
    for (const { rowId, message } of result.issues) reasons.set(rowId, reasons.has(rowId) ? `${reasons.get(rowId)} | ${message}` : message)
    const headers = new Set<string>()
    for (const { raw } of result.rows) for (const h of Object.keys(raw)) headers.add(h)
    const columns = [
      { key: "__row", header: "Row in your file", width: 10 },
      { key: "__reason", header: "Why it was not imported", width: 70 },
      ...[...headers].map((h) => ({ key: `c:${h}`, header: h })),
    ]
    const rows = result.rows.map((r) => ({
      __row: r.rowNumber,
      __reason: reasons.get(r.id) ?? "",
      ...Object.fromEntries(Object.entries(r.raw).map(([h, v]) => [`c:${h}`, v])),
    }))
    const body = fileStream([{ name: "Rows not imported", columns, rows }], "xlsx", (e) => console.error("[rejected rows] stopped", safeErrorFacts(e)))
    return fileResponse(body, result.filename, "xlsx")
  } catch (e) {
    return apiError(e)
  }
}
