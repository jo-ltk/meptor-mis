"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { zodResolver } from "@hookform/resolvers/zod"
import type { ColumnDef } from "@tanstack/react-table"
import { KeyRoundIcon, MoreHorizontalIcon, UserPlusIcon } from "lucide-react"
import { Controller, useForm } from "react-hook-form"
import { toast } from "sonner"
import { z } from "zod"
import { DataTable, SortHeader } from "@/components/data-table"
import { StatusBadge } from "@/components/status-badge"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Spinner } from "@/components/ui/spinner"
import { ROLE_DESCRIPTION, ROLE_LABEL, ROLES, type Role } from "@/lib/permissions"
import { createUser, resetPassword, setActive, setRole } from "./actions"

export type UserRow = { id: string; name: string; email: string; role: Role; active: boolean; createdAt: string; isMe: boolean }

const schema = z.object({
  name: z.string().trim().min(2, "Enter a name."),
  email: z.email("Enter a valid email."),
  role: z.enum(ROLES),
  password: z.string().min(12, "Use at least 12 characters."),
})

function randomPassword() {
  const a = new Uint8Array(12)
  crypto.getRandomValues(a)
  return Array.from(a, (b) => "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789"[b % 56]).join("") + "-7"
}

export function AddUserDialog() {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [acceptUrl, setAcceptUrl] = useState<string | null>(null)
  const form = useForm<z.infer<typeof schema>>({ resolver: zodResolver(schema), defaultValues: { name: "", email: "", role: "viewer", password: "" } })
  return (
    <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (!o) setAcceptUrl(null) }}>
      <DialogTrigger render={<Button size="lg" />}>
        <UserPlusIcon />
        Add user
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{acceptUrl ? "Invitation created" : "Add a user"}</DialogTitle>
          <DialogDescription>{acceptUrl ? "Share the temporary password and this invitation link with the person securely. They join the organisation when they sign in and accept it." : "Creates a sign-in and an invitation. The person joins the organisation, with this role, when they accept the invitation. There is no public sign-up."}</DialogDescription>
        </DialogHeader>
        {acceptUrl ? (
          <Field>
            <FieldLabel htmlFor="u-link">Invitation link</FieldLabel>
            <Input id="u-link" readOnly value={acceptUrl} onFocus={(e) => e.currentTarget.select()} />
          </Field>
        ) : null}
        <form
          id="add-user"
          hidden={Boolean(acceptUrl)}
          onSubmit={form.handleSubmit(async (v) => {
            const r = await createUser(v)
            if (!r.ok) return toast.error(r.error)
            toast.success(`${v.email} was invited.`)
            setAcceptUrl(r.data.acceptUrl)
            form.reset()
            router.refresh()
          })}
        >
          <FieldGroup>
            {(["name", "email"] as const).map((n) => (
              <Controller
                key={n}
                name={n}
                control={form.control}
                render={({ field, fieldState }) => (
                  <Field data-invalid={fieldState.invalid}>
                    <FieldLabel htmlFor={`u-${n}`}>{n === "name" ? "Full name" : "Email"}</FieldLabel>
                    <Input id={`u-${n}`} type={n === "email" ? "email" : "text"} {...field} aria-invalid={fieldState.invalid} />
                    {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                  </Field>
                )}
              />
            ))}
            <Controller
              name="role"
              control={form.control}
              render={({ field }) => (
                <Field>
                  <FieldLabel>Role</FieldLabel>
                  <Select value={field.value} onValueChange={field.onChange}>
                    <SelectTrigger className="w-full">
                      <SelectValue>{ROLE_LABEL[field.value]}</SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {ROLES.map((r) => (
                        <SelectItem key={r} value={r}>
                          {ROLE_LABEL[r]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <FieldDescription>{ROLE_DESCRIPTION[field.value]}</FieldDescription>
                </Field>
              )}
            />
            <Controller
              name="password"
              control={form.control}
              render={({ field, fieldState }) => (
                <Field data-invalid={fieldState.invalid}>
                  <FieldLabel htmlFor="u-pw">Temporary password</FieldLabel>
                  <div className="flex gap-2">
                    <Input id="u-pw" {...field} aria-invalid={fieldState.invalid} autoComplete="new-password" />
                    <Button type="button" variant="outline" onClick={() => form.setValue("password", randomPassword(), { shouldValidate: true })}>
                      Generate
                    </Button>
                  </div>
                  {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                </Field>
              )}
            />
          </FieldGroup>
        </form>
        <DialogFooter>
          {acceptUrl ? (
            <Button type="button" onClick={() => { setOpen(false); setAcceptUrl(null) }}>Done</Button>
          ) : (
            <Button type="submit" form="add-user" disabled={form.formState.isSubmitting}>
              {form.formState.isSubmitting && <Spinner />}
              Create user
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function RowActions({ u }: { u: UserRow }) {
  const router = useRouter()
  const [pwOpen, setPwOpen] = useState(false)
  const [pw, setPw] = useState("")
  const run = async (p: Promise<{ ok: boolean; error?: string }>, msg: string) => {
    const r = await p
    if (!r.ok) toast.error(r.error)
    else {
      toast.success(msg)
      router.refresh()
    }
  }
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label={`Actions for ${u.name}`} />}>
          <MoreHorizontalIcon />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-52">
          {ROLES.filter((r) => r !== u.role).map((r) => (
            <DropdownMenuItem key={r} onClick={() => run(setRole({ userId: u.id, role: r }), `Role changed to ${ROLE_LABEL[r]}.`)}>
              Make {ROLE_LABEL[r]}
            </DropdownMenuItem>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onClick={() => {
              setPw(randomPassword())
              setPwOpen(true)
            }}
          >
            <KeyRoundIcon />
            Reset password
          </DropdownMenuItem>
          {!u.isMe && (
            <DropdownMenuItem variant={u.active ? "destructive" : "default"} onClick={() => run(setActive({ userId: u.id, active: !u.active }), u.active ? "User deactivated." : "User activated.")}>
              {u.active ? "Deactivate" : "Activate"}
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog open={pwOpen} onOpenChange={setPwOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reset password for {u.name}</DialogTitle>
            <DialogDescription>The user is signed out everywhere and must use the new password.</DialogDescription>
          </DialogHeader>
          <Field>
            <FieldLabel htmlFor="newpw">New password</FieldLabel>
            <Input id="newpw" value={pw} onChange={(e) => setPw(e.target.value)} />
            <FieldDescription>At least 12 characters. Share it securely.</FieldDescription>
          </Field>
          <DialogFooter>
            <Button
              disabled={pw.length < 12}
              onClick={async () => {
                await run(resetPassword({ userId: u.id, password: pw }), "Password reset.")
                setPwOpen(false)
              }}
            >
              Reset password
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}

const columns: ColumnDef<UserRow, unknown>[] = [
  {
    accessorKey: "name",
    header: ({ column }) => <SortHeader column={column} title="Name" />,
    cell: ({ row }) => (
      <div>
        <div className="font-medium">
          {row.original.name} {row.original.isMe && <span className="text-xs font-normal text-muted-foreground">(you)</span>}
        </div>
        <div className="text-xs text-muted-foreground">{row.original.email}</div>
      </div>
    ),
    meta: { label: "Name" },
  },
  { accessorKey: "role", header: "Role", cell: ({ row }) => <Badge variant={row.original.role === "admin" ? "default" : "secondary"}>{ROLE_LABEL[row.original.role]}</Badge>, meta: { label: "Role" } },
  { accessorKey: "active", header: "Status", cell: ({ row }) => (row.original.active ? <StatusBadge tone="success">Active</StatusBadge> : <StatusBadge tone="destructive">Deactivated</StatusBadge>), meta: { label: "Status" } },
  { accessorKey: "createdAt", header: "Added", cell: ({ row }) => new Date(row.original.createdAt).toLocaleDateString("en-IN", { dateStyle: "medium" }), meta: { label: "Added" } },
  { id: "actions", header: "", enableHiding: false, cell: ({ row }) => <div className="flex justify-end"><RowActions u={row.original} /></div> },
]

export function UsersTable({ data }: { data: UserRow[] }) {
  return (
    <DataTable
      columns={columns}
      data={data}
      searchPlaceholder="Search users…"
      facets={[
        { columnId: "role", title: "Role", options: ROLES.map((r) => ({ value: r, label: ROLE_LABEL[r] })) },
        { columnId: "active", title: "Status", options: [{ value: "true", label: "Active" }, { value: "false", label: "Deactivated" }] },
      ]}
      mobileHidden={["createdAt", "role"]}
    />
  )
}
