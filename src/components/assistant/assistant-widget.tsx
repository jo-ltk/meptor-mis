"use client"

import { lazy, Suspense, useState } from "react"
import { MessageCircleIcon, XIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { useIsMobile } from "@/hooks/use-mobile"
import type { ClientProfile } from "@/lib/client-profile"
import { cn } from "@/lib/utils"

const load = () => import("./assistant-chat")
const AssistantChat = lazy(() => load().then((m) => ({ default: m.AssistantChat })))

/** The round assistant button of every signed-in page. The chat itself is only downloaded when someone goes to open it. */
export function AssistantWidget({ userName, profile }: { userName: string; profile?: ClientProfile }) {
  const isMobile = useIsMobile()
  const [open, setOpen] = useState(false)
  // Stays mounted once used: the conversation lives in it.
  const [used, setUsed] = useState(false)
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
              onPointerEnter={() => void load()}
              onFocus={() => void load()}
              onClick={() => {
                setUsed(true)
                setOpen((o) => !o)
              }}
              className={cn(
                "fixed right-2 bottom-[max(0.5rem,env(safe-area-inset-bottom))] z-40 size-11 rounded-full sm:size-10 ring-2 ring-background bg-primary p-0 text-primary-foreground shadow-lg shadow-primary/25 transition-transform hover:scale-105 hover:bg-primary-strong print:hidden",
                open && isMobile && "hidden",
              )}
            />
          }
        >
          {open ? <XIcon className="size-5" /> : <MessageCircleIcon className="size-5" />}
        </TooltipTrigger>
        <TooltipContent side="left">{open ? "Close assistant" : "Ask Meptor AI Assistant"}</TooltipContent>
      </Tooltip>
      {used && (
        <Suspense fallback={null}>
          <AssistantChat open={open} setOpen={setOpen} userName={userName} profile={profile} />
        </Suspense>
      )}
    </>
  )
}
