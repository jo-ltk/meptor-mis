"use client"

/** shadcn Data Table pattern (TanStack Table v8): sorting, search, facets, column visibility, pagination. */
import { useEffect, useMemo, useState } from "react"
import {
  flexRender,
  getCoreRowModel,
  getFilteredRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useReactTable,
  type Column,
  type ColumnDef,
  type ColumnFiltersState,
  type FilterFn,
  type PaginationState,
  type SortingState,
  type VisibilityState,
} from "@tanstack/react-table"
import { ArrowDownIcon, ArrowUpDownIcon, ArrowUpIcon, Columns3Icon, SearchXIcon } from "lucide-react"
import { EmptyState } from "@/components/empty-state"
import { FacetFilter, FilterToolbar, ToolbarSearch, type FacetOption } from "@/components/filter-toolbar"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { useIsMobile } from "@/hooks/use-mobile"
import { formatInt, pageLabel } from "@/lib/format"
import { cn } from "@/lib/utils"

export function SortHeader<T>({ column, title, className }: { column: Column<T, unknown>; title: string; className?: string }) {
  const s = column.getIsSorted()
  return (
    <Button
      variant="ghost"
      size="xs"
      className={cn(
        "-ml-2.5 h-7 gap-1 px-2.5 text-xs font-medium text-muted-foreground hover:bg-background/70 hover:text-foreground",
        s && "text-foreground",
        className,
      )}
      onClick={() => column.toggleSorting(s === "asc")}
      aria-label={`Sort by ${title}${s ? (s === "asc" ? ", sorted ascending" : ", sorted descending") : ""}`}
    >
      {title}
      {s === "asc" ? <ArrowUpIcon /> : s === "desc" ? <ArrowDownIcon /> : <ArrowUpDownIcon className="opacity-50" />}
    </Button>
  )
}

export type TableFacet = {
  /** Column id (accessorKey) to filter on. */
  columnId: string
  title: string
  /** Defaults to the distinct values found in the data, with counts. */
  options?: FacetOption[]
}

const inSelection: FilterFn<unknown> = (row, id, value: string[]) => !value?.length || value.includes(String(row.getValue(id) ?? ""))

function metaLabel<T>(c: Column<T, unknown>) {
  const m = c.columnDef.meta
  return typeof m === "object" && m && "label" in m ? String(m.label) : c.id
}

/** `meta: { pinned: true }`: the column stays at the right edge while the rest of a wide table scrolls under it (row buttons). */
const PINNED = "sticky right-0 z-10 bg-card shadow-[-8px_0_8px_-8px_rgb(0_0_0/0.15)]"
function pinned<T>(c: Column<T, unknown>) {
  const m = c.columnDef.meta
  return typeof m === "object" && m && "pinned" in m && m.pinned ? PINNED : undefined
}

