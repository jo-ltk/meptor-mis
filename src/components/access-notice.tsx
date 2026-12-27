"use client"

import { InfoIcon, XIcon } from "lucide-react"
import { usePathname, useRouter, useSearchParams } from "next/navigation"
import { Alert, AlertAction, AlertDescription } from "@/components/ui/alert"
import { buttonVariants } from "@/components/ui/button"

/**
 * Why somebody landed on this page instead of the one they asked for (`?denied=1`, set by the server's page checks). Mounted once in the
 * dashboard layout: the page people are sent to is not the same for every role.
 */
export function AccessNotice() {
  const params = useSearchParams()
  const path = usePathname()
  const router = useRouter()
  if (params.get("denied") !== "1") return null
  const close = () => {
    const rest = new URLSearchParams(params)
    rest.delete("denied")
    router.replace(rest.size ? `${path}?${rest}` : path, { scroll: false })
  }
  return (
    <div className="mx-auto w-full max-w-[1600px] px-4 pt-4 md:px-5 print:hidden">
      <Alert variant="info" className="items-center">
        <InfoIcon />
        <AlertDescription>Your role does not have access to that page. This is the page you can use instead.</AlertDescription>
        <AlertAction>
          <button
            type="button"
            aria-label="Close message"
            className={buttonVariants({ size: "icon-sm", variant: "ghost", className: "-mt-0.5 max-sm:-mt-1.5 max-sm:-mr-1 max-sm:size-11" })}
            onClick={close}
          >
            <XIcon />
          </button>
        </AlertAction>
      </Alert>
    </div>
  )
}
