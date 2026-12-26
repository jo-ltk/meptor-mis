import "server-only"

/** Default cap for JSON API bodies: these endpoints take small form payloads, never files. */
export const JSON_BODY_MAX_BYTES = 64 * 1024

export class BodyTooLargeError extends Error {
  constructor() {
    super("That request is too large.")
    this.name = "BodyTooLargeError"
  }
}

/**
 * Read a JSON request body with a hard size cap. `request.json()` alone buffers an
 * unbounded body, so a huge payload could exhaust server memory before validation.
 * Throws BodyTooLargeError over the cap, and a SyntaxError for bad JSON or a body that is not an object.
 */
export async function readJsonBody<T>(request: Request, maxBytes = JSON_BODY_MAX_BYTES): Promise<T> {
  const declared = Number(request.headers.get("content-length") ?? 0)
  if (declared > maxBytes) throw new BodyTooLargeError()
  const text = await request.text()
  if (new TextEncoder().encode(text).byteLength > maxBytes) throw new BodyTooLargeError()
  const body: unknown = JSON.parse(text)
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new SyntaxError("The JSON body must be an object.")
  return body as T
}
