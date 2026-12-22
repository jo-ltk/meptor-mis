"use client"

import { answerOf } from "@/lib/use-action"
import { useState } from "react"
import { ArrowDownIcon, ArrowUpIcon, LayoutDashboardIcon } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Spinner } from "@/components/ui/spinner"
import { LAYOUT_IDS, LAYOUTS, type Density, type LayoutId, type WidgetId } from "@/lib/dashboard/registry"
import { resetDashboardAction, saveDashboardAction } from "@/app/(app)/dashboard/dashboard-actions"

export type CustomizeWidget = { id: WidgetId; name: string; description: string; canHide: boolean }
export type Arrangement = { layout: LayoutId; density: Density | null; items: { id: WidgetId; visible: boolean }[] }
type Scope = "me" | "organisation"

const DENSITY_LABEL = { layout: "Layout default", comfortable: "Comfortable", compact: "Compact" } as const

/**
 * Customise the dashboard: show/hide, reorder (buttons, keyboard-accessible), layout and density, with a live summary of the result.
 * Nothing is saved until "Save". The server re-validates everything and decides what is allowed; this only offers the choices.
 */
export function CustomizeDashboard({
  widgets,
  mine,
  organisation,
  canEditOrganisation,
  followsOrganisation,
}: {
  widgets: CustomizeWidget[]
  mine: Arrangement
  organisation: Arrangement
  canEditOrganisation: boolean
  followsOrganisation: boolean
}) {
  const [open, setOpen] = useState(false)
  const [scope, setScope] = useState<Scope>("me")
  const [state, setState] = useState<Arrangement>(mine)
  const [busy, setBusy] = useState(false)
  const byId = new Map(widgets.map((w) => [w.id, w]))
  // When the saved arrangement changes (the page refreshes after save/reset), the dialog picks up the new one, so it never shows stale choices.
  const signature = JSON.stringify([mine, organisation])
  const [seen, setSeen] = useState(signature)
  if (signature !== seen) {
    setSeen(signature)
    setScope("me")
    setState(mine)
  }

  const begin = (next: Scope) => {
    setScope(next)
    setState(next === "me" ? mine : organisation)
  }
  const onOpen = (o: boolean) => {
    if (busy) return
    setOpen(o)
    if (o) begin("me")
  }
  const move = (i: number, by: -1 | 1) =>
    setState((s) => {
      const j = i + by
      if (j < 0 || j >= s.items.length) return s
      const items = [...s.items]
      ;[items[i], items[j]] = [items[j], items[i]]
      return { ...s, items }
    })
  const toggle = (id: WidgetId, visible: boolean) =>
    setState((s) => ({ ...s, items: s.items.map((it) => (it.id === id ? { ...it, visible } : it)) }))
  const pickLayout = (layout: LayoutId) =>
    setState((s) => {
      const preset = LAYOUTS[layout]
      const ids = s.items.map((i) => i.id)
      const order = [...preset.order.filter((id) => ids.includes(id)), ...ids.filter((id) => !preset.order.includes(id))]
      return { layout, density: preset.density, items: order.map((id) => ({ id, visible: !preset.hidden.includes(id) })) }
    })

  async function run(p: Promise<{ ok: true; data: boolean } | { ok: false; error: string }>, message: string) {
    setBusy(true)
    const r = await answerOf(() => p)
    setBusy(false)
    if (!r.ok) return toast.error(r.error)
    toast.success(message)
    setOpen(false)
    // No router.refresh(): the action's revalidatePath already sends this page's fresh content back with its response.
  }
  const save = () =>
    run(
      saveDashboardAction({
        scope,
        config: {
          layout: state.layout,
          order: state.items.map((i) => i.id),
          hidden: state.items.filter((i) => !i.visible).map((i) => i.id),
          density: state.density,
        },
      }),
      scope === "me" ? "Your dashboard was saved." : "Organisation default saved.",
    )
  const shown = state.items.filter((i) => i.visible).map((i) => byId.get(i.id)?.name ?? i.id)

  return (
    <Dialog open={open} onOpenChange={onOpen}>
      <DialogTrigger render={<Button variant="outline" />}>
        <LayoutDashboardIcon />
        Customize
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Customize dashboard</DialogTitle>
          <DialogDescription>
            {scope === "me"
              ? followsOrganisation
                ? "You are following your organisation's default. Saving makes this your own arrangement."
                : "This is your own arrangement."
              : "This is the default for everyone in your organisation who has not made their own arrangement."}
          </DialogDescription>
        </DialogHeader>

        {canEditOrganisation && (
          <Field>
            <FieldLabel>Apply to</FieldLabel>
            <Select value={scope} onValueChange={(v) => begin(v as Scope)}>
              <SelectTrigger className="w-full" aria-label="Apply to">
                <SelectValue>{scope === "me" ? "Just me" : "Organisation default"}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="me">Just me</SelectItem>
                <SelectItem value="organisation">Organisation default</SelectItem>
              </SelectContent>
            </Select>
          </Field>
        )}

        <div className="grid gap-3 sm:grid-cols-2">
          <Field>
            <FieldLabel>Layout</FieldLabel>
            <Select value={state.layout} onValueChange={(v) => pickLayout(v as LayoutId)}>
              <SelectTrigger className="w-full" aria-label="Layout">
                <SelectValue>{LAYOUTS[state.layout].name}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {LAYOUT_IDS.map((l) => (
                  <SelectItem key={l} value={l}>
                    {LAYOUTS[l].name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <FieldDescription>{LAYOUTS[state.layout].description}</FieldDescription>
          </Field>
          <Field>
            <FieldLabel>Density</FieldLabel>
            <Select
              value={state.density ?? "layout"}
              onValueChange={(v) => setState((s) => ({ ...s, density: v === "layout" ? null : (v as Density) }))}
            >
              <SelectTrigger className="w-full" aria-label="Density">
                <SelectValue>{DENSITY_LABEL[state.density ?? "layout"]}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {(Object.keys(DENSITY_LABEL) as (keyof typeof DENSITY_LABEL)[]).map((d) => (
                  <SelectItem key={d} value={d}>
                    {DENSITY_LABEL[d]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        </div>

        <ul aria-label="Dashboard sections" className="divide-y rounded-lg border">
          {state.items.map((it, i) => {
            const w = byId.get(it.id)
            if (!w) return null
            return (
              <li key={it.id} className="flex items-center gap-3 p-3">
                <Checkbox
                  checked={it.visible}
                  disabled={!w.canHide}
                  onCheckedChange={(v) => toggle(it.id, v === true)}
                  aria-label={`Show ${w.name}`}
                />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-label font-medium">{w.name}</div>
                  <div className="truncate text-xs text-muted-foreground">{w.description}</div>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  disabled={i === 0}
                  onClick={() => move(i, -1)}
                  aria-label={`Move ${w.name} up`}
                >
                  <ArrowUpIcon />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  disabled={i === state.items.length - 1}
                  onClick={() => move(i, 1)}
                  aria-label={`Move ${w.name} down`}
                >
                  <ArrowDownIcon />
                </Button>
              </li>
            )
          })}
        </ul>

        <p className="text-body-sm text-muted-foreground" aria-live="polite" data-testid="dashboard-preview">
          <b className="text-foreground">Preview:</b>{" "}
          {shown.length ? shown.join(" → ") : "Nothing selected. The dashboard will show only its header."}
        </p>

        <DialogFooter className="sm:justify-between">
          <Button
            type="button"
            variant="ghost"
            disabled={busy}
            onClick={() =>
              run(resetDashboardAction({ scope }), scope === "me" ? "Back to the organisation default." : "Organisation default restored.")
            }
          >
            {scope === "me" ? "Use organisation default" : "Restore built-in default"}
          </Button>
          <div className="flex gap-2">
            <Button type="button" variant="outline" disabled={busy} onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="button" disabled={busy} onClick={save}>
              {busy && <Spinner />}
              Save
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
