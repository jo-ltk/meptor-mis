/**
 * Writes an .xlsx while it is being sent. Rows go through the compressor in small blocks and leave at once, so a file of any size needs the
 * memory of one block, the download starts with the first rows, and other requests get their turn between two blocks. (ExcelJS builds the
 * whole workbook in memory first; for a large list the server answered nobody else in the meantime.)
 * Texts are stored in the cells themselves (inline strings), which Excel, LibreOffice, Google Sheets and our own import read.
 */
import { pipeline, Readable } from "node:stream"
import { crc32, createDeflateRaw } from "node:zlib"

export type StreamSheet = {
  name: string
  title?: string
  notes?: string[]
  columns: { header: string; width?: number; numFmt?: string }[]
  /** Blocks of rows; a row holds one value per column. */
  rows: AsyncIterable<unknown[][]>
}

/** The most characters Excel accepts in one cell; with more it calls the file damaged. */
const CELL_MAX = 32_767
const CUT_MARK = "… (cut)"
const STYLE = { header: 1, title: 2, note: 3, firstNumFmt: 4 }

// Characters no XML file may contain, and the three that need an escape.
// eslint-disable-next-line no-control-regex
const ILLEGAL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g
// eslint-disable-next-line no-control-regex
const SPECIAL = /[&<>\u0000-\u001F\uFFFE\uFFFF]/
function xml(text: string): string {
  if (!SPECIAL.test(text)) return text
  return text.replace(ILLEGAL, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\r\n?/g, "\n")
}
const attribute = (text: string) => xml(text).replace(/"/g, "&quot;")

/** 0 → A, 25 → Z, 26 → AA. */
function letters(index: number): string {
  let out = ""
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) out = String.fromCharCode(65 + ((n - 1) % 26)) + out
  return out
}

function cell(column: string, row: number, value: unknown, style: number): string {
  if (value === null || value === undefined || value === "") return ""
  const start = `<c r="${column}${row}"${style ? ` s="${style}"` : ""}`
  if (typeof value === "number") return Number.isFinite(value) ? `${start}><v>${value}</v></c>` : ""
  if (typeof value === "boolean") return `${start} t="b"><v>${value ? 1 : 0}</v></c>`
  let text = typeof value === "string" ? value : value instanceof Date ? value.toISOString() : typeof value === "object" ? JSON.stringify(value) : String(value)
  if (text.length > CELL_MAX) text = text.slice(0, CELL_MAX - CUT_MARK.length) + CUT_MARK
  return `${start} t="inlineStr"><is><t xml:space="preserve">${xml(text)}</t></is></c>`
}

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
const MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
const PACKAGE = "http://schemas.openxmlformats.org/package/2006"

async function* sheetXml(sheet: StreamSheet, styleOf: (numFmt?: string) => number): AsyncGenerator<string> {
  const names = sheet.columns.map((_, i) => letters(i))
  const styles = sheet.columns.map((c) => styleOf(c.numFmt))
  const top: string[] = []
  let row = 1
  if (sheet.title) {
    top.push(`<row r="1">${cell("A", 1, sheet.title, STYLE.title)}</row>`)
    for (const note of sheet.notes ?? []) top.push(`<row r="${++row}">${cell("A", row, note, STYLE.note)}</row>`)
    row += 2
  }
  top.push(`<row r="${row}">${sheet.columns.map((c, i) => cell(names[i], row, c.header, STYLE.header)).join("")}</row>`)
  const columns = sheet.columns.map((c, i) => {
    const width = c.width ?? Math.min(Math.max(c.header.length + 2, 12), 48)
    return `<col min="${i + 1}" max="${i + 1}" width="${width}"${styles[i] ? ` style="${styles[i]}"` : ""} customWidth="1"/>`
  })
  yield `${XML}<worksheet xmlns="${MAIN}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="${row}" topLeftCell="A${row + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/>${columns.length ? `<cols>${columns.join("")}</cols>` : ""}<sheetData>${top.join("")}`
  for await (const block of sheet.rows) {
    let out = ""
    for (const values of block) {
      row++
      out += `<row r="${row}">`
      for (let i = 0; i < names.length; i++) out += cell(names[i], row, values[i], styles[i])
      out += "</row>"
    }
    if (out) yield out
  }
  yield "</sheetData></worksheet>"
}

function stylesXml(numFmts: string[]): string {
  const font = (inner: string, size = 11, colour = "") => `<font>${inner}<sz val="${size}"/>${colour}<name val="Calibri"/><family val="2"/></font>`
  const look = (numFmt: number, fontId: number, fillId = 0) =>
    `<xf numFmtId="${numFmt}" fontId="${fontId}" fillId="${fillId}" borderId="0" xfId="0"${numFmt ? ' applyNumberFormat="1"' : ""}${fontId ? ' applyFont="1"' : ""}${fillId ? ' applyFill="1"' : ""}/>`
  const looks = [look(0, 0), look(0, 1, 2), look(0, 2), look(0, 3), ...numFmts.map((_, i) => look(164 + i, 0))]
  return (
    `${XML}<styleSheet xmlns="${MAIN}">` +
    (numFmts.length ? `<numFmts count="${numFmts.length}">${numFmts.map((f, i) => `<numFmt numFmtId="${164 + i}" formatCode="${attribute(f)}"/>`).join("")}</numFmts>` : "") +
    `<fonts count="4">${font("")}${font("<b/>", 11, '<color rgb="FFFFFFFF"/>')}${font("<b/>", 13)}${font("<i/>", 11, '<color rgb="FF5B6B70"/>')}</fonts>` +
    '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF26565D"/><bgColor indexed="64"/></patternFill></fill></fills>' +
    '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    `<cellXfs count="${looks.length}">${looks.join("")}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`
  )
}

