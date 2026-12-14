import { toNextJsHandler } from "better-auth/next-js"
import { ensureDatabase } from "@/db/bootstrap"
import { getAuth } from "@/lib/auth"

async function handle(req: Request) {
  await ensureDatabase()
  const h = toNextJsHandler(getAuth())
  return req.method === "GET" ? h.GET(req) : h.POST(req)
}

export const GET = handle
export const POST = handle
