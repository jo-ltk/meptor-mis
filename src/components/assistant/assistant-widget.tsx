"use client"

import { useEffect, useState } from "react"
import { MessageCircleIcon, XIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { loadOnOpen } from "@/components/ui/on-reach"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { useIsMobile } from "@/hooks/use-mobile"
import type { ClientProfile } from "@/lib/client-profile"
import { cn } from "@/lib/utils"

const load = () => import("./assistant-chat")
const AssistantChat = loadOnOpen(load, (m) => m.AssistantChat)

/** The round assistant button of every signed-in page. The chat itself is only downloaded when someone goes to open it. */
export function AssistantWidget({ userName, profile }: { userName: string; profile?: ClientProfile }) {
  const isMobile = useIsMobile()
  const [open, setOpen] = useState(false)
  // Stays mounted once used: the conversation lives in it.
  const [used, setUsed] = useState(false)
  // Phones open it from the menu (app-sidebar.tsx).
  useEffect(() => {
    const start = () => {
      setUsed(true)
      setOpen(true)
    }
    document.documentElement.setAttribute("data-assistant", "")
    window.addEventListener("meptor:assistant", start)
    return () => {
      document.documentElement.removeAttribute("data-assistant")
      window.removeEventListener("meptor:assistant", start)
    }
  }, [])
  return (
    <>
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              type="button"
              variant="outline"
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
                "fixed right-2 bottom-[max(0.5rem,env(safe-area-inset-bottom))] z-40 rounded-full border-border bg-popover p-0 text-primary-ink shadow-pop max-sm:hidden sm:size-11 print:hidden",
                open && isMobile && "hidden",
              )}
            />
          }
        >
          {open ? <XIcon className="size-5" /> : <MessageCircleIcon className="size-5" />}
        </TooltipTrigger>
        <TooltipContent side="left">{open ? "Close assistant" : "Ask Meptor AI Assistant"}</TooltipContent>
      </Tooltip>
      {used && <AssistantChat open={open} setOpen={setOpen} userName={userName} profile={profile} />}
    </>
  )
}
