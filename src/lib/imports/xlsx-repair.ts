/**
 * Second attempt for a valid .xlsx that ExcelJS cannot open. ExcelJS only understands the file layout Excel itself writes;
 * it crashes on cell notes stored the way openpyxl and other tools do (our own template has notes, so filling it in with
 * one of them made it unreadable), on workbooks without a style sheet, and on XML with a namespace prefix. Only what an
 * import never reads is dropped (notes, drawings, tables, links); every cell value stays exactly as it is in the file.
 */
import { crc32, inflateRawSync } from "node:zlib"

type Entry = { name: string; data: Buffer }

/** Entries of a ZIP whose central directory was already checked (checkXlsxUnpackedSize), never unpacking beyond `max` bytes. */
function readZip(buf: Buffer, max: number): Entry[] {
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
  if (eocd < 0) throw new Error("not a zip")
  const out: Entry[] = []
  let left = max
  let pos = buf.readUInt32LE(eocd + 16)
  for (let n = buf.readUInt16LE(eocd + 10); n > 0; n--) {
    const method = buf.readUInt16LE(pos + 10)
    const size = buf.readUInt32LE(pos + 20)
    const nameLength = buf.readUInt16LE(pos + 28)
    const local = buf.readUInt32LE(pos + 42)
    const name = buf.toString("utf8", pos + 46, pos + 46 + nameLength)
    pos += 46 + nameLength + buf.readUInt16LE(pos + 30) + buf.readUInt16LE(pos + 32)
    if (name.endsWith("/")) continue
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28)
    const raw = buf.subarray(start, start + size)
    if (method !== 0 && method !== 8) throw new Error("unsupported compression")
    // The declared sizes can lie, so the limit is enforced on what really comes out.
    const data = method === 0 ? raw : inflateRawSync(raw, { maxOutputLength: Math.max(1, left) })
    left -= data.length
    if (left < 0) throw new Error("too large")
    out.push({ name, data })
  }
  return out
}

/** An uncompressed ZIP: it is read back at once and never stored. */
function writeZip(entries: Entry[]): Buffer {
  const files: Buffer[] = []
  const directory: Buffer[] = []
  let offset = 0
  for (const { name, data } of entries) {
    const path = Buffer.from(name, "utf8")
    const head = Buffer.alloc(30)
    head.writeUInt32LE(0x04034b50, 0)
    head.writeUInt16LE(20, 4)
    head.writeUInt16LE(0x0800, 6) // UTF-8 names
    head.writeUInt32LE(crc32(data), 14)
    head.writeUInt32LE(data.length, 18)
    head.writeUInt32LE(data.length, 22)
    head.writeUInt16LE(path.length, 26)
    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    head.copy(central, 6, 4, 30) // version needed … name length: the same fields, two bytes further on
    central.writeUInt32LE(offset, 42)
    files.push(head, path, data)
    directory.push(central, path)
    offset += head.length + path.length + data.length
  }
  const size = directory.reduce((sum, b) => sum + b.length, 0)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(entries.length, 8)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(size, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...files, ...directory, end])
}

const MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
const PLAIN_STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="${MAIN}"><fonts count="1"><font/></fonts><fills count="1"><fill/></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="1"><xf/></cellXfs></styleSheet>`

/** Drops every `<name …/>` and `<name …>…</name>`, in one pass: a pattern takes minutes on many unclosed ones. */
function withoutElement(xml: string, name: string): string {
  const opening = new RegExp(`<${name}\\b[^<>]*>`, "g")
  const closing = `</${name}>`
  let out = ""
  let kept = 0
  for (let m = opening.exec(xml); m; m = opening.exec(xml)) {
    let end = m.index + m[0].length
    if (!m[0].endsWith("/>")) {
      const close = xml.indexOf(closing, end)
      if (close < 0) break
      end = close + closing.length
    }
    out += xml.slice(kept, m.index)
    kept = opening.lastIndex = end
  }
  return out + xml.slice(kept)
}

/** `<x:row>` -> `<row>` for whichever prefix the file gives the spreadsheet namespace. */
function withoutPrefix(xml: string): string {
  const prefix = xml.match(new RegExp(`xmlns:([A-Za-z_][\\w.-]*)=["']${MAIN}["']`))?.[1]
  if (!prefix || /<(worksheet|workbook|styleSheet|sst)[\s>]/.test(xml)) return xml
  return xml.replace(new RegExp(`<(/?)${prefix.replace(/[.]/g, "\\.")}:`, "g"), "<$1").replace(`xmlns:${prefix}=`, "xmlns=")
}

export function repairXlsx(buf: Uint8Array, max: number): Buffer {
  const entries: Entry[] = []
  for (const { name, data } of readZip(Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength), max)) {
    const sheet = /^xl\/worksheets\/[^/]+\.xml$/.test(name)
    if (/^xl\/(worksheets\/_rels|drawings|tables|media|comments|threadedComments|persons)\//.test(name) || /^xl\/comments\d*\.xml$/.test(name)) continue
    if (!sheet && !/^xl\/(workbook|styles|sharedStrings)\.xml$/.test(name)) {
      entries.push({ name, data })
      continue
    }
    let xml = withoutPrefix(data.toString("utf8"))
    // Each of these points at a part removed above.
    if (sheet)
      xml = withoutElement(withoutElement(xml.replace(/<(legacyDrawing|legacyDrawingHF|drawing|picture)\b[^<>]*\/>/g, ""), "tableParts"), "hyperlinks")
    entries.push({ name, data: Buffer.from(xml, "utf8") })
  }
  if (!entries.some((e) => e.name === "xl/styles.xml")) entries.push({ name: "xl/styles.xml", data: Buffer.from(PLAIN_STYLES, "utf8") })
  return writeZip(entries)
}
