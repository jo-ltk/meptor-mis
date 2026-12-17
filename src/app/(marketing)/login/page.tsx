import { Suspense } from "react"
import type { Metadata } from "next"
import { AuthShell } from "@/components/auth/AuthShell"
import { LoginForm } from "@/components/auth/LoginForm"

export const metadata: Metadata = {
  title: "Login",
  description: "Log in to your Meptor MIS account. Access your recruitment and business management dashboard.",
};

export default function LoginPage() {
  return (
    <AuthShell variant="login">
      <Suspense fallback={null}>
        <LoginForm />
      </Suspense>
    </AuthShell>
  )
}
