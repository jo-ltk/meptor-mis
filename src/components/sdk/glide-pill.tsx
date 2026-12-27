"use client"

import { useLayoutEffect, useRef } from "react"

/**
 * The marker behind the selected item, first child of a `relative` list. It finds the item itself (the one just clicked, aria-busy,
 * else aria-selected or aria-current) and glides there with a transform. Until it is placed, the item shows the same background (.tab-list in globals.css).
 */
export function GlidePill({ tint }: { /** The menu's theme-coloured marker instead of the white one of tabs. */ tint?: boolean }) {
  const ref = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const pill = ref.current
    const list = pill?.parentElement
    if (!pill || !list) return
    let last: HTMLElement | null = null
    /** On a phone a long row of tabs scrolls in its own track: the selected one is always in sight. */
    const show = (on: HTMLElement) => {
      if (list.scrollWidth > list.clientWidth + 1) list.scrollLeft = on.offsetLeft - (list.clientWidth - on.offsetWidth) / 2
    }
    const place = () => {
      const on =
        list.querySelector<HTMLElement>('a[aria-busy="true"]') ??
        list.querySelector<HTMLElement>('[aria-selected="true"], [aria-current="page"]')
      if (!on?.offsetWidth) return list.removeAttribute("data-glide")
      // The same item somewhere else: the list itself moved.
      pill.style.transition = on === last ? "none" : ""
      if (on !== last) show(on)
      last = on
      let x = 0
      let y = 0
      for (let n: HTMLElement | null = on; n && n !== list; n = n.offsetParent as HTMLElement | null) {
        x += n.offsetLeft
        y += n.offsetTop
      }
      pill.style.width = `${on.offsetWidth}px`
      pill.style.height = `${on.offsetHeight}px`
      pill.style.transform = `translate(${x}px, ${y}px)`
      list.setAttribute("data-glide", "")
    }
    place()
    const frame = requestAnimationFrame(() => pill.setAttribute("data-ready", ""))
    const changes = new MutationObserver(place)
    changes.observe(list, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["aria-selected", "aria-current", "aria-busy"],
    })
    const size = new ResizeObserver(place)
    size.observe(list)
    return () => {
      cancelAnimationFrame(frame)
      changes.disconnect()
      size.disconnect()
    }
  }, [])
  return <span ref={ref} aria-hidden data-tint={tint || undefined} className="glide-pill" />
}
