// Archived 2026-12-19 from src/app/(app)/dashboard/page.tsx: the hero "Go to" menu used a curated subset of
// the sidebar, which left out Vacancies, Users, Settings, Archived records and Audit logs. It now lists every
// page the user may open (pagesForRole in src/lib/nav.ts).

const QUICK_LINKS = new Set([
  "/dashboard/weekly",
  "/dashboard/monthly",
  "/dashboard/candidates",
  "/dashboard/employers",
  "/dashboard/hr-services",
  "/dashboard/income",
  "/dashboard/meta-ads",
  "/dashboard/google-ads",
  "/dashboard/imports",
  "/dashboard/imports/history",
  "/dashboard/reports",
  "/dashboard/business-development",
])

/** Shortcuts for the hero menu, filtered exactly like the sidebar (pages still check permissions on the server). */
function quickActions(role: Role, enabled: readonly ModuleId[]): QuickActionGroup[] {
  return navFor(clientProfile(), enabled)
    .map((g) => ({
      label: g.label,
      items: g.items
        .filter((i) => QUICK_LINKS.has(i.href) && can(role, i.permission) && !i.hideFor?.includes(role))
        .map((i) => ({ href: i.href, title: i.title, icon: i.icon })),
    }))
    .filter((g) => g.items.length > 0)
}

