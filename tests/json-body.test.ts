import { describe, expect, it } from "vitest"
import { BodyTooLargeError, readJsonBody } from "@/lib/json-body"

function req(body: string, headers: Record<string, string> = {}) {
  return new Request("http://localhost/api/test", { method: "POST", body, headers })
}

describe("readJsonBody", () => {
  it("parses a small JSON body", async () => {
    await expect(readJsonBody(req(JSON.stringify({ name: "Meptor" })))).resolves.toEqual({ name: "Meptor" })
  })

  it("rejects a body over the cap even without content-length", async () => {
    const big = JSON.stringify({ data: "x".repeat(70 * 1024) })
    await expect(readJsonBody(req(big))).rejects.toBeInstanceOf(BodyTooLargeError)
  })

  it("rejects early when content-length declares over the cap", async () => {
    await expect(readJsonBody(req("{}", { "content-length": String(1024 * 1024) }))).rejects.toBeInstanceOf(BodyTooLargeError)
  })

  it("still throws on invalid JSON", async () => {
    await expect(readJsonBody(req("not json"))).rejects.toThrow()
  })
})
