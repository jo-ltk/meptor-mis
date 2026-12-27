/** What the signed-in user may do in Business Development, and the page tabs every one of its pages shows. */
import "server-only"
import { serverEnv } from "@/config/server"
import { clientProfile } from "@/lib/client-profile"
import { disabledPartsFor, enabledModulesFor } from "@/lib/modules/access"
import { moduleAvailable, NAV, navItemVisible } from "@/lib/nav"
import { can } from "@/lib/permissions"
import type { CurrentUser } from "@/lib/session"
import type { Can } from "./next-step"

export type BdAccess = { can: Can; archive: boolean; employee: boolean; tabs: { label: string; href: string }[] }

const SHORT: Record<string, string> = { "BD dashboard": "Board", "Work orders": "Work", "Income and targets": "Income" }

export async function bdAccess(user: CurrentUser): Promise<BdAccess> {
  const [enabled, off] = await Promise.all([enabledModulesFor(user), disabledPartsFor(user)])
  const items = NAV.filter((g) => g.label === "Business Development" || g.label === "Finance").flatMap((g) => g.items)
  const bd = clientProfile(serverEnv) !== "recruitment" && enabled.includes("business-development")
  return {
    // A step whose page is switched off is not offered: it would end on "not found".
    can: {
      manage: can(user.role, "bd:manage") && !off.includes("bd-quotations"),
      finance: can(user.role, "bd:finance") && !off.includes("bd-invoices"),
      write: can(user.role, "bd:assigned:write") && !off.includes("bd-work-orders"),
    },
    archive: can(user.role, "records:archive"),
    employee: user.role === "employee",
    tabs: bd
      ? items.filter((i) => navItemVisible(i, user.role) && moduleAvailable(i.href, enabled, off)).map((i) => ({ label: SHORT[i.title] ?? i.title, href: i.href }))
      : [],
  }
}
