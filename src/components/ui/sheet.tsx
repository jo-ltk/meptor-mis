"use client"

import type { ComponentProps, ReactNode } from "react"
import { XIcon } from "lucide-react"
import {
  Dialog as Sheet,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger as SheetTrigger,
} from "@ui-sdk/react/dialog"
import { BACKDROP } from "@/components/sdk/styles"
import { buttonVariants } from "@/components/ui/button"
import { cn } from "@/lib/utils"

/** A panel that slides up from the bottom of the screen. */
function SheetContent({
  className,
  children,
  showCloseButton = true,
  ...props
}: ComponentProps<typeof DialogContent> & { children: ReactNode; showCloseButton?: boolean }) {
  return (
    <>
      <DialogBackdrop className={BACKDROP} />
      <DialogContent
        className={cn(
          "fixed inset-x-0 top-auto bottom-(--kb,0px) z-50 m-0 flex w-full max-w-none flex-col gap-4 rounded-t-2xl rounded-b-none! p-0 text-sm motion-sheet",
          className,
        )}
        {...props}
      >
        {children}
        {showCloseButton && (
          <DialogClose aria-label="Close" className={buttonVariants({ variant: "ghost", size: "icon-sm", className: "absolute top-3 right-3" })}>
            <XIcon />
          </DialogClose>
        )}
      </DialogContent>
    </>
  )
}

function SheetHeader({ className, ...props }: ComponentProps<"div">) {
  return <div className={cn("flex flex-col gap-0.5 p-4", className)} {...props} />
}

function SheetTitle({ className, ...props }: ComponentProps<typeof DialogTitle>) {
  return <DialogTitle className={cn("text-section-title text-foreground", className)} {...props} />
}

function SheetDescription({ className, ...props }: ComponentProps<typeof DialogDescription>) {
  return <DialogDescription className={cn("text-sm text-muted-foreground", className)} {...props} />
}

export { Sheet, SheetTrigger, SheetContent, SheetHeader, SheetTitle, SheetDescription }
