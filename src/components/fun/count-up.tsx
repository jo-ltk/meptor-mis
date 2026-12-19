"use client"

import { useLayoutEffect, useRef } from "react"

const NUMBER = /\d[\d,]*(?:\.\d+)?/

/**
 * Counts a pre-formatted figure up from zero when it first scrolls into view ("₹1,23,456", "45.2%", "₹3.9L").
 * Only the first number in the text moves; its prefix and suffix stay, and grouping and decimals match the original.
 * The server renders the final text, and the animation always ends on exactly that text.
 */
export function CountUp({ text, duration = 900 }: { text: string; duration?: number }) {
  const el = useRef<HTMLSpanElement>(null)

  useLayoutEffect(() => {
    const node = el.current
    const match = NUMBER.exec(text)
    if (!node || !match) return
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return
    try {
      if (window.localStorage.getItem("meptor.fun") === "off") return
    } catch {
      /* no storage: animate */
    }
    const raw = match[0]
    const target = Number(raw.replace(/,/g, ""))
    if (!Number.isFinite(target) || target === 0) return
    const decimals = raw.includes(".") ? raw.split(".")[1]!.length : 0
    // "1,23,456" is Indian grouping; "123,456" is international; no comma means no grouping.
    const grouping = !raw.includes(",") ? false : /^\d{1,2},\d{2},/.test(raw) || /,\d{2},\d{3}/.test(raw) ? "en-IN" : "en-US"
    const fmt = new Intl.NumberFormat(grouping || "en-US", {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
      useGrouping: !!grouping,
    })
    const before = text.slice(0, match.index)
    const after = text.slice(match.index + raw.length)

    let frame = 0
    let start = 0
    const tick = (now: number) => {
      if (!start) start = now
      const p = Math.min(1, (now - start) / duration)
      const eased = 1 - Math.pow(1 - p, 3)
      node.textContent = p >= 1 ? text : before + fmt.format(target * eased) + after
      if (p < 1) frame = requestAnimationFrame(tick)
    }
    const io = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting) return
      io.disconnect()
      node.textContent = before + fmt.format(0) + after
      frame = requestAnimationFrame(tick)
    })
    io.observe(node)
    return () => {
      io.disconnect()
      cancelAnimationFrame(frame)
      node.textContent = text
    }
  }, [text, duration])

  return (
    // Keyed by the text: the effect writes textContent directly, so a new value gets a fresh node React owns again.
    <span key={text} ref={el} aria-label={text}>
      {text}
    </span>
  )
}
