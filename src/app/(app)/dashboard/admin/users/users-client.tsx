"use client"

import { useState } from "react"
import type { ColumnDef } from "@tanstack/react-table"
import { KeyRoundIcon, MoreHorizontalIcon, SendIcon, UserPlusIcon } from "lucide-react"
import { toast } from "sonner"
import { DataTable, SortHeader } from "@/components/data-table"
import { StatusBadge } from "@/components/status-badge"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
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
import { assignableOrgRoles, isPrivilegedOrgRole, TEAM_STATUS_LABEL, type TeamStatus } from "@/lib/team/rules"
import { createUser, resetPassword, setMemberActive } from "./actions"
import { SelectField, SubmitButton, TextField, ValidatedForm, useFormValue, validators } from "@/components/form/form-kit"

function randomPassword() {
  const a = new Uint8Array(12)
  crypto.getRandomValues(a)
  return Array.from(a, (b) => "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789"[b % 56]).join("") + "-7"
}

export function AddUserDialog({ disabled = false }: { disabled?: boolean }) {
  const [open, setOpen] = useState(false)
  const [added, setAdded] = useState<{ email: string; password: string } | null>(null)
  const [name, setName] = useState("")
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const reset = () => {
    setAdded(null)
    setName("")
    setEmail("")
    setPassword("")
  }
  const canCreate = name.trim().length >= 2 && !validators.email(email, {}) && password.length >= 12
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o)
        if (!o) reset()
      }}
    >
      <DialogTrigger
        render={
          <Button
            size="lg"
            disabled={disabled}
            title={disabled ? "Team changes are paused until the database setup is finished." : undefined}
          />
        }
      >
        <UserPlusIcon />
        Add user
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{added ? "User added" : "Add a user"}</DialogTitle>
          <DialogDescription>
            {added
              ? "They can sign in now. Share the email and temporary password with them securely."
              : "Creates a sign-in and adds the person to your organisation with this role. They can sign in straight away."}
          </DialogDescription>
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
              <Button type="button" variant="outline" size="lg" className="shrink-0" onClick={() => setPassword(randomPassword())}>
                Generate
              </Button>
            </div>
            <DialogFooter className="sm:col-span-2">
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
      </DialogContent>
    </Dialog>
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
type Dialog_ = { type: "role" | "remove" | "deactivate" | "activate" | "revoke" | "resend" | "password"; row: TeamRow } | null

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
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    })
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>
    return res.ok ? { ok: true, data } : { ok: false, error: typeof data.error === "string" ? data.error : "That did not work. Try again." }
  } catch {
    return { ok: false, error: "Could not reach the server. Check your connection and try again." }
  }
}

