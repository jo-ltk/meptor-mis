"use client"

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react"
import { useQuery } from "@tanstack/react-query"
import { useRouter } from "next/navigation"
import { BellIcon } from "lucide-react"
import { toast } from "sonner"
import { Mascot } from "@/components/fun/mascot"
import { buttonVariants } from "@/components/ui/button"
import { onReach } from "@/components/ui/on-reach"
import { BELL_COOKIE, bellCookieValue } from "@/lib/notifications/badge-cookie"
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
import { READ_TIMEOUT_MS, timeoutSignal } from "@/lib/request-timeout"
import { cn } from "@/lib/utils"
import type { ListProps } from "./notification-list"

const List = onReach<ListProps>(() => import("./notification-list").then((m) => m.default))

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
  const limit = timeoutSignal(READ_TIMEOUT_MS, signal)
  try {
    const res = await fetch("/api/notifications", { cache: "no-store", signal: limit.signal })
    if (!res.ok) throw new ApiError("Notifications unavailable.", res.status)
    return ((await res.json()) as { items: NotificationItem[] }).items
  } catch (error) {
    if (limit.timedOut()) throw new ApiError("Notifications unavailable.", 0)
    throw error
  } finally {
    limit.done()
  }
}

/**
 * The bell in the top bar: a list of recent events and due work, an unread count, and a pop-up (with its animation)
 * when something new arrives while the app is open. Polls ~every 90 s (jittered), only while the tab is visible.
 * What is read is known only to the browser. `initialUnread` is the number it last showed (badge-cookie.ts), so the badge is in the page's
 * first paint; then it counts the last list this browser was given, until the first answer. The placeholder is only for a first visit.
 */
export function NotificationBell({
  email,
  organisationId = "",
  initialUnread = null,
}: {
  email: string
  organisationId?: string
  initialUnread?: number | null
}) {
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
  /** New each time something has just come in: the bell then moves once. */
  const [rings, setRings] = useState(0)
  const [openUnread, setOpenUnread] = useState<ReadonlySet<string>>(new Set())

  const announce = useCallback(
    (fresh: NotificationItem[]) => {
      if (fresh.length) setRings((n) => n + 1)
      for (const n of fresh) {
        const tone = NOTIFICATION_TONE[n.kind]
        const show = tone === "good" ? toast.success : tone === "warn" ? toast.warning : toast.info
        show(n.title, {
          description: n.body,
          icon: <Mascot name={NOTIFICATION_MASCOT[n.kind]} size={40} plain className="toast-mascot" />,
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
  const { data, isPending, isError, fetchStatus, dataUpdatedAt, refetch } = useQuery({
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
  const count = data ? unread.length : last ? last.filter((id) => !seen.has(id)).length : (initialUnread ?? 0)
  const known = !!data || !!last
  useEffect(() => {
    if (!known) return
    const secure = window.location.protocol === "https:" ? "; secure" : ""
    document.cookie = `${BELL_COOKIE}=${bellCookieValue(email, organisationId, count)}; path=/; max-age=2592000; samesite=lax${secure}`
  }, [known, count, email, organisationId])
  /** Nothing to show yet, and an answer is on its way (not when the check failed or the browser is offline). */
  const checking = !data && fetchStatus !== "paused" && (isPending || fetchStatus === "fetching")

  return (
    <List
      items={items}
      openUnread={openUnread}
      checking={checking}
      failed={isError}
      retry={() => void refetch()}
      onOpenChange={(open) => {
        // Opening the bell reads everything; the dots stay on this time's new items until it closes.
        isOpen.current = open
        if (!open) setOpenUnread(new Set())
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
      trigger={{
        "aria-label": count ? `Notifications, ${count} new` : "Notifications",
        className: cn(
          buttonVariants({
            variant: "ghost",
            size: "icon-sm",
            className: "relative size-9 shrink-0 rounded-full text-foreground max-sm:border-0 max-sm:bg-secondary max-sm:after:absolute max-sm:after:-inset-1 max-sm:after:content-[''] sm:text-muted-foreground sm:hover:text-foreground",
          }),
        ),
        children: (
          <>
            <BellIcon key={rings} aria-hidden className={cn("size-4", rings > 0 && "bell-ring")} />
            {checking && !last && initialUnread === null && (
              <span
                aria-hidden
                data-slot="badge-placeholder"
                className="absolute top-0 left-[1.125rem] size-4 animate-pulse rounded-full bg-muted-foreground/25 ring-2 ring-background motion-reduce:animate-none"
              />
            )}
            {count > 0 && (
              <span
                key={`count-${rings}`}
                aria-hidden
                className={cn(
                  "absolute top-0 left-[1.125rem] flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-xs leading-none font-medium text-primary-foreground ring-2 ring-background",
                  rings > 0 && "badge-pop",
                )}
              >
                {count > 9 ? "9+" : count}
              </span>
            )}
          </>
        ),
      }}
    />
  )
}
