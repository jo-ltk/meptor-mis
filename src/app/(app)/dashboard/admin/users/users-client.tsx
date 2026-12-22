"use client"

import { formatDate } from "@/lib/dates"
import { useLayoutEffect, useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import type { ColumnDef } from "@tanstack/react-table"
import { KeyRoundIcon, MoreHorizontalIcon, SendIcon, UserPlusIcon } from "lucide-react"
import { toast } from "sonner"
import { DataTable, SortHeader } from "@/components/data-table"
import { StatusBadge } from "@/components/status-badge"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import {
  Dialog as SdkDialog,
  DialogBackdrop as SdkDialogBackdrop,
  DialogContent as SdkDialogContent,
  DialogDescription as SdkDialogDescription,
  DialogTitle as SdkDialogTitle,
} from "@ui-sdk/react/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Spinner } from "@/components/ui/spinner"
import { ROLE_DESCRIPTION, ROLE_LABEL, ROLES } from "@/lib/permissions"
import { isOrgRole, ORG_ROLE_LABEL, ORG_ROLES, type OrgRole } from "@/lib/organisation-invitations"
import { assignableOrgRoles, isLikelyTestAccount, isPrivilegedOrgRole, memberActionBlocks, TEAM_STATUS_LABEL, type TeamStatus } from "@/lib/team/rules"
import { createUser, resetPassword, setMemberActive, updateMemberDetails } from "./actions"
import { teamCountChange } from "@/lib/team/counts"
import { useReportTeamCounts } from "./team-counts"
import { unconfirmedHides, useRefreshUntilConfirmed } from "@/lib/use-refresh-until-confirmed"
import { SelectField, SubmitButton, TextField, ValidatedForm, useFormValue, validators } from "@/components/form/form-kit"

function randomPassword() {
  const a = new Uint8Array(12)
  crypto.getRandomValues(a)
  return Array.from(a, (b) => "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789"[b % 56]).join("") + "-7"
}

export function AddUserDialog({ disabled = false }: { disabled?: boolean }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [added, setAdded] = useState<{ email: string; password: string } | null>(null)
  const [name, setName] = useState("")
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [pendingAdd, setPendingAdd] = useState(false)
  // Members chip + team list are server-rendered; one refresh can land stale, so keep
  // refreshing briefly after a create until they include the new user (TEST17).
  useRefreshUntilConfirmed(router, pendingAdd, 12_000)
  const reset = () => {
    setAdded(null)
    setName("")
    setEmail("")
    setPassword("")
  }
  const canCreate = name.trim().length >= 2 && !validators.email(email, {}) && password.length >= 12
  // ui-sdk dialog (as the income record editor): the form's ui-sdk role select opens inside it as a nested popup. In a
  // Base UI dialog a pick in that popup counted as a press outside the dialog, so the chosen role could be lost.
  return (
    <>
      <Button
        size="lg"
        disabled={disabled}
        title={disabled ? "Team changes are paused until the database setup is finished." : undefined}
        onClick={() => setOpen(true)}
      >
        <UserPlusIcon />
        Add user
      </Button>
      <SdkDialog
        open={open}
        onOpenChange={(o) => {
          setOpen(o)
          if (!o) reset()
        }}
      >
        <SdkDialogBackdrop className="fixed inset-0 z-50 bg-foreground/30 transition-opacity duration-200 data-ending-style:opacity-0 data-starting-style:opacity-0 motion-reduce:transition-none" />
        <SdkDialogContent className="fixed top-1/2 left-1/2 z-50 m-0 grid max-h-[calc(100dvh-1rem)] w-[min(32rem,calc(100vw-1rem))] -translate-x-1/2 -translate-y-1/2 gap-4 overflow-y-auto rounded-xl border border-border bg-popover p-4 text-sm text-popover-foreground [&_label]:text-popover-foreground [&_input]:bg-background [&_input]:text-foreground shadow-pop transition-[opacity,scale] duration-200 data-ending-style:scale-96 data-ending-style:opacity-0 data-starting-style:scale-96 data-starting-style:opacity-0 motion-reduce:transition-none">
          <DialogHeader>
            <SdkDialogTitle className="text-base leading-none font-medium">{added ? "User added" : "Add a user"}</SdkDialogTitle>
            <SdkDialogDescription className="text-sm text-muted-foreground">
              {added
                ? "They can sign in now. Share the email and temporary password with them securely."
                : "Creates a sign-in and adds the person to your organisation with this role. They can sign in straight away."}
            </SdkDialogDescription>
          </DialogHeader>
          {added ? (
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="u-done-email">Email</FieldLabel>
                <Input id="u-done-email" readOnly value={added.email} onFocus={(e) => e.currentTarget.select()} />
              </Field>
              <Field>
                <FieldLabel htmlFor="u-done-pw">Temporary password</FieldLabel>
                <Input id="u-done-pw" readOnly value={added.password} onFocus={(e) => e.currentTarget.select()} />
              </Field>
            </FieldGroup>
          ) : null}
          {!added && (
            <ValidatedForm
              action={async (formData) => {
                const input = {
                  name: String(formData.get("name") ?? ""),
                  email: String(formData.get("email") ?? ""),
                  role: String(formData.get("role") ?? "viewer") as (typeof ROLES)[number],
                  password: String(formData.get("password") ?? ""),
                }
                const r = await createUser(input)
                if (!r.ok) return { error: r.error }
                toast.success(`${input.email} was added.`, { description: "Share the temporary password shown here with them." })
                // Members count + team list behind this dialog must include the new user at once.
                router.refresh()
                setPendingAdd(true)
                setTimeout(() => setPendingAdd(false), 12_000)
                setAdded({ email: input.email, password: input.password })
                setPassword("")
              }}
              errorTitle="User not created"
              className="grid gap-x-4 gap-y-3 sm:grid-cols-2"
            >
              <TextField
                name="name"
                label="Full name"
                required
                validate={(v) => (v.trim().length >= 2 ? null : "Enter a name.")}
                value={name}
                onTextChange={setName}
              />
              <TextField
                name="email"
                label="Email"
                required
                type="email"
                inputMode="email"
                validate={validators.email}
                value={email}
                onTextChange={setEmail}
              />
              <SelectField
                name="role"
                label="Role"
                required
                options={ROLES.map((role) => ({ value: role, label: ROLE_LABEL[role] }))}
                defaultValue="viewer"
                hint={<RoleHint />}
              />
              <div className="flex items-end gap-2">
                <TextField
                  name="password"
                  label="Temporary password"
                  required
                  type="password"
                  autoComplete="new-password"
                  validate={(v) => (v.length >= 12 ? null : "Use at least 12 characters.")}
                  value={password}
                  onTextChange={setPassword}
                  className="min-w-0 flex-1"
                />
                <Button
                  type="button"
                  variant="outline"
                  size="lg"
                  // Explicit hex: this dialog inherits hero-scope tokens (near-white --foreground),
                  // so token classes rendered Generate white-on-white in production.
                  className="shrink-0 border-[#8b9799] bg-white font-semibold text-[#0c2328] shadow-xs hover:bg-[#e7f3f2] hover:text-[#0c2328] dark:border-[#5e7a7d] dark:bg-[#10272c] dark:text-[#e8f0ef] dark:hover:bg-[#193439] dark:hover:text-[#e8f0ef]"
                  onClick={() => setPassword(randomPassword())}
                >
                  Generate
                </Button>
              </div>
              <DialogFooter className="sm:col-span-2">
                <Button
                  type="button"
                  variant="outline"
                  size="lg"
                  onClick={() => {
                    setOpen(false)
                    reset()
                  }}
                >
                  Cancel
                </Button>
                <SubmitButton disabled={!canCreate}>Create user</SubmitButton>
              </DialogFooter>
            </ValidatedForm>
          )}
          {added && (
            <DialogFooter>
              <Button
                type="button"
                onClick={() => {
                  setOpen(false)
                  reset()
                }}
              >
                Done
              </Button>
            </DialogFooter>
          )}
        </SdkDialogContent>
      </SdkDialog>
    </>
  )
}

export type TeamRow = {
  kind: "member" | "invitation"
  id: string
  userId?: string
  name: string
  email: string
  role: string
  status: TeamStatus
  /** Joined (members) or invited (invitations) date. */
  at: string
  isMe: boolean
}

type Viewer = { role: string; userId: string }
type Dialog_ = { type: "details" | "role" | "remove" | "deactivate" | "activate" | "revoke" | "resend" | "password"; row: TeamRow } | null

const STATUS_TONE: Record<TeamStatus, "success" | "destructive" | "warning" | "neutral"> = {
  active: "success",
  deactivated: "destructive",
  pending: "warning",
  expired: "neutral",
  revoked: "neutral",
  accepted: "success",
}

async function call(url: string, method: string, body?: unknown): Promise<{ ok: boolean; error?: string; data?: Record<string, unknown> }> {
  try {
    const res = await fetch(url, {
      method,
      signal: AbortSignal.timeout(20_000),
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    })
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>
    return res.ok ? { ok: true, data } : { ok: false, error: typeof data.error === "string" ? data.error : "That did not work. Try again." }
  } catch {
    return { ok: false, error: "The server did not answer. Reload the page to see whether the change was saved, then try again if it was not." }
  }
}

/** A menu label, with the reason under it when the action is unavailable. */
function WithReason({ reason, children }: { reason: string | null; children: React.ReactNode }) {
  if (!reason) return children
  return (
    <span className="grid max-w-64 gap-0.5">
      <span>{children}</span>
      <span className="text-caption whitespace-normal">{reason}</span>
    </span>
  )
}

function RowActions({ row, viewer, onOpen }: { row: TeamRow; viewer: Viewer; onOpen: (d: Dialog_) => void }) {
  const canTouch = row.role !== "owner" || viewer.role === "owner"
  const items: React.ReactNode[] = []
  if (row.kind === "member" && (row.isMe || canTouch)) {
    // Your own row has this too, so the actions menu never disappears from a one-person list.
    items.push(
      <DropdownMenuItem key="details" onClick={() => onOpen({ type: "details", row })}>
        Edit details…
      </DropdownMenuItem>,
    )
  }
  if (row.kind === "member") {
    const blocked = memberActionBlocks({ actorRole: viewer.role, isMe: row.isMe, targetRole: row.role })
    const full = !row.isMe && canTouch
    items.push(
      <DropdownMenuItem key="role" disabled={!!blocked.role} onClick={() => onOpen({ type: "role", row })}>
        <WithReason reason={blocked.role}>Change role…</WithReason>
      </DropdownMenuItem>,
    )
    if (full)
      items.push(
        <DropdownMenuItem key="pw" onClick={() => onOpen({ type: "password", row })}>
          <KeyRoundIcon />
          Reset password
        </DropdownMenuItem>,
      )
    items.push(<DropdownMenuSeparator key="s" />)
    items.push(
      row.status === "active" || blocked.deactivate ? (
        <DropdownMenuItem
          key="act"
          variant="destructive"
          disabled={!!blocked.deactivate}
          onClick={() => onOpen({ type: "deactivate", row })}
        >
          <WithReason reason={blocked.deactivate}>Deactivate…</WithReason>
        </DropdownMenuItem>
      ) : (
        <DropdownMenuItem key="act" onClick={() => onOpen({ type: "activate", row })}>
          Activate
        </DropdownMenuItem>
      ),
    )
    if (full)
      items.push(
        <DropdownMenuItem key="rm" variant="destructive" onClick={() => onOpen({ type: "remove", row })}>
          Remove from organisation…
        </DropdownMenuItem>,
      )
  }
  if (row.kind === "invitation" && (row.status === "pending" || row.status === "expired")) {
    items.push(
      <DropdownMenuItem key="re" onClick={() => onOpen({ type: "resend", row })}>
        <SendIcon />
        Resend invitation
      </DropdownMenuItem>,
    )
    items.push(
      <DropdownMenuItem key="rv" variant="destructive" onClick={() => onOpen({ type: "revoke", row })}>
        Revoke invitation…
      </DropdownMenuItem>,
    )
  }
  if (!items.length) return null
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label={`Actions for ${row.name}`} />}>
        <MoreHorizontalIcon />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-56">
        {items}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function Confirm({
  open,
  title,
  description,
  confirmLabel,
  destructive,
  busy,
  onConfirm,
  onClose,
  children,
  confirmDisabled = false,
}: {
  open: boolean
  title: string
  description: React.ReactNode
  confirmLabel: string
  destructive?: boolean
  busy: boolean
  onConfirm: () => void
  onClose: () => void
  children?: React.ReactNode
  /** Keeps the confirm button off until the dialog has a valid, explicit choice. */
  confirmDisabled?: boolean
}) {
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o && !busy) onClose()
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {children}
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant={destructive ? "destructive" : "default"} onClick={onConfirm} disabled={busy || confirmDisabled}>
            {busy && <Spinner />}
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function TeamTable({ data, viewer }: { data: TeamRow[]; viewer: Viewer }) {
  const router = useRouter()
  const [dialog, setDialog] = useState<Dialog_>(null)
  const [busy, setBusy] = useState(false)
  // Starts at the member's CURRENT role: the admin must pick a different one explicitly (never pre-selects a higher role).
  const [newRole, setNewRole] = useState<OrgRole | null>(null)
  // Rows removed/revoked or re-roled in this session, applied over the server data until the refreshed page arrives.
  const [hidden, setHidden] = useState<Set<string>>(() => new Set())
  const [roleOverride, setRoleOverride] = useState<Record<string, string>>({})
  const [statusOverride, setStatusOverride] = useState<Record<string, TeamStatus>>({})
  // Fresh server rows supersede the optimistic hide/overrides (a re-invited or re-activated person
  // must not stay hidden / mislabelled for the rest of the session).
  const [seenData, setSeenData] = useState(data)
  if (data !== seenData) {
    setSeenData(data)
    // Only drop optimistic state fresh rows confirm; a stale payload resurrecting a removed
    // member (and the Members count) was TEST17. Unconfirmed entries stay and poll below.
    const keepHidden = unconfirmedHides(hidden, data)
    if (keepHidden !== hidden) setHidden(new Set(keepHidden))
    const keepRole = Object.fromEntries(
      Object.entries(roleOverride).filter(([id, role]) => data.find((r) => r.id === id)?.role !== role),
    )
    if (Object.keys(keepRole).length !== Object.keys(roleOverride).length) setRoleOverride(keepRole)
    const keepStatus = Object.fromEntries(
      Object.entries(statusOverride).filter(([id, status]) => data.find((r) => r.id === id)?.status !== status),
    ) as Record<string, TeamStatus>
    if (Object.keys(keepStatus).length !== Object.keys(statusOverride).length) setStatusOverride(keepStatus)
  }
  // A saved name is confirmed like the rest: kept for good it hid a later rename by someone else.
  const [nameOverride, setNameOverride] = useState<Record<string, string>>({})
  const namesLeft = Object.entries(nameOverride).filter(([id, saved]) => data.some((r) => r.id === id && r.name !== saved))
  if (namesLeft.length !== Object.keys(nameOverride).length) setNameOverride(Object.fromEntries(namesLeft))
  useRefreshUntilConfirmed(
    router,
    namesLeft.length > 0 ||
      hidden.size > 0 || Object.keys(roleOverride).length > 0 || Object.keys(statusOverride).length > 0,
  )
  const [pw, setPw] = useState("")
  const [name, setName] = useState("")
  const [link, setLink] = useState<string | null>(null)
  const assignable = assignableOrgRoles(viewer.role)
  const row = dialog?.row

  const close = () => {
    setDialog(null)
    setLink(null)
  }
  const open = (d: Dialog_) => {
    if (d?.type === "role")
      setNewRole(isOrgRole(roleOverride[d.row.id] ?? d.row.role) ? ((roleOverride[d.row.id] ?? d.row.role) as OrgRole) : null)
    if (d?.type === "password") setPw(randomPassword())
    if (d?.type === "details") setName(nameOverride[d.row.id] ?? d.row.name)
    setDialog(d)
  }
  async function run(
    p: Promise<{ ok: boolean; error?: string; data?: Record<string, unknown> }>,
    success: string,
    keepOpen?: (d: Record<string, unknown>) => void,
    opts: { viaRoute?: boolean; onSuccess?: () => void } = {},
  ) {
    setBusy(true)
    const r = await p
    setBusy(false)
    if (!r.ok) return toast.error(r.error)
    toast.success(success)
    opts.onSuccess?.()
    // Always refresh: the Members/Invited/Deactivated chips above the table are server-rendered, and
    // relying on the action's revalidatePath alone left them stale until a manual reload (route
    // handlers never send fresh content back at all). The optimistic state shows the row change at once.
    router.refresh()
    if (keepOpen && r.data) keepOpen(r.data)
    else close()
  }

  const rows = useMemo(() => {
    const seen = new Set<string>()
    const out: TeamRow[] = []
    for (const r of data) {
      if (hidden.has(r.id)) continue
      // One row per person: never list the same account twice.
      const key = r.kind === "member" ? `u:${r.userId ?? r.id}` : `i:${r.id}`
      if (seen.has(key)) continue
      seen.add(key)
      out.push({
        ...r,
        ...(roleOverride[r.id] ? { role: roleOverride[r.id] } : {}),
        ...(nameOverride[r.id] ? { name: nameOverride[r.id] } : {}),
        ...(statusOverride[r.id] ? { status: statusOverride[r.id] } : {}),
      })
    }
    return out
  }, [data, hidden, roleOverride, statusOverride, nameOverride])
  // Before paint, so the chips and the table never show two different counts.
  const reportCounts = useReportTeamCounts()
  useLayoutEffect(() => reportCounts(teamCountChange(data, rows)), [reportCounts, data, rows])
  const hide = (id: string) => setHidden((prev) => new Set(prev).add(id))

  const columns: ColumnDef<TeamRow, unknown>[] = [
    {
      accessorKey: "name",
      header: ({ column }) => <SortHeader column={column} title="Member" />,
      cell: ({ row: r }) => (
        <div className="min-w-0">
          <div className="truncate font-medium">
            {r.original.name} {r.original.isMe && <span className="text-xs font-normal text-muted-foreground">(you)</span>}
            {r.original.kind === "member" && isLikelyTestAccount(r.original.email) && <TestAccountBadge />}
          </div>
          <div className="text-xs break-all text-muted-foreground">{r.original.email}</div>
        </div>
      ),
      meta: { label: "Member" },
    },
    {
      accessorKey: "role",
      header: "Role",
      cell: ({ row: r }) => <RoleBadge role={r.original.role} />,
      meta: { label: "Role" },
    },
    {
      accessorKey: "status",
      header: "Status",
      cell: ({ row: r }) => <StatusBadge tone={STATUS_TONE[r.original.status]}>{TEAM_STATUS_LABEL[r.original.status]}</StatusBadge>,
      meta: { label: "Status" },
    },
    {
      accessorKey: "at",
      header: ({ column }) => <SortHeader column={column} title="Joined / invited" />,
      cell: ({ row: r }) => formatDate(r.original.at),
      meta: { label: "Joined / invited" },
    },
    {
      id: "actions",
      header: "",
      enableHiding: false,
      cell: ({ row: r }) => (
        <div className="flex justify-end">
          <RowActions row={r.original} viewer={viewer} onOpen={open} />
        </div>
      ),
    },
  ]

  const who = row ? `${row.name} (${row.email})` : ""
  const currentRole = row ? (roleOverride[row.id] ?? row.role) : null
  return (
    <>
      <DataTable
        columns={columns}
        data={rows}
        searchPlaceholder="Search by name or email…"
        emptyMessage="No team members match."
        facets={[
          { columnId: "role", title: "Role", options: ORG_ROLES.map((r) => ({ value: r, label: ORG_ROLE_LABEL[r] })) },
          {
            columnId: "status",
            title: "Status",
            options: (Object.keys(TEAM_STATUS_LABEL) as TeamStatus[])
              .filter((s) => s !== "accepted")
              .map((s) => ({ value: s, label: TEAM_STATUS_LABEL[s] })),
          },
        ]}
        mobileHidden={["at"]}
        mobileRow={(r) => (
          <div className="flex items-start gap-3">
            <div className="min-w-0 flex-1 space-y-1.5">
              <div className="truncate font-medium">
                {r.name} {r.isMe && <span className="text-xs font-normal text-muted-foreground">(you)</span>}
                {r.kind === "member" && isLikelyTestAccount(r.email) && <TestAccountBadge />}
              </div>
              <div className="text-xs break-all text-muted-foreground">{r.email}</div>
              <div className="flex flex-wrap items-center gap-1.5">
                <RoleBadge role={r.role} />
                <StatusBadge tone={STATUS_TONE[r.status]}>{TEAM_STATUS_LABEL[r.status]}</StatusBadge>
              </div>
            </div>
            <RowActions row={r} viewer={viewer} onOpen={open} />
          </div>
        )}
      />

      <Confirm
        open={dialog?.type === "details"}
        title="Edit details"
        description={row ? `The name shown for ${row.email}. The email address is their sign-in and cannot be changed here.` : ""}
        confirmLabel="Save details"
        busy={busy}
        onClose={close}
        confirmDisabled={name.trim().length < 2}
        onConfirm={() => {
          if (!row) return
          const target = row.id
          const next = name.trim()
          run(
            updateMemberDetails({ memberId: target, name: next }).then((r) => ({ ok: r.ok, error: r.ok ? undefined : r.error })),
            "Details saved.",
            undefined,
            { onSuccess: () => setNameOverride((prev) => ({ ...prev, [target]: next })) },
          )
        }}
      >
        <Field>
          <FieldLabel htmlFor="member-name">Name</FieldLabel>
          <Input id="member-name" value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />
        </Field>
      </Confirm>

      <Confirm
        open={dialog?.type === "role"}
        title="Change role"
        description={row ? `Choose what ${who} can do in this organisation. The change applies the next time they open a page.` : ""}
        confirmLabel="Change role"
        busy={busy}
        onClose={close}
        confirmDisabled={!row || !newRole || newRole === currentRole || !assignable.includes(newRole)}
        onConfirm={() => {
          if (!row || !newRole || newRole === currentRole) return
          const target = row.id
          const role = newRole
          run(call(`/api/organisations/current/members/${target}`, "PATCH", { role }), "Role updated.", undefined, {
            viaRoute: true,
            onSuccess: () => setRoleOverride((prev) => ({ ...prev, [target]: role })),
          })
        }}
      >
        <Field>
          <FieldLabel>Role</FieldLabel>
          <Select value={newRole ?? ""} onValueChange={(v) => setNewRole(isOrgRole(v) ? v : null)}>
            <SelectTrigger className="w-full" aria-label="Role">
              <SelectValue>
                {newRole ? `${ORG_ROLE_LABEL[newRole]}${newRole === currentRole ? " (current)" : ""}` : "Choose a role"}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {currentRole && isOrgRole(currentRole) && !assignable.includes(currentRole) && (
                <SelectItem value={currentRole} disabled>
                  {ORG_ROLE_LABEL[currentRole]} (current)
                </SelectItem>
              )}
              {assignable.map((r) => (
                <SelectItem key={r} value={r}>
                  {ORG_ROLE_LABEL[r]}
                  {r === currentRole ? " (current)" : ""}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <FieldDescription>
            {!newRole
              ? "Pick the role they should have."
              : newRole === currentRole
                ? "This is their current role. Choose a different role to change it."
                : newRole === "owner"
                  ? "Owner: everything an Administrator can do, plus deleting the organisation."
                  : ROLE_DESCRIPTION[newRole]}
          </FieldDescription>
        </Field>
        {row && newRole && newRole !== currentRole && (isPrivilegedOrgRole(currentRole ?? "") || isPrivilegedOrgRole(newRole)) && (
          <p role="alert" className="rounded-lg border border-warning/40 bg-warning/10 p-3 text-body-sm">
            {isPrivilegedOrgRole(newRole)
              ? "This gives full control of the organisation's team, settings and data."
              : "This removes their ability to manage the organisation."}
          </p>
        )}
      </Confirm>

      <Confirm
        open={dialog?.type === "deactivate"}
        title="Deactivate account"
        description={`${who} will be signed out and cannot sign in until you activate them again. Their records, history and audit entries are kept.`}
        confirmLabel="Deactivate"
        destructive
        busy={busy}
        onClose={close}
        onConfirm={() => {
          if (!row) return
          const target = row.id
          run(
            setMemberActive({ memberId: target, active: false }).then((r) => ({ ok: r.ok, error: r.ok ? undefined : r.error })),
            "Account deactivated.",
            undefined,
            { onSuccess: () => setStatusOverride((prev) => ({ ...prev, [target]: "deactivated" })) },
          )
        }}
      />
      <Confirm
        open={dialog?.type === "activate"}
        title="Activate account"
        description={`${who} will be able to sign in again with their current role.`}
        confirmLabel="Activate"
        busy={busy}
        onClose={close}
        onConfirm={() => {
          if (!row) return
          const target = row.id
          run(
            setMemberActive({ memberId: target, active: true }).then((r) => ({ ok: r.ok, error: r.ok ? undefined : r.error })),
            "Account activated.",
            undefined,
            { onSuccess: () => setStatusOverride((prev) => ({ ...prev, [target]: "active" })) },
          )
        }}
      />
      <Confirm
        open={dialog?.type === "remove"}
        title="Remove from organisation"
        description={`${who} loses all access to this organisation. Their account, the records they created and the audit history stay; you can invite them again later.`}
        confirmLabel="Remove"
        destructive
        busy={busy}
        onClose={close}
        onConfirm={() => {
          if (!row) return
          const target = row.id
          run(call(`/api/organisations/current/members/${target}`, "DELETE"), "Member removed.", undefined, {
            viaRoute: true,
            onSuccess: () => hide(target),
          })
        }}
      />
      <Confirm
        open={dialog?.type === "revoke"}
        title="Revoke invitation"
        description={`The link sent to ${row?.email ?? ""} stops working. You can send a new invitation later.`}
        confirmLabel="Revoke"
        destructive
        busy={busy}
        onClose={close}
        onConfirm={() => {
          if (!row) return
          const target = row.id
          run(call(`/api/organisations/current/invitations/${target}`, "DELETE"), "Invitation revoked.", undefined, {
            viaRoute: true,
            onSuccess: () => hide(target),
          })
        }}
      />
      <Confirm
        open={dialog?.type === "resend"}
        title={link ? "Invitation resent" : "Resend invitation"}
        description={
          link
            ? "Share this new link if the e-mail does not arrive. Earlier links no longer work and it is valid for 7 days."
            : `A new link is issued to ${row?.email ?? ""} and the earlier link stops working.`
        }
        confirmLabel={link ? "Done" : "Resend"}
        busy={busy}
        onClose={close}
        onConfirm={() =>
          link
            ? close()
            : row &&
              run(
                call(`/api/organisations/current/invitations/${row.id}/resend`, "POST"),
                "Invitation resent.",
                (d) => setLink(typeof d.acceptUrl === "string" ? d.acceptUrl : null),
                { viaRoute: true },
              )
        }
      >
        {link && (
          <Field>
            <FieldLabel htmlFor="resend-link">Invitation link</FieldLabel>
            <Input id="resend-link" readOnly value={link} onFocus={(e) => e.currentTarget.select()} />
          </Field>
        )}
      </Confirm>
      <Confirm
        open={dialog?.type === "password"}
        title="Reset password"
        description={`${who} is signed out everywhere and must use the new password. Share it securely.`}
        confirmLabel="Reset password"
        busy={busy}
        onClose={close}
        onConfirm={() =>
          row?.userId &&
          pw.length >= 12 &&
          run(
            resetPassword({ userId: row.userId, password: pw }).then((r) => ({ ok: r.ok, error: r.ok ? undefined : r.error })),
            "Password reset.",
          )
        }
      >
        <Field>
          <FieldLabel htmlFor="newpw">New password</FieldLabel>
          <Input id="newpw" type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" />
          <FieldDescription>At least 12 characters.</FieldDescription>
        </Field>
      </Confirm>
    </>
  )
}

/** The description of the role currently chosen in the "Add a user" form. */
function RoleHint() {
  const role = useFormValue("role") as (typeof ROLES)[number] | undefined
  return <>{ROLE_DESCRIPTION[role && role in ROLE_DESCRIPTION ? role : "viewer"]}</>
}

function RoleBadge({ role }: { role: string }) {
  return (
    <Badge variant={role === "owner" || role === "admin" ? "default" : "secondary"}>{isOrgRole(role) ? ORG_ROLE_LABEL[role] : role}</Badge>
  )
}

/** Flags accounts that look like QA/test sign-ins so an administrator can find and remove them. Nothing is changed automatically. */
function TestAccountBadge() {
  return (
    <span
      className="ml-1.5 rounded border border-warning/40 bg-warning/10 px-1 py-px align-middle text-[0.6875rem] font-normal text-foreground"
      title="Looks like a test account. Remove it from the organisation if it is not a real person."
    >
      Test account
    </span>
  )
}
