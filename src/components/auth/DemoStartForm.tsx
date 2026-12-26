"use client"

import { useState, useSyncExternalStore } from "react"
import type { FormEvent } from "react"
import Link from "next/link"
import { Button } from "@ui-sdk/react/button"
import { Field, FieldError, FieldLabel } from "@ui-sdk/react/field"
import { Input } from "@ui-sdk/react/input"
import { PasswordInput, PasswordInputControl, PasswordInputToggle } from "@ui-sdk/react/password-input"
import { Icon } from "@/components/site-ui/Icon"
import { GoogleMark } from "@/components/auth/GoogleMark"
import { SideCopy, SidePhoto } from "@/components/auth/SideStory"
import { siteConfig } from "@/config/site"
import { googleErrorMessage, signIn, signUpWithGoogle } from "@/lib/auth-adapter"
import { useCurtainLink } from "@/lib/motion/curtain"
import { EMAIL_HINT, isEmail } from "@/lib/validation"
import { useRedirectSignedInToDashboard } from "@/lib/use-signed-in"
import { timeoutSignal } from "@/lib/request-timeout"

const noSubscribe = () => () => {}

/** Side panel of the Get Started (sign-up) screen. */
export function DemoStartSide() {
  const leave = useCurtainLink()
  return (
    <>
      <SidePhoto scene="account" />
      <SideCopy scene="account" eyebrow="Get started">
        <p className="side-login">
          Already have an account?{" "}
          <Link href={siteConfig.routes.login} onClick={leave}>
            Login
          </Link>
        </p>
      </SideCopy>
    </>
  )
}

