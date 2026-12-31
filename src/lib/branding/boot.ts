/**
 * What a refresh shows before the server has said whose workspace this is: the last logo, name and tab icon this browser saw,
 * never the built-in Meptor ones for an organisation that replaced them.
 */
export const BRAND_IDENTITY_KEY = "meptor-brand-identity"
export const BRAND_IDENTITY_ID = "brand-identity"
export const BRAND_ICON_KEY = "meptor-brand-icon"

/** A CSS string literal. Everything but letters, digits and spaces is hex-escaped, so a company name cannot leave the string. */
const cssString = (s: string) => `"${s.replace(/[^A-Za-z0-9 ]/gu, (c) => `\\${c.codePointAt(0)!.toString(16)} `)}"`

/** Draws the logo and name into the sidebar's empty loading slot ([data-brand-placeholder]). `logoWidth` is in px at 28px tall. */
export function brandPlaceholderCss({ logo, name, logoWidth = 28 }: { logo: string | null; name: string | null; logoWidth?: number }): string {
  const out: string[] = []
  if (logo)
    out.push(
      `[data-brand-placeholder]::before{content:"";flex:none;height:1.75rem;width:${Math.round(logoWidth)}px;background:url(${cssString(logo)}) center/contain no-repeat}`,
    )
  if (name) out.push(`[data-brand-placeholder]::after{content:${cssString(name)};overflow:hidden;text-overflow:ellipsis;font-weight:500}`)
  return out.join("")
}

/**
 * Runs in <head>. Puts the cached placeholder rules in the page, and points the page's icon links at the organisation's tab icon:
 * the built-in icons are in the HTML too, and a browser given both kept the built-in one. `__brandIcon(url | null)` changes it.
 */
export const BRAND_BOOT = `try{(function(){var d=document,K=${JSON.stringify(BRAND_ICON_KEY)},u=null;
var c=localStorage.getItem(${JSON.stringify(BRAND_IDENTITY_KEY)});if(c&&c.indexOf("<")<0){var s=d.createElement("style");s.id=${JSON.stringify(BRAND_IDENTITY_ID)};s.textContent=c;d.head.appendChild(s)}
function paint(){var l=d.head.querySelectorAll('link[rel~="icon"],link[rel="apple-touch-icon"]');for(var i=0;i<l.length;i++){var e=l[i],b=e.getAttribute("data-built-in"),w=u||b;if(!w||e.getAttribute("href")===w)continue;if(!b)e.setAttribute("data-built-in",e.getAttribute("href"));e.setAttribute("href",w)}}
window.__brandIcon=function(n){u=n;try{n?localStorage.setItem(K,n):localStorage.removeItem(K)}catch(e){}paint()};
if(location.pathname.indexOf("/dashboard")===0)u=localStorage.getItem(K);
new MutationObserver(paint).observe(d.head,{childList:true});paint()})()}catch(e){}`
