"use client"

import { useState } from "react"
import { toast } from "sonner"
import { CopyIcon, KeyRoundIcon, LoaderCircleIcon } from "lucide-react"
import { confirmDialog } from "@/components/confirm-dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Textarea } from "@/components/ui/textarea"
import {
  EDITION_DEFINITIONS,
  FEATURE_LABEL,
  LICENCE_STATUS_LABEL,
  type Edition,
  type Feature,
  type LicenceStatus,
} from "@/lib/licence/model"
import { useAction } from "@/lib/use-action"
import { activateLicenceAction, deactivateLicenceAction } from "./actions"
import { formatDate, formatDateTime } from "@/lib/dates"

export type LicenceView = {
  ref: string
  customerName: string
  edition: Edition
  status: LicenceStatus
  source: string
  activatedAt: string | null
  expiresAt: string | null
  features: readonly Feature[]
  maxUsers: number | null
  revokedReason: string | null
}
type EventView = { id: string; action: string; from: string | null; to: string | null; actor: string; at: string }

const STATUS_TONE: Record<LicenceStatus, string> = {
  active: "bg-success-soft text-success border-success/40",
  pending: "bg-warning-soft text-warning border-warning/40",
  suspended: "bg-warning-soft text-warning border-warning/40",
  expired: "bg-destructive-soft text-destructive border-destructive/40",
  revoked: "bg-destructive-soft text-destructive border-destructive/40",
  deactivated: "bg-muted text-muted-foreground border-border",
}
const STATUS_HELP: Record<LicenceStatus, string> = {
  active: "Your organisation is fully licensed.",
  pending: "A licence has been prepared. Enter the licence key you received to activate it.",
  suspended: "Your licence is suspended. Records stay visible and exportable but cannot be changed. Contact support to restore it.",
  expired: "Your licence has expired. Records stay visible but cannot be changed. Enter a new licence key or contact support.",
  revoked: "Your licence was revoked. Records stay visible but cannot be changed. Contact support.",
  deactivated: "Your licence is deactivated. Records stay visible but cannot be changed. Enter your licence key to activate it again.",
}
const fmt = (iso: string | null) =>
  iso ? formatDate(iso) : null
const cap = (v: string) => v.charAt(0).toUpperCase() + v.slice(1).replace(/_/g, " ")

