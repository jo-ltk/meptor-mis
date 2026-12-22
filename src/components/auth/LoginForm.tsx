"use client"

import { useEffect, useLayoutEffect, useRef, useState } from "react"
import type { FormEvent } from "react"
import { useSearchParams } from "next/navigation"
import { gsap } from "gsap"
import { Button } from "@ui-sdk/react/button"
import { Checkbox, CheckboxIndicator } from "@ui-sdk/react/checkbox"
import { Field, FieldError, FieldLabel } from "@ui-sdk/react/field"
import { Input } from "@ui-sdk/react/input"
import { PasswordInput, PasswordInputControl, PasswordInputToggle } from "@ui-sdk/react/password-input"
import { googleErrorMessage, requestPasswordReset, signIn, signInWithGoogle } from "@/lib/auth-adapter"
import { prefersReducedMotion } from "@/lib/motion/burst"
import { safeRedirectPath } from "@/lib/safe-redirect"
import { GoogleMark } from "@/components/auth/GoogleMark"
import { siteConfig } from "@/config/site"
import { EMAIL_HINT, isEmail } from "@/lib/validation"
import { useSignedIn } from "@/lib/use-signed-in"
import { cx } from "@/lib/cx"

function CompanyLogo() {
  return (
    <div className="co-logo" data-in="">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={siteConfig.logoSrc ?? "/meptor-mark.png"} alt="" width={28} height={28} /> Meptor MIS
    </div>
  )
}

/** Where to go after signing in: the ?next= path when it is a same-site path, else the dashboard. Never an open redirect. */
export function destinationFrom(next: string | null): string {
  const dest = safeRedirectPath(next, siteConfig.routes.dashboard)
  return dest === siteConfig.routes.login || dest.startsWith(siteConfig.routes.login + "/") ? siteConfig.routes.dashboard : dest
}

