import { Suspense } from "react"
import type { Metadata } from "next"
import { ConfirmDialogHost } from "@/components/confirm-dialog"
import { LiveValidation } from "@/components/form/live-validation"
import { Toaster } from "@/components/ui/sonner"
import { BRANDING_BOOT } from "@/components/branding/branding-cache"
import { ThemeProvider } from "@/components/theme-provider"
import { geist, malayalam } from "./fonts"
import "./globals.css"

// ui-sdk's own rule, word for word. It adds this to a page that does not have it, and the browser then styles that whole page again.
const UI_SDK_HIDDEN =
  '@layer ui-sdk { :where([data-slot][hidden]:not([hidden="until-found"])) { display: none !important } }'

export const metadata: Metadata = {
  title: { default: "Meptor MIS", template: "%s · Meptor MIS" },
  description: "Management information system for Meptor HR Solutions – recruitment, HR services and income reporting from CRM exports.",
  robots: { index: false, follow: false },
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-IN" suppressHydrationWarning className={`${geist.variable} ${malayalam.variable} h-full antialiased`}>
      <head>
        {/* Last-seen organisation colours, before the first paint (see branding-cache.tsx). */}
        <script dangerouslySetInnerHTML={{ __html: BRANDING_BOOT }} />
        <style id="ui-sdk-hidden" dangerouslySetInnerHTML={{ __html: UI_SDK_HIDDEN }} />
      </head>
      <body className="min-h-full">
        <ThemeProvider attribute="class" defaultTheme="light" enableSystem>
          {children}
          <Suspense fallback={null}><Toaster richColors position="top-right" /></Suspense>
          <ConfirmDialogHost />
          <LiveValidation />
        </ThemeProvider>
      </body>
    </html>
  )
}
