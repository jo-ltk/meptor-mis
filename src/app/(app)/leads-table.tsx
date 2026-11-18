"use client"

import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import type { ColumnDef } from "@tanstack/react-table"
import { DataTable, SortHeader } from "@/components/data-table"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { Skeleton } from "@/components/ui/skeleton"
import { formatDate } from "@/lib/dates"
import { EVENT_SOURCE_LABEL, type EventSource, type LeadType } from "@/lib/domain"
import { getLeadDetail } from "./leads-actions"

export type LeadRow = {
  id: string
  externalId: string | null
  name: string
  enquiryDate: string
  platform: string
  source: string | null
  stage: string
  stageCategory: string
  assignedTo: string | null
  location: string | null
  nextFollowUp: string | null
  overdue: boolean
  extra1: string | number | null
  extra2: string | null
}

type Detail = Extract<Awaited<ReturnType<typeof getLeadDetail>>, { ok: true }>["data"]

/** Stage badges carry the stage name verbatim; the category only tints it (won / lost / on hold). */
const CATEGORY_VARIANT: Record<string, "success" | "destructive" | "warning" | "outline"> = { won: "success", lost: "destructive", on_hold: "warning", open: "outline" }

/** The lead shown in the side sheet. Opened from the table (full row) or from a `?lead=<id>` link (id only). */
type Opened = { id: string; name?: string; externalId?: string | null; enquiryDate?: string; stage?: string }

