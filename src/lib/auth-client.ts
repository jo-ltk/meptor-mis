"use client"

import { createAuthClient } from "better-auth/react"
import { twoFactorClient } from "better-auth/client/plugins"
import { publicEnv } from "@/config/public"

const resolveBaseUrl = () => {
  if (typeof window !== "undefined") return window.location.origin
  const candidate = publicEnv.appUrl
  if (candidate && /^https?:\/\//.test(candidate)) return candidate
  return "http://localhost:3000"
}

export const authClient = createAuthClient({
  baseURL: resolveBaseUrl(),
  plugins: [twoFactorClient({ twoFactorPage: "/login/two-factor" })],
})
