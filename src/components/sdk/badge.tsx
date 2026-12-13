import { cn } from "@/lib/utils"

const VARIANT = {
  default: "bg-primary text-primary-foreground",
  secondary: "bg-secondary text-secondary-foreground",
  outline: "border-border text-foreground",
  success: "bg-success-soft text-success",
  warning: "bg-warning-soft text-warning",
  destructive: "bg-destructive-soft text-destructive",
  muted: "bg-muted text-muted-foreground",
} as const

export type BadgeVariant = keyof typeof VARIANT

/** Status / count pill on plain HTML. Server-safe. */
export function Badge({ variant = "secondary", className, ...props }: React.ComponentProps<"span"> & { variant?: BadgeVariant }) {
  return (
    <span
      className={cn(
        "inline-flex h-[22px] w-fit shrink-0 items-center justify-center gap-1 overflow-hidden rounded-full border border-transparent px-2 text-xs font-medium whitespace-nowrap tabular-nums [&>svg]:size-3",
        VARIANT[variant],
        className
      )}
      {...props}
    />
  )
}
