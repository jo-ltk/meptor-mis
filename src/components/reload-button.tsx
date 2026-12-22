"use client"

import { Button } from "@/components/ui/button"

/** Asks the server for this address again: a record that was being saved or restored a moment ago may be there now. */
export function ReloadButton() {
  return (
    <Button variant="outline" onClick={() => window.location.reload()}>
      Try again
    </Button>
  )
}
