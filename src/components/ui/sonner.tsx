"use client"

import { useTheme } from "next-themes"
import { Toaster as Sonner, type ToasterProps } from "sonner"
import { CircleCheckIcon, InfoIcon, TriangleAlertIcon, OctagonXIcon, Loader2Icon } from "lucide-react"

const Toaster = ({ ...props }: ToasterProps) => {
  const { theme = "system" } = useTheme()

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
      style={
        {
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
