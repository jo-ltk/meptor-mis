/**
 * Audit the environment you are about to give to Vercel Production.
 *   pnpm env:check path/to/production.env      (a file of KEY=value lines, kept OUTSIDE the repository)
 *   pnpm env:check --current                   (audit this shell's environment instead)
 * Prints names and problems only - never values. Exit code 1 when there is any error.
 */
import fs from "node:fs"
import { auditProductionEnv } from "@/lib/release/production-env"

const arg = process.argv[2]
if (!arg) {
  console.error("Usage: pnpm env:check <file>   |   pnpm env:check --current")
  process.exit(2)
}
let env: Record<string, string | undefined> = {}
if (arg === "--current") env = { ...process.env }
else {
  for (const line of fs.readFileSync(arg, "utf8").split(/\r?\n/)) {
    if (line.trim().startsWith("#")) continue
    const m = line.match(/^\s*(?:export\s+)?([A-Za-z0-9_]+)\s*=\s*(.*?)\s*$/)
    if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, "")
  }
}
const findings = auditProductionEnv(env)
for (const f of findings) console.log(`${f.level === "error" ? "ERROR" : "warn "}  ${f.name}: ${f.message}`)
const errors = findings.filter((f) => f.level === "error").length
console.log(errors ? `\n${errors} error(s): do NOT deploy yet.` : "\nNo errors. Warnings are advice only.")
process.exit(errors ? 1 : 0)
