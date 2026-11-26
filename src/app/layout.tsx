import type { Metadata } from "next"
import { Geist_Mono, Inter } from "next/font/google"
import { ThemeProvider } from "next-themes"
import { ConfirmDialogHost } from "@/components/confirm-dialog"
import { Toaster } from "@/components/ui/sonner"
import { TooltipProvider } from "@/components/ui/tooltip"
import "./globals.css"

// Inter: built for dense UI text; the optical-size axis sharpens small table text. latin-ext carries the rupee sign (U+20B9).
const inter = Inter({ variable: "--font-inter", subsets: ["latin", "latin-ext"], axes: ["opsz"], display: "swap" })
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] })

export const metadata: Metadata = {
  title: { default: "Meptor MIS", template: "%s · Meptor MIS" },
  description: "Management information system for Meptor HR Solutions – recruitment, HR services and income reporting from CRM exports.",
  robots: { index: false, follow: false },
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-IN" suppressHydrationWarning className={`${inter.variable} ${geistMono.variable} h-full antialiased`}>
      <body className="min-h-full">
        <ThemeProvider attribute="class" defaultTheme="light" enableSystem disableTransitionOnChange>
          <TooltipProvider>{children}</TooltipProvider>
          <Toaster richColors position="top-right" />
          <ConfirmDialogHost />
        </ThemeProvider>
      </body>
    </html>
  )
}
