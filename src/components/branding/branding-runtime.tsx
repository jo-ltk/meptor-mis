import { getActiveBranding } from "@/lib/branding/current"
import { assetUrl, brandingCss } from "@/lib/branding/model"
import { BrandingCache } from "./branding-cache"
import { OrgDefaults } from "./org-defaults"

/**
 * Applies the active organisation's branding to the whole app shell: CSS variables (only those that differ from the
 * built-in look), the tab icon and the organisation's theme / sidebar defaults.
 */
export async function BrandingRuntime() {
  const active = await getActiveBranding()
  if (!active) return null
  const { branding: b, organisationId } = active
  const css = brandingCss(b)
  const logo = b.assets.logoKey ? assetUrl("logo", b.assets.version, organisationId) : null
  // No tab icon uploaded: the logo stands in, so the tab never keeps Meptor's mark beside the organisation's own logo.
  const icon = b.assets.faviconKey ? assetUrl("favicon", b.assets.version, organisationId) : logo
  const ownName = b.identity.companyName
  return (
    <>
      {css && <style data-branding dangerouslySetInnerHTML={{ __html: css }} />}
      <BrandingCache
        css={css}
        icon={icon}
        logo={b.sidebar.showLogo ? (logo ?? (ownName ? null : "/meptor-mark.png")) : null}
        name={b.sidebar.showName ? ownName || "Meptor MIS" : null}
      />
      <OrgDefaults organisationId={organisationId} theme={b.theme.mode} sidebar={b.sidebar.defaultState} />
    </>
  )
}
