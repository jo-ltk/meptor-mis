import { cache, Suspense } from "react"
import { formatDate } from "@/lib/dates"
import { unavailableNavHrefs } from "@/lib/feature-availability"
import { cookies, headers } from "next/headers"
import { redirect } from "next/navigation"
import { connection } from "next/server"
import { FlaskConicalIcon } from "lucide-react"
import { HoverLink as Link } from "@/components/hover-link"
import { AppNavbar } from "@/components/app-navbar"
import { AppSidebar, NavUser, PhoneTabs, SidebarNav } from "@/components/app-sidebar"
import { BrandingRuntime } from "@/components/branding/branding-runtime"
import { DefaultSidebarBrand, SidebarBrand } from "@/components/branding/sidebar-brand"
import { AssistantWidget } from "@/components/assistant/assistant-widget"
import { FunFx } from "@/components/fun/fx"
import { NextStepTip } from "@/components/next-step-tip"
import { LoadingWatch } from "@/components/loading-timeout"
import { NavigationProgressProvider } from "@/components/navigation-progress"
import { QueryProvider } from "@/lib/query/provider"
import { QueryScope } from "@/lib/query/scope"
import { Badge } from "@/components/ui/badge"
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar"
import { ensureUserOrganisation, listUserOrganisationsForRender, resolveActiveOrganisationForRender } from "@/lib/organisation-context"
import { orgRenderContext } from "@/lib/org-render-context"
import { canOrg } from "@/lib/organisation-permissions"
import { Skeleton } from "@/components/ui/skeleton"
import { ensureDatabase } from "@/db/bootstrap"
import { clientProfile } from "@/lib/client-profile"
import { disabledPartsFor, enabledModulesFor } from "@/lib/modules/access"
import { demoSwitcherRole } from "@/lib/demo-roles"
import { can } from "@/lib/permissions"
import { getCurrentUser, type CurrentUser } from "@/lib/session"
import { trialMessage } from "@/lib/demo/model"
import { planEndsSoon } from "@/lib/billing/plan-catalogue"
import { razorpayKeys } from "@/lib/billing/razorpay-keys"
import { licenceAccessFor } from "@/lib/licence/enforcement"
import { isPlanLicence } from "@/lib/licence/model"
import { TrialBanner } from "@/components/trial-banner"
import { BELL_COOKIE, bellCookieCount } from "@/lib/notifications/badge-cookie"
import { PATHNAME_HEADER } from "@/lib/request-id"
import { TWO_FACTOR_ENROLMENT_PATH, isTwoFactorExemptPath } from "@/lib/two-factor-enrolment"
import { twoFactorEnrolmentRequired } from "@/lib/two-factor-enrolment-server"
import { navBadges } from "@/lib/follow-up-badge"

/**
 * Forced two-step enrolment for organisation owners/admins (src/lib/two-factor-enrolment.ts):
 * every dashboard page redirects to Account -> Security until it is enabled, except the
 * enrolment page itself, onboarding and invitation acceptance. Sign-out (sidebar/navbar) and
 * the Better Auth endpoints stay reachable. requirePage/requirePermission apply the same
 * gate to data pages, actions and APIs; this covers pages that load data another way.
 * The pathname comes from the proxy (PATHNAME_HEADER); if it is missing the gate fails open
 * here rather than risk a redirect loop on the enrolment page, and requirePage still gates.
 */
async function TwoFactorEnrolmentGate() {
  const pathname = (await headers()).get(PATHNAME_HEADER)
  if (!pathname || isTwoFactorExemptPath(pathname)) return null
  const user = await getCurrentUser()
  if (user && (await twoFactorEnrolmentRequired(user))) redirect(TWO_FACTOR_ENROLMENT_PATH)
  return null
}

/** What this user's menus may show. Read once per render for the sidebar, the phone tabs and the top navbar. */
const navAccess = cache(async (user: CurrentUser) => {
  const [enabledModules, disabledParts, active] = await Promise.all([
    enabledModulesFor(user),
    disabledPartsFor(user),
    resolveActiveOrganisationForRender(user.id, user.activeOrganisationId ?? null),
  ])
  return {
    profile: clientProfile(),
    canViewOrganisation: canOrg(active?.role, "org:view"),
    enabledModules,
    disabledParts,
    unavailable: unavailableNavHrefs(),
  }
})

