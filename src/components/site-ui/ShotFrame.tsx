import Image from "next/image"
import type { ReactNode } from "react"
import { media } from "@/content/media"
import { cx } from "@/lib/cx"

interface ShotFrameProps {
  name: "hrScreen" | "analyticsScreen"
  className?: string
  dataM?: string
  dataZ?: number
  children?: ReactNode
}

/** A product screenshot in a browser-chrome frame (16:10). */
export function ShotFrame({ name, className, dataM, dataZ }: ShotFrameProps) {
  const m = media[name]
  return (
    <figure className={cx("mp-shot", className)} data-m={dataM} data-z={dataZ}>
      <div className="mp-shot-bar" aria-hidden="true">
        <i />
        <i />
        <i />
        <em>{m.url}</em>
      </div>
      <div className="mp-shot-body">
        <Image
          src={m.src}
          alt={m.alt}
          fill
          sizes="(min-width: 1024px) 60vw, 100vw"
          unoptimized={m.src.endsWith(".svg") || ("raw" in m && m.raw)}
        />
      </div>
    </figure>
  )
}
