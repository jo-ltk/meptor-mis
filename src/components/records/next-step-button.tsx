import { Button } from "@ui-sdk/react/button"
import { ArrowRightIcon } from "lucide-react"
import { buttonVariants } from "@/components/ui/button"
import { cn } from "@/lib/utils"

/** The one thing to do now with a record, the same on every list. Quiet when there is only something to wait for. */
export function NextStepButton({
  text,
  name,
  waiting,
  late,
  disabled,
  onClick,
  className,
}: {
  text: string
  /** Whose step it is, for a screen reader. */
  name: string
  waiting?: boolean
  late?: boolean
  disabled?: boolean
  onClick: () => void
  className?: string
}) {
  return (
    <Button
      aria-label={`${text}: ${name}`}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        buttonVariants({ size: "sm", variant: waiting ? "ghost" : "outline" }),
        "relative z-10 h-auto min-h-8 max-w-full sm:h-auto justify-between rounded-2xl py-1 text-left whitespace-normal",
        waiting && "border-0 px-0 font-normal text-muted-foreground hover:bg-transparent hover:underline",
        late && "text-destructive",
        className,
      )}
    >
      <span className="line-clamp-2 [overflow-wrap:anywhere]">{text}</span>
      {!waiting && <ArrowRightIcon />}
    </Button>
  )
}