/** The sidebar and the phone tabs: same pages, same badges, read once. */
const menuProps = cache(async () => {
  const user = await getCurrentUser()
  if (!user) redirect("/login")
  // Repair half-failed signups (no organisation / unseeded org) instead of permission failures.
  if (!user.activeOrganisationId)
    await ensureUserOrganisation(user).catch((e) => console.error("[org] repair failed:", e instanceof Error ? e.name : "UnknownError"))
  const [access, badges] = await Promise.all([navAccess(user), navBadges(user)])
  return { ...access, role: user.role, name: user.name, badges }
})

async function NavForUser() {
  return <SidebarNav {...await menuProps()} />
}

async function TabsForUser() {
  return <PhoneTabs {...await menuProps()} />
}

async function UserMenu() {
  const user = await getCurrentUser()
  if (!user) return null
  const [organisations, active] = await Promise.all([
    listUserOrganisationsForRender(user.id, user.activeOrganisationId ?? null),
    resolveActiveOrganisationForRender(user.id, user.activeOrganisationId ?? null),
  ])
  return (
    <NavUser
      user={{ name: user.name, email: user.email, role: user.role }}
      organisations={organisations}
      activeOrganisationId={active?.organisationId ?? null}
    />
  )
}

/** Global top navbar (Recruitment · Business Development · Quick links · theme · account), filtered by role. */
async function TopNavbar() {
  const user = await getCurrentUser()
  if (!user) return null
  const demoRole = demoSwitcherRole({ role: user.role, impersonatedBy: user.impersonatedBy })
  const access = await navAccess(user)
  return (
    <>
      {/* Drops the browser query cache if the signed-in identity changes without a page load (see QueryScope). */}
      <QueryScope scope={[user.id, user.activeOrganisationId ?? "", user.role, user.impersonatedBy ?? ""].join("|")} />
      <AppNavbar
        user={{ name: user.name, email: user.email, role: user.role }}
        organisationId={user.activeOrganisationId ?? undefined}
        initialUnread={bellCookieCount((await cookies()).get(BELL_COOKIE)?.value, user.email, user.activeOrganisationId ?? "")}
        demoRole={demoRole}
        {...access}
        brand={<SidebarBrand />}
      />
    </>
  )
}

/** Same height as the navbar so the page does not jump when it streams in. */
function NavbarFallback() {
  return <div aria-hidden className="sticky top-0 z-40 h-14 shrink-0 border-b border-border/70 bg-card print:hidden" />
}

/** Floating AI assistant – only for signed-in users who may view reports (the API re-checks this). */
async function Assistant() {
  const user = await getCurrentUser()
  if (!user || !can(user.role, "reports:view")) return null
  return <AssistantWidget userName={user.name} profile={clientProfile()} />
}
/** A new organisation or person starts without the tip of the one before. */
async function NextSteps() {
  const user = await getCurrentUser()
  return user && <NextStepTip key={`${user.id}:${user.activeOrganisationId ?? ""}`} email={user.email} />
}


function NavFallback() {
  return (
    <div className="flex-1 space-y-3 p-4" aria-hidden>
      <Skeleton className="h-4 w-24" />
      <Skeleton className="h-6 w-full" />
      <Skeleton className="h-6 w-full" />
      <Skeleton className="h-6 w-full" />
    </div>
  )
}