export function LeadsTable({ data, type, focusLeadId }: { data: LeadRow[]; type: LeadType; focusLeadId?: string }) {
  const router = useRouter()
  const [open, setOpen] = useState<Opened | null>(null)
  const [loaded, setLoaded] = useState<{ id: string; detail: Detail | null } | null>(null)
  const [seenFocus, setSeenFocus] = useState<string | undefined>(undefined)

  // `?lead=<id>` (e.g. a link from the AI assistant) opens that lead's sheet.
  if (focusLeadId !== seenFocus) {
    setSeenFocus(focusLeadId)
    if (focusLeadId) setOpen(data.find((r) => r.id === focusLeadId) ?? { id: focusLeadId })
  }

  const openId = open?.id
  useEffect(() => {
    if (!openId) return
    let live = true
    getLeadDetail(openId).then((r) => {
      if (live) setLoaded({ id: openId, detail: r.ok ? r.data : null })
    })
    return () => {
      live = false
    }
  }, [openId])
  const current = loaded && loaded.id === openId ? loaded : null
  const detail = current?.detail ?? null

  function closeSheet() {
    setOpen(null)
    const url = new URL(window.location.href)
    if (url.searchParams.has("lead")) {
      url.searchParams.delete("lead")
      router.replace(`${url.pathname}${url.search}`, { scroll: false })
    }
  }

  const extra1 = type === "candidate" ? "Job role" : type === "employer" ? "Positions" : "Service"
  const extra2 = type === "candidate" ? null : type === "employer" ? "Payment model" : "Conversion"

  const columns: ColumnDef<LeadRow, unknown>[] = [
    {
      accessorKey: "name",
      header: ({ column }) => <SortHeader column={column} title={type === "candidate" ? "Candidate" : "Employer"} />,
      cell: ({ row }) => (
        <div className="min-w-40">
          <Button
            variant="link"
            className="h-auto rounded-sm p-0 text-left font-medium whitespace-normal text-foreground no-underline hover:underline"
            onClick={() => setOpen(row.original)}
          >
            {row.original.name}
          </Button>
          {row.original.externalId && <div className="font-mono text-xs text-muted-foreground">{row.original.externalId}</div>}
        </div>
      ),
      meta: { label: "Name" },
    },
    { accessorKey: "externalId", header: "CRM ID", cell: ({ row }) => <span className="font-mono text-xs">{row.original.externalId ?? "—"}</span>, meta: { label: "CRM ID" } },
    { accessorKey: "enquiryDate", header: ({ column }) => <SortHeader column={column} title="Enquiry" />, cell: ({ row }) => <span className="whitespace-nowrap">{formatDate(row.original.enquiryDate)}</span>, meta: { label: "Enquiry date" } },
    {
      accessorKey: "platform",
      header: "Source",
      cell: ({ row }) => (
        <div className="flex flex-col items-start gap-0.5">
          <Badge variant={row.original.platform === "Google" ? "secondary" : "outline"}>{row.original.platform}</Badge>
          {row.original.source && row.original.source !== row.original.platform && <span className="text-caption text-muted-foreground">{row.original.source}</span>}
        </div>
      ),
      meta: { label: "Source" },
    },
    {
      accessorKey: "stage",
      header: ({ column }) => <SortHeader column={column} title="Current stage" />,
      cell: ({ row }) => <Badge variant={CATEGORY_VARIANT[row.original.stageCategory] ?? "outline"}>{row.original.stage}</Badge>,
      meta: { label: "Stage" },
    },
    { accessorKey: "extra1", header: extra1, cell: ({ row }) => row.original.extra1 ?? "—", meta: { label: extra1 } },
    ...(extra2 ? [{ accessorKey: "extra2", header: extra2, cell: ({ row }: { row: { original: LeadRow } }) => row.original.extra2 ?? "—", meta: { label: extra2 } } as ColumnDef<LeadRow, unknown>] : []),
    { accessorKey: "assignedTo", header: "Assigned to", cell: ({ row }) => row.original.assignedTo ?? "—", meta: { label: "Assigned to" } },
    { accessorKey: "location", header: "Location", cell: ({ row }) => row.original.location ?? "—", meta: { label: "Location" } },
    {
      accessorKey: "nextFollowUp",
      header: ({ column }) => <SortHeader column={column} title="Follow-up" />,
      cell: ({ row }) =>
        row.original.nextFollowUp ? (
          <span className={row.original.overdue ? "font-medium whitespace-nowrap text-destructive" : "whitespace-nowrap"}>
            {formatDate(row.original.nextFollowUp)}
            {row.original.overdue && " (overdue)"}
          </span>
        ) : (
          "—"
        ),
      meta: { label: "Follow-up" },
    },
  ]

  return (
    <>
      <DataTable
        columns={columns}
        data={data}
        searchPlaceholder="Search name, ID, stage, source…"
        initialSorting={[{ id: "enquiryDate", desc: true }]}
        initialHidden={{ location: false, externalId: false }}
        facets={[
          { columnId: "platform", title: "Source" },
          { columnId: "stage", title: "Stage" },
        ]}
        mobileHidden={["extra1", "extra2", "assignedTo", "location", "nextFollowUp", "platform"]}
      />
      <Sheet open={!!open} onOpenChange={(o) => !o && closeSheet()}>
        <SheetContent className="w-full overflow-y-auto sm:max-w-lg">
          <SheetHeader>
            <SheetTitle>{open?.name ?? detail?.lead.name ?? (current ? "Record not found" : "Loading…")}</SheetTitle>
            <SheetDescription>
              {(open?.externalId ?? detail?.lead.externalId) ? `CRM ID ${open?.externalId ?? detail?.lead.externalId} · ` : ""}
              Enquiry {formatDate(open?.enquiryDate ?? detail?.lead.enquiryDate)} · {open?.stage ?? detail?.lead.stage ?? "—"}
            </SheetDescription>
          </SheetHeader>
          <div className="space-y-6 px-4 pb-6 text-sm">
            {current && !detail ? (
              <p className="text-muted-foreground">This record could not be found. It may have been removed by a later import.</p>
            ) : !detail ? (
              <div className="space-y-2">
                <Skeleton className="h-4 w-2/3" />
                <Skeleton className="h-4 w-1/2" />
                <Skeleton className="h-24 w-full" />
              </div>
            ) : (
              <>
                <dl className="grid grid-cols-[130px_1fr] gap-x-3 gap-y-1.5">
                  {(
                    [
                      ["Contact person", detail.lead.contactPerson],
                      ["Phone", detail.lead.phone],
                      ["Email", detail.lead.email],
                      ["Location", detail.lead.location],
                      ["Assigned to", detail.lead.assignedTo],
                      ["Job role", detail.lead.jobRole],
                      ["Positions", detail.lead.positionsRequired],
                      ["Payment model", detail.lead.paymentModel],
                      ["Fee discussion", detail.lead.feeDiscussion],
                      ["Service type", detail.lead.hr?.serviceType],
                      ["Conversion", detail.lead.hr?.conversionStatus],
                      ["Non-conversion reason", detail.lead.nonConversionReason],
                      ["Notes", detail.lead.notes],
                    ] as [string, unknown][]
                  )
                    .filter(([, v]) => v !== null && v !== undefined && v !== "")
                    .map(([k, v]) => (
                      <div key={k} className="contents">
                        <dt className="text-muted-foreground">{k}</dt>
                        <dd className="break-words">{String(v)}</dd>
                      </div>
                    ))}
                </dl>
                <div className="space-y-2">
                  <h3 className="text-label font-semibold">Stage history</h3>
                  {detail.events.length ? (
                    <ol className="space-y-2 border-l pl-4">
                      {detail.events.map((e, i) => (
                        <li key={i} className="space-y-0.5">
                          <div className="font-medium">{e.stage}</div>
                          <div className="text-xs text-muted-foreground">
                            {e.source === "observed" && e.from ? `Between ${formatDate(e.from)} and ${formatDate(e.date)}` : e.source === "baseline" ? `Already at this stage on ${formatDate(e.date)} (first import)` : formatDate(e.date)}
                          </div>
                          <Badge variant={e.source === "confirmed" ? "secondary" : "outline"}>
                            {EVENT_SOURCE_LABEL[e.source as EventSource]}
                          </Badge>
                        </li>
                      ))}
                    </ol>
                  ) : (
                    <p className="text-muted-foreground">No stage history recorded.</p>
                  )}
                </div>
                <div className="space-y-2">
                  <h3 className="text-label font-semibold">Seen in imports</h3>
                  <p className="text-xs text-muted-foreground">{detail.snapshots.map((s) => `${formatDate(s.asOf)}: ${s.stage}`).join(" · ") || "—"}</p>
                </div>
                {Object.keys(detail.lead.extra ?? {}).length > 0 && (
                  <div className="space-y-2">
                    <h3 className="text-label font-semibold">Extra columns from the file</h3>
                    <dl className="grid grid-cols-[130px_1fr] gap-x-3 gap-y-1 text-xs">
                      {Object.entries(detail.lead.extra).map(([k, v]) => (
                        <div key={k} className="contents">
                          <dt className="text-muted-foreground">{k}</dt>
                          <dd className="break-words">{String(v)}</dd>
                        </div>
                      ))}
                    </dl>
                  </div>
                )}
              </>
            )}
          </div>
        </SheetContent>
      </Sheet>
    </>
  )
}
