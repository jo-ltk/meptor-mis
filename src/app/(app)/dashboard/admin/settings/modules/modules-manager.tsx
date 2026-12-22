"use client"

import { useState } from "react"
import { toast } from "sonner"
import { LoaderCircleIcon, RotateCcwIcon } from "lucide-react"
import { ICONS } from "@/components/app-sidebar"
import { confirmDialog } from "@/components/confirm-dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { DEFAULT_MODULES, sameModules, type ModulesConfig } from "@/lib/modules/config"
import { dependentsOf, MODULE_IDS, MODULES, PARTS, partsOfModule, type ModuleId, type PartId } from "@/lib/modules/registry"
import { navTitlesForModule } from "@/lib/nav"
import { useAction } from "@/lib/use-action"
import { cn } from "@/lib/utils"
import { saveModulesAction } from "./actions"

const DISABLE_WARNING =
  "Disabling this module hides its functionality from your organisation. Existing records and historical data will remain saved and can be accessed again when the module is re-enabled."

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

function Switch({
  checked,
  disabled,
  busy,
  label,
  onChange,
}: {
  checked: boolean
  disabled?: boolean
  busy?: boolean
  label: string
  onChange: () => void
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled || busy}
      onClick={onChange}
      className={cn(
        "relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border border-transparent outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50",
        checked ? "bg-primary" : "bg-muted-foreground/30",
      )}
    >
      <span
        className={cn(
          "pointer-events-none grid size-5 place-items-center rounded-full bg-white shadow transition-transform",
          checked ? "translate-x-[1.35rem]" : "translate-x-0.5",
        )}
      >
        {busy && <LoaderCircleIcon className="size-3 animate-spin text-muted-foreground" aria-hidden />}
      </span>
    </button>
  )
}

export function ModulesManager({ saved, organisationName }: { saved: ModulesConfig; organisationName: string }) {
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
      <div className="flex flex-wrap items-end justify-between gap-3">
        <p className="max-w-2xl text-body-sm text-muted-foreground">
          Choose which business modules {organisationName} uses. A module that is off disappears from the menu, shortcuts, search and
          dashboard, and cannot be opened by address. Your records are never deleted.
        </p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={atDefaults || busy !== null}
          onClick={() => persist(DEFAULT_MODULES, "reset", "Modules restored to their defaults.")}
        >
          <RotateCcwIcon />
          Restore defaults
        </Button>
      </div>

      <ul className="divide-y rounded-xl border bg-card shadow-card" aria-label="Modules">
        {MODULE_IDS.map((id) => {
          const def = MODULES[id]
          const Icon = ICONS[def.icon] ?? ICONS["layout-dashboard"]
          const on = config.enabled[id]
          const locked = lockedReason(id, config.enabled)
          const entries = navTitlesForModule(id)
          const statusId = `module-${id}-status`
          return (
            <li key={id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-start sm:gap-4 md:p-5">
              <span
                className={cn(
                  "grid size-10 shrink-0 place-items-center rounded-lg",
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
                <p className="text-caption text-muted-foreground">
                  <span className="font-medium text-foreground">Includes:</span> {def.provides.join(" · ")}
                </p>
                {entries.length > 0 && (
                  <p className="text-caption text-muted-foreground">
                    <span className="font-medium text-foreground">Menu:</span> {entries.join(", ")}
                  </p>
                )}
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
                          label={`${part.name} in ${def.name}`}
                          onChange={() => togglePart(part.id)}
                        />
                      </li>
                    ))}
                  </ul>
                )}
                {!on && <p className="text-caption text-muted-foreground">{def.staysAvailable} Existing records are kept.</p>}
                {locked && <p className="text-caption text-warning">{locked}</p>}
              </div>
              <div className="flex items-center gap-2 sm:pt-1">
                <span className="text-label text-muted-foreground sm:hidden">{on ? "On" : "Off"}</span>
                <Switch
                  checked={on}
                  disabled={!!locked || (busy !== null && busy !== id)}
                  busy={busy === id || busy === "reset"}
                  label={`${def.name} module`}
                  onChange={() => void toggle(id)}
                />
              </div>
            </li>
          )
        })}
      </ul>
      <p role="status" className="sr-only" aria-live="polite">
        {busy ? "Saving module settings" : ""}
      </p>
    </div>
  )
}
