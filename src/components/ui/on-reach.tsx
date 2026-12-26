"use client"

import type { ComponentProps, ComponentType, ElementType } from "react"
import { onDemand } from "@/lib/on-demand"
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
