"use client"

import { useState } from "react"
import { MenuIcon, SlidersHorizontalIcon } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet"
import { useSidebar } from "@/components/ui/sidebar"
import { cn } from "@/lib/utils"

/** Opens the navigation Sheet below 1024px (the sidebar is a Sheet there). */
export function HeroMenuButton({ className }: { className?: string }) {
  const { toggleSidebar } = useSidebar()
  return (
    <Button
      variant="outline"
      size="icon-sm"
      className={cn("size-11 shrink-0 sm:size-8 lg:hidden", className)}
      onClick={toggleSidebar}
      aria-label="Open navigation"
    >
      <MenuIcon className="size-5 sm:size-4" />
    </Button>
  )
}

/** Under 768px the hero's filters move into a bottom Sheet opened by an outline "Filters" button. */
export function HeroFiltersSheet({
  children,
  count,
  label = "Filters",
  className,
}: {
  children: React.ReactNode
  count?: number
  label?: string
  className?: string
}) {
  const [open, setOpen] = useState(false)
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger render={<Button variant="outline" size="sm" className={cn("justify-center", className)} />}>
        <SlidersHorizontalIcon />
        {label}
        {!!count && (
          <Badge variant="neutral" className="ml-0.5 h-5 min-w-5 px-1.5">
            {count}
          </Badge>
        )}
      </SheetTrigger>
      <SheetContent className="max-h-[85dvh] overflow-y-auto rounded-t-2xl pb-[env(safe-area-inset-bottom)]">
        <SheetHeader>
          <SheetTitle>{label}</SheetTitle>
          <SheetDescription>Choose the reporting period and filters for this page.</SheetDescription>
        </SheetHeader>
        <div className="flex flex-col items-stretch gap-3 px-4 pb-6 *:w-full [&_[data-slot=select-trigger]]:w-full">{children}</div>
      </SheetContent>
    </Sheet>
  )
}
