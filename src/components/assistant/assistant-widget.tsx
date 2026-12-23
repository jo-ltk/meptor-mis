"use client"

/**
 * Floating Meptor AI Assistant: a round button fixed at the bottom-right of every signed-in page that
 * opens a compact chat panel (desktop) or a full-height sheet (mobile). Conversation lives in component
 * memory only. Answers stream from /api/assistant; record cards and links come from the server and
 * are re-checked against the approved route list before rendering.
 */
import { showingLabel } from "@/lib/format"
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react"
import Link from "next/link"
import {
  ArrowRightIcon,
  ArrowUpIcon,
  BookOpenIcon,
  BotIcon,
  MessageCircleIcon,
  RotateCcwIcon,
  SquarePenIcon,
  TriangleAlertIcon,
  XIcon,
} from "lucide-react"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { Badge } from "@/components/ui/badge"
import { Button, buttonVariants } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupTextarea } from "@/components/ui/input-group"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Separator } from "@/components/ui/separator"
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet"
import { Skeleton } from "@/components/ui/skeleton"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { useIsMobile } from "@/hooks/use-mobile"
import type { ClientProfile } from "@/lib/client-profile"
import { answerFromKnowledge, formatKnowledgeAnswer, knowledgeVisible, linksForRole } from "@/lib/assistant/knowledge"
import { isApprovedHref } from "@/lib/assistant/links"
import type { Role } from "@/lib/permissions"
import {
  MAX_HISTORY_CHARS,
  MAX_HISTORY_MESSAGES,
  MAX_QUESTION_CHARS,
  StreamEventSchema,
  type AssistantLink,
  type RecordCard,
} from "@/lib/assistant/schema"
import { cn } from "@/lib/utils"
import { ChatMarkdown } from "./chat-markdown"

type UiMessage = {
  id: string
  role: "user" | "assistant"
  content: string
  status: "streaming" | "done" | "error"
  records?: RecordCard[]
  links?: AssistantLink[]
  total?: number
  /** OpenRouter model that answered (technical detail). */
  model?: string
  /** Title of the help-guide entry the answer came from (no AI model involved). */
  guide?: string
  notices?: string[]
  error?: string
  retryable?: boolean
}

const SUGGESTIONS = [
  { label: "Find a candidate", prompt: "Find candidate " },
  { label: "Find an employer", prompt: "Find employer " },
  { label: "Find an invoice", prompt: "Show invoice " },
  { label: "This month's recruitment performance", prompt: "Show this month's recruitment performance." },
  { label: "Show collected income", prompt: "Show this month's collected income." },
  { label: "Open Weekly MIS", prompt: "Show me the weekly MIS report." },
  { label: "How do I import Excel?", prompt: "How do I import an Excel file?" },
]

let seq = 0
const uid = () => `m${Date.now().toString(36)}${(seq++).toString(36)}`

