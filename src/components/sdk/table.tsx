import { cn } from "@/lib/utils"

/**
 * Plain-HTML data table with Meptor tokens. Wide tables scroll inside their own container so the page never
 * scrolls sideways. Server-safe. `numeric` right-aligns figures.
 */
/** `framed` puts the table on a white card (border, radius, soft shadow) so it stands out from the page ground; leave it off inside an existing card. */
export function Table({ className, containerClassName, framed, ...props }: React.ComponentProps<"table"> & { containerClassName?: string; framed?: boolean }) {
  return (
    <div className={cn("relative w-full overflow-x-auto", framed && "rounded-md border border-border bg-card p-1 shadow-sm [&_th:first-child]:rounded-l-sm [&_th:last-child]:rounded-r-sm", containerClassName)}>
      <table className={cn("w-full caption-bottom text-sm", className)} {...props} />
    </div>
  )
}

export function THead({ className, ...props }: React.ComponentProps<"thead">) {
  return <thead className={cn("[&_tr]:border-0 [&_tr]:bg-table-head [&_tr]:hover:bg-table-head", className)} {...props} />
}

export function TBody({ className, ...props }: React.ComponentProps<"tbody">) {
  return <tbody className={cn("[&_tr:last-child]:border-0", className)} {...props} />
}

export function Tr({ className, ...props }: React.ComponentProps<"tr">) {
  return <tr className={cn("border-b border-row-border transition-colors duration-150 hover:bg-row-hover", className)} {...props} />
}

export function Th({ className, numeric, ...props }: React.ComponentProps<"th"> & { numeric?: boolean }) {
  return (
    <th
      scope="col"
      className={cn(
        "h-10 px-2 text-left align-middle sm:px-4 text-xs font-medium tracking-[0.01em] whitespace-nowrap text-table-head-foreground first:rounded-l-md last:rounded-r-md",
        numeric && "text-right",
        className
      )}
      {...props}
    />
  )
}

export function Td({ className, numeric, ...props }: React.ComponentProps<"td"> & { numeric?: boolean }) {
  return <td className={cn("h-10 px-2 py-2 align-middle sm:h-11 sm:px-4 sm:py-2.5 whitespace-nowrap tabular-nums", numeric && "text-right", className)} {...props} />
}
