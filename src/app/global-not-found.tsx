// Shown for URLs that match no route. The app has two root layouts, so there is no single layout to build this from.
// Everything here is static (no client JS, no fetched animation or image), so the picture cannot come up blank on an
// unmatched URL. Colours are the app's own tokens.
import "./(app)/globals.css"

export const metadata = { title: "Not found · Meptor MIS", robots: { index: false, follow: false } }

export default function GlobalNotFound() {
  return (
    <html lang="en-IN">
      <body className="m-0" style={{ fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, sans-serif" }}>
        <main style={{ minHeight: "100svh", display: "grid", placeItems: "center", padding: 24, textAlign: "center" }}>
          <div>
            {/* A little ghost looking around (drawn here, so nothing has to be fetched). */}
            <div
              className="mascot-tile"
              style={{
                width: 150,
                height: 150,
                margin: "0 auto 16px",
                borderRadius: 24,
                overflow: "hidden",
                display: "grid",
                placeItems: "center",
              }}
            >
              <svg width="96" height="96" viewBox="0 0 96 96" role="img" aria-label="A little ghost looking around">
                <path
                  d="M48 10c-15 0-26 11.6-26 27v39l9-7 8.5 7 8.5-7 8.5 7 8.5-7 9 7V37c0-15.4-11-27-26-27z"
                  className="fill-paper stroke-primary"
                  strokeWidth="3"
                  strokeLinejoin="round"
                />
                <circle cx="38" cy="40" r="4.5" className="fill-hero" />
                <circle cx="58" cy="40" r="4.5" className="fill-hero" />
                <ellipse cx="48" cy="54" rx="5" ry="6.5" fill="none" className="stroke-hero" strokeWidth="3" />
                <circle cx="30" cy="50" r="4" className="fill-destructive-soft" />
                <circle cx="66" cy="50" r="4" className="fill-destructive-soft" />
              </svg>
            </div>
            <h1 style={{ fontSize: 28, margin: "0 0 8px" }}>Boo! This page doesn&apos;t exist.</h1>
            <p className="text-muted-foreground" style={{ margin: "0 0 20px" }}>
              404 · We looked everywhere. It may have moved, or you may not have access.
            </p>
            {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- 404 page without a router context */}
            <a href="/" className="text-primary underline" style={{ marginRight: 16 }}>
              Home
            </a>
            <a href="/dashboard" className="text-primary underline" style={{ marginRight: 16 }}>
              Open dashboard
            </a>
            {/* Empty href reloads the current URL: Try again without client JS. */}
            <a href="" className="text-primary underline">
              Try again
            </a>
          </div>
        </main>
      </body>
    </html>
  )
}
