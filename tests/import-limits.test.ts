/**
 * Import safety: an .xlsx is checked for its unpacked size (ZIP central directory) before ExcelJS reads it, so a small
 * "zip bomb" cannot exhaust memory. Ordinary workbooks still parse. IMPORT_BENCH=1 prints parse time and heap at several sizes.
 */
import { deflateRawSync } from "node:zlib"
import ExcelJS from "exceljs"
import { describe, expect, it } from "vitest"
import { checkXlsxUnpackedSize, FileRejectedError, parseCsv, parseXlsx, XLSX_MAX_UNPACKED_BYTES } from "@/lib/imports/parse"

async function workbook(rows: number, cols = 6) {
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet("Leads")
  ws.addRow(Array.from({ length: cols }, (_, i) => `Column ${i}`))
  for (let r = 0; r < rows; r++) ws.addRow(Array.from({ length: cols }, (_, i) => (i === 0 ? `L${r}` : `value ${r}-${i}`)))
  return new Uint8Array(await wb.xlsx.writeBuffer())
}

/** CRC-32 (IEEE) for the hand-built archive below. */
function crc32(data: Uint8Array) {
  let c = ~0
  for (const b of data) {
    c ^= b
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1))
  }
  return ~c >>> 0
}

/** A real, well-formed ZIP with one deflated entry: a tiny file that unpacks to `size` bytes of zeros. */
function zipBomb(size: number) {
  const raw = new Uint8Array(size)
  const packed = deflateRawSync(raw, { level: 9 })
  const name = Buffer.from("xl/worksheets/sheet1.xml")
  const crc = crc32(raw)
  const local = Buffer.alloc(30)
  local.writeUInt32LE(0x04034b50, 0)
  local.writeUInt16LE(20, 4)
  local.writeUInt16LE(8, 8)
  local.writeUInt32LE(crc, 14)
  local.writeUInt32LE(packed.length, 18)
  local.writeUInt32LE(size, 22)
  local.writeUInt16LE(name.length, 26)
  const central = Buffer.alloc(46)
  central.writeUInt32LE(0x02014b50, 0)
  central.writeUInt16LE(20, 4)
  central.writeUInt16LE(20, 6)
  central.writeUInt16LE(8, 10)
  central.writeUInt32LE(crc, 16)
  central.writeUInt32LE(packed.length, 20)
  central.writeUInt32LE(size, 24)
  central.writeUInt16LE(name.length, 28)
  central.writeUInt32LE(0, 42)
  const cdOffset = local.length + name.length + packed.length
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(1, 8)
  end.writeUInt16LE(1, 10)
  end.writeUInt32LE(central.length + name.length, 12)
  end.writeUInt32LE(cdOffset, 16)
  return new Uint8Array(Buffer.concat([local, name, packed, central, name, end]))
}

describe("xlsx unpacked-size limit", () => {
  it("an ordinary workbook passes the check and still parses", async () => {
    const buf = await workbook(500)
    expect(checkXlsxUnpackedSize(buf)).toBeGreaterThan(0)
    const [sheet] = await parseXlsx(buf, 20_000)
    expect(sheet.rows).toHaveLength(500)
    expect(sheet.truncated).toBe(false)
  })

  it("refuses a compressed archive that unpacks beyond the limit, before ExcelJS reads it", async () => {
    const bomb = zipBomb(XLSX_MAX_UNPACKED_BYTES + 1024 * 1024)
    expect(bomb.byteLength).toBeLessThan(1024 * 1024) // a sub-megabyte upload…
    expect(() => checkXlsxUnpackedSize(bomb)).toThrow(/unpacks to more than 200 MB/)
    await expect(parseXlsx(bomb)).rejects.toBeInstanceOf(FileRejectedError)
  })

  it("the limit is explicit and can be checked against a smaller cap", async () => {
    const buf = await workbook(2_000)
    expect(() => checkXlsxUnpackedSize(buf, 10_000)).toThrow(FileRejectedError)
  })

  it("refuses a damaged archive with the usual 'could not read' message", async () => {
    const junk = new Uint8Array([0x50, 0x4b, 3, 4, ...new Array(200).fill(7)])
    expect(() => checkXlsxUnpackedSize(junk)).toThrow(/could not read this Excel file/)
    const buf = await workbook(10)
    const cut = buf.slice(0, buf.byteLength - 30) // end-of-directory record cut off
    expect(() => checkXlsxUnpackedSize(cut)).toThrow(FileRejectedError)
  })

  it("an oversized CSV is reported as truncated (the caller then refuses it, never imports part of it)", () => {
    const csv = new TextEncoder().encode(["id,name", ...Array.from({ length: 150 }, (_, i) => `${i},n${i}`)].join("\n"))
    const [sheet] = parseCsv(csv, 100)
    expect(sheet.truncated).toBe(true)
  })
})

describe.skipIf(process.env.IMPORT_BENCH !== "1")("import parse benchmark (synthetic, local)", () => {
  it("parse time and heap at several sizes", async () => {
    for (const n of [1_000, 10_000, 50_000, 100_000]) {
      const buf = await workbook(n, 12)
      globalThis.gc?.()
      const heap0 = process.memoryUsage().heapUsed
      const t0 = performance.now()
      const [sheet] = await parseXlsx(buf, 100_000)
      const ms = performance.now() - t0
      const heap = process.memoryUsage().heapUsed - heap0
      console.log(
        `[import-bench] rows=${n} fileKB=${(buf.byteLength / 1024).toFixed(0)} unpackedMB=${(checkXlsxUnpackedSize(buf) / 1048576).toFixed(1)} parseMs=${ms.toFixed(0)} heapDeltaMB=${(heap / 1048576).toFixed(1)} parsed=${sheet.rows.length}`,
      )
    }
  }, 900_000)
})
