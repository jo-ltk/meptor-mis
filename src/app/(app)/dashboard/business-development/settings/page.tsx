import { Suspense } from "react"
import { PageSkeleton } from "@/components/page-skeleton"
import { BdCard, BdError, BdPage, tableClass } from "@/components/business-development/shared"
import { settingsRows } from "@/lib/business-development/service"
import { requirePage } from "@/lib/session"
import { AddSettingForm } from "./add-setting-form"
import type { SearchParams } from "@/lib/period"

type Props = { searchParams: Promise<SearchParams> }
export const metadata = { title: "Business Development · Settings" }
export default function BdSettingsPage({ searchParams }: Props) {
  return (
    <Suspense fallback={<PageSkeleton variant="form" />}>
      <Content searchParams={searchParams} />
    </Suspense>
  )
}

async function Content({ searchParams }: Props) {
  await requirePage("bd:settings")
  const [rows, sp] = await Promise.all([settingsRows(), searchParams])
  const error = typeof sp.error === "string" ? sp.error : undefined
  return (
    <BdPage title="BD settings" subtitle="Lead sources and service types are editable database rows">
      <BdError message={error} />
      <div className="grid gap-4 lg:grid-cols-2">
        {(
          [
            ["service", "Service types", rows.services],
            ["source", "Lead sources", rows.sources],
          ] as const
        ).map(([type, title, items]) => (
          <BdCard title={title} key={type}>
            <div className="overflow-x-auto">
              <table className={tableClass}>
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Active</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((x) => (
                    <tr key={x.id}>
                      <td>{x.name}</td>
                      <td>{x.active ? "Yes" : "No"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <AddSettingForm type={type} title={title} />
          </BdCard>
        ))}
      </div>
    </BdPage>
  )
}
