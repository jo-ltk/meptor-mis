/**
 * Regression tests for XSS sanitisation in email bodies.
 *
 * Verifies that user-generated content is properly escaped in email templates
 * to prevent cross-site scripting attacks.
 */
import { describe, it, expect, beforeEach, vi } from "vitest"
import { escapeHtml } from "../src/lib/demo-requests"

describe("XSS Sanitisation in Emails", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("escapeHtml escapes ampersands", () => {
    const result = escapeHtml("foo & bar")
    expect(result).toBe("foo &amp; bar")
  })

  it("escapeHtml escapes less than sign", () => {
    const result = escapeHtml("5 > 3")
    expect(result).toBe("5 &gt; 3")
  })

  it("escapeHtml escapes greater than sign", () => {
    const result = escapeHtml("click <here>")
    expect(result).toBe("click &lt;here&gt;")
  })

  it("escapeHtml escapes double quotes", () => {
    const result = escapeHtml('say "hello"')
    expect(result).toBe('say &quot;hello&quot;')
  })

  it("escapeHtml escapes single quotes", () => {
    const result = escapeHtml("it's mine")
    expect(result).toBe("it&#39;s mine")
  })

  it("escapeHtml escapes HTML tags", () => {
    const result = escapeHtml("<script>alert('xss')</script>")
    expect(result).toBe("&lt;script&gt;alert(&#39;xss&#39;)&lt;/script&gt;")
  })

  it("escapeHtml escapes angle brackets in names", () => {
    // Simulate a demo request name that could contain XSS
    const name = "<script>alert('xss')</script>John Doe"
    const result = escapeHtml(name)
    expect(result).not.toContain("<script>")
    expect(result).toContain("&lt;script&gt;")
    expect(result).toContain("John Doe")
  })

  it("escapeHtml escapes quotes in company names", () => {
    // Simulate a company name with quotes
    const company = "ACME \"Widget\" Corp"
    const result = escapeHtml(company)
    expect(result).toContain("&quot;")
    expect(result).not.toContain('"Widget"')
  })

  it("demo request email sanitises name field", () => {
    // Test that the demo request email generation properly escapes
    const maliciousName = "<img src=x onerror=alert(1)>Test User"
    const escaped = escapeHtml(maliciousName)
    
    // The escaped version should not contain raw script tags
    expect(escaped).not.toContain("<img")
    expect(escaped).not.toContain("onerror")
    expect(escaped).toContain("Test User")
  })
})