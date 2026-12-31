import type { Metadata, Viewport } from "next"
import type { ReactNode } from "react"
import { siteConfig } from "@/config/site"
import { ThemeProvider } from "@/components/theme-provider"
import "@/styles/fonts.css"
import "./marketing.css"
import { MARKETING_THEME_COLOUR } from "@/lib/fixed-colours"

// Root layout of the public site (landing, login, request-demo, get-started). It has its own stylesheet and no
// dashboard shell; the dashboard is a different root layout, so navigating between them is a full page load.
export const metadata: Metadata = {
  title: { default: siteConfig.title, template: `%s · ${siteConfig.name}` },
  description: siteConfig.description,
}

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: MARKETING_THEME_COLOUR,
}

export default function MarketingLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body>
        <ThemeProvider attribute="class" defaultTheme="light" enableSystem={false}>
          {children}
        </ThemeProvider>
      </body>
    </html>
  )
}
