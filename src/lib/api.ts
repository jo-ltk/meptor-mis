import "server-only"
import { NextResponse } from "next/server"
import { ImportError } from "@/lib/imports/service"
import { FileRejectedError } from "@/lib/imports/parse"
import { PermissionError } from "@/lib/session"

/** Convert any error into a plain, non-technical message (never SQL / stack traces). */
export function friendlyError(e: unknown): string {
  if (e instanceof PermissionError || e instanceof ImportError || e instanceof FileRejectedError) return e.message
  console.error(e)
  return "Something went wrong. Please try again, and contact your administrator if it keeps happening."
}

export function apiError(e: unknown) {
  const status = e instanceof PermissionError ? 403 : e instanceof ImportError || e instanceof FileRejectedError ? 400 : 500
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
