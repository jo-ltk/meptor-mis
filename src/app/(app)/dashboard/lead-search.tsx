"use client"

/**
 * Lead list search: the box updates `?q=` (debounced, LiveSearchInput) and the server returns the matching page, but that
 * round trip can take a moment. Until it lands, the rows already on screen are narrowed at once by the same text fields the
 * server matches, so staff never look at a full page of unrelated rows under the term they typed.
 */
import { createContext, useContext, useState } from "react"
import { LiveSearchInput } from "@/components/business-development/live-search-input"

const TypedContext = createContext<{ typed: string; setTyped: (v: string) => void } | null>(null)

export function LeadSearchScope({ initial, children }: { initial: string; children: React.ReactNode }) {
  const [typed, setTyped] = useState(initial)
  // A new server query (navbar search, Back button) replaces what was typed here.
  const [seen, setSeen] = useState(initial)
  if (initial !== seen) {
    setSeen(initial)
    setTyped(initial)
  }
  return <TypedContext.Provider value={{ typed, setTyped }}>{children}</TypedContext.Provider>
}

/** What is typed in the lead search box right now (may be ahead of the server's `?q=`). */
export function useLeadSearchTyped(): string | null {
  return useContext(TypedContext)?.typed ?? null
}

export function LeadSearchBox(props: { className?: string; placeholder?: string; "aria-label": string; defaultValue?: string }) {
  const ctx = useContext(TypedContext)
  return <LiveSearchInput {...props} onTyping={ctx?.setTyped} />
}
