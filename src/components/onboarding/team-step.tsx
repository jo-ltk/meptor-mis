"use client"

import { answerOf } from "@/lib/use-action"
import { useCallback, useEffect, useRef, useState, type ComponentType, type ReactNode } from "react"
import { addTeamMemberAction, setupTeamAction, type SetupTeam } from "@/app/(app)/dashboard/onboarding/actions"

/** Roles offered while setting up. Owner is the person doing the setup; more owners are added later in Settings. */
export const TEAM_ROLES = [
  { value: "admin", label: "Administrator" },
  { value: "manager", label: "MIS Manager" },
  { value: "employee", label: "Employee" },
  { value: "recruiter", label: "Recruiter" },
  { value: "viewer", label: "Viewer" },
] as const
type TeamRole = (typeof TEAM_ROLES)[number]["value"]
export type AddedMember = {
  name: string
  email: string
  role: string
  password: string
}

type TextProps = {
  label: string
  value: string
  onChange: (v: string) => void
  error?: string
  type?: string
  maxLength?: number
  autoComplete?: string
  placeholder?: string
}
type SelectProps = {
  label: string
  value: string
  onChange: (v: string) => void
  options: { value: string; label: string }[]
  error?: string
}

export const roleLabel = (role: string) => TEAM_ROLES.find((r) => r.value === role)?.label ?? role

// Scoped to this step only: one row on wide screens, stacked on phones. Subtle teal accents (brand family), no global restyling.
const CSS = `
.team-step{display:grid;gap:18px}
.team-step .team-row{display:grid;grid-template-columns:minmax(0,1.1fr) minmax(0,1.4fr) minmax(0,1fr);gap:10px;align-items:end}
.team-step .team-add{display:flex;margin-top:-6px}
.team-step .team-row > *{min-width:0}
.team-step .team-row .field,.team-step .team-row > div{margin:0}
@media (max-width:640px){.team-step .team-row{grid-template-columns:1fr}}
.team-step .team-list{display:grid;gap:8px;list-style:none;margin:0;padding:0}
.team-step .team-card{display:flex;align-items:center;gap:12px;padding:10px 12px;border:1px solid color-mix(in oklab, var(--primary) 18%, transparent);border-radius:12px;background:color-mix(in oklab, var(--primary) 04%, transparent);animation:team-in .25s ease-out}
.team-step .team-avatar{flex:none;display:grid;place-items:center;width:36px;height:36px;border-radius:999px;background:color-mix(in oklab, var(--primary) 14%, transparent);color:var(--primary);font-weight:600}
.team-step .team-who{flex:1;min-width:0;line-height:1.3}
.team-step .team-who b{font-weight:600}
.team-step .team-who small{display:block;opacity:.7;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.team-step .team-role{display:inline-block;margin-left:6px;padding:1px 8px;border-radius:999px;background:color-mix(in oklab, var(--primary) 12%, transparent);color:var(--primary);font-size:12px;vertical-align:1px}
.team-step .team-pw{flex:none;display:flex;align-items:center;gap:6px;font-size:13px}
.team-step .team-pw code{padding:2px 6px;border-radius:6px;background:var(--muted);user-select:all}
.team-step .team-copy{border:1px solid color-mix(in oklab, var(--primary) 3%, transparent);background:transparent;color:var(--primary);border-radius:8px;padding:3px 8px;font-size:12px;cursor:pointer}
.team-step .team-head{display:flex;justify-content:space-between;align-items:baseline;gap:8px;font-size:14px}
.team-step .team-head span{opacity:.7}
.team-step .team-error{color:var(--destructive);font-size:14px;margin:-8px 0 0}
.team-step .team-earlier{flex:none;font-size:12px;opacity:.6}
.team-step .team-full{padding:12px 14px;border-radius:12px;background:color-mix(in oklab, var(--primary) 07%, transparent);color:var(--primary-strong);font-size:14px;line-height:1.45}
@media (max-width:640px){.team-step .team-card{flex-wrap:wrap}.team-step .team-pw{width:100%;padding-left:48px}}
@keyframes team-in{from{opacity:0;transform:translateY(-4px)}to{opacity:1;transform:none}}
@media (prefers-reduced-motion:reduce){.team-step .team-card{animation:none}}
`

function CopyButton({ text }: { text: string }) {
  const [done, setDone] = useState(false)
  return (
    <button
      type="button"
      className="team-copy"
      onClick={async () => {
        await navigator.clipboard?.writeText(text).catch(() => {})
        setDone(true)
        setTimeout(() => setDone(false), 1500)
      }}
    >
      {done ? "Copied" : "Copy"}
    </button>
  )
}

/**
 * The "Add your team" setup step: one row (name, email, role, Add) and, above it, everyone added so far with their temporary
 * password. Each person gets a sign-in and joins the workspace at once (addTeamMemberAction). Both setup wizards use this with their
 * own field and button components, so it matches the screen it sits on.
 */
