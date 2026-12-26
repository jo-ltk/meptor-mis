/**
 * Downloads one of this app's own files and always says how it ended. A plain link gave no answer: a refused export replaced the whole app
 * with a page of raw text, and the page-loading bar, which waits for a new address, reported a busy server after a perfect download.
 */
import { toast } from "sonner"
import { TOAST_LOADING_MAX_MS, TOAST_MAX_MS } from "@/lib/toast-lifetime"

/** Without a new piece of the file for this long, the server is not coming back. Longer than the server itself may prepare (exports route). */
const SILENCE_MS = 45_000
const running = new Set<string>()

/** The name the server gave the file. */
export function fileNameOf(disposition: string | null): string {
  const utf8 = disposition?.match(/filename\*=UTF-8''([^;]+)/i)?.[1]
  if (utf8) {
    try {
      return decodeURIComponent(utf8)
    } catch {}
  }
  return disposition?.match(/filename="?([^";]+)"?/i)?.[1]?.trim() || "download"
}

async function failure(res: Response): Promise<string> {
  const body = (await res.json().catch(() => null)) as { error?: unknown } | null
  if (typeof body?.error === "string" && body.error) return body.error
  return res.status === 401 ? "You are signed out. Sign in again, then download the file." : "The file could not be made. Please try again."
}

/** Fetches `href` and hands it to the browser as a file. The same file is never fetched twice at once (a double click). */
export async function downloadFile(href: string): Promise<void> {
  if (running.has(href)) return
  running.add(href)
  const id = `download:${href}`
  const failed = (message: string) => void toast.error(message, { id, duration: TOAST_MAX_MS, action: { label: "Try again", onClick: () => void downloadFile(href) } })
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const alive = () => {
    clearTimeout(timer)
    timer = setTimeout(() => controller.abort(), SILENCE_MS)
  }
  try {
    toast.loading("Preparing your file…", { id, duration: TOAST_LOADING_MAX_MS })
    alive()
    const res = await fetch(href, { signal: controller.signal, credentials: "same-origin" })
    if (!res.ok) return failed(await failure(res))
    const parts: Uint8Array<ArrayBuffer>[] = []
    let size = 0
    let shown = Date.now()
    const reader = res.body!.getReader()
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      alive()
      parts.push(value)
      size += value.length
      if (Date.now() - shown > 700) {
        shown = Date.now()
        toast.loading(`Downloading… ${(size / 1_048_576).toFixed(1)} MB`, { id, duration: TOAST_LOADING_MAX_MS })
      }
    }
    const url = URL.createObjectURL(new Blob(parts, { type: res.headers.get("content-type") ?? "application/octet-stream" }))
    const link = Object.assign(document.createElement("a"), { href: url, download: fileNameOf(res.headers.get("content-disposition")) })
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 60_000)
    toast.success(`${link.download} is downloaded.`, { id, duration: 4_000 })
  } catch {
    failed(
      controller.signal.aborted
        ? "The server did not send the file in time. Please try again."
        : "The download stopped half way. Check your connection and try again.",
    )
  } finally {
    clearTimeout(timer)
    running.delete(href)
  }
}