export function LicenceManager({
  licence,
  organisation,
  members,
  enforced,
  trial,
  paidPlan,
  supportEmail,
  events,
}: {
  licence: LicenceView | null
  organisation: { id: string; name: string }
  /** Active (can sign in) members, deactivated members and pending invitations; previews excluded, each person once. */
  members: { active: number; deactivated: number; invited: number }
  enforced: boolean
  /** A trial workspace: what its banner says too. */
  trial: string | null
  /** The licence was bought as a plan: the plan panel above says what happens next. */
  paidPlan: boolean
  supportEmail: string | null
  events: EventView[]
}) {
  const [token, setToken] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useAction()
  const canEnter = !licence || ["pending", "expired", "deactivated", "active"].includes(licence.status)
  const seatsUsed = members.active + members.invited
  const seatDetail = [
    `${members.active} active ${members.active === 1 ? "member" : "members"}`,
    members.invited ? `${members.invited} pending ${members.invited === 1 ? "invitation" : "invitations"}` : null,
    members.deactivated ? `${members.deactivated} deactivated (no seat)` : null,
  ]
    .filter(Boolean)
    .join(" · ")
  // No licence on an installation that does not enforce licences: the organisation runs normally with everything included, so say so
  // instead of a bare "Not licensed".
  const unrestricted = !licence && !enforced

  function activate() {
    setError(null)
    start(async () => {
      const r = await activateLicenceAction({ token })
      if (!r.ok) return setError(r.error)
      setToken("")
      toast.success("Licence activated.", { description: "The features it covers are available now." })
    })
  }

  async function deactivate() {
    const ok = await confirmDialog({
      title: "Deactivate this licence?",
      description: "Your records are kept, but the organisation becomes read-only until the licence is activated again with its key.",
      confirmLabel: "Deactivate",
      destructive: true,
    })
    if (!ok) return
    start(async () => {
      const r = await deactivateLicenceAction()
      if (!r.ok) return void toast.error(r.error)
      toast.success("Licence deactivated.", { description: "You can activate a licence again at any time." })
    })
  }

  return (
    <div className="max-w-4xl space-y-4">
      {!enforced && licence && (
        <p className="rounded-lg border border-dashed px-3 py-2 text-body-sm text-muted-foreground">
          Licence limits are not being enforced on this installation, so every feature stays available. The details below still describe
          your licence.
        </p>
      )}

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle>{licence ? `${cap(licence.edition)} edition` : unrestricted ? "Full access (no licence required)" : "No licence yet"}</CardTitle>
            <Badge
              variant="outline"
              className={licence ? STATUS_TONE[licence.status] : unrestricted ? STATUS_TONE.active : ""}
              data-testid="licence-status"
            >
              {licence ? LICENCE_STATUS_LABEL[licence.status] : unrestricted ? "Unrestricted" : "Not licensed"}
            </Badge>
          </div>
          <CardDescription>
            {licence
              ? (trial ?? (paidPlan ? "This licence comes with your plan above." : null) ?? STATUS_HELP[licence.status])
              : unrestricted
                ? "This installation does not require a licence key, so your organisation has every feature and no user limit. If you have been issued a licence key you can still enter it below."
                : "Enter the licence key issued for this organisation to activate it."}
          </CardDescription>
        </CardHeader>
        {!licence && (
          <CardContent>
            <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
              <Item label="Users" value={unrestricted ? `${seatsUsed} in use · no limit` : `${seatsUsed} in use`} />
              <Item label="Seat details" value={seatDetail} />
            </dl>
          </CardContent>
        )}
        {licence && (
          <CardContent className="space-y-4">
            <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
              <Item label="Licensed to" value={licence.customerName} />
              <Item label="Licence reference" value={licence.ref} mono />
              <Item label="Activated" value={fmt(licence.activatedAt) ?? "Not yet"} />
              <Item label={trial ? "Trial ends" : "Valid until"} value={fmt(licence.expiresAt) ?? "No expiry (one-time licence)"} />
              <Item
                label="Users"
                value={
                  licence.maxUsers === null
                    ? `${seatsUsed} in use · unlimited`
                    : `${seatsUsed} of ${licence.maxUsers} seats in use${seatsUsed >= licence.maxUsers ? " (limit reached)" : ""}`
                }
              />
              <Item label="Seat details" value={seatDetail} />
              <Item label="Issued by" value={paidPlan ? "Your plan payment" : licence.source === "platform" ? "Meptor administrator" : "Signed licence key"} />
            </dl>
            {licence.revokedReason && <p className="text-body-sm text-muted-foreground">Reason given: {licence.revokedReason}</p>}
            <div>
              <h3 className="mb-1.5 text-label font-medium">Included</h3>
              <ul className="flex flex-wrap gap-1.5">
                {licence.features.map((f) => (
                  <li key={f}>
                    <Badge variant="secondary">{FEATURE_LABEL[f]}</Badge>
                  </li>
                ))}
              </ul>
              <p className="mt-1.5 text-caption text-muted-foreground">{EDITION_DEFINITIONS[licence.edition].description}</p>
            </div>
            {licence.status === "active" && !paidPlan && (
              <Button type="button" variant="outline" size="sm" onClick={deactivate} disabled={pending}>
                Deactivate licence
              </Button>
            )}
          </CardContent>
        )}
      </Card>

      {canEnter && licence?.status !== "active" && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <KeyRoundIcon className="size-4" aria-hidden /> Activate with a licence key
            </CardTitle>
            <CardDescription>
              Paste the key you received. It is checked on this server, tied to your organisation, and only a fingerprint of it is kept.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <label htmlFor="licence-token" className="sr-only">
              Licence key
            </label>
            <Textarea
              id="licence-token"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              rows={4}
              placeholder="MEPLIC1.…"
              autoComplete="off"
              spellCheck={false}
              className="font-mono text-xs"
            />
            {error && (
              <p role="alert" className="text-body-sm text-destructive">
                {error}
              </p>
            )}
            <Button type="button" onClick={activate} disabled={pending || token.trim().length < 20}>
              {pending && <LoaderCircleIcon className="size-4 animate-spin" aria-hidden />}
              Activate
            </Button>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>For your licence request</CardTitle>
          <CardDescription>
            Quote these when asking for a licence key. A key only works for the organisation it was issued for.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
            <Item label="Organisation" value={organisation.name} />
            <Item label="Organisation ID" value={organisation.id} mono copy />
          </dl>
          <p className="text-body-sm text-muted-foreground">
            {supportEmail ? (
              <>
                Licence support:{" "}
                <a className="underline" href={`mailto:${supportEmail}`}>
                  {supportEmail}
                </a>
              </>
            ) : (
              "Contact your Meptor representative for licence support."
            )}
          </p>
        </CardContent>
      </Card>

      {events.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Licence history</CardTitle>
            <CardDescription>The latest {events.length === 50 ? "50 " : ""}changes to this licence.</CardDescription>
          </CardHeader>
          <CardContent>
            <ol className="divide-y">
              {events.map((e) => (
                <li key={e.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 py-2 text-body-sm">
                  <span className="font-medium">
                    {cap(e.action)}
                    {e.from && e.to && e.from !== e.to ? (
                      <span className="font-normal text-muted-foreground">
                        {" "}
                        · {e.from} → {e.to}
                      </span>
                    ) : null}
                  </span>
                  <span className="text-muted-foreground">
                    {e.actor === "platform" ? "Meptor administrator" : "Your organisation"} · {formatDateTime(e.at)}
                  </span>
                </li>
              ))}
            </ol>
          </CardContent>
        </Card>
      )}
    </div>
  )
}

function Item({ label, value, mono, copy }: { label: string; value: string; mono?: boolean; copy?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="text-caption text-muted-foreground">{label}</dt>
      <dd className={`flex items-center gap-1.5 break-all text-body-sm ${mono ? "font-mono" : ""}`}>
        {value}
        {copy && (
          <button
            type="button"
            aria-label={`Copy ${label}`}
            className="rounded p-1 text-muted-foreground hover:bg-accent"
            onClick={() =>
              void navigator.clipboard?.writeText(value).then(() => toast.success("Copied.", { description: "It is on your clipboard." }))
            }
          >
            <CopyIcon className="size-3.5" aria-hidden />
          </button>
        )}
      </dd>
    </div>
  )
}
