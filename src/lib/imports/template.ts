/**
 * The downloadable Excel import template, built from the organisation's own stages, sources, lookup lists and currencies.
 *
 * Building it (≈1,000 validation rows per column) is CPU work, and the result only changes when those settings change.
 * `templateFor()` keeps the built file in a small per-instance cache keyed by organisation id AND a hash of everything that
 * goes into the file, so:
 *  - one organisation's template is never served to another (the organisation id is part of the key);
 *  - a settings change produces a new hash, so a stale file is never served (no explicit invalidation needed);
 *  - the hash doubles as the ETag: a browser that already has this exact file gets 304 without a rebuild.
 */
import { createHash } from "node:crypto"
import ExcelJS from "exceljs"
import { DATA_TYPE_DESCRIPTION, isLeadType, LEAD_TYPE_LABEL } from "@/lib/domain"
import { FIELDS, TEMPLATE_SHEETS } from "@/lib/imports/fields"

export type TemplateInput = {
  stages: { leadType: string; label: string; rank: number | null; category: string; isActive: boolean }[]
  sources: { name: string; isActive: boolean }[]
  lookups: Record<string, string[]>
  currencies: string[]
}

/** Code-side template definition: part of the hash, so a release that changes the columns never reuses an old file. */
const DEFINITION_HASH = createHash("sha256").update(JSON.stringify({ FIELDS, TEMPLATE_SHEETS, DATA_TYPE_DESCRIPTION })).digest("hex")

/** Only the fields the file actually uses, in a stable order. */
export function templateInputFrom(
  cfg: { stageRows: TemplateInput["stages"]; sourceRows: TemplateInput["sources"]; lookups: Record<string, string[]> },
  currencies: string[],
): TemplateInput {
  return {
    stages: cfg.stageRows.map((x) => ({ leadType: x.leadType, label: x.label, rank: x.rank, category: x.category, isActive: x.isActive })),
    sources: cfg.sourceRows.map((x) => ({ name: x.name, isActive: x.isActive })),
    lookups: Object.fromEntries(
      Object.keys(cfg.lookups)
        .sort()
        .map((k) => [k, cfg.lookups[k]]),
    ),
    currencies: [...currencies],
  }
}

export function templateHash(input: TemplateInput): string {
  return createHash("sha256").update(DEFINITION_HASH).update(JSON.stringify(input)).digest("hex").slice(0, 32)
}

export async function buildTemplate(input: TemplateInput): Promise<Buffer> {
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
      lines.push([
        sheet,
        f.key,
        f.required ? "Yes" : "",
        `${f.label}${f.help ? " – " + f.help : ""}${f.options ? ` Allowed: ${f.options.join(", ")}.` : ""}`,
      ])
  }
  lines.push([null])
  lines.push(["Stage names", null, null, "Use the stage names below (other names can be mapped once during import)."])
  for (const st of input.stages.filter((x) => x.isActive)) {
    lines.push([
      isLeadType(st.leadType) ? LEAD_TYPE_LABEL[st.leadType] : st.leadType,
      st.label,
      "",
      st.rank ? `Pipeline step ${st.rank}` : `Side status (${st.category.replace("_", " ")})`,
    ])
  }
  lines.push([null])
  lines.push(["Sources", input.sources.map((x) => x.name).join(", ")])
  lines.push(["Currencies", input.currencies.join(", ")])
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
          ? input.stages.filter((x) => x.leadType === type && x.isActive).map((x) => x.label)
          : f.type === "source"
            ? input.sources.filter((x) => x.isActive).map((x) => x.name)
            : f.type === "currency"
              ? input.currencies
              : f.type === "enum"
                ? f.options
                : f.lookup
                  ? input.lookups[f.lookup]
                  : null
      const formula = list && list.length ? `"${list.join(",")}"` : null
      if (formula && formula.length < 255) {
        for (let r = 2; r <= 1000; r++) {
          ws.getCell(r, i + 1).dataValidation = {
            type: "list",
            allowBlank: true,
            formulae: [formula],
            showErrorMessage: f.type !== "lookup",
            errorStyle: "warning",
          }
        }
      }
      if (f.type === "date") ws.getColumn(i + 1).numFmt = "dd/mm/yyyy"
    })
    ws.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } }
    ws.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF26565D" } }
    ws.views = [{ state: "frozen", ySplit: 1 }]
  }
  return Buffer.from(await wb.xlsx.writeBuffer())
}

// ───────────────────────────── per-instance cache
const MAX_ENTRIES = 50
/** key `${organisationId}:${hash}` → built file. Insertion order = recency (re-inserted on hit). In-flight builds are shared. */
const cache = new Map<string, Promise<Buffer>>()

/** The organisation's template file and its ETag (the content hash). Builds at most once per organisation + settings version. */
export async function templateFor(organisationId: string, input: TemplateInput): Promise<{ body: Buffer; etag: string; cached: boolean }> {
  const etag = templateHash(input)
  const key = `${organisationId}:${etag}`
  const hit = cache.get(key)
  if (hit) {
    cache.delete(key)
    cache.set(key, hit)
    return { body: await hit, etag, cached: true }
  }
  // Older versions of this organisation's template can never be requested again: drop them.
  for (const k of cache.keys()) if (k.startsWith(`${organisationId}:`)) cache.delete(k)
  const built = buildTemplate(input)
  cache.set(key, built)
  built.catch(() => cache.delete(key))
  while (cache.size > MAX_ENTRIES) cache.delete(cache.keys().next().value!)
  return { body: await built, etag, cached: false }
}

/** Tests only. */
export function clearTemplateCache() {
  cache.clear()
}
