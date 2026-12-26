"use client"

import { useEffect, useRef, useState } from "react"
import { HoverLink } from "@/components/hover-link"
import { bindDrag, bindDragPreview, dragThreshold } from "@ui-sdk/core"
import { BOARD_COLUMNS, cardStep, dropStep, type BoardKey, type Can, type Step } from "@/lib/business-development/next-step"
import type { Board, BoardCard } from "@/lib/business-development/flow"
import { formatDate } from "@/lib/dates"
import { formatInt, formatMoney } from "@/lib/format"
import { cn } from "@/lib/utils"
import { PHASE, PHASE_BUTTON, PhaseIcon, type Phase } from "@/components/sdk/stage-badge"
import { BdStatus } from "./bd-list"
import { StepButton, useOpenPopup } from "./steps"

const COLUMN: Record<BoardKey, { title: string; hint: string; empty: string; record: string; all: string; drop: string }> = {
  quote: {
    title: "To quote",
    hint: "They asked. Send a price",
    empty: "Every enquiry has its quotation.",
    record: "/dashboard/enquiries",
    all: "/dashboard/enquiries",
    drop: "",
  },
  decide: {
    title: "Waiting for yes",
    hint: "Price given. What did they say?",
    empty: "No quotation is waiting for an answer.",
    record: "/dashboard/quotations",
    all: "/dashboard/quotations",
    drop: "Let go to make the quotation",
  },
  work: {
    title: "Doing the work",
    hint: "Finish it, then invoice it",
    empty: "No work is open.",
    record: "/dashboard/work",
    all: "/dashboard/work",
    drop: "Let go: the client said yes",
  },
  collect: {
    title: "To collect",
    hint: "Invoiced. Get the money in",
    empty: "Nobody owes you money.",
    record: "/dashboard/invoices",
    all: "/dashboard/invoices?status=Unpaid",
    drop: "Let go to create the invoice",
  },
}
const PAID = "paid"
const COLUMN_PHASE: Record<string, Phase> = { quote: "start", decide: "sent", work: "doing", collect: "nearly", [PAID]: "done" }
const DAY: Record<BoardKey, string> = { quote: "Call on", decide: "Valid until", work: "Finish by", collect: "Pay by" }
/** A phone shows this many cards of a column, so the next column is one swipe away. */
const PHONE_CARDS = 3
/** A day that has passed is late, except the last day of a quotation nobody has sent yet. */
const late = (column: BoardKey, c: BoardCard, today: string) => !!c.day && c.day < today && !(column === "decide" && c.status === "Draft")

type Drag = { column: BoardKey; card: BoardCard; over: string | null }

