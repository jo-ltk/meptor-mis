"use client"

import { useEffect } from "react"

/**
 * Branding colours arrive with the streamed shell, a moment after the first paint, so a refresh showed the built-in teal
 * before the organisation's colours. The root layout's BRANDING_BOOT script applies the last branding stylesheet this
 * browser saw before anything paints; this keeps that copy in step with the server's and removes the early copy once the
 * real stylesheet is in the page (an organisation back on the built-in colours clears it).
 */
export const BRANDING_CACHE_KEY = "meptor-branding-css"
export const BRANDING_BOOT_ID = "branding-boot"

export const BRANDING_BOOT = `try{var c=localStorage.getItem(${JSON.stringify(BRANDING_CACHE_KEY)});if(c&&c.indexOf("<")<0){var s=document.createElement("style");s.id=${JSON.stringify(BRANDING_BOOT_ID)};s.textContent=c;document.head.appendChild(s)}}catch(e){}`

export function BrandingCache({ css }: { css: string }) {
  useEffect(() => {
    try {
      if (css) localStorage.setItem(BRANDING_CACHE_KEY, css)
      else localStorage.removeItem(BRANDING_CACHE_KEY)
    } catch {}
    document.getElementById(BRANDING_BOOT_ID)?.remove()
  }, [css])
  return null
}
