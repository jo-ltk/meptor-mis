import { LoaderCircleIcon } from "lucide-react"
import { PAGE_LOADING } from "@/components/loading-timeout"
import { BrandMark } from "@/components/brand-mark"

/**
 * Lightweight branded loading state: the organisation's logo or initial when known, the Meptor mark otherwise, a spinner in the
 * active primary colour (set by the branding runtime) and a short message. Server- and client-safe; no data fetching of its own.
 */
export function BrandedLoader({ message, logoUrl, name }: { message: string; logoUrl?: string | null; name?: string | null }) {
  return (
    <div {...PAGE_LOADING} role="status" aria-live="polite" className="flex min-h-[50vh] flex-col items-center justify-center gap-4 p-6 text-center">
      <div className="flex items-center gap-2">
        {logoUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- private, same-origin image
          <img src={logoUrl} alt="" className="h-9 w-auto max-w-[10rem] object-contain" />
        ) : name ? (
          <span
            aria-hidden
            className="grid size-9 place-items-center rounded-lg bg-primary text-base font-semibold text-primary-foreground"
          >
            {name.slice(0, 1).toUpperCase()}
          </span>
        ) : (
          <BrandMark />
        )}
        <span className="text-lg font-semibold tracking-tight">
          {name || (
            <>
              <span className="font-bold">Meptor</span>{" "}<span className="font-normal text-muted-foreground">MIS</span>
            </>
          )}
        </span>
      </div>
      <LoaderCircleIcon className="size-6 animate-spin text-primary" aria-hidden />
      <p className="text-body-sm text-muted-foreground">{message}</p>
    </div>
  )
}
