"use client"

import { MoonIcon, SunIcon } from "lucide-react"
import { useTheme } from "next-themes"
import { Tooltip, TooltipContent, TooltipTrigger } from "@ui-sdk/react/tooltip"
import { POPUP_MOTION } from "@/components/sdk/styles"
import { cn } from "@/lib/utils"

const TOOLTIP = cn("z-[80] m-0 rounded-md bg-popover px-2.5 py-1.5 text-caption text-popover-foreground shadow-pop", POPUP_MOTION)

/** Light or dark, in the top bar and (phones) at the foot of the menu. */
export function ThemeToggle({ className }: { className?: string }) {
  const { resolvedTheme, setTheme } = useTheme()
  return (
    <Tooltip delay={300}>
      <TooltipTrigger
        aria-label="Toggle dark mode"
        className={className}
        onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}
      >
        {/* Both icons render and CSS picks one, so server and client HTML always match. */}
        <MoonIcon aria-hidden className="dark:hidden" />
        <SunIcon aria-hidden className="hidden dark:block" />
      </TooltipTrigger>
      <TooltipContent side="bottom" sideOffset={6} className={TOOLTIP}>
        <span className="dark:hidden">Switch to dark mode</span>
        <span className="hidden dark:inline">Switch to light mode</span>
      </TooltipContent>
    </Tooltip>
  )
}
