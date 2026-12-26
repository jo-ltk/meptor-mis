"use client"

import { useEffect, useEffectEvent } from "react"
import Link from "next/link"
import { CheckCheckIcon } from "lucide-react"
import { Menu, MenuContent, MenuGroup, MenuGroupLabel, MenuItem, MenuSeparator, MenuTrigger } from "@ui-sdk/react/menu"
import { Mascot } from "@/components/fun/mascot"
import { MENU_ITEM, MENU_LABEL, POPUP } from "@/components/sdk/styles"
import { Button } from "@/components/ui/button"
import type { Reached } from "@/components/ui/on-reach"
import { NOTIFICATION_MASCOT, type NotificationItem } from "@/lib/notifications/model"
import { useOpen } from "@/lib/use-open"
import { cn } from "@/lib/utils"

export type ListProps = {
  items: NotificationItem[]
  /** New when the bell was opened. */
  openUnread: ReadonlySet<string>
  /** Nothing to show yet, and an answer is on its way. */
  checking: boolean
  failed: boolean
  retry: () => void
  onOpenChange: (open: boolean) => void
}

function timeAgo(iso: string) {
  const mins = Math.round((Date.now() - Date.parse(iso)) / 60000)
  if (mins < 1) return "just now"
  if (mins < 60) return `${mins} min ago`
  const hours = Math.round(mins / 60)
  if (hours < 24) return `${hours} h ago`
  const days = Math.round(hours / 24)
  return days === 1 ? "yesterday" : `${days} days ago`
}

/** The open side of the bell, loaded when the bell is reached. */
export default function NotificationList({
  items,
  openUnread,
  checking,
  failed,
  retry,
  onOpenChange,
  trigger,
  startOpen,
}: Reached & ListProps) {
  const opened = useEffectEvent(() => {
    if (startOpen) onOpenChange(true)
  })
  useEffect(() => opened(), [])
  return (
    <Menu modal={false} {...useOpen(onOpenChange, startOpen)}>
      <MenuTrigger {...trigger} />
      <MenuContent align="end" sideOffset={8} collisionPadding={12} className={cn(POPUP, "w-[min(24rem,calc(100vw-24px))] p-1.5")}>
        <MenuGroup>
          <MenuGroupLabel className={cn(MENU_LABEL, "flex items-center justify-between")}>
            Notifications
            {items.length > 0 &&
              (openUnread.size ? (
                <span className="font-normal normal-case">{openUnread.size} new</span>
              ) : (
                <span className="inline-flex items-center gap-1 font-normal normal-case">
                  <CheckCheckIcon aria-hidden className="size-3.5" />
                  All read
                </span>
              ))}
          </MenuGroupLabel>
          {checking && (
            <p role="status" className="m-0 px-3 py-6 text-center text-sm text-muted-foreground">
              Loading notifications…
            </p>
          )}
          {/* A failed check is not "all caught up". */}
          {!checking && failed && !items.length && (
            <div role="alert" className="flex flex-col items-center gap-3 px-3 py-6 text-center text-sm text-muted-foreground">
              Notifications could not be loaded.
              <Button size="sm" variant="outline" onClick={retry}>
                Retry
              </Button>
            </div>
          )}
          {!checking && !failed && items.length === 0 && (
            <div className="flex flex-col items-center gap-2 px-3 py-6 text-center">
              <Mascot name="curious-ghost" size={72} plain decorative />
              <p className="m-0 text-sm font-medium text-foreground">All caught up ✨</p>
              <p className="m-0 text-xs text-muted-foreground">New payments, quotations, imports and due follow-ups show up here.</p>
            </div>
          )}
          <div className="max-h-[min(28rem,70vh)] overflow-y-auto">
            {items.map((n) => (
              <MenuItem
                key={n.id}
                render={<Link href={n.href} prefetch={false} />}
                className={cn(MENU_ITEM, "items-start gap-3 py-2.5 data-highlighted:bg-primary/10")}
              >
                <Mascot name={NOTIFICATION_MASCOT[n.kind]} size={40} plain decorative />
                <span className="grid min-w-0 flex-1 gap-0.5 leading-snug">
                  <span className="flex items-center gap-1.5">
                    <span className="truncate font-medium text-foreground">{n.title}</span>
                    {openUnread.has(n.id) && <span aria-label="New" className="size-2 shrink-0 rounded-full bg-primary" />}
                  </span>
                  <span className="line-clamp-2 text-xs text-muted-foreground">{n.body}</span>
                  <span className="text-[11px] text-muted-foreground/80">
                    {n.id.startsWith(n.kind + ":") && n.kind !== "payment" && n.kind !== "import" ? "Today" : timeAgo(n.at)}
                  </span>
                </span>
              </MenuItem>
            ))}
          </div>
        </MenuGroup>
        {items.length > 0 && (
          <>
            <MenuSeparator className="mx-1 my-1 h-px bg-border" />
            <p className="m-0 px-2.5 py-1.5 text-[11px] text-muted-foreground">Showing the last 7 days.</p>
          </>
        )}
      </MenuContent>
    </Menu>
  )
}
