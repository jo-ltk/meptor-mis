"use client"

import type { ReactNode } from "react"
import { CurtainLink } from "@/components/site-ui/CurtainLink"
import { siteConfig } from "@/config/site"
import { useSignedIn } from "@/lib/use-signed-in"

/**
 * One account call-to-action for the whole landing page, so every section agrees:
 * signed-out visitors get the given label/href (Login or Get Started), signed-in
 * visitors always get "Open dashboard" pointing at the dashboard. Children render
 * after the label (for example the arrow disc on primary buttons).
 */
export function AccountCta({
  className,
  signedOutHref,
  signedOutLabel,
  onNavigate,
  children,
}: {
  className?: string
  signedOutHref: string
  signedOutLabel: string
  onNavigate?: () => void
  children?: ReactNode
}) {
  const signedIn = useSignedIn()
  return (
    <CurtainLink className={className} href={signedIn ? siteConfig.routes.dashboard : signedOutHref} onNavigate={onNavigate}>
      {signedIn ? "Open dashboard" : signedOutLabel}
      {children}
    </CurtainLink>
  )
}

/** Renders children only for signed-out visitors (for example a separate Login link beside a primary CTA). */
export function SignedOutOnly({ children }: { children: ReactNode }) {
  return useSignedIn() ? null : <>{children}</>
}

/** Renders children only for signed-in visitors. */
export function SignedInOnly({ children }: { children: ReactNode }) {
  return useSignedIn() ? <>{children}</> : null
}
