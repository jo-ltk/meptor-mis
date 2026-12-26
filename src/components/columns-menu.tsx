"use client"

import type { Column } from "@tanstack/react-table"
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import type { Reached } from "@/components/ui/on-reach"
import { useOpen } from "@/lib/use-open"
import type { Columns } from "./data-table"

function metaLabel<T>(c: Column<T, unknown>) {
  const m = c.columnDef.meta
  return typeof m === "object" && m && "label" in m ? String(m.label) : c.id
}

/** The table's "View" menu, loaded when its button is reached. */
export default function ColumnsMenu({ columns, shown, trigger, startOpen }: Reached & Columns) {
  return (
    <DropdownMenu {...useOpen(undefined, startOpen)}>
      <DropdownMenuTrigger {...trigger} />
      <DropdownMenuContent align="end" className="min-w-48">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Show columns</DropdownMenuLabel>
          {columns.map((c, i) => (
            <DropdownMenuCheckboxItem
              key={c.id}
              value={c.id}
              closeOnSelect={false}
              checked={shown[i]}
              onCheckedChange={(v) => c.toggleVisibility(!!v)}
            >
              {metaLabel(c)}
            </DropdownMenuCheckboxItem>
          ))}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