async function DemoBanner() {
  await connection()
  await ensureDatabase()
  // The data mode is an organisation setting protected by RLS: read it inside the verified user + organisation context
  // (outside it the query saw no rows, so a demo organisation never showed this banner).
  const user = await getCurrentUser()
  const active = user ? await resolveActiveOrganisationForRender(user.id, user.activeOrganisationId ?? null) : null
  if (!user || !active) return null
  // Rides the shared render bundle: this banner used to open its own transaction on every page.
  if ((await orgRenderContext(user.id, active.organisationId)).dataMode !== "demo") return null
  return (
    <div
      role="status"
      className="mx-auto mt-2 flex w-[calc(100%-2rem)] max-w-[1440px] flex-wrap items-center justify-center gap-x-3 gap-y-1 rounded-lg bg-warning-soft px-4 py-1 text-center sm:py-2 text-caption break-words text-warning md:mt-5 md:w-[calc(100%-2.5rem)]"
    >
      <Badge variant="warning" className="gap-1 bg-card font-semibold">
        <FlaskConicalIcon />
        DEMO DATA
      </Badge>
      <span className="sm:hidden">Sample data, not real clients.</span>
      <span className="max-sm:hidden">
        You are viewing the <strong>DEMO</strong> environment. All names, figures and dates are synthetic test data – not Meptor client
        data.
      </span>
    </div>
  )
}

/** Trial workspace, or a paid plan that ends soon: says so, and when it ends. Decided on the server from the organisation's licence, not from anything the browser sends. */
async function DemoWorkspaceBanner() {
  await connection()
  const user = await getCurrentUser()
  if (!user) return null
  const a = await licenceAccessFor(user)
  const over = !a.writable
  const licencePage = razorpayKeys() && can(user.role, "settings:manage") && (
    <Link href="/dashboard/admin/settings/licence" className="font-medium underline underline-offset-4">
      {a.demo ? "Choose a plan" : "Pay now"}
    </Link>
  )
  if (a.ref && a.expiresAt && isPlanLicence({ ref: a.ref })) {
    const paidUntil = planEndsSoon(a.expiresAt)
    if (!paidUntil) return null
    return (
      <TrialBanner bannerKey={a.expiresAt.toISOString()} over={over} expiresAt={a.expiresAt.toISOString()} label="PLAN">
        {over ? "Your plan has ended: read-only." : `Your plan is paid until ${formatDate(paidUntil)}.`} {licencePage}
      </TrialBanner>
    )
  }
  if (!a.demo) return null
  const ends = a.expiresAt ? formatDate(a.expiresAt) : null
  const bannerKey = a.expiresAt ? a.expiresAt.toISOString() : "open"
  return (
    <TrialBanner bannerKey={bannerKey} over={over} expiresAt={a.expiresAt?.toISOString()}>
      <span className="sm:hidden">
        {over ? "Trial ended: read-only." : ends ? `Trial ends ${ends}` : "On a trial"} {licencePage}
      </span>
      <span className="max-sm:hidden">
        {trialMessage({ writable: a.writable, ends })} {licencePage || "Contact us to activate your licence."}
      </span>
    </TrialBanner>
  )
}

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <QueryProvider>
      <NavigationProgressProvider>
        <Suspense fallback={null}>
          <TwoFactorEnrolmentGate />
        </Suspense>
        <SidebarProvider>
          <Suspense fallback={null}>
            <BrandingRuntime />
          </Suspense>
          <AppSidebar
            brand={
              <Suspense fallback={<DefaultSidebarBrand />}>
                <SidebarBrand />
              </Suspense>
            }
            nav={
              <Suspense fallback={<NavFallback />}>
                <NavForUser />
              </Suspense>
            }
            footer={
              <Suspense fallback={<Skeleton className="h-12 w-full" />}>
                <UserMenu />
              </Suspense>
            }
          />
          <SidebarInset className="min-w-0">
            <Suspense fallback={<NavbarFallback />}>
              <TopNavbar />
            </Suspense>
            <Suspense fallback={null}>
              <DemoBanner />
            </Suspense>
            <Suspense fallback={null}>
              <DemoWorkspaceBanner />
            </Suspense>
            <Suspense fallback={null}>
              <NextSteps />
            </Suspense>
            {children}
            {/* Room below the content so the phone tabs and the floating assistant button never cover the last controls. */}
            <div aria-hidden className="mb-(--app-tabs-h) h-24 shrink-0 print:hidden sm:h-20" />
          </SidebarInset>
          <Suspense fallback={null}>
            <TabsForUser />
          </Suspense>
          <Suspense fallback={null}>
            <Assistant />
          </Suspense>
          <LoadingWatch />
          <FunFx />
        </SidebarProvider>
      </NavigationProgressProvider>
    </QueryProvider>
  )
}
