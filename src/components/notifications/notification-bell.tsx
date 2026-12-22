"use client"

import { useCallback, useRef, useState, useSyncExternalStore } from "react"
import { useQuery } from "@tanstack/react-query"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { BellIcon, CheckCheckIcon } from "lucide-react"
import { toast } from "sonner"
import { Menu, MenuContent, MenuGroup, MenuGroupLabel, MenuItem, MenuSeparator, MenuTrigger } from "@ui-sdk/react/menu"
import { Mascot } from "@/components/fun/mascot"
import { MENU_ITEM, MENU_LABEL, POPUP } from "@/components/sdk/styles"
import { buttonVariants } from "@/components/ui/button"
import { NOTIFICATION_MASCOT, NOTIFICATION_TONE, toAnnounce, unreadOf, type NotificationItem } from "@/lib/notifications/model"
import {
  lastList,
  lastListKey,
  markKnown,
  markRead,
  NOTHING_READ,
  onReadStateChange,
  readState,
  readStateKey,
  rememberList,
} from "@/lib/notifications/read-state"
import { ApiError, apiKey, isDenied } from "@/lib/query/api"
import { cn } from "@/lib/utils"

/**
 * Background poll cadence. Each poll is a full session+membership+notifications read on the single
 * pooled socket, and every open tab polls independently, so the old fixed 60 s both loaded the pool
 * and synchronised tabs/users into same-second bursts. ~90 s with per-user jitter spreads that out;
 * perceived freshness is kept by the focus re-check and the re-check on opening the bell (below).
 */
const POLL_MS = 90_000
const POLL_JITTER_MS = 30_000
/** Stable per-user jitter (0–30 s from the email) so different users' polls do not land together. */
function pollIntervalMs(email: string) {
  let hash = 0
  for (let i = 0; i < email.length; i++) hash = (hash * 31 + email.charCodeAt(i)) >>> 0
  return POLL_MS + (hash % POLL_JITTER_MS)
}
/** Coming back to the tab / opening the bell re-checks only when the list is older than this. */
const FOCUS_STALE_MS = 15_000
const isStale = (updatedAt: number) => Date.now() - updatedAt > FOCUS_STALE_MS

