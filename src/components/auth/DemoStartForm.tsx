"use client";

import { useState, useSyncExternalStore } from "react";
import type { FormEvent } from "react";
import Link from "next/link";
import { Button } from "@ui-sdk/react/button";
import { Field, FieldError, FieldLabel } from "@ui-sdk/react/field";
import { Input } from "@ui-sdk/react/input";
import { PasswordInput, PasswordInputControl, PasswordInputToggle } from "@ui-sdk/react/password-input";
import { Icon } from "@/components/site-ui/Icon";
import { GoogleMark } from "@/components/auth/GoogleMark";
import { siteConfig } from "@/config/site";
import { googleErrorMessage, signIn, signUpWithGoogle } from "@/lib/auth-adapter";
import { useCurtainLink } from "@/lib/motion/curtain";
import { EMAIL_HINT, isEmail } from "@/lib/validation";

const noSubscribe = () => () => {};

/** Side panel of the Get Started (sign-up) screen. */
export function DemoStartSide() {
  const leave = useCurtainLink();
  const steps: Array<[string, string]> = [
    ["Create your account", "Your name, work email and a password. It takes under a minute."],
    ["Set up your workspace", "Add your company name, logo and colours, and choose the modules your team needs."],
    ["Start working", "Your own private workspace, kept separate from every other company."],
  ];
  return (
    <>
      <div className="side-body" style={{ position: "relative", zIndex: 4, display: "flex", flexDirection: "column", justifyContent: "center", flex: 1, gap: 28 }}>
        <h2 data-in="" style={{ margin: 0, maxWidth: "11ch", font: "700 clamp(40px, 4.4vw, 68px)/0.95 var(--font-display)", letterSpacing: "-0.045em" }}>
          Set up Meptor <span style={{ fontWeight: 250 }}>for your business.</span>
        </h2>
        <ul className="expect">
          {steps.map(([b, small], i) => (
            <li data-in="" key={b}>
              <span>{String(i + 1).padStart(2, "0")}</span>
              <b>{b}</b>
              <small>{small}</small>
            </li>
          ))}
        </ul>
      </div>
      <div className="side-foot">
        <p>
          Already have an account?{" "}
          <Link href={siteConfig.routes.login} onClick={leave} style={{ color: "#ddee6b" }}>
            Login
          </Link>
        </p>
      </div>
    </>
  );
}