export function AssistantWidget({ userName, role, profile = "full" }: { userName: string; role?: Role; profile?: ClientProfile }) {
  const isMobile = useIsMobile()
  const [open, setOpen] = useState(false)
  const [messages, setMessages] = useState<UiMessage[]>([])
  const [input, setInput] = useState("")
  const [busy, setBusy] = useState(false)
  const abortRef = useRef<AbortController | null>(null)
  const inputRef = useRef<HTMLTextAreaElement | null>(null)

  const patch = (id: string, fn: (m: UiMessage) => UiMessage) => setMessages((list) => list.map((m) => (m.id === id ? fn(m) : m)))

  async function send(text: string, base: UiMessage[] = messages) {
    const question = text.trim().slice(0, MAX_QUESTION_CHARS)
    if (!question || busy) return
    const user: UiMessage = { id: uid(), role: "user", content: question, status: "done" }
    const reply: UiMessage = { id: uid(), role: "assistant", content: "", status: "streaming" }
    const history = [...base.filter((m) => m.status === "done" && m.content.trim()), user]
      .slice(-MAX_HISTORY_MESSAGES)
      .map((m) => ({ role: m.role, content: m.content.slice(0, MAX_HISTORY_CHARS) }))
    // The history sent must start with a question; drop a leading assistant reply.
    while (history.length > 1 && history[0].role !== "user") history.shift()
    setMessages([...base, user, reply])
    setInput("")
    setBusy(true)
    const ctrl = new AbortController()
    abortRef.current = ctrl
    // Never spin forever on a hung request: the server time-boxes its provider calls well inside
    // this, so hitting it means the connection/server is stuck and the user should get a retry.
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      ctrl.abort()
    }, 30_000) // all model calls (10s) and the reads must fit inside this
    try {
      const res = await fetch("/api/assistant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: history }),
        signal: ctrl.signal,
      })
      if (!res.ok || !res.body) {
        if (res.status >= 500 && answerOffline(reply.id, question, history)) return
        const err = (await res.json().catch(() => null)) as { error?: string } | null
        const message =
          res.status === 401 || res.status === 403
            ? "Your session has ended or you don't have access. Please sign in again."
            : (err?.error ?? "The assistant is not available right now.")
        patch(reply.id, (m) => ({ ...m, status: "error", error: message, retryable: res.status !== 403 && res.status !== 401 }))
        return
      }
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
      let buffer = ""
      let finished = false
      while (!finished) {
        const { value, done } = await reader.read()
        if (done) break
        buffer += value
        let nl: number
        while ((nl = buffer.indexOf("\n")) >= 0) {
          const line = buffer.slice(0, nl)
          buffer = buffer.slice(nl + 1)
          if (!line.trim()) continue
          let parsedJson: unknown
          try {
            parsedJson = JSON.parse(line)
          } catch {
            continue
          }
          const ev = StreamEventSchema.safeParse(parsedJson)
          if (!ev.success) continue
          const e = ev.data
          if (e.t === "meta") patch(reply.id, (m) => ({ ...m, records: e.records, links: e.links, total: e.total }))
          else if (e.t === "delta") patch(reply.id, (m) => ({ ...m, content: m.content + e.text }))
          else if (e.t === "model") patch(reply.id, (m) => ({ ...m, model: e.model }))
          else if (e.t === "source") patch(reply.id, (m) => ({ ...m, guide: e.title }))
          else if (e.t === "notice") patch(reply.id, (m) => ({ ...m, notices: [...(m.notices ?? []), e.message] }))
          else if (e.t === "error") {
            patch(reply.id, (m) => ({ ...m, status: "error", error: e.message, retryable: e.retryable }))
            finished = true
          } else if (e.t === "done") {
            patch(reply.id, (m) => ({ ...m, status: "done" }))
            finished = true
          }
        }
      }
      patch(reply.id, (m) =>
        m.status === "streaming"
          ? m.content
            ? { ...m, status: "done" }
            : { ...m, status: "error", error: "The answer was interrupted.", retryable: true }
          : m,
      )
    } catch {
      if (ctrl.signal.aborted && !timedOut) return
      if (answerOffline(reply.id, question, history)) return
      patch(reply.id, (m) => ({
        ...m,
        status: "error",
        error: timedOut
          ? "The assistant took too long to answer. Please try again."
          : "Couldn't reach the assistant. Check your connection and try again.",
        retryable: true,
      }))
    } finally {
      clearTimeout(timer)
      if (abortRef.current === ctrl) {
        abortRef.current = null
        setBusy(false)
      }
    }
  }

  /** The server can't be reached: answer from the built-in help guide in the browser, if it covers the question. */
  function answerOffline(replyId: string, question: string, history: { role: string; content: string }[]) {
    const previous = history.slice(0, -1).findLast((m) => m.role === "user")?.content
    const hit = answerFromKnowledge(question, previous)
    if (!hit || !knowledgeVisible(hit.entry, profile)) return false
    patch(replyId, (m) => ({
      ...m,
      status: "done",
      content: formatKnowledgeAnswer(hit, role),
      guide: hit.entry.title,
      links: linksForRole(hit.entry.links, role, profile),
      notices: ["You appear to be offline, so this answer comes from the built-in help guide. Live MIS data needs a connection."],
    }))
    return true
  }

  function retry(failedId: string) {
    const i = messages.findIndex((m) => m.id === failedId)
    const question = messages[i - 1]
    if (i < 1 || question?.role !== "user") return
    void send(question.content, messages.slice(0, i - 1))
  }

  function newConversation() {
    abortRef.current?.abort()
    abortRef.current = null
    setBusy(false)
    setMessages([])
    setInput("")
    inputRef.current?.focus()
  }

  function pickSuggestion(prompt: string) {
    if (prompt.endsWith(" ")) {
      // "Find a candidate…" needs a name: put the prompt in the box for the user to finish.
      setInput(prompt)
      requestAnimationFrame(() => {
        const el = inputRef.current
        if (el) {
          el.focus()
          el.setSelectionRange(prompt.length, prompt.length)
        }
      })
    } else void send(prompt)
  }

  const panel = (
    <ChatPanel
      userName={userName}
      profile={profile}
      messages={messages}
      input={input}
      busy={busy}
      inputRef={inputRef}
      onInput={setInput}
      onSend={() => void send(input)}
      onRetry={retry}
      onNew={newConversation}
      onClose={() => setOpen(false)}
      onSuggestion={pickSuggestion}
      onNavigate={() => setOpen(false)}
    />
  )

  return (
    <>
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              type="button"
              aria-label={open ? "Close Meptor AI Assistant" : "Open Meptor AI Assistant"}
              aria-expanded={open}
              data-testid="assistant-button"
              onClick={() => setOpen((o) => !o)}
              className={cn(
                "fixed right-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-40 size-11 rounded-full ring-2 ring-background sm:right-5 sm:bottom-5 sm:size-14 bg-primary p-0 text-primary-foreground shadow-lg shadow-primary/25 transition-transform hover:scale-105 hover:bg-primary-strong print:hidden md:right-6 md:bottom-6",
                open && isMobile && "hidden",
              )}
            />
          }
        >
          {open ? <XIcon className="size-6" /> : <MessageCircleIcon className="size-6" />}
        </TooltipTrigger>
        <TooltipContent side="left">{open ? "Close assistant" : "Ask Meptor AI Assistant"}</TooltipContent>
      </Tooltip>

      {isMobile ? (
        <Sheet open={open} onOpenChange={setOpen}>
          <SheetContent
            side="bottom"
            showCloseButton={false}
            className="h-dvh gap-0 p-0 data-[side=bottom]:h-dvh"
            aria-describedby={undefined}
          >
            <SheetTitle className="sr-only">Meptor AI Assistant</SheetTitle>
            {panel}
          </SheetContent>
        </Sheet>
      ) : (
        open && (
          <Card
            role="dialog"
            aria-label="Meptor AI Assistant"
            data-testid="assistant-panel"
            onKeyDown={(e) => e.key === "Escape" && setOpen(false)}
            className="fixed inset-x-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-50 flex h-[min(620px,calc(100dvh-6rem))] w-auto flex-col gap-0 overflow-hidden p-0 shadow-pop print:hidden sm:inset-x-auto sm:right-6 sm:bottom-24 sm:h-[min(620px,calc(100dvh-8rem))] sm:w-[400px] sm:max-w-[calc(100vw-3rem)]"
          >
            {panel}
          </Card>
        )
      )}
    </>
  )
}

