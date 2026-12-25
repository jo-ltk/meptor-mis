"use client"

import { lazy, Suspense, useState, type ComponentProps } from "react"
import { LayoutDashboardIcon } from "lucide-react"
import { Button } from "@/components/ui/button"

const load = () => import("./customize-form")
const CustomizeForm = lazy(() => load().then((m) => ({ default: m.CustomizeForm })))

/** The button; the dialog itself is only downloaded when someone goes to open it. */
export function CustomizeDashboard(props: Omit<ComponentProps<typeof CustomizeForm>, "open" | "setOpen">) {
  const [open, setOpen] = useState(false)
  // A new key each time it opens: it always starts from what is saved now.
  const [opened, setOpened] = useState(0)
  return (
    <>
      <Button
        variant="outline"
        aria-haspopup="dialog"
        onPointerEnter={() => void load()}
        onFocus={() => void load()}
        onClick={() => {
          setOpened((n) => n + 1)
          setOpen(true)
        }}
      >
        <LayoutDashboardIcon />
        Customize
      </Button>
      {opened > 0 && (
        <Suspense fallback={null}>
          <CustomizeForm key={opened} {...props} open={open} setOpen={setOpen} />
        </Suspense>
      )}
    </>
  )
}