function RowActions({ row, viewer, onOpen }: { row: TeamRow; viewer: Viewer; onOpen: (d: Dialog_) => void }) {
  const canTouch = row.role !== "owner" || viewer.role === "owner"
  const items: React.ReactNode[] = []
  if (row.kind === "member" && !row.isMe && canTouch) {
    items.push(
      <DropdownMenuItem key="role" onClick={() => onOpen({ type: "role", row })}>
        Change role…
      </DropdownMenuItem>,
    )
    items.push(
      <DropdownMenuItem key="pw" onClick={() => onOpen({ type: "password", row })}>
        <KeyRoundIcon />
        Reset password
      </DropdownMenuItem>,
    )
    items.push(<DropdownMenuSeparator key="s" />)
    items.push(
      row.status === "active" ? (
        <DropdownMenuItem key="act" variant="destructive" onClick={() => onOpen({ type: "deactivate", row })}>
          Deactivate…
        </DropdownMenuItem>
      ) : (
        <DropdownMenuItem key="act" onClick={() => onOpen({ type: "activate", row })}>
          Activate
        </DropdownMenuItem>
      ),
    )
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
          <Button variant={destructive ? "destructive" : "default"} onClick={onConfirm} disabled={busy}>
            {busy && <Spinner />}
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function TeamTable({ data, viewer }: { data: TeamRow[]; viewer: Viewer }) {
  const [dialog, setDialog] = useState<Dialog_>(null)
  const [busy, setBusy] = useState(false)
  const [newRole, setNewRole] = useState<OrgRole>("viewer")
  const [pw, setPw] = useState("")
  const [link, setLink] = useState<string | null>(null)
  const assignable = assignableOrgRoles(viewer.role)
  const row = dialog?.row

  const close = () => {
    setDialog(null)
    setLink(null)
  }
  const open = (d: Dialog_) => {
    if (d?.type === "role") setNewRole(assignable.find((r) => r !== d.row.role) ?? "viewer")
    if (d?.type === "password") setPw(randomPassword())
    setDialog(d)
  }
  async function run(
    p: Promise<{ ok: boolean; error?: string; data?: Record<string, unknown> }>,
    success: string,
    keepOpen?: (d: Record<string, unknown>) => void,
  ) {
    setBusy(true)
    const r = await p
    setBusy(false)
    if (!r.ok) return toast.error(r.error)
    toast.success(success)
    // No router.refresh(): the action's revalidatePath already sends this page's fresh content back with its response (double refresh = slow save).
    if (keepOpen && r.data) keepOpen(r.data)
    else close()
  }

  const columns: ColumnDef<TeamRow, unknown>[] = [
    {
      accessorKey: "name",
      header: ({ column }) => <SortHeader column={column} title="Member" />,
      cell: ({ row: r }) => (
        <div className="min-w-0">
          <div className="truncate font-medium">
            {r.original.name} {r.original.isMe && <span className="text-xs font-normal text-muted-foreground">(you)</span>}
          </div>
          <div className="truncate text-xs text-muted-foreground">{r.original.email}</div>
        </div>
      ),
      meta: { label: "Member" },
    },
    {
      accessorKey: "role",
      header: "Role",
      cell: ({ row: r }) => (
        <Badge variant={r.original.role === "owner" || r.original.role === "admin" ? "default" : "secondary"}>
          {isOrgRole(r.original.role) ? ORG_ROLE_LABEL[r.original.role] : r.original.role}
        </Badge>
      ),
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
      cell: ({ row: r }) => new Date(r.original.at).toLocaleDateString("en-IN", { dateStyle: "medium" }),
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
  return (
    <>
      <DataTable
        columns={columns}
        data={data}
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
        mobileHidden={["at", "role"]}
      />

      <Confirm
        open={dialog?.type === "role"}
        title="Change role"
        description={row ? `Choose what ${who} can do in this organisation. The change applies the next time they open a page.` : ""}
        confirmLabel="Change role"
        busy={busy}
        onClose={close}
        onConfirm={() => row && run(call(`/api/organisations/current/members/${row.id}`, "PATCH", { role: newRole }), "Role updated.")}
      >
        <Field>
          <FieldLabel>New role</FieldLabel>
          <Select value={newRole} onValueChange={(v) => setNewRole(v as OrgRole)}>
            <SelectTrigger className="w-full" aria-label="New role">
              <SelectValue>{ORG_ROLE_LABEL[newRole]}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {assignable
                .filter((r) => r !== row?.role)
                .map((r) => (
                  <SelectItem key={r} value={r}>
                    {ORG_ROLE_LABEL[r]}
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>
          <FieldDescription>
            {newRole === "owner" ? "Owner: everything an Administrator can do, plus deleting the organisation." : ROLE_DESCRIPTION[newRole]}
          </FieldDescription>
        </Field>
        {row && (isPrivilegedOrgRole(row.role) || isPrivilegedOrgRole(newRole)) && (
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
        onConfirm={() =>
          row &&
          run(
            setMemberActive({ memberId: row.id, active: false }).then((r) => ({ ok: r.ok, error: r.ok ? undefined : r.error })),
            "Account deactivated.",
          )
        }
      />
      <Confirm
        open={dialog?.type === "activate"}
        title="Activate account"
        description={`${who} will be able to sign in again with their current role.`}
        confirmLabel="Activate"
        busy={busy}
        onClose={close}
        onConfirm={() =>
          row &&
          run(
            setMemberActive({ memberId: row.id, active: true }).then((r) => ({ ok: r.ok, error: r.ok ? undefined : r.error })),
            "Account activated.",
          )
        }
      />
      <Confirm
        open={dialog?.type === "remove"}
        title="Remove from organisation"
        description={`${who} loses all access to this organisation. Their account, the records they created and the audit history stay; you can invite them again later.`}
        confirmLabel="Remove"
        destructive
        busy={busy}
        onClose={close}
        onConfirm={() => row && run(call(`/api/organisations/current/members/${row.id}`, "DELETE"), "Member removed.")}
      />
      <Confirm
        open={dialog?.type === "revoke"}
        title="Revoke invitation"
        description={`The link sent to ${row?.email ?? ""} stops working. You can send a new invitation later.`}
        confirmLabel="Revoke"
        destructive
        busy={busy}
        onClose={close}
        onConfirm={() => row && run(call(`/api/organisations/current/invitations/${row.id}`, "DELETE"), "Invitation revoked.")}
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
              run(call(`/api/organisations/current/invitations/${row.id}/resend`, "POST"), "Invitation resent.", (d) =>
                setLink(typeof d.acceptUrl === "string" ? d.acceptUrl : null),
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
