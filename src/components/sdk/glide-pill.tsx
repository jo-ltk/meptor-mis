"use client"

import { useLayoutEffect, useRef } from "react"

/**
 * The marker behind the selected item, first child of a `relative` list. It finds the item itself (the one just clicked, aria-busy,
 * the tab just pressed, else aria-selected or aria-current) and glides there with a transform. Until it is placed, the item shows the same background (.tab-list in globals.css).
 */
export function GlidePill({ tint }: { /** The menu's theme-coloured marker instead of the white one of tabs. */ tint?: boolean }) {
  const ref = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const pill = ref.current
    const list = pill?.parentElement
    if (!pill || !list) return
    let last: HTMLElement | null = null
    // Tabs that load a page are selected only once it is there: the marker goes with the press, and back if nothing came of it.
    let pressed: HTMLElement | null = null
    let giveUp = 0
    /** On a phone a long row of tabs scrolls in its own track: the selected one is always in sight. */
    const show = (on: HTMLElement) => {
      if (list.scrollWidth > list.clientWidth + 1) list.scrollLeft = on.offsetLeft - (list.clientWidth - on.offsetWidth) / 2
    }
    const place = () => {
      const on =
        pressed ??
        list.querySelector<HTMLElement>('a[aria-busy="true"]') ??
        list.querySelector<HTMLElement>('[aria-selected="true"], [aria-current="page"]')
      if (!on?.offsetWidth) return list.removeAttribute("data-glide")
      // The same item somewhere else: the list itself moved.
      pill.style.transition = on === last ? "none" : ""
      if (on !== last) show(on)
      if (on !== last) {
        last?.removeAttribute("data-marked")
        on.setAttribute("data-marked", "")
      }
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
    const settle = () => {
      clearTimeout(giveUp)
      pressed = null
      place()
    }
    const press = (e: MouseEvent) => {
      const tab = (e.target as Element).closest<HTMLElement>('a[role="tab"], a[href]')
      if (tint || !tab || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
      pressed = tab
      clearTimeout(giveUp)
      giveUp = window.setTimeout(settle, 10_000)
      place()
    }
    list.addEventListener("click", press)
    const changes = new MutationObserver(settle)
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
      clearTimeout(giveUp)
      list.removeEventListener("click", press)
      changes.disconnect()
      size.disconnect()
    }
  }, [tint])
  return <span ref={ref} aria-hidden data-tint={tint || undefined} className="glide-pill" />
}
