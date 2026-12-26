"use client"

import { useEffect, useRef, useState } from "react"
import Link from "next/link"

/** Long enough to tell a mouse that stops at a link from one that only passes over it. */
const REST_MS = 80

/**
 * A link that loads its page ahead only once someone points at it. A plain Link does so as soon as it is on screen, so a board or list of
 * records asked the server for every one of them.
 */
export function HoverLink({ onPointerEnter, onPointerLeave, onFocus, ...props }: React.ComponentProps<typeof Link>) {
  const [wanted, setWanted] = useState(false)
  const rest = useRef<number>(undefined)
  useEffect(() => () => window.clearTimeout(rest.current), [])
  return (
    <Link
      {...props}
      prefetch={wanted ? null : false}
      onPointerEnter={(e) => {
        // Without movement a popup closed above a mouse that lies still.
        if (e.movementX || e.movementY) rest.current = window.setTimeout(() => setWanted(true), REST_MS)
        onPointerEnter?.(e)
      }}
      onPointerLeave={(e) => {
        window.clearTimeout(rest.current)
        onPointerLeave?.(e)
      }}
      onFocus={(e) => {
        if (e.currentTarget.matches(":focus-visible")) setWanted(true)
        onFocus?.(e)
      }}
    />
  )
}
