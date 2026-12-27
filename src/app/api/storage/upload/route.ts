/** Authenticated, user-bound upload endpoint for local and private Supabase storage. */
import { NextResponse } from "next/server"
import { ensureDatabase } from "@/db/bootstrap"
import { withActiveOrganisationContext } from "@/lib/organisation-context"
import { checkDeclaredMime, detectKind, FileRejectedError } from "@/lib/imports/parse"
import { PermissionError, requirePermission } from "@/lib/session"
import { getSettings } from "@/lib/settings"
import { getStorage, verifyUploadToken } from "@/lib/storage"

export async function PUT(req: Request) {
  let user: Awaited<ReturnType<typeof requirePermission>>
  try {
    user = await requirePermission("imports:manage")
  } catch (e) {
    if (e instanceof PermissionError) return NextResponse.json({ error: e.message }, { status: 403 })
    return NextResponse.json({ error: "Sign in and try again." }, { status: 401 })
  }

  const url = new URL(req.url)
  const key = url.searchParams.get("key") ?? ""
  const expiresAt = Number(url.searchParams.get("exp") ?? 0)
  const token = req.headers.get("x-upload-token") ?? ""
  if (!verifyUploadToken(key, user.id, expiresAt, token))
    return NextResponse.json({ error: "This upload link has expired or is invalid. Please choose the file again." }, { status: 403 })

  await ensureDatabase()
  const maxBytes = (await withActiveOrganisationContext(user.id, user.activeOrganisationId, () => getSettings())).maxUploadMb * 1024 * 1024
  const contentLength = Number(req.headers.get("content-length") ?? 0)
  if (contentLength > maxBytes) return NextResponse.json({ error: "The file is too large." }, { status: 413 })

  const ext = key.endsWith(".xlsx") ? "xlsx" : "csv"
  try {
    checkDeclaredMime(ext, req.headers.get("content-type") ?? "")
  } catch (e) {
    return NextResponse.json({ error: e instanceof FileRejectedError ? e.message : "The file type is not allowed." }, { status: 415 })
  }
  if (!req.body) return NextResponse.json({ error: "The file is empty." }, { status: 400 })

  const reader = req.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > maxBytes) {
        await reader.cancel()
        return NextResponse.json({ error: "The file is too large." }, { status: 413 })
      }
      chunks.push(value)
    }
  } catch {
    return NextResponse.json({ error: "The file upload was interrupted." }, { status: 400 })
  }

  if (!total) return NextResponse.json({ error: "The file is empty." }, { status: 400 })
  const data = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    data.set(chunk, offset)
    offset += chunk.byteLength
  }
  try {
    detectKind(key, data)
  } catch (e) {
    return NextResponse.json({ error: e instanceof FileRejectedError ? e.message : "The uploaded file is invalid." }, { status: 415 })
  }

  try {
    await getStorage().write(key, data, ext === "csv" ? "text/csv" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
  } catch (e) {
    console.error("private storage write failed", e instanceof Error ? e.name : "UnknownError")
    return NextResponse.json({ error: "The file could not be stored. Please choose it again and retry." }, { status: 409 })
  }
  return NextResponse.json({ ok: true })
}
