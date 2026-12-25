import "server-only"
import Papa from "papaparse"
import { decodeText, detectKind, readXlsx } from "@/lib/imports/parse"

/** All rows of a downloaded report, with the title lines above the headings: Google writes the dates there. */
export async function reportRows(filename: string, bytes: Uint8Array): Promise<unknown[][]> {
  // Google's "Excel .csv" is UTF-16 text with tabs.
  const utf16 = bytes[0] === 0xff && bytes[1] === 0xfe
  const buf = utf16 ? new TextEncoder().encode(new TextDecoder("utf-16le").decode(bytes)) : bytes
  if (detectKind(filename, buf) === "xlsx") return (await readXlsx(buf))[0].matrix.map((r) => r.cells)
  const text = decodeText(buf)
  // The title lines have no columns, which misleads Papa's own guess.
  return Papa.parse<string[]>(text, {
    delimiter: text.includes("\t") ? "\t" : text.includes(";") && !text.includes(",") ? ";" : ",",
    skipEmptyLines: true,
  }).data
}
