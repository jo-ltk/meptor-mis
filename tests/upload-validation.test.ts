import { describe, expect, it } from "vitest"
import { checkDeclaredMime, detectKind } from "@/lib/imports/parse"
import { verifyUploadToken, uploadToken } from "@/lib/storage"

describe("upload file validation", () => {
  it("binds upload tokens to one user and key and rejects expiry or implausible lifetime", () => {
    process.env.BETTER_AUTH_SECRET = "test-secret-for-upload-token"
    const now = 1_900_000_000_000
    const expires = now + 300_000
    const token = uploadToken("imports/2026/11/00000000-0000-4000-8000-000000000000.csv", "user-a", expires)
    expect(verifyUploadToken("imports/2026/11/00000000-0000-4000-8000-000000000000.csv", "user-a", expires, token, now)).toBe(true)
    expect(verifyUploadToken("imports/2026/11/00000000-0000-4000-8000-000000000000.csv", "user-b", expires, token, now)).toBe(false)
    expect(verifyUploadToken("imports/2026/11/00000000-0000-4000-8000-000000000000.csv", "user-a", expires - 1, token, now)).toBe(false)
    expect(verifyUploadToken("imports/2026/11/00000000-0000-4000-8000-000000000000.csv", "user-a", expires, token, expires)).toBe(false)
    expect(verifyUploadToken("imports/2026/11/00000000-0000-4000-8000-000000000000.csv", "user-a", expires, token, expires - 600_000)).toBe(
      false,
    )
  })
  it("accepts the types browsers really send for .xlsx and .csv", () => {
    for (const t of ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "application/octet-stream", ""])
      expect(() => checkDeclaredMime("xlsx", t)).not.toThrow()
    for (const t of ["text/csv", "text/csv; charset=utf-8", "application/vnd.ms-excel", "text/plain", ""])
      expect(() => checkDeclaredMime("csv", t)).not.toThrow()
  })
  it("rejects mismatched or dangerous declared types", () => {
    for (const t of ["application/x-msdownload", "image/png", "text/html", "application/javascript"])
      expect(() => checkDeclaredMime("csv", t)).toThrow(/does not match/)
    expect(() => checkDeclaredMime("xlsx", "text/csv")).toThrow()
  })
  it("rejects binaries renamed to .csv and non-zip .xlsx by content", () => {
    expect(() => detectKind("data.csv", new Uint8Array([0x4d, 0x5a, 0x90, 0x00, 0x03]))).toThrow(/plain-text/)
    expect(() => detectKind("data.xlsx", new TextEncoder().encode("a,b\n1,2"))).toThrow(/not a valid Excel/)
    expect(() => detectKind("macro.xlsm", new Uint8Array([0x50, 0x4b]))).toThrow()
    expect(() => detectKind("run.exe", new Uint8Array([0x4d, 0x5a]))).toThrow()
    expect(detectKind("ok.csv", new TextEncoder().encode("a,b\n1,2"))).toBe("csv")
  })
})
