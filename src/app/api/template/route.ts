/** Downloadable Excel template: one worksheet per data type + an instructions sheet. */
import ExcelJS from "exceljs"
import { connection } from "next/server"
import { DATA_TYPE_DESCRIPTION, isLeadType, LEAD_TYPE_LABEL } from "@/lib/domain"
import { apiError } from "@/lib/api"
import { fileResponse } from "@/lib/export"
import { FIELDS, TEMPLATE_SHEETS } from "@/lib/imports/fields"
import { requirePermission } from "@/lib/session"
import { getConfig, getSettings } from "@/lib/settings"
import { withActiveOrganisationContext } from "@/lib/organisation-context"

export async function GET() {
  await connection() // per-request: depends on the signed-in user and current settings
  try {
    const user = await requirePermission("reports:view")
    const [cfg, settings] = await withActiveOrganisationContext(user.id, user.activeOrganisationId, () => Promise.all([getConfig(), getSettings()]))
    const wb = new ExcelJS.Workbook()
    wb.creator = "Meptor MIS"

    const info = wb.addWorksheet("Instructions")
    info.getColumn(1).width = 28
    info.getColumn(2).width = 34
    info.getColumn(3).width = 12
    info.getColumn(4).width = 90
    const lines: (string | null)[][] = [
      ["Meptor MIS – import template"],
      ["1. Export your records from the CRM, or copy them into the matching worksheet below (one worksheet per data type)."],
      ["2. Keep the header row. Columns may be in any order; extra columns are kept but not used in reports."],
      ["3. Dates: DD/MM/YYYY (e.g. 18/11/2026) or YYYY-MM-DD. You can choose another format when uploading."],
      ["4. Do not type formulas – formulas are never calculated during import; only their saved values are read."],
      ["5. Upload the file in Data Management → Excel Imports. Nothing is saved until you review and confirm."],
      [null],
      ["Worksheet", "Column", "Required", "Meaning"],
    ]
    for (const { type, sheet } of TEMPLATE_SHEETS) {
      lines.push([sheet, null, null, DATA_TYPE_DESCRIPTION[type]])
      for (const f of FIELDS[type].filter((x) => x.template))
        lines.push([sheet, f.key, f.required ? "Yes" : "", `${f.label}${f.help ? " – " + f.help : ""}${f.options ? ` Allowed: ${f.options.join(", ")}.` : ""}`])
    }
    lines.push([null])
    lines.push(["Stage names", null, null, "Use the stage names below (other names can be mapped once during import)."])
    for (const st of cfg.stageRows.filter((x) => x.isActive)) {
      lines.push([isLeadType(st.leadType) ? LEAD_TYPE_LABEL[st.leadType] : st.leadType, st.label, "", st.rank ? `Pipeline step ${st.rank}` : `Side status (${st.category.replace("_", " ")})`])
    }
    lines.push([null])
    lines.push(["Sources", cfg.sourceRows.map((x) => x.name).join(", ")])
    lines.push(["Currencies", settings.currencies.join(", ")])
    lines.forEach((l, i) => {
      const row = info.getRow(i + 1)
      l.forEach((v, j) => (row.getCell(j + 1).value = v))
    })
    info.getRow(1).font = { bold: true, size: 14 }
    info.getRow(8).font = { bold: true }

    for (const { type, sheet } of TEMPLATE_SHEETS) {
      const ws = wb.addWorksheet(sheet)
      const cols = FIELDS[type].filter((f) => f.template)
      cols.forEach((f, i) => {
        const c = ws.getCell(1, i + 1)
        c.value = f.key
        c.note = `${f.label}${f.required ? " (required)" : ""}`
        ws.getColumn(i + 1).width = Math.max(f.key.length + 4, 16)
        const list =
          f.type === "stage" && isLeadType(type)
            ? cfg.stageRows.filter((x) => x.leadType === type && x.isActive).map((x) => x.label)
            : f.type === "source"
              ? cfg.sourceRows.filter((x) => x.isActive).map((x) => x.name)
              : f.type === "currency"
                ? settings.currencies
                : f.type === "enum"
                  ? f.options
                  : f.lookup
                    ? cfg.lookups[f.lookup]
                    : null
        const formula = list && list.length ? `"${list.join(",")}"` : null
        if (formula && formula.length < 255) {
          for (let r = 2; r <= 1000; r++) {
            ws.getCell(r, i + 1).dataValidation = { type: "list", allowBlank: true, formulae: [formula], showErrorMessage: f.type !== "lookup", errorStyle: "warning" }
          }
        }
        if (f.type === "date") ws.getColumn(i + 1).numFmt = "dd/mm/yyyy"
      })
      ws.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } }
      ws.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF26565D" } }
      ws.views = [{ state: "frozen", ySplit: 1 }]
    }
    return fileResponse(Buffer.from(await wb.xlsx.writeBuffer()), "Meptor-MIS-import-template.xlsx", "xlsx")
  } catch (e) {
    return apiError(e)
  }
}
