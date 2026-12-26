"use client"

import { useEffect, useRef } from "react"
import { cn } from "@/lib/utils"

/** "loop" is for a wait, "still" for a list of them. */
export type MascotPlay = "once" | "loop" | "still"

/**
 * Plays one of the bundled Lottie animations in public/lottie (plain JSON, SVG renderer, no expressions:
 * the "light" player needs no eval, so it works under the app's Content-Security-Policy).
 * The player is loaded only when the animation is shown, pauses while off screen or in a hidden tab,
 * and shows the first frame only when the user prefers reduced motion. It plays once: movement beside the work distracts.
 */
export function LottieAnimation({ name, className, play = "once" }: { name: string; className?: string; play?: MascotPlay }) {
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const el = box.current
    if (!el) return
    let cancelled = false
    let anim: { play(): void; pause(): void; destroy(): void } | null = null
    let visible = false
    let started = false
    const still = play === "still" || window.matchMedia("(prefers-reduced-motion: reduce)").matches
    const sync = () => {
      if (!anim || still) return
      if (visible && !document.hidden) anim.play()
      else anim.pause()
    }

    const start = async () => {
      started = true
      const { default: lottie } = await import("lottie-web/build/player/lottie_light")
      if (cancelled) return
      anim = lottie.loadAnimation({
        container: el,
        renderer: "svg",
        loop: play === "loop" && !still,
        autoplay: !still,
        path: `/lottie/${name}.json`,
        rendererSettings: { preserveAspectRatio: "xMidYMid meet" },
      })
      sync()
    }

    const io = new IntersectionObserver(([entry]) => {
      visible = entry?.isIntersecting ?? true
      // Not before it is seen: the bell's list drew dozens at once, and took seconds to open.
      if (visible && !started) void start()
      sync()
    })
    io.observe(el)
    document.addEventListener("visibilitychange", sync)
    return () => {
      cancelled = true
      io.disconnect()
      document.removeEventListener("visibilitychange", sync)
      anim?.destroy()
    }
  }, [name, play])

  return (
    <div ref={box} className={cn("[&_svg]:block", className)} />
  )
}
