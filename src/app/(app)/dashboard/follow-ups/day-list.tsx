"use client"

import { NAME_TAP } from "@/components/sdk/styles"
import { cn } from "@/lib/utils"
import { PhoneIcon } from "lucide-react"
import { BdStatus } from "@/components/business-development/bd-list"
import { HoverLink } from "@/components/hover-link"
import { RecordAvatar } from "@/components/records/record-parts"
import { OverdueBadge } from "@/components/sdk/overdue-badge"
import { StageBadge } from "@/components/sdk/stage-badge"
import { buttonVariants } from "@/components/ui/button"
import { daysBetween, formatDate } from "@/lib/dates"
import type { Target } from "./complete-follow-up"
import { CompleteFollowUpButton } from "./complete-follow-up-button"
import { FollowUpGate, FollowUpsLeft } from "./follow-ups-live"

export type FollowUpItem = {
  key: string
  date: string
  name: string
  phone: string | null | undefined
  href: string
  about: string
  /** Where a lead is, or the status of an enquiry. */
  stage?: { label: string; category?: string | null }
  status?: string
  owner: string | null | undefined
  /** Only for somebody who may complete it. */
  target: Target | false
}

/** Follow-ups under the day they are for. Drawn in the browser: ready-made rows were 600 KB, mostly the same class names again and again. */
export function DayList({ days, today }: { days: [date: string, items: FollowUpItem[]][]; today: string }) {
  return (
    <div className="grid gap-6">
      {days.map(([date, list]) => {
        const keys = list.map((x) => x.key)
        return (
          <FollowUpGate key={date} keys={keys}>
            <div>
              <p className="flex items-center gap-2 text-caption text-muted-foreground">
                <span className="font-medium text-foreground">{date === today ? "Today" : formatDate(date)}</span>
                <FollowUpsLeft keys={keys} />
                {date < today && <OverdueBadge days={daysBetween(date, today)} className="bg-transparent px-0" />}
              </p>
              <ul className="divide-y divide-border">
                {list.map((x) => (
                  <FollowUpGate key={x.key} keys={[x.key]}>
                    <li className="relative grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 py-3 text-sm transition-colors hover:bg-accent/40 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,.8fr)_minmax(0,.8fr)_minmax(17rem,auto)]">
                      <div className="flex min-w-0 items-center gap-3 max-lg:col-span-2">
                        <RecordAvatar name={x.name} />
                        <div className="min-w-0">
                          <HoverLink
                            href={x.href}
                            className={cn(NAME_TAP, "font-medium [overflow-wrap:anywhere] outline-none after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset max-sm:inline-block max-sm:min-w-11")}
                          >
                            {x.name}
                          </HoverLink>
                          <p className="text-body-sm text-muted-foreground [overflow-wrap:anywhere]">
                            {x.about}
                          </p>
                        </div>
                      </div>
                      <div className="min-w-0 max-lg:order-3">{x.stage ? <StageBadge {...x.stage} /> : <BdStatus status={x.status!} />}</div>
                      <p className="min-w-0 truncate text-muted-foreground max-lg:order-4 max-lg:text-right">
                        {x.owner && <span className="lg:hidden">For </span>}
                        {x.owner || "Not assigned"}
                      </p>
                      <div className="relative z-10 flex items-center justify-end gap-2 max-lg:order-5 max-lg:col-span-2 max-lg:justify-start">
                        {x.phone ? (
                          <a
                            href={`tel:${x.phone.replace(/[^\d+]/g, "")}`}
                            aria-label={`Call ${x.name}, ${x.phone}`}
                            className={buttonVariants({ variant: "ghost", size: "sm", className: "tabular-nums max-lg:h-11 max-lg:flex-1 max-lg:justify-start max-lg:px-0" })}
                          >
                            <PhoneIcon />
                            {x.phone}
                          </a>
                        ) : (
                          <span className="text-caption text-muted-foreground max-lg:flex-1">No phone number</span>
                        )}
                        {x.target && <CompleteFollowUpButton target={x.target} name={x.name} today={today} />}
                      </div>
                    </li>
                  </FollowUpGate>
                ))}
              </ul>
            </div>
          </FollowUpGate>
        )
      })}
    </div>
  )
}
