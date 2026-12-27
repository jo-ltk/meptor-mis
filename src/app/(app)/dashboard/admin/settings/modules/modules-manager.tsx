"use client"

import { useState } from "react"
import { toast } from "sonner"
import { RotateCcwIcon } from "lucide-react"
import { ICONS } from "@/components/app-sidebar"
import { confirmDialog } from "@/components/confirm-dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { DEFAULT_MODULES, sameModules, type ModulesConfig } from "@/lib/modules/config"
import { dependentsOf, MODULE_IDS, MODULES, PARTS, partsOfModule, type ModuleId, type PartId } from "@/lib/modules/registry"
import { navTitlesForModule } from "@/lib/nav"
import { useAction } from "@/lib/use-action"
import { cn } from "@/lib/utils"
import { saveModulesAction } from "./actions"

const DISABLE_WARNING =
  "It disappears from the menu for everyone. Your records stay saved and come back when you turn it on again."

/** Why a module's switch cannot be flipped right now, or null when it can. */
function lockedReason(id: ModuleId, enabled: Record<ModuleId, boolean>): string | null {
  const def = MODULES[id]
  if (!def.canDisable) return "Always on"
  if (enabled[id]) {
    const needing = dependentsOf(id).filter((d) => enabled[d.id as ModuleId])
    if (needing.length) return `Needed by ${needing.map((d) => d.name).join(", ")}. Turn that off first.`
  } else {
    const missing = def.dependsOn.filter((d) => !enabled[d])
    if (missing.length) return `Needs ${missing.map((d) => MODULES[d].name).join(", ")}. Turn that on first.`
  }
  return null
}

export function ModulesManager({ saved }: { saved: ModulesConfig }) {
  const [config, setConfig] = useState(saved)
  const [busy, setBusy] = useState<ModuleId | PartId | "reset" | null>(null)
  const [, startSaving] = useAction()
  const atDefaults = sameModules(config, DEFAULT_MODULES)

  /** Saves the whole map (the server validates it again) and keeps the last saved state on failure. */
  function persist(next: ModulesConfig, who: ModuleId | PartId | "reset", success: string) {
    setBusy(who)
    void startSaving(async () => {
      const r = await saveModulesAction(next)
      if (!r.ok) return void toast.error(r.error)
      setConfig(r.data)
      toast.success(success)
    }).finally(() => setBusy(null))
  }

  async function toggle(id: ModuleId) {
    const turningOn = !config.enabled[id]
    if (!turningOn) {
      const ok = await confirmDialog({ title: `Turn off ${MODULES[id].name}?`, description: DISABLE_WARNING, confirmLabel: "Turn off" })
      if (!ok) return
    }
    persist({ ...config, enabled: { ...config.enabled, [id]: turningOn } }, id, `${MODULES[id].name} turned ${turningOn ? "on" : "off"}.`)
  }

  function togglePart(id: PartId) {
    const turningOn = !config.parts[id]
    persist({ ...config, parts: { ...config.parts, [id]: turningOn } }, id, `${PARTS[id].name} turned ${turningOn ? "on" : "off"}.`)
  }

  return (
    <div className="max-w-4xl space-y-4">
      <ul className="divide-y rounded-2xl border bg-card shadow-card" aria-label="Modules">
        {MODULE_IDS.map((id) => {
          const def = MODULES[id]
          const Icon = ICONS[def.icon] ?? ICONS["layout-dashboard"]
          const on = config.enabled[id]
          const locked = lockedReason(id, config.enabled)
          const entries = navTitlesForModule(id)
          const statusId = `module-${id}-status`
          return (
            <li key={id} className="flex items-start gap-3 p-4 sm:gap-4 md:p-5">
              <span
                className={cn(
                  "grid size-10 shrink-0 place-items-center rounded-full",
                  on ? "bg-secondary text-primary" : "bg-muted text-muted-foreground",
                )}
              >
                <Icon className="size-5" aria-hidden />
              </span>
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-card-title">{def.name}</h2>
                  <Badge id={statusId} variant={on ? "success" : "secondary"}>
                    {on ? "On" : "Off"}
                  </Badge>
                </div>
                <p className="text-body-sm text-muted-foreground">{def.description}</p>
                <details className="text-caption text-muted-foreground">
                  <summary className="w-fit cursor-pointer rounded outline-none focus-visible:ring-3 focus-visible:ring-ring/45">What is in it</summary>
                  <p className="mt-1">{def.provides.join(" · ")}</p>
                  {entries.length > 0 && <p className="mt-1">In the menu: {entries.join(", ")}</p>}
                </details>
                {on && partsOfModule(id).length > 0 && (
                  <ul className="mt-2 space-y-1.5 border-l pl-3" aria-label={`${def.name} options`}>
                    {partsOfModule(id).map((part) => (
                      <li key={part.id} className="flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-body-sm font-medium">{part.name}</p>
                          <p className="text-caption text-muted-foreground">{part.description}</p>
                        </div>
                        <Switch
                          checked={config.parts[part.id]}
                          disabled={busy !== null && busy !== part.id}
                          busy={busy === part.id || busy === "reset"}
                          aria-label={`${part.name} in ${def.name}`}
                          onChange={() => togglePart(part.id)}
                        />
                      </li>
                    ))}
                  </ul>
                )}
                {!on && <p className="text-caption text-muted-foreground">{def.staysAvailable} Existing records are kept.</p>}
                {locked && <p className="text-caption text-warning">{locked}</p>}
              </div>
              <div className="flex pt-1">
                <Switch
                  checked={on}
                  disabled={!!locked || (busy !== null && busy !== id)}
                  busy={busy === id || busy === "reset"}
                  aria-label={`${def.name} module`}
                  onChange={() => void toggle(id)}
                />
              </div>
            </li>
          )
        })}
      </ul>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        disabled={atDefaults || busy !== null}
        onClick={() => persist(DEFAULT_MODULES, "reset", "Modules restored to their defaults.")}
      >
        <RotateCcwIcon />
        Restore defaults
      </Button>
      <p role="status" className="sr-only" aria-live="polite">
        {busy ? "Saving module settings" : ""}
      </p>
    </div>
  )
}