async function fetchNotifications({ signal }: { signal: AbortSignal }) {
  const res = await fetch("/api/notifications", { cache: "no-store", signal })
  if (!res.ok) throw new ApiError("Notifications unavailable.", res.status)
  return ((await res.json()) as { items: NotificationItem[] }).items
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

/**
 * The bell in the top bar: a list of recent events and due work, an unread count, and a pop-up (with its animation)
 * when something new arrives while the app is open. Polls ~every 90 s (jittered), only while the tab is visible.
 * What is read is known only to the browser, so the server cannot render the number: until the first answer the badge counts the last
 * list this browser was given, or is a placeholder, so it does not pop up on an empty bell.
 */
export function NotificationBell({ email, organisationId = "" }: { email: string; organisationId?: string }) {
  const router = useRouter()
  const key = readStateKey(email)
  const { seen } = useSyncExternalStore(
    onReadStateChange,
    () => readState(key),
    () => NOTHING_READ,
  )
  const lastKey = lastListKey(email, organisationId)
  const last = useSyncExternalStore(
    onReadStateChange,
    () => lastList(lastKey),
    () => null,
  )
  /** The list is on screen: whatever arrives now is being read. */
  const isOpen = useRef(false)
  const [openUnread, setOpenUnread] = useState<ReadonlySet<string>>(new Set())

  const announce = useCallback(
    (fresh: NotificationItem[]) => {
      for (const n of fresh) {
        const tone = NOTIFICATION_TONE[n.kind]
        const show = tone === "good" ? toast.success : tone === "warn" ? toast.warning : toast.info
        show(n.title, {
          description: n.body,
          icon: <Mascot name={NOTIFICATION_MASCOT[n.kind]} size={40} plain decorative className="toast-mascot" />,
          action: {
            label: "Open",
            onClick: () => {
              // Opened from the pop-up: read, exactly as from the bell.
              markRead(key, [n.id])
              router.push(n.href)
            },
          },
          duration: 4000,
          // An ordinary toast: gone within 6 s and on the next page. "Quotation accepted" used to follow the user around for minutes; the
          // bell keeps the news.
          id: `notification:${n.id}`,
        })
      }
    },
    [router, key],
  )

  // One shared query: polled ~every 90 s (jittered) while the tab is visible, re-checked on return
  // to the tab and on opening the bell, and stopped for good after a sign-in or permission refusal.
  // Each fresh answer pops up what is new since last time and is remembered in this browser (once per fetch, as before).
  const { data, isPending, fetchStatus, dataUpdatedAt, refetch } = useQuery({
    queryKey: apiKey("/notifications"),
    queryFn: async (ctx) => {
      const next = await fetchNotifications(ctx)
      rememberList(
        lastKey,
        next.map((n) => n.id),
      )
      // Opening the bell also asks for newer items; those that come in while it is open are read too, or the badge returned on its own.
      const fresh = isOpen.current ? unreadOf(next, readState(key).seen).map((i) => i.id) : []
      if (fresh.length) {
        setOpenUnread((ids) => new Set([...ids, ...fresh]))
        markRead(key, fresh)
      }
      announce(
        toAnnounce(
          next,
          markKnown(
            key,
            next.map((n) => n.id),
          ),
        ),
      )
      return next
    },
    staleTime: FOCUS_STALE_MS,
    refetchInterval: (q) => (isDenied(q.state.error) ? false : pollIntervalMs(email)),
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: (q) => !isDenied(q.state.error),
    retry: false,
  })

  const items = data ?? []
  const unread = unreadOf(items, seen)
  const count = data ? unread.length : (last ?? []).filter((id) => !seen.has(id)).length
  /** Nothing to show yet, and an answer is on its way (not when the check failed or the browser is offline). */
  const checking = !data && isPending && fetchStatus !== "paused"

  return (
    <Menu
      modal={false}
      onOpenChange={(open) => {
        // Opening the bell reads everything; the dots stay on this time's new items until it closes.
        isOpen.current = open
        if (open) {
          setOpenUnread(new Set(unread.map((i) => i.id)))
          markRead(
            key,
            items.map((i) => i.id),
          )
          // The slower background poll must not make the opened list feel stale.
          if (isStale(dataUpdatedAt)) void refetch()
        }
      }}
    >
      <MenuTrigger
        aria-label={count ? `Notifications, ${count} new` : "Notifications"}
        className={cn(
          buttonVariants({
            variant: "ghost",
            size: "icon-sm",
            className: "relative size-9 shrink-0 text-muted-foreground hover:text-foreground",
          }),
          count > 0 && "bell-ring",
        )}
      >
        <BellIcon aria-hidden />
        {checking && !last && (
          <span
            aria-hidden
            data-slot="badge-placeholder"
            className="absolute top-0 right-0 size-4 animate-pulse rounded-full bg-muted-foreground/25 ring-2 ring-background motion-reduce:animate-none"
          />
        )}
        {count > 0 && (
          <span
            aria-hidden
            className="absolute top-0 right-0 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] leading-none font-semibold text-primary-foreground ring-2 ring-background"
          >
            {count > 9 ? "9+" : count}
          </span>
        )}
      </MenuTrigger>
      <MenuContent align="end" sideOffset={8} collisionPadding={12} className={cn(POPUP, "w-[min(24rem,calc(100vw-24px))] p-1.5")}>
        <MenuGroup>
          <MenuGroupLabel className={cn(MENU_LABEL, "flex items-center justify-between")}>
            Notifications
            {items.length > 0 && (
              <span className="inline-flex items-center gap-1 font-normal normal-case">
                <CheckCheckIcon aria-hidden className="size-3.5" />
                All read
              </span>
            )}
          </MenuGroupLabel>
          {checking && (
            <p role="status" className="m-0 px-3 py-6 text-center text-sm text-muted-foreground">
              Loading notifications…
            </p>
          )}
          {!checking && items.length === 0 && (
            <div className="flex flex-col items-center gap-2 px-3 py-6 text-center">
              <Mascot name="curious-ghost" size={72} plain decorative />
              <p className="m-0 text-sm font-medium text-foreground">All caught up ✨</p>
              <p className="m-0 text-xs text-muted-foreground">New payments, quotations, imports and due follow-ups show up here.</p>
            </div>
          )}
          {/* Row highlight is a brand tint, not MENU_ITEM's --accent (which stays teal when only the primary is customised). */}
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
