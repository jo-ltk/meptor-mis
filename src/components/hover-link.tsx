"use client"

import { useState } from "react"
import Link from "next/link"

/**
 * A link that loads its page ahead only once someone points at it. A plain Link does so as soon as it is on screen, so a board or list of
 * records asked the server for every one of them.
 */
export function HoverLink({ onPointerEnter, onFocus, ...props }: React.ComponentProps<typeof Link>) {
  const [wanted, setWanted] = useState(false)
  return (
    <Link
      {...props}
      prefetch={wanted ? null : false}
      onPointerEnter={(e) => {
        setWanted(true)
        onPointerEnter?.(e)
      }}
      onFocus={(e) => {
        setWanted(true)
        onFocus?.(e)
      }}
    />
  )
}
