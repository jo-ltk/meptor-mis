"use client"

import { DayInput } from "@/components/form/day-input"
import { controlClass } from "@/components/ui/control"
import { useState } from "react"
import { toast } from "sonner"
import { PlusIcon } from "lucide-react"
import { AppDropdown } from "@/components/ui/app-dropdown"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import {
  canTransition,
  EDITIONS,
  EDITION_DEFINITIONS,
  FEATURES,
  FEATURE_LABEL,
  LICENCE_STATUS_LABEL,
  type Edition,
  type Feature,
  type LicenceStatus,
} from "@/lib/licence/model"
import { useAction } from "@/lib/use-action"
import { createLicenceAction, setLicenceStatusAction, updateLicenceTermsAction } from "./actions"
import { formatDate } from "@/lib/dates"

export type PlatformLicenceView = {
  organisationId: string
  organisationName: string
  ref: string
  customerName: string
  edition: string
  status: LicenceStatus
  source: string
  expiresAt: string | null
  explicitFeatures: Feature[] | null
  explicitMaxUsers: number | null
}
type Terms = { customerName: string; edition: Edition; features: Feature[] | null; maxUsers: number | null; expiresAt: string | null }

const FIELD = controlClass
const day = (iso: string | null) => (iso ? formatDate(iso) : null)

