import localFont from "next/font/local"

/** The app's one font: Geist, weights 400 to 600, trimmed to Latin with the rupee sign (SIL OFL, src/fonts/LICENSE-Geist.txt). */
export const geist = localFont({ src: "../../fonts/geist-app.woff2", weight: "400 600", display: "swap", variable: "--font-geist" })

/** Downloads only when Malayalam text is on the page. */
export const malayalam = localFont({
  src: "../../fonts/noto-sans-malayalam.woff2",
  weight: "400 600",
  display: "swap",
  variable: "--font-malayalam",
  preload: false,
  adjustFontFallback: false,
  declarations: [{ prop: "unicode-range", value: "U+0964-0965, U+0D00-0D7F, U+200C-200D, U+25CC" }],
})
