import { Suspense } from "react"
import type { Metadata } from "next"
import { ThemeProvider } from "next-themes"
import { ConfirmDialogHost } from "@/components/confirm-dialog"
import { LiveValidation } from "@/components/form/live-validation"
import { Toaster } from "@/components/ui/sonner"
import { TooltipProvider } from "@/components/ui/tooltip"
import { BRANDING_BOOT } from "@/components/branding/branding-cache"
import "./globals.css"

export const metadata: Metadata = {
  title: { default: "Meptor MIS", template: "%s · Meptor MIS" },
  description: "Management information system for Meptor HR Solutions – recruitment, HR services and income reporting from CRM exports.",
  robots: { index: false, follow: false },
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-IN" suppressHydrationWarning className="h-full antialiased">
      <head>
        {/* Last-seen organisation colours, before the first paint (see branding-cache.tsx). */}
        <script dangerouslySetInnerHTML={{ __html: BRANDING_BOOT }} />
      </head>
      <body className="min-h-full">
        <ThemeProvider attribute="class" defaultTheme="light" enableSystem disableTransitionOnChange>
          <TooltipProvider>{children}</TooltipProvider>
          <Suspense fallback={null}><Toaster richColors position="top-right" /></Suspense>
          <ConfirmDialogHost />
          <LiveValidation />
        </ThemeProvider>
      </body>
    </html>
  )
}
