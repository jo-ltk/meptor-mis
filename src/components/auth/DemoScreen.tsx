"use client"

import { useState } from "react"
import type { ReactNode } from "react"
import { AuthShell } from "./AuthShell"
import { DemoForm, DemoSide } from "./DemoForm"
import type { Intent } from "./DemoForm"
import { useRedirectSignedInToDashboard } from "@/lib/use-signed-in"

/** Request a Demo and Get Started are one screen with two starting intents. */
export function DemoScreen({ initialIntent, notice }: { initialIntent: Intent; notice?: ReactNode }) {
  // Already signed in: the dashboard, not another demo/licence form.
  useRedirectSignedInToDashboard()
  const [intent, setIntent] = useState<Intent>(initialIntent)
  return (
    <AuthShell variant="demo" side={<DemoSide intent={intent} />}>
      <DemoForm intent={intent} onIntent={setIntent} notice={notice} />
    </AuthShell>
  )
}
