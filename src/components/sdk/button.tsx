"use client"

import { LoaderCircleIcon } from "lucide-react"
import { Button as SdkButton } from "@ui-sdk/react/button"
import { cn } from "@/lib/utils"
import { buttonClass, type ButtonSize, type ButtonVariant } from "./styles"

/** ui-sdk Button with the Meptor look. For a link styled as a button, use `buttonClass()` on the <Link>. */
export function Button({
  variant,
  size,
  className,
  type = "button",
  ...props
}: Omit<React.ComponentProps<typeof SdkButton>, "className"> & { variant?: ButtonVariant; size?: ButtonSize; className?: string }) {
  return <SdkButton type={type} className={buttonClass({ variant, size, className })} {...props} />
}

export function Spinner({ className, label = "Loading" }: { className?: string; label?: string }) {
  return <LoaderCircleIcon role="status" aria-label={label} className={cn("size-4 animate-spin motion-reduce:animate-none", className)} />
}
