"use client"

import type { ComponentProps, ReactNode } from "react"
import {
  Menu,
  MenuCheckboxItem,
  MenuContent,
  MenuGroup as DropdownMenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuItemIndicator,
  MenuSeparator,
  MenuTrigger as DropdownMenuTrigger,
} from "@ui-sdk/react/menu"
import { CheckIcon } from "lucide-react"
import { POPUP } from "@/components/sdk/styles"
import { useOpen } from "@/lib/use-open"
import { cn } from "@/lib/utils"

const ITEM =
  "relative flex cursor-default items-center gap-1.5 rounded-[0.65rem] px-1.5 py-[0.45rem] text-sm outline-hidden select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground data-disabled:opacity-50 data-destructive:text-destructive [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4"

/** Not modal: the first click outside an open menu must also reach the button or link it was aimed at. */
function DropdownMenu({ onOpenChange, ...props }: ComponentProps<typeof Menu>) {
  return <Menu modal={false} {...useOpen(onOpenChange)} {...props} />
}

function DropdownMenuContent({ className, sideOffset = 4, collisionPadding = 8, ...props }: ComponentProps<typeof MenuContent>) {
  return (
    <MenuContent
      sideOffset={sideOffset}
      collisionPadding={collisionPadding}
      className={cn(
        POPUP,
        "max-h-(--available-height) w-(--anchor-width) max-w-[calc(100vw-1rem)] min-w-32 rounded-2xl p-[0.3rem] overflow-x-hidden overflow-y-auto outline-none",
        className,
      )}
      {...props}
    />
  )
}

function DropdownMenuLabel({ className, ...props }: ComponentProps<typeof MenuGroupLabel>) {
  return <MenuGroupLabel className={cn("px-1.5 py-1 text-xs font-medium text-muted-foreground", className)} {...props} />
}

function DropdownMenuItem({ className, ...props }: ComponentProps<typeof MenuItem>) {
  return <MenuItem className={cn(ITEM, className)} {...props} />
}

function DropdownMenuCheckboxItem({ className, children, ...props }: ComponentProps<typeof MenuCheckboxItem> & { children: ReactNode }) {
  return (
    <MenuCheckboxItem className={cn(ITEM, "pr-8", className)} {...props}>
      <MenuItemIndicator className="absolute right-2 flex items-center justify-center">
        <CheckIcon />
      </MenuItemIndicator>
      {children}
    </MenuCheckboxItem>
  )
}

function DropdownMenuSeparator({ className, ...props }: ComponentProps<typeof MenuSeparator>) {
  return <MenuSeparator className={cn("-mx-1 my-1 h-px bg-border", className)} {...props} />
}

export {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
}
