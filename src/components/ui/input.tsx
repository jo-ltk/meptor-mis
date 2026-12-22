import { controlClass } from "@/components/ui/control"
import * as React from "react"
import { Input as InputPrimitive } from "@base-ui/react/input"
import { useAdoptTypedValue } from "@/components/form/adopt-typed-value"
import { cn } from "@/lib/utils"

function Input({ className, type, ref, ...props }: React.ComponentProps<"input">) {
  const own = React.useRef<HTMLInputElement>(null)
  React.useImperativeHandle(ref, () => own.current as HTMLInputElement, [])
  useAdoptTypedValue(own, type === "file" ? undefined : props.value)
  return (
    <InputPrimitive
      ref={own}
      type={type}
      data-slot="input"
      className={cn(
        "file:inline-flex file:h-6 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground",
        controlClass,
        className,
      )}
      {...props}
    />
  )
}

export { Input }
