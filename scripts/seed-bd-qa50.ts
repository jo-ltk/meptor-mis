import { cleanupBdQa50, newBdQaRunId, seedBdQa50 } from "../tests/pg/bd-qa50-seeder"

const args = process.argv.slice(2)
const cleanup = args.includes("--cleanup")
const runIdIndex = args.indexOf("--run-id")
const runId = runIdIndex >= 0 ? args[runIdIndex + 1] : undefined

if (
  args.some((arg, index) => arg === "--run-id" && !args[index + 1]) ||
  args.some((arg) => !["--cleanup", "--run-id", runId].includes(arg))
) {
  throw new Error("Usage: pnpm qa:bd:seed [--run-id <id>] [--cleanup]")
}
async function main() {
  if (cleanup) {
    if (!runId) throw new Error("--cleanup requires the original --run-id.")
    const counts = await cleanupBdQa50(runId)
    console.log(JSON.stringify({ action: "cleanup", runId, counts }, null, 2))
  } else {
    const result = await seedBdQa50(runId ?? newBdQaRunId())
    console.log(JSON.stringify({ action: "seed", ...result }, null, 2))
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "QA seeding failed.")
  process.exitCode = 1
})