export function DataTable<T>({
  columns,
  data,
  searchPlaceholder = "Search…",
  pageSize = 20,
  toolbar,
  emptyMessage = "No records.",
  initialSorting = [],
  initialHidden = {},
  facets = [],
  mobileHidden = [],
  mobileRow,
  action,
  initialSearch = "",
  rowAccent,
  showCount = true,
  onFilteredCount,
}: {
  columns: ColumnDef<T, unknown>[]
  data: T[]
  searchPlaceholder?: string | null
  pageSize?: number
  /** Extra toolbar controls (shown after the facets). */
  toolbar?: React.ReactNode
  emptyMessage?: string
  initialSorting?: SortingState
  initialHidden?: VisibilityState
  /** Faceted filters over the loaded rows. */
  facets?: TableFacet[]
  /** Column ids hidden below 768px (keep identifier + status + value visible). */
  mobileHidden?: string[]
  /** Optional phone layout (< 768px): render each row as a compact card instead of table cells. */
  mobileRow?: (row: T) => React.ReactNode
  /** Optional class for the first cell of a row (e.g. a coloured left strip for overdue rows). */
  rowAccent?: (row: T) => string | undefined
  /** One primary action, right of the toolbar. */
  action?: React.ReactNode
  /** Starting text for the search box (e.g. from a `?q=` link). */
  initialSearch?: string
  /**
   * false when the rows are one server page with its own pager ("Showing 1–50 of 163"): the table then shows no second,
   * contradicting count unless a facet filter narrows the page.
   */
  showCount?: boolean
  /** Told how many rows match the search and filters, for a count shown outside the table. Pass a stable function. */
  onFilteredCount?: (count: number) => void
}) {
  const [sorting, setSorting] = useState<SortingState>(initialSorting)
  const [globalFilter, setGlobalFilter] = useState(initialSearch)
  const [visibility, setVisibility] = useState<VisibilityState>(initialHidden)
  const [columnFilters, setColumnFilters] = useState<ColumnFiltersState>([])
  // Controlled pagination: a data refresh (archiving/restoring a row) keeps the page the user is on
  // instead of bouncing to page 1, and the clamp below steps back one page when the last row of the
  // last page leaves, instead of showing an empty page with "41-40 of 40".
  const [pagination, setPagination] = useState<PaginationState>({ pageIndex: 0, pageSize })
  const resetPage = () => setPagination((p) => (p.pageIndex === 0 ? p : { ...p, pageIndex: 0 }))
  const isMobile = useIsMobile()

  const facetIds = facets.map((f) => f.columnId).join("|")
  const cols = useMemo(() => {
    if (!facetIds) return columns
    const ids = new Set(facetIds.split("|"))
    return columns.map((c) => {
      const id = (c.id ?? ("accessorKey" in c ? String(c.accessorKey) : "")) as string
      return ids.has(id) ? ({ ...c, filterFn: inSelection as FilterFn<T> } as ColumnDef<T, unknown>) : c
    })
  }, [columns, facetIds])

  const effectiveVisibility = useMemo(
    () => (isMobile && mobileHidden.length ? { ...visibility, ...Object.fromEntries(mobileHidden.map((id) => [id, false])) } : visibility),
    [isMobile, mobileHidden, visibility],
  )

  // eslint-disable-next-line react-hooks/incompatible-library -- TanStack Table is the documented shadcn Data Table base
  const table = useReactTable({
    data,
    columns: cols,
    state: { sorting, globalFilter, columnVisibility: effectiveVisibility, columnFilters, pagination },
    onSortingChange: setSorting,
    onGlobalFilterChange: setGlobalFilter,
    onColumnVisibilityChange: setVisibility,
    onColumnFiltersChange: setColumnFilters,
    onPaginationChange: setPagination,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
  })

  const facetOptions = useMemo(() => {
    const out: Record<string, FacetOption[]> = {}
    for (const f of facets) {
      if (f.options) {
        out[f.columnId] = f.options
        continue
      }
      const counts = new Map<string, number>()
      for (const r of data as Record<string, unknown>[]) {
        const v = r[f.columnId]
        if (v === null || v === undefined || v === "") continue
        counts.set(String(v), (counts.get(String(v)) ?? 0) + 1)
      }
      out[f.columnId] = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([value, count]) => ({ value, label: value, count }))
    }
    return out
  }, [facets, data])

  const filtered = table.getFilteredRowModel().rows.length
  useEffect(() => onFilteredCount?.(filtered), [filtered, onFilteredCount])
  const { pageIndex, pageSize: size } = table.getState().pagination
  const lastPage = Math.max(0, Math.ceil(filtered / size) - 1)
  // Clamp during render, not in an effect: when a filter outside the table (or a refresh) shrinks the data
  // below the current page, an effect left one painted frame of an empty table labelled e.g. "101–50 of 50"
  // before stepping back. Adjusting state while rendering re-renders before paint with the clamped page.
  if (pageIndex > lastPage) setPagination((p) => (p.pageIndex === lastPage ? p : { ...p, pageIndex: lastPage }))
  const effectivePage = Math.min(pageIndex, lastPage)
  const rows = table.getSortedRowModel().rows.slice(effectivePage * size, effectivePage * size + size)
  const activeFacets = columnFilters.filter((f) => Array.isArray(f.value) && f.value.length).length
  const filtering = activeFacets > 0 || globalFilter !== ""
  const resetFilters = () => {
    setColumnFilters([])
    setGlobalFilter("")
    resetPage()
  }
  const hideable = table.getAllColumns().filter((c) => c.getCanHide())
  const from = filtered ? effectivePage * size + 1 : 0
  const to = Math.min(filtered, (effectivePage + 1) * size)

  return (
    <div className="flex min-w-0 flex-col gap-4 [&>*]:min-w-0">
      {/* One control height (h-9) across search, facets, View and the action, phone and laptop. */}
      <div className="min-w-0 [&_button]:h-9">
        <FilterToolbar
          search={
            searchPlaceholder !== null ? (
              <ToolbarSearch
                value={globalFilter}
                onChange={(v) => {
                  setGlobalFilter(v)
                  resetPage()
                }}
                placeholder={searchPlaceholder}
              />
            ) : undefined
          }
          activeCount={activeFacets}
          onReset={resetFilters}
          view={
            hideable.length > 0 && (
              <DropdownMenu>
                <DropdownMenuTrigger render={<Button variant="outline" size="sm" />}>
                  <Columns3Icon />
                  View
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="min-w-48">
                  <DropdownMenuGroup>
                    <DropdownMenuLabel>Show columns</DropdownMenuLabel>
                    {hideable.map((c) => (
                      <DropdownMenuCheckboxItem key={c.id} checked={c.getIsVisible()} onCheckedChange={(v) => c.toggleVisibility(!!v)}>
                        {metaLabel(c)}
                      </DropdownMenuCheckboxItem>
                    ))}
                  </DropdownMenuGroup>
                </DropdownMenuContent>
              </DropdownMenu>
            )
          }
          action={action}
        >
          {facets.length || toolbar ? (
            <>
              {facets.map((f) => (
                <FacetFilter
                  key={f.columnId}
                  title={f.title}
                  options={facetOptions[f.columnId] ?? []}
                  selected={(table.getColumn(f.columnId)?.getFilterValue() as string[] | undefined) ?? []}
                  onChange={(v) => {
                    table.getColumn(f.columnId)?.setFilterValue(v.length ? v : undefined)
                    resetPage()
                  }}
                />
              ))}
              {toolbar}
            </>
          ) : null}
        </FilterToolbar>
      </div>

      {rows.length && isMobile && mobileRow ? (
        <ul className="min-w-0 divide-y divide-border">
          {rows.map((r) => (
            <li key={r.id} className="min-w-0 py-3 break-words">
              {mobileRow(r.original)}
            </li>
          ))}
        </ul>
      ) : rows.length ? (
        <Table>
          <TableHeader>
            {table.getHeaderGroups().map((hg) => (
              <TableRow key={hg.id}>
                {hg.headers.map((h) => (
                  <TableHead key={h.id} className={pinned(h.column)}>{h.isPlaceholder ? null : flexRender(h.column.columnDef.header, h.getContext())}</TableHead>
                ))}
              </TableRow>
            ))}
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.id}>
                {r.getVisibleCells().map((c, i) => (
                  <TableCell key={c.id} className={cn("align-middle", i === 0 && rowAccent?.(r.original), pinned(c.column))}>
                    {flexRender(c.column.columnDef.cell, c.getContext())}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      ) : filtering && data.length ? (
        <EmptyState
          icon={SearchXIcon}
          title="No records match these filters"
          description="Try a different search, or clear the filters to see every record."
          action={
            <Button variant="outline" onClick={resetFilters}>
              Clear filters
            </Button>
          }
        />
      ) : (
        <EmptyState title={emptyMessage.replace(/\.$/, "")} bordered className="py-10" />
      )}

      {filtered > 0 && (showCount || filtered !== data.length || table.getPageCount() > 1) && (
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 text-body-sm text-muted-foreground">
          <span className="tabular-nums">
            {!showCount
              ? filtered !== data.length
                ? `${formatInt(filtered)} of ${formatInt(data.length)} on this page match the filters`
                : `${formatInt(from)}–${formatInt(to)} of ${formatInt(filtered)} on this page`
              : from === 1 && to === filtered
                ? `${formatInt(filtered)} ${filtered === 1 ? "record" : "records"}`
                : `${formatInt(from)}–${formatInt(to)} of ${formatInt(filtered)} records`}
            {showCount && filtered !== data.length && ` (filtered from ${formatInt(data.length)})`}
          </span>
          {table.getPageCount() > 1 && (
            <div className="flex items-center gap-2">
              <span className="hidden tabular-nums sm:inline">
                {pageLabel(effectivePage + 1, table.getPageCount())}
              </span>
              <Button
                variant="outline"
                size="sm"
                className="h-9"
                onClick={() => table.previousPage()}
                disabled={!table.getCanPreviousPage()}
              >
                Previous
              </Button>
              <Button variant="outline" size="sm" className="h-9" onClick={() => table.nextPage()} disabled={!table.getCanNextPage()}>
                Next
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
