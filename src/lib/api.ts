import "server-only"
import { NextResponse } from "next/server"
import { ImportError } from "@/lib/imports/service"
import { FileRejectedError } from "@/lib/imports/parse"
import { PermissionError } from "@/lib/session"
import { z } from "zod"

/** Convert any error into a plain, non-technical message (never SQL / stack traces). */
export function friendlyError(e: unknown): string {
  if (e instanceof PermissionError || e instanceof ImportError || e instanceof FileRejectedError) return e.message
  if (e instanceof z.ZodError) return e.issues[0]?.message ?? "Check the form values and try again."
  const dbError=e as {code?:string;constraint?:string;cause?:{code?:string;constraint?:string}}
  const code=dbError?.code??dbError?.cause?.code
  if(code==="23505") return dbError?.constraint?.includes("payment_reference")||dbError?.cause?.constraint?.includes("payment_reference")?"That payment reference is already used for this company.":"A record with one of these unique values already exists."
  if(code==="23503") return "A related record is no longer available. Refresh and try again."
  console.error(e)
  return "Something went wrong. Please try again, and contact your administrator if it keeps happening."
}

export function apiError(e: unknown) {
  const status = (e as { name?: string } | null)?.name === "SessionEndedError" ? 401 : e instanceof PermissionError ? 403 : e instanceof ImportError || e instanceof FileRejectedError ? 400 : 500
  return NextResponse.json({ error: friendlyError(e) }, { status })
}

export type ActionResult<T = undefined> = { ok: true; data: T } | { ok: false; error: string }

export async function runAction<T>(fn: () => Promise<T>): Promise<ActionResult<T>> {
  try {
    return { ok: true, data: await fn() }
  } catch (e) {
    return { ok: false, error: friendlyError(e) }
  }
}