type Part = { name: string; body: () => AsyncIterable<string> | Iterable<string> }

/** A ZIP whose sizes follow each file (data descriptors), so nothing has to be kept or known beforehand. */
async function* zip(parts: Part[]): AsyncGenerator<Buffer> {
  const now = new Date()
  const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1)
  const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate()
  // Version 2.0, UTF-8 names, sizes afterwards, deflate.
  const common = (crc: number, packed: number, size: number, name: Buffer) => {
    const b = Buffer.alloc(26)
    b.writeUInt16LE(20, 0)
    b.writeUInt16LE(0x0808, 2)
    b.writeUInt16LE(8, 4)
    b.writeUInt16LE(time, 6)
    b.writeUInt16LE(date, 8)
    b.writeUInt32LE(crc, 10)
    b.writeUInt32LE(packed, 14)
    b.writeUInt32LE(size, 18)
    b.writeUInt16LE(name.length, 22)
    return b
  }
  const directory: Buffer[] = []
  let offset = 0
  for (const part of parts) {
    const name = Buffer.from(part.name)
    const start = offset
    let crc = 0
    let size = 0
    let packed = 0
    const counted = async function* () {
      for await (const text of part.body()) {
        const bytes = Buffer.from(text)
        crc = crc32(bytes, crc)
        size += bytes.length
        yield bytes
      }
    }
    const local = Buffer.concat([Buffer.from([0x50, 0x4b, 3, 4]), common(0, 0, 0, name), name])
    offset += local.length
    yield local
    // A read error in `counted` reaches the loop below through the pipeline.
    const compressed = pipeline(Readable.from(counted()), createDeflateRaw({ level: 5 }), () => {})
    for await (const chunk of compressed as AsyncIterable<Buffer>) {
      packed += chunk.length
      offset += chunk.length
      yield chunk
    }
    const after = Buffer.alloc(16)
    after.writeUInt32LE(0x08074b50, 0)
    after.writeUInt32LE(crc, 4)
    after.writeUInt32LE(packed, 8)
    after.writeUInt32LE(size, 12)
    offset += after.length
    yield after
    const rest = Buffer.alloc(14)
    rest.writeUInt32LE(start, 10)
    directory.push(Buffer.concat([Buffer.from([0x50, 0x4b, 1, 2, 20, 0]), common(crc, packed, size, name), rest, name]))
  }
  const entries = Buffer.concat(directory)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(parts.length, 8)
  end.writeUInt16LE(parts.length, 10)
  end.writeUInt32LE(entries.length, 12)
  end.writeUInt32LE(offset, 16)
  yield Buffer.concat([entries, end])
}

export function xlsxChunks(sheets: StreamSheet[]): AsyncGenerator<Buffer> {
  const numFmts = [...new Set(sheets.flatMap((s) => s.columns.map((c) => c.numFmt)).filter((f): f is string => !!f))]
  const styleOf = (numFmt?: string) => (numFmt ? STYLE.firstNumFmt + numFmts.indexOf(numFmt) : 0)
  const relation = (id: number, type: string, target: string) => `<Relationship Id="rId${id}" Type="${REL}/${type}" Target="${target}"/>`
  const part = (type: string, name: string) => `<Override PartName="/${name}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.${type}+xml"/>`
  const fixed = (name: string, body: string): Part => ({ name, body: () => [XML + body] })
  return zip([
    fixed(
      "[Content_Types].xml",
      `<Types xmlns="${PACKAGE}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${part("sheet.main", "xl/workbook.xml")}${part("styles", "xl/styles.xml")}${sheets.map((_, i) => part("worksheet", `xl/worksheets/sheet${i + 1}.xml`)).join("")}</Types>`,
    ),
    fixed("_rels/.rels", `<Relationships xmlns="${PACKAGE}/relationships">${relation(1, "officeDocument", "xl/workbook.xml")}</Relationships>`),
    fixed(
      "xl/workbook.xml",
      `<workbook xmlns="${MAIN}" xmlns:r="${REL}"><sheets>${sheets.map((s, i) => `<sheet name="${attribute(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`,
    ),
    fixed(
      "xl/_rels/workbook.xml.rels",
      `<Relationships xmlns="${PACKAGE}/relationships">${sheets.map((_, i) => relation(i + 1, "worksheet", `worksheets/sheet${i + 1}.xml`)).join("")}${relation(sheets.length + 1, "styles", "styles.xml")}</Relationships>`,
    ),
    { name: "xl/styles.xml", body: () => [stylesXml(numFmts)] },
    ...sheets.map((sheet, i): Part => ({ name: `xl/worksheets/sheet${i + 1}.xml`, body: () => sheetXml(sheet, styleOf) })),
  ])
}
