/** Built-in Meptor mark used on invoices when no logo is uploaded in Administration → Settings → Invoice details. */
import fs from "node:fs"
import path from "node:path"

let cached: string | undefined

export function builtInInvoiceLogo(): string {
  if (cached === undefined) {
    try {
      cached = `data:image/png;base64,${fs.readFileSync(path.join(process.cwd(), "assets", "brand", "meptor-logo.png")).toString("base64")}`
    } catch {
      cached = "" // file missing in this deployment: invoices simply show no logo
    }
  }
  return cached
}
