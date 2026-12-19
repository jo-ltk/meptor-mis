import { NextResponse } from "next/server"
import { apiError } from "@/lib/api"
import { createCompany } from "@/lib/business-development/service"
import { readJsonBody } from "@/lib/json-body"

export async function POST(request: Request) {
  let body: Parameters<typeof createCompany>[0]
  try {
    body = await readJsonBody<Parameters<typeof createCompany>[0]>(request)
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400, headers: { "Cache-Control": "no-store" } })
  }
  try {
    const result = await createCompany(body)
    return NextResponse.json(
      { company: result.company, possibleDuplicate: result.possibleDuplicate },
      { status: 201, headers: { "Cache-Control": "no-store" } },
    )
  } catch (error) {
    return apiError(error)
  }
}
