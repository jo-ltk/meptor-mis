import "server-only"

/** All three keys, and test keys only: a live key counts as "not set up" until going live is decided (docs/PAYMENTS.md). */
export function razorpayKeys(env: Record<string, string | undefined> = process.env) {
  const keyId = env.RAZORPAY_KEY_ID?.trim()
  const keySecret = env.RAZORPAY_KEY_SECRET?.trim()
  return keyId?.startsWith("rzp_test_") && keySecret && env.RAZORPAY_WEBHOOK_SECRET?.trim() ? { keyId, keySecret } : null
}
