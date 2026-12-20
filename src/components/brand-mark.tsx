import Image from "next/image"
import { cn } from "@/lib/utils"

/** Meptor "M" mark (public/meptor-mark.png, 240×136). Decorative: pair it with visible or aria text. */
export function BrandMark({ className }: { className?: string }) {
  return (
    <Image src="/meptor-mark.png" alt="" aria-hidden width={240} height={136} priority className={cn("h-5 w-auto shrink-0 sm:h-6", className)} />
  )
}
