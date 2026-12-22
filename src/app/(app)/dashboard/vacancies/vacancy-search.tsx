"use client"

/**
 * The vacancy search filtered only when the server answered, which on a slow connection looked like it needed the Filter
 * button. Vacancies on screen are now narrowed as you type; the URL update then brings the server's own result.
 */
import { createContext, useContext, useState } from "react"
import { LiveSearchInput } from "@/components/business-development/live-search-input"

const VacancySearchContext = createContext<{ typed: string; setTyped: (v: string) => void }>({ typed: "", setTyped: () => {} })

export function VacancySearchScope({ children }: { children: React.ReactNode }) {
  const [typed, setTyped] = useState("")
  return <VacancySearchContext.Provider value={{ typed, setTyped }}>{children}</VacancySearchContext.Provider>
}

export function VacancySearchInput(props: Omit<React.ComponentProps<typeof LiveSearchInput>, "onTyping">) {
  const { setTyped } = useContext(VacancySearchContext)
  return <LiveSearchInput {...props} onTyping={setTyped} />
}

/** `text`: what the server's search looks at (title, employer, location, requirements). */
export function VacancySearchItem({ text, children }: { text: string; children: React.ReactNode }) {
  const typed = useContext(VacancySearchContext).typed.trim().toLowerCase()
  return <div hidden={!!typed && !text.toLowerCase().includes(typed)}>{children}</div>
}
