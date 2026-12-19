"use client"

import { useEffect, useRef } from "react"
import { usePathname } from "next/navigation"
import { useTheme } from "next-themes"
import { toast, Toaster as Sonner, type ToasterProps } from "sonner"
import { CircleCheckIcon, InfoIcon, TriangleAlertIcon, OctagonXIcon, Loader2Icon } from "lucide-react"

const Toaster = ({ ...props }: ToasterProps) => {
  const { theme = "system" } = useTheme()
  // Toasts belong to the page that raised them: the toaster lives in the root layout, so without
  // this a stale "Record archived" (or an error) followed the user across pages until it timed
  // out, covering the next page's controls. Same-page refreshes keep their toast.
  const pathname = usePathname()
  const firstPath = useRef(pathname)
  useEffect(() => {
    if (firstPath.current === pathname) return
    firstPath.current = pathname
    toast.dismiss()
  }, [pathname])

  return (
    <Sonner
      theme={theme as ToasterProps["theme"]}
      duration={3500}
      closeButton
      visibleToasts={3}
      className="toaster group"
      icons={{
        success: (
          <span className="toast-icon-chip">
            <CircleCheckIcon className="size-4" />
          </span>
        ),
        info: (
          <span className="toast-icon-chip">
            <InfoIcon className="size-4" />
          </span>
        ),
        warning: (
          <span className="toast-icon-chip">
            <TriangleAlertIcon className="size-4" />
          </span>
        ),
        error: (
          <span className="toast-icon-chip">
            <OctagonXIcon className="size-4" />
          </span>
        ),
        loading: (
          <span className="toast-icon-chip">
            <Loader2Icon className="size-4 animate-spin" />
          </span>
        ),
      }}
      offset={{ top: 72, right: 24 }}
      mobileOffset={{ top: 16, left: 16, right: 16 }}
      style={
        {
          // Above dialogs (z-50/60) so error feedback is never dimmed, below menus/popovers (z-[80])
          // so a toast can never cover an open dropdown. Sonner's default is 999999999.
          zIndex: 70,
          "--normal-bg": "var(--popover)",
          "--normal-text": "var(--popover-foreground)",
          "--normal-border": "var(--border)",
          "--border-radius": "var(--radius-lg)",
          // One standard toast size everywhere (sonner falls back to full width on phones).
          "--width": "380px",
        } as React.CSSProperties
      }
      toastOptions={{
        classNames: {
          toast: "cn-toast",
        },
      }}
      {...props}
    />
  )
}

export { Toaster }
