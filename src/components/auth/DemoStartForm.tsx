"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import Link from "next/link";
import { Button } from "@ui-sdk/react/button";
import { Field, FieldError, FieldLabel } from "@ui-sdk/react/field";
import { Input } from "@ui-sdk/react/input";
import { PasswordInput, PasswordInputControl, PasswordInputToggle } from "@ui-sdk/react/password-input";
import { Icon } from "@/components/site-ui/Icon";
import { siteConfig } from "@/config/site";
import { signIn } from "@/lib/auth-adapter";
import { useCurtainLink } from "@/lib/motion/curtain";
import { EMAIL_HINT, isEmail } from "@/lib/validation";

/** Side panel of the Start Free Demo screen. */
export function DemoStartSide() {
  const leave = useCurtainLink();
  const steps: Array<[string, string]> = [
    ["Create your account", "Your name, email and a password. No card, no waiting for approval."],
    ["Set up your workspace", "Name it, choose colours, upload your logo and pick the modules you want."],
    ["Explore for 14 days", "A private demo workspace with the full product, kept apart from every customer."],
  ];
  return (
    <>
      <div style={{ position: "relative", zIndex: 4, display: "flex", flexDirection: "column", justifyContent: "center", flex: 1, gap: 28 }}>
        <h2 data-in="" style={{ margin: 0, maxWidth: "11ch", font: "700 clamp(40px, 4.4vw, 68px)/0.95 var(--font-display)", letterSpacing: "-0.045em" }}>
          Try Meptor <span style={{ fontWeight: 250 }}>for free.</span>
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
  const [error, setError] = useState("");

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
        setError(data.error ?? "We could not create your demo account. Please try again.");
        return;
      }
      const s = await signIn({ email: f.email.trim(), password: f.password, remember: true, next: "/start-demo/setup" });
      if (!s.ok) {
        setError("Your account was created, but signing in failed. Please log in with your email and password.");
        return;
      }
      if (s.twoFactor) return;
      // Workspace set-up continues on the site, in the same look; the dashboard opens only after it. A full load picks up the session cookie.
      window.location.href = "/start-demo/setup";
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
          Start Free Demo
        </h1>
        <p className="form-sub" style={{ marginTop: 10 }}>
          Create your account and your own demo workspace in a few minutes.
        </p>
      </div>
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
        <FieldLabel>Password</FieldLabel>
        <PasswordInput className="input" autoComplete="new-password" value={f.password} onValueChange={set("password")}>
          <PasswordInputControl id="demo-password" style={{ paddingRight: 76 }} />
          <PasswordInputToggle className="reveal">{(state) => (state.visible ? "Hide" : "Show")}</PasswordInputToggle>
        </PasswordInput>
        {errs.password && <FieldError match className="fmsg">{errs.password}</FieldError>}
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
      <p className="form-sub" data-in="" style={{ fontSize: 14 }}>
        A demo workspace is a time-limited trial with sample limits. It is not a licence. Want a licence instead?{" "}
        <Link href={siteConfig.routes.getStarted}>Request one</Link>.
      </p>
    </form>
  );
}
