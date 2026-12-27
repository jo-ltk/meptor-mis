import type { Metadata } from "next"
import { BrandMark } from "@/components/brand-mark"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { ForgotPasswordForm } from "./forgot-password-form"

export const metadata: Metadata = { title: "Forgot password" }

export default function ForgotPasswordPage() {
  return (
    <div className="flex min-h-svh flex-col items-center justify-center gap-6 bg-muted p-6 md:p-10">
      <div className="flex w-full max-w-sm flex-col gap-6">
        <div className="flex items-center gap-2 self-center font-medium">
          <BrandMark className="h-7 max-h-7 w-[49px] sm:h-7 sm:max-h-7 sm:w-[49px]" />
          Meptor MIS
        </div>
        <Card>
          <CardHeader className="text-center">
            <CardTitle className="text-page-title">Forgot your password?</CardTitle>
            <CardDescription>Enter your email and we will send you a link to choose a new password.</CardDescription>
          </CardHeader>
          <CardContent>
            <ForgotPasswordForm />
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
