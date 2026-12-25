"use client"

import { useEffect, useState } from "react"
import { keepPreviousData, useQuery } from "@tanstack/react-query"
import { Button } from "@ui-sdk/react/button"
import { SearchIcon } from "lucide-react"
import { findCandidatesAction } from "@/app/(app)/dashboard/recruitment-actions"
import { DayInput } from "@/components/form/day-input"
import { controlClass } from "@/components/ui/control"
import { formatDate } from "@/lib/dates"
import { cn } from "@/lib/utils"

const PLAIN =
  "cursor-pointer rounded-sm font-medium text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"

/** The people to share with an employer: the best matches for the vacancy, or whoever is searched for. */
export function useCandidateSearch(employerLeadId: string, vacancyId: string, enabled = true) {
  const [text, setText] = useState("")
  const [search, setSearch] = useState("")
  useEffect(() => {
    const timer = setTimeout(() => setSearch(text.trim()), text ? 300 : 0)
    return () => clearTimeout(timer)
  }, [text])
  const query = useQuery({
    queryKey: ["candidate-matches", employerLeadId, vacancyId, search],
    queryFn: async () => {
      const r = await findCandidatesAction({ employerLeadId, vacancyId, search })
      if (!r.ok) throw new Error(r.error)
      return r.data
    },
    enabled,
    staleTime: 0,
    gcTime: 0,
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: false,
  })
  return { text, setText, search, query, found: query.data?.candidates ?? [], waiting: query.isFetching || text.trim() !== search }
}
export type Match = ReturnType<typeof useCandidateSearch>["found"][number]

export function SearchBox({
  label,
  placeholder,
  value,
  onChange,
}: {
  label: string
  placeholder: string
  value: string
  onChange: (v: string) => void
}) {
  return (
    <div className="relative">
      <SearchIcon aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
      <input
        type="search"
        aria-label={label}
        autoComplete="off"
        className={cn(controlClass, "ps-9")}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  )
}

/** "CV shared today": right almost always, so it is not a question. One press changes it. */
export function SharedOn({ date, today, onChange }: { date: string; today: string; onChange: (date: string) => void }) {
  const [asking, setAsking] = useState(false)
  if (asking)
    return (
      <div className="grid gap-1 text-caption text-muted-foreground">
        CV shared on
        <DayInput aria-label="CV shared on" className={controlClass} value={date} onChange={onChange} max={today} required />
      </div>
    )
  return (
    <p className="text-caption text-muted-foreground">
      CV shared {date === today ? "today" : `on ${formatDate(date)}`}{" "}
      <Button className={PLAIN} onClick={() => setAsking(true)}>
        Change date
      </Button>
    </p>
  )
}
