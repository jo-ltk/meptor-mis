type SentryBrowser = typeof import("./lib/sentry-browser")
let sentry: SentryBrowser | undefined

// The SDK is as large as React itself, so it is downloaded once the page is shown. Errors before that are kept and sent then.
const early: unknown[] = []
const keep = (e: ErrorEvent | PromiseRejectionEvent) => void early.push("reason" in e ? e.reason : (e.error ?? e.message))
window.addEventListener("error", keep)
window.addEventListener("unhandledrejection", keep)

const load = () =>
  import("./lib/sentry-browser").then((s) => {
    sentry = s
    window.removeEventListener("error", keep)
    window.removeEventListener("unhandledrejection", keep)
    early.splice(0).forEach((e) => s.captureException(e))
  }, () => undefined)
const later = () => setTimeout(load, 3000)
if (document.readyState === "complete") later()
else window.addEventListener("load", later, { once: true })

export const onRouterTransitionStart: SentryBrowser["captureRouterTransitionStart"] = (...args) => sentry?.captureRouterTransitionStart(...args)
