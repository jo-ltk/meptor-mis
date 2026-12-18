/**
 * Minimal HTTP client for the QA50 campaign against the isolated staging server (never production).
 * Signs in through Better Auth and invokes Next.js server actions with the same wire protocol the browser uses
 * (Next-Action header + React-encoded arguments), so every call passes through the session cookie, the origin check,
 * the permission layer, the verified database identity and RLS. Secrets and personal data are never logged.
 */
import fs from "node:fs"
import path from "node:path"

export const ORIGIN = process.env.QA50_ORIGIN || "http://localhost:3003"
if (new URL(ORIGIN).hostname !== "localhost") throw new Error("QA50 runs only against the local isolated staging server.")
export const COOKIE_NAME = "mis-pg.session_token"
const DIST = process.env.MIS_PG_DIST_DIR || ".next-qa50"

let manifest: Record<string, string> | null = null
export function actionId(name: string): string {
  if (!manifest) {
    const m = JSON.parse(fs.readFileSync(path.resolve(DIST, "server/server-reference-manifest.json"), "utf8")) as {
      node: Record<string, { exportedName?: string }>
    }
    manifest = {}
    for (const [id, v] of Object.entries(m.node)) if (v.exportedName) manifest[v.exportedName] ??= id
  }
  const id = manifest[name]
  if (!id) throw new Error(`Server action ${name} not found in the build manifest.`)
  return id
}

export async function signIn(email: string, password: string): Promise<string> {
  const r = await fetch(`${ORIGIN}/api/auth/sign-in/email`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: ORIGIN },
    body: JSON.stringify({ email, password }),
    redirect: "manual",
  })
  const set = r.headers.getSetCookie().find((c) => c.startsWith(`${COOKIE_NAME}=`))
  if (!r.ok || !set) throw new Error(`Sign-in failed (HTTP ${r.status}).`)
  return set.split(";")[0]
}

export type ActionResponse = { status: number; ms: number; redirect: string | null; value: unknown; raw: string }

/**
 * Decode the React Flight reply far enough to read the action's return value (`$@n` references resolved one level).
 * Rows are `<hex id>:<json>\n`, except text rows `<hex id>:T<hex byte length>,<text>` (long strings), which carry no
 * newline and may contain newlines themselves, so the reply is walked by bytes rather than split into lines.
 */
function decodeFlight(raw: string): unknown {
  const buf = Buffer.from(raw, "utf8")
  const rows = new Map<string, unknown>()
  let i = 0
  while (i < buf.length) {
    const colon = buf.indexOf(0x3a, i)
    if (colon < 0) break
    const id = buf.subarray(i, colon).toString("utf8").trim()
    if (buf[colon + 1] === 0x54 /* T */) {
      const comma = buf.indexOf(0x2c, colon)
      const len = parseInt(buf.subarray(colon + 2, comma).toString("utf8"), 16)
      rows.set(id, buf.subarray(comma + 1, comma + 1 + len).toString("utf8"))
      i = comma + 1 + len
      continue
    }
    let nl = buf.indexOf(0x0a, colon)
    if (nl < 0) nl = buf.length
    const body = buf.subarray(colon + 1, nl).toString("utf8")
    try {
      rows.set(id, JSON.parse(body))
    } catch {
      rows.set(id, body)
    }
    i = nl + 1
  }
  const resolve = (v: unknown, depth = 0): unknown => {
    if (depth > 8) return v
    if (typeof v === "string" && /^\$@?[0-9a-f]+$/.test(v)) return resolve(rows.get(v.replace(/^\$@?/, "")), depth + 1)
    if (Array.isArray(v)) return v.map((x) => resolve(x, depth + 1))
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, resolve(x, depth + 1)]))
    return v
  }
  const root = rows.get("0") as { a?: unknown } | undefined
  return resolve(root?.a)
}

async function post(name: string, page: string, cookie: string | null, body: BodyInit, contentType?: string): Promise<ActionResponse> {
  const headers: Record<string, string> = { "next-action": actionId(name), accept: "text/x-component", origin: ORIGIN }
  if (contentType) headers["content-type"] = contentType
  if (cookie) headers.cookie = cookie
  const t0 = performance.now()
  const r = await fetch(`${ORIGIN}${page}`, { method: "POST", headers, body, redirect: "manual" })
  const raw = await r.text()
  const ms = performance.now() - t0
  const redirect = r.headers.get("x-action-redirect")
  return { status: r.status, ms, redirect, value: raw.startsWith("0:") || raw.includes("\n0:") ? decodeFlight(raw) : null, raw }
}

// React's own reply encoder (the one Next.js ships), so arguments are encoded exactly as the browser encodes them.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { encodeReply } = require("next/dist/compiled/react-server-dom-turbopack/client.edge") as {
  encodeReply: (v: unknown[]) => Promise<string | FormData>
}

async function encoded(args: unknown[]) {
  const body = await encodeReply(args)
  return typeof body === "string" ? { body, type: "text/plain;charset=UTF-8" } : { body, type: undefined }
}

/** Server action with plain JSON-serialisable arguments. */
export async function callAction(name: string, args: unknown[], cookie: string | null, page = "/dashboard/candidates") {
  const e = await encoded(args)
  return post(name, page, cookie, e.body, e.type)
}

/** Server action whose single argument is a FormData (as a <form action> submits it). */
export async function callFormAction(name: string, fields: Record<string, string>, cookie: string | null, page = "/dashboard/candidates") {
  const fd = new FormData()
  for (const [k, v] of Object.entries(fields)) fd.append(k, v)
  const e = await encoded([fd])
  return post(name, page, cookie, e.body, e.type)
}

export async function get(pathname: string, cookie: string | null, init: RequestInit = {}) {
  const t0 = performance.now()
  const r = await fetch(`${ORIGIN}${pathname}`, {
    ...init,
    headers: { ...(init.headers ?? {}), ...(cookie ? { cookie } : {}), origin: ORIGIN },
    redirect: "manual",
  })
  const buf = Buffer.from(await r.arrayBuffer())
  return { status: r.status, ms: performance.now() - t0, headers: r.headers, body: buf }
}

export function percentile(values: number[], p: number) {
  if (!values.length) return 0
  const s = [...values].sort((a, b) => a - b)
  return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)]
}
