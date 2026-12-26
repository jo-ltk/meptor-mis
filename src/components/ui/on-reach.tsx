"use client"

import { useEffect, useState, type ComponentProps, type ComponentType, type ElementType } from "react"
import { onDemand, whenLoaded } from "@/lib/on-demand"
import { useReached } from "@/lib/use-reached"

/** What the loaded menu gets: the look of its button, and whether the press that loaded it already opened it. */
export type Reached = { trigger: ComponentProps<"button">; startOpen: boolean }

/**
 * A menu that is only its button until somebody reaches for it; then its code is loaded and it takes the button's place. The page does not
 * carry the menu kit for menus nobody opens.
 */
export function onReach<P extends object>(load: () => Promise<ComponentType<P & Reached>>) {
  const code = onDemand(load, true)
  return function OnReach({ trigger, as: Button = "button", ...props }: P & { trigger: ComponentProps<"button">; as?: ElementType }) {
    const { reached, button } = useReached(code)
    const Loaded = code.now
    if (!reached || !Loaded) return <Button type="button" aria-haspopup="menu" aria-expanded={false} {...trigger} {...button} />
    return <Loaded {...(props as unknown as P)} trigger={{ ...trigger, autoFocus: reached !== "pointer" }} startOpen={reached === "open"} />
  }
}

/** A popup whose code is loaded when it is first opened. Not lazy(): React holds back what follows a Suspense placeholder for up to 300 ms. */
export function loadOnOpen<M, P extends object>(load: () => Promise<M>, pick: (loaded: M) => ComponentType<P>) {
  const code = onDemand(() => load().then(pick))
  return function LoadOnOpen(props: P) {
    const [ready, setReady] = useState(() => {
      // Asked for at once: a popup that the address opens would else wait until the page around it is drawn.
      if (typeof window !== "undefined") code.load().catch(() => {})
      return !!code.now
    })
    useEffect(() => {
      if (!ready) whenLoaded(code, () => setReady(true))
    }, [ready])
    const Loaded = ready && code.now
    return Loaded ? <Loaded {...props} /> : null
  }
}