/** Creates a demo account, signs in through the normal Better Auth sign-in, and continues to workspace set-up. */
export function DemoStartForm({ signupEnabled = true, googleEnabled = false }: { signupEnabled?: boolean; googleEnabled?: boolean }) {
  // Already signed in: the dashboard, not a second sign-up (and never the contact <-> get-started loop).
  useRedirectSignedInToDashboard()
  const [f, setF] = useState({ name: "", email: "", password: "", confirm: "" })
  const [errs, setErrs] = useState({ name: "", email: "", password: "", confirm: "" })
  const [busy, setBusy] = useState(false)
  const [errorState, setError] = useState("")
  const [attempted, setAttempted] = useState(false)
  // A failed Google sign-up comes back here with ?error=…; it shows until the next attempt. Read after hydration (server snapshot null),
  // so the static page needs no Suspense boundary (one made the entrance animation and hydration disagree).
  const code = useSyncExternalStore(
    noSubscribe,
    () => new URLSearchParams(window.location.search).get("error"),
    () => null,
  )
  const urlError = attempted
    ? ""
    : ((code === "account_not_linked" ? "An account with this Google email already exists. Sign in instead." : googleErrorMessage(code)) ??
      "")
  const error = errorState || urlError

  const google = async () => {
    if (!signupEnabled) return
    setAttempted(true)
    setBusy(true)
    setError("")
    try {
      const r = await signUpWithGoogle()
      // On success the browser is already on its way to Google; keep the button busy until it leaves.
      if (!r.ok) {
        setError(r.message ?? "Google sign-up could not start.")
        setBusy(false)
      }
    } catch {
      setError("Something went wrong. Try again in a moment.")
      setBusy(false)
    }
  }

  const set = (k: keyof typeof f) => (v: string) => {
    setF((s) => ({ ...s, [k]: v }))
    setErrs((s) => ({ ...s, [k]: "" }))
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!signupEnabled) return
    const next = {
      name: f.name.trim().length < 2 ? "Enter your name." : f.name.trim().length > 100 ? "Keep your name under 100 characters." : "",
      email: isEmail(f.email) ? "" : EMAIL_HINT,
      password: f.password.length >= 12 ? "" : "Use at least 12 characters.",
      confirm: "",
    }
    next.confirm = f.confirm === f.password ? "" : "Passwords do not match."
    setErrs(next)
    setError("")
    setAttempted(true)
    if (next.name || next.email || next.password || next.confirm) return
    const website = ((e.currentTarget as HTMLFormElement).elements.namedItem("website") as HTMLInputElement | null)?.value ?? ""
    setBusy(true)
    try {
      const res = await fetch("/api/demo/start", {
        method: "POST",
        signal: timeoutSignal(30_000).signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: f.name.trim(), email: f.email.trim(), password: f.password, website }),
      })
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string }
      if (!res.ok || !data.ok) {
        setError(data.error ?? "We could not create your account. Please try again.")
        return
      }
      const s = await signIn({ email: f.email.trim(), password: f.password, remember: true, next: siteConfig.routes.setup })
      if (!s.ok) {
        setError("Your account was created, but signing in failed. Please log in with your email and password.")
        return
      }
      if (s.twoFactor) return
      // Workspace set-up continues on the site, in the same look; the dashboard opens only after it. A full load picks up the session cookie.
      window.location.href = siteConfig.routes.setup
    } catch {
      setError("We could not reach the server. Check your connection and try again.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <form
      className="form"
      data-m="form"
      onSubmit={submit}
      aria-labelledby="demo-start-title"
      aria-describedby={signupEnabled ? undefined : "demo-signup-disabled"}
      noValidate
    >
      <div data-in="">
        <h1 className="form-h" id="demo-start-title">
          Get Started
        </h1>
        <p className="form-sub" style={{ marginTop: 10 }}>
          Public testing is open. Create your own separate 14-day demo workspace (up to 3 users, no card) — it cannot see Meptor&apos;s data
          or any other company&apos;s. Please don&apos;t enter real client data while testing.
        </p>
      </div>
      {!signupEnabled && (
        <p className="status info" role="alert" id="demo-signup-disabled">
          Self-service sign-up is closed: Meptor accounts are created by invitation. If your administrator invited you, use{" "}
          <Link href={siteConfig.routes.login}>Login</Link> instead. For a demo or licence,{" "}
          <Link href={siteConfig.routes.requestDemo}>send a request</Link> or <Link href="/contact">contact Meptor</Link>.
        </p>
      )}
      {signupEnabled && googleEnabled && siteConfig.googleSignIn && (
        <>
          <Button className="g-btn" type="button" data-in="" disabled={busy} onClick={google}>
            <GoogleMark />
            Continue with Google
          </Button>
          <div className="or" data-in="">
            or sign up with email
          </div>
        </>
      )}
      <Field name="name" className="field" disabled={!signupEnabled} invalid={errs.name ? true : undefined} data-in="">
        <FieldLabel>Full name</FieldLabel>
        <div className="input">
          <Input type="text" autoComplete="name" disabled={!signupEnabled} maxLength={100} value={f.name} onValueChange={set("name")} />
        </div>
        {errs.name && (
          <FieldError match className="fmsg">
            {errs.name}
          </FieldError>
        )}
      </Field>
      <Field name="email" className="field" disabled={!signupEnabled} invalid={errs.email ? true : undefined} data-in="">
        <FieldLabel>Work email</FieldLabel>
        <div className="input">
          <Input
            type="text"
            autoComplete="email"
            disabled={!signupEnabled}
            maxLength={200}
            placeholder="name@yourcompany.com"
            value={f.email}
            onValueChange={set("email")}
          />
        </div>
        {errs.email && (
          <FieldError match className="fmsg">
            {errs.email}
          </FieldError>
        )}
      </Field>
      <Field name="password" className="field" disabled={!signupEnabled} invalid={errs.password ? true : undefined} data-in="">
        <FieldLabel>Create password</FieldLabel>
        <PasswordInput
          className="input"
          autoComplete="new-password"
          disabled={!signupEnabled}
          value={f.password}
          onValueChange={set("password")}
        >
          <PasswordInputControl id="demo-password" style={{ paddingRight: 76 }} />
          <PasswordInputToggle className="reveal">{(state) => (state.visible ? "Hide" : "Show")}</PasswordInputToggle>
        </PasswordInput>
        <p className="fmsg" id="demo-password-hint" style={{ color: "var(--ink-600)" }}>
          At least 12 characters. Use a mix of letters, numbers and symbols.
        </p>
        {errs.password && (
          <FieldError match className="fmsg">
            {errs.password}
          </FieldError>
        )}
      </Field>
      <Field name="confirm" className="field" disabled={!signupEnabled} invalid={errs.confirm ? true : undefined} data-in="">
        <FieldLabel>Confirm password</FieldLabel>
        <PasswordInput
          className="input"
          autoComplete="new-password"
          disabled={!signupEnabled}
          value={f.confirm}
          onValueChange={set("confirm")}
        >
          <PasswordInputControl id="demo-confirm" style={{ paddingRight: 76 }} />
          <PasswordInputToggle className="reveal">{(state) => (state.visible ? "Hide" : "Show")}</PasswordInputToggle>
        </PasswordInput>
        {errs.confirm && (
          <FieldError match className="fmsg">
            {errs.confirm}
          </FieldError>
        )}
      </Field>
      <div className="form-honeypot" aria-hidden="true">
        <label htmlFor="demo-start-website">Website</label>
        <input id="demo-start-website" name="website" type="text" tabIndex={-1} autoComplete="off" />
      </div>
      <Button
        className="mp-btn mp-btn--primary submit"
        type="submit"
        data-in=""
        disabled={busy || !signupEnabled}
        style={{ justifyContent: "space-between", paddingLeft: 24 }}
      >
        <span>{busy ? "Creating your account" : "Next"}</span>
        <span className="mp-disc">
          <Icon name="arrow-up-right" />
        </span>
      </Button>
      {error && (
        <p className="status info" role="alert">
          {error}
        </p>
      )}
      {/* Phones hide the dark panel's footer, so the login link moves into the form there. */}
      <p className="form-sub auth-phone-only" style={{ fontSize: 15 }}>
        Already have an account? <Link href={siteConfig.routes.login}>Login</Link>
      </p>
      <p className="form-sub" data-in="" style={{ fontSize: 14 }}>
        Test/demo only: a 14-day trial workspace for up to 3 users, separate from Meptor&apos;s own data. It is not a licence.
      </p>
    </form>
  )
}