type PanelProps = {
  userName: string
  profile: ClientProfile
  messages: UiMessage[]
  input: string
  busy: boolean
  inputRef: React.RefObject<HTMLTextAreaElement | null>
  onInput: (v: string) => void
  onSend: () => void
  onRetry: (id: string) => void
  onNew: () => void
  onClose: () => void
  onSuggestion: (prompt: string) => void
  onNavigate: () => void
}

function ChatPanel({ inputRef, ...p }: PanelProps) {
  const endRef = useRef<HTMLDivElement | null>(null)
  const last = p.messages.at(-1)
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" })
  }, [p.messages.length, last?.content, last?.records])

  const submit = (e: FormEvent) => {
    e.preventDefault()
    p.onSend()
  }
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      p.onSend()
    }
  }
  const initials = p.userName
    .split(/\s+/)
    .map((w) => w[0])
    .join("")
    .slice(0, 2)
    .toUpperCase()

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex items-center gap-3 px-4 py-3">
        <Avatar size="lg">
          <AvatarFallback className="bg-primary text-primary-foreground">
            <BotIcon className="size-5" />
          </AvatarFallback>
        </Avatar>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h2 className="truncate text-sm font-semibold">Meptor AI Assistant</h2>
            <Badge variant="secondary" className="gap-1.5">
              <span className="size-1.5 rounded-full bg-primary" aria-hidden />
              {p.busy ? "Thinking…" : "Ask me"}
            </Badge>
          </div>
          <p className="truncate text-xs text-muted-foreground">Ask anything about your MIS data.</p>
        </div>
        <Tooltip>
          <TooltipTrigger
            render={<Button variant="ghost" size="icon-sm" aria-label="New conversation" onClick={p.onNew} disabled={!p.messages.length} />}
          >
            <SquarePenIcon />
          </TooltipTrigger>
          <TooltipContent>New conversation</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Close assistant" onClick={p.onClose} />}>
            <XIcon />
          </TooltipTrigger>
          <TooltipContent>Close</TooltipContent>
        </Tooltip>
      </header>
      <Separator />

      <ScrollArea className="min-h-0 flex-1">
        <div className="space-y-4 p-4 text-sm" aria-live="polite">
          {!p.messages.length ? (
            <div className="space-y-4 pt-2">
              <div className="space-y-1">
                <p className="font-medium">Hello{p.userName ? `, ${p.userName.split(" ")[0]}` : ""}.</p>
                <p className="text-muted-foreground">
                  I can look up candidates, employers and HR service enquiries by name
                  {p.profile !== "recruitment" ? ", and BD quotations, work orders, invoices and payments by number or company" : ""}. I can also
                  summarise recruitment, income and the Weekly / Monthly MIS,
                  and explain step by step how to do anything in Meptor MIS. I only read data – I never change it.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {SUGGESTIONS.filter((s) => p.profile !== "recruitment" || !s.prompt.startsWith("Show invoice")).map((s) => (
                  <Button
                    key={s.label}
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-auto py-1.5 whitespace-normal"
                    onClick={() => p.onSuggestion(s.prompt)}
                  >
                    {s.label}
                  </Button>
                ))}
              </div>
            </div>
          ) : (
            p.messages.map((m) =>
              m.role === "user" ? (
                <div key={m.id} className="flex justify-end gap-2">
                  <div className="max-w-[85%] rounded-2xl rounded-br-sm bg-primary px-3 py-2 break-words whitespace-pre-wrap text-primary-foreground">
                    {m.content}
                  </div>
                  <Avatar size="sm" className="mt-0.5">
                    <AvatarFallback>{initials || "U"}</AvatarFallback>
                  </Avatar>
                </div>
              ) : (
                <AssistantMessage key={m.id} m={m} onRetry={p.onRetry} onNavigate={p.onNavigate} />
              ),
            )
          )}
          <div ref={endRef} />
        </div>
      </ScrollArea>

      <Separator />
      <form onSubmit={submit} className="p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        <InputGroup>
          <InputGroupTextarea
            ref={inputRef}
            autoFocus
            rows={1}
            value={p.input}
            maxLength={MAX_QUESTION_CHARS}
            onChange={(e) => p.onInput(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder="Ask about data, or “How do I…?”"
            aria-label="Message the Meptor AI Assistant"
            className="max-h-32 min-h-10 text-sm"
          />
          <InputGroupAddon align="inline-end">
            <InputGroupButton
              type="submit"
              variant="default"
              size="icon-sm"
              className="rounded-full"
              aria-label="Send message"
              disabled={p.busy || !p.input.trim()}
            >
              <ArrowUpIcon />
            </InputGroupButton>
          </InputGroupAddon>
        </InputGroup>
        <p className="mt-1.5 text-center text-[11px] text-muted-foreground">AI answers can be wrong – open the linked record to confirm.</p>
      </form>
    </div>
  )
}

