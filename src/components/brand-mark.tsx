import Image from "next/image"
import { cn } from "@/lib/utils"

/** Meptor "M" mark (public/meptor-mark.png, 240×136). Decorative: pair it with visible or aria text. */
export function BrandMark({ className }: { className?: string }) {
  return (
    <Image
      src="/meptor-mark.png"
      alt=""
      aria-hidden
      data-brand-mark=""
      width={240}
      height={136}
      priority
      className={cn("h-5 max-h-5 w-[35px] shrink-0 object-contain sm:h-6 sm:max-h-6 sm:w-[42px]", className)}
    />
  )
}
