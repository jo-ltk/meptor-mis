import { publicEnv } from "./public"

/**
 * Site-wide settings. The public site and the dashboard share these route paths:
 * route paths, the logo, the licence price and whether Google sign-in is shown.
 */
export const siteConfig = {
  name: "Meptor MIS",
  title: "Meptor MIS · One Platform. Complete Business Control.",
  description:
    "Business management for recruitment, HR services and business development, hosted for your company: your own private workspace and database, on a ₹59,000 one-time licence.",

  routes: {
    home: "/",
    login: "/login",
    dashboard: "/dashboard",
    requestDemo: "/request-demo",
    getStarted: "/get-started",
    startDemo: "/start-demo",
    /** Workspace set-up after sign-up (colours, logo, modules), then the dashboard. */
    setup: "/get-started/setup",
  },

  /**
   * Show the "Request a Demo" and licence-request ("Get Started" form) screens, which only e-mail the team. Off: every
   * "Get Started" button opens the self-serve sign-up (account, then colours/logo/modules, then the dashboard) and
   * /request-demo and /get-started redirect there. The forms are kept, only hidden.
   */
  leadForms: false as boolean,

  /** The three-colour page-transition curtain on the public site and sign-in/sign-up screens. Off: pages simply open. */
  pageCurtain: false as boolean,

  /** Path to your logo in /public (for example "/brand/logo.svg"). Leave null to show the dashed logo slot from the design. */
  logoSrc: "/meptor-mark.png" as string | null,

  /** One-time licence price in rupees, shown on the pricing card and the Get Started screen. */
  licencePrice: 59000,

  /** Show "Continue with Google" on the login screen. Set NEXT_PUBLIC_GOOGLE_SIGNIN=true once Google sign-in is configured. */
  googleSignIn: publicEnv.googleSignIn,

  copyrightYear: 2026,
} as const

/** The self-serve sign-up page. With the lead forms off it is /get-started itself; with them on it stays at /start-demo. */
export const signUpPath = siteConfig.leadForms ? siteConfig.routes.startDemo : siteConfig.routes.getStarted
/** Where "Get Started" buttons lead. */
export const getStartedHref = siteConfig.leadForms ? siteConfig.routes.getStarted : signUpPath

export const formatInr = (n: number) => "₹" + Math.round(n).toLocaleString("en-IN")