export function TeamStepBody({
  added,
  onAdded,
  Text,
  Select,
  AddButton,
}: {
  added: AddedMember[]
  onAdded: (m: AddedMember) => void
  Text: ComponentType<TextProps>
  Select: ComponentType<SelectProps>
  AddButton: ComponentType<{
    busy: boolean
    onClick: () => void
    children: ReactNode
  }>
}) {
  const [name, setName] = useState("")
  const [email, setEmail] = useState("")
  const [role, setRole] = useState<TeamRole>("employee")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const row = useRef<HTMLDivElement>(null)
  const [team, setTeam] = useState<SetupTeam | null>(null)

  // People already in the workspace (survives a page refresh) and how many licence seats are used.
  const load = useCallback(async () => {
    const r = await answerOf(() => setupTeamAction())
    if (r.ok) setTeam(r.data)
  }, [])
  useEffect(() => {
    let live = true
    answerOf(() => setupTeamAction()).then((r) => {
      if (live && r.ok) setTeam(r.data)
    })
    return () => {
      live = false
    }
  }, [])

  // Everyone to show: those added in this visit (with their password) first, then earlier ones.
  const fresh = new Set(added.map((m) => m.email))
  const people: (AddedMember | (Omit<AddedMember, "password"> & { password?: undefined }))[] = [
    ...added,
    ...(team?.members ?? []).filter((m) => !fresh.has(m.email)),
  ]
  const max = team?.max ?? null
  const used = team?.used ?? 0
  const full = max !== null && used >= max

  async function add() {
    if (busy) return
    setError("")
    if (name.trim().length < 2) return setError("Enter the person's name.")
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return setError("Enter a valid email.")
    setBusy(true)
    const r = await answerOf(() => addTeamMemberAction({ name, email: email.trim(), role }), 30_000)
    setBusy(false)
    if (!r.ok) {
      setError(r.error)
      return void load()
    }
    onAdded(r.data)
    setTeam((t) => (t ? { ...t, used: t.used + 1 } : t))
    setName("")
    setEmail("")
    row.current?.querySelector("input")?.focus()
  }

  return (
    <div className="team-step">
      <style>{CSS}</style>

      {people.length > 0 && (
        <div style={{ display: "grid", gap: 8 }}>
          <div className="team-head">
            <b>Your team · {people.length}</b>
            <span>{max !== null ? `${used} of ${max} users (including you)` : "Share each password with that person"}</span>
          </div>
          <ul className="team-list" aria-label="People added">
            {people.map((m) => (
              <li key={m.email} className="team-card">
                <span className="team-avatar" aria-hidden>
                  {m.name.trim().charAt(0).toUpperCase()}
                </span>
                <span className="team-who">
                  <b>{m.name}</b>
                  <span className="team-role">{roleLabel(m.role)}</span>
                  <small>{m.email}</small>
                </span>
                {m.password ? (
                  <span className="team-pw">
                    <code aria-label={`Temporary password for ${m.name}`}>{m.password}</code>
                    <CopyButton text={m.password} />
                  </span>
                ) : (
                  <span className="team-earlier">Added earlier</span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {full ? (
        <p className="team-full" role="status">
          All {max} users on your licence are in use, so you can&apos;t add more people right now. To add more, upgrade the licence later
          under Settings → Licence. You can continue to the next step.
        </p>
      ) : (
        <>
          <div
            ref={row}
            className="team-row"
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.target as HTMLElement).tagName === "INPUT") {
                e.preventDefault()
                void add()
              }
            }}
          >
            <Text label="Full name" value={name} onChange={setName} maxLength={100} autoComplete="off" placeholder="Priya Nair" />
            <Text label="Email" type="email" value={email} onChange={setEmail} autoComplete="off" placeholder="priya@company.com" />
            <Select
              label="Role"
              value={role}
              onChange={(v) => setRole(v as TeamRole)}
              options={TEAM_ROLES.map((r) => ({
                value: r.value,
                label: r.label,
              }))}
            />
          </div>
          <div className="team-add">
            <AddButton busy={busy} onClick={add}>
              {busy ? "Adding…" : added.length ? "+ Add next person" : "+ Add person"}
            </AddButton>
          </div>
          {error && (
            <p role="alert" className="team-error">
              {error}
            </p>
          )}
        </>
      )}
    </div>
  )
}

/** The Team line on the review step: everyone in the workspace except you, read from the server so it is right after a refresh. */
export function TeamSummaryText() {
  const [text, setText] = useState("…")
  useEffect(() => {
    let live = true
    answerOf(() => setupTeamAction()).then((r) => {
      if (!live) return
      const m = r.ok ? r.data.members : []
      setText(m.length ? m.map((p) => `${p.name} (${roleLabel(p.role)})`).join(", ") : "Only you for now")
    })
    return () => {
      live = false
    }
  }, [])
  return <>{text}</>
}
