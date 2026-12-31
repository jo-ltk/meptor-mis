import { HoverLink as Link } from "@/components/hover-link"
import { BrandMark } from "@/components/brand-mark"
import { getActiveBranding } from "@/lib/branding/current"
import { assetUrl, type Branding } from "@/lib/branding/model"

const LINK =
  "flex min-w-0 items-center gap-1.5 rounded-md sm:shrink-0 px-1 leading-none whitespace-nowrap text-foreground outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring group-data-[collapsible=icon]:hidden text-base tracking-tight sm:gap-2 sm:px-2 sm:text-[17px] max-sm:min-h-11"

/** Held while the organisation is being read. Empty in the HTML; boot.ts draws the last-seen logo and name into it. */
export function SidebarBrandPlaceholder() {
  return <span aria-hidden data-brand-placeholder="" className={`${LINK} h-7`} />
}

/** The built-in Meptor wordmark: used whenever an organisation has not customised its identity. */
export function DefaultSidebarBrand() {
  return (
    <Link href="/dashboard" className={LINK}>
      <BrandMark />
      <span>
        <span className="font-semibold">Meptor</span>{" "}<span className="font-normal text-muted-foreground max-[359px]:hidden">MIS</span>
      </span>
    </Link>
  )
}

export function BrandedSidebarBrand({
  branding: b,
  fallbackName,
  organisationId,
}: {
  branding: Branding
  fallbackName: string
  organisationId?: string
}) {
  const name = b.identity.companyName || fallbackName
  const customName = !!b.identity.companyName
  const { showLogo, showName } = b.sidebar
  if (!b.assets.logoKey && !customName && showLogo && showName) return <DefaultSidebarBrand />
  return (
    <Link href="/dashboard" className={LINK} aria-label={name}>
      {showLogo &&
        (b.assets.logoKey ? (
          // eslint-disable-next-line @next/next/no-img-element -- private, versioned, same-origin image; next/image's optimiser cannot fetch it
          <img src={assetUrl("logo", b.assets.version, organisationId)} alt="" aria-hidden data-brand-mark="" className="h-6 max-h-6 w-auto max-w-[5.5rem] shrink-0 object-contain sm:h-7 sm:max-h-7 sm:max-w-[9rem]" />
        ) : customName ? (
          <span
            aria-hidden
            className="grid size-7 shrink-0 place-items-center rounded-md bg-primary text-sm font-medium text-primary-foreground"
          >
            {name.slice(0, 1).toUpperCase()}
          </span>
        ) : (
          <BrandMark />
        ))}
      {showName &&
        (customName ? (
          <span data-brand-name className="max-w-[9rem] truncate font-medium sm:max-w-none">{name}</span>
        ) : (
          <span>
            <span className="font-semibold">Meptor</span>{" "}<span className="font-normal text-muted-foreground max-[359px]:hidden">MIS</span>
          </span>
        ))}
    </Link>
  )
}

export async function SidebarBrand() {
  const active = await getActiveBranding()
  if (!active) return <DefaultSidebarBrand />
  return <BrandedSidebarBrand branding={active.branding} fallbackName={active.organisationName} organisationId={active.organisationId} />
}
