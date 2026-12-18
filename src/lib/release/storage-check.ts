/**
 * Verifies that the Supabase Storage bucket is private and that files are only reachable through signed links.
 * Pure (fetch is injected) so it can be tested; `pnpm storage:check` runs it against the real project.
 */
export type StorageCheck = { name: string; ok: boolean; detail: string }
type F = typeof fetch

export async function checkSupabaseStorage(opts: {
  url: string
  serviceKey: string
  bucket: string
  fetchImpl?: F
  roundTrip?: boolean
}): Promise<StorageCheck[]> {
  const f = opts.fetchImpl ?? fetch
  const base = opts.url.replace(/\/$/, "") + "/storage/v1"
  const bucket = encodeURIComponent(opts.bucket)
  const auth = { Authorization: `Bearer ${opts.serviceKey}`, apikey: opts.serviceKey }
  const checks: StorageCheck[] = []
  const add = (name: string, ok: boolean, detail: string) => checks.push({ name, ok, detail })

  const b = await f(`${base}/bucket/${bucket}`, { headers: auth })
  if (!b.ok) add("Bucket exists", false, `HTTP ${b.status}. Create the bucket (private) first.`)
  else {
    const j = (await b.json()) as { public?: boolean; file_size_limit?: number | null }
    add("Bucket exists", true, opts.bucket)
    add(
      "Bucket is private (public = false)",
      j.public === false,
      j.public === false ? "private" : "PUBLIC - switch it to private in Supabase > Storage",
    )
    add(
      "File size limit is set",
      !!j.file_size_limit,
      j.file_size_limit ? `${Math.round(j.file_size_limit / 1048576)} MB` : "no limit set (recommended: 10 MB)",
    )
  }
  const anon = await f(`${base}/object/public/${bucket}/imports/2000/01/00000000-0000-4000-8000-000000000000.xlsx`)
  add("Anonymous public URL is refused", anon.status !== 200, `HTTP ${anon.status}`)
  const list = await f(`${base}/object/list/${bucket}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ prefix: "", limit: 1 }),
  })
  const listed = list.ok ? ((await list.json().catch(() => [])) as unknown[]) : []
  add("Anonymous listing returns nothing", !list.ok || listed.length === 0, `HTTP ${list.status}`)

  if (opts.roundTrip) {
    const key = `imports/2000/01/${crypto.randomUUID()}.csv`
    const sign = await f(`${base}/object/upload/sign/${bucket}/${key}`, { method: "POST", headers: auth })
    const { url } = (sign.ok ? await sign.json() : {}) as { url?: string }
    const up = url ? await f(`${base}${url}`, { method: "PUT", headers: { "content-type": "text/csv" }, body: "a,b\n1,2\n" }) : null
    add("Signed upload works", !!up?.ok, up ? `HTTP ${up.status}` : `could not sign (HTTP ${sign.status})`)
    const dl = await f(`${base}/object/sign/${bucket}/${key}`, {
      method: "POST",
      headers: { ...auth, "content-type": "application/json" },
      body: JSON.stringify({ expiresIn: 60 }),
    })
    const { signedURL } = (dl.ok ? await dl.json() : {}) as { signedURL?: string }
    const got = signedURL ? await f(`${base}${signedURL}`) : null
    add("Signed download works", !!got?.ok && (await got.text()).startsWith("a,b"), got ? `HTTP ${got.status}` : "no signed URL")
    const noSig = await f(`${base}/object/authenticated/${bucket}/${key}`)
    add("Same file without a signature is refused", noSig.status >= 400, `HTTP ${noSig.status}`)
    const pub = await f(`${base}/object/public/${bucket}/${key}`)
    add("Same file via the public URL is refused", pub.status !== 200, `HTTP ${pub.status}`)
    const del = await f(`${base}/object/${bucket}/${key}`, { method: "DELETE", headers: auth })
    add("Test file removed", del.ok, `HTTP ${del.status}`)
  }
  return checks
}