/** Creates a demo account, signs in through the normal Better Auth sign-in, and continues to workspace set-up. */
export function DemoStartForm() {
  const [f, setF] = useState({ name: "", email: "", password: "" });
  const [errs, setErrs] = useState({ name: "", email: "", password: "" });
  const [busy, setBusy] = useState(false);
  const [errorState, setError] = useState("");
  const [attempted, setAttempted] = useState(false);
  // A failed Google sign-up comes back here with ?error=…; it shows until the next attempt. Read after hydration (server snapshot null),
  // so the static page needs no Suspense boundary (one made the entrance animation and hydration disagree).
  const code = useSyncExternalStore(noSubscribe, () => new URLSearchParams(window.location.search).get("error"), () => null);
  const urlError = attempted ? "" : ((code === "account_not_linked" ? "An account with this Google email already exists. Sign in instead." : googleErrorMessage(code)) ?? "");
  const error = errorState || urlError;

  const google = async () => {
    setAttempted(true);
    setBusy(true);
    setError("");
    try {
      const r = await signUpWithGoogle();
      // On success the browser is already on its way to Google; keep the button busy until it leaves.
      if (!r.ok) {
        setError(r.message ?? "Google sign-up could not start.");
        setBusy(false);
      }
    } catch {
      setError("Something went wrong. Try again in a moment.");
      setBusy(false);
    }
  };

  const set = (k: keyof typeof f) => (v: string) => {
    setF((s) => ({ ...s, [k]: v }));
    setErrs((s) => ({ ...s, [k]: "" }));
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const next = {
      name: f.name.trim().length >= 2 ? "" : "Enter your name.",
      email: isEmail(f.email) ? "" : EMAIL_HINT,
      password: f.password.length >= 12 ? "" : "Use at least 12 characters.",
    };
    setErrs(next);
    setError("");
    setAttempted(true);
    if (next.name || next.email || next.password) return;
    const website = ((e.currentTarget as HTMLFormElement).elements.namedItem("website") as HTMLInputElement | null)?.value ?? "";
    setBusy(true);
    try {
      const res = await fetch("/api/demo/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: f.name.trim(), email: f.email.trim(), password: f.password, website }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        setError(data.error ?? "We could not create your account. Please try again.");
        return;
      }
      const s = await signIn({ email: f.email.trim(), password: f.password, remember: true, next: siteConfig.routes.setup });
      if (!s.ok) {
        setError("Your account was created, but signing in failed. Please log in with your email and password.");
        return;
      }
      if (s.twoFactor) return;
      // Workspace set-up continues on the site, in the same look; the dashboard opens only after it. A full load picks up the session cookie.
      window.location.href = siteConfig.routes.setup;
    } catch {
      setError("We could not reach the server. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="form" data-m="form" onSubmit={submit} aria-labelledby="demo-start-title" noValidate>
      <div data-in="">
        <h1 className="form-h" id="demo-start-title">
          Get Started
        </h1>
        <p className="form-sub" style={{ marginTop: 10 }}>
          Create your account to set up your company&apos;s Meptor workspace.
        </p>
      </div>
      {siteConfig.googleSignIn && (
        <>
          <Button className="g-btn" type="button" data-in="" disabled={busy} onClick={google}>
            <GoogleMark />
            Continue with Google
          </Button>
          <div className="or" data-in="">or sign up with email</div>
        </>
      )}
      <Field name="name" className="field" invalid={errs.name ? true : undefined} data-in="">
        <FieldLabel>Full name</FieldLabel>
        <div className="input">
          <Input type="text" autoComplete="name" value={f.name} onValueChange={set("name")} />
        </div>
        {errs.name && <FieldError match className="fmsg">{errs.name}</FieldError>}
      </Field>
      <Field name="email" className="field" invalid={errs.email ? true : undefined} data-in="">
        <FieldLabel>Work email</FieldLabel>
        <div className="input">
          <Input type="text" autoComplete="email" placeholder="name@yourcompany.com" value={f.email} onValueChange={set("email")} />
        </div>
        {errs.email && <FieldError match className="fmsg">{errs.email}</FieldError>}
      </Field>
      <Field name="password" className="field" invalid={errs.password ? true : undefined} data-in="">
        <FieldLabel>Create password</FieldLabel>
        <PasswordInput className="input" autoComplete="new-password" value={f.password} onValueChange={set("password")}>
          <PasswordInputControl id="demo-password" style={{ paddingRight: 76 }} />
          <PasswordInputToggle className="reveal">{(state) => (state.visible ? "Hide" : "Show")}</PasswordInputToggle>
        </PasswordInput>
        {errs.password ? <FieldError match className="fmsg">{errs.password}</FieldError> : <p className="fmsg" style={{ color: "var(--ink-600)" }}>At least 12 characters.</p>}
      </Field>
      <div className="form-honeypot" aria-hidden="true">
        <label htmlFor="demo-start-website">Website</label>
        <input id="demo-start-website" name="website" type="text" tabIndex={-1} autoComplete="off" />
      </div>
      <Button className="mp-btn mp-btn--primary submit" type="submit" data-in="" disabled={busy} style={{ justifyContent: "space-between", paddingLeft: 24 }}>
        <span>{busy ? "Creating your account" : "Next"}</span>
        <span className="mp-disc"><Icon name="arrow-up-right" /></span>
      </Button>
      {error && <p className="status info" role="alert">{error}</p>}
      {/* Phones hide the dark panel's footer, so the login link moves into the form there. */}
      <p className="form-sub auth-phone-only" style={{ fontSize: 15 }}>
        Already have an account? <Link href={siteConfig.routes.login}>Login</Link>
      </p>
      {siteConfig.leadForms && (
        <p className="form-sub" data-in="" style={{ fontSize: 14 }}>
          A demo workspace is a time-limited trial with sample limits. It is not a licence. Want a licence instead?{" "}
          <Link href={siteConfig.routes.getStarted}>Request one</Link>.
        </p>
      )}
    </form>
  );
}