export function LicencesAdmin({ rows, unlicensed }: { rows: PlatformLicenceView[]; unlicensed: { id: string; name: string }[] }) {
  const [creating, setCreating] = useState(false)
  const [managing, setManaging] = useState<PlatformLicenceView | null>(null)
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="max-w-2xl text-body-sm text-muted-foreground">
          One licence per organisation. Suspending or revoking never deletes data: the organisation keeps read-only access to its records.
        </p>
        <Button type="button" onClick={() => setCreating(true)} disabled={unlicensed.length === 0}>
          <PlusIcon className="size-4" aria-hidden /> Issue licence
        </Button>
      </div>
      <div className="overflow-x-auto rounded-xl border">
        <table className="w-full min-w-[40rem] text-left text-body-sm">
          <thead className="bg-muted/40 text-caption text-muted-foreground">
            <tr>
              {["Organisation", "Reference", "Edition", "Status", "Expires", ""].map((h) => (
                <th key={h} className="px-3 py-2 font-medium">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y">
            {rows.length === 0 && (
              <tr>
                <td colSpan={6} className="px-3 py-6 text-center text-muted-foreground">
                  No licences have been issued yet.
                </td>
              </tr>
            )}
            {rows.map((r) => (
              <tr key={r.organisationId}>
                <td className="px-3 py-2">
                  <div className="font-medium">{r.organisationName}</div>
                  <div className="text-caption text-muted-foreground">{r.customerName}</div>
                </td>
                <td className="px-3 py-2 font-mono text-xs">{r.ref}</td>
                <td className="px-3 py-2 capitalize">{r.edition}</td>
                <td className="px-3 py-2">
                  <Badge variant="outline">{LICENCE_STATUS_LABEL[r.status]}</Badge>
                </td>
                <td className="px-3 py-2">{day(r.expiresAt) ?? "Never"}</td>
                <td className="px-3 py-2 text-right">
                  <Button type="button" size="sm" variant="outline" onClick={() => setManaging(r)}>
                    Manage
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {creating && <CreateDialog unlicensed={unlicensed} onClose={() => setCreating(false)} />}
      {managing && <ManageDialog row={managing} onClose={() => setManaging(null)} />}
    </div>
  )
}

function TermsFields({ t, set }: { t: Terms; set: (t: Terms) => void }) {
  return (
    <div className="space-y-3">
      <label className="block space-y-1">
        <span className="text-label">Customer name</span>
        <Input value={t.customerName} onChange={(e) => set({ ...t, customerName: e.target.value })} />
      </label>
      <div className="block space-y-1">
        <span className="text-label">Edition</span>
        <AppDropdown
          aria-label="Edition"
          value={t.edition}
          onChange={(edition) => set({ ...t, edition: edition as Edition })}
          options={EDITIONS.map((e) => ({ value: e, label: `${EDITION_DEFINITIONS[e].name} – ${EDITION_DEFINITIONS[e].description}` }))}
        />
      </div>
      <fieldset className="space-y-1">
        <legend className="text-label">Features</legend>
        <label className="flex items-center gap-2 text-body-sm">
          <input
            type="checkbox"
            checked={t.features === null}
            onChange={(e) => set({ ...t, features: e.target.checked ? null : [...EDITION_DEFINITIONS[t.edition].features] })}
          />{" "}
          Use the edition defaults
        </label>
        {t.features && (
          <div className="grid gap-1 pl-6">
            {FEATURES.map((f) => (
              <label key={f} className="flex items-center gap-2 text-body-sm">
                <input
                  type="checkbox"
                  checked={t.features!.includes(f)}
                  onChange={(e) => set({ ...t, features: e.target.checked ? [...t.features!, f] : t.features!.filter((x) => x !== f) })}
                />{" "}
                {FEATURE_LABEL[f]}
              </label>
            ))}
          </div>
        )}
      </fieldset>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block space-y-1">
          <span className="text-label">User limit (blank = edition default)</span>
          <Input
            type="number"
            min={1}
            value={t.maxUsers ?? ""}
            onChange={(e) => set({ ...t, maxUsers: e.target.value ? Number(e.target.value) : null })}
          />
        </label>
        <label className="block space-y-1">
          <span className="text-label">Expires (blank = never)</span>
          <DayInput value={t.expiresAt ?? ""} onChange={(iso) => set({ ...t, expiresAt: iso || null })} />
        </label>
      </div>
    </div>
  )
}

function CreateDialog({ unlicensed, onClose }: { unlicensed: { id: string; name: string }[]; onClose: () => void }) {
  const [orgId, setOrgId] = useState(unlicensed[0]?.id ?? "")
  const [t, setT] = useState<Terms>({
    customerName: unlicensed[0]?.name ?? "",
    edition: "professional",
    features: null,
    maxUsers: null,
    expiresAt: null,
  })
  const [pending, start] = useAction()
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Issue licence</DialogTitle>
          <DialogDescription>
            Creates a pending licence for the organisation. It becomes active when you activate it or the customer enters a signed key.
          </DialogDescription>
        </DialogHeader>
        <label className="block space-y-1">
          <span className="text-label">Organisation</span>
          <select
            className={FIELD}
            value={orgId}
            onChange={(e) => {
              setOrgId(e.target.value)
              setT({ ...t, customerName: unlicensed.find((o) => o.id === e.target.value)?.name ?? t.customerName })
            }}
          >
            {unlicensed.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
        </label>
        <TermsFields t={t} set={setT} />
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="button"
            disabled={pending || !orgId}
            onClick={() =>
              start(async () => {
                const r = await createLicenceAction({ organisationId: orgId, terms: t })
                if (!r.ok) return void toast.error(r.error)
                toast.success(`Licence ${r.data.ref} issued.`)
                onClose()
                // No router.refresh(): the action's revalidatePath already sends this page's fresh content back with its response (double refresh = slow save).
              })
            }
          >
            Issue licence
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function ManageDialog({ row, onClose }: { row: PlatformLicenceView; onClose: () => void }) {
  const [t, setT] = useState<Terms>({
    customerName: row.customerName,
    edition: row.edition as Edition,
    features: row.explicitFeatures,
    maxUsers: row.explicitMaxUsers,
    expiresAt: day(row.expiresAt),
  })
  const [reason, setReason] = useState("")
  const [renew, setRenew] = useState("")
  const [pending, start] = useAction()
  const run = (fn: () => Promise<{ ok: boolean; error?: string }>, done: string) =>
    start(async () => {
      const r = await fn()
      if (!r.ok) return void toast.error(r.error ?? "Failed.")
      toast.success(done)
      onClose()
      // No router.refresh(): the action's revalidatePath already sends this page's fresh content back with its response (double refresh = slow save).
    })
  const move = (to: LicenceStatus, label: string, extra: { reason?: string; renewUntil?: string | null } = {}) =>
    run(() => setLicenceStatusAction({ organisationId: row.organisationId, to, ...extra }) as never, label)
  const can = (to: LicenceStatus) => canTransition(row.status, to, "platform")
  const needReason = can("suspended") || can("revoked")
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{row.organisationName}</DialogTitle>
          <DialogDescription>
            {row.ref} · {LICENCE_STATUS_LABEL[row.status]}
          </DialogDescription>
        </DialogHeader>
        <section className="space-y-2">
          <h3 className="text-label font-medium">Status</h3>
          {needReason && (
            <Input
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Reason (kept in the history)"
              aria-label="Reason"
            />
          )}
          {row.status === "expired" && (
            <label className="block space-y-1">
              <span className="text-caption text-muted-foreground">New expiry date (blank = never)</span>
              <DayInput value={renew} onChange={setRenew} />
            </label>
          )}
          <div className="flex flex-wrap gap-2">
            {can("active") && (
              <Button
                type="button"
                size="sm"
                disabled={pending}
                onClick={() =>
                  move(
                    "active",
                    row.status === "pending" ? "Licence activated." : "Licence reinstated.",
                    row.status === "expired" ? { renewUntil: renew || null } : {},
                  )
                }
              >
                {row.status === "pending" ? "Activate" : row.status === "expired" ? "Renew" : "Reinstate"}
              </Button>
            )}
            {can("suspended") && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={pending || !reason.trim()}
                onClick={() => move("suspended", "Licence suspended.", { reason })}
              >
                Suspend
              </Button>
            )}
            {can("revoked") && (
              <Button
                type="button"
                size="sm"
                variant="destructive"
                disabled={pending || !reason.trim()}
                onClick={() => move("revoked", "Licence revoked.", { reason })}
              >
                Revoke
              </Button>
            )}
            {can("pending") && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={pending}
                onClick={() => move("pending", "Licence reissued as pending.")}
              >
                Reissue
              </Button>
            )}
          </div>
        </section>
        {row.status !== "revoked" && (
          <section className="space-y-2 border-t pt-3">
            <h3 className="text-label font-medium">Terms</h3>
            <p className="text-caption text-muted-foreground">
              Feature choices below replace the edition defaults. Leave the first box ticked unless you need a custom set.
            </p>
            <TermsFields t={t} set={setT} />
            <Button
              type="button"
              size="sm"
              disabled={pending}
              onClick={() =>
                run(() => updateLicenceTermsAction({ organisationId: row.organisationId, terms: t }) as never, "Terms updated.")
              }
            >
              Save terms
            </Button>
          </section>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
