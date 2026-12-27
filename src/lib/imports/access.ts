/** Which sections a user may import into. Recruitment, income and targets come with `imports:manage`; Business Development has its own permission and module. */
import "server-only"
import { serverEnv } from "@/config/server"
import { clientProfile } from "@/lib/client-profile"
import { DATA_TYPES, type DataType } from "@/lib/domain"
import { isModuleEnabledFor } from "@/lib/modules/access"
import { can } from "@/lib/permissions"
import { PermissionError, type CurrentUser } from "@/lib/session"

export async function importableTypes(user: CurrentUser): Promise<DataType[]> {
  const bd = can(user.role, "bd:manage") && clientProfile(serverEnv) !== "recruitment" && (await isModuleEnabledFor(user, "business-development"))
  return DATA_TYPES.filter((t) => t !== "bd_enquiry" || bd)
}

export async function requireImportable(user: CurrentUser, type: string): Promise<void> {
  if (type === "bd_enquiry" && !(await importableTypes(user)).includes(type)) throw new PermissionError()
}
