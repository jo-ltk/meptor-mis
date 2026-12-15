import { textareaClass } from "@/components/ui/control"
import * as React from "react"
import { cn } from "@/lib/utils"

function Textarea({ className, ...props }: React.ComponentProps<"textarea">) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        "flex field-sizing-content", textareaClass,
        className
      )}
      {...props}
    />
  )
}

export { Textarea }