function AssistantMessage({ m, onRetry, onNavigate }: { m: UiMessage; onRetry: (id: string) => void; onNavigate: () => void }) {
  const records = (m.records ?? []).filter((r) => isApprovedHref(r.link.href))
  const links = (m.links ?? []).filter((l) => isApprovedHref(l.href))
  const waiting = m.status === "streaming" && !m.content
  return (
    <div className="flex gap-2" data-testid="assistant-message">
      <Avatar size="sm" className="mt-0.5">
        <AvatarFallback className="bg-primary text-primary-foreground">
          <BotIcon className="size-3.5" />
        </AvatarFallback>
      </Avatar>
      <div className="min-w-0 flex-1 space-y-3">
        {waiting ? (
          <div className="space-y-2 pt-1" aria-label="Assistant is thinking">
            <Skeleton className="h-3.5 w-4/5" />
            <Skeleton className="h-3.5 w-3/5" />
            <Skeleton className="h-3.5 w-2/5" />
          </div>
        ) : (
          m.content && (
            <div className="rounded-2xl rounded-tl-sm bg-muted px-3 py-2">
              <ChatMarkdown text={m.content} />
              {m.status === "streaming" && (
                <span className="ml-0.5 inline-block h-3.5 w-1.5 animate-pulse rounded-sm bg-primary align-text-bottom" aria-hidden />
              )}
            </div>
          )
        )}
        {m.guide && m.status !== "streaming" && (
          <span
            data-testid="assistant-guide"
            className="-mt-2 inline-flex max-w-full items-center gap-1 text-[11px] text-muted-foreground/80"
          >
            <BookOpenIcon className="size-3 shrink-0" aria-hidden />
            <span className="truncate">Meptor help guide · {m.guide}</span>
          </span>
        )}

        {records.length > 0 && (
          <div className="space-y-2">
            {m.total !== undefined && m.total > records.length && (
              <p className="text-xs text-muted-foreground">
                {`${showingLabel(records.length, m.total, "records")}.`}
              </p>
            )}
            {records.map((r) => (
              <Card key={`${r.kind}-${r.id}`} size="sm" className="gap-2 p-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate font-semibold">{r.title}</div>
                    {r.subtitle && <div className="truncate text-xs text-muted-foreground">{r.subtitle}</div>}
                  </div>
                  {r.status && <Badge variant={r.status.tone}>{r.status.label}</Badge>}
                </div>
                {r.fields.length > 0 && (
                  <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs">
                    {r.fields.map((f) => (
                      <div key={f.label} className="contents">
                        <dt className="text-muted-foreground">{f.label}</dt>
                        <dd className="min-w-0 truncate">{f.value}</dd>
                      </div>
                    ))}
                  </dl>
                )}
                <Link
                  href={r.link.href}
                  onClick={onNavigate}
                  className="inline-flex items-center gap-1 text-xs font-medium text-primary underline-offset-4 hover:underline"
                >
                  {r.link.label}
                  <ArrowRightIcon className="size-3.5" />
                </Link>
              </Card>
            ))}
          </div>
        )}

        {links.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {links.map((l) => (
              <Link key={l.href} href={l.href} onClick={onNavigate} className={buttonVariants({ variant: "outline", size: "xs" })}>
                {l.label}
                <ArrowRightIcon data-icon="inline-end" />
              </Link>
            ))}
          </div>
        )}

        {m.notices?.map((n, i) => (
          <p key={i} className="flex gap-1.5 rounded-lg bg-warning-soft px-3 py-2 text-xs text-warning">
            <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0" />
            {n}
          </p>
        ))}

        {m.status === "error" && (
          <div className="space-y-2 rounded-lg bg-destructive-soft px-3 py-2 text-xs text-destructive" role="alert">
            <p className="flex gap-1.5">
              <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0" />
              {m.error}
            </p>
            {m.retryable && (
              <Button type="button" variant="outline" size="xs" onClick={() => onRetry(m.id)}>
                <RotateCcwIcon />
                Retry
              </Button>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
