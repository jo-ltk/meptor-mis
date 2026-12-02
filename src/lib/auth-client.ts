"use client"

import { createAuthClient } from "better-auth/react"
import { twoFactorClient } from "better-auth/client/plugins"

const resolveBaseUrl = () => {
  if (typeof window !== "undefined") return window.location.origin
  const candidate = process.env.NEXT_PUBLIC_APP_URL
  if (candidate && /^https?:\/\//.test(candidate)) return candidate
  return "http://localhost:3000"
}

export const authClient = createAuthClient({
  baseURL: resolveBaseUrl(),
  plugins: [twoFactorClient({ twoFactorPage: "/login/two-factor" })],
})