/** Sign-in and password-reset views of the Login screen. */
export function LoginForm() {
  const params = useSearchParams()
  const dest = destinationFrom(params.get("next"))
  const googleError = googleErrorMessage(params.get("error"))
  // A signed-in visitor has no use for the form. useSignedIn asks the server to validate the session, so an expired cookie cannot loop.
  const signedIn = useSignedIn()
  useEffect(() => {
    if (signedIn) window.location.replace(dest)
  }, [signedIn, dest])
  const [view, setView] = useState<"login" | "reset">("login")
  const [email, setEmail] = useState("")
  const [pass, setPass] = useState("")
  const [remember, setRemember] = useState(true)
  const [emailErr, setEmailErr] = useState("")
  const [passErr, setPassErr] = useState("")
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState(googleError ?? "")
  const [statusOk, setStatusOk] = useState(false)
  const [resetDone, setResetDone] = useState(false)
  const formRef = useRef<HTMLFormElement>(null)
  const first = useRef(true)

  // First entrance, timed with the shell's curtain (moved here from AuthShell: animating before this form hydrated caused a
  // hydration mismatch). Layout effect, so the fields are hidden before the first paint after hydration.
  useLayoutEffect(() => {
    if (prefersReducedMotion() || !formRef.current) return
    const ctx = gsap.context(() => {
      gsap.from(formRef.current!.querySelectorAll("[data-in]"), {
        y: 26,
        opacity: 0,
        duration: 1.1,
        ease: "expo.out",
        stagger: 0.06,
        delay: 0.6,
      })
    }, formRef)
    return () => ctx.revert()
  }, [])

  // Re-play the small entrance when switching between sign-in and reset.
  useEffect(() => {
    if (first.current) {
      first.current = false
      return
    }
    if (prefersReducedMotion() || !formRef.current) return
    gsap.from(formRef.current.querySelectorAll("[data-in]"), { y: 16, opacity: 0, duration: 0.6, ease: "expo.out", stagger: 0.05 })
  }, [view])

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const eErr = isEmail(email) ? "" : EMAIL_HINT
    const pErr = pass ? "" : "Enter your password."
    setEmailErr(eErr)
    setPassErr(pErr)
    setStatus("")
    if (eErr || pErr) return
    setBusy(true)
    try {
      const r = await signIn({ email: email.trim(), password: pass, remember, next: dest })
      if (r.ok && r.twoFactor) {
        // Do not rely only on the auth plugin's redirect: if it does not fire the form sat on
        // "Opening it now" forever. Navigate explicitly; the verify page reads the stashed destination.
        // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- full navigation into the separate auth layout, like the dashboard redirect below
        window.location.assign("/login/two-factor")
        return
      }
      if (r.ok && !r.twoFactor) {
        // A full navigation: the dashboard is a separate root layout with its own stylesheet.
        window.location.assign(dest)
        return
      }
      setStatus(r.message ?? "We could not sign you in.")
      setStatusOk(r.ok)
    } catch {
      setStatus("Something went wrong. Try again in a moment.")
      setStatusOk(false)
    } finally {
      setBusy(false)
    }
  }

  const submitReset = async (e: FormEvent) => {
    e.preventDefault()
    if (!isEmail(email)) {
      setEmailErr(EMAIL_HINT)
      return
    }
    setBusy(true)
    setResetDone(false)
    setStatus("")
    try {
      const r = await requestPasswordReset(email.trim())
      setResetDone(r.ok)
      if (!r.ok) setStatus(r.message ?? "We could not send the reset link.")
    } catch {
      setStatus("Something went wrong. Try again in a moment.")
    } finally {
      setBusy(false)
    }
  }

  const toView = (v: "login" | "reset") => {
    setView(v)
    setStatus("")
    setEmailErr("")
    setPassErr("")
    setResetDone(false)
  }

  const emailField = (
    <Field name="email" className={cx("field")} invalid={emailErr ? true : undefined} data-in="">
      <FieldLabel>Email address</FieldLabel>
      <div className="input">
        <Input
          id="email"
          type="text"
          autoComplete="email"
          placeholder="name@yourcompany.com"
          value={email}
          onValueChange={(v) => {
            setEmail(v)
            setEmailErr("")
          }}
        />
      </div>
      {emailErr && (
        <FieldError match className="fmsg">
          {emailErr}
        </FieldError>
      )}
    </Field>
  )

  if (view === "reset") {
    return (
      <form className="form" data-m="form" ref={formRef} onSubmit={submitReset} aria-labelledby="reset-title" noValidate>
        <CompanyLogo />
        <div data-in="">
          <h1 className="form-h" id="reset-title">
            Reset your password
          </h1>
          <p className="form-sub" style={{ marginTop: 10 }}>
            Enter the email you sign in with. If it matches an account, we will send a reset link.
          </p>
        </div>
        {emailField}
        <Button className="mp-btn mp-btn--primary submit" type="submit" data-in="" disabled={busy}>
          {busy && <span className="spin" aria-hidden="true" />}
          {busy ? "Sending" : "Send reset link"}
        </Button>
        {resetDone && (
          <p className="status ok" role="status">
            If an account exists for that email, a reset link will be sent.
          </p>
        )}
        {status && !resetDone && (
          <p className="status info" role="status">
            {status}
          </p>
        )}
        <Button className="link-btn" type="button" data-in="" onClick={() => toView("login")} style={{ alignSelf: "flex-start" }}>
          Back to sign in
        </Button>
      </form>
    )
  }

  return (
    <form className="form" data-m="form" ref={formRef} onSubmit={submit} aria-labelledby="login-title" noValidate>
      <CompanyLogo />
      <div data-in="">
        <h1 className="form-h" id="login-title">
          Welcome back
        </h1>
        <p className="form-sub" style={{ marginTop: 10 }}>
          Sign in to your company&apos;s Meptor workspace.
        </p>
      </div>
      {siteConfig.googleSignIn && (
        <>
          <Button
            className="g-btn"
            type="button"
            data-in=""
            disabled={busy}
            onClick={async () => {
              setBusy(true)
              setStatus("")
              try {
                const r = await signInWithGoogle(dest)
                // On success the browser is already on its way to Google; keep the button busy until it leaves.
                if (!r.ok) {
                  setStatus(r.message ?? "Google sign-in could not start.")
                  setStatusOk(false)
                  setBusy(false)
                }
              } catch {
                setStatus("Something went wrong. Try again in a moment.")
                setStatusOk(false)
                setBusy(false)
              }
            }}
          >
            <GoogleMark />
            Continue with Google
          </Button>
          <div className="or" data-in="">
            or sign in with email
          </div>
        </>
      )}
      {emailField}
      <Field name="password" className="field" invalid={passErr ? true : undefined} data-in="">
        <FieldLabel>Password</FieldLabel>
        <PasswordInput
          className="input"
          autoComplete="current-password"
          value={pass}
          onValueChange={(v) => {
            setPass(v)
            setPassErr("")
          }}
        >
          <PasswordInputControl id="password" style={{ paddingRight: 76 }} />
          <PasswordInputToggle className="reveal">{(state) => (state.visible ? "Hide" : "Show")}</PasswordInputToggle>
        </PasswordInput>
        {passErr && (
          <FieldError match className="fmsg">
            {passErr}
          </FieldError>
        )}
      </Field>
      <div className="row-between" data-in="">
        <label className="check">
          <Checkbox className="cbx" checked={remember} onCheckedChange={(c) => setRemember(c === true)}>
            <CheckboxIndicator aria-hidden="true">
              <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
                <path d="M2.5 6.2l2.4 2.4 4.6-5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </CheckboxIndicator>
          </Checkbox>
          Remember me
        </label>
        <Button className="link-btn" type="button" onClick={() => toView("reset")}>
          Forgot password?
        </Button>
      </div>
      <Button className="mp-btn mp-btn--primary submit" type="submit" data-in="" disabled={busy}>
        {busy && <span className="spin" aria-hidden="true" />}
        {busy ? "Signing in" : "Sign in"}
      </Button>
      {status && (
        <p className={cx("status", statusOk ? "ok" : "info")} role={statusOk ? "status" : "alert"}>
          {status}
        </p>
      )}
      <p className="invite" data-in="">
        New here? <a href={siteConfig.routes.getStarted}>Get Started</a> for a demo workspace. Joining your company&apos;s workspace?
        Ask your administrator to create your sign-in or send you an invitation.
      </p>
    </form>
  )
}
