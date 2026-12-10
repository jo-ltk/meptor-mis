// Shown for URLs that match no route. The app has two root layouts, so there is no single layout to build this from.
export const metadata = { title: "Not found · Meptor MIS", robots: { index: false, follow: false } }

export default function GlobalNotFound() {
  return (
    <html lang="en-IN">
      <body style={{ margin: 0, fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, sans-serif", background: "#f6f5f1", color: "#0d1411" }}>
        <main style={{ minHeight: "100svh", display: "grid", placeItems: "center", padding: 24, textAlign: "center" }}>
          <div>
            <h1 style={{ fontSize: 28, margin: "0 0 8px" }}>404 – Page not found</h1>
            <p style={{ margin: "0 0 20px", color: "#4a524e" }}>The page you are looking for does not exist or you may not have access.</p>
            {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- 404 page without a router context */}
            <a href="/" style={{ color: "#26565d", marginRight: 16 }}>Home</a>
            <a href="/dashboard" style={{ color: "#26565d" }}>Dashboard</a>
          </div>
        </main>
      </body>
    </html>
  )
}