/** The deals that need something, by what they need. Drag a card to the next column, or press its button: both open the same popup. */
export function DealBoard({ board, can, today, columns }: { board: Board; can: Can; today: string; columns: BoardKey[] }) {
  const open = useOpenPopup()
  const [drag, setDrag] = useState<Drag | null>(null)
  const stop = useRef<(() => void) | null>(null)
  useEffect(() => () => stop.current?.(), [])
  const target = (column: BoardKey) => BOARD_COLUMNS[BOARD_COLUMNS.indexOf(column) + 1] ?? PAID

  function press(e: React.PointerEvent<HTMLLIElement>, column: BoardKey, card: BoardCard, step: Step) {
    // Touch scrolls the page; the button on the card does the same there.
    if (e.pointerType === "touch" || e.button !== 0 || (e.target as Element).closest("button")) return
    const el = e.currentTarget
    const to = target(column)
    const from = { x: e.clientX, y: e.clientY }
    let preview: ReturnType<typeof bindDragPreview> | null = null
    let over: string | null = null
    stop.current = bindDrag(el, e.nativeEvent, {
      threshold: dragThreshold,
      cancelOnEscape: true,
      onStart: () => {
        preview = bindDragPreview(el, from)
        preview.el.classList.add("rotate-2", "motion-reduce:rotate-0", "shadow-pop")
        setDrag({ column, card, over: null })
      },
      onMove: ({ x, y }) => {
        preview?.move(x, y)
        const hit = document
          .elementsFromPoint(x, y)
          .map((n) => n.closest<HTMLElement>("[data-drop]")?.dataset.drop)
          .find(Boolean)
        const next = hit === to ? to : null
        if (next !== over) setDrag({ column, card, over: (over = next) })
      },
      onEnd: (_event, canceled) => {
        preview?.remove()
        stop.current = null
        setDrag(null)
        if (!canceled && over) open({ step, stay: true })
      },
    })
  }

  return (
    <div className="grid gap-3">
      <div
        className={cn(
          "grid items-start gap-3 sm:grid-cols-2",
          columns.length === 4 ? "lg:grid-cols-4" : columns.length === 3 ? "lg:grid-cols-3" : "lg:grid-cols-2",
        )}
      >
        {columns.map((key) => {
          const c = COLUMN[key]
          const { total, cards } = board[key]
          const money = board[key].money.filter((m) => m.amountMinor > 0)
          const canDrop = !!drag && target(drag.column) === key
          return (
            <section
              key={key}
              data-drop={key}
              aria-labelledby={`board-${key}`}
              className={cn(
                PHASE[COLUMN_PHASE[key]],
                "relative grid min-w-0 content-start gap-2 rounded-2xl border border-transparent bg-(--phase-soft)/70 p-2.5 transition-colors lg:min-h-80",
                canDrop && "border-dashed border-(color:--phase) bg-(--phase-soft)",
                canDrop && drag.over === key && "ring-2 ring-(--phase)",
                drag && !canDrop && drag.column !== key && "opacity-60",
              )}
            >
              <header className="px-1.5 pt-1 pb-1.5">
                <div className="flex items-center gap-1.5">
                  <PhaseIcon phase={COLUMN_PHASE[key]} />
                  <h2 id={`board-${key}`} className="text-card-title">
                    {c.title}
                  </h2>
                  <span className="ms-auto rounded-full bg-card px-2.5 text-label leading-6 tabular-nums">{formatInt(total)}</span>
                </div>
                <p className="text-body-sm font-medium tabular-nums">
                  {money.length ? (
                    money.map((m) => formatMoney(m.amountMinor / 100, m.currency)).join(" · ")
                  ) : (
                    <span className="font-normal text-muted-foreground">{c.hint}</span>
                  )}
                </p>
              </header>
              {canDrop && (
                <p className="absolute inset-x-2.5 top-18 z-10 rounded-xl border border-dashed border-(color:--phase) bg-card px-3 py-4 text-center text-body-sm font-medium text-(color:--phase) shadow-card">
                  {c.drop}
                </p>
              )}
              {cards.length ? (
                <ul aria-label={c.title} className="grid gap-2 max-sm:[&>li:nth-child(n+4)]:hidden">
                  {cards.map((card) => {
                    const step = cardStep(key, card, can)
                    const dropped = dropStep(key, card, can)
                    return (
                      <li
                        key={card.id}
                        onPointerDown={dropped ? (e) => press(e, key, card, dropped) : undefined}
                        onDragStart={(e) => e.preventDefault()}
                        className={cn(
                          PHASE[COLUMN_PHASE[key]],
                          "relative grid gap-2 rounded-xl border border-s-4 border-border border-s-(--phase) bg-card p-3 shadow-xs transition-shadow select-none hover:shadow-card",
                          dropped && "pointer-fine:cursor-grab",
                          drag?.card.id === card.id && "opacity-40",
                        )}
                      >
                        <div className="min-w-0">
                          <HoverLink
                            href={`${c.record}/${card.id}`}
                            className="block truncate rounded-sm font-semibold outline-none after:absolute after:inset-0 focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            {card.company}
                          </HoverLink>
                          <p className={cn("text-caption text-muted-foreground", key === "quote" ? "line-clamp-2" : "truncate")}>{card.title}</p>
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                          {card.currency && card.amountMinor !== null && (
                            <span className="font-semibold tabular-nums">
                              {card.amountMinor > 0 ? formatMoney(card.amountMinor / 100, card.currency) : "All invoiced"}
                            </span>
                          )}
                          {late(key, card, today) ? (
                            <BdStatus status="Overdue">
                              {DAY[key]} {formatDate(card.day)}
                            </BdStatus>
                          ) : (
                            <span className="text-caption text-muted-foreground">
                              {card.day ? `${DAY[key]} ${formatDate(card.day)}` : key === "collect" ? "" : card.status}
                            </span>
                          )}
                        </div>
                        {step && (
                          <StepButton
                            step={step}
                            stay
                            size="sm"
                            variant="outline"
                            // In the colour of the next column, when that is where it leads.
                            className={cn(
                              "relative z-10 w-full max-sm:h-11",
                              dropped?.kind === step.kind && [PHASE[COLUMN_PHASE[target(key)]], PHASE_BUTTON],
                            )}
                          />
                        )}
                      </li>
                    )
                  })}
                </ul>
              ) : (
                !canDrop && <p className="px-1.5 py-2 text-center text-body-sm lg:py-6 text-muted-foreground">{c.empty}</p>
              )}
              {total > Math.min(cards.length, PHONE_CARDS) && (
                <HoverLink
                  href={c.all}
                  className={cn(
                    total <= cards.length && "sm:hidden",
                    "rounded-xl px-3 py-2 max-sm:py-3.5 text-center text-body-sm font-medium text-primary outline-none hover:bg-card focus-visible:ring-2 focus-visible:ring-ring",
                  )}
                >
                  See all {formatInt(total)}
                </HoverLink>
              )}
            </section>
          )
        })}
      </div>
      {drag?.column === "collect" && (
        <p
          data-drop={PAID}
          className={cn(
            PHASE.done,
            "sticky bottom-[calc(var(--app-tabs-h)+1rem)] z-20 rounded-2xl border-2 border-dashed border-(color:--phase) bg-(--phase-soft) px-4 py-6 text-center font-medium text-(color:--phase) shadow-pop",
            drag.over === PAID && "ring-2 ring-(--phase)",
          )}
        >
          Paid? Let go here to record the payment
        </p>
      )}
    </div>
  )
}
