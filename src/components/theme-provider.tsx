"use client"

import { useSyncExternalStore, type ComponentProps } from "react"
import { ThemeProvider as Themes } from "next-themes"

const never = () => () => {}

/**
 * Light and dark. A change of theme is not animated, but next-themes also switched all animation off and on again while a page loaded,
 * where no theme changes: that made the browser style the whole page two more times. It takes the option up again when `nonce` changes.
 */
export function ThemeProvider(props: ComponentProps<typeof Themes>) {
  const ready = useSyncExternalStore(never, () => true, () => false)
  return <Themes {...props} disableTransitionOnChange={ready} nonce={ready ? "" : undefined} />
}
