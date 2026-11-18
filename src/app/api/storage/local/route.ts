/**
 * Local private storage endpoint (development only, STORAGE_DRIVER=local).
 * PUT: upload with a signed, expiring URL issued after a permission check.
 * GET: download with a signed, expiring URL issued after a permission check.
 */
import { NextResponse } from "next/server"
import { getSettings } from "@/lib/settings"
import { ensureDatabase } from "@/db/bootstrap"
import { getLocalStorage, verifySignature } from "@/lib/storage"

function check(url: URL, verb: "put" | "get") {
  const key = url.searchParams.get("key") ?? ""
  const exp = Number(url.searchParams.get("exp") ?? 0)
  const sig = url.searchParams.get("sig") ?? ""
  const name = url.searchParams.get("name") ?? ""
  if (!key || !exp || !sig || exp < Date.now() / 1000) return null
  const payload = verb === "put" ? `put|${key}|${exp}` : `get|${key}|${exp}|${name}`
  return verifySignature(payload, sig) ? { key, name } : null
}

export async function PUT(req: Request) {
  if ((process.env.STORAGE_DRIVER || "local") !== "local") return NextResponse.json({ error: "Not available" }, { status: 404 })
  const ok = check(new URL(req.url), "put")
  if (!ok) return NextResponse.json({ error: "This upload link has expired. Please try again." }, { status: 403 })
  await ensureDatabase()
  const maxBytes = (await getSettings()).maxUploadMb * 1024 * 1024
  const len = Number(req.headers.get("content-length") ?? 0)
  if (len > maxBytes) return NextResponse.json({ error: "The file is too large." }, { status: 413 })
  const buf = new Uint8Array(await req.arrayBuffer())
  if (buf.byteLength > maxBytes) return NextResponse.json({ error: "The file is too large." }, { status: 413 })
  if (buf.byteLength === 0) return NextResponse.json({ error: "The file is empty." }, { status: 400 })
  try {
    await getLocalStorage().write(ok.key, buf)
  } catch (e) {
    console.error("local storage write failed", e)
    return NextResponse.json({ error: "The file could not be stored. Please try again." }, { status: 409 })
  }
  return NextResponse.json({ ok: true })
}

export async function GET(req: Request) {
  if ((process.env.STORAGE_DRIVER || "local") !== "local") return NextResponse.json({ error: "Not available" }, { status: 404 })
  const ok = check(new URL(req.url), "get")
  if (!ok) return NextResponse.json({ error: "This download link has expired." }, { status: 403 })
  const data = await getLocalStorage().read(ok.key)
  const safeName = ok.name.replace(/[^\w.\- ()]/g, "_") || "file"
  return new NextResponse(Buffer.from(data), {
    headers: {
      "content-type": "application/octet-stream",
      "content-disposition": `attachment; filename="${safeName}"`,
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
    },
  })
}
