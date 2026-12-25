"use client"

import { lazy, Suspense, useState } from "react"
import { Button } from "@/components/ui/button"
import type { Target } from "./complete-follow-up"

const load = () => import("./complete-follow-up")
const CompleteFollowUp = lazy(() => load().then((m) => ({ default: m.CompleteFollowUp })))

export function CompleteFollowUpButton(props: { target: Target; name: string; today: string }) {
  const [open, setOpen] = useState<boolean | null>(null)
  return (
    <>
      <Button
        type="button"
        size="sm"
        variant="outline"
        className="max-sm:min-h-11"
        aria-label={`Complete follow-up for ${props.name}`}
        onPointerEnter={() => void load()}
        onFocus={() => void load()}
        onClick={() => setOpen(true)}
      >
        Complete
      </Button>
      {open !== null && (
        <Suspense fallback={null}>
          <CompleteFollowUp {...props} open={open} setOpen={setOpen} />
        </Suspense>
      )}
    </>
  )
}
