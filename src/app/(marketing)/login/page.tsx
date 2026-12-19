import { Suspense } from "react"
import type { Metadata } from "next"
import { AuthShell } from "@/components/auth/AuthShell"
import { LoginForm } from "@/components/auth/LoginForm"

export const metadata: Metadata = {
  title: "Login",
  description: "Log in to your Meptor MIS account. Access your recruitment and business management dashboard.",
}

export default function LoginPage() {
  return (
    <AuthShell variant="login">
      <Suspense fallback={<div className="form" aria-busy="true"><h1 className="form-h">Login</h1><p className="form-sub">Loading sign-in…</p></div>}>
        <LoginForm />
      </Suspense>
    </AuthShell>
  )
}
