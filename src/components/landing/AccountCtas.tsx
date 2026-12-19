"use client"

import type { ReactNode } from "react"
import { CurtainLink } from "@/components/site-ui/CurtainLink"
import { getStartedHref, siteConfig } from "@/config/site"
import { useSignedInState } from "@/lib/use-signed-in"

const SIGNED_OUT = {
  start: { href: getStartedHref, label: "Get Started" },
  login: { href: siteConfig.routes.login, label: "Login" },
  demo: { href: siteConfig.routes.requestDemo, label: "Request a Demo" },
} as const

/**
 * One account call-to-action for the whole landing page, so every section agrees:
 * signed-out visitors get the variant's label/href, signed-in visitors always get
 * "Open dashboard". While the session is being checked a neutral placeholder renders,
 * so signed-in visitors never have signed-out CTAs in the DOM. The variant (not the
 * label text) is what server components pass, keeping signed-out labels out of the
 * signed-in page payload too. Children render after the label (the arrow disc).
 */
export function AccountCta({
  className,
  variant = "start",
  onNavigate,
  children,
}: {
  className?: string
  variant?: keyof typeof SIGNED_OUT
  onNavigate?: () => void
  children?: ReactNode
}) {
  const state = useSignedInState()
  if (state === "pending") return <span className={className} aria-hidden="true" style={{ visibility: "hidden" }} />
  const signedIn = state === "in"
  return (
    <CurtainLink className={className} href={signedIn ? siteConfig.routes.dashboard : SIGNED_OUT[variant].href} onNavigate={onNavigate}>
      {signedIn ? "Open dashboard" : SIGNED_OUT[variant].label}
      {children}
    </CurtainLink>
  )
}

/** Renders children only for known signed-out visitors (never while the session is pending). */
export function SignedOutOnly({ children }: { children: ReactNode }) {
  return useSignedInState() === "out" ? <>{children}</> : null
}

/** Renders children only for signed-in visitors. */
export function SignedInOnly({ children }: { children: ReactNode }) {
  return useSignedInState() === "in" ? <>{children}</> : null
}
