// Shown for URLs that match no route. The app has two root layouts, so there is no single layout to build this from.
// Everything here is static and inline (no client JS, no fetched animation or image), so the picture cannot come up
// blank on an unmatched URL.
export const metadata = { title: "Not found · Meptor MIS", robots: { index: false, follow: false } }

export default function GlobalNotFound() {
  return (
    <html lang="en-IN">
      <body
        style={{ margin: 0, fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, sans-serif", background: "#f6f5f1", color: "#0d1411" }}
      >
        <main style={{ minHeight: "100svh", display: "grid", placeItems: "center", padding: 24, textAlign: "center" }}>
          <div>
            {/* A little ghost looking around (this page has no app stylesheet, so it is styled inline). */}
            <div
              style={{
                width: 150,
                height: 150,
                margin: "0 auto 16px",
                borderRadius: 24,
                overflow: "hidden",
                display: "grid",
                placeItems: "center",
                background: "radial-gradient(circle at 30% 25%, #fffaf0, #f5ead3 62%, #ecdfc3)",
              }}
            >
              <svg width="96" height="96" viewBox="0 0 96 96" role="img" aria-label="A little ghost looking around">
                <path
                  d="M48 10c-15 0-26 11.6-26 27v39l9-7 8.5 7 8.5-7 8.5 7 8.5-7 9 7V37c0-15.4-11-27-26-27z"
                  fill="#ffffff"
                  stroke="#26565d"
                  strokeWidth="3"
                  strokeLinejoin="round"
                />
                <circle cx="38" cy="40" r="4.5" fill="#0d1411" />
                <circle cx="58" cy="40" r="4.5" fill="#0d1411" />
                <ellipse cx="48" cy="54" rx="5" ry="6.5" fill="none" stroke="#0d1411" strokeWidth="3" />
                <circle cx="30" cy="50" r="4" fill="#f3c6c6" />
                <circle cx="66" cy="50" r="4" fill="#f3c6c6" />
              </svg>
            </div>
            <h1 style={{ fontSize: 28, margin: "0 0 8px" }}>Boo! This page doesn&apos;t exist.</h1>
            <p style={{ margin: "0 0 20px", color: "#4a524e" }}>
              404 · We looked everywhere. It may have moved, or you may not have access.
            </p>
            {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- 404 page without a router context */}
            <a href="/" style={{ color: "#26565d", marginRight: 16 }}>
              Home
            </a>
            <a href="/login" style={{ color: "#26565d", marginRight: 16 }}>
              Login
            </a>
            <a href="/dashboard" style={{ color: "#26565d", marginRight: 16 }}>
              Open dashboard
            </a>
            {/* Empty href reloads the current URL: Try again without client JS. */}
            <a href="" style={{ color: "#26565d" }}>
              Try again
            </a>
          </div>
        </main>
      </body>
    </html>
  )
}
