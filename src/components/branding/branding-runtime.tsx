import { getActiveBranding } from "@/lib/branding/current"
import { assetUrl, brandingCss } from "@/lib/branding/model"
import { BrandingCache } from "./branding-cache"
import { OrgDefaults } from "./org-defaults"

/**
 * Applies the active organisation's branding to the whole app shell: CSS variables (only those that differ from the
 * built-in look), the favicon and the organisation's theme / sidebar defaults. Renders nothing for the default look.
 */
export async function BrandingRuntime() {
  const active = await getActiveBranding()
  if (!active) return null
  const { branding: b, organisationId } = active
  const css = brandingCss(b)
  return (
    <>
      {css && <style data-branding dangerouslySetInnerHTML={{ __html: css }} />}
      <BrandingCache css={css} />
      {b.assets.faviconKey && <link rel="icon" href={assetUrl("favicon", b.assets.version)} />}
      <OrgDefaults organisationId={organisationId} theme={b.theme.mode} sidebar={b.sidebar.defaultState} />
    </>
  )
}
