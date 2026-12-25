import { Suspense } from "react"
import { PageSkeleton } from "@/components/page-skeleton"
import { BdPage } from "@/components/business-development/bd-page"
import { BdCard, BdTable } from "@/components/business-development/shared"
import { bdAccess } from "@/lib/business-development/access"
import { settingsRows } from "@/lib/business-development/service"
import { requirePage } from "@/lib/session"
import { AddSettingForm } from "./add-setting-form"

export const metadata = { title: "Business Development · Settings" }
export default function BdSettingsPage() {
  return (
    <Suspense fallback={<PageSkeleton variant="form" />}>
      <Content />
    </Suspense>
  )
}

async function Content() {
  const user = await requirePage("bd:settings")
  const [access, rows] = await Promise.all([bdAccess(user), settingsRows()])
  return (
    <BdPage title="BD settings" subtitle="The choices staff see for lead source and service" access={access} section="/dashboard/business-development" payFrom={null}>
      <div className="grid items-start gap-4 lg:grid-cols-2">
        {(
          [
            ["service", "Service types", rows.services],
            ["source", "Lead sources", rows.sources],
          ] as const
        ).map(([type, title, items]) => (
          <BdCard title={title} key={type}>
            <BdTable head={["Name", "Active"]} rows={items.map((x) => ({ id: String(x.id), cells: [x.name, x.active ? "Yes" : "No"] }))} />
            <AddSettingForm type={type} title={title} />
          </BdCard>
        ))}
      </div>
    </BdPage>
  )
}
